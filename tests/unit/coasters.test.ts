import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  ALL_TRACK_PIECE_TYPES,
  COASTER_TYPE_LIST,
  COASTER_TYPES,
  TRACK_PIECE_PRICE_MODIFIERS,
  WORLD_SCALE,
  getAllowedPiecesForCoaster,
  getCoasterConfig,
  getMaxHeightWz,
  isChainLiftAllowedForPiece,
  isCoasterTypeId,
  isPieceAllowedForCoaster,
} from '@engine/coasters';
import type { CoasterTypeId, TrackPieceType } from '@engine/types';
import {
  bindAudioUnlockListeners,
  createSoundEngine,
  getAudioState,
  isMuted,
  playBrakeHiss,
  playBuild,
  playChainTick,
  playClick,
  playCrash,
  playDemolish,
  playSuccess,
  setMuted,
  soundEngine,
  triggerHaptic,
  unlockAudio,
  type AudioBufferLike,
  type AudioContextLike,
  type DocumentVisibilityTargetLike,
  type EventTargetLike,
  type StorageLike,
} from '@audio/soundEngine';

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

function createMockAudioContext(
  initialState: 'suspended' | 'running' | 'interrupted' | 'closed' = 'suspended',
) {
  let state = initialState;
  const oscillators: Array<{
    type: OscillatorType;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
  }> = [];
  const bufferSources: Array<{
    buffer: unknown;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
  }> = [];
  const gains: Array<{ connect: ReturnType<typeof vi.fn> }> = [];
  const filters: Array<{ type: BiquadFilterType; connect: ReturnType<typeof vi.fn> }> = [];

  const createParam = () => ({
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  });

  const resume = vi.fn(async () => {
    if (state === 'suspended' || state === 'interrupted') {
      state = 'running';
    }
  });

  const ctx: AudioContextLike & {
    setStateForTest(next: 'suspended' | 'running' | 'interrupted' | 'closed'): void;
  } = {
    get state() {
      return state;
    },
    setStateForTest(next) {
      state = next;
    },
    currentTime: 1.5,
    sampleRate: 22050,
    destination: { connect: vi.fn() },
    resume,
    createOscillator: vi.fn(() => {
      const node = {
        type: 'sine' as OscillatorType,
        frequency: createParam(),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(node);
      return node;
    }),
    createGain: vi.fn(() => {
      const node = {
        gain: createParam(),
        connect: vi.fn(),
      };
      gains.push(node);
      return node;
    }),
    createBiquadFilter: vi.fn(() => {
      const node = {
        type: 'lowpass' as BiquadFilterType,
        frequency: createParam(),
        Q: createParam(),
        connect: vi.fn(),
      };
      filters.push(node);
      return node;
    }),
    createBuffer: vi.fn((_channels: number, length: number, _sampleRate: number) => {
      const data = new Float32Array(length);
      return {
        getChannelData: () => data,
      };
    }),
    createBufferSource: vi.fn(() => {
      const node = {
        buffer: null as AudioBufferLike | null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      bufferSources.push(node);
      return node;
    }),
  };

  return { ctx, resume, oscillators, bufferSources, gains, filters };
}

function createFakeEventTarget() {
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const target: EventTargetLike & {
    dispatch(type: string): void;
    listenerCount(type: string): number;
  } = {
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type) {
      for (const listener of listeners.get(type) ?? []) {
        if (typeof listener === 'function') {
          listener({ type } as Event);
        } else {
          listener.handleEvent({ type } as Event);
        }
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return target;
}

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key) {
      return store.get(key) ?? null;
    },
    setItem(key, value) {
      store.set(key, value);
    },
  };
}

describe('1. COASTER_TYPES & COASTER_TYPE_LIST registry and guards', () => {
  const canonicalIds: CoasterTypeId[] = [
    'wooden',
    'steel_looping',
    'corkscrew',
    'hyper_giga',
    'inverted',
  ];

  it('exposes exactly 5 classic coasters in canonical order', () => {
    expect(COASTER_TYPE_LIST).toHaveLength(5);
    expect(COASTER_TYPE_LIST.map((c) => c.id)).toEqual(canonicalIds);
    expect(Object.keys(COASTER_TYPES)).toEqual(canonicalIds);
  });

  it('validates coaster type IDs strictly via isCoasterTypeId', () => {
    for (const id of canonicalIds) {
      expect(isCoasterTypeId(id)).toBe(true);
    }
    for (const invalid of [
      'looping',
      'giga',
      '',
      'WOODEN',
      null,
      undefined,
      42,
      {},
      'toString',
      '__proto__',
    ]) {
      expect(isCoasterTypeId(invalid)).toBe(false);
    }
  });

  it('returns matching config for valid IDs and throws on invalid IDs in getCoasterConfig', () => {
    for (const id of canonicalIds) {
      const cfg = getCoasterConfig(id);
      expect(cfg.id).toBe(id);
      expect(cfg).toBe(COASTER_TYPES[id]);
    }
    expect(() =>
      getCoasterConfig('looping' as unknown as CoasterTypeId),
    ).toThrow(/Unknown coaster type ID/);
    expect(() =>
      getCoasterConfig('invalid' as unknown as CoasterTypeId),
    ).toThrow(Error);
  });

  it('enforces shared physical/economic invariants across all 5 coasters', () => {
    expect(WORLD_SCALE.TILE_METERS).toBe(3.0);
    expect(WORLD_SCALE.WZ_METERS).toBe(0.75);
    expect(WORLD_SCALE.WZ_PER_LAND_STEP).toBe(2);
    expect(WORLD_SCALE.PRICE_MODIFIER_DIVISOR).toBe(65536);

    for (const cfg of COASTER_TYPE_LIST) {
      expect(cfg.seatsPerCar).toBe(4);
      expect(cfg.riderMassKg).toBe(70);
      expect(cfg.rollingFriction).toBeGreaterThan(0);
      expect(cfg.aeroDragFactor).toBeGreaterThan(0);
      expect(cfg.derailLatG).toBeGreaterThanOrEqual(4.0);
      expect(cfg.trackPriceCents).toBe(cfg.trackPriceDimes * 10);
      expect(cfg.supportPriceCents).toBe(cfg.supportPriceDimes * 10);
      expect(cfg.defaultTicketPriceCents).toBe(200);
      expect(cfg.defaultColors.trackPrimary).toMatch(HEX_COLOR_RE);
      expect(cfg.defaultColors.trackSpine).toMatch(HEX_COLOR_RE);
      expect(cfg.defaultColors.support).toMatch(HEX_COLOR_RE);
      expect(cfg.defaultColors.train).toMatch(HEX_COLOR_RE);
    }
  });
});

describe('2. Exact OpenRCT2 RTD constants verification (all 5 coasters)', () => {
  it('matches maxHeightSteps and maxClearanceWz = maxHeightSteps * 2', () => {
    const expectedSteps: Record<CoasterTypeId, number> = {
      wooden: 41,
      steel_looping: 35,
      corkscrew: 28,
      hyper_giga: 86,
      inverted: 42,
    };
    for (const [id, steps] of Object.entries(expectedSteps) as Array<
      [CoasterTypeId, number]
    >) {
      const cfg = getCoasterConfig(id);
      expect(cfg.maxHeightSteps).toBe(steps);
      expect(cfg.maxClearanceWz).toBe(steps * 2);
      expect(getMaxHeightWz(id)).toBe(steps * 2);
    }
  });

  it('matches track & support construction prices and upkeep tuples', () => {
    expect(COASTER_TYPES.wooden.trackPriceDimes).toBe(375);
    expect(COASTER_TYPES.wooden.supportPriceDimes).toBe(35);
    expect(COASTER_TYPES.steel_looping.trackPriceDimes).toBe(450);
    expect(COASTER_TYPES.steel_looping.supportPriceDimes).toBe(25);
    expect(COASTER_TYPES.corkscrew.trackPriceDimes).toBe(525);
    expect(COASTER_TYPES.corkscrew.supportPriceDimes).toBe(25);
    expect(COASTER_TYPES.hyper_giga.trackPriceDimes).toBe(600);
    expect(COASTER_TYPES.hyper_giga.supportPriceDimes).toBe(25);
    expect(COASTER_TYPES.inverted.trackPriceDimes).toBe(650);
    expect(COASTER_TYPES.inverted.supportPriceDimes).toBe(25);

    expect(COASTER_TYPES.wooden.upkeep).toEqual({
      base: 40,
      lengthMult: 20,
      perLift: 80,
      perTrain: 10,
      perCar: 3,
      perStation: 10,
    });
    expect(COASTER_TYPES.steel_looping.upkeep).toEqual({
      base: 40,
      lengthMult: 20,
      perLift: 80,
      perTrain: 10,
      perCar: 3,
      perStation: 10,
    });
    expect(COASTER_TYPES.corkscrew.upkeep).toEqual({
      base: 40,
      lengthMult: 20,
      perLift: 80,
      perTrain: 11,
      perCar: 3,
      perStation: 10,
    });
    expect(COASTER_TYPES.hyper_giga.upkeep).toEqual({
      base: 10,
      lengthMult: 20,
      perLift: 80,
      perTrain: 12,
      perCar: 3,
      perStation: 40,
    });
    expect(COASTER_TYPES.inverted.upkeep).toEqual({
      base: 40,
      lengthMult: 20,
      perLift: 80,
      perTrain: 13,
      perCar: 3,
      perStation: 10,
    });
  });

  it('matches ratingsMultipliers, bonusValue, unreliability, and baseRatings', () => {
    expect(COASTER_TYPES.wooden.ratingsMultipliers).toEqual({
      excitement: 52,
      intensity: 33,
      nausea: 8,
    });
    expect(COASTER_TYPES.steel_looping.ratingsMultipliers).toEqual({
      excitement: 50,
      intensity: 30,
      nausea: 10,
    });
    expect(COASTER_TYPES.corkscrew.ratingsMultipliers).toEqual({
      excitement: 50,
      intensity: 30,
      nausea: 10,
    });
    expect(COASTER_TYPES.hyper_giga.ratingsMultipliers).toEqual({
      excitement: 51,
      intensity: 32,
      nausea: 10,
    });
    expect(COASTER_TYPES.inverted.ratingsMultipliers).toEqual({
      excitement: 50,
      intensity: 30,
      nausea: 10,
    });

    expect(COASTER_TYPES.wooden.bonusValue).toBe(105);
    expect(COASTER_TYPES.wooden.unreliability).toBe(19);
    expect(COASTER_TYPES.steel_looping.bonusValue).toBe(95);
    expect(COASTER_TYPES.steel_looping.unreliability).toBe(15);
    expect(COASTER_TYPES.corkscrew.bonusValue).toBe(100);
    expect(COASTER_TYPES.corkscrew.unreliability).toBe(16);
    expect(COASTER_TYPES.hyper_giga.bonusValue).toBe(120);
    expect(COASTER_TYPES.hyper_giga.unreliability).toBe(14);
    expect(COASTER_TYPES.inverted.bonusValue).toBe(100);
    expect(COASTER_TYPES.inverted.unreliability).toBe(17);

    expect(COASTER_TYPES.wooden.baseRatings).toEqual({
      excitement: 3.2,
      intensity: 2.6,
      nausea: 2.0,
    });
    expect(COASTER_TYPES.steel_looping.baseRatings).toEqual({
      excitement: 3.0,
      intensity: 0.5,
      nausea: 0.2,
    });
    expect(COASTER_TYPES.corkscrew.baseRatings).toEqual({
      excitement: 3.0,
      intensity: 0.5,
      nausea: 0.2,
    });
    expect(COASTER_TYPES.hyper_giga.baseRatings).toEqual({
      excitement: 3.85,
      intensity: 0.4,
      nausea: 0.35,
    });
    expect(COASTER_TYPES.inverted.baseRatings).toEqual({
      excitement: 3.6,
      intensity: 2.8,
      nausea: 3.2,
    });
  });

  it('matches differentiating OpenRCT2 modifierWeights and requirements', () => {
    expect(COASTER_TYPES.wooden.modifierWeights.lengthE).toBe(873);
    expect(COASTER_TYPES.wooden.modifierWeights.avgSpeed).toEqual({
      e: 364088,
      i: 655360,
      n: 0,
    });
    expect(COASTER_TYPES.wooden.modifierWeights.gForces).toEqual({
      e: 40960,
      i: 34555,
      n: 49648,
    });
    expect(COASTER_TYPES.wooden.modifierWeights.proximityE).toBe(22367);

    expect(COASTER_TYPES.hyper_giga.modifierWeights.lengthE).toBe(819);
    expect(COASTER_TYPES.hyper_giga.modifierWeights.trainLengthE).toBe(140434);
    expect(COASTER_TYPES.hyper_giga.modifierWeights.maxSpeed).toEqual({
      e: 51366,
      i: 85019,
      n: 35424,
    });
    expect(COASTER_TYPES.hyper_giga.modifierWeights.drops).toEqual({
      e: 43690,
      i: 46811,
      n: 49152,
    });

    expect(COASTER_TYPES.inverted.modifierWeights.gForces).toEqual({
      e: 24576,
      i: 29789,
      n: 55606,
    });
    expect(COASTER_TYPES.inverted.modifierWeights.turns).toEqual({
      e: 26749,
      i: 29552,
      n: 57186,
    });
    expect(COASTER_TYPES.inverted.modifierWeights.sheltered).toEqual({
      e: 15420,
      i: 15291,
      n: 35108,
    });
    expect(COASTER_TYPES.inverted.modifierWeights.proximityE).toBe(15657);

    expect(COASTER_TYPES.wooden.requirements).toEqual({
      minDropHeightWz: 12,
      minMaxSpeedMph: 22.5,
      maxNegVertG: 0.1,
      minDrops: 2,
      minLengthM: 370,
      relaxIfInversions: false,
    });
    expect(COASTER_TYPES.steel_looping.requirements.relaxIfInversions).toBe(true);
    expect(COASTER_TYPES.steel_looping.requirements.minDropHeightWz).toBe(14);
    expect(COASTER_TYPES.corkscrew.requirements.relaxIfInversions).toBe(true);
    expect(COASTER_TYPES.corkscrew.requirements.maxNegVertG).toBe(0.4);
    expect(COASTER_TYPES.hyper_giga.requirements.minDropHeightWz).toBe(16);
    expect(COASTER_TYPES.hyper_giga.requirements.relaxIfInversions).toBe(false);
    expect(COASTER_TYPES.inverted.requirements.minDrops).toBe(0);
    expect(COASTER_TYPES.inverted.requirements.relaxIfInversions).toBe(true);
  });

  it('matches suspension envelopes, cable lift, and train limits', () => {
    expect(COASTER_TYPES.inverted.suspended).toBe(true);
    expect(COASTER_TYPES.inverted.hangOffsetM).toBe(-1.2);
    expect(COASTER_TYPES.inverted.clearanceBelowWz).toBe(2);
    expect(COASTER_TYPES.inverted.clearanceAboveWz).toBe(3);

    for (const id of [
      'wooden',
      'steel_looping',
      'corkscrew',
      'hyper_giga',
    ] as const) {
      expect(COASTER_TYPES[id].suspended).toBe(false);
      expect(COASTER_TYPES[id].hangOffsetM).toBe(0);
      expect(COASTER_TYPES[id].clearanceBelowWz).toBe(0);
      expect(COASTER_TYPES[id].clearanceAboveWz).toBe(3);
    }

    expect(COASTER_TYPES.hyper_giga.hasCableLift).toBe(true);
    expect(COASTER_TYPES.hyper_giga.cableLiftSpeedMinMph).toBe(11);
    expect(COASTER_TYPES.hyper_giga.cableLiftSpeedMaxMph).toBe(18);
    expect(COASTER_TYPES.hyper_giga.cableLiftSpeedDefaultMph).toBe(14);
    expect(COASTER_TYPES.hyper_giga.maxTrains).toBe(4);

    for (const id of [
      'wooden',
      'steel_looping',
      'corkscrew',
      'inverted',
    ] as const) {
      expect(COASTER_TYPES[id].hasCableLift).toBe(false);
      expect(COASTER_TYPES[id].cableLiftSpeedMinMph).toBeNull();
      expect(COASTER_TYPES[id].maxTrains).toBe(3);
    }
  });
});

describe('3. TRACK_PIECE_PRICE_MODIFIERS & 56-piece catalog integrity', () => {
  it('contains exactly 56 unique TrackPieceTypes and 56 positive integer modifiers', () => {
    expect(ALL_TRACK_PIECE_TYPES).toHaveLength(56);
    expect(new Set(ALL_TRACK_PIECE_TYPES).size).toBe(56);
    expect(Object.keys(TRACK_PIECE_PRICE_MODIFIERS)).toHaveLength(56);

    for (const piece of ALL_TRACK_PIECE_TYPES) {
      const mod = TRACK_PIECE_PRICE_MODIFIERS[piece];
      expect(Number.isSafeInteger(mod)).toBe(true);
      expect(mod).toBeGreaterThan(0);
    }
  });

  it('matches exact OpenRCT2 integer priceModifier values', () => {
    const exactChecks: Partial<Record<TrackPieceType, number>> = {
      straight: 65536,
      station: 98304,
      brakes: 90112,
      block_brakes: 94208,
      flat_to_up1: 73728,
      up1: 79872,
      up1_to_up2: 96256,
      up2: 114688,
      flat_to_bank_l: 69632,
      turn_small_l: 154415,
      turn_small_bank_l: 164065,
      turn_med_l: 257359,
      turn_med_bank_l: 273443,
      turn_large_l: 360302,
      turn_large_bank_l: 382820,
      turn_small_up1_l: 270226,
      turn_med_up1_l: 313656,
      s_bend_l: 229376,
      helix_small_up_l: 164096,
      helix_med_up_l: 273539,
      loop_l: 491520,
      corkscrew_l: 458752,
    };

    for (const [piece, expected] of Object.entries(exactChecks) as Array<
      [TrackPieceType, number]
    >) {
      expect(TRACK_PIECE_PRICE_MODIFIERS[piece]).toBe(expected);
    }
  });

  it('maintains left/right and up/down symmetry invariants', () => {
    for (const piece of ALL_TRACK_PIECE_TYPES) {
      if (piece.endsWith('_l')) {
        const mirror = `${piece.slice(0, -2)}_r` as TrackPieceType;
        expect(TRACK_PIECE_PRICE_MODIFIERS[mirror]).toBe(
          TRACK_PIECE_PRICE_MODIFIERS[piece],
        );
      }
      if (piece.includes('_l_')) {
        const mirror = piece.replace('_l_', '_r_') as TrackPieceType;
        expect(TRACK_PIECE_PRICE_MODIFIERS[mirror]).toBe(
          TRACK_PIECE_PRICE_MODIFIERS[piece],
        );
      }
      if (piece.includes('up1') || piece.includes('up2') || piece.includes('_up_')) {
        const downPiece = piece.replace(/up/g, 'down') as TrackPieceType;
        expect(TRACK_PIECE_PRICE_MODIFIERS[downPiece]).toBe(
          TRACK_PIECE_PRICE_MODIFIERS[piece],
        );
      }
    }
  });
});

describe('4. Allowed pieces & chain lift differentiation across 5 coasters', () => {
  it('enforces exact allowed piece counts and inversion/helix gates', () => {
    expect(getAllowedPiecesForCoaster('wooden')).toHaveLength(48);
    expect(getAllowedPiecesForCoaster('steel_looping')).toHaveLength(54);
    expect(getAllowedPiecesForCoaster('corkscrew')).toHaveLength(56);
    expect(getAllowedPiecesForCoaster('hyper_giga')).toHaveLength(52);
    expect(getAllowedPiecesForCoaster('inverted')).toHaveLength(56);

    // Wooden: no loops, no corkscrews, no small helices, yes medium helices
    expect(isPieceAllowedForCoaster('wooden', 'loop_l')).toBe(false);
    expect(isPieceAllowedForCoaster('wooden', 'corkscrew_r')).toBe(false);
    expect(isPieceAllowedForCoaster('wooden', 'helix_small_up_l')).toBe(false);
    expect(isPieceAllowedForCoaster('wooden', 'helix_med_up_l')).toBe(true);

    // Steel Looping: yes loops & small helices, no corkscrews
    expect(isPieceAllowedForCoaster('steel_looping', 'loop_l')).toBe(true);
    expect(isPieceAllowedForCoaster('steel_looping', 'helix_small_down_r')).toBe(
      true,
    );
    expect(isPieceAllowedForCoaster('steel_looping', 'corkscrew_l')).toBe(false);

    // Hyper / Giga: yes small helices, no inversions
    expect(isPieceAllowedForCoaster('hyper_giga', 'helix_small_up_r')).toBe(
      true,
    );
    expect(isPieceAllowedForCoaster('hyper_giga', 'loop_r')).toBe(false);
    expect(isPieceAllowedForCoaster('hyper_giga', 'corkscrew_l')).toBe(false);

    // Corkscrew & Inverted: all 56 pieces allowed
    for (const id of ['corkscrew', 'inverted'] as const) {
      for (const piece of ALL_TRACK_PIECE_TYPES) {
        expect(isPieceAllowedForCoaster(id, piece)).toBe(true);
      }
    }
  });

  it('enforces chain lift rules including Hyper/Giga exclusive steep cable lift', () => {
    const standardLiftPieces: TrackPieceType[] = [
      'flat_to_up1',
      'up1',
      'up1_to_flat',
      'straight',
    ];
    const disallowedLiftPieces: TrackPieceType[] = [
      'station',
      'brakes',
      'block_brakes',
      'down1',
      'turn_small_l',
      'loop_l',
      'corkscrew_l',
    ];

    for (const cfg of COASTER_TYPE_LIST) {
      for (const piece of standardLiftPieces) {
        expect(isChainLiftAllowedForPiece(cfg.id, piece)).toBe(true);
      }
      for (const piece of disallowedLiftPieces) {
        expect(isChainLiftAllowedForPiece(cfg.id, piece)).toBe(false);
      }
    }

    // Only hyper_giga allows cable lift on steep climb pieces
    expect(isChainLiftAllowedForPiece('hyper_giga', 'up1_to_up2')).toBe(true);
    expect(isChainLiftAllowedForPiece('hyper_giga', 'up2')).toBe(true);

    for (const id of [
      'wooden',
      'steel_looping',
      'corkscrew',
      'inverted',
    ] as const) {
      expect(isChainLiftAllowedForPiece(id, 'up1_to_up2')).toBe(false);
      expect(isChainLiftAllowedForPiece(id, 'up2')).toBe(false);
    }
  });
});

describe('5. Static zero-DOM/React/Browser guard on src/engine/', () => {
  it('verifies every .ts file in src/engine/ is 100% pure TypeScript', () => {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const engineDir = path.resolve(thisDir, '../../src/engine');
    const files = fs
      .readdirSync(engineDir)
      .filter((f) => f.endsWith('.ts'))
      .sort();

    expect(files).toContain('types.ts');
    expect(files).toContain('coasters.ts');

    const forbiddenImportRe =
      /\bfrom\s+['"](?:react|react-dom|@render|@ui|@audio|@store|\.\.\/(?:render|ui|audio|store))/;
    const forbiddenGlobalsRe =
      /\b(?:window|document|HTMLElement|HTMLCanvasElement|CanvasRenderingContext2D|AudioContext|webkitAudioContext|localStorage|indexedDB)\b/;

    for (const file of files) {
      const raw = fs.readFileSync(path.join(engineDir, file), 'utf8');
      // Strip single-line and block comments before checking globals/imports
      const stripped = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');

      expect(stripped, `${file} must not import UI/DOM/React layers`).not.toMatch(
        forbiddenImportRe,
      );
      expect(stripped, `${file} must not reference browser globals`).not.toMatch(
        forbiddenGlobalsRe,
      );
    }
  });
});

describe('6. soundEngine Node-safe fallback, mocked AudioContext, Safari recovery & haptics', () => {
  it('safely degrades every singleton export in Node with zero AudioContext / vibrate errors', () => {
    expect(() => unlockAudio()).not.toThrow();
    expect(() => setMuted(false)).not.toThrow();
    expect(isMuted()).toBe(false);
    expect(() => playClick()).not.toThrow();
    expect(() => playBuild()).not.toThrow();
    expect(() => playDemolish()).not.toThrow();
    expect(() => playChainTick(0.8)).not.toThrow();
    expect(() => playBrakeHiss(0.2)).not.toThrow();
    expect(() => playCrash()).not.toThrow();
    expect(() => playSuccess()).not.toThrow();
    expect(() => soundEngine.playClick()).not.toThrow();
    expect(triggerHaptic('tap')).toBe(false);
    expect(triggerHaptic([10, 20])).toBe(false);
    expect(() => setMuted(true)).not.toThrow();
    expect(isMuted()).toBe(true);
    setMuted(false);

    const state = getAudioState();
    expect(state.supported).toBe(false);
    expect(state.contextState).toBe('unsupported');

    const unbind = bindAudioUnlockListeners();
    expect(() => unbind()).not.toThrow();
  });

  it('unlocks suspended Safari AudioContext synchronously, synthesizes all 7 SFX, and respects mute persistence', async () => {
    const mock = createMockAudioContext('suspended');
    const storage = createMemoryStorage();
    const vibrateSpy = vi.fn(() => true);

    const engine = createSoundEngine({
      createContext: () => mock.ctx,
      storage,
      vibrate: vibrateSpy,
    });

    expect(engine.getAudioState()).toEqual({
      supported: true,
      initialized: false,
      unlocked: false,
      muted: false,
      contextState: 'uninitialized',
    });

    // Synchronous resume + 1-sample silent buffer prime
    expect(engine.unlockAudio()).toBe(true);
    expect(mock.resume).toHaveBeenCalledTimes(1);
    expect(mock.bufferSources).toHaveLength(1);
    expect(mock.bufferSources[0].start).toHaveBeenCalledWith(0);
    await Promise.resolve();
    expect(engine.getAudioState().contextState).toBe('running');
    expect(engine.getAudioState().unlocked).toBe(true);

    // Reset counts after silent prime and play all 7 procedural sounds
    const oscBefore = mock.oscillators.length;
    const bufBefore = mock.bufferSources.length;

    engine.playClick();
    engine.playBuild();
    engine.playDemolish();
    engine.playChainTick(0.75);
    engine.playBrakeHiss(0.25);
    engine.playCrash();
    engine.playSuccess();

    // Expect oscillators: click(1) + build(1) + demolish(1) + chain(1) + crash(1) + success(3) = 8
    expect(mock.oscillators.length - oscBefore).toBe(8);
    for (const osc of mock.oscillators.slice(oscBefore)) {
      expect(osc.start).toHaveBeenCalledTimes(1);
      expect(osc.stop).toHaveBeenCalledTimes(1);
    }
    // Expect noise buffer sources: build(1) + demolish(1) + chain(1) + brake(1) + crash(1) = 5
    expect(mock.bufferSources.length - bufBefore).toBe(5);

    // Muting persists to storage and blocks all node creation
    engine.setMuted(true);
    expect(engine.isMuted()).toBe(true);
    expect(storage.getItem('pct:audio-muted')).toBe('true');

    const oscMuted = mock.oscillators.length;
    const bufMuted = mock.bufferSources.length;
    engine.playClick();
    engine.playBuild();
    engine.playDemolish();
    engine.playChainTick();
    engine.playBrakeHiss();
    engine.playCrash();
    engine.playSuccess();
    expect(mock.oscillators.length).toBe(oscMuted);
    expect(mock.bufferSources.length).toBe(bufMuted);

    // Re-instantiating with same storage restores persisted mute state
    const restored = createSoundEngine({
      createContext: () => mock.ctx,
      storage,
    });
    expect(restored.isMuted()).toBe(true);

    // Guarded haptics invoke vibrate when available and no-op when absent
    expect(engine.triggerHaptic('build')).toBe(true);
    expect(vibrateSpy).toHaveBeenCalledWith(12);
    expect(engine.triggerHaptic('crash')).toBe(true);
    expect(vibrateSpy).toHaveBeenCalledWith([60, 40, 80]);

    const noVibrateEngine = createSoundEngine({
      createContext: () => mock.ctx,
      vibrate: null,
    });
    expect(noVibrateEngine.triggerHaptic('tap')).toBe(false);
  });

  it('binds touchend/click unlock and recovers Safari interrupted state on visibilitychange', async () => {
    const mock = createMockAudioContext('suspended');
    const fakeWin = createFakeEventTarget();
    const fakeDocBase = createFakeEventTarget();
    let visibilityState = 'visible';
    const fakeDoc: DocumentVisibilityTargetLike & {
      dispatch(type: string): void;
      listenerCount(type: string): number;
    } = {
      ...fakeDocBase,
      get visibilityState() {
        return visibilityState;
      },
    };

    const engine = createSoundEngine({
      createContext: () => mock.ctx,
      storage: createMemoryStorage(),
    });

    const cleanup = engine.bindAudioUnlockListeners(fakeWin, fakeDoc);
    expect(fakeWin.listenerCount('touchend')).toBe(1);
    expect(fakeWin.listenerCount('click')).toBe(1);
    expect(fakeDoc.listenerCount('visibilitychange')).toBe(1);

    // First touchend unlocks suspended context
    fakeWin.dispatch('touchend');
    expect(mock.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(engine.getAudioState().contextState).toBe('running');

    // Simulate iOS Safari backgrounding -> interrupted state
    mock.ctx.setStateForTest('interrupted');
    expect(engine.getAudioState().contextState).toBe('interrupted');

    // Hidden visibility change should NOT resume
    visibilityState = 'hidden';
    fakeDoc.dispatch('visibilitychange');
    expect(mock.resume).toHaveBeenCalledTimes(1);

    // Returning to foreground resumes interrupted context
    visibilityState = 'visible';
    fakeDoc.dispatch('visibilitychange');
    expect(mock.resume).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(engine.getAudioState().contextState).toBe('running');

    // Cleanup removes all listeners
    cleanup();
    expect(fakeWin.listenerCount('touchend')).toBe(0);
    expect(fakeWin.listenerCount('click')).toBe(0);
    expect(fakeDoc.listenerCount('visibilitychange')).toBe(0);
  });
});
