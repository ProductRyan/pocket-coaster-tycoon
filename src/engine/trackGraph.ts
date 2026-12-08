import type {
  AutoCompleteResult,
  BlockZone,
  CoasterTypeId,
  MoneyCents,
  ParkTerrain,
  PiecePlacementValidation,
  PlacedTrackPiece,
  TrackCursor,
  TrackPieceType,
  TrackVoxel,
} from './types';
import {
  TRACK_PIECE_PRICE_MODIFIERS,
  WORLD_SCALE,
  getCoasterConfig,
  isChainLiftAllowedForPiece,
  isPieceAllowedForCoaster,
} from './coasters';
import {
  advanceCursor,
  computePieceVoxels,
  cursorsEqual,
  getTrackPieceSpec,
  samplePiece,
} from './trackCatalog';
import { computeBlockZones } from './physics';

// ============================================================================
// 1. PUBLIC INTERFACES
// ============================================================================

export interface PlacementValidationInput {
  coasterType: CoasterTypeId;
  pieceType: TrackPieceType;
  cursor: TrackCursor;
  terrain: ParkTerrain;
  existingPieces?: readonly PlacedTrackPiece[];
  otherVoxels?: readonly TrackVoxel[];
  chainLift?: boolean;
  availableCashCents?: MoneyCents;
}

export interface BuildPieceInput {
  id: string;
  index: number;
  coasterType: CoasterTypeId;
  pieceType: TrackPieceType;
  entryCursor: TrackCursor;
  terrain: ParkTerrain;
  startS: number;
  chainLift?: boolean;
  brakeSpeedMph?: number;
}

export interface CircuitValidationResult {
  isClosed: boolean;
  stationLength: number;
  totalLengthM: number;
  blockZones: BlockZone[];
  errors: string[];
}

export interface TrackEnvironmentAnalysis {
  shelteredLengthM: number;
  numShelteredSections: number;
  bankedUnderShelter: boolean;
  proximityScore: number;
  shelteredPieceIndices: number[];
}

// ============================================================================
// 2. VOXEL OVERLAP & OPENRCT2 CONSTRUCTION COSTING
// ============================================================================

export function voxelsOverlap(a: TrackVoxel, b: TrackVoxel): boolean {
  return a.x === b.x && a.y === b.y && a.zMin < b.zMax && a.zMax > b.zMin;
}

/**
 * Exact OpenRCT2 `TrackPlaceAction.cpp` construction cost in integer cents:
 * `floor(trackPriceDimes * priceModifier / 65536) * 10 + supportCosts`.
 * Underground voxels (`heightWz < 0`) incur a 5-step surcharge; `chainLift` has $0 surcharge.
 */
export function computePieceCostCents(
  coasterType: CoasterTypeId,
  pieceType: TrackPieceType,
  voxels: readonly TrackVoxel[],
  terrain: ParkTerrain,
): MoneyCents {
  const config = getCoasterConfig(coasterType);
  const priceMod = TRACK_PIECE_PRICE_MODIFIERS[pieceType];
  const trackDimes = Math.floor(
    (config.trackPriceDimes * priceMod) / WORLD_SCALE.PRICE_MODIFIER_DIVISOR,
  );

  let supportCents = 0;
  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    const groundZ = terrain.terrainZ[v.x]?.[v.y] ?? 0;
    const railBaseZ = v.zMin + config.clearanceBelowWz;
    const heightWz = railBaseZ - groundZ;
    const supportSteps =
      heightWz < 0 ? 5 : Math.floor(heightWz / WORLD_SCALE.WZ_PER_LAND_STEP);
    supportCents += supportSteps * config.supportPriceCents;
  }

  return trackDimes * 10 + supportCents;
}

// ============================================================================
// 3. PIECE PLACEMENT VALIDATION & BUILDER
// ============================================================================

export function validatePiecePlacement(
  input: PlacementValidationInput,
): PiecePlacementValidation {
  const {
    coasterType,
    pieceType,
    cursor,
    terrain,
    existingPieces,
    otherVoxels,
    chainLift = false,
    availableCashCents,
  } = input;

  const config = getCoasterConfig(coasterType);
  const spec = getTrackPieceSpec(pieceType);

  // 1. Coaster piece-type gate
  if (!isPieceAllowedForCoaster(coasterType, pieceType)) {
    return {
      valid: false,
      reason: `${spec.label} is not available on ${config.shortName} Coaster`,
      collidingTiles: [],
      costCents: 0,
      closesCircuit: false,
    };
  }

  // 2. Chain / cable lift gate
  if (chainLift && !isChainLiftAllowedForPiece(coasterType, pieceType)) {
    return {
      valid: false,
      reason: `Chain lift cannot be placed on ${spec.label} for ${config.shortName} Coaster`,
      collidingTiles: [],
      costCents: 0,
      closesCircuit: false,
    };
  }

  // 3. Entry slope & bank transition gate
  if (cursor.slope !== spec.entrySlope) {
    return {
      valid: false,
      reason: `Slope mismatch: ${spec.label} requires slope ${spec.entrySlope} (cursor is ${cursor.slope})`,
      collidingTiles: [],
      costCents: 0,
      closesCircuit: false,
    };
  }
  if (cursor.bank !== spec.entryBank) {
    return {
      valid: false,
      reason: `Bank mismatch: ${spec.label} requires bank ${spec.entryBank} (cursor is ${cursor.bank})`,
      collidingTiles: [],
      costCents: 0,
      closesCircuit: false,
    };
  }

  // 4. Exit cursor, voxels & closing-snap check
  const exitCursor = advanceCursor(cursor, pieceType);
  const voxels = computePieceVoxels(pieceType, cursor, coasterType);
  const closesCircuit = Boolean(
    existingPieces &&
      existingPieces.length >= 3 &&
      existingPieces[0].type === 'station' &&
      existingPieces[1].type === 'station' &&
      existingPieces[2].type === 'station' &&
      cursorsEqual(exitCursor, existingPieces[0].entry),
  );

  // 5. Map bounds check
  const outOfBoundsTiles: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    if (v.x < 0 || v.x >= terrain.mapSize || v.y < 0 || v.y >= terrain.mapSize) {
      outOfBoundsTiles.push({ x: v.x, y: v.y, z: v.zMin });
    }
  }
  if (outOfBoundsTiles.length > 0) {
    return {
      valid: false,
      reason: 'Track extends outside park boundary',
      collidingTiles: outOfBoundsTiles,
      costCents: 0,
      closesCircuit,
    };
  }

  // 6. Compute construction cost
  const costCents = computePieceCostCents(coasterType, pieceType, voxels, terrain);

  // 7. Terrain clearance check (automatically enforces Inverted +2 wz under-rail envelope)
  const terrainHits: Array<{ x: number; y: number; z: number }> = [];
  let suspendedClearanceIssue = false;
  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    const groundZ = terrain.terrainZ[v.x]?.[v.y] ?? 0;
    if (v.zMin < groundZ) {
      terrainHits.push({ x: v.x, y: v.y, z: groundZ });
      const railBaseZ = v.zMin + config.clearanceBelowWz;
      if (config.suspended && railBaseZ >= groundZ) {
        suspendedClearanceIssue = true;
      }
    }
  }
  if (terrainHits.length > 0) {
    return {
      valid: false,
      reason: suspendedClearanceIssue
        ? 'Too close to ground for suspended train (requires +2 wz clearance)'
        : 'Track collides with terrain',
      collidingTiles: terrainHits,
      costCents,
      closesCircuit,
    };
  }

  // 8. Max support height cap
  const heightHits: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    const groundZ = terrain.terrainZ[v.x]?.[v.y] ?? 0;
    if (v.zMax - groundZ > config.maxClearanceWz) {
      heightHits.push({ x: v.x, y: v.y, z: v.zMax });
    }
  }
  if (heightHits.length > 0) {
    return {
      valid: false,
      reason: `Too high for supports (max ${config.maxClearanceWz} wz on ${config.shortName})`,
      collidingTiles: heightHits,
      costCents,
      closesCircuit,
    };
  }

  // 9. 3D voxel overlap collision against existing coaster pieces & other coasters
  const collidingTiles: Array<{ x: number; y: number; z: number }> = [];
  if (existingPieces) {
    for (let p = 0; p < existingPieces.length; p++) {
      const pieceVoxels = existingPieces[p].voxels;
      for (let i = 0; i < voxels.length; i++) {
        const cv = voxels[i];
        for (let j = 0; j < pieceVoxels.length; j++) {
          if (voxelsOverlap(cv, pieceVoxels[j])) {
            collidingTiles.push({ x: cv.x, y: cv.y, z: cv.zMin });
            break;
          }
        }
      }
    }
  }
  if (otherVoxels) {
    for (let i = 0; i < voxels.length; i++) {
      const cv = voxels[i];
      for (let j = 0; j < otherVoxels.length; j++) {
        if (voxelsOverlap(cv, otherVoxels[j])) {
          collidingTiles.push({ x: cv.x, y: cv.y, z: cv.zMin });
          break;
        }
      }
    }
  }
  if (collidingTiles.length > 0) {
    return {
      valid: false,
      reason: 'Track collides with existing track',
      collidingTiles,
      costCents,
      closesCircuit,
    };
  }

  // 10. Cash / budget check
  if (
    availableCashCents !== undefined &&
    Number.isFinite(availableCashCents) &&
    costCents > availableCashCents
  ) {
    return {
      valid: false,
      reason: `Insufficient funds (need $${(costCents / 100).toFixed(2)})`,
      collidingTiles: [],
      costCents,
      closesCircuit,
    };
  }

  return {
    valid: true,
    reason: null,
    collidingTiles: [],
    costCents,
    closesCircuit,
  };
}

export function buildPlacedPiece(input: BuildPieceInput): PlacedTrackPiece {
  const {
    id,
    index,
    coasterType,
    pieceType,
    entryCursor,
    terrain,
    startS,
    chainLift = false,
    brakeSpeedMph,
  } = input;

  const spec = getTrackPieceSpec(pieceType);
  const exit = advanceCursor(entryCursor, pieceType);
  const samples = samplePiece(pieceType, entryCursor, startS);
  const voxels = computePieceVoxels(pieceType, entryCursor, coasterType);
  const costCents = computePieceCostCents(coasterType, pieceType, voxels, terrain);

  const isBrakePiece = pieceType === 'brakes' || pieceType === 'block_brakes';
  const resolvedBrakeMph = isBrakePiece
    ? Math.max(4, Math.min(40, Math.round(brakeSpeedMph ?? 18)))
    : undefined;

  const placed: PlacedTrackPiece = {
    id,
    index,
    type: pieceType,
    entry: { ...entryCursor },
    exit,
    chainLift: Boolean(chainLift),
    costCents,
    lengthM: spec.lengthM,
    startS,
    samples,
    voxels,
  };

  if (resolvedBrakeMph !== undefined) {
    placed.brakeSpeedMph = resolvedBrakeMph;
  }

  return placed;
}

// ============================================================================
// 4. CIRCUIT VALIDATION & BLOCK ZONE PARTITIONING
// ============================================================================

export function validateCircuit(
  pieces: readonly PlacedTrackPiece[],
): CircuitValidationResult {
  const errors: string[] = [];

  if (pieces.length === 0) {
    return {
      isClosed: false,
      stationLength: 0,
      totalLengthM: 0,
      blockZones: [],
      errors: ['Track has no pieces'],
    };
  }

  let totalLengthM = 0;
  for (let i = 0; i < pieces.length; i++) {
    totalLengthM += pieces[i].lengthM;
  }

  let stationLength = 0;
  while (stationLength < pieces.length && pieces[stationLength].type === 'station') {
    stationLength++;
  }

  if (stationLength < 3) {
    errors.push(`Station must be at least 3 tiles long (currently ${stationLength})`);
  }

  for (let i = stationLength; i < pieces.length; i++) {
    if (pieces[i].type === 'station') {
      errors.push(`Discontiguous station piece at index ${i}`);
      break;
    }
  }

  for (let i = 1; i < pieces.length; i++) {
    if (!cursorsEqual(pieces[i - 1].exit, pieces[i].entry)) {
      errors.push(`Track discontinuity between pieces ${i - 1} and ${i}`);
    }
  }

  if (pieces[0].entry.slope !== 0 || pieces[0].entry.bank !== 0) {
    errors.push('Station entry must be flat and unbanked');
  }

  if (pieces.length < 4) {
    errors.push('Circuit requires at least 4 track pieces');
  }

  const lastExit = pieces[pieces.length - 1].exit;
  const firstEntry = pieces[0].entry;
  const endsConnect = cursorsEqual(lastExit, firstEntry);
  if (!endsConnect) {
    errors.push('Track does not form a closed circuit back to station');
  }

  const isClosed = errors.length === 0;
  const blockZones = isClosed
    ? computeBlockZones(pieces, totalLengthM, true)
    : [];

  return {
    isClosed,
    stationLength,
    totalLengthM,
    blockZones,
    errors,
  };
}

// ============================================================================
// 5. SHELTER / HEADCHOPPER & TRACK PROXIMITY SCANNER (TRACK-09)
// ============================================================================

interface IndexedVoxelEntry {
  voxel: TrackVoxel;
  pieceIndex: number;
  isOtherCoaster: boolean;
}

function tileKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function analyzeTrackEnvironment(
  pieces: readonly PlacedTrackPiece[],
  otherPieces?: readonly PlacedTrackPiece[],
): TrackEnvironmentAnalysis {
  if (pieces.length === 0) {
    return {
      shelteredLengthM: 0,
      numShelteredSections: 0,
      bankedUnderShelter: false,
      proximityScore: 0,
      shelteredPieceIndices: [],
    };
  }

  const tileMap = new Map<string, IndexedVoxelEntry[]>();
  const addEntry = (voxel: TrackVoxel, pieceIndex: number, isOtherCoaster: boolean) => {
    const key = tileKey(voxel.x, voxel.y);
    let bucket = tileMap.get(key);
    if (!bucket) {
      bucket = [];
      tileMap.set(key, bucket);
    }
    bucket.push({ voxel, pieceIndex, isOtherCoaster });
  };

  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    for (let v = 0; v < p.voxels.length; v++) {
      addEntry(p.voxels[v], i, false);
    }
  }
  if (otherPieces) {
    for (let i = 0; i < otherPieces.length; i++) {
      const p = otherPieces[i];
      for (let v = 0; v < p.voxels.length; v++) {
        addEntry(p.voxels[v], i, true);
      }
    }
  }

  const count = pieces.length;
  const isClosed =
    count >= 4 && cursorsEqual(pieces[count - 1].exit, pieces[0].entry);

  const shelteredFlags: boolean[] = new Array(count).fill(false);
  const shelteredPieceIndices: number[] = [];
  let shelteredLengthM = 0;
  let bankedUnderShelter = false;
  let proximityScore = 0;

  for (let i = 0; i < count; i++) {
    const piece = pieces[i];

    // 1. Overhead shelter / headchopper (<= 10 wz = 7.5 m exact OpenRCT2 rule)
    let isSheltered = false;
    for (let vIdx = 0; vIdx < piece.voxels.length && !isSheltered; vIdx++) {
      const v = piece.voxels[vIdx];
      const bucket = tileMap.get(tileKey(v.x, v.y));
      if (!bucket) continue;
      for (let b = 0; b < bucket.length; b++) {
        const entry = bucket[b];
        if (!entry.isOtherCoaster && entry.pieceIndex === i) continue;
        if (entry.voxel.zMin >= v.zMax && entry.voxel.zMin <= v.zMax + 10) {
          isSheltered = true;
          break;
        }
      }
    }

    if (isSheltered) {
      shelteredFlags[i] = true;
      shelteredPieceIndices.push(i);
      shelteredLengthM += piece.lengthM;
      if (piece.entry.bank !== 0 || piece.exit.bank !== 0) {
        bankedUnderShelter = true;
      }
    }

    // 2. Track proximity within 2 tiles & vertical delta <= 12 wz
    let pieceProxWeight = 0;
    for (let vIdx = 0; vIdx < piece.voxels.length && pieceProxWeight < 2; vIdx++) {
      const v = piece.voxels[vIdx];
      for (let dx = -2; dx <= 2 && pieceProxWeight < 2; dx++) {
        for (let dy = -2; dy <= 2 && pieceProxWeight < 2; dy++) {
          const bucket = tileMap.get(tileKey(v.x + dx, v.y + dy));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const entry = bucket[b];
            if (Math.abs(entry.voxel.zMin - v.zMin) > 12) continue;
            if (entry.isOtherCoaster) {
              pieceProxWeight = 2;
              break;
            }
            const rawDiff = Math.abs(entry.pieceIndex - i);
            const circDiff = isClosed ? Math.min(rawDiff, count - rawDiff) : rawDiff;
            if (circDiff >= 3) {
              pieceProxWeight = Math.max(pieceProxWeight, 1);
            }
          }
        }
      }
    }
    proximityScore += pieceProxWeight;
  }

  // Count contiguous sheltered sections (merging wrap-around on closed circuit)
  let numShelteredSections = 0;
  let hasUnsheltered = false;
  for (let i = 0; i < count; i++) {
    if (!shelteredFlags[i]) {
      hasUnsheltered = true;
    } else if (i === 0 || !shelteredFlags[i - 1]) {
      numShelteredSections++;
    }
  }
  if (
    isClosed &&
    hasUnsheltered &&
    shelteredFlags[0] &&
    shelteredFlags[count - 1] &&
    numShelteredSections > 1
  ) {
    numShelteredSections--;
  }

  return {
    shelteredLengthM,
    numShelteredSections,
    bankedUnderShelter,
    proximityScore: Math.min(100, proximityScore),
    shelteredPieceIndices,
  };
}

// ============================================================================
// 6. BOUNDED WEIGHTED A* SMART AUTO-COMPLETE SOLVER (TRACK-10)
// ============================================================================

const AUTO_MAX_EXPANSIONS = 2500;
const AUTO_MAX_DEPTH = 28;
const AUTO_MAX_MANHATTAN = 18;
const AUTO_MAX_DZ = 16;

interface SearchNode {
  cursor: TrackCursor;
  pieceType: TrackPieceType | null;
  parent: SearchNode | null;
  voxels: readonly TrackVoxel[];
  depth: number;
  g: number;
  f: number;
  costCents: MoneyCents;
}

class MinHeap {
  private readonly items: SearchNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: SearchNode): void {
    const items = this.items;
    items.push(node);
    let idx = items.length - 1;
    while (idx > 0) {
      const parentIdx = (idx - 1) >>> 1;
      if (items[parentIdx].f <= items[idx].f) break;
      const tmp = items[parentIdx];
      items[parentIdx] = items[idx];
      items[idx] = tmp;
      idx = parentIdx;
    }
  }

  pop(): SearchNode | undefined {
    const items = this.items;
    const len = items.length;
    if (len === 0) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (len > 1) {
      items[0] = last;
      let idx = 0;
      const half = items.length >>> 1;
      while (idx < half) {
        const left = (idx << 1) + 1;
        const right = left + 1;
        let smallest = left;
        if (right < items.length && items[right].f < items[left].f) {
          smallest = right;
        }
        if (items[idx].f <= items[smallest].f) break;
        const tmp = items[idx];
        items[idx] = items[smallest];
        items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

function getAutoCompleteCandidates(
  slope: TrackCursor['slope'],
  bank: TrackCursor['bank'],
): readonly TrackPieceType[] {
  if (slope === 0 && bank === 0) {
    return [
      'straight',
      'turn_small_l',
      'turn_small_r',
      'turn_med_l',
      'turn_med_r',
      's_bend_l',
      's_bend_r',
      'flat_to_up1',
      'flat_to_down1',
    ];
  }
  if (slope === 1 && bank === 0) {
    return ['up1', 'up1_to_flat', 'turn_small_up1_l', 'turn_small_up1_r'];
  }
  if (slope === -1 && bank === 0) {
    return ['down1', 'down1_to_flat', 'turn_small_down1_l', 'turn_small_down1_r'];
  }
  if (slope === 2 && bank === 0) {
    return ['up2_to_up1'];
  }
  if (slope === -2 && bank === 0) {
    return ['down2_to_down1'];
  }
  if (slope === 0 && bank === -1) {
    return ['bank_l_to_flat', 'turn_small_bank_l', 'turn_med_bank_l', 'bank_straight_l'];
  }
  if (slope === 0 && bank === 1) {
    return ['bank_r_to_flat', 'turn_small_bank_r', 'turn_med_bank_r', 'bank_straight_r'];
  }
  return [];
}

function getAutoCompleteStepCost(pieceType: TrackPieceType, costCents: MoneyCents): number {
  const spec = getTrackPieceSpec(pieceType);
  let base: number;
  switch (spec.geometryKind) {
    case 'straight':
      base = 1.0;
      break;
    case 'slope_const':
    case 'slope_trans':
    case 'bank_trans':
      base = 1.15;
      break;
    case 's_bend':
      base = 5.2;
      break;
    default:
      base = spec.turnK === 2 ? 3.2 : 5.3;
      break;
  }
  return base + costCents / 100000;
}

function autoCompleteHeuristic(cursor: TrackCursor, target: TrackCursor): number {
  const manhattan = Math.abs(cursor.x - target.x) + Math.abs(cursor.y - target.y);
  const dz = Math.abs(cursor.z - target.z);
  const headingPen = cursor.heading !== target.heading ? 1.5 : 0;
  return (
    (manhattan + dz * 0.5 + headingPen + Math.abs(cursor.slope) + Math.abs(cursor.bank)) *
    1.15
  );
}

function cursorStateKey(c: TrackCursor): string {
  return `${c.x},${c.y},${c.z},${c.heading},${c.slope},${c.bank}`;
}

export function solveAutoComplete(
  coasterType: CoasterTypeId,
  existingPieces: readonly PlacedTrackPiece[],
  terrain: ParkTerrain,
  otherVoxels?: readonly TrackVoxel[],
  maxBudgetCents?: MoneyCents,
): AutoCompleteResult {
  if (
    existingPieces.length < 3 ||
    existingPieces[0].type !== 'station' ||
    existingPieces[1].type !== 'station' ||
    existingPieces[2].type !== 'station'
  ) {
    return {
      reachable: false,
      reason: 'Station must be at least 3 tiles long before auto-completing',
      pieces: [],
      totalCostCents: 0,
    };
  }

  const startCursor = existingPieces[existingPieces.length - 1].exit;
  const targetCursor = existingPieces[0].entry;

  if (cursorsEqual(startCursor, targetCursor)) {
    return {
      reachable: true,
      reason: null,
      pieces: [],
      totalCostCents: 0,
    };
  }

  const initialManhattan =
    Math.abs(startCursor.x - targetCursor.x) + Math.abs(startCursor.y - targetCursor.y);
  const initialDz = Math.abs(startCursor.z - targetCursor.z);

  if (initialManhattan > AUTO_MAX_MANHATTAN || initialDz > AUTO_MAX_DZ) {
    return {
      reachable: false,
      reason: `Track end is too far from station (${initialManhattan} tiles, ${initialDz} wz) — build closer first`,
      pieces: [],
      totalCostCents: 0,
    };
  }

  const config = getCoasterConfig(coasterType);
  const hasBudget =
    maxBudgetCents !== undefined && Number.isFinite(maxBudgetCents);

  // Pre-index all static occupied voxels by (x, y) for O(1) collision probes
  const occupiedMap = new Map<string, TrackVoxel[]>();
  const indexVoxel = (v: TrackVoxel) => {
    const k = tileKey(v.x, v.y);
    let list = occupiedMap.get(k);
    if (!list) {
      list = [];
      occupiedMap.set(k, list);
    }
    list.push(v);
  };

  for (let i = 0; i < existingPieces.length; i++) {
    const pv = existingPieces[i].voxels;
    for (let j = 0; j < pv.length; j++) {
      indexVoxel(pv[j]);
    }
  }
  if (otherVoxels) {
    for (let j = 0; j < otherVoxels.length; j++) {
      indexVoxel(otherVoxels[j]);
    }
  }

  const openHeap = new MinHeap();
  const bestG = new Map<string, number>();

  const rootNode: SearchNode = {
    cursor: startCursor,
    pieceType: null,
    parent: null,
    voxels: [],
    depth: 0,
    g: 0,
    f: autoCompleteHeuristic(startCursor, targetCursor),
    costCents: 0,
  };
  openHeap.push(rootNode);
  bestG.set(cursorStateKey(startCursor), 0);

  let expansions = 0;
  let prunedByBudget = false;
  let goalNode: SearchNode | null = null;

  while (openHeap.size > 0 && expansions < AUTO_MAX_EXPANSIONS) {
    const current = openHeap.pop()!;
    const currentKey = cursorStateKey(current.cursor);
    const knownBest = bestG.get(currentKey);
    if (knownBest !== undefined && current.g > knownBest + 1e-6) {
      continue;
    }

    if (cursorsEqual(current.cursor, targetCursor)) {
      goalNode = current;
      break;
    }

    if (current.depth >= AUTO_MAX_DEPTH) {
      continue;
    }

    expansions++;
    const candidates = getAutoCompleteCandidates(
      current.cursor.slope,
      current.cursor.bank,
    );

    for (let c = 0; c < candidates.length; c++) {
      const pieceType = candidates[c];
      if (!isPieceAllowedForCoaster(coasterType, pieceType)) continue;

      const nextCursor = advanceCursor(current.cursor, pieceType);
      const dist =
        Math.abs(nextCursor.x - targetCursor.x) +
        Math.abs(nextCursor.y - targetCursor.y);
      const dz = Math.abs(nextCursor.z - targetCursor.z);

      // Prune states wandering far away from station
      if (dist > AUTO_MAX_MANHATTAN + 6 || dz > AUTO_MAX_DZ + 6) {
        continue;
      }

      const voxels = computePieceVoxels(pieceType, current.cursor, coasterType);

      // Bounds, terrain clearance, max height, static voxel collisions
      let blocked = false;
      for (let vIdx = 0; vIdx < voxels.length; vIdx++) {
        const v = voxels[vIdx];
        if (v.x < 0 || v.x >= terrain.mapSize || v.y < 0 || v.y >= terrain.mapSize) {
          blocked = true;
          break;
        }
        const groundZ = terrain.terrainZ[v.x]?.[v.y] ?? 0;
        if (v.zMin < groundZ || v.zMax - groundZ > config.maxClearanceWz) {
          blocked = true;
          break;
        }
        const staticHits = occupiedMap.get(tileKey(v.x, v.y));
        if (staticHits) {
          for (let s = 0; s < staticHits.length; s++) {
            if (voxelsOverlap(v, staticHits[s])) {
              blocked = true;
              break;
            }
          }
          if (blocked) break;
        }
      }
      if (blocked) continue;

      // Ancestor self-collision check along current A* path
      let anc: SearchNode | null = current;
      while (anc !== null && !blocked) {
        const avs = anc.voxels;
        for (let i = 0; i < voxels.length && !blocked; i++) {
          for (let j = 0; j < avs.length; j++) {
            if (voxelsOverlap(voxels[i], avs[j])) {
              blocked = true;
              break;
            }
          }
        }
        anc = anc.parent;
      }
      if (blocked) continue;

      const pieceCost = computePieceCostCents(coasterType, pieceType, voxels, terrain);
      const nextCost = current.costCents + pieceCost;
      if (hasBudget && nextCost > maxBudgetCents!) {
        prunedByBudget = true;
        continue;
      }

      const nextG = current.g + getAutoCompleteStepCost(pieceType, pieceCost);
      const nextKey = cursorStateKey(nextCursor);
      const prevBest = bestG.get(nextKey);
      if (prevBest !== undefined && nextG >= prevBest) {
        continue;
      }
      bestG.set(nextKey, nextG);

      openHeap.push({
        cursor: nextCursor,
        pieceType,
        parent: current,
        voxels,
        depth: current.depth + 1,
        g: nextG,
        f: nextG + autoCompleteHeuristic(nextCursor, targetCursor),
        costCents: nextCost,
      });
    }
  }

  if (!goalNode) {
    return {
      reachable: false,
      reason: prunedByBudget
        ? 'Insufficient funds to complete circuit automatically'
        : 'No clear path back to station within search limit',
      pieces: [],
      totalCostCents: 0,
    };
  }

  // Reconstruct ordered piece types from goalNode back to root
  const steps: Array<{ pieceType: TrackPieceType; entryCursor: TrackCursor }> = [];
  let node: SearchNode | null = goalNode;
  while (node !== null && node.parent !== null && node.pieceType !== null) {
    steps.push({ pieceType: node.pieceType, entryCursor: node.parent.cursor });
    node = node.parent;
  }
  steps.reverse();

  const lastExisting = existingPieces[existingPieces.length - 1];
  let runningStartS = lastExisting.startS + lastExisting.lengthM;
  let totalCostCents = 0;
  const builtPieces: PlacedTrackPiece[] = new Array(steps.length);

  for (let i = 0; i < steps.length; i++) {
    const idx = existingPieces.length + i;
    const placed = buildPlacedPiece({
      id: `auto_${idx}`,
      index: idx,
      coasterType,
      pieceType: steps[i].pieceType,
      entryCursor: steps[i].entryCursor,
      terrain,
      startS: runningStartS,
      chainLift: false,
    });
    builtPieces[i] = placed;
    runningStartS += placed.lengthM;
    totalCostCents += placed.costCents;
  }

  return {
    reachable: true,
    reason: null,
    pieces: builtPieces,
    totalCostCents,
  };
}
