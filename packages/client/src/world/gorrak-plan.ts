// Gorrak, the Mound King: the pure half of his on-field view (gorrak-view.ts). No three.js here, so every rule is unit tested:
//   * which clip each server attack plays and when its blow must land (the wind-up is stretched so the impact falls on the strike);
//   * how the emerge clip is slaved to the pit's eruption clock (PitEruption's `pitEruptionState().t`: ONE clock, no second timer);
//   * the visual hop of the rampage leap (the server keeps his body at the mound; the leap is a y arc + a short slide toward the landing);
//   * the boulder: torn from the ground, held overhead, hurled in an arc so it lands at the strike;
//   * the stage (hidden / emerging / live / dead) derived from the pit's state, and the hurt / frenzy rules from the latest message.
import { GORILLA_BOSS_CLIPS, GORILLA_BOSS_EMERGE_DURATION } from './gorilla-boss';
import { actionClipTime, actionFinished, smooth01, type ClipTiming } from './hushwater-fight';

export type { ClipTiming };
export type GorrakClip = 'slam' | 'swipe' | 'grab' | 'leap';
export type GorrakFx = 'ground_pound' | 'swipe' | 'seize' | 'boulder' | 'rampage';

/**
 * Seconds the eruption (pit clock, 0 = the intro telegraph) runs AHEAD of the emerge clip. The clip's roar beat (5.95 s) then falls on the pit's last
 * heave (6.6 s: "he stands and roars"), the clip's claw lunge (2.3 s) on the heave at 3.3 s where the pincers claw out, and his first push (0.7 s) is
 * under the dome (which only splits from 1.6 s).
 */
export const EMERGE_LEAD = 0.6;
/** Seconds into the emerge clip at pit-clock `pitT` (0 while the pit rumbles first; stays at the clip's end afterwards). */
export const emergeClipTime = (pitT: number): number => Math.min(GORILLA_BOSS_EMERGE_DURATION, Math.max(0, pitT - EMERGE_LEAD));
/** Pit-clock second at which the emerge clip has finished. */
export const EMERGE_END = EMERGE_LEAD + GORILLA_BOSS_EMERGE_DURATION;

// ───────── attacks ─────────
export interface AttackPlan {
  attack: string; clip: GorrakClip; fx: GorrakFx;
  /** Seconds (of the wind-up) BEFORE the server's strike at which the clip's impact must land: the boulder leaves his hand this long before it lands. */
  early: number;
}
/** Seconds a hurled boulder spends in the air at most (the clip's blow lands when it is released). */
export const BOULDER_FLIGHT = { min: 0.45, max: 0.75, clip: 0.6 } as const;
const PLANS: Record<string, AttackPlan> = {
  ground_pound: { attack: 'ground_pound', clip: 'slam', fx: 'ground_pound', early: 0 },
  swipe: { attack: 'swipe', clip: 'swipe', fx: 'swipe', early: 0 },
  seize: { attack: 'seize', clip: 'grab', fx: 'seize', early: 0 },
  boulder_hurl: { attack: 'boulder_hurl', clip: 'slam', fx: 'boulder', early: BOULDER_FLIGHT.clip },
  rampage: { attack: 'rampage', clip: 'leap', fx: 'rampage', early: 0 },
};
/** The plan for an `isl_boss` attack id; null for 'intro' and anything unknown. */
export const planAttack = (attack: string | undefined): AttackPlan | null => (attack && PLANS[attack]) || null;
/** The clip's impact moment (clip seconds) and its length. */
export function clipTiming(clip: GorrakClip): ClipTiming {
  const c = GORILLA_BOSS_CLIPS[clip] as { duration: number; impact?: number; grab?: number };
  return { duration: c.duration, impact: c.impact ?? c.grab ?? c.duration * 0.5 };
}
/** Seconds of real time from the telegraph at which the clip's impact lands (the strike, or `early` before it, never before 0.25 s). */
export const impactAt = (plan: AttackPlan, seconds: number): number => Math.max(0.25, Math.max(0.05, seconds) - plan.early);
/** Seconds into the clip `elapsed` s after the telegraph: the wind-up is stretched so the impact lands at `impactAt`, then it plays at its own pace. */
export const attackClipTime = (plan: AttackPlan, elapsed: number, seconds: number): number => actionClipTime(elapsed, impactAt(plan, seconds), clipTiming(plan.clip));
/** True once the clip has played out. */
export const attackFinished = (plan: AttackPlan, elapsed: number, seconds: number): boolean => actionFinished(elapsed, impactAt(plan, seconds), clipTiming(plan.clip));
/** Clip-seconds per real second while winding up. */
export const windupRateOf = (plan: AttackPlan, seconds: number): number => clipTiming(plan.clip).impact / impactAt(plan, seconds);

// ───────── the rampage leap (a visual hop: the body stays at the mound on the server) ─────────
export const LEAP_HEIGHT_M = 2.6;
export const LEAP_MAX_SLIDE_M = 3.6;
/** How far toward the landing he slides (m): a third of the way, never more than LEAP_MAX_SLIDE_M. */
export const leapSlide = (distToLanding: number): number => Math.min(LEAP_MAX_SLIDE_M, Math.max(0, distToLanding) * 0.33);
/** Height (m) above the floor `t` seconds into the leap clip: 0 until takeoff, a parabola to the landing (the clip's impact), 0 after. */
export function leapHeight(t: number): number {
  const c = GORILLA_BOSS_CLIPS.leap, u = (t - c.takeoff) / (c.impact - c.takeoff);
  return u <= 0 || u >= 1 ? 0 : 4 * LEAP_HEIGHT_M * u * (1 - u);
}
/** Fraction (0..1) of the slide toward the landing at clip time `t`: out during the flight, held a moment, back by the clip's end (the recovery). */
export function leapSlideFrac(t: number): number {
  const c = GORILLA_BOSS_CLIPS.leap;
  if (t <= c.takeoff) return 0;
  if (t < c.impact) return smooth01((t - c.takeoff) / (c.impact - c.takeoff));
  return 1 - smooth01((t - c.impact) / (c.duration - c.impact));
}
/** Roll (radians about his forward axis) of the leaping body: a lazy half turn of tilt in the air. */
export function leapTilt(t: number): number {
  const c = GORILLA_BOSS_CLIPS.leap, u = (t - c.takeoff) / (c.impact - c.takeoff);
  return u <= 0 || u >= 1 ? 0 : -0.35 * Math.sin(u * Math.PI);
}

// ───────── the boulder ─────────
export interface V3 { x: number; y: number; z: number }
/** Air time (s) of a boulder hurled `dist` m. */
export const boulderFlight = (dist: number): number => Math.min(BOULDER_FLIGHT.max, Math.max(BOULDER_FLIGHT.min, 0.32 + dist * 0.028));
/** A point on the parabola from `a` to `b` at fraction `u` (0..1) with `apex` metres of extra height at the middle. */
export function arcPoint(a: V3, b: V3, u: number, apex: number): V3 {
  const k = Math.min(1, Math.max(0, u));
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k + 4 * apex * k * (1 - k), z: a.z + (b.z - a.z) * k };
}
export type BoulderPhase = 'tear' | 'hold' | 'flight' | 'landed';
export interface BoulderState { phase: BoulderPhase; pos: V3; /** 0..1: how big the boulder is (it grows out of the floor). */ size: number; /** 0..1 progress inside the phase. */ u: number }
export interface BoulderPlan {
  /** Where it is torn from (local, floor level) and where it is held overhead. */
  source: V3; overhead: V3; target: V3;
  /** Seconds after the telegraph when it leaves his hand, and its air time (release + flight = the strike). */
  release: number; flight: number;
}
/** Plan one boulder: torn from the floor in front of him, lifted overhead, hurled to `target` so that it lands at `seconds`. */
export function planBoulder(source: V3, overhead: V3, target: V3, seconds: number): BoulderPlan {
  const dist = Math.hypot(target.x - overhead.x, target.z - overhead.z), flight = Math.min(boulderFlight(dist), Math.max(0.05, seconds * 0.6));
  return { source, overhead, target, flight, release: Math.max(0.1, seconds - flight) };
}
/** Where the boulder is `elapsed` s after the telegraph: grows and rises (0..70% of the wait), is held and shakes, then flies. */
export function boulderAt(p: BoulderPlan, elapsed: number): BoulderState {
  const e = Math.max(0, elapsed), lift = p.release * 0.7;
  if (e < lift) { const u = smooth01(e / Math.max(1e-3, lift)); return { phase: 'tear', pos: arcPoint(p.source, p.overhead, u, 0), size: 0.25 + 0.75 * u, u }; }
  if (e < p.release) return { phase: 'hold', pos: { ...p.overhead }, size: 1, u: (e - lift) / Math.max(1e-3, p.release - lift) };
  if (e < p.release + p.flight) { const u = (e - p.release) / p.flight, apex = 2.2 + Math.hypot(p.target.x - p.overhead.x, p.target.z - p.overhead.z) * 0.12; return { phase: 'flight', pos: arcPoint(p.overhead, p.target, u, apex), size: 1, u }; }
  return { phase: 'landed', pos: { ...p.target }, size: 1, u: 1 };
}

// ───────── the stage: what the pit says, as what he is doing ─────────
export type PitPhaseLike = 'buried' | 'erupting' | 'risen' | 'defeated';
export interface PitSnapshot { phase: PitPhaseLike; t: number }
export type Stage =
  | { kind: 'hidden' }
  | { kind: 'rising'; action: 'buried' | 'emerge'; actionT: number }
  | { kind: 'live' }
  | { kind: 'dead'; actionT: number };
/**
 * Derive what Gorrak is doing from the pit's own state (the pit owns the 7.2 s eruption clock, the 45 s / 240 s reset rules and the late-join logic, so he can
 * never disagree with the mound): buried = not drawn; erupting = the buried crouch, then the emerge clip slaved to the same clock; risen = alive on the
 * field; defeated = the death clip, then down for good until the pit resets.
 */
export function stageOf(pit: PitSnapshot | null): Stage {
  if (!pit || pit.phase === 'buried') return { kind: 'hidden' };
  if (pit.phase === 'erupting') return pit.t < EMERGE_LEAD ? { kind: 'rising', action: 'buried', actionT: pit.t } : { kind: 'rising', action: 'emerge', actionT: emergeClipTime(pit.t) };
  if (pit.phase === 'defeated') return { kind: 'dead', actionT: Math.min(pit.t, GORILLA_BOSS_CLIPS.dead.duration) };
  return { kind: 'live' };
}
/** True while the eruption's emerge clip is still the thing on screen (the roar of the 'phase' event may only start after it). */
export const emergeDone = (pit: PitSnapshot | null): boolean => !!pit && (pit.phase !== 'erupting' || pit.t >= EMERGE_END);

// ───────── message rules ─────────
/** Seconds between two flinches. */
export const HURT_COOLDOWN = 1.3;
/** A flinch is due when hp fell by more than 1.2 % of max, he is alive, no flinch is cooling down, and nothing that must not be interrupted is playing. */
export function shouldFlinch(prevFrac: number, frac: number, sinceLast: number, busy: boolean): boolean {
  return frac > 0 && frac < prevFrac - 0.012 && sinceLast > HURT_COOLDOWN && !busy;
}
/** Frenzy (red eyes, steam, embers) from the phase number: phase 3 while alive. */
export const frenzyTarget = (phase: number, alive: boolean): number => (alive && phase >= 3 ? 1 : 0);
/** Yaw (radians; forward = (sin, cos)) from the mound toward (dx, dz), or `fallback` when the point is on top of it. */
export const yawToward = (dx: number, dz: number, fallback: number): number => (Math.hypot(dx, dz) < 0.5 ? fallback : Math.atan2(dx, dz));
/** Turn `yaw` toward `target` at most `rate` rad/s over `dt`. */
export function turnToward(yaw: number, target: number, rate: number, dt: number): number {
  let d = (target - yaw) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
  const step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? yaw + d : yaw + Math.sign(d) * step;
}
/** What a strike does to the viewer: thrown (kick) when inside `radius` of the mark. */
export const insideMark = (px: number, pz: number, mx: number, mz: number, radius: number): boolean => Math.hypot(px - mx, pz - mz) <= radius;

/** Per-tier budgets (the lights are Gorrak's own: at most two, none on low). */
export const GORRAK_TIERS = {
  low: { light: false, dust: 48, chips: 0, embers: 0, steam: false, decals: 3, grit: 6, flat: 6 },
  medium: { light: true, dust: 90, chips: 10, embers: 2, steam: true, decals: 5, grit: 14, flat: 8 },
  high: { light: true, dust: 150, chips: 18, embers: 4, steam: true, decals: 7, grit: 26, flat: 10 },
} as const;
