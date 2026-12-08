import type { CameraState, ParkTerrain } from '@engine/types';
import {
  STEP_Z,
  getFrontCliffEdges,
  normalizeRotation,
  projectTileDiamond,
  worldToScreen,
} from './projection';
import type { ScreenPoint, ViewportSize } from './projection';

// ============================================================================
// CONSTANTS & TYPES
// ============================================================================

const CACHE_OVERSCAN_PX = 160;
const MAX_CACHE_PIXELS = 2048;

type Canvas2DContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

type OffscreenSurface = OffscreenCanvas | HTMLCanvasElement;

// ============================================================================
// SAFE HEIGHT LOOKUP & DETERMINISTIC TERRAIN HASH
// ============================================================================

/** Clamped X-major terrain elevation lookup (terrainZ[x][y] in even wz steps). */
export function getTerrainZ(terrain: ParkTerrain, x: number, y: number): number {
  const max = terrain.mapSize - 1;
  if (max < 0) return 0;
  const cx = x < 0 ? 0 : x > max ? max : Math.floor(x);
  const cy = y < 0 ? 0 : y > max ? max : Math.floor(y);
  return terrain.terrainZ[cx]?.[cy] ?? 0;
}

/** Fast 32-bit FNV-1a hash over mapSize and terrainZ[x][y] (<0.02ms for 32x32). */
export function computeTerrainHash(terrain: ParkTerrain): number {
  let h = 2166136261 >>> 0;
  const n = terrain.mapSize;
  h = Math.imul(h ^ (n & 0xffff), 16777619) >>> 0;
  for (let x = 0; x < n; x++) {
    const col = terrain.terrainZ[x];
    for (let y = 0; y < n; y++) {
      const z = (col?.[y] ?? 0) + 128;
      h = Math.imul(h ^ (z & 0xffff), 16777619) >>> 0;
    }
  }
  return h >>> 0;
}

// ============================================================================
// GRASS COLOR & ELEVATION SHADING
// ============================================================================

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function grassColorForTile(x: number, y: number, z: number): string {
  const even = ((x + y) & 1) === 0;
  const baseR = even ? 75 : 85; // #4b8f38 vs #559c40
  const baseG = even ? 143 : 156;
  const baseB = even ? 56 : 64;
  const stepShift = Math.max(-18, Math.min(28, (z / 2) * 3));
  const r = clampByte(baseR + stepShift * 0.9);
  const g = clampByte(baseG + stepShift * 1.15);
  const b = clampByte(baseB + stepShift * 0.7);
  return `rgb(${r},${g},${b})`;
}

function formatTerrainCaption(wz: number, units: 'imperial' | 'metric'): string {
  if (units === 'metric') {
    const m = wz * 0.75;
    return Number.isInteger(m) ? `${m}m` : `${m.toFixed(1)}m`;
  }
  return `${Math.round(wz * 2.5)}ft`;
}

// ============================================================================
// DIRECT TERRAIN RENDERER (CLASSIC RCT CHECKERBOARD + CLIFFS + FENCE)
// ============================================================================

function drawQuad(
  ctx: Canvas2DContext,
  a: ScreenPoint,
  b: ScreenPoint,
  c: ScreenPoint,
  d: ScreenPoint,
): void {
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.lineTo(b.sx, b.sy);
  ctx.lineTo(c.sx, c.sy);
  ctx.lineTo(d.sx, d.sy);
  ctx.closePath();
}

function drawBoundaryFenceSegment(
  ctx: Canvas2DContext,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  z: number,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
): void {
  const zoom = camera.zoom;
  const postHeightWz = 1.15;

  const baseA = worldToScreen(ax, ay, z, camera, mapSize, viewport);
  const topA = worldToScreen(ax, ay, z + postHeightWz, camera, mapSize, viewport);
  const baseB = worldToScreen(bx, by, z, camera, mapSize, viewport);
  const topB = worldToScreen(bx, by, z + postHeightWz, camera, mapSize, viewport);

  // Horizontal wooden/iron rails at +0.45 wz and +0.95 wz
  const rail1A = worldToScreen(ax, ay, z + 0.45, camera, mapSize, viewport);
  const rail1B = worldToScreen(bx, by, z + 0.45, camera, mapSize, viewport);
  const rail2A = worldToScreen(ax, ay, z + 0.95, camera, mapSize, viewport);
  const rail2B = worldToScreen(bx, by, z + 0.95, camera, mapSize, viewport);

  ctx.lineCap = 'round';
  ctx.strokeStyle = '#8c623d';
  ctx.lineWidth = Math.max(1, 1.3 * zoom);
  ctx.beginPath();
  ctx.moveTo(rail1A.sx, rail1A.sy);
  ctx.lineTo(rail1B.sx, rail1B.sy);
  ctx.moveTo(rail2A.sx, rail2A.sy);
  ctx.lineTo(rail2B.sx, rail2B.sy);
  ctx.stroke();

  // Dark iron top trim accent
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = Math.max(0.75, 0.85 * zoom);
  ctx.beginPath();
  ctx.moveTo(rail2A.sx, rail2A.sy - 0.6 * zoom);
  ctx.lineTo(rail2B.sx, rail2B.sy - 0.6 * zoom);
  ctx.stroke();

  // Fence posts with iron caps
  ctx.strokeStyle = '#6b482c';
  ctx.lineWidth = Math.max(1.2, 2.0 * zoom);
  ctx.beginPath();
  ctx.moveTo(baseA.sx, baseA.sy);
  ctx.lineTo(topA.sx, topA.sy);
  ctx.moveTo(baseB.sx, baseB.sy);
  ctx.lineTo(topB.sx, topB.sy);
  ctx.stroke();

  ctx.fillStyle = '#3d2817';
  const capR = Math.max(1.1, 1.45 * zoom);
  ctx.beginPath();
  ctx.arc(topA.sx, topA.sy, capR, 0, Math.PI * 2);
  ctx.arc(topB.sx, topB.sy, capR, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Renders the full classic RCT isometric park terrain directly onto ctx
 * in strict rotation-exact back-to-front Painter's order.
 */
export function renderTerrainDirect(
  ctx: Canvas2DContext,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport: ViewportSize,
  units: 'imperial' | 'metric' = 'imperial',
): void {
  const n = terrain.mapSize;
  if (n <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return;
  }

  const rot = normalizeRotation(camera.rotation);
  const zoom = camera.zoom;

  // Compute minimum terrain Z for island cutaway foundation slab
  let minTerrainZ = 0;
  for (let x = 0; x < n; x++) {
    const col = terrain.terrainZ[x];
    for (let y = 0; y < n; y++) {
      const z = col?.[y] ?? 0;
      if (z < minTerrainZ) minTerrainZ = z;
    }
  }
  const baseSlabZ = minTerrainZ - 3;

  // Rotation-exact loop directions so rx + ry increases monotonically (back -> front)
  const xStart = rot === 0 || rot === 3 ? 0 : n - 1;
  const xEnd = rot === 0 || rot === 3 ? n : -1;
  const xStep = rot === 0 || rot === 3 ? 1 : -1;

  const yStart = rot === 0 || rot === 1 ? 0 : n - 1;
  const yEnd = rot === 0 || rot === 1 ? n : -1;
  const yStep = rot === 0 || rot === 1 ? 1 : -1;

  const cullPadY = 64 * zoom;
  const cullPadX = 48 * zoom;

  const showGrid = camera.showGrid;
  const showElevLabels = camera.showHeightMarkers && zoom >= 0.8;
  if (showElevLabels) {
    ctx.font = `600 ${Math.max(8, Math.round(9.5 * zoom))}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
  }

  for (let x = xStart; x !== xEnd; x += xStep) {
    for (let y = yStart; y !== yEnd; y += yStep) {
      const z = getTerrainZ(terrain, x, y);
      const diamond = projectTileDiamond(x, y, z, camera, n, viewport);

      // Fast frustum cull including cliff skirt drop
      const minSx = diamond.left.sx;
      const maxSx = diamond.right.sx;
      const minSy = diamond.top.sy;
      const maxSy = diamond.bottom.sy + Math.max(cullPadY, (z - baseSlabZ) * STEP_Z * zoom + 8);
      if (
        maxSx < -cullPadX ||
        minSx > viewport.width + cullPadX ||
        maxSy < -cullPadX ||
        minSy > viewport.height + cullPadX
      ) {
        continue;
      }

      // 1. Back perimeter fences (edges on the camera-back side of this tile)
      const frontEdges = getFrontCliffEdges(x, y, rot);
      const isBackEdge = (nx: number, ny: number): boolean =>
        !(
          (frontEdges[0].neighborX === nx && frontEdges[0].neighborY === ny) ||
          (frontEdges[1].neighborX === nx && frontEdges[1].neighborY === ny)
        );

      if (x === 0 && isBackEdge(-1, y)) {
        drawBoundaryFenceSegment(ctx, 0, y, 0, y + 1, z, camera, n, viewport);
      }
      if (x === n - 1 && isBackEdge(n, y)) {
        drawBoundaryFenceSegment(ctx, n, y, n, y + 1, z, camera, n, viewport);
      }
      if (y === 0 && isBackEdge(x, -1)) {
        drawBoundaryFenceSegment(ctx, x, 0, x + 1, 0, z, camera, n, viewport);
      }
      if (y === n - 1 && isBackEdge(x, n)) {
        drawBoundaryFenceSegment(ctx, x, n, x + 1, n, z, camera, n, viewport);
      }

      // 2. Front cliff skirts & cutaway island slab
      for (let eIdx = 0; eIdx < frontEdges.length; eIdx++) {
        const edge = frontEdges[eIdx]!;
        const inBounds =
          edge.neighborX >= 0 &&
          edge.neighborX < n &&
          edge.neighborY >= 0 &&
          edge.neighborY < n;

        const targetZ = inBounds
          ? getTerrainZ(terrain, edge.neighborX, edge.neighborY)
          : baseSlabZ;

        if (z > targetZ) {
          const topA = worldToScreen(edge.ax, edge.ay, z, camera, n, viewport);
          const topB = worldToScreen(edge.bx, edge.by, z, camera, n, viewport);
          const botB = worldToScreen(edge.bx, edge.by, targetZ, camera, n, viewport);
          const botA = worldToScreen(edge.ax, edge.ay, targetZ, camera, n, viewport);

          const isRightFace = edge.side === 'right';
          drawQuad(ctx, topA, topB, botB, botA);
          ctx.fillStyle = inBounds
            ? isRightFace
              ? '#6f4e34'
              : '#523723'
            : isRightFace
              ? '#5c402a'
              : '#442e1d';
          ctx.fill();

          // Horizontal soil strata lines every 2 wz
          if (zoom >= 0.6) {
            ctx.strokeStyle = 'rgba(32, 20, 12, 0.25)';
            ctx.lineWidth = Math.max(0.6, 0.8 * zoom);
            ctx.beginPath();
            for (let sz = z - 2; sz > targetZ; sz -= 2) {
              const sA = worldToScreen(edge.ax, edge.ay, sz, camera, n, viewport);
              const sB = worldToScreen(edge.bx, edge.by, sz, camera, n, viewport);
              ctx.moveTo(sA.sx, sA.sy);
              ctx.lineTo(sB.sx, sB.sy);
            }
            ctx.stroke();
          }

          // Top grass overhang lip (0.35 wz thick)
          const lipZ = Math.max(targetZ, z - 0.35);
          const lipB = worldToScreen(edge.bx, edge.by, lipZ, camera, n, viewport);
          const lipA = worldToScreen(edge.ax, edge.ay, lipZ, camera, n, viewport);
          drawQuad(ctx, topA, topB, lipB, lipA);
          ctx.fillStyle = isRightFace ? '#3e782e' : '#336325';
          ctx.fill();

          // Bottom foundation bevel outline on park island cutaway
          if (!inBounds) {
            ctx.strokeStyle = '#2a1c11';
            ctx.lineWidth = Math.max(1, 1.25 * zoom);
            ctx.beginPath();
            ctx.moveTo(botA.sx, botA.sy);
            ctx.lineTo(botB.sx, botB.sy);
            ctx.stroke();
          }
        }
      }

      // 3. Mowed grass diamond surface
      drawQuad(ctx, diamond.top, diamond.right, diamond.bottom, diamond.left);
      ctx.fillStyle = grassColorForTile(x, y, z);
      ctx.fill();

      // Subtle turf border
      ctx.strokeStyle = 'rgba(54, 108, 40, 0.35)';
      ctx.lineWidth = 0.75;
      ctx.stroke();

      // Sunlit top-left bevel highlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = Math.max(0.75, zoom);
      ctx.beginPath();
      ctx.moveTo(diamond.left.sx, diamond.left.sy);
      ctx.lineTo(diamond.top.sx, diamond.top.sy);
      ctx.lineTo(diamond.right.sx, diamond.right.sy);
      ctx.stroke();

      // Optional tile grid overlay
      if (showGrid) {
        drawQuad(ctx, diamond.top, diamond.right, diamond.bottom, diamond.left);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 0.75;
        ctx.stroke();
      }

      // Optional sparse elevation caption on raised terrain tiles
      if (showElevLabels && z > 0 && (x & 1) === 0 && (y & 1) === 0) {
        const cx = (diamond.top.sx + diamond.bottom.sx) * 0.5;
        const cy = (diamond.top.sy + diamond.bottom.sy) * 0.5;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.fillText(formatTerrainCaption(z, units), cx, cy);
      }

      // 4. Front perimeter fences (edges on the camera-front side of this tile)
      if (x === 0 && !isBackEdge(-1, y)) {
        drawBoundaryFenceSegment(ctx, 0, y, 0, y + 1, z, camera, n, viewport);
      }
      if (x === n - 1 && !isBackEdge(n, y)) {
        drawBoundaryFenceSegment(ctx, n, y, n, y + 1, z, camera, n, viewport);
      }
      if (y === 0 && !isBackEdge(x, -1)) {
        drawBoundaryFenceSegment(ctx, x, 0, x + 1, 0, z, camera, n, viewport);
      }
      if (y === n - 1 && !isBackEdge(x, n)) {
        drawBoundaryFenceSegment(ctx, x, n, x + 1, n, z, camera, n, viewport);
      }
    }
  }
}

// ============================================================================
// IOS-SAFARI-SAFE OFFSCREEN TERRAIN CACHE
// ============================================================================

function createOffscreenSurface(
  widthPx: number,
  heightPx: number,
): { surface: OffscreenSurface; ctx: Canvas2DContext } | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const surface = new OffscreenCanvas(widthPx, heightPx);
    const ctx = surface.getContext('2d');
    if (ctx) {
      return { surface, ctx };
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return { surface: canvas, ctx };
    }
  }
  return null;
}

/**
 * Overscanned offscreen terrain cache with strict iOS Safari GPU memory cap
 * (<= 2048x2048 px) and zero-rebuild fast blitting during pans and live pinches.
 */
export class TerrainCache {
  private surface: OffscreenSurface | null = null;
  private surfaceCtx: Canvas2DContext | null = null;
  private dirty = true;
  private cachedCam: CameraState | null = null;
  private cachedTerrainHash = -1;
  private cachedViewportW = 0;
  private cachedViewportH = 0;
  private cachedDpr = 0;
  private cachedUnits: 'imperial' | 'metric' = 'imperial';
  private cacheCssW = 0;
  private cacheCssH = 0;

  public invalidate(): void {
    this.dirty = true;
  }

  public dispose(): void {
    if (this.surface) {
      this.surface.width = 0;
      this.surface.height = 0;
    }
    this.surface = null;
    this.surfaceCtx = null;
    this.cachedCam = null;
    this.dirty = true;
  }

  public draw(
    ctx: CanvasRenderingContext2D,
    terrain: ParkTerrain,
    camera: CameraState,
    viewport: ViewportSize,
    dpr: number,
    isZooming: boolean,
    units: 'imperial' | 'metric' = 'imperial',
  ): void {
    if (viewport.width <= 0 || viewport.height <= 0) {
      return;
    }

    const cacheCssW = viewport.width + 2 * CACHE_OVERSCAN_PX;
    const cacheCssH = viewport.height + 2 * CACHE_OVERSCAN_PX;
    const maxDprW = MAX_CACHE_PIXELS / Math.max(1, cacheCssW);
    const maxDprH = MAX_CACHE_PIXELS / Math.max(1, cacheCssH);
    const cacheDpr = Math.max(0.5, Math.min(dpr, 2, maxDprW, maxDprH));
    const terrainHash = computeTerrainHash(terrain);

    let needsRebuild =
      this.dirty ||
      this.surface === null ||
      this.surfaceCtx === null ||
      this.cachedCam === null ||
      camera.rotation !== this.cachedCam.rotation ||
      terrainHash !== this.cachedTerrainHash ||
      camera.showGrid !== this.cachedCam.showGrid ||
      camera.showHeightMarkers !== this.cachedCam.showHeightMarkers ||
      units !== this.cachedUnits ||
      viewport.width !== this.cachedViewportW ||
      viewport.height !== this.cachedViewportH ||
      Math.abs(cacheDpr - this.cachedDpr) > 0.01;

    if (!needsRebuild && this.cachedCam !== null) {
      const zoomDiff = Math.abs(camera.zoom - this.cachedCam.zoom);
      const zoomRel = zoomDiff / Math.max(0.1, this.cachedCam.zoom);
      if ((!isZooming && zoomDiff > 0.001) || zoomRel > 0.28) {
        needsRebuild = true;
      }
    }

    // Coverage check: verify the blitted cache rectangle completely covers [0..width] x [0..height]
    if (!needsRebuild && this.cachedCam !== null) {
      const anchor = worldToScreen(
        this.cachedCam.x,
        this.cachedCam.y,
        0,
        camera,
        terrain.mapSize,
        viewport,
      );
      const scale = camera.zoom / this.cachedCam.zoom;
      const drawW = this.cacheCssW * scale;
      const drawH = this.cacheCssH * scale;
      const drawX = anchor.sx - drawW * 0.5;
      const drawY = anchor.sy - drawH * 0.5;
      if (
        drawX > 0 ||
        drawY > 0 ||
        drawX + drawW < viewport.width ||
        drawY + drawH < viewport.height
      ) {
        needsRebuild = true;
      }
    }

    if (needsRebuild) {
      const pixelW = Math.max(1, Math.round(cacheCssW * cacheDpr));
      const pixelH = Math.max(1, Math.round(cacheCssH * cacheDpr));

      if (!this.surface || !this.surfaceCtx) {
        const created = createOffscreenSurface(pixelW, pixelH);
        if (!created) {
          // Headless fallback without OffscreenCanvas or document
          renderTerrainDirect(ctx, terrain, camera, viewport, units);
          return;
        }
        this.surface = created.surface;
        this.surfaceCtx = created.ctx;
      } else if (
        this.surface.width !== pixelW ||
        this.surface.height !== pixelH
      ) {
        this.surface.width = pixelW;
        this.surface.height = pixelH;
      }

      const cctx = this.surfaceCtx;
      cctx.setTransform(1, 0, 0, 1, 0, 0);
      cctx.clearRect(0, 0, pixelW, pixelH);
      cctx.setTransform(pixelW / cacheCssW, 0, 0, pixelH / cacheCssH, 0, 0);

      const cacheViewport: ViewportSize = { width: cacheCssW, height: cacheCssH };
      renderTerrainDirect(cctx, terrain, camera, cacheViewport, units);

      this.cachedCam = { ...camera };
      this.cachedTerrainHash = terrainHash;
      this.cachedViewportW = viewport.width;
      this.cachedViewportH = viewport.height;
      this.cachedDpr = cacheDpr;
      this.cachedUnits = units;
      this.cacheCssW = cacheCssW;
      this.cacheCssH = cacheCssH;
      this.dirty = false;
    }

    if (!this.surface || !this.cachedCam) {
      renderTerrainDirect(ctx, terrain, camera, viewport, units);
      return;
    }

    const anchor = worldToScreen(
      this.cachedCam.x,
      this.cachedCam.y,
      0,
      camera,
      terrain.mapSize,
      viewport,
    );
    const scale = camera.zoom / this.cachedCam.zoom;
    const drawW = this.cacheCssW * scale;
    const drawH = this.cacheCssH * scale;
    const drawX = anchor.sx - drawW * 0.5;
    const drawY = anchor.sy - drawH * 0.5;

    ctx.drawImage(this.surface, drawX, drawY, drawW, drawH);
  }
}
