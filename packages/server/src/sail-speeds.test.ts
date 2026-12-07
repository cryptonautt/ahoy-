import { describe, expect, it } from 'vitest';
import {
  ISLANDS, MAX_SAIL_LEVEL, SAIL_SPEED_FACTOR, SHIP_CLASSES, SHIP_CLASS_ORDER, SHIP_SPEED_CAP, SHIP_SPEED_REF, TICK_RATE,
  SHORE_MARGIN, pushOffIslands, shoreRadius, type SailLevel,
} from '@ahoy/shared';
import { parseRaw } from './session.js';
import { createShip, stepMotion } from './world/ship.js';

const DT = 1 / TICK_RATE;
const mk = (shipClass: (typeof SHIP_CLASS_ORDER)[number], sail: SailLevel, x = 0, z = 0, heading = 0) => {
  const s = createShip({ id: 's', name: 's', faction: 'saltborn', shipClass, x, z, heading, ammo: 10, maxAmmo: 10, now: 0 });
  s.sail = sail;
  return s;
};
const topSpeed = (c: (typeof SHIP_CLASS_ORDER)[number], sail: SailLevel) => {
  const s = mk(c, sail);
  for (let i = 0; i < TICK_RATE * 120; i++) stepMotion(s, DT);
  return s.speed;
};

describe('sail levels 0-5', () => {
  it('has six levels with strictly increasing speed, Speed 3 unchanged at the reference', () => {
    expect(MAX_SAIL_LEVEL).toBe(5);
    for (let i = 1; i <= MAX_SAIL_LEVEL; i++) expect(SAIL_SPEED_FACTOR[i]).toBeGreaterThan(SAIL_SPEED_FACTOR[i - 1]);
    expect(SAIL_SPEED_FACTOR.slice(0, 4)).toEqual([0, 0.4, 0.7, 1.0]);
    expect(SHIP_SPEED_CAP).toBeCloseTo(SHIP_SPEED_REF * SAIL_SPEED_FACTOR[5]);
  });

  it('every class reaches its per-level top speed, Speed 5 clearly faster than Speed 3, class ordering kept', () => {
    for (const c of SHIP_CLASS_ORDER) {
      let prev = -1;
      for (let lv = 0 as SailLevel; lv <= MAX_SAIL_LEVEL; lv = (lv + 1) as SailLevel) {
        const v = topSpeed(c, lv);
        expect(v).toBeGreaterThan(prev);
        prev = v;
      }
      const s3 = topSpeed(c, 3), s5 = topSpeed(c, 5);
      expect(s5 / s3).toBeGreaterThan(1.3);
      expect(s5).toBeLessThanOrEqual(SHIP_SPEED_CAP + 1e-9);
    }
    expect(topSpeed('light_skiff', 5)).toBeGreaterThan(topSpeed('sovereign', 5));
  });

  it('server input validation clamps sail to 0..5 (no speed exploit via sail 9 / -3 / NaN)', () => {
    const sail = (v: unknown) => {
      const r = parseRaw(JSON.stringify({ t: 'input', seq: 1, steer: 0, sail: v }));
      return r.ok && r.msg.t === 'input' ? r.msg.sail : null;
    };
    expect(sail(9)).toBe(5);
    expect(sail(5)).toBe(5);
    expect(sail(4.4)).toBe(4);
    expect(sail(-3)).toBe(0);
    expect(sail('x')).toBeNull();
  });

  it('cannot tunnel through an island at Speed 5: per-tick travel is far below the shoreline margin, and the push-out holds', () => {
    for (const c of SHIP_CLASS_ORDER) {
      const half = SHIP_CLASSES[c].length / 2;
      const perTick = SHIP_SPEED_CAP * DT * 5; // server catches up at most 5 ticks per frame
      expect(perTick).toBeLessThan(5);
      for (const isl of ISLANDS) {
        // Sail straight at the island centre from 400 m out at full overdrive; the hull must never enter the shore limit.
        const ang = 0.7;
        const sx = isl.x + Math.cos(ang) * (isl.radius * 1.6 + 400), sz = isl.z + Math.sin(ang) * (isl.radius * 1.6 + 400);
        const s = mk(c, 5, sx, sz, Math.atan2(isl.x - sx, isl.z - sz));
        s.speed = SHIP_SPEED_CAP;
        for (let i = 0; i < TICK_RATE * 200; i++) {
          stepMotion(s, DT);
          const p = pushOffIslands(s.x, s.z, half);
          s.x = p.x; s.z = p.z;
          if (p.overlap > 0) s.speed *= 0.25;
          const limit = shoreRadius(isl, Math.atan2(s.z - isl.z, s.x - isl.x)) + SHORE_MARGIN + half * 0.6;
          expect(Math.hypot(s.x - isl.x, s.z - isl.z)).toBeGreaterThanOrEqual(limit - 1e-6);
        }
      }
    }
  });
});
