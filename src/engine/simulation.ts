import type {
  AutoCompleteResult,
  CoasterColors,
  CoasterOperatingConfig,
  CoasterRuntime,
  CoasterTypeId,
  ChallengeDef,
  ChallengeStatus,
  FinanceLedger,
  GameMode,
  GhostPreview,
  GuestPoolBias,
  Heading,
  MoneyCents,
  MonthlyFinanceRow,
  ParkGuest,
  ParkTerrain,
  PlacedTrackPiece,
  RenderSnapshot,
  RideStatus,
  SavedBlueprintV1,
  SavedParkStateV1,
  SerializedCoasterRuntime,
  SimSpeed,
  TrackCursor,
  TrackPieceType,
  TrackVoxel,
} from './types';
import { getCoasterConfig } from './coasters';
import {
  analyzeTrackEnvironment,
  buildPlacedPiece,
  solveAutoComplete,
  validateCircuit,
  validatePiecePlacement,
} from './trackGraph';
import {
  PHYSICS_FIXED_DT,
  computeBlockZones,
  createInitialTrains,
  getMaxSafeTrains,
  resetCoasterPhysics,
  stepCoasterPhysics,
  type PhysicsAudioCue,
} from './physics';
import { calculateRideRatings, createEmptyTelemetry } from './ratings';
import {
  FORTNIGHT_SECONDS,
  LOAN_STEP_CENTS,
  MONTHS_PER_YEAR,
  MONTH_SECONDS,
  TICKET_STEP_CENTS,
  WEEK_SECONDS,
  calculateCoasterRefundCents,
  calculateHourlyInterestCents,
  calculatePieceRefundCents,
  calculateRefurbishCostCents,
  calculateRideUpkeepCents,
  calculateRideValueCents,
  calculateWeeklyInterestCents,
  clampTicketPriceCents,
  clearCoasterThoughtsByType,
  computeParkSoftGuestCap,
  createGuestPool,
  createInitialRideEconomy,
  getRctCalendar,
  getRideAgePhase,
  mulberry32,
  onTrainBoardAndDispatch,
  onTrainUnload,
  recomputeRideThroughputAndProfit,
  recordCoasterThought,
  rollCustomerHistoryBucket,
  stepParkGuestsAndQueues,
  stepRideReliabilityAndBreakdowns,
  type RctCalendarInfo,
} from './economy';
import {
  createInitialChallengeStatus,
  evaluateChallengeStatus,
  getChallengeDef,
} from './challenges';
import {
  buildBlueprintPieces,
  getRecommendedBlueprintOrigin,
  serializeCoasterToBlueprint,
} from './blueprints';

// ============================================================================
// 1. TERRAIN GENERATOR
// ============================================================================

export function createParkTerrain(
  mapSize = 48,
  preset: 'flat' | 'gentle_valley' = 'flat',
): ParkTerrain {
  const safeSize = Math.max(12, Math.min(64, Math.floor(mapSize)));
  const terrainZ: number[][] = [];
  const center = (safeSize - 1) / 2;

  for (let x = 0; x < safeSize; x++) {
    const col: number[] = new Array<number>(safeSize).fill(0);
    if (preset === 'gentle_valley') {
      for (let y = 0; y < safeSize; y++) {
        const dx = (x - center) / (safeSize / 2);
        const dy = (y - center) / (safeSize / 2);
        const dist = Math.sqrt(dx * dx + dy * dy);
        // Gentle bowl rising along outer perimeter in even wz steps (0, 2, 4, 6)
        const steps =
          dist > 0.85 ? 3 : dist > 0.65 ? 2 : dist > 0.45 ? 1 : 0;
        col[y] = steps * 2;
      }
    }
    terrainZ.push(col);
  }
  return { mapSize: safeSize, terrainZ };
}

// ============================================================================
// 2. GAME WORLD STATE & OPTIONS
// ============================================================================

export interface SandboxOptions {
  infiniteMoney?: boolean;
  freezeRideAge?: boolean;
  disableBreakdowns?: boolean;
}

export interface BuildState {
  selectedPieceType: TrackPieceType;
  chainLift: boolean;
  brakeSpeedMph: number;
  placementOrigin: TrackCursor | null;
  ghostPreview: GhostPreview | null;
  autoCompletePreview: AutoCompleteResult | null;
}

export interface GameWorldStateSnapshot {
  mode: GameMode;
  challengeId: string | null;
  challengeStatus: ChallengeStatus | null;
  simSpeed: SimSpeed;
  simTimeSeconds: number;
  calendar: RctCalendarInfo;
  terrain: ParkTerrain;
  finance: FinanceLedger;
  coasters: readonly CoasterRuntime[];
  selectedCoasterId: string | null;
  selectedPieceIndex: number | null;
  guestCount: number;
  softGuestCap: number;
  sandboxSettings: Required<SandboxOptions>;
  buildState: BuildState;
  allowedCoasterTypes: readonly CoasterTypeId[];
  maxCoastersAllowed: number;
}

const ALL_COASTER_IDS: readonly CoasterTypeId[] = Object.freeze([
  'wooden',
  'steel_looping',
  'corkscrew',
  'hyper_giga',
  'inverted',
]);

export class GameWorld {
  mode: GameMode = 'sandbox';
  challengeId: string | null = null;
  challengeStatus: ChallengeStatus | null = null;
  simSpeed: SimSpeed = 1;
  simTimeSeconds = 0;
  calendarMonthsElapsed = 0;
  terrain: ParkTerrain;
  finance: FinanceLedger;
  coasters: CoasterRuntime[] = [];
  selectedCoasterId: string | null = null;
  selectedPieceIndex: number | null = null;

  sandboxSettings: Required<SandboxOptions> = {
    infiniteMoney: true,
    freezeRideAge: false,
    disableBreakdowns: false,
  };

  buildState: BuildState = {
    selectedPieceType: 'station',
    chainLift: false,
    brakeSpeedMph: 18,
    placementOrigin: null,
    ghostPreview: null,
    autoCompletePreview: null,
  };

  allowedCoasterTypes: readonly CoasterTypeId[] = ALL_COASTER_IDS;
  maxCoastersAllowed = 6;

  private guests: ParkGuest[] = [];
  private guestPoolBias: GuestPoolBias = 'normal';
  private baseParkGuests = 180;
  private guestSeed = 1337;
  private rng: () => number = mulberry32(1337);
  private keepPlayingAfterWinFlag = false;
  private nextCoasterNum = 1;
  totalCrashesEver = 0;

  // Sub-accumulators for deterministic fixed-step simulation & periodic ticks
  private physicsAccumSec = 0;
  private guestAccumSec = 0;
  private weekAccumSec = 0;
  private fortnightAccumSec = 0;
  private monthAccumSec = 0;

  // Current month cashflow accumulators
  private monthConstructionCents: MoneyCents = 0;
  private monthDemolishRefundsCents: MoneyCents = 0;
  private monthTicketSalesCents: MoneyCents = 0;
  private monthRideUpkeepCents: MoneyCents = 0;
  private monthLoanInterestCents: MoneyCents = 0;

  constructor(options?: SandboxOptions) {
    this.terrain = createParkTerrain(48, 'flat');
    this.finance = this.createInitialFinance(true, 5_000_000, 0, 5_000_000, 10);
    this.startSandbox(options);
  }

  private createInitialFinance(
    infiniteMoney: boolean,
    cashCents: MoneyCents,
    loanCents: MoneyCents,
    maxLoanCents: MoneyCents,
    interestRatePct: number,
  ): FinanceLedger {
    return {
      infiniteMoney,
      cashCents,
      loanCents,
      maxLoanCents,
      interestRatePct,
      ticketRevenuePerHourCents: 0,
      runningCostPerHourCents: 0,
      loanInterestPerHourCents: infiniteMoney
        ? 0
        : calculateHourlyInterestCents(loanCents, interestRatePct),
      netProfitPerHourCents: infiniteMoney
        ? 0
        : -calculateHourlyInterestCents(loanCents, interestRatePct),
      lifetimeTicketRevenueCents: 0,
      lifetimeUpkeepCents: 0,
      lifetimeInterestCents: 0,
      lifetimeProfitCents: 0,
      totalGuestsServed: 0,
      monthlyHistory: [],
      bankruptcyStreakMonths: 0,
    };
  }

  private resetSimulationClocks(seed = 1337): void {
    this.simTimeSeconds = 0;
    this.calendarMonthsElapsed = 0;
    this.physicsAccumSec = 0;
    this.guestAccumSec = 0;
    this.weekAccumSec = 0;
    this.fortnightAccumSec = 0;
    this.monthAccumSec = 0;
    this.monthConstructionCents = 0;
    this.monthDemolishRefundsCents = 0;
    this.monthTicketSalesCents = 0;
    this.monthRideUpkeepCents = 0;
    this.monthLoanInterestCents = 0;
    this.guestSeed = seed;
    this.rng = mulberry32(seed);
  }

  // ==========================================================================
  // GETTERS & SNAPSHOTS
  // ==========================================================================

  get selectedCoaster(): CoasterRuntime | null {
    if (!this.selectedCoasterId) return null;
    return this.coasters.find((c) => c.id === this.selectedCoasterId) ?? null;
  }

  get calendar(): RctCalendarInfo {
    return getRctCalendar(this.calendarMonthsElapsed, this.monthAccumSec);
  }

  get guestCount(): number {
    return this.guests.length;
  }

  get softGuestCap(): number {
    return computeParkSoftGuestCap(this.baseParkGuests, this.coasters);
  }

  get activeChallengeDef(): ChallengeDef | null {
    if (this.mode !== 'challenge' || !this.challengeId) return null;
    return getChallengeDef(this.challengeId) ?? null;
  }

  getBuildCursor(): TrackCursor | null {
    const coaster = this.selectedCoaster;
    if (!coaster) return null;
    if (coaster.pieces.length === 0) {
      return this.buildState.placementOrigin
        ? { ...this.buildState.placementOrigin }
        : null;
    }
    if (coaster.isCircuitClosed) return null;
    const last = coaster.pieces[coaster.pieces.length - 1];
    return { ...last.exit };
  }

  getRenderSnapshot(): RenderSnapshot {
    return {
      simTimeSeconds: this.simTimeSeconds,
      terrain: this.terrain,
      coasters: this.coasters,
      selectedCoasterId: this.selectedCoasterId,
      selectedPieceIndex: this.selectedPieceIndex,
      buildCursor: this.getBuildCursor(),
      ghostPreview: this.buildState.ghostPreview,
    };
  }

  getState(): GameWorldStateSnapshot {
    return {
      mode: this.mode,
      challengeId: this.challengeId,
      challengeStatus: this.challengeStatus,
      simSpeed: this.simSpeed,
      simTimeSeconds: this.simTimeSeconds,
      calendar: this.calendar,
      terrain: this.terrain,
      finance: this.finance,
      coasters: this.coasters,
      selectedCoasterId: this.selectedCoasterId,
      selectedPieceIndex: this.selectedPieceIndex,
      guestCount: this.guestCount,
      softGuestCap: this.softGuestCap,
      sandboxSettings: { ...this.sandboxSettings },
      buildState: { ...this.buildState },
      allowedCoasterTypes: this.allowedCoasterTypes,
      maxCoastersAllowed: this.maxCoastersAllowed,
    };
  }

  // ==========================================================================
  // MODE LIFECYCLE (SANDBOX & CHALLENGES)
  // ==========================================================================

  startSandbox(options?: SandboxOptions): void {
    this.mode = 'sandbox';
    this.challengeId = null;
    this.challengeStatus = null;
    this.keepPlayingAfterWinFlag = false;
    this.allowedCoasterTypes = ALL_COASTER_IDS;
    this.maxCoastersAllowed = 6;
    this.terrain = createParkTerrain(48, 'flat');
    this.coasters = [];
    this.selectedCoasterId = null;
    this.selectedPieceIndex = null;
    this.nextCoasterNum = 1;
    this.totalCrashesEver = 0;

    this.sandboxSettings = {
      infiniteMoney: options?.infiniteMoney ?? true,
      freezeRideAge: options?.freezeRideAge ?? false,
      disableBreakdowns: options?.disableBreakdowns ?? false,
    };

    this.finance = this.createInitialFinance(
      this.sandboxSettings.infiniteMoney,
      5_000_000, // $50,000 when finite
      0,
      5_000_000,
      10,
    );

    this.guestPoolBias = 'normal';
    this.baseParkGuests = 180;
    this.resetSimulationClocks(1337);
    this.guests = createGuestPool(
      this.guestSeed,
      this.baseParkGuests,
      this.guestPoolBias,
    );
    this.buildState = {
      selectedPieceType: 'station',
      chainLift: false,
      brakeSpeedMph: 18,
      placementOrigin: null,
      ghostPreview: null,
      autoCompletePreview: null,
    };
  }

  startChallenge(challengeId: string): void {
    const def = getChallengeDef(challengeId);
    if (!def) {
      throw new Error(`Unknown challenge ID: ${challengeId}`);
    }

    this.mode = 'challenge';
    this.challengeId = def.id;
    this.keepPlayingAfterWinFlag = false;
    this.allowedCoasterTypes = def.allowedCoasterTypes;
    this.maxCoastersAllowed = 6;
    this.terrain = createParkTerrain(def.mapSize, def.terrainPreset);
    this.coasters = [];
    this.selectedCoasterId = null;
    this.selectedPieceIndex = null;
    this.nextCoasterNum = 1;
    this.totalCrashesEver = 0;

    this.sandboxSettings = {
      infiniteMoney: false,
      freezeRideAge: false,
      disableBreakdowns: false,
    };

    this.finance = this.createInitialFinance(
      false,
      def.startingCashCents,
      def.initialLoanCents,
      def.maxLoanCents,
      def.interestRatePct,
    );

    this.guestPoolBias = def.guestPoolBias;
    this.baseParkGuests = def.baseParkGuests;
    this.resetSimulationClocks(2000 + def.index * 101);
    this.guests = createGuestPool(
      this.guestSeed,
      this.baseParkGuests,
      this.guestPoolBias,
    );
    this.challengeStatus = evaluateChallengeStatus(
      def,
      createInitialChallengeStatus(def),
      this.coasters,
      this.finance,
      0,
      0,
      false,
      this.totalCrashesEver,
    );

    this.buildState = {
      selectedPieceType: 'station',
      chainLift: false,
      brakeSpeedMph: 18,
      placementOrigin: null,
      ghostPreview: null,
      autoCompletePreview: null,
    };
  }

  setSandboxOptions(opts: Partial<SandboxOptions>): void {
    if (this.mode !== 'sandbox') return;
    if (opts.infiniteMoney !== undefined) {
      this.sandboxSettings.infiniteMoney = opts.infiniteMoney;
      this.finance.infiniteMoney = opts.infiniteMoney;
      if (!opts.infiniteMoney && this.finance.cashCents <= 0) {
        this.finance.cashCents = 5_000_000;
      }
    }
    if (opts.freezeRideAge !== undefined) {
      this.sandboxSettings.freezeRideAge = opts.freezeRideAge;
    }
    if (opts.disableBreakdowns !== undefined) {
      this.sandboxSettings.disableBreakdowns = opts.disableBreakdowns;
    }
    this.recomputeAllRideValues();
    this.recomputeParkFinanceRates();
    this.refreshGhostPreview();
  }

  setSimSpeed(speed: SimSpeed): void {
    this.simSpeed = speed;
  }

  keepPlayingAfterWin(): void {
    this.keepPlayingAfterWinFlag = true;
  }

  // ==========================================================================
  // COASTER CREATION, SELECTION & BUILDING
  // ==========================================================================

  private getOtherCoasterVoxels(excludeCoasterId: string): TrackVoxel[] {
    const out: TrackVoxel[] = [];
    for (let i = 0; i < this.coasters.length; i++) {
      const c = this.coasters[i];
      if (c.id === excludeCoasterId) continue;
      for (let p = 0; p < c.pieces.length; p++) {
        const voxels = c.pieces[p].voxels;
        for (let v = 0; v < voxels.length; v++) {
          out.push(voxels[v]);
        }
      }
    }
    return out;
  }

  private getOtherCoasterPieces(excludeCoasterId: string): PlacedTrackPiece[] {
    const out: PlacedTrackPiece[] = [];
    for (let i = 0; i < this.coasters.length; i++) {
      const c = this.coasters[i];
      if (c.id === excludeCoasterId) continue;
      for (let p = 0; p < c.pieces.length; p++) {
        out.push(c.pieces[p]);
      }
    }
    return out;
  }

  private getDefaultOriginForType(type: CoasterTypeId): TrackCursor {
    const cfg = getCoasterConfig(type);
    const cx = Math.max(2, Math.floor(this.terrain.mapSize / 2) - 4);
    const cy = Math.max(2, Math.floor(this.terrain.mapSize / 2));
    const groundZ = this.terrain.terrainZ[cx]?.[cy] ?? 0;
    return {
      x: cx,
      y: cy,
      z: groundZ + (cfg.suspended ? 4 : 2),
      heading: 0,
      slope: 0,
      bank: 0,
    };
  }

  createCoaster(
    type: CoasterTypeId,
    name?: string,
  ): { ok: true; coaster: CoasterRuntime } | { ok: false; reason: string } {
    if (!this.allowedCoasterTypes.includes(type)) {
      return {
        ok: false,
        reason: `${getCoasterConfig(type).shortName} coaster is not allowed in this challenge.`,
      };
    }
    if (this.coasters.length >= this.maxCoastersAllowed) {
      return {
        ok: false,
        reason: `Park limit reached (${this.maxCoastersAllowed} coasters max).`,
      };
    }

    const cfg = getCoasterConfig(type);
    const id = `coaster_${this.nextCoasterNum++}`;
    const coasterName =
      (name ?? '').trim() || `${cfg.shortName} ${this.coasters.length + 1}`;
    const defaultOrigin = this.getDefaultOriginForType(type);

    const coaster: CoasterRuntime = {
      id,
      name: coasterName,
      type,
      status: 'closed',
      colors: { ...cfg.defaultColors },
      operatingConfig: {
        numTrains: 1,
        numCarsPerTrain: cfg.defaultCarsPerTrain,
        mode: 'continuous',
        liftSpeedMph: cfg.liftSpeedDefaultMph,
        useCableLift: false,
        loadRule: 'half',
        minWaitSec: 4,
        maxWaitSec: 16,
        ticketPriceCents: cfg.defaultTicketPriceCents,
      },
      origin: { ...defaultOrigin },
      pieces: [],
      isCircuitClosed: false,
      stationLengthTiles: 0,
      totalLengthM: 0,
      blockZones: [],
      trains: [],
      crashParticles: [],
      crashed: false,
      crashReason: null,
      stalled: false,
      ratings: null,
      telemetry: createEmptyTelemetry(cfg.defaultCarsPerTrain),
      economy: createInitialRideEconomy(cfg.defaultTicketPriceCents),
    };

    this.coasters.push(coaster);
    this.selectedCoasterId = coaster.id;
    this.selectedPieceIndex = null;
    this.buildState.selectedPieceType = 'station';
    this.buildState.chainLift = false;
    this.buildState.placementOrigin = { ...defaultOrigin };
    this.buildState.autoCompletePreview = null;
    this.refreshGhostPreview();

    return { ok: true, coaster };
  }

  selectCoaster(coasterId: string | null): void {
    if (coasterId === null) {
      this.selectedCoasterId = null;
      this.selectedPieceIndex = null;
      this.buildState.ghostPreview = null;
      this.buildState.autoCompletePreview = null;
      return;
    }
    const found = this.coasters.find((c) => c.id === coasterId);
    if (!found) return;
    this.selectedCoasterId = found.id;
    this.selectedPieceIndex = null;
    if (found.pieces.length === 0) {
      this.buildState.placementOrigin = { ...found.origin };
      this.buildState.selectedPieceType = 'station';
    } else if (!found.isCircuitClosed) {
      this.buildState.selectedPieceType =
        found.stationLengthTiles < 3 ? 'station' : 'straight';
    }
    this.buildState.autoCompletePreview = null;
    this.refreshGhostPreview();
  }

  selectTrackPieceIndex(coasterId: string, pieceIndex: number | null): void {
    const found = this.coasters.find((c) => c.id === coasterId);
    if (!found) return;
    this.selectedCoasterId = found.id;
    if (
      pieceIndex !== null &&
      pieceIndex >= 0 &&
      pieceIndex < found.pieces.length
    ) {
      this.selectedPieceIndex = pieceIndex;
    } else {
      this.selectedPieceIndex = null;
    }
    this.refreshGhostPreview();
  }

  setBuildOrigin(
    x: number,
    y: number,
    z: number,
    heading?: Heading,
  ): void {
    const coaster = this.selectedCoaster;
    if (!coaster || coaster.pieces.length > 0) return;

    const cfg = getCoasterConfig(coaster.type);
    const sx = Math.max(0, Math.min(this.terrain.mapSize - 1, Math.floor(x)));
    const sy = Math.max(0, Math.min(this.terrain.mapSize - 1, Math.floor(y)));
    const groundZ = this.terrain.terrainZ[sx]?.[sy] ?? 0;
    const minClearZ = groundZ + (cfg.suspended ? 4 : 2);
    const sz = Math.max(minClearZ, Math.floor(z));
    const h: Heading =
      heading ?? this.buildState.placementOrigin?.heading ?? coaster.origin.heading;

    const origin: TrackCursor = {
      x: sx,
      y: sy,
      z: sz,
      heading: h,
      slope: 0,
      bank: 0,
    };
    coaster.origin = { ...origin };
    this.buildState.placementOrigin = origin;
    this.refreshGhostPreview();
  }

  rotateBuildOrigin(dh: -1 | 1): void {
    const coaster = this.selectedCoaster;
    if (!coaster || coaster.pieces.length > 0) return;
    const base =
      this.buildState.placementOrigin ?? this.getDefaultOriginForType(coaster.type);
    const nextHeading = (((base.heading + dh + 4) & 3) as Heading);
    const nextOrigin: TrackCursor = { ...base, heading: nextHeading };
    coaster.origin = { ...nextOrigin };
    this.buildState.placementOrigin = nextOrigin;
    this.refreshGhostPreview();
  }

  setSelectedPieceType(pieceType: TrackPieceType): void {
    this.buildState.selectedPieceType = pieceType;
    this.buildState.autoCompletePreview = null;
    this.refreshGhostPreview();
  }

  setChainLift(enabled: boolean): void {
    this.buildState.chainLift = enabled;
    this.refreshGhostPreview();
  }

  setBrakeSpeedMph(mph: number): void {
    this.buildState.brakeSpeedMph = Math.max(4, Math.min(40, Math.round(mph)));
    this.refreshGhostPreview();
  }

  refreshGhostPreview(): void {
    const coaster = this.selectedCoaster;
    if (!coaster || coaster.isCircuitClosed) {
      this.buildState.ghostPreview = null;
      return;
    }

    const cursor = this.getBuildCursor();
    if (!cursor) {
      this.buildState.ghostPreview = null;
      return;
    }

    const otherVoxels = this.getOtherCoasterVoxels(coaster.id);
    const validation = validatePiecePlacement({
      coasterType: coaster.type,
      pieceType: this.buildState.selectedPieceType,
      cursor,
      terrain: this.terrain,
      existingPieces: coaster.pieces,
      otherVoxels,
      chainLift: this.buildState.chainLift,
      availableCashCents: this.finance.infiniteMoney
        ? Number.POSITIVE_INFINITY
        : this.finance.cashCents,
    });

    // Enforce station-before-track rule cleanly in UI ghost preview
    let valid = validation.valid;
    let reason = validation.reason;
    if (
      valid &&
      this.buildState.selectedPieceType !== 'station' &&
      coaster.stationLengthTiles < 3
    ) {
      valid = false;
      reason = `Build at least 3 station tiles first (${coaster.stationLengthTiles}/3)`;
    } else if (
      valid &&
      this.buildState.selectedPieceType === 'station' &&
      coaster.pieces.length > coaster.stationLengthTiles
    ) {
      valid = false;
      reason = 'Station pieces can only be placed contiguously at the start';
    }

    const startS = coaster.totalLengthM;
    const previewPiece = buildPlacedPiece({
      id: 'ghost_0',
      index: coaster.pieces.length,
      coasterType: coaster.type,
      pieceType: this.buildState.selectedPieceType,
      entryCursor: cursor,
      terrain: this.terrain,
      startS,
      chainLift: this.buildState.chainLift,
      brakeSpeedMph: this.buildState.brakeSpeedMph,
    });

    this.buildState.ghostPreview = {
      pieces: [previewPiece],
      valid,
      reason,
      collidingTiles: validation.collidingTiles,
      costCents: previewPiece.costCents,
    };
  }

  private rebuildCoasterTrackState(
    coaster: CoasterRuntime,
    resetRatings: boolean,
  ): void {
    let startS = 0;
    let stationTiles = 0;
    let countingStation = true;
    for (let i = 0; i < coaster.pieces.length; i++) {
      const piece = coaster.pieces[i];
      piece.index = i;
      piece.startS = startS;
      startS += piece.lengthM;
      if (countingStation && piece.type === 'station') {
        stationTiles++;
      } else {
        countingStation = false;
      }
    }

    coaster.totalLengthM = startS;
    coaster.stationLengthTiles = stationTiles;
    if (coaster.pieces.length > 0) {
      coaster.origin = { ...coaster.pieces[0].entry };
    }

    const circuit = validateCircuit(coaster.pieces);
    coaster.isCircuitClosed = circuit.isClosed;
    coaster.blockZones = circuit.blockZones;

    // Shelter & proximity analysis
    const otherPieces = this.getOtherCoasterPieces(coaster.id);
    const env = analyzeTrackEnvironment(coaster.pieces, otherPieces);
    const shelteredSet = new Set(env.shelteredPieceIndices);
    for (let i = 0; i < coaster.pieces.length; i++) {
      coaster.pieces[i].isSheltered = shelteredSet.has(i);
    }

    if (resetRatings) {
      coaster.ratings = null;
      coaster.economy.rideValueCents = null;
      coaster.economy.maxWillingPriceCents = null;
      coaster.economy.goodValuePriceCents = null;
      coaster.telemetry = createEmptyTelemetry(
        coaster.operatingConfig.numCarsPerTrain,
      );
    }

    coaster.telemetry.lengthM = coaster.totalLengthM;
    coaster.telemetry.shelteredLengthM = env.shelteredLengthM;
    coaster.telemetry.numShelteredSections = env.numShelteredSections;
    coaster.telemetry.bankedUnderShelter = env.bankedUnderShelter;
    coaster.telemetry.proximityScore = env.proximityScore;

    // Clamp train count & cars to valid limits for updated track
    const cfg = getCoasterConfig(coaster.type);
    const stationEndS = stationTiles * 3.0;
    const maxCarsForStation =
      stationTiles > 0
        ? Math.max(
            cfg.minCarsPerTrain,
            Math.floor(Math.max(0, stationEndS - 0.5) / 2.65) + 1,
          )
        : cfg.maxCarsPerTrain;
    coaster.operatingConfig.numCarsPerTrain = Math.max(
      cfg.minCarsPerTrain,
      Math.min(
        cfg.maxCarsPerTrain,
        maxCarsForStation,
        coaster.operatingConfig.numCarsPerTrain,
      ),
    );
    coaster.telemetry.numCarsPerTrain = coaster.operatingConfig.numCarsPerTrain;

    const maxSafe = coaster.isCircuitClosed
      ? getMaxSafeTrains(
          coaster.type,
          coaster.blockZones,
          coaster.operatingConfig.mode,
          coaster.stationLengthTiles,
          coaster.operatingConfig.numCarsPerTrain,
          coaster.totalLengthM,
        )
      : 1;
    coaster.operatingConfig.numTrains = Math.max(
      1,
      Math.min(maxSafe, coaster.operatingConfig.numTrains),
    );

    if (coaster.status !== 'closed' && !coaster.isCircuitClosed) {
      coaster.status = 'closed';
    }
    resetCoasterPhysics(coaster);
    recomputeRideThroughputAndProfit(coaster);
    this.recomputeAllRideValues();
    this.recomputeParkFinanceRates();
  }

  placeSelectedPiece(): { ok: boolean; reason: string | null } {
    const coaster = this.selectedCoaster;
    if (!coaster) {
      return { ok: false, reason: 'No coaster selected' };
    }
    if (coaster.isCircuitClosed) {
      return { ok: false, reason: 'Track circuit is already closed' };
    }
    if (coaster.status !== 'closed') {
      return { ok: false, reason: 'Close ride before modifying track' };
    }

    this.refreshGhostPreview();
    const preview = this.buildState.ghostPreview;
    if (!preview || !preview.valid || preview.pieces.length === 0) {
      return {
        ok: false,
        reason: preview?.reason ?? 'Invalid track placement',
      };
    }

    const cursor = this.getBuildCursor();
    if (!cursor) {
      return { ok: false, reason: 'Tap terrain to place station start' };
    }

    const placed = buildPlacedPiece({
      id: `${coaster.id}_p_${coaster.pieces.length}`,
      index: coaster.pieces.length,
      coasterType: coaster.type,
      pieceType: this.buildState.selectedPieceType,
      entryCursor: cursor,
      terrain: this.terrain,
      startS: coaster.totalLengthM,
      chainLift: this.buildState.chainLift,
      brakeSpeedMph: this.buildState.brakeSpeedMph,
    });

    if (!this.finance.infiniteMoney) {
      this.finance.cashCents -= placed.costCents;
    }
    this.monthConstructionCents += placed.costCents;
    coaster.economy.totalBuildCostCents += placed.costCents;
    coaster.pieces.push(placed);
    this.selectedPieceIndex = placed.index;
    this.buildState.autoCompletePreview = null;

    this.rebuildCoasterTrackState(coaster, true);

    // Helpful auto-advance from station -> straight once 3+ station tiles placed
    if (
      this.buildState.selectedPieceType === 'station' &&
      coaster.stationLengthTiles >= 3 &&
      coaster.pieces.length === coaster.stationLengthTiles
    ) {
      // Keep station selected if user is extending station, or they can switch;
      // actually keeping selectedPieceType unchanged makes placing 4-6 station tiles intuitive!
    }

    this.refreshGhostPreview();
    return { ok: true, reason: null };
  }

  undoLastPiece(): { ok: boolean; refundedCents: MoneyCents } {
    const coaster = this.selectedCoaster;
    if (!coaster || coaster.pieces.length === 0) {
      return { ok: false, refundedCents: 0 };
    }

    if (coaster.status !== 'closed') {
      this.setRideStatus(coaster.id, 'closed');
    }

    const removed = coaster.pieces.pop()!;
    const refund = calculatePieceRefundCents(
      removed.costCents,
      coaster.economy.everBeenOpened,
    );

    if (!this.finance.infiniteMoney) {
      this.finance.cashCents += refund;
    }
    this.monthDemolishRefundsCents += refund;
    coaster.economy.totalBuildCostCents = Math.max(
      0,
      coaster.economy.totalBuildCostCents - removed.costCents,
    );

    this.selectedPieceIndex =
      coaster.pieces.length > 0 ? coaster.pieces.length - 1 : null;
    this.buildState.autoCompletePreview = null;
    if (coaster.pieces.length === 0) {
      this.buildState.placementOrigin = { ...coaster.origin };
      this.buildState.selectedPieceType = 'station';
    }

    this.rebuildCoasterTrackState(coaster, true);
    this.refreshGhostPreview();
    return { ok: true, refundedCents: refund };
  }

  deleteSinglePiece(pieceIndex: number): {
    ok: boolean;
    refundedCents: MoneyCents;
    reason?: string;
  } {
    const coaster = this.selectedCoaster;
    if (!coaster) return { ok: false, refundedCents: 0, reason: 'No coaster selected.' };
    if (coaster.status !== 'closed') {
      return { ok: false, refundedCents: 0, reason: 'Close the ride before deleting a section.' };
    }
    if (pieceIndex < 0 || pieceIndex >= coaster.pieces.length) {
      return { ok: false, refundedCents: 0, reason: 'Invalid track section.' };
    }
    if (pieceIndex === coaster.pieces.length - 1) {
      return this.undoLastPiece();
    }
    const [removed] = coaster.pieces.splice(pieceIndex, 1);
    for (let i = 0; i < coaster.pieces.length; i++) {
      coaster.pieces[i].index = i;
    }
    const refund = Math.round(removed.costCents * 0.7);
    if (!this.finance.infiniteMoney) {
      this.finance.cashCents += refund;
    }
    this.monthDemolishRefundsCents += refund;
    coaster.isCircuitClosed = false;
    coaster.ratings = null;
    coaster.trains = [];
    this.buildState.placementOrigin = { ...removed.entry };
    this.selectedPieceIndex =
      coaster.pieces.length > 0 ? Math.min(pieceIndex, coaster.pieces.length - 1) : null;
    return { ok: true, refundedCents: refund };
  }

  demolishBackToPiece(pieceIndex: number): {
    ok: boolean;
    refundedCents: MoneyCents;
  } {
    const coaster = this.selectedCoaster;
    if (
      !coaster ||
      pieceIndex < 0 ||
      pieceIndex >= coaster.pieces.length
    ) {
      return { ok: false, refundedCents: 0 };
    }

    if (coaster.status !== 'closed') {
      this.setRideStatus(coaster.id, 'closed');
    }

    const removed = coaster.pieces.splice(pieceIndex);
    let refund = 0;
    let removedBuildCost = 0;
    for (let i = 0; i < removed.length; i++) {
      refund += calculatePieceRefundCents(
        removed[i].costCents,
        coaster.economy.everBeenOpened,
      );
      removedBuildCost += removed[i].costCents;
    }

    if (!this.finance.infiniteMoney) {
      this.finance.cashCents += refund;
    }
    this.monthDemolishRefundsCents += refund;
    coaster.economy.totalBuildCostCents = Math.max(
      0,
      coaster.economy.totalBuildCostCents - removedBuildCost,
    );

    this.selectedPieceIndex =
      coaster.pieces.length > 0 ? coaster.pieces.length - 1 : null;
    if (coaster.pieces.length === 0) {
      this.buildState.placementOrigin = { ...coaster.origin };
      this.buildState.selectedPieceType = 'station';
    }

    this.rebuildCoasterTrackState(coaster, true);
    this.refreshGhostPreview();
    return { ok: true, refundedCents: refund };
  }

  private evacuateCoasterGuests(coasterId: string): void {
    for (let i = 0; i < this.guests.length; i++) {
      const g = this.guests[i];
      if (g.targetCoasterId === coasterId) {
        g.state = 'wandering';
        g.targetCoasterId = null;
        g.queueWaitSec = 0;
      }
    }
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (coaster) {
      coaster.economy.queueGuestIds = [];
    }
  }

  demolishCoaster(coasterId?: string): {
    ok: boolean;
    refundedCents: MoneyCents;
  } {
    const targetId = coasterId ?? this.selectedCoasterId;
    if (!targetId) return { ok: false, refundedCents: 0 };

    const idx = this.coasters.findIndex((c) => c.id === targetId);
    if (idx === -1) return { ok: false, refundedCents: 0 };

    const coaster = this.coasters[idx];
    const refund = calculateCoasterRefundCents(coaster);
    if (!this.finance.infiniteMoney) {
      this.finance.cashCents += refund;
    }
    this.monthDemolishRefundsCents += refund;

    this.evacuateCoasterGuests(coaster.id);
    this.coasters.splice(idx, 1);

    if (this.selectedCoasterId === coaster.id) {
      this.selectedCoasterId = this.coasters[0]?.id ?? null;
      this.selectedPieceIndex = null;
    }
    if (this.selectedCoasterId === null) {
      this.buildState.placementOrigin = null;
      this.buildState.selectedPieceType = 'station';
      this.buildState.chainLift = false;
    }
    this.buildState.autoCompletePreview = null;

    this.recomputeAllRideValues();
    this.recomputeParkFinanceRates();
    this.refreshGhostPreview();
    return { ok: true, refundedCents: refund };
  }

  previewAutoComplete(): AutoCompleteResult {
    const coaster = this.selectedCoaster;
    if (!coaster) {
      return {
        reachable: false,
        reason: 'No coaster selected',
        pieces: [],
        totalCostCents: 0,
      };
    }
    if (coaster.isCircuitClosed) {
      return {
        reachable: false,
        reason: 'Circuit is already closed',
        pieces: [],
        totalCostCents: 0,
      };
    }
    const otherVoxels = this.getOtherCoasterVoxels(coaster.id);
    const maxBudget = this.finance.infiniteMoney
      ? Number.POSITIVE_INFINITY
      : this.finance.cashCents;
    const res = solveAutoComplete(
      coaster.type,
      coaster.pieces,
      this.terrain,
      otherVoxels,
      maxBudget,
    );
    this.buildState.autoCompletePreview = res;
    if (res.reachable && res.pieces.length > 0) {
      this.buildState.ghostPreview = {
        pieces: res.pieces,
        valid: true,
        reason: null,
        collidingTiles: [],
        costCents: res.totalCostCents,
      };
    } else {
      this.buildState.ghostPreview = {
        pieces: [],
        valid: false,
        reason: res.reason ?? 'Auto-complete could not close circuit',
        collidingTiles: [],
        costCents: 0,
      };
    }
    return res;
  }

  commitAutoComplete(): {
    ok: boolean;
    reason: string | null;
    costCents: MoneyCents;
  } {
    const coaster = this.selectedCoaster;
    if (!coaster) {
      return { ok: false, reason: 'No coaster selected', costCents: 0 };
    }
    if (coaster.status !== 'closed') {
      return {
        ok: false,
        reason: 'Close ride before modifying track',
        costCents: 0,
      };
    }

    const res = this.previewAutoComplete();
    if (!res.reachable || res.pieces.length === 0) {
      return {
        ok: false,
        reason: res.reason ?? 'Auto-complete failed',
        costCents: 0,
      };
    }

    if (!this.finance.infiniteMoney && this.finance.cashCents < res.totalCostCents) {
      return {
        ok: false,
        reason: 'Insufficient funds for Auto-Complete',
        costCents: res.totalCostCents,
      };
    }

    if (!this.finance.infiniteMoney) {
      this.finance.cashCents -= res.totalCostCents;
    }
    this.monthConstructionCents += res.totalCostCents;
    coaster.economy.totalBuildCostCents += res.totalCostCents;

    for (let i = 0; i < res.pieces.length; i++) {
      const p = res.pieces[i];
      coaster.pieces.push({
        ...p,
        id: `${coaster.id}_p_${coaster.pieces.length}`,
      });
    }

    this.buildState.autoCompletePreview = null;
    this.rebuildCoasterTrackState(coaster, true);
    this.refreshGhostPreview();
    return { ok: true, reason: null, costCents: res.totalCostCents };
  }

  setCoasterColors(coasterId: string, colors: Partial<CoasterColors>): void {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return;
    coaster.colors = { ...coaster.colors, ...colors };
  }

  renameCoaster(coasterId: string, name: string): void {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return;
    const trimmed = name.trim();
    if (trimmed.length > 0) {
      coaster.name = trimmed.slice(0, 48);
    }
  }

  // ==========================================================================
  // RIDE OPERATIONS, CRASH RECOVERY & BUSINESS CONTROLS
  // ==========================================================================

  setRideStatus(
    coasterId: string,
    status: RideStatus,
  ): { ok: boolean; reason: string | null } {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) {
      return { ok: false, reason: 'Coaster not found' };
    }

    const hasFlyingOff = coaster.trains.some((t) => t.status === 'flying_off');

    if (status === 'open') {
      if (coaster.crashed || hasFlyingOff) {
        return {
          ok: false,
          reason: 'Reset crash and retest before opening ride',
        };
      }
      if (coaster.stalled) {
        return { ok: false, reason: 'Reset stalled train before opening ride' };
      }
      if (!coaster.isCircuitClosed) {
        return { ok: false, reason: 'Complete closed circuit before opening' };
      }
      const prevStatus = coaster.status;
      coaster.status = 'open';
      coaster.economy.everBeenOpened = true;
      if (prevStatus === 'closed') {
        coaster.economy.elapsedOpenSec = 0;
        coaster.economy.customerBucketElapsedSec = 0;
        coaster.economy.customerHistory10.fill(0);
        resetCoasterPhysics(coaster);
      }
    } else if (status === 'testing') {
      if (coaster.crashed || hasFlyingOff) {
        return { ok: false, reason: 'Reset crash before testing' };
      }
      if (coaster.pieces.length === 0) {
        return { ok: false, reason: 'Place track before testing' };
      }
      const prevStatus = coaster.status;
      coaster.status = 'testing';
      if (prevStatus === 'closed' || coaster.stalled) {
        resetCoasterPhysics(coaster);
      }
    } else {
      coaster.status = 'closed';
      coaster.stalled = false;
      coaster.economy.elapsedOpenSec = 0;
      coaster.economy.customerBucketElapsedSec = 0;
      coaster.economy.customerHistory10.fill(0);
      this.evacuateCoasterGuests(coaster.id);
      if (!coaster.crashed) {
        resetCoasterPhysics(coaster);
      }
    }

    this.recomputeAllRideValues();
    recomputeRideThroughputAndProfit(coaster);
    this.recomputeParkFinanceRates();
    return { ok: true, reason: null };
  }

  resetCoasterCrashOrStall(coasterId: string): void {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return;
    coaster.crashed = false;
    coaster.crashReason = null;
    coaster.stalled = false;
    coaster.crashParticles = [];
    coaster.status = 'closed';
    coaster.economy.breakdown = 'none';
    coaster.economy.breakdownRepairTimerSec = 0;
    this.evacuateCoasterGuests(coaster.id);
    resetCoasterPhysics(coaster);
    this.recomputeAllRideValues();
    recomputeRideThroughputAndProfit(coaster);
    this.recomputeParkFinanceRates();
  }

  setTicketPriceCents(coasterId: string, cents: MoneyCents): void {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return;
    const clamped = clampTicketPriceCents(cents);
    if (clamped !== coaster.economy.ticketPriceCents) {
      coaster.economy.ticketPriceCents = clamped;
      coaster.operatingConfig.ticketPriceCents = clamped;
      clearCoasterThoughtsByType(coaster, ['bad_value', 'good_value']);
      recomputeRideThroughputAndProfit(coaster);
      this.recomputeParkFinanceRates();
    }
  }

  stepTicketPrice(coasterId: string, deltaSteps: number): MoneyCents {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return 0;
    const next = clampTicketPriceCents(
      coaster.economy.ticketPriceCents + deltaSteps * TICKET_STEP_CENTS,
    );
    this.setTicketPriceCents(coasterId, next);
    return coaster.economy.ticketPriceCents;
  }

  setOperatingConfig(
    coasterId: string,
    patch: Partial<CoasterOperatingConfig>,
  ): { ok: boolean; reason: string | null } {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return { ok: false, reason: 'Coaster not found' };

    if (
      coaster.status !== 'closed' &&
      (patch.numTrains !== undefined ||
        patch.numCarsPerTrain !== undefined ||
        patch.mode !== undefined)
    ) {
      return {
        ok: false,
        reason: 'Close ride before modifying trains, cars, or operating mode',
      };
    }

    const cfg = getCoasterConfig(coaster.type);
    const nextMode = patch.mode ?? coaster.operatingConfig.mode;
    const nextUseCable =
      patch.useCableLift !== undefined
        ? Boolean(patch.useCableLift) && cfg.hasCableLift
        : coaster.operatingConfig.useCableLift;

    const stationEndS = coaster.stationLengthTiles * 3.0;
    const maxCarsForStation =
      coaster.stationLengthTiles > 0
        ? Math.max(
            cfg.minCarsPerTrain,
            Math.floor(Math.max(0, stationEndS - 0.5) / 2.65) + 1,
          )
        : cfg.maxCarsPerTrain;

    const rawCars =
      patch.numCarsPerTrain !== undefined && Number.isFinite(patch.numCarsPerTrain)
        ? Math.floor(patch.numCarsPerTrain)
        : coaster.operatingConfig.numCarsPerTrain;
    const nextCars = Math.max(
      cfg.minCarsPerTrain,
      Math.min(cfg.maxCarsPerTrain, maxCarsForStation, rawCars),
    );

    const maxSafe = coaster.isCircuitClosed
      ? getMaxSafeTrains(
          coaster.type,
          coaster.blockZones,
          nextMode,
          coaster.stationLengthTiles,
          nextCars,
          coaster.totalLengthM,
        )
      : 1;

    const rawTrains =
      patch.numTrains !== undefined && Number.isFinite(patch.numTrains)
        ? Math.floor(patch.numTrains)
        : coaster.operatingConfig.numTrains;
    const nextTrains = Math.max(1, Math.min(maxSafe, rawTrains));

    const liftMin =
      nextUseCable && cfg.cableLiftSpeedMinMph !== null
        ? cfg.cableLiftSpeedMinMph
        : cfg.liftSpeedMinMph;
    const liftMax =
      nextUseCable && cfg.cableLiftSpeedMaxMph !== null
        ? cfg.cableLiftSpeedMaxMph
        : cfg.liftSpeedMaxMph;
    const rawLift =
      patch.liftSpeedMph !== undefined && Number.isFinite(patch.liftSpeedMph)
        ? patch.liftSpeedMph
        : coaster.operatingConfig.liftSpeedMph;
    const nextLift = Math.max(liftMin, Math.min(liftMax, rawLift));

    const rawMinWait =
      patch.minWaitSec !== undefined && Number.isFinite(patch.minWaitSec)
        ? patch.minWaitSec
        : coaster.operatingConfig.minWaitSec;
    const nextMinWait = Math.max(0, Math.min(60, rawMinWait));

    const rawMaxWait =
      patch.maxWaitSec !== undefined && Number.isFinite(patch.maxWaitSec)
        ? patch.maxWaitSec
        : coaster.operatingConfig.maxWaitSec;
    const nextMaxWait = Math.max(
      nextMinWait,
      Math.max(2, Math.min(120, rawMaxWait)),
    );

    coaster.operatingConfig = {
      ...coaster.operatingConfig,
      ...patch,
      mode: nextMode,
      useCableLift: nextUseCable,
      numCarsPerTrain: nextCars,
      numTrains: nextTrains,
      liftSpeedMph: nextLift,
      minWaitSec: nextMinWait,
      maxWaitSec: nextMaxWait,
      ticketPriceCents: coaster.economy.ticketPriceCents,
    };
    coaster.telemetry.numCarsPerTrain = nextCars;

    if (coaster.status === 'closed') {
      resetCoasterPhysics(coaster);
    }
    recomputeRideThroughputAndProfit(coaster);
    this.recomputeParkFinanceRates();

    return { ok: true, reason: null };
  }

  setInspectionInterval(
    coasterId: string,
    intervalMin: 10 | 20 | 30 | 45 | 60 | 0,
  ): void {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return;
    coaster.economy.inspectionIntervalMin = intervalMin;
  }

  callMechanic(coasterId: string): void {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) return;
    if (coaster.economy.breakdown !== 'none') {
      coaster.economy.breakdownRepairTimerSec = Math.min(
        coaster.economy.breakdownRepairTimerSec,
        3.0,
      );
    } else {
      coaster.economy.reliabilityPct = Math.min(
        100,
        Math.max(coaster.economy.reliabilityPct, 90) + 10,
      );
      coaster.economy.timeSinceInspectionSec = 0;
    }
  }

  refurbishCoaster(coasterId: string): {
    ok: boolean;
    reason: string | null;
    costCents: MoneyCents;
  } {
    const coaster = this.coasters.find((c) => c.id === coasterId);
    if (!coaster) {
      return { ok: false, reason: 'Coaster not found', costCents: 0 };
    }
    const costCents = calculateRefurbishCostCents(
      coaster.economy.totalBuildCostCents,
    );
    if (!this.finance.infiniteMoney && this.finance.cashCents < costCents) {
      return {
        ok: false,
        reason: 'Insufficient funds to refurbish coaster',
        costCents,
      };
    }

    if (!this.finance.infiniteMoney) {
      this.finance.cashCents -= costCents;
    }
    this.monthConstructionCents += costCents;

    coaster.economy.ageMonths = 0;
    const phaseInfo = getRideAgePhase(0);
    coaster.economy.agePhase = phaseInfo.phase;
    coaster.economy.ageMultiplierLabel = phaseInfo.multiplierLabel;
    coaster.economy.reliabilityPct = 100;
    coaster.economy.breakdown = 'none';
    coaster.economy.breakdownRepairTimerSec = 0;

    this.recomputeAllRideValues();
    return { ok: true, reason: null, costCents };
  }

  // ==========================================================================
  // FINANCE & LOAN ACTIONS
  // ==========================================================================

  canBorrowLoan(steps = 1): boolean {
    if (this.finance.infiniteMoney) return false;
    if (!Number.isFinite(steps) || steps < 1) return false;
    const delta = Math.floor(steps) * LOAN_STEP_CENTS;
    return this.finance.loanCents + delta <= this.finance.maxLoanCents;
  }

  canRepayLoan(steps = 1): boolean {
    if (this.finance.infiniteMoney) return false;
    if (!Number.isFinite(steps) || steps < 1) return false;
    const delta = Math.floor(steps) * LOAN_STEP_CENTS;
    return this.finance.loanCents >= delta && this.finance.cashCents >= delta;
  }

  borrowLoan(steps = 1): { ok: boolean; reason: string | null } {
    if (this.finance.infiniteMoney) {
      return { ok: false, reason: 'Loans disabled in Infinite Money mode' };
    }
    if (!Number.isFinite(steps) || steps < 1) {
      return { ok: false, reason: 'Invalid loan step count' };
    }
    const delta = Math.floor(steps) * LOAN_STEP_CENTS;
    if (this.finance.loanCents + delta > this.finance.maxLoanCents) {
      return { ok: false, reason: 'Maximum bank loan limit reached' };
    }
    this.finance.loanCents += delta;
    this.finance.cashCents += delta;
    this.recomputeParkFinanceRates();
    return { ok: true, reason: null };
  }

  repayLoan(steps = 1): { ok: boolean; reason: string | null } {
    if (this.finance.infiniteMoney) {
      return { ok: false, reason: 'Loans disabled in Infinite Money mode' };
    }
    if (!Number.isFinite(steps) || steps < 1) {
      return { ok: false, reason: 'Invalid loan step count' };
    }
    const delta = Math.floor(steps) * LOAN_STEP_CENTS;
    if (this.finance.loanCents < delta) {
      return { ok: false, reason: 'Loan balance is already lower than repayment' };
    }
    if (this.finance.cashCents < delta) {
      return { ok: false, reason: 'Insufficient cash to repay loan' };
    }
    this.finance.loanCents -= delta;
    this.finance.cashCents -= delta;
    this.recomputeParkFinanceRates();
    return { ok: true, reason: null };
  }

  repayAllLoan(): { ok: boolean; reason: string | null } {
    if (this.finance.infiniteMoney) {
      return { ok: false, reason: 'Loans disabled in Infinite Money mode' };
    }
    if (this.finance.loanCents === 0) {
      return { ok: true, reason: null };
    }
    if (this.finance.cashCents < this.finance.loanCents) {
      return { ok: false, reason: 'Insufficient cash to pay off entire loan' };
    }
    this.finance.cashCents -= this.finance.loanCents;
    this.finance.loanCents = 0;
    this.recomputeParkFinanceRates();
    return { ok: true, reason: null };
  }

  // ==========================================================================
  // RECOMPUTE RIDE VALUES & PARK FINANCE LEDGER
  // ==========================================================================

  private recomputeAllRideValues(): void {
    const openCounts = new Map<CoasterTypeId, number>();
    for (let i = 0; i < this.coasters.length; i++) {
      const c = this.coasters[i];
      if (c.status === 'open') {
        openCounts.set(c.type, (openCounts.get(c.type) ?? 0) + 1);
      }
    }

    for (let i = 0; i < this.coasters.length; i++) {
      const c = this.coasters[i];
      const phaseInfo = getRideAgePhase(c.economy.ageMonths);
      c.economy.agePhase = phaseInfo.phase;
      c.economy.ageMultiplierLabel = phaseInfo.multiplierLabel;

      const sameCount =
        c.status === 'open' ? (openCounts.get(c.type) ?? 1) : 1;
      const val = calculateRideValueCents(
        c.type,
        c.ratings,
        c.economy.ageMonths,
        sameCount,
        { ageDecayDisabled: this.sandboxSettings.freezeRideAge },
      );
      c.economy.rideValueCents = val;
      c.economy.maxWillingPriceCents = val !== null ? val * 2 : null;
      c.economy.goodValuePriceCents =
        val !== null ? Math.floor(val / 2) : null;
    }
  }

  private recomputeParkFinanceRates(): void {
    let ticketRevHr = 0;
    let upkeepHr = 0;
    for (let i = 0; i < this.coasters.length; i++) {
      const c = this.coasters[i];
      recomputeRideThroughputAndProfit(c);
      ticketRevHr += c.economy.incomePerHourCents;
      upkeepHr += c.economy.hourlyUpkeepCents;
    }
    const interestHr = this.finance.infiniteMoney
      ? 0
      : calculateHourlyInterestCents(
          this.finance.loanCents,
          this.finance.interestRatePct,
        );

    this.finance.ticketRevenuePerHourCents = ticketRevHr;
    this.finance.runningCostPerHourCents = upkeepHr;
    this.finance.loanInterestPerHourCents = interestHr;
    this.finance.netProfitPerHourCents = ticketRevHr - upkeepHr - interestHr;
  }

  // ==========================================================================
  // SIMULATION STEPPING
  // ==========================================================================

  step(realDtSec: number): PhysicsAudioCue[] {
    const safeRealDt = Number.isFinite(realDtSec)
      ? Math.max(0, Math.min(0.05, realDtSec))
      : 0;
    if (this.simSpeed === 0 || safeRealDt <= 0) {
      return [];
    }

    const simDt = safeRealDt * this.simSpeed;
    this.simTimeSeconds += simDt;

    const allAudioCues: PhysicsAudioCue[] = [];

    // 1. Fixed-timestep physics (1/60s ticks)
    this.physicsAccumSec += simDt;
    const maxPhysicsSteps = 20;
    let stepsRun = 0;
    while (
      this.physicsAccumSec >= PHYSICS_FIXED_DT &&
      stepsRun < maxPhysicsSteps
    ) {
      this.physicsAccumSec -= PHYSICS_FIXED_DT;
      stepsRun++;

      for (let i = 0; i < this.coasters.length; i++) {
        const coaster = this.coasters[i];
        const hasFlying = coaster.trains.some((t) => t.status === 'flying_off');
        if (
          coaster.status === 'closed' &&
          coaster.crashParticles.length === 0 &&
          !hasFlying
        ) {
          continue;
        }

        const events = stepCoasterPhysics(
          coaster,
          this.terrain,
          PHYSICS_FIXED_DT,
          {
            queueLength: coaster.economy.queueGuestIds.length,
            onDispatch: (_trainId, capacity) => {
              const res = onTrainBoardAndDispatch(
                coaster,
                capacity,
                this.guests,
                this.finance,
                this.simTimeSeconds,
              );
              this.monthTicketSalesCents += res.revenueCents;
              return res.boarded;
            },
          },
        );

        for (let u = 0; u < events.unloadedTrains.length; u++) {
          onTrainUnload(
            coaster,
            events.unloadedTrains[u].ridersUnloaded,
            this.guests,
            this.simTimeSeconds,
            this.rng,
          );
        }

        if (events.completedLaps.length > 0) {
          if (
            coaster.economy.crashPenaltyCounter > 0 &&
            coaster.status === 'testing'
          ) {
            coaster.economy.crashPenaltyCounter =
              coaster.economy.crashPenaltyCounter <= 2
                ? 0
                : Math.floor(coaster.economy.crashPenaltyCounter / 2);
            if (coaster.economy.crashPenaltyCounter === 0) {
              clearCoasterThoughtsByType(coaster, ['not_safe']);
            }
          }
          this.recomputeAllRideValues();
        }

        for (let c = 0; c < events.crashes.length; c++) {
          const crash = events.crashes[c];
          this.evacuateCoasterGuests(coaster.id);
          coaster.economy.totalCrashesEver += 1;
          this.totalCrashesEver += 1;
          coaster.economy.crashPenaltyCounter = crash.ridersAboard > 0 ? 8 : 2;
          recordCoasterThought(coaster, 'not_safe', this.simTimeSeconds);
          this.recomputeAllRideValues();
        }

        for (let a = 0; a < events.audioCues.length; a++) {
          allAudioCues.push(events.audioCues[a]);
        }
      }
    }

    // 2. Guests, queues, open throughput buckets & reliability
    this.guestAccumSec += simDt;
    if (this.guestAccumSec >= 0.25) {
      const gDt = this.guestAccumSec;
      this.guestAccumSec = 0;
      stepParkGuestsAndQueues(
        this.guests,
        this.coasters,
        this.guestPoolBias,
        this.baseParkGuests,
        gDt,
        this.simTimeSeconds,
        this.rng,
      );
    }

    for (let i = 0; i < this.coasters.length; i++) {
      const coaster = this.coasters[i];
      if (coaster.status === 'open') {
        coaster.economy.elapsedOpenSec += simDt;
        coaster.economy.customerBucketElapsedSec += simDt;
        if (coaster.economy.customerBucketElapsedSec >= 30) {
          coaster.economy.customerBucketElapsedSec -= 30;
          rollCustomerHistoryBucket(coaster);
        }
      }
      stepRideReliabilityAndBreakdowns(
        coaster,
        simDt,
        this.sandboxSettings.disableBreakdowns,
        this.rng,
      );
    }

    // 3. RCT Weekly Interest (60s)
    this.weekAccumSec += simDt;
    while (this.weekAccumSec >= WEEK_SECONDS) {
      this.weekAccumSec -= WEEK_SECONDS;
      if (!this.finance.infiniteMoney && this.finance.loanCents > 0) {
        const interest = calculateWeeklyInterestCents(
          this.finance.loanCents,
          this.finance.interestRatePct,
        );
        if (interest > 0) {
          this.finance.cashCents -= interest;
          this.finance.lifetimeInterestCents += interest;
          this.finance.lifetimeProfitCents -= interest;
          this.monthLoanInterestCents += interest;
        }
      }
    }

    // 4. RCT Fortnight Upkeep & Crash Stigma Decay (120s)
    this.fortnightAccumSec += simDt;
    while (this.fortnightAccumSec >= FORTNIGHT_SECONDS) {
      this.fortnightAccumSec -= FORTNIGHT_SECONDS;
      for (let i = 0; i < this.coasters.length; i++) {
        const c = this.coasters[i];
        const { fortnightChargeCents } = calculateRideUpkeepCents(c);
        if (!this.finance.infiniteMoney && fortnightChargeCents > 0) {
          this.finance.cashCents -= fortnightChargeCents;
          this.finance.lifetimeUpkeepCents += fortnightChargeCents;
          this.finance.lifetimeProfitCents -= fortnightChargeCents;
          c.economy.lifetimeUpkeepCents += fortnightChargeCents;
          c.economy.lifetimeProfitCents =
            c.economy.lifetimeRevenueCents - c.economy.lifetimeUpkeepCents;
          this.monthRideUpkeepCents += fortnightChargeCents;
        }
        if (c.economy.crashPenaltyCounter > 0) {
          c.economy.crashPenaltyCounter = Math.max(
            0,
            c.economy.crashPenaltyCounter - 1,
          );
          if (c.economy.crashPenaltyCounter === 0) {
            clearCoasterThoughtsByType(c, ['not_safe']);
          }
        }
      }
    }

    // 5. RCT Month Roll & Ride Aging (240s)
    this.monthAccumSec += simDt;
    while (this.monthAccumSec >= MONTH_SECONDS) {
      this.monthAccumSec -= MONTH_SECONDS;
      const calBefore = getRctCalendar(this.calendarMonthsElapsed, 0);
      const row: MonthlyFinanceRow = {
        year: calBefore.year,
        month: calBefore.month,
        constructionCents: this.monthConstructionCents,
        demolishRefundsCents: this.monthDemolishRefundsCents,
        ticketSalesCents: this.monthTicketSalesCents,
        rideUpkeepCents: this.monthRideUpkeepCents,
        loanInterestCents: this.monthLoanInterestCents,
        netCashflowCents:
          this.monthTicketSalesCents +
          this.monthDemolishRefundsCents -
          this.monthConstructionCents -
          this.monthRideUpkeepCents -
          this.monthLoanInterestCents,
      };
      this.finance.monthlyHistory.push(row);
      if (this.finance.monthlyHistory.length > MONTHS_PER_YEAR) {
        this.finance.monthlyHistory.shift();
      }
      this.monthConstructionCents = 0;
      this.monthDemolishRefundsCents = 0;
      this.monthTicketSalesCents = 0;
      this.monthRideUpkeepCents = 0;
      this.monthLoanInterestCents = 0;

      this.calendarMonthsElapsed += 1;

      if (!this.sandboxSettings.freezeRideAge) {
        for (let i = 0; i < this.coasters.length; i++) {
          this.coasters[i].economy.ageMonths += 1;
        }
      }

      if (
        !this.finance.infiniteMoney &&
        this.finance.cashCents < -200_000 &&
        this.finance.loanCents >= this.finance.maxLoanCents
      ) {
        this.finance.bankruptcyStreakMonths += 1;
      } else {
        this.finance.bankruptcyStreakMonths = 0;
      }

      this.recomputeAllRideValues();
    }

    this.recomputeParkFinanceRates();

    // 6. Challenge evaluation
    if (this.mode === 'challenge' && this.challengeId && this.challengeStatus) {
      const def = getChallengeDef(this.challengeId);
      if (def) {
        this.challengeStatus = evaluateChallengeStatus(
          def,
          this.challengeStatus,
          this.coasters,
          this.finance,
          this.calendarMonthsElapsed,
          simDt,
          this.keepPlayingAfterWinFlag,
          this.totalCrashesEver,
        );
      }
    }

    return allAudioCues;
  }

  // ==========================================================================
  // BLUEPRINTS & PARK STATE SERIALIZATION / RESTORE
  // ==========================================================================

  loadBlueprint(
    blueprint: SavedBlueprintV1,
    originOverride?: TrackCursor,
  ): { ok: true; coaster: CoasterRuntime } | { ok: false; reason: string } {
    if (!this.allowedCoasterTypes.includes(blueprint.coasterType)) {
      return {
        ok: false,
        reason: `${getCoasterConfig(blueprint.coasterType).shortName} coaster is not allowed in this challenge.`,
      };
    }
    if (this.coasters.length >= this.maxCoastersAllowed) {
      return {
        ok: false,
        reason: `Park limit reached (${this.maxCoastersAllowed} coasters max).`,
      };
    }

    const otherVoxels: TrackVoxel[] = [];
    for (let i = 0; i < this.coasters.length; i++) {
      for (let p = 0; p < this.coasters[i].pieces.length; p++) {
        for (let v = 0; v < this.coasters[i].pieces[p].voxels.length; v++) {
          otherVoxels.push(this.coasters[i].pieces[p].voxels[v]);
        }
      }
    }

    const origin =
      originOverride ??
      getRecommendedBlueprintOrigin(blueprint, this.terrain, otherVoxels);
    if (!origin) {
      return {
        ok: false,
        reason: 'No collision-free space available in park for this blueprint.',
      };
    }

    const built = buildBlueprintPieces(
      blueprint.coasterType,
      blueprint.pieces,
      origin,
      this.terrain,
      otherVoxels,
    );
    if (!built.ok) {
      return { ok: false, reason: built.reason };
    }

    if (!this.finance.infiniteMoney && this.finance.cashCents < built.totalCostCents) {
      return {
        ok: false,
        reason: `Insufficient funds (need $${(built.totalCostCents / 100).toFixed(2)})`,
      };
    }

    if (!this.finance.infiniteMoney) {
      this.finance.cashCents -= built.totalCostCents;
    }
    this.monthConstructionCents += built.totalCostCents;

    const id = `coaster_${this.nextCoasterNum++}`;
    const cfg = getCoasterConfig(blueprint.coasterType);
    const pieces: PlacedTrackPiece[] = built.pieces.map((p, idx) => ({
      ...p,
      id: `${id}_p_${idx}`,
    }));

    const economy = createInitialRideEconomy(
      blueprint.operatingConfig.ticketPriceCents,
    );
    economy.totalBuildCostCents = built.totalCostCents;

    const rawOp = blueprint.operatingConfig;
    const minWaitSec =
      typeof rawOp.minWaitSec === 'number' && Number.isFinite(rawOp.minWaitSec)
        ? Math.max(0, Math.min(60, rawOp.minWaitSec))
        : 4;
    const maxWaitSec = Math.max(
      Math.max(2, minWaitSec),
      typeof rawOp.maxWaitSec === 'number' && Number.isFinite(rawOp.maxWaitSec)
        ? Math.min(120, rawOp.maxWaitSec)
        : 16,
    );

    const coaster: CoasterRuntime = {
      id,
      name: blueprint.name || `${cfg.shortName} ${this.coasters.length + 1}`,
      type: blueprint.coasterType,
      status: 'closed',
      colors: { ...blueprint.colors },
      operatingConfig: {
        ...blueprint.operatingConfig,
        minWaitSec,
        maxWaitSec,
      },
      origin: { ...origin },
      pieces,
      isCircuitClosed: true,
      stationLengthTiles: 0,
      totalLengthM: 0,
      blockZones: [],
      trains: [],
      crashParticles: [],
      crashed: false,
      crashReason: null,
      stalled: false,
      ratings: null,
      telemetry: createEmptyTelemetry(blueprint.operatingConfig.numCarsPerTrain),
      economy,
    };

    this.coasters.push(coaster);
    this.rebuildCoasterTrackState(coaster, true);
    this.selectedCoasterId = coaster.id;
    this.selectedPieceIndex = null;
    this.buildState.autoCompletePreview = null;
    this.refreshGhostPreview();

    return { ok: true, coaster };
  }

  exportSelectedCoasterBlueprint(): SavedBlueprintV1 | null {
    const coaster = this.selectedCoaster;
    if (!coaster || coaster.pieces.length === 0) return null;
    return serializeCoasterToBlueprint(coaster);
  }

  serializeParkState(): SavedParkStateV1 {
    const serializedCoasters: SerializedCoasterRuntime[] = this.coasters.map(
      (c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        status: c.status,
        colors: { ...c.colors },
        origin: { ...c.origin },
        pieces: c.pieces.map((p) => {
          const sp: {
            type: TrackPieceType;
            chainLift?: boolean;
            brakeSpeedMph?: number;
          } = { type: p.type };
          if (p.chainLift) sp.chainLift = true;
          if (p.brakeSpeedMph !== undefined) sp.brakeSpeedMph = p.brakeSpeedMph;
          return sp;
        }),
        operatingConfig: {
          ...c.operatingConfig,
          ticketPriceCents: c.economy.ticketPriceCents,
        },
        ageMonths: c.economy.ageMonths,
        everBeenOpened: c.economy.everBeenOpened,
        reliabilityPct: c.economy.reliabilityPct,
        inspectionIntervalMin: c.economy.inspectionIntervalMin,
        crashPenaltyCounter: c.economy.crashPenaltyCounter,
        totalCrashesEver: c.economy.totalCrashesEver,
        lifetimeRevenueCents: c.economy.lifetimeRevenueCents,
        lifetimeUpkeepCents: c.economy.lifetimeUpkeepCents,
        lifetimeProfitCents: c.economy.lifetimeProfitCents,
        totalGuestsServed: c.economy.totalGuestsServed,
        customerHistory10: [...c.economy.customerHistory10],
        elapsedOpenSec: c.economy.elapsedOpenSec,
        customerBucketElapsedSec: c.economy.customerBucketElapsedSec,
        averageSatisfactionPct: c.economy.averageSatisfactionPct,
      }),
    );

    const saved: SavedParkStateV1 = {
      schemaVersion: 1,
      mode: this.mode,
      challengeId: this.challengeId,
      simTimeSeconds: this.simTimeSeconds,
      calendarMonthsElapsed: this.calendarMonthsElapsed,
      terrain: {
        mapSize: this.terrain.mapSize,
        terrainZ: this.terrain.terrainZ.map((col) => [...col]),
      },
      economy: {
        infiniteMoney: this.finance.infiniteMoney,
        cashCents: this.finance.cashCents,
        loanCents: this.finance.loanCents,
        maxLoanCents: this.finance.maxLoanCents,
        interestRatePct: this.finance.interestRatePct,
        monthlyHistory: this.finance.monthlyHistory.map((row) => ({ ...row })),
        bankruptcyStreakMonths: this.finance.bankruptcyStreakMonths,
        lifetimeTicketRevenueCents: this.finance.lifetimeTicketRevenueCents,
        lifetimeUpkeepCents: this.finance.lifetimeUpkeepCents,
        lifetimeInterestCents: this.finance.lifetimeInterestCents,
        lifetimeProfitCents: this.finance.lifetimeProfitCents,
        totalGuestsServed: this.finance.totalGuestsServed,
      },
      coasters: serializedCoasters,
      guestPoolSummary: {
        seed: this.guestSeed,
        targetGuestCount: this.guests.length,
        bias: this.guestPoolBias,
      },
      totalCrashesEver: this.totalCrashesEver,
      currentMonthLedger: {
        constructionCents: this.monthConstructionCents,
        demolishRefundsCents: this.monthDemolishRefundsCents,
        ticketSalesCents: this.monthTicketSalesCents,
        rideUpkeepCents: this.monthRideUpkeepCents,
        loanInterestCents: this.monthLoanInterestCents,
      },
    };

    if (this.mode === 'challenge' && this.challengeStatus) {
      saved.challengeStatus = {
        achievedMedal: this.challengeStatus.achievedMedal,
        sustainedHoldSec: this.challengeStatus.sustainedHoldSec,
        keepPlayingAfterWin: this.keepPlayingAfterWinFlag,
      };
    }

    if (this.mode === 'sandbox') {
      saved.sandboxSettings = {
        freezeRideAge: this.sandboxSettings.freezeRideAge,
        disableBreakdowns: this.sandboxSettings.disableBreakdowns,
      };
    }

    return saved;
  }

  restoreParkState(saved: SavedParkStateV1): void {
    if (saved.mode === 'challenge' && typeof saved.challengeId === 'string') {
      const def = getChallengeDef(saved.challengeId);
      if (def && Array.isArray(def.allowedCoasterTypes)) {
        this.mode = 'challenge';
        this.challengeId = def.id;
        this.allowedCoasterTypes = def.allowedCoasterTypes;
        this.baseParkGuests = def.baseParkGuests;
      } else {
        this.mode = 'sandbox';
        this.challengeId = null;
        this.allowedCoasterTypes = ALL_COASTER_IDS;
        this.baseParkGuests = 180;
      }
    } else {
      this.mode = 'sandbox';
      this.challengeId = null;
      this.allowedCoasterTypes = ALL_COASTER_IDS;
      this.baseParkGuests = 180;
    }

    this.terrain = {
      mapSize: saved.terrain.mapSize,
      terrainZ: saved.terrain.terrainZ.map((col) => [...col]),
    };

    if (this.mode === 'challenge') {
      this.sandboxSettings = {
        infiniteMoney: false,
        freezeRideAge: false,
        disableBreakdowns: false,
      };
    } else {
      this.sandboxSettings = {
        infiniteMoney: Boolean(saved.economy.infiniteMoney),
        freezeRideAge: Boolean(saved.sandboxSettings?.freezeRideAge),
        disableBreakdowns: Boolean(saved.sandboxSettings?.disableBreakdowns),
      };
    }

    this.finance = this.createInitialFinance(
      this.sandboxSettings.infiniteMoney,
      saved.economy.cashCents,
      saved.economy.loanCents,
      saved.economy.maxLoanCents,
      saved.economy.interestRatePct,
    );
    this.finance.monthlyHistory = saved.economy.monthlyHistory.map((r) => ({
      ...r,
    }));
    this.finance.bankruptcyStreakMonths = saved.economy.bankruptcyStreakMonths;

    this.resetSimulationClocks(saved.guestPoolSummary.seed || 1337);
    this.simTimeSeconds = saved.simTimeSeconds;
    this.calendarMonthsElapsed = saved.calendarMonthsElapsed;
    this.monthAccumSec = saved.simTimeSeconds % MONTH_SECONDS;
    this.fortnightAccumSec = saved.simTimeSeconds % FORTNIGHT_SECONDS;
    this.weekAccumSec = saved.simTimeSeconds % WEEK_SECONDS;
    this.guestPoolBias = saved.guestPoolSummary.bias;

    if (saved.currentMonthLedger) {
      this.monthConstructionCents = saved.currentMonthLedger.constructionCents;
      this.monthDemolishRefundsCents =
        saved.currentMonthLedger.demolishRefundsCents;
      this.monthTicketSalesCents = saved.currentMonthLedger.ticketSalesCents;
      this.monthRideUpkeepCents = saved.currentMonthLedger.rideUpkeepCents;
      this.monthLoanInterestCents = saved.currentMonthLedger.loanInterestCents;
    }

    this.coasters = [];
    let maxNum = 0;
    let coasterLifetimeRevenue = 0;
    let coasterLifetimeUpkeep = 0;
    let coasterTotalGuestsServed = 0;
    let coasterCrashSum = 0;

    for (let i = 0; i < saved.coasters.length; i++) {
      const sc = saved.coasters[i];
      const match = /_(\d+)$/.exec(sc.id);
      if (match) {
        maxNum = Math.max(maxNum, Number.parseInt(match[1], 10));
      }

      const pieces: PlacedTrackPiece[] = [];
      let cursor = { ...sc.origin };
      let startS = 0;
      let totalBuildCost = 0;
      for (let p = 0; p < sc.pieces.length; p++) {
        const sp = sc.pieces[p];
        const placed = buildPlacedPiece({
          id: `${sc.id}_p_${p}`,
          index: p,
          coasterType: sc.type,
          pieceType: sp.type,
          entryCursor: cursor,
          terrain: this.terrain,
          startS,
          chainLift: Boolean(sp.chainLift),
          brakeSpeedMph: sp.brakeSpeedMph,
        });
        pieces.push(placed);
        totalBuildCost += placed.costCents;
        cursor = placed.exit;
        startS += placed.lengthM;
      }

      const circuit = validateCircuit(pieces);
      const economy = createInitialRideEconomy(sc.operatingConfig.ticketPriceCents);
      economy.ageMonths = sc.ageMonths;
      economy.everBeenOpened = sc.everBeenOpened;
      economy.totalBuildCostCents = totalBuildCost;
      economy.reliabilityPct = sc.reliabilityPct;
      economy.inspectionIntervalMin = sc.inspectionIntervalMin;
      economy.crashPenaltyCounter = sc.crashPenaltyCounter;
      economy.totalCrashesEver = sc.totalCrashesEver;
      economy.lifetimeRevenueCents = sc.lifetimeRevenueCents;
      economy.lifetimeUpkeepCents = sc.lifetimeUpkeepCents;
      economy.lifetimeProfitCents = sc.lifetimeProfitCents;
      economy.totalGuestsServed = sc.totalGuestsServed;

      if (Array.isArray(sc.customerHistory10)) {
        const hist = new Array<number>(10).fill(0);
        const len = Math.min(10, sc.customerHistory10.length);
        for (let h = 0; h < len; h++) {
          const val = sc.customerHistory10[h];
          hist[h] =
            typeof val === 'number' && Number.isFinite(val)
              ? Math.max(0, Math.min(100_000, val))
              : 0;
        }
        economy.customerHistory10 = hist;
      }
      if (
        typeof sc.elapsedOpenSec === 'number' &&
        Number.isFinite(sc.elapsedOpenSec) &&
        sc.elapsedOpenSec >= 0
      ) {
        economy.elapsedOpenSec = sc.elapsedOpenSec;
      }
      if (
        typeof sc.customerBucketElapsedSec === 'number' &&
        Number.isFinite(sc.customerBucketElapsedSec) &&
        sc.customerBucketElapsedSec >= 0
      ) {
        economy.customerBucketElapsedSec = sc.customerBucketElapsedSec;
      }
      if (
        typeof sc.averageSatisfactionPct === 'number' &&
        Number.isFinite(sc.averageSatisfactionPct)
      ) {
        economy.averageSatisfactionPct = Math.max(
          0,
          Math.min(100, sc.averageSatisfactionPct),
        );
      }

      coasterLifetimeRevenue += sc.lifetimeRevenueCents;
      coasterLifetimeUpkeep += sc.lifetimeUpkeepCents;
      coasterTotalGuestsServed += sc.totalGuestsServed;
      coasterCrashSum += sc.totalCrashesEver;

      const coaster: CoasterRuntime = {
        id: sc.id,
        name: sc.name,
        type: sc.type,
        status: sc.status === 'open' && !circuit.isClosed ? 'closed' : sc.status,
        colors: { ...sc.colors },
        operatingConfig: { ...sc.operatingConfig },
        origin: { ...sc.origin },
        pieces,
        isCircuitClosed: circuit.isClosed,
        stationLengthTiles: circuit.stationLength,
        totalLengthM: circuit.totalLengthM,
        blockZones:
          circuit.isClosed
            ? computeBlockZones(pieces, circuit.totalLengthM, true)
            : [],
        trains: [],
        crashParticles: [],
        crashed: false,
        crashReason: null,
        stalled: false,
        ratings: null,
        telemetry: createEmptyTelemetry(sc.operatingConfig.numCarsPerTrain),
        economy,
      };

      this.coasters.push(coaster);
    }

    this.nextCoasterNum = Math.max(maxNum + 1, this.coasters.length + 1);
    const eco = saved.economy;
    this.finance.lifetimeTicketRevenueCents =
      eco.lifetimeTicketRevenueCents !== undefined
        ? eco.lifetimeTicketRevenueCents
        : coasterLifetimeRevenue;
    this.finance.lifetimeUpkeepCents =
      eco.lifetimeUpkeepCents !== undefined
        ? eco.lifetimeUpkeepCents
        : coasterLifetimeUpkeep;
    this.finance.lifetimeInterestCents =
      eco.lifetimeInterestCents !== undefined ? eco.lifetimeInterestCents : 0;
    this.finance.lifetimeProfitCents =
      eco.lifetimeProfitCents !== undefined
        ? eco.lifetimeProfitCents
        : this.finance.lifetimeTicketRevenueCents -
          this.finance.lifetimeUpkeepCents -
          this.finance.lifetimeInterestCents;
    this.finance.totalGuestsServed =
      eco.totalGuestsServed !== undefined
        ? eco.totalGuestsServed
        : coasterTotalGuestsServed;
    this.totalCrashesEver =
      saved.totalCrashesEver !== undefined
        ? Math.max(saved.totalCrashesEver, coasterCrashSum)
        : coasterCrashSum;

    // Rebuild environment, ratings (for open/testing closed coasters), trains & ride values
    for (let i = 0; i < this.coasters.length; i++) {
      const c = this.coasters[i];
      this.rebuildCoasterTrackState(c, false);

      // If coaster was restored in 'open' or 'testing' on a closed circuit,
      // run a fast deterministic simulation pass on a clone or directly to populate
      // genuine RideRatings & RideValue immediately after page reload!
      if (
        (c.status === 'open' || c.status === 'testing') &&
        c.isCircuitClosed
      ) {
        this.populateRestoredRatings(c);
      }
      resetCoasterPhysics(c);
    }

    this.guests = createGuestPool(
      this.guestSeed,
      Math.max(this.baseParkGuests, saved.guestPoolSummary.targetGuestCount),
      this.guestPoolBias,
    );

    this.recomputeAllRideValues();
    this.recomputeParkFinanceRates();

    if (this.mode === 'challenge' && this.challengeId) {
      const def = getChallengeDef(this.challengeId);
      if (def) {
        const savedCs = saved.challengeStatus;
        this.keepPlayingAfterWinFlag = Boolean(savedCs?.keepPlayingAfterWin);
        const seedStatus = createInitialChallengeStatus(def);
        if (savedCs) {
          if (savedCs.achievedMedal !== 'none') {
            seedStatus.state = 'won';
            seedStatus.achievedMedal = savedCs.achievedMedal;
          }
          seedStatus.sustainedHoldSec = Math.max(0, savedCs.sustainedHoldSec);
        }
        const evaluated = evaluateChallengeStatus(
          def,
          seedStatus,
          this.coasters,
          this.finance,
          this.calendarMonthsElapsed,
          0,
          this.keepPlayingAfterWinFlag,
          this.totalCrashesEver,
        );
        this.challengeStatus = evaluated;
      }
    } else {
      this.keepPlayingAfterWinFlag = false;
      this.challengeStatus = null;
    }

    this.selectedCoasterId = this.coasters[0]?.id ?? null;
    this.selectedPieceIndex = null;
    this.refreshGhostPreview();
  }

  private populateRestoredRatings(coaster: CoasterRuntime): void {
    // Clone minimal coaster in testing mode and simulate up to 120s to get real physics ratings
    const probe: CoasterRuntime = {
      ...coaster,
      status: 'testing',
      operatingConfig: {
        ...coaster.operatingConfig,
        numTrains: 1,
        loadRule: 'any',
        minWaitSec: 0,
        maxWaitSec: 1,
      },
      trains: [],
      crashParticles: [],
      ratings: null,
      telemetry: createEmptyTelemetry(coaster.operatingConfig.numCarsPerTrain),
    };
    probe.telemetry.lengthM = coaster.totalLengthM;
    probe.telemetry.shelteredLengthM = coaster.telemetry.shelteredLengthM;
    probe.telemetry.numShelteredSections = coaster.telemetry.numShelteredSections;
    probe.telemetry.bankedUnderShelter = coaster.telemetry.bankedUnderShelter;
    probe.telemetry.proximityScore = coaster.telemetry.proximityScore;
    probe.trains = createInitialTrains(probe);

    for (let s = 0; s < 120 * 60; s++) {
      const ev = stepCoasterPhysics(probe, this.terrain, PHYSICS_FIXED_DT);
      if (ev.completedLaps.length > 0 || probe.crashed || probe.stalled) {
        break;
      }
    }

    if (probe.ratings) {
      coaster.ratings = probe.ratings;
      coaster.telemetry = {
        ...probe.telemetry,
        currentSpeedMs: 0,
        currentVertG: 1.0,
        currentLatG: 0,
        currentLongG: 0,
      };
    } else {
      // Fallback if probe didn't complete within 120s
      coaster.ratings = calculateRideRatings(coaster.type, coaster.telemetry);
    }
  }
}
