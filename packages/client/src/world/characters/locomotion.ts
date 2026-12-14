// Pure locomotion maths for characters walking on terrain (no three.js, no DOM: unit-tested in locomotion.test.ts).
// The gait phase advances with DISTANCE travelled (not wall-clock time), so planted feet match the ground speed and
// never skate; the foot planner turns sampled ground heights into foot / pelvis offsets; the lean helpers turn slopes,
// acceleration and turning into capped body tilts.
import { runWeight, strideFor } from './gait-retarget';

/** Gait kinds: the walk cycle (stance ~0.62 of the cycle) and the run cycle (~0.33), both retargeted from motion references (gait-data.ts). */
export type GaitKind = 'walk' | 'run';

/** Walk → run above this ground speed (m/s), run → walk below the lower one (hysteresis). */
export const RUN_ENTER = 3.1;
export const RUN_EXIT = 2.4;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ss = (x: number) => { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); };
const sstep = (e0: number, e1: number, x: number) => ss((x - e0) / (e1 - e0));

export function gaitKind(speed: number, prev: GaitKind): GaitKind {
  return prev === 'run' ? (speed < RUN_EXIT ? 'walk' : 'run') : speed > RUN_ENTER ? 'run' : 'walk';
}

/** Leg length (hip joint to ankle, m) the stride model is stated for: rig.ts Y.hipJoint - Y.ankle (checked in gait-retarget.test.ts). */
export const REF_LEG = 0.83;

/**
 * Ground distance covered by one full cycle (two steps) at `speed`: the motion-reference strides of gait-retarget.ts
 * (walk: Mr Man Walking, run: Low Poly Pirate), stretched with speed^0.55..0.6 within fixed limits, and cross-faded from
 * the walk stride to the run stride over the same speed band as the pose tables (`runWeight`), so it is CONTINUOUS in
 * speed (no jump when the gait kind flips). Cadence is speed / strideLength. `kind` only exists for API compatibility.
 */
export function strideLength(speed: number, _kind?: GaitKind, walkOnly = false): number {
  const v = Math.max(0, speed), w = walkOnly ? 0 : runWeight(v, RUN_EXIT, RUN_ENTER);
  return lerp(strideFor('walk', v, REF_LEG), strideFor('run', v, REF_LEG), w);
}

/** Idle / walk / run weights for a ground speed; always sum to 1. Used to scale gait-only effects. */
export function gaitBlend(speed: number): { idle: number; walk: number; run: number } {
  const idle = 1 - sstep(0.25, 1.0, speed);
  const run = Math.min(1 - idle, sstep(RUN_EXIT, RUN_ENTER + 0.4, speed));
  return { idle, run, walk: 1 - idle - run };
}

/** Gait phase (cycles, 0..1) advanced by distance. Left foot strikes at phase 0, right foot at 0.5. */
export class GaitState {
  phase = 0;
  kind: GaitKind = 'walk';
  /** Distance per cycle at the last update (m). */
  stride = 1;
  /** Use the walk stride at every speed (the figure shows the walk cycle only). */
  walkOnly = false;

  reset(phase = 0): void { this.phase = phase; this.kind = 'walk'; }

  /** Advance by `speed`·`dt` metres. Returns a bitmask of foot strikes crossed: 1 = left, 2 = right. */
  update(speed: number, dt: number): number {
    this.kind = gaitKind(speed, this.kind);
    this.stride = strideLength(speed, this.kind, this.walkOnly);
    if (speed <= 0.05 || dt <= 0) return 0;
    const dp = Math.min(0.5, (speed * dt) / this.stride);
    const p0 = this.phase;
    let p1 = p0 + dp;
    let hit = 0;
    if (p0 < 0.5 && p1 >= 0.5) hit |= 2;
    if (p1 >= 1) { hit |= 1; p1 -= 1; if (p1 >= 0.5) hit |= 2; }
    this.phase = p1;
    return hit;
  }
}

// ───────── ground contact ─────────

/** Largest body tilts (rad): forward on uphill, back on downhill, sideways on a cross slope. */
export const LEAN_MAX = { forward: 0.3, back: 0.16, roll: 0.1 } as const;

/** Slope angle (rad, + = rising ahead) from ground heights `dist` metres ahead and behind. */
export function slopeAngle(hAhead: number, hBehind: number, dist: number): number {
  return Math.atan2(hAhead - hBehind, 2 * Math.max(1e-3, dist));
}

/** Body lean for a slope angle (rad, + = uphill ahead) and cross slope (+ = ground higher on the character's left). */
export function groundLean(slopeFwd: number, slopeSide: number): { pitch: number; roll: number } {
  const pitch = clamp(0.8 * slopeFwd, -LEAN_MAX.back, LEAN_MAX.forward);
  // Ground higher on the left: lean the body right (so the head stays over the feet) = positive z roll here.
  const roll = clamp(0.5 * slopeSide, -LEAN_MAX.roll, LEAN_MAX.roll);
  return { pitch, roll };
}

/** 0..1: how steep the ground ahead is (grade = rise/run); cautious climbing gait above ~0.6. */
export function steepness(grade: number): number { return sstep(0.45, 0.8, Math.abs(grade)); }

/** Forward lean (rad) for acceleration (m/s²): leans forward when speeding up, back when braking. */
export function accelLean(accel: number): number { return clamp(0.014 * accel, -0.12, 0.2); }

/** Body roll (rad) for turning: banks into the turn. `yawRate` rad/s (+ = turning toward the character's left). */
export function turnBank(yawRate: number, speed: number): number { return clamp(-0.022 * yawRate * Math.min(speed, 7), -0.14, 0.14); }

export interface FootPlan {
  /** Pelvis height offset (m, root space). */ pelvis: number;
  /** Ankle target offsets (m, root space) for the left / right foot. */ yL: number; yR: number;
}
export const FOOT_LIMITS = { down: -0.45, up: 0.4, pelvisDown: -0.4, pelvisUp: 0.12 } as const;

/**
 * Foot IK plan. dyL / dyR = ground height under each foot relative to the root's ground (m); liftL / liftR = how far
 * the posed foot is above the sole's resting height (0 = planted); sink = how far a planted foot presses into soft
 * ground (m). Feet follow the ground only as far as they are planted (swinging feet keep their arc); the pelvis drops
 * toward the lower foot so the leg on the low side is not over-stretched.
 */
export function planFeet(dyL: number, dyR: number, liftL: number, liftR: number, sink: number): FootPlan {
  const cl = (v: number) => clamp(v, FOOT_LIMITS.down, FOOT_LIMITS.up);
  const a = cl(dyL), b = cl(dyR);
  const lo = Math.min(a, b), mean = 0.5 * (a + b);
  const pelvis = clamp(0.5 * lo + 0.5 * mean, FOOT_LIMITS.pelvisDown, FOOT_LIMITS.pelvisUp);
  const plant = (lift: number) => 1 - sstep(0.015, 0.12, lift);
  return { pelvis, yL: a - sink * plant(liftL), yR: b - sink * plant(liftR) };
}

/** Clamp an ankle target so it is within `len` of the hip joint (the leg can never be asked to over-stretch). */
export function clampToReach(hip: readonly [number, number, number], t: [number, number, number], len: number): [number, number, number] {
  const dx = t[0] - hip[0], dy = t[1] - hip[1], dz = t[2] - hip[2];
  const d = Math.hypot(dx, dy, dz);
  if (d <= len || d < 1e-9) return t;
  const k = len / d;
  return [hip[0] + dx * k, hip[1] + dy * k, hip[2] + dz * k];
}

/** Foot pitch correction (rad, + = toes down) that lays a sole on a slope of angle `slope` (+ = rising ahead). */
export function footPitchFor(slope: number, lift: number): number {
  return -slope * (1 - sstep(0.02, 0.14, lift));
}

/** Exponential smoothing factor for a rate (1/s). */
export function smoothK(rate: number, dt: number): number { return 1 - Math.exp(-Math.max(0, dt) * rate); }

/** What the figure needs each frame to walk believably on terrain. All fields are in the figure's root space. */
export interface Locomotion {
  /** Ground speed (m/s). */ speed: number;
  /** Always use the walk cycle, whatever the speed (villagers, crew, enemies: only the player runs; npc-loco.ts). */ walkOnly?: boolean;
  /** Gait phase (cycles, 0..1; GaitState.phase) and the distance per cycle (m). */ phase: number; stride: number;
  /** Turn rate (rad/s, + = toward the character's left). */ yawRate: number;
  /** Ground height (m) at root-local (x, z) relative to the root's own ground height. Null = flat. */
  groundAt: ((lx: number, lz: number) => number) | null;
  /** How far planted feet press into the surface (sand, mud, shallows), m. */ sink: number;
}
