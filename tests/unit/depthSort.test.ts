import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  CameraRotation,
  CarPose,
  CrashParticle,
  PlacedTrackPiece,
  TrackSample,
} from '@engine/types';
import {
  RenderLayer,
  compareSortKeys,
  computeCarRenderWorldPos,
  computeCarSortKey,
  computeLabelSortKey,
  computeParticleSortKey,
  computeStationRoofSortKey,
  computeSupportSortKey,
  computeTileDepth,
  computeTrackSliceSortKey,
  sliceTrackPieceForDepth,
  sortRenderItems,
  sortRenderItemsInPlace,
} from '@render/depthSort';
import type { SortKey, SortableRenderItem } from '@render/depthSort';

const ALL_ROTATIONS: readonly CameraRotation[] = [0, 1, 2, 3];

function makeCar(
  x: number,
  y: number,
  z: number,
  ux = 0,
  uy = 0,
  uz = 1,
  crashed = false,
): CarPose {
  return {
    x,
    y,
    z,
    tx: 1,
    ty: 0,
    tz: 0,
    ux,
    uy,
    uz,
    pitchRad: 0,
    rollRad: 0,
    crashed,
  };
}

function makeSyntheticLoopPiece(index: number): PlacedTrackPiece {
  const samples: TrackSample[] = [];
  const count = 24;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const theta = t * Math.PI * 2;
    // Loop spans x in [10, 14], lateral y in [10.0, 11.0], apex z = 14 above base z = 2
    const x = 10 + t * 4;
    const y = 10.05 + t * 0.95;
    const z = 2 + 6 * (1 - Math.cos(theta));
    const ux = 0;
    const uy = 0;
    const uz = Math.cos(theta);
    samples.push({
      s: t * 30,
      x,
      y,
      z,
      tx: Math.cos(theta),
      ty: 0,
      tz: Math.sin(theta),
      ux,
      uy,
      uz,
      rx: 0,
      ry: 1,
      rz: 0,
      pitchRad: 0,
      rollRad: 0,
      curvVert: 0.2,
      curvHoriz: 0,
    });
  }
  return {
    id: `loop_${index}`,
    index,
    type: 'loop_l',
    entry: { x: 10, y: 10, z: 2, heading: 0, slope: 0, bank: 0 },
    exit: { x: 14, y: 11, z: 2, heading: 0, slope: 0, bank: 0 },
    chainLift: false,
    costCents: 18000,
    lengthM: 30,
    startS: 0,
    samples,
    voxels: [],
  };
}

describe('depthSort.ts — Painter Algorithm & Multi-Level Layering (REND-04)', () => {
  it('orders tiles back-to-front monotonically across all 4 camera rotations for even and odd mapSize', () => {
    for (const mapSize of [32, 31]) {
      for (const rot of ALL_ROTATIONS) {
        // Pick two tiles where b is strictly closer to camera than a
        const [aTile, bTile] =
          rot === 0
            ? [
                [8, 8],
                [12, 12],
              ]
            : rot === 1
              ? [
                  [12, 8],
                  [8, 12],
                ]
              : rot === 2
                ? [
                    [12, 12],
                    [8, 8],
                  ]
                : [
                    [8, 12],
                    [12, 8],
                  ];

        const dA = computeTileDepth(aTile[0]! + 0.2, aTile[1]! + 0.8, mapSize, rot);
        const dA2 = computeTileDepth(aTile[0]! + 0.9, aTile[1]! + 0.1, mapSize, rot);
        const dB = computeTileDepth(bTile[0]! + 0.5, bTile[1]! + 0.5, mapSize, rot);

        expect(Number.isInteger(dA)).toBe(true);
        expect(Number.isInteger(dB)).toBe(true);
        // All fractional points inside same tile share identical integer tileDepth
        expect(dA).toBe(dA2);
        expect(dA).toBeLessThan(dB);
      }
    }
  });

  it('satisfies strict weak-ordering (reflexivity, antisymmetry, transitivity) and non-mutating vs in-place sort parity', () => {
    const keys: SortKey[] = [];
    const layers = [
      RenderLayer.SUPPORT,
      RenderLayer.TRACK_BED,
      RenderLayer.TRAIN_CAR,
      RenderLayer.STATION_ROOF,
      RenderLayer.PARTICLE,
      RenderLayer.LABEL,
    ];

    for (let i = 0; i < 60; i++) {
      keys.push({
        tileDepth: (i % 5) - 2,
        z: ((i * 7) % 11) * 0.5,
        layer: layers[i % layers.length]!,
        fineDepth: ((i * 13) % 17) * 0.1,
        subOrder: i % 4,
      });
    }

    // Reflexivity & antisymmetry
    for (let i = 0; i < keys.length; i++) {
      expect(compareSortKeys(keys[i]!, keys[i]!)).toBe(0);
      for (let j = i + 1; j < keys.length; j++) {
        const ab = Math.sign(compareSortKeys(keys[i]!, keys[j]!));
        const ba = Math.sign(compareSortKeys(keys[j]!, keys[i]!));
        expect(ab).toBe(-ba);
      }
    }

    const items: SortableRenderItem<number>[] = keys.map((sortKey, idx) => ({
      sortKey,
      payload: idx,
    }));
    const snapshotBefore = items.map((x) => x.payload);

    const pureSorted = sortRenderItems(items);
    // Input array was NOT mutated
    expect(items.map((x) => x.payload)).toEqual(snapshotBefore);

    // Transitivity / monotonic non-decreasing order
    for (let i = 0; i < pureSorted.length - 1; i++) {
      expect(
        compareSortKeys(pureSorted[i]!.sortKey, pureSorted[i + 1]!.sortKey),
      ).toBeLessThanOrEqual(0);
    }

    const inPlaceCopy = [...items];
    sortRenderItemsInPlace(inPlaceCopy);
    expect(inPlaceCopy.map((x) => x.payload)).toEqual(pureSorted.map((x) => x.payload));
  });

  it('sorts all 6 RenderLayers strictly ascending on the same tile and elevation', () => {
    const mapSize = 32;
    const rot: CameraRotation = 0;
    const particle: CrashParticle = {
      id: 1,
      x: 10.5,
      y: 10.5,
      z: 4,
      vx: 0,
      vy: 0,
      vz: 0,
      ageSec: 0.1,
      maxAgeSec: 1,
      kind: 'fire',
      size: 4,
    };

    const items: SortableRenderItem<string>[] = [
      { payload: 'label', sortKey: computeLabelSortKey(10.5, 10.5, 4, mapSize, rot) },
      { payload: 'particle', sortKey: computeParticleSortKey(particle, mapSize, rot) },
      { payload: 'roof', sortKey: computeStationRoofSortKey(10, 10, 4, mapSize, rot) },
      { payload: 'car', sortKey: computeCarSortKey(makeCar(10.5, 10.5, 4), 'wooden', mapSize, rot) },
      { payload: 'track', sortKey: computeTrackSliceSortKey(10.5, 10.5, 4, mapSize, rot) },
      { payload: 'support', sortKey: computeSupportSortKey(10, 10, 4, mapSize, rot) },
    ];

    const sorted = sortRenderItems(items).map((x) => x.payload);
    expect(sorted).toEqual(['support', 'track', 'car', 'roof', 'particle', 'label']);
  });

  it('sorts Inverted coaster hanging cars UNDER overhead track when upright/banked, ABOVE spine at loop apex, and without hang offset when crashed', () => {
    const mapSize = 32;

    // 1. Upright (uz = +1) at railZ = 10 over support (z = 0) and lower sit-down coaster (z = 4)
    for (const rot of ALL_ROTATIONS) {
      const items: SortableRenderItem<string>[] = [
        { payload: 'inv_roof', sortKey: computeStationRoofSortKey(10, 10, 10, mapSize, rot) },
        { payload: 'inv_track', sortKey: computeTrackSliceSortKey(10.5, 10.5, 10, mapSize, rot) },
        {
          payload: 'inv_car',
          sortKey: computeCarSortKey(makeCar(10.5, 10.5, 10, 0, 0, 1), 'inverted', mapSize, rot),
        },
        {
          payload: 'low_car',
          sortKey: computeCarSortKey(makeCar(10.5, 10.5, 4, 0, 0, 1), 'wooden', mapSize, rot),
        },
        { payload: 'low_track', sortKey: computeTrackSliceSortKey(10.5, 10.5, 4, mapSize, rot) },
        { payload: 'support', sortKey: computeSupportSortKey(10, 10, 0, mapSize, rot) },
      ];

      const order = sortRenderItems(items).map((x) => x.payload);
      expect(order).toEqual([
        'support',
        'low_track',
        'low_car',
        'inv_car',
        'inv_track',
        'inv_roof',
      ]);
    }

    // 2. Minimum legal clearance (railZ = 2, terrainZ = 0)
    const minOrder = sortRenderItems([
      { payload: 'inv_track', sortKey: computeTrackSliceSortKey(10.5, 10.5, 2, mapSize, 0) },
      {
        payload: 'inv_car',
        sortKey: computeCarSortKey(makeCar(10.5, 10.5, 2, 0, 0, 1), 'inverted', mapSize, 0),
      },
      { payload: 'support', sortKey: computeSupportSortKey(10, 10, 0, mapSize, 0) },
    ]).map((x) => x.payload);
    expect(minOrder).toEqual(['support', 'inv_car', 'inv_track']);

    // 3. Banked 45° (uz = ~0.707): still sorts below overhead track
    const bankedCar = makeCar(10.5, 10.5, 10, 0, 0.7071, 0.7071);
    const bankedPos = computeCarRenderWorldPos(bankedCar, 'inverted');
    expect(bankedPos.z).toBeLessThan(10);
    expect(
      compareSortKeys(
        computeCarSortKey(bankedCar, 'inverted', mapSize, 0),
        computeTrackSliceSortKey(10.5, 10.5, 10, mapSize, 0),
      ),
    ).toBeLessThan(0);

    // 4. Upside-down at vertical loop apex (uz = -1, railZ = 14): car rides OUTSIDE/ABOVE spine (z = 15.6)
    const apexCar = makeCar(10.5, 10.5, 14, 0, 0, -1);
    const apexPos = computeCarRenderWorldPos(apexCar, 'inverted');
    expect(apexPos.z).toBeCloseTo(15.6, 6);
    expect(
      compareSortKeys(
        computeTrackSliceSortKey(10.5, 10.5, 14, mapSize, 0),
        computeCarSortKey(apexCar, 'inverted', mapSize, 0),
      ),
    ).toBeLessThan(0);

    // 5. Crashed Inverted car does NOT apply rail hang offset
    const crashedCar = makeCar(10.5, 10.5, 6, 0, 0, 1, true);
    expect(computeCarRenderWorldPos(crashedCar, 'inverted')).toEqual({
      x: 10.5,
      y: 10.5,
      z: 6,
    });
  });

  it('slices multi-tile interlocking loops accurately and handles empty-samples fallback', () => {
    const mapSize = 32;
    const loopPiece = makeSyntheticLoopPiece(2);
    const slices = sliceTrackPieceForDepth(loopPiece, 'c_loop', 'steel_looping', mapSize, 0);
    expect(slices).toHaveLength(23);

    // Second coaster straight track passing through the middle of the loop at (11.5, 10.5, z = 4)
    const passThroughKey = computeTrackSliceSortKey(11.5, 10.5, 4, mapSize, 0);

    // Base slice at entry (x≈10.1, y≈10.07, z≈2) sorts strictly BEFORE pass-through track
    expect(compareSortKeys(slices[0]!.sortKey, passThroughKey)).toBeLessThan(0);
    // Exit slice (x≈13.9, y≈10.97, z≈2) sorts strictly AFTER pass-through track
    expect(compareSortKeys(slices[slices.length - 1]!.sortKey, passThroughKey)).toBeGreaterThan(0);

    // Upper bridge slice sorts strictly AFTER lower slice on same tile
    const lowerKey = computeTrackSliceSortKey(10.5, 10.5, 2, mapSize, 0);
    const upperKey = computeTrackSliceSortKey(10.5, 10.5, 12, mapSize, 0);
    expect(compareSortKeys(lowerKey, upperKey)).toBeLessThan(0);

    // Empty-samples fallback produces 1 valid finite slice
    const emptyPiece: PlacedTrackPiece = {
      ...loopPiece,
      id: 'empty_fallback',
      type: 'straight',
      exit: { x: 11, y: 10, z: 2, heading: 0, slope: 0, bank: 0 },
      samples: [],
    };
    const fallbackSlices = sliceTrackPieceForDepth(emptyPiece, 'c1', 'wooden', mapSize, 0);
    expect(fallbackSlices).toHaveLength(1);
    expect(Number.isFinite(fallbackSlices[0]!.sortKey.tileDepth)).toBe(true);
    expect(Number.isFinite(fallbackSlices[0]!.sortKey.z)).toBe(true);
  });

  it('caches sliceTrackPieceForDepth per (piece, rotation) and invalidates when piece.samples changes', () => {
    const mapSize = 32;
    const piece = makeSyntheticLoopPiece(1);

    const r0First = sliceTrackPieceForDepth(piece, 'c_cache', 'steel_looping', mapSize, 0);
    const r0Second = sliceTrackPieceForDepth(piece, 'c_cache', 'steel_looping', mapSize, 0);
    expect(r0Second).toBe(r0First);

    const r1First = sliceTrackPieceForDepth(piece, 'c_cache', 'steel_looping', mapSize, 1);
    const r1Second = sliceTrackPieceForDepth(piece, 'c_cache', 'steel_looping', mapSize, 1);
    expect(r1Second).toBe(r1First);
    expect(r1First).not.toBe(r0First);
    expect(r1First[0]!.sortKey).not.toEqual(r0First[0]!.sortKey);

    // Replacing samples invalidates cache deterministically
    piece.samples = piece.samples.slice(0, 6);
    const r0AfterSamplesChange = sliceTrackPieceForDepth(
      piece,
      'c_cache',
      'steel_looping',
      mapSize,
      0,
    );
    expect(r0AfterSamplesChange).not.toBe(r0First);
    expect(r0AfterSamplesChange).toHaveLength(5);
  });

  it('verifies zero DOM / Canvas / window / React imports in pure math modules', () => {
    const pureFiles = [
      'src/render/projection.ts',
      'src/render/camera.ts',
      'src/render/depthSort.ts',
    ];
    const forbidden = /\b(window|document|HTMLCanvasElement|CanvasRenderingContext2D|OffscreenCanvas|react)\b/;
    for (const rel of pureFiles) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src).not.toMatch(forbidden);
    }
  });
});
