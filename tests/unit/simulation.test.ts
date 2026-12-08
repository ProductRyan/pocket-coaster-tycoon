import { describe, expect, it } from 'vitest';
import {
  STARTER_BLUEPRINTS,
  exportBlueprintJson,
  importBlueprintJson,
} from '@engine/blueprints';
import { getMaxSafeTrains } from '@engine/physics';
import { GameWorld, createParkTerrain } from '@engine/simulation';
import {
  PROFILE_STORAGE_KEY,
  createDefaultProfile,
  loadProfile,
  loadProfileSync,
  normalizeLoadedProfile,
  recordChallengeCompletion,
  saveCustomBlueprint,
  saveProfile,
  saveProfileSync,
  updateSavedParkInProfile,
} from '@store/persistence';
import type { ChallengeMedal, SavedParkStateV1 } from '@engine/types';

function advanceWorld(world: GameWorld, totalSimSec: number): void {
  const dt = 0.05;
  const steps = Math.ceil(totalSimSec / dt);
  for (let i = 0; i < steps; i++) {
    world.step(dt);
  }
}

describe('simulation.ts (GameWorld) & blueprints.ts & persistence.ts', () => {
  it('verifies all 5 starter blueprints simulate multi-lap crash-free with strong & distinct E/I/N profiles', () => {
    expect(STARTER_BLUEPRINTS).toHaveLength(5);

    const profiles: Array<{
      id: string;
      e: number;
      i: number;
      n: number;
    }> = [];

    for (const bp of STARTER_BLUEPRINTS) {
      const world = new GameWorld({ infiniteMoney: false });
      world.setSimSpeed(4);

      const loaded = world.loadBlueprint(bp);
      expect(loaded.ok, `Blueprint ${bp.id} load failed`).toBe(true);
      if (!loaded.ok) continue;

      const coaster = loaded.coaster;
      expect(coaster.status).toBe('closed');
      expect(coaster.isCircuitClosed).toBe(true);
      expect(coaster.pieces.length).toBeGreaterThanOrEqual(4);

      const testRes = world.setRideStatus(coaster.id, 'testing');
      expect(testRes.ok).toBe(true);

      // Simulate 150 sim-seconds (37.5s at 4x)
      advanceWorld(world, 150 / 4);

      expect(coaster.crashed, `${bp.id} crashed: ${coaster.crashReason}`).toBe(
        false,
      );
      expect(coaster.stalled, `${bp.id} stalled`).toBe(false);
      expect(coaster.ratings, `${bp.id} ratings null`).not.toBeNull();

      const r = coaster.ratings!;
      expect(r.excitement, `${bp.id} E`).toBeGreaterThan(3.0);
      expect(r.intensity, `${bp.id} I`).toBeLessThan(10.0);
      expect(r.nausea, `${bp.id} N`).toBeGreaterThan(0);

      profiles.push({
        id: bp.id,
        e: r.excitement,
        i: r.intensity,
        n: r.nausea,
      });
    }

    const uniqueSignatures = new Set(
      profiles.map((p) => `${p.e.toFixed(1)}-${p.i.toFixed(1)}-${p.n.toFixed(1)}`),
    );
    expect(uniqueSignatures.size).toBeGreaterThanOrEqual(4);
  }, 15_000);

  it('runs Steel Looping starter blueprint with 2 trains in block_sectioned mode crash-free and earns profit', () => {
    const bp = STARTER_BLUEPRINTS.find(
      (b) => b.id === 'bp_schwarzkopf_double_loop',
    )!;
    const world = new GameWorld({ infiniteMoney: false });
    world.setSimSpeed(4);

    const res = world.loadBlueprint(bp);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const coaster = res.coaster;

    expect(coaster.operatingConfig.numTrains).toBe(1);
    const maxSafe = getMaxSafeTrains(
      coaster.type,
      coaster.blockZones,
      'block_sectioned',
      coaster.stationLengthTiles,
      coaster.operatingConfig.numCarsPerTrain,
      coaster.totalLengthM,
    );
    expect(maxSafe).toBeGreaterThanOrEqual(2);

    const opRes = world.setOperatingConfig(coaster.id, {
      mode: 'block_sectioned',
      numTrains: 2,
    });
    expect(opRes.ok).toBe(true);
    expect(coaster.operatingConfig.numTrains).toBe(2);

    expect(world.setRideStatus(coaster.id, 'open').ok).toBe(true);

    advanceWorld(world, 200 / 4);

    expect(coaster.crashed).toBe(false);
    expect(coaster.stalled).toBe(false);
    expect(coaster.ratings).not.toBeNull();
    expect(coaster.economy.throughputPerHour).toBeGreaterThan(0);
    expect(coaster.economy.profitPerHourCents).toBeGreaterThan(0);
  }, 15_000);

  it('handles coaster creation, piece placement, 100% pre-open vs 70% post-open refunds, and Auto-Complete', () => {
    const world = new GameWorld();
    world.startChallenge('ch1_timber_creek');
    const startCash = world.finance.cashCents;
    expect(startCash).toBe(700_000);
    expect(world.finance.loanCents).toBe(200_000);

    const created = world.createCoaster('wooden', 'Test Woodie');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const c = created.coaster;

    world.setBuildOrigin(6, 8, 2, 0);
    world.setSelectedPieceType('station');
    expect(world.placeSelectedPiece().ok).toBe(true);
    expect(world.placeSelectedPiece().ok).toBe(true);
    expect(world.placeSelectedPiece().ok).toBe(true);
    world.setSelectedPieceType('straight');
    expect(world.placeSelectedPiece().ok).toBe(true);
    expect(world.finance.cashCents).toBeLessThan(startCash);

    // Undo straight -> 100% refund
    world.undoLastPiece();
    expect(c.pieces).toHaveLength(3);

    // Demolish coaster pre-open -> exact 100% refund back to startCash
    const demoPre = world.demolishCoaster(c.id);
    expect(demoPre.ok).toBe(true);
    expect(world.finance.cashCents).toBe(startCash);

    // Now build, auto-complete, open, then demolish -> 70% refund
    const created2 = world.createCoaster('wooden', 'Opened Woodie');
    expect(created2.ok).toBe(true);
    if (!created2.ok) return;
    const c2 = created2.coaster;
    world.setBuildOrigin(6, 8, 2, 0);
    world.setSelectedPieceType('station');
    for (let i = 0; i < 4; i++) expect(world.placeSelectedPiece().ok).toBe(true);
    world.setSelectedPieceType('flat_to_up1');
    world.setChainLift(true);
    expect(world.placeSelectedPiece().ok).toBe(true);
    world.setSelectedPieceType('up1_to_flat');
    expect(world.placeSelectedPiece().ok).toBe(true);
    world.setChainLift(false);
    world.setSelectedPieceType('turn_small_r');
    expect(world.placeSelectedPiece().ok).toBe(true);

    const autoRes = world.commitAutoComplete();
    expect(autoRes.ok).toBe(true);
    expect(c2.isCircuitClosed).toBe(true);

    expect(world.setRideStatus(c2.id, 'open').ok).toBe(true);
    expect(c2.economy.everBeenOpened).toBe(true);

    const demoPost = world.demolishCoaster(c2.id);
    expect(demoPost.refundedCents).toBeLessThan(c2.economy.totalBuildCostCents);
  });

  it('recovers cleanly from incomplete-track crash and valleying stall via resetCoasterCrashOrStall', () => {
    const world = new GameWorld();
    world.setSimSpeed(4);
    const created = world.createCoaster('wooden', 'Flyoff');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const c = created.coaster;

    world.setBuildOrigin(6, 8, 2, 0);
    world.setSelectedPieceType('station');
    for (let i = 0; i < 3; i++) world.placeSelectedPiece();
    world.setSelectedPieceType('flat_to_up1');
    world.setChainLift(true);
    world.placeSelectedPiece();
    world.setSelectedPieceType('up1');
    world.placeSelectedPiece();
    world.setSelectedPieceType('up1_to_flat');
    world.placeSelectedPiece();
    world.setChainLift(false);
    world.setSelectedPieceType('flat_to_down1');
    world.placeSelectedPiece();
    world.setSelectedPieceType('down1_to_flat');
    world.placeSelectedPiece();

    expect(world.setRideStatus(c.id, 'testing').ok).toBe(true);
    advanceWorld(world, 60 / 4);
    expect(c.crashed).toBe(true);
    expect(c.status).toBe('closed');
    expect(world.setRideStatus(c.id, 'open').ok).toBe(false);

    world.resetCoasterCrashOrStall(c.id);
    expect(c.crashed).toBe(false);
    expect(c.stalled).toBe(false);
    expect(world.setRideStatus(c.id, 'testing').ok).toBe(true);
  });

  it('freezes time/calendar at 0x speed and advances date & finance ledger accurately at 4x', () => {
    const world = new GameWorld({ infiniteMoney: false });
    const startCash = world.finance.cashCents;
    const bp = STARTER_BLUEPRINTS[0];
    const loaded = world.loadBlueprint(bp);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const c = loaded.coaster;
    const afterBuildCash = world.finance.cashCents;
    expect(afterBuildCash).toBeLessThan(startCash);

    world.setRideStatus(c.id, 'open');

    // Pause at 0x: date and simTimeSeconds stay frozen
    world.setSimSpeed(0);
    const dateBefore = world.calendar.formattedDate;
    advanceWorld(world, 10);
    expect(world.simTimeSeconds).toBe(0);
    expect(world.calendar.formattedDate).toBe(dateBefore);

    // Run at 4x for 65 real seconds = 260 sim-seconds (> 1 full RCT month!)
    world.setSimSpeed(4);
    advanceWorld(world, 65);
    expect(world.calendar.formattedDate).not.toBe(dateBefore);
    expect(world.calendarMonthsElapsed).toBe(1);
    expect(world.finance.monthlyHistory).toHaveLength(1);

    // Cashflow ledger reconciliation:
    // cash === startCash - buildCost + lifetimeRevenue - lifetimeUpkeep - lifetimeInterest
    const expectedCash =
      startCash -
      c.economy.totalBuildCostCents +
      world.finance.lifetimeTicketRevenueCents -
      world.finance.lifetimeUpkeepCents -
      world.finance.lifetimeInterestCents;
    expect(world.finance.cashCents).toBe(expectedCash);
  }, 15_000);

  it('enforces bank loan borrow/repay bounds including borrowing while in negative cash', () => {
    const world = new GameWorld();
    world.startChallenge('ch3_tight_corkscrew');
    expect(world.finance.cashCents).toBe(450_000);
    expect(world.finance.loanCents).toBe(600_000);

    // Repay 4x $1,000 -> cash = $500, loan = $2,000, 5th repay fails
    expect(world.repayLoan(4).ok).toBe(true);
    expect(world.finance.cashCents).toBe(50_000);
    expect(world.finance.loanCents).toBe(200_000);
    expect(world.canRepayLoan()).toBe(false);
    expect(world.repayLoan().ok).toBe(false);

    // Borrow allowed even while cash < 0
    world.finance.cashCents = -100_000;
    expect(world.canBorrowLoan()).toBe(true);
    expect(world.borrowLoan().ok).toBe(true);
    expect(world.finance.cashCents).toBe(0);
    expect(world.finance.loanCents).toBe(300_000);
  });

  it('preserves open coaster status and $5.50 ticket price across park serialize/restore and blueprint JSON export/import', () => {
    const world = new GameWorld({ infiniteMoney: false });
    const bp = STARTER_BLUEPRINTS[1];
    const exportedJson = exportBlueprintJson(bp);
    const parsed = importBlueprintJson(exportedJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const loaded = world.loadBlueprint(parsed.blueprint);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    world.setRideStatus(loaded.coaster.id, 'open');
    world.setTicketPriceCents(loaded.coaster.id, 550);

    const saved: SavedParkStateV1 = world.serializeParkState();
    const restoredWorld = new GameWorld();
    restoredWorld.restoreParkState(saved);

    expect(restoredWorld.coasters).toHaveLength(1);
    const rc = restoredWorld.coasters[0];
    expect(rc.status).toBe('open');
    expect(rc.economy.ticketPriceCents).toBe(550);
    expect(rc.ratings).not.toBeNull();
    expect(rc.economy.rideValueCents).not.toBeNull();
    expect(restoredWorld.selectedCoasterId).toBe(rc.id);

    // Malformed JSON rejection (never throws)
    const bad1 = importBlueprintJson('{ invalid json !!! not a blueprint');
    expect(bad1.ok).toBe(false);
    const bad2 = importBlueprintJson(JSON.stringify({ coasterType: 'unknown', pieces: [] }));
    expect(bad2.ok).toBe(false);
  });

  it('handles persistence.ts cleanly in Node and recovers from corrupted localStorage', async () => {
    // In Node without window/localStorage, loadProfileSync returns default cleanly
    const def = loadProfileSync();
    expect(def.schemaVersion).toBe(1);

    // Mock localStorage to verify sync/async save, corruption recovery, and helpers
    const mem = new Map<string, string>();
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = {
      get length() {
        return mem.size;
      },
      clear: () => mem.clear(),
      key: (i: number) => Array.from(mem.keys())[i] ?? null,
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    };

    try {
      let profile = createDefaultProfile();
      profile = recordChallengeCompletion(
        profile,
        'ch1_timber_creek',
        'gold',
        5,
        500_000,
        7.1,
      );
      profile = saveCustomBlueprint(profile, STARTER_BLUEPRINTS[0]);
      const world = new GameWorld();
      profile = updateSavedParkInProfile(profile, world.serializeParkState());

      saveProfileSync(profile);
      const loadedSync = loadProfileSync();
      expect(loadedSync.challengeProgress['ch1_timber_creek'].bestMedal).toBe(
        'gold',
      );
      expect(loadedSync.blueprints).toHaveLength(1);
      expect(loadedSync.activeSaves.sandbox).not.toBeNull();

      await saveProfile(profile);
      const loadedAsync = await loadProfile();
      expect(loadedAsync.challengeProgress['ch1_timber_creek'].bestMedal).toBe(
        'gold',
      );

      // Corrupted JSON falls back cleanly without throwing
      mem.set(PROFILE_STORAGE_KEY, '{corrupt');
      const recovered = loadProfileSync();
      expect(recovered.schemaVersion).toBe(1);
    } finally {
      if (prevLs === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevLs;
      }
    }
  });

  it('generates gentle_valley terrain in even wz steps', () => {
    const t = createParkTerrain(30, 'gentle_valley');
    expect(t.mapSize).toBe(30);
    expect(t.terrainZ[15][15]).toBe(0);
    expect(t.terrainZ[0][0]).toBeGreaterThan(0);
    expect(t.terrainZ[0][0] % 2).toBe(0);
  });

  it('deep-validates truncated/corrupted profile payloads and invalid medals in persistence.ts', () => {
    const validWorld = new GameWorld({ infiniteMoney: false });
    validWorld.loadBlueprint(STARTER_BLUEPRINTS[0]);
    const validPark = validWorld.serializeParkState();

    const corrupted = {
      schemaVersion: 1,
      challengeProgress: {
        ch1_timber_creek: { bestMedal: 'platinum' },
        ch2_loop_rush: 'not_an_object',
      },
      blueprints: [
        null,
        123,
        { coasterType: 'invalid', id: 'x', name: 'x', pieces: [{ type: 'station' }] },
        { coasterType: 'wooden', id: 'empty', name: 'Empty', pieces: [] },
        { coasterType: 'wooden', id: 'bad_piece', name: 'Bad', pieces: [{ type: 'not_a_piece' }] },
        STARTER_BLUEPRINTS[1],
      ],
      activeSaves: {
        sandbox: { schemaVersion: 1 },
        challenges: [validPark],
      },
    };

    const normalized = normalizeLoadedProfile(corrupted);
    expect(normalized).not.toBeNull();
    expect(normalized!.activeSaves.sandbox).toBeNull();
    expect(normalized!.activeSaves.challenges).toEqual({});
    expect(normalized!.blueprints).toHaveLength(1);
    expect(normalized!.blueprints[0].id).toBe(STARTER_BLUEPRINTS[1].id);
    expect(normalized!.challengeProgress['ch1_timber_creek'].bestMedal).toBe(
      'none',
    );
    expect(normalized!.challengeProgress['ch2_loop_rush']).toBeUndefined();

    // Valid challenge save inside non-array challenges map survives
    const validChallengeWorld = new GameWorld();
    validChallengeWorld.startChallenge('ch1_timber_creek');
    const validChallengePark = validChallengeWorld.serializeParkState();
    const withValidSaves = normalizeLoadedProfile({
      schemaVersion: 1,
      activeSaves: {
        sandbox: validPark,
        challenges: {
          ch1_timber_creek: validChallengePark,
          corrupted_ch: { schemaVersion: 1, mode: 'challenge' },
        },
      },
    });
    expect(withValidSaves).not.toBeNull();
    expect(withValidSaves!.activeSaves.sandbox).not.toBeNull();
    expect(
      withValidSaves!.activeSaves.challenges['ch1_timber_creek'],
    ).toBeDefined();
    expect(
      withValidSaves!.activeSaves.challenges['corrupted_ch'],
    ).toBeUndefined();

    // recordChallengeCompletion safely handles unknown prior bestMedal
    const dirtyProfile = createDefaultProfile();
    dirtyProfile.challengeProgress['ch1_timber_creek'] = {
      bestMedal: 'platinum' as ChallengeMedal,
      bestMonthsToComplete: null,
      bestPeakProfitPerHourCents: 0,
      bestMaxExcitement: 0,
      completedAtIso: null,
    };
    const updated = recordChallengeCompletion(
      dirtyProfile,
      'ch1_timber_creek',
      'bronze',
      4,
      250_000,
      6.1,
    );
    expect(updated.challengeProgress['ch1_timber_creek'].bestMedal).toBe(
      'bronze',
    );
  });

  it('rejects setOperatingConfig train/car/mode mutations when ride is open or testing', () => {
    const world = new GameWorld({ infiniteMoney: false });
    const loaded = world.loadBlueprint(STARTER_BLUEPRINTS[1]);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const c = loaded.coaster;

    expect(world.setRideStatus(c.id, 'open').ok).toBe(true);
    const upkeepBefore = c.economy.hourlyUpkeepCents;
    const trainsBefore = c.operatingConfig.numTrains;
    const carsBefore = c.operatingConfig.numCarsPerTrain;
    const modeBefore = c.operatingConfig.mode;

    const r1 = world.setOperatingConfig(c.id, { numTrains: 2 });
    expect(r1.ok).toBe(false);
    expect(r1.reason).toMatch(/close ride/i);
    expect(c.operatingConfig.numTrains).toBe(trainsBefore);
    expect(c.economy.hourlyUpkeepCents).toBe(upkeepBefore);

    const r2 = world.setOperatingConfig(c.id, { numCarsPerTrain: 4 });
    expect(r2.ok).toBe(false);
    expect(c.operatingConfig.numCarsPerTrain).toBe(carsBefore);

    const r3 = world.setOperatingConfig(c.id, { mode: 'continuous' });
    expect(r3.ok).toBe(false);
    expect(c.operatingConfig.mode).toBe(modeBefore);

    // Testing also blocks train/car/mode changes
    expect(world.setRideStatus(c.id, 'testing').ok).toBe(true);
    expect(world.setOperatingConfig(c.id, { numTrains: 2 }).ok).toBe(false);

    // Closing allows updating trains & upkeep cleanly (closed upkeep is $0 until reopened)
    expect(world.setRideStatus(c.id, 'closed').ok).toBe(true);
    expect(world.setOperatingConfig(c.id, { numTrains: 2 }).ok).toBe(true);
    expect(c.operatingConfig.numTrains).toBe(2);
    expect(c.trains).toHaveLength(2);
    expect(c.economy.hourlyUpkeepCents).toBe(0);
    expect(world.setRideStatus(c.id, 'open').ok).toBe(true);
    expect(c.economy.hourlyUpkeepCents).toBeGreaterThan(upkeepBefore);
  });

  it('prevents sandbox cheats from leaking into restored challenge saves', () => {
    const challengeWorld = new GameWorld();
    challengeWorld.startChallenge('ch1_timber_creek');
    const savedChallenge = challengeWorld.serializeParkState();

    // Active sandbox session with all cheats enabled
    const sandboxWorld = new GameWorld({
      infiniteMoney: true,
      freezeRideAge: true,
      disableBreakdowns: true,
    });
    expect(sandboxWorld.sandboxSettings).toEqual({
      infiniteMoney: true,
      freezeRideAge: true,
      disableBreakdowns: true,
    });

    // Restoring challenge save must reset all sandbox cheats
    sandboxWorld.restoreParkState(savedChallenge);
    expect(sandboxWorld.mode).toBe('challenge');
    expect(sandboxWorld.finance.infiniteMoney).toBe(false);
    expect(sandboxWorld.sandboxSettings).toEqual({
      infiniteMoney: false,
      freezeRideAge: false,
      disableBreakdowns: false,
    });

    // Restoring sandbox save preserves sandboxSettings and defaults missing fields to false
    const sandboxWithCheats = new GameWorld({
      infiniteMoney: true,
      freezeRideAge: true,
      disableBreakdowns: true,
    });
    const savedSandbox = sandboxWithCheats.serializeParkState();
    const target = new GameWorld({ infiniteMoney: false });
    target.restoreParkState(savedSandbox);
    expect(target.sandboxSettings).toEqual({
      infiniteMoney: true,
      freezeRideAge: true,
      disableBreakdowns: true,
    });

    // Legacy sandbox save without sandboxSettings resets cheats to false
    const legacySandbox: SavedParkStateV1 = { ...savedSandbox };
    delete legacySandbox.sandboxSettings;
    target.restoreParkState(legacySandbox);
    expect(target.sandboxSettings).toEqual({
      infiniteMoney: true,
      freezeRideAge: false,
      disableBreakdowns: false,
    });
  });

  it('losslessly persists lifetime finances, demolished coaster totals, and crashes while resetting unmet sustainedHoldSec on restore', () => {
    const world = new GameWorld();
    world.startChallenge('ch4_skyline_hyper');
    world.setSimSpeed(4);

    const loaded = world.loadBlueprint(STARTER_BLUEPRINTS[3]);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const c = loaded.coaster;
    expect(world.setRideStatus(c.id, 'open').ok).toBe(true);

    // Run 150 sim-seconds -> incurs weekly interest + ticket revenue + upkeep + guests served
    advanceWorld(world, 150 / 4);
    expect(world.finance.lifetimeInterestCents).toBeGreaterThan(0);
    expect(world.finance.lifetimeTicketRevenueCents).toBeGreaterThan(0);
    expect(world.finance.totalGuestsServed).toBeGreaterThan(0);

    // Demolish the coaster -> park lifetime totals and crash count must still persist,
    // while unmet challenge criteria reset sustainedHoldSec to 0 on restore!
    world.demolishCoaster(c.id);
    world.totalCrashesEver = 1;
    world.challengeStatus!.sustainedHoldSec = 17.5;

    const preRev = world.finance.lifetimeTicketRevenueCents;
    const preUpkeep = world.finance.lifetimeUpkeepCents;
    const preInt = world.finance.lifetimeInterestCents;
    const preProfit = world.finance.lifetimeProfitCents;
    const preGuests = world.finance.totalGuestsServed;

    const saved = world.serializeParkState();
    const restored = new GameWorld();
    restored.restoreParkState(saved);

    expect(restored.finance.lifetimeTicketRevenueCents).toBe(preRev);
    expect(restored.finance.lifetimeUpkeepCents).toBe(preUpkeep);
    expect(restored.finance.lifetimeInterestCents).toBe(preInt);
    expect(restored.finance.lifetimeProfitCents).toBe(preProfit);
    expect(restored.finance.totalGuestsServed).toBe(preGuests);
    expect(restored.totalCrashesEver).toBe(1);
    expect(restored.challengeStatus?.sustainedHoldSec).toBe(0);
  });

  it('rejects NaN and non-finite or <1 step counts in bank loan methods', () => {
    const world = new GameWorld();
    world.startChallenge('ch1_timber_creek');
    const loanBefore = world.finance.loanCents;
    const cashBefore = world.finance.cashCents;

    for (const bad of [NaN, Infinity, -Infinity, 0, -2, 0.5]) {
      expect(world.canBorrowLoan(bad)).toBe(false);
      expect(world.canRepayLoan(bad)).toBe(false);
      expect(world.borrowLoan(bad).ok).toBe(false);
      expect(world.repayLoan(bad).ok).toBe(false);
    }

    expect(world.finance.loanCents).toBe(loanBefore);
    expect(world.finance.cashCents).toBe(cashBefore);
  });

  it('blocks setRideStatus while train is flying_off and clears breakdown & duplicate ride values on resetCoasterCrashOrStall', () => {
    // Part A: mid-air flying_off blocks open/testing before ground crash
    const world = new GameWorld();
    world.setSimSpeed(4);
    const created = world.createCoaster('wooden', 'Derailer');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const c = created.coaster;

    world.setBuildOrigin(6, 8, 2, 0);
    world.setSelectedPieceType('station');
    for (let i = 0; i < 3; i++) world.placeSelectedPiece();
    world.setSelectedPieceType('flat_to_up1');
    world.setChainLift(true);
    world.placeSelectedPiece();
    for (let i = 0; i < 6; i++) {
      world.setSelectedPieceType('up1');
      world.placeSelectedPiece();
    }
    world.setSelectedPieceType('up1_to_flat');
    world.placeSelectedPiece();
    world.setChainLift(false);
    world.setSelectedPieceType('flat_to_down1');
    world.placeSelectedPiece();
    world.setSelectedPieceType('down1_to_down2');
    world.placeSelectedPiece();
    world.setSelectedPieceType('down2');
    world.placeSelectedPiece();
    world.setSelectedPieceType('down2_to_down1');
    world.placeSelectedPiece();
    world.setSelectedPieceType('down1_to_flat');
    world.placeSelectedPiece();
    world.setSelectedPieceType('turn_small_r');
    world.placeSelectedPiece();

    expect(world.setRideStatus(c.id, 'testing').ok).toBe(true);
    let sawMidAir = false;
    for (let i = 0; i < 600; i++) {
      world.step(0.05);
      if (!c.crashed && c.trains.some((t) => t.status === 'flying_off')) {
        sawMidAir = true;
        expect(world.setRideStatus(c.id, 'open').ok).toBe(false);
        expect(world.setRideStatus(c.id, 'testing').ok).toBe(false);
        break;
      }
    }
    expect(sawMidAir).toBe(true);

    // Part B: resetCoasterCrashOrStall clears breakdown & recomputes duplicate ride values
    const w2 = new GameWorld({ infiniteMoney: false });
    w2.setSimSpeed(4);
    const r1 = w2.loadBlueprint(STARTER_BLUEPRINTS[1]);
    const r2 = w2.loadBlueprint(STARTER_BLUEPRINTS[1]);
    expect(r1.ok && r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;
    const c1 = r1.coaster;
    const c2 = r2.coaster;

    expect(w2.setRideStatus(c1.id, 'open').ok).toBe(true);
    advanceWorld(w2, 60 / 4);
    const singleValue = c1.economy.rideValueCents!;
    expect(singleValue).toBeGreaterThan(0);

    expect(w2.setRideStatus(c2.id, 'open').ok).toBe(true);
    expect(c1.economy.rideValueCents).toBeLessThan(singleValue);

    c2.stalled = true;
    c2.economy.breakdown = 'brakes_failure';
    c2.economy.breakdownRepairTimerSec = 18;
    w2.resetCoasterCrashOrStall(c2.id);

    expect(c2.status).toBe('closed');
    expect(c2.stalled).toBe(false);
    expect(c2.economy.breakdown).toBe('none');
    expect(c2.economy.breakdownRepairTimerSec).toBe(0);
    expect(c1.economy.rideValueCents).toBe(singleValue);
  });

  it('sanitizes importBlueprintJson, syncs starter blueprint metadata, and places multiple blueprints across 4 headings', () => {
    const exported = JSON.parse(
      exportBlueprintJson(STARTER_BLUEPRINTS[0]),
    ) as Record<string, unknown>;
    const op = exported.operatingConfig as Record<string, unknown>;
    op.liftSpeedMph = 999;
    op.minWaitSec = 50;
    op.maxWaitSec = 10;
    exported.previewRatings = {
      excitement: 'NaN',
      intensity: -999,
      nausea: 1e300,
    };

    const imported = importBlueprintJson(JSON.stringify(exported));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    // Wooden liftSpeedMaxMph is 7
    expect(imported.blueprint.operatingConfig.liftSpeedMph).toBe(7);
    expect(imported.blueprint.operatingConfig.minWaitSec).toBe(50);
    expect(imported.blueprint.operatingConfig.maxWaitSec).toBe(50);
    expect(imported.blueprint.previewRatings).toBeNull();

    // Valid previewRatings survive
    const validExported = JSON.parse(
      exportBlueprintJson(STARTER_BLUEPRINTS[0]),
    ) as Record<string, unknown>;
    const importedValid = importBlueprintJson(JSON.stringify(validExported));
    expect(importedValid.ok).toBe(true);
    if (importedValid.ok) {
      expect(importedValid.blueprint.previewRatings).toEqual(
        STARTER_BLUEPRINTS[0].previewRatings,
      );
    }

    // Starter blueprint metadata matches actual GameWorld build cost and ratings (while loadBlueprint keeps ratings === null)
    for (const bp of STARTER_BLUEPRINTS) {
      const w = new GameWorld({ infiniteMoney: true });
      w.setSimSpeed(4);
      const loaded = w.loadBlueprint(bp);
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) continue;
      expect(loaded.coaster.ratings).toBeNull();
      expect(loaded.coaster.economy.totalBuildCostCents).toBe(
        bp.estimatedCostCents,
      );
      w.setRideStatus(loaded.coaster.id, 'testing');
      for (let stepIdx = 0; stepIdx < 750 && loaded.coaster.ratings === null; stepIdx++) {
        w.step(0.05);
      }
      expect(loaded.coaster.ratings).not.toBeNull();
      expect(loaded.coaster.ratings!.excitement).toBeCloseTo(
        bp.previewRatings!.excitement,
        1,
      );
    }

    // 4-heading auto-placement allows placing multiple starter blueprints cleanly in a 32x32 sandbox
    const multiWorld = new GameWorld({ infiniteMoney: true });
    let placedCount = 0;
    for (const bp of STARTER_BLUEPRINTS) {
      if (multiWorld.loadBlueprint(bp).ok) {
        placedCount++;
      }
    }
    expect(placedCount).toBeGreaterThanOrEqual(4);
  }, 15_000);

  it('rejects extreme guestPoolSummary.targetGuestCount, invalid mapSize, and out-of-bounds optional fields in normalizeLoadedProfile', () => {
    const world = new GameWorld({ infiniteMoney: false });
    world.loadBlueprint(STARTER_BLUEPRINTS[0]);
    const basePark = world.serializeParkState();

    // targetGuestCount: 1e9 and 1e308 must be rejected so restoreParkState cannot OOM or throw RangeError
    for (const badCount of [1e9, 1e308, -1, 5001, Number.NaN]) {
      const badPark = structuredClone(basePark) as unknown as Record<string, unknown>;
      (badPark.guestPoolSummary as Record<string, unknown>).targetGuestCount = badCount;
      const normalized = normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: { sandbox: badPark, challenges: {} },
      });
      expect(normalized).not.toBeNull();
      expect(normalized!.activeSaves.sandbox).toBeNull();
    }

    // mapSize outside [8, 128] rejected
    for (const badMapSize of [4, 7, 129]) {
      const badTerrainPark = structuredClone(basePark) as unknown as Record<string, unknown>;
      badTerrainPark.terrain = {
        mapSize: badMapSize,
        terrainZ: Array.from({ length: badMapSize }, () => new Array(badMapSize).fill(0)),
      };
      const normalized = normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: { sandbox: badTerrainPark, challenges: {} },
      });
      expect(normalized!.activeSaves.sandbox).toBeNull();
    }

    // Invalid optional averageHappiness / averageNausea / coaster rolling fields rejected
    const badAvgPark = structuredClone(basePark) as unknown as Record<string, unknown>;
    (badAvgPark.guestPoolSummary as Record<string, unknown>).averageHappiness = 1500;
    expect(
      normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: { sandbox: badAvgPark, challenges: {} },
      })!.activeSaves.sandbox,
    ).toBeNull();

    const badCoasterFieldPark = structuredClone(basePark);
    badCoasterFieldPark.coasters[0].customerHistory10 = new Array<number>(13).fill(1);
    expect(
      normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: { sandbox: badCoasterFieldPark, challenges: {} },
      })!.activeSaves.sandbox,
    ).toBeNull();

    const badSatPark = structuredClone(basePark);
    badSatPark.coasters[0].averageSatisfactionPct = 105;
    expect(
      normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: { sandbox: badSatPark, challenges: {} },
      })!.activeSaves.sandbox,
    ).toBeNull();
  });

  it('preserves rolling throughput, ch1 sustainedHoldSec across step(), ch5 satisfaction, and mid-month ledger across save/restore', () => {
    // Part A: ch1_timber_creek mid-hold (>= 15s) survives restore + world.step(0.05) without wiping to 0
    const ch1 = new GameWorld();
    ch1.startChallenge('ch1_timber_creek');
    ch1.setSimSpeed(4);

    const created = ch1.createCoaster('wooden', 'Timber Hold');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const c = created.coaster;

    ch1.setBuildOrigin(4, 2, 2, 0);
    ch1.setSelectedPieceType('station');
    for (let i = 0; i < 4; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('flat_to_up1');
    ch1.setChainLift(true);
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    for (let i = 0; i < 7; i++) {
      ch1.setSelectedPieceType('up1');
      expect(ch1.placeSelectedPiece().ok).toBe(true);
    }
    ch1.setSelectedPieceType('up1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setChainLift(false);
    ch1.setSelectedPieceType('turn_small_r');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('flat_to_down1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    for (let i = 0; i < 5; i++) {
      ch1.setSelectedPieceType('down1');
      expect(ch1.placeSelectedPiece().ok).toBe(true);
    }
    ch1.setSelectedPieceType('down1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('flat_to_bank_r');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_med_bank_r');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('bank_r_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    // Hill 2 (West along y=14)
    ch1.setSelectedPieceType('flat_to_up1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    for (let i = 0; i < 2; i++) {
      ch1.setSelectedPieceType('up1');
      expect(ch1.placeSelectedPiece().ok).toBe(true);
    }
    ch1.setSelectedPieceType('up1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('flat_to_down1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    for (let i = 0; i < 2; i++) {
      ch1.setSelectedPieceType('down1');
      expect(ch1.placeSelectedPiece().ok).toBe(true);
    }
    ch1.setSelectedPieceType('down1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    // Banked 180 turn to y=19, h=0
    ch1.setSelectedPieceType('flat_to_bank_l');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_med_bank_l');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('bank_l_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    // Hill 3 (East along y=19)
    ch1.setSelectedPieceType('flat_to_up1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('up1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('up1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('flat_to_down1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('down1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('down1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('flat_to_down1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('down1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('brakes');
    ch1.setBrakeSpeedMph(14);
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('straight');
    for (let i = 0; i < 3; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_med_l');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('straight');
    for (let i = 0; i < 9; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_med_l');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    // Inner serpentine across y=5 -> y=8 -> y=11 -> x=2 -> station
    ch1.setSelectedPieceType('straight');
    for (let i = 0; i < 13; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_small_l');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('straight');
    for (let i = 0; i < 8; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_small_r');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('straight');
    for (let i = 0; i < 10; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_small_r');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('straight');
    for (let i = 0; i < 2; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('flat_to_down1');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('down1_to_flat');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('straight');
    for (let i = 0; i < 2; i++) expect(ch1.placeSelectedPiece().ok).toBe(true);
    ch1.setSelectedPieceType('turn_small_r');
    expect(ch1.placeSelectedPiece().ok).toBe(true);
    expect(c.isCircuitClosed).toBe(true);

    expect(ch1.setRideStatus(c.id, 'open').ok).toBe(true);
    ch1.setTicketPriceCents(c.id, 600);

    // Advance at 4x until ch1 is mid-hold with sustainedHoldSec >= 15 and < 28
    for (let i = 0; i < 1500; i++) {
      ch1.step(0.05);
      if (
        ch1.challengeStatus?.state === 'active' &&
        ch1.challengeStatus.sustainedHoldSec >= 15
      ) {
        break;
      }
    }
    expect(c.crashed, `crashed: ${c.crashReason}`).toBe(false);
    expect(c.stalled).toBe(false);
    expect(ch1.challengeStatus?.bronzeProgress.filter((p) => !p.met)).toEqual(
      [],
    );
    expect(ch1.challengeStatus?.state).toBe('active');
    expect(ch1.challengeStatus?.sustainedHoldSec).toBeGreaterThanOrEqual(15);
    expect(c.economy.throughputPerHour).toBeGreaterThan(0);

    const holdBefore = ch1.challengeStatus!.sustainedHoldSec;
    const throughputBefore = c.economy.throughputPerHour;
    const profitHrBefore = ch1.finance.netProfitPerHourCents;

    const savedCh1 = ch1.serializeParkState();
    const restoredCh1 = new GameWorld();
    restoredCh1.restoreParkState(savedCh1);

    expect(restoredCh1.coasters[0].economy.throughputPerHour).toBe(
      throughputBefore,
    );
    expect(restoredCh1.finance.netProfitPerHourCents).toBe(profitHrBefore);
    expect(restoredCh1.challengeStatus?.sustainedHoldSec).toBe(holdBefore);

    // First step at 1x must advance sustainedHoldSec without wiping to 0
    restoredCh1.setSimSpeed(1);
    restoredCh1.step(0.05);
    expect(restoredCh1.challengeStatus?.sustainedHoldSec).toBeGreaterThanOrEqual(
      holdBefore,
    );
    expect(restoredCh1.coasters[0].economy.throughputPerHour).toBeGreaterThan(0);

    // Part B: ch5_inverted_precision averageSatisfactionPct preserved (not reset to 85%)
    const ch5 = new GameWorld();
    ch5.startChallenge('ch5_inverted_precision');
    ch5.setSimSpeed(4);
    const inv = ch5.loadBlueprint(STARTER_BLUEPRINTS[4]);
    expect(inv.ok).toBe(true);
    if (!inv.ok) return;
    ch5.setRideStatus(inv.coaster.id, 'open');
    inv.coaster.economy.averageSatisfactionPct = 79;
    const savedCh5 = ch5.serializeParkState();
    const restoredCh5 = new GameWorld();
    restoredCh5.restoreParkState(savedCh5);
    expect(restoredCh5.coasters[0].economy.averageSatisfactionPct).toBe(79);

    // Part C: Mid-month finance ledger accumulators match continuous 240s month across 120s save/restore
    const contWorld = new GameWorld({ infiniteMoney: false });
    contWorld.setSimSpeed(4);
    const contLoaded = contWorld.loadBlueprint(STARTER_BLUEPRINTS[1]);
    expect(contLoaded.ok).toBe(true);
    if (!contLoaded.ok) return;
    contWorld.setRideStatus(contLoaded.coaster.id, 'open');

    // Run 120 sim-seconds (30s at 4x), snapshot mid-month, then finish month to 240 sim-seconds
    advanceWorld(contWorld, 120 / 4);
    const midSaved = contWorld.serializeParkState();
    expect(midSaved.currentMonthLedger).toBeDefined();
    expect(midSaved.currentMonthLedger!.constructionCents).toBeGreaterThan(0);

    const splitWorld = new GameWorld();
    splitWorld.restoreParkState(midSaved);
    splitWorld.setSimSpeed(4);

    advanceWorld(contWorld, 125 / 4);
    advanceWorld(splitWorld, 125 / 4);

    expect(contWorld.finance.monthlyHistory).toHaveLength(1);
    expect(splitWorld.finance.monthlyHistory).toHaveLength(1);
    const splitRow = splitWorld.finance.monthlyHistory[0];
    expect(splitRow.constructionCents).toBe(
      midSaved.currentMonthLedger!.constructionCents,
    );
    expect(splitRow.constructionCents).toBe(
      contWorld.finance.monthlyHistory[0].constructionCents,
    );
    expect(splitRow.rideUpkeepCents).toBe(
      contWorld.finance.monthlyHistory[0].rideUpkeepCents,
    );
    expect(splitRow.ticketSalesCents).toBeGreaterThanOrEqual(
      midSaved.currentMonthLedger!.ticketSalesCents,
    );
    expect(splitRow.ticketSalesCents).toBe(
      splitWorld.finance.lifetimeTicketRevenueCents,
    );
    expect(splitRow.netCashflowCents).toBe(
      splitRow.ticketSalesCents +
        splitRow.demolishRefundsCents -
        splitRow.constructionCents -
        splitRow.rideUpkeepCents -
        splitRow.loanInterestCents,
    );
  }, 15_000);

  it('guards recordChallengeCompletion and updateSavedParkInProfile against __proto__ and aligns cable-lift clamping', () => {
    const profile = createDefaultProfile();
    for (const unsafeKey of ['__proto__', 'constructor', 'prototype', '']) {
      const res1 = recordChallengeCompletion(
        profile,
        unsafeKey,
        'gold',
        3,
        500_000,
        7.5,
      );
      expect(res1).toBe(profile);
      expect(
        Object.prototype.hasOwnProperty.call(res1.challengeProgress, unsafeKey),
      ).toBe(false);

      const challengeWorld = new GameWorld();
      challengeWorld.startChallenge('ch1_timber_creek');
      const save = challengeWorld.serializeParkState();
      save.challengeId = unsafeKey;
      const res2 = updateSavedParkInProfile(profile, save);
      expect(res2).toBe(profile);
      expect(
        Object.prototype.hasOwnProperty.call(
          res2.activeSaves.challenges,
          unsafeKey,
        ),
      ).toBe(false);
    }

    // Hyper/Giga blueprint with useCableLift: false must clamp liftSpeedMph to liftSpeedMaxMph (8), not cableLiftSpeedMaxMph (18)
    const hyperBp = structuredClone(STARTER_BLUEPRINTS[3]);
    hyperBp.operatingConfig.useCableLift = false;
    hyperBp.operatingConfig.liftSpeedMph = 15;
    const normalized = normalizeLoadedProfile({
      schemaVersion: 1,
      blueprints: [hyperBp],
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.blueprints).toHaveLength(1);
    expect(normalized!.blueprints[0].operatingConfig.useCableLift).toBe(false);
    expect(normalized!.blueprints[0].operatingConfig.liftSpeedMph).toBe(8);
  });

  it('sanitizes NaN and negative minWaitSec/maxWaitSec in setOperatingConfig so trains continue dispatching', () => {
    const world = new GameWorld({ infiniteMoney: false });
    const loaded = world.loadBlueprint(STARTER_BLUEPRINTS[1]);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const c = loaded.coaster;

    const res = world.setOperatingConfig(c.id, {
      minWaitSec: Number.NaN,
      maxWaitSec: -5,
    });
    expect(res.ok).toBe(true);
    expect(Number.isFinite(c.operatingConfig.minWaitSec)).toBe(true);
    expect(Number.isFinite(c.operatingConfig.maxWaitSec)).toBe(true);
    expect(c.operatingConfig.maxWaitSec).toBeGreaterThanOrEqual(
      c.operatingConfig.minWaitSec,
    );
    expect(c.operatingConfig.minWaitSec).toBeGreaterThanOrEqual(0);
    expect(c.operatingConfig.maxWaitSec).toBeGreaterThanOrEqual(2);

    // Also test minWaitSec > maxWaitSec ordering clamp
    world.setOperatingConfig(c.id, { minWaitSec: 40, maxWaitSec: 10 });
    expect(c.operatingConfig.minWaitSec).toBe(40);
    expect(c.operatingConfig.maxWaitSec).toBe(40);

    // Lower back to normal and verify open coaster dispatches & serves guests cleanly
    world.setOperatingConfig(c.id, { minWaitSec: 2, maxWaitSec: 6 });
    expect(world.setRideStatus(c.id, 'open').ok).toBe(true);
    world.setSimSpeed(4);
    advanceWorld(world, 60 / 4);
    expect(c.economy.totalGuestsServed).toBeGreaterThan(0);
  });

  it('rejects prototype-key challengeId in persistence and handles unknown challengeId safely in startChallenge and restoreParkState', () => {
    const baseChallengeWorld = new GameWorld();
    baseChallengeWorld.startChallenge('ch1_timber_creek');
    const baseChallengeSave = baseChallengeWorld.serializeParkState();

    for (const unsafeId of [
      '__proto__',
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
      'unknown_challenge',
    ]) {
      const tampered = structuredClone(baseChallengeSave);
      tampered.challengeId = unsafeId;

      const normalized = normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: {
          sandbox: tampered,
          challenges: { [unsafeId]: tampered, ch1_timber_creek: tampered },
        },
      });
      expect(normalized).not.toBeNull();
      expect(normalized!.activeSaves.sandbox).toBeNull();
      expect(normalized!.activeSaves.challenges['ch1_timber_creek']).toBeUndefined();
      expect(
        Object.prototype.hasOwnProperty.call(
          normalized!.activeSaves.challenges,
          unsafeId,
        ),
      ).toBe(false);

      // startChallenge must throw before mutating existing world state
      const host = new GameWorld({ infiniteMoney: false });
      expect(host.loadBlueprint(STARTER_BLUEPRINTS[0]).ok).toBe(true);
      expect(() => host.startChallenge(unsafeId)).toThrow(/Unknown challenge ID/);
      expect(host.mode).toBe('sandbox');
      expect(host.challengeId).toBeNull();
      expect(host.allowedCoasterTypes).toHaveLength(5);
      expect(host.coasters).toHaveLength(1);

      // restoreParkState falls back cleanly to sandbox if given an unknown/prototype challengeId
      const fallbackWorld = new GameWorld();
      fallbackWorld.restoreParkState(tampered);
      expect(fallbackWorld.mode).toBe('sandbox');
      expect(fallbackWorld.challengeId).toBeNull();
      expect(fallbackWorld.allowedCoasterTypes).toHaveLength(5);
      expect(fallbackWorld.createCoaster('wooden', 'Fallback Check').ok).toBe(
        true,
      );
    }
  });

  it('resets sustainedHoldSec to 0 on restoreParkState when challenge criteria are unmet and validates sustainedHoldSec bounds', () => {
    // 1. Empty park (no coasters) resets sustainedHoldSec to 0 immediately upon restore
    const emptyCh1 = new GameWorld();
    emptyCh1.startChallenge('ch1_timber_creek');
    const emptySave = emptyCh1.serializeParkState();
    emptySave.challengeStatus = {
      achievedMedal: 'none',
      sustainedHoldSec: 25,
      keepPlayingAfterWin: false,
    };
    const restoredEmpty = new GameWorld();
    restoredEmpty.restoreParkState(emptySave);
    expect(restoredEmpty.challengeStatus?.state).toBe('active');
    expect(restoredEmpty.challengeStatus?.sustainedHoldSec).toBe(0);

    // 2. Closed coaster (unmet criteria) resets sustainedHoldSec to 0 immediately upon restore
    const closedCh1 = new GameWorld();
    closedCh1.startChallenge('ch1_timber_creek');
    expect(closedCh1.loadBlueprint(STARTER_BLUEPRINTS[0]).ok).toBe(true);
    const closedSave = closedCh1.serializeParkState();
    closedSave.challengeStatus = {
      achievedMedal: 'none',
      sustainedHoldSec: 20,
      keepPlayingAfterWin: false,
    };
    const restoredClosed = new GameWorld();
    restoredClosed.restoreParkState(closedSave);
    expect(restoredClosed.challengeStatus?.sustainedHoldSec).toBe(0);

    // 3. Legacy V1 save on ch2 (lacking customerHistory10 -> 0 throughput < 650) resets sustainedHoldSec to 0
    const ch2World = new GameWorld();
    ch2World.startChallenge('ch2_loop_rush');
    const loopLoaded = ch2World.loadBlueprint(STARTER_BLUEPRINTS[1]);
    expect(loopLoaded.ok).toBe(true);
    if (!loopLoaded.ok) return;
    ch2World.setRideStatus(loopLoaded.coaster.id, 'open');
    const legacyCh2Save = ch2World.serializeParkState();
    delete legacyCh2Save.coasters[0].customerHistory10;
    delete legacyCh2Save.coasters[0].elapsedOpenSec;
    delete legacyCh2Save.coasters[0].customerBucketElapsedSec;
    legacyCh2Save.challengeStatus = {
      achievedMedal: 'none',
      sustainedHoldSec: 18,
      keepPlayingAfterWin: false,
    };
    const restoredLegacyCh2 = new GameWorld();
    restoredLegacyCh2.restoreParkState(legacyCh2Save);
    expect(restoredLegacyCh2.coasters[0].economy.throughputPerHour).toBe(0);
    expect(restoredLegacyCh2.challengeStatus?.sustainedHoldSec).toBe(0);

    // 4. Already-won save without keepPlayingAfterWin preserves won + achievedMedal
    const wonSave = structuredClone(emptySave);
    wonSave.challengeStatus = {
      achievedMedal: 'bronze',
      sustainedHoldSec: 0,
      keepPlayingAfterWin: false,
    };
    const restoredWon = new GameWorld();
    restoredWon.restoreParkState(wonSave);
    expect(restoredWon.challengeStatus?.state).toBe('won');
    expect(restoredWon.challengeStatus?.achievedMedal).toBe('bronze');

    // 5. isValidSavedParkState rejects sustainedHoldSec < 0 or > 30, accepts [0, 30]
    for (const badHold of [-1, 30.1, 31, 999]) {
      const badSave = structuredClone(emptySave);
      badSave.challengeStatus = {
        achievedMedal: 'none',
        sustainedHoldSec: badHold,
        keepPlayingAfterWin: false,
      };
      const norm = normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: { sandbox: null, challenges: { ch1_timber_creek: badSave } },
      });
      expect(norm!.activeSaves.challenges['ch1_timber_creek']).toBeUndefined();
    }
    for (const okHold of [0, 30]) {
      const okSave = structuredClone(emptySave);
      okSave.challengeStatus = {
        achievedMedal: 'none',
        sustainedHoldSec: okHold,
        keepPlayingAfterWin: false,
      };
      const norm = normalizeLoadedProfile({
        schemaVersion: 1,
        activeSaves: { sandbox: null, challenges: { ch1_timber_creek: okSave } },
      });
      expect(norm!.activeSaves.challenges['ch1_timber_creek']).toBeDefined();
    }
  });

  it('ignores invalid untyped medals in recordChallengeCompletion', () => {
    const base = createDefaultProfile();
    const afterInvalid = recordChallengeCompletion(
      base,
      'ch1_timber_creek',
      'platinum' as ChallengeMedal,
      3,
      500_000,
      7.5,
    );
    const rec = afterInvalid.challengeProgress['ch1_timber_creek'];
    expect(rec.bestMedal).toBe('none');
    expect(rec.bestMonthsToComplete).toBeNull();
    expect(rec.completedAtIso).toBeNull();

    // Existing bronze completion is not overwritten by an invalid medal
    const withBronze = recordChallengeCompletion(
      base,
      'ch1_timber_creek',
      'bronze',
      6,
      300_000,
      6.0,
    );
    const prevCompletedAt =
      withBronze.challengeProgress['ch1_timber_creek'].completedAtIso;
    expect(prevCompletedAt).not.toBeNull();

    const afterInvalidUpgrade = recordChallengeCompletion(
      withBronze,
      'ch1_timber_creek',
      'platinum' as ChallengeMedal,
      2,
      700_000,
      8.0,
    );
    const rec2 = afterInvalidUpgrade.challengeProgress['ch1_timber_creek'];
    expect(rec2.bestMedal).toBe('bronze');
    expect(rec2.bestMonthsToComplete).toBe(6);
    expect(rec2.completedAtIso).toBe(prevCompletedAt);
  });

  it('clamps brakeSpeedMph in normalizeBlueprintEntry and sanitizes minWaitSec/maxWaitSec in direct loadBlueprint', () => {
    // 1. normalizeBlueprintEntry clamps piece brakeSpeedMph to [4, 40] rounded integer
    const dirtyBp = structuredClone(STARTER_BLUEPRINTS[1]);
    dirtyBp.pieces = dirtyBp.pieces.map((p) => {
      if (p.type === 'brakes') return { ...p, brakeSpeedMph: 2 };
      if (p.type === 'block_brakes') return { ...p, brakeSpeedMph: 99 };
      return p;
    });
    // Also include a fractional value on a synthetic brake piece
    const brakeIdx = dirtyBp.pieces.findIndex((p) => p.type === 'brakes');
    expect(brakeIdx).toBeGreaterThanOrEqual(0);
    const fracBp = structuredClone(STARTER_BLUEPRINTS[1]);
    fracBp.id = 'bp_frac_brake';
    fracBp.pieces[brakeIdx] = { ...fracBp.pieces[brakeIdx], brakeSpeedMph: 15.6 };

    const normalized = normalizeLoadedProfile({
      schemaVersion: 1,
      blueprints: [dirtyBp, fracBp],
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.blueprints).toHaveLength(2);
    const outBrakes = normalized!.blueprints[0].pieces.filter(
      (p) => p.type === 'brakes',
    );
    const outBlockBrakes = normalized!.blueprints[0].pieces.filter(
      (p) => p.type === 'block_brakes',
    );
    expect(outBrakes.every((p) => p.brakeSpeedMph === 4)).toBe(true);
    expect(outBlockBrakes.every((p) => p.brakeSpeedMph === 40)).toBe(true);
    expect(normalized!.blueprints[1].pieces[brakeIdx].brakeSpeedMph).toBe(16);

    // 2. Direct GameWorld.loadBlueprint sanitizes invalid minWaitSec / maxWaitSec
    const world = new GameWorld({ infiniteMoney: false });
    const nanWaitBp = structuredClone(STARTER_BLUEPRINTS[1]);
    nanWaitBp.operatingConfig.minWaitSec = Number.NaN;
    nanWaitBp.operatingConfig.maxWaitSec = -5;
    const loaded1 = world.loadBlueprint(nanWaitBp);
    expect(loaded1.ok).toBe(true);
    if (!loaded1.ok) return;
    expect(loaded1.coaster.operatingConfig.minWaitSec).toBe(4);
    expect(loaded1.coaster.operatingConfig.maxWaitSec).toBe(4);

    // Opening should dispatch trains & serve guests cleanly (would hang at 0 if NaN leaked)
    expect(world.setRideStatus(loaded1.coaster.id, 'open').ok).toBe(true);
    world.setSimSpeed(4);
    advanceWorld(world, 60 / 4);
    expect(loaded1.coaster.economy.totalGuestsServed).toBeGreaterThan(0);

    // Also test minWaitSec > maxWaitSec and > 60/120 clamping on direct loadBlueprint
    const invertedWaitBp = structuredClone(STARTER_BLUEPRINTS[1]);
    invertedWaitBp.operatingConfig.minWaitSec = 90;
    invertedWaitBp.operatingConfig.maxWaitSec = 10;
    const loaded2 = world.loadBlueprint(invertedWaitBp);
    expect(loaded2.ok).toBe(true);
    if (!loaded2.ok) return;
    expect(loaded2.coaster.operatingConfig.minWaitSec).toBe(60);
    expect(loaded2.coaster.operatingConfig.maxWaitSec).toBe(60);
  });

  it('resets buildState (placementOrigin, selectedPieceType, chainLift) when demolishing the last coaster', () => {
    const world = new GameWorld();
    const created = world.createCoaster('corkscrew', 'Edge Builder');
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    world.setBuildOrigin(28, 14, 4, 0);
    world.setSelectedPieceType('station');
    for (let i = 0; i < 3; i++) {
      expect(world.placeSelectedPiece().ok).toBe(true);
    }
    world.setSelectedPieceType('flat_to_up1');
    world.setChainLift(true);
    expect(world.buildState.placementOrigin).not.toBeNull();
    expect(world.buildState.selectedPieceType).toBe('flat_to_up1');
    expect(world.buildState.chainLift).toBe(true);

    const demo = world.demolishCoaster(created.coaster.id);
    expect(demo.ok).toBe(true);
    expect(world.selectedCoasterId).toBeNull();
    expect(world.buildState.placementOrigin).toBeNull();
    expect(world.buildState.selectedPieceType).toBe('station');
    expect(world.buildState.chainLift).toBe(false);
  });
});
