import { describe, expect, it } from 'vitest';
import { generateAiCoaster } from '@engine/aiCoasterGenerator';
import { GameWorld } from '@engine/simulation';

describe('aiCoasterGenerator', () => {
  const world = new GameWorld();
  const terrain = world.getRenderSnapshot().terrain;

  it('generates valid closed-circuit coasters for natural language prompts across all 5 types', () => {
    const prompts = [
      'Tall wooden coaster with airtime hills',
      'Double loop steel coaster with block brakes',
      'Corkscrew coaster with helix',
      'Giant hyper giga coaster with steep drops',
      'Inverted coaster with corkscrew and banked turns',
    ];

    for (const prompt of prompts) {
      const result = generateAiCoaster(prompt, terrain, []);
      expect(result).not.toBeNull();
      expect(result!.blueprint.pieces.length).toBeGreaterThanOrEqual(10);

      const tempWorld = new GameWorld();
      const loaded = tempWorld.loadBlueprint(result!.blueprint, result!.origin);
      expect(loaded.ok).toBe(true);
      const coaster = tempWorld.getState().coasters[0];
      expect(coaster.isCircuitClosed).toBe(true);
    }
  });

  it('supports editing an AI-generated coaster starting from any track section', () => {
    const tempWorld = new GameWorld();
    const generated = generateAiCoaster(
      'Steel coaster with loop and block brakes',
      tempWorld.getRenderSnapshot().terrain,
      [],
    );
    expect(generated).not.toBeNull();
    const loaded = tempWorld.loadBlueprint(generated!.blueprint, generated!.origin);
    expect(loaded.ok).toBe(true);

    const beforeCount = tempWorld.getState().coasters[0].pieces.length;
    const cutIdx = Math.min(8, beforeCount - 2);
    const editRes = tempWorld.demolishBackToPiece(cutIdx);
    expect(editRes.ok).toBe(true);

    const after = tempWorld.getState().coasters[0];
    expect(after.pieces.length).toBe(cutIdx);
    expect(after.isCircuitClosed).toBe(false);
    expect(after.status).toBe('closed');
  });
});
