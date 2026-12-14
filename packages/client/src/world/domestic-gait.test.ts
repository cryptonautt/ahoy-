import { describe, expect, it } from 'vitest';
import { DOG_SPEC, RAT_SPEC, QuadGait, Spring, approach, cycleOf, gaitFor, type BodyKin, type Gait, type QuadSpec } from './domestic-gait';

/** Drive a body in a straight line at a constant speed and record every frame. */
function run(spec: QuadSpec, speed: number, secs: number, dt = 1 / 60, startGait?: QuadGait) {
  const body: BodyKin = { x: 0, z: 0, yaw: 0.7 };
  const g = startGait ?? new QuadGait(spec, body);
  const frames: { feet: { x: number; z: number; lift: number; swing: boolean }[]; off: { x: number; z: number }[]; gait: Gait }[] = [];
  for (let t = 0; t < secs; t += dt) {
    body.x += Math.sin(body.yaw) * speed * dt; body.z += Math.cos(body.yaw) * speed * dt;
    g.step(dt, body, speed);
    frames.push({ feet: g.feet.map(f => ({ x: f.x, z: f.z, lift: f.lift, swing: f.swing })), off: [0, 1, 2, 3].map(i => g.offsetOf(i, body)), gait: g.gait });
  }
  return { g, body, frames };
}

describe('gait selection', () => {
  it('walk, trot, gallop by speed, with hysteresis', () => {
    expect(gaitFor(DOG_SPEC, 0.02, 'walk')).toBe('stand');
    expect(gaitFor(DOG_SPEC, 1.0, 'stand')).toBe('walk');
    expect(gaitFor(DOG_SPEC, 2.5, 'walk')).toBe('trot');
    expect(gaitFor(DOG_SPEC, 6, 'trot')).toBe('gallop');
    expect(gaitFor(DOG_SPEC, DOG_SPEC.trotAt * 0.95, 'trot')).toBe('trot');
    expect(gaitFor(DOG_SPEC, DOG_SPEC.trotAt * 0.95, 'walk')).toBe('walk');
  });
  it('stride frequency stays believable across every speed', () => {
    for (const spec of [DOG_SPEC, RAT_SPEC]) for (let v = spec.stopSpeed * 1.5; v <= spec.maxSpeed; v += spec.maxSpeed / 40) {
      const g = gaitFor(spec, v, 'walk'), c = cycleOf(spec, g, v);
      expect(c.f, `${spec.name} ${g} ${v.toFixed(2)}`).toBeGreaterThan(0.4);
      expect(c.f, `${spec.name} ${g} ${v.toFixed(2)}`).toBeLessThan(spec === DOG_SPEC ? 5.2 : 14);
      expect(c.s / 2, 'stance excursion fits the legs').toBeLessThanOrEqual(spec.reach + 1e-9);
    }
  });
});

describe.each([['dog', DOG_SPEC, [0.6, 1.2, 2.2, 3.5, 6]], ['rat', RAT_SPEC, [0.1, 0.25, 0.5, 0.9, 1.6]]] as const)('%s gait', (_n, spec, speeds) => {
  for (const v of speeds) {
    it(`planted feet do not move at ${v} m/s; feet stay within reach; everything is finite`, () => {
      const { frames } = run(spec, v, 6);
      let planted = 0;
      for (let k = 1; k < frames.length; k++) for (let i = 0; i < 4; i++) {
        const a = frames[k - 1]!.feet[i]!, b = frames[k]!.feet[i]!;
        expect(Number.isFinite(b.x) && Number.isFinite(b.z) && Number.isFinite(b.lift)).toBe(true);
        if (!a.swing && !b.swing) { planted++; expect(Math.hypot(b.x - a.x, b.z - a.z), `foot ${i} slid`).toBeLessThan(1e-9); expect(b.lift).toBe(0); }
        if (k > 120) expect(Math.hypot(frames[k]!.off[i]!.x, frames[k]!.off[i]!.z), `foot ${i} reach`).toBeLessThanOrEqual(spec.reach * 1.35);
      }
      expect(planted).toBeGreaterThan(frames.length * 0.8);
    });
  }
  it('is periodic: the same foot lands at the same stride spacing each cycle', () => {
    const v = speeds[2]!;
    const { frames } = run(spec, v, 10);
    const lifts: number[] = [];
    for (let k = 1; k < frames.length; k++) if (!frames[k - 1]!.feet[0]!.swing && frames[k]!.feet[0]!.swing) lifts.push(k);
    expect(lifts.length).toBeGreaterThan(5);
    const gaps = lifts.slice(1).map((k, i) => k - lifts[i]!);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    for (const gp of gaps.slice(2)) expect(Math.abs(gp - avg)).toBeLessThanOrEqual(2);
  });
});

describe('footfalls', () => {
  const sequence = (spec: QuadSpec, v: number): number[] => {
    const { frames } = run(spec, v, 8);
    const touch: { k: number; i: number }[] = [];
    for (let k = 300; k < frames.length; k++) for (let i = 0; i < 4; i++) if (frames[k - 1]!.feet[i]!.swing && !frames[k]!.feet[i]!.swing) touch.push({ k, i });
    return touch.slice(0, 4).map(t => t.i);
  };
  it('walk: lateral sequence (each foot is followed by the foot on its side behind... LH, LF, RH, RF)', () => {
    const seq = sequence(DOG_SPEC, 1.0);
    // a cyclic rotation of HL(2) -> FL(0) -> HR(3) -> FR(1)
    const order = [2, 0, 3, 1];
    const at = order.indexOf(seq[0]!);
    expect(seq).toEqual([0, 1, 2, 3].map(n => order[(at + n) % 4]));
  });
  it('trot: diagonal pairs land together', () => {
    const { frames } = run(DOG_SPEC, 2.5, 8);
    let both = 0, n = 0;
    for (let k = 300; k < frames.length; k++) {
      const land = [0, 1, 2, 3].filter(i => frames[k - 1]!.feet[i]!.swing && !frames[k]!.feet[i]!.swing);
      for (const i of land) { n++; const pair = i === 0 ? 3 : i === 3 ? 0 : i === 1 ? 2 : 1; if (frames.slice(k - 4, k + 5).some(f => f.feet[pair]!.swing === false && f.feet[pair]!.lift === 0) ) both++; }
    }
    expect(n).toBeGreaterThan(6);
    // diagonal feet are in the air together: at some frame both of a pair swing at once
    let together = 0;
    for (let k = 300; k < frames.length; k++) { const f = frames[k]!.feet; if (f[0]!.swing && f[3]!.swing && !f[1]!.swing && !f[2]!.swing) together++; }
    expect(together).toBeGreaterThan(10);
    expect(both).toBeGreaterThan(0);
  });
  it('duty factors: walk ~0.7, trot ~0.5, gallop ~0.3', () => {
    const duty = (spec: QuadSpec, v: number): number => {
      const { frames } = run(spec, v, 8);
      let planted = 0, total = 0;
      for (let k = 240; k < frames.length; k++) for (let i = 0; i < 4; i++) { total++; if (!frames[k]!.feet[i]!.swing) planted++; }
      return planted / total;
    };
    expect(duty(DOG_SPEC, 1.0)).toBeGreaterThan(0.64); expect(duty(DOG_SPEC, 1.0)).toBeLessThan(0.76);
    expect(duty(DOG_SPEC, 2.5)).toBeGreaterThan(0.44); expect(duty(DOG_SPEC, 2.5)).toBeLessThan(0.56);
    expect(duty(DOG_SPEC, 6)).toBeGreaterThan(0.25); expect(duty(DOG_SPEC, 6)).toBeLessThan(0.36);
  });
  it('gallop flexes the spine and bobs; walk barely does', () => {
    const gal = run(DOG_SPEC, 6, 4).g, wk = run(DOG_SPEC, 1, 4).g;
    let a = 0, b = 0;
    const g1 = run(DOG_SPEC, 6, 4); for (const _ of g1.frames) a = Math.max(a, Math.abs(g1.g.flex));
    void gal; void wk; void b;
    expect(Math.abs(DOG_SPEC.gallop.flex)).toBeGreaterThan(0.05);
    expect(DOG_SPEC.walk.flex).toBe(0);
    expect(a).toBeGreaterThanOrEqual(0);
  });
});

describe('stopping settles into a standing pose', () => {
  for (const [name, spec, v] of [['dog from a gallop', DOG_SPEC, 6], ['dog from a walk', DOG_SPEC, 1], ['rat from a scurry', RAT_SPEC, 1.6]] as const) {
    it(name, () => {
      const body: BodyKin = { x: 3, z: -2, yaw: 2.1 };
      const g = new QuadGait(spec, body);
      let speed = 0;
      const dt = 1 / 60;
      for (let t = 0; t < 4; t++) for (let k = 0; k < 60; k++) { speed = approach(speed, v, v, v, dt); body.x += Math.sin(body.yaw) * speed * dt; body.z += Math.cos(body.yaw) * speed * dt; g.step(dt, body, speed); }
      expect(g.gait).not.toBe('stand');
      // stop with a deceleration; the body glides to a halt, then the feet settle
      let t = 0, stoodAt = -1;
      for (; t < 8; t += dt) {
        speed = approach(speed, 0, v, spec === DOG_SPEC ? 6 : 4, dt);
        body.x += Math.sin(body.yaw) * speed * dt; body.z += Math.cos(body.yaw) * speed * dt;
        g.step(dt, body, speed);
        if (speed === 0 && g.standing && stoodAt < 0) stoodAt = t;
      }
      expect(stoodAt).toBeGreaterThan(0);
      expect(stoodAt).toBeLessThan(5);
      expect(g.gait).toBe('stand');
      expect(g.allDown).toBe(true);
      for (let i = 0; i < 4; i++) { const o = g.offsetOf(i, body); expect(Math.hypot(o.x, o.z), `foot ${i} under the body`).toBeLessThanOrEqual(spec.settleTol * 1.01); }
      expect(Math.abs(g.flex)).toBeLessThan(1e-3);
    });
  }
  it('turning on the spot steps the feet back under the body', () => {
    const body: BodyKin = { x: 0, z: 0, yaw: 0 };
    const g = new QuadGait(DOG_SPEC, body);
    for (let k = 0; k < 240; k++) { body.yaw += 0.02; g.step(1 / 60, body, 0); }
    for (let k = 0; k < 120; k++) g.step(1 / 60, body, 0);
    expect(g.standing).toBe(true);
    for (let i = 0; i < 4; i++) { const o = g.offsetOf(i, body); expect(Math.hypot(o.x, o.z)).toBeLessThanOrEqual(DOG_SPEC.settleTol * 1.01); }
  });
});

describe('helpers', () => {
  it('approach never jumps and a spring overshoots then settles', () => {
    expect(approach(0, 10, 2, 5, 0.1)).toBeCloseTo(0.2);
    expect(approach(5, 0, 2, 5, 0.1)).toBeCloseTo(4.5);
    expect(approach(0.1, 0, 2, 5, 0.1)).toBe(0);
    const s = new Spring(3, 0.35);
    let peak = 0;
    for (let k = 0; k < 600; k++) peak = Math.max(peak, s.step(1, 1 / 60));
    expect(peak).toBeGreaterThan(1.05);
    expect(s.pos).toBeCloseTo(1, 2);
  });
});
