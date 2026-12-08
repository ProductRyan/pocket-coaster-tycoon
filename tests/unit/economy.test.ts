import { describe, expect, it } from 'vitest';
import {
  FORTNIGHT_SECONDS,
  LOAN_STEP_CENTS,
  MONTH_SECONDS,
  TICKET_MAX_CENTS,
  TICKET_MIN_CENTS,
  WEEK_SECONDS,
  calculateCoasterRefundCents,
  calculateHourlyInterestCents,
  calculatePieceBuildCostCents,
  calculatePieceRefundCents,
  calculateRefurbishCostCents,
  calculateRideUpkeepCents,
  calculateRideValueCents,
  calculateWeeklyInterestCents,
  clampTicketPriceCents,
  createGuestPool,
  createInitialRideEconomy,
  evaluateGuestWillingness,
  formatCurrency,
  formatRctDate,
  fromDimes,
  getAgePenaltyMultiplier,
  getRctCalendar,
  getRideAgePhase,
  mulberry32,
  onTrainBoardAndDispatch,
  onTrainUnload,
  recomputeRideThroughputAndProfit,
  rollCustomerHistoryBucket,
  stepParkGuestsAndQueues,
  stepRideReliabilityAndBreakdowns,
  toDimes,
} from '@engine/economy';
import { getCoasterConfig } from '@engine/coasters';
import { computeBlockZones, createInitialTrains } from '@engine/physics';
import { createEmptyTelemetry } from '@engine/ratings';
import { buildPlacedPiece, validateCircuit } from '@engine/trackGraph';
import type {
  CoasterRuntime,
  FinanceLedger,
  ParkTerrain,
  PlacedTrackPiece,
  TrackCursor,
  TrackPieceType,
} from '@engine/types';

function makeFlatTerrain(mapSize = 32, z = 0): ParkTerrain {
  const terrainZ: number[][] = [];
  for (let x = 0; x < mapSize; x++) {
    terrainZ.push(new Array<number>(mapSize).fill(z));
  }
  return { mapSize, terrainZ };
}

function makeSimpleClosedCoaster(
  overrides?: Partial<CoasterRuntime>,
): CoasterRuntime {
  const terrain = makeFlatTerrain(32, 0);
  const specs: Array<{ type: TrackPieceType; chainLift?: boolean }> = [
    { type: 'station' },
    { type: 'station' },
    { type: 'station' },
    { type: 'station' },
    { type: 'flat_to_up1', chainLift: true },
    { type: 'up1', chainLift: true },
    { type: 'up1_to_flat', chainLift: true },
    { type: 'turn_small_r' },
    { type: 'flat_to_down1' },
    { type: 'down1' },
    { type: 'down1_to_flat' },
    { type: 'turn_small_r' },
    { type: 'block_brakes' },
    { type: 'straight' },
    { type: 'straight' },
    { type: 'straight' },
    { type: 'straight' },
    { type: 'straight' },
    { type: 'straight' },
    { type: 'turn_small_r' },
    { type: 'straight' },
    { type: 'straight' },
    { type: 'brakes' },
    { type: 'turn_small_r' },
  ];
  const pieces: PlacedTrackPiece[] = [];
  let cursor: TrackCursor = {
    x: 6,
    y: 6,
    z: 2,
    heading: 0,
    slope: 0,
    bank: 0,
  };
  let startS = 0;
  for (let i = 0; i < specs.length; i++) {
    const placed = buildPlacedPiece({
      id: `p_${i}`,
      index: i,
      coasterType: 'wooden',
      pieceType: specs[i].type,
      entryCursor: cursor,
      terrain,
      startS,
      chainLift: specs[i].chainLift,
    });
    pieces.push(placed);
    cursor = placed.exit;
    startS += placed.lengthM;
  }

  const cfg = getCoasterConfig('wooden');
  const circuit = validateCircuit(pieces);
  const blockZones = computeBlockZones(pieces, startS, circuit.isClosed);

  const coaster: CoasterRuntime = {
    id: 'c1',
    name: 'Pinewood Test',
    type: 'wooden',
    status: 'open',
    colors: { ...cfg.defaultColors },
    operatingConfig: {
      numTrains: 1,
      numCarsPerTrain: 5,
      mode: 'block_sectioned',
      liftSpeedMph: 5,
      useCableLift: false,
      loadRule: 'half',
      minWaitSec: 4,
      maxWaitSec: 16,
      ticketPriceCents: 200,
    },
    origin: pieces[0].entry,
    pieces,
    isCircuitClosed: circuit.isClosed,
    stationLengthTiles: circuit.stationLength,
    totalLengthM: startS,
    blockZones,
    trains: [],
    crashParticles: [],
    crashed: false,
    crashReason: null,
    stalled: false,
    ratings: {
      excitement: 7.0,
      intensity: 6.5,
      nausea: 4.0,
      excitementBand: 'High',
      intensityBand: 'High',
      nauseaBand: 'Medium',
      unmetRequirements: [],
      penalties: [],
      breakdown: {},
    },
    telemetry: createEmptyTelemetry(5),
    economy: createInitialRideEconomy(200),
    ...overrides,
  };
  coaster.trains = createInitialTrains(coaster);
  return coaster;
}

function makeFinance(overrides?: Partial<FinanceLedger>): FinanceLedger {
  return {
    infiniteMoney: false,
    cashCents: 1_000_000,
    loanCents: 1_000_000,
    maxLoanCents: 2_000_000,
    interestRatePct: 10,
    ticketRevenuePerHourCents: 0,
    runningCostPerHourCents: 0,
    loanInterestPerHourCents: 0,
    netProfitPerHourCents: 0,
    lifetimeTicketRevenueCents: 0,
    lifetimeUpkeepCents: 0,
    lifetimeInterestCents: 0,
    lifetimeProfitCents: 0,
    totalGuestsServed: 0,
    monthlyHistory: [],
    bankruptcyStreakMonths: 0,
    ...overrides,
  };
}

describe('economy.ts', () => {
  it('formats RCT calendar dates and currency accurately', () => {
    expect(WEEK_SECONDS).toBe(60);
    expect(FORTNIGHT_SECONDS).toBe(120);
    expect(MONTH_SECONDS).toBe(240);

    expect(formatRctDate(0, 0)).toBe('Mar 1, Y1');
    expect(formatRctDate(0, 8)).toBe('Mar 2, Y1');
    expect(formatRctDate(7, 239)).toBe('Oct 30, Y1');
    expect(formatRctDate(8, 0)).toBe('Mar 1, Y2');
    expect(getRctCalendar(0, 65).week).toBe(2);

    expect(toDimes(3750)).toBe(375);
    expect(fromDimes(375)).toBe(3750);
    expect(formatCurrency(1_000_000, true)).toBe('$10,000');
    expect(formatCurrency(-200_000, true)).toBe('-$2,000');
    expect(formatCurrency(750)).toBe('$7.50');
    expect(formatCurrency(-375)).toBe('-$3.75');
  });

  it('computes exact construction costs and 100% pre-open vs 70% post-open refunds', () => {
    const terrain = makeFlatTerrain(32, 0);
    const placed = buildPlacedPiece({
      id: 's0',
      index: 0,
      coasterType: 'wooden',
      pieceType: 'straight',
      entryCursor: { x: 4, y: 4, z: 2, heading: 0, slope: 0, bank: 0 },
      terrain,
      startS: 0,
    });
    const cost = calculatePieceBuildCostCents(
      'wooden',
      'straight',
      placed.voxels,
      terrain,
    );
    // Wooden straight = $37.50 (3750) + 1 support unit at z=2 ($3.50 = 350) = $41.00
    expect(cost).toBe(4100);
    expect(calculatePieceRefundCents(cost, false)).toBe(4100);
    expect(calculatePieceRefundCents(cost, true)).toBe(
      Math.floor((4100 * 45875) / 65536),
    );

    const coaster = makeSimpleClosedCoaster();
    const totalCost = coaster.pieces.reduce((s, p) => s + p.costCents, 0);
    coaster.economy.everBeenOpened = false;
    expect(calculateCoasterRefundCents(coaster)).toBe(totalCost);
    coaster.economy.everBeenOpened = true;
    expect(calculateCoasterRefundCents(coaster)).toBeLessThan(totalCost);
  });

  it('computes $0 upkeep when closed and OpenRCT2 5/8 * 16/hr upkeep when open/testing', () => {
    const coaster = makeSimpleClosedCoaster({ status: 'closed' });
    expect(calculateRideUpkeepCents(coaster)).toEqual({
      hourlyUpkeepCents: 0,
      fortnightChargeCents: 0,
    });

    coaster.status = 'open';
    const openUpkeep = calculateRideUpkeepCents(coaster);
    expect(openUpkeep.hourlyUpkeepCents).toBeGreaterThan(10_000);
    expect(openUpkeep.fortnightChargeCents).toBe(
      Math.round(openUpkeep.hourlyUpkeepCents * (FORTNIGHT_SECONDS / 3600)),
    );

    coaster.status = 'testing';
    expect(calculateRideUpkeepCents(coaster)).toEqual(openUpkeep);
  });

  it('computes exact OpenRCT2 weekly & hourly loan interest', () => {
    expect(LOAN_STEP_CENTS).toBe(100_000);
    // $10,000 loan at 10% -> ((100000 * 50) >> 14) * 10 = 305 * 10 = 3050 cents ($30.50/week)
    expect(calculateWeeklyInterestCents(1_000_000, 10)).toBe(3050);
    expect(calculateWeeklyInterestCents(0, 10)).toBe(0);
    expect(calculateHourlyInterestCents(1_000_000, 10)).toBe(
      3050 * (3600 / WEEK_SECONDS),
    );
  });

  it('matches exact OpenRCT2 Ride Value, 10-stage Age Table, Classic Revival at 200mo, and duplicate penalty', () => {
    const ratings = { excitement: 7.0, intensity: 6.5, nausea: 4.0 };
    // Verify Survey 3 reference numbers: age 0 -> $8.80, age 150 -> $0.40, age 200 -> $3.20, dup -> $6.60
    expect(calculateRideValueCents('wooden', ratings, 0, 1)).toBe(880);
    expect(calculateRideValueCents('wooden', ratings, 8, 1)).toBe(680);
    expect(calculateRideValueCents('wooden', ratings, 20, 1)).toBe(580);
    expect(calculateRideValueCents('wooden', ratings, 150, 1)).toBe(40);
    expect(calculateRideValueCents('wooden', ratings, 200, 1)).toBe(320);

    // Duplicate penalty (-25% applied once for 2+ open rides of same type)
    expect(calculateRideValueCents('wooden', ratings, 0, 2)).toBe(660);
    expect(calculateRideValueCents('wooden', ratings, 0, 4)).toBe(660);

    // Age decay disabled option freezes effective age at 0
    expect(
      calculateRideValueCents('wooden', ratings, 150, 1, {
        ageDecayDisabled: true,
      }),
    ).toBe(880);

    // Unrated coaster returns null
    expect(calculateRideValueCents('wooden', null, 0, 1)).toBeNull();

    // Age phases & refurbish cost
    expect(getRideAgePhase(2).phase).toBe('brand_new');
    expect(getRideAgePhase(150).phase).toBe('stale');
    expect(getRideAgePhase(200).phase).toBe('classic_revival');
    expect(calculateRefurbishCostCents(1_000_000)).toBe(300_000);
  });

  it('clamps ticket prices and enforces OpenRCT2 guest willingness & intensity/nausea/price rules', () => {
    expect(clampTicketPriceCents(-100)).toBe(TICKET_MIN_CENTS);
    expect(clampTicketPriceCents(9999)).toBe(TICKET_MAX_CENTS);
    expect(clampTicketPriceCents(550)).toBe(550);

    const pool = createGuestPool(42, 50, 'normal');
    expect(pool).toHaveLength(50);

    const coaster = makeSimpleClosedCoaster();
    coaster.economy.rideValueCents = 800; // $8.00 -> max willing $16.00, good value <= $4.00
    const chillGuest = {
      ...pool[0],
      preferredIntensityMin: 2,
      preferredIntensityMax: 8,
      nauseaTolerance: 'high' as const,
      happiness: 128,
      cashInPocketCents: 5000,
    };

    // Fair value ($8.00) -> accepted
    coaster.economy.ticketPriceCents = 800;
    expect(evaluateGuestWillingness(chillGuest, coaster, () => 0.5).accepted).toBe(
      true,
    );

    // Good value ($3.50 <= $4.00) -> accepted with good_value
    coaster.economy.ticketPriceCents = 350;
    const gv = evaluateGuestWillingness(chillGuest, coaster, () => 0.5);
    expect(gv.accepted).toBe(true);
    expect(gv.thoughtType).toBe('good_value');

    // Too expensive ($17.00 > $16.00) -> rejected with bad_value
    coaster.economy.ticketPriceCents = 1700;
    const bv = evaluateGuestWillingness(chillGuest, coaster, () => 0.5);
    expect(bv.accepted).toBe(false);
    expect(bv.thoughtType).toBe('bad_value');

    // Extreme intensity cliff (> 10.00 + happiness/100) -> rejected too_intense
    coaster.economy.ticketPriceCents = 500;
    coaster.ratings!.intensity = 12.0;
    const ti = evaluateGuestWillingness(chillGuest, coaster, () => 0.5);
    expect(ti.accepted).toBe(false);
    expect(ti.thoughtType).toBe('too_intense');

    // Unrated ride -> 90% ignore
    coaster.ratings = null;
    coaster.economy.rideValueCents = null;
    expect(
      evaluateGuestWillingness(chillGuest, coaster, () => 0.5).accepted,
    ).toBe(false);
    expect(
      evaluateGuestWillingness(chillGuest, coaster, () => 0.05).accepted,
    ).toBe(true);
  });

  it('handles queue 88s complaint, 108s abandonment, boarding throughput warmup & 5-min window', () => {
    const coaster = makeSimpleClosedCoaster();
    coaster.economy.rideValueCents = 800;
    coaster.economy.goodValuePriceCents = 400;
    coaster.economy.maxWillingPriceCents = 1600;
    coaster.economy.ticketPriceCents = 500;

    const guests = createGuestPool(10, 40, 'normal');
    // Put guest[0] in queue
    guests[0].state = 'queuing';
    guests[0].targetCoasterId = coaster.id;
    guests[0].queueWaitSec = 0;
    coaster.economy.queueGuestIds.push(guests[0].id);

    const rng = mulberry32(10);
    // Advance 90s -> triggers queuing_ages thought
    stepParkGuestsAndQueues(guests, [coaster], 'normal', 40, 90, 90, rng);
    expect(
      coaster.economy.thoughts.some((t) => t.type === 'queuing_ages'),
    ).toBe(true);
    expect(guests[0].state).toBe('queuing');

    // Advance 20s more (110s total >= 108s) -> guest[0] abandons queue
    stepParkGuestsAndQueues(guests, [coaster], 'normal', 40, 20, 110, rng);
    expect(guests[0].state).toBe('wandering');
    expect(coaster.economy.queueGuestIds).not.toContain(guests[0].id);

    // Boarding & dispatch throughput
    const finance = makeFinance();
    coaster.economy.queueGuestIds = guests.slice(0, 15).map((g) => g.id);
    coaster.economy.elapsedOpenSec = 45;
    const dispatchRes = onTrainBoardAndDispatch(
      coaster,
      20,
      guests,
      finance,
      115,
    );
    expect(dispatchRes.boarded).toBe(15);
    expect(dispatchRes.revenueCents).toBe(15 * 500);
    expect(coaster.economy.throughputPerHour).toBe(
      Math.round(15 * (3600 / 45)),
    );

    // Unload releases riders back to wandering
    onTrainUnload(coaster, 15, guests, 140, rng);
    expect(guests[0].state).toBe('wandering');

    // At >= 300s, throughput uses exact sum * 12
    coaster.economy.elapsedOpenSec = 300;
    recomputeRideThroughputAndProfit(coaster);
    expect(coaster.economy.throughputPerHour).toBe(15 * 12);

    // Rolling 10 buckets clears after 10 shifts
    for (let b = 0; b < 10; b++) {
      rollCustomerHistoryBucket(coaster);
    }
    expect(coaster.economy.throughputPerHour).toBe(0);
  });

  it('decays reliability faster with age and never triggers brakes_failure in block_sectioned mode', () => {
    expect(getAgePenaltyMultiplier(0)).toBe(1.0);
    expect(getAgePenaltyMultiplier(10)).toBe(3.0);

    const coaster = makeSimpleClosedCoaster();
    coaster.operatingConfig.mode = 'block_sectioned';
    coaster.economy.reliabilityPct = 25;

    let observedBrakesFailure = false;
    const rng = mulberry32(999);
    for (let i = 0; i < 500; i++) {
      const b = stepRideReliabilityAndBreakdowns(coaster, 1.0, false, rng);
      if (b === 'brakes_failure') observedBrakesFailure = true;
      if (b) {
        coaster.economy.breakdown = 'none';
      }
    }
    expect(observedBrakesFailure).toBe(false);
  });

  it('defensively clamps createGuestPool count to [0, 5000] for extreme or non-finite values', () => {
    const huge = createGuestPool(1337, 1e9, 'normal');
    expect(huge.length).toBe(5000);

    const overflow = createGuestPool(1337, 1e308, 'normal');
    expect(overflow.length).toBe(5000);

    expect(createGuestPool(1337, Number.POSITIVE_INFINITY)).toHaveLength(0);
    expect(createGuestPool(1337, Number.NaN)).toHaveLength(0);
    expect(createGuestPool(1337, -100)).toHaveLength(0);
  });
});
