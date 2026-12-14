import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  GORILLA_BOSS_CLIPS, GORILLA_BOSS_SCALE, GORILLA_BOSS_NATURAL_HEIGHT_M, GORILLA_BOSS_COIL_HEIGHT_M, GORILLA_BOSS_SINK_DEPTH_M, EMERGE_BEATS,
  GorillaBossRig, bossGait, bossCycleLength, bossShotTime, bossShotWeight, bossImpactTime, emergeProfile, gorillaBossScaleFor, loadGorillaBoss, resetGorillaBoss,
} from './gorilla-boss';
// @ts-expect-error plain .mjs helpers
import * as authored from '../../../../scripts/lib/gorilla-boss-clips.mjs';

describe('GORILLA_BOSS constants', () => {
  it('is a giant: about 6 m on screen, more than three times the 1.8 m island gorillas', () => {
    expect(GORILLA_BOSS_SCALE).toBeGreaterThanOrEqual(5.5);
    expect(GORILLA_BOSS_SCALE).toBeLessThanOrEqual(7);
    expect(GORILLA_BOSS_SCALE / 1.8).toBeGreaterThan(3);
    expect(GORILLA_BOSS_COIL_HEIGHT_M).toBeLessThan(GORILLA_BOSS_NATURAL_HEIGHT_M / 2);
    expect(gorillaBossScaleFor(GORILLA_BOSS_NATURAL_HEIGHT_M)).toBeCloseTo(1, 6);
  });
  it('matches the authored clip table', () => {
    for (const [k, c] of Object.entries(GORILLA_BOSS_CLIPS)) {
      const a = authored.CLIPS[c.clip];
      expect(a, k).toBeTruthy();
      expect(c.duration).toBeCloseTo(a.duration, 6);
      for (const f of ['impact', 'grab', 'takeoff', 'roar'] as const) if (f in c) expect((c as unknown as Record<string, number>)[f], `${k}.${f}`).toBeCloseTo(a[f], 6);
      if ('cycleM' in c) expect(c.cycleM).toBeCloseTo(a.cycleM, 6);
    }
    expect(GORILLA_BOSS_SINK_DEPTH_M).toBe(authored.SINK_DEPTH);
  });
  it('keeps every impact / grab / beat inside its clip', () => {
    for (const [k, c] of Object.entries(GORILLA_BOSS_CLIPS)) {
      const o = c as unknown as Record<string, number | number[]>;
      for (const f of ['impact', 'grab', 'takeoff', 'roar']) if (typeof o[f] === 'number') { expect(o[f] as number, `${k}.${f}`).toBeGreaterThan(0); expect(o[f] as number, `${k}.${f}`).toBeLessThan(c.duration); }
      for (const b of (o.beats as number[] | undefined) ?? []) expect(b).toBeLessThan(c.duration);
    }
    expect(bossImpactTime('slam')).toBe(GORILLA_BOSS_CLIPS.slam.impact);
    expect(bossImpactTime('grab')).toBe(GORILLA_BOSS_CLIPS.grab.grab);
    expect(bossImpactTime('hurt')).toBeUndefined();
  });
});

describe('emergeProfile', () => {
  it('starts buried, never sinks back, ends standing', () => {
    expect(emergeProfile(0).rise).toBe(0);
    expect(emergeProfile(-1).rise).toBe(0);
    expect(emergeProfile(6).rise).toBe(1);
    expect(emergeProfile(99).rise).toBe(1);
    let prev = 0;
    for (let t = 0; t <= 6.5; t += 0.02) { const p = emergeProfile(t); expect(p.rise).toBeGreaterThanOrEqual(prev - 1e-9); expect(p.shake).toBeGreaterThanOrEqual(0); expect(p.shake).toBeLessThanOrEqual(1); expect(p.depth).toBeCloseTo((1 - p.rise) * GORILLA_BOSS_SINK_DEPTH_M, 9); prev = p.rise; }
  });
  it('is gradual with pauses (heaves) and shakes most while rising', () => {
    expect(emergeProfile(1.5).rise).toBeLessThan(0.15);
    expect(emergeProfile(3.0).rise).toBeGreaterThan(0.15);
    expect(emergeProfile(3.0).rise).toBeLessThan(0.4);
    expect(emergeProfile(2.0).rise).toBeCloseTo(emergeProfile(1.6).rise, 1);     // a pause at the first breath
    expect(emergeProfile(4).shake).toBeGreaterThan(emergeProfile(6.2).shake);
    expect(emergeProfile(7).shake).toBe(0);
    for (const [t, s] of EMERGE_BEATS) { expect(t).toBeGreaterThan(0); expect(t).toBeLessThanOrEqual(6); expect(s).toBeLessThanOrEqual(1); }
  });
  it('is the same curve the clip is baked on', () => {
    for (let t = 0; t <= 6.2; t += 0.1) { expect(emergeProfile(t).rise).toBeCloseTo(authored.riseAt(t), 9); expect(emergeProfile(t).shake).toBeCloseTo(authored.emergeShake(t), 9); }
    expect(authored.EMERGE_BEATS).toEqual(EMERGE_BEATS.map(b => [...b]));
  });
});

describe('gait and one-shots', () => {
  it('blends idle, walk and run by speed with the tail wave matched to the ground', () => {
    const s0 = bossGait(0), sw = bossGait(3), sr = bossGait(8);
    expect(s0.idle).toBe(1); expect(sw.walk).toBeGreaterThan(0.99); expect(sr.run).toBeGreaterThan(0.99);
    expect(bossCycleLength(3)).toBeCloseTo(4.2, 3); expect(bossCycleLength(8)).toBeCloseTo(5.6, 3);
    expect(bossGait(3).cyclesPerSecond * bossCycleLength(3)).toBeCloseTo(3, 3);    // no slide: speed = cycles/s * metres per cycle
    expect(bossGait(8).cyclesPerSecond * bossCycleLength(8)).toBeCloseTo(8, 3);
    const big = bossGait(3 * 2, 2); expect(big.walk).toBeCloseTo(sw.walk, 6);
  });
  it('slaves a shot to actionT', () => {
    expect(bossShotTime('slam', -1)).toBe(0);
    expect(bossShotTime('slam', 99)).toBeLessThan(GORILLA_BOSS_CLIPS.slam.duration);
    expect(bossShotTime('buried', 3.5)).toBeCloseTo(0.5, 6);
    expect(bossShotWeight('dead', 99)).toBe(1);
    expect(bossShotWeight('slam', 99)).toBe(0);
    expect(bossShotWeight('slam', 0.8)).toBe(1);
  });
});

function fakeAsset() {
  const bones = [new THREE.Bone(), new THREE.Bone()]; bones[1].position.y = 1; bones[0].add(bones[1]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial()); const root = new THREE.Group(); root.add(bones[0]); root.add(mesh); mesh.bind(new THREE.Skeleton(bones));
  const clips = Object.values(GORILLA_BOSS_CLIPS).map(c => new THREE.AnimationClip(c.clip, c.duration, [new THREE.VectorKeyframeTrack(`${bones[1].name || 'x'}.position`, [0, c.duration], [0, 1, 0, 0, 1, 0])]));
  return { scene: root, clips };
}
describe('GorillaBossRig', () => {
  it('scales to the on-screen height, runs every action and disposes', () => {
    const rig = new GorillaBossRig(fakeAsset(), 'high');
    expect(rig.scale * GORILLA_BOSS_NATURAL_HEIGHT_M).toBeCloseTo(GORILLA_BOSS_SCALE, 6);
    for (const action of ['buried', 'emerge', 'none', 'grab', 'slam', 'swipe', 'chest_pound', 'leap', 'hurt', 'dead'] as const) {
      for (let i = 0; i < 5; i++) rig.update(0.05, { speed: action === 'none' ? 3 : 0, action, actionT: i * 0.3 });
      const sum = Object.values(rig.weights).reduce((a, b) => a + b, 0);
      expect(sum).toBeLessThanOrEqual(1.0001);
    }
    rig.update(0.05, { speed: 0, action: 'emerge', actionT: 3 });
    expect(rig.emerge?.rise).toBeCloseTo(emergeProfile(3).rise, 9);
    rig.update(0.05, { speed: 0, action: 'none', actionT: 0 });
    expect(rig.emerge).toBeNull();
    rig.dispose(); rig.update(0.1, { speed: 0, action: 'none', actionT: 0 });
  });
  it('loadGorillaBoss resolves null for a failing loader and caches', async () => {
    resetGorillaBoss();
    let calls = 0;
    const warn = console.warn; console.warn = () => {};
    const a = await loadGorillaBoss('/x.glb', async () => { calls++; throw new Error('no'); });
    const b = await loadGorillaBoss('/x.glb', async () => { calls++; return null; });
    console.warn = warn;
    expect(a).toBeNull(); expect(b).toBeNull(); expect(calls).toBe(1);
    resetGorillaBoss();
  });
});
