// Shared, pure (no three.js, no DOM) movement helpers of the roaming bosses. The server walks / hovers a boss round the arena and tells us its
// position in every `isl_boss` message (x, z) plus, at 5 Hz while it moves, `event: { t: 'pos', yaw, speed }` (yaw 0 = +Z, + toward +X; m/s).
// BossFollower turns those sparse updates into a smooth position / heading / speed per frame (critically damped, with velocity feed-forward so a
// steady walk has no lag), and HitFlash is the ~0.12 s white pulse a boss shows when the player lands a hit (bosses never stagger).

const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);

/** A jump bigger than this (m) between two messages snaps instead of gliding. */
export const SNAP_DIST = 12;
/** A speed reading older than this (s) is stale: the boss has stopped (the server sends `pos` at 5 Hz while moving). */
export const POS_STALE = 0.6;

export function turnTowardYaw(yaw: number, target: number, rate: number, dt: number): number {
  let d = (target - yaw) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU;
  const step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? yaw + d : yaw + Math.sign(d) * step;
}

export interface PosEventLike { t: string; yaw?: number; speed?: number }
export interface BossMsgLike { x?: number; z?: number; event?: unknown }

export class BossFollower {
  x = 0; z = 0; yaw = 0;
  /** Measured ground speed (m/s) of the smoothed body: what locomotion animation should follow. */
  speed = 0;
  /** True after the first message. */
  ready = false;
  private vx = 0; private vz = 0;
  private tx = 0; private tz = 0; private tvx = 0; private tvz = 0; private age = 99;
  private wantYaw: number | null = null;
  /** Set when the last feed snapped (tests / views reset trails). */
  snapped = false;

  constructor(private omega = 9) {}

  /** Forget everything (the next message snaps again). */
  reset(): void { this.ready = false; this.wantYaw = null; this.age = 99; this.snapped = false; this.place(0, 0); this.yaw = 0; }
  /** Seed the position without a message (the arena centre, before the fight). */
  place(x: number, z: number, yaw?: number): void {
    this.x = this.tx = x; this.z = this.tz = z; this.vx = this.vz = this.tvx = this.tvz = 0; this.speed = 0;
    if (yaw !== undefined) this.yaw = yaw;
  }
  /** Where the server last said the boss is (the goal the follower glides to). */
  get goal(): { x: number; z: number } { return { x: this.tx, z: this.tz }; }
  /** Move the drawn body (a view-side intro charge ended here) without touching the goal. */
  warp(x: number, z: number): void { this.x = x; this.z = z; this.vx = this.vz = 0; }
  /** Feed an `isl_boss` message. Returns true when it snapped. */
  feed(m: BossMsgLike): boolean {
    this.snapped = false;
    const x = m.x, z = m.z;
    if (typeof x === 'number' && typeof z === 'number' && Number.isFinite(x) && Number.isFinite(z)) {
      if (!this.ready || Math.hypot(x - this.x, z - this.z) > SNAP_DIST) { this.place(x, z); this.ready = true; this.snapped = true; this.tvx = this.tvz = 0; }
      this.tx = x; this.tz = z; this.age = 0;
    }
    const ev = m.event as PosEventLike | null | undefined;
    if (ev && ev.t === 'pos') {
      const sp = typeof ev.speed === 'number' && Number.isFinite(ev.speed) ? Math.max(0, ev.speed) : 0;
      if (typeof ev.yaw === 'number' && Number.isFinite(ev.yaw)) { this.wantYaw = ev.yaw; if (this.snapped) this.yaw = ev.yaw; this.tvx = Math.sin(ev.yaw) * sp; this.tvz = Math.cos(ev.yaw) * sp; }
      else { this.tvx = this.tvz = 0; }
      this.age = 0;
    } else if (ev && typeof (ev as { yaw?: number }).yaw === 'number') {
      const yw = (ev as { yaw: number }).yaw; if (Number.isFinite(yw)) { this.wantYaw = yw; if (this.snapped) this.yaw = yw; }   // telegraphs may carry a yaw
    }
    return this.snapped;
  }
  /** Heading the server last asked for (null = none yet: the view faces the player itself). */
  get wanted(): number | null { return this.wantYaw; }
  /** Advance by dt (s); `turnRate` rad/s for the heading. */
  update(dt: number, turnRate = 5): void {
    dt = clamp(dt, 0, 0.1);
    if (!this.ready || dt <= 0) return;
    this.age += dt;
    const fresh = this.age < POS_STALE;
    const vtx = fresh ? this.tvx : 0, vtz = fresh ? this.tvz : 0;
    // extrapolate the target along its velocity until the next update is due
    const ex = this.tx + vtx * Math.min(this.age, POS_STALE), ez = this.tz + vtz * Math.min(this.age, POS_STALE);
    const w = this.omega, n = Math.max(1, Math.ceil(dt / 0.016)), h = dt / n;
    const px = this.x, pz = this.z;
    for (let i = 0; i < n; i++) {   // critically damped spring with feed-forward of the target velocity
      const ax = w * w * (ex - this.x) + 2 * w * (vtx - this.vx), az = w * w * (ez - this.z) + 2 * w * (vtz - this.vz);
      this.vx += ax * h; this.vz += az * h; this.x += this.vx * h; this.z += this.vz * h;
    }
    const inst = Math.hypot(this.x - px, this.z - pz) / dt;
    this.speed += (inst - this.speed) * Math.min(1, dt * 10);
    if (this.speed < 0.05) this.speed = 0;
    if (this.wantYaw !== null) this.yaw = turnTowardYaw(this.yaw, this.wantYaw, turnRate, dt);
  }
}

/** A white pulse of `dur` s on a successful hit: rises fast, falls off. No movement, no stagger. */
export class HitFlash {
  private t = 99;
  constructor(readonly dur = 0.12) {}
  trigger(): void { this.t = 0; }
  /** Advance; returns 0..1 strength. */
  update(dt: number): number {
    this.t += Math.max(0, dt);
    if (this.t >= this.dur) return 0;
    const u = this.t / this.dur;
    return u < 0.25 ? u / 0.25 : 1 - (u - 0.25) / 0.75;
  }
  get active(): boolean { return this.t < this.dur; }
}

/** The flash fires when hp fell between two messages (a successful hit). */
export function tookHit(prevHp: number, hp: number, maxHp: number): boolean {
  return maxHp > 0 && hp > 0 && hp < prevHp - 1e-6;
}

/** Locomotion blend 0..1 (walk weight) from ground speed, with the speed at which the walk clip plays at 1x. */
export function walkBlend(speed: number, full = 3): number { return clamp((speed - 0.15) / Math.max(0.1, full - 0.15), 0, 1); }
/** Playback rate of a walk cycle authored at `stride` m/s: follows the speed, never frozen nor silly. */
export function walkRate(speed: number, stride: number): number { return clamp(speed / Math.max(0.1, stride), 0.5, 1.8); }
/** Where `d` metres ahead of (x,z) along yaw lies. */
export function ahead(x: number, z: number, yaw: number, d: number): { x: number; z: number } { return { x: x + Math.sin(yaw) * d, z: z + Math.cos(yaw) * d }; }
/** Point on a parabola from a to b with apex `arc` above the straight line, u in 0..1. */
export function arcPoint(a: readonly [number, number, number], b: readonly [number, number, number], u: number, arc: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u + arc * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u];
}
