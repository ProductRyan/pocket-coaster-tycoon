import type {
  BlockZone,
  CarPose,
  CoasterRuntime,
  CoasterTypeId,
  CrashParticle,
  OperatingMode,
  ParkTerrain,
  PlacedTrackPiece,
  RideRatings,
  RideTelemetry,
  TrackPieceType,
  TrackSample,
  TrainState,
} from './types';
import { WORLD_SCALE, getCoasterConfig } from './coasters';
import { calculateRideRatings } from './ratings';

// ============================================================================
// 1. PUBLIC CONSTANTS & EVENT INTERFACES
// ============================================================================

export const PHYSICS_FIXED_DT = 1 / 60;
export const PHYSICS_MAX_DT = 0.05;
export const PHYSICS_SUBSTEPS = 2;
export const COLLISION_CRASH_SPEED_MS = 14.0 * WORLD_SCALE.MPH_TO_MS; // 6.25856 m/s
export const BLOCK_BRAKE_RELEASE_SPEED_MS = 4.0 * WORLD_SCALE.MPH_TO_MS; // 1.78816 m/s
export const STATION_DEPART_SPEED_MS = 2.5;
export const STATION_CRAWL_SPEED_MS = 1.8;
export const STALL_SPEED_THRESHOLD_MS = 0.25;
export const STALL_DURATION_SEC = 6.0;
export const STALL_MAX_REVERSALS = 4;
export const STALL_LAP_TIMEOUT_SEC = 180.0;

export interface PhysicsStepOptions {
  /** Number of guests waiting in the station queue (used in 'open' mode). Default: 0. */
  queueLength?: number;
  /** Optional hook for M3 simulation/economy to dequeue guests and return exact boarded count. */
  onDispatch?: (trainId: number, capacity: number) => number;
}

export interface DispatchedTrainEvent {
  trainId: number;
  ridersBoarded: number;
  trainCapacity: number;
}

export interface UnloadedTrainEvent {
  trainId: number;
  ridersUnloaded: number;
}

export interface CompletedLapEvent {
  trainId: number;
  telemetry: RideTelemetry;
  ratings: RideRatings;
}

export type CrashKind =
  | 'rear_end_collision'
  | 'lateral_derailment'
  | 'ejector_derailment'
  | 'incomplete_track_flyoff';

export interface CrashEvent {
  trainId: number;
  kind: CrashKind;
  reason: string;
  x: number;
  y: number;
  z: number;
  ridersAboard: number;
  pieceIndex: number | null;
}

export interface StallEvent {
  trainId: number;
  reason: string;
  pieceIndex: number;
}

export type PhysicsAudioCue =
  | { type: 'chain_tick'; trainId: number }
  | { type: 'brake_hiss'; trainId: number }
  | { type: 'crash'; trainId: number };

export interface PhysicsStepEvents {
  dispatchedTrains: DispatchedTrainEvent[];
  unloadedTrains: UnloadedTrainEvent[];
  completedLaps: CompletedLapEvent[];
  crashes: CrashEvent[];
  stalls: StallEvent[];
  audioCues: PhysicsAudioCue[];
}

// ============================================================================
// 2. INTERNAL HELPERS, SCRATCH BUFFERS & NON-INVASIVE LAP TRACKER
// ============================================================================

const GRAVITY = WORLD_SCALE.GRAVITY_MS2;
const MPH_TO_MS = WORLD_SCALE.MPH_TO_MS;
const CAR_SPACING = WORLD_SCALE.CAR_SPACING_M;
const TILE_M = WORLD_SCALE.TILE_METERS;
const WZ_M = WORLD_SCALE.WZ_METERS;
const MAX_CRASH_PARTICLES = 120;

interface TrainInternalState {
  lapActive: boolean;
  lapDistanceM: number;
  lapElapsedSec: number;
  maxSpeedMs: number;
  maxPosVertG: number;
  maxNegVertG: number;
  maxLatG: number;
  airTimeSec: number;
  numDrops: number;
  highestDropWz: number;
  inDrop: boolean;
  dropStartZ: number;
  dropLowestZ: number;
  prevZ: number;
  reversalAnchorS: number;
  chainTickTimerSec: number;
  brakingActive: boolean;
  pendingCrashKind: CrashKind | null;
  pendingCrashReason: string | null;
  pendingCrashPieceIndex: number | null;
  crashEventEmitted: boolean;
  launchSpeedMs: number;
  carArcS: number[];
}

const trainTrackers = new WeakMap<TrainState, TrainInternalState>();

function createEmptyTracker(initialZ = 0): TrainInternalState {
  return {
    lapActive: false,
    lapDistanceM: 0,
    lapElapsedSec: 0,
    maxSpeedMs: 0,
    maxPosVertG: 1.0,
    maxNegVertG: 1.0,
    maxLatG: 0,
    airTimeSec: 0,
    numDrops: 0,
    highestDropWz: 0,
    inDrop: false,
    dropStartZ: initialZ,
    dropLowestZ: initialZ,
    prevZ: initialZ,
    reversalAnchorS: 0,
    chainTickTimerSec: 0,
    brakingActive: false,
    pendingCrashKind: null,
    pendingCrashReason: null,
    pendingCrashPieceIndex: null,
    crashEventEmitted: false,
    launchSpeedMs: 0,
    carArcS: [],
  };
}

function getTracker(train: TrainState): TrainInternalState {
  let t = trainTrackers.get(train);
  if (!t) {
    t = createEmptyTracker(train.cars[0]?.z ?? 0);
    trainTrackers.set(train, t);
  }
  return t;
}

function resetTrackerForLap(tracker: TrainInternalState, leadZ: number, headS: number): void {
  tracker.lapActive = true;
  tracker.lapDistanceM = 0;
  tracker.lapElapsedSec = 0;
  tracker.maxSpeedMs = 0;
  tracker.maxPosVertG = 1.0;
  tracker.maxNegVertG = 1.0;
  tracker.maxLatG = 0;
  tracker.airTimeSec = 0;
  tracker.numDrops = 0;
  tracker.highestDropWz = 0;
  tracker.inDrop = false;
  tracker.dropStartZ = leadZ;
  tracker.dropLowestZ = leadZ;
  tracker.prevZ = leadZ;
  tracker.reversalAnchorS = headS;
  tracker.chainTickTimerSec = 0;
  tracker.brakingActive = false;
}

function clamp(v: number, lo: number, hi: number): number {
  if (Number.isNaN(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapS(s: number, totalLengthM: number): number {
  if (totalLengthM <= 0 || !Number.isFinite(s) || !Number.isFinite(totalLengthM)) {
    return 0;
  }
  const r = s % totalLengthM;
  const wrapped = r < 0 ? r + totalLengthM : r;
  return wrapped === 0 ? 0 : wrapped;
}

function normalizeQueryS(s: number, totalLengthM: number, isClosed: boolean): number {
  if (totalLengthM <= 0 || !Number.isFinite(totalLengthM)) return 0;
  if (isClosed) return wrapS(s, totalLengthM);
  if (s === Infinity) return totalLengthM;
  if (!Number.isFinite(s)) return 0;
  return clamp(s, 0, totalLengthM);
}

function signedArcDelta(
  fromS: number,
  toS: number,
  totalLengthM: number,
  isClosed: boolean,
): number {
  if (!isClosed || totalLengthM <= 0) {
    return toS - fromS;
  }
  let d = wrapS(toS - fromS, totalLengthM);
  if (d > totalLengthM * 0.5) {
    d -= totalLengthM;
  }
  return d;
}

function createFallbackSample(): TrackSample {
  return {
    s: 0,
    x: 0,
    y: 0,
    z: 0,
    tx: 1,
    ty: 0,
    tz: 0,
    ux: 0,
    uy: 0,
    uz: 1,
    rx: 0,
    ry: 1,
    rz: 0,
    pitchRad: 0,
    rollRad: 0,
    curvVert: 0,
    curvHoriz: 0,
  };
}

// Reusable module-level scratch samples (zero allocations in hot physics loop)
const scratchSampleA: TrackSample = createFallbackSample();
const scratchSampleB: TrackSample = createFallbackSample();

function createEmptyEvents(): PhysicsStepEvents {
  return {
    dispatchedTrains: [],
    unloadedTrains: [],
    completedLaps: [],
    crashes: [],
    stalls: [],
    audioCues: [],
  };
}

// Piece semantic classifiers (keeps physics.ts decoupled from trackCatalog.ts)
function isDownPieceType(type: TrackPieceType): boolean {
  return (
    type === 'flat_to_down1' ||
    type === 'down1' ||
    type === 'down1_to_flat' ||
    type === 'down1_to_down2' ||
    type === 'down2' ||
    type === 'down2_to_down1' ||
    type === 'turn_small_down1_l' ||
    type === 'turn_small_down1_r' ||
    type === 'turn_med_down1_l' ||
    type === 'turn_med_down1_r' ||
    type === 'helix_small_down_l' ||
    type === 'helix_small_down_r' ||
    type === 'helix_med_down_l' ||
    type === 'helix_med_down_r'
  );
}

function isInversionPieceType(type: TrackPieceType): boolean {
  return (
    type === 'loop_l' ||
    type === 'loop_r' ||
    type === 'corkscrew_l' ||
    type === 'corkscrew_r'
  );
}

function isHelixPieceType(type: TrackPieceType): boolean {
  return (
    type === 'helix_small_up_l' ||
    type === 'helix_small_up_r' ||
    type === 'helix_small_down_l' ||
    type === 'helix_small_down_r' ||
    type === 'helix_med_up_l' ||
    type === 'helix_med_up_r' ||
    type === 'helix_med_down_l' ||
    type === 'helix_med_down_r'
  );
}

function isFlatTurnPieceType(type: TrackPieceType): boolean {
  return (
    type === 'turn_small_l' ||
    type === 'turn_small_r' ||
    type === 'turn_med_l' ||
    type === 'turn_med_r' ||
    type === 'turn_large_l' ||
    type === 'turn_large_r' ||
    type === 's_bend_l' ||
    type === 's_bend_r'
  );
}

function isBankedTurnPieceType(type: TrackPieceType): boolean {
  return (
    type === 'turn_small_bank_l' ||
    type === 'turn_small_bank_r' ||
    type === 'turn_med_bank_l' ||
    type === 'turn_med_bank_r' ||
    type === 'turn_large_bank_l' ||
    type === 'turn_large_bank_r'
  );
}

function isSlopedTurnPieceType(type: TrackPieceType): boolean {
  return (
    type === 'turn_small_up1_l' ||
    type === 'turn_small_up1_r' ||
    type === 'turn_small_down1_l' ||
    type === 'turn_small_down1_r' ||
    type === 'turn_med_up1_l' ||
    type === 'turn_med_up1_r' ||
    type === 'turn_med_down1_l' ||
    type === 'turn_med_down1_r'
  );
}

function getTerrainZ(terrain: ParkTerrain, x: number, y: number): number {
  const maxIdx = Math.max(0, terrain.mapSize - 1);
  const ix = clamp(Math.floor(x), 0, maxIdx);
  const iy = clamp(Math.floor(y), 0, maxIdx);
  return terrain.terrainZ[ix]?.[iy] ?? 0;
}

// ============================================================================
// 3. ARC-LENGTH LOOKUP & INTERPOLATION (O(log P), ZERO HOT-PATH ALLOCS)
// ============================================================================

export function findPieceIndexAtS(
  pieces: readonly PlacedTrackPiece[],
  totalLengthM: number,
  s: number,
  isClosed: boolean,
): number {
  const count = pieces.length;
  if (count === 0 || !Number.isFinite(totalLengthM) || totalLengthM <= 0) {
    return -1;
  }
  const sQuery = normalizeQueryS(s, totalLengthM, isClosed);

  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (pieces[mid].startS <= sQuery) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function sampleTrackAtS(
  pieces: readonly PlacedTrackPiece[],
  totalLengthM: number,
  s: number,
  isClosed: boolean,
  out?: TrackSample,
): TrackSample {
  const target = out ?? createFallbackSample();
  const idx = findPieceIndexAtS(pieces, totalLengthM, s, isClosed);
  if (idx < 0) {
    target.s = 0;
    target.x = 0;
    target.y = 0;
    target.z = 0;
    target.tx = 1;
    target.ty = 0;
    target.tz = 0;
    target.ux = 0;
    target.uy = 0;
    target.uz = 1;
    target.rx = 0;
    target.ry = 1;
    target.rz = 0;
    target.pitchRad = 0;
    target.rollRad = 0;
    target.curvVert = 0;
    target.curvHoriz = 0;
    return target;
  }

  const piece = pieces[idx];
  const samples = piece.samples;
  const sQuery = normalizeQueryS(s, totalLengthM, isClosed);

  if (samples.length === 0) {
    target.s = 0;
    target.x = piece.entry.x + 0.5;
    target.y = piece.entry.y + 0.5;
    target.z = piece.entry.z;
    target.tx = 1;
    target.ty = 0;
    target.tz = 0;
    target.ux = 0;
    target.uy = 0;
    target.uz = 1;
    target.rx = 0;
    target.ry = 1;
    target.rz = 0;
    target.pitchRad = 0;
    target.rollRad = 0;
    target.curvVert = 0;
    target.curvHoriz = 0;
    return target;
  }

  if (samples.length === 1) {
    const only = samples[0];
    target.s = only.s;
    target.x = only.x;
    target.y = only.y;
    target.z = only.z;
    target.tx = only.tx;
    target.ty = only.ty;
    target.tz = only.tz;
    target.ux = only.ux;
    target.uy = only.uy;
    target.uz = only.uz;
    target.rx = only.rx;
    target.ry = only.ry;
    target.rz = only.rz;
    target.pitchRad = only.pitchRad;
    target.rollRad = only.rollRad;
    target.curvVert = only.curvVert;
    target.curvHoriz = only.curvHoriz;
    return target;
  }

  const localS = clamp(sQuery - piece.startS, 0, piece.lengthM);

  let lo = 0;
  let hi = samples.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (samples[mid].s <= localS) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const s0 = samples[lo];
  const s1 = samples[lo + 1];
  const span = s1.s - s0.s;
  const t = span > 1e-9 ? clamp((localS - s0.s) / span, 0, 1) : 0;

  target.s = localS;
  target.x = s0.x + (s1.x - s0.x) * t;
  target.y = s0.y + (s1.y - s0.y) * t;
  target.z = s0.z + (s1.z - s0.z) * t;
  target.pitchRad = s0.pitchRad + (s1.pitchRad - s0.pitchRad) * t;

  let dRoll = s1.rollRad - s0.rollRad;
  if (
    piece.type !== 'corkscrew_l' &&
    piece.type !== 'corkscrew_r' &&
    Math.abs(dRoll) > Math.PI
  ) {
    dRoll -= Math.sign(dRoll) * Math.PI * 2;
  }
  target.rollRad = s0.rollRad + dRoll * t;
  target.curvVert = s0.curvVert + (s1.curvVert - s0.curvVert) * t;
  target.curvHoriz = s0.curvHoriz + (s1.curvHoriz - s0.curvHoriz) * t;

  // Interpolate and re-normalize basis vectors
  const tx = s0.tx + (s1.tx - s0.tx) * t;
  const ty = s0.ty + (s1.ty - s0.ty) * t;
  const tz = s0.tz + (s1.tz - s0.tz) * t;
  const tLen = Math.sqrt(tx * tx + ty * ty + tz * tz);
  if (tLen > 1e-9) {
    target.tx = tx / tLen;
    target.ty = ty / tLen;
    target.tz = tz / tLen;
  } else {
    target.tx = s0.tx;
    target.ty = s0.ty;
    target.tz = s0.tz;
  }

  const ux = s0.ux + (s1.ux - s0.ux) * t;
  const uy = s0.uy + (s1.uy - s0.uy) * t;
  const uz = s0.uz + (s1.uz - s0.uz) * t;
  const uLen = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (uLen > 1e-9) {
    target.ux = ux / uLen;
    target.uy = uy / uLen;
    target.uz = uz / uLen;
  } else {
    target.ux = s0.ux;
    target.uy = s0.uy;
    target.uz = s0.uz;
  }

  const rx = s0.rx + (s1.rx - s0.rx) * t;
  const ry = s0.ry + (s1.ry - s0.ry) * t;
  const rz = s0.rz + (s1.rz - s0.rz) * t;
  const rLen = Math.sqrt(rx * rx + ry * ry + rz * rz);
  if (rLen > 1e-9) {
    target.rx = rx / rLen;
    target.ry = ry / rLen;
    target.rz = rz / rLen;
  } else {
    target.rx = s0.rx;
    target.ry = s0.ry;
    target.rz = s0.rz;
  }

  return target;
}

// ============================================================================
// 4. CANONICAL BLOCK SECTION PARTITIONER & TRAIN LIMITS
// ============================================================================

function findStationRunEnd(pieces: readonly PlacedTrackPiece[]): number {
  if (pieces.length === 0) return -1;
  let start = 0;
  if (pieces[0].type !== 'station') {
    start = pieces.findIndex((p) => p.type === 'station');
    if (start < 0) return -1;
  }
  let end = start;
  while (end + 1 < pieces.length && pieces[end + 1].type === 'station') {
    end++;
  }
  return end;
}

/**
 * Single canonical block-section partitioner shared by `trackGraph.validateCircuit`
 * and `physics.stepCoasterPhysics`.
 */
export function computeBlockZones(
  pieces: readonly PlacedTrackPiece[],
  totalLengthM: number,
  isClosed: boolean,
): BlockZone[] {
  const count = pieces.length;
  if (!isClosed || count === 0 || totalLengthM <= 0) {
    return [];
  }

  const stationEndIdx = findStationRunEnd(pieces);
  if (stationEndIdx < 0) {
    return [];
  }

  const boundaries: Array<{
    pieceIndex: number;
    kind: 'station' | 'lift_crest' | 'block_brake';
  }> = [{ pieceIndex: stationEndIdx, kind: 'station' }];

  for (let i = stationEndIdx + 1; i < count; i++) {
    const piece = pieces[i];
    const nextPiece = i + 1 < count ? pieces[i + 1] : null;
    if (piece.chainLift && (!nextPiece || !nextPiece.chainLift)) {
      boundaries.push({ pieceIndex: i, kind: 'lift_crest' });
    } else if (
      piece.type === 'block_brakes' &&
      (!nextPiece || nextPiece.type !== 'block_brakes')
    ) {
      boundaries.push({ pieceIndex: i, kind: 'block_brake' });
    }
  }

  if (boundaries.length === 1) {
    return [
      {
        index: 0,
        kind: 'station',
        startPieceIndex: 0,
        endPieceIndex: count - 1,
        startS: 0,
        endS: totalLengthM,
        occupiedByTrainId: null,
      },
    ];
  }

  const zones: BlockZone[] = [];
  const totalZones = boundaries.length;
  for (let b = 0; b < totalZones; b++) {
    const prev = boundaries[(b - 1 + totalZones) % totalZones];
    const curr = boundaries[b];
    const startPieceIndex = (prev.pieceIndex + 1) % count;
    const endPieceIndex = curr.pieceIndex;
    const startS = pieces[startPieceIndex].startS;
    const endS = pieces[endPieceIndex].startS + pieces[endPieceIndex].lengthM;
    zones.push({
      index: b,
      kind: curr.kind,
      startPieceIndex,
      endPieceIndex,
      startS,
      endS,
      occupiedByTrainId: null,
    });
  }

  return zones;
}

const BLOCK_ZONE_SAFETY_MARGIN_M = 0.75;

function getZoneArcLengthM(
  zone: BlockZone,
  totalLengthM: number,
  totalZones: number,
): number {
  if (totalZones <= 1) return totalLengthM;
  if (zone.startS < zone.endS) {
    return zone.endS - zone.startS;
  }
  if (totalLengthM > 0) {
    return totalLengthM - zone.startS + zone.endS;
  }
  return 0;
}

/**
 * Coalesces any non-station block section shorter than `trainLengthM + safetyMargin`
 * into its preceding block section so a stopped/held train never physically overhangs
 * backward into the upstream block and creates a circular deadlock.
 */
export function resolveEffectiveBlockZones(
  rawZones: readonly BlockZone[],
  trainLengthM: number,
  totalLengthM: number,
): BlockZone[] {
  if (rawZones.length === 0) return [];
  if (rawZones.length === 1) {
    return [{ ...rawZones[0], index: 0, occupiedByTrainId: null }];
  }

  const minZoneLenM = Math.max(0, trainLengthM) + BLOCK_ZONE_SAFETY_MARGIN_M;
  const effective: BlockZone[] = [
    { ...rawZones[0], index: 0, occupiedByTrainId: null },
  ];

  for (let i = 1; i < rawZones.length; i++) {
    const curr = rawZones[i];
    const currLen = getZoneArcLengthM(curr, totalLengthM, rawZones.length);
    if (currLen < minZoneLenM) {
      const prev = effective[effective.length - 1];
      prev.endPieceIndex = curr.endPieceIndex;
      prev.endS = curr.endS;
      if (prev.kind !== 'station') {
        prev.kind = curr.kind;
      }
    } else {
      effective.push({
        ...curr,
        index: effective.length,
        occupiedByTrainId: null,
      });
    }
  }

  if (effective.length === 1 && totalLengthM > 0) {
    effective[0].startPieceIndex = 0;
    effective[0].endPieceIndex = Math.max(
      effective[0].endPieceIndex,
      rawZones[rawZones.length - 1].endPieceIndex,
    );
    effective[0].startS = 0;
    effective[0].endS = totalLengthM;
  }

  return effective;
}

export function getMaxSafeTrains(
  coasterType: CoasterTypeId,
  blockZones: readonly BlockZone[],
  operatingMode: OperatingMode,
  stationLengthTiles: number,
  numCarsPerTrain?: number,
  totalLengthM?: number,
): number {
  const config = getCoasterConfig(coasterType);
  if (operatingMode === 'block_sectioned') {
    if (numCarsPerTrain !== undefined && blockZones.length >= 2) {
      const clampedCars = clamp(
        Math.floor(numCarsPerTrain),
        config.minCarsPerTrain,
        config.maxCarsPerTrain,
      );
      const trainLenM = Math.max(0, clampedCars - 1) * CAR_SPACING;
      const effZones = resolveEffectiveBlockZones(
        blockZones,
        trainLenM,
        totalLengthM ?? 0,
      );
      return Math.min(config.maxTrains, Math.max(1, effZones.length - 1));
    }
    return Math.min(config.maxTrains, Math.max(1, blockZones.length - 1));
  }
  return Math.min(
    config.maxTrains,
    Math.max(1, Math.floor(Math.max(1, stationLengthTiles) / 2)),
  );
}

function isSInBlock(
  sNorm: number,
  zone: BlockZone,
  totalZones: number,
): boolean {
  if (totalZones <= 1) return true;
  if (zone.startS < zone.endS) {
    return sNorm >= zone.startS && sNorm < zone.endS;
  }
  // Wrapping zone (e.g. Block 0 spanning from last block brake through wrap to stationEndS)
  return sNorm >= zone.startS || sNorm < zone.endS;
}

function findBlockIndexAtS(
  sNorm: number,
  blockZones: readonly BlockZone[],
): number {
  const totalZones = blockZones.length;
  if (totalZones === 0) return 0;
  for (let i = 0; i < totalZones; i++) {
    if (isSInBlock(sNorm, blockZones[i], totalZones)) {
      return i;
    }
  }
  return 0;
}

// ============================================================================
// 5. TRAIN CREATION & RESET
// ============================================================================

function updateTrainCarPoses(
  train: TrainState,
  pieces: readonly PlacedTrackPiece[],
  totalLengthM: number,
  isClosed: boolean,
): void {
  const n = train.cars.length;
  for (let k = 0; k < n; k++) {
    const sCar = isClosed
      ? wrapS(train.headS - k * CAR_SPACING, totalLengthM)
      : clamp(train.headS - k * CAR_SPACING, 0, totalLengthM);
    sampleTrackAtS(pieces, totalLengthM, sCar, isClosed, scratchSampleA);
    const car = train.cars[k];
    car.x = scratchSampleA.x;
    car.y = scratchSampleA.y;
    car.z = scratchSampleA.z;
    car.tx = scratchSampleA.tx;
    car.ty = scratchSampleA.ty;
    car.tz = scratchSampleA.tz;
    car.ux = scratchSampleA.ux;
    car.uy = scratchSampleA.uy;
    car.uz = scratchSampleA.uz;
    car.pitchRad = scratchSampleA.pitchRad;
    car.rollRad = scratchSampleA.rollRad;
  }
}

function makeEmptyCars(count: number): CarPose[] {
  const cars: CarPose[] = new Array(count);
  for (let i = 0; i < count; i++) {
    cars[i] = {
      x: 0,
      y: 0,
      z: 0,
      tx: 1,
      ty: 0,
      tz: 0,
      ux: 0,
      uy: 0,
      uz: 1,
      pitchRad: 0,
      rollRad: 0,
    };
  }
  return cars;
}

export function createInitialTrains(
  coaster: CoasterRuntime,
  piecesArg?: readonly PlacedTrackPiece[],
  totalLengthMArg?: number,
  isClosedArg?: boolean,
): TrainState[] {
  const pieces = piecesArg ?? coaster.pieces;
  const totalLengthM = totalLengthMArg ?? coaster.totalLengthM;
  const isClosed = isClosedArg ?? coaster.isCircuitClosed;

  if (pieces.length === 0 || totalLengthM <= 0) {
    return [];
  }

  const config = getCoasterConfig(coaster.type);
  const blockZones =
    coaster.blockZones.length > 0 || !isClosed
      ? coaster.blockZones
      : computeBlockZones(pieces, totalLengthM, isClosed);

  const stationEndIdx = findStationRunEnd(pieces);
  const stationEndS =
    stationEndIdx >= 0
      ? pieces[stationEndIdx].startS + pieces[stationEndIdx].lengthM
      : Math.min(totalLengthM, pieces[0].lengthM);
  const maxCarsForStation =
    stationEndIdx >= 0
      ? Math.max(
          config.minCarsPerTrain,
          Math.floor(Math.max(0, stationEndS - 0.5) / CAR_SPACING) + 1,
        )
      : config.maxCarsPerTrain;
  const numCars = clamp(
    Math.floor(coaster.operatingConfig.numCarsPerTrain),
    config.minCarsPerTrain,
    Math.min(config.maxCarsPerTrain, maxCarsForStation),
  );
  const trainLenM = Math.max(0, numCars - 1) * CAR_SPACING;
  const effectiveZones =
    isClosed && coaster.operatingConfig.mode === 'block_sectioned'
      ? resolveEffectiveBlockZones(blockZones, trainLenM, totalLengthM)
      : blockZones;
  const maxSafe = isClosed
    ? getMaxSafeTrains(
        coaster.type,
        blockZones,
        coaster.operatingConfig.mode,
        coaster.stationLengthTiles,
        numCars,
        totalLengthM,
      )
    : 1;
  const numTrains = clamp(Math.floor(coaster.operatingConfig.numTrains), 1, maxSafe);

  // Candidate block zones for extra trains in block_sectioned mode (last block_brake first, then lift_crest)
  const holdZones = [
    ...effectiveZones.filter((z) => z.kind === 'block_brake').reverse(),
    ...effectiveZones.filter((z) => z.kind === 'lift_crest').reverse(),
  ];

  const trains: TrainState[] = [];
  for (let t = 0; t < numTrains; t++) {
    let headS = Math.max(0, stationEndS - 0.5);
    let status: TrainState['status'] =
      coaster.status === 'testing' ? 'waiting_dispatch' : 'loading';
    let currentBlockIdx = 0;

    if (t > 0) {
      if (
        coaster.operatingConfig.mode === 'block_sectioned' &&
        t - 1 < holdZones.length
      ) {
        const zone = holdZones[t - 1];
        headS = wrapS(zone.endS - 0.5, totalLengthM);
        status = 'blocked_hold';
        currentBlockIdx = zone.index;
      } else {
        headS = isClosed
          ? wrapS(stationEndS - 0.5 - t * (trainLenM + 1.2), totalLengthM)
          : Math.max(0, stationEndS - 0.5 - t * (trainLenM + 1.2));
        status = 'waiting_dispatch';
        currentBlockIdx = findBlockIndexAtS(headS, effectiveZones);
      }
    } else if (effectiveZones.length > 0) {
      currentBlockIdx = findBlockIndexAtS(headS, effectiveZones);
    }

    const train: TrainState = {
      id: t,
      status,
      headS,
      speedMs: 0,
      accelMs2: 0,
      riders: 0,
      vertG: 1.0,
      latG: 0,
      longG: 0,
      cars: makeEmptyCars(numCars),
      stallTimerSec: 0,
      dwellTimerSec: 0,
      currentBlockIdx,
      reversalCount: 0,
      lastSpeedSign: 0,
      lapTimeSec: 0,
      highLatGTimerSec: 0,
    };

    updateTrainCarPoses(train, pieces, totalLengthM, isClosed);
    const tracker = createEmptyTracker(train.cars[0]?.z ?? 0);
    trainTrackers.set(train, tracker);
    trains.push(train);
  }

  return trains;
}

export function resetCoasterPhysics(coaster: CoasterRuntime): void {
  coaster.crashed = false;
  coaster.crashReason = null;
  coaster.stalled = false;
  coaster.crashParticles = [];
  coaster.blockZones = computeBlockZones(
    coaster.pieces,
    coaster.totalLengthM,
    coaster.isCircuitClosed,
  );
  coaster.trains = createInitialTrains(coaster);
  coaster.telemetry.currentSpeedMs = 0;
  coaster.telemetry.currentVertG = 1.0;
  coaster.telemetry.currentLatG = 0;
  coaster.telemetry.currentLongG = 0;
}

// ============================================================================
// 6. DETERMINISTIC CRASH PARTICLES
// ============================================================================

function spawnCrashParticles(
  coaster: CoasterRuntime,
  trainId: number,
  carIndex: number,
  x: number,
  y: number,
  z: number,
): void {
  let seed =
    ((trainId + 1) * 73856093) ^
    ((carIndex + 1) * 19349663) ^
    (Math.round(x * 100) * 83492791) ^
    (Math.round(y * 100) * 2654435761);

  const nextRand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return ((seed >>> 0) % 10000) / 10000;
  };

  const kinds: readonly ('fire' | 'smoke' | 'debris')[] = ['fire', 'smoke', 'debris'];
  let nextId =
    coaster.crashParticles.length > 0
      ? coaster.crashParticles[coaster.crashParticles.length - 1].id + 1
      : 1;

  for (let i = 0; i < 12; i++) {
    const kind = kinds[i % 3];
    const angle = nextRand() * Math.PI * 2;
    const horizSpeed =
      kind === 'debris'
        ? 3.0 + nextRand() * 6.5
        : kind === 'fire'
          ? 1.0 + nextRand() * 3.0
          : 0.6 + nextRand() * 2.0;
    const vz =
      kind === 'debris'
        ? 4.0 + nextRand() * 6.0
        : kind === 'fire'
          ? 2.0 + nextRand() * 3.0
          : 1.5 + nextRand() * 2.0;
    const maxAgeSec =
      kind === 'smoke'
        ? 2.0 + nextRand() * 1.4
        : kind === 'fire'
          ? 0.9 + nextRand() * 0.7
          : 1.4 + nextRand() * 1.0;

    const particle: CrashParticle = {
      id: nextId++,
      x,
      y,
      z: z + 0.5,
      vx: Math.cos(angle) * horizSpeed,
      vy: Math.sin(angle) * horizSpeed,
      vz,
      ageSec: 0,
      maxAgeSec,
      kind,
      size: kind === 'smoke' ? 10 + nextRand() * 8 : kind === 'fire' ? 7 + nextRand() * 6 : 4 + nextRand() * 4,
    };
    coaster.crashParticles.push(particle);
  }

  if (coaster.crashParticles.length > MAX_CRASH_PARTICLES) {
    coaster.crashParticles.splice(0, coaster.crashParticles.length - MAX_CRASH_PARTICLES);
  }
}

function stepCrashParticles(coaster: CoasterRuntime, dt: number): void {
  if (coaster.crashParticles.length === 0) return;
  let writeIdx = 0;
  for (let i = 0; i < coaster.crashParticles.length; i++) {
    const p = coaster.crashParticles[i];
    p.ageSec += dt;
    if (p.ageSec >= p.maxAgeSec) continue;

    p.x += (p.vx * dt) / TILE_M;
    p.y += (p.vy * dt) / TILE_M;
    p.z += (p.vz * dt) / WZ_M;

    if (p.kind === 'debris') {
      p.vz -= GRAVITY * dt;
    } else if (p.kind === 'smoke') {
      p.vz += 1.8 * dt;
      p.vx *= Math.max(0, 1 - 1.5 * dt);
      p.vy *= Math.max(0, 1 - 1.5 * dt);
    } else {
      p.vz += 0.6 * dt;
      p.vx *= Math.max(0, 1 - 2.0 * dt);
      p.vy *= Math.max(0, 1 - 2.0 * dt);
    }

    coaster.crashParticles[writeIdx++] = p;
  }
  coaster.crashParticles.length = writeIdx;
}

// ============================================================================
// 7. TELEMETRY COMPLETION & BALLISTIC LAUNCH HELPERS
// ============================================================================

function computeStaticTrackTelemetry(
  pieces: readonly PlacedTrackPiece[],
  existing: RideTelemetry,
): {
  numInversions: number;
  numHelices: number;
  flatTurns: number;
  bankedTurns: number;
  slopedTurns: number;
  shelteredLengthM: number;
  numShelteredSections: number;
  bankedUnderShelter: boolean;
  proximityScore: number;
} {
  let numInversions = 0;
  let numHelices = 0;
  let flatTurns = 0;
  let bankedTurns = 0;
  let slopedTurns = 0;
  let shelteredLengthM = 0;
  let numShelteredSections = 0;
  let bankedUnderShelter = false;
  let prevSheltered = false;

  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (isInversionPieceType(p.type)) numInversions++;
    if (isHelixPieceType(p.type)) numHelices++;
    else if (isFlatTurnPieceType(p.type)) flatTurns++;
    else if (isBankedTurnPieceType(p.type)) bankedTurns++;
    else if (isSlopedTurnPieceType(p.type)) slopedTurns++;

    if (p.isSheltered) {
      shelteredLengthM += p.lengthM;
      if (!prevSheltered) {
        numShelteredSections++;
      }
      if (p.entry.bank !== 0 || p.exit.bank !== 0) {
        bankedUnderShelter = true;
      }
      prevSheltered = true;
    } else {
      prevSheltered = false;
    }
  }

  return {
    numInversions,
    numHelices,
    flatTurns,
    bankedTurns,
    slopedTurns,
    shelteredLengthM:
      existing.shelteredLengthM > 0 ? existing.shelteredLengthM : shelteredLengthM,
    numShelteredSections:
      existing.numShelteredSections > 0
        ? existing.numShelteredSections
        : numShelteredSections,
    bankedUnderShelter: existing.bankedUnderShelter || bankedUnderShelter,
    proximityScore: existing.proximityScore,
  };
}

function getActiveLiftSpeedMs(coaster: CoasterRuntime): number {
  const config = getCoasterConfig(coaster.type);
  if (
    config.hasCableLift &&
    coaster.operatingConfig.useCableLift &&
    config.cableLiftSpeedMinMph !== null &&
    config.cableLiftSpeedMaxMph !== null
  ) {
    const mph = clamp(
      coaster.operatingConfig.liftSpeedMph,
      config.cableLiftSpeedMinMph,
      config.cableLiftSpeedMaxMph,
    );
    return mph * MPH_TO_MS;
  }
  const mph = clamp(
    coaster.operatingConfig.liftSpeedMph,
    config.liftSpeedMinMph,
    config.liftSpeedMaxMph,
  );
  return mph * MPH_TO_MS;
}

function getRequiredRiders(coaster: CoasterRuntime, capacity: number): number {
  switch (coaster.operatingConfig.loadRule) {
    case 'any':
      return 0;
    case 'quarter':
      return Math.ceil(capacity * 0.25);
    case 'half':
      return Math.ceil(capacity * 0.5);
    case 'three_quarters':
      return Math.ceil(capacity * 0.75);
    case 'full':
      return capacity;
  }
}

function launchTrainDerailment(
  train: TrainState,
  tracker: TrainInternalState,
  pieces: readonly PlacedTrackPiece[],
  totalLengthM: number,
  isClosed: boolean,
  kind: 'lateral_derailment' | 'ejector_derailment',
  reason: string,
  pieceIndex: number,
): void {
  train.status = 'flying_off';
  tracker.pendingCrashKind = kind;
  tracker.pendingCrashReason = reason;
  tracker.pendingCrashPieceIndex = pieceIndex;
  tracker.crashEventEmitted = false;
  tracker.launchSpeedMs = train.speedMs;

  const v = train.speedMs;
  const absLatG = Math.abs(train.latG);
  const latSign = train.latG >= 0 ? 1 : -1;
  const vLat = kind === 'lateral_derailment' ? Math.min(8.0, absLatG * 1.2) * latSign : 0;
  const vUp = kind === 'lateral_derailment' ? 2.0 : 4.5;

  for (let k = 0; k < train.cars.length; k++) {
    const sCar = isClosed
      ? wrapS(train.headS - k * CAR_SPACING, totalLengthM)
      : clamp(train.headS - k * CAR_SPACING, 0, totalLengthM);
    sampleTrackAtS(pieces, totalLengthM, sCar, isClosed, scratchSampleA);
    const car = train.cars[k];
    car.vx = scratchSampleA.tx * v + scratchSampleA.rx * vLat + scratchSampleA.ux * vUp;
    car.vy = scratchSampleA.ty * v + scratchSampleA.ry * vLat + scratchSampleA.uy * vUp;
    car.vz = scratchSampleA.tz * v + scratchSampleA.rz * vLat + scratchSampleA.uz * vUp;
    car.crashed = false;
  }
}

function launchTrainIncompleteFlyOff(
  train: TrainState,
  tracker: TrainInternalState,
  pieces: readonly PlacedTrackPiece[],
  totalLengthM: number,
): void {
  const launchV = Math.max(0.5, train.speedMs);
  train.status = 'flying_off';
  tracker.pendingCrashKind = 'incomplete_track_flyoff';
  tracker.pendingCrashReason = 'Train Flew Off Incomplete Track!';
  tracker.pendingCrashPieceIndex = Math.max(0, pieces.length - 1);
  tracker.crashEventEmitted = false;
  tracker.launchSpeedMs = launchV;
  tracker.carArcS = new Array(train.cars.length);

  sampleTrackAtS(pieces, totalLengthM, totalLengthM, false, scratchSampleB);
  for (let k = 0; k < train.cars.length; k++) {
    const carS = Math.max(0, train.headS - k * CAR_SPACING);
    tracker.carArcS[k] = carS;
    const car = train.cars[k];
    car.crashed = false;
    if (carS >= totalLengthM) {
      car.x = scratchSampleB.x;
      car.y = scratchSampleB.y;
      car.z = scratchSampleB.z;
      car.tx = scratchSampleB.tx;
      car.ty = scratchSampleB.ty;
      car.tz = scratchSampleB.tz;
      car.ux = scratchSampleB.ux;
      car.uy = scratchSampleB.uy;
      car.uz = scratchSampleB.uz;
      car.pitchRad = scratchSampleB.pitchRad;
      car.rollRad = scratchSampleB.rollRad;
      car.vx = scratchSampleB.tx * launchV;
      car.vy = scratchSampleB.ty * launchV;
      car.vz = scratchSampleB.tz * launchV;
    } else {
      car.vx = undefined;
      car.vy = undefined;
      car.vz = undefined;
    }
  }
}

function stepFlyingOffTrain(
  coaster: CoasterRuntime,
  train: TrainState,
  tracker: TrainInternalState,
  terrain: ParkTerrain,
  dtSub: number,
  events: PhysicsStepEvents,
): void {
  const pieces = coaster.pieces;
  const totalLengthM = coaster.totalLengthM;
  let allCrashed = true;

  for (let k = 0; k < train.cars.length; k++) {
    const car = train.cars[k];
    if (car.crashed) continue;

    // Sequential launch for trailing cars on incomplete-track fly-off
    if (car.vx === undefined) {
      allCrashed = false;
      const nextS = (tracker.carArcS[k] ?? 0) + tracker.launchSpeedMs * dtSub;
      tracker.carArcS[k] = nextS;
      if (nextS >= totalLengthM) {
        sampleTrackAtS(pieces, totalLengthM, totalLengthM, false, scratchSampleB);
        car.x = scratchSampleB.x;
        car.y = scratchSampleB.y;
        car.z = scratchSampleB.z;
        car.vx = scratchSampleB.tx * tracker.launchSpeedMs;
        car.vy = scratchSampleB.ty * tracker.launchSpeedMs;
        car.vz = scratchSampleB.tz * tracker.launchSpeedMs;
      } else {
        sampleTrackAtS(pieces, totalLengthM, nextS, false, scratchSampleA);
        car.x = scratchSampleA.x;
        car.y = scratchSampleA.y;
        car.z = scratchSampleA.z;
        car.tx = scratchSampleA.tx;
        car.ty = scratchSampleA.ty;
        car.tz = scratchSampleA.tz;
        car.ux = scratchSampleA.ux;
        car.uy = scratchSampleA.uy;
        car.uz = scratchSampleA.uz;
        car.pitchRad = scratchSampleA.pitchRad;
        car.rollRad = scratchSampleA.rollRad;
      }
      continue;
    }

    const vx = car.vx;
    const vy = car.vy ?? 0;
    const vz = car.vz ?? 0;

    car.x += (vx * dtSub) / TILE_M;
    car.y += (vy * dtSub) / TILE_M;
    car.z += (vz * dtSub) / WZ_M;
    const nextVz = vz - GRAVITY * dtSub;
    car.vz = nextVz;

    const speed = Math.sqrt(vx * vx + vy * vy + nextVz * nextVz);
    if (speed > 1e-6) {
      car.tx = vx / speed;
      car.ty = vy / speed;
      car.tz = nextVz / speed;
      car.pitchRad = Math.asin(clamp(car.tz, -1, 1));
    }

    const outOfBounds =
      car.x < 0 ||
      car.x >= terrain.mapSize ||
      car.y < 0 ||
      car.y >= terrain.mapSize;
    const groundZ = getTerrainZ(terrain, car.x, car.y);

    if (outOfBounds || car.z <= groundZ) {
      car.x = clamp(car.x, 0, Math.max(0, terrain.mapSize - 0.01));
      car.y = clamp(car.y, 0, Math.max(0, terrain.mapSize - 0.01));
      car.z = groundZ;
      car.vx = 0;
      car.vy = 0;
      car.vz = 0;
      car.crashed = true;

      spawnCrashParticles(coaster, train.id, k, car.x, car.y, groundZ);

      if (!tracker.crashEventEmitted) {
        tracker.crashEventEmitted = true;
        const kind = tracker.pendingCrashKind ?? 'incomplete_track_flyoff';
        const reason = tracker.pendingCrashReason ?? 'Train crashed!';
        coaster.crashed = true;
        coaster.crashReason = reason;
        coaster.status = 'closed';
        events.crashes.push({
          trainId: train.id,
          kind,
          reason,
          x: car.x,
          y: car.y,
          z: groundZ,
          ridersAboard: train.riders,
          pieceIndex: tracker.pendingCrashPieceIndex,
        });
        events.audioCues.push({ type: 'crash', trainId: train.id });
      }
    } else {
      allCrashed = false;
    }
  }

  if (allCrashed) {
    train.status = 'crashed';
    train.speedMs = 0;
    train.accelMs2 = 0;
  }
}

// ============================================================================
// 8. BLOCK OCCUPANCY & TRAIN-TO-TRAIN COLLISION
// ============================================================================

function computeMaxTrainLengthM(
  trains: readonly TrainState[],
  fallbackCars: number,
): number {
  let maxCars = 0;
  for (let i = 0; i < trains.length; i++) {
    if (trains[i].cars.length > maxCars) {
      maxCars = trains[i].cars.length;
    }
  }
  if (maxCars === 0) {
    maxCars = Math.max(1, Math.floor(fallbackCars));
  }
  return Math.max(0, maxCars - 1) * CAR_SPACING;
}

function isPieceInEndBrakeRun(
  pieces: readonly PlacedTrackPiece[],
  zone: BlockZone,
  pieceIdx: number,
): boolean {
  if (pieceIdx < 0 || pieceIdx >= pieces.length) return false;
  if (pieceIdx === zone.endPieceIndex) return true;
  if (pieces[pieceIdx].type !== 'block_brakes') return false;
  const count = pieces.length;
  let cur = pieceIdx;
  for (let steps = 0; steps < count; steps++) {
    if (pieces[cur].type !== 'block_brakes') return false;
    if (cur === zone.endPieceIndex) return true;
    cur = (cur + 1) % count;
  }
  return false;
}

function updateBlockOccupancy(
  coaster: CoasterRuntime,
  zones: readonly BlockZone[],
): void {
  const totalZones = zones.length;
  if (totalZones === 0 || coaster.totalLengthM <= 0) return;

  for (let i = 0; i < totalZones; i++) {
    zones[i].occupiedByTrainId = null;
  }

  for (let t = 0; t < coaster.trains.length; t++) {
    const train = coaster.trains[t];
    if (train.status === 'flying_off' || train.status === 'crashed') continue;

    const headNorm = coaster.isCircuitClosed
      ? wrapS(train.headS, coaster.totalLengthM)
      : clamp(train.headS, 0, coaster.totalLengthM);
    train.currentBlockIdx = findBlockIndexAtS(headNorm, zones);

    const parkedInStationBlock =
      totalZones >= 2 &&
      train.currentBlockIdx === 0 &&
      (train.status === 'loading' ||
        train.status === 'unloading' ||
        train.status === 'waiting_dispatch');

    if (parkedInStationBlock) {
      zones[0].occupiedByTrainId = train.id;
      continue;
    }

    const nCars = Math.max(1, train.cars.length);
    for (let k = 0; k < nCars; k++) {
      const sCar = coaster.isCircuitClosed
        ? wrapS(train.headS - k * CAR_SPACING, coaster.totalLengthM)
        : clamp(train.headS - k * CAR_SPACING, 0, coaster.totalLengthM);
      for (let z = 0; z < totalZones; z++) {
        if (isSInBlock(sCar, zones[z], totalZones)) {
          zones[z].occupiedByTrainId = train.id;
        }
      }
    }
  }

  if (zones !== coaster.blockZones) {
    for (let r = 0; r < coaster.blockZones.length; r++) {
      const raw = coaster.blockZones[r];
      const probeS = wrapS(raw.endS - 0.01, coaster.totalLengthM);
      const effIdx = findBlockIndexAtS(probeS, zones);
      raw.occupiedByTrainId = zones[effIdx]?.occupiedByTrainId ?? null;
    }
  }
}

function checkRearEndCollisions(
  coaster: CoasterRuntime,
  events: PhysicsStepEvents,
): void {
  const trains = coaster.trains;
  const count = trains.length;
  if (count < 2 || coaster.totalLengthM <= 0) return;

  const L = coaster.totalLengthM;
  const isClosed = coaster.isCircuitClosed;

  for (let i = 0; i < count; i++) {
    const a = trains[i];
    if (a.status === 'flying_off' || a.status === 'crashed') continue;

    for (let j = 0; j < count; j++) {
      if (i === j) continue;
      const b = trains[j];
      if (b.status === 'flying_off' || b.status === 'crashed') continue;

      const bLen = Math.max(0, b.cars.length - 1) * CAR_SPACING;
      const bTailS = isClosed ? wrapS(b.headS - bLen, L) : Math.max(0, b.headS - bLen);
      const gap = signedArcDelta(a.headS, bTailS, L, isClosed);

      const isClosing = a.speedMs > b.speedMs + 0.01 || gap < 0;
      if (gap <= 0.4 && gap >= -CAR_SPACING && isClosing) {
        const relSpeed = Math.abs(a.speedMs - b.speedMs);

        if (relSpeed > COLLISION_CRASH_SPEED_MS) {
          a.status = 'crashed';
          a.speedMs = 0;
          a.accelMs2 = 0;
          for (let k = 0; k < a.cars.length; k++) a.cars[k].crashed = true;

          b.status = 'crashed';
          b.speedMs = 0;
          b.accelMs2 = 0;
          for (let k = 0; k < b.cars.length; k++) b.cars[k].crashed = true;

          const impactX = a.cars[0]?.x ?? 0;
          const impactY = a.cars[0]?.y ?? 0;
          const impactZ = a.cars[0]?.z ?? 0;
          const mph = relSpeed / MPH_TO_MS;
          const reason = `Rear-end collision at ${mph.toFixed(1)} mph!`;

          spawnCrashParticles(coaster, a.id, 0, impactX, impactY, impactZ);
          spawnCrashParticles(coaster, b.id, 0, impactX, impactY, impactZ);

          coaster.crashed = true;
          coaster.crashReason = reason;
          coaster.status = 'closed';

          const pieceIndex = findPieceIndexAtS(coaster.pieces, L, a.headS, isClosed);
          events.crashes.push({
            trainId: a.id,
            kind: 'rear_end_collision',
            reason,
            x: impactX,
            y: impactY,
            z: impactZ,
            ridersAboard: a.riders + b.riders,
            pieceIndex: pieceIndex >= 0 ? pieceIndex : null,
          });
          events.audioCues.push({ type: 'crash', trainId: a.id });
          return;
        }

        // Gentle bump (<= 14.0 mph): separate & damped equal-mass momentum transfer (NO crash)
        a.headS = isClosed ? wrapS(bTailS - 0.45, L) : Math.max(0, bTailS - 0.45);
        const bParked =
          b.status === 'loading' ||
          b.status === 'unloading' ||
          b.status === 'waiting_dispatch' ||
          b.status === 'blocked_hold' ||
          b.status === 'stalled';

        if (bParked) {
          a.speedMs = Math.min(a.speedMs, b.speedMs * 0.5);
        } else {
          const vA = a.speedMs;
          const vB = b.speedMs;
          const vMid = (vA + vB) * 0.5;
          const e = 0.2;
          a.speedMs = vMid - 0.5 * e * (vA - vB);
          b.speedMs = vMid + 0.5 * e * (vA - vB);
        }
        updateTrainCarPoses(a, coaster.pieces, L, isClosed);
      }
    }
  }
}

// ============================================================================
// 9. MAIN FIXED-TIMESTEP PHYSICS INTEGRATOR
// ============================================================================

export function stepCoasterPhysics(
  coaster: CoasterRuntime,
  terrain: ParkTerrain,
  dt: number,
  options?: PhysicsStepOptions,
): PhysicsStepEvents {
  const events = createEmptyEvents();
  if (!Number.isFinite(dt) || dt <= 0) {
    return events;
  }

  const dtClamped = Math.min(dt, PHYSICS_MAX_DT);
  const dtSub = dtClamped / PHYSICS_SUBSTEPS;

  // Always advance crash particles (even after ride closes on crash)
  stepCrashParticles(coaster, dtClamped);

  if (coaster.pieces.length === 0 || coaster.totalLengthM <= 0) {
    return events;
  }

  // If ride is closed, only continue stepping airborne 'flying_off' trains until all cars land
  if (coaster.status === 'closed') {
    for (let sub = 0; sub < PHYSICS_SUBSTEPS; sub++) {
      for (let t = 0; t < coaster.trains.length; t++) {
        const train = coaster.trains[t];
        if (train.status === 'flying_off') {
          stepFlyingOffTrain(coaster, train, getTracker(train), terrain, dtSub, events);
        }
      }
    }
    return events;
  }

  // Ensure blockZones & trains exist when running in testing/open mode
  if (coaster.isCircuitClosed && coaster.blockZones.length === 0) {
    coaster.blockZones = computeBlockZones(
      coaster.pieces,
      coaster.totalLengthM,
      coaster.isCircuitClosed,
    );
  }
  if (coaster.trains.length === 0) {
    coaster.trains = createInitialTrains(coaster);
  }

  const config = getCoasterConfig(coaster.type);
  const pieces = coaster.pieces;
  const L = coaster.totalLengthM;
  const isClosed = coaster.isCircuitClosed;
  const stationEndIdx = findStationRunEnd(pieces);
  const stationEndS =
    stationEndIdx >= 0
      ? pieces[stationEndIdx].startS + pieces[stationEndIdx].lengthM
      : Math.min(L, pieces[0].lengthM);
  const stationStopS = Math.max(0, stationEndS - 0.5);
  const activeLiftSpeedMs = getActiveLiftSpeedMs(coaster);
  const maxTrainLenM = computeMaxTrainLengthM(
    coaster.trains,
    coaster.operatingConfig.numCarsPerTrain,
  );
  const effectiveZones =
    coaster.operatingConfig.mode === 'block_sectioned' && isClosed
      ? resolveEffectiveBlockZones(coaster.blockZones, maxTrainLenM, L)
      : coaster.blockZones;
  const isBlockMode =
    coaster.operatingConfig.mode === 'block_sectioned' &&
    isClosed &&
    effectiveZones.length >= 2;
  const brakesFailed = coaster.economy.breakdown === 'brakes_failure';

  for (let sub = 0; sub < PHYSICS_SUBSTEPS; sub++) {
    updateBlockOccupancy(coaster, effectiveZones);

    for (let t = 0; t < coaster.trains.length; t++) {
      const train = coaster.trains[t];
      const tracker = getTracker(train);

      if (train.status === 'crashed' || train.status === 'stalled') {
        continue;
      }

      if (train.status === 'flying_off') {
        stepFlyingOffTrain(coaster, train, tracker, terrain, dtSub, events);
        continue;
      }

      if (train.status === 'unloading') {
        train.speedMs = 0;
        train.accelMs2 = 0;
        const unloadDuration = 2.0 + 0.15 * train.riders;
        train.dwellTimerSec += dtSub;
        if (train.dwellTimerSec >= unloadDuration) {
          events.unloadedTrains.push({
            trainId: train.id,
            ridersUnloaded: train.riders,
          });
          train.riders = 0;
          train.dwellTimerSec = 0;
          train.status = coaster.status === 'testing' ? 'waiting_dispatch' : 'loading';
        }
        continue;
      }

      if (train.status === 'loading') {
        train.speedMs = 0;
        train.accelMs2 = 0;
        train.dwellTimerSec += dtSub;
        if (coaster.status === 'testing') {
          if (train.dwellTimerSec >= 0.25) {
            train.status = 'waiting_dispatch';
          }
          continue;
        }
        const bkd = coaster.economy.breakdown;
        if (bkd !== 'none' && bkd !== 'brakes_failure') {
          continue;
        }
        const cap = Math.max(1, train.cars.length) * config.seatsPerCar;
        const avail = Math.max(0, options?.queueLength ?? 0);
        const reqRiders = getRequiredRiders(coaster, cap);
        const minWait = Math.max(0, coaster.operatingConfig.minWaitSec);
        const maxWait = Math.max(minWait, coaster.operatingConfig.maxWaitSec);
        if (
          train.dwellTimerSec >= minWait &&
          (avail >= reqRiders || train.dwellTimerSec >= maxWait)
        ) {
          train.status = 'waiting_dispatch';
        }
        continue;
      }

      if (train.status === 'waiting_dispatch') {
        train.speedMs = 0;
        train.accelMs2 = 0;

        let canDispatch = true;
        if (isBlockMode) {
          const nextBlock = effectiveZones[1];
          if (
            nextBlock &&
            nextBlock.occupiedByTrainId !== null &&
            nextBlock.occupiedByTrainId !== train.id
          ) {
            canDispatch = false;
          }
        } else if (coaster.trains.length > 1 && isClosed) {
          const trainLenM = Math.max(0, train.cars.length - 1) * CAR_SPACING;
          for (let j = 0; j < coaster.trains.length; j++) {
            if (j === t) continue;
            const other = coaster.trains[j];
            if (other.status === 'flying_off' || other.status === 'crashed') continue;
            const otherLen = Math.max(0, other.cars.length - 1) * CAR_SPACING;
            const otherTailS = wrapS(other.headS - otherLen, L);
            const aheadGap = signedArcDelta(stationEndS, otherTailS, L, true);
            if (aheadGap >= -otherLen && aheadGap < trainLenM + 0.5) {
              canDispatch = false;
              break;
            }
          }
        }

        if (canDispatch) {
          const cap = Math.max(1, train.cars.length) * config.seatsPerCar;
          const boarded =
            coaster.status === 'open'
              ? options?.onDispatch
                ? Math.max(0, Math.min(cap, options.onDispatch(train.id, cap)))
                : Math.min(Math.max(0, options?.queueLength ?? 0), cap)
              : 0;
          train.riders = boarded;
          train.status = 'departing';
          train.speedMs = STATION_DEPART_SPEED_MS;
          train.accelMs2 = 0;
          train.dwellTimerSec = 0;
          train.stallTimerSec = 0;
          train.reversalCount = 0;
          train.lastSpeedSign = 1;
          train.lapTimeSec = 0;
          train.highLatGTimerSec = 0;

          sampleTrackAtS(pieces, L, train.headS, isClosed, scratchSampleA);
          resetTrackerForLap(tracker, scratchSampleA.z, train.headS);

          events.dispatchedTrains.push({
            trainId: train.id,
            ridersBoarded: boarded,
            trainCapacity: cap,
          });
        }
        continue;
      }

      if (train.status === 'blocked_hold') {
        train.speedMs = 0;
        train.accelMs2 = 0;
        if (isBlockMode) {
          const zoneIdx = clamp(train.currentBlockIdx, 0, effectiveZones.length - 1);
          const zone = effectiveZones[zoneIdx];
          const nextBlock =
            effectiveZones[(zoneIdx + 1) % effectiveZones.length];
          if (
            nextBlock.occupiedByTrainId === null ||
            nextBlock.occupiedByTrainId === train.id
          ) {
            train.status = 'travelling';
            train.speedMs =
              zone.kind === 'lift_crest'
                ? Math.max(train.speedMs, activeLiftSpeedMs)
                : Math.max(train.speedMs, BLOCK_BRAKE_RELEASE_SPEED_MS);
            train.stallTimerSec = 0;
          }
        } else {
          // Mode switched out of block_sectioned -> release immediately
          train.status = 'travelling';
          train.speedMs = BLOCK_BRAKE_RELEASE_SPEED_MS;
        }
        continue;
      }

      if (train.status === 'departing') {
        train.speedMs = Math.max(train.speedMs, STATION_DEPART_SPEED_MS);
        train.accelMs2 = 0;
        const ds = train.speedMs * dtSub;
        train.headS = isClosed ? wrapS(train.headS + ds, L) : train.headS + ds;
        tracker.lapDistanceM += ds;
        tracker.lapElapsedSec += dtSub;
        tracker.maxSpeedMs = Math.max(tracker.maxSpeedMs, train.speedMs);

        if (!isClosed && train.headS >= L) {
          launchTrainIncompleteFlyOff(train, tracker, pieces, L);
          continue;
        }

        updateTrainCarPoses(train, pieces, L, isClosed);
        const leadIdx = findPieceIndexAtS(pieces, L, train.headS, isClosed);
        if (leadIdx >= 0 && pieces[leadIdx].type !== 'station') {
          train.status = 'travelling';
        }
        continue;
      }

      if (train.status === 'arriving') {
        if (brakesFailed) {
          train.status = 'travelling';
        } else {
          const v = train.speedMs;
          const decel = v >= 24.0 * MPH_TO_MS ? -12.0 : -6.5;
          const vNext =
            v > STATION_CRAWL_SPEED_MS
              ? Math.max(STATION_CRAWL_SPEED_MS, v + decel * dtSub)
              : STATION_CRAWL_SPEED_MS;
          train.accelMs2 = (vNext - v) / dtSub;
          train.speedMs = vNext;

          const prevHeadS = train.headS;
          const ds = vNext * dtSub;
          const distToStop = signedArcDelta(prevHeadS, stationStopS, L, isClosed);

          tracker.lapDistanceM += Math.min(ds, Math.max(0, distToStop));
          tracker.lapElapsedSec += dtSub;

          if (distToStop <= ds || distToStop <= 0.05) {
            train.headS = stationStopS;
            train.speedMs = 0;
            train.accelMs2 = 0;
            train.dwellTimerSec = 0;
            train.stallTimerSec = 0;
            train.reversalCount = 0;
            train.lapTimeSec = 0;
            train.highLatGTimerSec = 0;
            tracker.brakingActive = false;

            updateTrainCarPoses(train, pieces, L, isClosed);

            if (tracker.lapActive && tracker.lapDistanceM >= L * 0.85) {
              // Flush any active drop before completing lap
              if (tracker.inDrop) {
                const dropWz = tracker.dropStartZ - tracker.dropLowestZ;
                if (dropWz >= 2.0) {
                  tracker.numDrops++;
                  tracker.highestDropWz = Math.max(
                    tracker.highestDropWz,
                    Math.round(dropWz),
                  );
                }
                tracker.inDrop = false;
              }

              const staticStats = computeStaticTrackTelemetry(pieces, coaster.telemetry);
              const durationSec = Math.max(0.1, tracker.lapElapsedSec);
              const avgSpeedMs = tracker.lapDistanceM / durationSec;

              const finalTelemetry: RideTelemetry = {
                lengthM: L,
                durationSec,
                maxSpeedMs: tracker.maxSpeedMs,
                avgSpeedMs,
                maxPosVertG: tracker.maxPosVertG,
                maxNegVertG: tracker.maxNegVertG,
                maxLatG: tracker.maxLatG,
                numDrops: tracker.numDrops,
                highestDropWz: tracker.highestDropWz,
                numInversions: staticStats.numInversions,
                numHelices: staticStats.numHelices,
                airTimeSec: tracker.airTimeSec,
                flatTurns: staticStats.flatTurns,
                bankedTurns: staticStats.bankedTurns,
                slopedTurns: staticStats.slopedTurns,
                shelteredLengthM: staticStats.shelteredLengthM,
                numShelteredSections: staticStats.numShelteredSections,
                bankedUnderShelter: staticStats.bankedUnderShelter,
                proximityScore: staticStats.proximityScore,
                numCarsPerTrain: train.cars.length,
                currentSpeedMs: 0,
                currentVertG: 1.0,
                currentLatG: 0,
                currentLongG: 0,
                hasCompletedLap: true,
              };

              const ratings = calculateRideRatings(coaster.type, finalTelemetry);
              coaster.telemetry = finalTelemetry;
              coaster.ratings = ratings;

              events.completedLaps.push({
                trainId: train.id,
                telemetry: finalTelemetry,
                ratings,
              });
            }

            tracker.lapActive = false;
            if (train.riders > 0) {
              train.status = 'unloading';
            } else {
              train.status =
                coaster.status === 'testing' ? 'waiting_dispatch' : 'loading';
            }
          } else {
            train.headS = isClosed ? wrapS(prevHeadS + ds, L) : prevHeadS + ds;
            updateTrainCarPoses(train, pieces, L, isClosed);
          }
          continue;
        }
      }

      // ---- 'travelling' state: coupled multi-car dynamics ----
      const nCars = Math.max(1, train.cars.length);
      const ridersPerCar = train.riders / nCars;
      let totalMass = 0;
      let sumWeightedSinPitch = 0;
      let sumCosPitch = 0;
      let anyCarOnLift = false;
      let anyCarOnTrimBrake = false;
      let minTrimTargetMs = Infinity;
      let anyCarInStation = false;

      for (let k = 0; k < nCars; k++) {
        const sCar = isClosed
          ? wrapS(train.headS - k * CAR_SPACING, L)
          : clamp(train.headS - k * CAR_SPACING, 0, L);
        const pIdx = findPieceIndexAtS(pieces, L, sCar, isClosed);
        sampleTrackAtS(pieces, L, sCar, isClosed, scratchSampleA);

        const carMass =
          (k === 0 ? config.leadCarMassKg : config.trailingCarMassKg) +
          ridersPerCar * config.riderMassKg;
        totalMass += carMass;
        sumWeightedSinPitch += carMass * Math.sin(scratchSampleA.pitchRad);
        sumCosPitch += Math.cos(scratchSampleA.pitchRad);

        if (pIdx >= 0) {
          const piece = pieces[pIdx];
          if (piece.chainLift) anyCarOnLift = true;
          if (piece.type === 'station') anyCarInStation = true;
          if (piece.type === 'brakes') {
            anyCarOnTrimBrake = true;
            const targetMph = clamp(piece.brakeSpeedMph ?? 18, 4, 40);
            minTrimTargetMs = Math.min(minTrimTargetMs, targetMph * MPH_TO_MS);
          }
        }
      }

      const safeMass = Math.max(1, totalMass);
      const v = train.speedMs;
      const aGrav = -(GRAVITY * sumWeightedSinPitch) / safeMass;
      const cosPitchAvg = sumCosPitch / nCars;
      const aRoll =
        v === 0
          ? 0
          : -Math.sign(v) * config.rollingFriction * GRAVITY * Math.max(0.2, cosPitchAvg);
      const aAero = -(config.aeroDragFactor * v * Math.abs(v)) / safeMass;

      let aNet = aGrav + aRoll + aAero;
      let vNext = v + aNet * dtSub;

      // Flat friction zero-stop guard (prevent numerical oscillation around 0 on flat track)
      if (
        v !== 0 &&
        Math.sign(vNext) !== Math.sign(v) &&
        Math.sign(aGrav) !== -Math.sign(v)
      ) {
        vNext = 0;
        aNet = -v / dtSub;
      }

      // Station lead-in flat-creep assist (only when near/in station on flat track)
      const leadPieceIdx = findPieceIndexAtS(pieces, L, train.headS, isClosed);
      const leadPiece = leadPieceIdx >= 0 ? pieces[leadPieceIdx] : null;
      const isStationLeadIn =
        isClosed &&
        (anyCarInStation || (leadPieceIdx === pieces.length - 1 && pieces[0].type === 'station'));
      if (isStationLeadIn && Math.abs(aGrav) < 0.01 && vNext > 0 && vNext < 0.25) {
        vNext = 0.25;
        aNet = (vNext - v) / dtSub;
      }

      // Chain / Cable lift engagement (coast-over when faster than lift speed!)
      if (anyCarOnLift) {
        if (vNext < 0) {
          vNext = 0;
          aNet = -v / dtSub;
        }
        if (v <= activeLiftSpeedMs) {
          vNext = Math.min(activeLiftSpeedMs, Math.max(0, v) + 4.5 * dtSub);
          aNet = (vNext - v) / dtSub;
          tracker.chainTickTimerSec += dtSub;
          if (tracker.chainTickTimerSec >= 0.33) {
            tracker.chainTickTimerSec -= 0.33;
            events.audioCues.push({ type: 'chain_tick', trainId: train.id });
          }
        }
      } else {
        tracker.chainTickTimerSec = 0;
      }

      // Trim brakes (disabled during brakes_failure)
      let brakingNow = false;
      if (anyCarOnTrimBrake && !brakesFailed && v > minTrimTargetMs) {
        const aBrake = -Math.min(14.0, (v - minTrimTargetMs) * 6.0);
        vNext = Math.max(minTrimTargetMs, v + (aNet + aBrake) * dtSub);
        aNet = (vNext - v) / dtSub;
        brakingNow = true;
      }

      // Block-sectioned lift crest hold & fail-safe block brakes
      let enteredBlockHold = false;
      if (isBlockMode && leadPiece) {
        const zoneIdx = clamp(train.currentBlockIdx, 0, effectiveZones.length - 1);
        const zone = effectiveZones[zoneIdx];
        const nextBlock =
          effectiveZones[(zoneIdx + 1) % effectiveZones.length];
        const nextOccupied =
          nextBlock.occupiedByTrainId !== null &&
          nextBlock.occupiedByTrainId !== train.id;

        if (
          zone.kind === 'lift_crest' &&
          leadPieceIdx === zone.endPieceIndex &&
          nextOccupied
        ) {
          const distToEnd = signedArcDelta(train.headS, zone.endS, L, true);
          if (distToEnd <= 1.0 && distToEnd >= -0.5) {
            train.headS = wrapS(zone.endS - 0.15, L);
            train.speedMs = 0;
            train.accelMs2 = 0;
            train.status = 'blocked_hold';
            enteredBlockHold = true;
          }
        } else if (leadPiece.type === 'block_brakes') {
          const isZoneExitBrake =
            zone.kind === 'block_brake' &&
            isPieceInEndBrakeRun(pieces, zone, leadPieceIdx);
          if (isZoneExitBrake && nextOccupied) {
            const distToEnd = Math.max(
              0.05,
              signedArcDelta(train.headS, zone.endS, L, true),
            );
            const neededDecel = (v * v) / (2 * distToEnd);
            const aBrake = -Math.max(11.0, neededDecel);
            vNext = Math.max(0, v + aBrake * dtSub);
            if (distToEnd > 1.0 && vNext < 0.8) {
              vNext = Math.min(0.8, Math.max(0, v) + 2.0 * dtSub);
            }
            aNet = (vNext - v) / dtSub;
            brakingNow = true;
            if (vNext <= 0.1 || distToEnd <= 0.3) {
              train.headS = wrapS(zone.endS - 0.25, L);
              train.speedMs = 0;
              train.accelMs2 = 0;
              train.status = 'blocked_hold';
              enteredBlockHold = true;
            }
          } else if (
            zone.kind === 'block_brake' &&
            nextOccupied &&
            !isZoneExitBrake
          ) {
            // Interior block_brakes in a merged zone: pre-brake smoothly without early blocked_hold
            if (v > BLOCK_BRAKE_RELEASE_SPEED_MS) {
              const aBrake = -Math.min(
                11.0,
                Math.max(4.0, (v - BLOCK_BRAKE_RELEASE_SPEED_MS) * 5.0),
              );
              vNext = Math.max(BLOCK_BRAKE_RELEASE_SPEED_MS, v + (aNet + aBrake) * dtSub);
              aNet = (vNext - v) / dtSub;
              brakingNow = true;
            }
          } else {
            // Next block is clear (or non-exit brake): regulate speed if brakeSpeedMph set, never stall (< 4 mph)
            if (
              leadPiece.brakeSpeedMph !== undefined &&
              (!brakesFailed || zone.kind === 'block_brake')
            ) {
              const targetMs = clamp(leadPiece.brakeSpeedMph, 4, 40) * MPH_TO_MS;
              if (v > targetMs) {
                const aBrake = -Math.min(11.0, (v - targetMs) * 5.0);
                vNext = Math.max(targetMs, v + (aNet + aBrake) * dtSub);
                aNet = (vNext - v) / dtSub;
                brakingNow = true;
              }
            }
            if (vNext < BLOCK_BRAKE_RELEASE_SPEED_MS) {
              vNext = Math.min(BLOCK_BRAKE_RELEASE_SPEED_MS, Math.max(0, v) + 5.0 * dtSub);
              aNet = (vNext - v) / dtSub;
            }
          }
        }
      } else if (leadPiece?.type === 'block_brakes' && !brakesFailed) {
        // In continuous mode, block_brakes behave like standard trim brakes
        const targetMs = clamp(leadPiece.brakeSpeedMph ?? 18, 4, 40) * MPH_TO_MS;
        if (v > targetMs) {
          const aBrake = -Math.min(11.0, (v - targetMs) * 5.0);
          vNext = Math.max(targetMs, v + (aNet + aBrake) * dtSub);
          aNet = (vNext - v) / dtSub;
          brakingNow = true;
        }
      }

      if (brakingNow && !tracker.brakingActive) {
        events.audioCues.push({ type: 'brake_hiss', trainId: train.id });
      }
      tracker.brakingActive = brakingNow;

      if (enteredBlockHold) {
        updateTrainCarPoses(train, pieces, L, isClosed);
        continue;
      }

      // Advance position
      const ds = vNext * dtSub;
      train.speedMs = vNext;
      train.accelMs2 = aNet;

      if (isClosed) {
        train.headS = wrapS(train.headS + ds, L);
      } else {
        train.headS += ds;
        if (train.headS < 0) {
          train.headS = 0;
          if (train.speedMs < 0) train.speedMs = 0;
        }
      }

      tracker.lapDistanceM += ds;
      tracker.lapElapsedSec += dtSub;
      tracker.maxSpeedMs = Math.max(tracker.maxSpeedMs, Math.abs(vNext));

      // Incomplete track fly-off check (PHYS-10)
      if (!isClosed && train.headS >= L) {
        if (train.speedMs > 0.5) {
          launchTrainIncompleteFlyOff(train, tracker, pieces, L);
          continue;
        }
        train.headS = L;
        if (train.speedMs > 0) {
          train.speedMs = 0;
          train.accelMs2 = 0;
        }
      }

      updateTrainCarPoses(train, pieces, L, isClosed);

      // Station arrival transition (PHYS-04)
      const newLeadIdx = findPieceIndexAtS(pieces, L, train.headS, isClosed);
      if (
        isClosed &&
        !brakesFailed &&
        (!tracker.lapActive || tracker.lapDistanceM >= L * 0.5) &&
        newLeadIdx >= 0 &&
        pieces[newLeadIdx].type === 'station' &&
        train.speedMs > 0
      ) {
        train.status = 'arriving';
        events.audioCues.push({ type: 'brake_hiss', trainId: train.id });
        continue;
      }

      // Stall / valleying detection (PHYS-07)
      if (!anyCarOnLift && !anyCarInStation) {
        train.lapTimeSec = (train.lapTimeSec ?? 0) + dtSub;

        if (Math.abs(train.speedMs) < STALL_SPEED_THRESHOLD_MS) {
          train.stallTimerSec += dtSub;
        } else {
          train.stallTimerSec = 0;
        }

        if (Math.abs(train.speedMs) > 0.1) {
          const sign = Math.sign(train.speedMs);
          if (
            train.lastSpeedSign !== undefined &&
            train.lastSpeedSign !== 0 &&
            sign !== train.lastSpeedSign
          ) {
            train.reversalCount = (train.reversalCount ?? 0) + 1;
            if (train.reversalCount === 1) {
              tracker.reversalAnchorS = train.headS;
            }
          }
          train.lastSpeedSign = sign;

          if ((train.reversalCount ?? 0) > 0) {
            const distFromAnchor = Math.abs(
              signedArcDelta(tracker.reversalAnchorS, train.headS, L, isClosed),
            );
            if (distFromAnchor > 6.0) {
              train.reversalCount = 0;
              tracker.reversalAnchorS = train.headS;
            }
          }
        }

        let stallReason: string | null = null;
        if (train.stallTimerSec >= STALL_DURATION_SEC) {
          stallReason = 'Train stalled on track (insufficient speed)';
        } else if ((train.reversalCount ?? 0) >= STALL_MAX_REVERSALS) {
          stallReason = 'Train valleyed between hills';
        } else if ((train.lapTimeSec ?? 0) >= STALL_LAP_TIMEOUT_SEC) {
          stallReason = 'Train timed out before completing circuit';
        }

        if (stallReason !== null) {
          train.status = 'stalled';
          train.speedMs = 0;
          train.accelMs2 = 0;
          coaster.stalled = true;
          events.stalls.push({
            trainId: train.id,
            reason: stallReason,
            pieceIndex: Math.max(0, newLeadIdx),
          });
        }
      }
    }

    // Check rear-end train collisions after all trains advance this sub-step
    checkRearEndCollisions(coaster, events);
  }

  // ---- Outer-tick (60 Hz) G-force smoothing, telemetry & derailment checks ----
  updateBlockOccupancy(coaster, effectiveZones);

  for (let t = 0; t < coaster.trains.length; t++) {
    const train = coaster.trains[t];
    const tracker = getTracker(train);

    if (train.status === 'flying_off' || train.status === 'crashed') {
      continue;
    }

    const leadIdx = findPieceIndexAtS(pieces, L, train.headS, isClosed);
    const leadPiece = leadIdx >= 0 ? pieces[leadIdx] : null;
    sampleTrackAtS(pieces, L, train.headS, isClosed, scratchSampleA);

    const v = train.speedMs;
    const rawVertG =
      scratchSampleA.uz + (v * v * scratchSampleA.curvVert) / GRAVITY;
    const rawLatG =
      (v * v * scratchSampleA.curvHoriz * Math.cos(scratchSampleA.rollRad) -
        GRAVITY * Math.sin(scratchSampleA.rollRad) * Math.cos(scratchSampleA.pitchRad)) /
      GRAVITY;
    const rawLongG = train.accelMs2 / GRAVITY;

    // OpenRCT2 2-sample EMA smoothing
    train.vertG = (rawVertG + train.vertG) * 0.5;
    train.latG = (rawLatG + train.latG) * 0.5;
    train.longG = (rawLongG + train.longG) * 0.5;

    if (train.status === 'travelling' && leadPiece && leadPiece.type !== 'station') {
      // Airtime accumulation (vertG <= 0 while moving)
      if (train.vertG <= 0.0 && Math.abs(v) > 1.0) {
        tracker.airTimeSec += dtClamped;
      }

      // Peak G-forces
      tracker.maxPosVertG = Math.max(tracker.maxPosVertG, train.vertG);
      tracker.maxNegVertG = Math.min(tracker.maxNegVertG, train.vertG);
      tracker.maxLatG = Math.max(tracker.maxLatG, Math.abs(train.latG));

      // Drop detector (drops >= 2 wz)
      const isDownward =
        isDownPieceType(leadPiece.type) || scratchSampleA.pitchRad < -0.05;
      if (isDownward && v > 0.5) {
        if (!tracker.inDrop) {
          tracker.inDrop = true;
          tracker.dropStartZ = Math.max(tracker.prevZ, scratchSampleA.z);
          tracker.dropLowestZ = scratchSampleA.z;
        } else {
          tracker.dropLowestZ = Math.min(tracker.dropLowestZ, scratchSampleA.z);
        }
      } else if (tracker.inDrop && scratchSampleA.pitchRad >= -0.01) {
        const dropWz = tracker.dropStartZ - tracker.dropLowestZ;
        if (dropWz >= 2.0) {
          tracker.numDrops++;
          tracker.highestDropWz = Math.max(tracker.highestDropWz, Math.round(dropWz));
        }
        tracker.inDrop = false;
      }
      tracker.prevZ = scratchSampleA.z;

      // High-speed lateral-G / ejector derailment check (PHYS-09)
      if (Math.abs(v) > 2.0) {
        const absLatG = Math.abs(train.latG);
        if (absLatG > config.derailLatG) {
          train.highLatGTimerSec = (train.highLatGTimerSec ?? 0) + dtClamped;
        } else {
          train.highLatGTimerSec = 0;
        }

        if (
          (train.highLatGTimerSec ?? 0) >= 0.2 ||
          absLatG > config.derailLatG + 1.5
        ) {
          launchTrainDerailment(
            train,
            tracker,
            pieces,
            L,
            isClosed,
            'lateral_derailment',
            `Derailed: Excessive Lateral G (${absLatG.toFixed(2)}g)!`,
            leadIdx,
          );
        } else if (train.vertG < -3.0) {
          launchTrainDerailment(
            train,
            tracker,
            pieces,
            L,
            isClosed,
            'ejector_derailment',
            `Derailed: Extreme Ejector Force (${train.vertG.toFixed(2)}g)!`,
            leadIdx,
          );
        }
      } else {
        train.highLatGTimerSec = 0;
      }
    } else {
      train.highLatGTimerSec = 0;
      tracker.prevZ = scratchSampleA.z;
    }
  }

  // Update live Inspector HUD telemetry from Train 0 (or first active train)
  const leadTrain =
    coaster.trains.find((tr) => tr.status !== 'crashed') ?? coaster.trains[0];
  if (leadTrain) {
    coaster.telemetry.currentSpeedMs = Math.abs(leadTrain.speedMs);
    coaster.telemetry.currentVertG = leadTrain.vertG;
    coaster.telemetry.currentLatG = leadTrain.latG;
    coaster.telemetry.currentLongG = leadTrain.longG;
  }

  return events;
}
