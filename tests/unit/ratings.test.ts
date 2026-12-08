import { describe, expect, it } from 'vitest';
import { WORLD_SCALE, getCoasterConfig } from '@engine/coasters';
import {
  INTENSITY_PENALTY_BOUNDS,
  RATING_BANDS,
  calculateRideRatings,
  createEmptyTelemetry,
  getRatingBand,
} from '@engine/ratings';
import type { CoasterTypeId, RideTelemetry } from '@engine/types';

function createGoodTelemetry(overrides: Partial<RideTelemetry> = {}): RideTelemetry {
  return {
    ...createEmptyTelemetry(5),
    lengthM: 650,
    durationSec: 65,
    maxSpeedMs: 22.0, // ~49.2 mph
    avgSpeedMs: 10.0,
    maxPosVertG: 3.2,
    maxNegVertG: -0.6,
    maxLatG: 1.4,
    numDrops: 4,
    highestDropWz: 24, // 18m / 60ft
    numInversions: 0,
    numHelices: 0,
    airTimeSec: 2.5,
    flatTurns: 2,
    bankedTurns: 6,
    slopedTurns: 2,
    shelteredLengthM: 0,
    numShelteredSections: 0,
    bankedUnderShelter: false,
    proximityScore: 0,
    numCarsPerTrain: 5,
    hasCompletedLap: true,
    ...overrides,
  };
}

describe('1. Verbal Rating Band Boundary Precision (RATE-04)', () => {
  it('maps exact OpenRCT2 256-hundredths boundaries cleanly without IEEE-754 underflow', () => {
    expect(RATING_BANDS).toEqual([
      'Low',
      'Medium',
      'High',
      'Very High',
      'Extreme',
      'Ultra-Extreme',
    ]);

    expect(getRatingBand(-5)).toBe('Low');
    expect(getRatingBand(Number.NaN)).toBe('Low');
    expect(getRatingBand(0.0)).toBe('Low');
    expect(getRatingBand(2.55)).toBe('Low');
    expect(getRatingBand(2.56)).toBe('Medium');
    expect(getRatingBand(5.11)).toBe('Medium');
    expect(getRatingBand(5.12)).toBe('High');
    expect(getRatingBand(7.67)).toBe('High');
    expect(getRatingBand(7.68)).toBe('Very High');
    expect(getRatingBand(10.23)).toBe('Very High');
    expect(getRatingBand(10.24)).toBe('Extreme');
    expect(getRatingBand(12.79)).toBe('Extreme');
    expect(getRatingBand(12.8)).toBe('Ultra-Extreme');
    expect(getRatingBand(19.99)).toBe('Ultra-Extreme');
  });
});

describe('2. OpenRCT2 E/I/N Formula Engine Across All 5 Coaster Types (RATE-01)', () => {
  it('computes realistic OpenRCT2 Wooden Coaster ratings with full diagnostic breakdown', () => {
    const telemetry = createGoodTelemetry();
    const res = calculateRideRatings('wooden', telemetry);

    expect(res.unmetRequirements).toEqual([]);
    expect(res.penalties).toEqual([]);
    expect(res.excitement).toBeGreaterThanOrEqual(5.2);
    expect(res.excitement).toBeLessThanOrEqual(8.5);
    expect(res.intensity).toBeGreaterThanOrEqual(5.5);
    expect(res.intensity).toBeLessThanOrEqual(8.5);
    expect(res.nausea).toBeGreaterThanOrEqual(3.5);
    expect(res.nausea).toBeLessThanOrEqual(6.5);
    expect(res.excitementBand).toBe(getRatingBand(res.excitement));
    expect(res.intensityBand).toBe(getRatingBand(res.intensity));
    expect(res.nauseaBand).toBe(getRatingBand(res.nausea));

    const expectedKeys = [
      'base',
      'length',
      'trainLength',
      'maxSpeed',
      'avgSpeed',
      'duration',
      'gForces',
      'drops',
      'inversions',
      'helices',
      'turns',
      'sheltered',
      'proximity',
      'lateralGPenalty',
      'requirementsPenalty',
      'intensityPenalty',
      'airtime',
    ];
    for (const k of expectedKeys) {
      expect(res.breakdown[k]).toBeDefined();
    }
  });

  it('produces distinct ratings across all 5 classic coaster archetypes for identical telemetry', () => {
    const telemetry = createGoodTelemetry({ numInversions: 2 });
    const types: CoasterTypeId[] = [
      'wooden',
      'steel_looping',
      'corkscrew',
      'hyper_giga',
      'inverted',
    ];
    const results = types.map((t) => calculateRideRatings(t, telemetry));

    // Inverted has the highest base nausea (3.20 vs 0.20 on looping/corkscrew)
    const inverted = results[4];
    const looping = results[1];
    expect(inverted.nausea).toBeGreaterThan(looping.nausea + 2.5);

    // Hyper/Giga has higher base excitement (3.85) than Steel Looping (3.00)
    const giga = results[3];
    expect(giga.excitement).toBeGreaterThan(looping.excitement);
  });

  it('enforces OpenRCT2 caps on length, duration, drops, inversions, helices, and airtime', () => {
    // Length capped at 6000m
    const len6k = calculateRideRatings('wooden', createGoodTelemetry({ lengthM: 6000 }));
    const len9k = calculateRideRatings('wooden', createGoodTelemetry({ lengthM: 9000 }));
    expect(len9k.breakdown.length.e).toBe(len6k.breakdown.length.e);

    // Duration capped at 150s
    const dur150 = calculateRideRatings('wooden', createGoodTelemetry({ durationSec: 150 }));
    const dur300 = calculateRideRatings('wooden', createGoodTelemetry({ durationSec: 300 }));
    expect(dur300.breakdown.duration.e).toBe(dur150.breakdown.duration.e);

    // Drops E capped at 9 while I/N keep growing
    const drops9 = calculateRideRatings('wooden', createGoodTelemetry({ numDrops: 9 }));
    const drops14 = calculateRideRatings('wooden', createGoodTelemetry({ numDrops: 14 }));
    expect(drops14.breakdown.drops.e).toBe(drops9.breakdown.drops.e);
    expect(drops14.breakdown.drops.i).toBeGreaterThan(drops9.breakdown.drops.i);
    expect(drops14.breakdown.drops.n).toBeGreaterThan(drops9.breakdown.drops.n);

    // Inversions E capped at 6 while I/N keep growing
    const inv6 = calculateRideRatings('corkscrew', createGoodTelemetry({ numInversions: 6 }));
    const inv10 = calculateRideRatings('corkscrew', createGoodTelemetry({ numInversions: 10 }));
    expect(inv10.breakdown.inversions.e).toBe(inv6.breakdown.inversions.e);
    expect(inv10.breakdown.inversions.i).toBeGreaterThan(inv6.breakdown.inversions.i);
    expect(inv10.breakdown.inversions.n).toBeGreaterThan(inv6.breakdown.inversions.n);

    // Helices: N starts only above 5
    const hel5 = calculateRideRatings('steel_looping', createGoodTelemetry({ numHelices: 5 }));
    const hel8 = calculateRideRatings('steel_looping', createGoodTelemetry({ numHelices: 8 }));
    expect(hel5.breakdown.helices.n).toBe(0);
    expect(hel8.breakdown.helices.n).toBeGreaterThan(0);

    // Airtime E capped at +0.25 (5.0s) while N continues growing
    const air5 = calculateRideRatings('wooden', createGoodTelemetry({ airTimeSec: 5.0 }));
    const air10 = calculateRideRatings('wooden', createGoodTelemetry({ airTimeSec: 10.0 }));
    expect(air5.breakdown.airtime.e).toBe(0.25);
    expect(air10.breakdown.airtime.e).toBe(0.25);
    expect(air10.breakdown.airtime.n).toBeGreaterThan(air5.breakdown.airtime.n);
  });

  it('rewards sheltered/headchopper sections, banked shelter bonus, and track proximity', () => {
    const base = calculateRideRatings('wooden', createGoodTelemetry());
    const sheltered = calculateRideRatings(
      'wooden',
      createGoodTelemetry({
        shelteredLengthM: 120,
        numShelteredSections: 3,
        bankedUnderShelter: true,
        proximityScore: 40,
      }),
    );
    expect(sheltered.breakdown.sheltered.e).toBeGreaterThan(0);
    expect(sheltered.breakdown.proximity.e).toBeGreaterThan(0);
    expect(sheltered.excitement).toBeGreaterThan(base.excitement);
  });
});

describe('3. Minimum Requirements & Inversion Relaxation (RATE-02)', () => {
  it('halves {E, I, N} for each unmet coaster requirement', () => {
    const passing = calculateRideRatings('wooden', createGoodTelemetry({ lengthM: 400 }));
    const tooShort = calculateRideRatings('wooden', createGoodTelemetry({ lengthM: 250 }));

    expect(passing.unmetRequirements).toHaveLength(0);
    expect(tooShort.unmetRequirements).toHaveLength(1);
    expect(tooShort.unmetRequirements[0]).toMatch(/370m/i);
    // Intensity & nausea (no airtime I) should be ~half
    expect(tooShort.intensity).toBeCloseTo(passing.intensity / 2, 1);
  });

  it('waives drop/neg-G requirements on Steel Looping when inversions >= 1 (relaxIfInversions)', () => {
    const relaxed = calculateRideRatings(
      'steel_looping',
      createGoodTelemetry({
        numInversions: 1,
        highestDropWz: 8, // < 14 wz
        numDrops: 1, // < 2
        maxNegVertG: 0.5, // >= 0.1
        maxSpeedMs: 25 * WORLD_SCALE.MPH_TO_MS, // >= 22.5 mph
      }),
    );
    expect(relaxed.unmetRequirements).toHaveLength(0);

    // Max speed requirement is still unconditional even with inversions
    const tooSlow = calculateRideRatings(
      'steel_looping',
      createGoodTelemetry({
        numInversions: 1,
        maxSpeedMs: 18 * WORLD_SCALE.MPH_TO_MS, // < 22.5 mph
      }),
    );
    expect(tooSlow.unmetRequirements).toHaveLength(1);
    expect(tooSlow.unmetRequirements[0]).toMatch(/22\.5 mph/i);
  });

  it('never relaxes drop/neg-G requirements on Wooden or Hyper/Giga even if inversions >= 1', () => {
    for (const ct of ['wooden', 'hyper_giga'] as const) {
      const res = calculateRideRatings(
        ct,
        createGoodTelemetry({
          numInversions: 2,
          highestDropWz: 4,
          numDrops: 1,
          maxNegVertG: 0.9,
        }),
      );
      expect(res.unmetRequirements.length).toBeGreaterThanOrEqual(3);
    }

    // Inverted has minDrops === 0 so 0 drops alone does not fail minDrops
    const invConfig = getCoasterConfig('inverted');
    expect(invConfig.requirements.minDrops).toBe(0);
    const invZeroDrops = calculateRideRatings(
      'inverted',
      createGoodTelemetry({
        numInversions: 0,
        numDrops: 0,
        highestDropWz: 16,
        maxNegVertG: -0.2,
      }),
    );
    expect(invZeroDrops.unmetRequirements).toHaveLength(0);
  });
});

describe('4. Excessive Lateral-G & Compounding High-Intensity Penalties (RATE-03)', () => {
  it('applies moderate penalty above 2.80g and severe replacement penalty above 3.10g', () => {
    const safe = calculateRideRatings('steel_looping', createGoodTelemetry({ maxLatG: 2.79 }));
    const high = calculateRideRatings('steel_looping', createGoodTelemetry({ maxLatG: 2.85 }));
    const severe = calculateRideRatings('steel_looping', createGoodTelemetry({ maxLatG: 3.25 }));

    expect(safe.breakdown.lateralGPenalty).toEqual({ e: 0, i: 0, n: 0 });
    expect(safe.penalties).toHaveLength(0);

    expect(high.breakdown.lateralGPenalty.e).toBe(0);
    expect(high.breakdown.lateralGPenalty.i).toBeGreaterThan(1.5);
    expect(high.breakdown.lateralGPenalty.n).toBeGreaterThan(1.0);
    expect(high.penalties.some((p) => /2\.80g/i.test(p))).toBe(true);

    // > 3.10g halves G-force excitement and spikes intensity/nausea enough to crash excitement
    expect(severe.breakdown.lateralGPenalty.e).toBeLessThan(0);
    expect(severe.breakdown.lateralGPenalty.i).toBeGreaterThan(high.breakdown.lateralGPenalty.i * 2.5);
    expect(severe.intensity).toBeGreaterThan(10.0);
    expect(severe.excitement).toBeLessThan(safe.excitement);
    expect(severe.penalties.some((p) => /3\.10g/i.test(p))).toBe(true);
  });

  it('compounds -25% excitement penalty for each crossed intensity threshold', () => {
    expect(INTENSITY_PENALTY_BOUNDS).toEqual([10.0, 11.0, 12.0, 13.2, 14.5]);

    const calm = calculateRideRatings('wooden', createGoodTelemetry({ maxPosVertG: 3.0, numDrops: 3 }));
    const extreme = calculateRideRatings(
      'wooden',
      createGoodTelemetry({
        maxPosVertG: 8.0,
        maxNegVertG: -2.0,
        maxLatG: 3.3,
        numDrops: 12,
        highestDropWz: 60,
      }),
    );

    expect(calm.intensity).toBeLessThan(10.0);
    expect(calm.breakdown.intensityPenalty.e).toBe(0);

    expect(extreme.intensity).toBeGreaterThanOrEqual(14.5);
    expect(extreme.breakdown.intensityPenalty.e).toBeLessThan(0);
    expect(extreme.penalties.some((p) => /5x by 25%/i.test(p))).toBe(true);
  });

  it('defensively clamps NaN, negative, and extreme telemetry to [0, 20] without NaN', () => {
    const broken: RideTelemetry = {
      ...createEmptyTelemetry(0),
      lengthM: Number.NaN,
      durationSec: -10,
      maxSpeedMs: Number.POSITIVE_INFINITY,
      avgSpeedMs: -5,
      maxPosVertG: 999,
      maxNegVertG: Number.NaN,
      maxLatG: 999,
      airTimeSec: -3,
    };
    const res = calculateRideRatings('wooden', broken);
    expect(Number.isFinite(res.excitement)).toBe(true);
    expect(Number.isFinite(res.intensity)).toBe(true);
    expect(Number.isFinite(res.nausea)).toBe(true);
    expect(res.excitement).toBeGreaterThanOrEqual(0);
    expect(res.excitement).toBeLessThanOrEqual(20);
    expect(res.intensity).toBeGreaterThanOrEqual(0);
    expect(res.intensity).toBeLessThanOrEqual(20);
    expect(res.nausea).toBeGreaterThanOrEqual(0);
    expect(res.nausea).toBeLessThanOrEqual(20);
  });
});
