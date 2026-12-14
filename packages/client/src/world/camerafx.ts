// Camera feel (game-aa): short decaying screen shake and a tiny FOV kick for combat events, applied on top of
// whatever the camera rig produced this frame and removed again right after the frame is rendered — so it composes
// with any camera mode (chase, swimmer, lobby, future first-person) and never feeds back into the rig.
//
//   your ship fires        light jolt + small FOV widen
//   your ship is hit       stronger jolt (scaled by damage) + small FOV punch-in
//   your ship sinks        heavy jolt
//   nearby enemy broadside / hit / sinking: distance-attenuated light jolt
//
// Shake follows the "trauma" model: events add trauma (0..1), trauma decays linearly, displacement ∝ trauma². The
// offset is angular (scaled by the camera's distance to its focus point), so it reads the same at 15 m or 130 m.
// Respects `prefers-reduced-motion: reduce` (live): no shake and no FOV kick.
import * as THREE from 'three';
import type { GameEvent } from '@ahoy/shared';
import { worldShake } from './camera-shake';

/** Peak angular displacement (radians) at trauma = 1. */
const MAX_ANGLE = 0.03;
/** Trauma lost per second. */
const DECAY = 1.6;
/** Enemy events further than this (m) from the camera focus are ignored. */
const NEAR_RANGE = 170;
/** Other ships' events can never push trauma above this, so a crowded battle stays a light tremor, not a constant shake. */
const ENEMY_CAP = 0.3;

interface Pending { at: number; trauma: number; kick: number; own: boolean }

export interface CameraFxContext {
  ownShipId: string | null;
  playerId: string | null;
  /** Where the camera is looking (≈ your ship), world XZ. */
  focus: { x: number; z: number };
}

export class CameraFx {
  private trauma = 0;
  /** Current FOV offset (degrees) and the decaying target it chases (short attack, smooth release). */
  private kick = 0;
  private kickTarget = 0;
  private pending: Pending[] = [];
  private reduced = false;
  private seed = Math.random() * 100;
  private time = 0;
  private applied = false;
  private savedPos = new THREE.Vector3();
  private savedFov = 0;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();

  constructor() {
    try {
      const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      if (mq) {
        this.reduced = mq.matches;
        mq.addEventListener?.('change', (e) => { this.reduced = e.matches; if (e.matches) this.clear(); });
      }
    } catch { /* no matchMedia: keep motion on */ }
  }

  get enabled(): boolean { return !this.reduced; }

  /** Current shake trauma 0..1 (for tests / debugging). */
  get level(): number { return this.trauma; }

  clear(): void { this.trauma = 0; this.kick = 0; this.kickTarget = 0; this.pending.length = 0; }

  /** Queue the camera response to a game event; `delayMs` matches the effect queue so the jolt lands with the flash. */
  push(ev: GameEvent, ctx: CameraFxContext, now: number, delayMs: number): void {
    if (this.reduced) return;
    const own = ctx.ownShipId;
    const near = (x: number, z: number) => {
      const d = Math.hypot(x - ctx.focus.x, z - ctx.focus.z);
      const a = Math.max(0, 1 - d / NEAR_RANGE);
      return a * a;
    };
    let trauma = 0, kick = 0, mine = true;
    switch (ev.e) {
      case 'cannon_fired':
        if (own && ev.shipId === own) { trauma = ev.side === 'bow' ? 0.22 : 0.32; kick = ev.side === 'bow' ? 0.6 : 1.0; }
        else { trauma = 0.24 * near(ev.x, ev.z); mine = false; }
        break;
      case 'hit':
        if (own && ev.shipId === own) { trauma = Math.min(0.62, 0.36 + ev.damage * 0.012); kick = -0.9; }
        else { trauma = 0.12 * near(ev.x, ev.z); mine = false; }
        break;
      case 'ship_sunk':
        if (own && ev.shipId === own) { trauma = 0.9; kick = -1.4; }
        else { trauma = 0.45 * near(ev.x, ev.z); mine = false; }
        break;
      case 'swimmer_hit':
        if (ctx.playerId && ev.playerId === ctx.playerId) { trauma = 0.4; kick = -0.6; }
        break;
      default: return;
    }
    if (trauma < 0.02 && kick === 0) return;
    this.pending.push({ at: now + delayMs, trauma, kick, own: mine });
  }

  update(now: number, dt: number): void {
    this.time += dt;
    if (this.pending.length) {
      for (let i = this.pending.length - 1; i >= 0; i--) {
        const p = this.pending[i];
        if (p.at > now) continue;
        this.trauma = p.own ? Math.min(1, this.trauma + p.trauma) : Math.max(this.trauma, Math.min(ENEMY_CAP, this.trauma + p.trauma));
        this.kickTarget += p.kick;
        this.pending.splice(i, 1);
      }
    }
    this.trauma = Math.max(0, this.trauma - DECAY * dt);
    // World shakes (the Mound's eruption, camera-shake.ts): the strongest live source holds the trauma up while it lasts.
    if (!this.reduced) this.trauma = Math.max(this.trauma, worldShake.level(dt));
    this.kickTarget = THREE.MathUtils.clamp(this.kickTarget, -2.5, 2.5) * Math.exp(-dt * 7);
    this.kick += (this.kickTarget - this.kick) * (1 - Math.exp(-dt * 28));
    if (Math.abs(this.kick) < 1e-3 && Math.abs(this.kickTarget) < 1e-3) this.kick = this.kickTarget = 0;
  }

  /**
   * Offset the camera for this frame only: position shake in the camera's right/up plane and an FOV delta on the
   * current FOV. Must be paired with restore() after rendering.
   */
  apply(camera: THREE.PerspectiveCamera, focus: THREE.Vector3): void {
    this.applied = false;
    if (this.reduced || (this.trauma <= 0 && this.kick === 0)) return;
    this.applied = true;
    this.savedPos.copy(camera.position);
    this.savedFov = camera.fov;
    if (this.trauma > 0) {
      const s = this.trauma * this.trauma * MAX_ANGLE * Math.max(4, camera.position.distanceTo(focus));
      const t = this.time + this.seed;
      // Sum of incommensurate sines: smooth, non-repeating, zero-mean noise at a "cannon jolt" frequency.
      const nx = Math.sin(t * 61.3) * 0.6 + Math.sin(t * 37.1 + 1.7) * 0.4;
      const ny = Math.sin(t * 53.9 + 0.6) * 0.6 + Math.sin(t * 29.3 + 2.9) * 0.4;
      camera.updateMatrixWorld();
      this.right.setFromMatrixColumn(camera.matrixWorld, 0);
      this.up.setFromMatrixColumn(camera.matrixWorld, 1);
      camera.position.addScaledVector(this.right, nx * s).addScaledVector(this.up, ny * s * 0.8);
    }
    if (this.kick !== 0) {
      camera.fov = this.savedFov + this.kick;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  /** Undo apply(): the next frame's camera code (and anything after rendering, e.g. labels) sees the rig's camera. */
  restore(camera: THREE.PerspectiveCamera): void {
    if (!this.applied) return;
    this.applied = false;
    camera.position.copy(this.savedPos);
    if (camera.fov !== this.savedFov) {
      camera.fov = this.savedFov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }
}
