// Pure motion helpers for the island animals (no THREE objects, no scene): gait timing driven by DISTANCE TRAVELLED (so a planted
// foot never slides), leg-cycle shapes, diagonal / lateral-sequence leg phase offsets, ground-normal tilt (capped), wing-beat
// poses, snake waves and a few little behaviour timers. Everything is deterministic from its arguments, so it is unit-tested
// (animal-motion.test.ts) and shared by world/animals.ts, world/animal-figure.ts and the cave creatures.

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const smooth01 = (t: number): number => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
const wrap01 = (u: number): number => u - Math.floor(u);

/** How a species moves its feet. */
export type Gait = 'walk' | 'trot' | 'bird' | 'sprawl' | 'crab' | 'none';

/** Fraction of the cycle a foot is on the ground, per gait. */
export const DUTY: Record<Gait, number> = { walk: 0.62, trot: 0.5, bird: 0.58, sprawl: 0.6, crab: 0.55, none: 0.5 };

export interface QuadPhase { fl: number; fr: number; hl: number; hr: number }

/**
 * Leg phase offsets (fractions of a cycle). Trot: diagonal pairs move together (front-left with hind-right). Walk: the 4-beat
 * lateral sequence (hind-left, front-left, hind-right, front-right, a quarter cycle apart).
 */
export function quadPhases(gait: 'walk' | 'trot'): QuadPhase {
  return gait === 'trot' ? { fl: 0, hr: 0, fr: 0.5, hl: 0.5 } : { hl: 0, fl: 0.25, hr: 0.5, fr: 0.75 };
}

/** Where one leg is in its cycle `u` (0..1): hip swing angle (positive = foot behind the hip), knee lift 0..1, and whether it is planted. */
export interface LegState { theta: number; lift: number; stance: boolean }

/**
 * Leg cycle for a leg of length `len` swinging at most `amp` radians. In stance the foot moves back relative to the body at a
 * constant rate (so with the cycle driven by distance, it stays put on the ground); in swing it returns quickly with a smooth
 * ease and lifts its knee.
 */
export function legCycle(u: number, amp: number, len: number, duty: number): LegState {
  const w = wrap01(u), S = len * Math.sin(amp);
  if (w < duty) {
    const s = -S + 2 * S * (w / duty);
    return { theta: Math.asin(clamp(s / len, -1, 1)), lift: 0, stance: true };
  }
  const k = (w - duty) / (1 - duty);
  const s = S - 2 * S * smooth01(k);
  return { theta: Math.asin(clamp(s / len, -1, 1)), lift: Math.sin(Math.PI * k), stance: false };
}

/** Distance (m) the body covers in one full cycle while the stance feet stay planted. */
export function strideLength(len: number, amp: number, duty: number): number {
  return (2 * len * Math.sin(amp)) / duty;
}

/** Advance a cycle phase (in cycles) by a distance travelled. Never goes backwards; tiny jumps (teleports) are ignored. */
export function advanceStride(phase: number, dist: number, stride: number): number {
  if (!(dist > 0) || !(stride > 0) || dist > 6) return phase;
  return wrap01(phase + dist / stride);
}

/** Body drop (m) while a stance leg is angled `theta` from the vertical: the hip is lowest when the leg is furthest from vertical. */
export function hipDrop(len: number, theta: number): number { return len * (1 - Math.cos(theta)); }

/**
 * Pitch and roll (rad, three.js 'YXZ' Euler: rotation.x and rotation.z) that lay a body of half length `halfLen` and half width
 * `halfWid`, heading `yaw`, flat on the ground. `height(x, z)` is the ground. Capped at `cap` so nothing stands on a wall.
 */
export function groundTilt(height: (x: number, z: number) => number, x: number, z: number, yaw: number, halfLen: number, halfWid: number, cap = 0.45): { pitch: number; roll: number } {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const hf = height(x + fx * halfLen, z + fz * halfLen), hb = height(x - fx * halfLen, z - fz * halfLen);
  const hr = height(x + rx * halfWid, z + rz * halfWid), hl = height(x - rx * halfWid, z - rz * halfWid);
  const pitch = -Math.atan2(hf - hb, 2 * Math.max(0.01, halfLen)), roll = Math.atan2(hr - hl, 2 * Math.max(0.01, halfWid));
  return { pitch: clamp(Number.isFinite(pitch) ? pitch : 0, -cap, cap), roll: clamp(Number.isFinite(roll) ? roll : 0, -cap, cap) };
}

/** Approach a target angle without overshoot (used for the tilt so it eases over bumps). */
export function easeTo(cur: number, target: number, dt: number, rate: number): number {
  return cur + (target - cur) * (1 - Math.exp(-rate * Math.max(0, dt)));
}

export type WingKind = 'soar' | 'flutter' | 'bound' | 'bat' | 'flap';
export interface WingPose {
  /** Raise of the inner wing (rad, + = tip up). */
  flap: number;
  /** Extra lag of the hand wing behind the arm (rad). */
  lag: number;
  /** 0 spread .. 1 half closed (bounding flight and the bat's upstroke fold the hand). */
  tuck: number;
}

/**
 * Wing pose of a flying animal at time `t`. soar: gull / pelican, strong beats in bursts and long glides; bound: parrot, beats
 * then a closed-wing dip; bat: slow deep beats with the hand folding on the upstroke; flutter: a panicked blur.
 */
export function wingPose(kind: WingKind, t: number, seed: number, scared = false): WingPose {
  switch (kind) {
    case 'soar': {
      const g = smooth01((Math.sin(t * 0.45 + seed * 3) - 0.1) * 2.5);
      const w = Math.sin(t * 5.2 + seed * 9), w2 = Math.sin(t * 5.2 + seed * 9 - 0.9);
      return { flap: (1 - g) * w * 0.62 + g * (0.1 + 0.05 * Math.sin(t * 2.1 + seed * 5)), lag: (1 - g) * w2 * 0.3 - g * 0.05, tuck: 0 };
    }
    case 'bound': {
      const cyc = t * 2.2 + seed * 5, burst = wrap01(cyc) < 0.7;
      const w = Math.sin(t * 22 + seed * 9);
      return { flap: burst ? w * 0.75 : 0.15, lag: burst ? Math.sin(t * 22 + seed * 9 - 1) * 0.25 : 0, tuck: burst ? 0 : 0.85 };
    }
    case 'bat': {
      const r = scared ? 15 : 9.5, a = Math.sin(t * r + seed * 9);
      return { flap: a * 0.85, lag: Math.sin(t * r + seed * 9 - 1.1) * 0.35, tuck: Math.max(0, -Math.cos(t * r + seed * 9)) * 0.4 };
    }
    case 'flutter': return { flap: 0.5 + Math.sin(t * 30 + seed) * 0.5, lag: 0.1, tuck: 0 };
    default: return { flap: Math.sin(t * 12 + seed * 9) * 0.7, lag: Math.sin(t * 12 + seed * 9 - 1) * 0.25, tuck: 0 };
  }
}

/** Lateral displacement (m) of snake body point `i` of `n` at time `t`: a travelling wave that grows toward the tail. */
export function snakeWave(i: number, n: number, t: number, amp: number, speed: number): number {
  const s = n <= 1 ? 0 : i / (n - 1);
  return Math.sin(t * speed - s * 9) * amp * (0.35 + 0.65 * s);
}

/** A chicken-style head bob: the head holds still, then snaps forward (sawtooth, 0..1). */
export function headBob(phase: number): number {
  const w = wrap01(phase);
  return w < 0.55 ? 0 : smooth01((w - 0.55) / 0.1) * (w < 0.7 ? 1 : 1 - smooth01((w - 0.7) / 0.3));
}

/** 0..1 how far a startle has taken the animal: freezes and looks up as the player gets near, before it is scared off. */
export function alertness(near: number): number { return smooth01((near - 0.1) / 0.35); }

/** Simple deterministic idle behaviour schedule: which of a few idle behaviours is running at time t (-1 = none). */
export function idleBehaviour(t: number, seed: number, count: number, period = 7): { which: number; u: number } {
  const c = t / period + seed * 13.7, k = Math.floor(c), u = c - k;
  const h = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453;
  const r = h - Math.floor(h);
  return r < 0.55 || u > 0.5 ? { which: -1, u: 0 } : { which: Math.min(count - 1, Math.floor(((r - 0.55) / 0.45) * count)), u: u / 0.5 };
}
