import { describe, expect, it } from 'vitest';
import { parseCombatIntent } from './protocol.js';

describe('parseCombatIntent', () => {
  it('accepts well-formed intents', () => {
    expect(parseCombatIntent({ t: 'combat_attack', seq: 1, weapon: 'cutlass_t2', aim: 1.2 })).toEqual({ t: 'combat_attack', seq: 1, weapon: 'cutlass_t2', aim: 1.2 });
    expect(parseCombatIntent({ t: 'combat_guard', seq: 2, on: true, aim: 0 })?.t).toBe('combat_guard');
    expect(parseCombatIntent({ t: 'combat_reload', seq: 3, ammo: 'piercing' })).toEqual({ t: 'combat_reload', seq: 3, ammo: 'piercing' });
    expect(parseCombatIntent({ t: 'combat_switch', seq: 4, weapon: 'deagle_t1' })?.t).toBe('combat_switch');
  });
  it('rejects junk, NaN, bad ids and extra fields are dropped', () => {
    for (const bad of [null, 5, 'x', {}, { t: 'combat_attack', seq: 1, weapon: 'cutlass_t2', aim: NaN }, { t: 'combat_attack', seq: -1, weapon: 'cutlass_t2', aim: 0 },
      { t: 'combat_attack', seq: 1, weapon: '../x', aim: 0 }, { t: 'combat_attack', seq: 1.5, weapon: 'dagger_t1', aim: 0 }, { t: 'combat_reload', seq: 1, ammo: 'nuke' },
      { t: 'combat_guard', seq: 1, on: 'yes', aim: 0 }, { t: 'nope', seq: 1 }]) expect(parseCombatIntent(bad)).toBeNull();
    expect(parseCombatIntent({ t: 'combat_switch', seq: 1, weapon: 'dagger_t1', damage: 9999 })).toEqual({ t: 'combat_switch', seq: 1, weapon: 'dagger_t1' });
  });
});
