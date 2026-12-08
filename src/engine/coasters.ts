import type {
  CoasterConfig,
  CoasterTypeId,
  TrackPieceType,
} from './types';

// ============================================================================
// 1. SHARED WORLD SCALE & ECONOMIC CONSTANTS
// ============================================================================

export const WORLD_SCALE = Object.freeze({
  TILE_METERS: 3.0, // 1 grid tile = 3.0m (~10 ft)
  WZ_METERS: 0.75, // 1 wz = STEP_Z = 8 px = 0.75m (~2.5 ft)
  WZ_PER_LAND_STEP: 2, // 1 tiny-Z terrain step = 2 wz = 1.50m (5 ft)
  GRAVITY_MS2: 9.81, // Standard gravity (m/s^2)
  MPH_TO_MS: 0.44704, // Exact mph -> m/s conversion
  CAR_SPACING_M: 2.65, // Coupled car pitch (~0.88 tiles)
  RIDER_MASS_KG: 70, // Average guest mass (kg)
  PRICE_MODIFIER_DIVISOR: 65536, // OpenRCT2 fixed-point track price divisor (>> 16)
} as const);

// ============================================================================
// 2. CANONICAL 56 TRACK PIECE TYPES & OPENRCT2 PRICE MODIFIERS
// ============================================================================

export const ALL_TRACK_PIECE_TYPES: readonly TrackPieceType[] = Object.freeze([
  'station',
  'straight',
  'brakes',
  'block_brakes',
  'flat_to_up1',
  'up1',
  'up1_to_flat',
  'up1_to_up2',
  'up2',
  'up2_to_up1',
  'flat_to_down1',
  'down1',
  'down1_to_flat',
  'down1_to_down2',
  'down2',
  'down2_to_down1',
  'flat_to_bank_l',
  'flat_to_bank_r',
  'bank_straight_l',
  'bank_straight_r',
  'bank_l_to_flat',
  'bank_r_to_flat',
  'turn_small_l',
  'turn_small_r',
  'turn_small_bank_l',
  'turn_small_bank_r',
  'turn_med_l',
  'turn_med_r',
  'turn_med_bank_l',
  'turn_med_bank_r',
  'turn_large_l',
  'turn_large_r',
  'turn_large_bank_l',
  'turn_large_bank_r',
  'turn_small_up1_l',
  'turn_small_up1_r',
  'turn_small_down1_l',
  'turn_small_down1_r',
  'turn_med_up1_l',
  'turn_med_up1_r',
  'turn_med_down1_l',
  'turn_med_down1_r',
  's_bend_l',
  's_bend_r',
  'helix_small_up_l',
  'helix_small_up_r',
  'helix_small_down_l',
  'helix_small_down_r',
  'helix_med_up_l',
  'helix_med_up_r',
  'helix_med_down_l',
  'helix_med_down_r',
  'loop_l',
  'loop_r',
  'corkscrew_l',
  'corkscrew_r',
] as const);

/** Exact OpenRCT2 fixed-point integer track price modifiers (divisor = 65536). */
export const TRACK_PIECE_PRICE_MODIFIERS: Readonly<Record<TrackPieceType, number>> =
  Object.freeze({
    station: 98304,
    straight: 65536,
    brakes: 90112,
    block_brakes: 94208,
    flat_to_up1: 73728,
    up1: 79872,
    up1_to_flat: 73728,
    up1_to_up2: 96256,
    up2: 114688,
    up2_to_up1: 96256,
    flat_to_down1: 73728,
    down1: 79872,
    down1_to_flat: 73728,
    down1_to_down2: 96256,
    down2: 114688,
    down2_to_down1: 96256,
    flat_to_bank_l: 69632,
    flat_to_bank_r: 69632,
    bank_straight_l: 69632,
    bank_straight_r: 69632,
    bank_l_to_flat: 69632,
    bank_r_to_flat: 69632,
    turn_small_l: 154415,
    turn_small_r: 154415,
    turn_small_bank_l: 164065,
    turn_small_bank_r: 164065,
    turn_med_l: 257359,
    turn_med_r: 257359,
    turn_med_bank_l: 273443,
    turn_med_bank_r: 273443,
    turn_large_l: 360302,
    turn_large_r: 360302,
    turn_large_bank_l: 382820,
    turn_large_bank_r: 382820,
    turn_small_up1_l: 270226,
    turn_small_up1_r: 270226,
    turn_small_down1_l: 270226,
    turn_small_down1_r: 270226,
    turn_med_up1_l: 313656,
    turn_med_up1_r: 313656,
    turn_med_down1_l: 313656,
    turn_med_down1_r: 313656,
    s_bend_l: 229376,
    s_bend_r: 229376,
    helix_small_up_l: 164096,
    helix_small_up_r: 164096,
    helix_small_down_l: 164096,
    helix_small_down_r: 164096,
    helix_med_up_l: 273539,
    helix_med_up_r: 273539,
    helix_med_down_l: 273539,
    helix_med_down_r: 273539,
    loop_l: 491520,
    loop_r: 491520,
    corkscrew_l: 458752,
    corkscrew_r: 458752,
  });

// ============================================================================
// 3. ALLOWED PIECE PARTITIONS & CHAIN LIFT RULES
// ============================================================================

const BASE_ALLOWED_PIECES: readonly TrackPieceType[] = Object.freeze([
  'station',
  'straight',
  'brakes',
  'block_brakes',
  'flat_to_up1',
  'up1',
  'up1_to_flat',
  'up1_to_up2',
  'up2',
  'up2_to_up1',
  'flat_to_down1',
  'down1',
  'down1_to_flat',
  'down1_to_down2',
  'down2',
  'down2_to_down1',
  'flat_to_bank_l',
  'flat_to_bank_r',
  'bank_straight_l',
  'bank_straight_r',
  'bank_l_to_flat',
  'bank_r_to_flat',
  'turn_small_l',
  'turn_small_r',
  'turn_small_bank_l',
  'turn_small_bank_r',
  'turn_med_l',
  'turn_med_r',
  'turn_med_bank_l',
  'turn_med_bank_r',
  'turn_large_l',
  'turn_large_r',
  'turn_large_bank_l',
  'turn_large_bank_r',
  'turn_small_up1_l',
  'turn_small_up1_r',
  'turn_small_down1_l',
  'turn_small_down1_r',
  'turn_med_up1_l',
  'turn_med_up1_r',
  'turn_med_down1_l',
  'turn_med_down1_r',
  's_bend_l',
  's_bend_r',
  'helix_med_up_l',
  'helix_med_up_r',
  'helix_med_down_l',
  'helix_med_down_r',
]);

const HELIX_SMALL_PIECES: readonly TrackPieceType[] = Object.freeze([
  'helix_small_up_l',
  'helix_small_up_r',
  'helix_small_down_l',
  'helix_small_down_r',
]);

const LOOP_PIECES: readonly TrackPieceType[] = Object.freeze([
  'loop_l',
  'loop_r',
]);

const CORKSCREW_PIECES: readonly TrackPieceType[] = Object.freeze([
  'corkscrew_l',
  'corkscrew_r',
]);

const WOODEN_ALLOWED_PIECES: readonly TrackPieceType[] = Object.freeze([
  ...BASE_ALLOWED_PIECES,
]);

const HYPER_GIGA_ALLOWED_PIECES: readonly TrackPieceType[] = Object.freeze([
  ...BASE_ALLOWED_PIECES,
  ...HELIX_SMALL_PIECES,
]);

const STEEL_LOOPING_ALLOWED_PIECES: readonly TrackPieceType[] = Object.freeze([
  ...BASE_ALLOWED_PIECES,
  ...HELIX_SMALL_PIECES,
  ...LOOP_PIECES,
]);

const ALL_ALLOWED_PIECES: readonly TrackPieceType[] = Object.freeze([
  ...BASE_ALLOWED_PIECES,
  ...HELIX_SMALL_PIECES,
  ...LOOP_PIECES,
  ...CORKSCREW_PIECES,
]);

const STANDARD_CHAIN_LIFT_PIECES: ReadonlySet<TrackPieceType> = new Set([
  'flat_to_up1',
  'up1',
  'up1_to_flat',
  'straight',
]);

const CABLE_LIFT_EXTRA_PIECES: ReadonlySet<TrackPieceType> = new Set([
  'up1_to_up2',
  'up2',
]);

// ============================================================================
// 4. FIVE CLASSIC RCT COASTER SPECIFICATIONS (OPENRCT2 RTD-EXACT)
// ============================================================================

const WOODEN_COASTER: CoasterConfig = Object.freeze({
  id: 'wooden',
  name: 'Wooden Roller Coaster',
  shortName: 'Wooden',
  description:
    'Classic timber out-and-back and twister coaster prized for airtime hills, classic charm, and lower build cost.',
  openRctReference: 'WoodenRollerCoaster (ptct1)',
  suspended: false,
  hangOffsetM: 0,
  clearanceBelowWz: 0,
  clearanceAboveWz: 3,
  maxHeightSteps: 41,
  maxClearanceWz: 82,
  maxMass: 19,
  liftSpeedMinMph: 5,
  liftSpeedMaxMph: 7,
  liftSpeedDefaultMph: 5,
  hasCableLift: false,
  cableLiftSpeedMinMph: null,
  cableLiftSpeedMaxMph: null,
  cableLiftSpeedDefaultMph: null,
  minTrains: 1,
  maxTrains: 3,
  minCarsPerTrain: 2,
  maxCarsPerTrain: 7,
  defaultCarsPerTrain: 5,
  seatsPerCar: 4,
  carMassKg: 540,
  leadCarMassKg: 540,
  trailingCarMassKg: 540,
  riderMassKg: WORLD_SCALE.RIDER_MASS_KG,
  rollingFriction: 0.0085,
  aeroDragFactor: 0.88,
  derailLatG: 4.0,
  trackPriceDimes: 375,
  trackPriceCents: 3750,
  supportPriceDimes: 35,
  supportPriceCents: 350,
  defaultTicketPriceCents: 200,
  upkeep: Object.freeze({
    base: 40,
    lengthMult: 20,
    perLift: 80,
    perTrain: 10,
    perCar: 3,
    perStation: 10,
  }),
  ratingsMultipliers: Object.freeze({
    excitement: 52,
    intensity: 33,
    nausea: 8,
  }),
  bonusValue: 105,
  unreliability: 19,
  baseRatings: Object.freeze({
    excitement: 3.2,
    intensity: 2.6,
    nausea: 2.0,
  }),
  modifierWeights: Object.freeze({
    lengthE: 873,
    trainLengthE: 187245,
    maxSpeed: Object.freeze({ e: 44281, i: 88562, n: 35424 }),
    avgSpeed: Object.freeze({ e: 364088, i: 655360, n: 0 }),
    durationE: 26214,
    gForces: Object.freeze({ e: 40960, i: 34555, n: 49648 }),
    turns: Object.freeze({ e: 26749, i: 43458, n: 45749 }),
    drops: Object.freeze({ e: 40777, i: 46811, n: 49152 }),
    sheltered: Object.freeze({ e: 16705, i: 30583, n: 35108 }),
    proximityE: 22367,
    penaltyLatG: Object.freeze({ e: 40960, i: 34555, n: 49648 }),
  }),
  requirements: Object.freeze({
    minDropHeightWz: 12,
    minMaxSpeedMph: 22.5,
    maxNegVertG: 0.1,
    minDrops: 2,
    minLengthM: 370,
    relaxIfInversions: false,
  }),
  allowedPieces: WOODEN_ALLOWED_PIECES,
  defaultColors: Object.freeze({
    trackPrimary: '#c67d3b',
    trackSpine: '#8c4e1c',
    support: '#a66a38',
    train: '#d93829',
  }),
});

const STEEL_LOOPING_COASTER: CoasterConfig = Object.freeze({
  id: 'steel_looping',
  name: 'Steel Looping Coaster',
  shortName: 'Looping',
  description:
    'Smooth Schwarzkopf-style steel box-spine coaster capable of vertical clothoid loops and tight banked helices.',
  openRctReference: 'LoopingRollerCoaster (scht1)',
  suspended: false,
  hangOffsetM: 0,
  clearanceBelowWz: 0,
  clearanceAboveWz: 3,
  maxHeightSteps: 35,
  maxClearanceWz: 70,
  maxMass: 18,
  liftSpeedMinMph: 4,
  liftSpeedMaxMph: 6,
  liftSpeedDefaultMph: 4,
  hasCableLift: false,
  cableLiftSpeedMinMph: null,
  cableLiftSpeedMaxMph: null,
  cableLiftSpeedDefaultMph: null,
  minTrains: 1,
  maxTrains: 3,
  minCarsPerTrain: 2,
  maxCarsPerTrain: 8,
  defaultCarsPerTrain: 5,
  seatsPerCar: 4,
  carMassKg: 535,
  leadCarMassKg: 550,
  trailingCarMassKg: 525,
  riderMassKg: WORLD_SCALE.RIDER_MASS_KG,
  rollingFriction: 0.0045,
  aeroDragFactor: 0.62,
  derailLatG: 4.8,
  trackPriceDimes: 450,
  trackPriceCents: 4500,
  supportPriceDimes: 25,
  supportPriceCents: 250,
  defaultTicketPriceCents: 200,
  upkeep: Object.freeze({
    base: 40,
    lengthMult: 20,
    perLift: 80,
    perTrain: 10,
    perCar: 3,
    perStation: 10,
  }),
  ratingsMultipliers: Object.freeze({
    excitement: 50,
    intensity: 30,
    nausea: 10,
  }),
  bonusValue: 95,
  unreliability: 15,
  baseRatings: Object.freeze({
    excitement: 3.0,
    intensity: 0.5,
    nausea: 0.2,
  }),
  modifierWeights: Object.freeze({
    lengthE: 764,
    trainLengthE: 187245,
    maxSpeed: Object.freeze({ e: 44281, i: 88562, n: 35424 }),
    avgSpeed: Object.freeze({ e: 291271, i: 436906, n: 0 }),
    durationE: 26214,
    gForces: Object.freeze({ e: 24576, i: 35746, n: 49648 }),
    turns: Object.freeze({ e: 26749, i: 34767, n: 45749 }),
    drops: Object.freeze({ e: 29127, i: 46811, n: 49152 }),
    sheltered: Object.freeze({ e: 15420, i: 32768, n: 35108 }),
    proximityE: 20130,
    penaltyLatG: Object.freeze({ e: 24576, i: 35746, n: 49648 }),
  }),
  requirements: Object.freeze({
    minDropHeightWz: 14,
    minMaxSpeedMph: 22.5,
    maxNegVertG: 0.1,
    minDrops: 2,
    minLengthM: null,
    relaxIfInversions: true,
  }),
  allowedPieces: STEEL_LOOPING_ALLOWED_PIECES,
  defaultColors: Object.freeze({
    trackPrimary: '#2563eb',
    trackSpine: '#1e3a8a',
    support: '#cbd5e1',
    train: '#facc15',
  }),
});

const CORKSCREW_COASTER: CoasterConfig = Object.freeze({
  id: 'corkscrew',
  name: 'Corkscrew Roller Coaster',
  shortName: 'Corkscrew',
  description:
    'Arrow-inspired tubular steel thrill coaster supporting both vertical loops and barrel-roll corkscrew inversions.',
  openRctReference: 'CorkscrewRollerCoaster (arrt1)',
  suspended: false,
  hangOffsetM: 0,
  clearanceBelowWz: 0,
  clearanceAboveWz: 3,
  maxHeightSteps: 28,
  maxClearanceWz: 56,
  maxMass: 18,
  liftSpeedMinMph: 4,
  liftSpeedMaxMph: 6,
  liftSpeedDefaultMph: 4,
  hasCableLift: false,
  cableLiftSpeedMinMph: null,
  cableLiftSpeedMaxMph: null,
  cableLiftSpeedDefaultMph: null,
  minTrains: 1,
  maxTrains: 3,
  minCarsPerTrain: 3,
  maxCarsPerTrain: 9,
  defaultCarsPerTrain: 6,
  seatsPerCar: 4,
  carMassKg: 520,
  leadCarMassKg: 600,
  trailingCarMassKg: 500,
  riderMassKg: WORLD_SCALE.RIDER_MASS_KG,
  rollingFriction: 0.0055,
  aeroDragFactor: 0.68,
  derailLatG: 4.6,
  trackPriceDimes: 525,
  trackPriceCents: 5250,
  supportPriceDimes: 25,
  supportPriceCents: 250,
  defaultTicketPriceCents: 200,
  upkeep: Object.freeze({
    base: 40,
    lengthMult: 20,
    perLift: 80,
    perTrain: 11,
    perCar: 3,
    perStation: 10,
  }),
  ratingsMultipliers: Object.freeze({
    excitement: 50,
    intensity: 30,
    nausea: 10,
  }),
  bonusValue: 100,
  unreliability: 16,
  baseRatings: Object.freeze({
    excitement: 3.0,
    intensity: 0.5,
    nausea: 0.2,
  }),
  modifierWeights: Object.freeze({
    lengthE: 764,
    trainLengthE: 187245,
    maxSpeed: Object.freeze({ e: 44281, i: 88562, n: 35424 }),
    avgSpeed: Object.freeze({ e: 291271, i: 436906, n: 0 }),
    durationE: 26214,
    gForces: Object.freeze({ e: 24576, i: 35746, n: 49648 }),
    turns: Object.freeze({ e: 26749, i: 34767, n: 45749 }),
    drops: Object.freeze({ e: 29127, i: 46811, n: 49152 }),
    sheltered: Object.freeze({ e: 15420, i: 32768, n: 35108 }),
    proximityE: 20130,
    penaltyLatG: Object.freeze({ e: 24576, i: 35746, n: 49648 }),
  }),
  requirements: Object.freeze({
    minDropHeightWz: 12,
    minMaxSpeedMph: 22.5,
    maxNegVertG: 0.4,
    minDrops: 2,
    minLengthM: null,
    relaxIfInversions: true,
  }),
  allowedPieces: ALL_ALLOWED_PIECES,
  defaultColors: Object.freeze({
    trackPrimary: '#ef4444',
    trackSpine: '#991b1b',
    support: '#e2e8f0',
    train: '#38bdf8',
  }),
});

const HYPER_GIGA_COASTER: CoasterConfig = Object.freeze({
  id: 'hyper_giga',
  name: 'Hyper / Giga Coaster',
  shortName: 'Hyper / Giga',
  description:
    'Towering Intamin-style steel speed giant with fast cable lift, minimal drag, massive height ceiling, and 4-train capacity.',
  openRctReference: 'GigaCoaster (intst)',
  suspended: false,
  hangOffsetM: 0,
  clearanceBelowWz: 0,
  clearanceAboveWz: 3,
  maxHeightSteps: 86,
  maxClearanceWz: 172,
  maxMass: 31,
  liftSpeedMinMph: 5,
  liftSpeedMaxMph: 8,
  liftSpeedDefaultMph: 6,
  hasCableLift: true,
  cableLiftSpeedMinMph: 11,
  cableLiftSpeedMaxMph: 18,
  cableLiftSpeedDefaultMph: 14,
  minTrains: 1,
  maxTrains: 4,
  minCarsPerTrain: 4,
  maxCarsPerTrain: 9,
  defaultCarsPerTrain: 7,
  seatsPerCar: 4,
  carMassKg: 560,
  leadCarMassKg: 600,
  trailingCarMassKg: 550,
  riderMassKg: WORLD_SCALE.RIDER_MASS_KG,
  rollingFriction: 0.0032,
  aeroDragFactor: 0.48,
  derailLatG: 5.0,
  trackPriceDimes: 600,
  trackPriceCents: 6000,
  supportPriceDimes: 25,
  supportPriceCents: 250,
  defaultTicketPriceCents: 200,
  upkeep: Object.freeze({
    base: 10,
    lengthMult: 20,
    perLift: 80,
    perTrain: 12,
    perCar: 3,
    perStation: 40,
  }),
  ratingsMultipliers: Object.freeze({
    excitement: 51,
    intensity: 32,
    nausea: 10,
  }),
  bonusValue: 120,
  unreliability: 14,
  baseRatings: Object.freeze({
    excitement: 3.85,
    intensity: 0.4,
    nausea: 0.35,
  }),
  modifierWeights: Object.freeze({
    lengthE: 819,
    trainLengthE: 140434,
    maxSpeed: Object.freeze({ e: 51366, i: 85019, n: 35424 }),
    avgSpeed: Object.freeze({ e: 364088, i: 400497, n: 0 }),
    durationE: 26214,
    gForces: Object.freeze({ e: 36864, i: 30384, n: 49648 }),
    turns: Object.freeze({ e: 28235, i: 34767, n: 45749 }),
    drops: Object.freeze({ e: 43690, i: 46811, n: 49152 }),
    sheltered: Object.freeze({ e: 15420, i: 32768, n: 35108 }),
    proximityE: 20130,
    penaltyLatG: Object.freeze({ e: 36864, i: 30384, n: 49648 }),
  }),
  requirements: Object.freeze({
    minDropHeightWz: 16,
    minMaxSpeedMph: 22.5,
    maxNegVertG: 0.4,
    minDrops: 2,
    minLengthM: null,
    relaxIfInversions: false,
  }),
  allowedPieces: HYPER_GIGA_ALLOWED_PIECES,
  defaultColors: Object.freeze({
    trackPrimary: '#0d9488',
    trackSpine: '#115e59',
    support: '#94a3b8',
    train: '#f97316',
  }),
});

const INVERTED_COASTER: CoasterConfig = Object.freeze({
  id: 'inverted',
  name: 'Inverted Roller Coaster',
  shortName: 'Inverted',
  description:
    'B&M-style suspended under-rail coaster with hanging trains, loops, corkscrews, and high excitement and nausea ratings.',
  openRctReference: 'InvertedRollerCoaster (nemt)',
  suspended: true,
  hangOffsetM: -1.2,
  clearanceBelowWz: 2,
  clearanceAboveWz: 3,
  maxHeightSteps: 42,
  maxClearanceWz: 84,
  maxMass: 27,
  liftSpeedMinMph: 5,
  liftSpeedMaxMph: 7,
  liftSpeedDefaultMph: 5,
  hasCableLift: false,
  cableLiftSpeedMinMph: null,
  cableLiftSpeedMaxMph: null,
  cableLiftSpeedDefaultMph: null,
  minTrains: 1,
  maxTrains: 3,
  minCarsPerTrain: 4,
  maxCarsPerTrain: 9,
  defaultCarsPerTrain: 7,
  seatsPerCar: 4,
  carMassKg: 570,
  leadCarMassKg: 570,
  trailingCarMassKg: 570,
  riderMassKg: WORLD_SCALE.RIDER_MASS_KG,
  rollingFriction: 0.0042,
  aeroDragFactor: 0.78,
  derailLatG: 4.8,
  trackPriceDimes: 650,
  trackPriceCents: 6500,
  supportPriceDimes: 25,
  supportPriceCents: 250,
  defaultTicketPriceCents: 200,
  upkeep: Object.freeze({
    base: 40,
    lengthMult: 20,
    perLift: 80,
    perTrain: 13,
    perCar: 3,
    perStation: 10,
  }),
  ratingsMultipliers: Object.freeze({
    excitement: 50,
    intensity: 30,
    nausea: 10,
  }),
  bonusValue: 100,
  unreliability: 17,
  baseRatings: Object.freeze({
    excitement: 3.6,
    intensity: 2.8,
    nausea: 3.2,
  }),
  modifierWeights: Object.freeze({
    lengthE: 764,
    trainLengthE: 187245,
    maxSpeed: Object.freeze({ e: 44281, i: 88562, n: 35424 }),
    avgSpeed: Object.freeze({ e: 291271, i: 436906, n: 0 }),
    durationE: 26214,
    gForces: Object.freeze({ e: 24576, i: 29789, n: 55606 }),
    turns: Object.freeze({ e: 26749, i: 29552, n: 57186 }),
    drops: Object.freeze({ e: 29127, i: 39009, n: 49152 }),
    sheltered: Object.freeze({ e: 15420, i: 15291, n: 35108 }),
    proximityE: 15657,
    penaltyLatG: Object.freeze({ e: 24576, i: 29789, n: 55606 }),
  }),
  requirements: Object.freeze({
    minDropHeightWz: 12,
    minMaxSpeedMph: 22.5,
    maxNegVertG: 0.3,
    minDrops: 0,
    minLengthM: null,
    relaxIfInversions: true,
  }),
  allowedPieces: ALL_ALLOWED_PIECES,
  defaultColors: Object.freeze({
    trackPrimary: '#7c3aed',
    trackSpine: '#4c1d95',
    support: '#475569',
    train: '#10b981',
  }),
});

export const COASTER_TYPES: Readonly<Record<CoasterTypeId, CoasterConfig>> =
  Object.freeze({
    wooden: WOODEN_COASTER,
    steel_looping: STEEL_LOOPING_COASTER,
    corkscrew: CORKSCREW_COASTER,
    hyper_giga: HYPER_GIGA_COASTER,
    inverted: INVERTED_COASTER,
  });

export const COASTER_TYPE_LIST: readonly CoasterConfig[] = Object.freeze([
  WOODEN_COASTER,
  STEEL_LOOPING_COASTER,
  CORKSCREW_COASTER,
  HYPER_GIGA_COASTER,
  INVERTED_COASTER,
]);

// Precomputed O(1) allowed piece lookup sets
const ALLOWED_PIECE_SETS: Readonly<
  Record<CoasterTypeId, ReadonlySet<TrackPieceType>>
> = Object.freeze({
  wooden: new Set(WOODEN_COASTER.allowedPieces),
  steel_looping: new Set(STEEL_LOOPING_COASTER.allowedPieces),
  corkscrew: new Set(CORKSCREW_COASTER.allowedPieces),
  hyper_giga: new Set(HYPER_GIGA_COASTER.allowedPieces),
  inverted: new Set(INVERTED_COASTER.allowedPieces),
});

// ============================================================================
// 5. LOOKUP & VALIDATION HELPERS
// ============================================================================

export function isCoasterTypeId(value: unknown): value is CoasterTypeId {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(COASTER_TYPES, value)
  );
}

export function getCoasterConfig(id: CoasterTypeId): CoasterConfig {
  if (!isCoasterTypeId(id)) {
    throw new Error(`Unknown coaster type ID: "${String(id)}"`);
  }
  return COASTER_TYPES[id];
}

export function getAllowedPiecesForCoaster(
  coasterType: CoasterTypeId,
): readonly TrackPieceType[] {
  return getCoasterConfig(coasterType).allowedPieces;
}

export function isPieceAllowedForCoaster(
  coasterType: CoasterTypeId,
  pieceType: TrackPieceType,
): boolean {
  getCoasterConfig(coasterType);
  return ALLOWED_PIECE_SETS[coasterType].has(pieceType);
}

export function isChainLiftAllowedForPiece(
  coasterType: CoasterTypeId,
  pieceType: TrackPieceType,
): boolean {
  const config = getCoasterConfig(coasterType);
  if (!ALLOWED_PIECE_SETS[coasterType].has(pieceType)) {
    return false;
  }
  if (STANDARD_CHAIN_LIFT_PIECES.has(pieceType)) {
    return true;
  }
  return config.hasCableLift && CABLE_LIFT_EXTRA_PIECES.has(pieceType);
}

export function getMaxHeightWz(coasterType: CoasterTypeId): number {
  return getCoasterConfig(coasterType).maxClearanceWz;
}
