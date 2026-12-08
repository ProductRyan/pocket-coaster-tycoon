import type {
  CameraRotation,
  CameraState,
  CoasterRuntime,
  ParkTerrain,
  TrackCursor,
} from '@engine/types';

// ============================================================================
// CONSTANTS & TYPES (CLASSIC RCT 2:1 DIMETRIC PROJECTION)
// ============================================================================

export const TILE_W = 64;
export const TILE_H = 32;
export const STEP_Z = 8;
export const HALF_TILE_W = TILE_W / 2; // 32
export const HALF_TILE_H = TILE_H / 2; // 16
export const DEFAULT_TRACK_PICK_RADIUS_PX = 16;

export interface ScreenPoint {
  sx: number;
  sy: number;
}

export interface WorldPoint2D {
  wx: number;
  wy: number;
}

export interface CameraRotatedPoint {
  rx: number;
  ry: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface TerrainTilePick {
  x: number;
  y: number;
  z: number;
}

export interface TrackPickResult {
  coasterId: string;
  pieceIndex: number;
  distancePx: number;
}

export interface FrontCliffEdge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  neighborX: number;
  neighborY: number;
  side: 'left' | 'right';
}

export interface TileDiamondScreen {
  top: ScreenPoint;
  right: ScreenPoint;
  bottom: ScreenPoint;
  left: ScreenPoint;
}

// ============================================================================
// ROTATION HELPERS
// ============================================================================

/** Normalizes any finite integer (including negative values) into {0, 1, 2, 3}. */
export function normalizeRotation(rot: number): CameraRotation {
  const truncated = Number.isFinite(rot) ? Math.trunc(rot) : 0;
  return (((truncated % 4) + 4) % 4) as CameraRotation;
}

/** Rotates world (wx, wy) around pivot (cx, cy) into camera-aligned (rx, ry). */
export function rotateWorldToCamera(
  wx: number,
  wy: number,
  cx: number,
  cy: number,
  rot: number,
): CameraRotatedPoint {
  const dx = wx - cx;
  const dy = wy - cy;
  const r = normalizeRotation(rot);
  switch (r) {
    case 0:
      return { rx: dx, ry: dy };
    case 1:
      return { rx: dy, ry: -dx };
    case 2:
      return { rx: -dx, ry: -dy };
    case 3:
      return { rx: -dy, ry: dx };
  }
}

/** Exact inverse of rotateWorldToCamera around pivot (cx, cy). */
export function unrotateCameraToWorld(
  rx: number,
  ry: number,
  cx: number,
  cy: number,
  rot: number,
): WorldPoint2D {
  const r = normalizeRotation(rot);
  switch (r) {
    case 0:
      return { wx: cx + rx, wy: cy + ry };
    case 1:
      return { wx: cx - ry, wy: cy + rx };
    case 2:
      return { wx: cx - rx, wy: cy - ry };
    case 3:
      return { wx: cx + ry, wy: cy - rx };
  }
}

// ============================================================================
// CORE 2:1 DIMETRIC PROJECTION & EXACT PLANE INVERSE
// ============================================================================

/** Projects continuous world (wx, wy, wz) to CSS-pixel screen coordinates (sx, sy). */
export function worldToScreen(
  wx: number,
  wy: number,
  wz: number,
  camera: CameraState,
  mapSize: number,
  viewport?: ViewportSize,
): ScreenPoint {
  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const rot = normalizeRotation(camera.rotation);
  const p = rotateWorldToCamera(wx, wy, cx, cy, rot);
  const cam = rotateWorldToCamera(camera.x, camera.y, cx, cy, rot);
  const dRx = p.rx - cam.rx;
  const dRy = p.ry - cam.ry;
  const originX = viewport ? viewport.width * 0.5 : 0;
  const originY = viewport ? viewport.height * 0.5 : 0;

  return {
    sx: (dRx - dRy) * HALF_TILE_W * camera.zoom + originX,
    sy:
      (dRx + dRy) * HALF_TILE_H * camera.zoom -
      wz * STEP_Z * camera.zoom +
      originY,
  };
}

/** Exact analytical inverse of worldToScreen onto a horizontal elevation plane wz = targetZ. */
export function screenToWorldPlane(
  sx: number,
  sy: number,
  targetZ: number,
  camera: CameraState,
  mapSize: number,
  viewport?: ViewportSize,
): WorldPoint2D {
  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const rot = normalizeRotation(camera.rotation);
  const originX = viewport ? viewport.width * 0.5 : 0;
  const originY = viewport ? viewport.height * 0.5 : 0;
  const zoom = camera.zoom;

  const px = (sx - originX) / zoom;
  const py = (sy - originY) / zoom + targetZ * STEP_Z;

  const dRx = (px / HALF_TILE_W + py / HALF_TILE_H) * 0.5;
  const dRy = (py / HALF_TILE_H - px / HALF_TILE_W) * 0.5;

  const cam = rotateWorldToCamera(camera.x, camera.y, cx, cy, rot);
  return unrotateCameraToWorld(cam.rx + dRx, cam.ry + dRy, cx, cy, rot);
}

// ============================================================================
// SHARED TILE & CURSOR GEOMETRY HELPERS
// ============================================================================

/**
 * Returns the 2 camera-facing cliff edges of tile [tx, tx+1] x [ty, ty+1]
 * in rotation rot: index 0 is the front-right (+rx) face, index 1 is front-left (+ry).
 */
export function getFrontCliffEdges(
  tx: number,
  ty: number,
  rot: CameraRotation,
): readonly [FrontCliffEdge, FrontCliffEdge] {
  const r = normalizeRotation(rot);
  switch (r) {
    case 0:
      return [
        {
          ax: tx + 1,
          ay: ty,
          bx: tx + 1,
          by: ty + 1,
          neighborX: tx + 1,
          neighborY: ty,
          side: 'right',
        },
        {
          ax: tx,
          ay: ty + 1,
          bx: tx + 1,
          by: ty + 1,
          neighborX: tx,
          neighborY: ty + 1,
          side: 'left',
        },
      ];
    case 1:
      return [
        {
          ax: tx + 1,
          ay: ty + 1,
          bx: tx,
          by: ty + 1,
          neighborX: tx,
          neighborY: ty + 1,
          side: 'right',
        },
        {
          ax: tx,
          ay: ty,
          bx: tx,
          by: ty + 1,
          neighborX: tx - 1,
          neighborY: ty,
          side: 'left',
        },
      ];
    case 2:
      return [
        {
          ax: tx,
          ay: ty + 1,
          bx: tx,
          by: ty,
          neighborX: tx - 1,
          neighborY: ty,
          side: 'right',
        },
        {
          ax: tx + 1,
          ay: ty,
          bx: tx,
          by: ty,
          neighborX: tx,
          neighborY: ty - 1,
          side: 'left',
        },
      ];
    case 3:
      return [
        {
          ax: tx,
          ay: ty,
          bx: tx + 1,
          by: ty,
          neighborX: tx,
          neighborY: ty - 1,
          side: 'right',
        },
        {
          ax: tx + 1,
          ay: ty + 1,
          bx: tx + 1,
          by: ty,
          neighborX: tx + 1,
          neighborY: ty,
          side: 'left',
        },
      ];
  }
}

/** Projects the 4 corners of tile (tx, ty) at elevation z in screen-diamond order (top, right, bottom, left). */
export function projectTileDiamond(
  tx: number,
  ty: number,
  z: number,
  camera: CameraState,
  mapSize: number,
  viewport?: ViewportSize,
): TileDiamondScreen {
  const r = normalizeRotation(camera.rotation);
  switch (r) {
    case 0:
      return {
        top: worldToScreen(tx, ty, z, camera, mapSize, viewport),
        right: worldToScreen(tx + 1, ty, z, camera, mapSize, viewport),
        bottom: worldToScreen(tx + 1, ty + 1, z, camera, mapSize, viewport),
        left: worldToScreen(tx, ty + 1, z, camera, mapSize, viewport),
      };
    case 1:
      return {
        top: worldToScreen(tx + 1, ty, z, camera, mapSize, viewport),
        right: worldToScreen(tx + 1, ty + 1, z, camera, mapSize, viewport),
        bottom: worldToScreen(tx, ty + 1, z, camera, mapSize, viewport),
        left: worldToScreen(tx, ty, z, camera, mapSize, viewport),
      };
    case 2:
      return {
        top: worldToScreen(tx + 1, ty + 1, z, camera, mapSize, viewport),
        right: worldToScreen(tx, ty + 1, z, camera, mapSize, viewport),
        bottom: worldToScreen(tx, ty, z, camera, mapSize, viewport),
        left: worldToScreen(tx + 1, ty, z, camera, mapSize, viewport),
      };
    case 3:
      return {
        top: worldToScreen(tx, ty + 1, z, camera, mapSize, viewport),
        right: worldToScreen(tx, ty, z, camera, mapSize, viewport),
        bottom: worldToScreen(tx + 1, ty, z, camera, mapSize, viewport),
        left: worldToScreen(tx + 1, ty + 1, z, camera, mapSize, viewport),
      };
  }
}

/** Maps an integer TrackCursor to its continuous world centerline point on the tile edge. */
export function cursorToWorldEdgePoint(cursor: TrackCursor): {
  x: number;
  y: number;
  z: number;
} {
  switch (cursor.heading) {
    case 0:
      return { x: cursor.x, y: cursor.y + 0.5, z: cursor.z };
    case 1:
      return { x: cursor.x + 0.5, y: cursor.y, z: cursor.z };
    case 2:
      return { x: cursor.x + 1, y: cursor.y + 0.5, z: cursor.z };
    case 3:
      return { x: cursor.x + 0.5, y: cursor.y + 1, z: cursor.z };
  }
}

// ============================================================================
// INTERNAL GEOMETRY HELPERS FOR PICKING
// ============================================================================

function cross2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number,
): number {
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}

function pointInConvexQuad(
  px: number,
  py: number,
  a: ScreenPoint,
  b: ScreenPoint,
  c: ScreenPoint,
  d: ScreenPoint,
): boolean {
  const eps = 1e-6;
  const c1 = cross2D(a.sx, a.sy, b.sx, b.sy, px, py);
  const c2 = cross2D(b.sx, b.sy, c.sx, c.sy, px, py);
  const c3 = cross2D(c.sx, c.sy, d.sx, d.sy, px, py);
  const c4 = cross2D(d.sx, d.sy, a.sx, a.sy, px, py);
  const allPos = c1 >= -eps && c2 >= -eps && c3 >= -eps && c4 >= -eps;
  const allNeg = c1 <= eps && c2 <= eps && c3 <= eps && c4 <= eps;
  return allPos || allNeg;
}

function closestPointOnSegment2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { distPx: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return { distPx: Math.hypot(px - ax, py - ay), t: 0 };
  }
  const rawT = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return { distPx: Math.hypot(px - cx, py - cy), t };
}

function readTerrainZ(terrain: ParkTerrain, x: number, y: number): number {
  return terrain.terrainZ[x]?.[y] ?? 0;
}

// ============================================================================
// ELEVATED & VALLEY TERRAIN PICKING
// ============================================================================

/**
 * Picks the front-most visible terrain tile (top diamond OR front cliff skirt)
 * under screen point (sx, sy) across all 4 camera rotations.
 */
export function screenToTerrainTile(
  sx: number,
  sy: number,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport?: ViewportSize,
): TerrainTilePick | null {
  const mapSize = terrain.mapSize;
  if (
    !Number.isFinite(sx) ||
    !Number.isFinite(sy) ||
    !Number.isFinite(mapSize) ||
    mapSize <= 0 ||
    !Number.isFinite(camera.zoom) ||
    camera.zoom <= 0 ||
    !Number.isFinite(camera.x) ||
    !Number.isFinite(camera.y)
  ) {
    return null;
  }

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let x = 0; x < mapSize; x++) {
    const col = terrain.terrainZ[x];
    for (let y = 0; y < mapSize; y++) {
      const z = col?.[y] ?? 0;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
    minZ = 0;
    maxZ = 0;
  }

  // Fast path: flat terrain
  if (minZ === maxZ) {
    const plane = screenToWorldPlane(sx, sy, minZ, camera, mapSize, viewport);
    const tx = Math.floor(plane.wx);
    const ty = Math.floor(plane.wy);
    if (tx >= 0 && tx < mapSize && ty >= 0 && ty < mapSize) {
      return { x: tx, y: ty, z: minZ };
    }
    return null;
  }

  // General elevated / valley path: sweep elevation planes maxZ -> minZ in 1-wz steps
  const candidateKeys = new Set<number>();
  const addNeighborhood = (z: number): void => {
    const p = screenToWorldPlane(sx, sy, z, camera, mapSize, viewport);
    const baseTx = Math.floor(p.wx);
    const baseTy = Math.floor(p.wy);
    for (let ox = -1; ox <= 1; ox++) {
      const tx = baseTx + ox;
      if (tx < 0 || tx >= mapSize) continue;
      for (let oy = -1; oy <= 1; oy++) {
        const ty = baseTy + oy;
        if (ty < 0 || ty >= mapSize) continue;
        candidateKeys.add(tx * mapSize + ty);
      }
    }
  };

  for (let z = maxZ; z >= minZ; z -= 1) {
    addNeighborhood(z);
  }
  addNeighborhood(minZ);

  if (candidateKeys.size === 0) {
    return null;
  }

  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const rot = normalizeRotation(camera.rotation);

  interface TileCandidate {
    tx: number;
    ty: number;
    tileZ: number;
    depth: number;
  }

  const candidates: TileCandidate[] = [];
  for (const key of candidateKeys) {
    const tx = Math.floor(key / mapSize);
    const ty = key - tx * mapSize;
    const tileZ = readTerrainZ(terrain, tx, ty);
    const r = rotateWorldToCamera(tx + 0.5, ty + 0.5, cx, cy, rot);
    candidates.push({ tx, ty, tileZ, depth: r.rx + r.ry });
  }

  // Sort strictly front-to-back (closest to camera first)
  candidates.sort((a, b) => {
    const da = Math.round(a.depth);
    const db = Math.round(b.depth);
    if (da !== db) return db - da;
    if (a.tileZ !== b.tileZ) return b.tileZ - a.tileZ;
    if (a.tx !== b.tx) return a.tx - b.tx;
    return a.ty - b.ty;
  });

  const edgeEps = 1e-9;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    // 1. Top diamond face test via exact affine plane inverse
    const plane = screenToWorldPlane(sx, sy, c.tileZ, camera, mapSize, viewport);
    if (
      plane.wx >= c.tx - edgeEps &&
      plane.wx <= c.tx + 1 + edgeEps &&
      plane.wy >= c.ty - edgeEps &&
      plane.wy <= c.ty + 1 + edgeEps
    ) {
      return { x: c.tx, y: c.ty, z: c.tileZ };
    }

    // 2. Front-facing cliff skirt quad tests
    const frontEdges = getFrontCliffEdges(c.tx, c.ty, rot);
    for (let eIdx = 0; eIdx < frontEdges.length; eIdx++) {
      const edge = frontEdges[eIdx]!;
      const inBounds =
        edge.neighborX >= 0 &&
        edge.neighborX < mapSize &&
        edge.neighborY >= 0 &&
        edge.neighborY < mapSize;
      const adjZ = inBounds
        ? readTerrainZ(terrain, edge.neighborX, edge.neighborY)
        : minZ;
      if (c.tileZ > adjZ) {
        const topA = worldToScreen(edge.ax, edge.ay, c.tileZ, camera, mapSize, viewport);
        const topB = worldToScreen(edge.bx, edge.by, c.tileZ, camera, mapSize, viewport);
        const botB = worldToScreen(edge.bx, edge.by, adjZ, camera, mapSize, viewport);
        const botA = worldToScreen(edge.ax, edge.ay, adjZ, camera, mapSize, viewport);
        if (pointInConvexQuad(sx, sy, topA, topB, botB, botA)) {
          return { x: c.tx, y: c.ty, z: c.tileZ };
        }
      }
    }
  }

  return null;
}

// ============================================================================
// FRONT-TO-BACK TRACK CAPSULE PICKING
// ============================================================================

interface TrackHitCandidate {
  coasterId: string;
  pieceIndex: number;
  distancePx: number;
  qDist: number;
  qDepth: number;
  qZ: number;
}

function quantizePickMetric(v: number): number {
  return Math.round(v * 1e6) + 0;
}

function compareDesc(a: number, b: number): number {
  return a > b ? -1 : a < b ? 1 : 0;
}

function compareAsc(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareTieBreak(a: TrackHitCandidate, b: TrackHitCandidate): number {
  if (a.coasterId !== b.coasterId) {
    return a.coasterId < b.coasterId ? -1 : 1;
  }
  if (a.pieceIndex !== b.pieceIndex) {
    return a.pieceIndex < b.pieceIndex ? -1 : 1;
  }
  return compareAsc(a.distancePx, b.distancePx);
}

/**
 * Picks the front-most coaster track piece within hitRadiusPx of screen point (sx, sy).
 * Uses a direct-hit occlusion band so crossing foreground tracks always win over
 * occluded background tracks without stealing taps aimed at nearby parallel tracks.
 */
export function pickTrackPiece(
  sx: number,
  sy: number,
  coasters: readonly CoasterRuntime[],
  camera: CameraState,
  mapSize: number,
  hitRadiusPx = DEFAULT_TRACK_PICK_RADIUS_PX,
  viewport?: ViewportSize,
): TrackPickResult | null {
  if (
    !Number.isFinite(sx) ||
    !Number.isFinite(sy) ||
    !Number.isFinite(mapSize) ||
    !Number.isFinite(hitRadiusPx) ||
    hitRadiusPx < 0 ||
    !Number.isFinite(camera.x) ||
    !Number.isFinite(camera.y) ||
    !Number.isFinite(camera.zoom) ||
    camera.zoom <= 0 ||
    coasters.length === 0
  ) {
    return null;
  }

  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const rot = normalizeRotation(camera.rotation);
  const directBandPx = Math.min(hitRadiusPx, Math.max(4, 6 * camera.zoom));
  const candidates: TrackHitCandidate[] = [];

  const testSegment = (
    coasterId: string,
    pieceIndex: number,
    p0x: number,
    p0y: number,
    p0z: number,
    p1x: number,
    p1y: number,
    p1z: number,
  ): void => {
    const s0 = worldToScreen(p0x, p0y, p0z, camera, mapSize, viewport);
    const s1 = worldToScreen(p1x, p1y, p1z, camera, mapSize, viewport);
    const { distPx, t } = closestPointOnSegment2D(
      sx,
      sy,
      s0.sx,
      s0.sy,
      s1.sx,
      s1.sy,
    );
    if (distPx <= hitRadiusPx) {
      const hx = p0x + t * (p1x - p0x);
      const hy = p0y + t * (p1y - p0y);
      const hz = p0z + t * (p1z - p0z);
      const r = rotateWorldToCamera(hx, hy, cx, cy, rot);
      const depth = r.rx + r.ry;
      candidates.push({
        coasterId,
        pieceIndex,
        distancePx: distPx,
        qDist: quantizePickMetric(distPx),
        qDepth: quantizePickMetric(depth),
        qZ: quantizePickMetric(hz),
      });
    }
  };

  for (let cIdx = 0; cIdx < coasters.length; cIdx++) {
    const coaster = coasters[cIdx]!;
    for (let pIdx = 0; pIdx < coaster.pieces.length; pIdx++) {
      const piece = coaster.pieces[pIdx]!;
      const samples = piece.samples;
      if (samples.length >= 2) {
        for (let i = 0; i < samples.length - 1; i++) {
          const a = samples[i]!;
          const b = samples[i + 1]!;
          testSegment(
            coaster.id,
            piece.index,
            a.x,
            a.y,
            a.z,
            b.x,
            b.y,
            b.z,
          );
        }
      } else if (samples.length === 1) {
        const a = samples[0]!;
        testSegment(coaster.id, piece.index, a.x, a.y, a.z, a.x, a.y, a.z);
      } else {
        const a = cursorToWorldEdgePoint(piece.entry);
        const b = cursorToWorldEdgePoint(piece.exit);
        testSegment(coaster.id, piece.index, a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  const directHits = candidates.filter((c) => c.distancePx <= directBandPx);
  let best: TrackHitCandidate;

  if (directHits.length > 0) {
    directHits.sort((a, b) => {
      const byDepth = compareDesc(a.qDepth, b.qDepth);
      if (byDepth !== 0) return byDepth;
      const byZ = compareDesc(a.qZ, b.qZ);
      if (byZ !== 0) return byZ;
      const byDist = compareAsc(a.qDist, b.qDist);
      if (byDist !== 0) return byDist;
      return compareTieBreak(a, b);
    });
    best = directHits[0]!;
  } else {
    candidates.sort((a, b) => {
      const byDist = compareAsc(a.qDist, b.qDist);
      if (byDist !== 0) return byDist;
      const byDepth = compareDesc(a.qDepth, b.qDepth);
      if (byDepth !== 0) return byDepth;
      const byZ = compareDesc(a.qZ, b.qZ);
      if (byZ !== 0) return byZ;
      return compareTieBreak(a, b);
    });
    best = candidates[0]!;
  }

  return {
    coasterId: best.coasterId,
    pieceIndex: best.pieceIndex,
    distancePx: best.distancePx,
  };
}
