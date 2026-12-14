// Roaming tigers: a purely visual island add-on (island-extras.ts) for every island except the haunted one. They walk around on
// dry ground, rest, and RUN ONLY when chasing prey, chasing an enemy, or fleeing wounded (tiger-plan.ts). They do NOTHING else:
// no attack, no damage, no collision with the player, and they are not animals as far as spotting, quests or the server are
// concerned. Behaviour inputs are the hooks on TigerView (setPrey, engage, setHealth, debug), documented below.
//
// Model: public/models/animals/siberian_tiger.glb (base: body, eyes, tongue, whiskers, skeleton, the five clips 01_Idle,
// 02_Walk, 03_Trot, 04_Gallop, 05_Roar; about 3.6 MB) and siberian_tiger_fur.glb (the fur cards alone, thinned to 25%, about
// 6 MB, fetched only on 'high' quality). Both are produced from the original Sketchfab export by scripts/optimize-tiger.mjs.
// The files are fetched lazily: only once the camera comes within LOAD_RANGE of an island with tigers (never at game start),
// once per page, without blocking rendering. Each tiger gets its own skeleton (SkeletonUtils.clone) and its own body material
// (a slight tint) over the shared geometry and textures. A failed load is logged once and no tigers (or no fur) appear.
import * as THREE from 'three';
import { publishSolid, removeSolid, separateAnimal } from './animal-solids';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { groundY, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import {
  CROSS_FADE, LOAD_RANGE, TIGER_CLIP_NAMES, TIGER_LOD, TIGER_MODEL, TigerBrain, clipForSpeed, defaultPrey, furVisible, plannedTigers, rng, seedOf,
  tigerCount, tigerHome, timeScaleFor, type EnemyProvider, type Gait, type PreyProvider, type TigerClip, type TigerDebug,
} from './tiger-plan';

export const TIGER_URL = '/models/animals/siberian_tiger.glb';
export const TIGER_FUR_URL = '/models/animals/siberian_tiger_fur.glb';

// ───────── Loading (once per page) ─────────

export interface TigerAsset {
  /** The parsed scene (never added to a scene itself: tigers are clones). */
  scene: THREE.Object3D;
  /** The five clips by role. */
  clips: Record<TigerClip, THREE.AnimationClip>;
}
/** The shared fur-card geometry and material (one of each for all tigers). */
export interface FurAsset { geometry: THREE.BufferGeometry; material: THREE.Material }
export type TigerLoader = () => Promise<TigerAsset | null>;
export type FurLoader = () => Promise<FurAsset | null>;

let cached: Promise<TigerAsset | null> | null = null;
let cachedFur: Promise<FurAsset | null> | null = null;
let warned = false, warnedFur = false;
let loadedAsset: TigerAsset | null = null;
let loadedFur: FurAsset | null = null;

const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

/** Fetch a GLB and parse it. Vite answers unknown paths with index.html (HTTP 200), so the magic number is checked first. */
async function fetchGltf(url: string): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  return new GLTFLoader().parseAsync(buf, '');
}

export const defaultTigerLoader: TigerLoader = async () => {
  if (!canFetch()) return null;
  const gltf = await fetchGltf(TIGER_URL);
  const clips = {} as Record<TigerClip, THREE.AnimationClip>;
  for (const k of Object.keys(TIGER_CLIP_NAMES) as TigerClip[]) {
    const c = gltf.animations.find(a => a.name === TIGER_CLIP_NAMES[k]);
    if (!c) throw new Error(`missing clip ${TIGER_CLIP_NAMES[k]}`);
    clips[k] = c;
  }
  gltf.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });   // the bind-pose bounds are too small for a gallop
  return { scene: gltf.scene, clips };
};

export const defaultFurLoader: FurLoader = async () => {
  if (!canFetch()) return null;
  const gltf = await fetchGltf(TIGER_FUR_URL);
  let mesh: THREE.Mesh | null = null;
  gltf.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !mesh) mesh = m; });
  if (!mesh) throw new Error('no fur mesh');
  const m = mesh as THREE.Mesh, mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
  // The export marks the cards BLEND (sorted, no depth write, a pass per tiger): cut them out instead, softened by MSAA.
  mat.transparent = false; mat.depthWrite = true; mat.alphaTest = 0.4; mat.alphaToCoverage = true; mat.side = THREE.DoubleSide;
  return { geometry: m.geometry, material: mat };
};

/** Load the tiger once per page. Never rejects: a failure is logged once and resolves null. */
export function loadTigerAsset(loader: TigerLoader = defaultTigerLoader): Promise<TigerAsset | null> {
  if (!cached) {
    cached = loader().then(a => { loadedAsset = a; return a; }).catch(err => {
      if (!warned) { warned = true; console.warn(`[tigers] ${TIGER_URL} failed to load; no tigers will roam.`, err); }
      return null;
    });
  }
  return cached;
}
/** Load the fur cards once per page (high quality only). Never rejects. */
export function loadFurAsset(loader: FurLoader = defaultFurLoader): Promise<FurAsset | null> {
  if (!cachedFur) {
    cachedFur = loader().then(a => { loadedFur = a; return a; }).catch(err => {
      if (!warnedFur) { warnedFur = true; console.warn(`[tigers] ${TIGER_FUR_URL} failed to load; tigers go without fur cards.`, err); }
      return null;
    });
  }
  return cachedFur;
}

function disposeMaterial(mat: THREE.Material): void {
  for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
  mat.dispose();
}
/** Forget the loaded assets and free their shared geometry, textures and materials (tests; a page never needs this). */
export function resetTigerAsset(): void {
  const a = loadedAsset, f = loadedFur;
  loadedAsset = null; cached = null; warned = false; loadedFur = null; cachedFur = null; warnedFur = false;
  a?.scene.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) disposeMaterial(mat);
  });
  if (f) { f.geometry.dispose(); disposeMaterial(f.material); }
}

// ───────── One tiger: skeleton, mixer, clips ─────────

const LOOPING: TigerClip[] = ['idle', 'walk', 'trot', 'gallop'];

/** A tiger body that plays the right clip for any ground speed. Used by the islands' roaming tigers and by the ?tigers=1 preview. */
export class TigerRig {
  readonly root = new THREE.Group();
  /** The cloned model. */
  readonly model: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private actions = {} as Record<TigerClip, THREE.AnimationAction>;
  private materials: THREE.Material[] = [];
  private skinned: THREE.SkinnedMesh[] = [];
  private body: THREE.SkinnedMesh | null = null;
  private tongue: THREE.Object3D | null = null;
  private fur: THREE.SkinnedMesh | null = null;
  private limpPhase = 0;
  private crouch = 0;
  private limp = false;
  /** The clip now playing, and the last locomotion gait (for the switch hysteresis). */
  clip: TigerClip = 'idle';
  private gait: Gait = 'idle';
  speed = 0;

  constructor(asset: TigerAsset, seed: number, shadows: boolean) {
    this.model = cloneSkinned(asset.scene);
    this.model.scale.setScalar(TIGER_MODEL.SCALE);
    this.root.rotation.order = 'YXZ';
    this.root.add(this.model);
    // A slight lighter/darker tint per tiger over the shared textures (body only; eyes, tongue and whiskers are shared).
    const tint = 0.9 + rng(seed)() * 0.2;
    this.model.traverse(o => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.frustumCulled = false;
      if (m.name === 'tiger') {
        m.castShadow = shadows; m.receiveShadow = true;
        const own = (m.material as THREE.MeshStandardMaterial).clone();
        own.color.multiplyScalar(tint);
        m.material = own; this.materials.push(own);
        if (m.isSkinnedMesh) this.body = m;
      } else if (m.name === 'tiger_tongue') this.tongue = m;
      if (m.isSkinnedMesh) this.skinned.push(m);
    });
    if (this.tongue) this.tongue.visible = false;
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const k of Object.keys(TIGER_CLIP_NAMES) as TigerClip[]) {
      const a = this.mixer.clipAction(asset.clips[k]);
      a.setEffectiveWeight(0);
      if (k === 'roar') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions[k] = a;
    }
    const idle = this.actions.idle;
    idle.play(); idle.setEffectiveWeight(1);
    idle.time = rng(seed ^ 0x9e3779b9)() * asset.clips.idle.duration;   // not all in step
    this.mixer.update(0);
  }

  /** Cross-fade to a clip (0.25 s); a locomotion clip starts at the phase the previous one was at, so the legs do not jump. */
  private switchTo(next: TigerClip): void {
    const from = this.actions[this.clip], to = this.actions[next];
    const phase = LOOPING.includes(this.clip) && LOOPING.includes(next) && from.getClip().duration > 0 ? (from.time % from.getClip().duration) / from.getClip().duration : 0;
    to.reset(); to.setEffectiveWeight(1); to.fadeIn(CROSS_FADE); to.play();
    if (next !== 'roar' && next !== 'idle' && this.clip !== 'roar' && this.clip !== 'idle') to.time = phase * to.getClip().duration;
    from.fadeOut(CROSS_FADE);
    this.clip = next;
    if (next === 'walk' || next === 'trot' || next === 'gallop' || next === 'idle') this.gait = next;
    if (this.tongue && next === 'roar') this.tongue.visible = true;
  }

  /** Set what the tiger is doing: ground speed (m/s) picks and times the locomotion clip, `roaring` plays the roar once. */
  setMotion(speed: number, roaring = false, crouch = 0, limp = false): void {
    this.speed = speed; this.crouch = crouch; this.limp = limp;
    const want: TigerClip = roaring ? 'roar' : clipForSpeed(speed, this.gait);
    if (want !== this.clip) this.switchTo(want);
    if (this.clip !== 'roar' && this.clip !== 'idle') this.actions[this.clip].timeScale = timeScaleFor(this.clip as Gait, speed);
    else this.actions[this.clip].timeScale = 1;
  }

  /** The tongue shows only while the roar is the clip being played (not during the fade back out of it). */
  get tongueVisible(): boolean { return this.tongue?.visible ?? false; }
  get furAttached(): boolean { return this.fur !== null; }
  get furVisible(): boolean { return this.fur?.visible ?? false; }

  /** Give this tiger the shared fur cards (bound to its own skeleton); hidden until setFurVisible(true). */
  attachFur(asset: FurAsset): void {
    if (this.fur || !this.body || !this.body.parent) return;
    const body = this.body, fur = new THREE.SkinnedMesh(asset.geometry, asset.material);
    fur.name = 'tiger_fur_cards';
    body.matrix.decompose(fur.position, fur.quaternion, fur.scale);
    body.parent!.add(fur);
    fur.bind(body.skeleton, body.bindMatrix);
    fur.frustumCulled = false; fur.castShadow = false; fur.receiveShadow = false; fur.visible = false;
    this.fur = fur;
  }
  setFurVisible(v: boolean): void { if (this.fur) this.fur.visible = v; }

  /** Advance the skeleton; applies the low carriage and the limp. */
  animate(dt: number): void {
    this.mixer.update(dt);
    // The tongue shows while the roar is playing or fading out, never otherwise.
    if (this.tongue) this.tongue.visible = this.clip === 'roar' || this.actions.roar.getEffectiveWeight() > 0.02;
    this.limpPhase += dt * Math.PI * 2 * 0.9 * Math.max(0.5, this.actions[this.clip]?.timeScale ?? 1);
    this.model.position.y = -0.06 * this.crouch;
    this.model.rotation.x = 0.1 * this.crouch;
    this.model.rotation.z = this.limp ? 0.05 * Math.sin(this.limpPhase) : 0;
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.fur?.removeFromParent(); this.fur = null;   // its geometry and material are shared
    for (const s of this.skinned) s.skeleton.dispose();
    for (const m of this.materials) m.dispose();   // the shared geometry and textures stay with the cached asset
    this.materials.length = 0; this.skinned.length = 0;
    this.root.removeFromParent();
  }
}

// ───────── The island add-on ─────────

/** Footprint radius (m) of a tiger's body. */
export const TIGER_RADIUS = 0.8;
interface Roamer { key: string; brain: TigerBrain; rig: TigerRig; pitch: number; bank: number; frame: number; pending: number }

export interface TigerView extends IslandExtra {
  /** The tigers, in order: `tigerId` below is the index into this array. */
  readonly roamers: readonly { readonly brain: TigerBrain; readonly rig: TigerRig }[];
  /** Resolves once the assets have loaded (or failed) and the tigers, if any, are placed. */
  readonly ready: Promise<void>;
  /** True once loading has been started. */
  readonly loading: boolean;
  /** Start loading now (otherwise it starts when the camera first comes within LOAD_RANGE of the island). Idempotent. */
  load(): Promise<void>;
  /**
   * HOOKS (all purely visual; nothing is sent anywhere):
   * setPrey(id, provider)  a function returning the {x, z} (world) of animals the tiger may hunt. null restores the default, the
   *                        island's decorative fauna (shared animalAt, species boar/goat/pig/monkey/iguana). They never flee and
   *                        are never hurt: a chase ends on arrival with a roar, then a rest. () => [] means no prey at all.
   * engage(id, provider)   the enemy (e.g. the player) a tiger fights: a function returning {x, z} or null. Within 25 m it is
   *                        chased at once; with health below 0.3 the tiger flees it instead. null disengages.
   * setHealth(id, f)       health fraction 0..1.
   * debug(id, cmd)         force a behaviour ('stalk-prey' | 'chase-prey' | 'chase-enemy' | 'flee' | 'roar' | 'rest' | 'roam');
   *                        false when it cannot start. Used by the ?tigers=1 preview.
   * id is a roamers index, or 'all' (which also covers tigers that spawn later).
   */
  setPrey(id: number | 'all', provider: PreyProvider | null): void;
  engage(id: number | 'all', enemy: EnemyProvider | null): void;
  setHealth(id: number | 'all', fraction: number): void;
  debug(id: number | 'all', cmd: TigerDebug): boolean;
}

/** The tigers of one island; null for the haunted island (Whisper Steps). `asset` and `fur` are injectable (tests, preview). */
export function buildTigerView(def: IslandDef, quality: Quality, asset?: Promise<TigerAsset | null>, fur?: Promise<FurAsset | null>): TigerView | null {
  if (plannedTigers(def) === 0) return null;
  const group = new THREE.Group();
  group.name = 'tigers';
  const roamers: Roamer[] = [];
  let disposed = false, now = 0, started: Promise<void> | null = null;
  const count = tigerCount(def, quality), lod = TIGER_LOD[quality], shadows = quality === 'high';
  const planned = plannedTigers(def);
  let furAsset: FurAsset | null = null;
  // Hook state kept for tigers that spawn after the call.
  const hooks: { prey?: PreyProvider | null; enemy?: EnemyProvider | null; health?: number } = {};
  const defaultPreyProvider: PreyProvider = () => defaultPrey(def, now);
  const each = (id: number | 'all', f: (r: Roamer) => void): void => { if (id === 'all') roamers.forEach(f); else if (roamers[id]) f(roamers[id]!); };

  const load = (): Promise<void> => started ??= (asset ?? loadTigerAsset()).then(async a => {
    if (disposed || !a) return;
    for (let i = 0; i < planned && roamers.length < count; i++) {
      const home = tigerHome(def, i, planned);
      if (!home) continue;
      const seed = seedOf(`${def.id}:tiger:${i}`);
      const rig = new TigerRig(a, seed, shadows);
      const brain = new TigerBrain(def, home.x, home.z, seed);
      brain.prey = hooks.prey ?? defaultPreyProvider;
      if (hooks.enemy !== undefined) brain.enemy = hooks.enemy;
      if (hooks.health !== undefined) brain.health = hooks.health;
      group.add(rig.root);
      const r: Roamer = { key: `tiger:${def.id}:${i}`, brain, rig, pitch: 0, bank: 0, frame: i, pending: 0 };
      place(def, r, 0);
      roamers.push(r);
    }
    if (quality === 'high' && !disposed) {
      furAsset = await (fur ?? loadFurAsset());
      if (furAsset && !disposed) for (const r of roamers) r.rig.attachFur(furAsset);
    }
  }).catch(() => { /* loadTigerAsset never rejects; a failure while spawning just leaves fewer tigers */ });
  if (asset) void load();

  return {
    name: 'tigers',
    group,
    roamers,
    get ready() { return load(); },
    get loading() { return started !== null; },
    load,
    setPrey(id, provider) { if (id === 'all') hooks.prey = provider; each(id, r => { r.brain.prey = provider ?? defaultPreyProvider; }); },
    engage(id, enemy) { if (id === 'all') hooks.enemy = enemy; each(id, r => { r.brain.enemy = enemy; }); },
    setHealth(id, f) { const v = Math.min(1, Math.max(0, f)); if (id === 'all') hooks.health = v; each(id, r => { r.brain.health = v; }); },
    debug(id, cmd) { let ok = false; each(id, r => { ok = r.brain.debug(cmd) || ok; }); return ok; },
    update(c: IslandExtraCtx) {
      now = c.t;
      if (!started && Math.hypot(c.cam.x - def.x, c.cam.z - def.z) < def.radius + LOAD_RANGE) void load();
      const dt = Math.min(0.1, Math.max(0, c.dt));
      for (const r of roamers) {
        const { rig, brain } = r;
        const d = Math.hypot(c.cam.x - brain.x, c.cam.z - brain.z);
        if (d > lod.hide) { rig.root.visible = false; removeSolid(r.key); continue; }
        rig.root.visible = true;
        brain.step(dt);
        // Solid: out of the player and the other animals, onto ground a tiger may stand on.
        const q = separateAnimal(r.key, brain.x, brain.z, TIGER_RADIUS, (x, z) => brain.terrain.stepOk(x, z));
        brain.x = q.x; brain.z = q.z;
        publishSolid(r.key, brain.x, brain.z, TIGER_RADIUS);
        place(def, r, dt);
        rig.setMotion(brain.speed, brain.roaring, brain.crouch, brain.state === 'flee');
        if (rig.furAttached) rig.setFurVisible(furVisible(quality, d, rig.furVisible));
        // Skeleton: every frame near the camera, a quarter of the frames (with the time they covered) a little further out, frozen beyond.
        if (d <= lod.animate) { rig.animate(dt + r.pending); r.pending = 0; }
        else if (d <= lod.animate * 2) { r.pending += dt; if (++r.frame % 4 === 0) { rig.animate(r.pending); r.pending = 0; } }
      }
    },
    dispose() {
      disposed = true;
      for (const r of roamers) { r.rig.dispose(); removeSolid(r.key); }
      roamers.length = 0;
      group.removeFromParent();
    },
  };
}

/** Put a tiger's body on the ground: height at its pivot, pitch along the slope under chest and rump, a lean into fast turns. */
function place(def: IslandDef, r: Roamer, dt: number): void {
  const b = r.brain, root = r.rig.root, half = 0.9;
  const sx = Math.sin(b.yaw), sz = Math.cos(b.yaw);
  const yF = groundY(b.x + sx * half, b.z + sz * half), yB = groundY(b.x - sx * half, b.z - sz * half);
  const k = dt === 0 ? 1 : Math.min(1, dt * 8);
  r.pitch += (Math.atan2(yF - yB, half * 2) - r.pitch) * k;
  const bankTarget = Math.max(-0.22, Math.min(0.22, -b.turn * Math.min(1, b.speed / 6) * 0.12));
  r.bank += (bankTarget - r.bank) * k;
  root.position.set(b.x - def.x, groundY(b.x, b.z), b.z - def.z);
  root.rotation.set(-r.pitch, b.yaw, r.bank);
}
