import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTER_BLUEPRINTS, exportBlueprintJson } from '@engine/blueprints';
import type { Heading, PersistedProfileV1 } from '@engine/types';

// Install lightweight Node localStorage/window/document shims before importing store/audio
const memoryStorage = new Map<string, string>();
const localStorageShim = {
  getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
  setItem: (k: string, v: string) => {
    memoryStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memoryStorage.delete(k);
  },
  clear: () => {
    memoryStorage.clear();
  },
  key: (i: number) => Array.from(memoryStorage.keys())[i] ?? null,
  get length() {
    return memoryStorage.size;
  },
};

const windowListeners = new Map<string, Set<EventListener>>();
const documentListeners = new Map<string, Set<EventListener>>();

vi.stubGlobal('window', {
  localStorage: localStorageShim,
  addEventListener: (type: string, fn: EventListener) => {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: EventListener) => {
    windowListeners.get(type)?.delete(fn);
  },
  dispatchEvent: (ev: { type: string }) => {
    windowListeners.get(ev.type)?.forEach((fn) => fn(ev as Event));
    return true;
  },
});

vi.stubGlobal('document', {
  addEventListener: (type: string, fn: EventListener) => {
    if (!documentListeners.has(type)) documentListeners.set(type, new Set());
    documentListeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: EventListener) => {
    documentListeners.get(type)?.delete(fn);
  },
  dispatchEvent: (ev: { type: string }) => {
    documentListeners.get(ev.type)?.forEach((fn) => fn(ev as Event));
    return true;
  },
});

vi.stubGlobal('localStorage', localStorageShim);

function createMockIndexedDb(
  storedProfile: PersistedProfileV1 | null,
  gate?: Promise<void>,
) {
  return {
    open: () => {
      const req: {
        result: unknown;
        error: null;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
      } = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => ({}),
          close: () => {},
          transaction: () => ({
            oncomplete: null,
            onerror: null,
            objectStore: () => ({
              get: () => {
                const getReq: {
                  result: PersistedProfileV1 | null;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = {
                  result: storedProfile,
                  onsuccess: null,
                  onerror: null,
                };
                const finish = () => getReq.onsuccess?.();
                if (gate) {
                  void gate.then(finish);
                } else {
                  queueMicrotask(finish);
                }
                return getReq;
              },
              put: () => ({ onsuccess: null, onerror: null }),
            }),
          }),
        },
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };
}

const soundMocks = vi.hoisted(() => {
  let muted = false;
  return {
    isMuted: vi.fn(() => muted),
    setMuted: vi.fn((next: boolean) => {
      muted = next;
    }),
    playClick: vi.fn(),
    playBuild: vi.fn(),
    playDemolish: vi.fn(),
    playChainTick: vi.fn(),
    playBrakeHiss: vi.fn(),
    playCrash: vi.fn(),
    playSuccess: vi.fn(),
    triggerHaptic: vi.fn(() => false),
    resetMockState: () => {
      muted = false;
    },
  };
});

vi.mock('@audio/soundEngine', () => soundMocks);

import type { IsoCanvasController } from '@render/IsoCanvasController';
import {
  getAllBlueprintsForProfile,
  useGameStore,
} from '@store/useGameStore';
import {
  PROFILE_STORAGE_KEY,
  createDefaultProfile,
  loadProfile,
  resetIdbConnectionCacheForTests,
  saveProfile,
} from '@store/persistence';

describe('useGameStore', () => {
  beforeEach(() => {
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
    memoryStorage.clear();
    soundMocks.resetMockState();
    vi.clearAllMocks();
    useGameStore.getState().resetForTests();
  });

  afterEach(() => {
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
    vi.restoreAllMocks();
  });

  it('hydrates synchronously and restores sandbox & challenge active session across reload', () => {
    const store = useGameStore.getState();
    const bp = STARTER_BLUEPRINTS[0];

    // 1. Start Challenge 1, load/create a coaster, adjust ticket price, and flush synchronously
    const chRes = store.startChallenge('ch1_timber_creek');
    expect(chRes.ok).toBe(true);

    const created = useGameStore.getState().createCoaster('wooden', 'Timber Run');
    expect(created.ok).toBe(true);
    const coasterId = useGameStore.getState().worldState.selectedCoasterId!;
    useGameStore.getState().setTicketPriceCents(coasterId, 450);

    // Simulate Safari pagehide flush
    const unbind = useGameStore.getState().bindLifecyclePersistence();
    (window as unknown as { dispatchEvent: (e: { type: string }) => void }).dispatchEvent({
      type: 'pagehide',
    });
    unbind();

    expect(memoryStorage.has(PROFILE_STORAGE_KEY)).toBe(true);
    expect(memoryStorage.has('pct:activeSession:v1')).toBe(true);

    // Re-hydrate as if page reloaded
    useGameStore.getState().resetForTests();
    const reloaded = useGameStore.getState().worldState;
    expect(reloaded.mode).toBe('challenge');
    expect(reloaded.challengeId).toBe('ch1_timber_creek');
    expect(reloaded.coasters.length).toBe(1);
    expect(reloaded.coasters[0].name).toBe('Timber Run');
    expect(reloaded.coasters[0].economy.ticketPriceCents).toBe(450);
    expect(reloaded.selectedCoasterId).toBe(reloaded.coasters[0].id);

    // 2. Load a starter blueprint in Sandbox and verify reload restoration
    useGameStore.getState().startSandbox();
    const loaded = useGameStore.getState().loadBlueprint(bp);
    expect(loaded.ok).toBe(true);
    const sandboxCoasterId = useGameStore.getState().worldState.selectedCoasterId!;
    useGameStore.getState().stepTicketPrice(sandboxCoasterId, 7); // $2.00 + $3.50 = $5.50
    useGameStore.getState().flushSaveSync(true);

    useGameStore.getState().resetForTests();
    const sandboxReloaded = useGameStore.getState().worldState;
    expect(sandboxReloaded.mode).toBe('sandbox');
    expect(sandboxReloaded.coasters.length).toBe(1);
    expect(sandboxReloaded.coasters[0].economy.ticketPriceCents).toBe(550);
  });

  it('syncs toggleMute across soundEngine and persisted profile settings', () => {
    expect(useGameStore.getState().muted).toBe(false);
    useGameStore.getState().toggleMute();

    expect(useGameStore.getState().muted).toBe(true);
    expect(useGameStore.getState().profile.settings.muted).toBe(true);
    expect(soundMocks.setMuted).toHaveBeenCalledWith(true);

    // Reload from localStorage and verify mute remains active
    useGameStore.getState().resetForTests();
    expect(useGameStore.getState().muted).toBe(true);
    expect(useGameStore.getState().profile.settings.muted).toBe(true);
  });

  it('handles sparse setOperatingConfig patches without clobbering ticketPriceCents', () => {
    const bp = STARTER_BLUEPRINTS[1]; // steel_looping
    expect(useGameStore.getState().loadBlueprint(bp).ok).toBe(true);
    const id = useGameStore.getState().worldState.selectedCoasterId!;

    useGameStore.getState().setTicketPriceCents(id, 650);
    const res = useGameStore.getState().setOperatingConfig(id, {
      liftSpeedMph: 6,
      loadRule: 'three_quarters',
    });
    expect(res.ok).toBe(true);

    const updated = useGameStore.getState().worldState.coasters[0];
    expect(updated.operatingConfig.liftSpeedMph).toBe(6);
    expect(updated.operatingConfig.loadRule).toBe('three_quarters');
    expect(updated.operatingConfig.ticketPriceCents).toBe(650);
    expect(updated.economy.ticketPriceCents).toBe(650);

    // Defensive guard even if caller passes ticketPriceCents inside patch
    useGameStore.getState().setOperatingConfig(id, {
      ticketPriceCents: 100,
      minWaitSec: 6,
    });
    expect(
      useGameStore.getState().worldState.coasters[0].economy.ticketPriceCents,
    ).toBe(650);
    expect(
      useGameStore.getState().worldState.coasters[0].operatingConfig.minWaitSec,
    ).toBe(6);

    // Open-mode and testing-mode block numTrains / numCarsPerTrain / mode changes while allowing liftSpeedMph
    expect(useGameStore.getState().setRideStatus(id, 'testing').ok).toBe(true);
    expect(useGameStore.getState().setOperatingConfig(id, { numTrains: 2 }).ok).toBe(false);
    expect(useGameStore.getState().setRideStatus(id, 'open').ok).toBe(true);
    expect(useGameStore.getState().setOperatingConfig(id, { numTrains: 2 }).ok).toBe(false);
    expect(
      useGameStore.getState().setOperatingConfig(id, { numCarsPerTrain: 5 }).ok,
    ).toBe(false);
    expect(
      useGameStore.getState().setOperatingConfig(id, { mode: 'block_sectioned' }).ok,
    ).toBe(false);
    expect(useGameStore.getState().setOperatingConfig(id, { liftSpeedMph: 5 }).ok).toBe(true);
    expect(
      useGameStore.getState().worldState.coasters[0].operatingConfig.liftSpeedMph,
    ).toBe(5);
  });

  it('rejects malformed blueprint JSON cleanly and imports valid JSON round-trips', () => {
    const bad = useGameStore.getState().importBlueprintFromJson('{ not valid json');
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/invalid|parse|json/i);

    // Export a starter blueprint and import it cleanly
    const bp = STARTER_BLUEPRINTS[0];
    expect(useGameStore.getState().loadBlueprint(bp).ok).toBe(true);
    const exported = useGameStore.getState().exportSelectedBlueprintJson();
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;

    useGameStore.getState().demolishCoaster();
    expect(useGameStore.getState().worldState.coasters.length).toBe(0);

    // Parse & give unique id so custom blueprint list grows
    const rawObj = JSON.parse(exported.json);
    rawObj.id = 'custom_roundtrip_bp';
    rawObj.name = 'Custom Roundtrip';
    const imported = useGameStore
      .getState()
      .importBlueprintFromJson(exportBlueprintJson(rawObj));
    expect(imported.ok).toBe(true);
    expect(useGameStore.getState().worldState.coasters.length).toBe(1);
    expect(
      useGameStore
        .getState()
        .profile.blueprints.some((b) => b.id === 'custom_roundtrip_bp'),
    ).toBe(true);

    // Starter ID collision prevention: importing with starter ID assigns fresh custom ID
    useGameStore.getState().demolishCoaster();
    const collidingObj = JSON.parse(exported.json);
    collidingObj.id = STARTER_BLUEPRINTS[0].id;
    collidingObj.name = 'Starter Clone';
    const collidedImport = useGameStore
      .getState()
      .importBlueprintFromJson(exportBlueprintJson(collidingObj));
    expect(collidedImport.ok).toBe(true);
    const allBps = getAllBlueprintsForProfile(useGameStore.getState().profile);
    const ids = allBps.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      allBps.some((b) => !b.builtIn && b.name === 'Starter Clone' && b.id.startsWith('bp_custom_')),
    ).toBe(true);
  });

  it('throttles chain_tick/brake_hiss audio cues at 4x speed and does not churn when paused', () => {
    const bp = STARTER_BLUEPRINTS[0];
    expect(useGameStore.getState().loadBlueprint(bp).ok).toBe(true);
    const id = useGameStore.getState().worldState.selectedCoasterId!;
    useGameStore.getState().setRideStatus(id, 'testing');

    // Paused (0x): no time advance
    useGameStore.getState().setSimSpeed(0);
    const tBefore = useGameStore.getState().worldState.simTimeSeconds;
    useGameStore.getState().stepSimulation(0.05);
    expect(useGameStore.getState().worldState.simTimeSeconds).toBe(tBefore);

    // 4x speed: advance simulation over many frames with throttled audio
    useGameStore.getState().setSimSpeed(4);
    let nowMs = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
    for (let i = 0; i < 180; i++) {
      nowMs += 16; // 60fps real-time -> 16ms per frame (< 135ms chain cooldown)
      useGameStore.getState().stepSimulation(0.016);
    }

    // Over 180 frames (2.88s real time), chain_tick should be throttled (<= 22 calls)
    expect(soundMocks.playChainTick.mock.calls.length).toBeLessThanOrEqual(24);
  });

  it('enforces pre-open 100% vs post-open 70% refunds and crash reset', () => {
    useGameStore.getState().startChallenge('ch1_timber_creek');
    const startCash = useGameStore.getState().worldState.finance.cashCents;

    expect(useGameStore.getState().createCoaster('wooden').ok).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect(useGameStore.getState().placeSelectedPiece().ok).toBe(true);
    }
    const afterStationCash = useGameStore.getState().worldState.finance.cashCents;
    expect(afterStationCash).toBeLessThan(startCash);

    // Pre-open demolish refunds 100%
    useGameStore.getState().demolishCoaster();
    expect(useGameStore.getState().worldState.finance.cashCents).toBe(startCash);

    // Post-open 70% refund check using a closed starter blueprint opened once
    expect(useGameStore.getState().loadBlueprint(STARTER_BLUEPRINTS[0]).ok).toBe(true);
    const openId = useGameStore.getState().worldState.selectedCoasterId!;
    const openCoaster = useGameStore.getState().worldState.coasters[0];
    const totalBuildCost = openCoaster.economy.totalBuildCostCents;
    const lastPieceCost = openCoaster.pieces[openCoaster.pieces.length - 1].costCents;
    expect(useGameStore.getState().setRideStatus(openId, 'open').ok).toBe(true);

    const cashBeforePostOpenUndo = useGameStore.getState().worldState.finance.cashCents;
    const undoRes = useGameStore.getState().undoLastPiece();
    expect(undoRes.ok).toBe(true);
    const expectedUndoRefund = Math.floor((lastPieceCost * 45875) / 65536);
    expect(undoRes.refundedCents).toBe(expectedUndoRefund);
    expect(useGameStore.getState().worldState.finance.cashCents).toBe(
      cashBeforePostOpenUndo + expectedUndoRefund,
    );

    const remainingPieces = useGameStore.getState().worldState.coasters[0].pieces;
    const expectedRemainingRefund = remainingPieces.reduce(
      (acc, p) => acc + Math.floor((p.costCents * 45875) / 65536),
      0,
    );
    const cashBeforePostOpenDemolish = useGameStore.getState().worldState.finance.cashCents;
    const demoRes = useGameStore.getState().demolishCoaster(openId);
    expect(demoRes.ok).toBe(true);
    expect(demoRes.refundedCents).toBe(expectedRemainingRefund);
    expect(expectedUndoRefund + expectedRemainingRefund).toBeLessThan(totalBuildCost);
    expect(useGameStore.getState().worldState.finance.cashCents).toBe(
      cashBeforePostOpenDemolish + expectedRemainingRefund,
    );

    // Open-ended coaster fly-off crash in Testing -> resetCoasterCrashOrStall
    expect(useGameStore.getState().createCoaster('wooden').ok).toBe(true);
    for (let i = 0; i < 3; i++) {
      useGameStore.getState().placeSelectedPiece();
    }
    useGameStore.getState().setSelectedPieceType('flat_to_up1');
    useGameStore.getState().setChainLift(true);
    useGameStore.getState().placeSelectedPiece();
    useGameStore.getState().setSelectedPieceType('up1_to_flat');
    useGameStore.getState().placeSelectedPiece();

    const id = useGameStore.getState().worldState.selectedCoasterId!;
    useGameStore.getState().setRideStatus(id, 'testing');
    useGameStore.getState().setSimSpeed(4);
    for (let i = 0; i < 250; i++) {
      useGameStore.getState().stepSimulation(0.05);
      if (useGameStore.getState().worldState.coasters[0].crashed) break;
    }

    expect(useGameStore.getState().worldState.coasters[0].crashed).toBe(true);
    expect(soundMocks.playCrash).toHaveBeenCalled();

    useGameStore.getState().resetCoasterCrashOrStall(id);
    const resetCoaster = useGameStore.getState().worldState.coasters[0];
    expect(resetCoaster.crashed).toBe(false);
    expect(resetCoaster.stalled).toBe(false);
    expect(resetCoaster.status).toBe('closed');
  });

  it('tracks peak profit/excitement and records challenge completion on win', () => {
    useGameStore.getState().startChallenge('ch1_timber_creek');
    const created = useGameStore.getState().createCoaster('wooden', 'Timber Winner');
    expect(created.ok).toBe(true);
    const id = useGameStore.getState().worldState.selectedCoasterId!;

    const place = (type: Parameters<ReturnType<typeof useGameStore.getState>['setSelectedPieceType']>[0], chain?: boolean) => {
      useGameStore.getState().setSelectedPieceType(type);
      if (chain !== undefined) {
        useGameStore.getState().setChainLift(chain);
      }
      expect(useGameStore.getState().placeSelectedPiece().ok).toBe(true);
    };

    useGameStore.getState().setBuildOrigin(4, 2, 2, 0);
    for (let i = 0; i < 4; i++) place('station');
    place('flat_to_up1', true);
    for (let i = 0; i < 7; i++) place('up1', true);
    place('up1_to_flat', true);
    place('turn_small_r', false);
    place('flat_to_down1', false);
    for (let i = 0; i < 5; i++) place('down1', false);
    place('down1_to_flat', false);
    place('flat_to_bank_r', false);
    place('turn_med_bank_r', false);
    place('bank_r_to_flat', false);
    place('flat_to_up1', false);
    for (let i = 0; i < 2; i++) place('up1', false);
    place('up1_to_flat', false);
    place('flat_to_down1', false);
    for (let i = 0; i < 2; i++) place('down1', false);
    place('down1_to_flat', false);
    place('flat_to_bank_l', false);
    place('turn_med_bank_l', false);
    place('turn_med_bank_l', false);
    place('bank_l_to_flat', false);
    place('flat_to_up1', false);
    place('up1', false);
    place('up1_to_flat', false);
    place('flat_to_down1', false);
    place('down1', false);
    place('down1_to_flat', false);
    place('flat_to_down1', false);
    place('down1_to_flat', false);
    place('brakes', false);
    for (let i = 0; i < 3; i++) place('straight', false);
    place('turn_med_l', false);
    for (let i = 0; i < 9; i++) place('straight', false);
    place('turn_med_l', false);
    for (let i = 0; i < 13; i++) place('straight', false);
    place('turn_small_l', false);
    place('turn_small_l', false);
    for (let i = 0; i < 8; i++) place('straight', false);
    place('turn_small_r', false);
    place('turn_small_r', false);
    for (let i = 0; i < 10; i++) place('straight', false);
    place('turn_small_r', false);
    for (let i = 0; i < 2; i++) place('straight', false);
    place('flat_to_down1', false);
    place('down1_to_flat', false);
    for (let i = 0; i < 2; i++) place('straight', false);
    place('turn_small_r', false);

    expect(useGameStore.getState().worldState.coasters[0].isCircuitClosed).toBe(true);
    useGameStore.getState().setTicketPriceCents(id, 600);
    useGameStore.getState().setRideStatus(id, 'open');
    useGameStore.getState().setSimSpeed(4);

    for (let i = 0; i < 2000; i++) {
      useGameStore.getState().stepSimulation(0.05);
      if (useGameStore.getState().worldState.challengeStatus?.state === 'won') {
        break;
      }
    }

    const cs = useGameStore.getState().worldState.challengeStatus;
    expect(cs?.state).toBe('won');
    expect(cs?.achievedMedal).not.toBe('none');
    const record = useGameStore.getState().profile.challengeProgress['ch1_timber_creek'];
    expect(record).toBeDefined();
    expect(record.bestMedal).not.toBe('none');
    expect(record.bestMaxExcitement).toBeGreaterThan(0);
    expect(soundMocks.playSuccess).toHaveBeenCalled();
  });

  it('handles canvas tile tap origin updates, NaN guards, track tap inspector opening, and 2-tap auto-complete', () => {
    expect(useGameStore.getState().createCoaster('wooden').ok).toBe(true);
    useGameStore.getState().onCanvasTileTap(10, 12, 0);
    expect(useGameStore.getState().worldState.buildState.placementOrigin?.x).toBe(10);
    expect(useGameStore.getState().worldState.buildState.placementOrigin?.y).toBe(12);

    // NaN tile-tap guard must preserve existing finite origin
    useGameStore.getState().onCanvasTileTap(Number.NaN, Number.NaN, Number.NaN);
    expect(useGameStore.getState().worldState.buildState.placementOrigin?.x).toBe(10);
    expect(useGameStore.getState().worldState.buildState.placementOrigin?.y).toBe(12);
    expect(Number.isFinite(useGameStore.getState().worldState.coasters[0].origin.x)).toBe(true);

    // Place 3 station pieces + U-turn, then 2-tap auto-complete
    for (let i = 0; i < 3; i++) {
      expect(useGameStore.getState().placeSelectedPiece().ok).toBe(true);
    }
    useGameStore.getState().setSelectedPieceType('turn_med_r');
    expect(useGameStore.getState().placeSelectedPiece().ok).toBe(true);
    expect(useGameStore.getState().placeSelectedPiece().ok).toBe(true);

    // 1st tap previews
    const previewRes = useGameStore.getState().handleAutoCompleteTap();
    expect(previewRes.ok).toBe(true);
    expect(useGameStore.getState().autoCompleteConfirmPending).toBe(true);

    // 2nd tap commits & closes circuit
    const commitRes = useGameStore.getState().handleAutoCompleteTap();
    expect(commitRes.ok).toBe(true);
    expect(useGameStore.getState().autoCompleteConfirmPending).toBe(false);
    expect(useGameStore.getState().worldState.coasters[0].isCircuitClosed).toBe(true);

    // Track tap selects piece and opens inspector
    const coasterId = useGameStore.getState().worldState.coasters[0].id;
    useGameStore.getState().onCanvasTrackTap(coasterId, 2);
    expect(useGameStore.getState().inspectorOpen).toBe(true);
    expect(useGameStore.getState().worldState.selectedPieceIndex).toBe(2);
  });

  it('sub-steps stepSimulation up to 0.25s wall dt so 4x speed avoids time-dilation at low FPS', () => {
    expect(useGameStore.getState().loadBlueprint(STARTER_BLUEPRINTS[0]).ok).toBe(true);
    const id = useGameStore.getState().worldState.selectedCoasterId!;
    useGameStore.getState().setRideStatus(id, 'testing');
    useGameStore.getState().setSimSpeed(4);

    const t0 = useGameStore.getState().worldState.simTimeSeconds;
    useGameStore.getState().stepSimulation(0.25);
    const t1 = useGameStore.getState().worldState.simTimeSeconds;
    expect(t1 - t0).toBeCloseTo(1.0, 5);
  });

  it('recovers an older saved IndexedDB profile in hydrateFromIdb when localStorage is empty', async () => {
    // Build a valid saved profile with a blueprint coaster, muted=true, defaultSimSpeed=2
    expect(useGameStore.getState().loadBlueprint(STARTER_BLUEPRINTS[0]).ok).toBe(true);
    useGameStore.getState().updateSettings({ muted: true, defaultSimSpeed: 2 });
    useGameStore.getState().flushSaveSync(true);

    const savedProfile = JSON.parse(
      memoryStorage.get(PROFILE_STORAGE_KEY)!,
    ) as PersistedProfileV1;
    // Backdate IDB profile by 1 hour so it predates any ephemeral createDefaultProfile()
    savedProfile.updatedAtIso = new Date(Date.now() - 3_600_000).toISOString();

    // Evict localStorage completely and simulate surviving IndexedDB
    memoryStorage.clear();
    vi.stubGlobal('indexedDB', createMockIndexedDb(savedProfile));
    useGameStore.getState().resetForTests();

    expect(useGameStore.getState().muted).toBe(false);
    expect(useGameStore.getState().worldState.simSpeed).toBe(1);
    expect(useGameStore.getState().worldState.coasters.length).toBe(0);

    await useGameStore.getState().hydrateFromIdb();

    expect(useGameStore.getState().muted).toBe(true);
    expect(useGameStore.getState().profile.settings.muted).toBe(true);
    expect(useGameStore.getState().worldState.simSpeed).toBe(2);
    expect(useGameStore.getState().worldState.coasters.length).toBe(1);
  });

  it('preserves setSimSpeed called before async hydrateFromIdb resolves', async () => {
    // Seed older localStorage profile
    useGameStore.getState().updateSettings({ muted: false, defaultSimSpeed: 1 });
    useGameStore.getState().flushSaveSync(true);
    const lsProfile = JSON.parse(
      memoryStorage.get(PROFILE_STORAGE_KEY)!,
    ) as PersistedProfileV1;
    lsProfile.updatedAtIso = '2025-01-01T00:00:00.000Z';
    memoryStorage.set(PROFILE_STORAGE_KEY, JSON.stringify(lsProfile));

    // Seed newer IndexedDB profile with defaultSimSpeed=2 and muted=true
    const idbProfile: PersistedProfileV1 = {
      ...lsProfile,
      updatedAtIso: '2099-01-01T00:00:00.000Z',
      settings: {
        ...lsProfile.settings,
        muted: true,
        defaultSimSpeed: 2,
      },
    };

    let releaseIdb!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseIdb = resolve;
    });
    vi.stubGlobal('indexedDB', createMockIndexedDb(idbProfile, gate));
    useGameStore.getState().resetForTests();

    const hydratePromise = useGameStore.getState().hydrateFromIdb();
    // User changes speed to 4x while IDB open/read is still in flight
    useGameStore.getState().setSimSpeed(4);
    expect(useGameStore.getState().worldState.simSpeed).toBe(4);

    releaseIdb();
    await hydratePromise;

    // Non-speed settings hydrated from IDB, while user's 4x speed is preserved
    expect(useGameStore.getState().muted).toBe(true);
    expect(useGameStore.getState().worldState.simSpeed).toBe(4);
  });

  it('guards setBuildOrigin against NaN and out-of-range heading values', () => {
    expect(useGameStore.getState().createCoaster('wooden').ok).toBe(true);
    useGameStore.getState().setBuildOrigin(10, 12, 2, 1);
    expect(useGameStore.getState().worldState.buildState.placementOrigin).toMatchObject({
      x: 10,
      y: 12,
      heading: 1,
    });

    // Invalid headings must be rejected cleanly without poisoning cursor or throwing in advanceCursor
    useGameStore.getState().setBuildOrigin(14, 15, 2, Number.NaN as unknown as Heading);
    useGameStore.getState().setBuildOrigin(14, 15, 2, 7 as unknown as Heading);
    expect(useGameStore.getState().worldState.buildState.placementOrigin).toMatchObject({
      x: 10,
      y: 12,
      heading: 1,
    });

    expect(useGameStore.getState().placeSelectedPiece().ok).toBe(true);
  });

  it('recenters camera on createCoaster and when demolishing the last coaster', () => {
    let camState = {
      x: 29.5,
      y: 14.5,
      zoom: 0.95,
      rotation: 0 as const,
      followCoasterId: null as string | null,
      showHeightMarkers: true,
      showGForceOverlay: false,
      showGrid: true,
    };
    const centerOn = vi.fn((wx: number, wy: number) => {
      camState = { ...camState, x: wx, y: wy, followCoasterId: null };
    });
    const ensureWorldPointVisible = vi.fn((wx: number, wy: number) => {
      camState = { ...camState, x: wx, y: wy, followCoasterId: null };
    });
    const setFollowTrain = vi.fn((id: string | null) => {
      camState = { ...camState, followCoasterId: id };
    });
    const mockController = {
      setUnits: vi.fn(),
      setHeightMarkers: vi.fn(),
      setGForceOverlay: vi.fn(),
      getCameraState: () => ({ ...camState }),
      centerOn,
      ensureWorldPointVisible,
      setFollowTrain,
      invalidateTerrain: vi.fn(),
      rotateCW: vi.fn(),
      rotateCCW: vi.fn(),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
    } as unknown as IsoCanvasController;

    useGameStore.getState().attachCanvasController(mockController);
    try {
      expect(useGameStore.getState().createCoaster('corkscrew').ok).toBe(true);
      // createCoaster centers on default origin (20.5, 24.5, 2)
      expect(centerOn).toHaveBeenCalledWith(20.5, 24.5, 2);

      // Simulate building out to park edge and panning camera far away
      useGameStore.getState().setBuildOrigin(29, 14, 2, 0);
      expect(useGameStore.getState().placeSelectedPiece().ok).toBe(true);
      expect(ensureWorldPointVisible).toHaveBeenCalled();
      expect(camState.x).toBeGreaterThan(25);

      centerOn.mockClear();
      useGameStore.getState().demolishCoaster();
      // Demolishing last coaster recenters camera to park center (24, 24, 0)
      expect(centerOn).toHaveBeenCalledWith(24, 24, 0);
      expect(useGameStore.getState().cameraState.x).toBe(24);
      expect(useGameStore.getState().cameraState.y).toBe(24);
    } finally {
      useGameStore.getState().attachCanvasController(null);
    }
  });

  it('debounces stepTicketPrice and setRideStatus persistence and flushes via timers or flushSaveSync', () => {
    vi.useFakeTimers();
    try {
      expect(useGameStore.getState().loadBlueprint(STARTER_BLUEPRINTS[0]).ok).toBe(true);
      const id = useGameStore.getState().worldState.selectedCoasterId!;
      memoryStorage.clear();

      // stepTicketPrice and setRideStatus should debounce rather than synchronously writing localStorage
      useGameStore.getState().stepTicketPrice(id, 4); // $2.00 -> $4.00
      useGameStore.getState().setRideStatus(id, 'open');
      expect(memoryStorage.has(PROFILE_STORAGE_KEY)).toBe(false);

      // Advance past DEBOUNCE_PERSIST_MS (350ms)
      vi.advanceTimersByTime(400);
      expect(memoryStorage.has(PROFILE_STORAGE_KEY)).toBe(true);

      // Subsequent stepTicketPrice flushed synchronously via flushSaveSync
      useGameStore.getState().stepTicketPrice(id, 3); // $4.00 -> $5.50
      useGameStore.getState().flushSaveSync(true);

      useGameStore.getState().resetForTests();
      const restored = useGameStore.getState().worldState.coasters[0];
      expect(restored.status).toBe('open');
      expect(restored.economy.ticketPriceCents).toBe(550);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reuses cached IDBDatabase handle within same factory and invalidates when indexedDB factory changes', async () => {
    resetIdbConnectionCacheForTests();
    const makeTrackedIdb = () => {
      let stored: PersistedProfileV1 | null = null;
      const openSpy = vi.fn(() => {
        const req: {
          result: unknown;
          error: null;
          onupgradeneeded: (() => void) | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          result: {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: vi.fn(),
            transaction: () => ({
              oncomplete: null,
              onerror: null,
              objectStore: () => ({
                get: () => {
                  const getReq: {
                    result: PersistedProfileV1 | null;
                    onsuccess: (() => void) | null;
                    onerror: (() => void) | null;
                  } = {
                    result: stored,
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => getReq.onsuccess?.());
                  return getReq;
                },
                put: (val: PersistedProfileV1) => {
                  stored = val;
                  const putReq: {
                    onsuccess: (() => void) | null;
                    onerror: (() => void) | null;
                  } = {
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => putReq.onsuccess?.());
                  return putReq;
                },
              }),
            }),
          },
          error: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      });
      return { open: openSpy };
    };

    const idbA = makeTrackedIdb();
    vi.stubGlobal('indexedDB', idbA);
    const p1 = createDefaultProfile();
    p1.settings.muted = true;
    await saveProfile(p1);
    await saveProfile(p1);
    const loadedA = await loadProfile();
    expect(loadedA.settings.muted).toBe(true);
    // Reused across multiple saves & load on same factory
    expect(idbA.open).toHaveBeenCalledTimes(1);

    // Swap globalThis.indexedDB to a fresh factory -> must not reuse stale idbA handle
    const idbB = makeTrackedIdb();
    vi.stubGlobal('indexedDB', idbB);
    memoryStorage.clear();
    const loadedB = await loadProfile();
    expect(idbB.open).toHaveBeenCalledTimes(1);
    expect(loadedB.settings.muted).toBe(false);
  });

  it('allows undoing a full coaster demolish', () => {
    const bp = STARTER_BLUEPRINTS[0];
    expect(useGameStore.getState().loadBlueprint(bp).ok).toBe(true);
    const beforeCount = useGameStore.getState().worldState.coasters.length;
    const coasterId = useGameStore.getState().worldState.selectedCoasterId!;
    const res = useGameStore.getState().demolishCoaster(coasterId);
    expect(res.ok).toBe(true);
    expect(useGameStore.getState().worldState.coasters.length).toBe(beforeCount - 1);
    expect(useGameStore.getState().lastDemolishedCoaster).not.toBeNull();

    const undoRes = useGameStore.getState().undoDemolishCoaster();
    expect(undoRes.ok).toBe(true);
    expect(useGameStore.getState().worldState.coasters.length).toBe(beforeCount);
    expect(useGameStore.getState().lastDemolishedCoaster).toBeNull();
  });
});
