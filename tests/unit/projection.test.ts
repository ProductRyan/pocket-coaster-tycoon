import { describe, expect, it } from 'vitest';
import type {
  CameraRotation,
  CameraState,
  CoasterRuntime,
  ParkTerrain,
  PlacedTrackPiece,
  RenderSnapshot,
  TrackCursor,
  TrackSample,
} from '@engine/types';
import { COASTER_TYPES } from '@engine/coasters';
import {
  DEFAULT_ZOOM,
  MAX_DPR,
  MAX_ZOOM,
  MIN_ZOOM,
  PAN_BOUNDS_MARGIN,
  centerCameraOn,
  computeEffectiveDpr,
  createCamera,
  panCamera,
  rotateCameraCCW,
  rotateCameraCW,
  updateFollowTrainCamera,
  zoomCameraAt,
} from '@render/camera';
import {
  HALF_TILE_H,
  HALF_TILE_W,
  STEP_Z,
  TILE_H,
  TILE_W,
  cursorToWorldEdgePoint,
  normalizeRotation,
  pickTrackPiece,
  projectTileDiamond,
  rotateWorldToCamera,
  screenToTerrainTile,
  screenToWorldPlane,
  unrotateCameraToWorld,
  worldToScreen,
} from '@render/projection';
import type { ViewportSize } from '@render/projection';
import { computeTerrainHash, getTerrainZ } from '@render/terrainRenderer';
import { IsoCanvasController } from '@render/IsoCanvasController';
import {
  computeRightVector,
  getGForceHeatColor,
  offsetFrameToWorld,
} from '@render/trackRenderer';
import { formatElevation } from '@render/overlayRenderer';

const ALL_ROTATIONS: readonly CameraRotation[] = [0, 1, 2, 3];
const IPHONE_15_VP: ViewportSize = { width: 393, height: 852 };

function makeFlatTerrain(mapSize: number, z = 0): ParkTerrain {
  const terrainZ: number[][] = [];
  for (let x = 0; x < mapSize; x++) {
    const col: number[] = [];
    for (let y = 0; y < mapSize; y++) {
      col.push(z);
    }
    terrainZ.push(col);
  }
  return { mapSize, terrainZ };
}

function makeLinearSamples(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  steps = 4,
): TrackSample[] {
  const samples: TrackSample[] = [];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const len = Math.hypot(dx * 3, dy * 3, dz * 0.75) || 1;
  const tx = (dx * 3) / len;
  const ty = (dy * 3) / len;
  const tz = (dz * 0.75) / len;
  const r = computeRightVector(tx, ty, tz, 0, 0, 1);

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    samples.push({
      s: t * len,
      x: x0 + dx * t,
      y: y0 + dy * t,
      z: z0 + dz * t,
      tx,
      ty,
      tz,
      ux: 0,
      uy: 0,
      uz: 1,
      rx: r.rx,
      ry: r.ry,
      rz: r.rz,
      pitchRad: Math.asin(Math.max(-1, Math.min(1, tz))),
      rollRad: 0,
      curvVert: 0,
      curvHoriz: 0,
    });
  }
  return samples;
}

function makeMinimalCoaster(
  id: string,
  pieces: PlacedTrackPiece[],
  leadCar?: { x: number; y: number; z: number },
): CoasterRuntime {
  const cfg = COASTER_TYPES.wooden;
  return {
    id,
    name: `Coaster ${id}`,
    type: 'wooden',
    status: 'testing',
    colors: { ...cfg.defaultColors },
    operatingConfig: {
      numTrains: 1,
      numCarsPerTrain: 4,
      mode: 'continuous',
      liftSpeedMph: 5,
      useCableLift: false,
      loadRule: 'any',
      minWaitSec: 5,
      maxWaitSec: 30,
      ticketPriceCents: 200,
    },
    origin: { x: 10, y: 10, z: 0, heading: 0, slope: 0, bank: 0 },
    pieces,
    isCircuitClosed: true,
    stationLengthTiles: 3,
    totalLengthM: 120,
    blockZones: [],
    trains: leadCar
      ? [
          {
            id: 0,
            status: 'travelling',
            headS: 10,
            speedMs: 12,
            accelMs2: 0,
            riders: 8,
            vertG: 1,
            latG: 0,
            longG: 0,
            cars: [
              {
                x: leadCar.x,
                y: leadCar.y,
                z: leadCar.z,
                tx: 1,
                ty: 0,
                tz: 0,
                ux: 0,
                uy: 0,
                uz: 1,
                pitchRad: 0,
                rollRad: 0,
              },
            ],
            stallTimerSec: 0,
            dwellTimerSec: 0,
            currentBlockIdx: 0,
          },
        ]
      : [],
    crashParticles: [],
    crashed: false,
    crashReason: null,
    stalled: false,
    ratings: null,
    telemetry: {
      lengthM: 120,
      durationSec: 20,
      maxSpeedMs: 20,
      avgSpeedMs: 12,
      maxPosVertG: 2.5,
      maxNegVertG: -0.3,
      maxLatG: 0.8,
      numDrops: 2,
      highestDropWz: 12,
      numInversions: 0,
      numHelices: 0,
      airTimeSec: 0.5,
      flatTurns: 2,
      bankedTurns: 2,
      slopedTurns: 0,
      shelteredLengthM: 0,
      numShelteredSections: 0,
      bankedUnderShelter: false,
      proximityScore: 0,
      numCarsPerTrain: 4,
      currentSpeedMs: 12,
      currentVertG: 1,
      currentLatG: 0,
      currentLongG: 0,
      hasCompletedLap: false,
    },
    economy: {
      ticketPriceCents: 200,
      rideValueCents: null,
      maxWillingPriceCents: null,
      goodValuePriceCents: null,
      ageMonths: 0,
      agePhase: 'brand_new',
      ageMultiplierLabel: '+$3',
      everBeenOpened: false,
      totalBuildCostCents: 0,
      hourlyUpkeepCents: 0,
      incomePerHourCents: 0,
      profitPerHourCents: 0,
      lifetimeRevenueCents: 0,
      lifetimeUpkeepCents: 0,
      lifetimeProfitCents: 0,
      totalGuestsServed: 0,
      customerHistory10: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      customerBucketElapsedSec: 0,
      elapsedOpenSec: 0,
      throughputPerHour: 0,
      queueGuestIds: [],
      maxQueueCapacity: 80,
      averageSatisfactionPct: 80,
      reliabilityPct: 100,
      inspectionIntervalMin: 30,
      timeSinceInspectionSec: 0,
      breakdown: 'none',
      breakdownRepairTimerSec: 0,
      crashPenaltyCounter: 0,
      totalCrashesEver: 0,
      thoughts: [],
    },
  };
}

function makePiece(
  index: number,
  samples: TrackSample[],
  entry: TrackCursor = { x: 10, y: 10, z: 0, heading: 0, slope: 0, bank: 0 },
  exit: TrackCursor = { x: 11, y: 10, z: 0, heading: 0, slope: 0, bank: 0 },
): PlacedTrackPiece {
  return {
    id: `p_${index}`,
    index,
    type: 'straight',
    entry,
    exit,
    chainLift: false,
    costCents: 3750,
    lengthM: 3,
    startS: index * 3,
    samples,
    voxels: [],
  };
}

describe('projection.ts — 2:1 Dimetric Projection, Rotation & Picking (REND-01)', () => {
  it('enforces exact classic RCT 2:1 dimetric scale constants', () => {
    expect(TILE_W).toBe(64);
    expect(TILE_H).toBe(32);
    expect(STEP_Z).toBe(8);
    expect(HALF_TILE_W).toBe(32);
    expect(HALF_TILE_H).toBe(16);
    expect(TILE_W / TILE_H).toBe(2);

    const cam = createCamera(32);
    const origin = worldToScreen(16, 16, 0, cam, 32);
    const stepX = worldToScreen(17, 16, 0, cam, 32);
    const stepY = worldToScreen(16, 17, 0, cam, 32);
    const stepZ = worldToScreen(16, 16, 1, cam, 32);

    expect(stepX.sx - origin.sx).toBeCloseTo(32, 9);
    expect(stepX.sy - origin.sy).toBeCloseTo(16, 9);
    expect(stepY.sx - origin.sx).toBeCloseTo(-32, 9);
    expect(stepY.sy - origin.sy).toBeCloseTo(16, 9);
    expect(stepZ.sx - origin.sx).toBeCloseTo(0, 9);
    expect(stepZ.sy - origin.sy).toBeCloseTo(-8, 9);
  });

  it('normalizes arbitrary/negative rotations and round-trips rotateWorldToCamera <-> unrotateCameraToWorld', () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(4)).toBe(0);
    expect(normalizeRotation(-1)).toBe(3);
    expect(normalizeRotation(-5)).toBe(3);
    expect(normalizeRotation(7)).toBe(3);
    expect(normalizeRotation(100)).toBe(0);
    expect(normalizeRotation(Number.NaN)).toBe(0);

    const testRotations = [-5, -1, 0, 1, 2, 3, 4, 7, 100];
    const pivots = [
      [16, 16],
      [15.5, 15.5],
    ] as const;
    const points = [
      [0, 0],
      [10.25, 21.75],
      [31.9, 0.1],
      [16, 16],
    ] as const;

    for (const [cx, cy] of pivots) {
      for (const rot of testRotations) {
        for (const [wx, wy] of points) {
          const r = rotateWorldToCamera(wx, wy, cx, cy, rot);
          const back = unrotateCameraToWorld(r.rx, r.ry, cx, cy, rot);
          expect(back.wx).toBeCloseTo(wx, 9);
          expect(back.wy).toBeCloseTo(wy, 9);
        }
      }
    }

    // 4 consecutive 90° rotations restore original vector identically
    let px = 11.4;
    let py = 23.8;
    for (let step = 0; step < 4; step++) {
      const r = rotateWorldToCamera(px, py, 16, 16, 1);
      px = 16 + r.rx;
      py = 16 + r.ry;
    }
    expect(px).toBeCloseTo(11.4, 9);
    expect(py).toBeCloseTo(23.8, 9);
  });

  it('round-trips worldToScreen <-> screenToWorldPlane to < 1e-9 across all 4 rotations, zooms, elevations, and fractional coords', () => {
    const mapSize = 32;
    const zooms = [0.45, 1.0, 1.85, 2.75];
    const elevations = [0, 4, 16, 48];
    const viewports: Array<ViewportSize | undefined> = [IPHONE_15_VP, undefined];
    const worldPoints = [
      [0.5, 0.5],
      [12.37, 19.83],
      [31.25, 4.6],
      [16.0, 16.0],
    ] as const;

    for (const rotation of ALL_ROTATIONS) {
      for (const zoom of zooms) {
        const cam: CameraState = {
          ...createCamera(mapSize),
          x: 12.3,
          y: 19.7,
          zoom,
          rotation,
        };
        for (const vp of viewports) {
          for (const wz of elevations) {
            for (const [wx, wy] of worldPoints) {
              const s = worldToScreen(wx, wy, wz, cam, mapSize, vp);
              const inv = screenToWorldPlane(s.sx, s.sy, wz, cam, mapSize, vp);
              expect(inv.wx).toBeCloseTo(wx, 9);
              expect(inv.wy).toBeCloseTo(wy, 9);
            }
          }
        }
      }
    }
  });

  it('projects tile diamonds in consistent top/right/bottom/left screen order across all 4 rotations', () => {
    for (const rotation of ALL_ROTATIONS) {
      const cam: CameraState = { ...createCamera(32), rotation };
      const d = projectTileDiamond(14, 12, 4, cam, 32, IPHONE_15_VP);
      expect(d.top.sy).toBeLessThan(d.bottom.sy);
      expect(d.left.sx).toBeLessThan(d.right.sx);
      expect(d.top.sx).toBeCloseTo(d.bottom.sx, 9);
      expect(d.left.sy).toBeCloseTo(d.right.sy, 9);
    }
  });

  it('picks flat terrain tiles accurately across all 4 rotations and returns null out-of-bounds', () => {
    const terrain = makeFlatTerrain(32, 0);
    const sampleTiles = [
      [0, 0],
      [15, 16],
      [31, 31],
      [7, 24],
    ] as const;

    for (const rotation of ALL_ROTATIONS) {
      const cam: CameraState = { ...createCamera(32), rotation, zoom: 1.1 };
      for (const [tx, ty] of sampleTiles) {
        const pt = worldToScreen(tx + 0.5, ty + 0.5, 0, cam, 32, IPHONE_15_VP);
        const hit = screenToTerrainTile(pt.sx, pt.sy, terrain, cam, IPHONE_15_VP);
        expect(hit).toEqual({ x: tx, y: ty, z: 0 });
      }
      // Out of bounds
      const oob = worldToScreen(-3.5, -3.5, 0, cam, 32, IPHONE_15_VP);
      expect(screenToTerrainTile(oob.sx, oob.sy, terrain, cam, IPHONE_15_VP)).toBeNull();
    }
  });

  it('handles elevated plateau occlusion, cliff face occlusion, valleys, and X-major terrainZ[x][y] indexing', () => {
    // 1. Elevated plateau occlusion + front cliff skirt picking across all 4 rotations
    const plateau = makeFlatTerrain(32, 0);
    plateau.terrainZ[10]![10] = 10;

    for (const rotation of ALL_ROTATIONS) {
      const cam: CameraState = { ...createCamera(32), x: 10.5, y: 10.5, rotation, zoom: 1.2 };
      // Tapping projected top center of (10, 10, z=10)
      const topCenter = worldToScreen(10.5, 10.5, 10, cam, 32, IPHONE_15_VP);
      expect(
        screenToTerrainTile(topCenter.sx, topCenter.sy, plateau, cam, IPHONE_15_VP),
      ).toEqual({ x: 10, y: 10, z: 10 });

      // Tapping midpoint of front cliff skirt (z=5 on the front corner vertical edge)
      const cliffCorner =
        rotation === 0
          ? [11, 11]
          : rotation === 1
            ? [10, 11]
            : rotation === 2
              ? [10, 10]
              : [11, 10];
      const cliffPt = worldToScreen(cliffCorner[0]!, cliffCorner[1]!, 5, cam, 32, IPHONE_15_VP);
      expect(
        screenToTerrainTile(cliffPt.sx, cliffPt.sy, plateau, cam, IPHONE_15_VP),
      ).toEqual({ x: 10, y: 10, z: 10 });
    }

    // 2. Valley floor visibility surrounded by z=6 rim
    const valley = makeFlatTerrain(16, 6);
    for (let x = 5; x <= 10; x++) {
      for (let y = 5; y <= 10; y++) {
        valley.terrainZ[x]![y] = 0;
      }
    }
    const vCam: CameraState = { ...createCamera(16), x: 8, y: 8, zoom: 1.0, rotation: 0 };
    const floorPt = worldToScreen(7.5, 7.5, 0, vCam, 16, IPHONE_15_VP);
    expect(screenToTerrainTile(floorPt.sx, floorPt.sy, valley, vCam, IPHONE_15_VP)).toEqual({
      x: 7,
      y: 7,
      z: 0,
    });
    const rimPt = worldToScreen(12.5, 12.5, 6, vCam, 16, IPHONE_15_VP);
    expect(screenToTerrainTile(rimPt.sx, rimPt.sy, valley, vCam, IPHONE_15_VP)).toEqual({
      x: 12,
      y: 12,
      z: 6,
    });

    // 3. Asymmetric X-major terrainZ[x][y] indexing check
    const asym = makeFlatTerrain(20, 0);
    asym.terrainZ[12]![6] = 8;
    const aCam: CameraState = { ...createCamera(20), x: 10, y: 10, zoom: 1.0, rotation: 0 };
    const raisedPt = worldToScreen(12.5, 6.5, 8, aCam, 20, IPHONE_15_VP);
    const flatSwapPt = worldToScreen(6.5, 12.5, 0, aCam, 20, IPHONE_15_VP);
    expect(screenToTerrainTile(raisedPt.sx, raisedPt.sy, asym, aCam, IPHONE_15_VP)).toEqual({
      x: 12,
      y: 6,
      z: 8,
    });
    expect(screenToTerrainTile(flatSwapPt.sx, flatSwapPt.sy, asym, aCam, IPHONE_15_VP)).toEqual({
      x: 6,
      y: 12,
      z: 0,
    });
  });

  it('picks elevated track pieces, handles empty-samples fallback, front-to-back occlusion, and parallel track disambiguation', () => {
    const cam: CameraState = { ...createCamera(32), x: 10, y: 10, zoom: 1.0, rotation: 0 };

    // 1. Sampled elevated track hit & out-of-range miss
    const p0 = makePiece(0, makeLinearSamples(10, 10.5, 12, 11, 10.5, 12, 4));
    const p1 = makePiece(1, makeLinearSamples(11, 10.5, 12, 12, 10.5, 12, 4));
    const c1 = makeMinimalCoaster('c1', [p0, p1]);

    const hitScreen = worldToScreen(11.5, 10.5, 12, cam, 32, IPHONE_15_VP);
    const res = pickTrackPiece(hitScreen.sx, hitScreen.sy + 5, [c1], cam, 32, 16, IPHONE_15_VP);
    expect(res).not.toBeNull();
    expect(res?.coasterId).toBe('c1');
    expect(res?.pieceIndex).toBe(1);
    expect(res?.distancePx).toBeLessThanOrEqual(6);

    const miss = pickTrackPiece(hitScreen.sx, hitScreen.sy + 40, [c1], cam, 32, 16, IPHONE_15_VP);
    expect(miss).toBeNull();

    // 2. Empty-samples fallback across all 4 headings
    const headings = [0, 1, 2, 3] as const;
    for (const h of headings) {
      const entry = { x: 12, y: 12, z: 6, heading: h, slope: 0 as const, bank: 0 as const };
      const exit = {
        x: h === 0 ? 13 : h === 2 ? 11 : 12,
        y: h === 1 ? 13 : h === 3 ? 11 : 12,
        z: 6,
        heading: h,
        slope: 0 as const,
        bank: 0 as const,
      };
      const emptyPiece = makePiece(7, [], entry, exit);
      const cEmpty = makeMinimalCoaster('empty', [emptyPiece]);
      const e0 = cursorToWorldEdgePoint(entry);
      const e1 = cursorToWorldEdgePoint(exit);
      const mid = worldToScreen(
        (e0.x + e1.x) * 0.5,
        (e0.y + e1.y) * 0.5,
        6,
        cam,
        32,
        IPHONE_15_VP,
      );
      const pick = pickTrackPiece(mid.sx, mid.sy, [cEmpty], cam, 32, 16, IPHONE_15_VP);
      expect(pick?.coasterId).toBe('empty');
      expect(pick?.pieceIndex).toBe(7);
    }

    // 3. Front-to-back occlusion: foreground high bridge visually overlapping background low track
    // At rot=0, shifting (+3, +3, +12) keeps exact same screen point:
    // dRx-dRy = 0, dRx+dRy = +6 => +96px Y, -12*8 = -96px Y => identical (sx, sy)!
    const lowBack = makeMinimalCoaster('low_back', [
      makePiece(0, makeLinearSamples(7, 7.5, 0, 8, 7.5, 0, 4)),
    ]);
    const highFront = makeMinimalCoaster('high_front', [
      makePiece(3, makeLinearSamples(10, 10.5, 12, 11, 10.5, 12, 4)),
    ]);
    const crossPt = worldToScreen(10.5, 10.5, 12, cam, 32, IPHONE_15_VP);
    const crossBackCheck = worldToScreen(7.5, 7.5, 0, cam, 32, IPHONE_15_VP);
    expect(crossPt.sx).toBeCloseTo(crossBackCheck.sx, 9);
    expect(crossPt.sy).toBeCloseTo(crossBackCheck.sy, 9);

    const occPick = pickTrackPiece(
      crossPt.sx,
      crossPt.sy,
      [lowBack, highFront],
      cam,
      32,
      16,
      IPHONE_15_VP,
    );
    expect(occPick?.coasterId).toBe('high_front');
    expect(occPick?.pieceIndex).toBe(3);

    // 4. Nearby parallel non-overlapping tracks: direct tap on background track is NOT stolen
    const bgParallel = makeMinimalCoaster('bg_parallel', [
      makePiece(0, makeLinearSamples(10, 10.0, 0, 12, 10.0, 0, 4)),
    ]);
    const fgParallel = makeMinimalCoaster('fg_parallel', [
      makePiece(0, makeLinearSamples(10, 10.5, 0, 12, 10.5, 0, 4)),
    ]);
    const bgTap = worldToScreen(11, 10.0, 0, cam, 32, IPHONE_15_VP);
    const fgRef = worldToScreen(11, 10.5, 0, cam, 32, IPHONE_15_VP);
    expect(Math.hypot(bgTap.sx - fgRef.sx, bgTap.sy - fgRef.sy)).toBeGreaterThan(10);

    const parallelPick = pickTrackPiece(
      bgTap.sx,
      bgTap.sy,
      [fgParallel, bgParallel],
      cam,
      32,
      18,
      IPHONE_15_VP,
    );
    expect(parallelPick?.coasterId).toBe('bg_parallel');
  });

  it('maintains strict weak-order permutation invariance in pickTrackPiece across near-tie 1e-6 triples (direct and non-direct)', () => {
    const cam: CameraState = { ...createCamera(32), x: 16, y: 16, zoom: 1.0, rotation: 0 };

    // 1. Direct-hit near-tie triple: depth steps of 0.8e-6 (adjacent <= 1e-6, outer > 1e-6)
    //    with opposing z values (A highest z, C lowest z) that previously formed an A<B<C<A cycle.
    const directA = makeMinimalCoaster('A', [
      makePiece(0, makeLinearSamples(15, 16.0, 12.0, 17, 16.0, 12.0, 4)),
    ]);
    const directB = makeMinimalCoaster('B', [
      makePiece(0, makeLinearSamples(15, 16.0 + 0.8e-6, 11.9, 17, 16.0 + 0.8e-6, 11.9, 4)),
    ]);
    const directC = makeMinimalCoaster('C', [
      makePiece(0, makeLinearSamples(15, 16.0 + 1.6e-6, 11.8, 17, 16.0 + 1.6e-6, 11.8, 4)),
    ]);

    const directTap = worldToScreen(16, 16.0, 12.0, cam, 32, IPHONE_15_VP);
    const directOrders: readonly (readonly CoasterRuntime[])[] = [
      [directA, directB, directC],
      [directB, directC, directA],
      [directC, directB, directA],
    ];
    const directWinners = directOrders.map(
      (order) =>
        pickTrackPiece(directTap.sx, directTap.sy, order, cam, 32, 16, IPHONE_15_VP)?.coasterId,
    );
    expect(directWinners[0]).toBe('C');
    expect(directWinners[1]).toBe(directWinners[0]);
    expect(directWinners[2]).toBe(directWinners[0]);

    // 2. Non-direct-hit near-tie triple (distancePx in (directBandPx=6, hitRadiusPx=16]):
    //    distancePx steps of 0.8e-6 px with opposing depth (+2e-6 per step) that previously cycled FA<FB<FC<FA.
    const basePt = worldToScreen(16, 16.0, 12.0, cam, 32, IPHONE_15_VP);
    const tapY = basePt.sy - 10; // 10 px above track (> 6 px directBandPx, <= 16 px hitRadiusPx)
    const farA = makeMinimalCoaster('FA', [
      makePiece(0, makeLinearSamples(15, 16.0, 12.0, 17, 16.0, 12.0, 4)),
    ]);
    const farB = makeMinimalCoaster('FB', [
      makePiece(
        0,
        makeLinearSamples(
          15 + 1e-6,
          16.0 + 1e-6,
          12.0 + 3.9e-6,
          17 + 1e-6,
          16.0 + 1e-6,
          12.0 + 3.9e-6,
          4,
        ),
      ),
    ]);
    const farC = makeMinimalCoaster('FC', [
      makePiece(
        0,
        makeLinearSamples(
          15 + 2e-6,
          16.0 + 2e-6,
          12.0 + 7.8e-6,
          17 + 2e-6,
          16.0 + 2e-6,
          12.0 + 7.8e-6,
          4,
        ),
      ),
    ]);

    const farOrders: readonly (readonly CoasterRuntime[])[] = [
      [farA, farB, farC],
      [farB, farC, farA],
      [farC, farB, farA],
    ];
    const farWinners = farOrders.map(
      (order) =>
        pickTrackPiece(basePt.sx, tapY, order, cam, 32, 16, IPHONE_15_VP)?.coasterId,
    );
    expect(farWinners[0]).toBe('FA');
    expect(farWinners[1]).toBe(farWinners[0]);
    expect(farWinners[2]).toBe(farWinners[0]);
  });

  it('picks rot=2 back-edge floating-point boundaries accurately and returns null on non-finite screen coords', () => {
    const terrain = makeFlatTerrain(32, 0);
    terrain.terrainZ[8]![8] = 12;

    const cam: CameraState = {
      ...createCamera(32),
      x: 8.5,
      y: 8.5,
      rotation: 2,
      zoom: 1.35,
    };

    // Back edge x = 9.0 - 1e-15 in rot=2 (no front cliff skirt on x = 9)
    for (let i = 0; i < 10; i++) {
      const wy = 8.05 + i * 0.09;
      const pt = worldToScreen(9.0 - 1e-15, wy, 12, cam, 32, IPHONE_15_VP);
      expect(screenToTerrainTile(pt.sx, pt.sy, terrain, cam, IPHONE_15_VP)).toEqual({
        x: 8,
        y: 8,
        z: 12,
      });
    }

    // Back edge y = 9.0 - 1e-15 in rot=2
    const ptBackY = worldToScreen(8.5, 9.0 - 1e-15, 12, cam, 32, IPHONE_15_VP);
    expect(screenToTerrainTile(ptBackY.sx, ptBackY.sy, terrain, cam, IPHONE_15_VP)).toEqual({
      x: 8,
      y: 8,
      z: 12,
    });

    // Non-finite sx/sy return null cleanly on both elevated and flat terrain
    expect(screenToTerrainTile(Number.NaN, 200, terrain, cam, IPHONE_15_VP)).toBeNull();
    expect(screenToTerrainTile(200, Number.POSITIVE_INFINITY, terrain, cam, IPHONE_15_VP)).toBeNull();
    expect(screenToTerrainTile(Number.NEGATIVE_INFINITY, 200, makeFlatTerrain(32, 0), cam, IPHONE_15_VP)).toBeNull();
  });
});

describe('camera.ts — Pan, Zoom, Rotation, Follow-Train & Adaptive DPR (REND-02)', () => {
  it('initializes centered camera with valid zoom bounds', () => {
    const cDefault = createCamera(32);
    expect(cDefault.x).toBe(16);
    expect(cDefault.y).toBe(16);
    expect(cDefault.zoom).toBe(DEFAULT_ZOOM);
    expect(cDefault.rotation).toBe(0);
    expect(cDefault.followCoasterId).toBeNull();

    const cPhone = createCamera(32, 393, 852);
    expect(cPhone.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
    expect(cPhone.zoom).toBeLessThanOrEqual(MAX_ZOOM);
  });

  it('pans projected world points by exact (+dx, +dy) across all 4 rotations and clamps to map bounds', () => {
    const mapSize = 32;
    const dx = 47;
    const dy = -29;

    for (const rotation of ALL_ROTATIONS) {
      for (const zoom of [0.6, 1.0, 2.2]) {
        const cam: CameraState = { ...createCamera(mapSize), rotation, zoom };
        const before = worldToScreen(14.2, 18.7, 0, cam, mapSize, IPHONE_15_VP);
        const panned = panCamera(cam, dx, dy, mapSize);
        const after = worldToScreen(14.2, 18.7, 0, panned, mapSize, IPHONE_15_VP);
        expect(after.sx - before.sx).toBeCloseTo(dx, 6);
        expect(after.sy - before.sy).toBeCloseTo(dy, 6);
      }
    }

    // Huge pan clamps strictly to [-PAN_BOUNDS_MARGIN, mapSize + PAN_BOUNDS_MARGIN]
    const extreme = panCamera(createCamera(32), -99999, -99999, 32);
    expect(extreme.x).toBeLessThanOrEqual(32 + PAN_BOUNDS_MARGIN);
    expect(extreme.y).toBeLessThanOrEqual(32 + PAN_BOUNDS_MARGIN);
    const extremeNeg = panCamera(createCamera(32), 99999, 99999, 32);
    expect(extremeNeg.x).toBeGreaterThanOrEqual(-PAN_BOUNDS_MARGIN);
    expect(extremeNeg.y).toBeGreaterThanOrEqual(-PAN_BOUNDS_MARGIN);
  });

  it('clamps zoom strictly to [0.45, 2.75] and preserves off-center anchor invariance across all 4 rotations', () => {
    const mapSize = 32;
    const anchorSx = 112;
    const anchorSy = 268;

    for (const rotation of ALL_ROTATIONS) {
      const cam: CameraState = { ...createCamera(mapSize), rotation, zoom: 1.0 };
      const worldUnderAnchor = screenToWorldPlane(
        anchorSx,
        anchorSy,
        0,
        cam,
        mapSize,
        IPHONE_15_VP,
      );

      for (const factor of [1.45, 0.72]) {
        const zoomed = zoomCameraAt(
          cam,
          factor,
          anchorSx,
          anchorSy,
          IPHONE_15_VP.width,
          IPHONE_15_VP.height,
          mapSize,
        );
        const after = worldToScreen(
          worldUnderAnchor.wx,
          worldUnderAnchor.wy,
          0,
          zoomed,
          mapSize,
          IPHONE_15_VP,
        );
        expect(after.sx).toBeCloseTo(anchorSx, 6);
        expect(after.sy).toBeCloseTo(anchorSy, 6);
      }
    }

    // Clamp checks + zero drift when already at limit
    const maxCam = zoomCameraAt(createCamera(32), 100, 100, 100, 393, 852, 32);
    expect(maxCam.zoom).toBe(MAX_ZOOM);
    const maxAgain = zoomCameraAt(maxCam, 2.0, 50, 50, 393, 852, 32);
    expect(maxAgain).toBe(maxCam);

    const minCam = zoomCameraAt(createCamera(32), 0.01, 100, 100, 393, 852, 32);
    expect(minCam.zoom).toBe(MIN_ZOOM);
    const minAgain = zoomCameraAt(minCam, 0.5, 50, 50, 393, 852, 32);
    expect(minAgain).toBe(minCam);
  });

  it('rotates CW/CCW with exact 0.0 px drift at focus point and 4x cyclic identity', () => {
    let cam: CameraState = { ...createCamera(32), x: 13.4, y: 18.6, zoom: 1.35 };
    const init = cam;

    for (let i = 0; i < 4; i++) {
      const center = worldToScreen(cam.x, cam.y, 0, cam, 32, IPHONE_15_VP);
      expect(center.sx).toBeCloseTo(IPHONE_15_VP.width * 0.5, 9);
      expect(center.sy).toBeCloseTo(IPHONE_15_VP.height * 0.5, 9);
      cam = rotateCameraCW(cam);
    }
    expect(cam).toEqual(init);

    const cwThenCcw = rotateCameraCCW(rotateCameraCW(init));
    expect(cwThenCcw).toEqual(init);
  });

  it('centers elevated targets to exact viewport center across all 4 rotations and zooms', () => {
    const mapSize = 32;
    for (const rotation of ALL_ROTATIONS) {
      for (const zoom of [0.6, 1.0, 2.2]) {
        const cam: CameraState = { ...createCamera(mapSize), rotation, zoom };
        const centered = centerCameraOn(
          cam,
          12,
          8,
          24,
          mapSize,
          IPHONE_15_VP.width,
          IPHONE_15_VP.height,
        );
        const pt = worldToScreen(12, 8, 24, centered, mapSize, IPHONE_15_VP);
        expect(pt.sx).toBeCloseTo(IPHONE_15_VP.width * 0.5, 6);
        expect(pt.sy).toBeCloseTo(IPHONE_15_VP.height * 0.5, 6);
      }
    }
  });

  it('smoothly converges Follow-Train camera onto elevated lead car and safely no-ops when inactive', () => {
    const terrain = makeFlatTerrain(32, 0);
    const coaster = makeMinimalCoaster('c_follow', [], { x: 22, y: 9, z: 16 });
    const snapshot: RenderSnapshot = {
      simTimeSeconds: 10,
      terrain,
      coasters: [coaster],
      selectedCoasterId: 'c_follow',
      selectedPieceIndex: null,
      buildCursor: null,
      ghostPreview: null,
    };

    // Inactive no-op
    const idleCam = createCamera(32);
    expect(updateFollowTrainCamera(idleCam, snapshot, 1 / 60, 393, 852)).toBe(idleCam);

    // Active monotonic convergence
    let cam: CameraState = { ...idleCam, followCoasterId: 'c_follow' };
    const distToCenter = (c: CameraState): number => {
      const p = worldToScreen(22, 9, 16, c, 32, IPHONE_15_VP);
      return Math.hypot(p.sx - IPHONE_15_VP.width * 0.5, p.sy - IPHONE_15_VP.height * 0.5);
    };
    let prevDist = distToCenter(cam);
    for (let i = 0; i < 60; i++) {
      cam = updateFollowTrainCamera(cam, snapshot, 1 / 60, 393, 852);
      const nextDist = distToCenter(cam);
      expect(nextDist).toBeLessThanOrEqual(prevDist + 1e-9);
      prevDist = nextDist;
    }
    expect(prevDist).toBeLessThan(1.0);
  });

  it('computes adaptive DPR capped at 3x with slow-frame downgrade protection', () => {
    expect(computeEffectiveDpr(4, false, 10)).toBe(MAX_DPR);
    expect(computeEffectiveDpr(3, false, 10)).toBe(3);
    expect(computeEffectiveDpr(3, true, 20)).toBe(2);
    expect(computeEffectiveDpr(3, false, 32)).toBe(2);
    expect(computeEffectiveDpr(0, false)).toBe(1);
    expect(computeEffectiveDpr(-2, false)).toBe(1);
    expect(computeEffectiveDpr(Number.NaN, false)).toBe(1);
  });
});

describe('Pure Render Helper Invariants (terrain, 3D frame, heat, elevation)', () => {
  it('validates left-handed R = normalize(U x T), SI-to-world frame offset, terrain hash, heat gradient & elevation formatting', () => {
    // Heading 0 (+X East) with U = (0,0,1) => Right = (0, +1, 0) South
    const r0 = computeRightVector(1, 0, 0, 0, 0, 1);
    expect(r0.rx).toBeCloseTo(0, 9);
    expect(r0.ry).toBeCloseTo(1, 9);
    expect(r0.rz).toBeCloseTo(0, 9);

    // SI meters -> world coords (3.0m/tile, 0.75m/wz)
    const w = offsetFrameToWorld(10, 10, 4, 1, 0, 0, 0, 1, 0, 0, 0, 1, 3.0, 1.5, -1.2);
    expect(w.wx).toBeCloseTo(11.0, 9);
    expect(w.wy).toBeCloseTo(10.5, 9);
    expect(w.wz).toBeCloseTo(2.4, 9); // 4 - 1.6

    // Terrain lookup & deterministic hash
    const t = makeFlatTerrain(8, 2);
    expect(getTerrainZ(t, -5, 99)).toBe(2);
    const h1 = computeTerrainHash(t);
    t.terrainZ[3]![4] = 6;
    const h2 = computeTerrainHash(t);
    expect(h2).not.toBe(h1);
    expect(getTerrainZ(t, 3, 4)).toBe(6);

    // G-force heat gradient endpoints
    expect(getGForceHeatColor(0)).toBe('rgb(34,211,238)');
    expect(getGForceHeatColor(1)).toBe('rgb(239,68,68)');

    // Elevation formatting
    expect(formatElevation(18, 'imperial')).toBe('45 ft');
    expect(formatElevation(18, 'metric')).toBe('13.5 m');
    expect(formatElevation(16, 'metric')).toBe('12 m');
  });
});

describe('Resilience Regressions — Camera NaN/0 Guards & IsoCanvasController Null-Snapshot / rAF Survival', () => {
  it('guards panCamera and zoomCameraAt against zero/non-finite zoom and viewport dimensions', () => {
    const validCam = createCamera(32);
    const badZoomCam: CameraState = { ...validCam, zoom: 0 };
    const nanZoomCam: CameraState = { ...validCam, zoom: Number.NaN };

    expect(panCamera(badZoomCam, 20, -15, 32)).toBe(badZoomCam);
    expect(panCamera(nanZoomCam, 20, -15, 32)).toBe(nanZoomCam);
    expect(zoomCameraAt(badZoomCam, 1.25, 100, 100, 393, 852, 32)).toBe(badZoomCam);
    expect(zoomCameraAt(nanZoomCam, 1.25, 100, 100, 393, 852, 32)).toBe(nanZoomCam);
    expect(zoomCameraAt(validCam, 1.25, 100, 100, Number.NaN, 852, 32)).toBe(validCam);
    expect(zoomCameraAt(validCam, 1.25, 100, 100, 393, Number.POSITIVE_INFINITY, 32)).toBe(
      validCam,
    );
  });

  it('guards panCamera and zoomCameraAt against huge-finite 1e308 overflow cancellation (zero NaN)', () => {
    const base = createCamera(32);

    const smallZoomPan: CameraState = { ...base, zoom: 0.01 };
    const pannedOverflow = panCamera(smallZoomPan, 1e308, 1e308, 32);
    expect(Number.isFinite(pannedOverflow.x)).toBe(true);
    expect(Number.isFinite(pannedOverflow.y)).toBe(true);
    expect(pannedOverflow).toBe(smallZoomPan);

    const smallZoomAt: CameraState = { ...base, zoom: 0.001 };
    const zoomedOverflow = zoomCameraAt(smallZoomAt, 1.0, 1e308, 1e308, 393, 852, 32);
    expect(Number.isFinite(zoomedOverflow.x)).toBe(true);
    expect(Number.isFinite(zoomedOverflow.y)).toBe(true);
    expect(Number.isFinite(zoomedOverflow.zoom)).toBe(true);
    expect(zoomedOverflow).toBe(smallZoomAt);

    // Pre-existing non-finite camera coordinates are rejected without mutating further
    const nanCam: CameraState = { ...base, x: Number.NaN };
    expect(panCamera(nanCam, 10, 10, 32)).toBe(nanCam);
    expect(zoomCameraAt(nanCam, 1.25, 100, 100, 393, 852, 32)).toBe(nanCam);
  });

  it('survives null/undefined snapshots across constructor, renderFrame, camera controls, pointer/wheel events, and keeps rAF alive', () => {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const rafQueue: Array<(t: number) => void> = [];
    const origRaf = globalThis.requestAnimationFrame;
    const origCaf = globalThis.cancelAnimationFrame;

    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;

    const fakeCtx = new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (prop === 'canvas') return fakeCanvas;
          return () => {};
        },
      },
    );

    const fakeCanvas = {
      width: 393,
      height: 852,
      clientWidth: 393,
      clientHeight: 852,
      style: {} as Record<string, string>,
      parentElement: null,
      getContext: () => fakeCtx,
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 393,
        height: 852,
        right: 393,
        bottom: 852,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
      setPointerCapture: () => {},
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
    } as unknown as HTMLCanvasElement;

    let snapMode: 'null' | 'throw' = 'null';
    const ctrl = new IsoCanvasController({
      canvas: fakeCanvas,
      getSnapshot: () => {
        if (snapMode === 'throw') {
          throw new Error('transient snapshot error');
        }
        return null as unknown as RenderSnapshot;
      },
      onTileTap: () => {},
      onTrackTap: () => {},
    });

    try {
      // Null snapshot in constructor defaulted mapSize cleanly
      const initCam = ctrl.getCameraState();
      expect(Number.isFinite(initCam.x)).toBe(true);
      expect(Number.isFinite(initCam.y)).toBe(true);
      expect(Number.isFinite(initCam.zoom)).toBe(true);

      // Direct renderFrame and camera controls do not throw on null snapshot
      expect(() => ctrl.renderFrame(16)).not.toThrow();
      expect(() => ctrl.zoomIn()).not.toThrow();
      expect(() => ctrl.zoomOut()).not.toThrow();
      expect(() => ctrl.centerOn(10, 10, 0)).not.toThrow();

      // Pointer move, tap, and wheel do not throw on null snapshot
      const dispatch = (type: string, ev: unknown) => {
        for (const fn of listeners.get(type) ?? []) {
          fn(ev);
        }
      };
      expect(() => {
        dispatch('pointerdown', {
          pointerId: 1,
          clientX: 100,
          clientY: 100,
          pointerType: 'touch',
          button: 0,
        });
        dispatch('pointermove', {
          pointerId: 1,
          clientX: 102,
          clientY: 102,
          pointerType: 'touch',
          button: 0,
        });
        dispatch('pointerup', {
          pointerId: 1,
          clientX: 102,
          clientY: 102,
          pointerType: 'touch',
          button: 0,
        });
        dispatch('wheel', {
          clientX: 100,
          clientY: 100,
          deltaY: -100,
          ctrlKey: false,
          preventDefault: () => {},
        });
      }).not.toThrow();

      // rAF loop reschedules even if a tick throws transiently
      expect(rafQueue.length).toBeGreaterThanOrEqual(1);
      snapMode = 'throw';
      const firstTick = rafQueue.shift()!;
      expect(() => firstTick(32)).toThrow('transient snapshot error');
      expect(rafQueue.length).toBe(1);

      // Subsequent tick with null snapshot runs cleanly and reschedules
      snapMode = 'null';
      const secondTick = rafQueue.shift()!;
      expect(() => secondTick(48)).not.toThrow();
      expect(rafQueue.length).toBe(1);
    } finally {
      ctrl.destroy();
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCaf;
    }
  });
});
