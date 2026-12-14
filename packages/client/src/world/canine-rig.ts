// The German Shepherd and the wolf, played like the tiger: skinned models that carry the Siberian tiger's five clips (idle, walk, trot,
// gallop, roar), retargeted offline onto their skeletons (scripts/build-canine-clips.mjs for dog.glb, scripts/build-wolf.mjs for wolf.glb).
// The rig picks a clip from the ground speed with a little hysteresis, times it so the paws do not slide (the clip's natural speed, measured
// offline, scaled by the clip's time scale), and cross-fades between them: the same method as TigerRig in tigers.ts. A turn on the spot,
// a slope and a lean come from the body pose. Pure three.js; no DOM.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export type CanineClip = 'idle' | 'walk' | 'trot' | 'gallop' | 'roar' | 'sit' | 'scratch';
export type CanineGait = 'idle' | 'walk' | 'trot' | 'gallop';
/** The five clips every model carries (the tiger's, retargeted) ... */
export const CANINE_CLIPS: readonly CanineClip[] = ['idle', 'walk', 'trot', 'gallop', 'roar'];
/** ... and the two the German Shepherd alone has (authored, scripts/lib/dog-sit.mjs): sitting down (played back to front to stand up) and sitting scratching its flank. */
export const CANINE_SIT_CLIPS: readonly CanineClip[] = ['sit', 'scratch'];
const LOOPING: CanineClip[] = ['idle', 'walk', 'trot', 'gallop'];
export const CANINE_FADE = 0.25;
/** The tiger's limits: a clip may run between 0.6 and 1.8 times its natural speed. */
export const CANINE_TIME_SCALE = { min: 0.6, max: 1.8 } as const;

export interface CanineSpec {
  /** Metres per model unit, the turn about Y that makes the model face +Z, and the model-space x, z of the body centre (between the paws). */
  scale: number; yaw: number; centre: [number, number];
  /** Ground speed (m/s) at which each clip's planted paws do not slide (timeScale 1), measured offline from the baked clips. */
  natural: { walk: number; trot: number; gallop: number };
}
/** dog.glb: 0.2 m per unit, faces +X, body centre x = -0.305. Natural speeds measured on the retargeted clips (walk .65-.70, trot ~1.5, gallop 2.5 x trot). */
export const DOG_CLIP_SPEC: CanineSpec = { scale: 0.2, yaw: -Math.PI / 2, centre: [-0.305, 0], natural: { walk: 0.68, trot: 1.5, gallop: 3.8 } };
/** wolf.glb: metres, faces +Z, the paws centre sits a little behind the origin. */
export const WOLF_CLIP_SPEC: CanineSpec = { scale: 1, yaw: 0, centre: [0, -0.06], natural: { walk: 0.87, trot: 1.7, gallop: 4.3 } };

/** The speeds where the clip changes: the tiger's ratios (walk to trot at 1.55 x the walk, trot to gallop at 1.68 x the trot). */
export function gaitSpeeds(spec: CanineSpec): { walkToTrot: number; trotToGallop: number; idleBelow: number; hysteresis: number } {
  return { walkToTrot: spec.natural.walk * 1.55, trotToGallop: spec.natural.trot * 1.68, idleBelow: 0.05, hysteresis: 0.15 };
}
export function canineGaitFor(speed: number, spec: CanineSpec, current?: CanineGait): CanineGait {
  const G = gaitSpeeds(spec);
  if (speed < G.idleBelow) return 'idle';
  const w2t = G.walkToTrot - (current === 'trot' || current === 'gallop' ? G.hysteresis : 0);
  const t2g = G.trotToGallop - (current === 'gallop' ? G.hysteresis : 0);
  if (speed < w2t) return 'walk';
  if (speed < t2g) return 'trot';
  return 'gallop';
}
export function canineTimeScale(gait: CanineGait, speed: number, spec: CanineSpec): number {
  if (gait === 'idle') return 1;
  return Math.min(CANINE_TIME_SCALE.max, Math.max(CANINE_TIME_SCALE.min, Math.max(0, speed) / spec.natural[gait]));
}

export interface CanineMotion {
  x: number; y: number; z: number; yaw: number;
  /** Body pitch (+ = nose up) and roll (+ = lean right), rad, from the slope. */
  pitch: number; roll: number;
  /** Ground speed (m/s) and whether to open the mouth (the roar clip: a bark or a howl). */
  speed: number; howl: boolean;
  /** What a stopped dog is doing: 'sit' and 'scratch' need the sit clips (a model without them just stands). */
  act?: string;
}

export class ClipCanineRig {
  readonly root = new THREE.Group();
  private readonly tilt = new THREE.Group();
  private readonly wrapper = new THREE.Group();
  readonly model: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = {} as Record<CanineClip, THREE.AnimationAction>;
  private readonly skinned: THREE.SkinnedMesh[] = [];
  private readonly materials: THREE.Material[] = [];
  clip: CanineClip = 'idle';
  private gait: CanineGait = 'idle';
  /** True while the sit clip plays backwards to stand the dog up. */
  private rising = false;
  speed = 0;
  /** Names of clips this model lacks (empty for the shipped files). */
  readonly missing: CanineClip[] = [];

  constructor(scene: THREE.Object3D, clips: readonly THREE.AnimationClip[], readonly spec: CanineSpec, shadows = false, seed = 0, tint = 1) {
    this.model = cloneSkinned(scene);
    this.root.rotation.order = 'YXZ';
    this.wrapper.rotation.y = spec.yaw;
    this.wrapper.scale.setScalar(spec.scale);
    this.wrapper.position.copy(new THREE.Vector3(spec.centre[0], 0, spec.centre[1]).multiplyScalar(spec.scale).applyAxisAngle(new THREE.Vector3(0, 1, 0), spec.yaw).negate());
    this.wrapper.add(this.model); this.tilt.add(this.wrapper); this.root.add(this.tilt);
    this.model.traverse(o => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.frustumCulled = false; m.castShadow = shadows; m.receiveShadow = true;
      if (m.isSkinnedMesh) this.skinned.push(m);
      if (tint !== 1) {
        const own = (m.material as THREE.MeshStandardMaterial).clone();
        if (own.color) own.color.multiplyScalar(tint);
        m.material = own; this.materials.push(own);
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const k of [...CANINE_CLIPS, ...CANINE_SIT_CLIPS]) {
      const c = clips.find(x => x.name === k);
      if (!c) { if (CANINE_CLIPS.includes(k)) this.missing.push(k); continue; }
      const a = this.mixer.clipAction(c);
      a.setEffectiveWeight(0);
      if (k === 'roar' || k === 'sit' || k === 'scratch') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions[k] = a;
    }
    const idle = this.actions.idle;
    if (idle) { idle.play(); idle.setEffectiveWeight(1); idle.time = ((seed >>> 0) % 997) / 997 * idle.getClip().duration; }
    this.mixer.update(0);
  }

  /** Cross-fade to a clip; a locomotion clip starts at the phase the previous one was at, so the legs do not jump. */
  private switchTo(next: CanineClip): void {
    const from = this.actions[this.clip], to = this.actions[next];
    if (!to) return;
    const phase = from && LOOPING.includes(this.clip) && LOOPING.includes(next) && from.getClip().duration > 0 ? (from.time % from.getClip().duration) / from.getClip().duration : 0;
    to.reset(); to.setEffectiveWeight(1); to.fadeIn(CANINE_FADE); to.play();
    if (LOOPING.includes(next) && next !== 'idle' && LOOPING.includes(this.clip) && this.clip !== 'idle') to.time = phase * to.getClip().duration;
    to.timeScale = 1;
    // scratching ends in the sitting pose, so going on sitting joins the sit clip at its seated end instead of standing the dog up first
    if (next === 'sit' && this.clip === 'scratch') to.time = to.getClip().duration;
    from?.fadeOut(CANINE_FADE);
    this.clip = next;
    this.rising = false;
    if (LOOPING.includes(next)) this.gait = next as CanineGait;
  }

  /** Stand up from sitting or scratching: the sit clip, from its end, backwards. */
  private rise(): void {
    const sit = this.actions.sit!, from = this.actions[this.clip];
    sit.reset(); sit.time = sit.getClip().duration; sit.timeScale = -1; sit.setEffectiveWeight(1); sit.fadeIn(CANINE_FADE); sit.play();
    if (from && from !== sit) from.fadeOut(CANINE_FADE);
    this.clip = 'sit'; this.rising = true;
  }

  /** Put the body where it is and play the clip for its speed. */
  apply(m: CanineMotion, dt: number): void {
    this.root.position.set(m.x, m.y, m.z);
    this.root.rotation.set(0, m.yaw, 0);
    this.tilt.rotation.set(-m.pitch, 0, m.roll, 'YXZ');
    this.speed = m.speed;
    const seated = !!this.actions.sit && m.speed < 0.3 && (m.act === 'sit' || m.act === 'scratch');
    const inSit = this.clip === 'sit' || this.clip === 'scratch';
    if (seated) {
      const want: CanineClip = m.act === 'scratch' && this.actions.scratch ? 'scratch' : 'sit';
      if (want !== this.clip || this.rising) {
        if (this.clip === 'sit' && this.rising) { this.actions.sit!.timeScale = 1; this.rising = false; if (want === 'sit') { /* sit down again from where it was */ } else this.switchTo(want); }
        else this.switchTo(want);
      }
    } else if (inSit && !this.rising) this.rise();
    else if (this.rising) {
      if (this.actions.sit!.time <= 0.03) { this.rising = false; this.switchTo(m.howl && this.actions.roar ? 'roar' : canineGaitFor(m.speed, this.spec, this.gait)); }
    } else {
      const want: CanineClip = m.howl && this.actions.roar ? 'roar' : canineGaitFor(m.speed, this.spec, this.gait);
      if (want !== this.clip && this.actions[want]) this.switchTo(want);
    }
    const a = this.actions[this.clip];
    if (a && !this.rising) a.timeScale = LOOPING.includes(this.clip) && this.clip !== 'idle' ? canineTimeScale(this.clip as CanineGait, m.speed, this.spec) : 1;
    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    for (const s of this.skinned) s.skeleton.dispose();
    for (const mat of this.materials) mat.dispose();
    this.root.removeFromParent();
  }
}
