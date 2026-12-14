import { describe, expect, it } from 'vitest';
import { IMPACT_U } from '@ahoy/shared';
import { columnFade, columnRows, comboStep, fanAnchors, isSlashPose, slashStyle, strikeWindow, sweepAngles, STEP_COLORS } from './slash-plan';

describe('slash plan', () => {
  it('the strike window brackets the impact phase and stays inside the clip', () => {
    for (const pose of ['slash', 'stab', 'lunge'] as const) for (const sec of [0.22, 0.4, 0.9]) {
      const w = strikeWindow(pose, sec), imp = IMPACT_U[pose] * sec;
      expect(w.start).toBeLessThan(imp); expect(w.end).toBeGreaterThan(imp); expect(w.start).toBeGreaterThanOrEqual(0); expect(w.end).toBeLessThanOrEqual(sec);
    }
    expect(isSlashPose('slash')).toBe(true); expect(isSlashPose('shoot')).toBe(false);
  });
  it('combo steps: opener, follow-up, finisher (only for chains longer than one)', () => {
    expect([0, 1, 2].map((i) => comboStep(i, 3))).toEqual([0, 1, 2]);
    expect(comboStep(0, 1)).toBe(0); expect(comboStep(3, 5)).toBe(1); expect(comboStep(4, 5)).toBe(2);
  });
  it('colours per step differ (cyan, gold, magenta) and the finisher is wider and brighter than the opener', () => {
    const a = slashStyle(0, 3, 1), b = slashStyle(1, 3, 1), c = slashStyle(2, 3, 1);
    expect(new Set([a.edge, b.edge, c.edge]).size).toBe(3);
    expect(a.edge).toBe(STEP_COLORS[0][1]);
    expect(c.width).toBeGreaterThan(a.width); expect(c.alpha).toBeGreaterThan(a.alpha); expect(c.sparks).toBeGreaterThan(a.sparks);
    for (const s of [a, b, c]) { expect(s.life).toBeGreaterThanOrEqual(0.18); expect(s.life).toBeLessThanOrEqual(0.26); }
    expect(slashStyle(0, 3, 4).width).toBeGreaterThan(slashStyle(0, 3, 1).width);
  });
  it('sweeps alternate direction and the finisher chops vertically', () => {
    const s0 = sweepAngles(0), s1 = sweepAngles(1), s2 = sweepAngles(2);
    expect(Math.sign(s0.to - s0.from)).toBe(-Math.sign(s1.to - s1.from)); expect(s2.vertical).toBe(true); expect(s0.vertical).toBe(false);
  });
  it('the fallback fan sweeps across the front within reach and thrusts forward for stabs', () => {
    const a = fanAnchors('slash', 0, 0, 1.4).tip, b = fanAnchors('slash', 0, 1, 1.4).tip;
    expect(a[0]).toBeGreaterThan(0.5); expect(b[0]).toBeLessThan(-0.5);
    for (const u of [0, 0.5, 1]) { const f = fanAnchors('slash', 1, u, 1.4); expect(Math.hypot(f.tip[0] - f.base[0], f.tip[2] - f.base[2])).toBeLessThanOrEqual(1.4); }
    const t = fanAnchors('stab', 0, 1, 1.2).tip; expect(t[2]).toBeCloseTo(1.2); expect(t[0]).toBe(0);
  });
  it('trail columns fade, taper with age and keep the white core on the outer row', () => {
    expect(columnFade(0, 0.2)).toBe(1); expect(columnFade(0.2, 0.2)).toBe(0); expect(columnFade(0.1, 0.2)).toBeLessThan(0.5);
    const base: [number, number, number] = [0, 1, 0.2], tip: [number, number, number] = [0, 1, 1.2];
    const fresh = columnRows('slash', base, tip, 0, 1), old = columnRows('slash', base, tip, 1, 1);
    expect(fresh.alpha).toEqual([0, 0.55, 1]);
    const span = (r: typeof fresh) => Math.hypot(r.pts[2][0] - r.pts[0][0], r.pts[2][1] - r.pts[0][1], r.pts[2][2] - r.pts[0][2]);
    expect(span(old)).toBeLessThan(span(fresh)); expect(span(fresh)).toBeGreaterThan(0.3);
    const th = columnRows('stab', base, tip, 0, 1); expect(th.alpha).toEqual([0, 1, 0]); expect(Math.abs(th.pts[0][0] - th.pts[2][0])).toBeGreaterThan(0.05);
  });
});
