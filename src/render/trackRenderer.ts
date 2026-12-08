import { WORLD_SCALE, getCoasterConfig } from '@engine/coasters';
import type {
  CameraState,
  CoasterRuntime,
  ParkTerrain,
  PlacedTrackPiece,
  TrackSample,
} from '@engine/types';
import {
  RenderLayer,
  computeFineDepth,
  computeStationRoofSortKey,
  computeSupportSortKey,
  computeTileDepth,
  quantizeZ,
  sliceTrackPieceForDepth,
} from './depthSort';
import type { SortableRenderItem, TrackDepthSlice } from './depthSort';
import { worldToScreen } from './projection';
import type { ScreenPoint, ViewportSize } from './projection';
import { getTerrainZ } from './terrainRenderer';

// ============================================================================
// SHARED RENDER TYPES & 3D FRAME HELPERS
// ============================================================================

export type RenderDrawFn = (ctx: CanvasRenderingContext2D) => void;
export type RenderDrawItem = SortableRenderItem<RenderDrawFn>;
export type TrackClearanceMap = Map<
  string,
  Array<{ coasterId: string; pieceIndex: number; zMin: number; zMax: number }>
>;

const HALF_GAUGE_M = 0.55;
const HYPER_HALF_GAUGE_M = 0.6;
const shadeCache = new Map<string, string>();

/**
 * Computes unit right vector R = normalize(U x T) in our left-handed world
 * coordinate system (+X East, +Y South, +Z Up).
 */
export function computeRightVector(
  tx: number,
  ty: number,
  tz: number,
  ux: number,
  uy: number,
  uz: number,
): { rx: number; ry: number; rz: number } {
  const rx = uy * tz - uz * ty;
  const ry = uz * tx - ux * tz;
  const rz = ux * ty - uy * tx;
  const len = Math.hypot(rx, ry, rz);
  if (len < 1e-5) {
    return { rx: 0, ry: 1, rz: 0 };
  }
  return { rx: rx / len, ry: ry / len, rz: rz / len };
}

/**
 * Converts a local SI-meter offset (dfM, drM, duM) relative to an orthonormal
 * frame (T, R, U) into world tile/wz coordinates (dividing XY by 3.0m, Z by 0.75m).
 */
export function offsetFrameToWorld(
  x: number,
  y: number,
  z: number,
  tx: number,
  ty: number,
  tz: number,
  rx: number,
  ry: number,
  rz: number,
  ux: number,
  uy: number,
  uz: number,
  dfM: number,
  drM: number,
  duM: number,
): { wx: number; wy: number; wz: number } {
  return {
    wx: x + (dfM * tx + drM * rx + duM * ux) / WORLD_SCALE.TILE_METERS,
    wy: y + (dfM * ty + drM * ry + duM * uy) / WORLD_SCALE.TILE_METERS,
    wz: z + (dfM * tz + drM * rz + duM * uz) / WORLD_SCALE.WZ_METERS,
  };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** Memoized CSS hex color brightness multiplier (factor < 1 darkens, > 1 brightens). */
export function shadeHex(hex: string, factor: number): string {
  const key = `${hex}|${factor.toFixed(2)}`;
  const cached = shadeCache.get(key);
  if (cached) return cached;

  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length !== 6) {
    return hex;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return hex;
  }

  let nr: number;
  let ng: number;
  let nb: number;
  if (factor >= 1) {
    const t = Math.min(1, factor - 1);
    nr = clampByte(r + (255 - r) * t * 0.65);
    ng = clampByte(g + (255 - g) * t * 0.65);
    nb = clampByte(b + (255 - b) * t * 0.65);
  } else {
    nr = clampByte(r * factor);
    ng = clampByte(g * factor);
    nb = clampByte(b * factor);
  }

  const out = `rgb(${nr},${ng},${nb})`;
  if (shadeCache.size > 512) {
    shadeCache.clear();
  }
  shadeCache.set(key, out);
  return out;
}

/** 4-stop smooth RGB gradient for G-force / speed heat overlay (0=cyan -> 1=crimson). */
export function getGForceHeatColor(heat01: number): string {
  const h = heat01 < 0 ? 0 : heat01 > 1 ? 1 : heat01;
  const stops: ReadonlyArray<[number, number, number]> = [
    [34, 211, 238], // 0.00 #22d3ee cyan
    [34, 197, 94], // 0.33 #22c55e green
    [245, 158, 11], // 0.66 #f59e0b amber
    [239, 68, 68], // 1.00 #ef4444 crimson
  ];
  const scaled = h * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const t = scaled - idx;
  const a = stops[idx]!;
  const b = stops[idx + 1]!;
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

// ============================================================================
// INTERNAL SAMPLE PROJECTION & DRAWING PRIMITIVES
// ============================================================================

interface SampleBasis {
  sample: TrackSample;
  rx: number;
  ry: number;
  rz: number;
}

function basisForSample(s: TrackSample): SampleBasis {
  const r = computeRightVector(s.tx, s.ty, s.tz, s.ux, s.uy, s.uz);
  return { sample: s, rx: r.rx, ry: r.ry, rz: r.rz };
}

function projectSampleOffset(
  b: SampleBasis,
  dfM: number,
  drM: number,
  duM: number,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
): ScreenPoint {
  const s = b.sample;
  const w = offsetFrameToWorld(
    s.x,
    s.y,
    s.z,
    s.tx,
    s.ty,
    s.tz,
    b.rx,
    b.ry,
    b.rz,
    s.ux,
    s.uy,
    s.uz,
    dfM,
    drM,
    duM,
  );
  return worldToScreen(w.wx, w.wy, w.wz, camera, mapSize, viewport);
}

function strokeLine(
  ctx: CanvasRenderingContext2D,
  p0: ScreenPoint,
  p1: ScreenPoint,
  color: string,
  width: number,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.75, width);
  ctx.beginPath();
  ctx.moveTo(p0.sx, p0.sy);
  ctx.lineTo(p1.sx, p1.sy);
  ctx.stroke();
}

function strokeLinePair(
  ctx: CanvasRenderingContext2D,
  a0: ScreenPoint,
  a1: ScreenPoint,
  b0: ScreenPoint,
  b1: ScreenPoint,
  color: string,
  width: number,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.75, width);
  ctx.beginPath();
  ctx.moveTo(a0.sx, a0.sy);
  ctx.lineTo(a1.sx, a1.sy);
  ctx.moveTo(b0.sx, b0.sy);
  ctx.lineTo(b1.sx, b1.sy);
  ctx.stroke();
}

function fillQuad(
  ctx: CanvasRenderingContext2D,
  a: ScreenPoint,
  b: ScreenPoint,
  c: ScreenPoint,
  d: ScreenPoint,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.lineTo(b.sx, b.sy);
  ctx.lineTo(c.sx, c.sy);
  ctx.lineTo(d.sx, d.sy);
  ctx.closePath();
  ctx.fill();
}

function lerpBasis(a: SampleBasis, b: SampleBasis, t: number): SampleBasis {
  const sa = a.sample;
  const sb = b.sample;
  const tx = sa.tx + (sb.tx - sa.tx) * t;
  const ty = sa.ty + (sb.ty - sa.ty) * t;
  const tz = sa.tz + (sb.tz - sa.tz) * t;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  const ux = sa.ux + (sb.ux - sa.ux) * t;
  const uy = sa.uy + (sb.uy - sa.uy) * t;
  const uz = sa.uz + (sb.uz - sa.uz) * t;
  const uLen = Math.hypot(ux, uy, uz) || 1;

  const sample: TrackSample = {
    s: sa.s + (sb.s - sa.s) * t,
    x: sa.x + (sb.x - sa.x) * t,
    y: sa.y + (sb.y - sa.y) * t,
    z: sa.z + (sb.z - sa.z) * t,
    tx: tx / tLen,
    ty: ty / tLen,
    tz: tz / tLen,
    ux: ux / uLen,
    uy: uy / uLen,
    uz: uz / uLen,
    rx: 0,
    ry: 0,
    rz: 0,
    pitchRad: sa.pitchRad + (sb.pitchRad - sa.pitchRad) * t,
    rollRad: sa.rollRad + (sb.rollRad - sa.rollRad) * t,
    curvVert: sa.curvVert + (sb.curvVert - sa.curvVert) * t,
    curvHoriz: sa.curvHoriz + (sb.curvHoriz - sa.curvHoriz) * t,
  };
  return basisForSample(sample);
}

function isPieceInViewport(
  piece: PlacedTrackPiece,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
): boolean {
  const samples = piece.samples;
  const pad = 160 * camera.zoom;
  if (samples.length === 0) return true;

  const isSpecial =
    piece.type === 'loop_l' ||
    piece.type === 'loop_r' ||
    piece.type === 'corkscrew_l' ||
    piece.type === 'corkscrew_r';
  const indices = isSpecial
    ? [
        0,
        Math.floor(samples.length * 0.25),
        Math.floor(samples.length * 0.5),
        Math.floor(samples.length * 0.75),
        samples.length - 1,
      ]
    : [0, Math.floor(samples.length * 0.5), samples.length - 1];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < indices.length; i++) {
    const s = samples[indices[i]!]!;
    const p = worldToScreen(s.x, s.y, s.z, camera, mapSize, viewport);
    if (p.sx < minX) minX = p.sx;
    if (p.sx > maxX) maxX = p.sx;
    if (p.sy < minY) minY = p.sy;
    if (p.sy > maxY) maxY = p.sy;
  }

  return !(
    maxX < -pad ||
    minX > viewport.width + pad ||
    maxY < -pad ||
    minY > viewport.height + pad
  );
}

// ============================================================================
// G-FORCE / SPEED HEAT ESTIMATOR
// ============================================================================

function computeSliceHeat(
  coaster: CoasterRuntime,
  piece: PlacedTrackPiece,
  sample: TrackSample,
  maxTrackZ: number,
): number {
  let v: number;
  if (piece.type === 'station') {
    v = 2.0;
  } else if (piece.chainLift) {
    v = coaster.operatingConfig.liftSpeedMph * WORLD_SCALE.MPH_TO_MS;
  } else {
    const dropMeters = Math.max(0, maxTrackZ - sample.z) * WORLD_SCALE.WZ_METERS;
    const energySpeed = Math.sqrt(Math.max(12, 2 * WORLD_SCALE.GRAVITY_MS2 * dropMeters * 0.8));
    const speedCap = Math.max(20, coaster.telemetry.maxSpeedMs || 45);
    v = Math.min(speedCap, energySpeed);
  }

  const vertG =
    Math.cos(sample.pitchRad) + (v * v * sample.curvVert) / WORLD_SCALE.GRAVITY_MS2;
  const latG = Math.abs(
    ((v * v * sample.curvHoriz) / WORLD_SCALE.GRAVITY_MS2) * Math.cos(sample.rollRad) -
      Math.sin(sample.rollRad),
  );

  const raw = Math.max(
    (vertG - 1.0) / 3.8,
    latG / 2.8,
    Math.max(0, -vertG) / 1.6,
    (v / 42) * 0.45,
  );
  return raw < 0 ? 0 : raw > 1 ? 1 : raw;
}

// ============================================================================
// 5 COASTER TRACK SLICE RENDERERS (REND-05 + REND-06)
// ============================================================================

function drawTrackSlice(
  ctx: CanvasRenderingContext2D,
  coaster: CoasterRuntime,
  slice: TrackDepthSlice,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
  simTimeSeconds: number,
  maxTrackZ: number,
  isBrakeActive: boolean,
  isPieceSelected: boolean,
): void {
  const z = camera.zoom;
  const colors = coaster.colors;
  const piece = slice.piece;
  const config = getCoasterConfig(coaster.type);
  const ba = basisForSample(slice.start);
  const bb = basisForSample(slice.end);
  const segLenM = Math.max(0.2, slice.end.s - slice.start.s);

  const projA = (df: number, dr: number, du: number): ScreenPoint =>
    projectSampleOffset(ba, df, dr, du, camera, mapSize, viewport);
  const projB = (df: number, dr: number, du: number): ScreenPoint =>
    projectSampleOffset(bb, df, dr, du, camera, mapSize, viewport);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Selection highlight halo underneath selected segment (UX-08)
  if (isPieceSelected) {
    const pA = projA(0, 0, 0);
    const pB = projB(0, 0, 0);
    strokeLine(ctx, pA, pB, 'rgba(250, 204, 21, 0.55)', 12 * z);
  }

  // Barrel-roll lighting modulation on corkscrews/loops
  const avgUz = (slice.start.uz + slice.end.uz) * 0.5;
  const lightMod =
    piece.type === 'corkscrew_l' ||
    piece.type === 'corkscrew_r' ||
    piece.type === 'loop_l' ||
    piece.type === 'loop_r'
      ? 0.82 + 0.22 * avgUz
      : 1.0;

  // 1. Style-specific spine, ties & rails
  switch (coaster.type) {
    case 'wooden': {
      // Under-ledger timber stringers
      const strColor = shadeHex(colors.trackSpine, 0.75);
      strokeLinePair(
        ctx,
        projA(0, -0.62, -0.18),
        projB(0, -0.62, -0.18),
        projA(0, 0.62, -0.18),
        projB(0, 0.62, -0.18),
        strColor,
        2.6 * z,
      );

      // Thick wooden cross-ties every ~0.65m (batched shadows then ties)
      const numTies = Math.max(1, Math.round(segLenM / 0.65));
      if (numTies === 1) {
        const bm = lerpBasis(ba, bb, 0.5);
        const tlS = projectSampleOffset(bm, 0, -0.78, -0.1, camera, mapSize, viewport);
        const trS = projectSampleOffset(bm, 0, 0.78, -0.1, camera, mapSize, viewport);
        const tl = projectSampleOffset(bm, 0, -0.78, -0.04, camera, mapSize, viewport);
        const tr = projectSampleOffset(bm, 0, 0.78, -0.04, camera, mapSize, viewport);
        strokeLine(ctx, tlS, trS, shadeHex(colors.trackSpine, 0.55), 2.2 * z);
        strokeLine(ctx, tl, tr, colors.trackPrimary, 2.4 * z);
      } else {
        const tieMidPts: ScreenPoint[] = [];
        ctx.strokeStyle = shadeHex(colors.trackSpine, 0.55);
        ctx.lineWidth = Math.max(0.75, 2.2 * z);
        ctx.beginPath();
        for (let i = 0; i < numTies; i++) {
          const t = (i + 0.5) / numTies;
          const bm = lerpBasis(ba, bb, t);
          const tlS = projectSampleOffset(bm, 0, -0.78, -0.1, camera, mapSize, viewport);
          const trS = projectSampleOffset(bm, 0, 0.78, -0.1, camera, mapSize, viewport);
          ctx.moveTo(tlS.sx, tlS.sy);
          ctx.lineTo(trS.sx, trS.sy);
          tieMidPts.push(
            projectSampleOffset(bm, 0, -0.78, -0.04, camera, mapSize, viewport),
            projectSampleOffset(bm, 0, 0.78, -0.04, camera, mapSize, viewport),
          );
        }
        ctx.stroke();

        ctx.strokeStyle = colors.trackPrimary;
        ctx.lineWidth = Math.max(0.75, 2.4 * z);
        ctx.beginPath();
        for (let i = 0; i < tieMidPts.length; i += 2) {
          const p0 = tieMidPts[i]!;
          const p1 = tieMidPts[i + 1]!;
          ctx.moveTo(p0.sx, p0.sy);
          ctx.lineTo(p1.sx, p1.sy);
        }
        ctx.stroke();
      }

      // Side-friction catwalk trim rails
      const catColor = shadeHex(colors.trackSpine, 1.15);
      strokeLinePair(
        ctx,
        projA(0, -0.76, 0.1),
        projB(0, -0.76, 0.1),
        projA(0, 0.76, 0.1),
        projB(0, 0.76, 0.1),
        catColor,
        1.6 * z,
      );

      // Dual bright steel running strips
      strokeLinePair(
        ctx,
        projA(0, -HALF_GAUGE_M, 0.02),
        projB(0, -HALF_GAUGE_M, 0.02),
        projA(0, HALF_GAUGE_M, 0.02),
        projB(0, HALF_GAUGE_M, 0.02),
        '#cbd5e1',
        1.6 * z,
      );
      break;
    }

    case 'steel_looping': {
      // Extra outer-arch web gussets on Schwarzkopf vertical loops
      if (piece.type === 'loop_l' || piece.type === 'loop_r') {
        const outerA = projA(0, 0, -0.72);
        const outerB = projB(0, 0, -0.72);
        strokeLine(ctx, outerA, outerB, shadeHex(colors.trackSpine, 0.85 * lightMod), 2.4 * z);
        const bm = lerpBasis(ba, bb, 0.5);
        strokeLine(
          ctx,
          projectSampleOffset(bm, 0, 0, -0.35, camera, mapSize, viewport),
          projectSampleOffset(bm, 0, 0, -0.72, camera, mapSize, viewport),
          shadeHex(colors.trackSpine, 0.72),
          1.6 * z,
        );
      }

      // Thick Schwarzkopf box spine underneath + sunlit top bevel
      const spA = projA(0, 0, -0.35);
      const spB = projB(0, 0, -0.35);
      strokeLine(ctx, spA, spB, shadeHex(colors.trackSpine, lightMod), 4.2 * z);
      strokeLine(
        ctx,
        projA(0, 0, -0.26),
        projB(0, 0, -0.26),
        shadeHex(colors.trackSpine, 1.25 * lightMod),
        1.2 * z,
      );

      // Curved box cross-ties connecting spine to rails (batched)
      const numTies = Math.max(1, Math.round(segLenM / 1.0));
      const tieColor = shadeHex(colors.trackPrimary, lightMod);
      ctx.strokeStyle = tieColor;
      ctx.lineWidth = Math.max(1, 1.7 * z);
      ctx.beginPath();
      for (let i = 0; i < numTies; i++) {
        const bm = lerpBasis(ba, bb, (i + 0.5) / numTies);
        const pL = projectSampleOffset(bm, 0, -HALF_GAUGE_M, 0, camera, mapSize, viewport);
        const pMid = projectSampleOffset(bm, 0, 0, -0.35, camera, mapSize, viewport);
        const pR = projectSampleOffset(bm, 0, HALF_GAUGE_M, 0, camera, mapSize, viewport);
        ctx.moveTo(pL.sx, pL.sy);
        ctx.lineTo(pMid.sx, pMid.sy);
        ctx.lineTo(pR.sx, pR.sy);
      }
      ctx.stroke();

      // Dual bold tubular running rails + specular highlight
      const railColor = shadeHex(colors.trackPrimary, lightMod);
      const lA = projA(0, -HALF_GAUGE_M, 0);
      const lB = projB(0, -HALF_GAUGE_M, 0);
      const rA = projA(0, HALF_GAUGE_M, 0);
      const rB = projB(0, HALF_GAUGE_M, 0);
      strokeLinePair(ctx, lA, lB, rA, rB, railColor, 2.3 * z);
      strokeLinePair(
        ctx,
        projA(0, -HALF_GAUGE_M, 0.06),
        projB(0, -HALF_GAUGE_M, 0.06),
        projA(0, HALF_GAUGE_M, 0.06),
        projB(0, HALF_GAUGE_M, 0.06),
        'rgba(255,255,255,0.25)',
        0.9 * z,
      );
      break;
    }

    case 'corkscrew': {
      // Round central Arrow tubular spine + specular strip
      strokeLine(ctx, projA(0, 0, -0.46), projB(0, 0, -0.46), shadeHex(colors.trackSpine, lightMod), 3.2 * z);
      strokeLine(
        ctx,
        projA(0, 0, -0.4),
        projB(0, 0, -0.4),
        'rgba(255, 255, 255, 0.22)',
        0.95 * z,
      );

      // Iconic Arrow triangular V-ties + horizontal top chord (batched)
      const numTies = Math.max(1, Math.round(segLenM / 0.9));
      const tieColor = shadeHex(colors.trackPrimary, lightMod);
      ctx.strokeStyle = tieColor;
      ctx.lineWidth = Math.max(0.9, 1.4 * z);
      ctx.beginPath();
      for (let i = 0; i < numTies; i++) {
        const bm = lerpBasis(ba, bb, (i + 0.5) / numTies);
        const pL = projectSampleOffset(bm, 0, -HALF_GAUGE_M, 0, camera, mapSize, viewport);
        const pBot = projectSampleOffset(bm, 0, 0, -0.46, camera, mapSize, viewport);
        const pR = projectSampleOffset(bm, 0, HALF_GAUGE_M, 0, camera, mapSize, viewport);
        ctx.moveTo(pL.sx, pL.sy);
        ctx.lineTo(pBot.sx, pBot.sy);
        ctx.lineTo(pR.sx, pR.sy);
        ctx.lineTo(pL.sx, pL.sy);
      }
      ctx.stroke();

      // Dual tubular running rails
      const railColor = shadeHex(colors.trackPrimary, lightMod);
      strokeLinePair(
        ctx,
        projA(0, -HALF_GAUGE_M, 0),
        projB(0, -HALF_GAUGE_M, 0),
        projA(0, HALF_GAUGE_M, 0),
        projB(0, HALF_GAUGE_M, 0),
        railColor,
        2.1 * z,
      );
      break;
    }

    case 'hyper_giga': {
      // Deep triangular Intamin/B&M box-girder spine (filled quad + diagonal truss web)
      const loA = projA(0, 0, -0.42);
      const loB = projB(0, 0, -0.42);
      const ulA = projA(0, -0.24, -0.16);
      const ulB = projB(0, -0.24, -0.16);
      const urA = projA(0, 0.24, -0.16);
      const urB = projB(0, 0.24, -0.16);
      fillQuad(ctx, ulA, ulB, loB, loA, shadeHex(colors.trackSpine, 0.85));
      fillQuad(ctx, urA, urB, loB, loA, colors.trackSpine);
      strokeLine(ctx, loA, loB, shadeHex(colors.trackSpine, 0.65), 1.8 * z);
      strokeLinePair(ctx, ulA, urB, urA, ulB, shadeHex(colors.trackSpine, 1.25), 0.9 * z);

      // Wide flanged ties every ~1.1m (batched)
      const numTies = Math.max(1, Math.round(segLenM / 1.1));
      ctx.strokeStyle = shadeHex(colors.trackSpine, 1.15);
      ctx.lineWidth = Math.max(0.75, 2.1 * z);
      ctx.beginPath();
      for (let i = 0; i < numTies; i++) {
        const bm = lerpBasis(ba, bb, (i + 0.5) / numTies);
        const pL = projectSampleOffset(bm, 0, -HYPER_HALF_GAUGE_M, 0, camera, mapSize, viewport);
        const pR = projectSampleOffset(bm, 0, HYPER_HALF_GAUGE_M, 0, camera, mapSize, viewport);
        ctx.moveTo(pL.sx, pL.sy);
        ctx.lineTo(pR.sx, pR.sy);
      }
      ctx.stroke();

      // Heavy sleek twin rails
      strokeLinePair(
        ctx,
        projA(0, -HYPER_HALF_GAUGE_M, 0),
        projB(0, -HYPER_HALF_GAUGE_M, 0),
        projA(0, HYPER_HALF_GAUGE_M, 0),
        projB(0, HYPER_HALF_GAUGE_M, 0),
        colors.trackPrimary,
        2.5 * z,
      );
      break;
    }

    case 'inverted': {
      // Twin lower running rails (at du = 0)
      const railColor = shadeHex(colors.trackPrimary, lightMod);
      strokeLinePair(
        ctx,
        projA(0, -HALF_GAUGE_M, 0),
        projB(0, -HALF_GAUGE_M, 0),
        projA(0, HALF_GAUGE_M, 0),
        projB(0, HALF_GAUGE_M, 0),
        railColor,
        2.2 * z,
      );

      // C-shaped overhead ties gripping rails from above (batched)
      const numTies = Math.max(1, Math.round(segLenM / 0.85));
      ctx.strokeStyle = railColor;
      ctx.lineWidth = Math.max(1, 1.8 * z);
      ctx.beginPath();
      for (let i = 0; i < numTies; i++) {
        const bm = lerpBasis(ba, bb, (i + 0.5) / numTies);
        const p0 = projectSampleOffset(bm, 0, -HALF_GAUGE_M, 0, camera, mapSize, viewport);
        const p1 = projectSampleOffset(bm, 0, -0.64, 0.34, camera, mapSize, viewport);
        const p2 = projectSampleOffset(bm, 0, 0, 0.58, camera, mapSize, viewport);
        const p3 = projectSampleOffset(bm, 0, 0.64, 0.34, camera, mapSize, viewport);
        const p4 = projectSampleOffset(bm, 0, HALF_GAUGE_M, 0, camera, mapSize, viewport);
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.lineTo(p3.sx, p3.sy);
        ctx.lineTo(p4.sx, p4.sy);
      }
      ctx.stroke();

      // Massive overhead B&M box spine ABOVE the rails (du = +0.58m)
      strokeLine(
        ctx,
        projA(0, 0, 0.5),
        projB(0, 0, 0.5),
        shadeHex(colors.trackSpine, 0.7 * lightMod),
        4.6 * z,
      );
      strokeLine(
        ctx,
        projA(0, 0, 0.58),
        projB(0, 0, 0.58),
        shadeHex(colors.trackSpine, lightMod),
        4.2 * z,
      );
      strokeLine(
        ctx,
        projA(0, 0, 0.66),
        projB(0, 0, 0.66),
        shadeHex(colors.trackSpine, 1.25 * lightMod),
        1.3 * z,
      );
      break;
    }
  }

  // 2. Chain lift / Cable lift visuals (REND-06)
  if (piece.chainLift) {
    const duLift = config.suspended ? 0.28 : 0.04;
    const troughA = projA(0, 0, duLift);
    const troughB = projB(0, 0, duLift);
    strokeLine(ctx, troughA, troughB, '#1e293b', 2.2 * z);

    const isMoving = coaster.status === 'testing' || coaster.status === 'open';
    const isCable = coaster.operatingConfig.useCableLift && config.hasCableLift;
    const liftMph = isCable ? 14 : coaster.operatingConfig.liftSpeedMph;
    const speedMs = liftMph * WORLD_SCALE.MPH_TO_MS;
    const toothSpacingM = isCable ? 1.4 : 0.45;
    const phaseM = isMoving ? (simTimeSeconds * speedMs) % toothSpacingM : 0;

    if (isCable) {
      // Taut silver-cyan cable + moving catch-car bar
      strokeLine(ctx, troughA, troughB, '#38bdf8', 1.3 * z);
      for (
        let sOff = (phaseM - (slice.start.s % toothSpacingM) + toothSpacingM) % toothSpacingM;
        sOff <= segLenM;
        sOff += toothSpacingM
      ) {
        const bm = lerpBasis(ba, bb, sOff / segLenM);
        const cL = projectSampleOffset(bm, 0, -0.22, duLift + 0.05, camera, mapSize, viewport);
        const cR = projectSampleOffset(bm, 0, 0.22, duLift + 0.05, camera, mapSize, viewport);
        strokeLine(ctx, cL, cR, '#e0f2fe', 2.4 * z);
      }
    } else {
      // Classic sawtooth chain lift teeth
      for (
        let sOff = (phaseM - (slice.start.s % toothSpacingM) + toothSpacingM) % toothSpacingM;
        sOff <= segLenM;
        sOff += toothSpacingM
      ) {
        const bm = lerpBasis(ba, bb, sOff / segLenM);
        const tL = projectSampleOffset(bm, -0.06, -0.14, duLift + 0.04, camera, mapSize, viewport);
        const tTip = projectSampleOffset(bm, 0.08, 0, duLift + 0.08, camera, mapSize, viewport);
        const tR = projectSampleOffset(bm, -0.06, 0.14, duLift + 0.04, camera, mapSize, viewport);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = Math.max(0.9, 1.3 * z);
        ctx.beginPath();
        ctx.moveTo(tL.sx, tL.sy);
        ctx.lineTo(tTip.sx, tTip.sy);
        ctx.lineTo(tR.sx, tR.sy);
        ctx.stroke();
      }
    }
  }

  // 3. Trim brakes & Block brakes (REND-06)
  if (piece.type === 'brakes' || piece.type === 'block_brakes') {
    const duFin = config.suspended ? 0.18 : 0.06;
    const isBlock = piece.type === 'block_brakes';
    const finColor = isBlock ? '#dc2626' : '#475569';
    const finHi = isBlock ? '#facc15' : '#94a3b8';

    const fLA = projA(0, -0.28, duFin);
    const fLB = projB(0, -0.28, duFin);
    const fRA = projA(0, 0.28, duFin);
    const fRB = projB(0, 0.28, duFin);

    strokeLine(ctx, fLA, fLB, finColor, 2.5 * z);
    strokeLine(ctx, fRA, fRB, finColor, 2.5 * z);
    strokeLine(ctx, projA(0, -0.28, duFin + 0.05), projB(0, -0.28, duFin + 0.05), finHi, 1.0 * z);
    strokeLine(ctx, projA(0, 0.28, duFin + 0.05), projB(0, 0.28, duFin + 0.05), finHi, 1.0 * z);

    // Active friction brake heat glow
    if (isBrakeActive) {
      strokeLine(ctx, fLA, fLB, 'rgba(249, 115, 22, 0.75)', 5.2 * z);
      strokeLine(ctx, fRA, fRB, 'rgba(249, 115, 22, 0.75)', 5.2 * z);
      strokeLine(ctx, fLA, fLB, '#fed7aa', 1.6 * z);
      strokeLine(ctx, fRA, fRB, '#fed7aa', 1.6 * z);
    }

    // Mini block signal post on first slice of block_brakes
    if (isBlock && slice.sliceIndex === 0) {
      const bm = lerpBasis(ba, bb, 0.5);
      const postBase = projectSampleOffset(bm, 0, 0.95, -0.1, camera, mapSize, viewport);
      const postTop = projectSampleOffset(bm, 0, 0.95, 1.15, camera, mapSize, viewport);
      strokeLine(ctx, postBase, postTop, '#334155', 2.0 * z);
      const zone = coaster.blockZones.find(
        (bz) =>
          piece.index >= bz.startPieceIndex && piece.index <= bz.endPieceIndex,
      );
      const isOccupied = isBrakeActive || (zone?.occupiedByTrainId ?? null) !== null;
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(postTop.sx, postTop.sy, Math.max(2.2, 3.0 * z), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isOccupied ? '#ef4444' : '#22c55e';
      ctx.beginPath();
      ctx.arc(postTop.sx, postTop.sy, Math.max(1.5, 2.0 * z), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4. Optional G-Force / Speed Heat Overlay (REND-09)
  if (camera.showGForceOverlay) {
    const midSample = lerpBasis(ba, bb, 0.5).sample;
    const heat = computeSliceHeat(coaster, piece, midSample, maxTrackZ);
    const heatColor = getGForceHeatColor(heat);
    const gauge = coaster.type === 'hyper_giga' ? HYPER_HALF_GAUGE_M : HALF_GAUGE_M;

    ctx.save();
    ctx.globalAlpha = 0.42;
    strokeLine(ctx, projA(0, 0, 0.08), projB(0, 0, 0.08), heatColor, 5.2 * z);
    ctx.globalAlpha = 0.95;
    strokeLine(ctx, projA(0, -gauge, 0.06), projB(0, -gauge, 0.06), heatColor, 2.4 * z);
    strokeLine(ctx, projA(0, gauge, 0.06), projB(0, gauge, 0.06), heatColor, 2.4 * z);
    ctx.restore();
  }
}

// ============================================================================
// STATION PLATFORM DECK & STRIPED AWNING ROOF (SPLIT ACROSS PAINTER LAYERS)
// ============================================================================

function collectStationItems(
  coaster: CoasterRuntime,
  piece: PlacedTrackPiece,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport: ViewportSize,
  outItems: RenderDrawItem[],
): void {
  const samples = piece.samples;
  if (samples.length < 2) return;
  const mapSize = terrain.mapSize;
  const config = getCoasterConfig(coaster.type);
  const ba = basisForSample(samples[0]!);
  const bb = basisForSample(samples[samples.length - 1]!);
  const midX = (ba.sample.x + bb.sample.x) * 0.5;
  const midY = (ba.sample.y + bb.sample.y) * 0.5;
  const railZ = (ba.sample.z + bb.sample.z) * 0.5;
  const tileX = Math.floor(midX);
  const tileY = Math.floor(midY);
  const groundZ = getTerrainZ(terrain, tileX, tileY);
  const z = camera.zoom;

  const deckDu = config.suspended ? -1.65 : -0.05;
  // For Inverted coasters, platform deck sits below hanging cars (railZ - 1.6)
  // yet above ground supports so hanging cars ride OVER the platform and UNDER the rail/roof!
  const deckSortZ = config.suspended
    ? Math.max(groundZ + 0.05, railZ - 1.9)
    : railZ;

  // 1. Station Platform Deck + Air Gates + Operator Booth
  outItems.push({
    sortKey: {
      tileDepth: computeTileDepth(midX, midY, mapSize, camera.rotation),
      z: quantizeZ(deckSortZ),
      layer: RenderLayer.TRACK_BED,
      fineDepth: computeFineDepth(midX, midY, mapSize, camera.rotation) - 0.02,
      subOrder: piece.index * 1024 - 1,
    },
    payload: (ctx) => {
      const pA = (dr: number, du: number) =>
        projectSampleOffset(ba, 0, dr, du, camera, mapSize, viewport);
      const pB = (dr: number, du: number) =>
        projectSampleOffset(bb, 0, dr, du, camera, mapSize, viewport);

      const deckFill = (piece.index & 1) === 0 ? '#d6c7a9' : '#cbb997';
      const deckBorder = '#64748b';

      // Left and right boarding platforms
      for (const side of [-1, 1] as const) {
        const inner = side * 0.78;
        const outer = side * 1.45;
        const q0 = pA(inner, deckDu);
        const q1 = pA(outer, deckDu);
        const q2 = pB(outer, deckDu);
        const q3 = pB(inner, deckDu);
        fillQuad(ctx, q0, q1, q2, q3, deckFill);
        ctx.strokeStyle = deckBorder;
        ctx.lineWidth = Math.max(0.8, 1.1 * z);
        ctx.stroke();

        // Safety-yellow curb strip along track edge
        strokeLine(ctx, q0, q3, '#facc15', 1.8 * z);
      }

      // Air-gate posts on loading side (dr = +0.85)
      for (const t of [0.22, 0.5, 0.78]) {
        const bm = lerpBasis(ba, bb, t);
        const gBot = projectSampleOffset(bm, 0, 0.85, deckDu, camera, mapSize, viewport);
        const gTop = projectSampleOffset(bm, 0, 0.85, deckDu + 0.85, camera, mapSize, viewport);
        strokeLine(ctx, gBot, gTop, '#475569', 1.8 * z);
      }
      strokeLine(ctx, pA(0.85, deckDu + 0.75), pB(0.85, deckDu + 0.75), '#94a3b8', 1.2 * z);

      // Compact operator booth on station[0]
      if (piece.index === 0) {
        const bm = lerpBasis(ba, bb, 0.5);
        const b0 = projectSampleOffset(bm, -0.35, -1.02, deckDu, camera, mapSize, viewport);
        const b1 = projectSampleOffset(bm, 0.35, -1.02, deckDu, camera, mapSize, viewport);
        const b2 = projectSampleOffset(bm, 0.35, -1.02, deckDu + 1.35, camera, mapSize, viewport);
        const b3 = projectSampleOffset(bm, -0.35, -1.02, deckDu + 1.35, camera, mapSize, viewport);
        fillQuad(ctx, b0, b1, b2, b3, '#334155');
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = Math.max(0.8, 1.0 * z);
        ctx.stroke();

        // Glass window
        const w0 = projectSampleOffset(bm, -0.24, -0.99, deckDu + 0.68, camera, mapSize, viewport);
        const w1 = projectSampleOffset(bm, 0.24, -0.99, deckDu + 0.68, camera, mapSize, viewport);
        const w2 = projectSampleOffset(bm, 0.24, -0.99, deckDu + 1.16, camera, mapSize, viewport);
        const w3 = projectSampleOffset(bm, -0.24, -0.99, deckDu + 1.16, camera, mapSize, viewport);
        fillQuad(ctx, w0, w1, w2, w3, '#93c5fd');

        // Live ride status LED dot
        const led = projectSampleOffset(bm, 0, -0.98, deckDu + 1.48, camera, mapSize, viewport);
        const ledColor =
          coaster.crashed || coaster.status === 'closed'
            ? '#ef4444'
            : coaster.status === 'testing'
              ? '#f59e0b'
              : '#22c55e';
        ctx.fillStyle = ledColor;
        ctx.beginPath();
        ctx.arc(led.sx, led.sy, Math.max(1.8, 2.6 * z), 0, Math.PI * 2);
        ctx.fill();
      }
    },
  });

  // 2. Striped Station Awning Roof (RenderLayer.STATION_ROOF = 3 -> trains glide UNDERNEATH!)
  const roofDu = config.suspended ? 1.35 : 1.95;
  const ridgeDu = roofDu + 0.45;
  outItems.push({
    sortKey: computeStationRoofSortKey(
      tileX,
      tileY,
      railZ,
      mapSize,
      camera.rotation,
      piece.index,
    ),
    payload: (ctx) => {
      // 4 slim canopy support posts
      for (const side of [-1.42, 1.42]) {
        const botA = projectSampleOffset(ba, 0, side, deckDu, camera, mapSize, viewport);
        const topA = projectSampleOffset(ba, 0, side, roofDu, camera, mapSize, viewport);
        const botB = projectSampleOffset(bb, 0, side, deckDu, camera, mapSize, viewport);
        const topB = projectSampleOffset(bb, 0, side, roofDu, camera, mapSize, viewport);
        strokeLine(ctx, botA, topA, '#475569', 1.4 * z);
        strokeLine(ctx, botB, topB, '#475569', 1.4 * z);
      }

      // Pitched striped awning roof (4 alternating stripes per tile)
      const stripes = 4;
      for (let i = 0; i < stripes; i++) {
        const t0 = i / stripes;
        const t1 = (i + 1) / stripes;
        const b0 = lerpBasis(ba, bb, t0);
        const b1 = lerpBasis(ba, bb, t1);
        const stripeColor = (i & 1) === 0 ? coaster.colors.train : '#f8fafc';
        const shadedColor = (i & 1) === 0 ? shadeHex(coaster.colors.train, 0.82) : '#e2e8f0';

        // Left slope
        fillQuad(
          ctx,
          projectSampleOffset(b0, 0, -1.48, roofDu, camera, mapSize, viewport),
          projectSampleOffset(b0, 0, 0, ridgeDu, camera, mapSize, viewport),
          projectSampleOffset(b1, 0, 0, ridgeDu, camera, mapSize, viewport),
          projectSampleOffset(b1, 0, -1.48, roofDu, camera, mapSize, viewport),
          stripeColor,
        );
        // Right slope (slightly shaded)
        fillQuad(
          ctx,
          projectSampleOffset(b0, 0, 0, ridgeDu, camera, mapSize, viewport),
          projectSampleOffset(b0, 0, 1.48, roofDu, camera, mapSize, viewport),
          projectSampleOffset(b1, 0, 1.48, roofDu, camera, mapSize, viewport),
          projectSampleOffset(b1, 0, 0, ridgeDu, camera, mapSize, viewport),
          shadedColor,
        );
      }

      // Crisp dark canopy border outline
      const eL0 = projectSampleOffset(ba, 0, -1.48, roofDu, camera, mapSize, viewport);
      const eL1 = projectSampleOffset(bb, 0, -1.48, roofDu, camera, mapSize, viewport);
      const eR0 = projectSampleOffset(ba, 0, 1.48, roofDu, camera, mapSize, viewport);
      const eR1 = projectSampleOffset(bb, 0, 1.48, roofDu, camera, mapSize, viewport);
      const r0 = projectSampleOffset(ba, 0, 0, ridgeDu, camera, mapSize, viewport);
      const r1 = projectSampleOffset(bb, 0, 0, ridgeDu, camera, mapSize, viewport);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = Math.max(0.9, 1.2 * z);
      ctx.beginPath();
      ctx.moveTo(eL0.sx, eL0.sy);
      ctx.lineTo(eL1.sx, eL1.sy);
      ctx.moveTo(eR0.sx, eR0.sy);
      ctx.lineTo(eR1.sx, eR1.sy);
      ctx.moveTo(r0.sx, r0.sy);
      ctx.lineTo(r1.sx, r1.sy);
      ctx.stroke();
    },
  });
}

// ============================================================================
// AUTOMATIC SUPPORT SCAFFOLDING (REND-07)
// ============================================================================

function hasLowerTrackUnder(
  clearanceMap: TrackClearanceMap | undefined,
  tileKey: string,
  coasterId: string,
  pieceIndex: number,
  groundZ: number,
  trackZ: number,
): boolean {
  if (!clearanceMap) return false;
  const entries = clearanceMap.get(tileKey);
  if (!entries) return false;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (e.coasterId === coasterId && e.pieceIndex === pieceIndex) continue;
    if (e.zMax >= groundZ && e.zMin <= trackZ - 1.0) {
      return true;
    }
  }
  return false;
}

function collectSupportItem(
  coaster: CoasterRuntime,
  piece: PlacedTrackPiece,
  sample: TrackSample,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport: ViewportSize,
  drawnSupportTiles: Set<string>,
  clearanceMap: TrackClearanceMap | undefined,
  outItems: RenderDrawItem[],
): void {
  const mapSize = terrain.mapSize;
  const tx = Math.floor(sample.x);
  const ty = Math.floor(sample.y);
  if (tx < 0 || tx >= mapSize || ty < 0 || ty >= mapSize) return;

  const groundZ = getTerrainZ(terrain, tx, ty);
  if (sample.z <= groundZ + 0.5) return;

  const tileKey = `${tx},${ty}`;
  if (drawnSupportTiles.has(tileKey)) return;
  drawnSupportTiles.add(tileKey);

  // Quick viewport cull on support span
  const topScreen = worldToScreen(sample.x, sample.y, sample.z, camera, mapSize, viewport);
  const botScreen = worldToScreen(sample.x, sample.y, groundZ, camera, mapSize, viewport);
  const pad = 64 * camera.zoom;
  if (
    topScreen.sx < -pad ||
    topScreen.sx > viewport.width + pad ||
    botScreen.sy < -pad ||
    topScreen.sy > viewport.height + pad
  ) {
    return;
  }

  const offsetForClearance = hasLowerTrackUnder(
    clearanceMap,
    tileKey,
    coaster.id,
    piece.index,
    groundZ,
    sample.z,
  );
  const basis = basisForSample(sample);
  const z = camera.zoom;
  const supColor = coaster.colors.support;
  const supDark = shadeHex(supColor, 0.72);
  const supLight = shadeHex(supColor, 1.18);

  // Horizontal right unit vector projected to XY plane for upright columns
  const horizLen = Math.hypot(basis.rx, basis.ry);
  const hRx = horizLen > 1e-4 ? basis.rx / horizLen : 0;
  const hRy = horizLen > 1e-4 ? basis.ry / horizLen : 1;

  const colWorld = (drM: number, wz: number): ScreenPoint =>
    worldToScreen(
      sample.x + (drM * hRx) / WORLD_SCALE.TILE_METERS,
      sample.y + (drM * hRy) / WORLD_SCALE.TILE_METERS,
      wz,
      camera,
      mapSize,
      viewport,
    );

  outItems.push({
    sortKey: computeSupportSortKey(
      tx,
      ty,
      groundZ,
      mapSize,
      camera.rotation,
      piece.index,
    ),
    payload: (ctx) => {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Inverted coaster OR clearance-offset cantilevered boom column
      if (coaster.type === 'inverted' || offsetForClearance) {
        const drOffset = 1.15;
        const boomTopZ = coaster.type === 'inverted' ? sample.z + 0.95 : sample.z - 0.3;
        const baseP = colWorld(drOffset, groundZ);
        const topP = colWorld(drOffset, boomTopZ);
        const kneeP = colWorld(drOffset * 0.55, boomTopZ + (coaster.type === 'inverted' ? 0.25 : 0));
        const spineP =
          coaster.type === 'inverted'
            ? colWorld(0, sample.z + 0.75)
            : colWorld(0, sample.z - 0.35);

        // Footing pad
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.ellipse(baseP.sx, baseP.sy, 4.2 * z, 2.2 * z, 0, 0, Math.PI * 2);
        ctx.fill();

        // Main offset vertical steel column + highlight
        strokeLine(ctx, baseP, topP, supDark, 4.4 * z);
        strokeLine(ctx, baseP, topP, supColor, 3.0 * z);

        // Curved cantilevered boom arm reaching to spine
        ctx.strokeStyle = supDark;
        ctx.lineWidth = Math.max(1.5, 4.0 * z);
        ctx.beginPath();
        ctx.moveTo(topP.sx, topP.sy);
        ctx.quadraticCurveTo(kneeP.sx, kneeP.sy, spineP.sx, spineP.sy);
        ctx.stroke();

        ctx.strokeStyle = supColor;
        ctx.lineWidth = Math.max(1, 2.6 * z);
        ctx.beginPath();
        ctx.moveTo(topP.sx, topP.sy);
        ctx.quadraticCurveTo(kneeP.sx, kneeP.sy, spineP.sx, spineP.sy);
        ctx.stroke();
        return;
      }

      switch (coaster.type) {
        case 'wooden': {
          // Classic timber bent: twin vertical posts + horizontal ledgers + X-diagonals every 2 wz
          const dr = 0.66;
          const topZ = sample.z - 0.25;
          const lBot = colWorld(-dr, groundZ);
          const lTop = colWorld(-dr, topZ);
          const rBot = colWorld(dr, groundZ);
          const rTop = colWorld(dr, topZ);

          // X-bracing bays (batched diagonals + batched horizontal ledgers)
          const ledgerPts: ScreenPoint[] = [];
          ctx.strokeStyle = supDark;
          ctx.lineWidth = Math.max(0.75, 1.15 * z);
          ctx.beginPath();
          for (let bayZ = groundZ; bayZ < topZ - 0.5; bayZ += 2) {
            const nextZ = Math.min(topZ, bayZ + 2);
            const bl = colWorld(-dr, bayZ);
            const br = colWorld(dr, bayZ);
            const tl = colWorld(-dr, nextZ);
            const tr = colWorld(dr, nextZ);
            ctx.moveTo(bl.sx, bl.sy);
            ctx.lineTo(tr.sx, tr.sy);
            ctx.moveTo(br.sx, br.sy);
            ctx.lineTo(tl.sx, tl.sy);
            ledgerPts.push(tl, tr);
          }
          ctx.stroke();

          if (ledgerPts.length > 0) {
            ctx.strokeStyle = supColor;
            ctx.lineWidth = Math.max(0.75, 1.5 * z);
            ctx.beginPath();
            for (let i = 0; i < ledgerPts.length; i += 2) {
              const tl = ledgerPts[i]!;
              const tr = ledgerPts[i + 1]!;
              ctx.moveTo(tl.sx, tl.sy);
              ctx.lineTo(tr.sx, tr.sy);
            }
            ctx.stroke();
          }

          // Twin timber main posts
          strokeLinePair(ctx, lBot, lTop, rBot, rTop, supDark, 2.6 * z);
          strokeLinePair(ctx, lBot, lTop, rBot, rTop, supColor, 1.7 * z);
          break;
        }

        case 'steel_looping': {
          // Cylindrical steel column + collar brace + flanged base pad
          const baseP = colWorld(0, groundZ);
          const topP = colWorld(0, sample.z - 0.4);
          ctx.fillStyle = '#475569';
          ctx.beginPath();
          ctx.ellipse(baseP.sx, baseP.sy, 4.2 * z, 2.1 * z, 0, 0, Math.PI * 2);
          ctx.fill();
          strokeLine(ctx, baseP, topP, supDark, 4.4 * z);
          strokeLine(ctx, baseP, topP, supColor, 3.0 * z);
          strokeLine(
            ctx,
            { sx: baseP.sx - 0.6 * z, sy: baseP.sy },
            { sx: topP.sx - 0.6 * z, sy: topP.sy },
            supLight,
            0.9 * z,
          );
          // Collar saddle
          strokeLine(
            ctx,
            colWorld(-0.4, sample.z - 0.5),
            colWorld(0.4, sample.z - 0.5),
            supDark,
            2.2 * z,
          );
          break;
        }

        case 'corkscrew': {
          // Splayed A-frame twin tubular legs + horizontal tie-bar
          const span = Math.min(1.25, 0.45 + (sample.z - groundZ) * 0.045);
          const topP = colWorld(0, sample.z - 0.5);
          const lFoot = colWorld(-span, groundZ);
          const rFoot = colWorld(span, groundZ);

          // Steel footplates
          ctx.fillStyle = '#475569';
          ctx.beginPath();
          ctx.ellipse(lFoot.sx, lFoot.sy, 2.8 * z, 1.4 * z, 0, 0, Math.PI * 2);
          ctx.ellipse(rFoot.sx, rFoot.sy, 2.8 * z, 1.4 * z, 0, 0, Math.PI * 2);
          ctx.fill();

          strokeLine(ctx, lFoot, topP, supDark, 3.0 * z);
          strokeLine(ctx, rFoot, topP, supDark, 3.0 * z);
          strokeLine(ctx, lFoot, topP, supColor, 1.9 * z);
          strokeLine(ctx, rFoot, topP, supColor, 1.9 * z);

          // Mid horizontal tie-bar
          if (sample.z - groundZ >= 4) {
            const midZ = groundZ + (sample.z - groundZ) * 0.45;
            const midSpan = span * 0.55;
            strokeLine(
              ctx,
              colWorld(-midSpan, midZ),
              colWorld(midSpan, midZ),
              supDark,
              1.6 * z,
            );
          }
          break;
        }

        case 'hyper_giga': {
          // Heavy wide-gauge steel column + concrete pier footer + upper saddle flange
          const baseP = colWorld(0, groundZ);
          const pierTop = colWorld(0, Math.min(sample.z - 0.5, groundZ + 1.2));
          const topP = colWorld(0, sample.z - 0.45);

          // Concrete pier footer
          ctx.fillStyle = '#64748b';
          ctx.beginPath();
          ctx.ellipse(baseP.sx, baseP.sy, 5.5 * z, 2.8 * z, 0, 0, Math.PI * 2);
          ctx.fill();
          strokeLine(ctx, baseP, pierTop, '#94a3b8', 6.4 * z);

          // Massive tubular steel column
          strokeLine(ctx, pierTop, topP, supDark, 5.6 * z);
          strokeLine(ctx, pierTop, topP, supColor, 4.0 * z);
          strokeLine(
            ctx,
            { sx: pierTop.sx - 0.8 * z, sy: pierTop.sy },
            { sx: topP.sx - 0.8 * z, sy: topP.sy },
            supLight,
            1.2 * z,
          );

          // Upper saddle flange
          strokeLine(
            ctx,
            colWorld(-0.55, sample.z - 0.5),
            colWorld(0.55, sample.z - 0.5),
            supDark,
            3.0 * z,
          );
          break;
        }
      }
    },
  });
}

// ============================================================================
// MAIN COASTER TRACK COLLECTOR
// ============================================================================

/**
 * Collects Painter-sortable draw items for all track slices, special pieces
 * (station decks/awnings, animated chain/cable lifts, active brake fins),
 * automatic grounded supports, and optional G-force heat overlay for one coaster.
 */
export function collectTrackDrawItems(
  coaster: CoasterRuntime,
  terrain: ParkTerrain,
  camera: CameraState,
  viewport: ViewportSize,
  simTimeSeconds: number,
  isSelected: boolean,
  selectedPieceIndex: number | null,
  outItems: RenderDrawItem[],
  occupiedClearanceMap?: TrackClearanceMap,
): void {
  const pieces = coaster.pieces;
  if (pieces.length === 0) return;

  const mapSize = terrain.mapSize;

  // 1. Pre-pass: max track height (for heat overlay) & active braking pieces
  let maxTrackZ = 0;
  if (camera.showGForceOverlay) {
    for (let i = 0; i < pieces.length; i++) {
      const samples = pieces[i]!.samples;
      for (let j = 0; j < samples.length; j++) {
        const sz = samples[j]!.z;
        if (sz > maxTrackZ) maxTrackZ = sz;
      }
    }
  }

  const activeBrakePieceIndices = new Set<number>();
  const carCount = Math.max(1, coaster.operatingConfig.numCarsPerTrain);
  const trainLenM = carCount * WORLD_SCALE.CAR_SPACING_M;
  for (let tIdx = 0; tIdx < coaster.trains.length; tIdx++) {
    const train = coaster.trains[tIdx]!;
    if (train.status === 'blocked_hold' || train.accelMs2 < -1.5) {
      const tailS = train.headS - trainLenM;
      for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
        const p = pieces[pIdx]!;
        if (p.type !== 'brakes' && p.type !== 'block_brakes') continue;
        const pEnd = p.startS + p.lengthM;
        if (pEnd >= tailS && p.startS <= train.headS) {
          activeBrakePieceIndices.add(p.index);
        }
      }
    }
  }

  const drawnSupportTiles = new Set<string>();

  // 2. Per-piece slicing, supports & station layering
  for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
    const piece = pieces[pIdx]!;
    if (!isPieceInViewport(piece, camera, mapSize, viewport)) {
      continue;
    }

    const isPieceSelected =
      isSelected && selectedPieceIndex !== null && selectedPieceIndex === piece.index;
    const isBrakeActive = activeBrakePieceIndices.has(piece.index);

    // Track slices (via canonical depthSort slicer)
    const slices = sliceTrackPieceForDepth(
      piece,
      coaster.id,
      coaster.type,
      mapSize,
      camera.rotation,
    );
    for (let sIdx = 0; sIdx < slices.length; sIdx++) {
      const slice = slices[sIdx]!;
      outItems.push({
        sortKey: slice.sortKey,
        payload: (ctx) =>
          drawTrackSlice(
            ctx,
            coaster,
            slice,
            camera,
            mapSize,
            viewport,
            simTimeSeconds,
            maxTrackZ,
            isBrakeActive,
            isPieceSelected,
          ),
      });
    }

    // Station platform deck & overhead striped awning roof
    if (piece.type === 'station') {
      collectStationItems(coaster, piece, terrain, camera, viewport, outItems);
    }

    // Automatic grounded supports (wide spacing on Hyper/Giga straights)
    const samples = piece.samples;
    if (samples.length > 0) {
      const isSimpleStraight =
        piece.type === 'straight' ||
        piece.type === 'brakes' ||
        piece.type === 'block_brakes';
      const skipHyperStride =
        coaster.type === 'hyper_giga' && isSimpleStraight && (piece.index & 1) === 1;

      if (!skipHyperStride) {
        const isMultiTile =
          piece.type.startsWith('turn_') ||
          piece.type.startsWith('helix_') ||
          piece.type.startsWith('s_bend') ||
          piece.type.startsWith('loop_') ||
          piece.type.startsWith('corkscrew_');

        if (piece.type === 'loop_l' || piece.type === 'loop_r') {
          // Support loop entry & exit bases (never pierce through loop center!)
          collectSupportItem(
            coaster,
            piece,
            samples[0]!,
            terrain,
            camera,
            viewport,
            drawnSupportTiles,
            occupiedClearanceMap,
            outItems,
          );
          collectSupportItem(
            coaster,
            piece,
            samples[samples.length - 1]!,
            terrain,
            camera,
            viewport,
            drawnSupportTiles,
            occupiedClearanceMap,
            outItems,
          );
        } else if (isMultiTile) {
          const midIdx = Math.floor(samples.length * 0.5);
          collectSupportItem(
            coaster,
            piece,
            samples[0]!,
            terrain,
            camera,
            viewport,
            drawnSupportTiles,
            occupiedClearanceMap,
            outItems,
          );
          collectSupportItem(
            coaster,
            piece,
            samples[midIdx]!,
            terrain,
            camera,
            viewport,
            drawnSupportTiles,
            occupiedClearanceMap,
            outItems,
          );
        } else {
          const midIdx = Math.floor(samples.length * 0.5);
          collectSupportItem(
            coaster,
            piece,
            samples[midIdx]!,
            terrain,
            camera,
            viewport,
            drawnSupportTiles,
            occupiedClearanceMap,
            outItems,
          );
        }
      }
    }
  }
}
