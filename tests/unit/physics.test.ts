import { describe, expect, it } from 'vitest';
import { WORLD_SCALE, getCoasterConfig } from '@engine/coasters';
import {
  BLOCK_BRAKE_RELEASE_SPEED_MS,
  COLLISION_CRASH_SPEED_MS,
  PHYSICS_FIXED_DT,
  computeBlockZones,
  createInitialTrains,
  findPieceIndexAtS,
  getMaxSafeTrains,
  resetCoasterPhysics,
  resolveEffectiveBlockZones,
  sampleTrackAtS,
  stepCoasterPhysics,
  type PhysicsStepEvents,
} from '@engine/physics';
import { createEmptyTelemetry } from '@engine/ratings';
import { buildPlacedPiece, validateCircuit } from '@engine/trackGraph';
import type {
  CoasterRuntime,
  CoasterTypeId,
  OperatingMode,
  ParkTerrain,
  PlacedTrackPiece,
  RideEconomyState,
  RideStatus,
  TrackCursor,
  TrackPieceType,
} from '@engine/types';

function createFlatTerrain(mapSize = 48, z = 0): ParkTerrain {
  const terrainZ: number[][] = [];
  for (let x = 0; x < mapSize; x++) {
    terrainZ.push(new Array<number>(mapSize).fill(z));
  }
  return { mapSize, terrainZ };
}

function createDummyEconomy(): RideEconomyState {
  return {
    ticketPriceCents: 200,
    rideValueCents: null,
    maxWillingPriceCents: null,
    goodValuePriceCents: null,
    ageMonths: 0,
    agePhase: 'brand_new',
    ageMultiplierLabel: '+$3.00',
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
    maxQueueCapacity: 80,
    averageSatisfactionPct: 100,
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

function buildTrack(
  coasterType: CoasterTypeId,
  origin: TrackCursor,
  specs: Array<{ type: TrackPieceType; chainLift?: boolean; brakeSpeedMph?: number }>,
  terrain: ParkTerrain,
): PlacedTrackPiece[] {
  const pieces: PlacedTrackPiece[] = [];
  let cursor = { ...origin };
  let startS = 0;
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const placed = buildPlacedPiece({
      id: `p_${i}`,
      index: i,
      coasterType,
      pieceType: s.type,
      entryCursor: cursor,
      terrain,
      startS,
      chainLift: s.chainLift,
      brakeSpeedMph: s.brakeSpeedMph,
    });
    pieces.push(placed);
    cursor = placed.exit;
    startS += placed.lengthM;
  }
  return pieces;
}

function makeCoaster(
  coasterType: CoasterTypeId,
  pieces: PlacedTrackPiece[],
  opts: {
    status?: RideStatus;
    mode?: OperatingMode;
    numTrains?: number;
    numCarsPerTrain?: number;
    liftSpeedMph?: number;
    useCableLift?: boolean;
  } = {},
): CoasterRuntime {
  const cfg = getCoasterConfig(coasterType);
  const circuit = validateCircuit(pieces);
  const totalLengthM = pieces.reduce((acc, p) => acc + p.lengthM, 0);
  const blockZones = computeBlockZones(pieces, totalLengthM, circuit.isClosed);

  const coaster: CoasterRuntime = {
    id: 'test_coaster',
    name: 'Test Coaster',
    type: coasterType,
    status: opts.status ?? 'testing',
    colors: { ...cfg.defaultColors },
    operatingConfig: {
      numTrains: opts.numTrains ?? 1,
      numCarsPerTrain: opts.numCarsPerTrain ?? cfg.defaultCarsPerTrain,
      mode: opts.mode ?? 'continuous',
      liftSpeedMph: opts.liftSpeedMph ?? cfg.liftSpeedDefaultMph,
      useCableLift: opts.useCableLift ?? false,
      loadRule: 'any',
      minWaitSec: 1,
      maxWaitSec: 5,
      ticketPriceCents: 200,
    },
    origin: pieces[0].entry,
    pieces,
    isCircuitClosed: circuit.isClosed,
    stationLengthTiles: circuit.stationLength,
    totalLengthM,
    blockZones,
    trains: [],
    crashParticles: [],
    crashed: false,
    crashReason: null,
    stalled: false,
    ratings: null,
    telemetry: createEmptyTelemetry(opts.numCarsPerTrain ?? cfg.defaultCarsPerTrain),
    economy: createDummyEconomy(),
  };

  coaster.trains = createInitialTrains(coaster);
  return coaster;
}

/**
 * Helper to build a clean closed circuit with a lift hill, drop, turns, and optional block brake.
 */
function buildClosedDropCircuit(
  coasterType: CoasterTypeId,
  terrain: ParkTerrain,
  opts: { liftUp1Count?: number; includeBlockBrake?: boolean; includeTrimBrakeMph?: number } = {},
): PlacedTrackPiece[] {
  const upCount = opts.liftUp1Count ?? 4;
  const specs: Array<{ type: TrackPieceType; chainLift?: boolean; brakeSpeedMph?: number }> = [
    { type: 'station' },
    { type: 'station' },
    { type: 'station' },
    { type: 'station' },
    { type: 'flat_to_up1', chainLift: true },
    ...Array.from({ length: upCount }, () => ({ type: 'up1' as TrackPieceType, chainLift: true })),
    { type: 'up1_to_flat', chainLift: true },
    { type: 'flat_to_down1' },
    ...Array.from({ length: upCount }, () => ({ type: 'down1' as TrackPieceType })),
    { type: 'down1_to_flat' },
    { type: 'flat_to_bank_r' },
    { type: 'turn_med_bank_r' },
    { type: 'turn_med_bank_r' },
    { type: 'bank_r_to_flat' },
    ...Array.from({ length: 2 * upCount + 6 }, () => ({ type: 'straight' as TrackPieceType })),
    ...(opts.includeTrimBrakeMph !== undefined
      ? [{ type: 'brakes' as TrackPieceType, brakeSpeedMph: opts.includeTrimBrakeMph }]
      : [{ type: 'straight' as TrackPieceType }]),
    ...(opts.includeBlockBrake
      ? [{ type: 'block_brakes' as TrackPieceType, brakeSpeedMph: 15 }]
      : [{ type: 'straight' as TrackPieceType }]),
    { type: 'turn_med_r' },
    { type: 'turn_med_r' },
  ];

  // Adjust straight return count automatically if needed so circuit closes identically
  const pieces = buildTrack(
    coasterType,
    { x: 6, y: 8, z: 2, heading: 0, slope: 0, bank: 0 },
    specs,
    terrain,
  );
  // Verify circuit closes cleanly
  const check = validateCircuit(pieces);
  if (!check.isClosed) {
    throw new Error(`Helper circuit did not close: ${check.errors.join(', ')}`);
  }
  return pieces;
}

function runSteps(
  coaster: CoasterRuntime,
  terrain: ParkTerrain,
  seconds: number,
  options?: { queueLength?: number; onDispatch?: (trainId: number, cap: number) => number },
): PhysicsStepEvents {
  const aggregate: PhysicsStepEvents = {
    dispatchedTrains: [],
    unloadedTrains: [],
    completedLaps: [],
    crashes: [],
    stalls: [],
    audioCues: [],
  };
  const steps = Math.round(seconds / PHYSICS_FIXED_DT);
  for (let i = 0; i < steps; i++) {
    const ev = stepCoasterPhysics(coaster, terrain, PHYSICS_FIXED_DT, options);
    aggregate.dispatchedTrains.push(...ev.dispatchedTrains);
    aggregate.unloadedTrains.push(...ev.unloadedTrains);
    aggregate.completedLaps.push(...ev.completedLaps);
    aggregate.crashes.push(...ev.crashes);
    aggregate.stalls.push(...ev.stalls);
    aggregate.audioCues.push(...ev.audioCues);
  }
  return aggregate;
}

describe('1. Fixed-Timestep Integrator, Arc-Length Sampling & Full Lap Completion (PHYS-01, PHYS-02)', () => {
  const terrain = createFlatTerrain(48, 0);

  it('samples track deterministically in O(log P) with wrapping on closed circuits', () => {
    const pieces = buildClosedDropCircuit('steel_looping', terrain);
    const totalLengthM = pieces.reduce((a, p) => a + p.lengthM, 0);

    expect(findPieceIndexAtS(pieces, totalLengthM, 0, true)).toBe(0);
    expect(findPieceIndexAtS(pieces, totalLengthM, totalLengthM + 0.1, true)).toBe(0);
    expect(findPieceIndexAtS(pieces, totalLengthM, -0.1, true)).toBe(pieces.length - 1);

    const sStart = sampleTrackAtS(pieces, totalLengthM, 0, true);
    const sWrapped = sampleTrackAtS(pieces, totalLengthM, totalLengthM, true);
    expect(sWrapped.x).toBeCloseTo(sStart.x, 6);
    expect(sWrapped.y).toBeCloseTo(sStart.y, 6);
    expect(sWrapped.z).toBeCloseTo(sStart.z, 6);
  });

  it('completes a full deterministic lap, populates telemetry & ratings, and is bit-identical on rerun', () => {
    const pieces = buildClosedDropCircuit('steel_looping', terrain, { liftUp1Count: 5 });
    const coasterA = makeCoaster('steel_looping', pieces, { status: 'testing' });
    const coasterB = makeCoaster('steel_looping', pieces, { status: 'testing' });

    const evA = runSteps(coasterA, terrain, 45);
    const evB = runSteps(coasterB, terrain, 45);

    expect(evA.crashes).toHaveLength(0);
    expect(evA.stalls).toHaveLength(0);
    expect(evA.completedLaps.length).toBeGreaterThanOrEqual(1);
    expect(coasterA.telemetry.hasCompletedLap).toBe(true);
    expect(coasterA.telemetry.numDrops).toBeGreaterThanOrEqual(1);
    expect(coasterA.telemetry.highestDropWz).toBeGreaterThanOrEqual(10);
    expect(coasterA.ratings).not.toBeNull();
    expect(coasterA.ratings!.excitement).toBeGreaterThan(0);

    // Determinism check
    expect(evA.completedLaps[0].telemetry.maxSpeedMs).toBe(evB.completedLaps[0].telemetry.maxSpeedMs);
    expect(evA.completedLaps[0].ratings.excitement).toBe(evB.completedLaps[0].ratings.excitement);
  });
});

describe('2. Chain Lift, Cable Lift, Trim Brakes & Station Cycle (PHYS-03, PHYS-04)', () => {
  const terrain = createFlatTerrain(48, 0);

  it('engages chain lift with anti-rollback, emits chain ticks, and runs faster with Hyper/Giga cable lift', () => {
    const pieces = buildClosedDropCircuit('hyper_giga', terrain, { liftUp1Count: 5 });

    const chainCoaster = makeCoaster('hyper_giga', pieces, {
      status: 'testing',
      liftSpeedMph: 6,
      useCableLift: false,
    });
    const cableCoaster = makeCoaster('hyper_giga', pieces, {
      status: 'testing',
      liftSpeedMph: 16,
      useCableLift: true,
    });

    const evChain = runSteps(chainCoaster, terrain, 6);
    runSteps(cableCoaster, terrain, 6);

    expect(evChain.audioCues.some((c) => c.type === 'chain_tick')).toBe(true);
    // Cable lift climbs much faster -> further along track after 6 seconds
    expect(cableCoaster.trains[0].headS).toBeGreaterThan(chainCoaster.trains[0].headS + 10);
  });

  it('decelerates train on trim brakes and boards/unloads riders in open mode', () => {
    const pieces = buildClosedDropCircuit('steel_looping', terrain, {
      liftUp1Count: 5,
      includeTrimBrakeMph: 10,
    });
    const coaster = makeCoaster('steel_looping', pieces, {
      status: 'open',
      numCarsPerTrain: 4,
    });

    let queue = 30;
    const ev = runSteps(coaster, terrain, 55, {
      queueLength: queue,
      onDispatch: (_id, cap) => {
        const boarded = Math.min(queue, cap);
        queue -= boarded;
        return boarded;
      },
    });

    expect(ev.dispatchedTrains.length).toBeGreaterThanOrEqual(1);
    expect(ev.dispatchedTrains[0].ridersBoarded).toBe(16); // 4 cars * 4 seats
    expect(ev.audioCues.some((c) => c.type === 'brake_hiss')).toBe(true);
    expect(ev.unloadedTrains.length).toBeGreaterThanOrEqual(1);
    expect(ev.unloadedTrains[0].ridersUnloaded).toBe(16);
  });
});

describe('3. Multi-Train Block Section State Machine (PHYS-05)', () => {
  const terrain = createFlatTerrain(48, 0);

  it('enforces maxTrains <= blockZones - 1 and holds/releases trains cleanly without collisions', () => {
    const pieces = buildClosedDropCircuit('steel_looping', terrain, {
      liftUp1Count: 5,
      includeBlockBrake: true,
    });
    const totalLengthM = pieces.reduce((a, p) => a + p.lengthM, 0);
    const zones = computeBlockZones(pieces, totalLengthM, true);
    expect(zones.length).toBe(3); // station, lift_crest, block_brake

    expect(getMaxSafeTrains('steel_looping', zones, 'block_sectioned', 4)).toBe(2);

    const coaster = makeCoaster('steel_looping', pieces, {
      status: 'testing',
      mode: 'block_sectioned',
      numTrains: 2,
      numCarsPerTrain: 3,
    });
    expect(coaster.trains).toHaveLength(2);
    expect(coaster.trains[1].status).toBe('blocked_hold');

    const ev = runSteps(coaster, terrain, 60);
    expect(ev.crashes).toHaveLength(0);
    expect(ev.stalls).toHaveLength(0);
    expect(ev.completedLaps.length).toBeGreaterThanOrEqual(1);

    // Verify block brake release constant matches OpenRCT2 4.0 mph
    expect(BLOCK_BRAKE_RELEASE_SPEED_MS).toBeCloseTo(4.0 * WORLD_SCALE.MPH_TO_MS, 5);
  });
});

describe('4. 3-Axis G-Forces, Banking Lateral-G Mitigation & Airtime (PHYS-06)', () => {
  const terrain = createFlatTerrain(48, 0);

  it('reduces lateral G significantly on banked turns vs identical unbanked turns at speed', () => {
    const buildTurnTest = (banked: boolean): CoasterRuntime => {
      const specs: Array<{ type: TrackPieceType }> = [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        ...(banked
          ? [
              { type: 'flat_to_bank_r' as TrackPieceType },
              { type: 'turn_med_bank_r' as TrackPieceType },
              { type: 'bank_r_to_flat' as TrackPieceType },
            ]
          : [
              { type: 'straight' as TrackPieceType },
              { type: 'turn_med_r' as TrackPieceType },
              { type: 'straight' as TrackPieceType },
            ]),
      ];
      const pieces = buildTrack(
        'steel_looping',
        { x: 10, y: 10, z: 4, heading: 0, slope: 0, bank: 0 },
        specs,
        terrain,
      );
      const c = makeCoaster('steel_looping', pieces, { status: 'testing', numCarsPerTrain: 2 });
      // Place train entering the turn at 9 m/s (~20 mph, design speed sqrt(9.81 * 7.5) ≈ 8.58 m/s)
      c.trains[0].status = 'travelling';
      c.trains[0].headS = pieces[4].startS + 1.0;
      c.trains[0].speedMs = 9.0;
      return c;
    };

    const unbanked = buildTurnTest(false);
    const banked = buildTurnTest(true);

    let maxLatUnbanked = 0;
    let maxLatBanked = 0;
    for (let i = 0; i < 40; i++) {
      stepCoasterPhysics(unbanked, terrain, PHYSICS_FIXED_DT);
      stepCoasterPhysics(banked, terrain, PHYSICS_FIXED_DT);
      maxLatUnbanked = Math.max(maxLatUnbanked, Math.abs(unbanked.trains[0].latG));
      maxLatBanked = Math.max(maxLatBanked, Math.abs(banked.trains[0].latG));
    }

    expect(maxLatUnbanked).toBeGreaterThan(0.8);
    expect(maxLatBanked).toBeLessThan(0.35);
    expect(maxLatBanked).toBeLessThan(maxLatUnbanked * 0.4);
  });

  it('records negative vertical G and accumulates airtime over fast crests', () => {
    const pieces = buildTrack(
      'hyper_giga',
      { x: 6, y: 10, z: 8, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'straight' },
        { type: 'flat_to_down1' },
        { type: 'down1' },
        { type: 'down1_to_flat' },
        { type: 'straight' },
        { type: 'straight' },
      ],
      terrain,
    );
    const coaster = makeCoaster('hyper_giga', pieces, { status: 'testing', numCarsPerTrain: 4 });
    coaster.trains[0].status = 'travelling';
    coaster.trains[0].headS = pieces[3].startS + 1.0;
    coaster.trains[0].speedMs = 11.0; // fast over flat_to_down1 crest

    let minVertG = 1.0;
    for (let i = 0; i < 45; i++) {
      stepCoasterPhysics(coaster, terrain, PHYSICS_FIXED_DT);
      minVertG = Math.min(minVertG, coaster.trains[0].vertG);
    }
    expect(minVertG).toBeLessThan(0.0);
  });
});

describe('5. All 4 Authentic RCT Failure & Crash Modes (PHYS-07..10)', () => {
  const terrain = createFlatTerrain(48, 0);

  it('triggers Stall / Valleying when a train loses momentum in a valley (PHYS-07)', () => {
    const pieces = buildTrack(
      'wooden',
      { x: 6, y: 10, z: 6, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'straight' },
        { type: 'straight' },
        { type: 'flat_to_down1' },
        { type: 'down1_to_flat' },
        { type: 'flat_to_up1' },
        { type: 'up1' },
        { type: 'up1' },
        { type: 'up1_to_flat' },
      ],
      terrain,
    );
    const coaster = makeCoaster('wooden', pieces, { status: 'testing', numCarsPerTrain: 2 });
    const ev = runSteps(coaster, terrain, 25);

    expect(coaster.stalled).toBe(true);
    expect(coaster.trains[0].status).toBe('stalled');
    expect(ev.stalls.length).toBeGreaterThanOrEqual(1);
  });

  it('triggers Station Brakes Failure rear-end collision (> 14 mph) and allows gentle bumps (<= 14 mph) (PHYS-08)', () => {
    const pieces = buildClosedDropCircuit('wooden', terrain, { liftUp1Count: 4 });

    // 1. High-speed collision (> 14 mph) during brakes_failure
    const crashCoaster = makeCoaster('wooden', pieces, {
      status: 'open',
      mode: 'continuous',
      numTrains: 2,
      numCarsPerTrain: 2,
    });
    crashCoaster.economy.breakdown = 'brakes_failure';
    // Train 0 parked in station, Train 1 hurtling right behind it at 12 m/s (~26.8 mph > 14 mph)
    crashCoaster.trains[0].status = 'loading';
    crashCoaster.trains[0].headS = 10.0;
    crashCoaster.trains[0].speedMs = 0;
    crashCoaster.trains[0].riders = 8;

    crashCoaster.trains[1].status = 'travelling';
    crashCoaster.trains[1].headS = 5.5;
    crashCoaster.trains[1].speedMs = 12.0;
    crashCoaster.trains[1].riders = 8;

    const crashEv = runSteps(crashCoaster, terrain, 1.0);
    expect(crashCoaster.crashed).toBe(true);
    expect(crashCoaster.status).toBe('closed');
    expect(crashCoaster.crashReason).toMatch(/Rear-end collision/i);
    expect(crashEv.crashes).toHaveLength(1);
    expect(crashEv.crashes[0].kind).toBe('rear_end_collision');
    expect(crashEv.crashes[0].ridersAboard).toBe(16);
    expect(crashCoaster.crashParticles.length).toBeGreaterThan(0);

    // 2. Slow bump (<= 14 mph) transfers momentum without crashing
    const bumpCoaster = makeCoaster('wooden', pieces, {
      status: 'open',
      mode: 'continuous',
      numTrains: 2,
      numCarsPerTrain: 2,
    });
    bumpCoaster.trains[0].status = 'loading';
    bumpCoaster.trains[0].headS = 10.0;
    bumpCoaster.trains[0].speedMs = 0;

    bumpCoaster.trains[1].status = 'travelling';
    bumpCoaster.trains[1].headS = 6.5;
    bumpCoaster.trains[1].speedMs = COLLISION_CRASH_SPEED_MS - 1.5; // well under 14 mph

    const bumpEv = runSteps(bumpCoaster, terrain, 0.6);
    expect(bumpCoaster.crashed).toBe(false);
    expect(bumpEv.crashes).toHaveLength(0);
  });

  it('derails on excessive lateral G in a high-speed unbanked small turn and impacts terrain (PHYS-09)', () => {
    const pieces = buildTrack(
      'wooden',
      { x: 10, y: 10, z: 6, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'turn_small_r' },
        { type: 'turn_small_r' },
      ],
      terrain,
    );
    const coaster = makeCoaster('wooden', pieces, { status: 'testing', numCarsPerTrain: 3 });
    // 22 m/s into unbanked R=4.5m small turn -> rawLatG = 22^2 / (9.81 * 4.5) ≈ 10.96g >> 4.0g + 1.5g!
    coaster.trains[0].status = 'travelling';
    coaster.trains[0].headS = pieces[3].startS + 0.5;
    coaster.trains[0].speedMs = 22.0;

    const ev = runSteps(coaster, terrain, 3.0);
    expect(coaster.crashed).toBe(true);
    expect(coaster.status).toBe('closed');
    expect(ev.crashes).toHaveLength(1);
    expect(ev.crashes[0].kind).toBe('lateral_derailment');
    expect(coaster.trains[0].status).toBe('crashed');
    expect(coaster.crashParticles.length).toBeGreaterThan(0);

    // resetCoasterPhysics cleanly clears crash state
    resetCoasterPhysics(coaster);
    expect(coaster.crashed).toBe(false);
    expect(coaster.crashReason).toBeNull();
    expect(coaster.crashParticles).toHaveLength(0);
  });

  it('launches cars ballistically off an incomplete open track into a ground crash (PHYS-10)', () => {
    const pieces = buildTrack(
      'steel_looping',
      { x: 6, y: 10, z: 8, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'straight' },
      ],
      terrain,
    );
    const coaster = makeCoaster('steel_looping', pieces, { status: 'testing', numCarsPerTrain: 3 });
    expect(coaster.isCircuitClosed).toBe(false);

    // Give train forward speed toward open end
    coaster.trains[0].status = 'travelling';
    coaster.trains[0].headS = pieces[3].startS;
    coaster.trains[0].speedMs = 12.0;

    // Step slightly so lead car enters ballistic flight before hitting ground
    runSteps(coaster, terrain, 0.35);
    expect(coaster.trains[0].status).toBe('flying_off');

    // Finish ballistic flight until all cars hit terrain
    const ev = runSteps(coaster, terrain, 3.0);
    expect(coaster.crashed).toBe(true);
    expect(coaster.status).toBe('closed');
    expect(ev.crashes).toHaveLength(1);
    expect(ev.crashes[0].kind).toBe('incomplete_track_flyoff');
    expect(coaster.trains[0].status).toBe('crashed');
    expect(coaster.trains[0].cars.every((c) => c.crashed === true)).toBe(true);
  });
});

describe('6. Adversarial Regression Guards (Short-Station Block Deadlock, NaN/Inf Sampling, Open-Track Creep)', () => {
  const terrain = createFlatTerrain(48, 0);

  it('runs 2-train block_sectioned cleanly without deadlock or crash on a 3-tile station with terminal block_brakes and numCarsPerTrain=6', () => {
    const upCount = 4;
    const pieces = buildTrack(
      'steel_looping',
      { x: 6, y: 8, z: 2, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'flat_to_up1', chainLift: true },
        ...Array.from({ length: upCount }, () => ({ type: 'up1' as TrackPieceType, chainLift: true })),
        { type: 'up1_to_flat', chainLift: true },
        { type: 'flat_to_down1' },
        ...Array.from({ length: upCount }, () => ({ type: 'down1' as TrackPieceType })),
        { type: 'down1_to_flat' },
        { type: 'flat_to_bank_r' },
        { type: 'turn_med_bank_r' },
        { type: 'turn_med_bank_r' },
        { type: 'bank_r_to_flat' },
        ...Array.from({ length: 2 * upCount + 8 }, () => ({ type: 'straight' as TrackPieceType })),
        { type: 'turn_med_r' },
        { type: 'turn_med_r' },
        { type: 'block_brakes', brakeSpeedMph: 15 },
      ],
      terrain,
    );
    const check = validateCircuit(pieces);
    expect(check.isClosed).toBe(true);
    expect(check.errors).toHaveLength(0);

    const coaster = makeCoaster('steel_looping', pieces, {
      status: 'testing',
      mode: 'block_sectioned',
      numTrains: 2,
      numCarsPerTrain: 6,
    });
    expect(coaster.trains).toHaveLength(2);
    expect(coaster.blockZones.length).toBe(3);

    const ev = runSteps(coaster, terrain, 120);
    expect(ev.crashes).toHaveLength(0);
    expect(ev.stalls).toHaveLength(0);
    expect(coaster.crashed).toBe(false);
    expect(coaster.stalled).toBe(false);
    expect(ev.completedLaps.length).toBeGreaterThanOrEqual(4);
  });

  it('guards findPieceIndexAtS and sampleTrackAtS against NaN and +/-Infinity on closed and open tracks', () => {
    const pieces = buildClosedDropCircuit('steel_looping', terrain);
    const totalLengthM = pieces.reduce((a, p) => a + p.lengthM, 0);

    for (const isClosed of [true, false]) {
      for (const badS of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const idx = findPieceIndexAtS(pieces, totalLengthM, badS, isClosed);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(pieces.length);

        const sample = sampleTrackAtS(pieces, totalLengthM, badS, isClosed);
        for (const val of Object.values(sample)) {
          expect(Number.isFinite(val)).toBe(true);
        }
      }
    }

    // Open track +Infinity clamps to end of track; -Infinity/NaN clamp to start
    expect(findPieceIndexAtS(pieces, totalLengthM, Number.POSITIVE_INFINITY, false)).toBe(
      pieces.length - 1,
    );
    expect(findPieceIndexAtS(pieces, totalLengthM, Number.NEGATIVE_INFINITY, false)).toBe(0);
    expect(findPieceIndexAtS(pieces, totalLengthM, Number.NaN, false)).toBe(0);
  });

  it('clamps headS at totalLengthM on open track when creeping slowly (<= 0.5 m/s)', () => {
    const pieces = buildTrack(
      'steel_looping',
      { x: 6, y: 10, z: 4, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'straight' },
      ],
      terrain,
    );
    const coaster = makeCoaster('steel_looping', pieces, { status: 'testing', numCarsPerTrain: 2 });
    coaster.trains[0].status = 'travelling';
    coaster.trains[0].headS = coaster.totalLengthM - 0.1;
    coaster.trains[0].speedMs = 0.4;

    runSteps(coaster, terrain, 2.0);
    expect(coaster.trains[0].headS).toBeLessThanOrEqual(coaster.totalLengthM);
    expect(coaster.crashed).toBe(false);
  });

  it('prevents 2-train 3-zone circular deadlock on corkscrew with 6.0m post-lift block_brake zone (BUG 1 Repro A)', () => {
    const pieces = buildTrack(
      'corkscrew',
      { x: 8, y: 8, z: 2, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'flat_to_up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1_to_flat', chainLift: true },
        { type: 'straight' },
        { type: 'block_brakes', brakeSpeedMph: 15 },
        { type: 'turn_med_r' },
        { type: 'flat_to_down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1_to_flat' },
        { type: 'turn_med_r' },
        ...Array.from({ length: 13 }, () => ({ type: 'straight' as TrackPieceType })),
        { type: 'turn_med_r' },
        ...Array.from({ length: 6 }, () => ({ type: 'straight' as TrackPieceType })),
        { type: 'turn_med_r' },
      ],
      terrain,
    );

    const check = validateCircuit(pieces);
    expect(check.isClosed).toBe(true);
    expect(check.errors).toHaveLength(0);
    expect(check.blockZones).toHaveLength(3);
    expect(check.blockZones.map((z) => z.kind)).toEqual(['station', 'lift_crest', 'block_brake']);
    expect(check.blockZones[2].endS - check.blockZones[2].startS).toBeCloseTo(6.0, 5);

    const coaster = makeCoaster('corkscrew', pieces, {
      status: 'testing',
      mode: 'block_sectioned',
      numTrains: 2,
      numCarsPerTrain: 6,
    });
    expect(coaster.blockZones).toHaveLength(3);
    expect(
      getMaxSafeTrains(
        'corkscrew',
        coaster.blockZones,
        'block_sectioned',
        5,
        6,
        coaster.totalLengthM,
      ),
    ).toBe(1);
    expect(coaster.trains).toHaveLength(1);

    const ev = runSteps(coaster, terrain, 120);
    expect(ev.crashes).toHaveLength(0);
    expect(ev.stalls).toHaveLength(0);
    expect(coaster.crashed).toBe(false);
    expect(coaster.stalled).toBe(false);
    expect(ev.completedLaps.length).toBeGreaterThanOrEqual(2);
  });

  it('prevents 3-train 4-zone circular deadlock on steel_looping double-block final brake run (6.0m, 3-tile station, 4-car) (BUG 1 Repro B1)', () => {
    const pieces = buildTrack(
      'steel_looping',
      { x: 12, y: 8, z: 2, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'flat_to_up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1_to_flat', chainLift: true },
        { type: 'flat_to_down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1_to_flat' },
        { type: 'straight' },
        { type: 'straight' },
        { type: 'straight' },
        { type: 'flat_to_bank_r' },
        { type: 'turn_med_bank_r' },
        { type: 'turn_med_bank_r' },
        { type: 'bank_r_to_flat' },
        ...Array.from({ length: 21 }, () => ({ type: 'straight' as TrackPieceType })),
        { type: 'turn_med_r' },
        { type: 'turn_med_r' },
        { type: 'block_brakes', brakeSpeedMph: 16 },
        { type: 'straight' },
        { type: 'block_brakes', brakeSpeedMph: 15 },
      ],
      terrain,
    );

    const check = validateCircuit(pieces);
    expect(check.isClosed).toBe(true);
    expect(check.errors).toHaveLength(0);
    expect(check.blockZones).toHaveLength(4);
    expect(check.blockZones[3].endS - check.blockZones[3].startS).toBeCloseTo(6.0, 5);

    for (const status of ['testing', 'open'] as const) {
      const coaster = makeCoaster('steel_looping', pieces, {
        status,
        mode: 'block_sectioned',
        numTrains: 3,
        numCarsPerTrain: 4,
      });
      expect(coaster.trains).toHaveLength(2);
      const effZones = resolveEffectiveBlockZones(
        coaster.blockZones,
        3 * WORLD_SCALE.CAR_SPACING_M,
        coaster.totalLengthM,
      );
      expect(effZones).toHaveLength(3);

      const steps = Math.round(150 / PHYSICS_FIXED_DT);
      let laps = 0;
      let crashes = 0;
      let stalls = 0;
      let minSeparationM = Infinity;
      const L = coaster.totalLengthM;
      const trainLenM = 3 * WORLD_SCALE.CAR_SPACING_M;

      for (let i = 0; i < steps; i++) {
        const ev = stepCoasterPhysics(coaster, terrain, PHYSICS_FIXED_DT, {
          queueLength: 100,
        });
        laps += ev.completedLaps.length;
        crashes += ev.crashes.length;
        stalls += ev.stalls.length;

        const t0 = coaster.trains[0];
        const t1 = coaster.trains[1];
        const gap01 = (((t1.headS - trainLenM - t0.headS) % L) + L) % L;
        const gap10 = (((t0.headS - trainLenM - t1.headS) % L) + L) % L;
        expect(gap01 + gap10).toBeLessThanOrEqual(L - 2 * trainLenM + 1e-6);
        minSeparationM = Math.min(minSeparationM, gap01, gap10);
      }

      expect(crashes).toBe(0);
      expect(stalls).toBe(0);
      expect(coaster.crashed).toBe(false);
      expect(coaster.stalled).toBe(false);
      expect(laps).toBeGreaterThanOrEqual(4);
      expect(minSeparationM).toBeGreaterThan(0.2);
    }
  });

  it('prevents 3-train 4-zone circular deadlock on corkscrew double-block final brake run (6.0m, 5-tile station, 6-car) and holds fail-safe under brakes_failure (BUG 1 Repro B2)', () => {
    const pieces = buildTrack(
      'corkscrew',
      { x: 12, y: 8, z: 2, heading: 0, slope: 0, bank: 0 },
      [
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'station' },
        { type: 'flat_to_up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1', chainLift: true },
        { type: 'up1_to_flat', chainLift: true },
        { type: 'flat_to_down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1' },
        { type: 'down1_to_flat' },
        { type: 'straight' },
        { type: 'straight' },
        { type: 'straight' },
        { type: 'flat_to_bank_r' },
        { type: 'turn_med_bank_r' },
        { type: 'turn_med_bank_r' },
        { type: 'bank_r_to_flat' },
        ...Array.from({ length: 23 }, () => ({ type: 'straight' as TrackPieceType })),
        { type: 'turn_med_r' },
        { type: 'turn_med_r' },
        { type: 'block_brakes', brakeSpeedMph: 16 },
        { type: 'straight' },
        { type: 'block_brakes', brakeSpeedMph: 15 },
      ],
      terrain,
    );

    const check = validateCircuit(pieces);
    expect(check.isClosed).toBe(true);
    expect(check.errors).toHaveLength(0);
    expect(check.blockZones).toHaveLength(4);
    expect(check.blockZones[3].endS - check.blockZones[3].startS).toBeCloseTo(6.0, 5);

    for (const status of ['testing', 'open'] as const) {
      const coaster = makeCoaster('corkscrew', pieces, {
        status,
        mode: 'block_sectioned',
        numTrains: 3,
        numCarsPerTrain: 6,
      });
      expect(coaster.trains).toHaveLength(2);
      const effZones = resolveEffectiveBlockZones(
        coaster.blockZones,
        5 * WORLD_SCALE.CAR_SPACING_M,
        coaster.totalLengthM,
      );
      expect(effZones).toHaveLength(3);

      const steps = Math.round(150 / PHYSICS_FIXED_DT);
      let laps = 0;
      let crashes = 0;
      let stalls = 0;
      let minSeparationM = Infinity;
      const L = coaster.totalLengthM;
      const trainLenM = 5 * WORLD_SCALE.CAR_SPACING_M;

      for (let i = 0; i < steps; i++) {
        const ev = stepCoasterPhysics(coaster, terrain, PHYSICS_FIXED_DT, {
          queueLength: 100,
        });
        laps += ev.completedLaps.length;
        crashes += ev.crashes.length;
        stalls += ev.stalls.length;

        const t0 = coaster.trains[0];
        const t1 = coaster.trains[1];
        const gap01 = (((t1.headS - trainLenM - t0.headS) % L) + L) % L;
        const gap10 = (((t0.headS - trainLenM - t1.headS) % L) + L) % L;
        expect(gap01 + gap10).toBeLessThanOrEqual(L - 2 * trainLenM + 1e-6);
        minSeparationM = Math.min(minSeparationM, gap01, gap10);
      }

      expect(crashes).toBe(0);
      expect(stalls).toBe(0);
      expect(coaster.crashed).toBe(false);
      expect(coaster.stalled).toBe(false);
      expect(laps).toBeGreaterThanOrEqual(4);
      expect(minSeparationM).toBeGreaterThan(0.2);
    }

    // Verify fail-safe block_brakes hold on the merged final brake run during brakes_failure
    const failSafeCoaster = makeCoaster('corkscrew', pieces, {
      status: 'open',
      mode: 'block_sectioned',
      numTrains: 3,
      numCarsPerTrain: 6,
    });
    failSafeCoaster.economy.breakdown = 'brakes_failure';
    failSafeCoaster.trains[0].status = 'loading';
    failSafeCoaster.trains[0].headS = 14.5;
    failSafeCoaster.trains[0].speedMs = 0;

    const finalZone = failSafeCoaster.blockZones[3];
    failSafeCoaster.trains[1].status = 'travelling';
    failSafeCoaster.trains[1].headS = finalZone.startS - 5.0;
    failSafeCoaster.trains[1].speedMs = 20.0;

    const failEv = runSteps(failSafeCoaster, terrain, 3.0, { queueLength: 0 });
    expect(failEv.crashes).toHaveLength(0);
    expect(failSafeCoaster.crashed).toBe(false);
    expect(failSafeCoaster.trains[1].status).toBe('blocked_hold');
  });
});


