// The Saltwick boss (gorilla-boss.glb / gorilla-boss-low.glb, built by scripts/build-gorilla-boss.mjs from a Sketchfab download that is NAMED "fantasy
// creature monster gorilla character" but is a six-armed, horned, ape-faced WARLORD with a snake's tail instead of legs: two humanoid arms ending in
// blade gauntlets, four huge scorpion-claw arms on a spiked carapace on his back, a skull belt, and a spotted python tail about 9 m long). The exported
// names keep "gorilla" so the arena and the island mod need no change.
//
// GorillaBossRig wraps the model like the other boss / animal rigs (an AnimationMixer, cross-fades, speed-synced locomotion, one-shots slaved to the
// server's clock) with the pieces this fighter needs:
//   * locomotion is a SLITHER: idle / walk / run are blended by ground speed; walk and run share one gait phase advanced by speed / cycleM so a point of
//     the tail on the floor does not slide (the tail's wave runs tailwards at exactly the body speed: GORILLA_BOSS_CLIPS.walk.cycleM metres per cycle);
//   * a one-shot (buried, emerge, grab, slam, swipe, chest_pound, leap, hurt, dead) is slaved to `actionT`, the seconds into the clip the caller (the server's
//     timeline) says it is at, so a blow lands exactly at GORILLA_BOSS_CLIPS[action].impact / .grab whatever the frame rate. Locomotion weights give way
//     smoothly and come back after; a death holds its last pose; an emerge that ends hands over to the roar (chest_pound) or fades into the idle;
//   * the emerge: the clip carries the root's drop into the ground, driven by the same curve as the pure `emergeProfile(t)` below (the arena builds its
//     dirt, rumble and camera shake from that function, so the body and the ground always agree);
//   * quality tiers: low = the ~10 k triangle model, medium / high = the ~33 k one; mixer evaluations are skipped between frames on low and medium while
//     nothing is in progress; only high casts shadows.
// Units: the model is authored in metres: 6.19 m from the floor to the horn tips at scale 1 with the tail rearing so that the waist is 2.25 m up
// (GORILLA_BOSS_COIL_HEIGHT_M). The rig's `scale` is relative to that and GORILLA_BOSS_SCALE is the on-screen height in metres it comes out at
// (6.2 m: more than three times the island's 1.8 m gorillas). +Z forward, +X his left, the origin on the floor below the hips.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Quality } from '../state/store';

export const GORILLA_BOSS_URLS: Record<Quality, string> = { low: '/models/boss/gorilla-boss-low.glb', medium: '/models/boss/gorilla-boss.glb', high: '/models/boss/gorilla-boss.glb' };
export const GORILLA_BOSS_URL = GORILLA_BOSS_URLS.medium;
/** Height of the model at scale 1 (metres: floor to horn tip, standing in the rest pose). */
export const GORILLA_BOSS_NATURAL_HEIGHT_M = 6.19;
/** Height of the waist (the hips joint) above the floor in the rest pose: the tail rears from the floor up to here ("coil height"). */
export const GORILLA_BOSS_COIL_HEIGHT_M = 2.25;
/** On-screen standing height (metres, horn tip) the boss is shown at. The island's ordinary gorillas are about 1.8 m. */
export const GORILLA_BOSS_SCALE = 6.2;
/** Alias of GORILLA_BOSS_SCALE: the standing height (horn tip above the floor) in metres. */
export const GORILLA_BOSS_HEIGHT_M = GORILLA_BOSS_SCALE;
/** The rig scale (relative to the authored model) that makes it `heightM` tall. */
export const gorillaBossScaleFor = (heightM: number): number => heightM / GORILLA_BOSS_NATURAL_HEIGHT_M;
/** Rough sizes at the on-screen scale, for the arena (metres): claw span tip to tip, tail length behind him, the floor circle he occupies. */
export const GORILLA_BOSS_SIZE = { standing: GORILLA_BOSS_SCALE, coil: GORILLA_BOSS_COIL_HEIGHT_M * gorillaBossScaleFor(GORILLA_BOSS_SCALE), clawSpan: 8.6, tail: 9.7, footprintRadius: 3.2 } as const;
/** How deep (metres at scale 1) the root is sunk while he is buried. */
export const GORILLA_BOSS_SINK_DEPTH_M = 3.0;

export type GorillaBossAction = 'buried' | 'emerge' | 'none' | 'grab' | 'slam' | 'swipe' | 'chest_pound' | 'leap' | 'hurt' | 'dead';
export type GorillaBossShot = Exclude<GorillaBossAction, 'none'>;
export interface GorillaBossUpdate { speed: number; action: GorillaBossAction; actionT: number }

/**
 * The authored clips (scripts/lib/gorilla-boss-clips.mjs; a test compares this table with it). Times are seconds into the clip at timeScale 1.
 * `grab` = the moment the claws and fists close on the target; `impact` = the moment the blow lands (slam: the claws hit the floor; swipe: the sweep is
 * at full speed; leap: the landing; death: the body hits the floor); `takeoff` = the leap leaves the floor; `beats` = the four chest drums; `roar` = the
 * chest is fully out and the roar starts. Gait clips: `cycleM` = metres of ground per cycle at scale 1 (the tail wavelength), `naturalSpeed` = m/s at which
 * nothing slides (cycleM / duration).
 */
export const GORILLA_BOSS_CLIPS = {
  buried: { clip: 'buried', duration: 3.0, loop: true },
  emerge: { clip: 'emerge', duration: 6.0, loop: false },
  idle: { clip: 'idle', duration: 4.0, loop: true },
  walk: { clip: 'walk', duration: 1.4, loop: true, cycleM: 4.2, naturalSpeed: 3.0 },
  run: { clip: 'run', duration: 0.8, loop: true, cycleM: 5.6, naturalSpeed: 7.0 },
  grab: { clip: 'grab', duration: 1.4, loop: false, grab: 0.62 },
  slam: { clip: 'slam', duration: 1.6, loop: false, impact: 0.9 },
  swipe: { clip: 'swipe', duration: 1.2, loop: false, impact: 0.5 },
  chest_pound: { clip: 'chest_pound', duration: 2.4, loop: false, beats: [1.0, 1.3, 1.6, 1.9], roar: 0.45 },
  leap: { clip: 'leap', duration: 1.6, loop: false, takeoff: 0.5, impact: 1.1 },
  hurt: { clip: 'hurt', duration: 0.5, loop: false },
  dead: { clip: 'death', duration: 3.0, loop: false, impact: 1.9 },
} as const;
export type GorillaBossClipKey = keyof typeof GORILLA_BOSS_CLIPS;
const SHOTS: readonly GorillaBossShot[] = ['buried', 'emerge', 'grab', 'slam', 'swipe', 'chest_pound', 'leap', 'hurt', 'dead'];
const CLIP_KEYS = Object.keys(GORILLA_BOSS_CLIPS) as GorillaBossClipKey[];

const smooth01 = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

// ───────── the emerge curve ─────────
/** [seconds, rise] keys of the emerge: still, a first push, a breath, shoulder to shoulder, a pause, up to a crouch, shaking, rearing, the roar. */
export const EMERGE_RISE_KEYS: readonly (readonly [number, number])[] = [[0, 0], [0.7, 0.0], [1.5, 0.07], [2.1, 0.07], [3.0, 0.26], [3.5, 0.26], [4.4, 0.58], [4.9, 0.58], [5.5, 0.9], [6.0, 1.0]];
/** Moments (seconds into the emerge) for dirt bursts and camera kicks, with their strength 0..1: where he lunges up; the last is the roar. */
export const EMERGE_BEATS: readonly (readonly [number, number])[] = [[0.95, 0.35], [2.3, 0.55], [3.8, 0.75], [5.2, 0.9], [5.95, 1.0]];
export const GORILLA_BOSS_EMERGE_DURATION = GORILLA_BOSS_CLIPS.emerge.duration;
export interface EmergeProfile {
  /** How far he is out of the ground: 0 = buried, 1 = standing. Never decreases; eases with pauses (the heaves) over 6 s. */
  rise: number;
  /** Strength of the shaking of the body, the ground and the camera, 0..1 (follows how fast he rises, with swells at the breath and the dirt shaking). */
  shake: number;
  /** How far the root is below its standing height (metres at the rig's scale 1): (1 - rise) * the sink depth. */
  depth: number;
}
/** Out-of-the-ground fraction at `t` seconds into the emerge. */
export function emergeRise(t: number): number {
  const K = EMERGE_RISE_KEYS;
  if (!(t > 0)) return 0;
  if (t >= K[K.length - 1][0]) return 1;
  for (let i = 1; i < K.length; i++) if (t <= K[i][0]) { const [t0, v0] = K[i - 1], [t1, v1] = K[i]; return v0 + (v1 - v0) * smooth01((t - t0) / (t1 - t0)); }
  return 1;
}
/** Shake amplitude at `t` seconds into the emerge (the same one the model's own shuddering uses). */
export function emergeShake(t: number): number {
  if (t < 0 || t > 6.3) return 0;
  const dRise = (emergeRise(t + 0.05) - emergeRise(t - 0.05)) / 0.1;
  const swell = 0.25 * smooth01((t - 3.4) / 0.2) * (1 - smooth01((t - 5.2) / 0.3)) + 0.3 * Math.exp(-(((t - 1.95) / 0.22) ** 2)) + 0.12 * smooth01((t - 0.2) / 0.5) * (1 - smooth01((t - 1.0) / 0.3));
  return Math.min(1, dRise * 1.6 + swell);
}
/**
 * THE emerge curve: pure, no state. `t` = seconds since the emerge started (0..6; outside it clamps: before = buried, after = standing, no shake).
 * The rig plays its emerge clip on exactly this curve, so the arena's dirt, rumble and camera shake built from it stay in step with the body.
 */
export function emergeProfile(t: number): EmergeProfile {
  const rise = emergeRise(t);
  return { rise, shake: emergeShake(t), depth: (1 - rise) * GORILLA_BOSS_SINK_DEPTH_M };
}

// ───────── pure helpers ─────────
/** Gait thresholds in the model's own speeds (m/s at scale 1): idle blends into the slither over IDLE_WALK, walk into run over WALK_RUN. */
export const GORILLA_BOSS_GAIT = { idleWalk: [0.1, 0.7], walkRun: [4.2, 5.8], minCycleSpeed: 0.7, maxCycleSpeed: 9 } as const;
export interface BossGait { idle: number; walk: number; run: number; /** gait cycles per second (walk and run share one phase) */ cyclesPerSecond: number }
/** Weights of idle / walk / run (sum 1) and the gait cycle rate for a ground speed (m/s, world) at a rig scale. */
export function bossGait(speed: number, scale = 1): BossGait {
  const s = Math.max(0, speed) / Math.max(1e-3, scale), G = GORILLA_BOSS_GAIT, C = GORILLA_BOSS_CLIPS;
  const moving = smooth01((s - G.idleWalk[0]) / (G.idleWalk[1] - G.idleWalk[0]));
  const wRun = smooth01((s - G.walkRun[0]) / (G.walkRun[1] - G.walkRun[0]));
  const cycleM = lerp(C.walk.cycleM, C.run.cycleM, wRun);
  const v = clamp(s, G.minCycleSpeed, G.maxCycleSpeed);
  return { idle: 1 - moving, walk: moving * (1 - wRun), run: moving * wRun, cyclesPerSecond: v / cycleM };
}
/** Metres of ground (world) per gait cycle at a speed and scale: the wavelength of the tail's wave. */
export function bossCycleLength(speed: number, scale = 1): number {
  const s = Math.max(0, speed) / Math.max(1e-3, scale), G = GORILLA_BOSS_GAIT, C = GORILLA_BOSS_CLIPS;
  return lerp(C.walk.cycleM, C.run.cycleM, smooth01((s - G.walkRun[0]) / (G.walkRun[1] - G.walkRun[0]))) * scale;
}
/** Seconds of cross-fade in at the start of a one-shot and out at its end (a death never fades out; a buried pose never ends). */
export const BOSS_SHOT_FADE: Record<GorillaBossShot, { in: number; out: number }> = {
  buried: { in: 0.05, out: 0.3 }, emerge: { in: 0.05, out: 0.45 }, grab: { in: 0.16, out: 0.3 }, slam: { in: 0.18, out: 0.35 }, swipe: { in: 0.14, out: 0.3 },
  chest_pound: { in: 0.3, out: 0.4 }, leap: { in: 0.18, out: 0.3 }, hurt: { in: 0.04, out: 0.2 }, dead: { in: 0.25, out: 0 },
};
/** How much of a one-shot shows `t` seconds into it (0..1): eases in, holds, eases out over its last seconds; a death stays at 1; a buried pose holds. */
export function bossShotWeight(shot: GorillaBossShot, t: number): number {
  const d = GORILLA_BOSS_CLIPS[shot].duration, f = BOSS_SHOT_FADE[shot];
  if (t < 0) return 0;
  const a = f.in > 0 ? smooth01(t / f.in) : 1;
  if (shot === 'dead' || shot === 'buried') return a;
  if (t >= d) return 0;
  // an emerge holds its last frame for the next action (the roar) to blend from; only the caller's 'none' fades it
  return a * (f.out > 0 ? 1 - smooth01((t - (d - f.out)) / f.out) : 1);
}
/** The clip time to show for an action `actionT` seconds in, kept inside the clip (a death holds its last frame; the buried pose loops). */
export function bossShotTime(shot: GorillaBossShot, actionT: number): number {
  const d = GORILLA_BOSS_CLIPS[shot].duration;
  if (shot === 'buried') return ((actionT % d) + d) % d;
  return Math.min(Math.max(0, actionT), d - 1e-3);
}
/** Second of the clip at which a blow lands / the claws close (what the server tunes its wind-up to); undefined for clips without one. */
export function bossImpactTime(shot: GorillaBossShot): number | undefined {
  const c = GORILLA_BOSS_CLIPS[shot] as { impact?: number; grab?: number };
  return c.impact ?? c.grab;
}

// ───────── loading ─────────
export interface GorillaBossAsset { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
/** Anything with a scene and clips: our asset, or a three GLTF (clips under `animations`). */
export interface GltfLike { scene: THREE.Object3D; clips?: THREE.AnimationClip[]; animations?: THREE.AnimationClip[] }
export type GorillaBossLoader = (url: string) => Promise<GorillaBossAsset | null>;
const cache = new Map<string, Promise<GorillaBossAsset | null>>();
const warned = new Set<string>();
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

export const defaultGorillaBossLoader: GorillaBossLoader = async (url) => {
  if (!canFetch()) return null;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  const g = await new GLTFLoader().parseAsync(buf, '');
  g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });
  return { scene: g.scene, clips: g.animations };
};
/** Load a model once per page and url. Never rejects: a failure is logged once and resolves null. */
export function loadGorillaBoss(url: string = GORILLA_BOSS_URL, loader: GorillaBossLoader = defaultGorillaBossLoader): Promise<GorillaBossAsset | null> {
  let p = cache.get(url);
  if (!p) {
    p = loader(url).catch(err => { if (!warned.has(url)) { warned.add(url); console.warn(`[gorilla-boss] ${url} failed to load; the island boss will not be drawn.`, err); } return null; });
    cache.set(url, p);
  }
  return p;
}
/** Forget the loaded assets (tests). */
export function resetGorillaBoss(): void { cache.clear(); warned.clear(); }

// ───────── the rig ─────────
/** Minimum seconds between mixer evaluations per quality (weights and clip times still update every frame; an action in progress is never skipped). */
export const GORILLA_BOSS_STEP: Record<Quality, number> = { low: 1 / 20, medium: 1 / 40, high: 0 };

export class GorillaBossRig {
  readonly root = new THREE.Group();
  readonly body: THREE.Object3D;
  /** Rig scale relative to the authored model (1 = 6.19 m; GORILLA_BOSS_SCALE / natural height by default). */
  readonly scale: number;
  readonly quality: Quality;
  /** Current mixer weight and clip time per clip (tests, debugging). */
  readonly weights: Record<GorillaBossClipKey, number> = { buried: 0, emerge: 0, idle: 1, walk: 0, run: 0, grab: 0, slam: 0, swipe: 0, chest_pound: 0, leap: 0, hurt: 0, dead: 0 };
  readonly times: Record<GorillaBossClipKey, number> = { buried: 0, emerge: 0, idle: 0, walk: 0, run: 0, grab: 0, slam: 0, swipe: 0, chest_pound: 0, leap: 0, hurt: 0, dead: 0 };
  /** Gait phase 0..1. */
  phase = 0;
  /** The last emerge profile applied (rise / shake / depth), or null when not emerging: the arena may read it instead of recomputing. */
  emerge: EmergeProfile | null = null;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<GorillaBossClipKey, THREE.AnimationAction>();
  private speed = 0;
  private idleT = 0;
  private pending = 0;
  private disposed = false;

  constructor(asset: GltfLike, quality: Quality = 'medium', scale: number = gorillaBossScaleFor(GORILLA_BOSS_SCALE)) {
    this.scale = scale; this.quality = quality;
    this.body = cloneSkinned(asset.scene);
    this.body.scale.setScalar(scale);
    this.root.name = 'gorilla-boss-rig';
    this.root.add(this.body);
    const clips = asset.clips ?? asset.animations ?? [];
    this.mixer = new THREE.AnimationMixer(this.body);
    for (const key of CLIP_KEYS) {
      const clip = clips.find(c => c.name === GORILLA_BOSS_CLIPS[key].clip);
      if (!clip) continue;
      const a = this.mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat, Infinity); a.timeScale = 0; a.time = 0; a.setEffectiveWeight(key === 'idle' ? 1 : 0); a.play();
      this.actions.set(key, a);
    }
    const shadows = quality === 'high';
    this.body.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; m.castShadow = shadows; m.receiveShadow = true; } });
  }

  /** Advance `dt` seconds with the ground speed (m/s) and the action the server says it is in. */
  update(dt: number, state: GorillaBossUpdate): void {
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt));
    this.speed += (Math.max(0, state.speed) - this.speed) * (1 - Math.exp(-dt * 8));
    if (this.speed < 0.01 && state.speed <= 0) this.speed = 0;
    const act: GorillaBossShot | null = state.action === 'none' ? null : state.action;
    let shots = 0;
    for (const k of SHOTS) {
      let target = 0;
      if (k === act) target = bossShotWeight(k, state.actionT);
      this.weights[k] = k === act ? target : Math.max(0, this.weights[k] - dt / (k === 'emerge' ? BOSS_SHOT_FADE.emerge.out : 0.2));
      shots += this.weights[k];
    }
    if (shots > 1) for (const k of SHOTS) this.weights[k] /= shots;
    const loco = Math.max(0, 1 - Math.min(1, shots));
    const g = bossGait(this.speed, this.scale);
    this.weights.idle = loco * g.idle; this.weights.walk = loco * g.walk; this.weights.run = loco * g.run;
    // clip times: idle on its own clock, walk and run share the gait phase, shots are where the caller says
    this.idleT = (this.idleT + dt) % GORILLA_BOSS_CLIPS.idle.duration;
    if (g.idle < 0.999 || this.speed > 0.01) this.phase = (this.phase + dt * g.cyclesPerSecond) % 1;
    this.times.idle = this.idleT; this.times.walk = this.phase * GORILLA_BOSS_CLIPS.walk.duration; this.times.run = this.phase * GORILLA_BOSS_CLIPS.run.duration;
    if (act) this.times[act] = bossShotTime(act, state.actionT);
    this.emerge = act === 'emerge' ? emergeProfile(state.actionT) : null;
    for (const [k, a] of this.actions) { a.time = this.times[k]; a.setEffectiveWeight(this.weights[k]); }
    this.pending += dt;
    if (this.pending >= GORILLA_BOSS_STEP[this.quality] || act) { this.mixer.update(0); this.pending = 0; }
  }

  dispose(): void {
    this.disposed = true;
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.body);
    this.root.removeFromParent();
    this.body.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) m.skeleton?.dispose(); });
  }
}
