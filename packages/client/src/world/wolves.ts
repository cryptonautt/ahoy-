// The wolf pack of Turtle Cove (`crescent_bay`) in the scene: wolf.glb (a static scan skinned to a 40-bone skeleton, carrying the tiger's
// five clips retargeted onto it: scripts/build-wolf.mjs), played by ClipCanineRig exactly like a tiger: idle, walk, trot, gallop picked from the
// ground speed and timed so the paws do not slide, the roar clip as a howl. Purely visual (see wolf-plan.ts): no attack, not fauna to the
// server. Solid on the client: you cannot walk through a wolf and it keeps out of you and the other animals (animal-solids.ts).
// The file is fetched lazily, once per page, when the camera comes within LOAD_RANGE of the island; a failed load is logged once and no
// wolves appear.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { groundY, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { ClipCanineRig, WOLF_CLIP_SPEC } from './canine-rig';
import { LOAD_RANGE, WOLF_LOD, WOLF_RADIUS, isHowling, isWolfIsland, wolfCount, wolfPack, wolfSlots, type WolfSlot } from './wolf-plan';
import type { PrimateBrain, PrimateGroup } from './primate-plan';
import { islandTerrain, rng, seedOf } from './tiger-plan';
import { publishSolid, removeSolid, separateAnimal } from './animal-solids';

export const WOLF_URL = '/models/animals/wolf.glb';
export interface WolfAsset { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
export type WolfLoader = () => Promise<WolfAsset | null>;
let cached: Promise<WolfAsset | null> | null = null;
let warned = false;
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

export const defaultWolfLoader: WolfLoader = async () => {
  if (!canFetch()) return null;
  const res = await fetch(WOLF_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  const g = await new GLTFLoader().parseAsync(buf, '');
  g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });
  return { scene: g.scene, clips: g.animations };
};
/** Load the wolf once per page. Never rejects. */
export function loadWolfAsset(loader: WolfLoader = defaultWolfLoader): Promise<WolfAsset | null> {
  cached ??= loader().catch(err => { if (!warned) { warned = true; console.warn(`[wolves] ${WOLF_URL} failed to load; no wolves will appear.`, err); } return null; });
  return cached;
}
/** Forget the loaded asset (tests). */
export function resetWolfAsset(): void { cached = null; warned = false; }

interface Roamer { key: string; brain: PrimateBrain; rig: ClipCanineRig; slot: WolfSlot; pitch: number; roll: number; frame: number; pending: number }
export interface WolfView extends IslandExtra {
  readonly roamers: readonly { readonly brain: PrimateBrain; readonly rig: ClipCanineRig }[];
  readonly groups: readonly PrimateGroup[];
  readonly ready: Promise<void>;
  readonly loading: boolean;
  load(): Promise<void>;
}

export function buildWolfView(def: IslandDef, quality: Quality, asset?: Promise<WolfAsset | null>): WolfView | null {
  if (!isWolfIsland(def)) return null;
  const group = new THREE.Group(); group.name = 'wolves';
  const roamers: Roamer[] = [], groups: PrimateGroup[] = [];
  let disposed = false, started: Promise<void> | null = null;
  const lod = WOLF_LOD[quality], shadows = quality === 'high', terrain = islandTerrain(def);

  const load = (): Promise<void> => started ??= (asset ?? loadWolfAsset()).then(a => {
    if (disposed || !a) return;
    const slots = wolfSlots(def, wolfCount(def, quality), terrain);
    if (!slots.length) return;
    const pack = wolfPack(def, slots, terrain);
    slots.forEach((s, i) => {
      const seed = seedOf(`${def.id}:wolf:${s.index}`);
      const rig = new ClipCanineRig(a.scene, a.clips, WOLF_CLIP_SPEC, shadows, seed, 0.9 + rng(seed)() * 0.2);
      rig.root.scale.setScalar(s.scale);
      group.add(rig.root);
      const r: Roamer = { key: `wolf:${def.id}:${s.index}`, brain: pack.brains[i]!, rig, slot: s, pitch: 0, roll: 0, frame: s.index, pending: 0 };
      place(def, r, 0);
      roamers.push(r);
    });
    groups.push(pack);
  }).catch(() => { /* loadWolfAsset never rejects; a failure while spawning just leaves fewer wolves */ });
  if (asset) void load();

  return {
    name: 'wolves', group, roamers, groups,
    get ready() { return load(); },
    get loading() { return started !== null; },
    load,
    update(c: IslandExtraCtx) {
      if (!started && Math.hypot(c.cam.x - def.x, c.cam.z - def.z) < def.radius + LOAD_RANGE) void load();
      const dt = Math.min(0.1, Math.max(0, c.dt));
      const player = { x: c.focus.x, z: c.focus.z };
      for (const g of groups) {
        // pack step (also keeps the wolves out of each other), then each wolf is made solid
        const vis = g.brains.filter((_, i) => Math.hypot(c.cam.x - g.brains[i]!.x, c.cam.z - g.brains[i]!.z) <= lod.hide);
        if (vis.length) g.step(dt, player);
      }
      for (const r of roamers) {
        const { rig, brain } = r;
        const d = Math.hypot(c.cam.x - brain.x, c.cam.z - brain.z);
        if (d > lod.hide) { rig.root.visible = false; removeSolid(r.key); continue; }
        rig.root.visible = true;
        const rad = WOLF_RADIUS * r.slot.scale, q = separateAnimal(r.key, brain.x, brain.z, rad, (x, z) => brain.terrain.stepOk(x, z));
        brain.x = q.x; brain.z = q.z;
        publishSolid(r.key, brain.x, brain.z, rad);
        place(def, r, dt);
        r.pending += dt;
        if (d <= lod.animate || ++r.frame % 4 === 0) { rig.apply({ x: brain.x - def.x, y: groundY(brain.x, brain.z), z: brain.z - def.z, yaw: brain.yaw, pitch: r.pitch, roll: r.roll, speed: brain.speed, howl: isHowling(brain) }, r.pending); r.pending = 0; }
      }
    },
    dispose() {
      disposed = true;
      for (const r of roamers) { r.rig.dispose(); removeSolid(r.key); }
      roamers.length = 0; groups.length = 0;
      group.removeFromParent();
    },
  };
}

/** The body's slope: pitch along its heading (nose up +), roll across, eased. The rig is given island-local x and z (the group is a child of the island's own group). */
function place(_def: IslandDef, r: Roamer, dt: number): void {
  const b = r.brain, sx = Math.sin(b.yaw), sz = Math.cos(b.yaw), half = 0.55, side = 0.25;
  const yF = groundY(b.x + sx * half, b.z + sz * half), yB = groundY(b.x - sx * half, b.z - sz * half);
  const yL = groundY(b.x + sz * side, b.z - sx * side), yR = groundY(b.x - sz * side, b.z + sx * side);
  const k = dt === 0 ? 1 : Math.min(1, dt * 8);
  r.pitch += (Math.atan2(yF - yB, half * 2) - r.pitch) * k;
  r.roll += (Math.atan2(yL - yR, side * 2) * 0.5 - r.roll) * k;
}
