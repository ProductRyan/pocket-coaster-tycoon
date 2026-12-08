import type {
  BankState,
  CoasterTypeId,
  Heading,
  LocalVoxelOffset,
  SlopeGrade,
  TrackCursor,
  TrackPieceCategory,
  TrackPieceType,
  TrackSample,
  TrackVoxel,
  Vec3,
} from './types';
import {
  ALL_TRACK_PIECE_TYPES,
  TRACK_PIECE_PRICE_MODIFIERS,
  WORLD_SCALE,
  getCoasterConfig,
} from './coasters';

// ============================================================================
// 1. COORDINATE BASIS, ANGLES & CURSOR HELPERS
// ============================================================================

export interface HeadingVector2D {
  readonly x: number;
  readonly y: number;
}

/** Cardinal forward unit vectors in tile space: 0=+X (E), 1=+Y (S), 2=-X (W), 3=-Y (N). */
export const HEADING_FWD: Readonly<Record<Heading, HeadingVector2D>> = Object.freeze({
  0: Object.freeze({ x: 1, y: 0 }),
  1: Object.freeze({ x: 0, y: 1 }),
  2: Object.freeze({ x: -1, y: 0 }),
  3: Object.freeze({ x: 0, y: -1 }),
});

/** Cardinal right unit vectors in tile space (fwd x right = +worldUp). */
export const HEADING_RIGHT: Readonly<Record<Heading, HeadingVector2D>> = Object.freeze({
  0: Object.freeze({ x: 0, y: 1 }),
  1: Object.freeze({ x: -1, y: 0 }),
  2: Object.freeze({ x: 0, y: -1 }),
  3: Object.freeze({ x: 1, y: 0 }),
});

/** Tangent (rise/run in SI meters) for each discrete slope grade. */
export const SLOPE_GRADE_TAN: Readonly<Record<SlopeGrade, number>> = Object.freeze({
  [-2]: -2.0,
  [-1]: -0.5,
  [0]: 0.0,
  [1]: 0.5,
  [2]: 2.0,
});

/** Pitch angle in radians for each discrete slope grade. */
export const SLOPE_ANGLE_RAD: Readonly<Record<SlopeGrade, number>> = Object.freeze({
  [-2]: Math.atan(-2.0),
  [-1]: Math.atan(-0.5),
  [0]: 0.0,
  [1]: Math.atan(0.5),
  [2]: Math.atan(2.0),
});

/** Roll angle in radians for each discrete bank state (+45 deg right, -45 deg left). */
export const BANK_ANGLE_RAD: Readonly<Record<BankState, number>> = Object.freeze({
  [-1]: -Math.PI / 4,
  [0]: 0.0,
  [1]: Math.PI / 4,
});

export function turnRight(heading: Heading): Heading {
  return ((heading + 1) & 3) as Heading;
}

export function turnLeft(heading: Heading): Heading {
  return ((heading + 3) & 3) as Heading;
}

export function rotateHeading(heading: Heading, dh: -1 | 0 | 1): Heading {
  return ((heading + dh + 4) & 3) as Heading;
}

export function cursorsEqual(a: TrackCursor, b: TrackCursor): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.z === b.z &&
    a.heading === b.heading &&
    a.slope === b.slope &&
    a.bank === b.bank
  );
}

/**
 * Continuous 3D entry point of a track piece starting at `cursor`:
 * the midpoint of the entry edge of tile `(cursor.x, cursor.y)` at elevation `cursor.z`.
 */
export function cursorEntryPoint(cursor: TrackCursor): Vec3 {
  const fwd = HEADING_FWD[cursor.heading];
  return {
    x: cursor.x + 0.5 - 0.5 * fwd.x,
    y: cursor.y + 0.5 - 0.5 * fwd.y,
    z: cursor.z,
  };
}

// ============================================================================
// 2. PIECE SPEC TYPES & LOCAL VOXEL BUILDERS
// ============================================================================

export type PieceGeometryKind =
  | 'straight'
  | 'slope_const'
  | 'slope_trans'
  | 'bank_trans'
  | 'turn_flat'
  | 'turn_sloped'
  | 's_bend'
  | 'helix'
  | 'loop'
  | 'corkscrew';

export interface TrackPieceSpec {
  type: TrackPieceType;
  label: string;
  shortLabel: string;
  category: TrackPieceCategory;
  geometryKind: PieceGeometryKind;
  entrySlope: SlopeGrade;
  entryBank: BankState;
  exitSlope: SlopeGrade;
  exitBank: BankState;
  dh: -1 | 0 | 1;
  df: number;
  dr: number;
  dz: number;
  /** Exact arc length in meters (computed from the parametric curve). */
  lengthM: number;
  /** Nominal signed vertical radius (m) for metadata; Infinity if flat/straight. */
  nominalRvM: number;
  /** Nominal signed horizontal radius (m) for metadata; Infinity if straight. */
  nominalRhM: number;
  /** Turn radius size K (2=small, 3=med, 4=large) for turns/helices; 0 otherwise. */
  turnK: 0 | 2 | 3 | 4;
  /** Lateral direction (-1=left, 0=none, +1=right). */
  turnDir: -1 | 0 | 1;
  /** Exact OpenRCT2 integer price modifier from TRACK_PIECE_PRICE_MODIFIERS. */
  priceModifier: number;
  /** Default sample count for pre-tabulated TrackSample[]. */
  defaultSamples: number;
  /** Semantic flags for physics & ratings. */
  isStation: boolean;
  isBrake: boolean;
  isBlockBrake: boolean;
  isDown: boolean;
  isHelix: boolean;
  isTurn: boolean;
  inversions: 0 | 1;
  canChainLift: boolean;
  canCableLift: boolean;
  /** Local occupied tile voxels (df, dr, zMinOff, zMaxOff) prior to Inverted clearanceBelowWz adjustment. */
  localVoxels: readonly LocalVoxelOffset[];
}

function vox(df: number, dr: number, zMinOff: number, zMaxOff: number): LocalVoxelOffset {
  return Object.freeze({ df, dr, zMinOff, zMaxOff });
}

function buildFlatTurnVoxels(turnK: 2 | 3 | 4, dir: -1 | 1): readonly LocalVoxelOffset[] {
  if (turnK === 2) {
    return Object.freeze([vox(0, 0, 0, 3), vox(1, 0, 0, 3), vox(1, dir, 0, 3)]);
  }
  if (turnK === 3) {
    return Object.freeze([
      vox(0, 0, 0, 3),
      vox(1, 0, 0, 3),
      vox(1, dir, 0, 3),
      vox(2, dir, 0, 3),
      vox(2, 2 * dir, 0, 3),
    ]);
  }
  return Object.freeze([
    vox(0, 0, 0, 3),
    vox(1, 0, 0, 3),
    vox(1, dir, 0, 3),
    vox(2, dir, 0, 3),
    vox(2, 2 * dir, 0, 3),
    vox(3, 2 * dir, 0, 3),
    vox(3, 3 * dir, 0, 3),
  ]);
}

function buildSlopedTurnOrHelixVoxels(
  turnK: 2 | 3,
  dir: -1 | 1,
  dz: -4 | -2 | 2 | 4,
): readonly LocalVoxelOffset[] {
  if (turnK === 2 && dz === 2) {
    return Object.freeze([vox(0, 0, 0, 4), vox(1, 0, 0, 5), vox(1, dir, 1, 5)]);
  }
  if (turnK === 2 && dz === -2) {
    return Object.freeze([vox(0, 0, -1, 3), vox(1, 0, -2, 3), vox(1, dir, -2, 2)]);
  }
  if (turnK === 3 && dz === 2) {
    return Object.freeze([
      vox(0, 0, 0, 4),
      vox(1, 0, 0, 4),
      vox(1, dir, 0, 5),
      vox(2, dir, 1, 5),
      vox(2, 2 * dir, 1, 5),
    ]);
  }
  if (turnK === 3 && dz === -2) {
    return Object.freeze([
      vox(0, 0, -1, 3),
      vox(1, 0, -1, 3),
      vox(1, dir, -2, 3),
      vox(2, dir, -2, 2),
      vox(2, 2 * dir, -2, 2),
    ]);
  }
  if (turnK === 3 && dz === 4) {
    return Object.freeze([
      vox(0, 0, 0, 4),
      vox(1, 0, 0, 5),
      vox(1, dir, 1, 6),
      vox(2, dir, 2, 7),
      vox(2, 2 * dir, 3, 7),
    ]);
  }
  // turnK === 3 && dz === -4
  return Object.freeze([
    vox(0, 0, -1, 3),
    vox(1, 0, -2, 3),
    vox(1, dir, -3, 2),
    vox(2, dir, -4, 1),
    vox(2, 2 * dir, -4, 0),
  ]);
}

function buildSBendVoxels(dir: -1 | 1): readonly LocalVoxelOffset[] {
  return Object.freeze([
    vox(0, 0, 0, 3),
    vox(1, 0, 0, 3),
    vox(2, dir, 0, 3),
    vox(3, dir, 0, 3),
  ]);
}

function buildLoopVoxels(dir: -1 | 1): readonly LocalVoxelOffset[] {
  return Object.freeze([
    vox(0, 0, 0, 3),
    vox(1, 0, 0, 15),
    vox(2, 0, 0, 15),
    vox(1, dir, 0, 15),
    vox(2, dir, 0, 15),
    vox(3, dir, 0, 3),
  ]);
}

function buildCorkscrewVoxels(dir: -1 | 1): readonly LocalVoxelOffset[] {
  return Object.freeze([
    vox(0, 0, 0, 3),
    vox(1, 0, 0, 11),
    vox(1, dir, 0, 11),
    vox(2, dir, 0, 11),
    vox(2, 2 * dir, 0, 11),
    vox(3, 2 * dir, 0, 3),
  ]);
}

// ============================================================================
// 3. PARAMETRIC CURVE EVALUATION (C0/C1 CONTINUOUS)
// ============================================================================

const TILE_M = WORLD_SCALE.TILE_METERS;
const WZ_M = WORLD_SCALE.WZ_METERS;
const HALF_PI = Math.PI / 2;
const TWO_PI = Math.PI * 2;
const LOOP_A_M = 5.75; // Gives exact apex curvature 1 / 3.40 m (+0.294 m^-1) with lateral offset
const LOOP_H_HALF_M = 4.5; // 9.0 m = +12 wz apex
const CORKSCREW_C_M = 1.4324; // Guarantees dF >= 3.0 m everywhere (never vertical)

function clamp(v: number, lo: number, hi: number): number {
  if (Number.isNaN(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function buildOrthonormalFrame(
  fx: number,
  fy: number,
  rxLevel: number,
  ryLevel: number,
  pitchRad: number,
  rollRad: number,
): {
  tx: number;
  ty: number;
  tz: number;
  ux: number;
  uy: number;
  uz: number;
  rx: number;
  ry: number;
  rz: number;
} {
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const tx = cp * fx;
  const ty = cp * fy;
  const tz = sp;
  const u0x = -sp * fx;
  const u0y = -sp * fy;
  const u0z = cp;
  const cr = Math.cos(rollRad);
  const sr = Math.sin(rollRad);
  return {
    tx,
    ty,
    tz,
    ux: cr * u0x + sr * rxLevel,
    uy: cr * u0y + sr * ryLevel,
    uz: cr * u0z,
    rx: cr * rxLevel - sr * u0x,
    ry: cr * ryLevel - sr * u0y,
    rz: -sr * u0z,
  };
}

interface RawSpecDef {
  type: TrackPieceType;
  label: string;
  shortLabel: string;
  category: TrackPieceCategory;
  geometryKind: PieceGeometryKind;
  entrySlope: SlopeGrade;
  entryBank: BankState;
  exitSlope: SlopeGrade;
  exitBank: BankState;
  dh: -1 | 0 | 1;
  df: number;
  dr: number;
  dz: number;
  nominalRvM: number;
  nominalRhM: number;
  turnK: 0 | 2 | 3 | 4;
  turnDir: -1 | 0 | 1;
  defaultSamples: number;
  isStation?: boolean;
  isBrake?: boolean;
  isBlockBrake?: boolean;
  isDown?: boolean;
  isHelix?: boolean;
  isTurn?: boolean;
  inversions?: 0 | 1;
  canChainLift?: boolean;
  canCableLift?: boolean;
  localVoxels: readonly LocalVoxelOffset[];
}

function evaluateSpecRaw(
  spec: Pick<
    TrackPieceSpec,
    | 'geometryKind'
    | 'entrySlope'
    | 'entryBank'
    | 'exitSlope'
    | 'exitBank'
    | 'dz'
    | 'turnK'
    | 'turnDir'
  >,
  lengthM: number,
  entryCursor: TrackCursor,
  uRaw: number,
): TrackSample {
  const u = clamp(uRaw, 0, 1);
  const p0 = cursorEntryPoint(entryCursor);
  const fwd = HEADING_FWD[entryCursor.heading];
  const right = HEADING_RIGHT[entryCursor.heading];

  switch (spec.geometryKind) {
    case 'straight': {
      const df = u;
      const frame = buildOrthonormalFrame(fwd.x, fwd.y, right.x, right.y, 0, 0);
      return {
        s: TILE_M * u,
        x: p0.x + df * fwd.x,
        y: p0.y + df * fwd.y,
        z: p0.z,
        ...frame,
        pitchRad: 0,
        rollRad: 0,
        curvVert: 0,
        curvHoriz: 0,
      };
    }

    case 'slope_const': {
      const df = u;
      const z = p0.z + spec.dz * u;
      const pitchRad = Math.atan((spec.dz * WZ_M) / TILE_M);
      const frame = buildOrthonormalFrame(fwd.x, fwd.y, right.x, right.y, pitchRad, 0);
      return {
        s: lengthM * u,
        x: p0.x + df * fwd.x,
        y: p0.y + df * fwd.y,
        z,
        ...frame,
        pitchRad,
        rollRad: 0,
        curvVert: 0,
        curvHoriz: 0,
      };
    }

    case 'slope_trans': {
      const lx = TILE_M;
      const m0 = SLOPE_GRADE_TAN[spec.entrySlope] * lx;
      const m1 = SLOPE_GRADE_TAN[spec.exitSlope] * lx;
      const dzM = spec.dz * WZ_M;
      const u2 = u * u;
      const u3 = u2 * u;

      const zM = (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * dzM + (u3 - u2) * m1;
      const dZdu =
        (3 * u2 - 4 * u + 1) * m0 + (-6 * u2 + 6 * u) * dzM + (3 * u2 - 2 * u) * m1;
      const d2Zdu2 = (6 * u - 4) * m0 + (-12 * u + 6) * dzM + (6 * u - 2) * m1;

      const slopeVal = dZdu / lx;
      const pitchRad = Math.atan(slopeVal);
      const curvVert = (d2Zdu2 / (lx * lx)) / Math.pow(1 + slopeVal * slopeVal, 1.5);
      const frame = buildOrthonormalFrame(fwd.x, fwd.y, right.x, right.y, pitchRad, 0);

      return {
        s: lengthM * u,
        x: p0.x + u * fwd.x,
        y: p0.y + u * fwd.y,
        z: p0.z + zM / WZ_M,
        ...frame,
        pitchRad,
        rollRad: 0,
        curvVert,
        curvHoriz: 0,
      };
    }

    case 'bank_trans': {
      const roll0 = BANK_ANGLE_RAD[spec.entryBank];
      const roll1 = BANK_ANGLE_RAD[spec.exitBank];
      const rollRad = roll0 + (roll1 - roll0) * 0.5 * (1 - Math.cos(Math.PI * u));
      const frame = buildOrthonormalFrame(fwd.x, fwd.y, right.x, right.y, 0, rollRad);
      return {
        s: TILE_M * u,
        x: p0.x + u * fwd.x,
        y: p0.y + u * fwd.y,
        z: p0.z,
        ...frame,
        pitchRad: 0,
        rollRad,
        curvVert: 0,
        curvHoriz: 0,
      };
    }

    case 'turn_flat': {
      const rTiles = spec.turnK - 0.5;
      const rM = rTiles * TILE_M;
      const dir = spec.turnDir;
      const theta = u * HALF_PI;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);

      const df = rTiles * st;
      const dr = dir * rTiles * (1 - ct);
      const fx = ct * fwd.x + dir * st * right.x;
      const fy = ct * fwd.y + dir * st * right.y;
      const rxLevel = -dir * st * fwd.x + ct * right.x;
      const ryLevel = -dir * st * fwd.y + ct * right.y;
      const rollRad = BANK_ANGLE_RAD[spec.entryBank];
      const frame = buildOrthonormalFrame(fx, fy, rxLevel, ryLevel, 0, rollRad);

      return {
        s: lengthM * u,
        x: p0.x + df * fwd.x + dr * right.x,
        y: p0.y + df * fwd.y + dr * right.y,
        z: p0.z,
        ...frame,
        pitchRad: 0,
        rollRad,
        curvVert: 0,
        curvHoriz: dir / rM,
      };
    }

    case 'turn_sloped':
    case 'helix': {
      const rTiles = spec.turnK - 0.5;
      const rM = rTiles * TILE_M;
      const lxy = HALF_PI * rM;
      const dir = spec.turnDir;
      const theta = u * HALF_PI;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);

      const df = rTiles * st;
      const dr = dir * rTiles * (1 - ct);
      const fx = ct * fwd.x + dir * st * right.x;
      const fy = ct * fwd.y + dir * st * right.y;
      const rxLevel = -dir * st * fwd.x + ct * right.x;
      const ryLevel = -dir * st * fwd.y + ct * right.y;

      const m0 = SLOPE_GRADE_TAN[spec.entrySlope] * lxy;
      const m1 = SLOPE_GRADE_TAN[spec.exitSlope] * lxy;
      const dzM = spec.dz * WZ_M;
      const u2 = u * u;
      const u3 = u2 * u;

      const zM = (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * dzM + (u3 - u2) * m1;
      const dZdu =
        (3 * u2 - 4 * u + 1) * m0 + (-6 * u2 + 6 * u) * dzM + (3 * u2 - 2 * u) * m1;
      const d2Zdu2 = (6 * u - 4) * m0 + (-12 * u + 6) * dzM + (6 * u - 2) * m1;

      const slopeVal = dZdu / lxy;
      const pitchRad = Math.atan(slopeVal);
      const cp = Math.cos(pitchRad);
      const curvVert = (d2Zdu2 / (lxy * lxy)) / Math.pow(1 + slopeVal * slopeVal, 1.5);
      const curvHoriz = (dir / rM) * cp * cp;
      const rollRad = BANK_ANGLE_RAD[spec.entryBank];
      const frame = buildOrthonormalFrame(fx, fy, rxLevel, ryLevel, pitchRad, rollRad);

      return {
        s: lengthM * u,
        x: p0.x + df * fwd.x + dr * right.x,
        y: p0.y + df * fwd.y + dr * right.y,
        z: p0.z + zM / WZ_M,
        ...frame,
        pitchRad,
        rollRad,
        curvVert,
        curvHoriz,
      };
    }

    case 's_bend': {
      const lf = 12.0; // 4 tiles in meters
      const dir = spec.turnDir;
      const df = 4.0 * u;
      const dr = dir * 0.5 * (1 - Math.cos(Math.PI * u));
      const drDF = dir * ((1.5 * Math.PI) / lf) * Math.sin(Math.PI * u);
      const d2rDF2 = dir * ((1.5 * Math.PI * Math.PI) / (lf * lf)) * Math.cos(Math.PI * u);
      const yaw = Math.atan(drDF);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);

      const fx = cy * fwd.x + sy * right.x;
      const fy = cy * fwd.y + sy * right.y;
      const rxLevel = -sy * fwd.x + cy * right.x;
      const ryLevel = -sy * fwd.y + cy * right.y;
      const curvHoriz = d2rDF2 / Math.pow(1 + drDF * drDF, 1.5);
      const frame = buildOrthonormalFrame(fx, fy, rxLevel, ryLevel, 0, 0);

      return {
        s: lengthM * u,
        x: p0.x + df * fwd.x + dr * right.x,
        y: p0.y + df * fwd.y + dr * right.y,
        z: p0.z,
        ...frame,
        pitchRad: 0,
        rollRad: 0,
        curvVert: 0,
        curvHoriz,
      };
    }

    case 'loop': {
      const dir = spec.turnDir;
      const theta = TWO_PI * u;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const sinPiU = Math.sin(Math.PI * u);
      const cosPiU = Math.cos(Math.PI * u);

      const fM = 12.0 * u + LOOP_A_M * sinT;
      const rLatM = dir * 1.5 * (1 - cosPiU);
      const zM = LOOP_H_HALF_M * (1 - cosT);

      const dF = 12.0 + TWO_PI * LOOP_A_M * cosT;
      const d2F = -(TWO_PI * TWO_PI) * LOOP_A_M * sinT;
      const dR = dir * 1.5 * Math.PI * sinPiU;
      const d2R = dir * 1.5 * Math.PI * Math.PI * cosPiU;
      const dZ = TWO_PI * LOOP_H_HALF_M * sinT;
      const d2Z = TWO_PI * TWO_PI * LOOP_H_HALF_M * cosT;

      const vx = dF * fwd.x + dR * right.x;
      const vy = dF * fwd.y + dR * right.y;
      const vz = dZ;
      const speedSq = vx * vx + vy * vy + vz * vz;
      const speed = Math.sqrt(speedSq);
      const tx = vx / speed;
      const ty = vy / speed;
      const tz = vz / speed;

      // Project world-right orthogonal to tangent T for gimbal-lock-free loop frame
      const dotRT = right.x * tx + right.y * ty;
      const rpx = right.x - dotRT * tx;
      const rpy = right.y - dotRT * ty;
      const rpz = -dotRT * tz;
      const rpLen = Math.sqrt(rpx * rpx + rpy * rpy + rpz * rpz);
      const rx = rpx / rpLen;
      const ry = rpy / rpLen;
      const rz = rpz / rpLen;

      // U = T x R (points +Z at entry/exit and -Z at apex u=0.5)
      const ux = ty * rz - tz * ry;
      const uy = tz * rx - tx * rz;
      const uz = tx * ry - ty * rx;

      const ax = d2F * fwd.x + d2R * right.x;
      const ay = d2F * fwd.y + d2R * right.y;
      const az = d2Z;
      const dotAT = ax * tx + ay * ty + az * tz;
      const dTdsX = (ax - dotAT * tx) / speedSq;
      const dTdsY = (ay - dotAT * ty) / speedSq;
      const dTdsZ = (az - dotAT * tz) / speedSq;
      const curvVert = dTdsX * ux + dTdsY * uy + dTdsZ * uz;

      return {
        s: lengthM * u,
        x: p0.x + (fM / TILE_M) * fwd.x + (rLatM / TILE_M) * right.x,
        y: p0.y + (fM / TILE_M) * fwd.y + (rLatM / TILE_M) * right.y,
        z: p0.z + zM / WZ_M,
        tx,
        ty,
        tz,
        ux,
        uy,
        uz,
        rx,
        ry,
        rz,
        pitchRad: Math.asin(clamp(tz, -1, 1)),
        rollRad: 0,
        curvVert,
        curvHoriz: 0,
      };
    }

    case 'corkscrew': {
      const dir = spec.turnDir;
      const theta = TWO_PI * u;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const fM = 12.0 * u + CORKSCREW_C_M * sinT;
      const rLatM = dir * (6.0 * u - (3.0 / Math.PI) * sinT);
      const zM = 3.0 * (1 - cosT);

      const dF = 12.0 + TWO_PI * CORKSCREW_C_M * cosT;
      const dR = dir * (6.0 - 6.0 * cosT);
      const dZ = TWO_PI * 3.0 * sinT;

      const vx = dF * fwd.x + dR * right.x;
      const vy = dF * fwd.y + dR * right.y;
      const vz = dZ;
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const tx = vx / speed;
      const ty = vy / speed;
      const tz = vz / speed;

      // R_level = normalize(worldUp x T) = normalize((-ty, tx, 0))
      const rlLen = Math.sqrt(tx * tx + ty * ty);
      const rlx = -ty / rlLen;
      const rly = tx / rlLen;
      const rlz = 0;

      // U_level = T x R_level
      const ulx = ty * rlz - tz * rly;
      const uly = tz * rlx - tx * rlz;
      const ulz = tx * rly - ty * rlx;

      const rollRad = dir * TWO_PI * 0.5 * (1 - Math.cos(Math.PI * u));
      const cr = Math.cos(rollRad);
      const sr = Math.sin(rollRad);

      const ux = cr * ulx + sr * rlx;
      const uy = cr * uly + sr * rly;
      const uz = cr * ulz + sr * rlz;

      const rx = cr * rlx - sr * ulx;
      const ry = cr * rly - sr * uly;
      const rz = cr * rlz - sr * ulz;

      const curvVert = (1 / 4.2) * 0.5 * (1 - cosT);
      const curvHoriz = dir * (1 / 4.8) * sinT;

      return {
        s: lengthM * u,
        x: p0.x + (fM / TILE_M) * fwd.x + (rLatM / TILE_M) * right.x,
        y: p0.y + (fM / TILE_M) * fwd.y + (rLatM / TILE_M) * right.y,
        z: p0.z + zM / WZ_M,
        tx,
        ty,
        tz,
        ux,
        uy,
        uz,
        rx,
        ry,
        rz,
        pitchRad: Math.asin(clamp(tz, -1, 1)),
        rollRad,
        curvVert,
        curvHoriz,
      };
    }
  }
}

const ORIGIN_CURSOR: TrackCursor = Object.freeze({
  x: 0,
  y: 0,
  z: 0,
  heading: 0,
  slope: 0,
  bank: 0,
});

function computeExactArcLengthM(def: RawSpecDef): number {
  if (def.geometryKind === 'straight' || def.geometryKind === 'bank_trans') {
    return TILE_M;
  }
  if (def.geometryKind === 'slope_const') {
    const dzM = def.dz * WZ_M;
    return Math.sqrt(TILE_M * TILE_M + dzM * dzM);
  }
  if (def.geometryKind === 'turn_flat') {
    return HALF_PI * (def.turnK - 0.5) * TILE_M;
  }

  // 64-segment SI chord quadrature for non-closed-form curves
  const segments = 64;
  let total = 0;
  let prev = evaluateSpecRaw(def, 1, ORIGIN_CURSOR, 0);
  for (let i = 1; i <= segments; i++) {
    const cur = evaluateSpecRaw(def, 1, ORIGIN_CURSOR, i / segments);
    const dxM = (cur.x - prev.x) * TILE_M;
    const dyM = (cur.y - prev.y) * TILE_M;
    const dzM = (cur.z - prev.z) * WZ_M;
    total += Math.sqrt(dxM * dxM + dyM * dyM + dzM * dzM);
    prev = cur;
  }
  return total;
}

function makeSpec(def: RawSpecDef): TrackPieceSpec {
  return Object.freeze({
    type: def.type,
    label: def.label,
    shortLabel: def.shortLabel,
    category: def.category,
    geometryKind: def.geometryKind,
    entrySlope: def.entrySlope,
    entryBank: def.entryBank,
    exitSlope: def.exitSlope,
    exitBank: def.exitBank,
    dh: def.dh,
    df: def.df,
    dr: def.dr,
    dz: def.dz,
    lengthM: computeExactArcLengthM(def),
    nominalRvM: def.nominalRvM,
    nominalRhM: def.nominalRhM,
    turnK: def.turnK,
    turnDir: def.turnDir,
    priceModifier: TRACK_PIECE_PRICE_MODIFIERS[def.type],
    defaultSamples: def.defaultSamples,
    isStation: def.isStation ?? false,
    isBrake: def.isBrake ?? false,
    isBlockBrake: def.isBlockBrake ?? false,
    isDown: def.isDown ?? false,
    isHelix: def.isHelix ?? false,
    isTurn: def.isTurn ?? false,
    inversions: def.inversions ?? 0,
    canChainLift: def.canChainLift ?? false,
    canCableLift: def.canCableLift ?? false,
    localVoxels: def.localVoxels,
  });
}

// ============================================================================
// 4. COMPLETE 56-PIECE TRACK CATALOG
// ============================================================================

const FLAT_VOXEL: readonly LocalVoxelOffset[] = Object.freeze([vox(0, 0, 0, 3)]);

const RAW_SPEC_DEFS: readonly RawSpecDef[] = [
  // Basic (4)
  {
    type: 'station',
    label: 'Station Platform',
    shortLabel: 'Station',
    category: 'basic',
    geometryKind: 'straight',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isStation: true,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'straight',
    label: 'Flat Straight',
    shortLabel: 'Straight',
    category: 'basic',
    geometryKind: 'straight',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    canChainLift: true,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'brakes',
    label: 'Trim Brakes',
    shortLabel: 'Brakes',
    category: 'basic',
    geometryKind: 'straight',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isBrake: true,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'block_brakes',
    label: 'Block Brakes',
    shortLabel: 'Block',
    category: 'basic',
    geometryKind: 'straight',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isBrake: true,
    isBlockBrake: true,
    localVoxels: FLAT_VOXEL,
  },

  // Slopes Up (6)
  {
    type: 'flat_to_up1',
    label: 'Flat to Gentle Up',
    shortLabel: 'Flat->Up',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 1,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 1,
    nominalRvM: 6.7,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    canChainLift: true,
    localVoxels: Object.freeze([vox(0, 0, 0, 4)]),
  },
  {
    type: 'up1',
    label: 'Gentle Slope Up',
    shortLabel: 'Up 25°',
    category: 'slopes',
    geometryKind: 'slope_const',
    entrySlope: 1,
    entryBank: 0,
    exitSlope: 1,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 2,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    canChainLift: true,
    localVoxels: Object.freeze([vox(0, 0, 0, 5)]),
  },
  {
    type: 'up1_to_flat',
    label: 'Gentle Up to Flat',
    shortLabel: 'Up->Flat',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: 1,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 1,
    nominalRvM: -6.7,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    canChainLift: true,
    localVoxels: Object.freeze([vox(0, 0, 0, 4)]),
  },
  {
    type: 'up1_to_up2',
    label: 'Gentle Up to Steep Up',
    shortLabel: 'Up->Steep',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: 1,
    entryBank: 0,
    exitSlope: 2,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 4,
    nominalRvM: 4.8,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    canCableLift: true,
    localVoxels: Object.freeze([vox(0, 0, 0, 7)]),
  },
  {
    type: 'up2',
    label: 'Steep Slope Up',
    shortLabel: 'Up 60°',
    category: 'slopes',
    geometryKind: 'slope_const',
    entrySlope: 2,
    entryBank: 0,
    exitSlope: 2,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 8,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    canCableLift: true,
    localVoxels: Object.freeze([vox(0, 0, 0, 11)]),
  },
  {
    type: 'up2_to_up1',
    label: 'Steep Up to Gentle Up',
    shortLabel: 'Steep->Up',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: 2,
    entryBank: 0,
    exitSlope: 1,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 4,
    nominalRvM: -4.8,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    localVoxels: Object.freeze([vox(0, 0, 0, 7)]),
  },

  // Slopes Down (6)
  {
    type: 'flat_to_down1',
    label: 'Flat to Gentle Down',
    shortLabel: 'Flat->Dn',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: -1,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: -1,
    nominalRvM: -6.7,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isDown: true,
    localVoxels: Object.freeze([vox(0, 0, -1, 3)]),
  },
  {
    type: 'down1',
    label: 'Gentle Slope Down',
    shortLabel: 'Dn 25°',
    category: 'slopes',
    geometryKind: 'slope_const',
    entrySlope: -1,
    entryBank: 0,
    exitSlope: -1,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: -2,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isDown: true,
    localVoxels: Object.freeze([vox(0, 0, -2, 3)]),
  },
  {
    type: 'down1_to_flat',
    label: 'Gentle Down to Flat',
    shortLabel: 'Dn->Flat',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: -1,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: -1,
    nominalRvM: 6.7,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isDown: true,
    localVoxels: Object.freeze([vox(0, 0, -1, 3)]),
  },
  {
    type: 'down1_to_down2',
    label: 'Gentle Down to Steep Down',
    shortLabel: 'Dn->Steep',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: -1,
    entryBank: 0,
    exitSlope: -2,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: -4,
    nominalRvM: -4.8,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isDown: true,
    localVoxels: Object.freeze([vox(0, 0, -4, 3)]),
  },
  {
    type: 'down2',
    label: 'Steep Slope Down',
    shortLabel: 'Dn 60°',
    category: 'slopes',
    geometryKind: 'slope_const',
    entrySlope: -2,
    entryBank: 0,
    exitSlope: -2,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: -8,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isDown: true,
    localVoxels: Object.freeze([vox(0, 0, -8, 3)]),
  },
  {
    type: 'down2_to_down1',
    label: 'Steep Down to Gentle Down',
    shortLabel: 'Steep->Dn',
    category: 'slopes',
    geometryKind: 'slope_trans',
    entrySlope: -2,
    entryBank: 0,
    exitSlope: -1,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: -4,
    nominalRvM: 4.8,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 0,
    defaultSamples: 16,
    isDown: true,
    localVoxels: Object.freeze([vox(0, 0, -4, 3)]),
  },

  // Banking Transitions & Banked Straights (6)
  {
    type: 'flat_to_bank_l',
    label: 'Bank Left Entry',
    shortLabel: 'Bank L',
    category: 'bank',
    geometryKind: 'bank_trans',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: -1,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: -1,
    defaultSamples: 16,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'flat_to_bank_r',
    label: 'Bank Right Entry',
    shortLabel: 'Bank R',
    category: 'bank',
    geometryKind: 'bank_trans',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 1,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 1,
    defaultSamples: 16,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'bank_straight_l',
    label: 'Left-Banked Straight',
    shortLabel: 'Bnk Str L',
    category: 'bank',
    geometryKind: 'bank_trans',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: -1,
    defaultSamples: 16,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'bank_straight_r',
    label: 'Right-Banked Straight',
    shortLabel: 'Bnk Str R',
    category: 'bank',
    geometryKind: 'bank_trans',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 1,
    defaultSamples: 16,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'bank_l_to_flat',
    label: 'Left Bank to Level',
    shortLabel: 'Level L',
    category: 'bank',
    geometryKind: 'bank_trans',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: -1,
    defaultSamples: 16,
    localVoxels: FLAT_VOXEL,
  },
  {
    type: 'bank_r_to_flat',
    label: 'Right Bank to Level',
    shortLabel: 'Level R',
    category: 'bank',
    geometryKind: 'bank_trans',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 1,
    dr: 0,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 1,
    defaultSamples: 16,
    localVoxels: FLAT_VOXEL,
  },

  // Flat & Banked 90° Turns (12)
  {
    type: 'turn_small_l',
    label: 'Small Left Turn',
    shortLabel: 'Sm L',
    category: 'turns',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: -1,
    df: 1,
    dr: -2,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: -4.5,
    turnK: 2,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(2, -1),
  },
  {
    type: 'turn_small_r',
    label: 'Small Right Turn',
    shortLabel: 'Sm R',
    category: 'turns',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 1,
    df: 1,
    dr: 2,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: 4.5,
    turnK: 2,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(2, 1),
  },
  {
    type: 'turn_small_bank_l',
    label: 'Small Banked Left Turn',
    shortLabel: 'Sm Bnk L',
    category: 'bank',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: -1,
    df: 1,
    dr: -2,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: -4.5,
    turnK: 2,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(2, -1),
  },
  {
    type: 'turn_small_bank_r',
    label: 'Small Banked Right Turn',
    shortLabel: 'Sm Bnk R',
    category: 'bank',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 1,
    df: 1,
    dr: 2,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: 4.5,
    turnK: 2,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(2, 1),
  },
  {
    type: 'turn_med_l',
    label: 'Medium Left Turn',
    shortLabel: 'Med L',
    category: 'turns',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: -1,
    df: 2,
    dr: -3,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: -7.5,
    turnK: 3,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(3, -1),
  },
  {
    type: 'turn_med_r',
    label: 'Medium Right Turn',
    shortLabel: 'Med R',
    category: 'turns',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 1,
    df: 2,
    dr: 3,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: 7.5,
    turnK: 3,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(3, 1),
  },
  {
    type: 'turn_med_bank_l',
    label: 'Medium Banked Left Turn',
    shortLabel: 'Med Bnk L',
    category: 'bank',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: -1,
    df: 2,
    dr: -3,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: -7.5,
    turnK: 3,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(3, -1),
  },
  {
    type: 'turn_med_bank_r',
    label: 'Medium Banked Right Turn',
    shortLabel: 'Med Bnk R',
    category: 'bank',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 1,
    df: 2,
    dr: 3,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: 7.5,
    turnK: 3,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(3, 1),
  },
  {
    type: 'turn_large_l',
    label: 'Large Left Turn',
    shortLabel: 'Lg L',
    category: 'turns',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: -1,
    df: 3,
    dr: -4,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: -10.5,
    turnK: 4,
    turnDir: -1,
    defaultSamples: 28,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(4, -1),
  },
  {
    type: 'turn_large_r',
    label: 'Large Right Turn',
    shortLabel: 'Lg R',
    category: 'turns',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 1,
    df: 3,
    dr: 4,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: 10.5,
    turnK: 4,
    turnDir: 1,
    defaultSamples: 28,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(4, 1),
  },
  {
    type: 'turn_large_bank_l',
    label: 'Large Banked Left Turn',
    shortLabel: 'Lg Bnk L',
    category: 'bank',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: -1,
    df: 3,
    dr: -4,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: -10.5,
    turnK: 4,
    turnDir: -1,
    defaultSamples: 28,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(4, -1),
  },
  {
    type: 'turn_large_bank_r',
    label: 'Large Banked Right Turn',
    shortLabel: 'Lg Bnk R',
    category: 'bank',
    geometryKind: 'turn_flat',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 1,
    df: 3,
    dr: 4,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: 10.5,
    turnK: 4,
    turnDir: 1,
    defaultSamples: 28,
    isTurn: true,
    localVoxels: buildFlatTurnVoxels(4, 1),
  },

  // Sloped 90° Turns (8)
  {
    type: 'turn_small_up1_l',
    label: 'Small Upward Left Turn',
    shortLabel: 'Sm Up L',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: 1,
    entryBank: 0,
    exitSlope: 1,
    exitBank: 0,
    dh: -1,
    df: 1,
    dr: -2,
    dz: 2,
    nominalRvM: Infinity,
    nominalRhM: -4.5,
    turnK: 2,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, -1, 2),
  },
  {
    type: 'turn_small_up1_r',
    label: 'Small Upward Right Turn',
    shortLabel: 'Sm Up R',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: 1,
    entryBank: 0,
    exitSlope: 1,
    exitBank: 0,
    dh: 1,
    df: 1,
    dr: 2,
    dz: 2,
    nominalRvM: Infinity,
    nominalRhM: 4.5,
    turnK: 2,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, 1, 2),
  },
  {
    type: 'turn_small_down1_l',
    label: 'Small Downward Left Turn',
    shortLabel: 'Sm Dn L',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: -1,
    entryBank: 0,
    exitSlope: -1,
    exitBank: 0,
    dh: -1,
    df: 1,
    dr: -2,
    dz: -2,
    nominalRvM: Infinity,
    nominalRhM: -4.5,
    turnK: 2,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, -1, -2),
  },
  {
    type: 'turn_small_down1_r',
    label: 'Small Downward Right Turn',
    shortLabel: 'Sm Dn R',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: -1,
    entryBank: 0,
    exitSlope: -1,
    exitBank: 0,
    dh: 1,
    df: 1,
    dr: 2,
    dz: -2,
    nominalRvM: Infinity,
    nominalRhM: 4.5,
    turnK: 2,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, 1, -2),
  },
  {
    type: 'turn_med_up1_l',
    label: 'Medium Upward Left Turn',
    shortLabel: 'Med Up L',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: 1,
    entryBank: 0,
    exitSlope: 1,
    exitBank: 0,
    dh: -1,
    df: 2,
    dr: -3,
    dz: 4,
    nominalRvM: Infinity,
    nominalRhM: -7.5,
    turnK: 3,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, -1, 4),
  },
  {
    type: 'turn_med_up1_r',
    label: 'Medium Upward Right Turn',
    shortLabel: 'Med Up R',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: 1,
    entryBank: 0,
    exitSlope: 1,
    exitBank: 0,
    dh: 1,
    df: 2,
    dr: 3,
    dz: 4,
    nominalRvM: Infinity,
    nominalRhM: 7.5,
    turnK: 3,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, 1, 4),
  },
  {
    type: 'turn_med_down1_l',
    label: 'Medium Downward Left Turn',
    shortLabel: 'Med Dn L',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: -1,
    entryBank: 0,
    exitSlope: -1,
    exitBank: 0,
    dh: -1,
    df: 2,
    dr: -3,
    dz: -4,
    nominalRvM: Infinity,
    nominalRhM: -7.5,
    turnK: 3,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, -1, -4),
  },
  {
    type: 'turn_med_down1_r',
    label: 'Medium Downward Right Turn',
    shortLabel: 'Med Dn R',
    category: 'turns',
    geometryKind: 'turn_sloped',
    entrySlope: -1,
    entryBank: 0,
    exitSlope: -1,
    exitBank: 0,
    dh: 1,
    df: 2,
    dr: 3,
    dz: -4,
    nominalRvM: Infinity,
    nominalRhM: 7.5,
    turnK: 3,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, 1, -4),
  },

  // S-Bends (2)
  {
    type: 's_bend_l',
    label: 'S-Bend Left',
    shortLabel: 'S-Bend L',
    category: 'turns',
    geometryKind: 's_bend',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 4,
    dr: -1,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: -12.75,
    turnK: 0,
    turnDir: -1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildSBendVoxels(-1),
  },
  {
    type: 's_bend_r',
    label: 'S-Bend Right',
    shortLabel: 'S-Bend R',
    category: 'turns',
    geometryKind: 's_bend',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 4,
    dr: 1,
    dz: 0,
    nominalRvM: Infinity,
    nominalRhM: 12.75,
    turnK: 0,
    turnDir: 1,
    defaultSamples: 24,
    isTurn: true,
    localVoxels: buildSBendVoxels(1),
  },

  // Banked Helices (8)
  {
    type: 'helix_small_up_l',
    label: 'Small Helix Up Left',
    shortLabel: 'Hlx Sm UL',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: -1,
    df: 1,
    dr: -2,
    dz: 2,
    nominalRvM: Infinity,
    nominalRhM: -4.5,
    turnK: 2,
    turnDir: -1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, -1, 2),
  },
  {
    type: 'helix_small_up_r',
    label: 'Small Helix Up Right',
    shortLabel: 'Hlx Sm UR',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 1,
    df: 1,
    dr: 2,
    dz: 2,
    nominalRvM: Infinity,
    nominalRhM: 4.5,
    turnK: 2,
    turnDir: 1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, 1, 2),
  },
  {
    type: 'helix_small_down_l',
    label: 'Small Helix Down Left',
    shortLabel: 'Hlx Sm DL',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: -1,
    df: 1,
    dr: -2,
    dz: -2,
    nominalRvM: Infinity,
    nominalRhM: -4.5,
    turnK: 2,
    turnDir: -1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, -1, -2),
  },
  {
    type: 'helix_small_down_r',
    label: 'Small Helix Down Right',
    shortLabel: 'Hlx Sm DR',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 1,
    df: 1,
    dr: 2,
    dz: -2,
    nominalRvM: Infinity,
    nominalRhM: 4.5,
    turnK: 2,
    turnDir: 1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(2, 1, -2),
  },
  {
    type: 'helix_med_up_l',
    label: 'Medium Helix Up Left',
    shortLabel: 'Hlx Md UL',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: -1,
    df: 2,
    dr: -3,
    dz: 2,
    nominalRvM: Infinity,
    nominalRhM: -7.5,
    turnK: 3,
    turnDir: -1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, -1, 2),
  },
  {
    type: 'helix_med_up_r',
    label: 'Medium Helix Up Right',
    shortLabel: 'Hlx Md UR',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 1,
    df: 2,
    dr: 3,
    dz: 2,
    nominalRvM: Infinity,
    nominalRhM: 7.5,
    turnK: 3,
    turnDir: 1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, 1, 2),
  },
  {
    type: 'helix_med_down_l',
    label: 'Medium Helix Down Left',
    shortLabel: 'Hlx Md DL',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: -1,
    exitSlope: 0,
    exitBank: -1,
    dh: -1,
    df: 2,
    dr: -3,
    dz: -2,
    nominalRvM: Infinity,
    nominalRhM: -7.5,
    turnK: 3,
    turnDir: -1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, -1, -2),
  },
  {
    type: 'helix_med_down_r',
    label: 'Medium Helix Down Right',
    shortLabel: 'Hlx Md DR',
    category: 'special',
    geometryKind: 'helix',
    entrySlope: 0,
    entryBank: 1,
    exitSlope: 0,
    exitBank: 1,
    dh: 1,
    df: 2,
    dr: 3,
    dz: -2,
    nominalRvM: Infinity,
    nominalRhM: 7.5,
    turnK: 3,
    turnDir: 1,
    defaultSamples: 24,
    isHelix: true,
    isTurn: true,
    isDown: true,
    localVoxels: buildSlopedTurnOrHelixVoxels(3, 1, -2),
  },

  // Inversions (4)
  {
    type: 'loop_l',
    label: 'Vertical Loop Left',
    shortLabel: 'Loop L',
    category: 'special',
    geometryKind: 'loop',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 4,
    dr: -1,
    dz: 0,
    nominalRvM: 3.4,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: -1,
    defaultSamples: 32,
    inversions: 1,
    localVoxels: buildLoopVoxels(-1),
  },
  {
    type: 'loop_r',
    label: 'Vertical Loop Right',
    shortLabel: 'Loop R',
    category: 'special',
    geometryKind: 'loop',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 4,
    dr: 1,
    dz: 0,
    nominalRvM: 3.4,
    nominalRhM: Infinity,
    turnK: 0,
    turnDir: 1,
    defaultSamples: 32,
    inversions: 1,
    localVoxels: buildLoopVoxels(1),
  },
  {
    type: 'corkscrew_l',
    label: 'Corkscrew Left',
    shortLabel: 'Cork L',
    category: 'special',
    geometryKind: 'corkscrew',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 4,
    dr: -2,
    dz: 0,
    nominalRvM: 4.2,
    nominalRhM: -4.8,
    turnK: 0,
    turnDir: -1,
    defaultSamples: 32,
    inversions: 1,
    localVoxels: buildCorkscrewVoxels(-1),
  },
  {
    type: 'corkscrew_r',
    label: 'Corkscrew Right',
    shortLabel: 'Cork R',
    category: 'special',
    geometryKind: 'corkscrew',
    entrySlope: 0,
    entryBank: 0,
    exitSlope: 0,
    exitBank: 0,
    dh: 0,
    df: 4,
    dr: 2,
    dz: 0,
    nominalRvM: 4.2,
    nominalRhM: 4.8,
    turnK: 0,
    turnDir: 1,
    defaultSamples: 32,
    inversions: 1,
    localVoxels: buildCorkscrewVoxels(1),
  },
];

const catalogMutable = {} as Record<TrackPieceType, TrackPieceSpec>;
for (const def of RAW_SPEC_DEFS) {
  catalogMutable[def.type] = makeSpec(def);
}

export const TRACK_PIECE_CATALOG: Readonly<Record<TrackPieceType, TrackPieceSpec>> =
  Object.freeze(catalogMutable);

const BY_CATEGORY: Readonly<Record<TrackPieceCategory, readonly TrackPieceSpec[]>> =
  Object.freeze({
    basic: Object.freeze(
      ALL_TRACK_PIECE_TYPES.map((t) => TRACK_PIECE_CATALOG[t]).filter(
        (s) => s.category === 'basic',
      ),
    ),
    slopes: Object.freeze(
      ALL_TRACK_PIECE_TYPES.map((t) => TRACK_PIECE_CATALOG[t]).filter(
        (s) => s.category === 'slopes',
      ),
    ),
    turns: Object.freeze(
      ALL_TRACK_PIECE_TYPES.map((t) => TRACK_PIECE_CATALOG[t]).filter(
        (s) => s.category === 'turns',
      ),
    ),
    bank: Object.freeze(
      ALL_TRACK_PIECE_TYPES.map((t) => TRACK_PIECE_CATALOG[t]).filter(
        (s) => s.category === 'bank',
      ),
    ),
    special: Object.freeze(
      ALL_TRACK_PIECE_TYPES.map((t) => TRACK_PIECE_CATALOG[t]).filter(
        (s) => s.category === 'special',
      ),
    ),
  });

// ============================================================================
// 5. PUBLIC CATALOG, CURSOR, VOXEL & SAMPLING API
// ============================================================================

export function getTrackPieceSpec(type: TrackPieceType): TrackPieceSpec {
  const spec = TRACK_PIECE_CATALOG[type];
  if (!spec) {
    throw new Error(`Unknown track piece type: "${String(type)}"`);
  }
  return spec;
}

export function getTrackPiecesByCategory(
  category: TrackPieceCategory,
): readonly TrackPieceSpec[] {
  return BY_CATEGORY[category];
}

export function advanceCursor(cursor: TrackCursor, pieceType: TrackPieceType): TrackCursor {
  const spec = getTrackPieceSpec(pieceType);
  const fwd = HEADING_FWD[cursor.heading];
  const right = HEADING_RIGHT[cursor.heading];
  return {
    x: cursor.x + spec.df * fwd.x + spec.dr * right.x,
    y: cursor.y + spec.df * fwd.y + spec.dr * right.y,
    z: cursor.z + spec.dz,
    heading: rotateHeading(cursor.heading, spec.dh),
    slope: spec.exitSlope,
    bank: spec.exitBank,
  };
}

export function computePieceVoxels(
  pieceType: TrackPieceType,
  entryCursor: TrackCursor,
  coasterType: CoasterTypeId,
): TrackVoxel[] {
  const spec = getTrackPieceSpec(pieceType);
  const config = getCoasterConfig(coasterType);
  const fwd = HEADING_FWD[entryCursor.heading];
  const right = HEADING_RIGHT[entryCursor.heading];
  const below = config.clearanceBelowWz;

  const out: TrackVoxel[] = new Array(spec.localVoxels.length);
  for (let i = 0; i < spec.localVoxels.length; i++) {
    const off = spec.localVoxels[i];
    out[i] = {
      x: entryCursor.x + off.df * fwd.x + off.dr * right.x,
      y: entryCursor.y + off.df * fwd.y + off.dr * right.y,
      zMin: entryCursor.z + off.zMinOff - below,
      zMax: entryCursor.z + off.zMaxOff,
    };
  }
  return out;
}

export function evaluatePiece(
  pieceType: TrackPieceType,
  entryCursor: TrackCursor,
  u: number,
): TrackSample {
  const spec = getTrackPieceSpec(pieceType);
  return evaluateSpecRaw(spec, spec.lengthM, entryCursor, u);
}

/**
 * Generates `numSamples + 1` pre-tabulated samples along a piece with strictly
 * monotonic local arc-length `s` in `[0, spec.lengthM]`.
 * `_startS` is accepted for ergonomic callers while `TrackSample.s` always stores
 * piece-local arc-length per `types.ts`.
 */
export function samplePiece(
  pieceType: TrackPieceType,
  entryCursor: TrackCursor,
  _startS = 0,
  numSamples?: number,
): TrackSample[] {
  const spec = getTrackPieceSpec(pieceType);
  const requestedSamples =
    numSamples !== undefined && Number.isFinite(numSamples)
      ? Math.floor(numSamples)
      : spec.defaultSamples;
  const count = Math.min(4096, Math.max(2, requestedSamples));
  const samples: TrackSample[] = new Array(count + 1);
  let accumS = 0;

  for (let i = 0; i <= count; i++) {
    const sample = evaluateSpecRaw(spec, spec.lengthM, entryCursor, i / count);
    if (i > 0) {
      const prev = samples[i - 1];
      const dxM = (sample.x - prev.x) * TILE_M;
      const dyM = (sample.y - prev.y) * TILE_M;
      const dzM = (sample.z - prev.z) * WZ_M;
      accumS += Math.sqrt(dxM * dxM + dyM * dyM + dzM * dzM);
    }
    sample.s = accumS;
    samples[i] = sample;
  }

  if (accumS > 0) {
    const scale = spec.lengthM / accumS;
    for (let i = 1; i < count; i++) {
      samples[i].s *= scale;
    }
    samples[0].s = 0;
    samples[count].s = spec.lengthM;
  }

  return samples;
}
