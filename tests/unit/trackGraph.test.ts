import { describe, expect, it } from 'vitest';
import {
  ALL_TRACK_PIECE_TYPES,
  TRACK_PIECE_PRICE_MODIFIERS,
  getCoasterConfig,
} from '@engine/coasters';
import {
  HEADING_FWD,
  HEADING_RIGHT,
  TRACK_PIECE_CATALOG,
  advanceCursor,
  computePieceVoxels,
  cursorEntryPoint,
  cursorsEqual,
  evaluatePiece,
  getTrackPieceSpec,
  getTrackPiecesByCategory,
  samplePiece,
  turnLeft,
  turnRight,
} from '@engine/trackCatalog';
import {
  analyzeTrackEnvironment,
  buildPlacedPiece,
  computePieceCostCents,
  solveAutoComplete,
  validateCircuit,
  validatePiecePlacement,
  voxelsOverlap,
} from '@engine/trackGraph';
import type {
  CoasterTypeId,
  Heading,
  ParkTerrain,
  PlacedTrackPiece,
  TrackCursor,
  TrackPieceCategory,
  TrackPieceType,
} from '@engine/types';

function createFlatTerrain(mapSize = 32, z = 0): ParkTerrain {
  const terrainZ: number[][] = [];
  for (let x = 0; x < mapSize; x++) {
    terrainZ.push(new Array<number>(mapSize).fill(z));
  }
  return { mapSize, terrainZ };
}

function buildChain(
  coasterType: CoasterTypeId,
  startCursor: TrackCursor,
  specs: Array<{ type: TrackPieceType; chainLift?: boolean; brakeSpeedMph?: number }>,
  terrain: ParkTerrain,
): PlacedTrackPiece[] {
  const pieces: PlacedTrackPiece[] = [];
  let cursor = { ...startCursor };
  let startS = 0;
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const placed = buildPlacedPiece({
      id: `p_${i}`,
      index: i,
      coasterType,
      pieceType: s.type,
      entryCursor: cursor,
      terrain,
      startS,
      chainLift: s.chainLift,
      brakeSpeedMph: s.brakeSpeedMph,
    });
    pieces.push(placed);
    cursor = placed.exit;
    startS += placed.lengthM;
  }
  return pieces;
}

describe('1. 56-Piece Catalog Completeness & Metadata Integrity (TRACK-02, TRACK-03)', () => {
  it('contains all 56 canonical track pieces with exact OpenRCT2 price modifiers', () => {
    expect(ALL_TRACK_PIECE_TYPES).toHaveLength(56);
    for (const type of ALL_TRACK_PIECE_TYPES) {
      const spec = TRACK_PIECE_CATALOG[type];
      expect(spec).toBeDefined();
      expect(spec.type).toBe(type);
      expect(spec.priceModifier).toBe(TRACK_PIECE_PRICE_MODIFIERS[type]);
      expect(spec.lengthM).toBeGreaterThan(0);
      expect(Number.isFinite(spec.lengthM)).toBe(true);
      expect(spec.localVoxels.length).toBeGreaterThan(0);
      expect(spec.defaultSamples).toBeGreaterThanOrEqual(16);
    }
  });

  it('partitions all 56 pieces cleanly across the 5 UI categories', () => {
    const categories: TrackPieceCategory[] = ['basic', 'slopes', 'turns', 'bank', 'special'];
    let total = 0;
    const seen = new Set<TrackPieceType>();
    for (const cat of categories) {
      const list = getTrackPiecesByCategory(cat);
      expect(list.length).toBeGreaterThan(0);
      total += list.length;
      for (const spec of list) {
        expect(spec.category).toBe(cat);
        seen.add(spec.type);
      }
    }
    expect(total).toBe(56);
    expect(seen.size).toBe(56);
  });

  it('maintains right-handed heading basis vectors (fwd x right = +Z) and turn helpers', () => {
    const headings: Heading[] = [0, 1, 2, 3];
    for (const h of headings) {
      const fwd = HEADING_FWD[h];
      const right = HEADING_RIGHT[h];
      // 2D cross product fwd.x * right.y - fwd.y * right.x === +1
      expect(fwd.x * right.y - fwd.y * right.x).toBe(1);
      expect(turnLeft(turnRight(h))).toBe(h);
      expect(turnRight(turnLeft(h))).toBe(h);
    }
  });
});

describe('2. 4-Turn Closure Invariant Across Radii, Headings & Directions (TRACK-02)', () => {
  const turnCases: Array<{
    type: TrackPieceType;
    bank: -1 | 0 | 1;
    expectedUniqueTiles: number;
  }> = [
    { type: 'turn_small_l', bank: 0, expectedUniqueTiles: 12 },
    { type: 'turn_small_r', bank: 0, expectedUniqueTiles: 12 },
    { type: 'turn_small_bank_l', bank: -1, expectedUniqueTiles: 12 },
    { type: 'turn_small_bank_r', bank: 1, expectedUniqueTiles: 12 },
    { type: 'turn_med_l', bank: 0, expectedUniqueTiles: 20 },
    { type: 'turn_med_r', bank: 0, expectedUniqueTiles: 20 },
    { type: 'turn_med_bank_l', bank: -1, expectedUniqueTiles: 20 },
    { type: 'turn_med_bank_r', bank: 1, expectedUniqueTiles: 20 },
    { type: 'turn_large_l', bank: 0, expectedUniqueTiles: 28 },
    { type: 'turn_large_r', bank: 0, expectedUniqueTiles: 28 },
    { type: 'turn_large_bank_l', bank: -1, expectedUniqueTiles: 28 },
    { type: 'turn_large_bank_r', bank: 1, expectedUniqueTiles: 28 },
  ];

  it('closes identically after 4 turns with zero drift and disjoint occupied tiles', () => {
    const headings: Heading[] = [0, 1, 2, 3];
    for (const tc of turnCases) {
      for (const h of headings) {
        const start: TrackCursor = { x: 16, y: 16, z: 4, heading: h, slope: 0, bank: tc.bank };
        let cur = start;
        const tiles = new Set<string>();
        for (let step = 0; step < 4; step++) {
          const voxels = computePieceVoxels(tc.type, cur, 'steel_looping');
          for (const v of voxels) {
            tiles.add(`${v.x},${v.y}`);
          }
          cur = advanceCursor(cur, tc.type);
        }
        expect(cursorsEqual(cur, start)).toBe(true);
        expect(tiles.size).toBe(tc.expectedUniqueTiles);
      }
    }
  });
});

describe('3. Parametric C0/C1 Continuity, Orthonormal Frames & Special Geometry (TRACK-03, TRACK-06)', () => {
  it('enforces exact endpoints, monotonic arc-length, and orthonormal triad on all 56 pieces', () => {
    for (const type of ALL_TRACK_PIECE_TYPES) {
      const spec = getTrackPieceSpec(type);
      const entry: TrackCursor = {
        x: 10,
        y: 12,
        z: 10,
        heading: 0,
        slope: spec.entrySlope,
        bank: spec.entryBank,
      };
      const exit = advanceCursor(entry, type);
      const samples = samplePiece(type, entry, 0);

      expect(samples.length).toBe(spec.defaultSamples + 1);
      expect(samples[0].s).toBe(0);
      expect(samples[samples.length - 1].s).toBeCloseTo(spec.lengthM, 9);

      const pStart = cursorEntryPoint(entry);
      const pEnd = cursorEntryPoint(exit);
      expect(samples[0].x).toBeCloseTo(pStart.x, 9);
      expect(samples[0].y).toBeCloseTo(pStart.y, 9);
      expect(samples[0].z).toBeCloseTo(pStart.z, 9);
      expect(samples[samples.length - 1].x).toBeCloseTo(pEnd.x, 9);
      expect(samples[samples.length - 1].y).toBeCloseTo(pEnd.y, 9);
      expect(samples[samples.length - 1].z).toBeCloseTo(pEnd.z, 9);

      for (let i = 0; i < samples.length; i++) {
        const sm = samples[i];
        if (i > 0) {
          expect(sm.s).toBeGreaterThan(samples[i - 1].s);
        }
        const tLen = Math.hypot(sm.tx, sm.ty, sm.tz);
        const uLen = Math.hypot(sm.ux, sm.uy, sm.uz);
        const rLen = Math.hypot(sm.rx, sm.ry, sm.rz);
        expect(tLen).toBeCloseTo(1, 9);
        expect(uLen).toBeCloseTo(1, 9);
        expect(rLen).toBeCloseTo(1, 9);

        // Orthogonality
        expect(Math.abs(sm.tx * sm.ux + sm.ty * sm.uy + sm.tz * sm.uz)).toBeLessThan(1e-9);
        expect(Math.abs(sm.tx * sm.rx + sm.ty * sm.ry + sm.tz * sm.rz)).toBeLessThan(1e-9);
        expect(Math.abs(sm.ux * sm.rx + sm.uy * sm.ry + sm.uz * sm.rz)).toBeLessThan(1e-9);

        // Right-handed: T x R = U
        const cx = sm.ty * sm.rz - sm.tz * sm.ry;
        const cy = sm.tz * sm.rx - sm.tx * sm.rz;
        const cz = sm.tx * sm.ry - sm.ty * sm.rx;
        expect(cx).toBeCloseTo(sm.ux, 9);
        expect(cy).toBeCloseTo(sm.uy, 9);
        expect(cz).toBeCloseTo(sm.uz, 9);
      }
    }
  });

  it('preserves C0 position and C1 tangent/up-normal continuity across complex chained pieces', () => {
    const terrain = createFlatTerrain(48, 0);
    const sequence: TrackPieceType[] = [
      'straight',
      'flat_to_up1',
      'up1',
      'up1_to_up2',
      'up2',
      'up2_to_up1',
      'turn_small_up1_r',
      'up1_to_flat',
      'flat_to_bank_r',
      'turn_med_bank_r',
      'helix_med_down_r',
      'bank_r_to_flat',
      'loop_l',
      'corkscrew_r',
      's_bend_l',
    ];
    const start: TrackCursor = { x: 10, y: 10, z: 10, heading: 0, slope: 0, bank: 0 };
    const pieces = buildChain(
      'corkscrew',
      start,
      sequence.map((type) => ({ type })),
      terrain,
    );

    for (let i = 1; i < pieces.length; i++) {
      const prevEnd = pieces[i - 1].samples[pieces[i - 1].samples.length - 1];
      const nextStart = pieces[i].samples[0];
      expect(Math.hypot(prevEnd.x - nextStart.x, prevEnd.y - nextStart.y, prevEnd.z - nextStart.z)).toBeLessThan(1e-9);
      expect(Math.hypot(prevEnd.tx - nextStart.tx, prevEnd.ty - nextStart.ty, prevEnd.tz - nextStart.tz)).toBeLessThan(1e-6);
      expect(Math.hypot(prevEnd.ux - nextStart.ux, prevEnd.uy - nextStart.uy, prevEnd.uz - nextStart.uz)).toBeLessThan(1e-6);
    }
  });

  it('produces exact clothoid loop apex (+12 wz, inverted up, +1/3.40 curvVert) and corkscrew apex (+8 wz, pi roll)', () => {
    const entry: TrackCursor = { x: 8, y: 8, z: 4, heading: 0, slope: 0, bank: 0 };

    const loopApex = evaluatePiece('loop_l', entry, 0.5);
    expect(loopApex.z).toBeCloseTo(16, 6); // 4 + 12 wz
    expect(loopApex.uz).toBeCloseTo(-1, 6);
    expect(loopApex.curvVert).toBeCloseTo(1 / 3.4, 2);
    expect(loopApex.curvHoriz).toBe(0);

    const corkApex = evaluatePiece('corkscrew_r', entry, 0.5);
    expect(corkApex.z).toBeCloseTo(12, 6); // 4 + 8 wz
    expect(corkApex.uz).toBeCloseTo(-1, 6);
    expect(Math.abs(corkApex.rollRad)).toBeCloseTo(Math.PI, 6);
    expect(corkApex.curvVert).toBeGreaterThan(0.2);
    expect(Math.abs(corkApex.curvHoriz)).toBeLessThan(1e-9);
  });

  it('assigns positive curvVert on pullouts and negative curvVert on crests', () => {
    const pullouts: Array<{ type: TrackPieceType; slope: -2 | -1 | 0 | 1 | 2 }> = [
      { type: 'flat_to_up1', slope: 0 },
      { type: 'up1_to_up2', slope: 1 },
      { type: 'down1_to_flat', slope: -1 },
      { type: 'down2_to_down1', slope: -2 },
    ];
    for (const p of pullouts) {
      const s = evaluatePiece(p.type, { x: 5, y: 5, z: 10, heading: 0, slope: p.slope, bank: 0 }, 0.5);
      expect(s.curvVert).toBeGreaterThan(0);
    }

    const crests: Array<{ type: TrackPieceType; slope: -2 | -1 | 0 | 1 | 2 }> = [
      { type: 'up1_to_flat', slope: 1 },
      { type: 'up2_to_up1', slope: 2 },
      { type: 'flat_to_down1', slope: 0 },
      { type: 'down1_to_down2', slope: -1 },
    ];
    for (const c of crests) {
      const s = evaluatePiece(c.type, { x: 5, y: 5, z: 10, heading: 0, slope: c.slope, bank: 0 }, 0.5);
      expect(s.curvVert).toBeLessThan(0);
    }
  });
});

describe('4. Strict Transition, Piece-Type & Chain/Cable Lift Gate (TRACK-04)', () => {
  const terrain = createFlatTerrain(32, 0);

  it('rejects slope mismatch and bank mismatch with descriptive reasons', () => {
    const slopeErr = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'up1',
      cursor: { x: 5, y: 5, z: 2, heading: 0, slope: 0, bank: 0 },
      terrain,
    });
    expect(slopeErr.valid).toBe(false);
    expect(slopeErr.reason).toMatch(/Slope mismatch/i);

    const bankErr = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'turn_small_bank_r',
      cursor: { x: 5, y: 5, z: 2, heading: 0, slope: 0, bank: 0 },
      terrain,
    });
    expect(bankErr.valid).toBe(false);
    expect(bankErr.reason).toMatch(/Bank mismatch/i);
  });

  it('enforces coaster-specific piece restrictions and chain/cable lift rules', () => {
    const flatCursor: TrackCursor = { x: 5, y: 5, z: 4, heading: 0, slope: 0, bank: 0 };

    // Disallowed pieces per coaster archetype
    expect(
      validatePiecePlacement({ coasterType: 'wooden', pieceType: 'loop_l', cursor: flatCursor, terrain }).valid,
    ).toBe(false);
    expect(
      validatePiecePlacement({ coasterType: 'hyper_giga', pieceType: 'loop_r', cursor: flatCursor, terrain }).valid,
    ).toBe(false);
    expect(
      validatePiecePlacement({ coasterType: 'steel_looping', pieceType: 'corkscrew_l', cursor: flatCursor, terrain }).valid,
    ).toBe(false);
    expect(
      validatePiecePlacement({
        coasterType: 'wooden',
        pieceType: 'helix_small_up_l',
        cursor: { ...flatCursor, bank: -1 },
        terrain,
      }).valid,
    ).toBe(false);

    // Allowed inversions on appropriate coasters
    expect(
      validatePiecePlacement({ coasterType: 'steel_looping', pieceType: 'loop_l', cursor: flatCursor, terrain }).valid,
    ).toBe(true);
    expect(
      validatePiecePlacement({ coasterType: 'corkscrew', pieceType: 'corkscrew_l', cursor: flatCursor, terrain }).valid,
    ).toBe(true);

    // Illegal chainLift on down1 / loop_l / wooden up2; legal cable lift on hyper_giga up2
    expect(
      validatePiecePlacement({
        coasterType: 'wooden',
        pieceType: 'down1',
        cursor: { ...flatCursor, z: 10, slope: -1 },
        terrain,
        chainLift: true,
      }).valid,
    ).toBe(false);
    expect(
      validatePiecePlacement({
        coasterType: 'wooden',
        pieceType: 'up2',
        cursor: { ...flatCursor, z: 10, slope: 2 },
        terrain,
        chainLift: true,
      }).valid,
    ).toBe(false);
    expect(
      validatePiecePlacement({
        coasterType: 'hyper_giga',
        pieceType: 'up2',
        cursor: { ...flatCursor, z: 10, slope: 2 },
        terrain,
        chainLift: true,
      }).valid,
    ).toBe(true);
  });
});

describe('5. Terrain Clearance, Inverted +2 wz Clearance, Bounds & Max Height Caps (TRACK-05)', () => {
  it('enforces sit-down vs Inverted +2 wz suspended terrain clearance', () => {
    const terrain = createFlatTerrain(32, 4);

    // Sit-down valid at z === terrainZ, invalid below
    expect(
      validatePiecePlacement({
        coasterType: 'wooden',
        pieceType: 'straight',
        cursor: { x: 10, y: 10, z: 4, heading: 0, slope: 0, bank: 0 },
        terrain,
      }).valid,
    ).toBe(true);
    expect(
      validatePiecePlacement({
        coasterType: 'wooden',
        pieceType: 'straight',
        cursor: { x: 10, y: 10, z: 3, heading: 0, slope: 0, bank: 0 },
        terrain,
      }).valid,
    ).toBe(false);

    // Inverted requires z >= terrainZ + 2
    const invTooLow = validatePiecePlacement({
      coasterType: 'inverted',
      pieceType: 'straight',
      cursor: { x: 10, y: 10, z: 5, heading: 0, slope: 0, bank: 0 },
      terrain,
    });
    expect(invTooLow.valid).toBe(false);
    expect(invTooLow.reason).toMatch(/suspended/i);

    expect(
      validatePiecePlacement({
        coasterType: 'inverted',
        pieceType: 'straight',
        cursor: { x: 10, y: 10, z: 6, heading: 0, slope: 0, bank: 0 },
        terrain,
      }).valid,
    ).toBe(true);
  });

  it('enforces exact OpenRCT2 maxClearanceWz caps for all 5 coaster types', () => {
    const terrain = createFlatTerrain(32, 2);
    const types: CoasterTypeId[] = ['wooden', 'steel_looping', 'corkscrew', 'hyper_giga', 'inverted'];
    for (const ct of types) {
      const cfg = getCoasterConfig(ct);
      // Straight voxel has zMax = z + 3, so max legal z is terrainZ + maxClearanceWz - 3
      const maxLegalZ = 2 + cfg.maxClearanceWz - 3;
      expect(
        validatePiecePlacement({
          coasterType: ct,
          pieceType: 'straight',
          cursor: { x: 10, y: 10, z: maxLegalZ, heading: 0, slope: 0, bank: 0 },
          terrain,
        }).valid,
      ).toBe(true);

      const tooHigh = validatePiecePlacement({
        coasterType: ct,
        pieceType: 'straight',
        cursor: { x: 10, y: 10, z: maxLegalZ + 1, heading: 0, slope: 0, bank: 0 },
        terrain,
      });
      expect(tooHigh.valid).toBe(false);
      expect(tooHigh.reason).toMatch(/Too high/i);
    }
  });

  it('rejects out-of-bounds placements on all 4 park edges', () => {
    const terrain = createFlatTerrain(16, 0);
    const oobCursors: TrackCursor[] = [
      { x: -1, y: 5, z: 2, heading: 0, slope: 0, bank: 0 },
      { x: 16, y: 5, z: 2, heading: 0, slope: 0, bank: 0 },
      { x: 5, y: -1, z: 2, heading: 0, slope: 0, bank: 0 },
      { x: 5, y: 16, z: 2, heading: 0, slope: 0, bank: 0 },
    ];
    for (const cursor of oobCursors) {
      const res = validatePiecePlacement({ coasterType: 'wooden', pieceType: 'straight', cursor, terrain });
      expect(res.valid).toBe(false);
      expect(res.reason).toMatch(/outside park boundary/i);
    }
  });
});

describe('6. 3D Voxel Collisions, Vertical Loop Arch, Stacked 720° Helix & Double Corkscrew (TRACK-05..07)', () => {
  const terrain = createFlatTerrain(32, 0);

  it('detects same-elevation crossing collisions and permits safe vertical clearance crossovers', () => {
    const base = buildChain(
      'wooden',
      { x: 10, y: 10, z: 4, heading: 0, slope: 0, bank: 0 },
      [{ type: 'straight' }],
      terrain,
    );

    const collide = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'straight',
      cursor: { x: 10, y: 10, z: 5, heading: 1, slope: 0, bank: 0 },
      terrain,
      existingPieces: base,
    });
    expect(collide.valid).toBe(false);
    expect(collide.collidingTiles.length).toBeGreaterThan(0);

    // 4 wz above (z=8 >= 4+3=7) clears cleanly
    const clear = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'straight',
      cursor: { x: 10, y: 10, z: 8, heading: 1, slope: 0, bank: 0 },
      terrain,
      existingPieces: base,
    });
    expect(clear.valid).toBe(true);
  });

  it('blocks tracks passing through vertical loop upper arch and permits tracks above z0 + 15', () => {
    const loopPieces = buildChain(
      'steel_looping',
      { x: 10, y: 10, z: 2, heading: 0, slope: 0, bank: 0 },
      [{ type: 'loop_l' }],
      terrain,
    );

    // Crossing through arch at df=1 (x=11, y=10), z=12 (inside [2, 17))
    const hitArch = validatePiecePlacement({
      coasterType: 'steel_looping',
      pieceType: 'straight',
      cursor: { x: 11, y: 10, z: 12, heading: 1, slope: 0, bank: 0 },
      terrain,
      existingPieces: loopPieces,
    });
    expect(hitArch.valid).toBe(false);

    // Crossing above arch at z = 2 + 15 = 17
    const clearArch = validatePiecePlacement({
      coasterType: 'steel_looping',
      pieceType: 'straight',
      cursor: { x: 11, y: 10, z: 17, heading: 1, slope: 0, bank: 0 },
      terrain,
      existingPieces: loopPieces,
    });
    expect(clearArch.valid).toBe(true);
  });

  it('allows 720° (2 stacked revolutions) of banked helices with zero self-collision on sit-down & Inverted', () => {
    for (const ct of ['steel_looping', 'inverted'] as const) {
      for (const helixType of ['helix_small_up_l', 'helix_small_down_r'] as const) {
        const startZ = helixType.includes('down') ? 24 : 4;
        const bank = helixType.endsWith('_l') ? -1 : 1;
        let cur: TrackCursor = { x: 14, y: 14, z: startZ, heading: 0, slope: 0, bank };
        const placed: PlacedTrackPiece[] = [];
        let startS = 0;

        for (let step = 0; step < 8; step++) {
          const check = validatePiecePlacement({
            coasterType: ct,
            pieceType: helixType,
            cursor: cur,
            terrain,
            existingPieces: placed,
          });
          expect(check.valid).toBe(true);
          const p = buildPlacedPiece({
            id: `hx_${step}`,
            index: step,
            coasterType: ct,
            pieceType: helixType,
            entryCursor: cur,
            terrain,
            startS,
          });
          placed.push(p);
          cur = p.exit;
          startS += p.lengthM;
        }
        // 8 quarter-turns = ±16 wz, same (x, y, heading)
        expect(cur.x).toBe(14);
        expect(cur.y).toBe(14);
        expect(cur.heading).toBe(0);
        expect(cur.z).toBe(helixType.includes('up') ? startZ + 16 : startZ - 16);
      }
    }
  });

  it('allows Double Corkscrew with zero barrel overlap and exact (+8f, -4r) offset', () => {
    const start: TrackCursor = { x: 6, y: 16, z: 4, heading: 0, slope: 0, bank: 0 };
    const first = buildPlacedPiece({
      id: 'cs_0',
      index: 0,
      coasterType: 'corkscrew',
      pieceType: 'corkscrew_l',
      entryCursor: start,
      terrain,
      startS: 0,
    });
    const checkSecond = validatePiecePlacement({
      coasterType: 'corkscrew',
      pieceType: 'corkscrew_l',
      cursor: first.exit,
      terrain,
      existingPieces: [first],
    });
    expect(checkSecond.valid).toBe(true);

    const exit2 = advanceCursor(first.exit, 'corkscrew_l');
    expect(exit2.x).toBe(14);
    expect(exit2.y).toBe(12);
    expect(exit2.z).toBe(4);
    expect(voxelsOverlap({ x: 0, y: 0, zMin: 0, zMax: 3 }, { x: 0, y: 0, zMin: 3, zMax: 6 })).toBe(false);
    expect(voxelsOverlap({ x: 0, y: 0, zMin: 0, zMax: 4 }, { x: 0, y: 0, zMin: 3, zMax: 6 })).toBe(true);
  });
});

describe('7. OpenRCT2 Construction Costing & Budget Gate', () => {
  const terrain = createFlatTerrain(32, 0);

  it('computes exact OpenRCT2 track + support costs with $0 chainLift surcharge and budget gating', () => {
    const cursorGround: TrackCursor = { x: 5, y: 5, z: 0, heading: 0, slope: 0, bank: 0 };
    const vGround = computePieceVoxels('straight', cursorGround, 'wooden');
    expect(computePieceCostCents('wooden', 'straight', vGround, terrain)).toBe(3750); // $37.50

    // 4 wz above terrain = 2 land steps * $3.50 = $7.00 support -> $44.50
    const cursorHigh: TrackCursor = { x: 5, y: 5, z: 4, heading: 0, slope: 0, bank: 0 };
    const vHigh = computePieceVoxels('straight', cursorHigh, 'wooden');
    expect(computePieceCostCents('wooden', 'straight', vHigh, terrain)).toBe(4450);

    // Steel Looping vertical loop at z=0: floor(450 * 491520 / 65536) * 10 = 3375 * 10 = 33750 ($337.50)
    const vLoop = computePieceVoxels('loop_l', cursorGround, 'steel_looping');
    expect(computePieceCostCents('steel_looping', 'loop_l', vLoop, terrain)).toBe(33750);

    // Zero surcharge for chainLift
    const noLift = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'straight',
      cursor: cursorHigh,
      terrain,
      chainLift: false,
    });
    const withLift = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'straight',
      cursor: cursorHigh,
      terrain,
      chainLift: true,
    });
    expect(withLift.costCents).toBe(noLift.costCents);

    // Budget gate rejection
    const broke = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'straight',
      cursor: cursorHigh,
      terrain,
      availableCashCents: 4449,
    });
    expect(broke.valid).toBe(false);
    expect(broke.reason).toMatch(/Insufficient funds/i);
  });
});

describe('8. Circuit Completion, Station Rules & Block Zones (TRACK-08)', () => {
  const terrain = createFlatTerrain(32, 0);

  it('rejects <3-tile stations and open tracks, accepts closed circuits, and partitions block zones', () => {
    const start: TrackCursor = { x: 10, y: 10, z: 2, heading: 0, slope: 0, bank: 0 };

    const shortStation = buildChain('wooden', start, [{ type: 'station' }, { type: 'station' }], terrain);
    const shortRes = validateCircuit(shortStation);
    expect(shortRes.isClosed).toBe(false);
    expect(shortRes.blockZones).toHaveLength(0);
    expect(shortRes.errors.some((e) => /at least 3 tiles/i.test(e))).toBe(true);

    // Build closed oval: 3 stations + straight + lift + block_brakes + 4 small right turns
    const ovalSpecs: Array<{ type: TrackPieceType; chainLift?: boolean }> = [
      { type: 'station' },
      { type: 'station' },
      { type: 'station' },
      { type: 'straight', chainLift: true },
      { type: 'turn_small_r' },
      { type: 'turn_small_r' },
      { type: 'straight' },
      { type: 'straight' },
      { type: 'straight' },
      { type: 'block_brakes' },
      { type: 'turn_small_r' },
      { type: 'turn_small_r' },
    ];
    const openBeforeLast = buildChain('wooden', start, ovalSpecs.slice(0, -1), terrain);
    const lastCheck = validatePiecePlacement({
      coasterType: 'wooden',
      pieceType: 'turn_small_r',
      cursor: openBeforeLast[openBeforeLast.length - 1].exit,
      terrain,
      existingPieces: openBeforeLast,
    });
    expect(lastCheck.valid).toBe(true);
    expect(lastCheck.closesCircuit).toBe(true);

    const closed = buildChain('wooden', start, ovalSpecs, terrain);
    const circuit = validateCircuit(closed);
    expect(circuit.isClosed).toBe(true);
    expect(circuit.stationLength).toBe(3);
    expect(circuit.errors).toHaveLength(0);
    // 3 boundaries: station, lift_crest, block_brake -> 3 block zones
    expect(circuit.blockZones).toHaveLength(3);
    expect(circuit.blockZones.map((z) => z.kind)).toEqual(['station', 'lift_crest', 'block_brake']);
  });
});

describe('9. Shelter / Headchopper & Track Proximity Scanner (TRACK-09)', () => {
  const terrain = createFlatTerrain(32, 0);

  it('marks lower piece sheltered at <= 10 wz overhead, not at 11 wz, and scores nearby tracks', () => {
    const lowerBanked = buildChain(
      'steel_looping',
      { x: 10, y: 10, z: 2, heading: 0, slope: 0, bank: 1 },
      [{ type: 'bank_straight_r' }],
      terrain,
    );
    // Lower voxel zMax = 2 + 3 = 5. Overhead at z = 15 (zMin = 15 === 5 + 10) -> sheltered!
    const roofAt10 = buildChain(
      'wooden',
      { x: 10, y: 10, z: 15, heading: 1, slope: 0, bank: 0 },
      [{ type: 'straight' }],
      terrain,
    );
    const envSheltered = analyzeTrackEnvironment(lowerBanked, roofAt10);
    expect(envSheltered.shelteredLengthM).toBeCloseTo(3.0, 6);
    expect(envSheltered.numShelteredSections).toBe(1);
    expect(envSheltered.bankedUnderShelter).toBe(true);
    expect(envSheltered.shelteredPieceIndices).toEqual([0]);

    // Overhead at z = 16 (zMin = 16 === 5 + 11) -> NOT sheltered!
    const roofAt11 = buildChain(
      'wooden',
      { x: 10, y: 10, z: 16, heading: 1, slope: 0, bank: 0 },
      [{ type: 'straight' }],
      terrain,
    );
    const envNotSheltered = analyzeTrackEnvironment(lowerBanked, roofAt11);
    expect(envNotSheltered.shelteredLengthM).toBe(0);
    expect(envNotSheltered.numShelteredSections).toBe(0);

    // Parallel coaster 2 tiles away (y=12) increases proximityScore (+2)
    const parallel = buildChain(
      'wooden',
      { x: 10, y: 12, z: 2, heading: 0, slope: 0, bank: 0 },
      [{ type: 'straight' }],
      terrain,
    );
    const envProx = analyzeTrackEnvironment(lowerBanked, parallel);
    expect(envProx.proximityScore).toBe(2);
  });
});

describe('10. Bounded A* Smart Auto-Complete Solver (TRACK-10)', () => {
  const terrain = createFlatTerrain(32, 0);

  it('closes open tracks back to station with valid collision-free pieces and respects budget', () => {
    const start: TrackCursor = { x: 10, y: 10, z: 2, heading: 0, slope: 0, bank: 0 };
    // Build station + 2 turns (now heading west, parallel to station, 3 tiles away + elevated +2 wz)
    const open = buildChain(
      'wooden',
      start,
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'flat_to_up1' },
        { type: 'up1_to_flat' },
        { type: 'turn_small_r' },
        { type: 'turn_small_r' },
      ],
      terrain,
    );

    const solved = solveAutoComplete('wooden', open, terrain);
    expect(solved.reachable).toBe(true);
    expect(solved.reason).toBeNull();
    expect(solved.pieces.length).toBeGreaterThan(0);
    expect(solved.totalCostCents).toBeGreaterThan(0);

    // Full combined track must pass validateCircuit with isClosed === true
    const fullTrack = [...open, ...solved.pieces];
    const circuit = validateCircuit(fullTrack);
    expect(circuit.isClosed).toBe(true);
    expect(circuit.errors).toHaveLength(0);

    // Tight budget should cleanly reject with budget-specific reason
    const underBudget = solveAutoComplete('wooden', open, terrain, undefined, 100);
    expect(underBudget.reachable).toBe(false);
    expect(underBudget.reason).toMatch(/Insufficient funds/i);
  });

  it('rejects tracks whose end is too far from station (> 18 tiles)', () => {
    const start: TrackCursor = { x: 2, y: 10, z: 2, heading: 0, slope: 0, bank: 0 };
    const farTrack = buildChain(
      'wooden',
      start,
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        ...Array.from({ length: 18 }, () => ({ type: 'straight' as TrackPieceType })),
      ],
      terrain,
    );
    const res = solveAutoComplete('wooden', farTrack, terrain);
    expect(res.reachable).toBe(false);
    expect(res.reason).toMatch(/too far/i);
  });

  it('rejects solveAutoComplete and sets closesCircuit=false when leading station is < 3 tiles', () => {
    const start: TrackCursor = { x: 10, y: 10, z: 4, heading: 0, slope: 0, bank: 0 };
    const shortStation = buildChain(
      'steel_looping',
      start,
      [{ type: 'station' }, { type: 'straight' }, { type: 'straight' }],
      terrain,
    );

    const autoRes = solveAutoComplete('steel_looping', shortStation, terrain);
    expect(autoRes.reachable).toBe(false);
    expect(autoRes.pieces).toHaveLength(0);
    expect(autoRes.reason).toMatch(/3 tiles/i);

    // Build an almost-closed loop with only 1 station tile, then check final closing piece
    const almostClosed = buildChain(
      'steel_looping',
      start,
      [
        { type: 'station' },
        { type: 'straight' },
        { type: 'turn_small_r' },
        { type: 'turn_small_r' },
        { type: 'straight' },
        { type: 'straight' },
        { type: 'turn_small_r' },
      ],
      terrain,
    );
    const closingCursor = almostClosed[almostClosed.length - 1].exit;
    const validation = validatePiecePlacement({
      coasterType: 'steel_looping',
      pieceType: 'turn_small_r',
      cursor: closingCursor,
      terrain,
      existingPieces: almostClosed,
    });
    expect(validation.valid).toBe(true);
    expect(validation.closesCircuit).toBe(false);
  });

  it('guards evaluatePiece against NaN across all 56 pieces and samplePiece against NaN/Infinity', () => {
    for (const type of ALL_TRACK_PIECE_TYPES) {
      const spec = getTrackPieceSpec(type);
      const entry: TrackCursor = {
        x: 10,
        y: 10,
        z: 6,
        heading: 0,
        slope: spec.entrySlope,
        bank: spec.entryBank,
      };
      const sample = evaluatePiece(type, entry, Number.NaN);
      for (const val of Object.values(sample)) {
        expect(Number.isFinite(val)).toBe(true);
      }
    }

    const straightEntry: TrackCursor = { x: 10, y: 10, z: 4, heading: 0, slope: 0, bank: 0 };
    const nanSamples = samplePiece('straight', straightEntry, 0, Number.NaN);
    expect(nanSamples.length).toBe(getTrackPieceSpec('straight').defaultSamples + 1);
    expect(Number.isFinite(nanSamples[0].x)).toBe(true);

    const infSamples = samplePiece('straight', straightEntry, 0, Number.POSITIVE_INFINITY);
    expect(infSamples.length).toBe(getTrackPieceSpec('straight').defaultSamples + 1);
    expect(Number.isFinite(infSamples[infSamples.length - 1].s)).toBe(true);

    const hugeSamples = samplePiece('straight', straightEntry, 0, 1_000_000);
    expect(hugeSamples.length).toBe(4097);
  });
});

