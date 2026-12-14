import { describe, expect, it } from 'vitest';
import { solveTwoBone, type V3 } from './domestic-ik';

const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
describe('two-bone IK', () => {
  it('keeps both bone lengths exactly and reaches reachable targets', () => {
    for (let k = 0; k < 200; k++) {
      const hip: V3 = [0, 1, 0], l1 = 0.3, l2 = 0.35;
      const t: V3 = [Math.sin(k) * 0.3, 1 - 0.2 - Math.abs(Math.cos(k * 1.3)) * 0.3, Math.cos(k * 0.7) * 0.2];
      const r = solveTwoBone(hip, t, l1, l2, [1, 0, 0]);
      expect(dist(hip, r.knee)).toBeCloseTo(l1, 6);
      expect(dist(r.knee, r.ankle)).toBeCloseTo(l2, 6);
      if (dist(hip, t) < (l1 + l2) * 0.999) expect(dist(r.ankle, t)).toBeLessThan(1e-6);
    }
  });
  it('never stretches beyond the limb: a far target is pulled in, never past the full length', () => {
    const r = solveTwoBone([0, 1, 0], [0, -5, 0], 0.3, 0.35, [1, 0, 0]);
    expect(r.stretched).toBe(true);
    expect(dist([0, 1, 0], r.ankle)).toBeLessThanOrEqual(0.65);
  });
  it('bends toward the pole', () => {
    const f = solveTwoBone([0, 1, 0], [0, 0.5, 0], 0.3, 0.35, [1, 0, 0]);
    const b = solveTwoBone([0, 1, 0], [0, 0.5, 0], 0.3, 0.35, [-1, 0, 0]);
    expect(f.knee[0]).toBeGreaterThan(0.05);
    expect(b.knee[0]).toBeLessThan(-0.05);
  });
  it('is finite for degenerate input (target on the hip, pole along the limb)', () => {
    const r = solveTwoBone([0, 1, 0], [0, 1, 0], 0.3, 0.3, [0, 1, 0]);
    expect(r.knee.every(Number.isFinite) && r.ankle.every(Number.isFinite)).toBe(true);
    const q = solveTwoBone([0, 1, 0], [0, 0.4, 0], 0.3, 0.3, [0, -1, 0]);
    expect(q.knee.every(Number.isFinite)).toBe(true);
  });
});
