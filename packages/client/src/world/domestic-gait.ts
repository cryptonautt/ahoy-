// Domestic animals: the quadruped gait generator (dogs and rats). Pure: no three.js, no DOM, Node-safe and tested.
//
// What it does. Every frame the owner of the animal says where the body is (x, z, heading) and how fast it moves; the generator
// keeps four feet in WORLD space (x, z, lift above the ground) and says which are planted. A planted foot does not move at all in
// the world, so it cannot slide; the gait phase is advanced by the DISTANCE actually travelled, so stride length follows speed
// (stance foot moves back at exactly the travel speed relative to the body). A swinging foot flies on a smooth arc from where it
// left the ground to where the body will be when it lands. The rig (domestic-rig.ts) puts the paws on the terrain and solves
// the legs with two-bone IK; nothing here knows about meshes.
//
// Gaits (from speed, with hysteresis): walk (lateral sequence, duty 0.7), trot (diagonal pairs, duty 0.5), gallop (dog: an
// asymmetric bound with spine flexion, duty 0.3; rat: a fast skittering bound), stand. Stopping: the body decelerates (the
// owner's job, see `approach`), the gait runs out, swinging feet land, then the feet step one at a time to their home places
// under the body (`settle`) and the pose becomes `stand`: never frozen mid-stride.
export type Gait = 'stand' | 'walk' | 'trot' | 'gallop';
export type FootId = 0 | 1 | 2 | 3;               // front-left, front-right, hind-left, hind-right
export const FL = 0, FR = 1, HL = 2, HR = 3;
export const FOOT_NAMES = ['FL', 'FR', 'HL', 'HR'] as const;

export interface GaitBand {
  /** Foot phase offsets (cycles) for FL, FR, HL, HR and the fraction of the cycle a foot is on the ground. */
  offsets: [number, number, number, number]; duty: number;
  /** Stance travel s (m: how far the foot moves back relative to the body while planted) at the band's slowest and fastest speed. */
  sLo: number; sHi: number;
  /** Peak foot lift (m) in swing. */
  lift: number;
  /** Vertical bob amplitude (m) and bounces per stride, spine flexion amplitude (rad) per stride. */
  bob: number; bobPerCycle: number; flex: number;
}

export interface QuadSpec {
  name: string;
  /** Paw rest places in the body frame (m): x forward, z to the left; centred on the body origin. */
  homes: [{ x: number; z: number }, { x: number; z: number }, { x: number; z: number }, { x: number; z: number }];
  /** Highest horizontal excursion from home a planted paw may reach (m): the IK clamp. */
  reach: number;
  /** Speed (m/s) where each gait begins (walk >= 0.. , trot, gallop) and the top speed. */
  trotAt: number; gallopAt: number; maxSpeed: number;
  /** Below this speed the body counts as stopped: the gait runs out and the feet settle. */
  stopSpeed: number;
  walk: GaitBand; trot: GaitBand; gallop: GaitBand;
  /** Time a settling step takes (s) and how far from home (m) a foot may be before it steps. */
  settleStep: number; settleTol: number;
}

const band = (offsets: GaitBand['offsets'], duty: number, sLo: number, sHi: number, lift: number, bob: number, bobPerCycle: number, flex: number): GaitBand =>
  ({ offsets, duty, sLo, sHi, lift, bob, bobPerCycle, flex });

/** A German shepherd (0.6 m at the shoulder): feet 0.42 m apart front to back, 0.17 m apart left to right. */
export const DOG_SPEC: QuadSpec = {
  name: 'dog',
  homes: [{ x: 0.3, z: 0.085 }, { x: 0.3, z: -0.085 }, { x: -0.3, z: 0.1 }, { x: -0.3, z: -0.1 }],
  reach: 0.205,
  trotAt: 1.6, gallopAt: 4.0, maxSpeed: 6.5, stopSpeed: 0.1,
  walk: band([0.75, 0.25, 0.0, 0.5], 0.7, 0.2, 0.37, 0.05, 0.006, 2, 0),     // lands LH, LF, RH, RF: the lateral sequence
  trot: band([0.0, 0.5, 0.5, 0.0], 0.5, 0.3, 0.41, 0.07, 0.012, 2, 0),       // diagonal pairs (FL+HR, FR+HL)
  gallop: band([0.47, 0.55, 0.0, 0.92], 0.3, 0.38, 0.41, 0.09, 0.03, 1, 0.12), // asymmetric bound: lands LH, RH, RF, LF
  settleStep: 0.3, settleTol: 0.035,
};

/** A rat (0.2 m of body, tail extra): a quick, small, skittering trot; its bound is a fast scurry. */
export const RAT_SPEC: QuadSpec = {
  name: 'rat',
  homes: [{ x: 0.03, z: 0.027 }, { x: 0.03, z: -0.027 }, { x: 0.0, z: 0.057 }, { x: 0.0, z: -0.057 }],
  reach: 0.035,
  trotAt: 0.3, gallopAt: 1.1, maxSpeed: 2.2, stopSpeed: 0.04,
  walk: band([0.75, 0.25, 0.0, 0.5], 0.7, 0.03, 0.05, 0.012, 0.002, 2, 0),
  trot: band([0.0, 0.5, 0.5, 0.0], 0.55, 0.045, 0.068, 0.014, 0.003, 2, 0),
  gallop: band([0.47, 0.55, 0.0, 0.92], 0.38, 0.06, 0.068, 0.018, 0.008, 1, 0.1),
  settleStep: 0.16, settleTol: 0.01,
};

export interface FootState {
  /** World position (m) and the height above the ground (m). */
  x: number; z: number; lift: number;
  swing: boolean;
  /** Swing progress 0..1 (0 while planted). */
  u: number;
  // swing bookkeeping
  t: number; dur: number; fx: number; fz: number; tx: number; tz: number; settle: boolean;
}

export interface BodyKin { x: number; z: number; yaw: number }

const TAU = Math.PI * 2;
const frac = (v: number): number => v - Math.floor(v);
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Move `cur` toward `target` by at most `accel * dt` per second of speed change (constant acceleration, no jumps). */
export function approach(cur: number, target: number, accel: number, decel: number, dt: number): number {
  const d = target - cur;
  const a = (d > 0 ? accel : decel) * dt;
  return Math.abs(d) <= a ? target : cur + Math.sign(d) * a;
}

/** A damped spring (semi-implicit Euler): `pos` follows `target`; ζ < 1 overshoots a little, then settles. */
export class Spring {
  pos: number; vel = 0;
  constructor(private readonly freq: number, private readonly zeta: number, start = 0) { this.pos = start; }
  step(target: number, dt: number): number {
    const w = TAU * this.freq;
    const h = Math.min(dt, 1 / 60);
    for (let t = dt; t > 1e-9; t -= h) {
      const s = Math.min(h, t);
      this.vel += (w * w * (target - this.pos) - 2 * this.zeta * w * this.vel) * s;
      this.pos += this.vel * s;
    }
    return this.pos;
  }
  reset(v = 0): void { this.pos = v; this.vel = 0; }
}

/** Gait for a speed, with ±8% hysteresis around the thresholds so the animal does not flicker between gaits. */
export function gaitFor(spec: QuadSpec, speed: number, prev: Gait): Gait {
  const h = (a: number, from: Gait[]): number => (from.includes(prev) ? a * 0.92 : a * 1.0);
  if (speed < spec.stopSpeed * (prev === 'stand' ? 1.4 : 1)) return 'stand';
  if (speed >= h(spec.gallopAt, ['gallop'])) return 'gallop';
  if (speed >= h(spec.trotAt, ['trot', 'gallop'])) return 'trot';
  return 'walk';
}

const bandOf = (spec: QuadSpec, g: Gait): GaitBand => (g === 'gallop' ? spec.gallop : g === 'trot' ? spec.trot : spec.walk);

/** Stance travel (m) at this speed within a gait band. Clamped to what the legs can reach. */
export function stanceTravel(spec: QuadSpec, gait: Gait, speed: number): number {
  const b = bandOf(spec, gait);
  const [lo, hi] = gait === 'walk' ? [Math.max(spec.stopSpeed, 0.2), spec.trotAt] : gait === 'trot' ? [spec.trotAt, spec.gallopAt] : [spec.gallopAt, spec.maxSpeed];
  const t = clamp((speed - lo) / Math.max(1e-6, hi - lo), 0, 1);
  return Math.min(b.sLo + (b.sHi - b.sLo) * t, spec.reach * 2);
}

/** Cycle length (m of travel per stride), stride frequency (Hz) and the duty factor for a gait at a speed. */
export function cycleOf(spec: QuadSpec, gait: Gait, speed: number): { L: number; f: number; duty: number; s: number } {
  const b = bandOf(spec, gait);
  const s = stanceTravel(spec, gait, speed);
  const L = s / b.duty;
  return { L, f: speed / L, duty: b.duty, s };
}

export class QuadGait {
  readonly feet: FootState[];
  gait: Gait = 'stand';
  /** Gait phase in cycles (0..1). */
  phase = 0;
  /** Spine flexion (rad, + = arched/gathered) and body bob (m), valid after `step`. */
  flex = 0; bob = 0;
  private prev: BodyKin;
  private moving = false;
  private yawRate = 0;
  private speed = 0;
  /** Stride length of the gait now (m of travel per cycle) and the stance travel. */
  L = 1; s = 0.3; duty = 0.7;
  /** When a foot last left the ground (for the bob), 0..1 of the cycle. */
  constructor(readonly spec: QuadSpec, body: BodyKin) {
    this.prev = { ...body };
    this.feet = spec.homes.map((_, i) => ({ x: 0, z: 0, lift: 0, swing: false, u: 0, t: 0, dur: 1, fx: 0, fz: 0, tx: 0, tz: 0, settle: false } as FootState));
    this.placeAtHome(body);
  }

  /** World place of a foot's home under a body at `b` (optionally pushed `ahead` m forward). */
  homeOf(i: number, b: BodyKin, ahead = 0): { x: number; z: number } {
    const h = this.spec.homes[i]!, c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
    const lx = h.x + ahead, lz = h.z;
    // yaw: forward = (sin yaw, cos yaw) in world (x, z); left = (cos yaw, -sin yaw)
    return { x: b.x + sn * lx + c * lz, z: b.z + c * lx - sn * lz };
  }
  /** A foot's offset from its home in the body frame (x forward, z left). */
  offsetOf(i: number, b: BodyKin): { x: number; z: number } {
    const f = this.feet[i]!, h = this.spec.homes[i]!, c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
    const dx = f.x - b.x, dz = f.z - b.z;
    return { x: dx * sn + dz * c - h.x, z: dx * c - dz * sn - h.z };
  }

  /** Put all four feet at home under the body, planted (spawn / teleport). */
  placeAtHome(b: BodyKin): void {
    this.prev = { ...b };
    this.feet.forEach((f, i) => { const p = this.homeOf(i, b); Object.assign(f, { x: p.x, z: p.z, lift: 0, swing: false, u: 0, settle: false }); });
    this.gait = 'stand'; this.moving = false; this.flex = 0; this.bob = 0;
  }

  get standing(): boolean { return this.gait === 'stand' && !this.feet.some(f => f.swing); }
  /** Is every foot on the ground right now? */
  get allDown(): boolean { return this.feet.every(f => !f.swing && f.lift === 0); }

  private beginSwing(i: number, dur: number, tx: number, tz: number, settle: boolean): void {
    const f = this.feet[i]!;
    f.swing = true; f.t = 0; f.dur = Math.max(0.05, dur); f.fx = f.x; f.fz = f.z; f.tx = tx; f.tz = tz; f.settle = settle; f.u = 0;
  }

  /**
   * Advance by `dt`. `body` is where the body is NOW (the owner has already moved it by speed*dt), `speed` its ground speed (m/s).
   * Returns the gait in use.
   */
  step(dt: number, body: BodyKin, speed: number): Gait {
    if (dt <= 0) return this.gait;
    const spec = this.spec;
    const dist = Math.hypot(body.x - this.prev.x, body.z - this.prev.z);
    let dyaw = body.yaw - this.prev.yaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    this.yawRate = dyaw / dt;
    this.speed = speed;
    const wasMoving = this.moving;
    const next = gaitFor(spec, speed, this.gait === 'stand' && !this.moving ? 'stand' : this.gait);
    this.moving = next !== 'stand';
    this.gait = next;

    if (this.moving) {
      const c = cycleOf(spec, next, speed);
      this.L = c.L; this.s = c.s; this.duty = c.duty;
      const b = bandOf(spec, next);
      if (!wasMoving) this.startMoving(body, c, b);
      // phase follows distance travelled: feet cannot slide
      this.phase = frac(this.phase + dist / c.L);
      const f = speed / c.L;
      for (let i = 0; i < 4; i++) {
        const foot = this.feet[i]!;
        const psi = frac(this.phase + b.offsets[i]!);
        const psiPrev = frac(this.phase - dist / c.L + b.offsets[i]!);
        const crossed = psiPrev < b.duty && (psi >= b.duty || psi < psiPrev);
        const off = this.offsetOf(i, body);
        const overreach = off.x < -(c.s / 2 + spec.reach * 0.3);
        if (!foot.swing && (crossed || overreach)) {
          const dur = (1 - b.duty) / Math.max(0.2, f);
          this.beginSwing(i, dur, 0, 0, false);
        }
      }
      this.moveFeet(dt, body, speed, c.s, b);
      this.flex = Math.sin(this.phase * TAU) * b.flex;
      this.bob = b.bob * Math.cos(this.phase * TAU * b.bobPerCycle + (next === 'gallop' ? 0.6 : 0.3)) - b.bob * 0.5;
    } else {
      // stopped or settling: finish landing, then step feet home one at a time
      this.flex *= Math.exp(-dt * 8); this.bob *= Math.exp(-dt * 8);
      this.moveFeet(dt, body, 0, 0, spec.walk);
      this.settle(body);
    }
    this.prev = { ...body };
    return this.gait;
  }

  private startMoving(body: BodyKin, c: { L: number; f: number; duty: number; s: number }, b: GaitBand): void {
    // choose the starting phase so the feet that should be in swing leave now and the rest are planted
    this.phase = 0;
    for (let i = 0; i < 4; i++) {
      const psi = frac(this.phase + b.offsets[i]!), foot = this.feet[i]!;
      if (psi >= b.duty && !foot.swing) {
        const rem = (1 - psi) / Math.max(0.2, c.f);
        this.beginSwing(i, rem, 0, 0, false);
      }
    }
  }

  private moveFeet(dt: number, body: BodyKin, speed: number, s: number, b: GaitBand): void {
    const spec = this.spec;
    for (let i = 0; i < 4; i++) {
      const f = this.feet[i]!;
      if (!f.swing) { f.lift = 0; f.u = 0; continue; }
      f.t += dt;
      const u = clamp(f.t / f.dur, 0, 1);
      if (f.settle) { const p = this.homeOf(i, body); f.tx = p.x; f.tz = p.z; }
      else {
        // where the body will be when this foot lands, and the foot's place half a stance ahead of home there
        const rem = Math.max(0, f.dur - f.t);
        const fwd = speed * rem;
        const pb: BodyKin = { x: body.x + Math.sin(body.yaw) * fwd, z: body.z + Math.cos(body.yaw) * fwd, yaw: body.yaw + this.yawRate * rem * 0.5 };
        const p = this.homeOf(i, pb, s / 2);
        f.tx = p.x; f.tz = p.z;
      }
      const e = smooth(u);
      f.x = f.fx + (f.tx - f.fx) * e; f.z = f.fz + (f.tz - f.fz) * e;
      f.lift = Math.sin(Math.PI * Math.min(1, u * 1.04)) ** 0.8 * (f.settle ? spec.walk.lift * 0.8 : b.lift);
      f.u = u;
      if (u >= 1) { f.swing = false; f.lift = 0; f.x = f.tx; f.z = f.tz; f.u = 0; f.settle = false; }
    }
  }

  private settle(body: BodyKin): void {
    const spec = this.spec;
    if (this.feet.some(f => f.swing)) return;     // one step at a time
    let worst = -1, wd = spec.settleTol;
    for (let i = 0; i < 4; i++) {
      const o = this.offsetOf(i, body), d = Math.hypot(o.x, o.z);
      if (d > wd) { wd = d; worst = i; }
    }
    if (worst >= 0) {
      const p = this.homeOf(worst, body);
      this.beginSwing(worst, spec.settleStep, p.x, p.z, true);
    }
  }

  /** Body-frame (x forward, z left) offset and height of a foot above its home, for the rig. */
  footLocal(i: number, body: BodyKin): { x: number; z: number; lift: number } {
    const o = this.offsetOf(i, body);
    return { x: this.spec.homes[i]!.x + o.x, z: this.spec.homes[i]!.z + o.z, lift: this.feet[i]!.lift };
  }
}
