import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { allCaves, MOONFANG_CAVE_ID, MOONFANG_ID } from '@ahoy/shared';
import { MoonfangView } from './moonfang-view';
import { WEREWOLF_CLIPS } from './werewolf-boss-data';

const cave = allCaves().find(c => c.id === MOONFANG_CAVE_ID)!;
const cx = cave.arena!.x, cz = cave.arena!.z;
const msg = (event: unknown, o: Record<string, unknown> = {}) => ({ t: 'isl_boss', boss: MOONFANG_ID, event, hp: 800, maxHp: 800, phase: 1, x: cx, z: cz, ...o });
/** A tiny stand-in for the model: the named bones and one clip per name with a position track on the hips (enough for the mixer to blend). */
function fakeAsset() {
  const scene = new THREE.Group(), hips = new THREE.Object3D(); hips.name = 'Hips'; scene.add(hips); scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
  for (const n of ['Head', 'Mouth', 'RightHand', 'LeftHand']) { const b = new THREE.Object3D(); b.name = n; b.position.set(0, 3, 1); hips.add(b); }
  const clips = Object.keys(WEREWOLF_CLIPS).map(n => new THREE.AnimationClip(n, WEREWOLF_CLIPS[n as keyof typeof WEREWOLF_CLIPS].duration, [new THREE.VectorKeyframeTrack('Hips.position', [0, WEREWOLF_CLIPS[n as keyof typeof WEREWOLF_CLIPS].duration], [0, 0, 0, 0, 0.1, 0])]));
  return { scene, clips };
}
function make(q: 'low' | 'medium' | 'high' = 'high', model = true) {
  const shakes: number[] = [], v = new MoonfangView(cave, q, undefined, a => shakes.push(a));
  if (model) v.build(fakeAsset());
  const own = { x: cx + 30, z: cz };
  const tick = (sec: number, who: { x: number; z: number } | null = own) => { for (let i = 0; i < Math.round(sec / 0.016); i++) v.update(i * 0.016, 0.016, who); };
  const priv = v as unknown as { acts: Record<string, THREE.AnimationAction>; pos: THREE.Vector3; hitK: number; mats: THREE.MeshStandardMaterial[]; columns: { on: boolean }[]; lanceFx: unknown; beamT: number; follow: { x: number } };
  return { v, shakes, tick, priv };
}

describe('MoonfangView roaming', () => {
  it('glides to the server position, never teleports, stands on the floor there, turns to the server heading', () => {
    const { v, tick, priv } = make('high', false);
    v.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 4, radius: 0, cue: '' })); tick(0.1);
    let last = priv.pos.x, maxStep = 0;
    for (let i = 0; i < 400; i++) {
      const t = i * 0.016; if (i % 12 === 0) v.onMessage(msg({ t: 'pos', yaw: Math.PI / 2, speed: 4.4 }, { x: cx + 4.4 * t, z: cz }));
      v.update(t, 0.016, null); maxStep = Math.max(maxStep, Math.abs(priv.pos.x - last)); last = priv.pos.x;
    }
    expect(last - cx).toBeGreaterThan(20); expect(maxStep).toBeLessThan(0.2); expect(v.look.speed).toBeGreaterThan(3);
    expect((v as unknown as { root: THREE.Group }).root.rotation.y).toBeCloseTo(Math.PI / 2, 1);
    v.onMessage(msg({ t: 'pos', yaw: 0, speed: 0 }, { x: cx - 25, z: cz })); v.update(0, 0.016, null);
    expect(priv.pos.x).toBeCloseTo(cx - 25, 0);                       // a jump over 12 m snaps
    v.dispose();
  });
  it('blends the walk clip in by speed (idle out), back to idle when he stops, and runs it at speed / stride', () => {
    const { v, tick, priv } = make();
    v.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 4, radius: 0, cue: '' })); tick(4.5);
    expect(priv.acts.walk).toBeTruthy(); expect(priv.acts.walk!.getEffectiveWeight()).toBe(0); expect(priv.acts.idle!.getEffectiveWeight()).toBeCloseTo(1, 1);
    for (let i = 0; i < 200; i++) { const t = i * 0.016; if (i % 12 === 0) v.onMessage(msg({ t: 'pos', yaw: 0, speed: 4.4 }, { x: cx, z: cz + 4.4 * t })); v.update(t, 0.016, null); }
    expect(priv.acts.walk!.getEffectiveWeight()).toBeGreaterThan(0.8); expect(priv.acts.idle!.getEffectiveWeight()).toBeLessThan(0.2);
    expect(v.look.walk).toBeGreaterThan(0.8);
    v.onMessage(msg({ t: 'pos', yaw: 0, speed: 0 }, { x: cx, z: cz + 4.4 * 3.2 })); tick(3, null);
    expect(priv.acts.walk!.getEffectiveWeight()).toBeLessThan(0.05); v.dispose();
  });
  it('an hp drop flashes the coat white for ~0.12 s and plays no hurt clip', () => {
    const { v, tick, priv } = make();
    v.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 4, radius: 0, cue: '' })); tick(4.5);
    v.onMessage(msg(null, { hp: 780 })); tick(0.03);
    expect(priv.hitK).toBeGreaterThan(0.3); expect(v.look.action).not.toBe('hurt'); expect(priv.mats[0]!.emissive.r).toBeGreaterThan(0.2);
    tick(0.3); expect(priv.hitK).toBe(0); expect(v.look.action).toBe('none'); v.dispose();
  });
  it('effects are drawn at him: the whirl ring starts where he stands, not at the arena centre', () => {
    const { v, tick, priv } = make();
    v.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 4, radius: 0, cue: '' })); tick(4.5);
    v.onMessage(msg({ t: 'pos', yaw: 0, speed: 0 }, { x: cx + 14, z: cz })); tick(2, null);
    v.onMessage(msg({ t: 'telegraph', attack: 'whirlwind', seconds: 1, radius: 7, cue: '' }, { x: cx + 14, z: cz })); tick(1, null);
    const ring = vi_spy(v); v.onMessage(msg({ t: 'strike', attack: 'whirlwind', radius: 7, damage: 10 }, { x: cx + 14, z: cz }));
    expect(ring.calls[0]![0]).toBeCloseTo(cx + 14, 0); expect(priv.pos.x).toBeCloseTo(cx + 14, 0); v.dispose();
  });
});

/** Records the first argument of each `fx.ring` call. */
function vi_spy(v: MoonfangView): { calls: number[][] } {
  const fx = (v as unknown as { fx: { ring: (...a: number[]) => void } }).fx, calls: number[][] = [], orig = fx.ring.bind(fx);
  fx.ring = (...a: number[]) => { calls.push(a); orig(...a as [number, number, number, number, number]); };
  return { calls };
}

describe('Fenrath: moon lance (ranged skill)', () => {
  it('rake wind-up with sigils on the 7 marks, a line of spikes erupting nearest-first at the strike, and a fading strip of light', () => {
    const { v, shakes, tick, priv } = make();
    v.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 4, radius: 0, cue: '' })); tick(4.5);
    const marks = [1, 2, 3, 4, 5, 6, 7].map(i => ({ x: cx + 4 * i, z: cz }));
    v.onMessage(msg({ t: 'telegraph', attack: 'moon_lance', seconds: 1.5, radius: 1.8, marks, rMark: 1.8, cue: '', yaw: Math.PI / 2 })); tick(0.2);
    expect(v.look.action).toBe('rake');
    expect((v as unknown as { sigils: { on: boolean }[] }).sigils.filter(s => s.on).length).toBeGreaterThanOrEqual(6);   // (the pool is 6 on low; 8 on high)
    tick(1.2); shakes.length = 0;
    v.onMessage(msg({ t: 'strike', attack: 'moon_lance', radius: 1.8, damage: 11, marks, rMark: 1.8 })); v.update(9, 0.016, null);
    expect(priv.lanceFx).toBeTruthy(); expect(priv.beamT).toBeGreaterThanOrEqual(0);
    const seen: number[] = []; for (let i = 0; i < 40; i++) { v.update(9 + i * 0.016, 0.016, null); seen.push(priv.columns.filter(c => c.on).length); }
    expect(Math.max(...seen)).toBeGreaterThanOrEqual(5); expect(seen[seen.length - 1]).toBeGreaterThanOrEqual(seen[0]!);   // they come one after another
    expect(Math.max(...shakes)).toBeGreaterThan(0.3);
    tick(1.6, null); expect(priv.beamT).toBe(-1); expect(priv.lanceFx).toBeNull(); v.dispose();
  });
  it('at most two lights (none on low) with the lance too', () => {
    const count = (v: MoonfangView) => { let n = 0; v.group.traverse(o => { if ((o as THREE.Light).isLight) n++; }); return n; };
    expect(count(make('low').v)).toBe(0); expect(count(make('high').v)).toBe(2);
  });
});
