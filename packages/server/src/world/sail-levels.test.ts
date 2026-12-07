import { describe, expect, it } from 'vitest';
import type { SailLevel } from '@ahoy/shared';
import { MAX_SAIL_LEVEL, SHIP_SPEED_CAP, SHIP_SPEED5_CAP, TICK_RATE } from '@ahoy/shared';
import { createShip, stepMotion } from './ship.js';

function sail(level: SailLevel, steer = 0, seconds = 60) {
  const s = createShip({ id: 's', name: 's', faction: 'saltborn', shipClass: 'coastal_cutter', x: 0, z: 0, heading: 0, ammo: 10, maxAmmo: 10, now: 0 });
  s.sail = level; s.steer = steer;
  for (let i = 0; i < seconds * TICK_RATE; i++) stepMotion(s, 1 / TICK_RATE);
  return s;
}

describe('sail levels 1..5 (Speed 5)', () => {
  it('each level settles at a strictly higher speed; level 3 = old 5 m/s max, level 5 = Speed 5', () => {
    const v = ([0, 1, 2, 3, 4, 5] as SailLevel[]).map(l => sail(l).speed);
    for (let i = 1; i < v.length; i++) expect(v[i]).toBeGreaterThan(v[i - 1] + 0.5);
    expect(v[3]).toBeCloseTo(SHIP_SPEED_CAP, 1);
    expect(v[5]).toBeCloseTo(SHIP_SPEED5_CAP, 1);
    expect(MAX_SAIL_LEVEL).toBe(5);
  });
  it('lowering the sail from Speed 5 slows the ship smoothly back down', () => {
    const s = sail(5);
    s.sail = 3;
    let prev = s.speed;
    for (let i = 0; i < 20 * TICK_RATE; i++) { stepMotion(s, 1 / TICK_RATE); expect(s.speed).toBeLessThanOrEqual(prev + 1e-9); prev = s.speed; }
    expect(s.speed).toBeCloseTo(SHIP_SPEED_CAP, 1);
  });
  it('keeps a controllable turning circle at Speed 5', () => {
    const radius = (l: SailLevel) => {
      const s = sail(l, 1, 30); const h0 = s.heading;
      stepMotion(s, 1 / TICK_RATE);
      let dh = s.heading - h0; if (dh < -Math.PI) dh += 2 * Math.PI;
      return Math.abs(s.speed / (dh * TICK_RATE));
    };
    const r3 = radius(3), r5 = radius(5);
    console.log('turn radius m: level3', r3.toFixed(1), 'level5', r5.toFixed(1));
    expect(r5).toBeGreaterThan(r3);
    expect(r5).toBeLessThan(r3 * 3);
  });
});
