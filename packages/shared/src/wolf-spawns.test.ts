import { describe, expect, it } from 'vitest';
import { caveDepth } from './caves.js';
import { moonfangCave } from './moonfang-lair.js';
import { WOLF_PACKS, wolfSpawnPlan } from './wolf-spawns.js';
import { ENEMIES } from './combat/enemies.js';

describe('wolf spawn plan', () => {
  const plan = wolfSpawnPlan(), cave = moonfangCave()!;
  it('has the pack outside (a leader, alphas, lesser) and the pack inside, with unique ids and valid archetypes', () => {
    const cove = plan.filter(w => w.group === 'cove'), den = plan.filter(w => w.group === 'den');
    expect(cove.filter(w => w.archetype === 'wolf_boss')).toHaveLength(WOLF_PACKS.cove.boss); expect(cove.filter(w => w.archetype === 'wolf')).toHaveLength(WOLF_PACKS.cove.alpha); expect(cove.filter(w => w.archetype === 'wolf_lesser')).toHaveLength(WOLF_PACKS.cove.lesser);
    expect(den).toHaveLength(WOLF_PACKS.den.alpha + WOLF_PACKS.den.lesser); expect(den.every(w => w.archetype !== 'wolf_boss')).toBe(true);
    expect(new Set(plan.map(w => w.id)).size).toBe(plan.length); for (const w of plan) expect(ENEMIES[w.archetype]).toBeTruthy();
  });
  it('the outside pack is in front of the boss cave\'s mouth, the leader first and on the approach', () => {
    const cove = plan.filter(w => w.group === 'cove'), boss = cove.find(w => w.archetype === 'wolf_boss')!;
    expect(Math.hypot(boss.x - cave.outside.x, boss.z - cave.outside.z)).toBeGreaterThan(15); expect(Math.hypot(boss.x - cave.outside.x, boss.z - cave.outside.z)).toBeLessThan(30);
    for (const w of cove) expect(Math.hypot(w.x - boss.x, w.z - boss.z)).toBeLessThan(12);
  });
  it('the inside pack stands on open floor, far from the arena, and is deterministic', () => {
    const den = plan.filter(w => w.group === 'den');
    for (const w of den) { expect(w.inside).toBe(true); expect(caveDepth(cave, w.x, w.z).d, w.id).toBeGreaterThan(1); expect(Math.hypot(w.x - cave.arena!.x, w.z - cave.arena!.z)).toBeGreaterThan(cave.arena!.r + 30); }
    expect(wolfSpawnPlan()).toEqual(plan);
  });
});
