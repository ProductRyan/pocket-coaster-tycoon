import { getCoasterConfig, isPieceAllowedForCoaster } from './coasters';
import { getTrackPieceSpec } from './trackCatalog';
import {
  buildPlacedPiece,
  solveAutoComplete,
  validatePiecePlacement,
} from './trackGraph';
import type {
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

export interface AiCoasterResult {
  blueprint: SavedBlueprintV1;
  origin: TrackCursor;
  summary: string;
  matchedFeatures: string[];
}

interface ParsedPrompt {
  type: CoasterTypeId;
  liftSteps: number;
  steepLift: boolean;
  wantLoopCount: number;
  wantCorkscrewCount: number;
  wantHelix: boolean;
  wantAirtimeHills: boolean;
  wantBankedTurns: boolean;
  wantBlockBrakes: boolean;
  wantCompact: boolean;
  name: string;
  matchedFeatures: string[];
}

function pickName(prompt: string, type: CoasterTypeId): string {
  const lower = prompt.toLowerCase();
  const adjectives = [
    ['fire', 'Blazing'],
    ['flame', 'Inferno'],
    ['ice', 'Glacier'],
    ['frost', 'Frostbite'],
    ['thunder', 'Thunder'],
    ['storm', 'Tempest'],
    ['shadow', 'Phantom'],
    ['dark', 'Obsidian'],
    ['gold', 'Golden'],
    ['dragon', 'Dragon'],
    ['cobra', 'Cobra'],
    ['viper', 'Viper'],
    ['falcon', 'Falcon'],
    ['eagle', 'Skyhawk'],
    ['comet', 'Comet'],
    ['titan', 'Titan'],
    ['giga', 'Giga'],
    ['hyper', 'Hyper'],
    ['tall', 'Apex'],
    ['giant', 'Colossus'],
    ['wood', 'Timber'],
    ['forest', 'Redwood'],
    ['canyon', 'Canyon'],
  ] as const;

  let prefix = '';
  for (const [kw, title] of adjectives) {
    if (lower.includes(kw)) {
      prefix = title;
      break;
    }
  }
  if (!prefix) {
    const defaults: Record<CoasterTypeId, string> = {
      wooden: 'Timber',
      steel_looping: 'Cyclone',
      corkscrew: 'Vortex',
      hyper_giga: 'Apex',
      inverted: 'Talon',
    };
    prefix = defaults[type];
  }

  const suffixes: Record<CoasterTypeId, string> = {
    wooden: 'Runner',
    steel_looping: 'Looper',
    corkscrew: 'Twister',
    hyper_giga: 'Force',
    inverted: 'Flight',
  };
  return `${prefix} ${suffixes[type]}`;
}

export function parseCoasterPrompt(prompt: string): ParsedPrompt {
  const lower = prompt.toLowerCase();
  const matchedFeatures: string[] = [];

  // 1. Determine coaster type
  let type: CoasterTypeId = 'steel_looping';
  if (
    lower.includes('invert') ||
    lower.includes('hang') ||
    lower.includes('suspend') ||
    lower.includes('raptor') ||
    lower.includes('talon')
  ) {
    type = 'inverted';
    matchedFeatures.push('Inverted Coaster');
  } else if (
    lower.includes('corkscrew') ||
    lower.includes('barrel') ||
    lower.includes('arrow')
  ) {
    type = 'corkscrew';
    matchedFeatures.push('Corkscrew Coaster');
  } else if (
    lower.includes('hyper') ||
    lower.includes('giga') ||
    lower.includes('mega') ||
    lower.includes('300') ||
    lower.includes('200')
  ) {
    type = 'hyper_giga';
    matchedFeatures.push('Hyper/Giga Coaster');
  } else if (
    lower.includes('wood') ||
    lower.includes('timber') ||
    lower.includes('classic') ||
    lower.includes('out and back') ||
    lower.includes('out-and-back')
  ) {
    type = 'wooden';
    matchedFeatures.push('Wooden Coaster');
  } else if (
    lower.includes('loop') ||
    lower.includes('steel') ||
    lower.includes('schwarzkopf')
  ) {
    type = 'steel_looping';
    matchedFeatures.push('Steel Looping');
  } else if (lower.includes('airtime') || lower.includes('camelback')) {
    type = 'hyper_giga';
    matchedFeatures.push('Hyper/Giga Coaster');
  } else {
    matchedFeatures.push('Steel Looping');
  }

  // 2. Lift height & steepness
  const wantCompact =
    lower.includes('compact') ||
    lower.includes('small') ||
    lower.includes('short') ||
    lower.includes('family') ||
    lower.includes('gentle') ||
    lower.includes('kiddie');
  const wantTall =
    lower.includes('tall') ||
    lower.includes('giant') ||
    lower.includes('huge') ||
    lower.includes('massive') ||
    lower.includes('high') ||
    lower.includes('giga') ||
    lower.includes('hyper') ||
    lower.includes('extreme');

  let liftSteps = wantCompact ? 3 : wantTall ? 6 : 4;
  if (type === 'hyper_giga' && !wantCompact) liftSteps = Math.max(liftSteps, 6);
  const steepLift =
    (lower.includes('steep') || type === 'hyper_giga') &&
    isPieceAllowedForCoaster(type, 'up2');

  if (wantTall) matchedFeatures.push('Tall Lift Hill');
  else if (wantCompact) matchedFeatures.push('Compact Layout');

  // 3. Inversions
  let wantLoopCount = 0;
  if (lower.includes('double loop') || lower.includes('2 loop') || lower.includes('two loop')) {
    wantLoopCount = 2;
  } else if (lower.includes('loop')) {
    wantLoopCount = 1;
  }
  if (wantLoopCount > 0 && !isPieceAllowedForCoaster(type, 'loop_l')) {
    // If user asked for loops without specifying wooden/hyper explicitly, upgrade or note
    if (!lower.includes('wood') && !lower.includes('hyper') && !lower.includes('giga')) {
      type = 'steel_looping';
    } else {
      wantLoopCount = 0;
    }
  }
  if (wantLoopCount > 0) {
    matchedFeatures.push(wantLoopCount > 1 ? `${wantLoopCount} Vertical Loops` : 'Vertical Loop');
  }

  let wantCorkscrewCount = 0;
  if (lower.includes('double corkscrew') || lower.includes('2 corkscrew')) {
    wantCorkscrewCount = 2;
  } else if (lower.includes('corkscrew') || lower.includes('inversion')) {
    wantCorkscrewCount = 1;
  }
  if (wantCorkscrewCount > 0 && !isPieceAllowedForCoaster(type, 'corkscrew_l')) {
    if (!lower.includes('wood') && !lower.includes('hyper') && !lower.includes('giga') && !lower.includes('steel')) {
      type = 'corkscrew';
    } else {
      wantCorkscrewCount = 0;
    }
  }
  if (wantCorkscrewCount > 0) {
    matchedFeatures.push(
      wantCorkscrewCount > 1 ? `${wantCorkscrewCount} Corkscrews` : 'Corkscrew',
    );
  }

  // 4. Elements
  const wantHelix =
    lower.includes('helix') || lower.includes('spiral') || lower.includes('twisty');
  if (wantHelix) matchedFeatures.push('Banked Helix');

  const wantAirtimeHills =
    lower.includes('airtime') ||
    lower.includes('hill') ||
    lower.includes('camelback') ||
    lower.includes('bunny') ||
    type === 'wooden' ||
    type === 'hyper_giga';
  if (wantAirtimeHills) matchedFeatures.push('Airtime Hills');

  const wantBankedTurns =
    lower.includes('bank') || lower.includes('fast') || type === 'hyper_giga' || type === 'inverted';
  if (wantBankedTurns) matchedFeatures.push('Banked Turns');

  const wantBlockBrakes =
    lower.includes('block') || lower.includes('multi') || lower.includes('2 train') || lower.includes('brake');
  if (wantBlockBrakes) matchedFeatures.push('Block Brakes');

  return {
    type,
    liftSteps,
    steepLift,
    wantLoopCount,
    wantCorkscrewCount,
    wantHelix,
    wantAirtimeHills,
    wantBankedTurns,
    wantBlockBrakes,
    wantCompact,
    name: pickName(prompt, type),
    matchedFeatures,
  };
}

function tryBuildAndClose(
  type: CoasterTypeId,
  origin: TrackCursor,
  steps: Array<{ type: TrackPieceType; chainLift?: boolean; brakeSpeedMph?: number }>,
  terrain: ParkTerrain,
  otherVoxels: readonly TrackVoxel[],
): { pieces: SerializedTrackPiece[]; totalCostCents: number } | null {
  const placed: PlacedTrackPiece[] = [];
  const resultSteps: SerializedTrackPiece[] = [];
  let cursor = { ...origin };
  let startS = 0;
  let totalCostCents = 0;

  for (const step of steps) {
    if (!isPieceAllowedForCoaster(type, step.type)) continue;
    const spec = getTrackPieceSpec(step.type);
    if (spec.entrySlope !== cursor.slope || spec.entryBank !== cursor.bank) {
      continue;
    }
    const val = validatePiecePlacement({
      coasterType: type,
      pieceType: step.type,
      cursor,
      terrain,
      existingPieces: placed,
      otherVoxels,
      chainLift: Boolean(step.chainLift),
    });
    if (!val.valid) {
      // Skip optional element if it would collide/exceed height, as long as we keep valid transitions
      continue;
    }
    const piece = buildPlacedPiece({
      id: `ai_${placed.length}`,
      index: placed.length,
      coasterType: type,
      pieceType: step.type,
      entryCursor: cursor,
      terrain,
      startS,
      chainLift: Boolean(step.chainLift),
      brakeSpeedMph: step.brakeSpeedMph,
    });
    placed.push(piece);
    totalCostCents += piece.costCents;
    resultSteps.push({
      type: step.type,
      ...(step.chainLift ? { chainLift: true } : {}),
      ...(step.brakeSpeedMph ? { brakeSpeedMph: step.brakeSpeedMph } : {}),
    });
    cursor = piece.exit;
    startS += piece.lengthM;
  }

  if (placed.length < 4) return null;

  // If heading back toward station, add safe straight pieces to get within easy A* range
  const headingVec = (h: Heading): [number, number] =>
    h === 0 ? [1, 0] : h === 1 ? [0, 1] : h === 2 ? [-1, 0] : [0, -1];
  for (let i = 0; i < 12; i++) {
    if (cursor.slope !== 0 || cursor.bank !== 0) break;
    const [hx, hy] = headingVec(cursor.heading);
    const dx = placed[0].entry.x - cursor.x;
    const dy = placed[0].entry.y - cursor.y;
    const dist = Math.abs(dx) + Math.abs(dy);
    const dot = dx * hx + dy * hy;
    if (dist <= 8 || dot <= 2) break;
    const val = validatePiecePlacement({
      coasterType: type,
      pieceType: 'straight',
      cursor,
      terrain,
      existingPieces: placed,
      otherVoxels,
      chainLift: false,
    });
    if (!val.valid) break;
    const piece = buildPlacedPiece({
      id: `ai_${placed.length}`,
      index: placed.length,
      coasterType: type,
      pieceType: 'straight',
      entryCursor: cursor,
      terrain,
      startS,
      chainLift: false,
    });
    placed.push(piece);
    totalCostCents += piece.costCents;
    resultSteps.push({ type: 'straight' });
    cursor = piece.exit;
    startS += piece.lengthM;
  }

  // Close circuit cleanly back to station[0] entry using A* solver
  const closure = solveAutoComplete(type, placed, terrain, otherVoxels);

  if (!closure.reachable || closure.pieces.length === 0) {
    return null;
  }

  for (const cp of closure.pieces) {
    const step: SerializedTrackPiece = {
      type: cp.type,
    };
    if (cp.chainLift) step.chainLift = true;
    if (cp.type === 'brakes' || cp.type === 'block_brakes') {
      step.brakeSpeedMph = cp.brakeSpeedMph ?? 18;
    }
    resultSteps.push(step);
  }
  totalCostCents += closure.totalCostCents;

  return { pieces: resultSteps, totalCostCents };
}

function buildStepsFromParsed(
  parsed: ParsedPrompt,
  turnDir: 'l' | 'r',
): Array<{ type: TrackPieceType; chainLift?: boolean; brakeSpeedMph?: number }> {
  const steps: Array<{ type: TrackPieceType; chainLift?: boolean; brakeSpeedMph?: number }> = [];
  const otherDir: 'l' | 'r' = turnDir === 'l' ? 'r' : 'l';
  let relZ = 0;

  const push = (
    type: TrackPieceType,
    extra?: { chainLift?: boolean; brakeSpeedMph?: number },
  ) => {
    steps.push({ type, ...extra });
    relZ += getTrackPieceSpec(type).dz;
  };

  // 1. Station (4 tiles) + 1 straight exit
  for (let i = 0; i < 4; i++) push('station');
  push('straight');

  // 2. Chain Lift Hill (target relZ >= 8..16 wz)
  push('flat_to_up1', { chainLift: true });
  if (parsed.steepLift) {
    push('up1_to_up2', { chainLift: true });
    const steepCount = Math.max(1, Math.floor(parsed.liftSteps / 2));
    for (let i = 0; i < steepCount; i++) {
      push('up2', { chainLift: true });
    }
    push('up2_to_up1', { chainLift: true });
  } else {
    for (let i = 0; i < parsed.liftSteps; i++) {
      push('up1', { chainLift: true });
    }
  }
  push('up1_to_flat', { chainLift: true });
  push('straight');

  // Reserve height for optional helix (-4 wz for 2 quarters) + inverted clearance (+2 wz)
  const minFloorZ = (parsed.wantHelix ? 4 : 0) + (parsed.type === 'inverted' ? 2 : 0);

  // 3. First Big Drop (stay safely above minFloorZ)
  if (relZ - 2 >= minFloorZ) {
    push('flat_to_down1');
    if (
      isPieceAllowedForCoaster(parsed.type, 'down2') &&
      !parsed.wantCompact &&
      relZ - 10 >= minFloorZ
    ) {
      push('down1_to_down2');
      push('down2');
      push('down2_to_down1');
    } else {
      while (relZ - 3 >= minFloorZ) {
        push('down1');
      }
    }
    push('down1_to_flat');
    push('straight');
  }

  // 4. Vertical Loop(s) if requested
  for (let i = 0; i < parsed.wantLoopCount; i++) {
    push(`loop_${turnDir}` as TrackPieceType);
    push('straight');
  }

  // 5. Airtime Camelback Hill
  if (parsed.wantAirtimeHills) {
    push('flat_to_up1');
    push('up1_to_flat');
    if (relZ >= minFloorZ + 2) {
      push('flat_to_down1');
      push('down1_to_flat');
    }
    push('straight');
  }

  // 6. Banked Turnaround (180 deg)
  if (parsed.wantBankedTurns) {
    push(`flat_to_bank_${turnDir}` as TrackPieceType);
    push(`turn_med_bank_${turnDir}` as TrackPieceType);
    push(`turn_med_bank_${turnDir}` as TrackPieceType);
    push(`bank_${turnDir}_to_flat` as TrackPieceType);
  } else {
    push(`turn_med_${turnDir}` as TrackPieceType);
    push(`turn_med_${turnDir}` as TrackPieceType);
  }
  push('straight');

  // 7. Corkscrew(s) on return run if requested
  for (let i = 0; i < parsed.wantCorkscrewCount; i++) {
    push(`corkscrew_${otherDir}` as TrackPieceType);
    push('straight');
  }

  // 8. Helix if requested (only while relZ >= 4)
  if (parsed.wantHelix && relZ >= 4) {
    push(`helix_small_down_${turnDir}` as TrackPieceType);
    push(`helix_small_down_${turnDir}` as TrackPieceType);
  }

  // Bring remaining height close to station level (relZ <= 2) so A* closes fast
  if (relZ >= 4) {
    push('flat_to_down1');
    while (relZ >= 3) {
      push('down1');
    }
    push('down1_to_flat');
  }

  // 9. Block Brakes / Trim Brakes before station
  if (parsed.wantBlockBrakes) {
    push('block_brakes', { brakeSpeedMph: 14 });
  } else {
    push('brakes', { brakeSpeedMph: 16 });
  }

  return steps;
}

export function generateAiCoaster(
  prompt: string,
  terrain: ParkTerrain,
  existingPieces: readonly PlacedTrackPiece[] = [],
): AiCoasterResult | null {
  const parsed = parseCoasterPrompt(prompt.trim() || 'Classic steel looping coaster');
  const mapSize = terrain.mapSize;
  const otherVoxels = existingPieces.flatMap((p) => p.voxels);

  // Candidate origins & turn directions so we find a clean collision-free spot
  const candidateOrigins: Array<{ x: number; y: number; heading: Heading; dir: 'l' | 'r' }> = [
    { x: 4, y: Math.floor(mapSize * 0.72), heading: 0, dir: 'l' },
    { x: 4, y: Math.floor(mapSize * 0.28), heading: 0, dir: 'r' },
    { x: Math.floor(mapSize * 0.72), y: 4, heading: 1, dir: 'l' },
    { x: Math.floor(mapSize * 0.28), y: mapSize - 5, heading: 3, dir: 'r' },
    { x: Math.floor(mapSize * 0.5), y: Math.floor(mapSize * 0.6), heading: 0, dir: 'l' },
    { x: Math.floor(mapSize * 0.5), y: Math.floor(mapSize * 0.4), heading: 2, dir: 'r' },
  ];

  // Try full requested layout first, then a slightly more compact fallback if needed
  const variants: ParsedPrompt[] = [
    parsed,
    {
      ...parsed,
      liftSteps: Math.min(parsed.liftSteps, 3),
      steepLift: false,
      wantHelix: false,
      wantAirtimeHills: false,
    },
    {
      ...parsed,
      liftSteps: 2,
      steepLift: false,
      wantLoopCount: Math.min(parsed.wantLoopCount, 1),
      wantCorkscrewCount: 0,
      wantHelix: false,
      wantAirtimeHills: false,
      wantBankedTurns: false,
    },
  ];

  for (const variant of variants) {
    for (const cand of candidateOrigins) {
      if (
        cand.x < 2 ||
        cand.y < 2 ||
        cand.x >= mapSize - 2 ||
        cand.y >= mapSize - 2
      ) {
        continue;
      }
      const baseZ = terrain.terrainZ[cand.x]?.[cand.y] ?? 4;
      const z = variant.type === 'inverted' ? baseZ + 4 : baseZ;
      const origin: TrackCursor = {
        x: cand.x,
        y: cand.y,
        z,
        heading: cand.heading,
        slope: 0,
        bank: 0,
      };
      const rawSteps = buildStepsFromParsed(variant, cand.dir);
      const closed = tryBuildAndClose(
        variant.type,
        origin,
        rawSteps,
        terrain,
        otherVoxels,
      );
      if (closed) {
        const cfg = getCoasterConfig(variant.type);
        const blueprint: SavedBlueprintV1 = {
          id: `ai_${Date.now()}`,
          name: parsed.name,
          coasterType: variant.type,
          builtIn: false,
          createdAtIso: new Date().toISOString(),
          colors: { ...cfg.defaultColors },
          estimatedCostCents: closed.totalCostCents,
          previewRatings: null,
          pieces: closed.pieces,
          operatingConfig: {
            mode: variant.wantBlockBrakes ? 'block_sectioned' : 'continuous',
            numTrains: 1,
            numCarsPerTrain: cfg.defaultCarsPerTrain,
            liftSpeedMph: cfg.liftSpeedDefaultMph,
            useCableLift: false,
            loadRule: 'any',
            minWaitSec: 5,
            maxWaitSec: 30,
            ticketPriceCents: cfg.defaultTicketPriceCents,
          },
        };
        const summary = `Generated "${parsed.name}" (${cfg.name}, ${closed.pieces.length} sections) — ${parsed.matchedFeatures.join(' · ')}`;
        return {
          blueprint,
          origin,
          summary,
          matchedFeatures: parsed.matchedFeatures,
        };
      }
    }
  }

  return null;
}
