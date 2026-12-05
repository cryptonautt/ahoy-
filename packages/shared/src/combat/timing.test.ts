import { describe, expect, it } from 'vitest';
import { ENEMIES } from './enemies.js';
import { IMPACT_U, enemyTiming, weaponTiming } from './timing.js';
import { WEAPONS } from './weapons.js';

describe('attack timing (visible cut == server strike)', () => {
  it('every enemy attack: the clip impact lands at the server strike time', () => {
    for (const e of Object.values(ENEMIES)) for (const a of e.attacks) {
      const t = enemyTiming(a);
      const visible = t.delaySec + t.clipSec * IMPACT_U[t.pose];
      expect(Math.abs(visible - a.windupSec), `${e.id}.${a.id}`).toBeLessThan(0.02);
      expect(t.impactSec).toBeCloseTo(a.windupSec, 6);
    }
  });
  it('every weapon: impact falls inside the clip and ranged shots are instant', () => {
    for (const w of Object.values(WEAPONS)) for (let i = 0; i < w.comboLength; i++) {
      const t = weaponTiming(w, i);
      expect(t.impactSec).toBeGreaterThanOrEqual(0); expect(t.impactSec).toBeLessThan(t.clipSec);
      expect(t.impactSec).toBeCloseTo(t.clipSec * IMPACT_U[t.pose], 9);
      if (w.kind === 'ranged') expect(t.impactSec).toBe(0);
    }
  });
  it('dagger finishers lunge; cutlass always slashes; faster weapons land sooner', () => {
    expect(weaponTiming(WEAPONS.dagger_t1, 2).pose).toBe('lunge'); expect(weaponTiming(WEAPONS.dagger_t1, 0).pose).toBe('stab');
    expect(weaponTiming(WEAPONS.cutlass_t3, 2).pose).toBe('slash');
    expect(weaponTiming(WEAPONS.dagger_t4, 0).impactSec).toBeLessThan(weaponTiming(WEAPONS.cutlass_t4, 0).impactSec);
  });
  it('ranged enemies aim first, then fire', () => {
    const t = enemyTiming(ENEMIES.ranged.attacks[0]);
    expect(t.pose).toBe('shoot'); expect(t.delaySec).toBeCloseTo(ENEMIES.ranged.attacks[0].windupSec);
  });
});
