// The server's chimpanzees, gorillas and silverbacks (enemies-view.ts) drawn with the knuckle-walking PrimateRig (primates.ts): the
// same skinned body and gait as the old roaming troops, driven by the enemy snapshots and combat events instead of a client brain.
//   calm        an amble at the server's speed (speed-synced stride, hunched, swaying); standing still it breathes, looks about, now and then
//               scratches its chest;
//   notice      first sight of you (calm -> alert/approach): it rears up and beats its chest for a second;
//   chase       the run gait at chase speed (the animator switches by speed);
//   telegraph   'grab': the nearest arm (both for a gorilla) rears back, the body leans back; at the strike the arm lunges, the hand opens
//               wide, then closes, and is pulled to the chest (chimp, shrieking) or shoved (gorilla); 'pound' (gorilla): rears up and
//               slams both fists down with a puff of dust and a camera shake; 'leap' (chimp): crouches, springs in an arc (the body is lifted
//               off the ground) and clutches; 'charge' (gorilla): rears up drumming its chest, then bulldozes forward kicking up dust. The timings come from the archetype's attack numbers;
//   hit         white-red flash; a stagger recoils; death slumps forward with the arms trailing, held, then fades.
// It stands in for a Character in EnemyViews (root, height, setWeapon, play, stopPlay, playing, setPose, update, dispose) plus drive/telegraph/setFlash.
import * as THREE from 'three';
import { ENEMIES, type AiState } from '@ahoy/shared';
import type { Pose } from './characters';
import type { Quality } from '../state/store';
import type { DustFx } from './hushwater-fx';
import { loadPrimateAsset, PrimateRig, type PrimateAsset } from './primates';
import type { PoseName } from './primate-gait';
import type { Species } from './primate-rig';
import { attackFx, attackDuration, chargeEndAt, chargeRunning, deathOpacity, leapHop, newFx, poundImpactAt, slumpFx, DISPLAY_SEC, type AttackTimes, type PrimateAttack, type PrimateFx, type PrimateKind } from './primate-fight';
import { publishSolid, removeSolid } from './animal-solids';

export type PrimateArchetype = 'chimp' | 'gorilla' | 'silverback';
export const isPrimateArchetype = (a: string): a is PrimateArchetype => a === 'chimp' || a === 'gorilla' || a === 'silverback';

/** "Make the gorillas bigger": gorillas and the silverback are drawn this much larger than the server's kit.scale (chimps as is). */
export const GORILLA_RENDER = 1.2;
/** Rig scale (the old roaming gorillas were 0.74..1.15): chimp 1, gorilla 1.5 x 1.2 = 1.8 (shoulders ~1.6 m), silverback 1.75 x 1.2 = 2.1. */
export function primateRenderScale(a: PrimateArchetype, guard = false): number {
  const k = ENEMIES[a].kit.scale;
  return (a === 'chimp' ? k : k * GORILLA_RENDER) * (guard ? (a === 'chimp' ? GUARD_RENDER.chimp : GUARD_RENDER.ape) : 1);
}
/** The Mound's honour guard (server ids contain ':guard:') is drawn bigger so it towers over the roaming troops: gorillas and silverbacks 1.4x on top of GORILLA_RENDER (silverback rig scale 2.1 x 1.4 = 2.94), chimps 1.25x. */
export const GUARD_RENDER = { ape: 1.4, chimp: 1.25 } as const;
export const isGuardId = (id: string): boolean => id.includes(':guard:');
export const primateSpecies = (a: PrimateArchetype): Species => (a === 'chimp' ? 'chimpanzee' : 'gorilla');
/** Top of the head on all fours per unit of rig scale (measured on the rig: chimpanzee 0.79, gorilla 1.17), + a little for the health bar. */
export const primateHeight = (a: PrimateArchetype, guard = false): number => (a === 'chimp' ? 0.79 : 1.17) * primateRenderScale(a, guard) + 0.15;
/** Footprint radius (m) of the solid body the player cannot walk through. */
export const primateBodyRadius = (a: PrimateArchetype, guard = false): number => (a === 'chimp' ? 0.42 * (guard ? GUARD_RENDER.chimp : 1) : 0.42 * primateRenderScale(a, guard));

/** The animal's own idle: stands, looks about, now and then scratches (chimp) or sits (gorilla); deterministic per seed. */
export function idlePoseAt(t: number, seed: number, species: Species): PoseName {
  const cycle: [PoseName, number][] = [['stand', 3.5], ['look', 4], ['stand', 2.5], [species === 'chimpanzee' ? 'scratch' : 'sit', 5], ['look', 3.5]];
  const total = cycle.reduce((n, c) => n + c[1], 0);
  let u = ((t + (seed % 17) * 1.7) % total + total) % total;
  for (const [p, d] of cycle) { if (u < d) return p; u -= d; }
  return 'stand';
}
/** The attack numbers of an archetype for an attack id, with the telegraph's windup. */
export function attackTimes(a: PrimateArchetype, id: string, windup?: number): AttackTimes | null {
  const at = ENEMIES[a].attacks.find(x => x.id === id);
  if (!at) return null;
  return { windup: windup && windup > 0 ? windup : at.windupSec, active: at.activeSec, recover: at.recoverSec };
}

export interface PrimateEnv {
  asset?: Promise<PrimateAsset | null>;
  ground: (x: number, z: number) => number;
  fx?: () => DustFx;
  shake?: (amp: number, x: number, z: number) => void;
  viewer?: () => { x: number; z: number } | null;
}
export interface DriveInput { state: AiState; vel: number; groundY: number; attackId?: string; windup?: number }

let serial = 0;
export class PrimateFigure {
  readonly root = new THREE.Group();
  readonly height: number;
  readonly species: Species;
  readonly renderScale: number;
  rig: PrimateRig | null = null;
  /** Debug/test readouts. */
  mode: 'calm' | 'display' | 'attack' | 'stagger' | 'dead' = 'calm';
  attack: { kind: PrimateAttack; t: number; T: AttackTimes; arm: 0 | 1; impact: boolean; dust: number } | null = null;
  /** Height (m) the body is lifted off the ground this frame (the chimp's leap). */
  hop = 0;
  lastPose: PoseName = 'stand';
  fxNow: PrimateFx = newFx();
  private disposed = false;
  private seed: number;
  private key: string;
  private state: AiState = 'idle';
  private prevState: AiState = 'idle';
  private vel = 0; private speed = 0; private turn = 0; private prevYaw: number | null = null;
  private flash = 0;
  private stagger = 0;
  private displayT = 0;
  private idleT = 0;
  private deadT = -1;
  private pendingDt = 0; private frame = 0;
  private opacityNow = 1;

  constructor(readonly archetype: PrimateArchetype, seed: number, private env: PrimateEnv, quality: Quality = 'medium', readonly guard = false) {
    this.species = primateSpecies(archetype);
    this.renderScale = primateRenderScale(archetype, guard);
    this.height = primateHeight(archetype, guard);
    this.seed = seed;
    this.key = `enemy-primate:${++serial}`;
    this.root.name = `primate-${archetype}`;
    void (env.asset ?? loadPrimateAsset()).then(a => {
      if (this.disposed || !a) return;
      this.rig = new PrimateRig(a, { species: this.species, seed, scale: this.renderScale, silverback: archetype === 'silverback', shadows: quality === 'high' });
      this.rig.root.rotation.set(0, 0, 0);
      this.root.add(this.rig.root);
      this.applyOpacity();
    });
  }

  // ── the slice of Character that EnemyViews uses ──
  setWeapon(): void { /* nothing to hold */ }
  setPose(_p: Pose): void { /* driven by the AI state through drive() */ }
  play(pose: Pose, _sec: number, _hold = false): void {
    if (pose === 'fall') { if (this.deadT < 0) this.deadT = 0; this.mode = 'dead'; this.attack = null; this.hop = 0; }
    else if (pose === 'stagger' && this.deadT < 0) { this.stagger = 0.55; this.attack = null; this.hop = 0; }
  }
  stopPlay(): void { if (this.deadT >= 0) { this.deadT = -1; this.mode = 'calm'; this.opacityNow = 1; this.applyOpacity(); this.root.visible = true; } }
  playing(): Pose | null { return this.deadT >= 0 ? 'fall' : this.stagger > 0 ? 'stagger' : this.attack ? 'slash' : null; }

  drive(d: DriveInput): void {
    this.vel = d.vel; this.state = d.state;
    if (this.deadT >= 0 || d.state === 'dead') return;
    if (d.state === 'attack' && !this.attack && (d.windup ?? 0) > 0 && d.attackId) this.telegraph(d.attackId, d.windup!);   // a missed event: start from the snapshot
  }
  /** The server announced a swing (combat_telegraph). */
  telegraph(id: string, windup: number): void {
    if (this.deadT >= 0) return;
    const gorilla = this.species === 'gorilla';
    const kind: PrimateAttack | null = id === 'grab' ? 'grab' : id === 'pound' && gorilla ? 'pound' : id === 'leap' && !gorilla ? 'leap' : id === 'charge' && gorilla ? 'charge' : null;
    if (!kind) return;
    const T = attackTimes(this.archetype, id, windup);
    if (!T) return;
    // the arm nearest the target (+x is the animal's left)
    const tg = this.env.viewer?.(), h = this.root.rotation.y;
    const lat = tg ? (tg.x - this.root.position.x) * Math.cos(h) - (tg.z - this.root.position.z) * Math.sin(h) : 0;
    this.attack = { kind, t: 0, T, arm: lat >= 0 ? 0 : 1, impact: false, dust: 0 };
    this.displayT = 0;
  }
  setFlash(v: number): void { this.flash = v; this.applyFlash(); }

  private applyFlash(): void {
    const m = this.rig?.material; if (!m) return;
    const k = Math.min(1, this.flash / 0.12);
    m.emissive.setRGB(k * 0.9, k * 0.45, k * 0.4);
  }
  private applyOpacity(): void {
    const m = this.rig?.material; if (!m) return;
    const o = this.opacityNow;
    m.transparent = o < 0.999; m.opacity = o; m.depthWrite = o > 0.5; m.needsUpdate = true;
  }

  /** The overlay and pose for this frame (also used by tests). */
  private plan(dt: number): { pose: PoseName; fx: PrimateFx | null; look: { x: number; z: number } | null } {
    const tg = this.env.viewer?.() ?? null;
    const angry = this.state === 'alert' || this.state === 'approach' || this.state === 'attack' || this.state === 'reposition';
    if (this.deadT >= 0) { this.deadT += dt; this.mode = 'dead'; return { pose: 'sit', fx: slumpFx(this.deadT, this.fxNow), look: null }; }
    if (this.attack) {
      const a = this.attack; a.t += dt;
      const fx = attackFx(a.kind, this.species === 'gorilla' ? 'gorilla' : 'chimp', a.t, a.T, a.arm, this.fxNow);
      if (fx) {
        this.mode = 'attack';
        if (a.kind === 'pound' && !a.impact && a.t >= poundImpactAt(a.T)) { a.impact = true; this.impact(); }
        if (a.kind === 'leap') {
          this.hop = leapHop(a.t, a.T, 1.3 * this.renderScale);
          // landing: a small puff where the paws touch down
          if (!a.impact && a.t >= a.T.windup + a.T.active) { a.impact = true; this.impact(0.55, 0.12); }
        }
        if (a.kind === 'charge') {
          // The stampede: a trail of dust kicked up by the knuckles, then a slam to a halt.
          if (chargeRunning(a.t, a.T)) { a.dust -= dt; if (a.dust <= 0) { a.dust = 0.09; this.kick(); } }
          if (!a.impact && a.t >= chargeEndAt(a.T)) { a.impact = true; this.impact(1.2, 0.22); }
        }
        const stand = a.kind === 'pound' || (a.kind === 'charge' && a.t < a.T.windup * 0.97);
        return { pose: stand ? 'biped' : a.kind === 'charge' ? 'beat' : 'stand', fx, look: tg };
      }
      this.attack = null; this.hop = 0;
    }
    if (this.stagger > 0) {
      this.stagger -= dt; this.mode = 'stagger';
      const f = this.fxNow; f.arms[0].w = 0; f.arms[1].w = 0; f.biped = false; f.headYaw = 0;
      const b = Math.sin(Math.min(1, Math.max(0, this.stagger / 0.55)) * Math.PI);
      f.lean = -0.3 * b; f.head = -0.3 * b;
      return { pose: 'stand', fx: f, look: tg };
    }
    // the first notice: rear up and beat the chest
    const wasCalm = this.prevState === 'idle' || this.prevState === 'return' || this.prevState === 'investigate';
    if (this.displayT <= 0 && wasCalm && (this.state === 'alert' || this.state === 'approach') && this.speed < 1.2) this.displayT = DISPLAY_SEC;
    if (this.displayT > 0) {
      this.displayT -= dt;
      if (this.speed > 1.8 || this.state === 'attack') this.displayT = 0;
      else { this.mode = 'display'; return { pose: 'beat', fx: null, look: tg }; }
    }
    this.mode = 'calm';
    if (this.speed > 0.2) { this.idleT = 0; return { pose: 'stand', fx: null, look: angry ? tg : null }; }
    this.idleT += dt;
    if (angry) return { pose: 'look', fx: null, look: tg };
    return { pose: idlePoseAt(this.idleT, this.seed, this.species), fx: null, look: null };
  }

  private impact(reach = 1.5, shake = 0.3): void {
    const p = this.root.position, h = this.root.rotation.y, r = reach * this.renderScale;
    const x = p.x + Math.sin(h) * r, z = p.z + Math.cos(h) * r, y = this.env.ground(x, z);
    this.env.fx?.().puff(x, y, z, { count: 7, spread: 1.6, size: 0.8, opacity: 0.45, life: 0.9 }, x * 3.1 + z);
    this.env.shake?.(shake, x, z);
  }
  /** One clod-and-dust puff under the charging gorilla's knuckles. */
  private kick(): void {
    const p = this.root.position, y = this.env.ground(p.x, p.z);
    this.env.fx?.().puff(p.x, y, p.z, { count: 3, spread: 0.9, size: 0.55, opacity: 0.4, life: 0.7 }, p.x * 7.3 + p.z * 1.7);
    this.env.shake?.(0.08, p.x, p.z);
  }

  update(dt: number, _t: number): void {
    if (this.disposed) return;
    const yaw = this.root.rotation.y;
    if (dt > 0) {
      this.speed += (this.vel - this.speed) * (1 - Math.exp(-10 * dt));
      if (this.prevYaw !== null) { let d = yaw - this.prevYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.turn += (d / dt - this.turn) * (1 - Math.exp(-8 * dt)); }
    }
    this.prevYaw = yaw;
    const pl = this.plan(dt);
    this.prevState = this.state;
    this.lastPose = pl.pose;
    if (this.flash > 0) { this.flash = Math.max(0, this.flash - dt); this.applyFlash(); }
    // solid body (the player cannot walk through it) while alive
    if (this.deadT < 0) publishSolid(this.key, this.root.position.x, this.root.position.z, primateBodyRadius(this.archetype, this.guard)); else removeSolid(this.key);
    if (this.deadT >= 0) {
      const o = deathOpacity(this.deadT);
      if (Math.abs(o - this.opacityNow) > 0.01) { this.opacityNow = o; this.applyOpacity(); }
      this.root.visible = o > 0.02;
    }
    const rig = this.rig;
    if (!rig) return;
    // far away: every third frame
    const v = this.env.viewer?.() ?? null;
    const far = v ? Math.hypot(v.x - this.root.position.x, v.z - this.root.position.z) > 70 : false;
    this.pendingDt += dt;
    if (far && this.attack === null && ++this.frame % 3 !== 0) return;
    const step = this.pendingDt; this.pendingDt = 0;
    rig.root.position.set(0, -this.root.position.y + this.hop, 0);
    rig.update(step, { x: this.root.position.x, z: this.root.position.z, yaw, speed: this.speed, turn: this.turn, pose: pl.pose, look: pl.look, ground: this.env.ground, fx: pl.fx });
  }

  dispose(): void {
    this.disposed = true;
    removeSolid(this.key);
    this.rig?.dispose();
    this.rig = null;
    this.root.clear();
  }
}
export { attackDuration };
