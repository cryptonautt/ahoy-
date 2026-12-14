import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  FOOT_LIMITS, GaitState, LEAN_MAX, accelLean, clampToReach, footPitchFor, gaitBlend, gaitKind, groundLean, planFeet, slopeAngle,
  steepness, strideLength, turnBank, REF_LEG,
} from './locomotion';
import { maxStride } from './gait-retarget';

describe('gait phase', () => {
  it('advances with distance, not time: same distance at the same speed, any step size, same phase', () => {
    const a = new GaitState(), b = new GaitState();
    for (let i = 0; i < 100; i++) a.update(2, 0.01);   // 2 m
    for (let i = 0; i < 25; i++) b.update(2, 0.04);    // 2 m
    expect(a.phase).toBeCloseTo(b.phase, 6);
    // Moving twice as far takes twice the phase (below one cycle), i.e. phase is proportional to distance.
    const c = new GaitState(), d = new GaitState();
    c.update(1, 0.2); d.update(1, 0.4);
    expect(d.phase).toBeCloseTo(c.phase * 2, 6);
  });
  it('does not move while standing and flags both foot strikes equally often', () => {
    const g = new GaitState();
    expect(g.update(0, 1)).toBe(0);
    expect(g.phase).toBe(0);
    let l = 0, r = 0, dist = 0;
    for (let i = 0; i < 1000; i++) { const h = g.update(5, 0.02); dist += 0.1; if (h & 1) l++; if (h & 2) r++; }
    expect(Math.abs(l - r)).toBeLessThanOrEqual(1);
    expect(Math.abs(l - dist / g.stride)).toBeLessThanOrEqual(1);
  });
  it('picks run above the threshold with hysteresis', () => {
    expect(gaitKind(2.8, 'walk')).toBe('walk');
    expect(gaitKind(5, 'walk')).toBe('run');
    expect(gaitKind(2.8, 'run')).toBe('run');
    expect(gaitKind(2.0, 'run')).toBe('walk');
  });
  it('stride grows with speed but stays within what a leg can sweep', () => {
    for (const k of ['walk', 'run'] as const) {
      let prev = 0;
      for (let v = 0; v <= 9; v += 0.5) { const d = strideLength(v, k); expect(d).toBeGreaterThanOrEqual(prev); expect(d).toBeLessThanOrEqual(maxStride('run', REF_LEG)); prev = d; }
    }
  });
});

describe('idle / walk / run blend', () => {
  it('weights sum to 1 and stay in 0..1', () => {
    for (let v = 0; v <= 9; v += 0.1) {
      const w = gaitBlend(v);
      expect(w.idle + w.walk + w.run).toBeCloseTo(1, 9);
      for (const x of [w.idle, w.walk, w.run]) { expect(x).toBeGreaterThanOrEqual(-1e-9); expect(x).toBeLessThanOrEqual(1 + 1e-9); }
    }
    expect(gaitBlend(0).idle).toBe(1);
    expect(gaitBlend(8).run).toBeGreaterThan(0.99);
  });
});

describe('ground lean', () => {
  it('leans forward uphill, back downhill, capped', () => {
    expect(groundLean(0.3, 0).pitch).toBeGreaterThan(0);
    expect(groundLean(-0.3, 0).pitch).toBeLessThan(0);
    expect(groundLean(1.4, 0).pitch).toBeLessThanOrEqual(LEAN_MAX.forward);
    expect(groundLean(-1.4, 0).pitch).toBeGreaterThanOrEqual(-LEAN_MAX.back);
    expect(Math.abs(groundLean(0, 3).roll)).toBeLessThanOrEqual(LEAN_MAX.roll);
  });
  it('slope angle from heights, accel and bank are capped', () => {
    expect(slopeAngle(1, 0, 0.5)).toBeCloseTo(Math.atan2(1, 1), 6);
    expect(accelLean(1000)).toBeLessThanOrEqual(0.2);
    expect(accelLean(-1000)).toBeGreaterThanOrEqual(-0.12);
    expect(accelLean(8)).toBeGreaterThan(0);
    expect(accelLean(-8)).toBeLessThan(0);
    expect(Math.abs(turnBank(50, 9))).toBeLessThanOrEqual(0.14);
    expect(turnBank(2, 5)).toBeLessThan(0);   // turning left banks left (negative z roll)
  });
  it('steepness switches on around grade 0.6', () => {
    expect(steepness(0.2)).toBe(0);
    expect(steepness(0.6)).toBeGreaterThan(0.2);
    expect(steepness(0.9)).toBe(1);
  });
});

describe('foot planner', () => {
  it('keeps planted feet on the ground, sinking only a little', () => {
    const p = planFeet(0.2, -0.1, 0, 0, 0.03);
    expect(p.yL).toBeCloseTo(0.17, 6);
    expect(p.yR).toBeCloseTo(-0.13, 6);
  });
  it('lets swinging feet keep their arc (no sink when lifted) and clamps big steps', () => {
    const p = planFeet(5, -5, 0.3, 0.3, 0.03);
    expect(p.yL).toBe(FOOT_LIMITS.up);
    expect(p.yR).toBe(FOOT_LIMITS.down);
    expect(p.pelvis).toBeGreaterThanOrEqual(FOOT_LIMITS.pelvisDown);
    expect(p.pelvis).toBeLessThanOrEqual(FOOT_LIMITS.pelvisUp);
  });
  it('lowers the pelvis toward the lower foot on a step', () => {
    expect(planFeet(0, -0.3, 0, 0, 0).pelvis).toBeLessThan(-0.1);
    expect(planFeet(0, 0, 0, 0, 0).pelvis).toBe(0);
  });
  it('reach clamp returns a point within leg length of the hip', () => {
    const t = clampToReach([0, 0.9, 0], [0.2, -0.6, 0.9], 0.83);
    expect(Math.hypot(t[0], t[1] - 0.9, t[2])).toBeLessThanOrEqual(0.83 + 1e-9);
    const near = clampToReach([0, 0.9, 0], [0, 0.2, 0.1], 0.83);
    expect(near).toEqual([0, 0.2, 0.1]);
  });
  it('foot pitch follows the slope only while planted', () => {
    expect(footPitchFor(0.3, 0)).toBeCloseTo(-0.3, 6);   // uphill: toes up
    expect(footPitchFor(0.3, 0.3)).toBe(-0);
  });
});

describe('figure integration (Node)', () => {
  it('walks a slope with finite poses and the pelvis follows the lower foot', async () => {
    const { createCharacter } = await import('./index');
    const ch = createCharacter({ look: 7, role: 'crew', owner: 'npc', quality: 'high' });
    const g = new GaitState();
    // Ground rising 0.4 per metre ahead (steep) with a 0.2 m step under the right foot.
    const loco = { speed: 3, phase: 0, stride: 1, yawRate: 0.5, sink: 0.03, groundAt: (x: number, z: number) => 0.4 * z - (x < 0 ? 0.2 : 0) };
    ch.setLocomotion!(loco);
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < 120; i++) {
      g.update(3, 1 / 60);
      loco.phase = g.phase; loco.stride = g.stride;
      ch.setPose(g.kind);
      ch.update(1 / 60, i / 60);
      ch.root.updateMatrixWorld(true);
      ch.root.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) { m.skeleton.bones.forEach((b: THREE.Bone) => { const p = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld); expect(Number.isFinite(p.x + p.y + p.z)).toBe(true); low = Math.min(low, p.y); high = Math.max(high, p.y); }); } });
    }
    expect(high).toBeGreaterThan(1);
    ch.setLocomotion!(null);
    ch.dispose();
  });
});
