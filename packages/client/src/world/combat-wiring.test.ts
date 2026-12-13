import { describe, expect, it } from 'vitest';
import { tiersFrom } from './combat-wiring';
import { staminaFrac, statusText } from './combat-hud';

describe('tiersFrom', () => {
  it('uses weaponTiers or the best held weapon item, whichever is higher', () => {
    expect(tiersFrom(undefined)).toEqual({});
    expect(tiersFrom({ weaponTiers: { cutlass: 2 }, items: { dagger_t1: 1, dagger_t3: 1, cutlass_t1: 1 } })).toEqual({ cutlass: 2, dagger: 3 });
    expect(tiersFrom({ weaponTiers: {}, items: { deagle_t2: 0 } })).toEqual({});
  });
});
describe('status panel model', () => {
  it('shows ammo only for ranged weapons; stamina clamps', () => {
    expect(statusText({ weapon: 'Cutlass', hp: 1, stamina: 1, mag: 0, reserve: 0, ranged: false, guarding: false })).toBe('Cutlass');
    expect(statusText({ weapon: 'Deagle', hp: 1, stamina: 1, mag: 7, reserve: 21, ranged: true, guarding: false })).toBe('Deagle  7 / 21');
    expect(staminaFrac(150)).toBe(1); expect(staminaFrac(-5)).toBe(0); expect(staminaFrac(50)).toBe(0.5);
  });
});
