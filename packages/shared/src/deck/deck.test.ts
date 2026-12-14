// v4 Phase C (design §3, §8 C4): shared deck anchors, spot index contract, patch points, props, the walker.
import { describe, expect, it } from 'vitest';
import { DECK, SHIP_CLASSES, STATION_SPOTS } from '../balance.js';
import { SHIP_CLASS_ORDER, STATIONS, type ShipClassId } from '../types.js';
import { hullInfo } from './hull.js';
import { EDGE_MARGIN, type DeckLayout, type DeckSpot } from './layout.js';
import { claimTolFor, deckLayoutFor, deckPropsFor, inDeckBounds, patchPoint, spotsFor } from './spots.js';
import { clampToDeck, stepWalker, walkHeight } from './walk.js';

/** deck.ts SPACING (not exported): minimum distance between any two anchors. */
const SPACING = 0.85;
const anchors = (l: DeckLayout): DeckSpot[] => [...l.helm, ...l.cannons, ...l.repair, ...l.bail, ...l.fishing, ...l.idle];
const d = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe.each(SHIP_CLASS_ORDER)('deck anchors: %s', (cls: ShipClassId) => {
  const l = deckLayoutFor(cls);
  const h = hullInfo(cls);

  it('yields at least STATION_SPOTS anchors for every station', () => {
    for (const st of STATIONS) expect(spotsFor(l, st).length, st).toBeGreaterThanOrEqual(STATION_SPOTS[cls][st]);
  });

  it('keeps every pair of anchors at least SPACING apart (v3.1 measurement)', () => {
    const all = anchors(l);
    let min = Infinity;
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) min = Math.min(min, d(all[i], all[j]));
    expect(min).toBeGreaterThanOrEqual(SPACING - 1e-9);
  });

  it('keeps repair spots at least 1.3 m from every cannon spot', () => {
    for (const r of l.repair) for (const g of l.cannons) expect(d(r, g)).toBeGreaterThanOrEqual(1.3 - 1e-9);
  });

  it('keeps broadside gunners 0.75 m inside the half-beam and every anchor inside the bulwarks, feet on the surface', () => {
    for (const g of l.cannons.filter((s) => s.yaw !== 0)) expect(h.halfBeamAt(g.z) - Math.abs(g.x)).toBeGreaterThanOrEqual(EDGE_MARGIN + 0.15 - 1e-9);
    for (const a of anchors(l)) {
      expect(Math.abs(a.x)).toBeLessThanOrEqual(l.maxX(a.z) + 1e-6);
      expect(a.y).toBeCloseTo(l.surfaceAt(a.x, a.z), 9);
    }
  });

  it('orders cannon spots broadside-first (bow chasers last), never inventing anchors', () => {
    const s = spotsFor(l, 'cannons');
    expect(s.length).toBe(l.cannons.length);
    expect(new Set(s)).toEqual(new Set(l.cannons));
    const firstBow = s.findIndex((x) => x.yaw === 0);
    if (firstBow >= 0) expect(s.slice(firstBow).every((x) => x.yaw === 0)).toBe(true);
    expect(s.slice(0, STATION_SPOTS[cls].cannons).every((x) => x.yaw !== 0)).toBe(true);
    for (const st of ['helm', 'repair', 'bail', 'fishing'] as const) expect(spotsFor(l, st)).toBe(l[st]);
  });

  it('puts patch points at the rail of the hole side, facing outboard', () => {
    for (const along of [-0.44, -0.2, 0, 0.25, 0.44]) {
      const p = patchPoint(l, { side: 'port', along }), s = patchPoint(l, { side: 'starboard', along });
      expect(p.x).toBeGreaterThanOrEqual(0); expect(s.x).toBeLessThanOrEqual(0);
      expect(p.yaw).toBeCloseTo(Math.PI / 2); expect(s.yaw).toBeCloseTo(-Math.PI / 2);
      expect(Math.abs(p.x)).toBeCloseTo(l.maxX(p.z), 9);
      expect(inDeckBounds(cls, p.x * 0.98, p.z)).toBe(true);
    }
  });

  it('places props in free deck space (crate everywhere, hatch + food store from tier 2) clear of anchors', () => {
    const props = deckPropsFor(cls);
    const tier2 = SHIP_CLASS_ORDER.indexOf(cls) >= 1;
    expect(!!props.cargoHatch).toBe(tier2); expect(!!props.foodStore).toBe(tier2);
    for (const p of [props.ammoCrate, props.cargoHatch, props.foodStore]) {
      if (!p) continue;
      expect(Math.abs(p.x)).toBeLessThanOrEqual(l.maxX(p.z) + 0.3);
      // A crowded deck (the skiff) falls back to the tight anchor clearance (spots.ts PROP_ANCHOR_CLEAR_TIGHT).
      for (const a of anchors(l)) expect(d(p, a)).toBeGreaterThanOrEqual(cls === 'light_skiff' ? 0.6 : 0.9);
      for (const o of l.obstacles) expect(d(p, o)).toBeGreaterThanOrEqual(o.r + p.r);
    }
    expect(props.walkObstacles.length).toBe(tier2 ? 3 : 1);
    expect(deckPropsFor(cls)).toBe(props); // memoised
  });

  it('accepts every anchor in the server deck box and rejects points outside the hull', () => {
    for (const a of anchors(l)) expect(inDeckBounds(cls, a.x, a.z), `${a.x},${a.z}`).toBe(true);
    const { length: L, beam: B } = SHIP_CLASSES[cls];
    expect(inDeckBounds(cls, B, 0)).toBe(false);
    expect(inDeckBounds(cls, 0, L / 2)).toBe(false);
    expect(inDeckBounds(cls, NaN, 0)).toBe(false);
  });

  it('stepWalker never leaves |x| ≤ maxX(z) or the deck ends under random input', () => {
    let seed = 99;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    let pose = { x: l.idle[0].x, z: l.idle[0].z, yaw: 0 };
    for (let i = 0; i < 3000; i++) {
      const r = stepWalker(l, pose, { x: rnd() * 2 - 1, z: rnd() * 2 - 1, run: rnd() < 0.3 }, 1 / 30, deckPropsFor(cls).walkObstacles);
      expect(Math.abs(r.x)).toBeLessThanOrEqual(l.maxX(r.z) + 1e-6);
      expect(Math.abs(r.z)).toBeLessThanOrEqual(l.length / 2);
      expect(inDeckBounds(cls, r.x, r.z)).toBe(true); // the walker can always reach what the server accepts
      expect(d(r, pose)).toBeLessThanOrEqual(DECK.walkSpeed * DECK.runMult / 30 + 0.5);
      pose = r;
    }
  });
});

describe('stepWalker', () => {
  it('walks at DECK.walkSpeed (× runMult running) and faces the movement', () => {
    const l = deckLayoutFor('iron_frigate');
    const start = { x: 0.8, z: 2, yaw: 0 };
    const a = stepWalker(l, start, { x: 0, z: 1 }, 0.1);
    expect(a.z - start.z).toBeCloseTo(DECK.walkSpeed * 0.1, 6);
    expect(a.yaw).toBeCloseTo(0);
    const b = stepWalker(l, start, { x: 0, z: 2, run: true }, 0.1);
    expect(b.z - start.z).toBeCloseTo(DECK.walkSpeed * DECK.runMult * 0.1, 6);
    const c = stepWalker(l, start, { x: -1, z: 0 }, 0.1);
    expect(c.yaw).toBeCloseTo(-Math.PI / 2);
    const still = stepWalker(l, { ...start, yaw: 1.2 }, { x: 0, z: 0 }, 0.1);
    expect(still).toMatchObject({ x: start.x, z: start.z, yaw: 1.2, onStairs: false });
  });

  it('pushes the walker out of the masts instead of through them', () => {
    const l = deckLayoutFor('light_skiff');
    const mast = l.obstacles[0];
    let pose = { x: 0, z: mast.z - 1.5, yaw: 0 };
    for (let i = 0; i < 60; i++) {
      pose = stepWalker(l, pose, { x: 0, z: 1 }, 1 / 30);
      expect(d(pose, mast)).toBeGreaterThanOrEqual(mast.r + 0.25 - 1e-6);
    }
  });

  it('the castle front wall blocks except up the stairs; the stairs ramp from deck to castle top', () => {
    const l = deckLayoutFor('storm_brig');
    const c = l.castle!, st = l.stairs[0];
    // Main deck, beside the stairs: walking aft hits the wall.
    let pose = { x: 0, z: c.z1 + 2, yaw: Math.PI };
    for (let i = 0; i < 90; i++) pose = stepWalker(l, pose, { x: 0, z: -1 }, 1 / 30);
    expect(pose.z).toBeGreaterThanOrEqual(c.z1 + 0.3 - 1e-9);
    // From the foot of a flight: straight up onto the castle top.
    pose = { x: st.x, z: st.footZ + 0.3, yaw: Math.PI };
    let maxY = 0, sawStairs = false;
    for (let i = 0; i < 120; i++) {
      const r = stepWalker(l, pose, { x: 0, z: -1 }, 1 / 30);
      maxY = Math.max(maxY, r.y); sawStairs ||= r.onStairs;
      pose = r;
    }
    expect(sawStairs).toBe(true);
    expect(pose.z).toBeLessThan(c.z1);
    expect(l.onCastle(pose.x, pose.z)).toBe(true);
    expect(stepWalker(l, pose, { x: 0, z: 0 }, 0).y).toBeCloseTo(c.top, 6);
    expect(maxY).toBeLessThanOrEqual(c.top + 1e-9);
    // Halfway up the flight the height is between deck and top.
    const mid = walkHeight(l, st.x, (st.footZ + st.edgeZ) / 2);
    expect(mid.onStairs).toBe(true);
    expect(mid.y).toBeGreaterThan(l.surfaceAt(st.x, st.footZ) + 0.1); expect(mid.y).toBeLessThan(c.top - 0.1);
    // On the castle top away from the stairs: the front edge stops you (no jumping down).
    pose = { x: 0, z: c.z1 - 1.5, yaw: 0 };
    for (let i = 0; i < 90; i++) pose = stepWalker(l, pose, { x: 0, z: 1 }, 1 / 30);
    expect(pose.z).toBeLessThan(c.z1);
    expect(l.onCastle(pose.x, pose.z)).toBe(true);
  });

  it('no side entry onto the upper part of a flight from the main deck', () => {
    const l = deckLayoutFor('sovereign');
    const c = l.castle!, st = l.stairs[0];
    const z = c.z1 + st.run * 0.3;
    const from = { x: st.x + st.width / 2 + 0.3, z };
    const p = clampToDeck(l, from, st.x, z);
    expect(Math.abs(p.x - st.x)).toBeGreaterThan(st.width / 2);
  });

  it('claim tolerance is tighter on the skiff', () => {
    expect(claimTolFor('light_skiff')).toBe(DECK.claimTolSkiff);
    expect(claimTolFor('sovereign')).toBe(DECK.claimTol);
  });
});
