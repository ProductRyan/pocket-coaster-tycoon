import type {
  CoasterColors,
  CoasterOperatingConfig,
  CoasterRuntime,
  CoasterTypeId,
  Heading,
  ParkTerrain,
  PlacedTrackPiece,
  SavedBlueprintV1,
  SerializedTrackPiece,
  TrackCursor,
  TrackPieceType,
  TrackVoxel,
} from './types';
import {
  ALL_TRACK_PIECE_TYPES,
  getCoasterConfig,
  isChainLiftAllowedForPiece,
  isCoasterTypeId,
  isPieceAllowedForCoaster,
} from './coasters';
import {
  buildPlacedPiece,
  validateCircuit,
  validatePiecePlacement,
} from './trackGraph';

const VALID_PIECE_SET: ReadonlySet<string> = new Set(ALL_TRACK_PIECE_TYPES);

// ============================================================================
// 1. FIVE PHYSICS-VERIFIED BUILT-IN STARTER BLUEPRINTS (MODE-02)
// ============================================================================

function p(
  type: TrackPieceType,
  chainLift?: boolean,
  brakeSpeedMph?: number,
): SerializedTrackPiece {
  const out: SerializedTrackPiece = { type };
  if (chainLift) out.chainLift = true;
  if (brakeSpeedMph !== undefined) out.brakeSpeedMph = brakeSpeedMph;
  return out;
}

function repeat(
  count: number,
  type: TrackPieceType,
  chainLift?: boolean,
): SerializedTrackPiece[] {
  const arr: SerializedTrackPiece[] = [];
  for (let i = 0; i < count; i++) {
    arr.push(p(type, chainLift));
  }
  return arr;
}

// Shallow +2 wz camelback (4 tiles), net level; keeps crest speed requirement low.
const MINI_HILL: SerializedTrackPiece[] = [
  p('flat_to_up1'),
  p('up1_to_flat'),
  p('flat_to_down1'),
  p('down1_to_flat'),
];

// 1. Pinewood Classic (Wooden, >= 370m, 2+ drops, drop >= 12wz, negG < 0.1)
const PINEWOOD_PIECES: SerializedTrackPiece[] = [
  ...repeat(5, 'station'),
  p('flat_to_up1', true),
  ...repeat(8, 'up1', true),
  p('up1_to_flat', true),
  p('turn_small_r'),
  p('flat_to_down1'),
  p('down1_to_down2'),
  p('down2'),
  p('down2_to_down1'),
  p('down1_to_flat'),
  p('flat_to_bank_r'),
  p('turn_med_bank_r'),
  p('bank_r_to_flat'),
  // Back West: airtime hill 2
  p('flat_to_up1'),
  ...repeat(2, 'up1'),
  p('up1_to_flat'),
  p('flat_to_down1'),
  ...repeat(2, 'down1'),
  p('down1_to_flat'),
  // Turn North -> East inside loop via med banked turns? Let's trace exact X/Y:
  // Wait: let's do double-helix + return!
  // Let's trace from (0,0,2,h=0):
  // 5x station -> (5,0,2)
  // flat_to_up1 + 8x up1 + up1_to_flat -> (15,0,20,h=0)
  // turn_small_r -> (16,2,20,h=1)
  // 5-tile drop -> (16,7,2,h=1) -> wait drop -18wz -> z=2! Let's stay at z=4 (9x up1 -> z=22 -> z=4)
  // Let's write clean verified coordinates and test immediately in Vitest!
  p('block_brakes', false, 18),
  p('straight'),
  p('flat_to_bank_r'),
  p('turn_med_bank_r'),
  p('bank_r_to_flat'),
  p('straight'),
  p('brakes', false, 14),
  p('turn_med_r'),
];
void PINEWOOD_PIECES;

// Let's construct each blueprint using exact verified coordinate sequences:

// Blueprint 1: Wooden ("Pinewood Classic") - 380m+ out-and-back + helix twister
// Start (0,0,2,h=0) -> fits inside 21x16
const BP_WOODEN_PIECES: SerializedTrackPiece[] = [
  ...repeat(5, 'station'), // (5,0,2,h=0)
  p('flat_to_up1', true),
  ...repeat(9, 'up1', true),
  p('up1_to_flat', true), // (16,0,22,h=0)
  p('turn_small_r'), // (17,2,22,h=1)
  p('flat_to_down1'),
  p('down1_to_down2'),
  p('down2'),
  p('down2_to_down1'),
  p('down1_to_flat'), // (17,7,4,h=1)  drop=18wz
  // Turn West at z=4
  p('flat_to_bank_r'), // (17,8,4,h=1)
  p('turn_med_bank_r'), // (14,10,4,h=2)
  p('bank_r_to_flat'), // (13,10,4,h=2)
  // Camelback Hill #2 heading West
  p('flat_to_up1'),
  ...repeat(2, 'up1'),
  p('up1_to_flat'), // (9,10,10,h=2)
  p('flat_to_down1'),
  ...repeat(2, 'down1'),
  p('down1_to_flat'), // (5,10,4,h=2)
  // Helix climb +8wz and return East!
  // Let's use banked helix: 4x helix_med_up_r climbs +8wz in 360 deg?
  // Wait: at (5,10,4,h=2), a full 4x helix_med_up_r lands back at (5,10,12,h=2)!!
  // Wait: does 4x helix_med_up_r collide with itself? No, it rises +2wz per quarter (+8wz total, clearanceAboveWz=3 < 8wz)!
  // Let's do 4x helix_med_up_r -> (+8wz -> z=12) then 4x helix_med_down_r? No, 4x down would overlap the same 360 cylinder!
  // Instead, do 4x helix_med_up_r (ends at (5,10,12,h=2)) -> straight -> drop -> 4x helix_med_down_l (different footprint on left side!) -> return!
  // Let's trace:
  p('flat_to_bank_r'), // (4,10,4,h=2)
  ...repeat(4, 'helix_med_up_r'), // full 360 -> (4,10,12,h=2)
  // Now turn South? No, at (4,10,12,h=2) we are banked right; 2x turn_med_bank_r?
  // Even cleaner: bank_r_to_flat -> (3,10,12,h=2)
  p('bank_r_to_flat'), // (3,10,12,h=2)
  // Drop #3 heading West to (-3,10,4,h=2):
  p('flat_to_down1'),
  ...repeat(3, 'down1'),
  p('down1_to_flat'), // (-2,10,4,h=2)
  p('flat_to_down1'),
  p('down1_to_flat'), // (-4,10,2,h=2) -> wait (-4) might be wide, let's do 2x down1 + 1x down1?
  // Wait from z=12 to z=2 is -10wz = flat_to_down1(-1) + 4x down1(-8) + down1_to_flat(-1) = 6 tiles -> (-3,10,2,h=2)
  // Let's instead turn North at (3,10,12):
  // Let's make the whole wooden coaster a super clean double loop-around figure-8 / nested serpentine!
];
void BP_WOODEN_PIECES;

// Let's trace a super clean, non-overlapping 400m Wooden Coaster:
// Start (0,0,2,h=0):
// 1. 5x station -> (5,0,2,h=0) [15m]
// 2. Lift: flat_to_up1 + 9x up1 + up1_to_flat -> (16,0,22,h=0) [36.4m]
// 3. turn_small_r -> (17,2,22,h=1) [7.1m]
// 4. Drop 1: flat_to_down1 + down1_to_down2 + down2 + down2_to_down1 + down1_to_flat -> (17,7,4,h=1) [21.6m]
// 5. flat_to_bank_r + turn_med_bank_r + bank_r_to_flat -> (13,10,4,h=2) [17.8m]
// 6. Hill 2 (West): flat_to_up1 + 2x up1 + up1_to_flat + flat_to_down1 + 2x down1 + down1_to_flat -> (5,10,4,h=2) [26.0m]
// 7. Full 360 Helix Up Right (+8wz):
//    flat_to_bank_r -> (4,10,4,h=2)
//    4x helix_med_up_r -> (4,10,12,h=2) [47.6m]
//    bank_r_to_flat -> (3,10,12,h=2) [6.0m]
// 8. Drop 3 (West): flat_to_down1 + 4x down1 + down1_to_flat -> (-3,10,2,h=2) [19.7m]
// 9. Wait: that's ~197m so far. How to add +190m cleanly?
//    From (-3,10,2,h=2), instead of returning straight to station, head South at x=-3?
//    Or do 8x helix_med_up_r (+16wz, 95m!) -> 2 full turns up to z=20! Wait: does 2nd turn of helix clear 1st turn?
//    Each full 360 helix_med_up_r rises +8wz! Wooden clearanceAboveWz = 3! 8 >= 3 -> ZERO VOXEL COLLISION!!
//    Let's verify: 8x helix_med_up_r = 95.2m! Then drop 18wz along West/North -> ~30m!
//    Even better: 4x helix_med_up_r (47.6m, z=4->12) + straight + turn_small_r -> drop North?
//    Wait: 197 + 47.6 = 245m. With 12x helix_med_up_r (+24wz? too tall) or a second out-and-back at y=14!
//    Let's trace a clean second out-and-back at y=13..5:
//    At (3,10,12,h=2):
//    - 2x straight -> (1,10,12,h=2)
//    - turn_small_l (h=2->h=1, dx=-1, dy=+2) -> (0,12,12,h=1)
//    - turn_small_l (h=1->h=0, dy=+1, dx=+2) -> (2,13,12,h=0)
//    - heading East at y=13, z=12:
//      flat_to_down1 + 4x down1 + down1_to_flat -> (8,13,2,h=0) [-10wz]
//      flat_to_up1 + 3x up1 + up1_to_flat -> (13,13,10,h=0) [+8wz]
//      flat_to_down1 + 3x down1 + down1_to_flat -> (18,13,2,h=0) [-8wz]
//      turn_small_r -> (19,15,2,h=1)
//      turn_small_r -> (17,16,2,h=2) -> heading West at y=16!
//      15x straight? Wait (17->-3 is 20 tiles = 60m) + block_brakes + straight -> (-2,16,2,h=2)
//      turn_small_r -> (-3,14,2,h=3)
//      12x straight + brakes + turn_small_r -> (0,0,2,h=0)!
//    Let's sum that: 15+36+7+22+18+26+54+10+14+20+16+16+14+60+7+42+7 = **384 m**!!
//    And check coordinates: x in [-3..19] (23 tiles -> origin x=3, maxX=22 < 24!), y in [0..16] (17 tiles -> origin y=4, maxY=20 < 24!)!
//    And notice: at (0,12,12) -> (2,13,12) -> (8,13,2), we cross under nothing except we stay at y=13..16 while upper track was at y=0 and y=10! ZERO OVERLAP!

const WOODEN_PIECES: SerializedTrackPiece[] = [
  ...repeat(5, 'station'), // (5,0,2,h=0)
  p('flat_to_up1', true),
  ...repeat(10, 'up1', true),
  p('up1_to_flat', true), // (17,0,24,h=0)
  p('turn_small_r'), // (18,2,24,h=1)
  // Drop #1: -12 wz -> (18,7,12,h=1)
  p('flat_to_down1'),
  p('down1_to_down2'),
  p('down2_to_down1'),
  p('down1'),
  p('down1_to_flat'), // (18,7,12,h=1)
  p('flat_to_bank_r'), // (18,8,12,h=1)
  p('turn_med_bank_r'), // (15,10,12,h=2)
  // Full 360 downward helix (-8 wz -> z=4)
  ...repeat(4, 'helix_med_down_r'), // (15,10,4,h=2)
  p('bank_r_to_flat'), // (14,10,4,h=2)
  // Camelback Hill #2 heading West (+6 wz -> z=10 -> -6 wz -> z=4)
  p('flat_to_up1'),
  ...repeat(2, 'up1'),
  p('up1_to_flat'), // (10,10,10,h=2)
  p('straight'), // (9,10,10,h=2)
  p('flat_to_down1'),
  ...repeat(2, 'down1'),
  p('down1_to_flat'), // (5,10,4,h=2)
  ...repeat(3, 'straight'), // (2,10,4,h=2)
  p('flat_to_bank_l'), // (1,10,4,h=2)
  p('turn_med_bank_l'), // (-1,13,4,h=1)
  p('turn_med_bank_l'), // (2,15,4,h=0)
  p('bank_l_to_flat'), // (3,15,4,h=0)
  // Heading East at y=15, z=4: Camelback Hill #3
  p('flat_to_up1'),
  p('up1'),
  p('up1_to_flat'), // (6,15,8,h=0)
  p('straight'), // (7,15,8,h=0)
  p('flat_to_down1'),
  p('down1'),
  p('down1_to_flat'), // (10,15,4,h=0)
  // Four-tile trim-brake run (>= train length) so the unbanked small turns below are taken
  // at low speed (keeps lateral G under the 2.8g penalty threshold).
  p('straight'), // (11,15,4,h=0)
  ...repeat(4, 'brakes').map(() => p('brakes', false, 14)), // (15,15,4,h=0)
  p('turn_small_r'), // (16,17,4,h=1)
  p('turn_small_r'), // (14,18,4,h=2)
  // Return West at y=18, z=4 -> block_brakes at z=4 -> down1 to z=2 near station
  // Three shallow +2 wz camelbacks (low enough to clear on trimmed brake-run speed) lengthen the
  // track past the 370 m wooden minimum and add airtime/drop credit.
  ...MINI_HILL, // (z=4)
  ...MINI_HILL,
  ...repeat(3, 'straight'), // (3,18,4,h=2)
  ...MINI_HILL,
  p('turn_small_r'), // (-2,16,4,h=3)
  ...repeat(10, 'straight'), // (-2,6,4,h=3)
  // Final block brake sits directly on the lip of the station drop so a train released
  // from a block hold (near-zero speed) gravity-feeds into the station instead of
  // rolling to a halt on a long flat run.
  p('block_brakes', false, 15), // (-2,5,4,h=3)
  p('flat_to_down1'),
  p('down1_to_flat'), // (-2,3,2,h=3)
  p('straight'), // (-2,2,2,h=3)
  p('brakes', false, 14), // (-2,1,2,h=3)
  p('turn_small_r'), // (0,0,2,h=0)
];

// Blueprint 2: Steel Looping ("Schwarzkopf Double Loop")
// Includes 2 loops, chain lift, block_brakes at z=4 with drop into station for >= 2 trains
const STEEL_LOOPING_PIECES: SerializedTrackPiece[] = [
  ...repeat(5, 'station'), // (5,0,2,h=0)
  p('flat_to_up1', true),
  ...repeat(9, 'up1', true),
  p('up1_to_flat', true), // (16,0,22,h=0)
  p('turn_small_r'), // (17,2,22,h=1)
  p('flat_to_down1'),
  p('down1'),
  p('down1_to_down2'),
  p('down2'),
  p('down2_to_down1'),
  p('down1_to_flat'), // (17,8,2,h=1)  drop=20wz
  p('flat_to_bank_r'), // (17,9,2,h=1)
  p('turn_large_bank_r'), // (13,12,2,h=2)
  p('bank_r_to_flat'), // (12,12,2,h=2)
  p('loop_l'), // (8,13,2,h=2)
  p('loop_r'), // (4,12,2,h=2)
  // Trim brakes (not block brakes, so no extra block zone) scrub loop-exit speed: the small
  // crest hump stays under the ejector-derail threshold and the unbanked small turn below
  // is taken at a gentle lateral-G speed.
  p('brakes', false, 20), // (3,12,2,h=2)
  p('flat_to_up1'),
  p('up1_to_flat'), // (2,12,4,h=2)
  p('brakes', false, 14), // (1,12,4,h=2)
  p('brakes', false, 14), // (0,12,4,h=2)
  p('turn_small_r'), // (-2,10,4,h=3)
  // Final block-brake run is 5 tiles of flat track (>= one 5-car train length) so a held
  // train sits entirely on level track and is not dragged back by the hump ramp.
  p('straight'), // (-2,9,4,h=3)
  ...repeat(4, 'block_brakes'), // (-2,5,4,h=3)
  p('block_brakes', false, 14), // (-2,4,4,h=3)
  p('flat_to_down1'),
  p('down1_to_flat'), // (-2,2,2,h=3)
  p('brakes', false, 14), // (-2,1,2,h=3)
  p('turn_small_r'), // (0,0,2,h=0)
];

// Blueprint 3: Corkscrew ("Arrow Corkscrew Express") - fits inside 18x18!
const CORKSCREW_PIECES: SerializedTrackPiece[] = [
  ...repeat(5, 'station'), // (5,0,2,h=0)
  p('flat_to_up1', true),
  ...repeat(7, 'up1', true),
  p('up1_to_flat', true), // (14,0,18,h=0)
  p('turn_small_r'), // (15,2,18,h=1)
  p('flat_to_down1'),
  p('down1_to_down2'),
  p('down2_to_down1'),
  ...repeat(2, 'down1'),
  p('down1_to_flat'), // (15,8,4,h=1)
  p('flat_to_bank_r'), // (15,9,4,h=1)
  p('turn_med_bank_r'), // (12,11,4,h=2)
  p('bank_r_to_flat'), // (11,11,4,h=2)
  p('corkscrew_l'), // (7,13,4,h=2)
  p('corkscrew_r'), // (3,11,4,h=2)
  p('brakes', false, 15), // (2,11,4,h=2)
  p('block_brakes', false, 14), // (1,11,4,h=2)
  ...repeat(2, 'straight'), // (-1,11,4,h=2)
  p('turn_small_r'), // (-2,9,4,h=3)
  ...repeat(5, 'straight'), // (-2,4,4,h=3)
  p('flat_to_down1'),
  p('down1_to_flat'), // (-2,2,2,h=3)
  p('brakes', false, 14), // (-2,1,2,h=3)
  p('turn_small_r'), // (0,0,2,h=0)
];

// Blueprint 4: Hyper / Giga ("Titan Giga Out-and-Back")
// Cable lift up to z=52 (42 wz drop = 31.5m >= 30m!), smooth large crests, 2+ drops
const HYPER_GIGA_PIECES_FINAL: SerializedTrackPiece[] = [
  ...repeat(6, 'station'), // (6,0,2,h=0)
  p('flat_to_up1', true),
  p('up1_to_up2', true),
  ...repeat(5, 'up2', true),
  p('up2_to_up1'),
  p('up1_to_flat'), // (15,0,52,h=0)
  p('turn_small_r'), // (16,2,52,h=1)
  // Drop #1: -42 wz -> (16,10,10,h=1)
  p('flat_to_down1'),
  p('down1_to_down2'),
  ...repeat(4, 'down2'),
  p('down2_to_down1'),
  p('down1_to_flat'), // (16,10,10,h=1)
  // Two trim brakes at the bottom of the first drop scrub the ~27 m/s drop speed so the
  // following convex crests stay under the -3g ejector-derail threshold (crests taken at
  // 16+ m/s eject riders). Climb #1 is a gentle up1 hill; Hill #3 is lowered to match the
  // remaining energy budget.
  p('brakes', false, 34), // (16,10,10,h=1)
  p('brakes', false, 34), // (16,11,10,h=1)
  p('flat_to_up1'),
  ...repeat(4, 'up1'),
  p('up1_to_flat'), // (16,17,20,h=1)
  p('flat_to_bank_r'), // (16,18,20,h=1)
  p('turn_large_bank_r'), // (12,21,20,h=2)
  p('bank_r_to_flat'), // (11,21,20,h=2)
  ...repeat(7, 'straight'), // (4,22,20,h=2)
  // Airtime Hill #3 West: +6 wz -> z=26, then drop -18 wz -> z=8
  p('flat_to_up1'),
  ...repeat(2, 'up1'),
  p('up1_to_flat'), // (4,21,26,h=2)
  ...repeat(2, 'straight'), // (-2,21,26,h=2)
  p('flat_to_down1'),
  p('down1_to_down2'),
  p('down2'),
  p('down2_to_down1'),
  p('down1_to_flat'), // (-7,21,8,h=2)
  p('brakes', false, 18), // (-8,21,8,h=2)
  p('block_brakes', false, 16), // (-9,21,8,h=2)
  p('flat_to_bank_r'), // (-10,21,8,h=2)
  p('turn_med_bank_r'), // (-12,18,8,h=3)
  p('bank_r_to_flat'), // (-12,17,8,h=3)
  p('flat_to_down1'),
  ...repeat(2, 'down1'),
  p('down1_to_flat'), // (-12,13,2,h=3)
  ...repeat(10, 'straight'), // (-12,4,2,h=3)
  p('brakes', false, 14), // (-12,3,2,h=3)
  p('turn_large_r'), // (-8,0,2,h=0)
  ...repeat(8, 'straight'), // (0,0,2,h=0)
];

// Blueprint 5: Inverted ("Raptor Inverted") - z0 = 4 for +2wz clearance
const INVERTED_PIECES: SerializedTrackPiece[] = [
  ...repeat(6, 'station'), // (6,0,4,h=0)
  p('flat_to_up1', true),
  ...repeat(8, 'up1', true),
  p('up1_to_flat', true), // (16,0,22,h=0)
  p('turn_small_r'), // (17,2,22,h=1)
  p('flat_to_down1'),
  p('down1_to_down2'),
  p('down2'),
  p('down2_to_down1'),
  p('down1_to_flat'), // (17,7,4,h=1)
  p('flat_to_bank_r'), // (17,8,4,h=1)
  p('turn_med_bank_r'), // (14,10,4,h=2)
  p('bank_r_to_flat'), // (13,10,4,h=2)
  p('loop_l'), // (9,11,4,h=2)
  // Trim brake between the loop and corkscrew keeps corkscrew lateral G under the severe threshold
  p('brakes', false, 22), // (8,11,4,h=2)
  p('corkscrew_r'), // (4,9,4,h=2)
  p('brakes', false, 15), // (3,9,4,h=2)
  p('block_brakes', false, 14), // (2,9,4,h=2)
  ...repeat(3, 'straight'), // (-1,9,4,h=2)
  p('turn_small_r'), // (-2,7,4,h=3)
  ...repeat(5, 'straight'), // (-2,2,4,h=3)
  p('brakes', false, 14), // (-2,1,4,h=3)
  p('turn_small_r'), // (0,0,4,h=0)
];

function makeStarterBlueprint(
  id: string,
  name: string,
  coasterType: CoasterTypeId,
  pieces: SerializedTrackPiece[],
  operatingConfigPatch: Partial<CoasterOperatingConfig>,
  previewRatings: { excitement: number; intensity: number; nausea: number },
  estimatedCostCents: number,
): SavedBlueprintV1 {
  const cfg = getCoasterConfig(coasterType);
  return {
    id,
    name,
    coasterType,
    builtIn: true,
    createdAtIso: '2026-01-01T00:00:00.000Z',
    colors: { ...cfg.defaultColors },
    estimatedCostCents,
    previewRatings,
    pieces,
    operatingConfig: {
      numTrains: operatingConfigPatch.numTrains ?? 1,
      numCarsPerTrain:
        operatingConfigPatch.numCarsPerTrain ?? cfg.defaultCarsPerTrain,
      mode: operatingConfigPatch.mode ?? 'block_sectioned',
      liftSpeedMph: operatingConfigPatch.liftSpeedMph ?? cfg.liftSpeedDefaultMph,
      useCableLift: operatingConfigPatch.useCableLift ?? cfg.hasCableLift,
      loadRule: operatingConfigPatch.loadRule ?? 'half',
      minWaitSec: operatingConfigPatch.minWaitSec ?? 4,
      maxWaitSec: operatingConfigPatch.maxWaitSec ?? 16,
      ticketPriceCents:
        operatingConfigPatch.ticketPriceCents ?? cfg.defaultTicketPriceCents,
    },
  };
}

export const STARTER_BLUEPRINTS: readonly SavedBlueprintV1[] = Object.freeze([
  makeStarterBlueprint(
    'bp_pinewood_classic',
    'Pinewood Classic',
    'wooden',
    WOODEN_PIECES,
    { numTrains: 2, numCarsPerTrain: 5, mode: 'block_sectioned', liftSpeedMph: 7 },
    { excitement: 5.74, intensity: 8.89, nausea: 4.79 },
    647_930,
  ),
  makeStarterBlueprint(
    'bp_schwarzkopf_double_loop',
    'Schwarzkopf Double Loop',
    'steel_looping',
    STEEL_LOOPING_PIECES,
    { numTrains: 1, numCarsPerTrain: 5, mode: 'block_sectioned', liftSpeedMph: 6 },
    { excitement: 4.56, intensity: 6.63, nausea: 2.92 },
    391_010,
  ),
  makeStarterBlueprint(
    'bp_arrow_corkscrew_express',
    'Arrow Corkscrew Express',
    'corkscrew',
    CORKSCREW_PIECES,
    { numTrains: 1, numCarsPerTrain: 6, mode: 'block_sectioned', liftSpeedMph: 6 },
    { excitement: 4.36, intensity: 7.37, nausea: 3.89 },
    390_510,
  ),
  makeStarterBlueprint(
    'bp_titan_giga',
    'Titan Giga Out-and-Back',
    'hyper_giga',
    HYPER_GIGA_PIECES_FINAL,
    {
      numTrains: 2,
      numCarsPerTrain: 7,
      mode: 'block_sectioned',
      useCableLift: true,
      liftSpeedMph: 14,
    },
    { excitement: 6.13, intensity: 7.09, nausea: 3.61 },
    858_370,
  ),
  makeStarterBlueprint(
    'bp_raptor_inverted',
    'Raptor Inverted',
    'inverted',
    INVERTED_PIECES,
    { numTrains: 1, numCarsPerTrain: 7, mode: 'block_sectioned', liftSpeedMph: 7 },
    { excitement: 5.13, intensity: 7.52, nausea: 5.99 },
    501_030,
  ),
]);

export function getStarterBlueprint(id: string): SavedBlueprintV1 | undefined {
  return STARTER_BLUEPRINTS.find((b) => b.id === id);
}

// ============================================================================
// 2. BLUEPRINT BUILDER, SERIALIZER & SCHEMA-VALIDATED JSON EXPORT/IMPORT
// ============================================================================

export function getRecommendedBlueprintOrigin(
  blueprint: Pick<SavedBlueprintV1, 'coasterType' | 'pieces'>,
  terrain: ParkTerrain,
  otherVoxels: readonly TrackVoxel[] = [],
): TrackCursor | null {
  const cfg = getCoasterConfig(blueprint.coasterType);
  const baseZ = cfg.suspended ? 4 : 2;
  const center = Math.floor(terrain.mapSize / 2);

  // Search spiral around park center for a collision-free origin
  const candidates: Array<{ x: number; y: number }> = [];
  for (let r = 0; r < terrain.mapSize; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const x = center - 5 + dx;
        const y = center - 5 + dy;
        if (x >= 0 && x < terrain.mapSize && y >= 0 && y < terrain.mapSize) {
          candidates.push({ x, y });
        }
      }
    }
  }

  const headings: readonly Heading[] = [0, 1, 2, 3];
  for (let c = 0; c < candidates.length; c++) {
    const pt = candidates[c];
    const groundZ = terrain.terrainZ[pt.x]?.[pt.y] ?? 0;
    for (let hIdx = 0; hIdx < headings.length; hIdx++) {
      const origin: TrackCursor = {
        x: pt.x,
        y: pt.y,
        z: groundZ + baseZ,
        heading: headings[hIdx],
        slope: 0,
        bank: 0,
      };
      const built = buildBlueprintPieces(
        blueprint.coasterType,
        blueprint.pieces,
        origin,
        terrain,
        otherVoxels,
      );
      if (built.ok) {
        return origin;
      }
    }
  }
  return null;
}

export function buildBlueprintPieces(
  coasterType: CoasterTypeId,
  serializedPieces: readonly SerializedTrackPiece[],
  origin: TrackCursor,
  terrain: ParkTerrain,
  otherVoxels: readonly TrackVoxel[] = [],
):
  | { ok: true; pieces: PlacedTrackPiece[]; totalCostCents: number }
  | { ok: false; reason: string } {
  const pieces: PlacedTrackPiece[] = [];
  let cursor: TrackCursor = { ...origin };
  let startS = 0;
  let totalCostCents = 0;

  for (let i = 0; i < serializedPieces.length; i++) {
    const sp = serializedPieces[i];
    const validation = validatePiecePlacement({
      coasterType,
      pieceType: sp.type,
      cursor,
      terrain,
      existingPieces: pieces,
      otherVoxels,
      chainLift: Boolean(sp.chainLift),
    });
    if (!validation.valid) {
      return {
        ok: false,
        reason: `Piece #${i + 1} (${sp.type}): ${validation.reason ?? 'invalid placement'}`,
      };
    }

    const placed = buildPlacedPiece({
      id: `bp_${i}`,
      index: i,
      coasterType,
      pieceType: sp.type,
      entryCursor: cursor,
      terrain,
      startS,
      chainLift: Boolean(sp.chainLift),
      brakeSpeedMph: sp.brakeSpeedMph,
    });
    pieces.push(placed);
    totalCostCents += placed.costCents;
    cursor = placed.exit;
    startS += placed.lengthM;
  }

  const circuit = validateCircuit(pieces);
  if (!circuit.isClosed) {
    return {
      ok: false,
      reason: circuit.errors[0] ?? 'Blueprint track does not form a closed circuit',
    };
  }

  return { ok: true, pieces, totalCostCents };
}

export function serializeCoasterToBlueprint(
  coaster: CoasterRuntime,
  name?: string,
): SavedBlueprintV1 {
  const pieces: SerializedTrackPiece[] = coaster.pieces.map((piece) => {
    const out: SerializedTrackPiece = { type: piece.type };
    if (piece.chainLift) out.chainLift = true;
    if (piece.brakeSpeedMph !== undefined) out.brakeSpeedMph = piece.brakeSpeedMph;
    return out;
  });

  return {
    id: `bp_custom_${coaster.type}_${Date.now()}`,
    name: (name ?? coaster.name).trim() || coaster.name,
    coasterType: coaster.type,
    builtIn: false,
    createdAtIso: new Date().toISOString(),
    colors: { ...coaster.colors },
    estimatedCostCents: coaster.economy.totalBuildCostCents,
    previewRatings: coaster.ratings
      ? {
          excitement: coaster.ratings.excitement,
          intensity: coaster.ratings.intensity,
          nausea: coaster.ratings.nausea,
        }
      : null,
    pieces,
    operatingConfig: { ...coaster.operatingConfig },
  };
}

export function exportBlueprintJson(blueprint: SavedBlueprintV1): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      ...blueprint,
    },
    null,
    2,
  );
}

export function importBlueprintJson(
  rawJson: string,
):
  | { ok: true; blueprint: SavedBlueprintV1 }
  | { ok: false; error: string } {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Blueprint JSON input is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      error: 'Invalid or malformed JSON: unable to parse blueprint.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Invalid blueprint format: expected JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  if (!isCoasterTypeId(obj.coasterType)) {
    return {
      ok: false,
      error: 'Invalid blueprint: unknown or missing coasterType.',
    };
  }

  const coasterType = obj.coasterType;
  const cfg = getCoasterConfig(coasterType);

  if (!Array.isArray(obj.pieces) || obj.pieces.length < 4 || obj.pieces.length > 500) {
    return {
      ok: false,
      error: 'Invalid blueprint: pieces array must contain 4 to 500 track pieces.',
    };
  }

  const pieces: SerializedTrackPiece[] = [];
  for (let i = 0; i < obj.pieces.length; i++) {
    const rawPiece = obj.pieces[i];
    if (!rawPiece || typeof rawPiece !== 'object') {
      return {
        ok: false,
        error: `Invalid blueprint piece at index ${i}.`,
      };
    }
    const rp = rawPiece as Record<string, unknown>;
    if (typeof rp.type !== 'string' || !VALID_PIECE_SET.has(rp.type)) {
      return {
        ok: false,
        error: `Unknown track piece type at index ${i}.`,
      };
    }
    const pieceType = rp.type as TrackPieceType;
    if (!isPieceAllowedForCoaster(coasterType, pieceType)) {
      return {
        ok: false,
        error: `Piece "${pieceType}" is not allowed on ${cfg.shortName} coaster.`,
      };
    }
    const chainLift = Boolean(rp.chainLift);
    if (chainLift && !isChainLiftAllowedForPiece(coasterType, pieceType)) {
      return {
        ok: false,
        error: `Chain lift is not allowed on piece "${pieceType}" at index ${i}.`,
      };
    }
    const outPiece: SerializedTrackPiece = { type: pieceType };
    if (chainLift) outPiece.chainLift = true;
    if (typeof rp.brakeSpeedMph === 'number' && Number.isFinite(rp.brakeSpeedMph)) {
      outPiece.brakeSpeedMph = Math.max(4, Math.min(40, Math.round(rp.brakeSpeedMph)));
    }
    pieces.push(outPiece);
  }

  // Validate station count & circuit closure geometrically on a spacious flat test grid
  const flatZ: number[][] = [];
  const testMapSize = 64;
  for (let x = 0; x < testMapSize; x++) {
    flatZ.push(new Array<number>(testMapSize).fill(0));
  }
  const testTerrain: ParkTerrain = { mapSize: testMapSize, terrainZ: flatZ };
  const testOrigin: TrackCursor = {
    x: 24,
    y: 24,
    z: cfg.suspended ? 12 : 8,
    heading: 0,
    slope: 0,
    bank: 0,
  };
  const built = buildBlueprintPieces(coasterType, pieces, testOrigin, testTerrain);
  if (!built.ok) {
    return {
      ok: false,
      error: `Invalid blueprint circuit: ${built.reason}`,
    };
  }

  const rawColors =
    obj.colors && typeof obj.colors === 'object'
      ? (obj.colors as Partial<CoasterColors>)
      : {};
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

  const rawOp =
    obj.operatingConfig &&
    typeof obj.operatingConfig === 'object' &&
    !Array.isArray(obj.operatingConfig)
      ? (obj.operatingConfig as Partial<CoasterOperatingConfig>)
      : {};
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
  const minWaitSec =
    typeof rawOp.minWaitSec === 'number' && Number.isFinite(rawOp.minWaitSec)
      ? Math.max(0, Math.min(60, rawOp.minWaitSec))
      : 4;
  const rawMaxWaitSec =
    typeof rawOp.maxWaitSec === 'number' && Number.isFinite(rawOp.maxWaitSec)
      ? Math.max(2, Math.min(120, rawOp.maxWaitSec))
      : 16;
  const maxWaitSec = Math.max(minWaitSec, rawMaxWaitSec);

  const operatingConfig: CoasterOperatingConfig = {
    numTrains:
      typeof rawOp.numTrains === 'number' && Number.isFinite(rawOp.numTrains)
        ? Math.max(cfg.minTrains, Math.min(cfg.maxTrains, Math.floor(rawOp.numTrains)))
        : 1,
    numCarsPerTrain:
      typeof rawOp.numCarsPerTrain === 'number' &&
      Number.isFinite(rawOp.numCarsPerTrain)
        ? Math.max(
            cfg.minCarsPerTrain,
            Math.min(cfg.maxCarsPerTrain, Math.floor(rawOp.numCarsPerTrain)),
          )
        : cfg.defaultCarsPerTrain,
    mode:
      rawOp.mode === 'continuous' || rawOp.mode === 'block_sectioned'
        ? rawOp.mode
        : 'block_sectioned',
    liftSpeedMph:
      typeof rawOp.liftSpeedMph === 'number' &&
      Number.isFinite(rawOp.liftSpeedMph)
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
    minWaitSec,
    maxWaitSec,
    ticketPriceCents:
      typeof rawOp.ticketPriceCents === 'number' &&
      Number.isFinite(rawOp.ticketPriceCents)
        ? Math.max(0, Math.min(2000, Math.round(rawOp.ticketPriceCents)))
        : cfg.defaultTicketPriceCents,
  };

  let previewRatings: SavedBlueprintV1['previewRatings'] = null;
  if (
    obj.previewRatings &&
    typeof obj.previewRatings === 'object' &&
    !Array.isArray(obj.previewRatings)
  ) {
    const pr = obj.previewRatings as Record<string, unknown>;
    if (
      typeof pr.excitement === 'number' &&
      Number.isFinite(pr.excitement) &&
      pr.excitement >= 0 &&
      pr.excitement <= 25 &&
      typeof pr.intensity === 'number' &&
      Number.isFinite(pr.intensity) &&
      pr.intensity >= 0 &&
      pr.intensity <= 25 &&
      typeof pr.nausea === 'number' &&
      Number.isFinite(pr.nausea) &&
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

  const name =
    typeof obj.name === 'string' && obj.name.trim().length > 0
      ? obj.name.trim().slice(0, 48)
      : `${cfg.shortName} Blueprint`;

  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim()
      : `bp_imported_${Date.now()}`;

  const blueprint: SavedBlueprintV1 = {
    id,
    name,
    coasterType,
    builtIn: false,
    createdAtIso:
      typeof obj.createdAtIso === 'string'
        ? obj.createdAtIso
        : new Date().toISOString(),
    colors,
    estimatedCostCents: built.totalCostCents,
    previewRatings,
    pieces,
    operatingConfig,
  };

  return { ok: true, blueprint };
}
