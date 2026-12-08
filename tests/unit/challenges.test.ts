import { describe, expect, it } from 'vitest';
import {
  CHALLENGES,
  CHALLENGE_MAP,
  createInitialChallengeStatus,
  evaluateChallengeStatus,
  getChallengeDef,
} from '@engine/challenges';
import { getCoasterConfig } from '@engine/coasters';
import { createInitialRideEconomy } from '@engine/economy';
import { createEmptyTelemetry } from '@engine/ratings';
import type {
  CoasterRuntime,
  CoasterTypeId,
  FinanceLedger,
  PlacedTrackPiece,
  TrackPieceType,
} from '@engine/types';

function makeMockPiece(type: TrackPieceType, idx: number): PlacedTrackPiece {
  return {
    id: `p_${idx}`,
    index: idx,
    type,
    entry: { x: idx, y: 0, z: 2, heading: 0, slope: 0, bank: 0 },
    exit: { x: idx + 1, y: 0, z: 2, heading: 0, slope: 0, bank: 0 },
    chainLift: false,
    costCents: 1000,
    lengthM: 3,
    startS: idx * 3,
    samples: [],
    voxels: [],
  };
}

function makeMockCoaster(
  id: string,
  type: CoasterTypeId,
  opts: {
    excitement?: number;
    intensity?: number;
    nausea?: number;
    inversions?: number;
    loops?: number;
    corkscrews?: number;
    dropWz?: number;
    numTrains?: number;
    mode?: 'continuous' | 'block_sectioned';
    throughput?: number;
    avgSat?: number;
    crashesEver?: number;
  } = {},
): CoasterRuntime {
  const cfg = getCoasterConfig(type);
  const pieces: PlacedTrackPiece[] = [
    makeMockPiece('station', 0),
    makeMockPiece('station', 1),
    makeMockPiece('station', 2),
  ];
  for (let i = 0; i < (opts.loops ?? 0); i++) {
    pieces.push(makeMockPiece('loop_l', pieces.length));
  }
  for (let i = 0; i < (opts.corkscrews ?? 0); i++) {
    pieces.push(makeMockPiece('corkscrew_l', pieces.length));
  }

  const telemetry = createEmptyTelemetry(cfg.defaultCarsPerTrain);
  telemetry.numInversions =
    opts.inversions ?? (opts.loops ?? 0) + (opts.corkscrews ?? 0);
  telemetry.highestDropWz = opts.dropWz ?? 20;

  const economy = createInitialRideEconomy(400);
  economy.everBeenOpened = true;
  economy.throughputPerHour = opts.throughput ?? 800;
  economy.averageSatisfactionPct = opts.avgSat ?? 85;
  economy.totalCrashesEver = opts.crashesEver ?? 0;

  return {
    id,
    name: `Mock ${cfg.shortName}`,
    type,
    status: 'open',
    colors: { ...cfg.defaultColors },
    operatingConfig: {
      numTrains: opts.numTrains ?? 1,
      numCarsPerTrain: cfg.defaultCarsPerTrain,
      mode: opts.mode ?? 'continuous',
      liftSpeedMph: cfg.liftSpeedDefaultMph,
      useCableLift: false,
      loadRule: 'half',
      minWaitSec: 4,
      maxWaitSec: 16,
      ticketPriceCents: 400,
    },
    origin: { x: 4, y: 4, z: 2, heading: 0, slope: 0, bank: 0 },
    pieces,
    isCircuitClosed: true,
    stationLengthTiles: 3,
    totalLengthM: 400,
    blockZones: [],
    trains: [],
    crashParticles: [],
    crashed: false,
    crashReason: null,
    stalled: false,
    ratings: {
      excitement: opts.excitement ?? 6.5,
      intensity: opts.intensity ?? 6.5,
      nausea: opts.nausea ?? 4.0,
      excitementBand: 'High',
      intensityBand: 'High',
      nauseaBand: 'Medium',
      unmetRequirements: [],
      penalties: [],
      breakdown: {},
    },
    telemetry,
    economy,
  };
}

function makeFinance(overrides?: Partial<FinanceLedger>): FinanceLedger {
  return {
    infiniteMoney: false,
    cashCents: 500_000,
    loanCents: 0,
    maxLoanCents: 1_000_000,
    interestRatePct: 10,
    ticketRevenuePerHourCents: 500_000,
    runningCostPerHourCents: 20_000,
    loanInterestPerHourCents: 0,
    netProfitPerHourCents: 480_000,
    lifetimeTicketRevenueCents: 800_000,
    lifetimeUpkeepCents: 50_000,
    lifetimeInterestCents: 10_000,
    lifetimeProfitCents: 740_000,
    totalGuestsServed: 1200,
    monthlyHistory: [],
    bankruptcyStreakMonths: 0,
    ...overrides,
  };
}

describe('challenges.ts', () => {
  it('defines all 6 exact curated challenges with authoritative budgets and loans', () => {
    expect(CHALLENGES).toHaveLength(6);
    expect(CHALLENGES.map((c) => c.id)).toEqual([
      'ch1_timber_creek',
      'ch2_loop_rush',
      'ch3_tight_corkscrew',
      'ch4_skyline_hyper',
      'ch5_inverted_precision',
      'ch6_tycoon_empire',
    ]);

    const ch1 = getChallengeDef('ch1_timber_creek')!;
    expect(ch1.mapSize).toBe(24);
    expect(ch1.startingCashCents).toBe(700_000);
    expect(ch1.initialLoanCents).toBe(200_000);
    expect(ch1.maxLoanCents).toBe(1_000_000);
    expect(ch1.timeLimitMonths).toBe(16);

    const ch3 = CHALLENGE_MAP['ch3_tight_corkscrew'];
    expect(ch3.mapSize).toBe(18);
    expect(ch3.startingCashCents).toBe(450_000);
    expect(ch3.initialLoanCents).toBe(600_000);

    const ch4 = CHALLENGE_MAP['ch4_skyline_hyper'];
    expect(ch4.terrainPreset).toBe('gentle_valley');

    const ch5 = CHALLENGE_MAP['ch5_inverted_precision'];
    expect(ch5.guestPoolBias).toBe('family_balanced');

    const ch6 = CHALLENGE_MAP['ch6_tycoon_empire'];
    expect(ch6.allowedCoasterTypes).toHaveLength(5);
    expect(ch6.timeLimitMonths).toBe(32);
  });

  it('enforces the 30s sustained hold anti-spike guard and medal upgrades on keepPlaying', () => {
    const ch1 = getChallengeDef('ch1_timber_creek')!;
    const init = createInitialChallengeStatus(ch1);

    const woodenBronze = makeMockCoaster('w1', 'wooden', {
      excitement: 5.5,
      intensity: 6.2,
    });
    const financeBronze = makeFinance({
      loanCents: 200_000,
      netProfitPerHourCents: 200_000, // $2,000/hr (meets Bronze $1,500, below Silver $3,000)
    });

    // Hold for 20s -> still active
    let st = evaluateChallengeStatus(
      ch1,
      init,
      [woodenBronze],
      financeBronze,
      2,
      20,
      false,
    );
    expect(st.state).toBe('active');
    expect(st.sustainedHoldSec).toBe(20);

    // Spike breaks for 1s (profit drops below $1,500) -> resets sustainedHoldSec to 0!
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenBronze],
      makeFinance({ netProfitPerHourCents: 100_000 }),
      2,
      1,
      false,
    );
    expect(st.state).toBe('active');
    expect(st.sustainedHoldSec).toBe(0);

    // Hold full 30s -> wins Bronze
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenBronze],
      financeBronze,
      3,
      30,
      false,
    );
    expect(st.state).toBe('won');
    expect(st.achievedMedal).toBe('bronze');

    // Keep playing with Gold-level coaster & $0 loan -> upgrades to Gold!
    const woodenGold = makeMockCoaster('w1', 'wooden', {
      excitement: 7.0,
      intensity: 6.5,
    });
    const financeGold = makeFinance({
      loanCents: 0,
      netProfitPerHourCents: 500_000,
    });
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenGold],
      financeGold,
      4,
      30,
      true,
    );
    expect(st.achievedMedal).toBe('gold');
  });

  it('evaluates ch2..ch6 Bronze/Gold medal conditions accurately', () => {
    // ch2: steel looping with 2 trains block_sectioned
    const ch2 = getChallengeDef('ch2_loop_rush')!;
    const loopCoaster = makeMockCoaster('l1', 'steel_looping', {
      excitement: 7.3,
      intensity: 7.5,
      loops: 2,
      numTrains: 2,
      mode: 'block_sectioned',
      throughput: 1300,
    });
    const st2 = evaluateChallengeStatus(
      ch2,
      createInitialChallengeStatus(ch2),
      [loopCoaster],
      makeFinance({ netProfitPerHourCents: 600_000 }),
      4,
      30,
    );
    expect(st2.state).toBe('won');
    expect(st2.achievedMedal).toBe('gold');

    // ch3: tight corkscrew loan == 0, cash >= $1,000, <= 12 mo for Gold
    const ch3 = getChallengeDef('ch3_tight_corkscrew')!;
    const corkCoaster = makeMockCoaster('ck1', 'corkscrew', {
      excitement: 7.4,
      intensity: 7.8,
      corkscrews: 2,
    });
    const st3 = evaluateChallengeStatus(
      ch3,
      createInitialChallengeStatus(ch3),
      [corkCoaster],
      makeFinance({
        loanCents: 0,
        cashCents: 200_000,
        netProfitPerHourCents: 550_000,
      }),
      10,
      30,
    );
    expect(st3.achievedMedal).toBe('gold');

    // ch4: hyper giga 30m+ drop (40 wz)
    const ch4 = getChallengeDef('ch4_skyline_hyper')!;
    const hyperCoaster = makeMockCoaster('h1', 'hyper_giga', {
      excitement: 8.4,
      intensity: 7.8,
      dropWz: 42,
    });
    const st4 = evaluateChallengeStatus(
      ch4,
      createInitialChallengeStatus(ch4),
      [hyperCoaster],
      makeFinance({
        loanCents: 0,
        netProfitPerHourCents: 1_100_000,
        lifetimeProfitCents: 700_000,
      }),
      8,
      30,
    );
    expect(st4.achievedMedal).toBe('gold');

    // ch5: inverted precision low nausea + 75% satisfaction
    const ch5 = getChallengeDef('ch5_inverted_precision')!;
    const invCoaster = makeMockCoaster('inv1', 'inverted', {
      excitement: 7.9,
      intensity: 7.1,
      nausea: 4.6,
      inversions: 2,
      avgSat: 82,
    });
    const st5 = evaluateChallengeStatus(
      ch5,
      createInitialChallengeStatus(ch5),
      [invCoaster],
      makeFinance({ netProfitPerHourCents: 600_000 }),
      8,
      30,
    );
    expect(st5.achievedMedal).toBe('gold');

    // ch6: 3 distinct open coasters, >= 1,000 served, $0 loan, 0 crashes ever
    const ch6 = getChallengeDef('ch6_tycoon_empire')!;
    const st6 = evaluateChallengeStatus(
      ch6,
      createInitialChallengeStatus(ch6),
      [
        makeMockCoaster('a', 'wooden', { excitement: 7.7, intensity: 7.0 }),
        makeMockCoaster('b', 'steel_looping', {
          excitement: 7.8,
          intensity: 7.5,
        }),
        makeMockCoaster('c', 'hyper_giga', {
          excitement: 8.2,
          intensity: 7.6,
        }),
      ],
      makeFinance({
        loanCents: 0,
        netProfitPerHourCents: 2_400_000,
        totalGuestsServed: 1200,
      }),
      12,
      30,
    );
    expect(st6.achievedMedal).toBe('gold');
  });

  it('triggers time-limit failure and 1-month bankruptcy failure', () => {
    const ch1 = getChallengeDef('ch1_timber_creek')!;
    const init = createInitialChallengeStatus(ch1);

    const timeFail = evaluateChallengeStatus(
      ch1,
      init,
      [],
      makeFinance(),
      ch1.timeLimitMonths,
      1,
    );
    expect(timeFail.state).toBe('failed');
    expect(timeFail.failReason).toMatch(/time limit/i);

    const bankruptFail = evaluateChallengeStatus(
      ch1,
      init,
      [],
      makeFinance({
        cashCents: -250_000,
        loanCents: ch1.maxLoanCents,
        bankruptcyStreakMonths: 1,
      }),
      3,
      1,
    );
    expect(bankruptFail.state).toBe('failed');
    expect(bankruptFail.failReason).toMatch(/bankrupt/i);
  });

  it('requires a fresh 30s sustained hold for Bronze->Silver and Silver->Gold upgrades under keepPlayingAfterWin', () => {
    const ch1 = getChallengeDef('ch1_timber_creek')!;
    const init = createInitialChallengeStatus(ch1);

    const woodenBronze = makeMockCoaster('w1', 'wooden', {
      excitement: 5.5,
      intensity: 6.2,
    });
    const financeBronze = makeFinance({
      loanCents: 200_000,
      netProfitPerHourCents: 200_000,
    });

    // Win Bronze after 30s -> sustainedHoldSec must reset to 0
    let st = evaluateChallengeStatus(
      ch1,
      init,
      [woodenBronze],
      financeBronze,
      2,
      30,
      false,
    );
    expect(st.state).toBe('won');
    expect(st.achievedMedal).toBe('bronze');
    expect(st.sustainedHoldSec).toBe(0);

    // 0.1s Gold spike with keepPlayingAfterWin must NOT bypass 30s hold
    const woodenGold = makeMockCoaster('w1', 'wooden', {
      excitement: 7.0,
      intensity: 6.5,
    });
    const financeGold = makeFinance({
      loanCents: 0,
      netProfitPerHourCents: 500_000,
    });
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenGold],
      financeGold,
      2,
      0.1,
      true,
    );
    expect(st.achievedMedal).toBe('bronze');
    expect(st.sustainedHoldSec).toBeCloseTo(0.1, 5);

    // Dropping back to Bronze-only resets upgrade sustainedHoldSec to 0
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenBronze],
      financeBronze,
      2,
      1,
      true,
    );
    expect(st.achievedMedal).toBe('bronze');
    expect(st.sustainedHoldSec).toBe(0);

    // Hold Silver-only (loan > 0 prevents Gold) for 30s -> upgrades to Silver and resets sustainedHoldSec to 0
    const woodenSilver = makeMockCoaster('w1', 'wooden', {
      excitement: 6.2,
      intensity: 6.5,
    });
    const financeSilver = makeFinance({
      loanCents: 200_000,
      netProfitPerHourCents: 350_000,
    });
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenSilver],
      financeSilver,
      3,
      30,
      true,
    );
    expect(st.achievedMedal).toBe('silver');
    expect(st.sustainedHoldSec).toBe(0);

    // While Silver, holding Silver-only must NOT accumulate toward Gold
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenSilver],
      financeSilver,
      3,
      15,
      true,
    );
    expect(st.achievedMedal).toBe('silver');
    expect(st.sustainedHoldSec).toBe(0);

    // Hold Gold for 20s then drop -> resets to 0, then full 30s upgrades to Gold
    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenGold],
      financeGold,
      3,
      20,
      true,
    );
    expect(st.achievedMedal).toBe('silver');
    expect(st.sustainedHoldSec).toBe(20);

    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenSilver],
      financeSilver,
      3,
      1,
      true,
    );
    expect(st.sustainedHoldSec).toBe(0);

    st = evaluateChallengeStatus(
      ch1,
      st,
      [woodenGold],
      financeGold,
      4,
      30,
      true,
    );
    expect(st.achievedMedal).toBe('gold');
  });

  it('respects parkTotalCrashesEver even after a crashed coaster is demolished', () => {
    const ch6 = getChallengeDef('ch6_tycoon_empire')!;
    const coasters = [
      makeMockCoaster('a', 'wooden', { excitement: 7.7, intensity: 7.0 }),
      makeMockCoaster('b', 'steel_looping', {
        excitement: 7.8,
        intensity: 7.5,
      }),
      makeMockCoaster('c', 'hyper_giga', {
        excitement: 8.2,
        intensity: 7.6,
      }),
    ];
    const st = evaluateChallengeStatus(
      ch6,
      createInitialChallengeStatus(ch6),
      coasters,
      makeFinance({
        loanCents: 0,
        netProfitPerHourCents: 2_400_000,
        totalGuestsServed: 1200,
      }),
      12,
      30,
      false,
      1,
    );
    // Gold requires maxCrashesEver: 0, so Silver is awarded instead
    expect(st.state).toBe('won');
    expect(st.achievedMedal).toBe('silver');
  });

  it('guards getChallengeDef and CHALLENGE_MAP against Object.prototype key lookups', () => {
    for (const unsafeKey of [
      '__proto__',
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
      'prototype',
      'unknown_challenge',
    ]) {
      expect(getChallengeDef(unsafeKey)).toBeUndefined();
      expect(CHALLENGE_MAP[unsafeKey]).toBeUndefined();
    }
  });
});
