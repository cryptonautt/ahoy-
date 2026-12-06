import { describe, expect, it } from 'vitest';
import { SHIP_CLASSES, type ShipClassId } from '@ahoy/shared';
import { createShip } from './ship.js';
import { fireBattery, stepProjectile, type Projectile } from './combat.js';

const ship = (id: string, shipClass: ShipClassId = 'light_skiff') => createShip({ id, name: id, faction: 'tide_reavers', shipClass, x: 0, z: 0, heading: 0, ammo: 220, maxAmmo: 220, now: 0 });
describe('player ship cannons', () => {
  for (const shipClass of Object.keys(SHIP_CLASSES) as ShipClassId[]) {
    it(shipClass + ' fires all three batteries with ammunition and reload enforced', () => {
      const s = ship('captain', shipClass);
      const balls: Projectile[] = [];
      let id = 0;
      for (const side of ['port', 'bow', 'starboard'] as const) {
        const n = side === 'bow' ? SHIP_CLASSES[shipClass].bowGuns : SHIP_CLASSES[shipClass].gunsPerSide;
        const before = s.ammo;
        expect(fireBattery(s, side, undefined, () => 0.5, () => ++id, balls).balls).toBe(n);
        expect(s.ammo).toBe(before - n);
        expect(fireBattery(s, side, undefined, () => 0.5, () => ++id, balls).result).toBe('reloading');
      }
      expect(balls.length).toBe(SHIP_CLASSES[shipClass].gunsPerSide * 2 + SHIP_CLASSES[shipClass].bowGuns);
    });
  }
  it('hits another human ship, including one of the same faction, without hitting the firing ship', () => {
    const a = ship('a'), b = ship('b');
    b.z = 45;
    const balls: Projectile[] = [];
    fireBattery(a, 'bow', undefined, () => 0.5, () => 1, balls);
    let outcome: ReturnType<typeof stepProjectile> = null;
    for (let i = 0; i < 100 && !outcome; i++) outcome = stepProjectile(balls[0], 0.02, [a, b]);
    expect(outcome?.kind).toBe('hit');
    if (outcome?.kind === 'hit') expect(outcome.ship.id).toBe('b');
  });
  it('blocks disabled, empty and sinking batteries', () => {
    const s = ship('a');
    const fire = () => fireBattery(s, 'bow', 0, () => 0.5, () => 1, []);
    expect(fireBattery(s, 'bow', 0, () => 0.5, () => 1, [], { disabled: true }).result).toBe('disabled');
    s.ammo = 0; expect(fire().result).toBe('out_of_ammo');
    s.sinking = true; expect(fire().result).toBe('sinking');
  });
});
