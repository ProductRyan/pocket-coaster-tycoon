// ============================================================================
// PROCEDURAL WEB AUDIO SYNTHESIZER & SAFARI LIFECYCLE MANAGER
// Covers AUD-01 (Procedural SFX), AUD-02 (iOS Safari Unlock/Recovery),
// and AUD-03 (Guarded Progressive Haptics).
// Zero external audio assets; 100% safe in Node/Vitest and WebKit/iOS Safari.
// ============================================================================

export type AudioContextStateLike =
  | 'suspended'
  | 'running'
  | 'closed'
  | 'interrupted';

export type HapticPattern =
  | 'tap'
  | 'build'
  | 'error'
  | 'crash'
  | number
  | number[];

export interface AudioEngineState {
  supported: boolean;
  initialized: boolean;
  unlocked: boolean;
  muted: boolean;
  contextState: AudioContextStateLike | 'uninitialized' | 'unsupported';
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AudioParamLike {
  setValueAtTime(value: number, startTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
  linearRampToValueAtTime?(value: number, endTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
}

export interface GainNodeLike extends AudioNodeLike {
  gain: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  frequency: AudioParamLike;
  Q?: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  start(when?: number): void;
  stop?(when?: number): void;
}

export interface AudioContextLike {
  readonly state: AudioContextStateLike | string;
  readonly currentTime: number;
  readonly sampleRate?: number;
  readonly destination: AudioNodeLike;
  resume(): Promise<void> | void;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
}

export interface EventTargetLike {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

export interface DocumentVisibilityTargetLike extends EventTargetLike {
  readonly visibilityState?: string;
}

export interface SoundEngineOptions {
  createContext?: () => AudioContextLike;
  storage?: StorageLike | null;
  vibrate?: ((pattern: number | number[]) => boolean) | null;
  storageKey?: string;
  initialMuted?: boolean;
}

export interface SoundEngine {
  playClick(): void;
  playBuild(): void;
  playDemolish(): void;
  playChainTick(intensity?: number): void;
  playBrakeHiss(durationSec?: number): void;
  playCrash(): void;
  playSuccess(): void;
  unlockAudio(): boolean;
  bindAudioUnlockListeners(
    targetWindow?: EventTargetLike,
    targetDocument?: DocumentVisibilityTargetLike,
  ): () => void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  triggerHaptic(pattern?: HapticPattern): boolean;
  getAudioState(): AudioEngineState;
}

const DEFAULT_STORAGE_KEY = 'pct:audio-muted';

const HAPTIC_PRESETS: Record<'tap' | 'build' | 'error' | 'crash', number | number[]> = {
  tap: 8,
  build: 12,
  error: [25, 30, 25],
  crash: [60, 40, 80],
};

function getGlobalAudioContextCtor(): (new () => AudioContextLike) | null {
  if (typeof globalThis === 'undefined') {
    return null;
  }
  const g = globalThis as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted storage access (e.g., Safari private browsing)
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeContextState(
  state: string,
): AudioContextStateLike | 'unsupported' {
  if (
    state === 'suspended' ||
    state === 'running' ||
    state === 'closed' ||
    state === 'interrupted'
  ) {
    return state;
  }
  return 'suspended';
}

export function createSoundEngine(options: SoundEngineOptions = {}): SoundEngine {
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const resolveStorage = (): StorageLike | null => {
    if (options.storage !== undefined) {
      return options.storage;
    }
    return getDefaultStorage();
  };

  let muted = options.initialMuted ?? false;
  try {
    const store = resolveStorage();
    const saved = store?.getItem(storageKey);
    if (saved === 'true' || saved === '1') {
      muted = true;
    } else if (saved === 'false' || saved === '0') {
      muted = false;
    }
  } catch {
    // Storage unavailable; keep default mute state
  }

  let ctx: AudioContextLike | null = null;
  let noiseBuffer: AudioBufferLike | null = null;
  let unlocked = false;
  let primed = false;
  let failedInit = false;

  const isSupported = (): boolean => {
    if (failedInit) return false;
    if (ctx) return true;
    if (typeof options.createContext === 'function') return true;
    return getGlobalAudioContextCtor() !== null;
  };

  const ensureContext = (): AudioContextLike | null => {
    if (ctx) return ctx;
    if (failedInit) return null;
    try {
      if (typeof options.createContext === 'function') {
        ctx = options.createContext();
      } else {
        const Ctor = getGlobalAudioContextCtor();
        if (!Ctor) return null;
        ctx = new Ctor();
      }
      if (ctx.state === 'running') {
        unlocked = true;
      }
      return ctx;
    } catch {
      failedInit = true;
      ctx = null;
      return null;
    }
  };

  const resumeIfNeeded = (audioCtx: AudioContextLike): void => {
    try {
      if (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') {
        const maybePromise = audioCtx.resume();
        if (
          maybePromise &&
          typeof (maybePromise as Promise<void>).then === 'function'
        ) {
          (maybePromise as Promise<void>)
            .then(() => {
              if (audioCtx.state === 'running') {
                unlocked = true;
              }
            })
            .catch(() => {
              // Ignore Safari autoplay rejections until next user gesture
            });
        }
      } else if (audioCtx.state === 'running') {
        unlocked = true;
      }
    } catch {
      // Never throw on resume failure
    }
  };

  const getNoiseBuffer = (audioCtx: AudioContextLike): AudioBufferLike => {
    if (noiseBuffer) return noiseBuffer;
    const sampleRate = audioCtx.sampleRate && audioCtx.sampleRate > 0 ? audioCtx.sampleRate : 22050;
    const length = Math.max(1, Math.floor(sampleRate * 0.5));
    const buffer = audioCtx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buffer;
    return buffer;
  };

  const withActiveContext = (
    fn: (audioCtx: AudioContextLike, now: number) => void,
  ): void => {
    if (muted) return;
    const audioCtx = ensureContext();
    if (!audioCtx || audioCtx.state === 'closed') return;
    resumeIfNeeded(audioCtx);
    try {
      fn(audioCtx, audioCtx.currentTime);
    } catch {
      // Gracefully ignore any Web Audio scheduling failure
    }
  };

  const unlockAudio = (): boolean => {
    const audioCtx = ensureContext();
    if (!audioCtx || audioCtx.state === 'closed') {
      return false;
    }

    // Call resume() synchronously inside user gesture handler (iOS Safari requirement)
    resumeIfNeeded(audioCtx);

    // Prime Safari output pipeline once with a 1-sample silent buffer
    if (!primed) {
      try {
        const silentBuffer = audioCtx.createBuffer(1, 1, 22050);
        const source = audioCtx.createBufferSource();
        source.buffer = silentBuffer;
        source.connect(audioCtx.destination);
        source.start(0);
        primed = true;
      } catch {
        // Non-fatal; resume() was already triggered
      }
    }

    if (audioCtx.state === 'running' || primed) {
      unlocked = true;
    }
    return true;
  };

  const bindAudioUnlockListeners = (
    targetWindow?: EventTargetLike,
    targetDocument?: DocumentVisibilityTargetLike,
  ): (() => void) => {
    const win: EventTargetLike | undefined =
      targetWindow ??
      (typeof window !== 'undefined' ? window : undefined);
    const doc: DocumentVisibilityTargetLike | undefined =
      targetDocument ??
      (typeof document !== 'undefined' ? document : undefined);

    const onGestureUnlock = (): void => {
      unlockAudio();
    };

    const onVisibilityChange = (): void => {
      if (doc && doc.visibilityState !== 'visible') {
        return;
      }
      if (ctx && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
        resumeIfNeeded(ctx);
      }
    };

    try {
      // Listen on touchend & click (NOT touchstart alone, which iOS 17+ ignores)
      win?.addEventListener('touchend', onGestureUnlock, { passive: true });
      win?.addEventListener('click', onGestureUnlock, { passive: true });
      doc?.addEventListener('visibilitychange', onVisibilityChange);
    } catch {
      // Ignore listener attachment errors in non-browser runtimes
    }

    return () => {
      try {
        win?.removeEventListener('touchend', onGestureUnlock);
        win?.removeEventListener('click', onGestureUnlock);
        doc?.removeEventListener('visibilitychange', onVisibilityChange);
      } catch {
        // Ignore cleanup errors
      }
    };
  };

  const playClick = (): void => {
    withActiveContext((audioCtx, now) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.028);

      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.032);
    });
  };

  const playBuild = (): void => {
    withActiveContext((audioCtx, now) => {
      // Triangle body clack 260 -> 110 Hz over 70 ms
      const osc = audioCtx.createOscillator();
      const oscGain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.07);

      oscGain.gain.setValueAtTime(0.22, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

      osc.connect(oscGain);
      oscGain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.075);

      // Bandpass filtered noise click 1600 Hz, Q=2.0, 35 ms
      const noise = audioCtx.createBufferSource();
      noise.buffer = getNoiseBuffer(audioCtx);
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600, now);
      filter.Q?.setValueAtTime(2.0, now);

      const noiseGain = audioCtx.createGain();
      noiseGain.gain.setValueAtTime(0.16, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(audioCtx.destination);
      noise.start(now);
      noise.stop?.(now + 0.04);
    });
  };

  const playDemolish = (): void => {
    withActiveContext((audioCtx, now) => {
      // Sawtooth pitch drop 340 -> 72 Hz over 120 ms through 900 Hz lowpass
      const osc = audioCtx.createOscillator();
      const lp = audioCtx.createBiquadFilter();
      const oscGain = audioCtx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(72, now + 0.12);

      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, now);

      oscGain.gain.setValueAtTime(0.18, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

      osc.connect(lp);
      lp.connect(oscGain);
      oscGain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.125);

      // Short highpass noise snap (45 ms)
      const noise = audioCtx.createBufferSource();
      noise.buffer = getNoiseBuffer(audioCtx);
      const hp = audioCtx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1800, now);

      const noiseGain = audioCtx.createGain();
      noiseGain.gain.setValueAtTime(0.14, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

      noise.connect(hp);
      hp.connect(noiseGain);
      noiseGain.connect(audioCtx.destination);
      noise.start(now);
      noise.stop?.(now + 0.05);
    });
  };

  const playChainTick = (intensity = 0.6): void => {
    const level = clamp(intensity, 0.05, 1.0);
    withActiveContext((audioCtx, now) => {
      // Short 18 ms bandpass (2200 Hz, Q=4) noise burst
      const noise = audioCtx.createBufferSource();
      noise.buffer = getNoiseBuffer(audioCtx);
      const bp = audioCtx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200, now);
      bp.Q?.setValueAtTime(4.0, now);

      const noiseGain = audioCtx.createGain();
      noiseGain.gain.setValueAtTime(0.1 * level, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);

      noise.connect(bp);
      bp.connect(noiseGain);
      noiseGain.connect(audioCtx.destination);
      noise.start(now);
      noise.stop?.(now + 0.022);

      // 520 Hz square click (14 ms)
      const osc = audioCtx.createOscillator();
      const oscGain = audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(520, now);

      oscGain.gain.setValueAtTime(0.07 * level, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.014);

      osc.connect(oscGain);
      oscGain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.018);
    });
  };

  const playBrakeHiss = (durationSec = 0.18): void => {
    const duration = clamp(durationSec, 0.05, 0.6);
    withActiveContext((audioCtx, now) => {
      const noise = audioCtx.createBufferSource();
      noise.buffer = getNoiseBuffer(audioCtx);
      const hp = audioCtx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2800, now);

      const gain = audioCtx.createGain();
      const attackEnd = now + Math.min(0.012, duration * 0.25);
      gain.gain.setValueAtTime(0.001, now);
      if (typeof gain.gain.linearRampToValueAtTime === 'function') {
        gain.gain.linearRampToValueAtTime(0.12, attackEnd);
      } else {
        gain.gain.setValueAtTime(0.12, attackEnd);
      }
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      noise.connect(hp);
      hp.connect(gain);
      gain.connect(audioCtx.destination);
      noise.start(now);
      noise.stop?.(now + duration + 0.01);
    });
  };

  const playCrash = (): void => {
    withActiveContext((audioCtx, now) => {
      // Sub-bass sine impact 115 -> 32 Hz over 360 ms
      const osc = audioCtx.createOscillator();
      const oscGain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.36);

      oscGain.gain.setValueAtTime(0.35, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      osc.connect(oscGain);
      oscGain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.38);

      // Lowpass (650 -> 180 Hz) white-noise rumble over 420 ms
      const noise = audioCtx.createBufferSource();
      noise.buffer = getNoiseBuffer(audioCtx);
      const lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(650, now);
      lp.frequency.exponentialRampToValueAtTime(180, now + 0.42);

      const noiseGain = audioCtx.createGain();
      noiseGain.gain.setValueAtTime(0.28, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

      noise.connect(lp);
      lp.connect(noiseGain);
      noiseGain.connect(audioCtx.destination);
      noise.start(now);
      noise.stop?.(now + 0.44);
    });
  };

  const playSuccess = (): void => {
    withActiveContext((audioCtx, now) => {
      const notes = [
        { freq: 523.25, offset: 0 }, // C5
        { freq: 659.25, offset: 0.075 }, // E5
        { freq: 783.99, offset: 0.15 }, // G5
      ];
      for (const note of notes) {
        const start = now + note.offset;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(note.freq, start);

        gain.gain.setValueAtTime(0.16, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + 0.19);
      }
    });
  };

  const setMuted = (value: boolean): void => {
    muted = Boolean(value);
    try {
      resolveStorage()?.setItem(storageKey, muted ? 'true' : 'false');
    } catch {
      // Ignore storage persistence errors
    }
  };

  const isMuted = (): boolean => muted;

  const triggerHaptic = (pattern: HapticPattern = 'tap'): boolean => {
    const resolved: number | number[] =
      typeof pattern === 'string' ? HAPTIC_PRESETS[pattern] : pattern;

    try {
      if (options.vibrate === null) {
        return false;
      }
      if (typeof options.vibrate === 'function') {
        return Boolean(options.vibrate(resolved));
      }
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        return Boolean(navigator.vibrate(resolved));
      }
    } catch {
      // WebKit/iOS Safari and restricted contexts safely no-op
    }
    return false;
  };

  const getAudioState = (): AudioEngineState => {
    const supported = isSupported();
    if (!supported) {
      return {
        supported: false,
        initialized: false,
        unlocked: false,
        muted,
        contextState: 'unsupported',
      };
    }
    if (!ctx) {
      return {
        supported: true,
        initialized: false,
        unlocked: false,
        muted,
        contextState: 'uninitialized',
      };
    }
    const normalized = normalizeContextState(ctx.state);
    return {
      supported: true,
      initialized: true,
      unlocked: unlocked || normalized === 'running',
      muted,
      contextState: normalized,
    };
  };

  return {
    playClick,
    playBuild,
    playDemolish,
    playChainTick,
    playBrakeHiss,
    playCrash,
    playSuccess,
    unlockAudio,
    bindAudioUnlockListeners,
    setMuted,
    isMuted,
    triggerHaptic,
    getAudioState,
  };
}

// ============================================================================
// DEFAULT SINGLETON & TOP-LEVEL NAMED WRAPPERS
// ============================================================================

export const soundEngine: SoundEngine = createSoundEngine();

export const playClick = (): void => soundEngine.playClick();
export const playBuild = (): void => soundEngine.playBuild();
export const playDemolish = (): void => soundEngine.playDemolish();
export const playChainTick = (intensity?: number): void =>
  soundEngine.playChainTick(intensity);
export const playBrakeHiss = (durationSec?: number): void =>
  soundEngine.playBrakeHiss(durationSec);
export const playCrash = (): void => soundEngine.playCrash();
export const playSuccess = (): void => soundEngine.playSuccess();
export const unlockAudio = (): boolean => soundEngine.unlockAudio();
export const bindAudioUnlockListeners = (
  targetWindow?: EventTargetLike,
  targetDocument?: DocumentVisibilityTargetLike,
): (() => void) =>
  soundEngine.bindAudioUnlockListeners(targetWindow, targetDocument);
export const setMuted = (muted: boolean): void => soundEngine.setMuted(muted);
export const isMuted = (): boolean => soundEngine.isMuted();
export const triggerHaptic = (pattern?: HapticPattern): boolean =>
  soundEngine.triggerHaptic(pattern);
export const getAudioState = (): AudioEngineState =>
  soundEngine.getAudioState();
