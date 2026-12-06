import { describe, expect, it } from 'vitest';
import { ENEMY_ARCHETYPES } from '../mod/contract.js';
import { ENEMIES, enemyVariant, validateEnemy, validateEnemyTable } from './enemies.js';

describe('enemy table', () => {
  it('defines all 8 archetypes validly', () => {
    expect(Object.keys(ENEMIES).sort()).toEqual([...ENEMY_ARCHETYPES].sort());
    expect(validateEnemyTable()).toEqual([]);
  });
  it('encodes archetype identities', () => {
    expect(ENEMIES.brute.hp).toBeGreaterThan(ENEMIES.raider.hp * 2);
    expect(ENEMIES.brute.attacks.every((a) => a.windupSec >= 0.9)).toBe(true);
    expect(ENEMIES.ranged.preferredDist).toBeGreaterThan(0);
    expect(ENEMIES.stalker.flanks).toBe(true);
    expect(ENEMIES.sentinel.shielded).toBe(true);
    expect(ENEMIES.beast.attacks.some((a) => a.kind === 'pounce')).toBe(true);
  });
  it('variants override without mutating the base', () => {
    const v = enemyVariant('scavenger', { hp: 99, perception: { sightRange: 5 } });
    expect(v.hp).toBe(99); expect(v.perception.sightRange).toBe(5); expect(v.perception.hearRange).toBe(ENEMIES.scavenger.perception.hearRange);
    expect(ENEMIES.scavenger.hp).toBe(40);
    expect(() => enemyVariant('nope', {})).toThrow(RangeError);
  });
  it('validator flags unfair data', () => {
    const b = ENEMIES.brute;
    expect(validateEnemy({ ...b, attacks: [{ ...b.attacks[0], windupSec: 0.5 }] })).not.toEqual([]);
    expect(validateEnemy({ ...b, armor: 2 })).not.toEqual([]);
    expect(validateEnemy({ ...b, attacks: [] })).not.toEqual([]);
  });
});
