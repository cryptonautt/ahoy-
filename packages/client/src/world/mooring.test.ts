import { describe, expect, it } from 'vitest';
import { ISLANDS, SHIP_CLASSES, SHIP_CLASS_ORDER, berthFor, onPier, pierOf, type DockSide } from '@ahoy/shared';
import { lanternGlow, pierToWorld, planMooring, ropeCurve } from './mooring';
import { standY } from './footing';

const hullOf = (cls: (typeof SHIP_CLASS_ORDER)[number]) => {
  const s = SHIP_CLASSES[cls];
  // Same shape as ShipVisual: half-beam tapers to the ends, the deck is a metre or two above the water.
  return { length: s.length, halfBeamAt: (z: number) => (s.beam / 2) * Math.max(0.15, 1 - Math.pow(Math.abs(z) / (s.length / 2), 3)), deckAt: (_z: number) => 1.6 };
};

describe('rope curve', () => {
  it('runs end to end, sags in the middle and stays straight with no sag', () => {
    const pts = ropeCurve({ x: 0, y: 2, z: 0 }, { x: 10, y: 1, z: 0 }, 1, 10);
    expect(pts).toHaveLength(11);
    expect(pts[0]).toEqual({ x: 0, y: 2, z: 0 });
    expect(pts[10]).toEqual({ x: 10, y: 1, z: 0 });
    expect(pts[5].y).toBeCloseTo(1.5 - 1, 6);
    for (const p of ropeCurve({ x: 0, y: 1, z: 0 }, { x: 4, y: 1, z: 4 }, 0)) expect(p.y).toBe(1);
  });
});

describe('pier-local to world', () => {
  it('maps along-pier (v) to the pier heading and across (u) to its right', () => {
    const p = { x: 100, z: 50, yaw: 0 };
    expect(pierToWorld(p, 0, 5, 1)).toEqual({ x: 100, y: 1, z: 55 });
    const r = pierToWorld(p, 2, 0, 0);
    expect(r.x).toBeCloseTo(102, 6); expect(r.z).toBeCloseTo(50, 6);
    const q = pierToWorld({ x: 0, z: 0, yaw: Math.PI / 2 }, 0, 4, 0);
    expect(q.x).toBeCloseTo(4, 6); expect(q.z).toBeCloseTo(0, 6);
  });
});

describe('mooring plan', () => {
  it('puts posts on the pier edge facing the ship, cleats on the pier side of the hull, and the gangway on the planking', () => {
    for (const isl of ISLANDS) for (const cls of SHIP_CLASS_ORDER) for (const side of [-1, 1] as DockSide[]) {
      const plan = planMooring(isl, cls, side, hullOf(cls))!;
      expect(plan, `${isl.id} ${cls} ${side}`).toBeTruthy();
      const pier = pierOf(isl)!;
      for (const p of plan.posts) {
        expect(onPier(p.x, p.z, 0.3)?.id).toBe(isl.id);
        expect(p.y).toBeGreaterThan(pier.y);
      }
      // The ship lies on the pier's +side, so the pier is on its local -side.
      for (const c of plan.cleats) expect(Math.sign(c.x)).toBe(-side);
      for (const f of plan.fenders) expect(Math.sign(f.x)).toBe(-side);
      expect(onPier(plan.gangPier.x, plan.gangPier.z, 0.1)?.id).toBe(isl.id);
      expect(plan.gangPier.y).toBeCloseTo(pier.y + 0.06, 6);
      expect(Math.abs(plan.gangShip.z)).toBeLessThanOrEqual(SHIP_CLASSES[cls].length * 0.3 + 1e-9);
      expect(plan.cleats[0].z).toBeGreaterThan(plan.cleats[1].z); // bow ahead of stern
      expect(plan.lantern.z).toBeLessThan(0); // at the stern
    }
  });

  it('ties up where the server says: the posts are never far from the hull cleats', () => {
    for (const isl of ISLANDS) for (const cls of ['light_skiff', 'storm_brig', 'sovereign'] as const) {
      const side: DockSide = 1;
      const plan = planMooring(isl, cls, side, hullOf(cls))!;
      const b = berthFor(isl, cls, side)!;
      const sin = Math.sin(b.heading), cos = Math.cos(b.heading);
      plan.cleats.forEach((c, i) => {
        // body-local to world with the berth heading (local +x = right, +z = forward)
        const wx = b.x + c.x * cos + c.z * sin, wz = b.z - c.x * sin + c.z * cos;
        const d = Math.hypot(wx - plan.posts[i].x, wz - plan.posts[i].z);
        expect(d, `${isl.id} ${cls} line ${i}`).toBeLessThan(SHIP_CLASSES[cls].length * 0.5 + 6);
      });
    }
  });
});

describe('lantern', () => {
  it('is off by day, full at night and fades through dusk', () => {
    expect(lanternGlow(1)).toBe(0);
    expect(lanternGlow(0.7)).toBe(0);
    expect(lanternGlow(0)).toBe(1);
    expect(lanternGlow(0.3)).toBeCloseTo(1, 9);
    const mid = lanternGlow(0.5);
    expect(mid).toBeGreaterThan(0); expect(mid).toBeLessThan(1);
    expect(lanternGlow(0.4)).toBeGreaterThan(lanternGlow(0.6));
    expect(lanternGlow(NaN)).toBe(0);
  });
});

describe('standing height', () => {
  it('stands on the planking over the pier, on the ground ashore and on the seabed in the sea', () => {
    for (const isl of ISLANDS) {
      const pier = pierOf(isl)!;
      // The seaward half of the pier is over water: the figure stands at deck height, not on the seabed.
      const tip = pierToWorld(pier, 0, pier.d * 0.4, 0);
      expect(onPier(tip.x, tip.z)?.id).toBe(isl.id);
      expect(standY(tip.x, tip.z)).toBeCloseTo(pier.y, 6);
      expect(standY(isl.x, isl.z)).toBeGreaterThan(1);
    }
    expect(standY(0, 0)).toBeLessThan(-20);
  });
});
