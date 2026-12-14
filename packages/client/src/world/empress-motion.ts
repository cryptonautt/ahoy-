// Pure helpers for the Blackwing Empress's look (empress-view.ts): size, hover height, the ghost-like float, how fast the flap blend may
// change, and the planner that turns `isl_boss` events into glowing-light effects. No three.js, no state: all of it is unit tested.

/** How big she is. 1 = the 2.6 m figure the boss was first specified at; 2.3 = a towering ~6 m body and a wingspan of ~15 m when the wings are open.
 *  Must match EMPRESS_SCALE in scripts/build-empress.mjs (the model itself is built at this size, in metres). */
export const EMPRESS_SCALE = 2.3;
export const EMPRESS_HEIGHT = 2.6 * EMPRESS_SCALE;
/** Wingspan with the wings open (cast pose), metres. */
export const EMPRESS_WINGSPAN = 15;
/** Arena radius the wings must never reach (the cave's arena is 34 m). */
export const ARENA_WALL_MARGIN = 3;

const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const smooth01 = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** Height of her hem above the floor: floats like the ghosts (low), but her crown stays at least `clearance` m under the roof. */
export function hoverHeight(roofGap: number, clearance = 3): number {
  const want = 1.0 * EMPRESS_SCALE;                          // ghosts float 1.0..1.6 m; she is 2.3 times as big
  return clamp(Math.min(want, roofGap - EMPRESS_HEIGHT - clearance - 0.5 * EMPRESS_SCALE), 0.6, 8);
}

export interface Float { x: number; z: number; y: number; vx: number; vz: number; pitch: number; roll: number }
/** Her float at time t: a slow vertical bob, a small lazy lissajous drift (at most `drift` m from the anchor) and a lean into the drift. Pure and periodic-ish. */
export function empressFloat(t: number, drift = 4, out: Float = { x: 0, z: 0, y: 0, vx: 0, vz: 0, pitch: 0, roll: 0 }): Float {
  const a = 0.14 * t, b = 0.22 * t + 1.1;
  out.x = drift * (0.6 * Math.sin(a) + 0.4 * Math.sin(2.3 * a + 0.7));
  out.z = drift * (0.6 * Math.sin(b) + 0.4 * Math.sin(1.7 * b + 2.1));
  out.vx = drift * (0.6 * 0.14 * Math.cos(a) + 0.4 * 2.3 * 0.14 * Math.cos(2.3 * a + 0.7));
  out.vz = drift * (0.6 * 0.22 * Math.cos(b) + 0.4 * 1.7 * 0.22 * Math.cos(1.7 * b + 2.1));
  out.y = 0.35 * EMPRESS_SCALE * Math.sin(TAU * t / 5.2) * 0.5 + 0.1 * EMPRESS_SCALE * Math.sin(TAU * t / 3.1 + 1);
  out.pitch = clamp(0.012 * out.vz, -0.08, 0.08) + 0.02 * Math.sin(0.5 * t);
  out.roll = clamp(-0.012 * out.vx, -0.08, 0.08);
  return out;
}
/** Largest |offset| the float can ever have from its anchor (m). */
export const floatReach = (drift = 4): number => drift * 1.0 + 0.0;

/** Move `v` toward `target` no faster than `rate` per second (never snaps). */
export function approach(v: number, target: number, rate: number, dt: number): number {
  const d = target - v, step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? target : v + Math.sign(d) * step;
}
/** Turn `yaw` toward `target` (shortest way) no faster than `rate` rad/s. */
export function turnToward(yaw: number, target: number, rate: number, dt: number): number {
  let d = (target - yaw) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU;
  const step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? yaw + d : yaw + Math.sign(d) * step;
}
/** The flap weight she idles at: wanders slowly between a lazy beat and a stronger one. */
export const idleFlapWeight = (t: number): number => 0.45 + 0.25 * Math.sin(TAU * t / 17) + 0.08 * Math.sin(TAU * t / 6.3);
/** Weights of the three clips for a flap blend `wf` (0..1) and a cast envelope `cw` (0..1): they always sum to 1. */
export function clipWeights(wf: number, cw: number): { hover: number; flap: number; cast: number } {
  const c = clamp(cw, 0, 1), f = clamp(wf, 0, 1);
  return { hover: (1 - c) * (1 - f), flap: (1 - c) * f, cast: c };
}
/** Envelope of the one-shot cast clip: eases in over `edge` s, holds, eases out. */
export function castEnvelope(tc: number, duration: number, edge = 0.4): number { return smooth01(tc / edge) * (1 - smooth01((tc - (duration - edge)) / edge)); }

// ───────── boss events -> light effects ─────────
export interface MarkLike { x: number; z: number }
export type BossEventLike =
  | { t: 'telegraph'; attack: string; seconds: number; radius: number; marks?: MarkLike[]; rMark?: number }
  | { t: 'strike'; attack: string; radius: number; marks?: MarkLike[]; rMark?: number }
  | { t: 'phase'; phase: number }
  | { t: 'defeated' };
export interface Sigil { x: number; z: number; r: number; seconds: number; hand: 0 | 1 }
export interface FxPlan {
  /** Play the cast clip. */ cast: boolean;
  /** Ground sigils (growing during the telegraph; each also names the hand that raises its orb). */ sigils: Sigil[];
  /** Orbs fly to the sigils now and burst. */ strike: boolean;
  /** A charging core / shock ring of this radius (m) over `seconds`. */ nova: { radius: number; seconds: number } | null;
  /** Flap harder for this long (s). */ flapBoost: number;
  /** She shudders, folds and dissolves. */ defeat: boolean;
  /** The marks the strike lands on (same as the sigils). */ marks: MarkLike[];
}
const NONE: FxPlan = { cast: false, sigils: [], strike: false, nova: null, flapBoost: 0, defeat: false, marks: [] };
export function planBossEvent(ev: BossEventLike | null): FxPlan {
  if (!ev) return { ...NONE };
  if (ev.t === 'defeated') return { ...NONE, defeat: true };
  if (ev.t === 'phase') return { ...NONE, cast: true, flapBoost: 2 };
  if (ev.t === 'telegraph') {
    if (ev.attack === 'intro') return { ...NONE, flapBoost: Math.max(2, ev.seconds) };
    const marks = ev.marks ?? [];
    const sigils = marks.map((m, i): Sigil => ({ x: m.x, z: m.z, r: ev.rMark ?? ev.radius, seconds: ev.seconds, hand: (i % 2) as 0 | 1 }));
    if (!marks.length && ev.radius > 0) return { ...NONE, cast: true, nova: { radius: ev.radius, seconds: ev.seconds }, flapBoost: ev.seconds };
    return { ...NONE, cast: true, sigils, marks, flapBoost: ev.seconds };
  }
  // strike
  if (!ev.marks?.length && ev.radius > 0) return { ...NONE, strike: true, nova: { radius: ev.radius, seconds: 0 } };
  return { ...NONE, strike: true, marks: ev.marks ?? [] };
}

/** Position of an orb (x, y, z) through its life. stage 'rise' u 0..1: hand -> hover point; 'hold': wobbles at the hover point; 'fly' u 0..1: hover point -> mark along an arc. Continuous at the joins. */
export type V3 = [number, number, number];
export function orbPosition(stage: 'rise' | 'hold' | 'fly', u: number, hand: V3, hover: V3, mark: V3, t = 0): V3 {
  const k = clamp(u, 0, 1);
  if (stage === 'rise') { const e = smooth01(k); return [hand[0] + (hover[0] - hand[0]) * e, hand[1] + (hover[1] - hand[1]) * e, hand[2] + (hover[2] - hand[2]) * e]; }
  if (stage === 'hold') { const w = 0.35 * EMPRESS_SCALE * 0.3; return [hover[0] + w * Math.sin(2.1 * t) * 0.5, hover[1] + w * Math.sin(1.7 * t), hover[2] + w * Math.sin(1.9 * t) * 0.5]; }
  const e = k * k * (3 - 2 * k), arc = Math.sin(Math.PI * k) * 1.5 * (1 - k);
  return [hover[0] + (mark[0] - hover[0]) * e, hover[1] + (mark[1] - hover[1]) * e + arc, hover[2] + (mark[2] - hover[2]) * e];
}
