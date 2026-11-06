// Third-person chase camera (smooth follow behind the player's ship, drag orbit, wheel / pinch zoom), a
// wide free-orbit follow for your swimmer/boarder, and the slow lobby orbit. Pointer input is read on window so it still
// works when the UI layer covers the canvas, but only for gestures that start on the world (not on UI widgets or the
// touch controls). One pointer orbits; two world pointers pinch-zoom (a finger held on the touch stick never counts).
// v4 Phase C: the external chase zoom reaches ~10-14 m (crew readable) and lowers its look target toward the deck as it
// closes in; `DeckCameraRig` (below) is the on-board camera (docs/v4-onboard-design.md section 1).
import * as THREE from 'three';
import { hullFreeboard, wrapAngle, type DeckLayout } from '@ahoy/shared';
import { CHARACTER_HEIGHT } from './characters';
import { waveHeight } from './waves';
import { CAMERA_STATES, damp, deckBoom, shipBoom, type CameraState } from './camera-states';

export interface FollowTarget { x: number; z: number; heading: number; length: number }

const PITCH_MIN = 0.06;
const PITCH_MAX = 1.3;
const SWIM_DIST = 48;
const SWIM_MIN = 18;
const SWIM_MAX = 280;
/** Lobby / swimmer framing FOV (deg) and position damping (s). The ship views take theirs from CAMERA_STATES. */
const FREE_FOV = 55;
const FREE_DAMPING = 0.12;
/** Wheel / pinch can trim a ship view's distance within this factor of the state's own distance. */
const ZOOM_TRIM = 1.6;

/** Closest external chase distance (m) for a hull length: 10 m on skiff/brig, ~14 m on a Sovereign (was 8 + 0.9 L). */
export function chaseMinDist(length: number): number { return Math.max(10, 6 + Math.max(8, length) * 0.2); }
/** The old minimum (8 + 0.9 L): from here inwards the look target drops from above the deck to crew chest height. */
function chaseCloseStart(length: number): number { return 8 + Math.max(8, length) * 0.9; }

/** Is this pointer/wheel target "the world" (canvas or the transparent UI root), not a UI widget? */
export function isWorldTarget(host: HTMLElement, t: EventTarget | null): boolean {
  if (!(t instanceof Element)) return false;
  if (host.contains(t)) return true;
  return t === document.body || t === document.documentElement || t.id === 'ui' || t.id === 'tutorial';
}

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
  private shipPitch = 0.3;
  private swimDistTarget = SWIM_DIST;
  /** External camera state (the on-deck state is DeckCameraRig's, selected in world/index.ts). */
  private extState: Exclude<CameraState, 'deck'> = 'overview';
  /** Damped camera position (the boom's ideal point is `desired`). */
  private pos = new THREE.Vector3();
  private fovNow = FREE_FOV;

  /** Current external state: 'overview' (wide) or 'gameplay' (close). */
  get state(): Exclude<CameraState, 'deck'> { return this.extState; }
  /** Field of view (deg) for the external views, damped toward the current state's FOV. */
  get fov(): number { return this.fovNow; }

  /** Switch between the zoomed-out overview and the zoomed-in gameplay view (smooth; resets distance, pitch and orbit). */
  setState(s: Exclude<CameraState, 'deck'>): void {
    this.extState = s;
    if (this.mode !== 'ship' || this.distLen < 0) return;
    const b = shipBoom(s, this.distLen);
    this.distTarget = b.dist;
    this.pitch = b.pitch;
    this.yawOffset = 0;
    this.clampDist();
  }

  /** Alternate between the overview and the gameplay view (kept for callers of the old close/tactical toggle). */
  toggleView(): void { this.setState(this.extState === 'overview' ? 'gameplay' : 'overview'); }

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

  private isWorldTarget(t: EventTarget | null): boolean { return isWorldTarget(this.host, t); }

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
    const base = shipBoom(this.extState, this.distLen).dist;
    this.distTarget = Math.max(Math.max(chaseMinDist(this.distLen), base / ZOOM_TRIM), Math.min(base * ZOOM_TRIM, this.distTarget));
  }

  /**
   * Put the camera on the boom. The position is damped toward the boom point with the state's damping time (ship views),
   * so turns and state switches glide; the look target stays tight so the ship (or swimmer) remains the focus.
   */
  private place(dt: number, t: number, snap: boolean): void {
    const cp = Math.cos(this.pitch);
    this.desired.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    );
    const ship = this.mode === 'ship';
    const tau = ship ? CAMERA_STATES[this.extState].damping : FREE_DAMPING;
    if (snap) this.pos.copy(this.desired);
    else this.pos.lerp(this.desired, this.dragging ? damp(dt, 0.05) : damp(dt, tau));
    // Never below the waves (applied after damping so a lagging camera can't dip into the sea either).
    const floor = waveHeight(this.pos.x, this.pos.z, t) + (this.mode === 'swimmer' ? 1.4 : 2.2);
    if (this.pos.y < floor) this.pos.y = floor;
    const fov = ship ? CAMERA_STATES[this.extState].fov : FREE_FOV;
    this.fovNow = snap ? fov : this.fovNow + (fov - this.fovNow) * damp(dt, Math.max(0.15, tau));
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.target);
  }

  /** Chase the player's ship. */
  follow(p: FollowTarget, dt: number, t: number): void {
    if (this.mode === 'swimmer') {
      // Back aboard: restore the ship zoom and swing back behind the ship.
      this.swimDistTarget = this.distTarget;
      this.mode = 'ship';
      if (this.shipDistTarget > 0) this.distTarget = this.shipDistTarget;
      this.pitch = this.shipPitch;
      this.yawOffset = 0;
    }
    this.mode = 'ship';
    if (p.length !== this.distLen) {
      // New ship size: reset to a sensible default framing.
      this.distLen = p.length;
      const b = shipBoom(this.extState, p.length);
      this.distTarget = b.dist;
      this.pitch = b.pitch;
      this.clampDist();
      if (this.snap) this.dist = this.distTarget;
    }
    // Zoomed in past the old minimum: aim lower, at crew chest height over the deck, so figures fill the frame.
    const c0 = chaseCloseStart(p.length), c1 = chaseMinDist(p.length);
    const close = Math.max(0, Math.min(1, (c0 - this.dist) / Math.max(1, c0 - c1)));
    const tyFar = 2.5 + p.length * 0.12, tyNear = hullFreeboard(p.length) + 1.3;
    const tx = p.x, ty = tyFar + (tyNear - tyFar) * close * close * (3 - 2 * close), tz = p.z;
    const desiredYaw = p.heading + Math.PI + this.yawOffset;
    const snap = this.snap;
    if (snap) {
      this.target.set(tx, ty, tz);
      this.yaw = desiredYaw;
      this.dist = this.distTarget;
      this.pitch = shipBoom(this.extState, p.length).pitch;
      this.yawOffset = 0;
      this.snap = false;
    } else {
      // Per-state damping: the boom swings behind the ship and changes length with the state's time constant
      // (overview slow and gradual, gameplay moderate). The look target follows tightly.
      const tau = CAMERA_STATES[this.extState].damping;
      const kt = 1 - Math.exp(-dt * 9);
      this.target.x += (tx - this.target.x) * kt;
      this.target.y += (ty - this.target.y) * kt;
      this.target.z += (tz - this.target.z) * kt;
      this.yaw += wrapAngle(desiredYaw - this.yaw) * (this.dragging ? damp(dt, 0.07) : damp(dt, tau));
      this.dist += (this.distTarget - this.dist) * damp(dt, tau);
    }
    this.place(dt, t, snap);
  }

  /**
   * Follow your swimmer/boarder: automatic wide surroundings view, and yaw changes only with the player's orbit. (Auto-aligning behind
   * the swimmer's heading would feed back into camera-relative swim input and spiral.)
   */
  followSwimmer(p: { x: number; y: number; z: number }, dt: number, t: number, initialYaw?: number, minPitch?: number): void {
    if (this.mode !== 'swimmer') {
      if (this.mode === 'ship') { this.shipDistTarget = this.distTarget; this.shipPitch = this.pitch; }
      // Coming from the ship view: keep the current look direction. Fresh (e.g. reconnect while overboard): look the
      // way the home ship faces, if known.
      if (this.mode !== 'ship' && initialYaw !== undefined) { this.yaw = initialYaw; this.yawOffset = 0; }
      this.mode = 'swimmer';
      this.freeBase = this.yaw - this.yawOffset;
      this.distTarget = Math.max(SWIM_DIST, this.swimDistTarget, this.dist + 12);
      this.pitch = Math.max(0.58, this.pitch);
      this.clampDist();
    }
    const ty = p.y + 1.6;
    const desiredYaw = this.freeBase + this.yawOffset;
    const snap = this.snap;
    if (snap) {
      this.target.set(p.x, ty, p.z);
      this.yaw = desiredYaw;
      this.dist = this.distTarget;
      this.pitch = 0.58;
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
    this.place(dt, t, snap);
  }

  /** Hold position looking at the last target (e.g. own ship gone but still at sea), slowly drifting. */
  idle(dt: number, t: number): void {
    this.yaw += dt * 0.04;
    this.place(dt, t, false);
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
    const snap = this.snap;
    if (snap) {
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
    this.place(dt, t, snap);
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
    const snap = this.snap;
    if (snap) {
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
    this.place(dt, t, snap);
  }

  /** Point on the water the camera is focused on (drives the ocean patch center). */
  get focus(): THREE.Vector3 { return this.target; }
}

// ───────── On-board camera (v4 Phase C, design §1) ─────────

/** Eye height above the feet (m): the 1.2× readability figure is ≈2.1 m tall; eyes sit at ~92 %. */
export const EYE_H = CHARACTER_HEIGHT * 0.92;
/** On-deck detailed view FOV (deg): spec 50-55. */
export const ONBOARD_FOV = CAMERA_STATES.deck.fov;
export const ONBOARD_NEAR = 0.08;
/** Far plane on board (sky dome r = 1000, interest radius 650 m): keeps depth precision with the 0.08 near plane. */
export const ONBOARD_FAR = 3000;
const LOOK_PITCH_MIN = -1.1; // looking up
const LOOK_PITCH_MAX = 1.2;  // looking down (over the rail)
const SHOULDER = 0.45;
/** Boom below this is first person (wheel snaps to 0). */
const FIRST_PERSON_BOOM = 0.15;
/** Arm (after clamping) shorter than this: the eye is inside the head, so the own figure is hidden. */
const HIDE_FIGURE_ARM = 0.6;
/** In-hull arm shorter than this (and than the wanted boom): try the raised out-of-hull fallback. */
const PREFER_IN_HULL = 1.2;
/** Out-of-hull fallback: the eye must clear the walkable deck by this much (bulwark 0.18 m + rail), and stay within
 *  this distance of the hull outline. */
const OUT_CLEAR_Y = 1.0;
const OUT_MAX = 1.8;
const TILT_TAU = 0.35;

export type CameraSway = 'full' | 'reduced' | 'off';
const SWAY_WAVES: Record<CameraSway, number> = { full: 1, reduced: 0.3, off: 0 };
const SWAY_LIST: Record<CameraSway, number> = { full: 1, reduced: 0.7, off: 0.5 };

/** Everything the on-board camera needs for one frame (positions ship-body-local, the ShipVisual.deck frame). */
export interface DeckFrame {
  /** ShipVisual.deck: matrixWorld must be current (call root.updateMatrixWorld first). */
  deck: THREE.Object3D;
  heading: number;
  length: number;
  feet: { x: number; y: number; z: number };
  layout: DeckLayout;
  halfBeamAt(z: number): number;
  /** Smoothed tilt components: wave pitch/roll, turn heel, list (v4), flooding tilt. */
  motion: { pitch: number; roll: number; heel: number; list: number; floodPitch: number; floodRoll: number };
  sway: CameraSway;
}

/**
 * Over-the-shoulder spring arm with a continuous zoom down to first person (boom 0). Drag on the world looks around
 * (no pointer lock), wheel / pinch changes the boom. Position rides the deck exactly; orientation is built in a
 * stabilised frame (heading + attenuated wave pitch/roll, list ×0.7, turn heel ×0.5, low-passed τ 0.35 s). The arm
 * shortens so the eye stays inside the hull outline, above the deck, out of masts / the wheel and the castle box.
 */
export class DeckCameraRig {
  /** Look yaw relative to the ship (0 = toward the bow, +π/2 = port). */
  yaw = 0;
  /** Look pitch, + = down. */
  pitch = 0.12;
  private boomTarget = 2.4;
  private boom = 2.4;
  private arm = 2.4;
  private maxBoom = 4;
  private tiltP = 0;
  private tiltR = 0;
  private fresh = true;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  private eye = new THREE.Vector3();
  private eyeSmooth = new THREE.Vector3();
  private qa = new THREE.Quaternion();
  private qb = new THREE.Quaternion();
  private eu = new THREE.Euler();
  private yAxis = new THREE.Vector3(0, 1, 0);

  constructor(private host: HTMLElement, private active: () => boolean) {
    if (typeof window === 'undefined') return; // node (unit tests): pose math only
    window.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('blur', () => { this.pointers.clear(); });
  }

  /** Fresh entry into on-board view: look along `yaw` (ship-local), default boom for this hull. */
  enter(yaw: number, length: number): void {
    // On-deck state: 2.5 m behind and 1.5 m above the eye pivot (spring arm ~2.9 m, looking ~31 deg down at the deck).
    const db = deckBoom();
    this.yaw = wrapAngle(yaw);
    this.pitch = db.pitch;
    this.maxBoom = Math.min(4, 0.3 * length);
    this.boomTarget = this.boom = this.arm = Math.min(db.boom, this.maxBoom);
    this.fresh = true;
    this.pointers.clear();
  }

  /** The own figure is hidden: first person, or the arm clamped so short the eye would sit in the head. */
  get firstPerson(): boolean { return this.arm < HIDE_FIGURE_ARM; }
  get dragging(): boolean { return this.pointers.size > 0; }
  /** Current spring-arm length (m) after clamping (0 = first person). */
  get armLength(): number { return this.arm; }

  private onDown = (e: PointerEvent): void => {
    if (!this.active() || e.button !== 0 || !isWorldTarget(this.host, e.target)) return;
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
    if (!this.active()) { this.pointers.clear(); return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this.pointers.size >= 2) {
      const d = this.spread();
      if (this.pinchDist > 10 && d > 10) this.setBoom(this.boomTarget * (this.pinchDist / d));
      this.pinchDist = d;
      return;
    }
    // Drag right → look right (toward starboard = −yaw); drag down → look down.
    this.yaw = wrapAngle(this.yaw - dx * 0.005);
    this.pitch = Math.max(LOOK_PITCH_MIN, Math.min(LOOK_PITCH_MAX, this.pitch + dy * 0.004));
  };
  private onUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 2) this.pinchDist = this.spread();
  };
  private onWheel = (e: WheelEvent): void => {
    if (!this.active() || !isWorldTarget(this.host, e.target)) return;
    const d = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const b = this.boomTarget < FIRST_PERSON_BOOM && d > 0 ? 0.6 : this.boomTarget * Math.exp(Math.max(-300, Math.min(300, d)) * 0.0025);
    this.setBoom(b);
  };
  /** Boom length target (m); below 0.3 snaps to first person. */
  setBoom(b: number): void {
    this.boomTarget = b < 0.3 ? 0 : Math.min(this.maxBoom, b);
  }

  /** Is the deck-local eye point inside the allowed camera volume (design §1.3)? */
  private allowed(f: DeckFrame, p: THREE.Vector3): boolean {
    const L = f.length, lay = f.layout;
    if (p.z < -L / 2 + 0.25 || p.z > L / 2 - 0.4) return false;
    if (Math.abs(p.x) > Math.max(0, f.halfBeamAt(p.z) - 0.1)) return false;
    if (p.y < lay.surfaceAt(p.x, p.z) + 0.45) return false;
    const c = lay.castle;
    // Feet on the main deck (or a flight): never inside the castle box.
    if (c && !lay.onCastle(f.feet.x, f.feet.z) && p.y < c.top + 0.3 && p.z < c.z1 + 0.15) return false;
    return true;
  }

  /**
   * Fallback volume (not in the design doc's §1.3 list; see the C2 report): where the in-hull arm would collapse
   * into the head (a skiff's helm is ~0.5 m from the stern; looking inboard from the rail), the eye may leave the hull
   * outline by up to OUT_MAX — but only well above the deck (OUT_CLEAR_Y over the nearest walkable point), where there
   * is no hull geometry to clip through. Castle and mast rules still apply.
   */
  private allowedOut(f: DeckFrame, p: THREE.Vector3): boolean {
    const L = f.length, lay = f.layout;
    if (p.z < -L / 2 - OUT_MAX || p.z > L / 2 + 0.4) return false;
    const zc = Math.max(-L / 2 + 0.3, Math.min(L / 2 - 0.5, p.z));
    const hb = Math.max(0, f.halfBeamAt(zc));
    if (Math.abs(p.x) > hb + OUT_MAX) return false;
    const xc = Math.sign(p.x) * Math.min(Math.abs(p.x), Math.max(0, lay.maxX(zc)));
    if (p.y < lay.surfaceAt(xc, zc) + OUT_CLEAR_Y) return false;
    const c = lay.castle;
    if (c && !lay.onCastle(f.feet.x, f.feet.z) && p.y < c.top + 0.3 && p.z < c.z1 + 0.15 && Math.abs(p.x) < c.halfW + 0.2) return false;
    return true;
  }

  /** Push a point radially out of the tall obstacles (masts, wheel). */
  private pushOut(f: DeckFrame, p: THREE.Vector3): void {
    for (const o of f.layout.obstacles) {
      if (o.x !== 0 || o.clear !== undefined || o.r < 0.32) continue;
      const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz), need = o.r + 0.12;
      if (d >= need) continue;
      if (d < 1e-4) { p.x = o.x + need; continue; }
      p.x = o.x + (dx / d) * need; p.z = o.z + (dz / d) * need;
    }
  }

  private eyeAt(f: DeckFrame, b: number, out: THREE.Vector3): THREE.Vector3 {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    // Look direction d = (sy·cp, −sp, cy·cp); screen-right r = (−cy, 0, sy). Eye = pivot − d·b + shoulder + lift.
    const s = b / 2.4;
    out.set(
      f.feet.x - sy * cp * b - cy * SHOULDER * s,
      f.feet.y + EYE_H + sp * b + 0.2 * s,
      f.feet.z - cy * cp * b + sy * SHOULDER * s,
    );
    if (b > 0) this.pushOut(f, out);
    return out;
  }

  /** Compute this frame's on-board camera pose into `position` / `quaternion`. */
  update(f: DeckFrame, dt: number): void {
    const k = this.fresh ? 1 : damp(dt, CAMERA_STATES.deck.damping);
    this.boom += (this.boomTarget - this.boom) * k;
    // Spring arm: shorten (instantly) until the eye is allowed; lengthen back smoothly.
    const search = (ok: (f: DeckFrame, p: THREE.Vector3) => boolean): number => {
      for (let i = 0; i <= 12; i++) {
        const b = this.boom * (1 - i / 12);
        if (b <= 1e-3) break;
        if (ok(f, this.eyeAt(f, b, this.eye))) return b;
      }
      return 0;
    };
    let len = search((ff, pp) => this.allowed(ff, pp));
    if (len < Math.min(this.boom, PREFER_IN_HULL) - 1e-3) len = Math.max(len, search((ff, pp) => this.allowedOut(ff, pp)));
    this.arm = len < this.arm || this.fresh ? len : this.arm + (len - this.arm) * (1 - Math.exp(-dt * 5));
    this.eyeAt(f, this.arm, this.eye);
    // 0.1 s damping in deck-local space (ship motion itself is never lagged) smooths walking and station moves. A damped
    // point that would leave the allowed volume falls back to the exact, clipping-safe eye.
    if (this.fresh) this.eyeSmooth.copy(this.eye);
    else {
      this.eyeSmooth.lerp(this.eye, damp(dt, CAMERA_STATES.deck.damping));
      if (!this.allowed(f, this.eyeSmooth) && !this.allowedOut(f, this.eyeSmooth)) this.eyeSmooth.copy(this.eye);
    }
    f.deck.localToWorld(this.position.copy(this.eyeSmooth));

    const m = f.motion, ws = SWAY_WAVES[f.sway] ?? 0.3, wl = SWAY_LIST[f.sway] ?? 0.7;
    const tp = m.pitch * ws + m.floodPitch * wl;
    const tr = m.roll * ws + m.list * wl + m.heel * 0.5 + m.floodRoll * wl;
    const kt = this.fresh ? 1 : 1 - Math.exp(-dt / TILT_TAU);
    this.tiltP += (tp - this.tiltP) * kt;
    this.tiltR += (tr - this.tiltR) * kt;
    this.fresh = false;
    // q = yaw(heading) · tilt(pitch, roll as the body's XYZ Euler) · look(YXZ: yaw + π, −pitch).
    this.quaternion.setFromAxisAngle(this.yAxis, f.heading);
    this.qa.setFromEuler(this.eu.set(this.tiltP, 0, this.tiltR, 'XYZ'));
    this.qb.setFromEuler(this.eu.set(-this.pitch, Math.PI + this.yaw, 0, 'YXZ'));
    this.quaternion.multiply(this.qa).multiply(this.qb);
  }
}
