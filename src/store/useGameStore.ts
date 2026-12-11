import { create } from 'zustand';
import {
  exportBlueprintJson,
  importBlueprintJson,
  STARTER_BLUEPRINTS,
  serializeCoasterToBlueprint,
} from '@engine/blueprints';
import { getChallengeDef } from '@engine/challenges';
import {
  getMaxSafeTrains,
  type PhysicsAudioCue,
} from '@engine/physics';
import {
  GameWorld,
  type GameWorldStateSnapshot,
  type SandboxOptions,
} from '@engine/simulation';
import type {
  AppSettings,
  CameraState,
  ChallengeMedal,
  CoasterColors,
  CoasterOperatingConfig,
  CoasterTypeId,
  GameMode,
  Heading,
  MoneyCents,
  PersistedProfileV1,
  RideStatus,
  SavedBlueprintV1,
  TrackCursor,
  SimSpeed,
  TrackPieceCategory,
  TrackPieceType,
} from '@engine/types';
import type { IsoCanvasController } from '@render/IsoCanvasController';
import {
  isMuted as getAudioMuted,
  playBrakeHiss,
  playBuild,
  playChainTick,
  playClick,
  playCrash,
  playDemolish,
  playSuccess,
  setMuted as setAudioMuted,
  triggerHaptic,
} from '@audio/soundEngine';
import {
  PROFILE_STORAGE_KEY,
  deleteCustomBlueprint,
  loadProfile,
  loadProfileSync,
  recordChallengeCompletion,
  resetIdbConnectionCacheForTests,
  saveCustomBlueprint,
  saveProfile,
  saveProfileSync,
  updateSavedParkInProfile,
} from './persistence';

// ============================================================================
// ACTIVE SESSION POINTER & CONSTANTS
// ============================================================================

const ACTIVE_SESSION_STORAGE_KEY = 'pct:activeSession:v1';
const CHAIN_TICK_COOLDOWN_MS = 135;
const BRAKE_HISS_COOLDOWN_MS = 165;
const HUD_SYNC_INTERVAL_MS = 200;
const PERIODIC_AUTOSAVE_MS = 15_000;
const DEBOUNCE_PERSIST_MS = 350;
const MAX_SIM_SUBSTEP_DT = 0.05;
const MAX_SIM_SUBSTEPS_PER_TICK = 5;

interface ActiveSessionPointer {
  mode: GameMode;
  challengeId: string | null;
  selectedCoasterId: string | null;
}

const MEDAL_RANK: Record<ChallengeMedal, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
};

function hasStoredLocalProfile(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return Boolean(window.localStorage.getItem(PROFILE_STORAGE_KEY));
  } catch {
    return false;
  }
}

function readActiveSessionPointer(): ActiveSessionPointer | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSessionPointer>;
    if (parsed.mode !== 'sandbox' && parsed.mode !== 'challenge') return null;
    return {
      mode: parsed.mode,
      challengeId: typeof parsed.challengeId === 'string' ? parsed.challengeId : null,
      selectedCoasterId:
        typeof parsed.selectedCoasterId === 'string' ? parsed.selectedCoasterId : null,
    };
  } catch {
    return null;
  }
}

function writeActiveSessionPointer(ptr: ActiveSessionPointer): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(ptr));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function computeInitialPeakProfit(world: GameWorld): MoneyCents {
  return Math.max(0, world.finance.netProfitPerHourCents);
}

function computeInitialMaxExcitement(world: GameWorld): number {
  let maxE = 0;
  for (let i = 0; i < world.coasters.length; i++) {
    const e = world.coasters[i].ratings?.excitement ?? 0;
    if (e > maxE) maxE = e;
  }
  return maxE;
}

// ============================================================================
// MODULE RUNTIME ENGINE & CONTROLLER REFS
// ============================================================================

const world = new GameWorld();
let lsHadProfile = false;
let initialProfile: PersistedProfileV1;
let hasUserMutated = false;
let hasUserChangedSimSpeed = false;
let idbHydrated = false;
let canvasController: IsoCanvasController | null = null;
let lastChainTickAtMs = 0;
let lastBrakeHissAtMs = 0;
let lastHudSyncAtMs = 0;
let lastAutosaveAtMs = 0;
let challengePeakProfitPerHourCents: MoneyCents = 0;
let challengeMaxExcitement = 0;
let listenersBound = false;
let debouncedPersistTimer: ReturnType<typeof setTimeout> | null = null;
let customBlueprintSeq = 0;
const prevCoasterMasks: number[] = [];

function hydrateWorldSynchronously(): PersistedProfileV1 {
  lsHadProfile = hasStoredLocalProfile();
  const profile = loadProfileSync();
  const pointer = readActiveSessionPointer();

  // Sync audio mute state with persisted profile setting
  setAudioMuted(profile.settings.muted);

  let restored = false;
  if (
    pointer?.mode === 'challenge' &&
    pointer.challengeId &&
    getChallengeDef(pointer.challengeId) &&
    profile.activeSaves.challenges[pointer.challengeId]
  ) {
    world.restoreParkState(profile.activeSaves.challenges[pointer.challengeId]);
    restored = true;
  } else if (profile.activeSaves.sandbox) {
    world.restoreParkState(profile.activeSaves.sandbox);
    restored = true;
  }

  if (!restored) {
    world.startSandbox({
      infiniteMoney: true,
      freezeRideAge: profile.settings.freezeRideAge,
      disableBreakdowns: profile.settings.disableBreakdowns,
    });
  }

  if (
    pointer?.selectedCoasterId &&
    world.coasters.some((c) => c.id === pointer.selectedCoasterId)
  ) {
    world.selectCoaster(pointer.selectedCoasterId);
  }

  world.setSimSpeed(profile.settings.defaultSimSpeed);
  challengePeakProfitPerHourCents = computeInitialPeakProfit(world);
  challengeMaxExcitement = computeInitialMaxExcitement(world);

  return profile;
}

initialProfile = hydrateWorldSynchronously();

const DEFAULT_CAMERA_STATE: CameraState = {
  x: world.terrain.mapSize * 0.5,
  y: world.terrain.mapSize * 0.5,
  zoom: 0.95,
  rotation: 0,
  followCoasterId: null,
  showHeightMarkers: initialProfile.settings.heightMarkersVisible,
  showGForceOverlay: initialProfile.settings.showGForceOverlay,
  showGrid: true,
};

// ============================================================================
// ZUSTAND STORE INTERFACE
// ============================================================================

export interface ActionResult {
  ok: boolean;
  reason?: string | null;
}

export interface BlueprintImportResult {
  ok: boolean;
  error?: string;
  coasterId?: string;
  name?: string;
}

export interface GameStoreState {
  worldState: GameWorldStateSnapshot;
  profile: PersistedProfileV1;
  activeCategory: TrackPieceCategory;
  inspectorOpen: boolean;
  coasterPickerOpen: boolean;
  challengeHubOpen: boolean;
  financeModalOpen: boolean;
  autoCompleteConfirmPending: boolean;
  autoCompleteError: string | null;
  onboardingDismissed: boolean;
  lastDemolishedCoaster: {
    name: string;
    blueprint: SavedBlueprintV1;
    origin: TrackCursor;
    refundedCents: MoneyCents;
  } | null;
  muted: boolean;
  cameraState: CameraState;

  // Render & Lifecycle Bridges
  getRenderSnapshot: () => ReturnType<GameWorld['getRenderSnapshot']>;
  attachCanvasController: (controller: IsoCanvasController | null) => void;
  bindLifecyclePersistence: () => () => void;
  hydrateFromIdb: () => Promise<void>;
  flushSaveSync: (markMutated?: boolean) => void;
  saveNow: (markMutated?: boolean) => void;
  resetForTests: () => void;

  // Simulation Loop
  stepSimulation: (realDtSec: number) => void;
  setSimSpeed: (speed: SimSpeed) => void;

  // Audio & Settings
  toggleMute: () => void;
  updateSettings: (patch: Partial<AppSettings>) => void;

  // Modals / Drawers / UI State
  setActiveCategory: (category: TrackPieceCategory) => void;
  setInspectorOpen: (open: boolean) => void;
  setCoasterPickerOpen: (open: boolean) => void;
  setChallengeHubOpen: (open: boolean) => void;
  setFinanceModalOpen: (open: boolean) => void;
  dismissOnboarding: () => void;

  // Canvas & Camera Controls
  onCanvasTileTap: (x: number, y: number, z: number) => void;
  onCanvasTrackTap: (coasterId: string, pieceIndex: number) => void;
  onCameraStateChange: (camera: CameraState) => void;
  rotateCameraCW: () => void;
  rotateCameraCCW: () => void;
  zoomCameraIn: () => void;
  zoomCameraOut: () => void;
  centerCameraOnSelected: () => void;
  toggleFollowTrain: () => void;
  toggleHeightMarkers: () => void;
  toggleGForceOverlay: () => void;

  // Coaster Creation, Selection & Track Building
  createCoaster: (type: CoasterTypeId, name?: string) => ActionResult;
  selectCoaster: (coasterId: string | null) => void;
  setBuildOrigin: (x: number, y: number, z: number, heading?: Heading) => void;
  rotateBuildOrigin: (dh: -1 | 1) => void;
  setSelectedPieceType: (pieceType: TrackPieceType) => void;
  setChainLift: (enabled: boolean) => void;
  setBrakeSpeedMph: (mph: number) => void;
  placeSelectedPiece: () => ActionResult;
  undoLastPiece: () => { ok: boolean; refundedCents: MoneyCents };
  demolishBackToPiece: (pieceIndex: number) => { ok: boolean; refundedCents: MoneyCents };
  demolishCoaster: (coasterId?: string) => { ok: boolean; refundedCents: MoneyCents };
  undoDemolishCoaster: () => ActionResult;
  dismissUndoDemolish: () => void;
  handleAutoCompleteTap: () => ActionResult;
  cancelAutoCompletePreview: () => void;

  // Ride Operations, Telemetry & Economy
  setRideStatus: (coasterId: string, status: RideStatus) => ActionResult;
  resetCoasterCrashOrStall: (coasterId: string) => void;
  setTicketPriceCents: (coasterId: string, cents: MoneyCents) => void;
  stepTicketPrice: (coasterId: string, deltaSteps: number) => MoneyCents;
  setOperatingConfig: (
    coasterId: string,
    patch: Partial<CoasterOperatingConfig>,
  ) => ActionResult;
  setCoasterColors: (coasterId: string, colors: Partial<CoasterColors>) => void;
  renameCoaster: (coasterId: string, name: string) => void;
  setInspectionInterval: (
    coasterId: string,
    intervalMin: 10 | 20 | 30 | 45 | 60 | 0,
  ) => void;
  callMechanic: (coasterId: string) => void;
  refurbishCoaster: (coasterId: string) => ActionResult;

  // Park Finance & Modes
  borrowLoan: (steps?: number) => ActionResult;
  repayLoan: (steps?: number) => ActionResult;
  repayAllLoan: () => ActionResult;
  canBorrowLoan: (steps?: number) => boolean;
  canRepayLoan: (steps?: number) => boolean;
  startSandbox: (options?: SandboxOptions) => void;
  setSandboxOptions: (options: Partial<SandboxOptions>) => void;
  startChallenge: (challengeId: string) => ActionResult;
  keepPlayingAfterWin: () => void;

  // Blueprints & track editing
  loadBlueprint: (blueprint: SavedBlueprintV1) => ActionResult;
  selectTrackPiece: (coasterId: string, pieceIndex: number | null) => void;
  editFromTrackSection: (coasterId: string, pieceIndex: number) => ActionResult;
  deleteSinglePiece: (coasterId: string, pieceIndex: number) => ActionResult;
  exportSelectedBlueprintJson: () => { ok: true; json: string } | { ok: false; error: string };
  importBlueprintFromJson: (rawJson: string) => BlueprintImportResult;
  deleteBlueprint: (blueprintId: string) => void;
}

// ============================================================================
// STORE IMPLEMENTATION
// ============================================================================

export const useGameStore = create<GameStoreState>((set, get) => {
  const syncSnapshot = (extra?: Partial<GameStoreState>) => {
    set({
      worldState: world.getState(),
      profile: initialProfile,
      muted: getAudioMuted(),
      ...extra,
    });
  };

  const clearDebouncedPersist = (): void => {
    if (debouncedPersistTimer !== null) {
      clearTimeout(debouncedPersistTimer);
      debouncedPersistTimer = null;
    }
  };

  const syncChallengeProgressToProfile = (): void => {
    if (world.mode !== 'challenge' || !world.challengeStatus) return;
    const cs = world.challengeStatus;
    if (cs.state !== 'won' || cs.achievedMedal === 'none') return;
    const existing = initialProfile.challengeProgress[cs.challengeId];
    if (
      !existing ||
      MEDAL_RANK[cs.achievedMedal] > MEDAL_RANK[existing.bestMedal] ||
      challengePeakProfitPerHourCents > existing.bestPeakProfitPerHourCents ||
      challengeMaxExcitement > existing.bestMaxExcitement
    ) {
      initialProfile = recordChallengeCompletion(
        initialProfile,
        cs.challengeId,
        cs.achievedMedal,
        cs.monthsElapsed,
        challengePeakProfitPerHourCents,
        challengeMaxExcitement,
      );
    }
  };

  const persistCurrentPark = (syncOnly: boolean, markMutated: boolean): void => {
    clearDebouncedPersist();
    if (markMutated) {
      hasUserMutated = true;
    }
    syncChallengeProgressToProfile();
    const parkState = world.serializeParkState();
    initialProfile = updateSavedParkInProfile(initialProfile, parkState);
    writeActiveSessionPointer({
      mode: world.mode,
      challengeId: world.challengeId,
      selectedCoasterId: world.selectedCoasterId,
    });
    if (syncOnly) {
      saveProfileSync(initialProfile);
    } else {
      void saveProfile(initialProfile);
    }
  };

  const scheduleDebouncedPersist = (markMutated: boolean): void => {
    if (markMutated) {
      hasUserMutated = true;
    }
    clearDebouncedPersist();
    debouncedPersistTimer = setTimeout(() => {
      debouncedPersistTimer = null;
      persistCurrentPark(false, false);
    }, DEBOUNCE_PERSIST_MS);
  };

  const syncControllerSettings = (settings: AppSettings): void => {
    if (!canvasController) return;
    canvasController.setUnits(settings.preferredUnits);
    canvasController.setHeightMarkers(settings.heightMarkersVisible);
    canvasController.setGForceOverlay(settings.showGForceOverlay);
  };

  const routeAudioCues = (cues: PhysicsAudioCue[]): void => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (let i = 0; i < cues.length; i++) {
      const cue = cues[i];
      if (cue.type === 'chain_tick') {
        if (now - lastChainTickAtMs >= CHAIN_TICK_COOLDOWN_MS) {
          lastChainTickAtMs = now;
          playChainTick(0.55);
        }
      } else if (cue.type === 'brake_hiss') {
        if (now - lastBrakeHissAtMs >= BRAKE_HISS_COOLDOWN_MS) {
          lastBrakeHissAtMs = now;
          playBrakeHiss(0.16);
        }
      } else if (cue.type === 'crash') {
        playCrash();
        triggerHaptic('crash');
      }
    }
  };

  return {
    worldState: world.getState(),
    profile: initialProfile,
    activeCategory: 'basic',
    inspectorOpen: false,
    coasterPickerOpen: false,
    challengeHubOpen: false,
    financeModalOpen: false,
    autoCompleteConfirmPending: false,
    autoCompleteError: null,
    onboardingDismissed: false,
    lastDemolishedCoaster: null,
    muted: getAudioMuted(),
    cameraState: { ...DEFAULT_CAMERA_STATE },

    getRenderSnapshot: () => world.getRenderSnapshot(),

    attachCanvasController: (controller) => {
      canvasController = controller;
      if (controller) {
        syncControllerSettings(initialProfile.settings);
        set({ cameraState: controller.getCameraState() });
      }
    },

    bindLifecyclePersistence: () => {
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        return () => {};
      }
      if (listenersBound) {
        return () => {};
      }
      listenersBound = true;

      const handlePageHide = () => {
        get().flushSaveSync(false);
      };
      const handleVisibilityChange = () => {
        get().flushSaveSync(false);
      };

      window.addEventListener('pagehide', handlePageHide);
      window.addEventListener('beforeunload', handlePageHide);
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('beforeunload', handlePageHide);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        listenersBound = false;
      };
    },

    hydrateFromIdb: async () => {
      if (idbHydrated) return;
      idbHydrated = true;
      try {
        const lsUpdatedAt = lsHadProfile
          ? Date.parse(initialProfile.updatedAtIso || '') || 0
          : 0;
        const loaded = await loadProfile();
        const loadedUpdatedAt = Date.parse(loaded.updatedAtIso || '') || 0;

        if (!hasUserMutated && loadedUpdatedAt > lsUpdatedAt) {
          initialProfile = loaded;
          setAudioMuted(loaded.settings.muted);
          const pointer = readActiveSessionPointer();
          let restoredActivePark = false;
          if (
            pointer?.mode === 'challenge' &&
            pointer.challengeId &&
            getChallengeDef(pointer.challengeId) &&
            loaded.activeSaves.challenges[pointer.challengeId]
          ) {
            world.restoreParkState(loaded.activeSaves.challenges[pointer.challengeId]);
            restoredActivePark = true;
          } else if (loaded.activeSaves.sandbox) {
            world.restoreParkState(loaded.activeSaves.sandbox);
            restoredActivePark = true;
          }
          if (
            pointer?.selectedCoasterId &&
            world.coasters.some((c) => c.id === pointer.selectedCoasterId)
          ) {
            world.selectCoaster(pointer.selectedCoasterId);
          }
          if (
            !hasUserChangedSimSpeed &&
            (!restoredActivePark || loaded.settings.defaultSimSpeed !== undefined)
          ) {
            world.setSimSpeed(loaded.settings.defaultSimSpeed);
          }
          challengePeakProfitPerHourCents = computeInitialPeakProfit(world);
          challengeMaxExcitement = computeInitialMaxExcitement(world);
          syncControllerSettings(loaded.settings);
          syncSnapshot();
        }
      } catch {
        // Ignore IDB failures in restricted Safari contexts
      }
    },

    flushSaveSync: (markMutated = false) => {
      persistCurrentPark(true, markMutated);
      set({ profile: initialProfile });
    },

    saveNow: (markMutated = true) => {
      persistCurrentPark(false, markMutated);
      set({ profile: initialProfile });
    },

    resetForTests: () => {
      clearDebouncedPersist();
      resetIdbConnectionCacheForTests();
      hasUserMutated = false;
      hasUserChangedSimSpeed = false;
      idbHydrated = false;
      lastChainTickAtMs = 0;
      lastBrakeHissAtMs = 0;
      lastHudSyncAtMs = 0;
      lastAutosaveAtMs = 0;
      initialProfile = hydrateWorldSynchronously();
      challengePeakProfitPerHourCents = computeInitialPeakProfit(world);
      challengeMaxExcitement = computeInitialMaxExcitement(world);
      set({
        worldState: world.getState(),
        profile: initialProfile,
        activeCategory: 'basic',
        inspectorOpen: false,
        coasterPickerOpen: false,
        challengeHubOpen: false,
        financeModalOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
        onboardingDismissed: false,
    lastDemolishedCoaster: null,
        muted: getAudioMuted(),
        cameraState: {
          ...DEFAULT_CAMERA_STATE,
          showHeightMarkers: initialProfile.settings.heightMarkersVisible,
          showGForceOverlay: initialProfile.settings.showGForceOverlay,
        },
      });
    },

    stepSimulation: (realDtSec) => {
      if (world.simSpeed === 0 || !Number.isFinite(realDtSec) || realDtSec <= 0) {
        return;
      }

      let prevChallengeState = world.challengeStatus?.state ?? null;
      let prevMedal: ChallengeMedal = world.challengeStatus?.achievedMedal ?? 'none';
      const prevCoasterLen = world.coasters.length;
      for (let i = 0; i < prevCoasterLen; i++) {
        const c = world.coasters[i];
        prevCoasterMasks[i] =
          (c.crashed ? 1 : 0) | (c.stalled ? 2 : 0) | (c.ratings ? 4 : 0);
      }

      let rem = Math.min(0.25, realDtSec);
      let slices = 0;
      let importantTransition = false;
      let wonOrUpgraded = false;

      while (rem > 1e-6 && slices < MAX_SIM_SUBSTEPS_PER_TICK) {
        const slice = Math.min(MAX_SIM_SUBSTEP_DT, rem);
        rem -= slice;
        slices++;

        const cues = world.step(slice);
        if (cues.length > 0) {
          routeAudioCues(cues);
        }

        if (world.mode === 'challenge') {
          if (world.finance.netProfitPerHourCents > challengePeakProfitPerHourCents) {
            challengePeakProfitPerHourCents = world.finance.netProfitPerHourCents;
          }
          const cs = world.challengeStatus;
          if (cs) {
            if (prevChallengeState !== cs.state) {
              importantTransition = true;
            }
            const medalUpgraded = MEDAL_RANK[cs.achievedMedal] > MEDAL_RANK[prevMedal];
            const justWon = prevChallengeState !== 'won' && cs.state === 'won';
            if ((justWon || medalUpgraded) && cs.achievedMedal !== 'none') {
              importantTransition = true;
              wonOrUpgraded = true;
            }
            prevChallengeState = cs.state;
            prevMedal = cs.achievedMedal;
          }
        }
      }

      if (world.coasters.length !== prevCoasterLen) {
        importantTransition = true;
      }
      for (let i = 0; i < world.coasters.length; i++) {
        const c = world.coasters[i];
        const mask =
          (c.crashed ? 1 : 0) | (c.stalled ? 2 : 0) | (c.ratings ? 4 : 0);
        if (i >= prevCoasterLen || prevCoasterMasks[i] !== mask) {
          importantTransition = true;
        }
        if (c.ratings && c.ratings.excitement > challengeMaxExcitement) {
          challengeMaxExcitement = c.ratings.excitement;
        }
      }

      if (wonOrUpgraded && world.challengeStatus) {
        const cs = world.challengeStatus;
        playSuccess();
        triggerHaptic('build');
        initialProfile = recordChallengeCompletion(
          initialProfile,
          cs.challengeId,
          cs.achievedMedal,
          cs.monthsElapsed,
          challengePeakProfitPerHourCents,
          challengeMaxExcitement,
        );
        persistCurrentPark(false, true);
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastAutosaveAtMs >= PERIODIC_AUTOSAVE_MS) {
        lastAutosaveAtMs = now;
        persistCurrentPark(false, false);
      }

      if (importantTransition || now - lastHudSyncAtMs >= HUD_SYNC_INTERVAL_MS) {
        lastHudSyncAtMs = now;
        syncSnapshot();
      }
    },

    setSimSpeed: (speed) => {
      hasUserChangedSimSpeed = true;
      world.setSimSpeed(speed);
      playClick();
      triggerHaptic('tap');
      syncSnapshot();
    },

    toggleMute: () => {
      const next = !getAudioMuted();
      setAudioMuted(next);
      initialProfile = {
        ...initialProfile,
        settings: {
          ...initialProfile.settings,
          muted: next,
        },
      };
      if (!next) {
        playClick();
      }
      triggerHaptic('tap');
      persistCurrentPark(true, true);
      void saveProfile(initialProfile);
      syncSnapshot({ muted: next });
    },

    updateSettings: (patch) => {
      const nextSettings: AppSettings = {
        ...initialProfile.settings,
        ...patch,
      };
      initialProfile = {
        ...initialProfile,
        settings: nextSettings,
      };
      if (typeof patch.muted === 'boolean') {
        setAudioMuted(patch.muted);
      }
      if (world.mode === 'sandbox') {
        world.setSandboxOptions({
          freezeRideAge: nextSettings.freezeRideAge,
          disableBreakdowns: nextSettings.disableBreakdowns,
        });
      }
      syncControllerSettings(nextSettings);
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    setActiveCategory: (category) => {
      playClick();
      set({
        activeCategory: category,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    setInspectorOpen: (open) => {
      playClick();
      set({
        inspectorOpen: open,
        ...(open
          ? {
              coasterPickerOpen: false,
              challengeHubOpen: false,
              financeModalOpen: false,
            }
          : {}),
      });
    },

    setCoasterPickerOpen: (open) => {
      playClick();
      set({
        coasterPickerOpen: open,
        ...(open
          ? {
              inspectorOpen: false,
              challengeHubOpen: false,
              financeModalOpen: false,
            }
          : {}),
      });
    },

    setChallengeHubOpen: (open) => {
      playClick();
      set({
        challengeHubOpen: open,
        ...(open
          ? {
              inspectorOpen: false,
              coasterPickerOpen: false,
              financeModalOpen: false,
            }
          : {}),
      });
    },

    setFinanceModalOpen: (open) => {
      playClick();
      set({
        financeModalOpen: open,
        ...(open
          ? {
              inspectorOpen: false,
              coasterPickerOpen: false,
              challengeHubOpen: false,
            }
          : {}),
      });
    },

    dismissOnboarding: () => {
      set({ onboardingDismissed: true });
    },

    onCanvasTileTap: (x, y, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        return;
      }
      const selected = world.selectedCoaster;
      if (selected && selected.pieces.length === 0) {
        world.setBuildOrigin(x, y, z);
        playClick();
        triggerHaptic('tap');
        scheduleDebouncedPersist(true);
        syncSnapshot({
          autoCompleteConfirmPending: false,
          autoCompleteError: null,
        });
      }
    },

    onCanvasTrackTap: (coasterId, pieceIndex) => {
      world.selectTrackPieceIndex(coasterId, pieceIndex);
      playClick();
      triggerHaptic('tap');
      syncSnapshot({
        inspectorOpen: true,
        coasterPickerOpen: false,
        challengeHubOpen: false,
        financeModalOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    onCameraStateChange: (camera) => {
      set({ cameraState: { ...camera } });
    },

    rotateCameraCW: () => {
      canvasController?.rotateCW();
      playClick();
    },

    rotateCameraCCW: () => {
      canvasController?.rotateCCW();
      playClick();
    },

    zoomCameraIn: () => {
      canvasController?.zoomIn();
      playClick();
    },

    zoomCameraOut: () => {
      canvasController?.zoomOut();
      playClick();
    },

    centerCameraOnSelected: () => {
      if (!canvasController) return;
      const coaster = world.selectedCoaster;
      if (coaster && coaster.pieces.length > 0) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;

        for (let i = 0; i < coaster.pieces.length; i++) {
          const samples = coaster.pieces[i].samples;
          for (let j = 0; j < samples.length; j++) {
            const s = samples[j];
            if (
              !Number.isFinite(s.x) ||
              !Number.isFinite(s.y) ||
              !Number.isFinite(s.z)
            ) {
              continue;
            }
            if (s.x < minX) minX = s.x;
            if (s.x > maxX) maxX = s.x;
            if (s.y < minY) minY = s.y;
            if (s.y > maxY) maxY = s.y;
            if (s.z < minZ) minZ = s.z;
            if (s.z > maxZ) maxZ = s.z;
          }
        }

        if (
          Number.isFinite(minX) &&
          Number.isFinite(maxX) &&
          Number.isFinite(minY) &&
          Number.isFinite(maxY) &&
          Number.isFinite(minZ) &&
          Number.isFinite(maxZ)
        ) {
          canvasController.centerOn(
            (minX + maxX) * 0.5,
            (minY + maxY) * 0.5,
            (minZ + maxZ) * 0.5,
          );
        } else if (
          Number.isFinite(coaster.origin.x) &&
          Number.isFinite(coaster.origin.y) &&
          Number.isFinite(coaster.origin.z)
        ) {
          canvasController.centerOn(
            coaster.origin.x + 0.5,
            coaster.origin.y + 0.5,
            coaster.origin.z,
          );
        } else {
          canvasController.centerOn(
            world.terrain.mapSize * 0.5,
            world.terrain.mapSize * 0.5,
            0,
          );
        }
      } else if (
        coaster &&
        Number.isFinite(coaster.origin.x) &&
        Number.isFinite(coaster.origin.y) &&
        Number.isFinite(coaster.origin.z)
      ) {
        canvasController.centerOn(
          coaster.origin.x + 0.5,
          coaster.origin.y + 0.5,
          coaster.origin.z,
        );
      } else {
        canvasController.centerOn(
          world.terrain.mapSize * 0.5,
          world.terrain.mapSize * 0.5,
          0,
        );
      }
      playClick();
    },

    toggleFollowTrain: () => {
      if (!canvasController) return;
      const currentFollow = canvasController.getCameraState().followCoasterId;
      const targetId = world.selectedCoasterId ?? world.coasters[0]?.id ?? null;
      const nextFollow = currentFollow ? null : targetId;
      canvasController.setFollowTrain(nextFollow);
      playClick();
      set({ cameraState: canvasController.getCameraState() });
    },

    toggleHeightMarkers: () => {
      const nextVisible = !(
        canvasController?.getCameraState().showHeightMarkers ??
        initialProfile.settings.heightMarkersVisible
      );
      canvasController?.setHeightMarkers(nextVisible);
      initialProfile = {
        ...initialProfile,
        settings: {
          ...initialProfile.settings,
          heightMarkersVisible: nextVisible,
        },
      };
      playClick();
      persistCurrentPark(false, true);
      syncSnapshot({
        cameraState: canvasController
          ? canvasController.getCameraState()
          : { ...get().cameraState, showHeightMarkers: nextVisible },
      });
    },

    toggleGForceOverlay: () => {
      const nextVisible = !(
        canvasController?.getCameraState().showGForceOverlay ??
        initialProfile.settings.showGForceOverlay
      );
      canvasController?.setGForceOverlay(nextVisible);
      initialProfile = {
        ...initialProfile,
        settings: {
          ...initialProfile.settings,
          showGForceOverlay: nextVisible,
        },
      };
      playClick();
      persistCurrentPark(false, true);
      syncSnapshot({
        cameraState: canvasController
          ? canvasController.getCameraState()
          : { ...get().cameraState, showGForceOverlay: nextVisible },
      });
    },

    createCoaster: (type, name) => {
      const res = world.createCoaster(type, name);
      if (!res.ok) {
        triggerHaptic('error');
        return { ok: false, reason: res.reason };
      }
      playBuild();
      triggerHaptic('build');
      persistCurrentPark(false, true);
      syncSnapshot({
        coasterPickerOpen: false,
        activeCategory: 'basic',
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      get().centerCameraOnSelected();
      return { ok: true };
    },

    selectCoaster: (coasterId) => {
      world.selectCoaster(coasterId);
      playClick();
      writeActiveSessionPointer({
        mode: world.mode,
        challengeId: world.challengeId,
        selectedCoasterId: world.selectedCoasterId,
      });
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    setBuildOrigin: (x, y, z, heading) => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z) ||
        !(
          heading === undefined ||
          heading === 0 ||
          heading === 1 ||
          heading === 2 ||
          heading === 3
        )
      ) {
        return;
      }
      world.setBuildOrigin(x, y, z, heading);
      scheduleDebouncedPersist(true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    rotateBuildOrigin: (dh) => {
      world.rotateBuildOrigin(dh);
      playClick();
      scheduleDebouncedPersist(true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    setSelectedPieceType: (pieceType) => {
      world.setSelectedPieceType(pieceType);
      playClick();
      scheduleDebouncedPersist(true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    setChainLift: (enabled) => {
      world.setChainLift(enabled);
      playClick();
      scheduleDebouncedPersist(true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    setBrakeSpeedMph: (mph) => {
      if (!Number.isFinite(mph)) return;
      world.setBrakeSpeedMph(mph);
      scheduleDebouncedPersist(true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    placeSelectedPiece: () => {
      const res = world.placeSelectedPiece();
      if (!res.ok) {
        triggerHaptic('error');
        syncSnapshot({ autoCompleteError: res.reason });
        return res;
      }
      const cursor = world.getRenderSnapshot().buildCursor;
      if (cursor) {
        canvasController?.ensureWorldPointVisible(cursor.x, cursor.y, cursor.z);
      }
      playBuild();
      triggerHaptic('build');
      scheduleDebouncedPersist(true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      return res;
    },

    undoLastPiece: () => {
      const res = world.undoLastPiece();
      if (res.ok) {
        const cursor = world.getRenderSnapshot().buildCursor;
        if (cursor) {
          canvasController?.ensureWorldPointVisible(cursor.x, cursor.y, cursor.z);
        }
        playDemolish();
        triggerHaptic('tap');
        scheduleDebouncedPersist(true);
      }
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      return res;
    },

    demolishBackToPiece: (pieceIndex) => {
      const res = world.demolishBackToPiece(pieceIndex);
      if (res.ok) {
        const cursor = world.getRenderSnapshot().buildCursor;
        if (cursor) {
          canvasController?.ensureWorldPointVisible(cursor.x, cursor.y, cursor.z);
        }
        playDemolish();
        triggerHaptic('tap');
        scheduleDebouncedPersist(true);
      }
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      return res;
    },

    demolishCoaster: (coasterId) => {
      const targetId = coasterId ?? world.selectedCoasterId;
      const target = targetId ? world.coasters.find((c) => c.id === targetId) : undefined;
      const snapshot =
        target && target.pieces.length > 0
          ? {
              name: target.name,
              blueprint: serializeCoasterToBlueprint(target),
              origin: { ...target.pieces[0].entry },
            }
          : null;
      const res = world.demolishCoaster(coasterId);
      if (res.ok) {
        if (canvasController?.getCameraState().followCoasterId) {
          canvasController.setFollowTrain(null);
        }
        if (world.coasters.length === 0) {
          canvasController?.centerOn(
            world.terrain.mapSize * 0.5,
            world.terrain.mapSize * 0.5,
            0,
          );
        }
        playDemolish();
        triggerHaptic('tap');
        persistCurrentPark(false, true);
      }
      syncSnapshot({
        inspectorOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
        lastDemolishedCoaster:
          res.ok && snapshot
            ? { ...snapshot, refundedCents: res.refundedCents }
            : get().lastDemolishedCoaster,
        cameraState: canvasController
          ? canvasController.getCameraState()
          : get().cameraState,
      });
      return res;
    },

    handleAutoCompleteTap: () => {
      const { autoCompleteConfirmPending } = get();
      if (!autoCompleteConfirmPending) {
        const preview = world.previewAutoComplete();
        if (!preview.reachable || preview.pieces.length === 0) {
          triggerHaptic('error');
          syncSnapshot({
            autoCompleteConfirmPending: false,
            autoCompleteError:
              preview.reason ?? 'Auto-complete could not close circuit',
          });
          return {
            ok: false,
            reason: preview.reason ?? 'Auto-complete could not close circuit',
          };
        }
        playClick();
        syncSnapshot({
          autoCompleteConfirmPending: true,
          autoCompleteError: null,
        });
        return { ok: true };
      }

      const commit = world.commitAutoComplete();
      if (!commit.ok) {
        triggerHaptic('error');
        syncSnapshot({
          autoCompleteConfirmPending: false,
          autoCompleteError: commit.reason ?? 'Auto-complete failed',
        });
        return { ok: false, reason: commit.reason };
      }
      playSuccess();
      triggerHaptic('build');
      persistCurrentPark(false, true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      return { ok: true };
    },

    cancelAutoCompletePreview: () => {
      world.refreshGhostPreview();
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    setRideStatus: (coasterId, status) => {
      const res = world.setRideStatus(coasterId, status);
      if (!res.ok) {
        triggerHaptic('error');
      } else {
        playClick();
        triggerHaptic('tap');
        scheduleDebouncedPersist(true);
      }
      syncSnapshot();
      return res;
    },

    resetCoasterCrashOrStall: (coasterId) => {
      world.resetCoasterCrashOrStall(coasterId);
      playClick();
      triggerHaptic('tap');
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    setTicketPriceCents: (coasterId, cents) => {
      world.setTicketPriceCents(coasterId, cents);
      scheduleDebouncedPersist(true);
      syncSnapshot();
    },

    stepTicketPrice: (coasterId, deltaSteps) => {
      const next = world.stepTicketPrice(coasterId, deltaSteps);
      playClick();
      scheduleDebouncedPersist(true);
      syncSnapshot();
      return next;
    },

    setOperatingConfig: (coasterId, patch) => {
      // Defensive guard: never allow ticketPriceCents to overwrite via setOperatingConfig
      const { ticketPriceCents: _ignored, ...safePatch } = patch;
      const res = world.setOperatingConfig(coasterId, safePatch);
      if (!res.ok) {
        triggerHaptic('error');
      } else {
        playClick();
        persistCurrentPark(false, true);
      }
      syncSnapshot();
      return res;
    },

    undoDemolishCoaster: () => {
      const snap = get().lastDemolishedCoaster;
      if (!snap) {
        return { ok: false, reason: 'Nothing to undo.' };
      }
      const res = world.loadBlueprint(snap.blueprint, snap.origin);
      if (!res.ok) {
        triggerHaptic('error');
        return { ok: false, reason: res.reason };
      }
      playBuild();
      triggerHaptic('build');
      persistCurrentPark(false, true);
      syncSnapshot({
        lastDemolishedCoaster: null,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      get().centerCameraOnSelected();
      return { ok: true };
    },

    dismissUndoDemolish: () => {
      set({ lastDemolishedCoaster: null });
    },

    setCoasterColors: (coasterId, colors) => {
      world.setCoasterColors(coasterId, colors);
      playClick();
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    renameCoaster: (coasterId, name) => {
      world.renameCoaster(coasterId, name);
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    setInspectionInterval: (coasterId, intervalMin) => {
      world.setInspectionInterval(coasterId, intervalMin);
      playClick();
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    callMechanic: (coasterId) => {
      world.callMechanic(coasterId);
      playClick();
      triggerHaptic('tap');
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    refurbishCoaster: (coasterId) => {
      const res = world.refurbishCoaster(coasterId);
      if (res.ok) {
        playSuccess();
        triggerHaptic('build');
        persistCurrentPark(false, true);
      } else {
        triggerHaptic('error');
      }
      syncSnapshot();
      return { ok: res.ok, reason: res.reason };
    },

    borrowLoan: (steps = 1) => {
      const res = world.borrowLoan(steps);
      if (res.ok) {
        playClick();
        persistCurrentPark(false, true);
      } else {
        triggerHaptic('error');
      }
      syncSnapshot();
      return res;
    },

    repayLoan: (steps = 1) => {
      const res = world.repayLoan(steps);
      if (res.ok) {
        playClick();
        persistCurrentPark(false, true);
      } else {
        triggerHaptic('error');
      }
      syncSnapshot();
      return res;
    },

    repayAllLoan: () => {
      const res = world.repayAllLoan();
      if (res.ok) {
        playSuccess();
        persistCurrentPark(false, true);
      } else {
        triggerHaptic('error');
      }
      syncSnapshot();
      return res;
    },

    canBorrowLoan: (steps = 1) => world.canBorrowLoan(steps),

    canRepayLoan: (steps = 1) => world.canRepayLoan(steps),

    startSandbox: (options) => {
      world.startSandbox({
        infiniteMoney: options?.infiniteMoney ?? true,
        freezeRideAge:
          options?.freezeRideAge ?? initialProfile.settings.freezeRideAge,
        disableBreakdowns:
          options?.disableBreakdowns ?? initialProfile.settings.disableBreakdowns,
      });
      challengePeakProfitPerHourCents = 0;
      challengeMaxExcitement = 0;
      playClick();
      canvasController?.invalidateTerrain();
      canvasController?.centerOn(
        world.terrain.mapSize * 0.5,
        world.terrain.mapSize * 0.5,
        0,
      );
      persistCurrentPark(false, true);
      syncSnapshot({
        challengeHubOpen: false,
        inspectorOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
    },

    setSandboxOptions: (options) => {
      world.setSandboxOptions(options);
      if (
        typeof options.freezeRideAge === 'boolean' ||
        typeof options.disableBreakdowns === 'boolean'
      ) {
        initialProfile = {
          ...initialProfile,
          settings: {
            ...initialProfile.settings,
            ...(typeof options.freezeRideAge === 'boolean'
              ? { freezeRideAge: options.freezeRideAge }
              : {}),
            ...(typeof options.disableBreakdowns === 'boolean'
              ? { disableBreakdowns: options.disableBreakdowns }
              : {}),
          },
        };
      }
      playClick();
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    startChallenge: (challengeId) => {
      const def = getChallengeDef(challengeId);
      if (!def) {
        return { ok: false, reason: `Unknown challenge: ${challengeId}` };
      }
      world.startChallenge(challengeId);
      challengePeakProfitPerHourCents = computeInitialPeakProfit(world);
      challengeMaxExcitement = computeInitialMaxExcitement(world);
      playClick();
      canvasController?.invalidateTerrain();
      canvasController?.centerOn(
        world.terrain.mapSize * 0.5,
        world.terrain.mapSize * 0.5,
        0,
      );
      persistCurrentPark(false, true);
      syncSnapshot({
        challengeHubOpen: false,
        inspectorOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      return { ok: true };
    },

    keepPlayingAfterWin: () => {
      world.keepPlayingAfterWin();
      playClick();
      persistCurrentPark(false, true);
      syncSnapshot();
    },

    loadBlueprint: (blueprint) => {
      const res = world.loadBlueprint(blueprint);
      if (!res.ok) {
        triggerHaptic('error');
        return { ok: false, reason: res.reason };
      }
      playBuild();
      triggerHaptic('build');
      persistCurrentPark(false, true);
      syncSnapshot({
        coasterPickerOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      get().centerCameraOnSelected();
      return { ok: true };
    },

    selectTrackPiece: (coasterId, pieceIndex) => {
      world.selectTrackPieceIndex(coasterId, pieceIndex);
      if (pieceIndex !== null) {
        const snap = world.getRenderSnapshot();
        const coaster = snap.coasters.find((c) => c.id === coasterId);
        const piece = coaster?.pieces[pieceIndex];
        if (piece) {
          canvasController?.centerOn(piece.entry.x, piece.entry.y, piece.entry.z);
        }
      }
      syncSnapshot();
    },

    deleteSinglePiece: (coasterId, pieceIndex) => {
      world.selectCoaster(coasterId);
      const res = world.deleteSinglePiece(pieceIndex);
      if (!res.ok) {
        triggerHaptic('error');
        return { ok: false, reason: res.reason ?? 'Unable to delete that track section.' };
      }
      const cursor = world.getRenderSnapshot().buildCursor;
      if (cursor) {
        canvasController?.ensureWorldPointVisible(cursor.x, cursor.y, cursor.z);
      }
      playDemolish();
      triggerHaptic('tap');
      scheduleDebouncedPersist(true);
      syncSnapshot({
        inspectorOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      return { ok: true };
    },

    editFromTrackSection: (coasterId, pieceIndex) => {
      world.selectCoaster(coasterId);
      const res = world.demolishBackToPiece(pieceIndex);
      if (!res.ok) {
        triggerHaptic('error');
        return { ok: false, reason: 'Unable to edit from that track section.' };
      }
      const cursor = world.getRenderSnapshot().buildCursor;
      if (cursor) {
        canvasController?.centerOn(cursor.x, cursor.y, cursor.z);
      }
      playDemolish();
      triggerHaptic('tap');
      scheduleDebouncedPersist(true);
      syncSnapshot({
        inspectorOpen: false,
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      return { ok: true };
    },

    exportSelectedBlueprintJson: () => {
      const bp = world.exportSelectedCoasterBlueprint();
      if (!bp) {
        return {
          ok: false,
          error: 'Unable to export: select a coaster with track pieces first.',
        };
      }
      return {
        ok: true,
        json: exportBlueprintJson(bp),
      };
    },

    importBlueprintFromJson: (rawJson) => {
      const parsed = importBlueprintJson(rawJson);
      if (!parsed.ok) {
        triggerHaptic('error');
        return { ok: false, error: parsed.error };
      }

      let blueprintToSave = parsed.blueprint;
      if (STARTER_BLUEPRINTS.some((s) => s.id === blueprintToSave.id)) {
        let candidateId = `bp_custom_${Date.now()}`;
        if (
          STARTER_BLUEPRINTS.some((s) => s.id === candidateId) ||
          initialProfile.blueprints.some((b) => b.id === candidateId)
        ) {
          candidateId = `bp_custom_${Date.now()}_${++customBlueprintSeq}`;
        }
        blueprintToSave = {
          ...blueprintToSave,
          id: candidateId,
        };
      }

      const loaded = world.loadBlueprint(blueprintToSave);
      if (!loaded.ok) {
        triggerHaptic('error');
        return { ok: false, error: `Failed to place blueprint: ${loaded.reason}` };
      }

      initialProfile = saveCustomBlueprint(initialProfile, {
        ...blueprintToSave,
        builtIn: false,
      });
      playSuccess();
      triggerHaptic('build');
      persistCurrentPark(false, true);
      syncSnapshot({
        autoCompleteConfirmPending: false,
        autoCompleteError: null,
      });
      get().centerCameraOnSelected();
      return {
        ok: true,
        coasterId: loaded.coaster.id,
        name: loaded.coaster.name,
      };
    },

    deleteBlueprint: (blueprintId) => {
      initialProfile = deleteCustomBlueprint(initialProfile, blueprintId);
      playDemolish();
      persistCurrentPark(false, true);
      syncSnapshot();
    },
  };
});

export function getAllBlueprintsForProfile(
  profile: PersistedProfileV1,
): SavedBlueprintV1[] {
  const custom = profile.blueprints.filter((b) => !b.builtIn);
  return [...STARTER_BLUEPRINTS, ...custom];
}

export function getSafeMaxTrainsForCoaster(
  coaster: GameWorldStateSnapshot['coasters'][number],
): number {
  return getMaxSafeTrains(
    coaster.type,
    coaster.blockZones,
    coaster.operatingConfig.mode,
    coaster.stationLengthTiles,
    coaster.operatingConfig.numCarsPerTrain,
    coaster.totalLengthM,
  );
}
