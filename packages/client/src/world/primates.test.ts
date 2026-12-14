// @ts-ignore
import { readFileSync, existsSync } from 'node:fs';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ISLANDS } from '@ahoy/shared';
import { BONE_COUNT, BONE_NAMES, buildPrimateMesh } from './primate-rig';
import { LOAD_RANGE, PRIMATE_ISLAND } from './primate-plan';
import { PrimateRig, buildPrimateView, loadPrimateAsset, meshFromGlb, probeGorillaGlb, resetPrimateAsset, validGorilla, type PrimateAsset } from './primates';
import { chimpSource } from './primate-fixture';

const CREDITS = new URL('../../../../CREDITS.md', import.meta.url);
const saltwick = ISLANDS.find(i => i.id === PRIMATE_ISLAND)!;
const asset = (): PrimateAsset => ({ source: chimpSource(), map: null, gorilla: null });
const ctx = (x: number, z: number, dt = 1 / 30, camDist = 5, t = 0, fx = x, fz = z) => ({ t, dt, focus: new THREE.Vector3(fx, 0, fz), cam: new THREE.Vector3(x + camDist, 5, z), daylight: 1, rain: 0, wind: 0, close: true });

afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => resetPrimateAsset());

describe('loading', () => {
  it('a failing loader logs once, resolves null and never throws', async () => {
    resetPrimateAsset();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = () => Promise.reject(new Error('boom'));
    expect(await loadPrimateAsset(bad)).toBeNull();
    expect(await loadPrimateAsset(bad)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    resetPrimateAsset();
  });
  it('a failed load leaves the island without primates', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const v = buildPrimateView(saltwick, 'high', Promise.reject(new Error('x')).catch(() => null), true)!;
    await v.ready;
    expect(v.roamers).toHaveLength(0);
    v.update!(ctx(saltwick.x, saltwick.z)); v.dispose();
  });
  it('nothing loads until the camera comes within range of the island; Node (no fetch) then quietly yields no primates', async () => {
    resetPrimateAsset();
    const v = buildPrimateView(saltwick, 'high', undefined, true)!;
    expect(v.loading).toBe(false);
    v.update!(ctx(saltwick.x + saltwick.radius + LOAD_RANGE + 50, saltwick.z));
    expect(v.loading).toBe(false);
    v.update!(ctx(saltwick.x + saltwick.radius + LOAD_RANGE - 50, saltwick.z));
    expect(v.loading).toBe(true);
    await v.ready;
    expect(v.roamers).toHaveLength(0);
    v.dispose();
    resetPrimateAsset();
  });
  it('the model files are in place: chimpanzee.glb exists, there is no gorilla.glb (the gorilla is derived)', () => {
    expect(existsSync(new URL('../../public/models/animals/chimpanzee.glb', import.meta.url))).toBe(true);
    expect(existsSync(new URL('../../public/models/animals/gorilla.glb', import.meta.url))).toBe(false);
  });
  it('the gorilla.glb probe: a real binary answer is a yes; HTML, errors and failures are a no and never throw', async () => {
    const res = (ok: boolean, ct: string, status = ok ? 200 : 404) => ({ ok, status, headers: { get: () => ct } }) as unknown as Response;
    expect(await probeGorillaGlb('/x', (async () => res(true, 'model/gltf-binary')) as unknown as typeof fetch)).toBe(true);
    expect(await probeGorillaGlb('/x', (async () => res(true, 'text/html; charset=utf-8')) as unknown as typeof fetch)).toBe(false);
    expect(await probeGorillaGlb('/x', (async () => res(false, '')) as unknown as typeof fetch)).toBe(false);
    expect(await probeGorillaGlb('/x', (async () => { throw new Error('net'); }) as unknown as typeof fetch)).toBe(false);
    let n = 0;
    expect(await probeGorillaGlb('/x', (async () => (n++ === 0 ? res(false, '', 405) : res(true, 'application/octet-stream'))) as unknown as typeof fetch)).toBe(true);
  });
});

/** A stand-in for a future gorilla.glb: the rig's own skinned mesh with the same bone names but the bones listed in reverse order. */
function fakeGorillaGlb(): THREE.Group {
  const m = buildPrimateMesh(chimpSource(), 'gorilla'), def = m.skeleton;
  const bones: THREE.Bone[] = def.bones.map(b => { const o = new THREE.Bone(); o.name = b.name; o.position.set(...b.local); return o; });
  def.bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent]!.add(bones[i]!); });
  const rev = bones.slice().reverse();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3)); g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(m.skinIndex.map(i => BONE_COUNT - 1 - i), 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(m.skinWeight, 4));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  const sm = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
  sm.add(bones[0]!); sm.updateMatrixWorld(true);
  sm.bind(new THREE.Skeleton(rev));
  const grp = new THREE.Group(); grp.add(sm);
  return grp;
}
describe('a real gorilla.glb (stand-in)', () => {
  it('is validated by bone names and an axis-aligned T-pose, remapped to the rig order, and preferred for the gorillas', () => {
    const scene = fakeGorillaGlb();
    expect(validGorilla(scene)).toBe(true);
    const real = meshFromGlb(scene)!, own = buildPrimateMesh(chimpSource(), 'gorilla');
    expect(real).not.toBeNull();
    expect(Array.from(real.skinIndex.slice(0, 4000))).toEqual(Array.from(own.skinIndex.slice(0, 4000)));
    expect(real.skeleton.bones.map(b => b.name)).toEqual(BONE_NAMES);
    real.skeleton.bones.forEach((b, i) => { for (let a = 0; a < 3; a++) expect(b.head[a]).toBeCloseTo(own.skeleton.bones[i]!.head[a]!, 4); });
    const rig = new PrimateRig({ ...asset(), gorilla: scene }, { species: 'gorilla', seed: 1, silverback: true });
    expect(rig.fromGlb).toBe(true);
    rig.update(1 / 30, { x: 0, z: 0, yaw: 0, speed: 0, turn: 0, pose: 'stand', look: null, ground: () => 0 });
    rig.dispose(); resetPrimateAsset();
  });
  it('a model missing a bone, or not in a T-pose, is refused', () => {
    const scene = fakeGorillaGlb();
    scene.traverse(o => { if (o.name === 'toe.L') o.name = 'something'; });
    expect(validGorilla(scene)).toBe(false);
    const posed = fakeGorillaGlb(); posed.traverse(o => { if (o.name === 'chest') o.rotation.x = 1; }); posed.updateMatrixWorld(true);
    expect(validGorilla(posed)).toBe(false);
  });
});

describe('the rig', () => {
  it('builds a skinned mesh on 22 bones, shares the geometry between animals, tints per animal, and disposes cleanly', () => {
    const a = asset();
    const r1 = new PrimateRig(a, { species: 'chimpanzee', seed: 1, shadows: true }), r2 = new PrimateRig(a, { species: 'chimpanzee', seed: 2, scale: 0.8 });
    expect(r1.bones).toHaveLength(22); expect(r1.mesh.isSkinnedMesh).toBe(true);
    expect(r1.mesh.geometry).toBe(r2.mesh.geometry);
    expect((r1.mesh.material as THREE.MeshStandardMaterial).color.r).not.toBe((r2.mesh.material as THREE.MeshStandardMaterial).color.r);
    expect(r2.bones[0]!.scale.x).toBe(0.8);
    const gs = new PrimateRig(a, { species: 'gorilla', seed: 3, silverback: true }), gp = new PrimateRig(a, { species: 'gorilla', seed: 4 });
    expect(gs.mesh.geometry).not.toBe(gp.mesh.geometry);
    expect(gs.mesh.geometry.getAttribute('position')).toBe(gp.mesh.geometry.getAttribute('position'));
    expect(gs.mesh.geometry.getAttribute('color')).toBeDefined();
    expect(r1.mesh.geometry.getAttribute('color')).toBeUndefined();
    r1.update(1 / 30, { x: 0, z: 0, yaw: 0, speed: 1, turn: 0, pose: 'stand', look: null, ground: () => 0 });
    expect(Number.isFinite(r1.bones[0]!.position.y)).toBe(true);
    for (const r of [r1, r2, gs, gp]) { r.dispose(); r.dispose(); }
    resetPrimateAsset();
  });
});

describe('the island layer', () => {
  it('spawns the right animals at each quality, hides them far away, animates the near ones, never touches anything outside its group', async () => {
    for (const [q, n] of [['high', 7], ['medium', 5], ['low', 3]] as const) {
      const v = buildPrimateView(saltwick, q, Promise.resolve(asset()), true)!;
      await v.ready;
      expect(v.roamers).toHaveLength(n);
      expect(v.group.name).toBe('primates');
      const r = v.roamers[0]!;
      // near: animated and visible
      for (let i = 0; i < 20; i++) v.update!(ctx(r.brain.x, r.brain.z, 1 / 30, 15, i / 30));
      expect(r.rig.root.visible).toBe(true);
      expect(r.rig.root.position.x).toBeCloseTo(r.brain.x - saltwick.x, 6);
      expect(r.rig.root.position.z).toBeCloseTo(r.brain.z - saltwick.z, 6);
      // the far ones are hidden beyond 200 m
      for (const x of v.roamers) expect(x.rig.root.visible).toBe(Math.hypot(r.brain.x + 15 - x.brain.x, r.brain.z - x.brain.z) <= 200);
      v.update!(ctx(r.brain.x + 400, r.brain.z));
      for (const x of v.roamers) expect(x.rig.root.visible).toBe(false);
      v.dispose(); v.dispose();
      resetPrimateAsset();
    }
  });
  it('they never attack or block the player: the layer adds nothing but visuals (no colliders, nothing else in the extra)', async () => {
    const v = buildPrimateView(saltwick, 'low', Promise.resolve(asset()), true)!;
    await v.ready;
    expect(Object.keys(v).sort()).toEqual(['dispose', 'group', 'groups', 'load', 'loading', 'name', 'ready', 'roamers', 'update']);
    v.dispose(); resetPrimateAsset();
  });
  it('an animal near the player runs away, and its bones stay finite while it bounds', async () => {
    const v = buildPrimateView(saltwick, 'high', Promise.resolve(asset()), true)!;
    await v.ready;
    const r = v.roamers[0]!;
    let ran = false;
    for (let i = 0; i < 300; i++) {
      v.update!(ctx(r.brain.x + 8, r.brain.z, 1 / 30, 0, i / 30, r.brain.x - 3, r.brain.z));
      if (r.brain.state === 'run') ran = true;
      for (const b of r.rig.bones) expect(Number.isFinite(b.quaternion.w + b.position.y)).toBe(true);
    }
    expect(ran).toBe(true);
    v.dispose(); resetPrimateAsset();
  });
});

describe('credits', () => {
  it('the chimpanzee is credited with author and license NOT confirmed, and the gorilla is noted as derived with an unknown video source', () => {
    const c = readFileSync(CREDITS, 'utf8') as string;
    expect(c).toContain('Chimpanzee (3D model free)');
    expect(c).toContain('author and license NOT confirmed');
    expect(c).toMatch(/gorilla[\s\S]*derived/i);
    expect(c).toContain('IMG_0258.MOV');
  });
});
