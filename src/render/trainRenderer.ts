import { getCoasterConfig } from '@engine/coasters';
import type {
  CameraState,
  CarPose,
  CoasterRuntime,
  CrashParticle,
  TrainState,
} from '@engine/types';
import {
  computeCarRenderWorldPos,
  computeCarSortKey,
  computeParticleSortKey,
} from './depthSort';
import { rotateWorldToCamera, worldToScreen } from './projection';
import type { ScreenPoint, ViewportSize } from './projection';
import {
  computeRightVector,
  offsetFrameToWorld,
  shadeHex,
} from './trackRenderer';
import type { RenderDrawItem } from './trackRenderer';

// ============================================================================
// TYPES & CONSTANTS
// ============================================================================

export interface TrainStatusBadge {
  sx: number;
  sy: number;
  text: 'STALLED!' | 'CRASHED!';
  severity: 'warning' | 'danger';
  pulse: number;
}

const RIDER_COLORS = [
  '#f43f5e',
  '#38bdf8',
  '#facc15',
  '#4ade80',
  '#c084fc',
  '#fb923c',
] as const;

interface CarBasis {
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
}

// ============================================================================
// 3D CAR BASIS & CRASH TUMBLE HELPERS
// ============================================================================

function buildCarBasis(
  car: CarPose,
  isCrashed: boolean,
  seed: number,
): CarBasis {
  let tx = car.tx;
  let ty = car.ty;
  let tz = car.tz;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;

  let ux = car.ux;
  let uy = car.uy;
  let uz = car.uz;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;

  let { rx, ry, rz } = computeRightVector(tx, ty, tz, ux, uy, uz);

  // Re-orthogonalize U = T x R (left-handed: U x T = R => T x R = -U? Wait: check!)
  // For T=(1,0,0), R=(0,1,0), U=(0,0,1): T x R = (0,0,1) = +U!
  ux = ty * rz - tz * ry;
  uy = tz * rx - tx * rz;
  uz = tx * ry - ty * rx;
  const u2 = Math.hypot(ux, uy, uz) || 1;
  ux /= u2;
  uy /= u2;
  uz /= u2;

  if (isCrashed) {
    // Deterministic tumble rotation around T (roll) and R (pitch) for scattered wreckage
    const rollAng = ((seed % 11) - 5) * 0.24;
    const pitchAng = (((seed * 7) % 9) - 4) * 0.16;

    const cr = Math.cos(rollAng);
    const sr = Math.sin(rollAng);
    const rx1 = rx * cr + ux * sr;
    const ry1 = ry * cr + uy * sr;
    const rz1 = rz * cr + uz * sr;
    const ux1 = -rx * sr + ux * cr;
    const uy1 = -ry * sr + uy * cr;
    const uz1 = -rz * sr + uz * cr;

    const cp = Math.cos(pitchAng);
    const sp = Math.sin(pitchAng);
    const tx2 = tx * cp + ux1 * sp;
    const ty2 = ty * cp + uy1 * sp;
    const tz2 = tz * cp + uz1 * sp;
    const ux2 = -tx * sp + ux1 * cp;
    const uy2 = -ty * sp + uy1 * cp;
    const uz2 = -tz * sp + uz1 * cp;

    tx = tx2;
    ty = ty2;
    tz = tz2;
    rx = rx1;
    ry = ry1;
    rz = rz1;
    ux = ux2;
    uy = uy2;
    uz = uz2;
  }

  return { tx, ty, tz, rx, ry, rz, ux, uy, uz };
}

function fillQuad(
  ctx: CanvasRenderingContext2D,
  pts: readonly [ScreenPoint, ScreenPoint, ScreenPoint, ScreenPoint],
  fill: string,
  stroke?: string,
  strokeW = 1,
): void {
  ctx.beginPath();
  ctx.moveTo(pts[0].sx, pts[0].sy);
  ctx.lineTo(pts[1].sx, pts[1].sy);
  ctx.lineTo(pts[2].sx, pts[2].sy);
  ctx.lineTo(pts[3].sx, pts[3].sy);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(0.7, strokeW);
    ctx.stroke();
  }
}

function drawSortedBox(
  ctx: CanvasRenderingContext2D,
  car: CarPose,
  basis: CarBasis,
  dfMin: number,
  dfMax: number,
  drMin: number,
  drMax: number,
  duMin: number,
  duMax: number,
  baseColor: string,
  outlineColor: string,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
): void {
  const cx = mapSize * 0.5;
  const cy = mapSize * 0.5;
  const zoom = camera.zoom;

  const worldCorner = (df: number, dr: number, du: number) =>
    offsetFrameToWorld(
      car.x,
      car.y,
      car.z,
      basis.tx,
      basis.ty,
      basis.tz,
      basis.rx,
      basis.ry,
      basis.rz,
      basis.ux,
      basis.uy,
      basis.uz,
      df,
      dr,
      du,
    );

  // 8 corners: 0..3 bottom (duMin), 4..7 top (duMax)
  const wPts = [
    worldCorner(dfMin, drMin, duMin), // 0: rear-left-bot
    worldCorner(dfMax, drMin, duMin), // 1: front-left-bot
    worldCorner(dfMax, drMax, duMin), // 2: front-right-bot
    worldCorner(dfMin, drMax, duMin), // 3: rear-right-bot
    worldCorner(dfMin, drMin, duMax), // 4: rear-left-top
    worldCorner(dfMax, drMin, duMax), // 5: front-left-top
    worldCorner(dfMax, drMax, duMax), // 6: front-right-top
    worldCorner(dfMin, drMax, duMax), // 7: rear-right-top
  ];

  const sPts = wPts.map((w) =>
    worldToScreen(w.wx, w.wy, w.wz, camera, mapSize, viewport),
  );

  const faces: Array<{
    idx: readonly [number, number, number, number];
    color: string;
    depth: number;
    z: number;
  }> = [
    { idx: [0, 1, 2, 3], color: shadeHex(baseColor, 0.62), depth: 0, z: 0 }, // bottom
    { idx: [4, 5, 6, 7], color: shadeHex(baseColor, 1.18), depth: 0, z: 0 }, // top
    { idx: [0, 1, 5, 4], color: shadeHex(baseColor, 0.88), depth: 0, z: 0 }, // left
    { idx: [2, 3, 7, 6], color: shadeHex(baseColor, 0.78), depth: 0, z: 0 }, // right
    { idx: [1, 2, 6, 5], color: shadeHex(baseColor, 1.05), depth: 0, z: 0 }, // front
    { idx: [0, 3, 7, 4], color: shadeHex(baseColor, 0.72), depth: 0, z: 0 }, // rear
  ];

  for (let i = 0; i < faces.length; i++) {
    const f = faces[i]!;
    const a = wPts[f.idx[0]]!;
    const b = wPts[f.idx[1]]!;
    const c = wPts[f.idx[2]]!;
    const d = wPts[f.idx[3]]!;
    const mx = (a.wx + b.wx + c.wx + d.wx) * 0.25;
    const my = (a.wy + b.wy + c.wy + d.wy) * 0.25;
    const mz = (a.wz + b.wz + c.wz + d.wz) * 0.25;
    const rot = rotateWorldToCamera(mx, my, cx, cy, camera.rotation);
    f.depth = rot.rx + rot.ry;
    f.z = mz;
  }

  // Draw all 6 faces back-to-front so every pitch/roll/inversion angle is rock solid
  faces.sort((a, b) => a.depth - b.depth || a.z - b.z);
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i]!;
    fillQuad(
      ctx,
      [sPts[f.idx[0]]!, sPts[f.idx[1]]!, sPts[f.idx[2]]!, sPts[f.idx[3]]!],
      f.color,
      outlineColor,
      0.85 * zoom,
    );
  }
}

// ============================================================================
// ARTICULATED CAR RENDERERS (SIT-DOWN + INVERTED UNDER-RAIL)
// ============================================================================

function drawSitDownCar(
  ctx: CanvasRenderingContext2D,
  coaster: CoasterRuntime,
  train: TrainState,
  car: CarPose,
  carIdx: number,
  prevCar: CarPose | null,
  ridersInCar: number,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
): void {
  const isCrashed = Boolean(car.crashed) || train.status === 'crashed';
  const seed = train.id * 31 + carIdx * 17;
  const basis = buildCarBasis(car, isCrashed, seed);
  const zoom = camera.zoom;

  const proj = (df: number, dr: number, du: number): ScreenPoint => {
    const w = offsetFrameToWorld(
      car.x,
      car.y,
      car.z,
      basis.tx,
      basis.ty,
      basis.tz,
      basis.rx,
      basis.ry,
      basis.rz,
      basis.ux,
      basis.uy,
      basis.uz,
      df,
      dr,
      du,
    );
    return worldToScreen(w.wx, w.wy, w.wz, camera, mapSize, viewport);
  };

  // Coupler bar to previous car
  if (prevCar && !isCrashed && !prevCar.crashed) {
    const prevBasis = buildCarBasis(prevCar, false, 0);
    const currFront = proj(1.02, 0, 0.25);
    const prevRearW = offsetFrameToWorld(
      prevCar.x,
      prevCar.y,
      prevCar.z,
      prevBasis.tx,
      prevBasis.ty,
      prevBasis.tz,
      prevBasis.rx,
      prevBasis.ry,
      prevBasis.rz,
      prevBasis.ux,
      prevBasis.uy,
      prevBasis.uz,
      -1.02,
      0,
      0.25,
    );
    const prevRear = worldToScreen(
      prevRearW.wx,
      prevRearW.wy,
      prevRearW.wz,
      camera,
      mapSize,
      viewport,
    );
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = Math.max(1.2, 2.2 * zoom);
    ctx.beginPath();
    ctx.moveTo(currFront.sx, currFront.sy);
    ctx.lineTo(prevRear.sx, prevRear.sy);
    ctx.stroke();
  }

  const hullColor = isCrashed
    ? shadeHex(coaster.colors.train, 0.48)
    : coaster.colors.train;
  const outlineColor = isCrashed ? '#111827' : shadeHex(coaster.colors.train, 0.45);

  // Main 3D hull box
  drawSortedBox(
    ctx,
    car,
    basis,
    -1.02,
    1.02,
    -0.6,
    0.6,
    0.08,
    0.78,
    hullColor,
    outlineColor,
    camera,
    mapSize,
    viewport,
  );

  // Lead car aerodynamic wedge/bullet nose + racing stripe + dual headlights
  if (carIdx === 0) {
    const nL = proj(1.02, -0.56, 0.56);
    const nR = proj(1.02, 0.56, 0.56);
    const tipR = proj(1.34, 0.24, 0.26);
    const tipL = proj(1.34, -0.24, 0.26);
    fillQuad(
      ctx,
      [nL, nR, tipR, tipL],
      shadeHex(hullColor, 1.15),
      outlineColor,
      0.85 * zoom,
    );

    if (!isCrashed) {
      // Racing stripe
      const s0 = proj(0.8, 0, 0.78);
      const s1 = proj(1.3, 0, 0.3);
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = Math.max(1, 1.8 * zoom);
      ctx.beginPath();
      ctx.moveTo(s0.sx, s0.sy);
      ctx.lineTo(s1.sx, s1.sy);
      ctx.stroke();

      // Dual headlights
      const hlL = proj(1.28, -0.24, 0.34);
      const hlR = proj(1.28, 0.24, 0.34);
      ctx.fillStyle = '#fef9c3';
      const hr = Math.max(1.1, 1.6 * zoom);
      ctx.beginPath();
      ctx.arc(hlL.sx, hlL.sy, hr, 0, Math.PI * 2);
      ctx.arc(hlR.sx, hlR.sy, hr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Crashed scorch cracks (omit riders & intact restraints)
  if (isCrashed) {
    const c0 = proj(-0.5, -0.4, 0.8);
    const c1 = proj(0.05, 0.12, 0.82);
    const c2 = proj(0.55, -0.25, 0.8);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = Math.max(1, 1.6 * zoom);
    ctx.beginPath();
    ctx.moveTo(c0.sx, c0.sy);
    ctx.lineTo(c1.sx, c1.sy);
    ctx.lineTo(c2.sx, c2.sy);
    ctx.stroke();
    return;
  }

  // Seated passengers (2x2)
  const seatPositions: ReadonlyArray<[number, number]> = [
    [0.38, -0.26],
    [0.38, 0.26],
    [-0.32, -0.26],
    [-0.32, 0.26],
  ];
  const rCount = Math.min(4, Math.max(0, ridersInCar));
  for (let rIdx = 0; rIdx < rCount; rIdx++) {
    const [sf, sr] = seatPositions[rIdx]!;
    const shirtColor = RIDER_COLORS[(train.id * 5 + carIdx * 3 + rIdx) % RIDER_COLORS.length]!;
    const torso = proj(sf, sr, 0.82);
    const head = proj(sf, sr, 1.12);

    ctx.fillStyle = shirtColor;
    ctx.beginPath();
    ctx.ellipse(
      torso.sx,
      torso.sy,
      Math.max(1.5, 2.5 * zoom),
      Math.max(1.8, 2.9 * zoom),
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(head.sx, head.sy, Math.max(1.4, 2.2 * zoom), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = Math.max(0.5, 0.7 * zoom);
    ctx.stroke();
  }

  // Coaster-specific restraints
  if (coaster.type === 'corkscrew') {
    // Arrow twin U-shaped OTSR shoulder harnesses
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = Math.max(1, 1.5 * zoom);
    for (let sIdx = 0; sIdx < seatPositions.length; sIdx++) {
      const [sf, sr] = seatPositions[sIdx]!;
      const pL = proj(sf - 0.14, sr - 0.14, 0.78);
      const pTop = proj(sf - 0.04, sr, 1.16);
      const pR = proj(sf - 0.14, sr + 0.14, 0.78);
      ctx.beginPath();
      ctx.moveTo(pL.sx, pL.sy);
      ctx.lineTo(pTop.sx, pTop.sy);
      ctx.lineTo(pR.sx, pR.sy);
      ctx.stroke();
    }
  } else {
    // Horizontal metallic lap bars for front & rear rows
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = Math.max(1, 1.45 * zoom);
    for (const rowDf of [0.58, -0.1]) {
      const bL = proj(rowDf, -0.48, 0.82);
      const bR = proj(rowDf, 0.48, 0.82);
      ctx.beginPath();
      ctx.moveTo(bL.sx, bL.sy);
      ctx.lineTo(bR.sx, bR.sy);
      ctx.stroke();
    }
  }
}

function drawInvertedCar(
  ctx: CanvasRenderingContext2D,
  coaster: CoasterRuntime,
  train: TrainState,
  car: CarPose,
  carIdx: number,
  prevCar: CarPose | null,
  ridersInCar: number,
  hangOffsetM: number,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
): void {
  const isCrashed = Boolean(car.crashed) || train.status === 'crashed';
  const seed = train.id * 31 + carIdx * 17;
  const basis = buildCarBasis(car, isCrashed, seed);
  const zoom = camera.zoom;
  const hang = isCrashed ? 0 : hangOffsetM; // -1.2m while on track, 0 when detached/crashed

  const projRaw = (df: number, dr: number, duRaw: number): ScreenPoint => {
    const w = offsetFrameToWorld(
      car.x,
      car.y,
      car.z,
      basis.tx,
      basis.ty,
      basis.tz,
      basis.rx,
      basis.ry,
      basis.rz,
      basis.ux,
      basis.uy,
      basis.uz,
      df,
      dr,
      duRaw,
    );
    return worldToScreen(w.wx, w.wy, w.wz, camera, mapSize, viewport);
  };

  // Coupler bar at overhead bogie level
  if (prevCar && !isCrashed && !prevCar.crashed) {
    const prevBasis = buildCarBasis(prevCar, false, 0);
    const currBogie = projRaw(0.65, 0, -0.1);
    const prevBogieW = offsetFrameToWorld(
      prevCar.x,
      prevCar.y,
      prevCar.z,
      prevBasis.tx,
      prevBasis.ty,
      prevBasis.tz,
      prevBasis.rx,
      prevBasis.ry,
      prevBasis.rz,
      prevBasis.ux,
      prevBasis.uy,
      prevBasis.uz,
      -0.65,
      0,
      -0.1,
    );
    const prevBogie = worldToScreen(
      prevBogieW.wx,
      prevBogieW.wy,
      prevBogieW.wz,
      camera,
      mapSize,
      viewport,
    );
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = Math.max(1.2, 2.0 * zoom);
    ctx.beginPath();
    ctx.moveTo(currBogie.sx, currBogie.sy);
    ctx.lineTo(prevBogie.sx, prevBogie.sy);
    ctx.stroke();
  }

  // 1. Overhead Wheel Bogie clamped around the overhead rails (du_raw = 0)
  if (!isCrashed) {
    drawSortedBox(
      ctx,
      car,
      basis,
      -0.45,
      0.45,
      -0.55,
      0.55,
      -0.18,
      0.16,
      '#334155',
      '#0f172a',
      camera,
      mapSize,
      viewport,
    );

    // 2. Curved heavy steel suspension hanger arm descending to the 4-abreast bench
    const armTop = projRaw(0, 0, -0.1);
    const armKnee = projRaw(-0.32, 0, hang * 0.45);
    const armBot = projRaw(-0.18, 0, hang + 0.2);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = Math.max(2, 4.0 * zoom);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(armTop.sx, armTop.sy);
    ctx.quadraticCurveTo(armKnee.sx, armKnee.sy, armBot.sx, armBot.sy);
    ctx.stroke();

    ctx.strokeStyle = shadeHex(coaster.colors.support, 0.9);
    ctx.lineWidth = Math.max(1.2, 2.6 * zoom);
    ctx.beginPath();
    ctx.moveTo(armTop.sx, armTop.sy);
    ctx.quadraticCurveTo(armKnee.sx, armKnee.sy, armBot.sx, armBot.sy);
    ctx.stroke();
  }

  // 3. 4-Abreast Hanging Seat Row (wide open-floor bench centered at du_raw = hang)
  const seatColor = isCrashed
    ? shadeHex(coaster.colors.train, 0.48)
    : coaster.colors.train;
  const seatOutline = isCrashed ? '#111827' : shadeHex(coaster.colors.train, 0.45);
  drawSortedBox(
    ctx,
    car,
    basis,
    -0.62,
    0.35,
    -0.88,
    0.88,
    hang - 0.16,
    hang + 0.38,
    seatColor,
    seatOutline,
    camera,
    mapSize,
    viewport,
  );

  if (isCrashed) {
    return;
  }

  // 4. 4-Abreast Riders with Dangling Legs & Bright OTSR Harnesses
  const seatDrs = [-0.62, -0.21, 0.21, 0.62] as const;
  const rCount = Math.min(4, Math.max(0, ridersInCar));
  for (let rIdx = 0; rIdx < 4; rIdx++) {
    const dr = seatDrs[rIdx]!;

    // Dangling legs + seated rider if occupied
    if (rIdx < rCount) {
      const hipL = projRaw(0.24, dr - 0.06, hang - 0.14);
      const footL = projRaw(0.32, dr - 0.07, hang - 0.54);
      const hipR = projRaw(0.24, dr + 0.06, hang - 0.14);
      const footR = projRaw(0.32, dr + 0.07, hang - 0.54);

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = Math.max(1.1, 1.8 * zoom);
      ctx.beginPath();
      ctx.moveTo(hipL.sx, hipL.sy);
      ctx.lineTo(footL.sx, footL.sy);
      ctx.moveTo(hipR.sx, hipR.sy);
      ctx.lineTo(footR.sx, footR.sy);
      ctx.stroke();

      const shirtColor =
        RIDER_COLORS[(train.id * 5 + carIdx * 4 + rIdx) % RIDER_COLORS.length]!;
      const torso = projRaw(0.08, dr, hang + 0.16);
      const head = projRaw(0.06, dr, hang + 0.48);

      ctx.fillStyle = shirtColor;
      ctx.beginPath();
      ctx.ellipse(
        torso.sx,
        torso.sy,
        Math.max(1.4, 2.2 * zoom),
        Math.max(1.8, 2.6 * zoom),
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(head.sx, head.sy, Math.max(1.3, 2.1 * zoom), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = Math.max(0.5, 0.7 * zoom);
      ctx.stroke();
    }

    // Bright OTSR shoulder harness over each of the 4 seats
    const hL = projRaw(-0.08, dr - 0.12, hang + 0.36);
    const hMid = projRaw(0.16, dr, hang + 0.22);
    const hR = projRaw(-0.08, dr + 0.12, hang + 0.36);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = Math.max(0.95, 1.45 * zoom);
    ctx.beginPath();
    ctx.moveTo(hL.sx, hL.sy);
    ctx.lineTo(hMid.sx, hMid.sy);
    ctx.lineTo(hR.sx, hR.sy);
    ctx.stroke();
  }
}

// ============================================================================
// CRASH PARTICLE RENDERER
// ============================================================================

function drawCrashParticle(
  ctx: CanvasRenderingContext2D,
  p: CrashParticle,
  trainColor: string,
  camera: CameraState,
  mapSize: number,
  viewport: ViewportSize,
): void {
  const pt = worldToScreen(p.x, p.y, p.z, camera, mapSize, viewport);
  const zoom = camera.zoom;
  const life = Math.max(0, Math.min(1, p.ageSec / Math.max(0.05, p.maxAgeSec)));
  const alpha = 1 - life;
  if (alpha <= 0.01) return;

  ctx.save();
  switch (p.kind) {
    case 'fire': {
      const r = Math.max(1.5, p.size * (0.65 + 0.55 * life) * zoom);
      ctx.globalAlpha = Math.min(1, alpha * 1.15);
      ctx.fillStyle =
        life < 0.35 ? '#fef08a' : life < 0.7 ? '#f97316' : '#dc2626';
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
      ctx.fill();

      // Tiny radial spark ticks
      ctx.strokeStyle = '#fef9c3';
      ctx.lineWidth = Math.max(0.8, 1.2 * zoom);
      for (let k = 0; k < 3; k++) {
        const ang = p.id * 1.9 + k * 2.1 + p.ageSec * 4;
        ctx.beginPath();
        ctx.moveTo(pt.sx + Math.cos(ang) * r, pt.sy + Math.sin(ang) * r);
        ctx.lineTo(
          pt.sx + Math.cos(ang) * (r + 3.5 * zoom),
          pt.sy + Math.sin(ang) * (r + 3.5 * zoom),
        );
        ctx.stroke();
      }
      break;
    }
    case 'smoke': {
      const r = Math.max(2, p.size * (0.8 + 1.5 * life) * zoom);
      ctx.globalAlpha = alpha * 0.62;
      ctx.fillStyle = life < 0.5 ? '#374151' : '#6b7280';
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'debris': {
      const w = Math.max(2, p.size * 1.2 * zoom);
      const h = Math.max(1.5, p.size * 0.65 * zoom);
      ctx.globalAlpha = Math.min(1, alpha * 1.1);
      ctx.translate(pt.sx, pt.sy);
      ctx.rotate(p.id + p.ageSec * 7.5);
      ctx.fillStyle = (p.id & 1) === 0 ? trainColor : '#cbd5e1';
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = Math.max(0.6, 0.8 * zoom);
      ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
      break;
    }
  }
  ctx.restore();
}

// ============================================================================
// MAIN TRAIN & PARTICLE COLLECTOR
// ============================================================================

/**
 * Collects Painter-sortable draw items for all trains, articulated cars,
 * Inverted suspended under-rail cars, crash particles, and pulsing
 * STALLED! / CRASHED! badges for one coaster.
 */
export function collectTrainDrawItems(
  coaster: CoasterRuntime,
  camera: CameraState,
  viewport: ViewportSize,
  mapSize: number,
  simTimeSeconds: number,
  wallTimeSec: number,
  outItems: RenderDrawItem[],
  outBadges: TrainStatusBadge[],
): void {
  void simTimeSeconds;
  const config = getCoasterConfig(coaster.type);
  const pad = 80 * camera.zoom;

  // 1. Trains & Cars
  for (let tIdx = 0; tIdx < coaster.trains.length; tIdx++) {
    const train = coaster.trains[tIdx]!;
    const cars = train.cars;
    let remainingRiders = Math.max(0, Math.round(train.riders));

    for (let carIdx = 0; carIdx < cars.length; carIdx++) {
      const car = cars[carIdx]!;
      const ridersInCar = Math.min(4, remainingRiders);
      remainingRiders -= ridersInCar;

      const renderPos = computeCarRenderWorldPos(car, coaster.type);
      const centerScreen = worldToScreen(
        renderPos.x,
        renderPos.y,
        renderPos.z,
        camera,
        mapSize,
        viewport,
      );

      // Viewport frustum cull
      if (
        centerScreen.sx < -pad ||
        centerScreen.sx > viewport.width + pad ||
        centerScreen.sy < -pad ||
        centerScreen.sy > viewport.height + pad
      ) {
        continue;
      }

      const prevCar = carIdx > 0 ? (cars[carIdx - 1] ?? null) : null;
      const sortKey = computeCarSortKey(
        car,
        coaster.type,
        mapSize,
        camera.rotation,
        train.id * 64 + carIdx,
      );

      outItems.push({
        sortKey,
        payload: (ctx) => {
          if (config.suspended) {
            drawInvertedCar(
              ctx,
              coaster,
              train,
              car,
              carIdx,
              prevCar,
              ridersInCar,
              config.hangOffsetM,
              camera,
              mapSize,
              viewport,
            );
          } else {
            drawSitDownCar(
              ctx,
              coaster,
              train,
              car,
              carIdx,
              prevCar,
              ridersInCar,
              camera,
              mapSize,
              viewport,
            );
          }
        },
      });
    }

    // Pulsing STALLED! / CRASHED! train warning badge (uses wallTimeSec so it pulses even when paused)
    if (
      train.status === 'stalled' ||
      train.status === 'crashed' ||
      train.status === 'flying_off'
    ) {
      const anchor =
        cars.length > 0
          ? computeCarRenderWorldPos(cars[0]!, coaster.type)
          : { x: coaster.origin.x + 0.5, y: coaster.origin.y + 0.5, z: coaster.origin.z };
      const pt = worldToScreen(anchor.x, anchor.y, anchor.z, camera, mapSize, viewport);
      const badgeLiftPx = 26 * Math.max(0.85, Math.min(1.4, camera.zoom));
      const pulse = 0.5 + 0.5 * Math.sin(wallTimeSec * 6.5);
      outBadges.push({
        sx: pt.sx,
        sy: pt.sy - badgeLiftPx,
        text: train.status === 'stalled' ? 'STALLED!' : 'CRASHED!',
        severity: train.status === 'stalled' ? 'warning' : 'danger',
        pulse,
      });
    }
  }

  // 2. Crash Particles (fire, smoke, debris)
  const particles = coaster.crashParticles;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i]!;
    const pt = worldToScreen(p.x, p.y, p.z, camera, mapSize, viewport);
    if (
      pt.sx < -pad ||
      pt.sx > viewport.width + pad ||
      pt.sy < -pad ||
      pt.sy > viewport.height + pad
    ) {
      continue;
    }
    outItems.push({
      sortKey: computeParticleSortKey(p, mapSize, camera.rotation),
      payload: (ctx) =>
        drawCrashParticle(ctx, p, coaster.colors.train, camera, mapSize, viewport),
    });
  }
}
