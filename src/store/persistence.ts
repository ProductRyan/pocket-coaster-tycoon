import type {
  AppSettings,
  ChallengeMedal,
  ChallengeProgressRecord,
  CoasterColors,
  CoasterOperatingConfig,
  MoneyCents,
  PersistedProfileV1,
  SavedBlueprintV1,
  SavedParkStateV1,
  SerializedTrackPiece,
} from '../engine/types';
import {
  ALL_TRACK_PIECE_TYPES,
  getCoasterConfig,
  isCoasterTypeId,
} from '../engine/coasters';
import { getChallengeDef } from '../engine/challenges';

export const PERSISTENCE_SCHEMA_VERSION = 1 as const;
export const PROFILE_STORAGE_KEY = 'pct:profile:v1';
export const IDB_DB_NAME = 'pocket-coaster-tycoon';
export const IDB_STORE_NAME = 'profiles';
export const IDB_PROFILE_KEY = 'default';

const MEDAL_RANK: Readonly<Record<ChallengeMedal, number>> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
};

const VALID_PIECE_SET: ReadonlySet<string> = new Set(ALL_TRACK_PIECE_TYPES);
const UNSAFE_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isChallengeMedal(value: unknown): value is ChallengeMedal {
  return (
    value === 'none' ||
    value === 'bronze' ||
    value === 'silver' ||
    value === 'gold'
  );
}

function isValidColors(raw: unknown): raw is CoasterColors {
  if (!isPlainObject(raw)) return false;
  return (
    typeof raw.trackPrimary === 'string' &&
    typeof raw.trackSpine === 'string' &&
    typeof raw.support === 'string' &&
    typeof raw.train === 'string'
  );
}

function isValidOperatingConfig(raw: unknown): raw is CoasterOperatingConfig {
  if (!isPlainObject(raw)) return false;
  return (
    isFiniteNum(raw.numTrains) &&
    isFiniteNum(raw.numCarsPerTrain) &&
    (raw.mode === 'continuous' || raw.mode === 'block_sectioned') &&
    isFiniteNum(raw.liftSpeedMph) &&
    typeof raw.useCableLift === 'boolean' &&
    (raw.loadRule === 'any' ||
      raw.loadRule === 'quarter' ||
      raw.loadRule === 'half' ||
      raw.loadRule === 'three_quarters' ||
      raw.loadRule === 'full') &&
    isFiniteNum(raw.minWaitSec) &&
    isFiniteNum(raw.maxWaitSec) &&
    isFiniteNum(raw.ticketPriceCents)
  );
}

function isValidTrackPiecesArray(raw: unknown, allowEmpty: boolean): boolean {
  if (!Array.isArray(raw)) return false;
  if (!allowEmpty && raw.length === 0) return false;
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    if (!isPlainObject(p)) return false;
    if (typeof p.type !== 'string' || !VALID_PIECE_SET.has(p.type)) {
      return false;
    }
    if (p.chainLift !== undefined && typeof p.chainLift !== 'boolean') {
      return false;
    }
    if (p.brakeSpeedMph !== undefined && !isFiniteNum(p.brakeSpeedMph)) {
      return false;
    }
  }
  return true;
}

function isValidSavedParkState(raw: unknown): raw is SavedParkStateV1 {
  if (!isPlainObject(raw)) return false;
  if (raw.schemaVersion !== PERSISTENCE_SCHEMA_VERSION) return false;
  if (raw.mode !== 'sandbox' && raw.mode !== 'challenge') return false;
  if (raw.challengeId !== null && typeof raw.challengeId !== 'string') {
    return false;
  }
  if (raw.mode === 'challenge') {
    if (
      typeof raw.challengeId !== 'string' ||
      UNSAFE_KEYS.has(raw.challengeId) ||
      getChallengeDef(raw.challengeId) === undefined
    ) {
      return false;
    }
  }
  if (!isFiniteNum(raw.simTimeSeconds) || raw.simTimeSeconds < 0) return false;
  if (
    !isFiniteNum(raw.calendarMonthsElapsed) ||
    raw.calendarMonthsElapsed < 0
  ) {
    return false;
  }

  // Validate terrain
  if (!isPlainObject(raw.terrain)) return false;
  const mapSize = raw.terrain.mapSize;
  if (
    !isFiniteNum(mapSize) ||
    !Number.isInteger(mapSize) ||
    mapSize < 8 ||
    mapSize > 128
  ) {
    return false;
  }
  const terrainZ = raw.terrain.terrainZ;
  if (!Array.isArray(terrainZ) || terrainZ.length !== mapSize) return false;
  for (let x = 0; x < mapSize; x++) {
    const col = terrainZ[x];
    if (!Array.isArray(col) || col.length !== mapSize) return false;
    for (let y = 0; y < mapSize; y++) {
      if (!isFiniteNum(col[y])) return false;
    }
  }

  // Validate economy
  const eco = raw.economy;
  if (!isPlainObject(eco)) return false;
  if (typeof eco.infiniteMoney !== 'boolean') return false;
  if (
    !isFiniteNum(eco.cashCents) ||
    !isFiniteNum(eco.loanCents) ||
    !isFiniteNum(eco.maxLoanCents) ||
    !isFiniteNum(eco.interestRatePct) ||
    !isFiniteNum(eco.bankruptcyStreakMonths)
  ) {
    return false;
  }
  if (!Array.isArray(eco.monthlyHistory)) return false;
  for (let i = 0; i < eco.monthlyHistory.length; i++) {
    const row = eco.monthlyHistory[i];
    if (!isPlainObject(row)) return false;
    if (
      !isFiniteNum(row.year) ||
      !isFiniteNum(row.month) ||
      !isFiniteNum(row.constructionCents) ||
      !isFiniteNum(row.demolishRefundsCents) ||
      !isFiniteNum(row.ticketSalesCents) ||
      !isFiniteNum(row.rideUpkeepCents) ||
      !isFiniteNum(row.loanInterestCents) ||
      !isFiniteNum(row.netCashflowCents)
    ) {
      return false;
    }
  }
  const optEcoFields = [
    eco.lifetimeTicketRevenueCents,
    eco.lifetimeUpkeepCents,
    eco.lifetimeInterestCents,
    eco.lifetimeProfitCents,
    eco.totalGuestsServed,
  ];
  for (let i = 0; i < optEcoFields.length; i++) {
    if (optEcoFields[i] !== undefined && !isFiniteNum(optEcoFields[i])) {
      return false;
    }
  }

  // Validate coasters
  if (!Array.isArray(raw.coasters)) return false;
  for (let i = 0; i < raw.coasters.length; i++) {
    const c = raw.coasters[i];
    if (!isPlainObject(c)) return false;
    if (typeof c.id !== 'string' || c.id.length === 0) return false;
    if (typeof c.name !== 'string') return false;
    if (!isCoasterTypeId(c.type)) return false;
    if (c.status !== 'closed' && c.status !== 'testing' && c.status !== 'open') {
      return false;
    }
    if (!isValidColors(c.colors)) return false;
    if (!isPlainObject(c.origin)) return false;
    const o = c.origin;
    if (
      !isFiniteNum(o.x) ||
      !isFiniteNum(o.y) ||
      !isFiniteNum(o.z) ||
      (o.heading !== 0 && o.heading !== 1 && o.heading !== 2 && o.heading !== 3) ||
      (o.slope !== -2 &&
        o.slope !== -1 &&
        o.slope !== 0 &&
        o.slope !== 1 &&
        o.slope !== 2) ||
      (o.bank !== -1 && o.bank !== 0 && o.bank !== 1)
    ) {
      return false;
    }
    if (!isValidTrackPiecesArray(c.pieces, true)) return false;
    if (!isValidOperatingConfig(c.operatingConfig)) return false;
    if (
      !isFiniteNum(c.ageMonths) ||
      typeof c.everBeenOpened !== 'boolean' ||
      !isFiniteNum(c.reliabilityPct) ||
      (c.inspectionIntervalMin !== 0 &&
        c.inspectionIntervalMin !== 10 &&
        c.inspectionIntervalMin !== 20 &&
        c.inspectionIntervalMin !== 30 &&
        c.inspectionIntervalMin !== 45 &&
        c.inspectionIntervalMin !== 60) ||
      !isFiniteNum(c.crashPenaltyCounter) ||
      !isFiniteNum(c.totalCrashesEver) ||
      !isFiniteNum(c.lifetimeRevenueCents) ||
      !isFiniteNum(c.lifetimeUpkeepCents) ||
      !isFiniteNum(c.lifetimeProfitCents) ||
      !isFiniteNum(c.totalGuestsServed)
    ) {
      return false;
    }
    if (c.customerHistory10 !== undefined) {
      if (!Array.isArray(c.customerHistory10) || c.customerHistory10.length > 12) {
        return false;
      }
      for (let h = 0; h < c.customerHistory10.length; h++) {
        const hv = c.customerHistory10[h];
        if (!isFiniteNum(hv) || hv < 0 || hv > 100_000) {
          return false;
        }
      }
    }
    if (
      c.elapsedOpenSec !== undefined &&
      (!isFiniteNum(c.elapsedOpenSec) || c.elapsedOpenSec < 0)
    ) {
      return false;
    }
    if (
      c.customerBucketElapsedSec !== undefined &&
      (!isFiniteNum(c.customerBucketElapsedSec) || c.customerBucketElapsedSec < 0)
    ) {
      return false;
    }
    if (
      c.averageSatisfactionPct !== undefined &&
      (!isFiniteNum(c.averageSatisfactionPct) ||
        c.averageSatisfactionPct < 0 ||
        c.averageSatisfactionPct > 100)
    ) {
      return false;
    }
  }

  // Validate guestPoolSummary
  const gp = raw.guestPoolSummary;
  if (!isPlainObject(gp)) return false;
  if (
    !isFiniteNum(gp.seed) ||
    !isFiniteNum(gp.targetGuestCount) ||
    gp.targetGuestCount < 0 ||
    gp.targetGuestCount > 5000 ||
    (gp.bias !== 'normal' &&
      gp.bias !== 'thrill_seekers' &&
      gp.bias !== 'family_balanced')
  ) {
    return false;
  }
  if (
    gp.averageHappiness !== undefined &&
    (!isFiniteNum(gp.averageHappiness) ||
      gp.averageHappiness < 0 ||
      gp.averageHappiness > 1000)
  ) {
    return false;
  }
  if (
    gp.averageNausea !== undefined &&
    (!isFiniteNum(gp.averageNausea) ||
      gp.averageNausea < 0 ||
      gp.averageNausea > 1000)
  ) {
    return false;
  }

  // Validate optional additive fields
  if (raw.totalCrashesEver !== undefined && !isFiniteNum(raw.totalCrashesEver)) {
    return false;
  }
  if (raw.challengeStatus !== undefined) {
    if (!isPlainObject(raw.challengeStatus)) return false;
    const cs = raw.challengeStatus;
    if (
      !isChallengeMedal(cs.achievedMedal) ||
      !isFiniteNum(cs.sustainedHoldSec) ||
      cs.sustainedHoldSec < 0 ||
      cs.sustainedHoldSec > 30 ||
      typeof cs.keepPlayingAfterWin !== 'boolean'
    ) {
      return false;
    }
  }
  if (raw.sandboxSettings !== undefined) {
    if (!isPlainObject(raw.sandboxSettings)) return false;
    const ss = raw.sandboxSettings;
    if (
      typeof ss.freezeRideAge !== 'boolean' ||
      typeof ss.disableBreakdowns !== 'boolean'
    ) {
      return false;
    }
  }
  if (raw.currentMonthLedger !== undefined) {
    if (!isPlainObject(raw.currentMonthLedger)) return false;
    const cml = raw.currentMonthLedger;
    if (
      !isFiniteNum(cml.constructionCents) ||
      !isFiniteNum(cml.demolishRefundsCents) ||
      !isFiniteNum(cml.ticketSalesCents) ||
      !isFiniteNum(cml.rideUpkeepCents) ||
      !isFiniteNum(cml.loanInterestCents)
    ) {
      return false;
    }
  }

  return true;
}

function normalizeBlueprintEntry(raw: unknown): SavedBlueprintV1 | null {
  if (!isPlainObject(raw)) return null;
  if (!isCoasterTypeId(raw.coasterType)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;
  if (!isValidTrackPiecesArray(raw.pieces, false)) return null;

  const cfg = getCoasterConfig(raw.coasterType);
  const rawColors = isPlainObject(raw.colors) ? raw.colors : {};
  const colors: CoasterColors = {
    trackPrimary:
      typeof rawColors.trackPrimary === 'string'
        ? rawColors.trackPrimary
        : cfg.defaultColors.trackPrimary,
    trackSpine:
      typeof rawColors.trackSpine === 'string'
        ? rawColors.trackSpine
        : cfg.defaultColors.trackSpine,
    support:
      typeof rawColors.support === 'string'
        ? rawColors.support
        : cfg.defaultColors.support,
    train:
      typeof rawColors.train === 'string'
        ? rawColors.train
        : cfg.defaultColors.train,
  };

  const rawOp = isPlainObject(raw.operatingConfig) ? raw.operatingConfig : {};
  const useCableLift =
    typeof rawOp.useCableLift === 'boolean'
      ? rawOp.useCableLift && cfg.hasCableLift
      : cfg.hasCableLift;
  const liftMin =
    useCableLift && cfg.cableLiftSpeedMinMph !== null
      ? cfg.cableLiftSpeedMinMph
      : cfg.liftSpeedMinMph;
  const liftMax =
    useCableLift && cfg.cableLiftSpeedMaxMph !== null
      ? cfg.cableLiftSpeedMaxMph
      : cfg.liftSpeedMaxMph;
  const defaultLift =
    useCableLift && cfg.cableLiftSpeedDefaultMph !== null
      ? cfg.cableLiftSpeedDefaultMph
      : cfg.liftSpeedDefaultMph;

  const operatingConfig: CoasterOperatingConfig = {
    numTrains: isFiniteNum(rawOp.numTrains)
      ? Math.max(cfg.minTrains, Math.min(cfg.maxTrains, Math.floor(rawOp.numTrains)))
      : 1,
    numCarsPerTrain: isFiniteNum(rawOp.numCarsPerTrain)
      ? Math.max(
          cfg.minCarsPerTrain,
          Math.min(cfg.maxCarsPerTrain, Math.floor(rawOp.numCarsPerTrain)),
        )
      : cfg.defaultCarsPerTrain,
    mode:
      rawOp.mode === 'continuous' || rawOp.mode === 'block_sectioned'
        ? rawOp.mode
        : 'block_sectioned',
    liftSpeedMph: isFiniteNum(rawOp.liftSpeedMph)
      ? Math.max(liftMin, Math.min(liftMax, rawOp.liftSpeedMph))
      : defaultLift,
    useCableLift,
    loadRule:
      rawOp.loadRule === 'any' ||
      rawOp.loadRule === 'quarter' ||
      rawOp.loadRule === 'half' ||
      rawOp.loadRule === 'three_quarters' ||
      rawOp.loadRule === 'full'
        ? rawOp.loadRule
        : 'half',
    minWaitSec: isFiniteNum(rawOp.minWaitSec)
      ? Math.max(0, Math.min(60, rawOp.minWaitSec))
      : 4,
    maxWaitSec: isFiniteNum(rawOp.maxWaitSec)
      ? Math.max(2, Math.min(120, rawOp.maxWaitSec))
      : 16,
    ticketPriceCents: isFiniteNum(rawOp.ticketPriceCents)
      ? Math.max(0, Math.min(2000, Math.round(rawOp.ticketPriceCents)))
      : cfg.defaultTicketPriceCents,
  };
  operatingConfig.maxWaitSec = Math.max(
    operatingConfig.minWaitSec,
    operatingConfig.maxWaitSec,
  );

  let previewRatings: SavedBlueprintV1['previewRatings'] = null;
  if (isPlainObject(raw.previewRatings)) {
    const pr = raw.previewRatings;
    if (
      isFiniteNum(pr.excitement) &&
      pr.excitement >= 0 &&
      pr.excitement <= 25 &&
      isFiniteNum(pr.intensity) &&
      pr.intensity >= 0 &&
      pr.intensity <= 25 &&
      isFiniteNum(pr.nausea) &&
      pr.nausea >= 0 &&
      pr.nausea <= 25
    ) {
      previewRatings = {
        excitement: pr.excitement,
        intensity: pr.intensity,
        nausea: pr.nausea,
      };
    }
  }

  const pieces: SerializedTrackPiece[] = (raw.pieces as SerializedTrackPiece[]).map(
    (sp) => {
      const out: SerializedTrackPiece = { type: sp.type };
      if (sp.chainLift) out.chainLift = true;
      if (sp.brakeSpeedMph !== undefined) {
        out.brakeSpeedMph = Math.max(4, Math.min(40, Math.round(sp.brakeSpeedMph)));
      }
      return out;
    },
  );

  return {
    id: raw.id.trim(),
    name: raw.name.trim(),
    coasterType: raw.coasterType,
    builtIn: Boolean(raw.builtIn),
    createdAtIso:
      typeof raw.createdAtIso === 'string'
        ? raw.createdAtIso
        : new Date().toISOString(),
    colors,
    estimatedCostCents: isFiniteNum(raw.estimatedCostCents)
      ? raw.estimatedCostCents
      : 0,
    previewRatings,
    pieces,
    operatingConfig,
  };
}

export function createDefaultSettings(): AppSettings {
  return {
    muted: false,
    heightMarkersVisible: true,
    showGForceOverlay: false,
    preferredUnits: 'imperial',
    defaultSimSpeed: 1,
    freezeRideAge: false,
    disableBreakdowns: false,
  };
}

export function createDefaultProfile(): PersistedProfileV1 {
  return {
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    updatedAtIso: new Date().toISOString(),
    settings: createDefaultSettings(),
    challengeProgress: {},
    blueprints: [],
    activeSaves: {
      sandbox: null,
      challenges: {},
    },
  };
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') {
      return null;
    }
    return ls;
  } catch {
    return null;
  }
}

function getSafeIndexedDB(): IDBFactory | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!idb || typeof idb.open !== 'function') {
      return null;
    }
    return idb;
  } catch {
    return null;
  }
}

export function normalizeLoadedProfile(raw: unknown): PersistedProfileV1 | null {
  if (!isPlainObject(raw)) return null;
  if (raw.schemaVersion !== PERSISTENCE_SCHEMA_VERSION) return null;

  const defaults = createDefaultProfile();
  const rawSettings: Partial<AppSettings> = isPlainObject(raw.settings)
    ? (raw.settings as Partial<AppSettings>)
    : {};

  const settings: AppSettings = {
    muted:
      typeof rawSettings.muted === 'boolean'
        ? rawSettings.muted
        : defaults.settings.muted,
    heightMarkersVisible:
      typeof rawSettings.heightMarkersVisible === 'boolean'
        ? rawSettings.heightMarkersVisible
        : defaults.settings.heightMarkersVisible,
    showGForceOverlay:
      typeof rawSettings.showGForceOverlay === 'boolean'
        ? rawSettings.showGForceOverlay
        : defaults.settings.showGForceOverlay,
    preferredUnits:
      rawSettings.preferredUnits === 'metric' ||
      rawSettings.preferredUnits === 'imperial'
        ? rawSettings.preferredUnits
        : defaults.settings.preferredUnits,
    defaultSimSpeed:
      rawSettings.defaultSimSpeed === 1 ||
      rawSettings.defaultSimSpeed === 2 ||
      rawSettings.defaultSimSpeed === 4
        ? rawSettings.defaultSimSpeed
        : defaults.settings.defaultSimSpeed,
    freezeRideAge:
      typeof rawSettings.freezeRideAge === 'boolean'
        ? rawSettings.freezeRideAge
        : defaults.settings.freezeRideAge,
    disableBreakdowns:
      typeof rawSettings.disableBreakdowns === 'boolean'
        ? rawSettings.disableBreakdowns
        : defaults.settings.disableBreakdowns,
  };

  const challengeProgress: Record<string, ChallengeProgressRecord> = {};
  if (isPlainObject(raw.challengeProgress)) {
    for (const [cid, rec] of Object.entries(raw.challengeProgress)) {
      if (UNSAFE_KEYS.has(cid) || !isPlainObject(rec)) continue;
      const bestMedal: ChallengeMedal = isChallengeMedal(rec.bestMedal)
        ? rec.bestMedal
        : 'none';
      challengeProgress[cid] = {
        bestMedal,
        bestMonthsToComplete: isFiniteNum(rec.bestMonthsToComplete)
          ? rec.bestMonthsToComplete
          : null,
        bestPeakProfitPerHourCents: isFiniteNum(rec.bestPeakProfitPerHourCents)
          ? rec.bestPeakProfitPerHourCents
          : 0,
        bestMaxExcitement: isFiniteNum(rec.bestMaxExcitement)
          ? rec.bestMaxExcitement
          : 0,
        completedAtIso:
          typeof rec.completedAtIso === 'string' ? rec.completedAtIso : null,
      };
    }
  }

  const blueprints: SavedBlueprintV1[] = [];
  if (Array.isArray(raw.blueprints)) {
    for (let i = 0; i < raw.blueprints.length; i++) {
      const normalizedBp = normalizeBlueprintEntry(raw.blueprints[i]);
      if (normalizedBp) {
        blueprints.push(normalizedBp);
      }
    }
  }

  const rawActiveSaves = isPlainObject(raw.activeSaves)
    ? raw.activeSaves
    : defaults.activeSaves;

  const sandbox = isValidSavedParkState(rawActiveSaves.sandbox)
    ? rawActiveSaves.sandbox
    : null;

  const challenges: Record<string, SavedParkStateV1> = {};
  if (isPlainObject(rawActiveSaves.challenges)) {
    for (const [cid, savedPark] of Object.entries(rawActiveSaves.challenges)) {
      if (UNSAFE_KEYS.has(cid)) continue;
      if (isValidSavedParkState(savedPark)) {
        challenges[cid] = savedPark;
      }
    }
  }

  return {
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    updatedAtIso:
      typeof raw.updatedAtIso === 'string'
        ? raw.updatedAtIso
        : new Date().toISOString(),
    settings,
    challengeProgress,
    blueprints,
    activeSaves: {
      sandbox,
      challenges,
    },
  };
}

export function loadProfileSync(): PersistedProfileV1 {
  const ls = getSafeLocalStorage();
  if (!ls) {
    return createDefaultProfile();
  }
  try {
    const raw = ls.getItem(PROFILE_STORAGE_KEY);
    if (!raw) {
      return createDefaultProfile();
    }
    const parsed: unknown = JSON.parse(raw);
    return normalizeLoadedProfile(parsed) ?? createDefaultProfile();
  } catch {
    return createDefaultProfile();
  }
}

export function saveProfileSync(profile: PersistedProfileV1): void {
  const stamped: PersistedProfileV1 = {
    ...profile,
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    updatedAtIso: new Date().toISOString(),
  };
  const ls = getSafeLocalStorage();
  if (!ls) return;
  try {
    ls.setItem(PROFILE_STORAGE_KEY, JSON.stringify(stamped));
  } catch {
    // Ignore storage quota / Safari private mode errors gracefully
  }
}

let cachedIdbFactory: IDBFactory | null = null;
let cachedIdbDb: IDBDatabase | null = null;
let cachedIdbPromise: Promise<IDBDatabase> | null = null;

export function resetIdbConnectionCacheForTests(): void {
  if (cachedIdbDb) {
    try {
      cachedIdbDb.close();
    } catch {
      // Ignore close errors
    }
  }
  cachedIdbDb = null;
  cachedIdbPromise = null;
  cachedIdbFactory = null;
}

function invalidateCachedIdb(db?: IDBDatabase): void {
  if (!db || cachedIdbDb === db) {
    cachedIdbDb = null;
    cachedIdbPromise = null;
  }
}

function openIdbDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = idb.open(IDB_DB_NAME, PERSISTENCE_SCHEMA_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    } catch (err) {
      reject(err);
    }
  });
}

function getOrOpenIdbDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  if (cachedIdbFactory !== idb) {
    if (cachedIdbDb) {
      try {
        cachedIdbDb.close();
      } catch {
        // Ignore close errors
      }
    }
    cachedIdbFactory = idb;
    cachedIdbDb = null;
    cachedIdbPromise = null;
  }

  if (cachedIdbDb) {
    return Promise.resolve(cachedIdbDb);
  }
  if (cachedIdbPromise) {
    return cachedIdbPromise;
  }

  const pending = openIdbDatabase(idb)
    .then((db) => {
      if (cachedIdbFactory !== idb || getSafeIndexedDB() !== idb) {
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        throw new Error('IndexedDB factory changed during open');
      }
      const handleInvalidate = () => invalidateCachedIdb(db);
      try {
        db.onclose = handleInvalidate;
        db.onversionchange = () => {
          handleInvalidate();
          try {
            db.close();
          } catch {
            // Ignore close errors
          }
        };
        db.onerror = handleInvalidate;
      } catch {
        // Ignore non-writable mock properties
      }
      cachedIdbDb = db;
      return db;
    })
    .catch((err) => {
      if (cachedIdbPromise === pending) {
        cachedIdbPromise = null;
        cachedIdbDb = null;
      }
      throw err;
    });

  cachedIdbPromise = pending;
  return pending;
}

async function readProfileFromIdb(): Promise<PersistedProfileV1 | null> {
  const idb = getSafeIndexedDB();
  if (!idb) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let db: IDBDatabase | null = null;
    try {
      db = await getOrOpenIdbDatabase(idb);
      let threwOnTx = false;
      const result = await new Promise<PersistedProfileV1 | null>((resolve) => {
        try {
          const tx = db!.transaction(IDB_STORE_NAME, 'readonly');
          const store = tx.objectStore(IDB_STORE_NAME);
          const req = store.get(IDB_PROFILE_KEY);
          req.onsuccess = () => {
            resolve(normalizeLoadedProfile(req.result));
          };
          req.onerror = () => resolve(null);
        } catch {
          threwOnTx = true;
          resolve(null);
        }
      });
      if (threwOnTx) {
        invalidateCachedIdb(db);
        continue;
      }
      return result;
    } catch {
      return null;
    }
  }
  return null;
}

async function writeProfileToIdb(profile: PersistedProfileV1): Promise<void> {
  const idb = getSafeIndexedDB();
  if (!idb) return;
  for (let attempt = 0; attempt < 2; attempt++) {
    let db: IDBDatabase | null = null;
    try {
      db = await getOrOpenIdbDatabase(idb);
      let threwOnTx = false;
      await new Promise<void>((resolve) => {
        try {
          const tx = db!.transaction(IDB_STORE_NAME, 'readwrite');
          const store = tx.objectStore(IDB_STORE_NAME);
          const req = store.put(profile, IDB_PROFILE_KEY);
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          threwOnTx = true;
          resolve();
        }
      });
      if (threwOnTx) {
        invalidateCachedIdb(db);
        continue;
      }
      return;
    } catch {
      // Ignore IDB errors gracefully
      return;
    }
  }
}

export async function loadProfile(): Promise<PersistedProfileV1> {
  const lsProfile = loadProfileSync();
  const lsRawExists = Boolean(getSafeLocalStorage()?.getItem(PROFILE_STORAGE_KEY));
  const idbProfile = await readProfileFromIdb();

  if (!idbProfile) {
    return lsProfile;
  }
  if (!lsRawExists) {
    return idbProfile;
  }

  const lsTime = Date.parse(lsProfile.updatedAtIso) || 0;
  const idbTime = Date.parse(idbProfile.updatedAtIso) || 0;
  return idbTime > lsTime ? idbProfile : lsProfile;
}

export async function saveProfile(profile: PersistedProfileV1): Promise<void> {
  const stamped: PersistedProfileV1 = {
    ...profile,
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    updatedAtIso: new Date().toISOString(),
  };
  saveProfileSync(stamped);
  await writeProfileToIdb(stamped);
}

export function updateSavedParkInProfile(
  profile: PersistedProfileV1,
  parkState: SavedParkStateV1,
): PersistedProfileV1 {
  if (parkState.mode === 'sandbox') {
    return {
      ...profile,
      updatedAtIso: new Date().toISOString(),
      activeSaves: {
        ...profile.activeSaves,
        sandbox: parkState,
      },
    };
  }
  const challengeId = parkState.challengeId;
  if (
    typeof challengeId !== 'string' ||
    challengeId.length === 0 ||
    UNSAFE_KEYS.has(challengeId)
  ) {
    return profile;
  }
  return {
    ...profile,
    updatedAtIso: new Date().toISOString(),
    activeSaves: {
      ...profile.activeSaves,
      challenges: {
        ...profile.activeSaves.challenges,
        [challengeId]: parkState,
      },
    },
  };
}

export function recordChallengeCompletion(
  profile: PersistedProfileV1,
  challengeId: string,
  medal: ChallengeMedal,
  monthsElapsed: number,
  peakProfitPerHourCents: MoneyCents,
  maxExcitement: number,
): PersistedProfileV1 {
  if (
    typeof challengeId !== 'string' ||
    challengeId.length === 0 ||
    UNSAFE_KEYS.has(challengeId)
  ) {
    return profile;
  }
  const prev = Object.prototype.hasOwnProperty.call(
    profile.challengeProgress,
    challengeId,
  )
    ? profile.challengeProgress[challengeId]
    : undefined;
  const prevMedal: ChallengeMedal =
    prev && isChallengeMedal(prev.bestMedal) ? prev.bestMedal : 'none';
  const prevRank = MEDAL_RANK[prevMedal] ?? 0;
  const safeMedal: ChallengeMedal = isChallengeMedal(medal) ? medal : 'none';
  const nextRank = MEDAL_RANK[safeMedal] ?? 0;

  const bestMedal = nextRank >= prevRank ? safeMedal : prevMedal;
  const bestMonthsToComplete =
    safeMedal !== 'none'
      ? prev?.bestMonthsToComplete !== null &&
        prev?.bestMonthsToComplete !== undefined
        ? Math.min(prev.bestMonthsToComplete, monthsElapsed)
        : monthsElapsed
      : (prev?.bestMonthsToComplete ?? null);

  const nextRecord: ChallengeProgressRecord = {
    bestMedal,
    bestMonthsToComplete,
    bestPeakProfitPerHourCents: Math.max(
      prev?.bestPeakProfitPerHourCents ?? 0,
      peakProfitPerHourCents,
    ),
    bestMaxExcitement: Math.max(prev?.bestMaxExcitement ?? 0, maxExcitement),
    completedAtIso:
      safeMedal !== 'none'
        ? (prev?.completedAtIso ?? new Date().toISOString())
        : (prev?.completedAtIso ?? null),
  };

  return {
    ...profile,
    updatedAtIso: new Date().toISOString(),
    challengeProgress: {
      ...profile.challengeProgress,
      [challengeId]: nextRecord,
    },
  };
}

export function saveCustomBlueprint(
  profile: PersistedProfileV1,
  blueprint: SavedBlueprintV1,
): PersistedProfileV1 {
  const filtered = profile.blueprints.filter((b) => b.id !== blueprint.id);
  return {
    ...profile,
    updatedAtIso: new Date().toISOString(),
    blueprints: [{ ...blueprint, builtIn: false }, ...filtered],
  };
}

export function deleteCustomBlueprint(
  profile: PersistedProfileV1,
  blueprintId: string,
): PersistedProfileV1 {
  return {
    ...profile,
    updatedAtIso: new Date().toISOString(),
    blueprints: profile.blueprints.filter((b) => b.id !== blueprintId),
  };
}
