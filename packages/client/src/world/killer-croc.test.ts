import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CROC_SHOT_FADE, KILLER_CROC_CLIPS, KILLER_CROC_GAIT, KILLER_CROC_HEIGHT_M, KILLER_CROC_SCALE, KillerCrocRig, crocGait, crocImpactTime, crocShotTime, crocShotWeight,
  crocStepInterval, crocStride, killerCrocScaleFor, loadKillerCroc, resetKillerCroc, type KillerCrocAsset,
} from './killer-croc';

const fakeAsset = (): KillerCrocAsset => {
  const root = new THREE.Group(); root.add(new THREE.Object3D());
  const clip = (n: string, d: number): THREE.AnimationClip => new THREE.AnimationClip(n, d, [new THREE.VectorKeyframeTrack('.position', [0, d], [0, 0, 0, 0, 0, 0])]);
  return { scene: root, clips: Object.values(KILLER_CROC_CLIPS).map(c => clip(c.clip, c.duration)) };
};
afterEach(() => resetKillerCroc());

describe('constants', () => {
  it('guards are 2.4 m, the boss twice that', () => {
    expect(KILLER_CROC_SCALE).toEqual({ guard: 1, boss: 2 });
    expect(KILLER_CROC_HEIGHT_M * KILLER_CROC_SCALE.boss).toBeCloseTo(4.8); expect(killerCrocScaleFor(4.8)).toBeCloseTo(2);
  });
  it('the clip table is consistent: impacts inside the clips, natural speed = stride / duration', () => {
    for (const c of Object.values(KILLER_CROC_CLIPS)) if ('impact' in c) { expect(c.impact).toBeGreaterThan(0); expect(c.impact).toBeLessThan(c.duration); }
    expect(KILLER_CROC_CLIPS.walk.naturalSpeed).toBeCloseTo(KILLER_CROC_CLIPS.walk.stride / KILLER_CROC_CLIPS.walk.duration, 2);
    expect(KILLER_CROC_CLIPS.run.naturalSpeed).toBeCloseTo(KILLER_CROC_CLIPS.run.stride / KILLER_CROC_CLIPS.run.duration, 2);
    expect(crocImpactTime('swing_overhead')).toBe(1.1); expect(crocImpactTime('swing_sweep')).toBe(0.7);
  });
});

describe('gait', () => {
  it('weights sum to 1; still is idle, a walk is walk, a charge is run', () => {
    for (const s of [0, 0.1, 0.3, 0.875, 1.5, 2, 3, 5]) { const g = crocGait(s); expect(g.idle + g.walk + g.run).toBeCloseTo(1); }
    expect(crocGait(0).idle).toBe(1); expect(crocGait(0.875).walk).toBeCloseTo(1); expect(crocGait(3).run).toBeCloseTo(1);
  });
  it('the cycle rate keeps the feet planted at the natural speeds, and scales with the model size', () => {
    expect(crocGait(0.875).cyclesPerSecond).toBeCloseTo(1 / KILLER_CROC_CLIPS.walk.duration, 2);
    expect(crocGait(3).cyclesPerSecond).toBeCloseTo(1 / KILLER_CROC_CLIPS.run.duration, 2);
    expect(crocGait(1.75, 2).cyclesPerSecond).toBeCloseTo(crocGait(0.875, 1).cyclesPerSecond, 5);
    expect(crocStride(0.875, 2)).toBeCloseTo(2 * crocStride(0.875, 1));
    expect(crocStride(0.875)).toBeCloseTo(KILLER_CROC_CLIPS.walk.stride); expect(crocStride(3)).toBeCloseTo(KILLER_CROC_CLIPS.run.stride);
  });
  it('the blend is monotone (run weight never falls as speed rises) and the cycle rate is bounded', () => {
    let prev = 0; for (let s = 0; s < 6; s += 0.1) { const g = crocGait(s); expect(g.run).toBeGreaterThanOrEqual(prev - 1e-9); prev = g.run; expect(g.cyclesPerSecond).toBeLessThan(KILLER_CROC_GAIT.maxCycleSpeed / KILLER_CROC_CLIPS.walk.stride + 1e-6); }
  });
  it('step interval is half a cycle, infinite when standing', () => {
    expect(crocStepInterval(0)).toBe(Infinity); expect(crocStepInterval(0.875)).toBeCloseTo(0.6, 2);
  });
});

describe('one-shot envelope', () => {
  it('eases in, holds, eases out; a death never lets go', () => {
    for (const k of ['swing_overhead', 'swing_sweep', 'swing_backhand', 'roar', 'hurt'] as const) {
      const d = KILLER_CROC_CLIPS[k].duration;
      expect(crocShotWeight(k, 0)).toBe(0); expect(crocShotWeight(k, d * 0.5)).toBeCloseTo(1); expect(crocShotWeight(k, d)).toBe(0);
      let prev = -1; for (let t = 0; t <= CROC_SHOT_FADE[k].in; t += 0.01) { const w = crocShotWeight(k, t); expect(w).toBeGreaterThanOrEqual(prev); prev = w; }
    }
    expect(crocShotWeight('dead', 0)).toBe(0); expect(crocShotWeight('dead', 5)).toBe(1);
    expect(crocShotTime('dead', 99)).toBeLessThan(KILLER_CROC_CLIPS.dead.duration); expect(crocShotTime('swing_sweep', -1)).toBe(0);
  });
});

describe('loading', () => {
  it('a failing loader logs once and resolves null; Node (no fetch) yields null', async () => {
    const warn = console.warn; let n = 0; console.warn = () => { n++; };
    try {
      expect(await loadKillerCroc('x', async () => { throw new Error('boom'); })).toBeNull();
      expect(await loadKillerCroc()).toBeNull(); expect(n).toBe(1);
    } finally { console.warn = warn; }
  });
});

describe('KillerCrocRig with a stand-in asset', () => {
  it('scales the body, blends idle to walk to run with speed, and the locomotion weights sum to one', () => {
    const rig = new KillerCrocRig(fakeAsset(), KILLER_CROC_SCALE.boss, 'high');
    expect(rig.body.scale.x).toBe(2);
    rig.update(0.05, { speed: 0, action: 'none', actionT: 0 }); expect(rig.weights.idle).toBeCloseTo(1);
    for (let i = 0; i < 60; i++) rig.update(0.05, { speed: 1.75, action: 'none', actionT: 0 });
    expect(rig.weights.walk).toBeGreaterThan(0.95);
    for (let i = 0; i < 60; i++) rig.update(0.05, { speed: 6, action: 'none', actionT: 0 });
    expect(rig.weights.run).toBeGreaterThan(0.95);
    const w = rig.weights; expect(w.idle + w.walk + w.run).toBeCloseTo(1);
    rig.dispose();
  });
  it('a swing takes over from locomotion, is slaved to actionT, and hands back', () => {
    const rig = new KillerCrocRig(fakeAsset(), 1, 'high');
    for (let i = 0; i < 20; i++) rig.update(0.05, { speed: 0.875, action: 'none', actionT: 0 });
    const d = KILLER_CROC_CLIPS.swing_overhead.duration;
    rig.update(0.016, { speed: 0.875, action: 'swing_overhead', actionT: d * 0.5 });
    expect(rig.times.swing_overhead).toBeCloseTo(d * 0.5); expect(rig.weights.swing_overhead).toBeCloseTo(1); expect(rig.weights.walk).toBeCloseTo(0);
    rig.update(0.016, { speed: 0.875, action: 'swing_overhead', actionT: KILLER_CROC_CLIPS.swing_overhead.impact });
    expect(rig.times.swing_overhead).toBeCloseTo(1.1);
    for (let i = 0; i < 20; i++) rig.update(0.05, { speed: 0.875, action: 'none', actionT: 0 });
    expect(rig.weights.swing_overhead).toBe(0); expect(rig.weights.walk).toBeGreaterThan(0.9);
  });
  it('death holds its last pose forever', () => {
    const rig = new KillerCrocRig(fakeAsset(), 1, 'low');
    for (let i = 0; i < 100; i++) rig.update(0.05, { speed: 0, action: 'dead', actionT: i * 0.05 });
    rig.update(0.05, { speed: 0, action: 'dead', actionT: 30 });
    expect(rig.weights.dead).toBeCloseTo(1); expect(rig.weights.idle).toBeCloseTo(0); expect(rig.times.dead).toBeLessThan(KILLER_CROC_CLIPS.dead.duration);
  });
  it('switches LOD by distance and quality (without LOD nodes it stays on LOD0)', () => {
    const a = fakeAsset(); const m0 = new THREE.Mesh(), m1 = new THREE.Mesh(); m0.name = 'killer_croc'; m1.name = 'killer_croc_lod1'; a.scene.add(m0, m1);
    const rig = new KillerCrocRig(a, 1, 'medium');
    expect(rig.setLod(5)).toBe(0); expect(rig.setLod(100)).toBe(1);
    const low = new KillerCrocRig(a, 1, 'low'); expect(low.setLod(1)).toBe(1);
    expect(new KillerCrocRig(fakeAsset(), 1, 'medium').setLod(500)).toBe(0);
  });
});
