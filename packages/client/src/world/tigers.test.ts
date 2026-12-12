// The client's tsconfig carries no Node types; these tests only read two files from the repo.
// @ts-ignore
import { readFileSync, existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, HAUNTED_ISLAND } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { buildIslandExtras } from './island-extras';
import { TIGER_MODEL, plannedTigers, tigerCount, TIGER_LOD } from './tiger-plan';
import { TigerRig, buildTigerView, loadTigerAsset, resetTigerAsset, type TigerAsset } from './tigers';

const GLB = new URL('../../public/models/animals/tiger.glb', import.meta.url);
const CREDITS = new URL('../../../../CREDITS.md', import.meta.url);

function glbJson(): any {
  const b = readFileSync(GLB) as { toString(enc: string, a: number, b: number): string; readUInt32LE(o: number): number };
  expect(b.toString('latin1', 0, 4)).toBe('glTF');
  const len = b.readUInt32LE(12);
  expect(b.toString('latin1', 16, 20)).toBe('JSON');
  return JSON.parse(b.toString('utf8', 20, 20 + len));
}

/** A stand-in for the parsed model: one box and the clip's duration, enough to exercise the layer without WebGL. */
function fakeAsset(): TigerAsset {
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#c08a2a' })));
  return { scene, clip: new THREE.AnimationClip('Run', TIGER_MODEL.CLIP_DURATION, []) };
}
const ctx = (x: number, z: number, dt = 1 / 30) => ({ t: 0, dt, focus: new THREE.Vector3(x, 0, z), cam: new THREE.Vector3(x, 5, z), daylight: 1, rain: 0, wind: 0, close: true });

afterEach(() => { resetTigerAsset(); vi.restoreAllMocks(); });

describe('the tiger model file', () => {
  it('is in public/models/animals and has one mesh, one skin and the Run clip', () => {
    expect(existsSync(GLB)).toBe(true);
    const j = glbJson();
    expect(j.meshes).toHaveLength(1);
    expect(j.skins).toHaveLength(1);
    expect(j.animations).toHaveLength(1);
    expect(j.animations[0].name).toBe('Run');
    expect(j.materials).toHaveLength(1);
    expect(j.asset.extras.license).toMatch(/CC-BY-4\.0/);
  });
  it('is credited with title, author, source and license', () => {
    const c = readFileSync(CREDITS, 'utf8');
    for (const s of ['Running Tiger', 'Amil', 'francescolima74', 'CC-BY-4.0', 'sketchfab.com/3d-models/running-tiger-fc2c7fd74dd04e39935803b884c77258']) expect(c).toContain(s);
  });
});

describe('registration', () => {
  it('every island but Whisper Steps gets a tiger layer; the haunted island none', () => {
    for (const d of ISLANDS) {
      const ex = buildIslandExtras(d, 'low');
      const t = ex.find(e => e.name === 'tigers');
      if (d.id === HAUNTED_ISLAND) expect(t, d.id).toBeUndefined(); else expect(t, d.id).toBeDefined();
      for (const e of ex) e.dispose();
    }
  });
});

describe('loading', () => {
  it('a failing loader logs once, resolves null and never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = () => Promise.reject(new Error('boom'));
    expect(await loadTigerAsset(bad)).toBeNull();
    expect(await loadTigerAsset(bad)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it('Node (no fetch / document) quietly yields no tigers', async () => {
    const d = ISLANDS.find(i => i.id === 'lone_palm')!;
    const v = buildTigerView(d, 'high')!;
    await v.ready;
    expect(v.roamers).toHaveLength(0);
    v.update!(ctx(d.x, d.z));
    v.dispose();
  });
  it('a null asset spawns nothing', async () => {
    const d = ISLANDS.find(i => i.id === 'lone_palm')!;
    const v = buildTigerView(d, 'high', Promise.resolve(null))!;
    await v.ready;
    expect(v.roamers).toHaveLength(0);
    v.dispose(); v.dispose();
  });
});

describe('the layer', () => {
  it.each(['low', 'medium', 'high'] as Quality[])('%s: spawns the planned count, keeps them on the ground, hides far ones, disposes cleanly', async (q) => {
    const asset = fakeAsset();
    for (const d of ISLANDS.filter(i => i.id !== HAUNTED_ISLAND)) {
      const v = buildTigerView(d, q, Promise.resolve(asset))!;
      await v.ready;
      expect(v.roamers.length, d.id).toBeLessThanOrEqual(tigerCount(d, q));
      expect(v.roamers.length, d.id).toBeGreaterThanOrEqual(Math.min(2, tigerCount(d, q)) - 0);
      expect(v.roamers.length).toBeLessThanOrEqual(plannedTigers(d));
      for (let k = 0; k < 60; k++) v.update!(ctx(d.x, d.z));
      for (const r of v.roamers) {
        expect(r.rig.root.visible).toBe(true);
        expect(Number.isFinite(r.rig.root.position.y)).toBe(true);
        expect(r.rig.root.position.y).toBeGreaterThan(0.4);
        expect(r.rig.root.parent).toBe(v.group);
      }
      // A camera far away hides them and freezes their brains.
      const before = v.roamers.map(r => [r.brain.x, r.brain.z]);
      v.update!(ctx(d.x + TIGER_LOD[q].hide * 5, d.z));
      v.roamers.forEach((r, i) => { expect(r.rig.root.visible).toBe(false); expect([r.brain.x, r.brain.z]).toEqual(before[i]); });
      v.dispose();
      expect(v.group.parent).toBeNull();
      expect(v.roamers).toHaveLength(0);
    }
  });
  it('low shows at most 2 tigers per island', async () => {
    const d = ISLANDS.find(i => i.id === 'saltborn_cay')!;
    const v = buildTigerView(d, 'low', Promise.resolve(fakeAsset()))!;
    await v.ready;
    expect(v.roamers.length).toBeLessThanOrEqual(2);
    v.dispose();
  });
  it('a rig blends the standing pose in at rest and cleans up its own materials only', () => {
    const asset = fakeAsset();
    const shared = (asset.scene.children[0] as THREE.Mesh).material as THREE.Material;
    const disposeShared = vi.spyOn(shared, 'dispose');
    const rig = new TigerRig(asset, 1, false);
    rig.setSpeed(0); rig.animate(0.1);
    expect(rig.root.scale.y).toBeCloseTo(1, 1);
    rig.setSpeed(7); rig.animate(0.1);
    expect(rig.root.scale.y).toBe(1);
    rig.dispose(); rig.dispose();
    expect(disposeShared).not.toHaveBeenCalled();
  });
});
