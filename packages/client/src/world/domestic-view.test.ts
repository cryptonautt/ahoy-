// @ts-nocheck: reads the real model files from the repo (Node types are not in the client tsconfig).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { islandById } from '@ahoy/shared';
import { DOG_BONE_LIST, DogRig, RatRig } from './domestic-rig';
import { HorseRig } from './domestic-horse-rig';
import { QuadAnimator } from './domestic-anim';
import { DOG_SPEC, RAT_SPEC } from './domestic-gait';
import { readGlb, stripTextures } from './domestic-glb-util';
import { loadDomestic, resetDomesticAssets } from './domestic-assets';
import { buildDomesticView, HIDE_DIST, ANIM_DIST } from './domestic-animals';

const ROOT = resolve(__dirname, '../../../..');
const pick = (n: string, root: string) => [resolve(ROOT, 'packages/client/public/models/animals', n), resolve(ROOT, root)].find(existsSync);
const DOG = pick('dog.glb', 'german_shepherd_rig.glb'), RAT = pick('rat.glb', 'low_poly_realistic_rat_3d_model_free.glb'), HORSE = pick('horse.glb', 'horse_walk.glb');
const parse = (f: string) => new Promise<any>((res, rej) => new GLTFLoader().parse(stripTextures(readFileSync(f)), '', res, rej));

describe.skipIf(!DOG)('dog bone mapping on the real file', () => {
  it('every mapped bone exists in the model', () => {
    const names = new Set((readGlb(readFileSync(DOG!)).json.nodes as any[]).map(n => String(n.name ?? '').replace(/\./g, '')));
    const missing = DOG_BONE_LIST.filter(b => !names.has(b.replace(/\./g, '')));
    expect(missing).toEqual([]);
  });
  it('the rig finds all bones and poses without NaN, in every gait', async () => {
    const g = await parse(DOG!);
    const rig = new DogRig(g.scene, false);
    expect(rig.missing).toEqual([]);
    const an = new QuadAnimator('dog', DOG_SPEC, () => 0, 0, 0, 0, 1);
    for (const sp of [0, 1, 2.4, 5, 0]) for (let k = 0; k < 90; k++) { rig.apply(an.update(1 / 30, { speed: sp, heading: 0 }), 1 / 30); }
    rig.root.updateWorldMatrix(true, true);
    rig.root.traverse(o => { expect(Number.isFinite(o.matrixWorld.elements[12])).toBe(true); });
    rig.dispose();
  }, 60000);
});
describe.skipIf(!RAT)('rat rig on the real file', () => {
  it('builds a skinned mesh and poses finitely', async () => {
    const g = await parse(RAT!);
    const rig = new RatRig(g.scene, false);
    let skinned = 0; rig.root.traverse(o => { if (o.isSkinnedMesh) skinned++; });
    expect(skinned).toBeGreaterThan(0);
    const an = new QuadAnimator('rat', RAT_SPEC, () => 0, 0, 0, 0, 1);
    for (const sp of [0, 0.3, 1.5, 0]) for (let k = 0; k < 60; k++) rig.apply(an.update(1 / 30, { speed: sp, heading: 0 }), 1 / 30);
    rig.root.updateWorldMatrix(true, true);
    rig.root.traverse(o => { expect(Number.isFinite(o.matrixWorld.elements[13])).toBe(true); });
    rig.dispose();
  }, 60000);
});
describe.skipIf(!HORSE)('horse rig on the real file', () => {
  it('plays its own clip and does not change the geometry', async () => {
    const g = await parse(HORSE!);
    const rig = new HorseRig(g.scene, g.animations[0], false);
    let verts = 0; g.scene.traverse(o => { if (o.isMesh && o.visible) verts += o.geometry.attributes.position.count; });
    rig.apply({ x: 1, y: 0, z: 2, yaw: 0.5, pitch: 0, roll: 0, phase: 0.3, breathe: 0.5 });
    expect(rig.root.position.x).toBeCloseTo(1);
    expect(verts).toBeGreaterThan(0);
    rig.dispose();
  }, 60000);
});

const ctx = (x: number, z: number) => ({ t: 1, dt: 0.05, focus: new THREE.Vector3(x, 0, z), cam: new THREE.Vector3(x, 5, z), daylight: 1, rain: 0, wind: 0, close: true });

describe('lazy load and the island view', () => {
  afterEach(() => { resetDomesticAssets(); vi.restoreAllMocks(); });
  it('a failing load never throws and the view just stays empty', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = { dog: () => Promise.reject(new Error('x')), rat: () => { throw new Error('y'); }, horse: () => Promise.resolve(null) };
    expect(await loadDomestic('dog', fail)).toBeNull();
    expect(await loadDomestic('rat', fail)).toBeNull();
    const def = islandById('saltborn_cay')!;
    const v = buildDomesticView(def, 'medium', { loaders: fail, legal: () => true });
    expect(v).not.toBeNull();
    await expect(v!.load()).resolves.toBeUndefined();
    expect(v!.animals).toHaveLength(0);
    v!.dispose();
  }, 60000);
  it('does not load until the camera is within 400 m of the island, then builds only domestic kinds, hides far and disposes', { timeout: 120000 }, async () => {
    const files = DOG && RAT && HORSE;
    if (!files) return;
    const dog = await parse(DOG!), rat = await parse(RAT!), horse = await parse(HORSE!);
    const def = islandById('saltborn_cay')!;
    const v = buildDomesticView(def, 'medium', { assets: { dog: { scene: dog.scene }, rat: { scene: rat.scene }, horse: { scene: horse.scene, clip: horse.animations[0] } } })!;
    v.update(ctx(def.x + def.radius + 900, def.z));
    expect(v.loading).toBe(false);
    v.update(ctx(def.x + def.radius + 300, def.z));
    expect(v.loading).toBe(true);
    await v.load();
    expect(v.animals.length).toBeGreaterThan(0);
    expect(new Set(v.animals.map(a => a.kind)).size).toBeLessThanOrEqual(3);
    for (const a of v.animals) expect(['dog', 'horse', 'rat']).toContain(a.kind);
    // far: all hidden
    v.update(ctx(def.x + def.radius + 300, def.z));
    expect(v.animals.every(a => !a.visible)).toBe(true);
    // near one: it is shown and moves finitely
    const a0 = v.animals[0]!;
    for (let k = 0; k < 40; k++) v.update(ctx(a0.x, a0.z));
    expect(a0.visible).toBe(true);
    for (const a of v.animals) { expect(Number.isFinite(a.x) && Number.isFinite(a.z)).toBe(true); }
    expect(HIDE_DIST).toBeGreaterThan(ANIM_DIST);
    const parent = new THREE.Group(); parent.add(v.group);
    v.dispose();
    expect(parent.children).toHaveLength(0);
    expect(v.animals).toHaveLength(0);
  });
});
