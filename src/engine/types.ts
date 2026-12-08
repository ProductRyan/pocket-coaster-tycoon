// ============================================================================
// 1. CORE SCALARS, UNITS & COORDINATES
// ============================================================================

/** Integer US cents (e.g. $37.50 = 3750). OpenRCT2 dime = Math.trunc(cents / 10). */
export type MoneyCents = number;

/** Canonical 5 classic RCT coaster identifiers. */
export type CoasterTypeId =
  | 'wooden'
  | 'steel_looping'
  | 'corkscrew'
  | 'hyper_giga'
  | 'inverted';

/** Cardinal track heading: 0 = +X (East), 1 = +Y (South), 2 = -X (West), 3 = -Y (North). */
export type Heading = 0 | 1 | 2 | 3;

/** Isometric camera rotation index: 0 = 0°, 1 = 90°, 2 = 180°, 3 = 270°. */
export type CameraRotation = 0 | 1 | 2 | 3;

/** Track pitch grade: 0 = flat, ±1 = gentle (±26.57°), ±2 = steep (±63.43°). */
export type SlopeGrade = -2 | -1 | 0 | 1 | 2;

/** Track roll bank: -1 = 45° left, 0 = level, +1 = 45° right. */
export type BankState = -1 | 0 | 1;

/** 3D vector in world coordinates (x, y in tiles [1 tile = 3.0m]; z in wz [1 wz = 0.75m]) or unit direction. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Discrete integer grid cursor at the entry/exit of a track piece. */
export interface TrackCursor {
  x: number;
  y: number;
  z: number;
  heading: Heading;
  slope: SlopeGrade;
  bank: BankState;
}

// ============================================================================
// 2. TRACK PIECE TYPES, SAMPLES, VOXELS & GRAPH CONTRACTS
// ============================================================================

/** Exact 56 canonical track pieces (matches PROJECT.md §Interface Contracts & Survey 2 §2.2B). */
export type TrackPieceType =
  | 'station'
  | 'straight'
  | 'brakes'
  | 'block_brakes'
  | 'flat_to_up1'
  | 'up1'
  | 'up1_to_flat'
  | 'up1_to_up2'
  | 'up2'
  | 'up2_to_up1'
  | 'flat_to_down1'
  | 'down1'
  | 'down1_to_flat'
  | 'down1_to_down2'
  | 'down2'
  | 'down2_to_down1'
  | 'flat_to_bank_l'
  | 'flat_to_bank_r'
  | 'bank_straight_l'
  | 'bank_straight_r'
  | 'bank_l_to_flat'
  | 'bank_r_to_flat'
  | 'turn_small_l'
  | 'turn_small_r'
  | 'turn_small_bank_l'
  | 'turn_small_bank_r'
  | 'turn_med_l'
  | 'turn_med_r'
  | 'turn_med_bank_l'
  | 'turn_med_bank_r'
  | 'turn_large_l'
  | 'turn_large_r'
  | 'turn_large_bank_l'
  | 'turn_large_bank_r'
  | 'turn_small_up1_l'
  | 'turn_small_up1_r'
  | 'turn_small_down1_l'
  | 'turn_small_down1_r'
  | 'turn_med_up1_l'
  | 'turn_med_up1_r'
  | 'turn_med_down1_l'
  | 'turn_med_down1_r'
  | 's_bend_l'
  | 's_bend_r'
  | 'helix_small_up_l'
  | 'helix_small_up_r'
  | 'helix_small_down_l'
  | 'helix_small_down_r'
  | 'helix_med_up_l'
  | 'helix_med_up_r'
  | 'helix_med_down_l'
  | 'helix_med_down_r'
  | 'loop_l'
  | 'loop_r'
  | 'corkscrew_l'
  | 'corkscrew_r';

/** UI build dock categories (matches PROJECT.md data-testid="cat-*"). */
export type TrackPieceCategory =
  | 'basic'
  | 'slopes'
  | 'turns'
  | 'bank'
  | 'special';

/** Pre-sampled parametric point along a placed track piece (zero-alloc physics & rendering lookup). */
export interface TrackSample {
  /** Local arc-length offset within piece (meters, 0..lengthM). */
  s: number;
  /** World tile X coordinate (continuous). */
  x: number;
  /** World tile Y coordinate (continuous). */
  y: number;
  /** World vertical elevation in wz units (1 wz = 0.75m). */
  z: number;
  /** Unit forward tangent vector (SI-aligned XYZ). */
  tx: number;
  ty: number;
  tz: number;
  /** Unit track-local up normal vector (points down at loop apex). */
  ux: number;
  uy: number;
  uz: number;
  /** Unit track-local right vector. */
  rx: number;
  ry: number;
  rz: number;
  /** Pitch angle in radians (+up, -down). */
  pitchRad: number;
  /** Bank/roll angle in radians (+45° right bank, -45° left bank, 0..2π for corkscrew). */
  rollRad: number;
  /** Vertical signed curvature 1/R_v in 1/m (+valley/loop pullout, -crest airtime). */
  curvVert: number;
  /** Horizontal signed curvature 1/R_h in 1/m (+right turn, -left turn). */
  curvHoriz: number;
}

/** 3D spatial occupancy voxel on tile (x, y) spanning [zMin, zMax) in wz units. */
export interface TrackVoxel {
  x: number;
  y: number;
  zMin: number;
  zMax: number;
}

/** Local piece-space tile occupancy offset prior to heading rotation & world translation. */
export interface LocalVoxelOffset {
  df: number;
  dr: number;
  zMinOff: number;
  zMaxOff: number;
}

/** Fully resolved track piece stored in a coaster's track array. */
export interface PlacedTrackPiece {
  id: string;
  index: number;
  type: TrackPieceType;
  entry: TrackCursor;
  exit: TrackCursor;
  chainLift: boolean;
  brakeSpeedMph?: number;
  costCents: MoneyCents;
  lengthM: number;
  startS: number;
  samples: TrackSample[];
  voxels: TrackVoxel[];
  isSheltered?: boolean;
}

/** Compact serializable track piece for blueprints & saves (samples/voxels recomputed on load). */
export interface SerializedTrackPiece {
  type: TrackPieceType;
  chainLift?: boolean;
  brakeSpeedMph?: number;
}

/** Result of checking whether a candidate track piece can be placed at a cursor. */
export interface PiecePlacementValidation {
  valid: boolean;
  reason: string | null;
  collidingTiles: Array<{ x: number; y: number; z: number }>;
  costCents: MoneyCents;
  closesCircuit: boolean;
}

/** Result of the bounded A* Smart Auto-Complete circuit solver (TRACK-10). */
export interface AutoCompleteResult {
  reachable: boolean;
  reason: string | null;
  pieces: PlacedTrackPiece[];
  totalCostCents: MoneyCents;
}

// ============================================================================
// 3. COASTER CONFIGURATION (OPENRCT2 RTD CONTRACTS)
// ============================================================================

export interface CoasterColors {
  trackPrimary: string;
  trackSpine: string;
  support: string;
  train: string;
}

/** OpenRCT2 RideTypeDescriptor UpkeepCosts tuple (in dimes = $0.10). */
export interface UpkeepCosts {
  base: number;
  lengthMult: number;
  perLift: number;
  perTrain: number;
  perCar: number;
  perStation: number;
}

/** OpenRCT2 RideTypeDescriptor RatingsMultipliers used for Ride Value calculation. */
export interface RatingsMultipliers {
  excitement: number;
  intensity: number;
  nausea: number;
}

/** Floating-point E/I/N ratings tuple (0.00–20.00 scale). */
export interface EINValues {
  excitement: number;
  intensity: number;
  nausea: number;
}

/** Exact OpenRCT2 integer numerator weights (divide by 65536). */
export interface EINWeightTriple {
  e: number;
  i: number;
  n: number;
}

/** Complete OpenRCT2 RideRatings modifier weights (exact integer numerators over 65536). */
export interface RatingModifierWeights {
  lengthE: number;
  trainLengthE: number;
  maxSpeed: EINWeightTriple;
  avgSpeed: EINWeightTriple;
  durationE: number;
  gForces: EINWeightTriple;
  turns: EINWeightTriple;
  drops: EINWeightTriple;
  sheltered: EINWeightTriple;
  proximityE: number;
  penaltyLatG: EINWeightTriple;
}

/** OpenRCT2 minimum coaster rating requirements (each unmet halves E/I/N). */
export interface CoasterRequirements {
  minDropHeightWz: number;
  minMaxSpeedMph: number;
  maxNegVertG: number;
  minDrops: number;
  minLengthM: number | null;
  relaxIfInversions: boolean;
}

/** Complete immutable specification for one of the 5 classic RCT coaster types. */
export interface CoasterConfig {
  id: CoasterTypeId;
  name: string;
  shortName: string;
  description: string;
  openRctReference: string;
  /** Track suspension geometry */
  suspended: boolean;
  /** Vertical offset of car center relative to rail in meters (0 sit-down, -1.2 inverted). */
  hangOffsetM: number;
  /** Clearance below track rail in wz (0 sit-down, 2 inverted). */
  clearanceBelowWz: number;
  /** Clearance above track rail in wz (3 for all 5 coasters). */
  clearanceAboveWz: number;
  /** OpenRCT2 Heights.MaxHeight in tiny-Z land steps (1 step = 2 wz = 1.50m). */
  maxHeightSteps: number;
  /** Maximum support clearance height above terrain in wz (= maxHeightSteps * 2). */
  maxClearanceWz: number;
  /** OpenRCT2 RTD MaxMass parameter. */
  maxMass: number;
  /** Chain lift speed limits (mph). */
  liftSpeedMinMph: number;
  liftSpeedMaxMph: number;
  liftSpeedDefaultMph: number;
  /** Hyper/Giga fast cable lift support (allows lift on up1_to_up2 & up2). */
  hasCableLift: boolean;
  cableLiftSpeedMinMph: number | null;
  cableLiftSpeedMaxMph: number | null;
  cableLiftSpeedDefaultMph: number | null;
  /** Train & vehicle capacity limits (unified seatsPerCar = 4 across all 5 coasters). */
  minTrains: number;
  maxTrains: number;
  minCarsPerTrain: number;
  maxCarsPerTrain: number;
  defaultCarsPerTrain: number;
  seatsPerCar: 4;
  /** Physics mass & drag parameters */
  carMassKg: number;
  leadCarMassKg: number;
  trailingCarMassKg: number;
  riderMassKg: number;
  rollingFriction: number;
  aeroDragFactor: number;
  /** Sustained |LatG| threshold triggering derailment (g). */
  derailLatG: number;
  /** Economy & construction costs (in OpenRCT2 dimes = $0.10 and integer cents) */
  trackPriceDimes: number;
  trackPriceCents: MoneyCents;
  supportPriceDimes: number;
  supportPriceCents: MoneyCents;
  defaultTicketPriceCents: MoneyCents;
  upkeep: UpkeepCosts;
  ratingsMultipliers: RatingsMultipliers;
  bonusValue: number;
  unreliability: number;
  /** OpenRCT2 E/I/N rating formula parameters */
  baseRatings: EINValues;
  modifierWeights: RatingModifierWeights;
  requirements: CoasterRequirements;
  /** Strictly allowed track pieces for this coaster archetype */
  allowedPieces: readonly TrackPieceType[];
  /** Default visual palette */
  defaultColors: CoasterColors;
}

// ============================================================================
// 4. PHYSICS, TRAINS, BLOCK SECTIONS & RATINGS
// ============================================================================

export type OperatingMode = 'continuous' | 'block_sectioned';

export type RideStatus = 'closed' | 'testing' | 'open';

export type BreakdownType =
  | 'none'
  | 'safety_cut_out'
  | 'restraints_stuck_closed'
  | 'restraints_stuck_open'
  | 'vehicle_malfunction'
  | 'brakes_failure';

export type LoadRule = 'any' | 'quarter' | 'half' | 'three_quarters' | 'full';

export type TrainStatus =
  | 'loading'
  | 'waiting_dispatch'
  | 'departing'
  | 'travelling'
  | 'arriving'
  | 'unloading'
  | 'blocked_hold'
  | 'stalled'
  | 'flying_off'
  | 'crashed';

export interface CarPose {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  ux: number;
  uy: number;
  uz: number;
  pitchRad: number;
  rollRad: number;
  /** Ballistic velocity components (m/s) when flying_off / derailed. */
  vx?: number;
  vy?: number;
  vz?: number;
  crashed?: boolean;
}

export interface TrainState {
  id: number;
  status: TrainStatus;
  headS: number;
  speedMs: number;
  accelMs2: number;
  riders: number;
  vertG: number;
  latG: number;
  longG: number;
  cars: CarPose[];
  stallTimerSec: number;
  dwellTimerSec: number;
  currentBlockIdx: number;
  /** Internal physics stability trackers (serializable). */
  reversalCount?: number;
  lastSpeedSign?: number;
  lapTimeSec?: number;
  highLatGTimerSec?: number;
}

export interface CrashParticle {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ageSec: number;
  maxAgeSec: number;
  kind: 'fire' | 'smoke' | 'debris';
  size: number;
}

export interface BlockZone {
  index: number;
  kind: 'station' | 'lift_crest' | 'block_brake';
  startPieceIndex: number;
  endPieceIndex: number;
  startS: number;
  endS: number;
  occupiedByTrainId: number | null;
}

/** Lap telemetry recorded during Test/Open run and fed into OpenRCT2 E/I/N ratings. */
export interface RideTelemetry {
  lengthM: number;
  durationSec: number;
  maxSpeedMs: number;
  avgSpeedMs: number;
  maxPosVertG: number;
  maxNegVertG: number;
  maxLatG: number;
  numDrops: number;
  highestDropWz: number;
  numInversions: number;
  numHelices: number;
  airTimeSec: number;
  flatTurns: number;
  bankedTurns: number;
  slopedTurns: number;
  shelteredLengthM: number;
  numShelteredSections: number;
  bankedUnderShelter: boolean;
  proximityScore: number;
  numCarsPerTrain: number;
  /** Live instantaneous telemetry for Inspector HUD */
  currentSpeedMs: number;
  currentVertG: number;
  currentLatG: number;
  currentLongG: number;
  hasCompletedLap: boolean;
}

/** Exact OpenRCT2 verbal bands (floor(rating * 100 / 256)). */
export type RatingBand =
  | 'Low'
  | 'Medium'
  | 'High'
  | 'Very High'
  | 'Extreme'
  | 'Ultra-Extreme';

export interface RatingContribution {
  e: number;
  i: number;
  n: number;
}

export interface RideRatings {
  excitement: number;
  intensity: number;
  nausea: number;
  excitementBand: RatingBand;
  intensityBand: RatingBand;
  nauseaBand: RatingBand;
  unmetRequirements: string[];
  penalties: string[];
  breakdown: Record<string, RatingContribution>;
}

// ============================================================================
// 5. ECONOMY, GUESTS & FINANCE LEDGER
// ============================================================================

/** OpenRCT2 8-bucket guest intensity preference bounds (0..15 integer scale). */
export interface GuestIntensityBucket {
  min: number;
  max: number;
}

export type NauseaTolerance = 'none' | 'low' | 'average' | 'high';

export type GuestState = 'wandering' | 'queuing' | 'riding' | 'leaving';

export type GuestPoolBias = 'normal' | 'family_balanced' | 'thrill_seekers';

export type GuestThoughtType =
  | 'great_ride'
  | 'good_value'
  | 'bad_value'
  | 'too_intense'
  | 'more_thrilling'
  | 'sickening'
  | 'not_safe'
  | 'queue_full'
  | 'queuing_ages'
  | 'cant_afford';

export interface ParkGuest {
  id: number;
  preferredIntensityMin: number;
  preferredIntensityMax: number;
  nauseaTolerance: NauseaTolerance;
  /** 0..255 OpenRCT2 happiness scale (initial 128 ± 15). */
  happiness: number;
  /** 0..255 current nausea level. */
  currentNausea: number;
  cashInPocketCents: MoneyCents;
  state: GuestState;
  targetCoasterId: string | null;
  decisionCooldownSec: number;
  queueWaitSec: number;
  ridesTaken: number;
}

export interface GuestThought {
  type: GuestThoughtType;
  coasterId: string | null;
  message: string;
  count: number;
  lastUpdatedSimSec: number;
}

export interface MonthlyFinanceRow {
  year: number;
  month: number; // 1..8 (Mar..Oct)
  constructionCents: MoneyCents;
  demolishRefundsCents: MoneyCents;
  ticketSalesCents: MoneyCents;
  rideUpkeepCents: MoneyCents;
  loanInterestCents: MoneyCents;
  netCashflowCents: MoneyCents;
}

export interface FinanceLedger {
  infiniteMoney: boolean;
  cashCents: MoneyCents;
  loanCents: MoneyCents;
  maxLoanCents: MoneyCents;
  interestRatePct: number;
  /** Rolling 5-minute rates reconciled 1:1 with cash deltas. */
  ticketRevenuePerHourCents: MoneyCents;
  runningCostPerHourCents: MoneyCents;
  loanInterestPerHourCents: MoneyCents;
  netProfitPerHourCents: MoneyCents;
  /** Lifetime totals */
  lifetimeTicketRevenueCents: MoneyCents;
  lifetimeUpkeepCents: MoneyCents;
  lifetimeInterestCents: MoneyCents;
  lifetimeProfitCents: MoneyCents;
  totalGuestsServed: number;
  /** Last 8 RCT months (= 1 RCT year). */
  monthlyHistory: MonthlyFinanceRow[];
  /** Consecutive months with cash < -$2,000 and loan >= maxLoan. */
  bankruptcyStreakMonths: number;
}

export type RideAgePhase =
  | 'brand_new'
  | 'new'
  | 'prime'
  | 'aging'
  | 'stale'
  | 'classic_revival';

export interface RideEconomyState {
  ticketPriceCents: MoneyCents;
  rideValueCents: MoneyCents | null;
  maxWillingPriceCents: MoneyCents | null;
  goodValuePriceCents: MoneyCents | null;
  ageMonths: number;
  agePhase: RideAgePhase;
  ageMultiplierLabel: string;
  everBeenOpened: boolean;
  totalBuildCostCents: MoneyCents;
  hourlyUpkeepCents: MoneyCents;
  incomePerHourCents: MoneyCents;
  profitPerHourCents: MoneyCents;
  lifetimeRevenueCents: MoneyCents;
  lifetimeUpkeepCents: MoneyCents;
  lifetimeProfitCents: MoneyCents;
  totalGuestsServed: number;
  /** Rolling 10 × 30s customer buckets (= 300s window; sum * 12 = guests/hr). */
  customerHistory10: number[];
  customerBucketElapsedSec: number;
  elapsedOpenSec: number;
  throughputPerHour: number;
  /** Queue & guest sentiment */
  queueGuestIds: number[];
  maxQueueCapacity: number;
  averageSatisfactionPct: number;
  /** Reliability & maintenance */
  reliabilityPct: number;
  inspectionIntervalMin: 10 | 20 | 30 | 45 | 60 | 0;
  timeSinceInspectionSec: number;
  breakdown: BreakdownType;
  breakdownRepairTimerSec: number;
  /** Crash stigma counter: 2 non-fatal / 8 fatal; -1 per fortnight. */
  crashPenaltyCounter: number;
  totalCrashesEver: number;
  thoughts: GuestThought[];
}

// ============================================================================
// 6. CHALLENGES & GAME MODES
// ============================================================================

export type GameMode = 'sandbox' | 'challenge';

export type SimSpeed = 0 | 1 | 2 | 4;

export type ChallengeDifficulty =
  | 'beginner'
  | 'easy_med'
  | 'medium'
  | 'med_hard'
  | 'hard'
  | 'master';

export type ChallengeMedal = 'none' | 'bronze' | 'silver' | 'gold';

export interface ChallengeGoals {
  minDistinctCoasterTypes?: number;
  requiredCoasterTypes?: CoasterTypeId[];
  minExcitement?: number;
  maxIntensity?: number;
  maxNausea?: number;
  minInversions?: number;
  minVerticalLoops?: number;
  minCorkscrews?: number;
  minDropMeters?: number;
  minTrains?: number;
  requireBlockSectioned?: boolean;
  minThroughputPerHour?: number;
  minNetProfitPerHourCents?: MoneyCents;
  minLifetimeProfitCents?: MoneyCents;
  minTotalGuestsServed?: number;
  minAvgSatisfactionPct?: number;
  maxLoanCents?: MoneyCents;
  minCashCents?: MoneyCents;
  maxActiveCrashes?: number;
  maxCrashesEver?: number;
  maxCompletionMonths?: number;
}

export interface ChallengeDef {
  id: string;
  index: number;
  title: string;
  subtitle: string;
  difficulty: ChallengeDifficulty;
  allowedCoasterTypes: readonly CoasterTypeId[];
  mapSize: number;
  terrainPreset: 'flat' | 'gentle_valley';
  guestPoolBias: GuestPoolBias;
  baseParkGuests: number;
  startingCashCents: MoneyCents;
  initialLoanCents: MoneyCents;
  maxLoanCents: MoneyCents;
  interestRatePct: number;
  timeLimitMonths: number;
  /** Seconds all transient goals (profit/hr, throughput) must hold continuously. */
  sustainedSecondsRequired: number;
  bronzeGoals: ChallengeGoals;
  silverGoals: ChallengeGoals;
  goldGoals: ChallengeGoals;
}

export interface ChallengeGoalProgress {
  key: string;
  label: string;
  currentDisplay: string;
  targetDisplay: string;
  met: boolean;
}

export interface ChallengeStatus {
  challengeId: string;
  state: 'active' | 'won' | 'failed';
  achievedMedal: ChallengeMedal;
  failReason: string | null;
  monthsElapsed: number;
  monthsRemaining: number;
  sustainedHoldSec: number;
  sustainedRequiredSec: number;
  bronzeProgress: ChallengeGoalProgress[];
  silverProgress: ChallengeGoalProgress[];
  goldProgress: ChallengeGoalProgress[];
}

// ============================================================================
// 7. PARK TERRAIN, COASTER RUNTIME, CAMERA & RENDER SNAPSHOT
// ============================================================================

export interface ParkTerrain {
  mapSize: number;
  /** terrainZ[x][y] in even wz units (0, 2, 4, ...; 2 wz = 1.50m = 5ft). */
  terrainZ: number[][];
}

export interface CoasterOperatingConfig {
  numTrains: number;
  numCarsPerTrain: number;
  mode: OperatingMode;
  liftSpeedMph: number;
  useCableLift: boolean;
  loadRule: LoadRule;
  minWaitSec: number;
  maxWaitSec: number;
  ticketPriceCents: MoneyCents;
}

export interface CoasterRuntime {
  id: string;
  name: string;
  type: CoasterTypeId;
  status: RideStatus;
  colors: CoasterColors;
  operatingConfig: CoasterOperatingConfig;
  /** Origin cursor of pieces[0] (station[0]). */
  origin: TrackCursor;
  pieces: PlacedTrackPiece[];
  isCircuitClosed: boolean;
  stationLengthTiles: number;
  totalLengthM: number;
  blockZones: BlockZone[];
  trains: TrainState[];
  crashParticles: CrashParticle[];
  crashed: boolean;
  crashReason: string | null;
  stalled: boolean;
  ratings: RideRatings | null;
  telemetry: RideTelemetry;
  economy: RideEconomyState;
}

export interface SerializedCoasterRuntime {
  id: string;
  name: string;
  type: CoasterTypeId;
  status: RideStatus;
  colors: CoasterColors;
  origin: TrackCursor;
  pieces: SerializedTrackPiece[];
  operatingConfig: CoasterOperatingConfig;
  ageMonths: number;
  everBeenOpened: boolean;
  reliabilityPct: number;
  inspectionIntervalMin: 10 | 20 | 30 | 45 | 60 | 0;
  crashPenaltyCounter: number;
  totalCrashesEver: number;
  lifetimeRevenueCents: MoneyCents;
  lifetimeUpkeepCents: MoneyCents;
  lifetimeProfitCents: MoneyCents;
  totalGuestsServed: number;
  customerHistory10?: number[];
  elapsedOpenSec?: number;
  customerBucketElapsedSec?: number;
  averageSatisfactionPct?: number;
}

export interface GhostPreview {
  pieces: PlacedTrackPiece[];
  valid: boolean;
  reason: string | null;
  collidingTiles: Array<{ x: number; y: number; z: number }>;
  costCents: MoneyCents;
}

export interface CameraState {
  /** World-space focus point in continuous tile coordinates. */
  x: number;
  y: number;
  zoom: number;
  rotation: CameraRotation;
  followCoasterId: string | null;
  showHeightMarkers: boolean;
  showGForceOverlay: boolean;
  showGrid: boolean;
}

/** Read-only snapshot consumed by src/render/IsoCanvasController (zero physics coupling). */
export interface RenderSnapshot {
  simTimeSeconds: number;
  terrain: ParkTerrain;
  coasters: readonly CoasterRuntime[];
  selectedCoasterId: string | null;
  selectedPieceIndex: number | null;
  buildCursor: TrackCursor | null;
  ghostPreview: GhostPreview | null;
}

// ============================================================================
// 8. PERSISTENCE & SETTINGS (VERSIONED V1 SCHEMA)
// ============================================================================

export interface AppSettings {
  muted: boolean;
  heightMarkersVisible: boolean;
  showGForceOverlay: boolean;
  preferredUnits: 'metric' | 'imperial';
  defaultSimSpeed: 1 | 2 | 4;
  freezeRideAge: boolean;
  disableBreakdowns: boolean;
}

export interface ChallengeProgressRecord {
  bestMedal: ChallengeMedal;
  bestMonthsToComplete: number | null;
  bestPeakProfitPerHourCents: MoneyCents;
  bestMaxExcitement: number;
  completedAtIso: string | null;
}

export interface SavedBlueprintV1 {
  id: string;
  name: string;
  coasterType: CoasterTypeId;
  builtIn: boolean;
  createdAtIso: string;
  colors: CoasterColors;
  estimatedCostCents: MoneyCents;
  previewRatings: EINValues | null;
  pieces: SerializedTrackPiece[];
  operatingConfig: CoasterOperatingConfig;
}

export interface SavedParkStateV1 {
  schemaVersion: 1;
  mode: GameMode;
  challengeId: string | null;
  simTimeSeconds: number;
  calendarMonthsElapsed: number;
  terrain: ParkTerrain;
  economy: {
    infiniteMoney: boolean;
    cashCents: MoneyCents;
    loanCents: MoneyCents;
    maxLoanCents: MoneyCents;
    interestRatePct: number;
    monthlyHistory: MonthlyFinanceRow[];
    bankruptcyStreakMonths: number;
    lifetimeTicketRevenueCents?: MoneyCents;
    lifetimeUpkeepCents?: MoneyCents;
    lifetimeInterestCents?: MoneyCents;
    lifetimeProfitCents?: MoneyCents;
    totalGuestsServed?: number;
  };
  coasters: SerializedCoasterRuntime[];
  guestPoolSummary: {
    seed: number;
    targetGuestCount: number;
    bias: GuestPoolBias;
  };
  totalCrashesEver?: number;
  challengeStatus?: {
    achievedMedal: ChallengeMedal;
    sustainedHoldSec: number;
    keepPlayingAfterWin: boolean;
  };
  sandboxSettings?: {
    freezeRideAge: boolean;
    disableBreakdowns: boolean;
  };
  currentMonthLedger?: {
    constructionCents: MoneyCents;
    demolishRefundsCents: MoneyCents;
    ticketSalesCents: MoneyCents;
    rideUpkeepCents: MoneyCents;
    loanInterestCents: MoneyCents;
  };
}

export interface PersistedProfileV1 {
  schemaVersion: 1;
  updatedAtIso: string;
  settings: AppSettings;
  challengeProgress: Record<string, ChallengeProgressRecord>;
  blueprints: SavedBlueprintV1[];
  activeSaves: {
    sandbox: SavedParkStateV1 | null;
    challenges: Record<string, SavedParkStateV1>;
  };
}
