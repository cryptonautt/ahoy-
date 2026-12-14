// The shore crocodile in the scene (an island add-on, island-extras.ts): crocodile.glb (an alligator skinned to a 65-joint skeleton with
// four authored clips idle, walk, run, gape: scripts/build-crocodile.mjs, about 1 MB, 16 k triangles, 3.5 m long) that now and then
// comes out of the sea onto a beach of the island, lies there, and runs back into the sea when you come close or look at it
// (crocodile-plan.ts). Purely visual: no attack, not fauna to the server. Solid on the client like the other animals
// (animal-solids.ts): a body circle plus a head and a tail circle, so you cannot walk through it and it keeps out of you.
// One crocodile per island, only while the player is on that island; the file is fetched lazily, once per page, the first time the
// player stands on an island with a crocodile. A failed load is logged once and no crocodile appears.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { groundY, islandRel, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { CROC_TUNING, CrocBrain, crocSpots, isCrocIsland, isWatched, type CrocState } from './crocodile-plan';
import { rng, seedOf } from './tiger-plan';
import { publishSolid, removeSolid, separateAnimal } from './animal-solids';

export const CROC_URL = '/models/animals/crocodile.glb';
export interface CrocAsset { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
export type CrocLoader = () => Promise<CrocAsset | null>;
let cached: Promise<CrocAsset | null> | null = null;
let warned = false;
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

export const defaultCrocLoader: CrocLoader = async () => {
  if (!canFetch()) return null;
  const res = await fetch(CROC_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  const g = await new GLTFLoader().parseAsync(buf, '');
  g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });
  return { scene: g.scene, clips: g.animations };
};
/** Load the crocodile once per page. Never rejects. */
export function loadCrocAsset(loader: CrocLoader = defaultCrocLoader): Promise<CrocAsset | null> {
  cached ??= loader().catch(err => { if (!warned) { warned = true; console.warn(`[crocodiles] ${CROC_URL} failed to load; no crocodiles will appear.`, err); } return null; });
  return cached;
}
/** Forget the loaded asset (tests). */
export function resetCrocAsset(): void { cached = null; warned = false; }

// ───────── The rig ─────────
export type CrocClip = 'idle' | 'walk' | 'run' | 'gape';
/** Ground speeds (m/s) at which the walk and run clips' planted paws do not slide (timeScale 1), measured on the authored clips. */
export const CROC_NATURAL = { walk: 0.4, run: 1.8 } as const;
export const CROC_FADE = 0.3;
export const CROC_TIME_SCALE = { min: 0.5, max: 2.0 } as const;
/** The clip for a motion: gape while hissing, run above 1.6 m/s, walk above 0.05, else idle (lying). */
export function crocClipFor(speed: number, gaping: boolean, current?: CrocClip): CrocClip {
  if (gaping && speed < 0.2) return 'gape';
  if (speed < 0.05) return 'idle';
  const run = 1.6 - (current === 'run' ? 0.25 : 0);
  return speed >= run ? 'run' : 'walk';
}
export function crocTimeScale(clip: CrocClip, speed: number): number {
  if (clip === 'idle' || clip === 'gape') return 1;
  return Math.min(CROC_TIME_SCALE.max, Math.max(CROC_TIME_SCALE.min, speed / CROC_NATURAL[clip]));
}

export class CrocRig {
  readonly root = new THREE.Group();
  readonly body: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<CrocClip, THREE.AnimationAction>();
  clip: CrocClip = 'idle';
  private current: THREE.AnimationAction | null = null;
  constructor(asset: CrocAsset, shadows: boolean, seed: number) {
    this.body = cloneSkinned(asset.scene);
    this.root.add(this.body);
    this.root.rotation.order = 'YXZ';
    this.body.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.frustumCulled = false; m.castShadow = shadows; m.receiveShadow = true; }
    });
    this.mixer = new THREE.AnimationMixer(this.body);
    for (const c of asset.clips) {
      if (c.name === 'idle' || c.name === 'walk' || c.name === 'run' || c.name === 'gape') {
        const a = this.mixer.clipAction(c); a.setLoop(THREE.LoopRepeat, Infinity); this.actions.set(c.name, a);
      }
    }
    this.mixer.update(rng(seed)() * 3);   // start the idle at its own phase
    this.play('idle', 0);
  }
  private play(clip: CrocClip, fade: number): void {
    const next = this.actions.get(clip);
    if (!next) return;
    if (this.current === next) return;
    next.reset().play();
    if (this.current && fade > 0) next.crossFadeFrom(this.current, fade, false); else this.current?.stop();
    this.current = next; this.clip = clip;
  }
  /** Place and pose it. x, y, z are in the parent's space; pitch (nose up +) and roll in rad; `dt` is the time since the last call. */
  apply(m: { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; speed: number; gaping: boolean }, dt: number): void {
    this.root.position.set(m.x, m.y, m.z);
    this.root.rotation.set(-m.pitch, m.yaw, m.roll);
    const want = crocClipFor(m.speed, m.gaping, this.clip);
    this.play(want, CROC_FADE);
    if (this.current) this.current.timeScale = crocTimeScale(this.clip, m.speed);
    this.mixer.update(dt);
  }
  dispose(): void {
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.body);
    this.root.removeFromParent();
    this.body.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) m.skeleton?.dispose(); });
  }
}

// ───────── The view ─────────
export interface CrocView extends IslandExtra {
  update(c: IslandExtraCtx): void;
  readonly brain: CrocBrain | null;
  readonly rig: CrocRig | null;
  readonly ready: Promise<void>;
  readonly loading: boolean;
  load(): Promise<void>;
  /** Tests / debug: bring the crocodile ashore now (only once loaded and while the player is on the island). */
  summon(): void;
}

/** True when the player stands on the island (land or the first strip of water): then and only then a crocodile exists. */
export const playerOnIsland = (def: IslandDef, x: number, z: number): boolean => islandRel(def, x, z) < 1.04;

export function buildCrocodileView(def: IslandDef, quality: Quality, asset?: Promise<CrocAsset | null>): CrocView | null {
  if (!isCrocIsland(def) || !crocSpots(def).length) return null;
  const group = new THREE.Group(); group.name = 'crocodile';
  const key = `croc:${def.id}`, keyHead = `${key}:head`, keyTail = `${key}:tail`;
  let rig: CrocRig | null = null, brain: CrocBrain | null = null, disposed = false, started: Promise<void> | null = null, pending = 0;
  const shadows = quality === 'high';
  const spots = crocSpots(def);

  const load = (): Promise<void> => started ??= (asset ?? loadCrocAsset()).then(a => {
    if (disposed || !a) return;
    rig = new CrocRig(a, shadows, seedOf(`${def.id}:croc-rig`));
    rig.root.visible = false;
    group.add(rig.root);
    brain = new CrocBrain(def, spots);
  }).catch(() => { /* loadCrocAsset never rejects; a failure while building just leaves the island without a crocodile */ });
  if (asset) void load();

  const hideAll = (): void => { if (rig) rig.root.visible = false; removeSolid(key); removeSolid(keyHead); removeSolid(keyTail); };
  /** The body's slope: pitch along its heading (nose up +), roll across, eased. */
  let pitch = 0, roll = 0;
  const slope = (b: CrocBrain, dt: number): void => {
    const sx = Math.sin(b.yaw), sz = Math.cos(b.yaw), half = 1.0, side = 0.4;
    const g = (x: number, z: number): number => Math.max(groundY(x, z), -0.1);
    const k = dt === 0 ? 1 : Math.min(1, dt * 6);
    pitch += (Math.atan2(g(b.x + sx * half, b.z + sz * half) - g(b.x - sx * half, b.z - sz * half), half * 2) - pitch) * k;
    roll += (Math.atan2(g(b.x + sz * side, b.z - sx * side) - g(b.x - sz * side, b.z + sx * side), side * 2) * 0.5 - roll) * k;
  };

  return {
    name: 'crocodile', group,
    get brain() { return brain; }, get rig() { return rig; },
    get ready() { return load(); },
    get loading() { return started !== null; },
    load,
    summon() { if (brain) brain.summon(null); },
    update(c: IslandExtraCtx) {
      const onIsland = playerOnIsland(def, c.focus.x, c.focus.z);
      // fetch the file the first time the player is on the island
      if (!started && onIsland) void load();
      if (!rig || !brain) return;
      const dt = Math.min(0.1, Math.max(0, c.dt));
      const player = onIsland ? { x: c.focus.x, z: c.focus.z } : null;
      // the player has left the island: a crocodile that is out goes back to the sea unseen (only while it is far or hidden), else it walks off
      if (!player && brain.state !== 'away' && Math.hypot(c.cam.x - brain.x, c.cam.z - brain.z) > 60) { brain.state = 'away'; brain.sink = 0; brain.speed = 0; }
      const watched = player ? isWatched({ x: c.cam.x, z: c.cam.z }, player, brain) : false;
      brain.step(dt, player, watched);
      if (!brain.visible) { hideAll(); pitch = roll = 0; return; }
      // solid: out of the player and the other animals, onto ground the crocodile may stand on (sand or water, not a keep-out)
      const T = CROC_TUNING, r = T.bodyRadius;
      const q = separateAnimal(key, brain.x, brain.z, r, (x, z) => groundY(x, z) > -3);
      brain.x = q.x; brain.z = q.z;
      const sx = Math.sin(brain.yaw), sz = Math.cos(brain.yaw), underwater = brain.sink > 0.6;
      if (underwater) { removeSolid(key); removeSolid(keyHead); removeSolid(keyTail); }
      else {
        publishSolid(key, brain.x, brain.z, r);
        publishSolid(keyHead, brain.x + sx * T.end, brain.z + sz * T.end, T.endRadius);
        publishSolid(keyTail, brain.x - sx * T.end, brain.z - sz * T.end, T.endRadius);
      }
      slope(brain, dt);
      rig.root.visible = true;
      pending += dt;
      const d = Math.hypot(c.cam.x - brain.x, c.cam.z - brain.z);
      if (d <= 200) {
        rig.apply({ x: brain.x - def.x, y: brain.bodyY(), z: brain.z - def.z, yaw: brain.yaw, pitch: brain.sink > 0.2 ? 0 : pitch, roll: brain.sink > 0.2 ? 0 : roll, speed: brain.speed, gaping: brain.gaping }, pending);
        pending = 0;
      } else { rig.root.visible = false; }
    },
    dispose() {
      disposed = true;
      hideAll();
      rig?.dispose(); rig = null; brain = null;
      group.removeFromParent();
    },
  };
}

export type { CrocState };
