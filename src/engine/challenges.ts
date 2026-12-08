import type {
  ChallengeDef,
  ChallengeGoalProgress,
  ChallengeGoals,
  ChallengeMedal,
  ChallengeStatus,
  CoasterRuntime,
  FinanceLedger,
  MoneyCents,
} from './types';
import { WORLD_SCALE } from './coasters';
import { formatCurrency } from './economy';

// ============================================================================
// 1. SIX CURATED RCT-STYLE COASTER CHALLENGES (MODE-03)
// ============================================================================

export const CHALLENGES: readonly ChallengeDef[] = Object.freeze([
  {
    id: 'ch1_timber_creek',
    index: 1,
    title: 'Timber Creek Debut',
    subtitle: 'Build a profitable classic Wooden Coaster to kick off your park.',
    difficulty: 'beginner',
    allowedCoasterTypes: ['wooden'],
    mapSize: 24,
    terrainPreset: 'flat',
    guestPoolBias: 'normal',
    baseParkGuests: 160,
    startingCashCents: 700_000, // $7,000
    initialLoanCents: 200_000, // $2,000
    maxLoanCents: 1_000_000, // $10,000
    interestRatePct: 10,
    timeLimitMonths: 16, // Year 2 Oct
    sustainedSecondsRequired: 30,
    bronzeGoals: {
      requiredCoasterTypes: ['wooden'],
      minExcitement: 5.0,
      maxIntensity: 7.0,
      minNetProfitPerHourCents: 150_000,
      maxActiveCrashes: 0,
    },
    silverGoals: {
      requiredCoasterTypes: ['wooden'],
      minExcitement: 6.0,
      maxIntensity: 7.0,
      minNetProfitPerHourCents: 300_000,
      maxActiveCrashes: 0,
    },
    goldGoals: {
      requiredCoasterTypes: ['wooden'],
      minExcitement: 6.8,
      maxIntensity: 6.8,
      minNetProfitPerHourCents: 450_000,
      maxLoanCents: 0,
      maxActiveCrashes: 0,
    },
  },
  {
    id: 'ch2_loop_rush',
    index: 2,
    title: 'Schwarzkopf Loop Rush',
    subtitle: 'Engineer a Steel Looping coaster with high throughput and block brakes.',
    difficulty: 'easy_med',
    allowedCoasterTypes: ['steel_looping'],
    mapSize: 24,
    terrainPreset: 'flat',
    guestPoolBias: 'normal',
    baseParkGuests: 180,
    startingCashCents: 850_000, // $8,500
    initialLoanCents: 300_000, // $3,000
    maxLoanCents: 1_200_000, // $12,000
    interestRatePct: 10,
    timeLimitMonths: 16,
    sustainedSecondsRequired: 30,
    bronzeGoals: {
      requiredCoasterTypes: ['steel_looping'],
      minVerticalLoops: 1,
      minExcitement: 5.8,
      maxIntensity: 8.5,
      minThroughputPerHour: 650,
      minNetProfitPerHourCents: 250_000,
      maxActiveCrashes: 0,
    },
    silverGoals: {
      requiredCoasterTypes: ['steel_looping'],
      minVerticalLoops: 1,
      minExcitement: 6.5,
      maxIntensity: 8.5,
      minTrains: 2,
      requireBlockSectioned: true,
      minThroughputPerHour: 950,
      minNetProfitPerHourCents: 250_000,
      maxActiveCrashes: 0,
    },
    goldGoals: {
      requiredCoasterTypes: ['steel_looping'],
      minVerticalLoops: 1,
      minExcitement: 7.2,
      maxIntensity: 8.5,
      minTrains: 2,
      requireBlockSectioned: true,
      minThroughputPerHour: 1250,
      minNetProfitPerHourCents: 550_000,
      maxActiveCrashes: 0,
    },
  },
  {
    id: 'ch3_tight_corkscrew',
    index: 3,
    title: 'Tight-Budget Corkscrew',
    subtitle: 'Fit an inverting Corkscrew on an 18x18 plot and pay off the bank loan.',
    difficulty: 'medium',
    allowedCoasterTypes: ['corkscrew', 'steel_looping'],
    mapSize: 18,
    terrainPreset: 'flat',
    guestPoolBias: 'normal',
    baseParkGuests: 180,
    startingCashCents: 450_000, // $4,500
    initialLoanCents: 600_000, // $6,000
    maxLoanCents: 1_200_000, // $12,000
    interestRatePct: 10,
    timeLimitMonths: 24, // Year 3 Oct
    sustainedSecondsRequired: 30,
    bronzeGoals: {
      requiredCoasterTypes: ['corkscrew'],
      minCorkscrews: 1,
      minInversions: 1,
      minExcitement: 6.0,
      maxIntensity: 8.5,
      maxLoanCents: 0,
      minCashCents: 100_000,
      minNetProfitPerHourCents: 250_000,
      maxActiveCrashes: 0,
    },
    silverGoals: {
      requiredCoasterTypes: ['corkscrew'],
      minCorkscrews: 1,
      minInversions: 1,
      minExcitement: 6.8,
      maxIntensity: 8.5,
      maxLoanCents: 0,
      minCashCents: 100_000,
      minNetProfitPerHourCents: 250_000,
      maxCompletionMonths: 16,
      maxActiveCrashes: 0,
    },
    goldGoals: {
      requiredCoasterTypes: ['corkscrew'],
      minCorkscrews: 1,
      minInversions: 1,
      minExcitement: 7.3,
      maxIntensity: 8.5,
      maxLoanCents: 0,
      minCashCents: 100_000,
      minNetProfitPerHourCents: 500_000,
      maxCompletionMonths: 12,
      maxActiveCrashes: 0,
    },
  },
  {
    id: 'ch4_skyline_hyper',
    index: 4,
    title: 'Skyline Hyper-Profit',
    subtitle: 'Tower over the valley with a 30m+ Hyper/Giga drop and huge profits.',
    difficulty: 'med_hard',
    allowedCoasterTypes: ['hyper_giga'],
    mapSize: 30,
    terrainPreset: 'gentle_valley',
    guestPoolBias: 'normal',
    baseParkGuests: 220,
    startingCashCents: 1_200_000, // $12,000
    initialLoanCents: 500_000, // $5,000
    maxLoanCents: 2_200_000, // $22,000
    interestRatePct: 10,
    timeLimitMonths: 24,
    sustainedSecondsRequired: 30,
    bronzeGoals: {
      requiredCoasterTypes: ['hyper_giga'],
      minDropMeters: 30,
      minExcitement: 7.2,
      maxIntensity: 8.5,
      minNetProfitPerHourCents: 450_000,
      minLifetimeProfitCents: 600_000,
      maxActiveCrashes: 0,
    },
    silverGoals: {
      requiredCoasterTypes: ['hyper_giga'],
      minDropMeters: 30,
      minExcitement: 7.8,
      maxIntensity: 8.5,
      minNetProfitPerHourCents: 750_000,
      minLifetimeProfitCents: 600_000,
      maxActiveCrashes: 0,
    },
    goldGoals: {
      requiredCoasterTypes: ['hyper_giga'],
      minDropMeters: 30,
      minExcitement: 8.3,
      maxIntensity: 8.0,
      minNetProfitPerHourCents: 1_000_000,
      minLifetimeProfitCents: 600_000,
      maxLoanCents: 0,
      maxActiveCrashes: 0,
    },
  },
  {
    id: 'ch5_inverted_precision',
    index: 5,
    title: 'Inverted Precision',
    subtitle: 'Thrill a family-balanced crowd with 2+ inversions while keeping nausea low.',
    difficulty: 'hard',
    allowedCoasterTypes: ['inverted'],
    mapSize: 24,
    terrainPreset: 'flat',
    guestPoolBias: 'family_balanced',
    baseParkGuests: 200,
    startingCashCents: 1_000_000, // $10,000
    initialLoanCents: 400_000, // $4,000
    maxLoanCents: 1_800_000, // $18,000
    interestRatePct: 10,
    timeLimitMonths: 24,
    sustainedSecondsRequired: 30,
    bronzeGoals: {
      requiredCoasterTypes: ['inverted'],
      minInversions: 2,
      minExcitement: 6.8,
      maxIntensity: 7.8,
      maxNausea: 5.5,
      minNetProfitPerHourCents: 280_000,
      minAvgSatisfactionPct: 75,
      maxActiveCrashes: 0,
    },
    silverGoals: {
      requiredCoasterTypes: ['inverted'],
      minInversions: 2,
      minExcitement: 7.4,
      maxIntensity: 7.5,
      maxNausea: 5.0,
      minNetProfitPerHourCents: 280_000,
      minAvgSatisfactionPct: 75,
      maxActiveCrashes: 0,
    },
    goldGoals: {
      requiredCoasterTypes: ['inverted'],
      minInversions: 2,
      minExcitement: 7.8,
      maxIntensity: 7.2,
      maxNausea: 4.8,
      minNetProfitPerHourCents: 550_000,
      minAvgSatisfactionPct: 75,
      maxActiveCrashes: 0,
    },
  },
  {
    id: 'ch6_tycoon_empire',
    index: 6,
    title: 'Tycoon Coaster Empire',
    subtitle: 'Operate 3 distinct elite coasters debt-free with 1,000+ riders served.',
    difficulty: 'master',
    allowedCoasterTypes: [
      'wooden',
      'steel_looping',
      'corkscrew',
      'hyper_giga',
      'inverted',
    ],
    mapSize: 32,
    terrainPreset: 'flat',
    guestPoolBias: 'normal',
    baseParkGuests: 260,
    startingCashCents: 1_500_000, // $15,000
    initialLoanCents: 1_000_000, // $10,000
    maxLoanCents: 3_000_000, // $30,000
    interestRatePct: 10,
    timeLimitMonths: 32, // Year 4 Oct
    sustainedSecondsRequired: 30,
    bronzeGoals: {
      minDistinctCoasterTypes: 3,
      minExcitement: 6.5,
      maxIntensity: 9.0,
      minNetProfitPerHourCents: 1_000_000,
      minTotalGuestsServed: 1000,
      maxLoanCents: 0,
      maxActiveCrashes: 0,
    },
    silverGoals: {
      minDistinctCoasterTypes: 3,
      minExcitement: 7.2,
      maxIntensity: 9.0,
      minNetProfitPerHourCents: 1_600_000,
      minTotalGuestsServed: 1000,
      maxLoanCents: 0,
      maxActiveCrashes: 0,
    },
    goldGoals: {
      minDistinctCoasterTypes: 3,
      minExcitement: 7.6,
      maxIntensity: 9.0,
      minNetProfitPerHourCents: 2_200_000,
      minTotalGuestsServed: 1000,
      maxLoanCents: 0,
      maxActiveCrashes: 0,
      maxCrashesEver: 0,
    },
  },
]);

export const CHALLENGE_MAP: Readonly<Record<string, ChallengeDef>> =
  Object.freeze(
    CHALLENGES.reduce<Record<string, ChallengeDef>>((acc, ch) => {
      acc[ch.id] = ch;
      return acc;
    }, Object.create(null) as Record<string, ChallengeDef>),
  );

export function getChallengeDef(id: string): ChallengeDef | undefined {
  if (typeof id !== 'string') return undefined;
  return Object.prototype.hasOwnProperty.call(CHALLENGE_MAP, id)
    ? CHALLENGE_MAP[id]
    : undefined;
}

// ============================================================================
// 2. GOAL EVALUATION ENGINE
// ============================================================================

function countVerticalLoops(coaster: CoasterRuntime): number {
  let count = 0;
  for (let i = 0; i < coaster.pieces.length; i++) {
    const t = coaster.pieces[i].type;
    if (t === 'loop_l' || t === 'loop_r') count++;
  }
  return count;
}

function countCorkscrews(coaster: CoasterRuntime): number {
  let count = 0;
  for (let i = 0; i < coaster.pieces.length; i++) {
    const t = coaster.pieces[i].type;
    if (t === 'corkscrew_l' || t === 'corkscrew_r') count++;
  }
  return count;
}

function coasterMeetsPerRideCriteria(
  coaster: CoasterRuntime,
  goals: ChallengeGoals,
): boolean {
  if (coaster.status !== 'open' || coaster.crashed || !coaster.isCircuitClosed) {
    return false;
  }
  if (!coaster.ratings) {
    return false;
  }
  if (
    goals.minExcitement !== undefined &&
    coaster.ratings.excitement < goals.minExcitement
  ) {
    return false;
  }
  if (
    goals.maxIntensity !== undefined &&
    coaster.ratings.intensity > goals.maxIntensity
  ) {
    return false;
  }
  if (
    goals.maxNausea !== undefined &&
    coaster.ratings.nausea > goals.maxNausea
  ) {
    return false;
  }
  if (
    goals.minInversions !== undefined &&
    coaster.telemetry.numInversions < goals.minInversions
  ) {
    return false;
  }
  if (
    goals.minVerticalLoops !== undefined &&
    countVerticalLoops(coaster) < goals.minVerticalLoops
  ) {
    return false;
  }
  if (
    goals.minCorkscrews !== undefined &&
    countCorkscrews(coaster) < goals.minCorkscrews
  ) {
    return false;
  }
  if (
    goals.minDropMeters !== undefined &&
    coaster.telemetry.highestDropWz * WORLD_SCALE.WZ_METERS < goals.minDropMeters
  ) {
    return false;
  }
  if (
    goals.minTrains !== undefined &&
    coaster.operatingConfig.numTrains < goals.minTrains
  ) {
    return false;
  }
  if (
    goals.requireBlockSectioned &&
    coaster.operatingConfig.mode !== 'block_sectioned'
  ) {
    return false;
  }
  if (
    goals.minThroughputPerHour !== undefined &&
    coaster.economy.throughputPerHour < goals.minThroughputPerHour
  ) {
    return false;
  }
  if (
    goals.minAvgSatisfactionPct !== undefined &&
    coaster.economy.averageSatisfactionPct < goals.minAvgSatisfactionPct
  ) {
    return false;
  }
  return true;
}

export function evaluateGoalSet(
  goals: ChallengeGoals,
  coasters: readonly CoasterRuntime[],
  finance: FinanceLedger,
  monthsElapsed: number,
  parkTotalCrashesEver?: number,
): { allMet: boolean; progress: ChallengeGoalProgress[] } {
  const progress: ChallengeGoalProgress[] = [];

  const openCoasters = coasters.filter(
    (c) => c.status === 'open' && !c.crashed && c.isCircuitClosed,
  );
  const matchingOpen = goals.requiredCoasterTypes
    ? openCoasters.filter((c) => goals.requiredCoasterTypes!.includes(c.type))
    : openCoasters;

  // Choose primary reference coaster for display
  const refCoaster =
    matchingOpen.find((c) => coasterMeetsPerRideCriteria(c, goals)) ??
    matchingOpen[0] ??
    (goals.requiredCoasterTypes
      ? coasters.find((c) => goals.requiredCoasterTypes!.includes(c.type))
      : coasters[0]);

  if (goals.minDistinctCoasterTypes !== undefined) {
    const qualifyingTypes = new Set<string>();
    for (let i = 0; i < openCoasters.length; i++) {
      if (coasterMeetsPerRideCriteria(openCoasters[i], goals)) {
        qualifyingTypes.add(openCoasters[i].type);
      }
    }
    progress.push({
      key: 'minDistinctCoasterTypes',
      label: 'Qualifying Open Coaster Types',
      currentDisplay: `${qualifyingTypes.size}`,
      targetDisplay: `${goals.minDistinctCoasterTypes}`,
      met: qualifyingTypes.size >= goals.minDistinctCoasterTypes,
    });
  } else if (goals.requiredCoasterTypes !== undefined) {
    const hasOpen = matchingOpen.length > 0;
    progress.push({
      key: 'requiredCoasterOpen',
      label: 'Open Required Coaster',
      currentDisplay: hasOpen ? 'Open' : 'Closed/None',
      targetDisplay: goals.requiredCoasterTypes.join(' or '),
      met: hasOpen,
    });
  }

  if (goals.minExcitement !== undefined) {
    if (goals.minDistinctCoasterTypes !== undefined) {
      const qualified = openCoasters.filter(
        (c) => c.ratings && c.ratings.excitement >= goals.minExcitement!,
      );
      const minE =
        openCoasters.length > 0
          ? Math.min(
              ...openCoasters.map((c) => c.ratings?.excitement ?? 0),
            )
          : 0;
      progress.push({
        key: 'minExcitement',
        label: 'Excitement (each)',
        currentDisplay: minE.toFixed(2),
        targetDisplay: `>= ${goals.minExcitement.toFixed(2)}`,
        met:
          new Set(qualified.map((c) => c.type)).size >=
          goals.minDistinctCoasterTypes,
      });
    } else {
      const curE = refCoaster?.ratings?.excitement ?? 0;
      progress.push({
        key: 'minExcitement',
        label: 'Excitement',
        currentDisplay: refCoaster?.ratings ? curE.toFixed(2) : 'Unrated',
        targetDisplay: `>= ${goals.minExcitement.toFixed(2)}`,
        met:
          Boolean(refCoaster?.status === 'open' && refCoaster?.ratings) &&
          curE >= goals.minExcitement,
      });
    }
  }

  if (goals.maxIntensity !== undefined) {
    if (goals.minDistinctCoasterTypes !== undefined) {
      const qualified = openCoasters.filter(
        (c) => c.ratings && c.ratings.intensity <= goals.maxIntensity!,
      );
      const maxI =
        openCoasters.length > 0
          ? Math.max(...openCoasters.map((c) => c.ratings?.intensity ?? 99))
          : 0;
      progress.push({
        key: 'maxIntensity',
        label: 'Intensity (each)',
        currentDisplay: openCoasters.length > 0 ? maxI.toFixed(2) : '--',
        targetDisplay: `<= ${goals.maxIntensity.toFixed(2)}`,
        met:
          new Set(qualified.map((c) => c.type)).size >=
          goals.minDistinctCoasterTypes,
      });
    } else {
      const curI = refCoaster?.ratings?.intensity ?? 0;
      progress.push({
        key: 'maxIntensity',
        label: 'Intensity',
        currentDisplay: refCoaster?.ratings ? curI.toFixed(2) : 'Unrated',
        targetDisplay: `<= ${goals.maxIntensity.toFixed(2)}`,
        met:
          Boolean(refCoaster?.status === 'open' && refCoaster?.ratings) &&
          curI <= goals.maxIntensity,
      });
    }
  }

  if (goals.maxNausea !== undefined) {
    const curN = refCoaster?.ratings?.nausea ?? 0;
    progress.push({
      key: 'maxNausea',
      label: 'Nausea',
      currentDisplay: refCoaster?.ratings ? curN.toFixed(2) : 'Unrated',
      targetDisplay: `<= ${goals.maxNausea.toFixed(2)}`,
      met:
        Boolean(refCoaster?.status === 'open' && refCoaster?.ratings) &&
        curN <= goals.maxNausea,
    });
  }

  if (goals.minVerticalLoops !== undefined) {
    const cur = refCoaster ? countVerticalLoops(refCoaster) : 0;
    progress.push({
      key: 'minVerticalLoops',
      label: 'Vertical Loops',
      currentDisplay: `${cur}`,
      targetDisplay: `>= ${goals.minVerticalLoops}`,
      met: cur >= goals.minVerticalLoops,
    });
  }

  if (goals.minCorkscrews !== undefined) {
    const cur = refCoaster ? countCorkscrews(refCoaster) : 0;
    progress.push({
      key: 'minCorkscrews',
      label: 'Corkscrews',
      currentDisplay: `${cur}`,
      targetDisplay: `>= ${goals.minCorkscrews}`,
      met: cur >= goals.minCorkscrews,
    });
  }

  if (goals.minInversions !== undefined) {
    const cur = refCoaster?.telemetry.numInversions ?? 0;
    progress.push({
      key: 'minInversions',
      label: 'Inversions',
      currentDisplay: `${cur}`,
      targetDisplay: `>= ${goals.minInversions}`,
      met: cur >= goals.minInversions,
    });
  }

  if (goals.minDropMeters !== undefined) {
    const cur = refCoaster
      ? refCoaster.telemetry.highestDropWz * WORLD_SCALE.WZ_METERS
      : 0;
    progress.push({
      key: 'minDropMeters',
      label: 'Max Drop Height',
      currentDisplay: `${cur.toFixed(1)}m`,
      targetDisplay: `>= ${goals.minDropMeters}m`,
      met: cur >= goals.minDropMeters,
    });
  }

  if (goals.minTrains !== undefined) {
    const cur = refCoaster?.operatingConfig.numTrains ?? 0;
    progress.push({
      key: 'minTrains',
      label: 'Trains',
      currentDisplay: `${cur}`,
      targetDisplay: `>= ${goals.minTrains}`,
      met: cur >= goals.minTrains,
    });
  }

  if (goals.requireBlockSectioned) {
    const isBlock = refCoaster?.operatingConfig.mode === 'block_sectioned';
    progress.push({
      key: 'requireBlockSectioned',
      label: 'Block-Sectioned Mode',
      currentDisplay: isBlock ? 'Enabled' : 'Continuous',
      targetDisplay: 'Block-Sectioned',
      met: isBlock,
    });
  }

  if (goals.minThroughputPerHour !== undefined) {
    const cur = refCoaster?.economy.throughputPerHour ?? 0;
    progress.push({
      key: 'minThroughputPerHour',
      label: 'Throughput',
      currentDisplay: `${cur}/hr`,
      targetDisplay: `>= ${goals.minThroughputPerHour}/hr`,
      met: cur >= goals.minThroughputPerHour,
    });
  }

  if (goals.minAvgSatisfactionPct !== undefined) {
    const cur = refCoaster?.economy.averageSatisfactionPct ?? 0;
    progress.push({
      key: 'minAvgSatisfactionPct',
      label: 'Guest Satisfaction',
      currentDisplay: `${Math.round(cur)}%`,
      targetDisplay: `>= ${goals.minAvgSatisfactionPct}%`,
      met: cur >= goals.minAvgSatisfactionPct,
    });
  }

  if (goals.minNetProfitPerHourCents !== undefined) {
    const cur: MoneyCents = finance.netProfitPerHourCents;
    progress.push({
      key: 'minNetProfitPerHourCents',
      label: 'Net Profit / hr',
      currentDisplay: formatCurrency(cur, true),
      targetDisplay: `>= ${formatCurrency(goals.minNetProfitPerHourCents, true)}`,
      met: cur >= goals.minNetProfitPerHourCents,
    });
  }

  if (goals.minLifetimeProfitCents !== undefined) {
    const cur = finance.lifetimeProfitCents;
    progress.push({
      key: 'minLifetimeProfitCents',
      label: 'Lifetime Profit',
      currentDisplay: formatCurrency(cur, true),
      targetDisplay: `>= ${formatCurrency(goals.minLifetimeProfitCents, true)}`,
      met: cur >= goals.minLifetimeProfitCents,
    });
  }

  if (goals.minTotalGuestsServed !== undefined) {
    const cur = finance.totalGuestsServed;
    progress.push({
      key: 'minTotalGuestsServed',
      label: 'Total Guests Served',
      currentDisplay: `${cur}`,
      targetDisplay: `>= ${goals.minTotalGuestsServed}`,
      met: cur >= goals.minTotalGuestsServed,
    });
  }

  if (goals.maxLoanCents !== undefined) {
    progress.push({
      key: 'maxLoanCents',
      label: 'Bank Loan',
      currentDisplay: formatCurrency(finance.loanCents, true),
      targetDisplay:
        goals.maxLoanCents === 0
          ? '$0'
          : `<= ${formatCurrency(goals.maxLoanCents, true)}`,
      met: finance.loanCents <= goals.maxLoanCents,
    });
  }

  if (goals.minCashCents !== undefined) {
    progress.push({
      key: 'minCashCents',
      label: 'Cash on Hand',
      currentDisplay: formatCurrency(finance.cashCents, true),
      targetDisplay: `>= ${formatCurrency(goals.minCashCents, true)}`,
      met: finance.cashCents >= goals.minCashCents,
    });
  }

  if (goals.maxActiveCrashes !== undefined) {
    const activeCrashes = coasters.filter((c) => c.crashed).length;
    progress.push({
      key: 'maxActiveCrashes',
      label: 'Active Crashes',
      currentDisplay: `${activeCrashes}`,
      targetDisplay: `${goals.maxActiveCrashes}`,
      met: activeCrashes <= goals.maxActiveCrashes,
    });
  }

  if (goals.maxCrashesEver !== undefined) {
    let coasterCrashes = 0;
    for (let i = 0; i < coasters.length; i++) {
      coasterCrashes += coasters[i].economy.totalCrashesEver;
    }
    const totalCrashes = Math.max(coasterCrashes, parkTotalCrashesEver ?? 0);
    progress.push({
      key: 'maxCrashesEver',
      label: 'Total Crashes Ever',
      currentDisplay: `${totalCrashes}`,
      targetDisplay: `${goals.maxCrashesEver}`,
      met: totalCrashes <= goals.maxCrashesEver,
    });
  }

  if (goals.maxCompletionMonths !== undefined) {
    progress.push({
      key: 'maxCompletionMonths',
      label: 'Completion Time',
      currentDisplay: `${monthsElapsed} mo`,
      targetDisplay: `<= ${goals.maxCompletionMonths} mo`,
      met: monthsElapsed <= goals.maxCompletionMonths,
    });
  }

  const allMet = progress.length > 0 && progress.every((p) => p.met);
  return { allMet, progress };
}

export function createInitialChallengeStatus(
  challengeDef: ChallengeDef,
): ChallengeStatus {
  return {
    challengeId: challengeDef.id,
    state: 'active',
    achievedMedal: 'none',
    failReason: null,
    monthsElapsed: 0,
    monthsRemaining: challengeDef.timeLimitMonths,
    sustainedHoldSec: 0,
    sustainedRequiredSec: challengeDef.sustainedSecondsRequired,
    bronzeProgress: [],
    silverProgress: [],
    goldProgress: [],
  };
}

export function evaluateChallengeStatus(
  challengeDef: ChallengeDef,
  prevStatus: ChallengeStatus,
  coasters: readonly CoasterRuntime[],
  finance: FinanceLedger,
  monthsElapsed: number,
  simDt: number,
  keepPlayingAfterWin = false,
  parkTotalCrashesEver?: number,
): ChallengeStatus {
  const safeMonths = Math.max(0, Math.floor(monthsElapsed));
  const monthsRemaining = Math.max(0, challengeDef.timeLimitMonths - safeMonths);

  if (prevStatus.state === 'failed') {
    return {
      ...prevStatus,
      monthsElapsed: safeMonths,
      monthsRemaining,
    };
  }

  const bronze = evaluateGoalSet(
    challengeDef.bronzeGoals,
    coasters,
    finance,
    safeMonths,
    parkTotalCrashesEver,
  );
  const silver = evaluateGoalSet(
    challengeDef.silverGoals,
    coasters,
    finance,
    safeMonths,
    parkTotalCrashesEver,
  );
  const gold = evaluateGoalSet(
    challengeDef.goldGoals,
    coasters,
    finance,
    safeMonths,
    parkTotalCrashesEver,
  );

  // If already won, optionally allow upgrading medal to silver/gold if keepPlayingAfterWin
  // Each higher medal tier requires a fresh sustainedSecondsRequired (30s) continuous hold.
  if (prevStatus.state === 'won') {
    let achievedMedal: ChallengeMedal = prevStatus.achievedMedal;
    let sustainedHoldSec = prevStatus.sustainedHoldSec;
    const safeDt = Math.max(0, Number.isFinite(simDt) ? simDt : 0);

    if (keepPlayingAfterWin && achievedMedal !== 'gold') {
      const targetMet =
        achievedMedal === 'silver'
          ? gold.allMet
          : gold.allMet || silver.allMet;

      if (targetMet) {
        sustainedHoldSec = Math.min(
          challengeDef.sustainedSecondsRequired,
          prevStatus.sustainedHoldSec + safeDt,
        );

        if (sustainedHoldSec >= challengeDef.sustainedSecondsRequired) {
          if (achievedMedal === 'bronze') {
            const goldHeldSinceStart =
              prevStatus.sustainedHoldSec === 0 ||
              (prevStatus.goldProgress.length > 0 &&
                prevStatus.goldProgress.every((p) => p.met));
            if (gold.allMet && goldHeldSinceStart) {
              achievedMedal = 'gold';
              sustainedHoldSec = 0;
            } else if (silver.allMet) {
              achievedMedal = 'silver';
              sustainedHoldSec = 0;
            } else if (gold.allMet) {
              achievedMedal = 'gold';
              sustainedHoldSec = 0;
            }
          } else if (achievedMedal === 'silver' && gold.allMet) {
            achievedMedal = 'gold';
            sustainedHoldSec = 0;
          }
        }
      } else {
        sustainedHoldSec = 0;
      }
    }

    return {
      ...prevStatus,
      achievedMedal,
      monthsElapsed: safeMonths,
      monthsRemaining,
      sustainedHoldSec,
      bronzeProgress: bronze.progress,
      silverProgress: silver.progress,
      goldProgress: gold.progress,
    };
  }

  // Active challenge: check failure conditions first
  if (finance.bankruptcyStreakMonths >= 1) {
    return {
      challengeId: challengeDef.id,
      state: 'failed',
      achievedMedal: 'none',
      failReason:
        'Bankrupt: cash stayed below -$2,000 at maximum bank loan for 1 month.',
      monthsElapsed: safeMonths,
      monthsRemaining,
      sustainedHoldSec: 0,
      sustainedRequiredSec: challengeDef.sustainedSecondsRequired,
      bronzeProgress: bronze.progress,
      silverProgress: silver.progress,
      goldProgress: gold.progress,
    };
  }

  if (safeMonths >= challengeDef.timeLimitMonths) {
    return {
      challengeId: challengeDef.id,
      state: 'failed',
      achievedMedal: 'none',
      failReason: `Time limit expired (${challengeDef.timeLimitMonths} months) before meeting Bronze goals.`,
      monthsElapsed: safeMonths,
      monthsRemaining: 0,
      sustainedHoldSec: 0,
      sustainedRequiredSec: challengeDef.sustainedSecondsRequired,
      bronzeProgress: bronze.progress,
      silverProgress: silver.progress,
      goldProgress: gold.progress,
    };
  }

  // Sustained hold check (anti-spike guard)
  const safeDt = Math.max(0, Number.isFinite(simDt) ? simDt : 0);
  const sustainedHoldSec = bronze.allMet
    ? prevStatus.sustainedHoldSec + safeDt
    : 0;

  if (
    bronze.allMet &&
    sustainedHoldSec >= challengeDef.sustainedSecondsRequired
  ) {
    const achievedMedal: ChallengeMedal = gold.allMet
      ? 'gold'
      : silver.allMet
        ? 'silver'
        : 'bronze';
    return {
      challengeId: challengeDef.id,
      state: 'won',
      achievedMedal,
      failReason: null,
      monthsElapsed: safeMonths,
      monthsRemaining,
      sustainedHoldSec: 0,
      sustainedRequiredSec: challengeDef.sustainedSecondsRequired,
      bronzeProgress: bronze.progress,
      silverProgress: silver.progress,
      goldProgress: gold.progress,
    };
  }

  return {
    challengeId: challengeDef.id,
    state: 'active',
    achievedMedal: 'none',
    failReason: null,
    monthsElapsed: safeMonths,
    monthsRemaining,
    sustainedHoldSec,
    sustainedRequiredSec: challengeDef.sustainedSecondsRequired,
    bronzeProgress: bronze.progress,
    silverProgress: silver.progress,
    goldProgress: gold.progress,
  };
}
