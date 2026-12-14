// @ts-ignore
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ISLANDS } from '@ahoy/shared';
import { CANINE_CLIPS, ClipCanineRig } from './canine-rig';
import { islandTerrain } from './tiger-plan';
import { WOLF_COUNTS, WOLF_ISLAND, WOLF_KINDS, WOLF_LESSER_COUNTS, WOLF_STATS, lesserWolfCount, wolfCount, wolfPack, wolfSlots } from './wolf-plan';
import { WOLF_LESSER_CLIP_SPEC, WOLF_SPECS, buildWolfView, type WolfAsset } from './wolves';
import type { Quality } from '../state/store';

const cove = ISLANDS.find(i => i.id === WOLF_ISLAND)!;
const FILE = new URL('../../public/models/animals/wolf-lesser.glb', import.meta.url);
interface Gltf { nodes: { name?: string; mesh?: number; skin?: number }[]; meshes: { name: string; primitives: { attributes: Record<string, number> }[] }[]; animations: { name: string; channels: unknown[] }[]; skins: { joints: number[] }[]; images: { bufferView: number }[]; bufferViews: { byteLength: number }[]; materials: unknown[] }
const glb = (): Gltf => { const b = readFileSync(FILE); return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12))); };

describe('wolf-lesser.glb (the lesser wolf model)', () => {
  it('is a few MB at most, skinned, animated, and carries only the wolf (no ground plane)', () => {
    expect(statSync(FILE).size).toBeLessThan(6_000_000);
    const j = glb();
    expect(j.skins).toHaveLength(1);
    expect(j.skins[0]!.joints.length).toBeGreaterThan(20); expect(j.skins[0]!.joints.length).toBeLessThanOrEqual(255);
    const names = j.meshes.map(m => m.name);
    expect(names.some(n => /plane|ground|floor/i.test(n)), names.join()).toBe(false);
    expect(j.nodes.some(n => /plane|hemi/i.test(n.name ?? ''))).toBe(false);
    for (const n of j.nodes) if (n.mesh !== undefined) expect(n.skin, n.name).toBe(0);
    for (const m of j.meshes) expect(m.primitives[0]!.attributes, m.name).toMatchObject({ POSITION: expect.any(Number), JOINTS_0: expect.any(Number), WEIGHTS_0: expect.any(Number) });
    expect(names.length).toBeGreaterThanOrEqual(5);                     // coat, fur, eyes, claws, teeth
    for (const im of j.images) expect(j.bufferViews[im.bufferView]!.byteLength).toBeLessThan(1_500_000);   // the 6 MB pictures are shrunk or gone
  });
  it('has its own clips for every gait the rig plays (a howl is the one it lacks) and a sit', () => {
    const names = glb().animations.map(a => a.name);
    for (const k of CANINE_CLIPS.filter(c => c !== 'roar')) expect(names, k).toContain(k);
    expect(names).toContain('sit');
    for (const a of glb().animations) expect(a.channels.length, a.name).toBeGreaterThan(20);
  });
});

describe('the pack mixes the lesser wolf in', () => {
  it('keeps 4 / 3 / 2 alpha wolves and adds 2 / 1 / 1 lesser ones, on Turtle Cove only', () => {
    expect(WOLF_COUNTS).toEqual({ high: 4, medium: 3, low: 2 });
    expect(WOLF_LESSER_COUNTS).toEqual({ high: 2, medium: 1, low: 1 });
    for (const q of ['high', 'medium', 'low'] as Quality[]) { expect(wolfCount(cove, q)).toBe(WOLF_COUNTS[q]); expect(lesserWolfCount(cove, q)).toBe(WOLF_LESSER_COUNTS[q]); }
    const other = ISLANDS.find(i => i.id !== WOLF_ISLAND)!;
    expect(lesserWolfCount(other, 'high')).toBe(0);
  });
  it('places the alpha wolves exactly as before, then the lesser ones, all on legal ground and apart', () => {
    const t = islandTerrain(cove), alone = wolfSlots(cove, 4, t), mixed = wolfSlots(cove, 4, t, 2);
    expect(mixed).toHaveLength(6);
    expect(mixed.slice(0, 4).map(s => ({ ...s }))).toEqual(alone);
    expect(mixed.slice(0, 4).every(s => s.kind === 'alpha')).toBe(true);
    expect(mixed.slice(4).every(s => s.kind === 'lesser')).toBe(true);
    expect(mixed[0]!.kind).toBe('alpha');                                // the leader is the big wolf
    for (const s of mixed) expect(t.stepOk(s.x, s.z), `wolf ${s.index}`).toBe(true);
    for (let i = 0; i < mixed.length; i++) for (let j = i + 1; j < mixed.length; j++) expect(Math.hypot(mixed[i]!.x - mixed[j]!.x, mixed[i]!.z - mixed[j]!.z)).toBeGreaterThan(2);
    expect(wolfSlots(cove, 4, t, 2)).toEqual(mixed);
  });
  it('the whole mixed pack keeps to legal ground and never does more than move (no attack state)', () => {
    const t = islandTerrain(cove), pack = wolfPack(cove, wolfSlots(cove, 4, t, 2), t);
    let off = 0;
    const states = new Set<string>();
    for (let s = 0; s < 600; s += 0.1) { pack.step(0.1, s > 300 ? { x: pack.brains[5]!.x + 3, z: pack.brains[5]!.z } : null); for (const b of pack.brains) { if (!t.stepOk(b.x, b.z)) off++; states.add(b.state); } }
    expect(off).toBe(0);
    for (const s of states) expect(['walk', 'rest', 'run', 'play', 'follow', 'idle', 'flee']).toContain(s);
  });
  it('the lesser wolf is the weaker: about 0.5 to 0.6 of the alpha in hit points and damage (unused preview data)', () => {
    expect(WOLF_KINDS).toEqual(['alpha', 'lesser']);
    const a = WOLF_STATS.alpha, l = WOLF_STATS.lesser;
    expect(l.hp / a.hp).toBeGreaterThan(0.45); expect(l.hp / a.hp).toBeLessThan(0.65);
    expect(l.damage / a.damage).toBeGreaterThan(0.45); expect(l.damage / a.damage).toBeLessThan(0.65);
    expect(l.chaseSpeed).toBeLessThan(a.chaseSpeed); expect(l.biteRange).toBeLessThanOrEqual(a.biteRange); expect(l.aggroRange).toBeLessThan(a.aggroRange);
    expect(l.biteCooldown).toBeGreaterThan(a.biteCooldown);
  });
});

function fakeModel(names: string[]): WolfAsset {
  const scene = new THREE.Group();
  const bone = new THREE.Bone(); bone.name = 'b';
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)).setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(12).fill(0), 4)).setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)), new THREE.MeshStandardMaterial());
  mesh.add(bone); mesh.bind(new THREE.Skeleton([bone])); scene.add(mesh);
  return { scene, clips: names.map(n => new THREE.AnimationClip(n, 1, [new THREE.NumberKeyframeTrack('b.position[x]', [0, 1], [0, 1])])) };
}
describe('the lesser wolf in the scene', () => {
  const lesserClips = ['idle', 'walk', 'trot', 'gallop', 'creep', 'sit'];
  it('its rig picks its own clips by speed (no howl clip: it just stands) and sits when asked', () => {
    const m = fakeModel(lesserClips), rig = new ClipCanineRig(m.scene, m.clips, WOLF_LESSER_CLIP_SPEC);
    expect(rig.missing).toEqual(['roar']);
    const at = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, howl: false };
    rig.apply(at, 0.1); expect(rig.clip).toBe('idle');
    rig.apply({ ...at, speed: 0.6 }, 0.1); expect(rig.clip).toBe('walk');
    rig.apply({ ...at, speed: 1.8 }, 0.1); expect(rig.clip).toBe('trot');
    rig.apply({ ...at, speed: 4 }, 0.1); expect(rig.clip).toBe('gallop');
    rig.apply({ ...at, howl: true }, 0.1); expect(rig.clip).toBe('idle');
    rig.apply({ ...at, act: 'sit' }, 0.1); expect(rig.clip).toBe('sit');
    expect(WOLF_SPECS.lesser).toBe(WOLF_LESSER_CLIP_SPEC);
  });
  it('a view builds 4 + 2 wolves on high (alpha-only when no lesser model is given), the lesser ones with their own model', async () => {
    const alpha = fakeModel([...CANINE_CLIPS]), lesser = fakeModel(lesserClips);
    const v = buildWolfView(cove, 'high', Promise.resolve(alpha), Promise.resolve(lesser))!;
    await v.ready;
    expect(v.roamers).toHaveLength(6);
    expect(v.roamers.map(r => r.rig.missing.length)).toEqual([0, 0, 0, 0, 1, 1]);   // the lesser rigs lack only the howl
    v.dispose();
    const only = buildWolfView(cove, 'low', Promise.resolve(alpha))!;
    await only.ready;
    expect(only.roamers).toHaveLength(2);
    only.dispose();
  });
});
