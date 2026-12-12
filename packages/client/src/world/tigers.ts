// Roaming tigers: a purely visual island add-on (island-extras.ts) for every island except the haunted one. They walk, run and
// rest on dry ground (tiger-plan.ts) and DO NOTHING else: no attack, no chase, no damage, no collision with the player, and they
// are not animals as far as spotting, quests or the server are concerned.
//
// Model: public/models/animals/tiger.glb, "Running Tiger" by Amil (francescolima74), CC-BY-4.0 (see CREDITS.md). One skinned
// mesh, one material, one 'Run' clip. Walk, run and rest all come from that clip: the clip's time scale follows the ground speed
// (timeScaleForSpeed), and a second, paused action holds the standing pose (the frame where all four paws are lowest) which is
// blended in as the speed drops to zero. The file is loaded once per page; each tiger gets its own skeleton (SkeletonUtils.clone)
// and its own material instance (a slight tint) over the shared geometry and texture. If the file is missing or broken, the
// error is logged once and no tigers appear.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { groundY, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import {
  IDLE_TIME, TIGER_LOD, TIGER_MODEL, TigerBrain, moveWeight, plannedTigers, rng, seedOf, tigerCount, tigerHome, timeScaleForSpeed,
} from './tiger-plan';

export const TIGER_URL = '/models/animals/tiger.glb';

// ───────── Loading (once per page) ─────────

export interface TigerAsset {
  /** The parsed scene (never added to a scene itself: tigers are clones). */
  scene: THREE.Object3D;
  /** The 'Run' clip. */
  clip: THREE.AnimationClip;
}
export type TigerLoader = () => Promise<TigerAsset | null>;

let cached: Promise<TigerAsset | null> | null = null;
let warned = false;
let loadedAsset: TigerAsset | null = null;

const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

/** Fetch and parse the GLB. Vite answers unknown paths with index.html (HTTP 200), so the magic number is checked first. */
export const defaultTigerLoader: TigerLoader = async () => {
  if (!canFetch()) return null;
  const res = await fetch(TIGER_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  const gltf = await new GLTFLoader().parseAsync(buf, '');
  const clip = gltf.animations.find(a => a.name === 'Run') ?? gltf.animations[0];
  if (!clip) throw new Error('no animation clip');
  gltf.scene.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;   // the bounding sphere is the bind pose's; the gallop reaches well outside it
    const mat = m.material as THREE.MeshStandardMaterial;
    if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
    mat.metalness = 0;
    // The export marks the fur BLEND (sorted, no depth write): draw it opaque.
    mat.transparent = false; mat.depthWrite = true; mat.alphaTest = 0;
  });
  return { scene: gltf.scene, clip };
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
/** Forget the loaded asset and free its shared geometry, texture and material (tests; a page never needs this). */
export function resetTigerAsset(): void {
  const a = loadedAsset;
  loadedAsset = null; cached = null; warned = false;
  a?.scene.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) { (mat as THREE.MeshStandardMaterial).map?.dispose(); mat.dispose(); }
  });
}

// ───────── One tiger: skeleton, mixer, blend ─────────

/** A tiger body that can play at any ground speed. Used by the islands' roaming tigers and by the ?tigers=1 preview. */
export class TigerRig {
  readonly root = new THREE.Group();
  /** The cloned model (scaled, offset so the pivot is the paws' centre). */
  readonly model: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private run: THREE.AnimationAction;
  private idle: THREE.AnimationAction;
  private materials: THREE.Material[] = [];
  private skinned: THREE.SkinnedMesh[] = [];
  private breath = 0;
  speed = 0;

  constructor(asset: TigerAsset, seed: number, shadows: boolean) {
    this.model = cloneSkinned(asset.scene);
    this.model.scale.setScalar(TIGER_MODEL.SCALE);
    this.model.position.set(0, -TIGER_MODEL.SOLE_Y * TIGER_MODEL.SCALE, -TIGER_MODEL.PIVOT_Z * TIGER_MODEL.SCALE);
    this.root.rotation.order = 'YXZ';
    this.root.add(this.model);
    // A slight lighter/darker tint per tiger over the shared texture.
    const tint = 0.9 + rng(seed)() * 0.2;
    this.model.traverse(o => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.castShadow = shadows; m.receiveShadow = true; m.frustumCulled = false;
      const own = (m.material as THREE.MeshStandardMaterial).clone();   // shares the texture; only the colour multiplier differs
      own.color.multiplyScalar(tint);
      m.material = own; this.materials.push(own);
      if (m.isSkinnedMesh) this.skinned.push(m);
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    this.run = this.mixer.clipAction(asset.clip);
    this.idle = this.mixer.clipAction(asset.clip.clone());
    this.run.play();
    this.idle.play();
    this.idle.time = IDLE_TIME; this.idle.timeScale = 0;
    this.run.time = rng(seed ^ 0x9e3779b9)() * asset.clip.duration;   // not all in step
    this.setSpeed(0);
    this.mixer.update(0);
  }

  /** Set the ground speed (m/s): the clip's time scale and the standing-pose blend. */
  setSpeed(speed: number): void {
    this.speed = speed;
    const w = moveWeight(speed);
    this.run.timeScale = timeScaleForSpeed(speed);
    this.run.setEffectiveWeight(Math.max(1e-4, w));
    this.idle.setEffectiveWeight(Math.max(1e-4, 1 - w));
  }

  /** Advance the skeleton and the breathing pulse. */
  animate(dt: number): void {
    this.mixer.update(dt);
    this.breath += dt;
    const rest = 1 - moveWeight(this.speed);
    this.root.scale.set(1, 1 + rest * 0.012 * Math.sin(this.breath * 1.9), 1);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    for (const s of this.skinned) s.skeleton.dispose();
    for (const m of this.materials) m.dispose();   // the shared geometry and texture stay with the cached asset
    this.materials.length = 0; this.skinned.length = 0;
    this.root.removeFromParent();
  }
}

// ───────── The island add-on ─────────

interface Roamer { brain: TigerBrain; rig: TigerRig; pitch: number; bank: number; frame: number; pending: number }

export interface TigerView extends IslandExtra {
  readonly roamers: readonly { readonly brain: TigerBrain; readonly rig: TigerRig }[];
  /** Resolves once the asset has loaded (or failed) and the tigers, if any, are placed. */
  readonly ready: Promise<void>;
}

/** The tigers of one island; null for the haunted island (Whisper Steps). `asset` is injectable for tests. */
export function buildTigerView(def: IslandDef, quality: Quality, asset?: Promise<TigerAsset | null>): TigerView | null {
  if (plannedTigers(def) === 0) return null;
  const group = new THREE.Group();
  group.name = 'tigers';
  const roamers: Roamer[] = [];
  let disposed = false;
  const count = tigerCount(def, quality), lod = TIGER_LOD[quality], shadows = quality === 'high';
  const planned = plannedTigers(def);

  const ready = (asset ?? loadTigerAsset()).then(a => {
    if (disposed || !a) return;
    for (let i = 0; i < planned && roamers.length < count; i++) {
      const home = tigerHome(def, i, planned);
      if (!home) continue;
      const seed = seedOf(`${def.id}:tiger:${i}`);
      const rig = new TigerRig(a, seed, shadows);
      const brain = new TigerBrain(def, home.x, home.z, seed);
      group.add(rig.root);
      const r: Roamer = { brain, rig, pitch: 0, bank: 0, frame: i, pending: 0 };
      place(def, r, 0);
      roamers.push(r);
    }
  }).catch(() => { /* loadTigerAsset never rejects; a failure while spawning just leaves fewer tigers */ });

  return {
    name: 'tigers',
    group,
    roamers,
    ready,
    update(c: IslandExtraCtx) {
      const dt = Math.min(0.1, Math.max(0, c.dt));
      for (const r of roamers) {
        const { rig, brain } = r;
        const d = Math.hypot(c.cam.x - brain.x, c.cam.z - brain.z);
        if (d > lod.hide) { rig.root.visible = false; continue; }
        rig.root.visible = true;
        brain.step(dt);
        place(def, r, dt);
        rig.setSpeed(brain.speed);
        // Skeleton: every frame near the camera, a quarter of the frames (with the time they covered) a little further out, frozen beyond.
        if (d <= lod.animate) { rig.animate(dt + r.pending); r.pending = 0; }
        else if (d <= lod.animate * 2) { r.pending += dt; if (++r.frame % 4 === 0) { rig.animate(r.pending); r.pending = 0; } }
      }
    },
    dispose() {
      disposed = true;
      for (const r of roamers) r.rig.dispose();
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
