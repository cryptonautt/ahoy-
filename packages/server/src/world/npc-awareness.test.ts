// NPC behaviour — pure decision logic (npc-awareness.ts): temperaments, awareness rates, fight-or-flee, flee steering,
// class-scaled spawn weights.
import { describe, expect, it } from 'vitest';
import { HARBOR_POSITIONS, NPC_AI, NPC_SHIPS, WORLD_SIZE, wrapAngle, type ShipClassId } from '@ahoy/shared';
import {
  alertState, decideStance, fleeHeading, lookoutArc, nextPauseGap, npcClassWeights, pauseLength, pickWeighted, rollTemperament,
  shipNoticeRate, strengthRatio, swimmerAwarenessRate, swimmerNoise, swimmerSpotChance,
} from './npc-awareness.js';

const lcg = (seed: number) => { let s = seed >>> 0; return () => { s = (1664525 * s + 1013904223) >>> 0; return s / 4294967296; }; };

describe('temperaments and stops', () => {
  it('rolls varied personalities from the world rng (deterministic per seed)', () => {
    const kinds = new Map<string, number>();
    let never = 0;
    const rng = lcg(1);
    for (let i = 0; i < 400; i++) {
      const t = rollTemperament(rng);
      kinds.set(t.kind, (kinds.get(t.kind) ?? 0) + 1);
      if (!t.pauses) never++;
      expect(t.pauseSec).toBeGreaterThanOrEqual(NPC_AI.pause.durationSec[0]);
      expect(t.pauseSec).toBeLessThanOrEqual(NPC_AI.pause.durationSec[1]);
    }
    expect([...kinds.keys()].sort()).toEqual(['bold', 'steady', 'timid']);
    expect(never / 400).toBeGreaterThan(0.1);
    expect(never / 400).toBeLessThan(0.3);
    expect(rollTemperament(lcg(7))).toEqual(rollTemperament(lcg(7)));
  });

  it('stop gaps and lengths vary per stop; ships that never stop get Infinity', () => {
    const t = { ...rollTemperament(lcg(3)), pauses: true, pauseGapSec: 40, pauseSec: 6 };
    const rng = lcg(11);
    const gaps = Array.from({ length: 20 }, () => nextPauseGap(t, rng));
    const lens = Array.from({ length: 20 }, () => pauseLength(t, rng));
    expect(new Set(gaps.map(g => g.toFixed(3))).size).toBeGreaterThan(15);
    for (const g of gaps) { expect(g).toBeGreaterThanOrEqual(40 * (1 - NPC_AI.pause.gapJitter)); expect(g).toBeLessThanOrEqual(40 * (1 + NPC_AI.pause.gapJitter)); }
    for (const l of lens) { expect(l).toBeGreaterThanOrEqual(6 * 0.7 - 1e-9); expect(l).toBeLessThanOrEqual(6 * 1.3 + 1e-9); }
    expect(nextPauseGap({ ...t, pauses: false }, rng)).toBe(Infinity);
  });
});

describe('awareness rates', () => {
  const base = { dist: 120, speed: 6, length: 14, arc: 1, vigilance: 1, paused: false };
  it('ships: instant at point blank, nothing beyond the detection range (not 160 m any more)', () => {
    expect(shipNoticeRate({ ...base, dist: NPC_AI.ship.instantRange - 1 })).toBe(Infinity);
    expect(shipNoticeRate({ ...base, dist: NPC_AI.ship.detectRange + 1 })).toBe(0);
    // At the old 160 m aggro radius a calm skiff takes several seconds to be noticed.
    expect(1 / shipNoticeRate({ ...base, dist: NPC_SHIPS.aggroRadius, speed: 0, length: 10 })).toBeGreaterThan(5);
  });
  it('ships: closer, faster, bigger, ahead and alert lookouts all notice sooner', () => {
    const r = shipNoticeRate(base);
    expect(shipNoticeRate({ ...base, dist: 80 })).toBeGreaterThan(r);
    expect(shipNoticeRate({ ...base, speed: 14 })).toBeGreaterThan(r);
    expect(shipNoticeRate({ ...base, length: 28 })).toBeGreaterThan(r);
    expect(shipNoticeRate({ ...base, vigilance: 1.2 })).toBeGreaterThan(r);
    expect(shipNoticeRate({ ...base, paused: true })).toBeLessThan(r);
    const ahead = lookoutArc(0, 0, 0, 0, 100, NPC_AI.ship.aheadMult, NPC_AI.ship.asternMult);
    const astern = lookoutArc(0, 0, 0, 0, -100, NPC_AI.ship.aheadMult, NPC_AI.ship.asternMult);
    expect(ahead).toBeCloseTo(NPC_AI.ship.aheadMult);
    expect(astern).toBeCloseTo(NPC_AI.ship.asternMult);
  });
  it('swimmers: still < slow < full speed < climbing; the automatic chase burst adds no noise; far and quiet never builds awareness', () => {
    expect(swimmerNoise('swimming', 0)).toBeLessThan(swimmerNoise('swimming', 2.5));
    expect(swimmerNoise('swimming', 2.5)).toBeLessThan(swimmerNoise('swimming', 5));
    expect(swimmerNoise('swimming', 7)).toBe(swimmerNoise('swimming', 5));
    expect(swimmerNoise('swimming', 7)).toBeLessThan(swimmerNoise('climbing', 0));
    const at = (dist: number, noise: number) => swimmerAwarenessRate({ dist, noise, arc: 1, vigilance: 1, paused: false });
    expect(at(50, swimmerNoise('swimming', 0))).toBeLessThan(0);
    expect(at(40, swimmerNoise('swimming', 5))).toBeLessThan(0);
    expect(at(8, swimmerNoise('swimming', 7))).toBeGreaterThan(0);
    expect(swimmerSpotChance(0, 1)).toBe(0);
    expect(swimmerSpotChance(1, 0.05)).toBe(1);
    expect(swimmerSpotChance(0.5, 0.05)).toBeGreaterThan(swimmerSpotChance(0.2, 0.05));
  });
});

describe('fight or flee', () => {
  const steady = { courage: NPC_AI.temperaments.steady.courage, fleeHullFrac: NPC_AI.temperaments.steady.fleeHullFrac };
  const bold = { courage: NPC_AI.temperaments.bold.courage, fleeHullFrac: NPC_AI.temperaments.bold.fleeHullFrac };
  const timid = { courage: NPC_AI.temperaments.timid.courage, fleeHullFrac: NPC_AI.temperaments.timid.fleeHullFrac };
  const vs = (selfClass: ShipClassId, threatClass: ShipClassId, temperament = steady, o: Partial<Parameters<typeof decideStance>[0]> = {}) =>
    decideStance({ selfClass, selfHullFrac: 1, selfAmmo: 20, threatClass, threatHullFrac: 1, dist: 150, temperament, ...o });

  it('strength ratio grows with the threat class and with our own damage', () => {
    expect(strengthRatio('light_skiff', 1, 'light_skiff', 1)).toBeCloseTo(1);
    expect(strengthRatio('light_skiff', 1, 'storm_brig', 1)).toBeGreaterThan(2);
    expect(strengthRatio('light_skiff', 0.5, 'light_skiff', 1)).toBeGreaterThan(1.3);
  });
  it('flees from bigger classes, fights equals; temperament moves the line', () => {
    expect(vs('light_skiff', 'light_skiff')).toBe('fight');
    expect(vs('light_skiff', 'storm_brig')).toBe('flee');
    expect(vs('light_skiff', 'iron_frigate', bold)).toBe('flee');
    expect(vs('light_skiff', 'coastal_cutter', bold)).toBe('fight');
    expect(vs('light_skiff', 'coastal_cutter', steady)).toBe('flee');
    expect(vs('light_skiff', 'light_skiff', timid)).toBe('flee');
    expect(vs('storm_brig', 'light_skiff', timid)).toBe('fight');
  });
  it('low hull or no ammo means flee; cornered at close range means fight', () => {
    expect(vs('storm_brig', 'light_skiff', steady, { selfHullFrac: 0.2 })).toBe('flee');
    expect(vs('storm_brig', 'light_skiff', steady, { selfAmmo: 0 })).toBe('flee');
    const ratio = strengthRatio('light_skiff', 1, 'coastal_cutter', 1);
    const t = { courage: ratio / 1.2, fleeHullFrac: 0.2 };
    expect(vs('light_skiff', 'coastal_cutter', t, { dist: 150 })).toBe('flee');
    expect(vs('light_skiff', 'coastal_cutter', t, { dist: NPC_AI.stance.cornerRange - 10 })).toBe('fight');
    // Hysteresis: already fighting, it takes a clearly stronger enemy to break off.
    const edge = { courage: ratio / 1.05, fleeHullFrac: 0.2 };
    expect(vs('light_skiff', 'coastal_cutter', edge)).toBe('flee');
    expect(vs('light_skiff', 'coastal_cutter', edge, { fighting: true })).toBe('fight');
  });
  it('flee heading points away from the threat, and bends away from the world edge and harbors', () => {
    const away = fleeHeading(0, 0, 0, -100); // threat to the south -> run north (+z, heading 0)
    expect(Math.abs(wrapAngle(away - 0))).toBeLessThan(0.01);
    const half = WORLD_SIZE / 2;
    // Pinned against the east edge with the threat to the west: must not head straight into the edge.
    const edge = fleeHeading(half - 20, 0, half - 120, 0);
    expect(Math.sin(edge)).toBeLessThan(0.2);
    const h = HARBOR_POSITIONS.ember_fleet;
    // Threat pushes us toward a harbor: the heading bends away from it.
    const toward = Math.atan2(h.x - (h.x - 200), h.z - h.z); // due east, straight at the harbor
    const run = fleeHeading(h.x - 200, h.z, h.x - 300, h.z);
    const dot = Math.sin(run) * Math.sin(toward) + Math.cos(run) * Math.cos(toward);
    expect(dot).toBeLessThan(0.75);
    expect(dot).toBeGreaterThan(-0.75); // ...without turning back into the threat
  });
  it('alert state for clients', () => {
    expect(alertState({ targetId: null })).toBe('calm');
    expect(alertState({ targetId: 'x' })).toBe('alert');
    expect(alertState({ targetId: null, threats: { a: { kind: 'swimmer', level: 0.5, detected: false } } })).toBe('alert');
    expect(alertState({ targetId: null, mode: 'flee', fleeFromId: 's' })).toBe('fleeing');
  });
});

describe('class-scaled spawning', () => {
  const share = (w: Record<ShipClassId, number>, classes: ShipClassId[]) => {
    const total = Object.values(w).reduce((a, b) => a + b, 0);
    return classes.reduce((a, c) => a + w[c], 0) / total;
  };
  const LARGE: ShipClassId[] = ['storm_brig', 'iron_frigate', 'sovereign'];
  const SMALL: ShipClassId[] = ['light_skiff', 'coastal_cutter'];

  it('nobody at sea: the old 2 skiffs : 1 cutter mix', () => {
    const w = npcClassWeights([], [], 5);
    expect(share(w, ['light_skiff'])).toBeCloseTo(2 / 3);
    expect(share(w, LARGE)).toBe(0);
  });
  it('bigger player ships shift the mix toward bigger smugglers, but small prey stays common', () => {
    const skiff = npcClassWeights(['light_skiff'], [], 5), frigate = npcClassWeights(['iron_frigate'], [], 5);
    expect(share(skiff, LARGE)).toBeLessThan(0.15);
    expect(share(frigate, LARGE)).toBeGreaterThan(0.5);
    expect(share(frigate, SMALL)).toBeGreaterThan(0.3);
    expect(share(npcClassWeights(['sovereign'], [], 5), ['light_skiff'])).toBeGreaterThan(0.2);
    // A mixed fleet sits in between.
    const mixed = npcClassWeights(['light_skiff', 'iron_frigate'], [], 5);
    expect(share(mixed, LARGE)).toBeGreaterThan(share(skiff, LARGE));
    expect(share(mixed, LARGE)).toBeLessThan(share(frigate, LARGE));
  });
  it('never more than half the NPC fleet is large', () => {
    const cap = Math.floor(NPC_AI.maxLargeFrac * 5);
    const full = npcClassWeights(['sovereign'], Array(cap).fill('storm_brig'), 5);
    expect(share(full, LARGE)).toBe(0);
    expect(share(npcClassWeights(['sovereign'], Array(cap - 1).fill('storm_brig'), 5), LARGE)).toBeGreaterThan(0);
  });
  it('weighted pick follows the weights', () => {
    const rng = lcg(5);
    const n = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 3000; i++) n[pickWeighted(rng, { a: 3, b: 1, c: 0 })]++;
    expect(n.c).toBe(0);
    expect(n.a / 3000).toBeGreaterThan(0.7);
    expect(n.a / 3000).toBeLessThan(0.8);
  });
});
