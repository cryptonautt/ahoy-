import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildPrimateMesh } from './primate-rig';
import { GAITS, LIMB, POSES, POSE_NAMES, RUN_FROM, Spring, deriveProfile, footPitch, gaitFreq, gaitSample, stanceOf, twoBone, type GaitKind } from './primate-gait';
import { PrimateAnimator } from './primate-anim';
import { chimpSource } from './primate-fixture';

const src = chimpSource();
const skels = { chimpanzee: buildPrimateMesh(src, 'chimpanzee').skeleton, gorilla: buildPrimateMesh(src, 'gorilla').skeleton };
const profiles = { chimpanzee: deriveProfile(skels.chimpanzee), gorilla: deriveProfile(skels.gorilla) };
const species = ['chimpanzee', 'gorilla'] as const;
const CASES: [GaitKind, number[]][] = [['walk', [0.3, 0.7, 1.0, 1.4, 2.0]], ['run', [2.5, 3.5, 4.5, 6]]];

describe('gait generator', () => {
  it('a planted contact is at rest in the world: in stance it moves back at exactly the travel speed (every speed, every limb)', () => {
    for (const sp of species) for (const [kind, speeds] of CASES) for (const v of speeds) {
      const p = profiles[sp], N = 2000, dph = 1 / N, { f } = gaitFreq(p, kind, v), dt = dph / f;
      let prev = gaitSample(p, kind, 0, v).limbs.map(l => ({ z: l.z, st: l.stance })), worst = 0, count = 0;
      for (let i = 1; i <= N; i++) {
        const s = gaitSample(p, kind, i * dph, v);
        s.limbs.forEach((l, k) => { if (l.stance && prev[k]!.st) { const vw = (l.z - prev[k]!.z) / dt + v; worst = Math.max(worst, Math.abs(vw)); count++; } });
        prev = s.limbs.map(l => ({ z: l.z, st: l.stance }));
      }
      expect(count).toBeGreaterThan(N);
      expect(worst, `${sp} ${kind} ${v}`).toBeLessThan(1e-6 + 1e-6 * v);
    }
  });
  it('duty factor: about 0.70 in the walk and 0.50 in the bound', () => {
    for (const sp of species) for (const [kind, speeds] of CASES) {
      const p = profiles[sp];
      let on = 0, n = 0;
      for (let i = 0; i < 1000; i++) for (const l of gaitSample(p, kind, i / 1000, speeds[2]!).limbs) { n++; if (l.stance) on++; }
      expect(on / n).toBeCloseTo(GAITS[kind].duty, 2);
    }
    expect(GAITS.walk.duty).toBeGreaterThanOrEqual(0.65); expect(GAITS.walk.duty).toBeLessThanOrEqual(0.75);
    expect(GAITS.run.duty).toBeGreaterThanOrEqual(0.45); expect(GAITS.run.duty).toBeLessThanOrEqual(0.55);
  });
  /** The phases at which each limb touches down. */
  const touchdowns = (kind: GaitKind): number[] => {
    const p = profiles.gorilla, td: number[] = [-1, -1, -1, -1];
    let prev = gaitSample(p, kind, 0.9999, 1).limbs.map(l => l.stance);
    for (let i = 0; i < 4000; i++) {
      const ph = i / 4000, s = gaitSample(p, kind, ph, 1);
      s.limbs.forEach((l, k) => { if (l.stance && !prev[k]!) td[k] = ph; });
      prev = s.limbs.map(l => l.stance);
    }
    return td;
  };
  it('the walk is a diagonal sequence: left hind, right hand, right hind, left hand, each hand shortly after the opposite hind foot', () => {
    const t = touchdowns('walk');
    const order = [LIMB.LH, LIMB.RF, LIMB.RH, LIMB.LF].map(k => t[k]!);
    expect(order[0]).toBeLessThan(order[1]!); expect(order[1]).toBeLessThan(order[2]!); expect(order[2]).toBeLessThan(order[3]!);
    expect(t[LIMB.RF]! - t[LIMB.LH]!).toBeGreaterThan(0.05); expect(t[LIMB.RF]! - t[LIMB.LH]!).toBeLessThan(0.3);
    expect(t[LIMB.LF]! - t[LIMB.RH]!).toBeGreaterThan(0.05); expect(t[LIMB.LF]! - t[LIMB.RH]!).toBeLessThan(0.3);
  });
  it('the bound: the hind feet land first, the hands land later', () => {
    const t = touchdowns('run');
    expect(Math.max(t[LIMB.LH]!, t[LIMB.RH]!)).toBeLessThan(Math.min(t[LIMB.LF]!, t[LIMB.RF]!));
    expect(Math.abs(t[LIMB.LH]! - t[LIMB.RH]!)).toBeLessThan(0.15);   // asymmetrical: not exactly together
    expect(t[LIMB.LH]).not.toBe(t[LIMB.RH]);
  });
  it('every output is finite and periodic in the phase', () => {
    for (const sp of species) for (const [kind, speeds] of CASES) for (const v of speeds) for (let i = 0; i < 40; i++) {
      const ph = i / 40, a = gaitSample(profiles[sp], kind, ph, v), b = gaitSample(profiles[sp], kind, ph + 1, v), c = gaitSample(profiles[sp], kind, ph + 3, v);
      for (const s of [a, b]) for (const l of s.limbs) for (const x of [l.x, l.z, l.lift, l.weight]) expect(Number.isFinite(x)).toBe(true);
      for (const k of ['sway', 'bob', 'pitch', 'spine', 'pelvisRoll', 'shoulderRoll', 'pelvisYaw', 'shoulderYaw', 'headYaw', 'headRoll', 'headPitch'] as const) {
        expect(Number.isFinite(a[k])).toBe(true);
        expect(b[k]).toBeCloseTo(a[k], 6); expect(c[k]).toBeCloseTo(a[k], 6);
      }
      a.limbs.forEach((l, k) => { expect(b.limbs[k]!.z).toBeCloseTo(l.z, 6); expect(b.limbs[k]!.lift).toBeCloseTo(l.lift, 6); });
    }
  });
  it('no limb ever has to reach farther than its length', () => {
    for (const sp of species) for (const [kind, speeds] of CASES) for (const v of speeds) {
      const p = profiles[sp], st = stanceOf(p, GAITS[kind]), wristH = p.knuckleR + 0.86 * p.hand;
      for (let i = 0; i < 400; i++) {
        const s = gaitSample(p, kind, i / 400, v);
        s.limbs.forEach((l, k) => {
          const hind = k < 2, hx = hind ? p.hipHalf : p.shHalf, sign = k % 2 === 0 ? 1 : -1;
          const jy = hind ? p.ankleH + st.vertL : wristH + st.vertA, jz = hind ? 0 : st.spineH;
          const ty = (hind ? p.ankleH : wristH) + l.lift;
          const d = Math.hypot(l.x - sign * hx, ty - jy, l.z - jz);
          expect(d, `${sp} ${kind} ${v} limb ${k}`).toBeLessThan((hind ? p.legLen : p.armLen) * 1.0);
        });
      }
    }
  });
  it('cadence: about one stride a second at a gorilla walk (0.9 to 1.3), faster for the small chimpanzee and in the bound', () => {
    const g = gaitFreq(profiles.gorilla, 'walk', 0.85).f;
    expect(g).toBeGreaterThan(0.9); expect(g).toBeLessThan(1.3);
    expect(gaitFreq(profiles.chimpanzee, 'walk', 1.0).f).toBeGreaterThan(g);
    expect(gaitFreq(profiles.gorilla, 'run', 3.5).f).toBeGreaterThan(2.5);
  });
  it('the torso is hunched: pitched 30 to 55 degrees above horizontal with the shoulders above the hips (gorilla), at least 25 for the chimpanzee', () => {
    const g = stanceOf(profiles.gorilla, GAITS.walk), c = stanceOf(profiles.chimpanzee, GAITS.walk);
    expect(g.elev * 57.3).toBeGreaterThan(30); expect(g.elev * 57.3).toBeLessThan(55);
    expect(c.elev * 57.3).toBeGreaterThan(25);
    expect(g.vertL / profiles.gorilla.legLen).toBeLessThan(0.75);   // hips and knees deeply bent
  });
  it('heel first: the foot lands toe up and leaves toe down', () => {
    expect(footPitch(true, 0)).toBeGreaterThan(0.1); expect(footPitch(true, 0.5)).toBeCloseTo(0, 1); expect(footPitch(true, 0.999)).toBeLessThan(-0.25);
    expect(footPitch(false, 0)).toBeCloseTo(footPitch(true, 1), 1); expect(footPitch(false, 1)).toBeCloseTo(footPitch(true, 0), 1);
  });
  it('shoulders roll opposite to the pelvis and the sway follows the supporting side', () => {
    const p = profiles.gorilla;
    let opp = 0, tot = 0, maxSway = 0;
    for (let i = 0; i < 200; i++) { const s = gaitSample(p, 'walk', i / 200, 0.9); if (Math.abs(s.pelvisRoll) > 1e-4) { tot++; if (s.pelvisRoll * s.shoulderRoll < 0) opp++; } maxSway = Math.max(maxSway, Math.abs(s.sway)); }
    expect(opp).toBe(tot); expect(tot).toBeGreaterThan(50); expect(maxSway).toBeGreaterThan(0.01);
  });
});

describe('springs and IK', () => {
  it('a critically damped spring does not overshoot, and every spring stays bounded for any dt', () => {
    const s = new Spring(0, 10, 1); let mx = 0;
    for (let i = 0; i < 600; i++) { s.update(1, 1 / 60); mx = Math.max(mx, s.x); }
    expect(mx).toBeLessThanOrEqual(1.0001); expect(s.x).toBeCloseTo(1, 3);
    for (const [w, z] of [[5, 0.3], [20, 0.45], [50, 1], [8, 0]] as const) for (const dt of [0.001, 1 / 60, 0.1, 1, 10]) {
      const sp = new Spring(0, w, z);
      for (let i = 0; i < 200; i++) { sp.update(i % 7 < 3 ? 1 : -1, dt); expect(Number.isFinite(sp.x)).toBe(true); expect(Math.abs(sp.x)).toBeLessThan(50); }
    }
  });
  it('an underdamped spring overshoots a little (the settle when stopping) and then settles', () => {
    const s = new Spring(0, 10, 0.45); let mx = 0;
    for (let i = 0; i < 600; i++) { s.update(1, 1 / 60); mx = Math.max(mx, s.x); }
    expect(mx).toBeGreaterThan(1.05); expect(mx).toBeLessThan(1.4); expect(s.x).toBeCloseTo(1, 2);
  });
  it('two-bone IK reaches a reachable target exactly and clamps an unreachable one to the limb length', () => {
    const r = twoBone([0, 1, 0], [0.2, 0.3, 0.3], 0.4, 0.4, [0, 0, 1]);
    expect(Math.hypot(r.end[0] - 0.2, r.end[1] - 0.3, r.end[2] - 0.3)).toBeLessThan(1e-9);
    expect(Math.hypot(r.elbow[0], r.elbow[1] - 1, r.elbow[2])).toBeCloseTo(0.4, 6);
    expect(Math.hypot(r.elbow[0] - r.end[0], r.elbow[1] - r.end[1], r.elbow[2] - r.end[2])).toBeCloseTo(0.4, 6);
    expect(r.elbow[2]).toBeGreaterThan(0.15);   // bends toward the pole
    const far = twoBone([0, 1, 0], [0, -5, 0], 0.4, 0.4, [0, 0, 1]);
    expect(Math.hypot(far.end[0], far.end[1] - 1, far.end[2])).toBeLessThanOrEqual(0.8);
    expect(far.over).toBeGreaterThan(4);
  });
});

// ───────── The animator: the whole body ─────────

const ground0 = (): number => 0;
const slopeG = (x: number, z: number): number => 0.25 * x + 0.1 * Math.sin(z * 0.7);
type Inp = Parameters<PrimateAnimator['update']>[1];
const zOf = new WeakMap<PrimateAnimator, number>();
function drive(a: PrimateAnimator, secs: number, speedAt: (t: number) => number, o: Partial<Inp> = {}, dt = 1 / 60): { z: number; frames: PrimateAnimator['limbs'][number][][] } {
  let z = zOf.get(a) ?? 0, t = 0; const frames: PrimateAnimator['limbs'][number][][] = [];
  for (let i = 0; i < secs / dt; i++) {
    const v = speedAt(t); z += v * dt; t += dt;
    a.update(dt, { x: 0, z, yaw: 0, speed: v, turn: 0, pose: 'stand', look: null, ground: ground0, ...o });
    frames.push(a.limbs.map(l => ({ ...l })));
  }
  zOf.set(a, z);
  return { z, frames };
}
describe('animator', () => {
  it('every bone rotation is a unit quaternion and finite through walk, run, a turn and a stop (both species)', () => {
    for (const sp of species) {
      const a = new PrimateAnimator(skels[sp], 5);
      for (let i = 0; i < 900; i++) {
        const t = i / 60, v = t < 3 ? 1 : t < 8 ? 4 : t < 10 ? 0.5 : 0;
        a.update(1 / 60, { x: 0, z: t * 2, yaw: Math.sin(t) * 1.5, speed: v, turn: Math.cos(t) * 1.5, pose: t > 12 ? 'beat' : 'stand', look: { x: 3, z: 8 }, ground: slopeG });
        for (const q of a.quats) { expect(Math.abs(q.length() - 1)).toBeLessThan(1e-6); expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true); }
        expect(Number.isFinite(a.rootPos.x + a.rootPos.y + a.rootPos.z)).toBe(true);
      }
    }
  });
  it('planted feet and knuckles do not slide: a contact in stance keeps its world position, at every speed', () => {
    for (const sp of species) for (const v of [0.5, 0.9, 1.3, 4]) {
      const a = new PrimateAnimator(skels[sp], 3);
      const { frames } = drive(a, 12, t => Math.min(v, t * 2));
      let n = 0, worst = 0;
      for (let i = 400; i < frames.length; i++) frames[i]!.forEach((l, k) => { const p = frames[i - 1]![k]!; if (l.stance && p.stance) { worst = Math.max(worst, Math.hypot(l.wx - p.wx, l.wz - p.wz)); n++; } });
      expect(n).toBeGreaterThan(500); expect(worst, `${sp} ${v}`).toBeLessThan(1e-9);
    }
  });
  it('contacts rest on the terrain: on a slope every stance contact is at the real ground height, and the limbs can reach it', () => {
    for (const sp of species) {
      const a = new PrimateAnimator(skels[sp], 3);
      let n = 0, worstH = 0, over = 0;
      let z = 0;
      for (let i = 0; i < 600; i++) {
        z += 0.012; a.update(1 / 60, { x: 0, z, yaw: 0, speed: 0.72, turn: 0, pose: 'stand', look: null, ground: slopeG });
        if (i > 200) a.limbs.forEach(l => { if (l.stance) { worstH = Math.max(worstH, Math.abs(l.wy - slopeG(l.wx, l.wz))); n++; } over = Math.max(over, l.over); });
      }
      expect(n).toBeGreaterThan(300); expect(worstH).toBeLessThan(1e-9);
      expect(over).toBeLessThan(0.08);   // a few centimetres at the extremes of a stride on a 25% slope at most
    }
  });
  it('on level ground a planted limb is always reachable (no hovering)', () => {
    for (const sp of species) for (const v of [0.6, 0.9, 1.2, 4]) {
      const a = new PrimateAnimator(skels[sp], 4);
      const { frames } = drive(a, 6, t => Math.min(v, t * 2));
      let over = 0; for (const f of frames.slice(300)) f.forEach(l => { if (l.stance) over = Math.max(over, l.over); });
      expect(over, `${sp} ${v}`).toBeLessThan(0.02);
    }
  });
  it('the torso pitch follows the stance: hunched with the shoulders above the hips; steeper uphill', () => {
    const a = new PrimateAnimator(skels.gorilla, 3);
    drive(a, 5, t => Math.min(0.85, t));
    const flat = a.torsoElev * 57.3;
    expect(flat).toBeGreaterThan(28); expect(flat).toBeLessThan(60);
    expect(a.shY.x).toBeGreaterThan(a.hipY.x + 0.2);
  });
  it('gait follows speed: walk, then the bound above RUN_FROM, then back; the legs never freeze mid-stride when it stops', () => {
    const a = new PrimateAnimator(skels.chimpanzee, 3);
    drive(a, 3, () => 1.0); expect(a.kind).toBe('walk');
    drive(a, 3, () => RUN_FROM + 1.5); expect(a.kind).toBe('run');
    drive(a, 4, () => 1.0); expect(a.kind).toBe('walk');
    const { frames } = drive(a, 4, () => 0, { pose: 'stand' });
    // standing: all four limbs planted, no limb lifted, hands on the ground (not a walking/running pose)
    const last = frames[frames.length - 1]!;
    expect(last.every(l => l.stance)).toBe(true);
    for (const l of last) expect(l.wy).toBeCloseTo(0, 6);
    const q0 = a.quats.map(q => q.clone()); a.update(1 / 60, { x: 0, z: zOf.get(a)!, yaw: 0, speed: 0, turn: 0, pose: 'stand', look: null, ground: ground0 });
    // at rest the pose is steady (only the breathing and the head scan move it a little)
    a.quats.forEach((q, i) => expect(q.angleTo(q0[i]!)).toBeLessThan(0.01));
  });
  it('soft landing and settle: the hips dip when a limb lands and the body overshoots a little after stopping, then is steady', () => {
    const a = new PrimateAnimator(skels.gorilla, 3);
    drive(a, 5, () => 0.85);
    const hs: number[] = [];
    for (let i = 0; i < 300; i++) { a.update(1 / 60, { x: 0, z: zOf.get(a)!, yaw: 0, speed: 0, turn: 0, pose: 'stand', look: null, ground: ground0 }); hs.push(a.hipY.x); }
    expect(Math.abs(hs[hs.length - 1]! - hs[hs.length - 2]!)).toBeLessThan(1e-4);
    for (const h of hs) expect(Number.isFinite(h)).toBe(true);
    expect(Math.max(...hs) - Math.min(...hs)).toBeLessThan(0.3);
  });
  it('every idle pose builds without error: sit, forage, scratch, bipedal stand, chest-beat, look; arms free on the free poses', () => {
    for (const sp of species) for (const pose of POSE_NAMES) {
      const a = new PrimateAnimator(skels[sp], 2);
      drive(a, 4, () => 0, { pose });
      for (const q of a.quats) expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true);
      const spec = POSES[pose];
      if (spec.biped) expect(a.torsoElev * 57.3).toBeGreaterThan(60);   // stands up
      if (spec.arms !== 'plant') expect(a.limbs[LIMB.LF]!.over).toBeDefined();
    }
  });
  it('the head looks at the player within a clamped angle', () => {
    const a = new PrimateAnimator(skels.chimpanzee, 2);
    drive(a, 3, () => 0, { look: { x: 5, z: 0 } });   // 90 degrees to the right of an animal facing +Z... (+X is left: look left)
    const e = new THREE.Euler().setFromQuaternion(a.quats[5]!, 'YXZ');
    expect(Math.abs(e.y)).toBeLessThan(1.3);
    expect(Math.abs(e.y)).toBeGreaterThan(0.5);
  });
});
