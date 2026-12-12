import type {
  CoasterTypeId,
  RatingBand,
  RatingContribution,
  RideRatings,
  RideTelemetry,
} from './types';
import { WORLD_SCALE, getCoasterConfig } from './coasters';

// ============================================================================
// 1. OPENRCT2 CONSTANTS & VERBAL RATING BANDS
// ============================================================================

const W_DIV = WORLD_SCALE.PRICE_MODIFIER_DIVISOR; // 65536
const SPEED_MOD_SCALE = 0.9942; // OpenRCT2 fixed-point m/s -> mph/2.25 speed modifier

export const RATING_BANDS: readonly RatingBand[] = Object.freeze([
  'Low',
  'Medium',
  'High',
  'Very High',
  'Extreme',
  'Ultra-Extreme',
]);

export const INTENSITY_PENALTY_BOUNDS: readonly number[] = Object.freeze([
  10.0, 11.0, 12.0, 13.2, 14.5,
]);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function safePos(v: number): number {
  return Number.isFinite(v) ? Math.max(0, v) : 0;
}

/**
 * Exact OpenRCT2 verbal rating band mapping (`floor(rating * 100 / 256)`).
 * Rounds to nearest integer hundredth prior to division to avoid IEEE-754 underflow
 * at exact boundaries (e.g. `2.56 * 100 === 256`, never `255.99999997`).
 */
export function getRatingBand(rating: number): RatingBand {
  if (!Number.isFinite(rating) || rating <= 0) {
    return 'Low';
  }
  const hundredths = Math.round(rating * 100);
  const idx = Math.max(0, Math.min(5, Math.floor(hundredths / 256)));
  return RATING_BANDS[idx];
}

export function createEmptyTelemetry(numCarsPerTrain = 5): RideTelemetry {
  return {
    lengthM: 0,
    durationSec: 0,
    maxSpeedMs: 0,
    avgSpeedMs: 0,
    maxPosVertG: 1.0,
    maxNegVertG: 1.0,
    maxLatG: 0,
    numDrops: 0,
    highestDropWz: 0,
    numInversions: 0,
    numHelices: 0,
    airTimeSec: 0,
    flatTurns: 0,
    bankedTurns: 0,
    slopedTurns: 0,
    shelteredLengthM: 0,
    numShelteredSections: 0,
    bankedUnderShelter: false,
    proximityScore: 0,
    numCarsPerTrain: Math.max(1, Math.floor(numCarsPerTrain)),
    currentSpeedMs: 0,
    currentVertG: 1.0,
    currentLatG: 0,
    currentLongG: 0,
    hasCompletedLap: false,
  };
}

// ============================================================================
// 2. OPENRCT2 COASTER E/I/N RATING CALCULATOR
// ============================================================================

export function calculateRideRatings(
  coasterType: CoasterTypeId,
  telemetry: RideTelemetry,
): RideRatings {
  const config = getCoasterConfig(coasterType);
  const w = config.modifierWeights;
  const req = config.requirements;

  const breakdown: Record<string, RatingContribution> = {};
  const unmetRequirements: string[] = [];
  const penalties: string[] = [];

  // 1. Base ratings
  let e = config.baseRatings.excitement;
  let i = config.baseRatings.intensity;
  let n = config.baseRatings.nausea;
  breakdown.base = { e: round2(e), i: round2(i), n: round2(n) };

  // 2. Length, train length, max speed, avg speed, duration
  const lengthM = safePos(telemetry.lengthM);
  const lenE = (Math.min(lengthM, 6000) * (w.lengthE / W_DIV)) / 100;
  e += lenE;
  breakdown.length = { e: round2(lenE), i: 0, n: 0 };

  const cars = Number.isFinite(telemetry.numCarsPerTrain)
    ? Math.max(1, telemetry.numCarsPerTrain)
    : 1;
  const trainE = (Math.max(0, cars - 1) * (w.trainLengthE / W_DIV)) / 100;
  e += trainE;
  breakdown.trainLength = { e: round2(trainE), i: 0, n: 0 };

  const maxSpeedMs = safePos(telemetry.maxSpeedMs);
  const maxSpeedMod = maxSpeedMs * SPEED_MOD_SCALE;
  const maxSpdE = (maxSpeedMod * (w.maxSpeed.e / W_DIV)) / 100;
  const maxSpdI = (maxSpeedMod * (w.maxSpeed.i / W_DIV)) / 100;
  const maxSpdN = (maxSpeedMod * (w.maxSpeed.n / W_DIV)) / 100;
  e += maxSpdE;
  i += maxSpdI;
  n += maxSpdN;
  breakdown.maxSpeed = { e: round2(maxSpdE), i: round2(maxSpdI), n: round2(maxSpdN) };

  const avgSpeedMod = safePos(telemetry.avgSpeedMs) * SPEED_MOD_SCALE;
  const avgSpdE = (avgSpeedMod * (w.avgSpeed.e / W_DIV)) / 100;
  const avgSpdI = (avgSpeedMod * (w.avgSpeed.i / W_DIV)) / 100;
  const avgSpdN = (avgSpeedMod * (w.avgSpeed.n / W_DIV)) / 100;
  e += avgSpdE;
  i += avgSpdI;
  n += avgSpdN;
  breakdown.avgSpeed = { e: round2(avgSpdE), i: round2(avgSpdI), n: round2(avgSpdN) };

  const durE = (Math.min(safePos(telemetry.durationSec), 150) * (w.durationE / W_DIV)) / 100;
  e += durE;
  breakdown.duration = { e: round2(durE), i: 0, n: 0 };

  // 3. G-Forces sub-rating (already in rating units 0..20)
  const posG = safePos(telemetry.maxPosVertG);
  const negG = Number.isFinite(telemetry.maxNegVertG) ? telemetry.maxNegVertG : 1.0;
  const latG = safePos(telemetry.maxLatG);

  const subGE =
    posG * (5242 / W_DIV) +
    -clamp(negG, -2.5, 0.0) * (15728 / W_DIV) +
    Math.min(1.5, latG) * (26214 / W_DIV);
  const subGI =
    Math.max(0, posG - 1.0) * 0.5 +
    Math.max(0, -negG) * 0.5 +
    latG * 0.75;
  const subGN =
    posG * (17039 / W_DIV) +
    Math.max(0, -(negG - 1.0)) * (14563 / W_DIV) +
    latG * (21845 / W_DIV);

  const gE = subGE * (w.gForces.e / W_DIV);
  const gI = subGI * (w.gForces.i / W_DIV);
  const gN = subGN * (w.gForces.n / W_DIV);
  e += gE;
  i += gI;
  n += gN;
  breakdown.gForces = { e: round2(gE), i: round2(gI), n: round2(gN) };

  // 4. Drops sub-rating
  const numDrops = safePos(telemetry.numDrops);
  const highestDropWz = safePos(telemetry.highestDropWz);
  const subDropsE =
    (Math.min(9, numDrops) * (728177 / W_DIV) + highestDropWz * (32000 / W_DIV)) / 100;
  const subDropsI =
    (numDrops * (928426 / W_DIV) + highestDropWz * (64000 / W_DIV)) / 100;
  const subDropsN =
    (numDrops * (655360 / W_DIV) + highestDropWz * (20480 / W_DIV)) / 100;

  const dropE = subDropsE * (w.drops.e / W_DIV);
  const dropI = subDropsI * (w.drops.i / W_DIV);
  const dropN = subDropsN * (w.drops.n / W_DIV);
  e += dropE;
  i += dropI;
  n += dropN;
  breakdown.drops = { e: round2(dropE), i: round2(dropI), n: round2(dropN) };

  // 5. Inversions, Helices & Flat/Banked/Sloped Turns
  const inv = safePos(telemetry.numInversions);
  const invRawE = (Math.min(inv, 6) * (0x1aaaaa / W_DIV)) / 100;
  const invRawI = (inv * (0x320000 / W_DIV)) / 100;
  const invRawN = (inv * (0x15aaaa / W_DIV)) / 100;
  const invE = invRawE * (w.turns.e / W_DIV);
  const invI = invRawI * (w.turns.i / W_DIV);
  const invN = invRawN * (w.turns.n / W_DIV);
  e += invE;
  i += invI;
  n += invN;
  breakdown.inversions = { e: round2(invE), i: round2(invI), n: round2(invN) };

  const hel = safePos(telemetry.numHelices);
  const helRawE = (Math.min(hel, 9) * (254862 / W_DIV)) / 100;
  const helRawI = (Math.min(hel, 11) * (148945 / W_DIV)) / 100;
  const helRawN = (clamp(hel - 5, 0, 10) * (0x140000 / W_DIV)) / 100;
  const helE = helRawE * (w.turns.e / W_DIV);
  const helI = helRawI * (w.turns.i / W_DIV);
  const helN = helRawN * (w.turns.n / W_DIV);
  e += helE;
  i += helI;
  n += helN;
  breakdown.helices = { e: round2(helE), i: round2(helI), n: round2(helN) };

  const ft = safePos(telemetry.flatTurns);
  const bt = safePos(telemetry.bankedTurns);
  const st = safePos(telemetry.slopedTurns);

  const turnsRawE =
    (ft * (63421 / W_DIV) + bt * (73992 / W_DIV) + Math.min(st, 7) * (187245 / W_DIV)) /
    100;
  const turnsRawI = (ft * (21140 / W_DIV) + bt * (21140 / W_DIV)) / 100;
  const turnsRawN = (ft * (42281 / W_DIV) + bt * (48623 / W_DIV)) / 100;

  const turnE = turnsRawE * (w.turns.e / W_DIV);
  const turnI = turnsRawI * (w.turns.i / W_DIV);
  const turnN = turnsRawN * (w.turns.n / W_DIV);
  e += turnE;
  i += turnI;
  n += turnN;
  breakdown.turns = { e: round2(turnE), i: round2(turnI), n: round2(turnN) };

  // 6. Sheltered / Headchopper & Track Proximity
  const shLen = safePos(telemetry.shelteredLengthM);
  const shSec = Math.min(safePos(telemetry.numShelteredSections), 11);
  const bankBonusE = telemetry.bankedUnderShelter ? 20 : 0;
  const bankBonusN = telemetry.bankedUnderShelter ? 15 : 0;

  const subShE =
    (Math.min(shLen, 1000) * (9175 / W_DIV) + shSec * (774516 / W_DIV) + bankBonusE) / 100;
  const subShI = (Math.min(shLen, 2000) * (0x2666 / W_DIV)) / 100;
  const subShN = (Math.min(shLen, 1000) * (0x4000 / W_DIV) + bankBonusN) / 100;

  const shE = subShE * (w.sheltered.e / W_DIV);
  const shI = subShI * (w.sheltered.i / W_DIV);
  const shN = subShN * (w.sheltered.n / W_DIV);
  e += shE;
  i += shI;
  n += shN;
  breakdown.sheltered = { e: round2(shE), i: round2(shI), n: round2(shN) };

  const proxE = (safePos(telemetry.proximityScore) * (w.proximityE / W_DIV)) / 100;
  e += proxE;
  breakdown.proximity = { e: round2(proxE), i: 0, n: 0 };

  // 7. Excessive Lateral-G Penalty (> 3.10 replaces > 2.80 per OpenRCT2)
  let penLatE = 0;
  let penLatI = 0;
  let penLatN = 0;
  if (latG > 3.1) {
    penLatE = -0.5 * subGE * (w.penaltyLatG.e / W_DIV);
    penLatI = 12.25 * (w.penaltyLatG.i / W_DIV);
    penLatN = 6.0 * (w.penaltyLatG.n / W_DIV);
    penalties.push(
      `Severe lateral Gs (${latG.toFixed(2)}g > 3.10g): G-force excitement halved & major intensity/nausea spike`,
    );
  } else if (latG > 2.8) {
    penLatI = 3.75 * (w.penaltyLatG.i / W_DIV);
    penLatN = 2.0 * (w.penaltyLatG.n / W_DIV);
    penalties.push(
      `High lateral Gs (${latG.toFixed(2)}g > 2.80g): intensity & nausea penalty — bank turns or reduce speed`,
    );
  }
  e = Math.max(0, e + penLatE);
  i += penLatI;
  n += penLatN;
  breakdown.lateralGPenalty = {
    e: round2(penLatE),
    i: round2(penLatI),
    n: round2(penLatN),
  };

  // 8. Minimum Coaster Requirements & Inversion Relaxation
  const relaxed = req.relaxIfInversions && inv >= 1;
  const maxSpeedMph = maxSpeedMs / WORLD_SCALE.MPH_TO_MS;
  const eBeforeReq = e;
  const iBeforeReq = i;
  const nBeforeReq = n;

  if (maxSpeedMph < req.minMaxSpeedMph) {
    e /= 2;
    i /= 2;
    n /= 2;
    unmetRequirements.push(
      `Max speed too low (< ${req.minMaxSpeedMph} mph): ratings halved`,
    );
  }
  if (req.minLengthM !== null && lengthM < req.minLengthM) {
    e /= 2;
    i /= 2;
    n /= 2;
    unmetRequirements.push(
      `Track length too short (< ${req.minLengthM}m): ratings halved`,
    );
  }

  if (!relaxed) {
    if (req.minDropHeightWz > 0 && highestDropWz < req.minDropHeightWz) {
      e /= 2;
      i /= 2;
      n /= 2;
      unmetRequirements.push(
        `Drop too small (< ${Math.round(req.minDropHeightWz * 2.5)} ft): ratings halved`,
      );
    }
    if (req.minDrops > 0 && numDrops < req.minDrops) {
      e /= 2;
      i /= 2;
      n /= 2;
      unmetRequirements.push(
        `Too few drops (< ${req.minDrops}): ratings halved`,
      );
    }
    if (negG >= req.maxNegVertG) {
      e /= 2;
      i /= 2;
      n /= 2;
      unmetRequirements.push(
        `Insufficient airtime / negative Gs (need < +${req.maxNegVertG.toFixed(2)}g): ratings halved`,
      );
    }
  }
  breakdown.requirementsPenalty = {
    e: round2(e - eBeforeReq),
    i: round2(i - iBeforeReq),
    n: round2(n - nBeforeReq),
  };

  // 9. Compounding High-Intensity Excitement Reduction
  const eBeforeInt = e;
  let crossedCount = 0;
  for (const bound of INTENSITY_PENALTY_BOUNDS) {
    if (i >= bound) {
      e *= 0.75;
      crossedCount++;
    }
  }
  if (crossedCount > 0) {
    penalties.push(
      `Excessive intensity (${i.toFixed(2)}): excitement reduced ${crossedCount}x by 25%`,
    );
  }
  breakdown.intensityPenalty = { e: round2(e - eBeforeInt), i: 0, n: 0 };

  // 10. Airtime Bonus (E capped at 5.0s = +0.25; N uncapped)
  const airTicks = Math.round(safePos(telemetry.airTimeSec) * 40);
  const airE = Math.min(airTicks, 200) / 800;
  const airN = airTicks / 1600;
  e += airE;
  n += airN;
  breakdown.airtime = { e: round2(airE), i: 0, n: round2(airN) };

  // 11. Final Clamp & Verbal Rating Bands
  const excitement = round2(clamp(e, 0, 20));
  const intensity = round2(clamp(i, 0, 20));
  const nausea = round2(clamp(n, 0, 20));

  return {
    excitement,
    intensity,
    nausea,
    excitementBand: getRatingBand(excitement),
    intensityBand: getRatingBand(intensity),
    nauseaBand: getRatingBand(nausea),
    unmetRequirements,
    penalties,
    breakdown,
  };
}
