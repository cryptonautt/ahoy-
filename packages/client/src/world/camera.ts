// Third-person chase camera (smooth follow behind the player's ship, drag orbit, wheel / pinch zoom), a closer
// free-orbit follow for your swimmer/boarder, and the slow lobby orbit. Pointer input is read on window so it still
// works when the UI layer covers the canvas, but only for gestures that start on the world (not on UI widgets or the
// touch controls). One pointer orbits; two world pointers pinch-zoom (a finger held on the touch stick never counts).
import * as THREE from 'three';
import { wrapAngle } from '@ahoy/shared';
import { waveHeight } from './waves';

export interface FollowTarget { x: number; z: number; heading: number; length: number }

const PITCH_MIN = 0.06;
const PITCH_MAX = 1.3;
const SWIM_DIST = 13;
const SWIM_MIN = 5;
const SWIM_MAX = 90;

export class CameraRig {
  private target = new THREE.Vector3();
  private yaw = 0;
  private yawOffset = 0;
  private pitch = 0.3;
  private dist = 40;
  private distTarget = 40;
  private distLen = -1;
  private snap = true;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private desired = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private mode: 'ship' | 'swimmer' | 'lobby' = 'lobby';
  private freeBase = 0;
  private shipDistTarget = -1;
  private swimDistTarget = SWIM_DIST;
  private closeView = false;

  /** Alternate between a close stern view and the tactical chase camera. */
  toggleView(): void {
    this.closeView = !this.closeView;
    if (this.mode !== 'ship' || this.distLen < 0) return;
    this.distTarget = this.closeView ? 8 + this.distLen * 0.95 : this.distLen * 2.3 + 22;
    this.pitch = this.closeView ? 0.28 : 0.3;
    this.yawOffset = 0;
    this.clampDist();
  }

  constructor(private camera: THREE.PerspectiveCamera, private host: HTMLElement, private interactive: () => boolean) {
    window.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('blur', () => { this.pointers.clear(); });
  }

  /** Next update jumps straight to the desired framing (mode switch / new ship). */
  resetNext(): void { this.snap = true; }

  /** Horizontal camera forward (unit, world XZ) — for camera-relative swimming. */
  forwardXZ(): { x: number; z: number } {
    this.camera.getWorldDirection(this.dir);
    const l = Math.hypot(this.dir.x, this.dir.z) || 1;
    return { x: this.dir.x / l, z: this.dir.z / l };
  }

  get dragging(): boolean { return this.pointers.size > 0; }

  private isWorldTarget(t: EventTarget | null): boolean {
    if (!(t instanceof Element)) return false;
    if (this.host.contains(t)) return true;
    return t === document.body || t === document.documentElement || t.id === 'ui' || t.id === 'tutorial';
  }

  private onDown = (e: PointerEvent): void => {
    if (!this.interactive() || e.button !== 0 || !this.isWorldTarget(e.target)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) this.pinchDist = this.spread();
  };

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  private onMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this.pointers.size >= 2) {
      const d = this.spread();
      if (this.pinchDist > 10 && d > 10) {
        this.distTarget *= this.pinchDist / d;
        this.clampDist();
      }
      this.pinchDist = d;
      return;
    }
    this.yawOffset = wrapAngle(this.yawOffset - dx * 0.006);
    this.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.pitch + dy * 0.004));
  };

  private onUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 2) this.pinchDist = this.spread();
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.interactive() || !this.isWorldTarget(e.target)) return;
    const d = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    this.distTarget *= Math.exp(Math.max(-300, Math.min(300, d)) * 0.0012);
    this.clampDist();
  };

  private clampDist(): void {
    if (this.mode === 'swimmer') {
      this.distTarget = Math.max(SWIM_MIN, Math.min(SWIM_MAX, this.distTarget));
      return;
    }
    const L = Math.max(8, this.distLen);
    this.distTarget = Math.max(this.closeView ? 7 + L * 0.85 : 8 + L * 0.9, Math.min(260, this.distTarget));
  }

  private place(t: number): void {
    const cp = Math.cos(this.pitch);
    this.desired.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    );
    const floor = waveHeight(this.desired.x, this.desired.z, t) + (this.mode === 'swimmer' ? 1.4 : 2.2);
    if (this.desired.y < floor) this.desired.y = floor;
    this.camera.position.copy(this.desired);
    this.camera.lookAt(this.target);
  }

  /** Chase the player's ship. */
  follow(p: FollowTarget, dt: number, t: number): void {
    if (this.mode === 'swimmer') {
      // Back aboard: restore the ship zoom and swing back behind the ship.
      this.swimDistTarget = this.distTarget;
      this.mode = 'ship';
      if (this.shipDistTarget > 0) this.distTarget = this.shipDistTarget;
      this.yawOffset = 0;
    }
    this.mode = 'ship';
    if (p.length !== this.distLen) {
      // New ship size: reset to a sensible default framing.
      this.distLen = p.length;
      this.distTarget = this.closeView ? 8 + p.length * 0.95 : p.length * 2.3 + 22;
      this.clampDist();
      if (this.snap) this.dist = this.distTarget;
    }
    const tx = p.x, ty = 2.5 + p.length * 0.12, tz = p.z;
    const desiredYaw = p.heading + Math.PI + this.yawOffset;
    if (this.snap) {
      this.target.set(tx, ty, tz);
      this.yaw = desiredYaw;
      this.dist = this.distTarget;
      this.pitch = this.closeView ? 0.28 : 0.3;
      this.yawOffset = 0;
      this.snap = false;
    } else {
      const kt = 1 - Math.exp(-dt * 9);
      this.target.x += (tx - this.target.x) * kt;
      this.target.y += (ty - this.target.y) * kt;
      this.target.z += (tz - this.target.z) * kt;
      this.yaw += wrapAngle(desiredYaw - this.yaw) * (1 - Math.exp(-dt * (this.dragging ? 14 : 3)));
      this.dist += (this.distTarget - this.dist) * (1 - Math.exp(-dt * 6));
    }
    this.place(t);
  }

  /**
   * Follow your swimmer/boarder: closer zoom, and yaw changes only with the player's orbit. (Auto-aligning behind
   * the swimmer's heading would feed back into camera-relative swim input and spiral.)
   */
  followSwimmer(p: { x: number; y: number; z: number }, dt: number, t: number, initialYaw?: number, minPitch?: number): void {
    if (this.mode !== 'swimmer') {
      if (this.mode === 'ship') this.shipDistTarget = this.distTarget;
      // Coming from the ship view: keep the current look direction. Fresh (e.g. reconnect while overboard): look the
      // way the home ship faces, if known.
      if (this.mode !== 'ship' && initialYaw !== undefined) { this.yaw = initialYaw; this.yawOffset = 0; }
      this.mode = 'swimmer';
      this.freeBase = this.yaw - this.yawOffset;
      this.distTarget = this.swimDistTarget;
      this.clampDist();
    }
    const ty = p.y + 1.6;
    const desiredYaw = this.freeBase + this.yawOffset;
    if (this.snap) {
      this.target.set(p.x, ty, p.z);
      this.yaw = desiredYaw;
      this.dist = this.distTarget;
      this.pitch = 0.32;
      this.snap = false;
    } else {
      const kt = 1 - Math.exp(-dt * 7);
      this.target.x += (p.x - this.target.x) * kt;
      this.target.y += (ty - this.target.y) * kt;
      this.target.z += (p.z - this.target.z) * kt;
      this.yaw += wrapAngle(desiredYaw - this.yaw) * (1 - Math.exp(-dt * 14));
      this.dist += (this.distTarget - this.dist) * (1 - Math.exp(-dt * 4));
      // Climbing / on an enemy deck: look down a little more so the hull and bulwarks don't block the view.
      if (minPitch !== undefined && this.pitch < minPitch && !this.dragging) this.pitch += (minPitch - this.pitch) * (1 - Math.exp(-dt * 2));
    }
    this.place(t);
  }

  /** Hold position looking at the last target (e.g. own ship gone but still at sea), slowly drifting. */
  idle(dt: number, t: number): void {
    this.yaw += dt * 0.04;
    this.place(t);
  }

  /**
   * Lobby backdrop: slow orbit around a moored ship. With `centerYaw` the camera sways within an arc around
   * that direction (keeps the lighthouse island behind the ship instead of flying through it); otherwise it circles.
   */
  orbit(cx: number, cz: number, length: number, dt: number, t: number, centerYaw?: number, subject?: { x: number; y: number; z: number } | null): void {
    if (subject) { this.showcase(subject, length, dt, t, centerYaw ?? 0); return; }
    this.mode = 'lobby';
    this.shipDistTarget = -1;
    this.swimDistTarget = SWIM_DIST;
    const ty = 3 + length * 0.18;
    const d = length * 2.4 + 30;
    const swayYaw = centerYaw === undefined ? null : centerYaw + Math.sin(t * 0.045) * 0.95;
    if (this.snap) {
      this.target.set(cx, ty, cz);
      this.dist = d;
      this.yaw = swayYaw ?? 0.6;
      this.snap = false;
      this.distLen = -1;
    }
    if (swayYaw !== null) this.yaw += wrapAngle(swayYaw - this.yaw) * (1 - Math.exp(-dt * 1.5));
    else this.yaw += dt * 0.06;
    this.target.x += (cx - this.target.x) * (1 - Math.exp(-dt * 2));
    this.target.z += (cz - this.target.z) * (1 - Math.exp(-dt * 2));
    this.target.y = ty;
    this.dist += (d - this.dist) * (1 - Math.exp(-dt * 2));
    this.pitch = 0.2 + Math.sin(t * 0.07) * 0.05;
    this.place(t);
  }

  /**
   * Lobby showcase (K4): frame your captain standing on the moored ship — close enough that the figure reads in the
   * open window between the lobby panels (≥1280 px) and on a 390 px phone, with a gentle sway around `centerYaw`.
   */
  private showcase(s: { x: number; y: number; z: number }, length: number, dt: number, t: number, centerYaw: number): void {
    this.mode = 'lobby';
    this.shipDistTarget = -1;
    this.swimDistTarget = SWIM_DIST;
    const d = 9 + length * 0.17;
    const yaw = centerYaw + Math.sin(t * 0.05) * 0.26;
    const pitch = 0.16 + Math.sin(t * 0.07) * 0.03;
    if (this.snap) {
      this.target.set(s.x, s.y, s.z);
      this.dist = d;
      this.yaw = yaw;
      this.pitch = pitch;
      this.snap = false;
      this.distLen = -1;
    }
    const k = 1 - Math.exp(-dt * 2);
    this.yaw += wrapAngle(yaw - this.yaw) * (1 - Math.exp(-dt * 1.5));
    this.target.x += (s.x - this.target.x) * k;
    this.target.y += (s.y - this.target.y) * k;
    this.target.z += (s.z - this.target.z) * k;
    this.dist += (d - this.dist) * k;
    this.pitch += (pitch - this.pitch) * k;
    this.place(t);
  }

  /** Point on the water the camera is focused on (drives the ocean patch center). */
  get focus(): THREE.Vector3 { return this.target; }
}
