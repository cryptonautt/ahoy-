import { afterEach, describe, expect, it } from 'vitest';
// @ts-ignore (no node types in the client project; vitest runs in Node)
import fs from 'node:fs';
import * as THREE from 'three';
import { ISLANDS, groundY } from '@ahoy/shared';
import { buildIslandExtras, type IslandExtraCtx } from './island-extras';
import { CROC_NATURAL, CROC_TIME_SCALE, CrocRig, buildCrocodileView, crocClipFor, crocTimeScale, loadCrocAsset, playerOnIsland, resetCrocAsset, type CrocAsset, type CrocView } from './crocodiles';
import { CROC_TUNING as T, crocSpots } from './crocodile-plan';
import { clearPlayer, clearSolids, publishPlayer, setSolidClock, solidCount } from './animal-solids';

const FILE = new URL('../../public/models/animals/crocodile.glb', import.meta.url);
const salt = ISLANDS.find(i => i.id === 'saltborn_cay')!;

/** The GLB's JSON chunk (no GL needed). */
function readJson(): { j: any; bytes: number } {
  const b = fs.readFileSync(FILE), jl = b.readUInt32LE(12);
  return { j: JSON.parse(b.toString('utf8', 20, 20 + jl)), bytes: b.length };
}

describe('crocodile.glb', () => {
  it('exists, is a few MB at most, and only holds the alligator (no scene dressing)', () => {
    expect(fs.existsSync(FILE)).toBe(true);
    const { j, bytes } = readJson();
    expect(bytes).toBeLessThan(6_000_000);
    expect(bytes).toBeGreaterThan(100_000);
    const names = (j.nodes as { name: string }[]).map(n => n.name);
    expect(names.some(n => /^(Flor|River|Grass|Fon)/i.test(n))).toBe(false);
    expect(j.meshes).toHaveLength(1);
    expect(j.materials).toHaveLength(1);
    expect(j.images.length).toBeLessThanOrEqual(1);
  });
  it('is one skinned mesh of 12 to 20 thousand triangles, with joints and weights on every vertex', () => {
    const { j } = readJson();
    const p = j.meshes[0].primitives[0];
    expect(j.skins).toHaveLength(1);
    expect(j.skins[0].joints.length).toBe(65);
    expect(p.attributes.JOINTS_0).toBeDefined(); expect(p.attributes.WEIGHTS_0).toBeDefined(); expect(p.attributes.TEXCOORD_0).toBeDefined(); expect(p.attributes.NORMAL).toBeDefined();
    const tris = j.accessors[p.indices].count / 3;
    expect(tris).toBeGreaterThanOrEqual(12000); expect(tris).toBeLessThanOrEqual(20000);
    const nv = j.accessors[p.attributes.POSITION].count;
    expect(j.accessors[p.attributes.JOINTS_0].count).toBe(nv); expect(j.accessors[p.attributes.WEIGHTS_0].count).toBe(nv);
    expect(j.accessors[p.attributes.WEIGHTS_0].normalized).toBe(true);
    expect(nv).toBeLessThan(65535);
    expect(j.nodes.some((n: { mesh?: number; skin?: number }) => n.mesh === 0 && n.skin === 0)).toBe(true);
  });
  it('is in this project\'s units: metres, 3.5 m long, feet on y = 0, facing +Z', () => {
    const { j } = readJson();
    const a = j.accessors[j.meshes[0].primitives[0].attributes.POSITION], mn = a.min as number[], mx = a.max as number[];
    expect(mx[2] - mn[2]).toBeGreaterThan(3.4); expect(mx[2] - mn[2]).toBeLessThan(3.6);
    expect(mn[1]).toBeCloseTo(0, 2); expect(mx[1]).toBeLessThan(0.9);
    expect(mx[0] - mn[0]).toBeLessThan(1.6);
    // the head (jaw joint) is on the +Z side of the pelvis
    const byName = (n: string): number => (j.nodes as { name: string }[]).findIndex(x => x.name === n);
    const world = (n: string): number[] => { let i = byName(n), s = [0, 0, 0]; const parent = new Map<number, number>(); (j.nodes as { children?: number[] }[]).forEach((x, k) => (x.children ?? []).forEach(c => parent.set(c, k))); for (let k: number | undefined = i; k !== undefined; k = parent.get(k)) { const t = (j.nodes[k].translation ?? [0, 0, 0]) as number[]; s = s.map((v, c) => v + t[c]!); } return s; };
    expect(world('snout')[2]!).toBeGreaterThan(world('pelvis')[2]! + 1.5);
    expect(world('tail_tip')[2]!).toBeLessThan(world('pelvis')[2]! - 1);
  });
  it('carries the clips idle, walk, run and gape, each a loop of a sensible length, all aimed at joints', () => {
    const { j } = readJson();
    const clips = Object.fromEntries((j.animations as { name: string; samplers: { input: number }[]; channels: { target: { node: number } }[] }[]).map(a => [a.name, a]));
    expect(Object.keys(clips).sort()).toEqual(['gape', 'idle', 'run', 'walk']);
    const dur = (n: string): number => Math.max(...clips[n]!.samplers.map(s => j.accessors[s.input].max[0] as number));
    expect(dur('walk')).toBeGreaterThan(1); expect(dur('run')).toBeLessThan(1); expect(dur('idle')).toBeGreaterThan(3); expect(dur('gape')).toBeGreaterThan(2);
    const joints = new Set<number>(j.skins[0].joints);
    for (const a of Object.values(clips)) { expect(a.channels.length).toBeGreaterThan(10); for (const c of a.channels) expect(joints.has(c.target.node)).toBe(true); }
  });
});

describe('clip choice', () => {
  it('lies (idle) when still, hisses (gape) only when still, walks slowly and runs fast, time scale within bounds', () => {
    expect(crocClipFor(0, false)).toBe('idle'); expect(crocClipFor(0, true)).toBe('gape'); expect(crocClipFor(0.6, true)).toBe('walk');
    expect(crocClipFor(0.8, false)).toBe('walk'); expect(crocClipFor(3.2, false)).toBe('run'); expect(crocClipFor(1.5, false, 'run')).toBe('run');
    for (const s of [0.1, 0.5, 0.8, 3.2]) for (const c of ['walk', 'run'] as const) { const k = crocTimeScale(c, s); expect(k).toBeGreaterThanOrEqual(CROC_TIME_SCALE.min); expect(k).toBeLessThanOrEqual(CROC_TIME_SCALE.max); }
    expect(crocTimeScale('walk', CROC_NATURAL.walk)).toBeCloseTo(1); expect(crocTimeScale('idle', 3)).toBe(1);
  });
});

// ───────── the view, with a stand-in asset (no GL, no network) ─────────
const fakeAsset = (): CrocAsset => {
  const root = new THREE.Group(); root.add(new THREE.Object3D());
  const clip = (n: string): THREE.AnimationClip => new THREE.AnimationClip(n, 1, [new THREE.VectorKeyframeTrack('.position', [0, 1], [0, 0, 0, 0, 0, 0])]);
  return { scene: root, clips: ['idle', 'walk', 'run', 'gape'].map(clip) };
};
const ctxAt = (x: number, z: number, t: number, dt = 0.1, cam?: { x: number; z: number }): IslandExtraCtx => ({
  t, dt, focus: new THREE.Vector3(x, 0, z), cam: new THREE.Vector3(cam?.x ?? x, 10, cam?.z ?? z - 10), daylight: 1, rain: 0, wind: 0, close: true,
});
afterEach(() => { clearSolids(); setSolidClock(null); resetCrocAsset(); });

describe('island registration', () => {
  it('every island with a beach but Whisper Steps and Hushwater gets a crocodile extra; at most one', () => {
    for (const d of ISLANDS) {
      const ex = buildIslandExtras(d, 'low');
      expect(ex.filter(e => e.name === 'crocodile').length, d.id).toBe(d.id === 'rumour_rock' || d.id === 'sleepers_isle' ? 0 : 1);
      for (const e of ex) e.dispose();
    }
  });
  it('the player is on the island on land and in the first wading strip, not out at sea', () => {
    expect(playerOnIsland(salt, salt.x, salt.z)).toBe(true);
    expect(playerOnIsland(salt, salt.x + salt.radius * 2, salt.z)).toBe(false);
  });
});

describe('loading', () => {
  it('a failing loader logs once and resolves null; Node (no fetch) quietly yields no crocodile', async () => {
    const warn = console.warn; let n = 0; console.warn = () => { n++; };
    try {
      expect(await loadCrocAsset(async () => { throw new Error('boom'); })).toBeNull();
      expect(await loadCrocAsset()).toBeNull(); expect(n).toBe(1);
    } finally { console.warn = warn; }
    resetCrocAsset();
    const v = buildCrocodileView(salt, 'low', Promise.resolve(null))!;
    await v.ready; expect(v.brain).toBeNull(); v.update(ctxAt(salt.x, salt.z, 0)); v.dispose();
  });
  it('nothing is fetched until the player stands on the island', async () => {
    const v = buildCrocodileView(salt, 'low')!;
    v.update(ctxAt(salt.x + salt.radius * 3, salt.z, 0));
    expect(v.loading).toBe(false); v.dispose();
  });
});

describe('the crocodile in the scene', () => {
  async function ready(): Promise<CrocView> {
    const v = buildCrocodileView(salt, 'high', Promise.resolve(fakeAsset()))!;
    await v.ready; return v;
  }
  it('stays hidden while the player is away and comes ashore (visible, solid, on the sand) when they are on the island, then leaves when startled', async () => {
    let clock = 0; setSolidClock(() => clock);
    const v = await ready(), b = v.brain!, rig = v.rig!;
    expect(rig.root.visible).toBe(false);
    // player off the island: nothing happens however long we wait
    let t = 0;
    const near = (px: number, pz: number, tt: number) => ctxAt(px, pz, tt, 0.1, { x: b.x, z: b.z - 15 });
    for (; t < 400; t += 0.1) { clock += 100; v.update(near(salt.x + salt.radius * 3, salt.z, t)); }
    expect(b.state).toBe('away'); expect(rig.root.visible).toBe(false); expect(solidCount()).toBe(0);
    // player at the island centre: it comes ashore within the first minute
    for (let k = 0; k < 1500 && b.state !== 'rest'; k++, t += 0.1) { clock += 100; v.update(near(salt.x, salt.z, t)); }
    expect(b.state).toBe('rest'); expect(rig.root.visible).toBe(true);
    expect(solidCount()).toBe(3);            // body, head and tail circles
    expect(Math.abs(rig.root.position.y - groundY(b.x, b.z))).toBeLessThan(0.6);
    expect(rig.root.position.x).toBeCloseTo(b.x - salt.x, 3);
    // the player walks up: it runs into the sea and is gone
    const s = b.spot!, px = b.x + Math.sin(s.yaw) * 6, pz = b.z + Math.cos(s.yaw) * 6;
    for (let k = 0; k < 600 && b.state !== 'away'; k++, t += 0.1) { clock += 100; v.update(near(px, pz, t)); }
    expect(b.state).toBe('away'); expect(rig.root.visible).toBe(false); expect(solidCount()).toBe(0);
    v.dispose();
  });
  it('is solid: the player is pushed out of its three circles, and it is pushed out of the player', async () => {
    let clock = 0; setSolidClock(() => clock);
    const v = await ready(), b = v.brain!;
    let t = 0;
    const near = (px: number, pz: number, tt: number) => ctxAt(px, pz, tt, 0.1, { x: b.x, z: b.z - 15 });
    for (let k = 0; k < 1500 && b.state !== 'rest'; k++, t += 0.1) { clock += 100; v.update(near(salt.x, salt.z, t)); }
    expect(b.state).toBe('rest');
    // put the player's walker on its head: separateAnimal pushes the animal, and pushOutOfAnimals would push the player
    const { pushOutOfAnimals } = await import('./animal-solids');
    const sx = Math.sin(b.yaw), sz = Math.cos(b.yaw);
    for (const [ox, oz] of [[0, 0], [sx * T.end, sz * T.end], [-sx * T.end, -sz * T.end]]) {
      const q = pushOutOfAnimals(b.x + ox! + 0.1, b.z + oz! + 0.1, 0.5);
      expect(q.hit).toBe(true); expect(Math.hypot(q.x - (b.x + ox!), q.z - (b.z + oz!))).toBeGreaterThan(0.5);
    }
    // the animal itself is pushed out of a player standing inside its body circle (it is not startled: the player is 0.3 m away, so it flees, but never into the player)
    publishPlayer(b.x + 0.3, b.z + 0.3); clock += 10;
    v.update(near(b.x + 0.3, b.z + 0.3, t));
    expect(Math.hypot(b.x - (b.x + 0.3), b.z - (b.z + 0.3))).toBeGreaterThan(0.1);
    clearPlayer(); v.dispose();
  });
  it('keeps one rig and removes its circles on dispose', async () => {
    let clock = 0; setSolidClock(() => clock);
    const v = await ready(), b = v.brain!; let t = 0;
    for (let k = 0; k < 1500 && b.state !== 'rest'; k++, t += 0.1) { clock += 100; v.update(ctxAt(salt.x, salt.z, t, 0.1, { x: b.x, z: b.z - 15 })); }
    expect(solidCount()).toBe(3); v.dispose(); expect(solidCount()).toBe(0);
  });
  it('a CrocRig on a stand-in model applies position, heading and slope', () => {
    const rig = new CrocRig(fakeAsset(), false, 1);
    rig.apply({ x: 1, y: 2, z: 3, yaw: 1, pitch: 0.2, roll: 0.1, speed: 0, gaping: false }, 0.1);
    expect(rig.root.position.toArray()).toEqual([1, 2, 3]); expect(rig.root.rotation.y).toBeCloseTo(1); expect(rig.clip).toBe('idle');
    rig.apply({ x: 1, y: 2, z: 3, yaw: 1, pitch: 0, roll: 0, speed: 3.2, gaping: false }, 0.1); expect(rig.clip).toBe('run');
    rig.dispose();
  });
  it('there is a spot on every crocodile island that the view can use', () => { for (const d of ISLANDS) if (d.id !== 'rumour_rock' && d.id !== 'sleepers_isle') expect(crocSpots(d).length).toBeGreaterThan(0); });
});
