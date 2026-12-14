// NOTE: the live chimpanzees/gorillas are now server enemies drawn by primate-figure.ts (this file's PrimateRig body). The autonomous
// island add-on below is switched off (AUTONOMOUS_PRIMATES) so there are no doubles; what follows describes that old client-only troop.
// Chimpanzees and gorillas on Saltwick (`saltborn_cay`): a purely visual island add-on (island-extras.ts). They roam in two small groups,
// rest, forage, run in short bursts when startled or at play, and look at the player; they NEVER attack, chase, damage or collide with
// the player and are not fauna as far as spotting, quests or the server go (same rules as the roaming tigers). See primate-plan.ts.
//
// Model: public/models/animals/chimpanzee.glb, ONE static mesh with no skeleton (see primate-rig.ts: it is rigged procedurally at
// runtime) and one texture. The gorilla is that same mesh re-proportioned (no gorilla model file exists in the repo). If a
// `public/models/animals/gorilla.glb` ever appears whose skinned mesh has the same 22 bone names (primate-rig.ts BONE_NAMES) and an
// axis-aligned T-pose rest like the chimpanzee's, it is preferred for the gorillas: an existence probe (HEAD, falling back to GET)
// then a load; any failure falls back to the re-proportioned chimpanzee and never throws.
// The files are fetched lazily: only once the camera comes within LOAD_RANGE of the island's rim, once per page, without blocking
// rendering. A failed load is logged once and no primates appear.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { groundY, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { BONE, BONE_COUNT, BONE_NAMES, buildPrimateMesh, gorillaColors, scaleSkeleton, skeletonFromHeads, type BoneDef, type PrimateMesh, type SkeletonDef, type SourceMesh, type Species, type V3 } from './primate-rig';
import { PrimateAnimator } from './primate-anim';
import type { PoseName } from './primate-gait';
import { LOAD_RANGE, PRIMATE_LOD, PrimateBrain, PrimateGroup, GROUPS, groupCount, isPrimateIsland, primateSlots, type PrimateSlot } from './primate-plan';
import { islandTerrain, seedOf, rng, type Point } from './tiger-plan';
import { publishSolid, removeSolid, separateAnimal } from './animal-solids';

export const CHIMP_URL = '/models/animals/chimpanzee.glb';
export const GORILLA_URL = '/models/animals/gorilla.glb';

// ───────── Loading (once per page) ─────────

export interface PrimateAsset {
  /** The chimpanzee's static mesh as plain arrays (Node tests build it from the file; the browser from GLTFLoader). */
  source: SourceMesh;
  /** The base-colour texture (null in tests). */
  map: THREE.Texture | null;
  /** A real rigged gorilla (same bone names), when `public/models/animals/gorilla.glb` exists and is valid. */
  gorilla?: THREE.Object3D | null;
}
export type PrimateLoader = () => Promise<PrimateAsset | null>;

let cached: Promise<PrimateAsset | null> | null = null;
let warned = false;
let loaded: PrimateAsset | null = null;
const builds = new Map<string, SpeciesBuild>();

const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

async function fetchGlb(url: string): Promise<{ scene: THREE.Group }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  // Vite answers unknown paths with index.html (HTTP 200), so the magic number is checked first.
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  return new GLTFLoader().parseAsync(buf, '');
}
/** True when a gorilla.glb exists: HEAD first (a HTML answer does not count), then a ranged GET when HEAD is refused. Never throws. */
export async function probeGorillaGlb(url = GORILLA_URL, f: typeof fetch = fetch): Promise<boolean> {
  try {
    let r = await f(url, { method: 'HEAD' });
    if (!r.ok && (r.status === 405 || r.status === 501)) r = await f(url, { headers: { Range: 'bytes=0-3' } });
    if (!r.ok) return false;
    const ct = r.headers.get('content-type') ?? '';
    return !/text\/html/i.test(ct);
  } catch { return false; }
}
/** A real gorilla is usable when its skinned mesh carries all 22 bones (by name) in an axis-aligned T-pose. */
export function validGorilla(scene: THREE.Object3D): boolean {
  let ok = false;
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh || ok) return;
    const names = new Set(m.skeleton.bones.map(b => b.name));
    if (!BONE_NAMES.every(n => names.has(n))) return;
    const q = new THREE.Quaternion();
    ok = m.skeleton.bones.every(b => { b.getWorldQuaternion(q); return Math.abs(q.w) > 0.995; });
  });
  return ok;
}

export const defaultPrimateLoader: PrimateLoader = async () => {
  if (!canFetch()) return null;
  const gltf = await fetchGlb(CHIMP_URL);
  let mesh: THREE.Mesh | null = null;
  gltf.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !mesh) mesh = m; });
  if (!mesh) throw new Error('no chimpanzee mesh');
  const m = mesh as THREE.Mesh, g = m.geometry;
  const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), uv = g.getAttribute('uv'), idx = g.getIndex();
  if (!pos || !nor || !uv || !idx) throw new Error('chimpanzee mesh lacks normals, uvs or an index');
  // The node has no transform in the file; bake any it might have so the rig's measurements hold.
  m.updateMatrixWorld(true);
  const p = new Float32Array(pos.array as ArrayLike<number>);
  const src: SourceMesh = { positions: p, normals: nor.array as ArrayLike<number>, uvs: uv.array as ArrayLike<number>, index: idx.array as ArrayLike<number> };
  const asset: PrimateAsset = { source: src, map: mat.map ?? null, gorilla: null };
  g.dispose();
  try {
    if (await probeGorillaGlb()) { const gl = await fetchGlb(GORILLA_URL); if (validGorilla(gl.scene)) asset.gorilla = gl.scene; }
  } catch { /* the re-proportioned chimpanzee is used */ }
  return asset;
};

/** Load the primates once per page. Never rejects: a failure is logged once and resolves null. */
export function loadPrimateAsset(loader: PrimateLoader = defaultPrimateLoader): Promise<PrimateAsset | null> {
  if (!cached) {
    cached = loader().then(a => { loaded = a; return a; }).catch(err => {
      if (!warned) { warned = true; console.warn(`[primates] ${CHIMP_URL} failed to load; no chimpanzees or gorillas will roam.`, err); }
      return null;
    });
  }
  return cached;
}

function disposeMaterial(mat: THREE.Material): void {
  for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
  mat.dispose();
}
/** Forget the loaded asset and free its shared geometry and texture (tests; a page never needs this). */
export function resetPrimateAsset(): void {
  const a = loaded;
  loaded = null; cached = null; warned = false;
  for (const b of builds.values()) { for (const g of b.geometries.values()) g.dispose(); b.base.dispose(); }
  builds.clear();
  a?.map?.dispose();
}

// ───────── The rigged species (computed once per page) ─────────

interface SpeciesBuild {
  species: Species;
  mesh: PrimateMesh;
  base: THREE.BufferGeometry;
  /** Geometry per colour variant ('plain' | 'silverback'): the same attributes plus its own vertex colours. */
  geometries: Map<string, THREE.BufferGeometry>;
  inverses: THREE.Matrix4[];
  map: THREE.Texture | null;
  skeletons: Map<number, SkeletonDef>;
  fromGlb: boolean;
}
export function speciesBuild(asset: PrimateAsset, species: Species): SpeciesBuild {
  let b = builds.get(species);
  if (b) return b;
  const real = species === 'gorilla' && asset.gorilla ? meshFromGlb(asset.gorilla) : null;
  const mesh = real ?? buildPrimateMesh(asset.source, species);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(mesh.skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(mesh.skinWeight, 4));
  g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 2.5);
  const inverses = mesh.skeleton.bones.map(bd => new THREE.Matrix4().makeTranslation(-bd.head[0], -bd.head[1], -bd.head[2]));
  b = { species, mesh, base: g, geometries: new Map(), inverses, map: real?.map ?? asset.map, skeletons: new Map(), fromGlb: !!real };
  builds.set(species, b);
  return b;
}
/**
 * A real gorilla.glb as a PrimateMesh: its skinned mesh, with the skin indices remapped to the rig's bone order (by bone name) and the
 * skeleton read from the bones' rest world positions. Colours stay the model's own (the saddle/skin masks are empty). Not exercised
 * by a real file yet (none exists): the tests use a stand-in built from the chimpanzee rig with the bones shuffled.
 */
export function meshFromGlb(scene: THREE.Object3D): (PrimateMesh & { map: THREE.Texture | null }) | null {
  let sm: THREE.SkinnedMesh | null = null;
  scene.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh && !sm) sm = m; });
  if (!sm) return null;
  const mesh = sm as THREE.SkinnedMesh;
  scene.updateMatrixWorld(true);
  const g = mesh.geometry, pos = g.getAttribute('position'), nor = g.getAttribute('normal'), uv = g.getAttribute('uv'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight'), idx = g.getIndex();
  if (!pos || !nor || !uv || !si || !sw || !idx) return null;
  const remap = new Map<number, number>(), heads: V3[] = [];
  mesh.skeleton.bones.forEach((bone, i) => {
    const k = BONE_NAMES.indexOf(bone.name);
    if (k < 0) return;
    remap.set(i, k);
    const v = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
    heads[k] = [v.x, v.y, v.z];
  });
  if (heads.length !== BONE_COUNT || heads.some(h => !h)) return null;
  const n = pos.count, p = new Float32Array(n * 3), skinIndex = new Uint16Array(n * 4), skinWeight = new Float32Array(n * 4);
  const v = new THREE.Vector3(), mw = mesh.matrixWorld;
  let mn: V3 = [Infinity, Infinity, Infinity], mx: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mw);
    p[i * 3] = v.x; p[i * 3 + 1] = v.y; p[i * 3 + 2] = v.z;
    for (let a = 0; a < 3; a++) { const c = p[i * 3 + a]!; if (c < mn[a]!) mn[a] = c; if (c > mx[a]!) mx[a] = c; }
    for (let k = 0; k < 4; k++) { skinIndex[i * 4 + k] = remap.get(si.getComponent(i, k)) ?? 0; skinWeight[i * 4 + k] = sw.getComponent(i, k); }
  }
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
  return {
    positions: p, normals: Float32Array.from(nor.array as ArrayLike<number>), uvs: Float32Array.from(uv.array as ArrayLike<number>), index: Uint32Array.from(idx.array as ArrayLike<number>),
    skinIndex, skinWeight, skeleton: skeletonFromHeads(heads, 'gorilla', { min: mn, max: mx }), saddle: new Float32Array(n), skin: new Float32Array(n), map: mat.map ?? null,
  };
}
function variantGeometry(b: SpeciesBuild, silverback: boolean): THREE.BufferGeometry {
  if (b.species !== 'gorilla' || b.fromGlb) return b.base;
  const key = silverback ? 'silverback' : 'plain';
  let g = b.geometries.get(key);
  if (!g) {
    g = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.setAttribute(n, b.base.getAttribute(n));
    g.setIndex(b.base.getIndex());
    g.setAttribute('color', new THREE.BufferAttribute(gorillaColors(b.mesh, silverback), 3));
    g.boundingSphere = b.base.boundingSphere!.clone();
    b.geometries.set(key, g);
  }
  return g;
}
function skeletonOf(b: SpeciesBuild, scale: number): SkeletonDef {
  const k = Math.round(scale * 1000);
  let s = b.skeletons.get(k);
  if (!s) b.skeletons.set(k, s = Math.abs(scale - 1) < 1e-3 ? b.mesh.skeleton : scaleSkeleton(b.mesh.skeleton, scale));
  return s;
}

// ───────── One animal ─────────

export interface RigOptions { species: Species; seed: number; scale?: number; silverback?: boolean; shadows?: boolean }

/** A chimpanzee or gorilla body: a skinned mesh on the procedural skeleton, driven by a PrimateAnimator. */
export class PrimateRig {
  readonly root = new THREE.Group();
  readonly mesh: THREE.SkinnedMesh;
  readonly bones: THREE.Bone[] = [];
  readonly animator: PrimateAnimator;
  readonly species: Species;
  readonly scale: number;
  /** True when the model comes from a real gorilla.glb. */
  readonly fromGlb: boolean;
  readonly material: THREE.MeshStandardMaterial;
  private skeleton: THREE.Skeleton;
  private disposed = false;

  constructor(asset: PrimateAsset, o: RigOptions) {
    this.species = o.species; this.scale = o.scale ?? 1;
    const b = speciesBuild(asset, o.species), def = skeletonOf(b, this.scale);
    this.fromGlb = b.fromGlb;
    this.animator = new PrimateAnimator(def, o.seed);
    for (let i = 0; i < BONE_COUNT; i++) {
      const bone = new THREE.Bone(); bone.name = BONE_NAMES[i]!;
      const bd = b.mesh.skeleton.bones[i]!;
      bone.position.set(bd.local[0], bd.local[1], bd.local[2]);
      this.bones.push(bone);
    }
    for (let i = 1; i < BONE_COUNT; i++) this.bones[b.mesh.skeleton.bones[i]!.parent]!.add(this.bones[i]!);
    const geo = variantGeometry(b, !!o.silverback);
    const tint = 0.92 + rng(o.seed ^ 0x9e3779b9)() * 0.16;
    this.material = new THREE.MeshStandardMaterial({ map: b.map, roughness: 0.88, metalness: 0, vertexColors: o.species === 'gorilla' && !b.fromGlb, side: THREE.DoubleSide });
    // Brightened: the chimpanzee's brown texture read as near black in the island light, so its tint is lifted 40 %, and a real gorilla.glb 25 %.
    this.material.color.setScalar(o.species === 'gorilla' ? (b.fromGlb ? 1.25 : 1) : b.fromGlb ? 1.25 : tint * 1.4);
    this.mesh = new THREE.SkinnedMesh(geo, this.material);
    this.mesh.name = o.species;
    this.mesh.frustumCulled = false; this.mesh.castShadow = !!o.shadows; this.mesh.receiveShadow = true;
    this.mesh.add(this.bones[0]!);
    this.skeleton = new THREE.Skeleton(this.bones, b.inverses);
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.bones[0]!.scale.setScalar(this.scale);
    this.root.add(this.mesh);
    this.root.rotation.order = 'YXZ';
    this.apply();
  }

  private apply(): void {
    const a = this.animator;
    this.bones[0]!.position.copy(a.rootPos);
    for (let i = 0; i < BONE_COUNT; i++) this.bones[i]!.quaternion.copy(a.quats[i]!);
  }
  /** Advance the animation for a body at world (x, z) heading `yaw`; places nothing (the owner places `root`). */
  update(dt: number, inp: Parameters<PrimateAnimator['update']>[1]): void {
    this.animator.update(dt, inp);
    this.apply();
  }
  /** The world position of a bone's joint (for the preview overlay and tests); the root group must be in the scene graph. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.skeleton.dispose();
    this.material.dispose();   // the shared geometry and texture stay with the cached asset
    this.root.removeFromParent();
  }
}

// ───────── The island add-on ─────────

interface Roamer { key: string; brain: PrimateBrain; rig: PrimateRig; slot: PrimateSlot; frame: number; pending: number; since: number }

export interface PrimateView extends IslandExtra {
  /** The animals in order (chimpanzees first, then gorillas). */
  readonly roamers: readonly { readonly brain: PrimateBrain; readonly rig: PrimateRig; readonly slot: PrimateSlot }[];
  readonly groups: readonly PrimateGroup[];
  readonly ready: Promise<void>;
  readonly loading: boolean;
  /** Start loading now (otherwise it starts when the camera first comes within LOAD_RANGE of the island). Idempotent. */
  load(): Promise<void>;
}

/**
 * The server now simulates the chimpanzees, gorillas and silverbacks (combat enemies drawn by primate-figure.ts), so the island add-on no
 * longer mounts its own client-only troops (they would be doubles). The autonomous troop stays available for the preview and the tests
 * with `autonomous = true`.
 */
export const AUTONOMOUS_PRIMATES = false;
/** The autonomous (client-only) primates of one island; null unless `autonomous` (the default is AUTONOMOUS_PRIMATES = false). `asset` is injectable (tests, preview). */
export function buildPrimateView(def: IslandDef, quality: Quality, asset?: Promise<PrimateAsset | null>, autonomous: boolean = AUTONOMOUS_PRIMATES): PrimateView | null {
  if (!autonomous || !isPrimateIsland(def)) return null;
  const group = new THREE.Group();
  group.name = 'primates';
  const roamers: Roamer[] = [];
  const groups: PrimateGroup[] = [];
  let disposed = false, started: Promise<void> | null = null;
  const lod = PRIMATE_LOD[quality], shadows = quality === 'high';
  const terrain = islandTerrain(def);

  const load = (): Promise<void> => started ??= (asset ?? loadPrimateAsset()).then(a => {
    if (disposed || !a) return;
    const slots = primateSlots(def, quality, terrain);
    for (const g of GROUPS) {
      const mine = slots.filter(s => s.group === g.id);
      if (!mine.length) continue;
      const brains: PrimateBrain[] = [];
      for (const s of mine) {
        const seed = seedOf(`${def.id}:${g.id}:${s.index}`);
        const brain = new PrimateBrain(terrain, s.species, s.x, s.z, seed, s.silverback);
        const rig = new PrimateRig(a, { species: s.species, seed, scale: s.scale, silverback: s.silverback, shadows });
        group.add(rig.root);
        const r: Roamer = { key: `primate:${def.id}:${g.id}:${s.index}`, brain, rig, slot: s, frame: s.index, pending: 0, since: 0 };
        place(def, r);
        roamers.push(r); brains.push(brain);
      }
      groups.push(new PrimateGroup(g.species, brains));
    }
  }).catch(() => { /* loadPrimateAsset never rejects; a failure while spawning just leaves fewer animals */ });
  if (asset) void load();

  return {
    name: 'primates',
    group,
    roamers,
    groups,
    get ready() { return load(); },
    get loading() { return started !== null; },
    load,
    update(c: IslandExtraCtx) {
      if (!started && Math.hypot(c.cam.x - def.x, c.cam.z - def.z) < def.radius + LOAD_RANGE) void load();
      const dt = Math.min(0.1, Math.max(0, c.dt));
      const player: Point = { x: c.focus.x, z: c.focus.z };
      for (const r of roamers) {
        const { rig, brain } = r;
        const d = Math.hypot(c.cam.x - brain.x, c.cam.z - brain.z);
        if (d > lod.hide) { rig.root.visible = false; removeSolid(r.key); continue; }
        rig.root.visible = true;
        brain.step(dt, player);
        // Solid: out of the player and the other animals, onto ground it may stand on.
        const rad = bodyRadius(r.slot), q = separateAnimal(r.key, brain.x, brain.z, rad, (x, z) => brain.terrain.stepOk(x, z));
        brain.x = q.x; brain.z = q.z;
        publishSolid(r.key, brain.x, brain.z, rad);
        place(def, r);
        // Skeleton: every frame near the camera, every 4th frame (with the time they covered) a little further out, frozen beyond.
        r.since += dt;
        const near = d <= lod.animate, mid = !near && d <= lod.animate * 2;
        if (near || mid) {
          r.pending += dt;
          if (near || ++r.frame % 4 === 0) {
            if (r.since > 0.5 + r.pending) rig.animator.reset();   // it was frozen for a while: snap instead of easing from a stale pose
            rig.update(r.pending, input(brain, rig));
            r.pending = 0; r.since = 0;
          }
        }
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

/** Footprint radius (m) of an animal's body: a chimpanzee about 0.4 m, a gorilla 0.55 m, a silverback 0.7 m, times its scale. */
export const bodyRadius = (s: Pick<PrimateSlot, 'species' | 'scale' | 'silverback'>): number => (s.species === 'gorilla' ? 0.6 : 0.42) * s.scale + (s.silverback ? 0.08 : 0);
const ground = (x: number, z: number): number => groundY(x, z);
function input(b: PrimateBrain, rig: PrimateRig): Parameters<PrimateAnimator['update']>[1] {
  return { x: b.x, z: b.z, yaw: b.yaw, speed: b.speed, turn: b.turn, pose: b.state === 'rest' ? (b.pose as PoseName) : 'stand', look: b.lookAt, ground };
}
/** Put an animal where its brain is (the animator works in the animal's own frame; the terrain height is inside the pose). */
function place(def: IslandDef, r: Roamer): void {
  r.rig.root.position.set(r.brain.x - def.x, 0, r.brain.z - def.z);
  r.rig.root.rotation.set(0, r.brain.yaw, 0);
}

export type { BoneDef, V3 };
export { BONE };
