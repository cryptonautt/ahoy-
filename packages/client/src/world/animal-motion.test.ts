import { describe, expect, it } from 'vitest';
import { DUTY, advanceStride, alertness, easeTo, groundTilt, headBob, hipDrop, idleBehaviour, legCycle, quadPhases, snakeWave, strideLength, wingPose } from './animal-motion';

describe('gait', () => {
  it('trot moves diagonal pairs together and walk is a 4-beat lateral sequence', () => {
    const t = quadPhases('trot');
    expect(t.fl).toBe(t.hr); expect(t.fr).toBe(t.hl); expect(Math.abs(t.fl - t.fr)).toBeCloseTo(0.5);
    const w = quadPhases('walk');
    const order = Object.entries(w).sort((a, b) => a[1] - b[1]).map(e => e[0]);
    expect(order).toEqual(['hl', 'fl', 'hr', 'fr']);
    const gaps = Object.values(w).sort((a, b) => a - b).map((v, i, a) => ((a[(i + 1) % 4] - v) + 1) % 1);
    for (const g of gaps) expect(g).toBeCloseTo(0.25);
  });

  it('keeps a stance foot planted when the cycle advances with distance (no sliding)', () => {
    const L = 0.3, A = 0.5, duty = DUTY.trot, stride = strideLength(L, A, duty);
    let phase = 0.1;
    const footWorld = (d: number, u: number): number => d - L * Math.sin(legCycle(u, A, L, duty).theta); // body at d, foot behind hip by L sin(theta)
    let prev: number | null = null;
    for (let i = 0; i < 40; i++) {
      const d0 = i * 0.01;
      const u = phase;
      const ls = legCycle(u, A, L, duty);
      if (ls.stance && u % 1 > 0.02 && u % 1 < duty - 0.02) {
        const f = footWorld(d0, u);
        if (prev !== null) expect(Math.abs(f - prev)).toBeLessThan(1e-9 + 0.0005);
        prev = f;
      } else prev = null;
      phase = advanceStride(phase, 0.01, stride);
    }
  });

  it('swing phase lifts the knee and stance does not', () => {
    expect(legCycle(0.2, 0.5, 0.3, 0.5).lift).toBe(0);
    expect(legCycle(0.75, 0.5, 0.3, 0.5).lift).toBeGreaterThan(0.9);
    expect(legCycle(0.2, 0.5, 0.3, 0.5).stance).toBe(true);
  });

  it('advances only forward and ignores teleports', () => {
    expect(advanceStride(0.9, 0.2, 1)).toBeCloseTo(0.1);
    expect(advanceStride(0.3, -1, 1)).toBe(0.3);
    expect(advanceStride(0.3, 50, 1)).toBe(0.3);
    expect(advanceStride(0.3, 0.1, 0)).toBe(0.3);
  });

  it('drops the hip as the leg leans away from vertical', () => {
    expect(hipDrop(0.3, 0)).toBe(0);
    expect(hipDrop(0.3, 0.5)).toBeGreaterThan(0.03);
  });
});

describe('ground tilt', () => {
  it('lies flat on level ground and follows a slope', () => {
    const flat = groundTilt(() => 2, 0, 0, 0.7, 0.3, 0.1);
    expect(Math.abs(flat.pitch)).toBeLessThan(1e-9); expect(Math.abs(flat.roll)).toBeLessThan(1e-9);
    // Ground rising toward +Z, animal facing +Z: nose up (negative rotation.x).
    const up = groundTilt((_x, z) => z * 0.2, 0, 0, 0, 0.3, 0.1);
    expect(up.pitch).toBeLessThan(-0.1);
    // Ground rising toward +X with the animal facing +Z (its right is +X): right side up (positive roll).
    const side = groundTilt(x => x * 0.2, 0, 0, 0, 0.3, 0.1);
    expect(side.roll).toBeGreaterThan(0.1);
  });
  it('is capped on a cliff and never NaN', () => {
    const wall = groundTilt((_x, z) => (z > 0 ? 50 : 0), 0, 0, 0, 0.3, 0.1, 0.45);
    expect(Math.abs(wall.pitch)).toBeLessThanOrEqual(0.45 + 1e-12);
    const bad = groundTilt(() => NaN, 0, 0, 0, 0.3, 0.1);
    expect(bad.pitch).toBe(0); expect(bad.roll).toBe(0);
  });
  it('eases without overshoot', () => {
    let v = 0;
    for (let i = 0; i < 50; i++) { const n = easeTo(v, 0.4, 0.05, 6); expect(n).toBeGreaterThanOrEqual(v); expect(n).toBeLessThanOrEqual(0.4); v = n; }
  });
});

describe('wings, snakes and little behaviours', () => {
  it('beats strongly in bursts for gulls and glides in between', () => {
    let min = Infinity, max = -Infinity;
    for (let t = 0; t < 40; t += 0.1) { const f = wingPose('soar', t, 0.3).flap; min = Math.min(min, f); max = Math.max(max, f); expect(Math.abs(f)).toBeLessThan(1); }
    expect(max - min).toBeGreaterThan(0.6);
  });
  it('closes the wings between the beats of bounding flight and folds the bat hand on the upstroke', () => {
    const tucks = Array.from({ length: 200 }, (_, i) => wingPose('bound', i * 0.05, 0.1).tuck);
    expect(Math.max(...tucks)).toBeGreaterThan(0.5); expect(Math.min(...tucks)).toBe(0);
    const bat = Array.from({ length: 100 }, (_, i) => wingPose('bat', i * 0.03, 0).tuck);
    expect(Math.max(...bat)).toBeGreaterThan(0.2);
  });
  it('slithers: a travelling wave that grows toward the tail and stays in bounds', () => {
    for (let i = 0; i < 20; i++) expect(Math.abs(snakeWave(i, 20, 3.3, 0.1, 5))).toBeLessThanOrEqual(0.1 + 1e-12);
    expect(Math.abs(snakeWave(0, 20, 0.4, 0.1, 5))).toBeLessThan(0.04);
    expect(snakeWave(5, 20, 0, 0.1, 5)).not.toBe(snakeWave(5, 20, 1, 0.1, 5));
  });
  it('head bob is a sawtooth in 0..1 and alertness rises smoothly with closeness', () => {
    for (let p = 0; p < 1; p += 0.01) { const b = headBob(p); expect(b).toBeGreaterThanOrEqual(0); expect(b).toBeLessThanOrEqual(1.0001); }
    expect(alertness(0)).toBe(0); expect(alertness(1)).toBe(1); expect(alertness(0.3)).toBeGreaterThan(0);
  });
  it('schedules idle behaviours deterministically', () => {
    expect(idleBehaviour(12.3, 0.4, 3)).toEqual(idleBehaviour(12.3, 0.4, 3));
    const seen = new Set<number>();
    for (let t = 0; t < 400; t += 0.5) { const b = idleBehaviour(t, 0.2, 3); seen.add(b.which); expect(b.u).toBeGreaterThanOrEqual(0); expect(b.u).toBeLessThanOrEqual(1); }
    expect(seen.has(-1)).toBe(true); expect(seen.size).toBeGreaterThan(2);
  });
});
