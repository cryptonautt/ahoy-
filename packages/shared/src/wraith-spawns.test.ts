import { describe, expect, it } from 'vitest';
import { ENEMIES, WRAITH_TUNING, validateEnemy, validateEnemyTable } from './combat/enemies.js';
import { islandById, landAt } from './islands.js';
import { pierOf } from './docking.js';
import { cavesOf } from './caves.js';
import { pushOutOfStructures } from './settlements.js';
import { LOOT_BY_ID } from './islands-mod/items.js';
import { WHISPER_ISLAND_ID } from './whisper-lair.js';
import { wraithGuardPost, wraithSpawnPlan, whisperSummit } from './wraith-spawns.js';

describe('wraith archetype', () => {
  const w = ENEMIES.wraith;
  it('is valid and registered', () => { expect(validateEnemy(w)).toEqual([]); expect(validateEnemyTable()).toEqual([]); });
  it('is a gentle preview enemy that floats as a ghost kit', () => {
    expect(w.kit.animal).toBe('wraith');
    expect(w.hp).toBe(8); expect(w.armor).toBe(0); expect(w.poise).toBe(1);
    expect(w.callRadius).toBe(0);
    expect(w.perception.sightRange).toBe(13); expect(w.perception.loseSec).toBe(3);
    expect(w.chaseSpeed).toBeLessThan(2.5);
    const a = w.attacks[0]!;
    expect(a).toMatchObject({ id: 'swing', kind: 'melee', reach: 2, halfArc: 0.9, damage: 3, parryable: true });
    expect(a.windupSec).toBeGreaterThanOrEqual(0.9);
    expect(a.knockback).toBeLessThanOrEqual(0.5);
    expect(LOOT_BY_ID.get(w.lootTable)?.source).toBe('enemy');
  });
  it('every number comes from the one tuning const', () => { expect(w.hp).toBe(WRAITH_TUNING.hp); expect(w.attacks[0]!.damage).toBe(WRAITH_TUNING.swing.damage); });
});

describe('wraith spawn plan', () => {
  const plan = wraithSpawnPlan();
  const def = islandById(WHISPER_ISLAND_ID)!;
  it('has 16 roamers and 6 guards with unique ids', () => {
    expect(plan.filter(p => p.role === 'roamer')).toHaveLength(16);
    expect(plan.filter(p => p.role === 'guard')).toHaveLength(6);
    expect(plan.filter(p => p.role === 'cave')).toHaveLength(WRAITH_TUNING.cave.count);
    expect(new Set(plan.map(p => p.id)).size).toBe(22 + WRAITH_TUNING.cave.count);
  });
  it('is deterministic', () => { expect(wraithSpawnPlan()).toEqual(plan); });
  it('stands only on dry, open ground of Whisper Steps', () => {
    for (const p of plan.filter(q => q.role !== 'cave')) { expect(landAt(p.x, p.z)?.id).toBe(WHISPER_ISLAND_ID); expect(pushOutOfStructures(p.x, p.z, 0.45).blocked).toBe(false); }
  });
  it('keeps roamers well away from the pier and the cave mouths', () => {
    const pier = pierOf(def)!;
    for (const p of plan.filter(q => q.role === 'roamer')) {
      expect(Math.hypot(p.x - pier.x, p.z - pier.z)).toBeGreaterThanOrEqual(14);
      for (const c of cavesOf(WHISPER_ISLAND_ID)) expect(Math.hypot(p.x - c.x, p.z - c.z)).toBeGreaterThanOrEqual(WRAITH_TUNING.safeFromCaves);
    }
  });
  it('rings the guards round the cave plaza within their leash', () => {
    const post = wraithGuardPost();
    for (const g of plan.filter(p => p.role === 'guard')) { expect(Math.hypot(g.x - post.x, g.z - post.z)).toBeLessThanOrEqual(WRAITH_TUNING.guards.leash); expect(g.leash).toBe(12); }
  });
  it('finds a summit on the island', () => { const s = whisperSummit(); expect(landAt(s.x, s.z)?.id).toBe(WHISPER_ISLAND_ID); });
});

describe('wraith strength tiers', () => {
  it('roamers are easy, plaza guards tougher, cave ghosts toughest', async () => {
    const { wraithVariant } = await import('./combat/enemies.js');
    const hp = (r: 'roamer' | 'guard' | 'cave') => wraithVariant(r).hp ?? ENEMIES.wraith.hp;
    const dmg = (r: 'roamer' | 'guard' | 'cave') => wraithVariant(r).attacks?.[0]?.damage ?? ENEMIES.wraith.attacks[0]!.damage;
    expect(hp('guard')).toBeGreaterThan(hp('roamer') * 4); expect(hp('cave')).toBeGreaterThan(hp('guard'));
    expect(dmg('guard')).toBeGreaterThan(dmg('roamer')); expect(dmg('cave')).toBeGreaterThan(dmg('guard'));
  });
});
