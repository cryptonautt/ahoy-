// The upright Killer Croc (killer-croc.glb: scripts/build-killer-croc.mjs): the Hushwater cave guards and, much bigger, the boss. KillerCrocRig wraps
// the model like the other animal rigs (an AnimationMixer, cross-fades, clips driven by ground speed) with two differences that suit a server-driven
// fighter:
//   * locomotion is phase-locked: idle, walk and run are blended by speed and the walk and run clips are driven by ONE gait phase (both start with the
//     left foot's heel strike), advanced by speed / stride, so the feet do not slide at any speed and the walk-to-run blend does not cross the legs;
//   * a one-shot (swing, roar, hurt, death) is slaved to `actionT`, the seconds into the clip that the caller (the server's timeline) says it is at,
//     so the blow lands exactly at KILLER_CROC_CLIPS[action].impact whatever the frame rate. Locomotion weights give way smoothly, come back after,
//     and a death holds its last pose.
// The file holds two skinned meshes on one skeleton: LOD0 (about 28 k triangles) and LOD1 (about 8 k); setLod(distance) picks one by quality.
// Units: the model is 2.4 m tall at scale 1 (KILLER_CROC_HEIGHT_M), +Z forward, +X its left, origin = the ground below the hips. `scale` is RELATIVE to
// that: KILLER_CROC_SCALE.guard = 1 (2.4 m), boss = 2 (4.8 m). Speeds given to update() are real ground speeds (m/s) and are divided by the scale.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Quality } from '../state/store';

export const KILLER_CROC_URL = '/models/animals/killer-croc.glb';
/** Height of the model at scale 1 (metres, highest point of the dorsal crest above the soles). */
export const KILLER_CROC_HEIGHT_M = 2.4;
/** Relative scales: the guards at 1 (2.4 m), the boss at 2 (4.8 m). */
export const KILLER_CROC_SCALE = { guard: 1, boss: 2 } as const;
/** The scale that makes the model `heightM` tall. */
export const killerCrocScaleFor = (heightM: number): number => heightM / KILLER_CROC_HEIGHT_M;

export type KillerCrocAction = 'none' | 'swing_overhead' | 'swing_sweep' | 'swing_backhand' | 'roar' | 'hurt' | 'dead';
export type KillerCrocShot = Exclude<KillerCrocAction, 'none'>;
export interface KillerCrocUpdate { speed: number; action: KillerCrocAction; actionT: number }

/**
 * The authored clips (scripts/lib/killer-croc-clips.mjs; the build writes the same table into the GLB's scene node extras and the test compares).
 * Times are seconds into the clip at timeScale 1. `impact` is, for a swing, the moment the fists land (the server's strike); for a roar the moment the
 * chest is fully out; for a hurt the peak of the flinch; for the death the moment the body hits the ground. `reach` is how far the fists are from the
 * origin at the impact (metres, scale 1) and `hitHeight` the height of the lowest fist then. Gait clips: `stride` = metres of ground per cycle at scale 1,
 * `naturalSpeed` = m/s at which the feet do not slide (stride / duration).
 */
export const KILLER_CROC_CLIPS = {
  idle: { clip: 'idle', duration: 4, loop: true },
  walk: { clip: 'walk', duration: 1.2, loop: true, stride: 1.05, naturalSpeed: 0.875 },
  run: { clip: 'run', duration: 0.7, loop: true, stride: 2.1, naturalSpeed: 3 },
  swing_overhead: { clip: 'swing_overhead', duration: 1.5, loop: false, impact: 1.1, reach: 1.1622, hitHeight: 0.4828 },
  swing_sweep: { clip: 'swing_sweep', duration: 1.4, loop: false, impact: 0.7, windup: 0.5, followThrough: 0.9, reach: 1.2307, hitHeight: 1.1616 },
  swing_backhand: { clip: 'swing_backhand', duration: 0.9, loop: false, impact: 0.3333, cock: 0.1333, reach: 1.2191, hitHeight: 1.1742 },
  roar: { clip: 'roar', duration: 2, loop: false, impact: 0.7, holdEnd: 1.6 },
  hurt: { clip: 'hurt', duration: 0.5, loop: false, impact: 0.1 },
  dead: { clip: 'death', duration: 2.5, loop: false, impact: 1.8, collapse: 1.1 },
} as const;
export type KillerCrocClipKey = keyof typeof KILLER_CROC_CLIPS;
const SHOTS: readonly KillerCrocShot[] = ['swing_overhead', 'swing_sweep', 'swing_backhand', 'roar', 'hurt', 'dead'];

const smooth01 = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// ───────── pure helpers ─────────
/** Gait thresholds in the model's own speeds (m/s at scale 1): idle blends into the walk over IDLE_WALK, the walk into the run over WALK_RUN. */
export const KILLER_CROC_GAIT = { idleWalk: [0.06, 0.5], walkRun: [1.2, 2.3], minCycleSpeed: 0.5, maxCycleSpeed: 4.2 } as const;
export interface CrocGait { idle: number; walk: number; run: number; /** gait cycles per second (the walk and run clips share one phase) */ cyclesPerSecond: number }
/** Weights of idle / walk / run (sum 1) and the gait cycle rate for a ground speed (m/s, world) at a scale. */
export function crocGait(speed: number, scale = 1): CrocGait {
  const s = Math.max(0, speed) / Math.max(1e-3, scale), G = KILLER_CROC_GAIT;
  const moving = smooth01((s - G.idleWalk[0]) / (G.idleWalk[1] - G.idleWalk[0]));
  const wRun = smooth01((s - G.walkRun[0]) / (G.walkRun[1] - G.walkRun[0]));
  const stride = lerp(KILLER_CROC_CLIPS.walk.stride, KILLER_CROC_CLIPS.run.stride, wRun);
  const v = Math.min(G.maxCycleSpeed, Math.max(G.minCycleSpeed, s));
  return { idle: 1 - moving, walk: moving * (1 - wRun), run: moving * wRun, cyclesPerSecond: v / stride };
}
/** Metres of ground (world) covered per gait cycle at a speed and scale: the stride length the footsteps are spaced by. */
export function crocStride(speed: number, scale = 1): number {
  const s = Math.max(0, speed) / Math.max(1e-3, scale), G = KILLER_CROC_GAIT;
  return lerp(KILLER_CROC_CLIPS.walk.stride, KILLER_CROC_CLIPS.run.stride, smooth01((s - G.walkRun[0]) / (G.walkRun[1] - G.walkRun[0]))) * scale;
}
/** Seconds between two footfalls (a step = half a cycle) at a speed and scale, for footstep sounds and dust; Infinity when standing. */
export function crocStepInterval(speed: number, scale = 1): number {
  if (speed / Math.max(1e-3, scale) < KILLER_CROC_GAIT.idleWalk[0]) return Infinity;
  return 0.5 / crocGait(speed, scale).cyclesPerSecond;
}
/** Seconds of cross-fade in at the start of a one-shot and out at its end (a death never fades out). */
export const CROC_SHOT_FADE: Record<KillerCrocShot, { in: number; out: number }> = {
  swing_overhead: { in: 0.14, out: 0.25 }, swing_sweep: { in: 0.14, out: 0.25 }, swing_backhand: { in: 0.1, out: 0.2 },
  roar: { in: 0.2, out: 0.3 }, hurt: { in: 0.04, out: 0.2 }, dead: { in: 0.2, out: 0 },
};
/** How much of a one-shot shows `t` seconds into it (0..1): eases in, holds, eases out over its last seconds; a death stays at 1 after it. */
export function crocShotWeight(shot: KillerCrocShot, t: number): number {
  const d = KILLER_CROC_CLIPS[shot].duration, f = CROC_SHOT_FADE[shot];
  if (t < 0) return 0;
  const a = f.in > 0 ? smooth01(t / f.in) : 1;
  if (shot === 'dead') return a;
  if (t >= d) return 0;
  return a * (f.out > 0 ? 1 - smooth01((t - (d - f.out)) / f.out) : 1);
}
/** The clip time to show for an action `actionT` seconds in, kept inside the clip (a death holds its last frame). */
export const crocShotTime = (shot: KillerCrocShot, actionT: number): number => Math.min(Math.max(0, actionT), KILLER_CROC_CLIPS[shot].duration - 1e-3);
/** Second of the clip at which a swing lands (what the server tunes its wind-up to). */
export const crocImpactTime = (shot: KillerCrocShot): number => KILLER_CROC_CLIPS[shot].impact;

// ───────── loading ─────────
export interface KillerCrocAsset { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
/** Anything with a scene and clips: our asset, or a three GLTF (clips under `animations`). */
export interface GltfLike { scene: THREE.Object3D; clips?: THREE.AnimationClip[]; animations?: THREE.AnimationClip[] }
export type KillerCrocLoader = (url: string) => Promise<KillerCrocAsset | null>;
let cached: Promise<KillerCrocAsset | null> | null = null;
let warned = false;
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

export const defaultKillerCrocLoader: KillerCrocLoader = async (url) => {
  if (!canFetch()) return null;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  const g = await new GLTFLoader().parseAsync(buf, '');
  g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });
  return { scene: g.scene, clips: g.animations };
};
/** Load the model once per page. Never rejects: a failure is logged once and resolves null. */
export function loadKillerCroc(url: string = KILLER_CROC_URL, loader: KillerCrocLoader = defaultKillerCrocLoader): Promise<KillerCrocAsset | null> {
  cached ??= loader(url).catch(err => { if (!warned) { warned = true; console.warn(`[killer-croc] ${url} failed to load; no killer crocs will appear.`, err); } return null; });
  return cached;
}
/** Forget the loaded asset (tests). */
export function resetKillerCroc(): void { cached = null; warned = false; }

// ───────── the rig ─────────
/** Distance (m, world) beyond which LOD1 is used, per quality; 0 = always LOD1, Infinity = always LOD0. Scaled by the model's scale. */
export const KILLER_CROC_LOD_DISTANCE: Record<Quality, number> = { low: 0, medium: 30, high: 70 };
/** Minimum seconds between mixer evaluations per quality (the weights and clip times still update every frame; an action in progress is never skipped). */
export const KILLER_CROC_STEP: Record<Quality, number> = { low: 1 / 20, medium: 1 / 40, high: 0 };

export class KillerCrocRig {
  readonly root = new THREE.Group();
  readonly body: THREE.Object3D;
  readonly scale: number;
  readonly quality: Quality;
  /** Current mixer weight and clip time per clip (tests, debugging). */
  readonly weights: Record<KillerCrocClipKey, number> = { idle: 1, walk: 0, run: 0, swing_overhead: 0, swing_sweep: 0, swing_backhand: 0, roar: 0, hurt: 0, dead: 0 };
  readonly times: Record<KillerCrocClipKey, number> = { idle: 0, walk: 0, run: 0, swing_overhead: 0, swing_sweep: 0, swing_backhand: 0, roar: 0, hurt: 0, dead: 0 };
  /** Gait phase 0..1 (0 = left heel strike). */
  phase = 0;
  lod: 0 | 1 = 0;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<KillerCrocClipKey, THREE.AnimationAction>();
  private lod0: THREE.Object3D[] = [];
  private lod1: THREE.Object3D[] = [];
  private speed = 0;
  private idleT = 0;
  private pending = 0;
  private disposed = false;

  constructor(asset: GltfLike, scale: number = KILLER_CROC_SCALE.guard, quality: Quality = 'medium') {
    this.scale = scale; this.quality = quality;
    this.body = cloneSkinned(asset.scene);
    this.body.scale.setScalar(scale);
    this.root.name = 'killer-croc-rig';
    this.root.add(this.body);
    const clips = asset.clips ?? asset.animations ?? [];
    this.mixer = new THREE.AnimationMixer(this.body);
    for (const key of Object.keys(KILLER_CROC_CLIPS) as KillerCrocClipKey[]) {
      const clip = clips.find(c => c.name === KILLER_CROC_CLIPS[key].clip);
      if (!clip) continue;
      const a = this.mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat, Infinity); a.timeScale = 0; a.time = 0; a.setEffectiveWeight(key === 'idle' ? 1 : 0); a.play();
      this.actions.set(key, a);
    }
    // the two LODs (a mesh of two primitives becomes a group of two skinned meshes)
    const find = (name: string): THREE.Object3D[] => { const o = this.body.getObjectByName(name); if (!o) return []; const out: THREE.Object3D[] = []; o.traverse(c => { if ((c as THREE.Mesh).isMesh) out.push(c); }); return out; };
    this.lod0 = find('killer_croc'); this.lod1 = find('killer_croc_lod1');
    const shadows = quality === 'high';
    this.body.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; } });
    for (const m of this.lod0) m.castShadow = shadows;
    this.setLod(0);
  }

  /** Pick the mesh for a camera distance (m): LOD1 when far (always on low quality). Returns the LOD now shown. */
  setLod(distance: number): 0 | 1 {
    const far = distance > KILLER_CROC_LOD_DISTANCE[this.quality] * this.scale;
    const want: 0 | 1 = far && this.lod1.length > 0 ? 1 : 0;
    if (this.lod0.length === 0 && this.lod1.length === 0) return this.lod;
    for (const m of this.lod0) m.visible = want === 0 || this.lod1.length === 0;
    for (const m of this.lod1) m.visible = want === 1;
    this.lod = want;
    return want;
  }

  /** Advance `dt` seconds with the ground speed (m/s) and the action the server says it is in. */
  update(dt: number, state: KillerCrocUpdate): void {
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt));
    this.speed += (Math.max(0, state.speed) - this.speed) * (1 - Math.exp(-dt * 10));
    if (this.speed < 0.01 && state.speed <= 0) this.speed = 0;
    // one-shots: the active one follows its envelope, the others fade out
    const act: KillerCrocShot | null = state.action === 'none' ? null : state.action;
    let shots = 0;
    for (const k of SHOTS) {
      const target = k === act ? crocShotWeight(k, state.actionT) : 0;
      this.weights[k] = k === act ? target : Math.max(0, this.weights[k] - dt / 0.15);
      shots += this.weights[k];
    }
    if (shots > 1) for (const k of SHOTS) this.weights[k] /= shots;
    const loco = Math.max(0, 1 - Math.min(1, shots));
    const g = crocGait(this.speed, this.scale);
    this.weights.idle = loco * g.idle; this.weights.walk = loco * g.walk; this.weights.run = loco * g.run;
    // clip times: idle runs on its own clock, walk and run share the gait phase, shots are where the caller says
    this.idleT = (this.idleT + dt) % KILLER_CROC_CLIPS.idle.duration;
    if (g.idle < 0.999 || this.speed > 0.01) this.phase = (this.phase + dt * g.cyclesPerSecond) % 1;
    this.times.idle = this.idleT; this.times.walk = this.phase * KILLER_CROC_CLIPS.walk.duration; this.times.run = this.phase * KILLER_CROC_CLIPS.run.duration;
    if (act) this.times[act] = crocShotTime(act, state.actionT);
    for (const [k, a] of this.actions) { a.time = this.times[k]; a.setEffectiveWeight(this.weights[k]); }
    // evaluate (lower qualities skip frames while nothing is in progress)
    this.pending += dt;
    if (this.pending >= KILLER_CROC_STEP[this.quality] || act) { this.mixer.update(0); this.pending = 0; }
  }

  dispose(): void {
    this.disposed = true;
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.body);
    this.root.removeFromParent();
    this.body.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) m.skeleton?.dispose(); });
  }
}
