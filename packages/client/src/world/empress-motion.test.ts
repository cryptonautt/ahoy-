import { describe, expect, it } from 'vitest';
import {
  ARENA_WALL_MARGIN, EMPRESS_HEIGHT, EMPRESS_SCALE, EMPRESS_WINGSPAN, approach, castEnvelope, clipWeights, empressFloat, floatReach, hoverHeight, featherAt, featherFlights, idleFlapWeight, moveFlap, moveLean, orbPosition, planBossEvent, spikeEnvelope, turnToward, type V3,
} from './empress-motion';
import { EmpressView } from './empress-view';
import { dissolve, lunge, swingPose, IDLE_ARMS, WINDUP, STRIKE_END } from './wraith-swing';

describe('size', () => {
  it('is a towering boss that still fits the 34 m arena', () => {
    expect(EMPRESS_HEIGHT).toBeGreaterThan(5.5); expect(EMPRESS_WINGSPAN).toBeGreaterThanOrEqual(14);
    expect(EmpressView.fitsArena(34)).toBe(true);
    expect(EMPRESS_WINGSPAN / 2 + floatReach(4) + ARENA_WALL_MARGIN).toBeLessThanOrEqual(34);
  });
  it('hover keeps her crown well below the roof, and she floats low like the ghosts', () => {
    for (const gap of [14, 20, 30, 60]) { const h = hoverHeight(gap); expect(h + EMPRESS_HEIGHT).toBeLessThanOrEqual(gap - 2); expect(h).toBeGreaterThanOrEqual(0.6); }
    expect(hoverHeight(60)).toBeCloseTo(EMPRESS_SCALE, 5);
  });
});

describe('float', () => {
  it('stays inside the drift radius, bobs slowly and never snaps', () => {
    let prev = empressFloat(0), maxV = 0, maxY = 0;
    for (let i = 1; i <= 4000; i++) {
      const f = empressFloat(i * 0.05);
      expect(Math.hypot(f.x, f.z)).toBeLessThanOrEqual(4 * Math.SQRT2 + 1e-9);
      expect(Math.abs(f.x)).toBeLessThanOrEqual(floatReach(4) + 1e-9);
      maxV = Math.max(maxV, Math.hypot(f.x - prev.x, f.z - prev.z) / 0.05); maxY = Math.max(maxY, Math.abs(f.y));
      expect(Math.abs(f.y - prev.y)).toBeLessThan(0.1); expect(Math.abs(f.pitch)).toBeLessThan(0.12); expect(Math.abs(f.roll)).toBeLessThan(0.12);
      prev = { ...f };
    }
    expect(maxV).toBeLessThan(2);          // a lazy drift: under 2 m/s
    expect(maxY).toBeLessThan(0.6 * EMPRESS_SCALE);
  });
});

describe('blend helpers never snap', () => {
  it('approach and turnToward move at most rate*dt and arrive', () => {
    let v = 0; for (let i = 0; i < 100; i++) { const n = approach(v, 1, 0.22, 0.05); expect(n - v).toBeLessThanOrEqual(0.011 + 1e-9); v = n; }
    expect(approach(0.99, 1, 0.22, 0.5)).toBe(1);
    expect(turnToward(3.0, -3.0, 1, 0.1)).toBeGreaterThan(3.0);              // the short way round (through pi)
    expect(Math.abs(turnToward(0, 1, 0.9, 0.1))).toBeCloseTo(0.09, 6);
  });
  it('clip weights sum to one; the idle flap weight stays in range and is slow', () => {
    for (const [f, c] of [[0, 0], [0.5, 0.3], [1, 1], [0.2, 0.9]]) { const w = clipWeights(f, c); expect(w.hover + w.flap + w.cast).toBeCloseTo(1, 9); }
    let prev = idleFlapWeight(0);
    for (let i = 1; i < 2000; i++) { const w = idleFlapWeight(i * 0.05); expect(w).toBeGreaterThan(0.05); expect(w).toBeLessThan(0.95); expect(Math.abs(w - prev)).toBeLessThan(0.02); prev = w; }
  });
  it('the cast envelope eases in and out of a one-shot clip', () => {
    expect(castEnvelope(0, 2)).toBe(0); expect(castEnvelope(1, 2)).toBe(1); expect(castEnvelope(2, 2)).toBe(0);
    let prev = 0; for (let t = 0; t <= 2; t += 0.01) { const e = castEnvelope(t, 2); expect(Math.abs(e - prev)).toBeLessThan(0.05); prev = e; }
  });
});

describe('boss events -> light effects', () => {
  const marks = [{ x: 1, z: 2 }, { x: -3, z: 4 }, { x: 5, z: -6 }];
  it('light_orbs: cast, one sigil per mark at the right place and radius, alternating hands', () => {
    const p = planBossEvent({ t: 'telegraph', attack: 'light_orbs', seconds: 1.1, radius: 2.2, rMark: 2.2, marks });
    expect(p.cast).toBe(true); expect(p.sigils).toHaveLength(3); expect(p.strike).toBe(false);
    p.sigils.forEach((s, i) => { expect([s.x, s.z]).toEqual([marks[i].x, marks[i].z]); expect(s.r).toBe(2.2); expect(s.seconds).toBe(1.1); expect(s.hand).toBe(i % 2); });
  });
  it('light_volley: six sigils', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ x: i, z: -i }));
    expect(planBossEvent({ t: 'telegraph', attack: 'light_volley', seconds: 1.3, radius: 2, rMark: 2, marks: six }).sigils).toHaveLength(6);
  });
  it('strike: orbs fly to the same marks', () => {
    const p = planBossEvent({ t: 'strike', attack: 'light_orbs', radius: 2.2, rMark: 2.2, marks });
    expect(p.strike).toBe(true); expect(p.marks).toEqual(marks); expect(p.sigils).toHaveLength(0);
  });
  it('nova: a charge without marks, then a strike of the same radius', () => {
    const t = planBossEvent({ t: 'telegraph', attack: 'radiant_nova', seconds: 1.8, radius: 7 });
    expect(t.cast).toBe(true); expect(t.nova).toEqual({ radius: 7, seconds: 1.8 }); expect(t.sigils).toHaveLength(0);
    const s = planBossEvent({ t: 'strike', attack: 'radiant_nova', radius: 7 });
    expect(s.strike).toBe(true); expect(s.nova?.radius).toBe(7);
  });
  it('intro rises (no cast, no sigils); phase casts; defeated dissolves; null does nothing', () => {
    expect(planBossEvent({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })).toMatchObject({ cast: false, flapBoost: 2, sigils: [] });
    expect(planBossEvent({ t: 'phase', phase: 2 }).cast).toBe(true);
    expect(planBossEvent({ t: 'defeated' }).defeat).toBe(true);
    expect(planBossEvent(null)).toMatchObject({ cast: false, strike: false, defeat: false });
  });
  it('orb path is continuous across rise -> hold -> fly and ends on the mark', () => {
    const hand: V3 = [0, 8, 0], hover: V3 = [2, 10, 1], mark: V3 = [9, 0.5, 4];
    const d = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    expect(d(orbPosition('rise', 0, hand, hover, mark), hand)).toBeLessThan(1e-9);
    expect(d(orbPosition('rise', 1, hand, hover, mark), orbPosition('hold', 0, hand, hover, mark, 0))).toBeLessThan(1e-9);
    expect(d(orbPosition('hold', 0, hand, hover, mark, 0), orbPosition('fly', 0, hand, hover, mark))).toBeLessThan(1e-9);
    expect(d(orbPosition('fly', 1, hand, hover, mark), mark)).toBeLessThan(1e-9);
    let prev = orbPosition('fly', 0, hand, hover, mark); for (let k = 1; k <= 50; k++) { const p = orbPosition('fly', k / 50, hand, hover, mark); expect(d(p, prev)).toBeLessThan(1); prev = p; }
  });
});

describe('ghost swing', () => {
  it('rises and draws back in the wind-up, sweeps across at the strike, recovers to idle, continuously', () => {
    const at = (u: number) => swingPose(u);
    expect(at(0)).toEqual([...IDLE_ARMS]); expect(at(1)).toEqual([...IDLE_ARMS]);
    expect(at(WINDUP)[1]).toBeGreaterThan(1);                  // arms wide
    expect(at(WINDUP)[0]).toBeLessThan(0);                     // drawn back
    expect(at(STRIKE_END)[1]).toBeLessThan(0);                 // hands crossed after the sweep
    let prev = at(0);
    for (let i = 1; i <= 500; i++) { const p = at(i / 500); for (let k = 0; k < 4; k++) expect(Math.abs(p[k] - prev[k])).toBeLessThan(0.25); prev = [...p]; }
    const sweep = at(STRIKE_END)[1] - at(WINDUP)[1]; expect(sweep).toBeLessThan(-1.5);   // a wide arc
    expect(lunge(WINDUP)).toBeLessThan(0); expect(lunge(STRIKE_END)).toBeGreaterThan(0.9); expect(lunge(1)).toBe(0);
  });
  it('dissolve fades, sinks and finishes', () => {
    expect(dissolve(0)).toEqual({ alpha: 1, sink: 0, burst: 0 });
    const e = dissolve(10); expect(e.alpha).toBe(0); expect(e.sink).toBeGreaterThan(1);
  });
});

describe('feather volley (ranged skill)', () => {
  const origin = { x: 0, z: 0 }, marks = [1, 2, 3, 4, 5].map(i => ({ x: 3 * i, z: 0 }));
  it('telegraph: cast + a sigil per mark with no orbs; strike: feathers, not orbs', () => {
    const t = planBossEvent({ t: 'telegraph', attack: 'feather_volley', seconds: 1.4, radius: 1.6, rMark: 1.6, marks });
    expect(t.cast).toBe(true); expect(t.sigils).toHaveLength(5); expect(t.sigils.every(s => !s.orb && s.r === 1.6 && s.seconds === 1.4)).toBe(true); expect(t.feathers).toBe(true);
    const s = planBossEvent({ t: 'strike', attack: 'feather_volley', radius: 1.6, rMark: 1.6, marks });
    expect(s.strike).toBe(true); expect(s.feathers).toBe(true); expect(s.marks).toEqual(marks);
    expect(planBossEvent({ t: 'strike', attack: 'light_orbs', radius: 2.2, marks }).feathers).toBe(false);
    expect(planBossEvent({ t: 'telegraph', attack: 'light_orbs', seconds: 1, radius: 2.2, marks }).sigils.every(x => x.orb)).toBe(true);
  });
  it('a pos event changes nothing', () => { expect(planBossEvent({ t: 'pos', yaw: 1, speed: 2 } as never)).toMatchObject({ cast: false, strike: false, sigils: [], feathers: false }); });
  it('one feather per mark, nearest first, all away within 0.2 s, on one or two lines', () => {
    const f = featherFlights(origin, [0, 5, 0], marks, 0);
    expect(f).toHaveLength(5); expect(new Set(f.map(x => x.line)).size).toBe(1);
    expect(f[0]!.delay).toBe(0); expect(Math.max(...f.map(x => x.delay))).toBeCloseTo(0.2); for (let i = 1; i < f.length; i++) expect(f[i]!.to[0]).toBeGreaterThan(f[i - 1]!.to[0]);
    const two = featherFlights(origin, [0, 5, 0], [{ x: 3, z: 0 }, { x: 6, z: 0 }, { x: 0, z: 4 }, { x: 0, z: 8 }, { x: 0, z: 12 }], 0);
    expect(new Set(two.map(x => x.line)).size).toBe(2);
  });
  it('a feather starts at the launch point, ends on the mark and arcs between', () => {
    const f = featherFlights(origin, [0, 5, 0], marks, 1)[0]!, a = featherAt(f, 0), b = featherAt(f, 1), m = featherAt(f, 0.5);
    expect(a).toEqual([0, 5, 0]); expect(b[0]).toBeCloseTo(f.to[0]); expect(b[1]).toBeCloseTo(1.5); expect(m[1]).toBeGreaterThan((5 + 1.5) / 2);
  });
  it('spike envelope rises, holds and sinks; lean / flap grow with speed', () => {
    expect(spikeEnvelope(0)).toBe(0); expect(spikeEnvelope(0.3)).toBe(1); expect(spikeEnvelope(1.5)).toBe(0);
    expect(moveLean(0)).toBe(0); expect(moveLean(3.5)).toBeGreaterThan(0.1); expect(moveFlap(99)).toBeCloseTo(0.35);
  });
});
