import { afterEach, describe, expect, it, vi } from 'vitest';
import { COASTER_TYPES } from '@engine/coasters';
import type {
  CoasterRuntime,
  ParkTerrain,
  PlacedTrackPiece,
  RenderSnapshot,
  TrackCursor,
  TrackSample,
} from '@engine/types';
import { IsoCanvasController } from '@render/IsoCanvasController';
import { worldToScreen } from '@render/projection';
import { computeRightVector } from '@render/trackRenderer';

type Listener = (e: unknown) => void;

const VIEWPORT = { width: 400, height: 800 };

function makeFlatTerrain(mapSize = 32, z = 0): ParkTerrain {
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

function makePiece(
  index: number,
  samples: TrackSample[],
  entry: TrackCursor = { x: 16, y: 16, z: 4, heading: 0, slope: 0, bank: 0 },
  exit: TrackCursor = { x: 17, y: 16, z: 4, heading: 0, slope: 0, bank: 0 },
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

function makeMinimalCoaster(id: string, pieces: PlacedTrackPiece[]): CoasterRuntime {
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
    origin: { x: 16, y: 16, z: 4, heading: 0, slope: 0, bank: 0 },
    pieces,
    isCircuitClosed: true,
    stationLengthTiles: 3,
    totalLengthM: 120,
    blockZones: [],
    trains: [],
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

function makeSnapshot(coasters: CoasterRuntime[] = []): RenderSnapshot {
  return {
    simTimeSeconds: 0,
    terrain: makeFlatTerrain(32, 0),
    coasters,
    selectedCoasterId: null,
    selectedPieceIndex: null,
    buildCursor: null,
    ghostPreview: null,
  };
}

function makeMockCanvas(opts: { syncLostCapture?: boolean } = {}) {
  const listeners = new Map<string, Set<Listener>>();
  const capturedPointers = new Set<number>();
  let syncLostCaptureDispatches = 0;

  const fire = (type: string, e: Record<string, unknown>) => {
    const payload = { pointerType: 'touch', button: 0, ...e };
    for (const fn of listeners.get(type) ?? []) {
      fn(payload);
    }
  };

  const releasePointerCapture = vi.fn((id: number) => {
    const wasCaptured = capturedPointers.delete(id);
    if (opts.syncLostCapture && wasCaptured) {
      syncLostCaptureDispatches += 1;
      fire('lostpointercapture', { pointerId: id });
    }
  });

  const canvas = {
    style: {} as Record<string, string>,
    width: 0,
    height: 0,
    clientWidth: VIEWPORT.width,
    clientHeight: VIEWPORT.height,
    parentElement: null,
    getContext: () => null,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      right: VIEWPORT.width,
      bottom: VIEWPORT.height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
    addEventListener: (type: string, fn: Listener) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn);
    },
    setPointerCapture: vi.fn((id: number) => {
      capturedPointers.add(id);
    }),
    hasPointerCapture: vi.fn((id: number) => capturedPointers.has(id)),
    releasePointerCapture,
  };

  return {
    canvas,
    fire,
    capturedPointers,
    releasePointerCapture,
    getSyncLostCaptureDispatches: () => syncLostCaptureDispatches,
  };
}

function setupController(
  opts: { syncLostCapture?: boolean; snapshot?: RenderSnapshot } = {},
) {
  let nowMs = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  const advanceMs = (ms: number) => {
    nowMs += ms;
  };

  const snapshot = opts.snapshot ?? makeSnapshot();
  const mock = makeMockCanvas({ syncLostCapture: opts.syncLostCapture });
  const onTileTap = vi.fn();
  const onTrackTap = vi.fn();
  const onCameraChange = vi.fn();

  const ctrl = new IsoCanvasController({
    canvas: mock.canvas as unknown as HTMLCanvasElement,
    getSnapshot: () => snapshot,
    onTileTap,
    onTrackTap,
    onCameraChange,
  });

  return {
    ctrl,
    snapshot,
    onTileTap,
    onTrackTap,
    onCameraChange,
    advanceMs,
    ...mock,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('IsoCanvasController pointer cancel / lostpointercapture regressions', () => {
  it('fires onTileTap when releasePointerCapture synchronously dispatches lostpointercapture', () => {
    const env = setupController({ syncLostCapture: true });
    try {
      const cam = env.ctrl.getCameraState();
      const targetPt = worldToScreen(16.5, 16.5, 0, cam, 32, VIEWPORT);

      env.fire('pointerdown', {
        pointerId: 1,
        clientX: targetPt.sx,
        clientY: targetPt.sy,
      });
      expect(env.capturedPointers.has(1)).toBe(true);

      env.advanceMs(40);
      env.fire('pointerup', {
        pointerId: 1,
        clientX: targetPt.sx,
        clientY: targetPt.sy,
      });

      expect(env.releasePointerCapture).toHaveBeenCalledWith(1);
      expect(env.getSyncLostCaptureDispatches()).toBe(1);
      expect(env.capturedPointers.has(1)).toBe(false);
      expect(env.onTileTap).toHaveBeenCalledTimes(1);
      expect(env.onTileTap).toHaveBeenCalledWith(16, 16, 0);
      expect(env.onTrackTap).not.toHaveBeenCalled();
    } finally {
      env.ctrl.destroy();
    }
  });

  it('fires onTrackTap when tapping a track piece and releasePointerCapture synchronously dispatches lostpointercapture', () => {
    const piece = makePiece(0, makeLinearSamples(16, 16.5, 4, 17, 16.5, 4, 4));
    const coaster = makeMinimalCoaster('c_loop', [piece]);
    const env = setupController({
      syncLostCapture: true,
      snapshot: makeSnapshot([coaster]),
    });

    try {
      const cam = env.ctrl.getCameraState();
      const trackPt = worldToScreen(16.5, 16.5, 4, cam, 32, VIEWPORT);

      env.fire('pointerdown', {
        pointerId: 2,
        clientX: trackPt.sx,
        clientY: trackPt.sy,
      });
      env.advanceMs(35);
      env.fire('pointerup', {
        pointerId: 2,
        clientX: trackPt.sx,
        clientY: trackPt.sy,
      });

      expect(env.releasePointerCapture).toHaveBeenCalledWith(2);
      expect(env.getSyncLostCaptureDispatches()).toBe(1);
      expect(env.onTrackTap).toHaveBeenCalledTimes(1);
      expect(env.onTrackTap).toHaveBeenCalledWith('c_loop', 0);
      expect(env.onTileTap).not.toHaveBeenCalled();
    } finally {
      env.ctrl.destroy();
    }
  });

  it('flushes onCameraChange immediately at the end of a 1-finger pan despite synchronous lostpointercapture', () => {
    const env = setupController({ syncLostCapture: true });
    try {
      const initialCam = env.ctrl.getCameraState();

      // Within the 100ms throttle window so only immediate emitCameraChange(true) fires on pointerup
      env.advanceMs(10);
      env.fire('pointerdown', { pointerId: 10, clientX: 120, clientY: 220 });
      env.fire('pointermove', { pointerId: 10, clientX: 170, clientY: 250 });

      const movedCam = env.ctrl.getCameraState();
      expect(movedCam.x).not.toBe(initialCam.x);
      expect(movedCam.y).not.toBe(initialCam.y);

      const callsBeforeUp = env.onCameraChange.mock.calls.length;
      env.advanceMs(10);
      env.fire('pointerup', { pointerId: 10, clientX: 170, clientY: 250 });

      expect(env.getSyncLostCaptureDispatches()).toBe(1);
      expect(env.onCameraChange.mock.calls.length).toBe(callsBeforeUp + 1);
      const flushedCam = env.onCameraChange.mock.calls.at(-1)?.[0];
      expect(flushedCam.x).toBeCloseTo(movedCam.x, 9);
      expect(flushedCam.y).toBeCloseTo(movedCam.y, 9);
      expect(env.onTileTap).not.toHaveBeenCalled();
    } finally {
      env.ctrl.destroy();
    }
  });

  it('flushes onCameraChange immediately at the end of a 2-finger pinch despite synchronous lostpointercapture', () => {
    const env = setupController({ syncLostCapture: true });
    try {
      const initialCam = env.ctrl.getCameraState();

      // Within the 100ms throttle window so move emits are suppressed and pointerup flush is verified
      env.advanceMs(10);
      env.fire('pointerdown', { pointerId: 11, clientX: 160, clientY: 320 });
      env.fire('pointerdown', { pointerId: 12, clientX: 240, clientY: 320 });

      // Spread fingers apart to zoom in
      env.fire('pointermove', { pointerId: 11, clientX: 110, clientY: 320 });
      env.fire('pointermove', { pointerId: 12, clientX: 290, clientY: 320 });

      const zoomedCam = env.ctrl.getCameraState();
      expect(zoomedCam.zoom).toBeGreaterThan(initialCam.zoom);

      const callsBeforeUp = env.onCameraChange.mock.calls.length;
      env.advanceMs(10);
      env.fire('pointerup', { pointerId: 12, clientX: 290, clientY: 320 });
      // Lifting 1st of 2 pointers keeps gesture in pan; lifting final pointer flushes
      expect(env.onCameraChange.mock.calls.length).toBe(callsBeforeUp);

      env.fire('pointerup', { pointerId: 11, clientX: 110, clientY: 320 });

      expect(env.getSyncLostCaptureDispatches()).toBe(2);
      expect(env.onCameraChange.mock.calls.length).toBe(callsBeforeUp + 1);
      const flushedCam = env.onCameraChange.mock.calls.at(-1)?.[0];
      expect(flushedCam.zoom).toBeCloseTo(zoomedCam.zoom, 9);
      expect(env.onTileTap).not.toHaveBeenCalled();
    } finally {
      env.ctrl.destroy();
    }
  });

  it('does not drop Tap 2 when a delayed async lostpointercapture from Tap 1 arrives during tap_pending', () => {
    const env = setupController({ syncLostCapture: false });
    try {
      const cam = env.ctrl.getCameraState();
      const tap1Pt = worldToScreen(14.5, 14.5, 0, cam, 32, VIEWPORT);
      const tap2Pt = worldToScreen(17.5, 15.5, 0, cam, 32, VIEWPORT);

      // Tap 1 completes
      env.fire('pointerdown', {
        pointerId: 30,
        clientX: tap1Pt.sx,
        clientY: tap1Pt.sy,
      });
      env.advanceMs(30);
      env.fire('pointerup', {
        pointerId: 30,
        clientX: tap1Pt.sx,
        clientY: tap1Pt.sy,
      });
      expect(env.onTileTap).toHaveBeenNthCalledWith(1, 14, 14, 0);

      // Tap 2 starts (now in tap_pending)
      env.advanceMs(25);
      env.fire('pointerdown', {
        pointerId: 31,
        clientX: tap2Pt.sx,
        clientY: tap2Pt.sy,
      });

      // Delayed async lostpointercapture from Tap 1 arrives while Tap 2 is down
      env.fire('lostpointercapture', { pointerId: 30 });

      // Tap 2 lifts
      env.advanceMs(30);
      env.fire('pointerup', {
        pointerId: 31,
        clientX: tap2Pt.sx,
        clientY: tap2Pt.sy,
      });

      expect(env.onTileTap).toHaveBeenCalledTimes(2);
      expect(env.onTileTap).toHaveBeenNthCalledWith(2, 17, 15, 0);
    } finally {
      env.ctrl.destroy();
    }
  });

  it('cleans up activePointers and resets gesture state on genuine mid-gesture pointercancel', () => {
    const env = setupController({ syncLostCapture: true });
    try {
      const cam = env.ctrl.getCameraState();
      const tapPt = worldToScreen(15.5, 16.5, 0, cam, 32, VIEWPORT);

      // Single-pointer tap_pending cancelled mid-gesture
      env.fire('pointerdown', {
        pointerId: 5,
        clientX: tapPt.sx,
        clientY: tapPt.sy,
      });
      expect(env.capturedPointers.has(5)).toBe(true);

      env.fire('pointercancel', { pointerId: 5 });

      expect(env.capturedPointers.has(5)).toBe(false);
      // Re-entrant lostpointercapture inside safeReleaseCapture was cleanly ignored
      expect(env.getSyncLostCaptureDispatches()).toBe(1);

      // Subsequent move/up for cancelled pointer must be inert
      const camAfterCancel = env.ctrl.getCameraState();
      env.fire('pointermove', {
        pointerId: 5,
        clientX: tapPt.sx + 60,
        clientY: tapPt.sy + 60,
      });
      expect(env.ctrl.getCameraState()).toEqual(camAfterCancel);

      env.fire('pointerup', {
        pointerId: 5,
        clientX: tapPt.sx,
        clientY: tapPt.sy,
      });
      expect(env.onTileTap).not.toHaveBeenCalled();

      // Fresh tap still succeeds cleanly after cancel
      env.fire('pointerdown', {
        pointerId: 6,
        clientX: tapPt.sx,
        clientY: tapPt.sy,
      });
      env.advanceMs(25);
      env.fire('pointerup', {
        pointerId: 6,
        clientX: tapPt.sx,
        clientY: tapPt.sy,
      });
      expect(env.onTileTap).toHaveBeenCalledTimes(1);
      expect(env.onTileTap).toHaveBeenCalledWith(15, 16, 0);
    } finally {
      env.ctrl.destroy();
    }
  });

  it('handles unexpected mid-gesture lostpointercapture and partial pinch pointercancel cleanly', () => {
    const env = setupController({ syncLostCapture: false });
    try {
      const initialCam = env.ctrl.getCameraState();

      // 1. Unexpected mid-gesture lostpointercapture during active pan resets to idle
      env.fire('pointerdown', { pointerId: 7, clientX: 150, clientY: 300 });
      env.fire('pointermove', { pointerId: 7, clientX: 180, clientY: 320 });
      const pannedCam = env.ctrl.getCameraState();
      expect(pannedCam.x).not.toBe(initialCam.x);

      env.fire('lostpointercapture', { pointerId: 7 });

      // Further pointermove for pointer 7 is ignored because pointer 7 was removed
      env.fire('pointermove', { pointerId: 7, clientX: 260, clientY: 400 });
      expect(env.ctrl.getCameraState()).toEqual(pannedCam);

      // 2. 2-finger pinch where one pointer cancels -> transitions cleanly to 1-finger pan
      env.fire('pointerdown', { pointerId: 8, clientX: 140, clientY: 300 });
      env.fire('pointerdown', { pointerId: 9, clientX: 260, clientY: 300 });
      env.fire('pointercancel', { pointerId: 9 });

      const beforeSinglePan = env.ctrl.getCameraState();
      env.fire('pointermove', { pointerId: 8, clientX: 190, clientY: 330 });
      const afterSinglePan = env.ctrl.getCameraState();
      expect(afterSinglePan.x).not.toBe(beforeSinglePan.x);
      expect(afterSinglePan.zoom).toBe(beforeSinglePan.zoom);

      // Cancel remaining pointer -> back to idle -> fresh tap works
      env.fire('pointercancel', { pointerId: 8 });
      const finalTapPt = worldToScreen(
        16.5,
        15.5,
        0,
        env.ctrl.getCameraState(),
        32,
        VIEWPORT,
      );
      env.fire('pointerdown', {
        pointerId: 10,
        clientX: finalTapPt.sx,
        clientY: finalTapPt.sy,
      });
      env.advanceMs(25);
      env.fire('pointerup', {
        pointerId: 10,
        clientX: finalTapPt.sx,
        clientY: finalTapPt.sy,
      });
      expect(env.onTileTap).toHaveBeenCalledTimes(1);
      expect(env.onTileTap).toHaveBeenCalledWith(16, 15, 0);
    } finally {
      env.ctrl.destroy();
    }
  });

  it('ignores untracked synthetic pointerup while another pointer is in tap_pending', () => {
    const env = setupController({ syncLostCapture: false });
    try {
      const cam = env.ctrl.getCameraState();
      const targetPt = worldToScreen(15.5, 15.5, 0, cam, 32, VIEWPORT);

      env.fire('pointerdown', {
        pointerId: 10,
        clientX: targetPt.sx,
        clientY: targetPt.sy,
      });

      // Stray pointerup for unknown pointerId=999 while pointerId=10 is tap_pending
      env.advanceMs(15);
      env.fire('pointerup', {
        pointerId: 999,
        clientX: targetPt.sx + 100,
        clientY: targetPt.sy + 100,
      });

      // Lifting pointerId=10 within tap window must still trigger onTileTap
      env.advanceMs(25);
      env.fire('pointerup', {
        pointerId: 10,
        clientX: targetPt.sx,
        clientY: targetPt.sy,
      });

      expect(env.onTileTap).toHaveBeenCalledTimes(1);
      expect(env.onTileTap).toHaveBeenCalledWith(15, 15, 0);
    } finally {
      env.ctrl.destroy();
    }
  });
});
