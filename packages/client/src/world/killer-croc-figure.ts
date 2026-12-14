// The Hushwater cave guard ('croc_brute', kit.animal 'killer_croc') as a combat enemy: the upright Killer Croc (killer-croc.ts: KillerCrocRig, clips by
// ground speed and by action) drawn at kit scale 2.4. Like CrocFigure it implements the slice of Character that EnemyViews uses, plus drive() and
// telegraph(). The server decides; this plays and decorates:
//   * attack ids -> clips (overhead_slam / sweeping_haymaker / backhand -> swing_overhead / swing_sweep / swing_backhand), the wind-up stretched so the
//     clip's impact lands exactly when the server strikes (hushwater-fight.ts actionClipTime);
//   * the blow's weight: dust ring + puff + stone chips and a camera shake for the slam, an arc of dust for the haymaker, a puff for the backhand;
//   * a roar the first time it notices someone, a hurt flinch on a stagger, the dead clip (then the body stays), footstep dust with a tiny tremor.
// The model loads lazily with a dynamic import (so the 2 MB asset and the rig code are only fetched on Hushwater); until it arrives, and in tests, the
// figure is an empty group.
import * as THREE from 'three';
import type { AiState } from '@ahoy/shared';
import type { Pose } from './characters';
import type { Quality } from '../state/store';
import type { DustFx } from './hushwater-fx';
import { actionClipTime, actionFinished, killerPace, shakeOf, swingFor, timingOf, type ClipTiming, type KillerAction } from './hushwater-fight';
import type { FigureDrive } from './croc-figure';

export const KILLER_CROC_URL = '/models/animals/killer-croc.glb';
/** What the rig accepts per frame (killer-croc.ts KillerCrocRig.update). */
export interface KillerRigLike { root: THREE.Object3D; setLod?(distance: number): unknown; update(dt: number, o: { speed: number; action: KillerAction; actionT: number }): void; dispose(): void }
export interface KillerKit { rig: new (asset: never, scale: number, quality: Quality) => KillerRigLike; asset: unknown; clips: unknown; /** Height (m) of the model at the rig's scale 1. */ heightM: number }
/** Hooks the host (EnemyViews) gives its guards. */
export interface KillerEnv { fx(): DustFx; shake(amp: number, x: number, z: number): void; /** Where the viewer stands (for the rig's LOD). */ viewer?(): { x: number; z: number } | null }

let kitPromise: Promise<KillerKit | null> | null = null;
let warned = false;
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';
/** Load the Killer Croc module and its asset once per page (shared by every guard and Gorgath). Never rejects. */
export function loadKillerKit(): Promise<KillerKit | null> {
  kitPromise ??= (async () => {
    if (!canFetch()) return null;
    const mod = await import('./killer-croc') as unknown as Record<string, unknown>;
    const url = (mod.KILLER_CROC_URL as string | undefined) ?? KILLER_CROC_URL;
    const asset = await (mod.loadKillerCroc as (u: string) => Promise<unknown>)(url);
    if (!asset) return null;
    return { rig: mod.KillerCrocRig as KillerKit['rig'], asset, clips: mod.KILLER_CROC_CLIPS, heightM: (mod.KILLER_CROC_HEIGHT_M as number | undefined) ?? 2.4 };
  })().catch(err => { if (!warned) { warned = true; console.warn('[killer-croc] failed to load; the guards will not be drawn.', err); } return null; });
  return kitPromise;
}
/** Forget the loaded kit (tests). */
export function resetKillerKit(): void { kitPromise = null; warned = false; }

export class KillerCrocFigure {
  readonly root = new THREE.Group();
  height: number;
  private rig: KillerRigLike | null = null;
  private kit: KillerKit | null = null;
  private drive_: FigureDrive = { state: 'idle', vel: 0, groundY: 0 };
  private attack: { id: string; action: KillerAction; windup: number; t: number; hit: boolean; timing: ClipTiming } | null = null;
  private hurt = -1; private dying = -1; private roar = -1; private roared = false; private flash = 0; private step = 0; private disposed = false;
  private mats: THREE.MeshStandardMaterial[] = [];
  /** What the figure is showing now (tests / debugging). */
  readonly look = { action: 'none' as KillerAction, actionT: 0, speed: 0 };

  constructor(readonly scale: number, private quality: Quality, private env: KillerEnv | null = null) {
    this.root.name = 'killer-croc';
    this.height = 1.0 * scale;
    void loadKillerKit().then(k => { if (k && !this.disposed) this.build(k); });
  }
  /** Attach the rig (also called directly by tests). */
  build(kit: KillerKit): void {
    this.kit = kit;
    const rig = new kit.rig(kit.asset as never, this.scale / kit.heightM, this.quality);   // the rig's scale is relative: 1 = 2.4 m
    this.rig = rig; this.root.add(rig.root);
    rig.root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; const s = m.material as THREE.MeshStandardMaterial; if (s && 'emissive' in s) { const c = s.clone(); this.mats.push(c); m.material = c; } } });
    this.height = kit.heightM * (this.scale / kit.heightM);   // = the kit scale: the model is 2.4 m at rig scale 1
  }
  private timing(a: Exclude<KillerAction, 'none'>): ClipTiming { return timingOf(this.kit?.clips, a); }

  // ───────── the slice of Character that EnemyViews uses ─────────
  setWeapon(): void { /* bare-handed */ }
  play(pose: Pose, _sec = 0, _hold = false): void {
    if (pose === 'fall') { if (this.dying < 0) { this.dying = 0; this.attack = null; } }
    else if (pose === 'stagger' && this.dying < 0) { this.hurt = 0; this.attack = null; }
  }
  stopPlay(): void { this.dying = -1; this.hurt = -1; this.attack = null; this.roar = -1; }
  playing(): Pose | null { return this.dying >= 0 ? 'fall' : this.hurt >= 0 ? 'stagger' : this.attack ? 'slash' : null; }
  setPose(_p: Pose): void { /* the rig follows speed and action */ }
  setFlash(v: number): void { this.flash = v; }
  drive(d: FigureDrive): void { this.drive_ = d; }
  telegraph(id: string, windup: number): void {
    if (this.dying >= 0) return;
    const action = swingFor(id); if (!action || action === 'roar') return;
    this.hurt = -1; this.roar = -1;
    this.attack = { id, action, windup: Math.max(0.1, windup), t: 0, hit: false, timing: this.timing(action as Exclude<KillerAction, 'none'>) };
  }

  update(dt: number, _t: number): void {
    if (this.disposed) return;
    const d = this.drive_;
    let action: KillerAction = 'none', actionT = 0;
    if (this.dying >= 0) {
      this.dying += dt; action = 'dead'; actionT = Math.min(this.dying, this.timing('dead').duration);
    } else if (this.attack) {
      const a = this.attack; a.t += dt;
      action = a.action; actionT = actionClipTime(a.t, a.windup, a.timing);
      if (!a.hit && a.t >= a.windup) { a.hit = true; this.impact(a.id); }
      if (actionFinished(a.t, a.windup, a.timing)) this.attack = null;
    } else if (this.hurt >= 0) {
      this.hurt += dt; const tm = this.timing('hurt'); action = 'hurt'; actionT = this.hurt; if (this.hurt >= tm.duration) this.hurt = -1;
    } else {
      // the first time it notices someone it roars (while it stands still in its alert state)
      if (!this.roared && (d.state === 'alert' || d.state === 'approach')) { this.roared = true; this.roar = 0; }
      if (this.roar >= 0) {
        this.roar += dt; const tm = this.timing('roar');
        if (this.roar >= Math.min(tm.duration, 1.8) || d.state === 'idle') this.roar = -1; else { action = 'roar'; actionT = this.roar; }
      }
    }
    const speed = action === 'none' ? killerPace(d.vel) : 0;
    this.look.action = action; this.look.actionT = actionT; this.look.speed = speed;
    const vw = this.env?.viewer?.(); if (vw) this.rig?.setLod?.(Math.hypot(vw.x - this.root.position.x, vw.z - this.root.position.z));
    this.rig?.update(dt, { speed, action, actionT });
    // footsteps: dust and a tremor at every stride
    if (action === 'none' && d.vel > 0.5 && this.env) {
      this.step -= dt * d.vel;
      if (this.step <= 0) { this.step = 1.5 * this.scale / 2.4; const p = this.root.position; this.env.fx().puff(p.x, p.y, p.z, { count: 3, spread: 0.9, size: 0.7, opacity: 0.32, life: 0.8 }, p.x * 3.1 + p.z); this.env.shake(0.05, p.x, p.z); }
    }
    for (const m of this.mats) { m.emissive.setRGB(this.flash * 6, this.flash * 6, this.flash * 6); m.emissiveIntensity = this.flash > 0 ? 1 : 0; }
  }
  /** The blow lands (the server's strike): dust, chips and a shake at the point his fists reach. */
  private impact(id: string): void {
    if (!this.env) return;
    const fx = this.env.fx(), p = this.root.position, yaw = this.root.rotation.y, s = this.scale / 2.4;
    const reach = (id === 'overhead_slam' ? 2.4 : id === 'sweeping_haymaker' ? 1.8 : 1.6) * s;
    const x = p.x + Math.sin(yaw) * reach, z = p.z + Math.cos(yaw) * reach, seed = x * 1.7 + z;
    if (id === 'overhead_slam') {
      fx.ring(x, p.y, z, 0.6, 4.2 * s, 0.55); fx.puff(x, p.y, z, { count: 12, spread: 3.2, size: 1.1, life: 1.2 }, seed); fx.chips(x, p.y, z, this.quality === 'low' ? 0 : 10, 5, seed);
    } else if (id === 'sweeping_haymaker') {
      fx.arc(p.x, p.y, p.z, yaw, 1.2 * s, 4.6 * s, 0.4); fx.puff(x, p.y, z, { count: 7, spread: 2.4, size: 0.9, up: 0.5 }, seed);
    } else fx.puff(x, p.y, z, { count: 5, spread: 1.6, size: 0.7, up: 0.4, life: 0.8 }, seed);
    this.env.shake(shakeOf(id) * 0.8, p.x, p.z);
  }
  dispose(): void {
    this.disposed = true;
    this.rig?.dispose();
    for (const m of this.mats) m.dispose();
    this.root.removeFromParent();
  }
}
export type { AiState };
