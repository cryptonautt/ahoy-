// @ts-nocheck: reads the real model from the repo (Node types are not in the client tsconfig).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GORILLA_KING_ID, ISLANDS, saltwickPit } from '@ahoy/shared';
import { stripTextures } from './domestic-glb-util';
import { GORILLA_BOSS_CLIPS } from './gorilla-boss';
import { GorrakView, buildGorrakView, type GorrakExtra } from './gorrak-view';
import { buildSaltwickPitView, type PitView } from './saltwick-pit-view';
import { buildIslandExtras } from './island-extras';
import { feedPitMessage } from './pit-eruption';
import { worldShake } from './camera-shake';
import { EMERGE_END, emergeClipTime } from './gorrak-plan';
import { ERUPT_SECONDS } from './pit-timeline';

const FILE = resolve(__dirname, '../../public/models/boss/gorilla-boss.glb');
const def = ISLANDS.find(i => i.id === 'saltborn_cay')!;
const pit = saltwickPit();
const DT = 1 / 30;
let asset: { scene: THREE.Object3D; clips: THREE.AnimationClip[] } | null = null;

beforeAll(async () => {
  if (!existsSync(FILE)) return;
  const g: any = await new Promise((res, rej) => new GLTFLoader().parse(stripTextures(readFileSync(FILE)), '', res, rej));
  asset = { scene: g.scene, clips: g.animations };
}, 60000);

const msg = (event: unknown, hp = 600, phase = 1, maxHp = 600) => ({ t: 'isl_boss', boss: GORILLA_KING_ID, event, hp, maxHp, phase, x: pit.x, z: pit.z });
const tele = (attack: string, seconds: number, extra: object = {}) => msg({ t: 'telegraph', attack, seconds, cue: '', radius: 8, ...extra });
const strike = (attack: string, extra: object = {}) => msg({ t: 'strike', attack, radius: 8, damage: 10, ...extra });

interface Rig { pitView: PitView; view: GorrakView; t: number; run(s: number): void }
function rig(q: 'low' | 'medium' | 'high' = 'high', withModel = true, focusAt = { x: pit.x + 16, z: pit.z + 4 }): Rig {
  const pitView = buildSaltwickPitView(def, q) as PitView;
  const view = new GorrakView(def, q, { load: async () => null });
  if (withModel && asset) view.build(asset);
  const r: Rig = {
    pitView, view, t: 0,
    run(s: number) {
      for (let n = Math.round(s / DT); n > 0; n--) {
        const c = { t: (r.t += DT), dt: DT, focus: new THREE.Vector3(focusAt.x, pit.floorY, focusAt.z), cam: new THREE.Vector3(pit.x + 25, pit.floorY + 8, pit.z), daylight: 1, rain: 0, wind: 0, close: true };
        pitView.update!(c); view.update(c);
      }
    },
  };
  return r;
}
let live: Rig[] = [];
const mk = (...a: Parameters<typeof rig>): Rig => { const r = rig(...a); live.push(r); return r; };
afterEach(() => { for (const r of live) { r.view.dispose(); r.pitView.dispose(); } live = []; worldShake.clear(); });

describe('gorrak island extra', () => {
  it('is mounted only on Saltwick, after the pit, as one extra', () => {
    expect(buildGorrakView(ISLANDS.find(i => i.id === 'lone_palm')!, 'low')).toBeNull();
    const ex = buildIslandExtras(def, 'low'); const names = ex.map(e => e.name);
    expect(names.filter(n => n === 'gorrak')).toHaveLength(1);
    expect(names.indexOf('gorrak')).toBeGreaterThan(names.indexOf('saltwick-pit'));
    expect((ex.find(e => e.name === 'gorrak') as GorrakExtra).view.lightCount).toBe(0);   // none on low
    ex.forEach(e => e.dispose());
  });
  it('sits at the mound centre in island-local coordinates', () => {
    const r = mk('low', false);
    expect(r.view.group.position.x).toBeCloseTo(pit.x - def.x, 6); expect(r.view.group.position.z).toBeCloseTo(pit.z - def.z, 6); expect(r.view.group.position.y).toBeCloseTo(pit.floorY, 6);
  });
  it('never draws before the model is there and does not throw without it', () => {
    const r = mk('low', false);
    feedPitMessage(tele('intro', 7)); r.run(2);
    expect(r.view.rigRoot.visible).toBe(false); expect(r.view.rigReady).toBe(false);
  });
});

describe.skipIf(!existsSync(FILE))('gorrak with the real model', () => {
  it('is hidden while buried, shown from the first rumble, and the emerge clip follows the pit clock', () => {
    const r = mk();
    r.run(1); expect(r.view.rigRoot.visible).toBe(false);
    feedPitMessage(tele('intro', 7));
    r.run(0.3); expect(r.view.rigRoot.visible).toBe(true); expect(r.view.look.action).toBe('buried');
    for (const target of [1.5, 3.0, 4.5, 5.5, 6.4]) {
      const now = r.pitView.eruption.state.t; r.run(target - now);
      const st = r.pitView.eruption.state.t;
      expect(r.view.look.action).toBe('emerge');
      expect(r.view.look.actionT).toBeCloseTo(emergeClipTime(st), 6);
      expect(r.view.look.actionT).toBeCloseTo(Math.max(0, st - 0.6), 1);
    }
    r.run(EMERGE_END + 0.1 - r.pitView.eruption.state.t);
    expect(r.view.look.action).toBe('none');     // the clip has ended: idle, until the roar
    expect(r.pitView.eruption.state.phase).toBe('erupting');
    r.run(1); expect(r.pitView.eruption.state.phase).toBe('risen'); expect(r.view.rigRoot.visible).toBe(true);
  });
  it('faces the gate while rising and then the local player', () => {
    const r = mk('high', true, { x: pit.x - 14, z: pit.z });
    feedPitMessage(tele('intro', 7)); r.run(2);
    expect(r.view.look.yaw).toBeCloseTo(pit.yaw, 1);
    r.run(ERUPT_SECONDS + 6);
    expect(r.view.look.yaw).toBeCloseTo(-Math.PI / 2, 1);     // the player stands at -x of the mound
  });
  it('plays the roar on the phase event with a shock ring, shake and eyes in phase 3', () => {
    const r = mk(); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 0.5);
    feedPitMessage(msg({ t: 'phase', phase: 1, cue: 'roar' })); r.run(DT * 2);
    expect(r.view.look.action).toBe('chest_pound');
    r.run(GORILLA_BOSS_CLIPS.chest_pound.roar + 0.1); expect(worldShake.level(0)).toBeGreaterThan(0.05);
    r.run(3); expect(r.view.look.action).toBe('none');
    feedPitMessage(msg({ t: 'phase', phase: 3, cue: 'rage' }, 150, 3)); r.run(4);
    expect(r.view.look.frenzy).toBeGreaterThan(0.9);
    const eyes = r.view.rigRoot.getObjectByName('head')!.children.filter(o => o.isSprite);
    expect(eyes).toHaveLength(2); expect(eyes.every(e => e.visible)).toBe(true);
  });
  it('ground_pound: the slam clip hits the floor at the strike, then dust, cracks and a shake', () => {
    const r = mk(); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
    feedPitMessage(tele('ground_pound', 1.3)); r.run(1.3 - DT);
    expect(r.view.look.action).toBe('slam'); expect(r.view.look.actionT).toBeCloseTo(GORILLA_BOSS_CLIPS.slam.impact, 0);
    expect(r.view.look.actionT).toBeLessThanOrEqual(GORILLA_BOSS_CLIPS.slam.impact + 1e-6);
    feedPitMessage(strike('ground_pound')); r.run(DT * 3);
    expect(r.view.look.actionT).toBeGreaterThanOrEqual(GORILLA_BOSS_CLIPS.slam.impact - 1e-6);
    expect(worldShake.level(0)).toBeGreaterThan(0.1);
    const fx = (r.view as any).fx; expect(fx.live()).toBeGreaterThan(10);
    expect((r.view as any).decals.some(d => d.on)).toBe(true);
    r.run(2.5); expect(r.view.look.action).toBe('none');
  });
  it('seize: a mark that fills, a thrown player gets a kick only when inside the mark', () => {
    const near = mk('high', true, { x: pit.x + 8, z: pit.z });
    feedPitMessage(tele('intro', 7)); near.run(ERUPT_SECONDS + 1);
    const marks = [{ x: pit.x + 8, z: pit.z }];
    feedPitMessage(tele('seize', 1.2, { marks, rMark: 2.4, radius: 2.4 })); near.run(0.6);
    expect((near.view as any).slots.some(s => s.on && s.kind === 'mark')).toBe(true);
    worldShake.clear();
    feedPitMessage(strike('seize', { marks, rMark: 2.4, knock: 6 })); near.run(DT * 2);
    const kicked = near.view.look.quake; expect(kicked).toBeGreaterThanOrEqual(0.4);
    // a player elsewhere only feels the strike itself, less than the kick
    const far = mk('high', true, { x: pit.x - 18, z: pit.z + 10 });
    feedPitMessage(tele('intro', 7)); far.run(ERUPT_SECONDS + 1);
    feedPitMessage(tele('seize', 1.2, { marks, rMark: 2.4, radius: 2.4 })); far.run(0.6);
    feedPitMessage(strike('seize', { marks, rMark: 2.4, knock: 6 })); far.run(DT * 2);
    expect(far.view.look.quake).toBeLessThan(kicked - 0.1);
  });
  it('boulder_hurl: two boulders torn up, held, hurled, gone at the strike', () => {
    const r = mk('high', true, { x: pit.x + 10, z: pit.z });
    feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
    const marks = [{ x: pit.x + 9, z: pit.z + 2 }, { x: pit.x - 7, z: pit.z + 6 }];
    feedPitMessage(tele('boulder_hurl', 1.4, { marks, rMark: 2.6, radius: 2.6 }));
    r.run(0.3); const b = (r.view as any).boulders as THREE.InstancedMesh; expect(b.visible).toBe(true);
    const ys: number[] = []; const m = new THREE.Matrix4(), p = new THREE.Vector3();
    for (let i = 0; i < 40; i++) { r.run(DT); b.getMatrixAt(0, m); p.setFromMatrixPosition(m); ys.push(p.y); }
    expect(Math.max(...ys)).toBeGreaterThan(5);            // lifted overhead
    feedPitMessage(strike('boulder_hurl', { marks, rMark: 2.6 })); r.run(DT * 2);
    expect(b.visible).toBe(false); expect(worldShake.level(0)).toBeGreaterThan(0.1);
  });
  it('rampage: a hop toward the landing that comes back, then the chained ground_pound flows on', () => {
    const r = mk('high', true, { x: pit.x + 10, z: pit.z }); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
    const landing = { x: pit.x + 12, z: pit.z + 4, radius: 5 }, marks = [{ x: pit.x + 6, z: pit.z + 4 }, landing];
    feedPitMessage(tele('rampage', 1.5, { marks, rMark: 2.6, landing }));
    let maxHop = 0, maxOff = 0; for (let i = 0; i < 40; i++) { r.run(DT); maxHop = Math.max(maxHop, r.view.look.hop); maxOff = Math.max(maxOff, (r.view as any).off.length()); }
    expect(maxHop).toBeGreaterThan(1.5); expect(maxHop).toBeLessThanOrEqual(2.6 + 1e-6); expect(maxOff).toBeGreaterThan(0.5); expect(maxOff).toBeLessThanOrEqual(3.6 + 1e-6);
    expect(r.view.look.action).toBe('leap');
    r.run(0.5 - 40 * DT + 1.5 - 0.5);   // up to the strike
    feedPitMessage(strike('rampage', { marks, rMark: 2.6, landing })); feedPitMessage(tele('ground_pound', 1.3, { chained: true })); r.run(DT * 2);
    expect(r.view.look.action).toBe('slam'); expect(r.view.look.hop).toBe(0);
    r.run(2.5); expect((r.view as any).off.length()).toBeLessThan(0.1);     // home again
  });
  it('an hp drop flashes the body white for ~0.12 s and never plays a flinch', () => {
    const r = mk(); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
    feedPitMessage(msg(null, 580)); r.run(DT); feedPitMessage(msg(null, 560)); r.run(DT);
    expect(r.view.look.hit).toBeGreaterThan(0.2); expect(r.view.look.action).not.toBe('hurt');
    r.run(0.3); expect(r.view.look.hit).toBe(0); expect(r.view.look.action).toBe('none');
    feedPitMessage(tele('swipe', 1.0)); r.run(0.3); feedPitMessage(msg(null, 500)); r.run(DT);
    expect(r.view.look.action).toBe('swipe');
  });
  it('roams: follows the server position smoothly, walks (speed from the real motion), effects are drawn at him', () => {
    const r = mk(); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
    const at = (dx: number, dz: number, ev: unknown = null) => ({ ...msg(ev), x: pit.x + dx, z: pit.z + dz });
    feedPitMessage(at(0, 0, { t: 'pos', yaw: Math.PI / 2, speed: 3 })); r.run(DT);
    let last = 0, maxStep = 0, x = 0;
    for (let i = 0; i < 60; i++) { if (i % 6 === 0) { x = 3 * (i * DT); feedPitMessage(at(x, 0, { t: 'pos', yaw: Math.PI / 2, speed: 3 })); } r.run(DT); const bx = (r.view as any).bx; maxStep = Math.max(maxStep, Math.abs(bx - last)); last = bx; }
    expect(last).toBeGreaterThan(4); expect(maxStep).toBeLessThan(0.3); expect(r.view.look.speed).toBeGreaterThan(1.5);
    expect(r.view.look.yaw).toBeCloseTo(Math.PI / 2, 1);
    expect(r.view.rigRoot.position.x).toBeCloseTo(last, 1);
    feedPitMessage({ ...at(x, 0, { t: 'telegraph', attack: 'ground_pound', seconds: 1, cue: '', radius: 8 }) }); r.run(DT);
    feedPitMessage({ ...at(x, 0, { t: 'strike', attack: 'ground_pound', radius: 8, damage: 10 }) }); r.run(DT);
    const dec = (r.view as any).decals.find((d: any) => d.on); expect(dec.mesh.position.x).toBeGreaterThan(3);
  });
  it('boulder hurl: three boulders fly to three marks and a landing ring follows the strike', () => {
    const r = mk(); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
    const marks = [{ x: pit.x + 8, z: pit.z + 2 }, { x: pit.x + 10, z: pit.z - 3 }, { x: pit.x + 12, z: pit.z + 5 }], landing = { x: marks[2].x, z: marks[2].z, radius: 4.5 };
    feedPitMessage(tele('boulder_hurl', 1.5, { marks, rMark: 2.6, landing })); r.run(1.3);
    expect(r.view.look.boulders).toBe(3); expect((r.view as any).boulders.visible).toBe(true);
    feedPitMessage(strike('boulder_hurl', { marks, rMark: 2.6, landing: { ...landing, damage: 12 } })); r.run(DT);
    expect((r.view as any).decals.filter((d: any) => d.on).length).toBeGreaterThanOrEqual(3);
  });
  it('defeat: the death clip, the glow fades, the body stays down; a reset hides it again', () => {
    const r = mk(); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
    feedPitMessage(msg({ t: 'defeated', text: '' }, 0)); r.run(0.5);
    expect(r.view.look.action).toBe('dead'); expect(r.view.rigRoot.visible).toBe(true);
    r.run(5); expect(r.view.look.action).toBe('dead'); expect(r.view.look.actionT).toBeCloseTo(GORILLA_BOSS_CLIPS.dead.duration, 6);
    expect((r.view as any).rig.weights.dead).toBeGreaterThan(0.95);
    r.pitView.eruption.reset(); r.run(DT * 2);
    expect(r.view.rigRoot.visible).toBe(false);
  });
  it('a reload mid fight shows him standing, in the right phase', () => {
    const r = mk(); feedPitMessage(msg(null, 120, 3)); r.run(3);
    expect(r.view.rigRoot.visible).toBe(true); expect(r.view.look.kind).toBe('live'); expect(r.view.look.frenzy).toBeGreaterThan(0.9);
  });
  it('keeps to two lights (none on low), disposes everything and stops listening', () => {
    for (const q of ['low', 'medium', 'high'] as const) {
      const r = mk(q); feedPitMessage(tele('intro', 7)); r.run(ERUPT_SECONDS + 1);
      let lights = 0; r.view.group.traverse(o => { if ((o as THREE.Light).isLight) lights++; });
      expect(lights).toBe(q === 'low' ? 0 : 2); expect(r.view.lightCount).toBe(lights);
    }
    const r = mk('medium'); feedPitMessage(tele('intro', 7)); r.run(2);
    const parent = new THREE.Group(); parent.add(r.view.group);
    r.view.dispose();
    expect(parent.children).toHaveLength(0); expect(r.view.rigRoot.children).toHaveLength(0);
    feedPitMessage(tele('ground_pound', 1.3)); r.view.update({ t: 1, dt: 0.1, focus: new THREE.Vector3(), cam: new THREE.Vector3(), daylight: 1, rain: 0, wind: 0, close: true });
    expect(worldShake.level(0)).toBeLessThan(0.5);
  });
  it('stays inside a sensible draw budget', () => {
    const r = mk('high'); let meshes = 0, sprites = 0; r.view.group.traverse(o => { if ((o as THREE.Mesh).isMesh && !(o as THREE.Mesh).isSkinnedMesh) meshes++; if ((o as THREE.Sprite).isSprite) sprites++; });
    expect(meshes).toBeLessThan(40); expect(sprites).toBeLessThan(200);
  });
});
