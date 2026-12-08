import type {
  BreakdownType,
  CoasterRuntime,
  CoasterTypeId,
  EINValues,
  FinanceLedger,
  GuestIntensityBucket,
  GuestPoolBias,
  GuestThoughtType,
  MoneyCents,
  NauseaTolerance,
  ParkGuest,
  ParkTerrain,
  PlacedTrackPiece,
  RideAgePhase,
  RideEconomyState,
  TrackPieceType,
  TrackVoxel,
} from './types';
import { getCoasterConfig } from './coasters';
import { computePieceCostCents } from './trackGraph';

// ============================================================================
// 1. CALENDAR & CURRENCY CONSTANTS / HELPERS
// ============================================================================

export const WEEK_SECONDS = 60;
export const FORTNIGHT_SECONDS = 120;
export const MONTH_SECONDS = 240;
export const MONTHS_PER_YEAR = 8; // March..October (exact RCT calendar)
export const DAYS_PER_MONTH = 30; // 8 sim-sec per day

export const RCT_MONTH_NAMES = [
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
] as const;

export const LOAN_STEP_CENTS: MoneyCents = 100_000; // $1,000
export const TICKET_MIN_CENTS: MoneyCents = 0;
export const TICKET_MAX_CENTS: MoneyCents = 2000; // $20.00
export const TICKET_STEP_CENTS: MoneyCents = 50; // $0.50
export const MAX_QUEUE_CAPACITY = 80;

export interface RctCalendarInfo {
  year: number;
  month: number; // 1..8
  monthName: string;
  week: number; // 1..4
  day: number; // 1..30
  formattedDate: string;
}

export function getRctCalendar(
  simMonthsElapsed: number,
  simTimeInMonthSec: number,
): RctCalendarInfo {
  const safeMonths = Math.max(0, Math.floor(simMonthsElapsed));
  const safeSec = Math.max(0, Math.min(MONTH_SECONDS - 0.0001, simTimeInMonthSec));
  const year = Math.floor(safeMonths / MONTHS_PER_YEAR) + 1;
  const monthIdx = safeMonths % MONTHS_PER_YEAR;
  const month = monthIdx + 1;
  const monthName = RCT_MONTH_NAMES[monthIdx];
  const day = Math.min(
    DAYS_PER_MONTH,
    Math.max(1, Math.floor(safeSec / (MONTH_SECONDS / DAYS_PER_MONTH)) + 1),
  );
  const week = Math.min(4, Math.max(1, Math.floor(safeSec / WEEK_SECONDS) + 1));
  return {
    year,
    month,
    monthName,
    week,
    day,
    formattedDate: `${monthName} ${day}, Y${year}`,
  };
}

export function formatRctDate(
  simMonthsElapsed: number,
  simTimeInMonthSec: number,
): string {
  return getRctCalendar(simMonthsElapsed, simTimeInMonthSec).formattedDate;
}

export function toDimes(cents: MoneyCents): number {
  return Math.trunc(cents / 10);
}

export function fromDimes(dimes: number): MoneyCents {
  return Math.trunc(dimes) * 10;
}

export function formatCurrency(cents: MoneyCents, compact = false): string {
  const safeCents = Number.isFinite(cents) ? Math.round(cents) : 0;
  const neg = safeCents < 0;
  const absCents = Math.abs(safeCents);
  const dollars = absCents / 100;
  const sign = neg ? '-' : '';
  if (compact && absCents % 100 === 0) {
    return `${sign}$${Math.trunc(absCents / 100).toLocaleString('en-US')}`;
  }
  return `${sign}$${dollars.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// ============================================================================
// 2. CONSTRUCTION COST & DEMOLISH REFUNDS (ECON-01, ECON-02)
// ============================================================================

export function calculatePieceBuildCostCents(
  coasterType: CoasterTypeId,
  pieceType: TrackPieceType,
  voxels: readonly TrackVoxel[],
  terrain: ParkTerrain,
): MoneyCents {
  return computePieceCostCents(coasterType, pieceType, voxels, terrain);
}

/**
 * OpenRCT2 `TrackRemoveAction.cpp`:
 * 100% refund when `!everBeenOpened`; 70% (`45875 / 65536`) once ever opened.
 */
export function calculatePieceRefundCents(
  costCents: MoneyCents,
  everBeenOpened: boolean,
): MoneyCents {
  const safeCost = Math.max(0, Math.round(costCents));
  if (!everBeenOpened) {
    return safeCost;
  }
  return Math.floor((safeCost * 45875) / 65536);
}

export function calculateCoasterRefundCents(
  coaster: Pick<CoasterRuntime, 'pieces' | 'economy'>,
): MoneyCents {
  let total = 0;
  for (let i = 0; i < coaster.pieces.length; i++) {
    total += calculatePieceRefundCents(
      coaster.pieces[i].costCents,
      coaster.economy.everBeenOpened,
    );
  }
  return total;
}

// ============================================================================
// 3. OPERATING UPKEEP & LOAN INTEREST (ECON-03, ECON-04)
// ============================================================================

export function countChainLiftSections(pieces: readonly PlacedTrackPiece[]): number {
  let count = 0;
  let inLift = false;
  for (let i = 0; i < pieces.length; i++) {
    if (pieces[i].chainLift) {
      if (!inLift) {
        count++;
        inLift = true;
      }
    } else {
      inLift = false;
    }
  }
  return count;
}

export function calculateRideUpkeepCents(coaster: CoasterRuntime): {
  hourlyUpkeepCents: MoneyCents;
  fortnightChargeCents: MoneyCents;
} {
  if (coaster.status === 'closed' || coaster.pieces.length === 0) {
    return { hourlyUpkeepCents: 0, fortnightChargeCents: 0 };
  }

  const config = getCoasterConfig(coaster.type);
  const u = config.upkeep;

  const numChainLiftSections = countChainLiftSections(coaster.pieces);
  let numBrakePieces = 0;
  let hasStation = false;
  let lengthSum = 0;
  for (let i = 0; i < coaster.pieces.length; i++) {
    const p = coaster.pieces[i];
    lengthSum += p.lengthM;
    if (p.type === 'brakes' || p.type === 'block_brakes') {
      numBrakePieces++;
    } else if (p.type === 'station') {
      hasStation = true;
    }
  }

  const totalLengthMeters = Math.floor(
    coaster.totalLengthM > 0 ? coaster.totalLengthM : lengthSum,
  );
  const numBoosterPieces = 0;
  const numStations = coaster.stationLengthTiles > 0 || hasStation ? 1 : 0;
  const numTrains = Math.max(1, Math.floor(coaster.operatingConfig.numTrains));
  const numCarsPerTrain = Math.max(
    1,
    Math.floor(coaster.operatingConfig.numCarsPerTrain),
  );

  const rawDimes =
    u.base +
    u.perLift * numChainLiftSections +
    ((totalLengthMeters * u.lengthMult) >> 10) +
    20 * numBrakePieces +
    80 * numBoosterPieces +
    u.perTrain * numTrains +
    u.perCar * numCarsPerTrain +
    u.perStation * numStations;

  const openRctFortnightDimes = (rawDimes * 10) >> 4;
  const hourlyUpkeepCents = openRctFortnightDimes * 16 * 10;
  const fortnightChargeCents = Math.round(
    hourlyUpkeepCents * (FORTNIGHT_SECONDS / 3600),
  );

  return { hourlyUpkeepCents, fortnightChargeCents };
}

export function calculateWeeklyInterestCents(
  loanCents: MoneyCents,
  interestRatePct: number,
): MoneyCents {
  if (loanCents <= 0 || interestRatePct <= 0) {
    return 0;
  }
  const loanDimes = toDimes(loanCents);
  const interestDimes = (loanDimes * 5 * Math.round(interestRatePct)) >> 14;
  return Math.max(0, interestDimes) * 10;
}

export function calculateHourlyInterestCents(
  loanCents: MoneyCents,
  interestRatePct: number,
): MoneyCents {
  return Math.round(
    calculateWeeklyInterestCents(loanCents, interestRatePct) *
      (3600 / WEEK_SECONDS),
  );
}

// ============================================================================
// 4. RIDE VALUE, 10-STAGE AGE TABLE & CLASSIC REVIVAL (ECON-06, ECON-07)
// ============================================================================

export interface RideAgeStage {
  readonly maxMonths: number;
  readonly mul: number;
  readonly div: number;
  readonly addDimes: number;
  readonly phase: RideAgePhase;
  readonly label: string;
  readonly multiplierLabel: string;
}

export const RIDE_AGE_TABLE: readonly RideAgeStage[] = Object.freeze([
  {
    maxMonths: 5,
    mul: 1,
    div: 1,
    addDimes: 30,
    phase: 'brand_new',
    label: 'Brand New',
    multiplierLabel: '100% + $3.00',
  },
  {
    maxMonths: 13,
    mul: 1,
    div: 1,
    addDimes: 10,
    phase: 'new',
    label: 'New',
    multiplierLabel: '100% + $1.00',
  },
  {
    maxMonths: 40,
    mul: 1,
    div: 1,
    addDimes: 0,
    phase: 'prime',
    label: 'Prime',
    multiplierLabel: '100%',
  },
  {
    maxMonths: 64,
    mul: 3,
    div: 4,
    addDimes: 0,
    phase: 'aging',
    label: 'Aging',
    multiplierLabel: '75%',
  },
  {
    maxMonths: 88,
    mul: 9,
    div: 16,
    addDimes: 0,
    phase: 'aging',
    label: 'Aging',
    multiplierLabel: '56%',
  },
  {
    maxMonths: 104,
    mul: 27,
    div: 64,
    addDimes: 0,
    phase: 'aging',
    label: 'Older Ride',
    multiplierLabel: '42%',
  },
  {
    maxMonths: 120,
    mul: 81,
    div: 256,
    addDimes: 0,
    phase: 'stale',
    label: 'Stale',
    multiplierLabel: '32%',
  },
  {
    maxMonths: 128,
    mul: 81,
    div: 512,
    addDimes: 0,
    phase: 'stale',
    label: 'Deep Decay',
    multiplierLabel: '16%',
  },
  {
    maxMonths: 200,
    mul: 81,
    div: 1024,
    addDimes: 0,
    phase: 'stale',
    label: 'Historic Trough',
    multiplierLabel: '8%',
  },
  {
    maxMonths: Number.POSITIVE_INFINITY,
    mul: 9,
    div: 16,
    addDimes: 0,
    phase: 'classic_revival',
    label: 'Classic Revival',
    multiplierLabel: '56% Classic!',
  },
]);

export function getRideAgePhase(ageMonths: number): {
  phase: RideAgePhase;
  label: string;
  multiplierLabel: string;
} {
  const safeAge = Math.max(0, Math.floor(ageMonths));
  const stage =
    RIDE_AGE_TABLE.find((row) => safeAge < row.maxMonths) ??
    RIDE_AGE_TABLE[RIDE_AGE_TABLE.length - 1];
  return {
    phase: stage.phase,
    label: stage.label,
    multiplierLabel: stage.multiplierLabel,
  };
}

export function calculateRideValueCents(
  coasterType: CoasterTypeId,
  ratings: EINValues | null,
  ageMonths: number,
  openSameTypeCount: number,
  options?: { ageDecayDisabled?: boolean },
): MoneyCents | null {
  if (!ratings) {
    return null;
  }

  const config = getCoasterConfig(coasterType);
  const { excitement: multE, intensity: multI, nausea: multN } =
    config.ratingsMultipliers;

  const e100 = Math.round(Math.max(0, ratings.excitement) * 100);
  const i100 = Math.round(Math.max(0, ratings.intensity) * 100);
  const n100 = Math.round(Math.max(0, ratings.nausea) * 100);

  let valueDimes =
    Math.floor((e100 * multE) / 1024) +
    Math.floor((i100 * multI) / 1024) +
    Math.floor((n100 * multN) / 1024);

  const effectiveAge = options?.ageDecayDisabled
    ? 0
    : Math.max(0, Math.floor(ageMonths));
  const row =
    RIDE_AGE_TABLE.find((r) => effectiveAge < r.maxMonths) ??
    RIDE_AGE_TABLE[RIDE_AGE_TABLE.length - 1];
  valueDimes = Math.floor((valueDimes * row.mul) / row.div) + row.addDimes;

  // Duplicate coaster-type penalty (-25%, applied once when > 1 open of same type)
  if (openSameTypeCount > 1) {
    valueDimes -= Math.floor(valueDimes / 4);
  }

  return Math.max(0, valueDimes) * 10;
}

export function calculateRefurbishCostCents(
  totalBuildCostCents: MoneyCents,
): MoneyCents {
  return Math.max(0, Math.round(totalBuildCostCents * 0.3));
}

export function clampTicketPriceCents(cents: number): MoneyCents {
  if (!Number.isFinite(cents)) {
    return TICKET_MIN_CENTS;
  }
  return Math.max(
    TICKET_MIN_CENTS,
    Math.min(TICKET_MAX_CENTS, Math.round(cents)),
  );
}

// ============================================================================
// 5. DETERMINISTIC PRNG, GUEST POOL & WILLINGNESS (GUEST-01..03)
// ============================================================================

export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const INTENSITY_BUCKETS_BY_BIAS: Readonly<
  Record<GuestPoolBias, readonly GuestIntensityBucket[]>
> = Object.freeze({
  normal: Object.freeze([
    { min: 0, max: 3 },
    { min: 1, max: 4 },
    { min: 2, max: 5 },
    { min: 3, max: 6 },
    { min: 4, max: 15 },
    { min: 4, max: 15 },
    { min: 4, max: 15 },
    { min: 4, max: 15 },
  ]),
  family_balanced: Object.freeze([
    { min: 0, max: 3 },
    { min: 0, max: 4 },
    { min: 1, max: 5 },
    { min: 2, max: 6 },
    { min: 2, max: 7 },
    { min: 3, max: 8 },
    { min: 3, max: 8 },
    { min: 4, max: 15 },
  ]),
  thrill_seekers: Object.freeze([
    { min: 2, max: 6 },
    { min: 3, max: 7 },
    { min: 4, max: 15 },
    { min: 4, max: 15 },
    { min: 4, max: 15 },
    { min: 4, max: 15 },
    { min: 5, max: 15 },
    { min: 5, max: 15 },
  ]),
});

const NAUSEA_BUCKETS_BY_BIAS: Readonly<
  Record<GuestPoolBias, readonly NauseaTolerance[]>
> = Object.freeze({
  normal: Object.freeze([
    'none',
    'low',
    'low',
    'average',
    'average',
    'average',
    'high',
    'high',
  ] as const),
  family_balanced: Object.freeze([
    'none',
    'none',
    'low',
    'low',
    'low',
    'average',
    'average',
    'high',
  ] as const),
  thrill_seekers: Object.freeze([
    'low',
    'average',
    'average',
    'average',
    'high',
    'high',
    'high',
    'high',
  ] as const),
});

export const NAUSEA_MAX_THRESHOLDS: Readonly<Record<NauseaTolerance, number>> =
  Object.freeze({
    none: 300,
    low: 600,
    average: 800,
    high: 1000,
  });

const INITIAL_CASH_TIERS_CENTS: readonly MoneyCents[] = [
  4500, 5500, 6500, 7500,
];

function createSingleGuest(
  id: number,
  bias: GuestPoolBias,
  rng: () => number,
  staggerCooldown: boolean,
): ParkGuest {
  const intBuckets = INTENSITY_BUCKETS_BY_BIAS[bias];
  const nauBuckets = NAUSEA_BUCKETS_BY_BIAS[bias];
  const intSlot = Math.floor(rng() * 8) & 7;
  const nauSlot = Math.floor(rng() * 8) & 7;
  const cashSlot = Math.floor(rng() * 4) & 3;
  const happinessOffset = Math.floor(rng() * 31) - 15; // -15..+15
  const bucket = intBuckets[intSlot];

  return {
    id,
    preferredIntensityMin: bucket.min,
    preferredIntensityMax: bucket.max,
    nauseaTolerance: nauBuckets[nauSlot],
    happiness: Math.max(0, Math.min(255, 128 + happinessOffset)),
    currentNausea: 0,
    cashInPocketCents: INITIAL_CASH_TIERS_CENTS[cashSlot],
    state: 'wandering',
    targetCoasterId: null,
    decisionCooldownSec: staggerCooldown ? rng() * 8 : 2 + rng() * 6,
    queueWaitSec: 0,
    ridesTaken: 0,
  };
}

export function createGuestPool(
  seed: number,
  count: number,
  bias: GuestPoolBias = 'normal',
): ParkGuest[] {
  const rng = mulberry32(seed);
  const safeCount = Number.isFinite(count)
    ? Math.min(5000, Math.max(0, Math.floor(count)))
    : 0;
  const pool: ParkGuest[] = new Array(safeCount);
  for (let i = 0; i < safeCount; i++) {
    pool[i] = createSingleGuest(i + 1, bias, rng, true);
  }
  return pool;
}

export function computeParkSoftGuestCap(
  baseParkGuests: number,
  coasters: readonly CoasterRuntime[],
): number {
  let bonus = 0;
  for (let i = 0; i < coasters.length; i++) {
    const c = coasters[i];
    if (c.status === 'open' && !c.crashed) {
      bonus += getCoasterConfig(c.type).bonusValue;
    }
  }
  return Math.max(0, Math.floor(baseParkGuests) + bonus);
}

export function syncGuestPoolToSoftCap(
  pool: ParkGuest[],
  softCap: number,
  bias: GuestPoolBias,
  rng: () => number,
): void {
  const target = Math.max(0, Math.floor(softCap));
  let maxId = 0;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].id > maxId) maxId = pool[i].id;
  }

  while (pool.length < target) {
    maxId++;
    pool.push(createSingleGuest(maxId, bias, rng, false));
  }

  if (pool.length > target) {
    // Only remove wandering guests from the tail to avoid corrupting active queues/trains
    for (let i = pool.length - 1; i >= 0 && pool.length > target; i--) {
      if (pool[i].state === 'wandering') {
        pool.splice(i, 1);
      }
    }
  }
}

export interface GuestWillingnessResult {
  accepted: boolean;
  thoughtType: GuestThoughtType | null;
  goodValue: boolean;
}

export function evaluateGuestWillingness(
  guest: ParkGuest,
  coaster: CoasterRuntime,
  rng: () => number = Math.random,
): GuestWillingnessResult {
  // 1. Ride status & breakdown check
  if (
    coaster.status !== 'open' ||
    coaster.economy.breakdown !== 'none' ||
    coaster.crashed ||
    coaster.stalled ||
    !coaster.isCircuitClosed
  ) {
    return { accepted: false, thoughtType: null, goodValue: false };
  }

  // 2. Queue capacity check
  if (coaster.economy.queueGuestIds.length >= coaster.economy.maxQueueCapacity) {
    return { accepted: false, thoughtType: 'queue_full', goodValue: false };
  }

  // 3. Affordability check
  const ticketPrice = coaster.economy.ticketPriceCents;
  if (ticketPrice > guest.cashInPocketCents) {
    return { accepted: false, thoughtType: 'cant_afford', goodValue: false };
  }

  // 4. Crash safety stigma check
  if (coaster.economy.crashPenaltyCounter > 0 && guest.happiness < 225) {
    return { accepted: false, thoughtType: 'not_safe', goodValue: false };
  }

  // 5. Unrated gate (90% ignore; remaining 10% check extreme G-forces)
  if (!coaster.ratings || coaster.economy.rideValueCents === null) {
    if (rng() > 0.1) {
      return { accepted: false, thoughtType: null, goodValue: false };
    }
    const t = coaster.telemetry;
    if (t.maxPosVertG > 5.0 || t.maxNegVertG < -4.0 || t.maxLatG > 4.0) {
      return { accepted: false, thoughtType: 'too_intense', goodValue: false };
    }
    return { accepted: true, thoughtType: null, goodValue: false };
  }

  // 6. Intensity preference check
  const maxI = Math.min(guest.preferredIntensityMax * 100, 1000) + guest.happiness;
  const minI = guest.preferredIntensityMin * 100 - guest.happiness;
  const i100 = Math.round(coaster.ratings.intensity * 100);
  if (i100 < minI) {
    return { accepted: false, thoughtType: 'more_thrilling', goodValue: false };
  }
  if (i100 > maxI) {
    return { accepted: false, thoughtType: 'too_intense', goodValue: false };
  }

  // 7. Nausea tolerance check
  const maxN = NAUSEA_MAX_THRESHOLDS[guest.nauseaTolerance] + guest.happiness;
  const n100 = Math.round(coaster.ratings.nausea * 100);
  if (n100 > maxN) {
    return { accepted: false, thoughtType: 'sickening', goodValue: false };
  }
  if (guest.currentNausea > 160 && coaster.ratings.nausea >= 1.4) {
    return { accepted: false, thoughtType: null, goodValue: false };
  }

  // 8. Ticket value check (OpenRCT2 pay-per-ride: maxWilling = 2x, goodValue = 0.5x)
  const rideValueCents = coaster.economy.rideValueCents;
  if (ticketPrice > rideValueCents * 2) {
    return { accepted: false, thoughtType: 'bad_value', goodValue: false };
  }

  const goodValue = ticketPrice <= Math.floor(rideValueCents / 2);
  if (goodValue) {
    return { accepted: true, thoughtType: 'good_value', goodValue: true };
  }
  if (coaster.ratings.excitement >= 6.0) {
    return { accepted: true, thoughtType: 'great_ride', goodValue: false };
  }
  return { accepted: true, thoughtType: null, goodValue: false };
}

export function formatThoughtMessage(
  type: GuestThoughtType,
  rideName: string,
): string {
  switch (type) {
    case 'great_ride':
      return `${rideName} is a great ride!`;
    case 'good_value':
      return `${rideName} is really good value!`;
    case 'bad_value':
      return `I'm not paying that much to go on ${rideName}!`;
    case 'too_intense':
      return `${rideName} looks too intense for me!`;
    case 'more_thrilling':
      return `I want to go on something more thrilling than ${rideName}!`;
    case 'sickening':
      return `${rideName} looks too sickening!`;
    case 'not_safe':
      return `I'm not going on ${rideName} - it isn't safe!`;
    case 'queue_full':
      return `The queue for ${rideName} is full!`;
    case 'queuing_ages':
      return `I've been queuing for ${rideName} for ages!`;
    case 'cant_afford':
      return `I can't afford to go on ${rideName}!`;
  }
}

export function recordCoasterThought(
  coaster: CoasterRuntime,
  type: GuestThoughtType,
  simTimeSec: number,
): void {
  const message = formatThoughtMessage(type, coaster.name);
  const existing = coaster.economy.thoughts.find((t) => t.type === type);
  if (existing) {
    existing.message = message;
    existing.count += 1;
    existing.lastUpdatedSimSec = simTimeSec;
  } else {
    coaster.economy.thoughts.push({
      type,
      coasterId: coaster.id,
      message,
      count: 1,
      lastUpdatedSimSec: simTimeSec,
    });
  }
  // Keep sorted by recency & relevance, capped at 8 distinct thoughts
  coaster.economy.thoughts.sort(
    (a, b) => b.lastUpdatedSimSec - a.lastUpdatedSimSec || b.count - a.count,
  );
  if (coaster.economy.thoughts.length > 8) {
    coaster.economy.thoughts.length = 8;
  }
}

export function clearCoasterThoughtsByType(
  coaster: CoasterRuntime,
  types: readonly GuestThoughtType[],
): void {
  if (coaster.economy.thoughts.length === 0) return;
  const set = new Set(types);
  coaster.economy.thoughts = coaster.economy.thoughts.filter(
    (t) => !set.has(t.type),
  );
}

// ============================================================================
// 6. QUEUE SIMULATION, BOARDING, THROUGHPUT & RELIABILITY (GUEST-03..05)
// ============================================================================

export function createInitialRideEconomy(
  ticketPriceCents = 200,
  maxQueueCapacity = MAX_QUEUE_CAPACITY,
): RideEconomyState {
  return {
    ticketPriceCents: clampTicketPriceCents(ticketPriceCents),
    rideValueCents: null,
    maxWillingPriceCents: null,
    goodValuePriceCents: null,
    ageMonths: 0,
    agePhase: 'brand_new',
    ageMultiplierLabel: '100% + $3.00',
    everBeenOpened: false,
    totalBuildCostCents: 0,
    hourlyUpkeepCents: 0,
    incomePerHourCents: 0,
    profitPerHourCents: 0,
    lifetimeRevenueCents: 0,
    lifetimeUpkeepCents: 0,
    lifetimeProfitCents: 0,
    totalGuestsServed: 0,
    customerHistory10: new Array<number>(10).fill(0),
    customerBucketElapsedSec: 0,
    elapsedOpenSec: 0,
    throughputPerHour: 0,
    queueGuestIds: [],
    maxQueueCapacity,
    averageSatisfactionPct: 85,
    reliabilityPct: 100,
    inspectionIntervalMin: 30,
    timeSinceInspectionSec: 0,
    breakdown: 'none',
    breakdownRepairTimerSec: 0,
    crashPenaltyCounter: 0,
    totalCrashesEver: 0,
    thoughts: [],
  };
}

function findGuestById(
  guests: readonly ParkGuest[],
  guestById: Map<number, ParkGuest>,
  id: number,
): ParkGuest | undefined {
  const cached = guestById.get(id);
  if (cached) return cached;
  for (let i = 0; i < guests.length; i++) {
    if (guests[i].id === id) return guests[i];
  }
  return undefined;
}

export function stepParkGuestsAndQueues(
  guests: ParkGuest[],
  coasters: readonly CoasterRuntime[],
  bias: GuestPoolBias,
  baseParkGuests: number,
  dt: number,
  simTimeSec: number,
  rng: () => number,
): void {
  if (dt <= 0) return;

  const softCap = computeParkSoftGuestCap(baseParkGuests, coasters);
  syncGuestPoolToSoftCap(guests, softCap, bias, rng);

  const guestById = new Map<number, ParkGuest>();
  for (let i = 0; i < guests.length; i++) {
    guestById.set(guests[i].id, guests[i]);
  }

  const openCoasters = coasters.filter(
    (c) => c.status === 'open' && !c.crashed && c.isCircuitClosed,
  );

  // Guests who leave a queue this step must not re-decide within the same step
  const justLeftQueue = new Set<number>();

  // 1. Update queues on every coaster (evacuate closed, age wait timers & 88s/108s thresholds)
  for (let cIdx = 0; cIdx < coasters.length; cIdx++) {
    const c = coasters[cIdx];
    const q = c.economy.queueGuestIds;
    if (q.length === 0) continue;

    if (c.status !== 'open' || c.crashed) {
      for (let i = 0; i < q.length; i++) {
        const g = findGuestById(guests, guestById, q[i]);
        if (g) {
          g.state = 'wandering';
          g.targetCoasterId = null;
          g.queueWaitSec = 0;
          justLeftQueue.add(g.id);
        }
      }
      q.length = 0;
      continue;
    }

    const surviving: number[] = [];
    for (let i = 0; i < q.length; i++) {
      const g = findGuestById(guests, guestById, q[i]);
      if (!g) continue;
      const prevWait = g.queueWaitSec;
      g.queueWaitSec += dt;

      if (prevWait < 88 && g.queueWaitSec >= 88) {
        recordCoasterThought(c, 'queuing_ages', simTimeSec);
      }

      if (g.queueWaitSec >= 108) {
        g.state = 'wandering';
        g.targetCoasterId = null;
        g.queueWaitSec = 0;
        justLeftQueue.add(g.id);
        g.happiness = Math.max(0, g.happiness - 16);
        g.decisionCooldownSec = 6 + rng() * 8;
        c.economy.averageSatisfactionPct = Math.max(
          0,
          c.economy.averageSatisfactionPct * 0.96 + 40 * 0.04,
        );
      } else {
        surviving.push(q[i]);
      }
    }
    c.economy.queueGuestIds = surviving;
  }

  // Precompute appeal weights for open, non-broken coasters
  const appealWeights: number[] = [];
  let totalAppeal = 0;
  for (let i = 0; i < openCoasters.length; i++) {
    const c = openCoasters[i];
    const exc = c.ratings?.excitement ?? 3.5;
    let appeal = Math.max(0.4, Math.min(1.5, 0.55 + 0.11 * exc));
    if (c.economy.reliabilityPct < 40) {
      appeal *= 0.5 + 0.5 * (c.economy.reliabilityPct / 40);
    }
    if (
      c.economy.goodValuePriceCents !== null &&
      c.economy.ticketPriceCents <= c.economy.goodValuePriceCents
    ) {
      appeal *= 1.15;
    }
    if (c.economy.breakdown !== 'none') {
      appeal *= 0.15;
    }
    appealWeights.push(appeal);
    totalAppeal += appeal;
  }

  // 2. Step wandering guests
  for (let i = 0; i < guests.length; i++) {
    const g = guests[i];
    if (g.state !== 'wandering') continue;
    if (justLeftQueue.has(g.id)) continue;

    if (g.currentNausea > 0) {
      g.currentNausea = Math.max(0, g.currentNausea - dt * 1.8);
    }

    // Turnover: guests who took many rides or ran low on cash cycle out & fresh guests arrive
    if (g.ridesTaken >= 5 || g.cashInPocketCents < 250) {
      const fresh = createSingleGuest(g.id, bias, rng, false);
      guests[i] = fresh;
      continue;
    }

    g.decisionCooldownSec -= dt;
    if (g.decisionCooldownSec > 0) continue;

    g.decisionCooldownSec = 8 + rng() * 12;
    if (openCoasters.length === 0 || totalAppeal <= 0) continue;

    let pick = rng() * totalAppeal;
    let chosen = openCoasters[openCoasters.length - 1];
    for (let j = 0; j < openCoasters.length; j++) {
      pick -= appealWeights[j];
      if (pick <= 0) {
        chosen = openCoasters[j];
        break;
      }
    }

    const res = evaluateGuestWillingness(g, chosen, rng);
    if (res.thoughtType !== null) {
      recordCoasterThought(chosen, res.thoughtType, simTimeSec);
    }

    if (res.accepted) {
      g.state = 'queuing';
      g.targetCoasterId = chosen.id;
      g.queueWaitSec = 0;
      chosen.economy.queueGuestIds.push(g.id);
      if (res.goodValue) {
        g.happiness = Math.min(255, g.happiness + 12);
      }
    } else if (res.thoughtType === 'bad_value') {
      g.happiness = Math.max(0, g.happiness - 10);
    }
  }
}

export function recomputeRideThroughputAndProfit(coaster: CoasterRuntime): void {
  const econ = coaster.economy;
  let sum = 0;
  for (let i = 0; i < econ.customerHistory10.length; i++) {
    sum += econ.customerHistory10[i];
  }

  if (coaster.status !== 'open') {
    econ.throughputPerHour = 0;
    econ.incomePerHourCents = 0;
  } else if (econ.elapsedOpenSec < 300) {
    const windowSec = Math.max(30, econ.elapsedOpenSec);
    econ.throughputPerHour = Math.round(sum * (3600 / windowSec));
    econ.incomePerHourCents = econ.throughputPerHour * econ.ticketPriceCents;
  } else {
    econ.throughputPerHour = sum * 12;
    econ.incomePerHourCents = econ.throughputPerHour * econ.ticketPriceCents;
  }

  const upkeep = calculateRideUpkeepCents(coaster);
  econ.hourlyUpkeepCents = upkeep.hourlyUpkeepCents;
  econ.profitPerHourCents = econ.incomePerHourCents - econ.hourlyUpkeepCents;
}

export function rollCustomerHistoryBucket(coaster: CoasterRuntime): void {
  const hist = coaster.economy.customerHistory10;
  for (let i = hist.length - 1; i > 0; i--) {
    hist[i] = hist[i - 1];
  }
  hist[0] = 0;
  recomputeRideThroughputAndProfit(coaster);
}

export function onTrainBoardAndDispatch(
  coaster: CoasterRuntime,
  trainCapacity: number,
  guests: ParkGuest[],
  finance: FinanceLedger,
  _simTimeSec: number,
): { boarded: number; revenueCents: MoneyCents } {
  const econ = coaster.economy;
  const maxBoard = Math.max(0, Math.min(trainCapacity, econ.queueGuestIds.length));
  if (maxBoard === 0) {
    return { boarded: 0, revenueCents: 0 };
  }

  const guestById = new Map<number, ParkGuest>();
  for (let i = 0; i < guests.length; i++) {
    guestById.set(guests[i].id, guests[i]);
  }

  const ticketPrice = econ.ticketPriceCents;
  let boarded = 0;
  const remainingQueue: number[] = [];

  for (let i = 0; i < econ.queueGuestIds.length; i++) {
    const gid = econ.queueGuestIds[i];
    if (boarded < trainCapacity) {
      const g = guestById.get(gid);
      if (g) {
        g.cashInPocketCents = Math.max(0, g.cashInPocketCents - ticketPrice);
        g.state = 'riding';
        g.targetCoasterId = coaster.id;
        g.queueWaitSec = 0;
        g.ridesTaken += 1;
      }
      boarded++;
    } else {
      remainingQueue.push(gid);
    }
  }
  econ.queueGuestIds = remainingQueue;

  const revenueCents = boarded * ticketPrice;
  econ.customerHistory10[0] += boarded;
  econ.totalGuestsServed += boarded;
  econ.lifetimeRevenueCents += revenueCents;
  econ.lifetimeProfitCents = econ.lifetimeRevenueCents - econ.lifetimeUpkeepCents;

  finance.totalGuestsServed += boarded;
  finance.lifetimeTicketRevenueCents += revenueCents;
  finance.lifetimeProfitCents =
    finance.lifetimeTicketRevenueCents -
    finance.lifetimeUpkeepCents -
    finance.lifetimeInterestCents;
  if (!finance.infiniteMoney) {
    finance.cashCents += revenueCents;
  }

  recomputeRideThroughputAndProfit(coaster);
  return { boarded, revenueCents };
}

export function onTrainUnload(
  coaster: CoasterRuntime,
  ridersUnloaded: number,
  guests: ParkGuest[],
  _simTimeSec: number,
  rng: () => number,
): void {
  if (ridersUnloaded <= 0) return;

  const econ = coaster.economy;
  const ratings = coaster.ratings;
  const excitement = ratings?.excitement ?? 4.0;
  const nausea = ratings?.nausea ?? 2.0;
  const goodValue =
    econ.goodValuePriceCents !== null &&
    econ.ticketPriceCents <= econ.goodValuePriceCents;

  let released = 0;
  let satSum = 0;
  for (let i = 0; i < guests.length && released < ridersUnloaded; i++) {
    const g = guests[i];
    if (g.state === 'riding' && g.targetCoasterId === coaster.id) {
      g.state = 'wandering';
      g.targetCoasterId = null;
      g.decisionCooldownSec = 6 + rng() * 10;
      g.currentNausea = Math.min(255, g.currentNausea + Math.round(nausea * 12));

      const satRaw = Math.max(
        35,
        Math.min(
          100,
          Math.round(
            70 +
              (excitement - 4.0) * 6 -
              Math.max(0, nausea - 5.0) * 8 +
              (goodValue ? 10 : 0),
          ),
        ),
      );
      const hapDelta = satRaw >= 75 ? 10 : satRaw >= 55 ? 2 : -8;
      g.happiness = Math.max(0, Math.min(255, g.happiness + hapDelta));
      satSum += satRaw;
      released++;
    }
  }

  if (released > 0) {
    const avgRideSat = satSum / released;
    econ.averageSatisfactionPct = Math.round(
      econ.averageSatisfactionPct * 0.7 + avgRideSat * 0.3,
    );
  }
}

export function getAgePenaltyMultiplier(ageYears: number): number {
  const y = Math.max(0, Math.floor(ageYears));
  if (y === 0) return 1.0;
  if (y === 1) return 1.125;
  if (y === 2) return 1.25;
  if (y <= 4) return 1.5;
  if (y <= 7) return 2.0;
  return 3.0;
}

export function stepRideReliabilityAndBreakdowns(
  coaster: CoasterRuntime,
  dt: number,
  disableBreakdowns: boolean,
  rng: () => number,
): BreakdownType | null {
  const econ = coaster.economy;

  // Handle active breakdown repair countdown regardless of status
  if (econ.breakdown !== 'none') {
    econ.breakdownRepairTimerSec -= dt;
    if (econ.breakdownRepairTimerSec <= 0) {
      econ.breakdown = 'none';
      econ.breakdownRepairTimerSec = 0;
      econ.reliabilityPct = Math.max(econ.reliabilityPct, 82);
    }
    return null;
  }

  if (coaster.status === 'closed') {
    return null;
  }

  // Inspection schedule check
  if (econ.inspectionIntervalMin > 0) {
    econ.timeSinceInspectionSec += dt;
    if (econ.timeSinceInspectionSec >= econ.inspectionIntervalMin * 60) {
      econ.timeSinceInspectionSec = 0;
      econ.reliabilityPct = Math.min(100, Math.max(econ.reliabilityPct, 85) + 10);
    }
  }

  const config = getCoasterConfig(coaster.type);
  const ageYears = econ.ageMonths / MONTHS_PER_YEAR;
  const ageMult = getAgePenaltyMultiplier(ageYears);

  // Decay reliability continuously aligned to 6.4s OpenRCT2 ticks
  const decayPerSec = (config.unreliability * ageMult) / 640;
  econ.reliabilityPct = Math.max(
    10,
    econ.reliabilityPct - decayPerSec * dt,
  );

  if (disableBreakdowns || coaster.status !== 'open') {
    return null;
  }

  // Probabilistic breakdown when reliability drops below 92%
  if (econ.reliabilityPct < 92) {
    const riskPerSec = ((92 - econ.reliabilityPct) / 100) * 0.004 * ageMult;
    if (rng() < riskPerSec * dt) {
      const candidates: BreakdownType[] =
        coaster.operatingConfig.mode === 'block_sectioned'
          ? ['safety_cut_out', 'restraints_stuck_closed', 'vehicle_malfunction']
          : [
              'safety_cut_out',
              'restraints_stuck_closed',
              'vehicle_malfunction',
              'brakes_failure',
            ];
      const chosen = candidates[Math.floor(rng() * candidates.length)];
      econ.breakdown = chosen;
      econ.breakdownRepairTimerSec = 18;
      return chosen;
    }
  }

  return null;
}
