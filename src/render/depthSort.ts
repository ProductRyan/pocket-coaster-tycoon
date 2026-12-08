import { WORLD_SCALE, getCoasterConfig } from '@engine/coasters';
import type {
  CameraRotation,
  CarPose,
  CoasterTypeId,
  CrashParticle,
  PlacedTrackPiece,
  TrackSample,
} from '@engine/types';
import {
  cursorToWorldEdgePoint,
  normalizeRotation,
  rotateWorldToCamera,
} from './projection';

// ============================================================================
// RENDER LAYER & SORT KEY TYPES (PAINTER'S ALGORITHM)
// ============================================================================

export const RenderLayer = {
  SUPPORT: 0,
  TRACK_BED: 1,
  TRAIN_CAR: 2,
  STATION_ROOF: 3,
  PARTICLE: 4,
  LABEL: 5,
} as const;

export type RenderLayerValue = (typeof RenderLayer)[keyof typeof RenderLayer];

export interface SortKey {
  /** Integer rotated tile depth: smaller = farther back (drawn first). */
  tileDepth: number;
  /** Quantized elevation in wz (includes Inverted hang offset for suspended cars). */
  z: number;
  /** Layer tie-breaker at equal (tileDepth, z). */
  layer: RenderLayerValue;
  /** Continuous rotated depth (rx + ry) for sub-tile back-to-front ordering. */
  fineDepth: number;
  /** Optional deterministic tie-breaker for strict total ordering. */
  subOrder?: number;
}

export interface SortableRenderItem<T> {
  sortKey: SortKey;
  payload: T;
}

export interface TrackDepthSlice {
  coasterId: string;
  coasterType: CoasterTypeId;
  pieceIndex: number;
  sliceIndex: number;
  piece: PlacedTrackPiece;
  start: TrackSample;
  end: TrackSample;
  midX: number;
  midY: number;
  midZ: number;
  sortKey: SortKey;
}

// ============================================================================
// CORE DEPTH MATH & STRICT WEAK-ORDER COMPARATOR
// ============================================================================

/** Quantizes z to 1/1000 wz so compareSortKeys stays strictly transitive without epsilons. */
export function quantizeZ(z: number): number {
  return Math.round(z * 1000) / 1000;
}

/**
 * Computes integer rotated tile depth by flooring (wx, wy) in world space first,
 * then rotating the tile center into camera space. Guarantees identical integer
 * tileDepth for every entity inside tile (tx, ty) across all 4 rotations and
 * both even and odd mapSize.
 */
export function computeTileDepth(
  wx: number,
  wy: number,
  mapSize: number,
  rotation: CameraRotation,
): number {
  const tx = Math.floor(wx);
  const ty = Math.floor(wy);
  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const r = rotateWorldToCamera(tx + 0.5, ty + 0.5, cx, cy, rotation);
  return Math.round(r.rx + r.ry);
}

/** Computes continuous camera-rotated depth (rx + ry) for sub-tile ordering. */
export function computeFineDepth(
  wx: number,
  wy: number,
  mapSize: number,
  rotation: CameraRotation,
): number {
  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const r = rotateWorldToCamera(wx, wy, cx, cy, rotation);
  return r.rx + r.ry;
}

/** Strict weak-order Painter's comparator (back-to-front ascending). */
export function compareSortKeys(a: SortKey, b: SortKey): number {
  if (a.tileDepth !== b.tileDepth) return a.tileDepth - b.tileDepth;
  if (a.z !== b.z) return a.z - b.z;
  if (a.layer !== b.layer) return a.layer - b.layer;
  if (a.fineDepth !== b.fineDepth) return a.fineDepth - b.fineDepth;
  return (a.subOrder ?? 0) - (b.subOrder ?? 0);
}

/** Pure non-mutating back-to-front sort. */
export function sortRenderItems<T>(
  items: readonly SortableRenderItem<T>[],
): SortableRenderItem<T>[] {
  return [...items].sort((a, b) => compareSortKeys(a.sortKey, b.sortKey));
}

/** Zero-allocation in-place back-to-front sort for the 60 fps canvas loop. */
export function sortRenderItemsInPlace<T>(
  items: SortableRenderItem<T>[],
): SortableRenderItem<T>[] {
  return items.sort((a, b) => compareSortKeys(a.sortKey, b.sortKey));
}

// ============================================================================
// PER-ENTITY SORT KEY BUILDERS
// ============================================================================

export function computeSupportSortKey(
  tileX: number,
  tileY: number,
  baseZ: number,
  mapSize: number,
  rotation: CameraRotation,
  subOrder?: number,
): SortKey {
  const wx = tileX + 0.5;
  const wy = tileY + 0.5;
  return {
    tileDepth: computeTileDepth(wx, wy, mapSize, rotation),
    z: quantizeZ(baseZ),
    layer: RenderLayer.SUPPORT,
    fineDepth: computeFineDepth(wx, wy, mapSize, rotation),
    subOrder,
  };
}

export function computeTrackSliceSortKey(
  midX: number,
  midY: number,
  midZ: number,
  mapSize: number,
  rotation: CameraRotation,
  subOrder?: number,
): SortKey {
  return {
    tileDepth: computeTileDepth(midX, midY, mapSize, rotation),
    z: quantizeZ(midZ),
    layer: RenderLayer.TRACK_BED,
    fineDepth: computeFineDepth(midX, midY, mapSize, rotation),
    subOrder,
  };
}

function headingTangent(heading: 0 | 1 | 2 | 3): { tx: number; ty: number } {
  switch (heading) {
    case 0:
      return { tx: 1, ty: 0 };
    case 1:
      return { tx: 0, ty: 1 };
    case 2:
      return { tx: -1, ty: 0 };
    case 3:
      return { tx: 0, ty: -1 };
  }
}

interface CachedPieceSlices {
  samplesRef: readonly TrackSample[];
  samplesLen: number;
  coasterId: string;
  coasterType: CoasterTypeId;
  mapSize: number;
  pieceIndex: number;
  byRotation: (TrackDepthSlice[] | undefined)[];
}

const pieceSliceCache = new WeakMap<PlacedTrackPiece, CachedPieceSlices>();

/**
 * Decomposes a PlacedTrackPiece into per-segment TrackDepthSlice items so
 * multi-tile loops, corkscrews, banked turns, helices, and interlocking bridges
 * sort accurately around supports, trains, and other coasters.
 */
export function sliceTrackPieceForDepth(
  piece: PlacedTrackPiece,
  coasterId: string,
  coasterType: CoasterTypeId,
  mapSize: number,
  rotation: CameraRotation,
): TrackDepthSlice[] {
  const rot = normalizeRotation(rotation);
  let cacheEntry = pieceSliceCache.get(piece);
  if (
    !cacheEntry ||
    cacheEntry.samplesRef !== piece.samples ||
    cacheEntry.samplesLen !== piece.samples.length ||
    cacheEntry.coasterId !== coasterId ||
    cacheEntry.coasterType !== coasterType ||
    cacheEntry.mapSize !== mapSize ||
    cacheEntry.pieceIndex !== piece.index
  ) {
    cacheEntry = {
      samplesRef: piece.samples,
      samplesLen: piece.samples.length,
      coasterId,
      coasterType,
      mapSize,
      pieceIndex: piece.index,
      byRotation: [undefined, undefined, undefined, undefined],
    };
    pieceSliceCache.set(piece, cacheEntry);
  }

  const cached = cacheEntry.byRotation[rot];
  if (cached) {
    return cached;
  }

  const slices: TrackDepthSlice[] = [];
  const samples = piece.samples;

  if (samples.length >= 2) {
    for (let i = 0; i < samples.length - 1; i++) {
      const start = samples[i]!;
      const end = samples[i + 1]!;
      const midX = (start.x + end.x) * 0.5;
      const midY = (start.y + end.y) * 0.5;
      const midZ = (start.z + end.z) * 0.5;
      const sortKey = computeTrackSliceSortKey(
        midX,
        midY,
        midZ,
        mapSize,
        rot,
        piece.index * 1024 + i,
      );
      slices.push({
        coasterId,
        coasterType,
        pieceIndex: piece.index,
        sliceIndex: i,
        piece,
        start,
        end,
        midX,
        midY,
        midZ,
        sortKey,
      });
    }
    cacheEntry.byRotation[rot] = slices;
    return slices;
  }

  // Fallback when samples are absent (< 2): synthesize 1 segment from entry -> exit
  const p0 = cursorToWorldEdgePoint(piece.entry);
  const p1 = cursorToWorldEdgePoint(piece.exit);
  const dx = (p1.x - p0.x) * WORLD_SCALE.TILE_METERS;
  const dy = (p1.y - p0.y) * WORLD_SCALE.TILE_METERS;
  const dz = (p1.z - p0.z) * WORLD_SCALE.WZ_METERS;
  const dist = Math.hypot(dx, dy, dz);

  let tx: number;
  let ty: number;
  let tz: number;
  if (dist > 1e-5) {
    tx = dx / dist;
    ty = dy / dist;
    tz = dz / dist;
  } else {
    const h = headingTangent(piece.entry.heading);
    tx = h.tx;
    ty = h.ty;
    tz = 0;
  }

  // Left-handed R = U x T with U = (0, 0, 1) -> (-ty, tx, 0)
  const rLen = Math.hypot(-ty, tx);
  const rx = rLen > 1e-5 ? -ty / rLen : 0;
  const ry = rLen > 1e-5 ? tx / rLen : 1;
  const pitchRad = Math.asin(Math.max(-1, Math.min(1, tz)));

  const start: TrackSample = {
    s: 0,
    x: p0.x,
    y: p0.y,
    z: p0.z,
    tx,
    ty,
    tz,
    ux: 0,
    uy: 0,
    uz: 1,
    rx,
    ry,
    rz: 0,
    pitchRad,
    rollRad: 0,
    curvVert: 0,
    curvHoriz: 0,
  };
  const end: TrackSample = {
    ...start,
    s: piece.lengthM > 0 ? piece.lengthM : dist,
    x: p1.x,
    y: p1.y,
    z: p1.z,
  };

  const midX = (p0.x + p1.x) * 0.5;
  const midY = (p0.y + p1.y) * 0.5;
  const midZ = (p0.z + p1.z) * 0.5;

  slices.push({
    coasterId,
    coasterType,
    pieceIndex: piece.index,
    sliceIndex: 0,
    piece,
    start,
    end,
    midX,
    midY,
    midZ,
    sortKey: computeTrackSliceSortKey(
      midX,
      midY,
      midZ,
      mapSize,
      rot,
      piece.index * 1024,
    ),
  });
  cacheEntry.byRotation[rot] = slices;
  return slices;
}

/**
 * Computes the visual world center of a train car, applying the Inverted coaster's
 * under-rail suspension hangOffsetM (-1.2m = -0.4 tiles XY, -1.6 wz Z) along the
 * car's local up vector (ux, uy, uz) unless the car has crashed/detached.
 */
export function computeCarRenderWorldPos(
  car: CarPose,
  coasterType: CoasterTypeId,
): { x: number; y: number; z: number } {
  const config = getCoasterConfig(coasterType);
  if (!config.suspended || car.crashed) {
    return { x: car.x, y: car.y, z: car.z };
  }
  const hangTiles = config.hangOffsetM / WORLD_SCALE.TILE_METERS; // -0.4 tiles
  const hangWz = config.hangOffsetM / WORLD_SCALE.WZ_METERS; // -1.6 wz
  return {
    x: car.x + car.ux * hangTiles,
    y: car.y + car.uy * hangTiles,
    z: car.z + car.uz * hangWz,
  };
}

/**
 * Computes the Painter's sort key for a train car. Suspended Inverted cars
 * naturally sort UNDER their overhead rail when upright (z = railZ - 1.6 < railZ)
 * and ABOVE their overhead spine at a vertical loop apex (z = railZ + 1.6 > railZ).
 */
export function computeCarSortKey(
  car: CarPose,
  coasterType: CoasterTypeId,
  mapSize: number,
  rotation: CameraRotation,
  subOrder?: number,
): SortKey {
  const config = getCoasterConfig(coasterType);
  const pos = computeCarRenderWorldPos(car, coasterType);
  let sortZ = pos.z;

  // Special edge case: Inverted car on an exact vertical wall (|uz| < 0.05) where
  // carZ === railZ; bias slightly by camera-space depth offset relative to rail.
  if (config.suspended && !car.crashed && Math.abs(car.uz) < 0.05) {
    const cx = mapSize * 0.5;
    const cy = mapSize * 0.5;
    const rot = normalizeRotation(rotation);
    const rotRail = rotateWorldToCamera(car.x, car.y, cx, cy, rot);
    const rotCar = rotateWorldToCamera(pos.x, pos.y, cx, cy, rot);
    const depthDelta = rotCar.rx + rotCar.ry - (rotRail.rx + rotRail.ry);
    sortZ = pos.z + (depthDelta >= 0 ? 0.05 : -0.05);
  }

  return {
    tileDepth: computeTileDepth(pos.x, pos.y, mapSize, rotation),
    z: quantizeZ(sortZ),
    layer: RenderLayer.TRAIN_CAR,
    fineDepth: computeFineDepth(pos.x, pos.y, mapSize, rotation),
    subOrder,
  };
}

export function computeStationRoofSortKey(
  tileX: number,
  tileY: number,
  railZ: number,
  mapSize: number,
  rotation: CameraRotation,
  subOrder?: number,
): SortKey {
  const wx = tileX + 0.5;
  const wy = tileY + 0.5;
  return {
    tileDepth: computeTileDepth(wx, wy, mapSize, rotation),
    z: quantizeZ(railZ),
    layer: RenderLayer.STATION_ROOF,
    fineDepth: computeFineDepth(wx, wy, mapSize, rotation),
    subOrder,
  };
}

export function computeParticleSortKey(
  particle: CrashParticle,
  mapSize: number,
  rotation: CameraRotation,
  subOrder?: number,
): SortKey {
  return {
    tileDepth: computeTileDepth(particle.x, particle.y, mapSize, rotation),
    z: quantizeZ(particle.z),
    layer: RenderLayer.PARTICLE,
    fineDepth: computeFineDepth(particle.x, particle.y, mapSize, rotation),
    subOrder: subOrder ?? particle.id,
  };
}

export function computeLabelSortKey(
  wx: number,
  wy: number,
  wz: number,
  mapSize: number,
  rotation: CameraRotation,
  subOrder?: number,
): SortKey {
  return {
    tileDepth: computeTileDepth(wx, wy, mapSize, rotation),
    z: quantizeZ(wz),
    layer: RenderLayer.LABEL,
    fineDepth: computeFineDepth(wx, wy, mapSize, rotation),
    subOrder,
  };
}
