// Cutscene stage: the 3D actors and props of a cutscene (docs/CUTSCENES.md). Actors are the reference-cast GLBs
// (models/reference-cast/*.glb, with their idle / wave / trade / cheer… clips); props are the Blender-authored GLBs in
// models/cutscene/ (tools/blender/cutscene_props.py: tide-key, fenn-coin, ledger). Everything is placed local to the
// cutscene's anchor and is only visible during the shots it names. Models load async and are cached; a shot that starts
// before its model arrives simply shows the sea until it pops in.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { toWorld, type Anchor, type Cutscene, type Vec3 } from './cutscene';

export interface StageItem {
  /** `cast:<reference id>` (an actor) or `prop:<file name>` (a Blender prop). */
  model: string;
  /** Local to the anchor; `y` is metres above the anchor's ground (deck) height. */
  at: Vec3;
  /** Yaw in radians relative to the anchor's heading (0 = facing the ship's bow, π = facing the stern). */
  facing?: number;
  scale?: number;
  /** Animation clip to play; actors default to `idle`. */
  clip?: string;
  /** Play once and hold the last pose (default: loop). */
  once?: boolean;
  /** Props only: how strongly the model glows with its own colour (0..1). Metal has no environment to reflect here, so a vision needs it. Default 0.55. */
  glow?: number;
  /** Visible from this shot index to this one, inclusive (default: the whole cutscene). */
  shots?: [number, number];
}

const loader = new GLTFLoader();
const cache = new Map<string, Promise<{ scene: THREE.Group; clips: THREE.AnimationClip[] } | null>>();

export function modelUrl(model: string): string | null {
  const [kind, id] = model.split(':');
  if (kind === 'cast') return `/models/reference-cast/${id}.glb`;
  if (kind === 'prop') return `/models/cutscene/${id}.glb`;
  return null;
}

function loadModel(url: string) {
  let p = cache.get(url);
  if (!p) {
    p = loader.loadAsync(url).then(g => ({ scene: g.scene, clips: g.animations })).catch((e) => { console.warn('cutscene: could not load', url, e); return null; });
    cache.set(url, p);
  }
  return p;
}

/** Soften metal and add a self-lit tint so a prop reads in any light (and through the shard's duotone). */
function glow(root: THREE.Object3D, amount: number): void {
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const list = Array.isArray(m.material) ? m.material : [m.material];
    m.material = Array.isArray(m.material) ? list.map(tweak) : tweak(list[0]);
  });
  function tweak(src: THREE.Material): THREE.Material {
    const mat = (src as THREE.MeshStandardMaterial).clone();
    if (mat.isMeshStandardMaterial) {
      mat.metalness = Math.min(mat.metalness, 0.3);
      mat.roughness = Math.max(mat.roughness, 0.4);
      if (!mat.emissiveMap) { mat.emissive = mat.color.clone(); mat.emissiveIntensity = amount; }
    }
    return mat;
  }
}

interface Live { item: StageItem; root: THREE.Group; mixer: THREE.AnimationMixer | null }

export class CutsceneStage {
  private live: Live[] = [];
  private token = 0;
  private anchor: Anchor | null = null;

  constructor(private scene: THREE.Scene) {}

  get count(): number { return this.live.length; }

  /** Warm the cache so the first shot does not wait on the network. */
  preload(cs: Cutscene): void {
    for (const it of cs.stage ?? []) { const u = modelUrl(it.model); if (u) void loadModel(u); }
  }

  begin(cs: Cutscene, anchor: Anchor | null, groundY: number): void {
    this.end();
    this.anchor = anchor;
    const token = ++this.token;
    for (const item of cs.stage ?? []) {
      const url = modelUrl(item.model);
      if (!url) continue;
      void loadModel(url).then(m => {
        if (!m || token !== this.token) return;
        const root = new THREE.Group();
        const body = cloneSkinned(m.scene) as THREE.Group;
        root.add(body);
        const w = toWorld({ x: item.at.x, y: 0, z: item.at.z }, anchor);
        root.position.set(w.x, groundY + item.at.y, w.z);
        root.rotation.y = (anchor?.heading ?? 0) + (item.facing ?? 0);
        root.scale.setScalar(item.scale ?? 1);
        root.visible = false;
        body.traverse(o => { o.frustumCulled = false; });
        if (item.model.startsWith('prop:')) glow(body, item.glow ?? 0.55);
        let mixer: THREE.AnimationMixer | null = null;
        const want = item.clip ?? (item.model.startsWith('cast:') ? 'idle' : undefined);
        const clip = want ? m.clips.find(c => c.name === want) : undefined;
        if (clip) {
          mixer = new THREE.AnimationMixer(body);
          const act = mixer.clipAction(clip);
          if (item.once) { act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true; }
          act.play();
        }
        this.scene.add(root);
        this.live.push({ item, root, mixer });
      });
    }
  }

  /**
   * Per frame: show the items that belong to the current shot and pose their animations. A clip's time is the cutscene time
   * since the item's first shot began, so it stays in sync across slow frames and seeks.
   * @param shotStart start time (s) of a shot index; @param elapsed seconds into the cutscene.
   */
  update(shot: number, elapsed: number, shotStart: (i: number) => number): void {
    for (const l of this.live) {
      const [a, b] = l.item.shots ?? [0, Infinity];
      const vis = shot >= a && shot <= b;
      l.root.visible = vis;
      if (vis && l.mixer) l.mixer.setTime(Math.max(0, elapsed - shotStart(Math.min(a, shot))));
    }
  }

  /** Debug snapshot of what is on stage (for screenshot tooling). */
  debug(): { model: string; visible: boolean; at: number[]; size: number[]; center: number[] }[] {
    const f = (v: THREE.Vector3) => v.toArray().map(n => +n.toFixed(2));
    return this.live.map(l => {
      l.root.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(l.root);
      return { model: l.item.model, visible: l.root.visible, at: f(l.root.position), size: f(b.getSize(new THREE.Vector3())), center: f(b.getCenter(new THREE.Vector3())) };
    });
  }

  end(): void {
    this.token++;
    for (const l of this.live) {
      this.scene.remove(l.root);
      l.mixer?.stopAllAction();
    }
    this.live.length = 0;
  }
}
