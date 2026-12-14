// Fenrath the Moonfang (Turtle Cove's boss), the pure part (no three.js, no DOM): which clip each server attack plays, how long the claw trail
// shows, how hard each blow shakes the cave and what effect belongs to it. Everything here is deterministic and unit tested (moonfang-plan.test.ts);
// moonfang-view.ts only draws what these return. The clips are the offline build's (scripts/build-werewolf.mjs, authored on the wolf_guy rig) and their numbers come from the generated werewolf-boss-data.ts.
import { actionClipTime, actionFinished, smooth01, type ClipTiming } from './hushwater-fight';

export { actionClipTime, actionFinished, smooth01, type ClipTiming };
export type WolfClip = 'idle' | 'walk' | 'claw' | 'maul' | 'whirl' | 'howl' | 'leap' | 'rake' | 'hurt' | 'death';
/** What the figure is doing: a one-shot clip (with the time into it) or the idle loop. */
export type WolfAction = 'none' | Exclude<WolfClip, 'idle' | 'walk'>;
/** The effect family of an attack. */
export type WolfFx = 'claw' | 'maul' | 'whirl' | 'barrage' | 'ring' | 'rake' | 'leap' | 'lance';

export interface ClipTable { [clip: string]: { duration: number; loop?: boolean; impact?: number; release?: number; takeoff?: number; peak?: number; stride?: number } }

/** Used when the build's table has no entry. */
export const FALLBACK_CLIPS: Record<Exclude<WolfAction, 'none'>, ClipTiming> = {
  claw: { duration: 1.8, impact: 0.9 }, maul: { duration: 2.2, impact: 1.2 }, whirl: { duration: 2.0, impact: 1.0 }, howl: { duration: 3.0, impact: 1.4 },
  leap: { duration: 2.4, impact: 1.7 }, rake: { duration: 1.8, impact: 0.9 }, hurt: { duration: 0.7, impact: 0.2 }, death: { duration: 3.2, impact: 2.4 },
};

/** The clip a boss attack plays, or null when it is not one the figure animates (the intro is the howl). */
export function wolfClipFor(attack: string | undefined): Exclude<WolfAction, 'none'> | null {
  switch (attack) {
    case 'claw_slash': case 'frenzy_claw': return 'claw';
    case 'maul_smash': case 'frenzy_maul': return 'maul';
    case 'whirlwind': return 'whirl';
    case 'howl_barrage': case 'pack_ring': case 'intro': return 'howl';
    case 'rending_rake': case 'moon_lance': return 'rake';   // the lance: claws driven into the floor, then the moonlight runs out along it
    case 'moon_leap': return 'leap';
    default: return null;
  }
}
/** The effect family of a boss attack id. */
export function wolfFxOf(attack: string | undefined): WolfFx | null {
  switch (attack) {
    case 'claw_slash': case 'frenzy_claw': return 'claw';
    case 'maul_smash': case 'frenzy_maul': return 'maul';
    case 'whirlwind': return 'whirl';
    case 'howl_barrage': return 'barrage';
    case 'pack_ring': return 'ring';
    case 'rending_rake': return 'rake';
    case 'moon_lance': return 'lance';
    case 'moon_leap': return 'leap';
    default: return null;
  }
}

/** `{duration, impact}` of a clip from the build's table (its `release` / `peak` / `takeoff`-based marker stands in for the impact where it has no own). */
export function timingOfClip(table: ClipTable | undefined, clip: Exclude<WolfAction, 'none'>): ClipTiming {
  const raw = table?.[clip], fb = FALLBACK_CLIPS[clip];
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const duration = num(raw?.duration) ?? fb.duration;
  const impact = num(raw?.impact) ?? num(raw?.release) ?? num(raw?.peak) ?? Math.min(fb.impact, duration * 0.95);
  return { duration, impact: Math.min(impact, duration) };
}

/** Camera-shake peak (0..1) of a blow. */
export function wolfShake(what: string): number {
  switch (what) {
    case 'maul_smash': return 0.9;
    case 'frenzy_maul': return 0.95;
    case 'moon_leap': return 1;
    case 'whirlwind': return 0.6;
    case 'claw_slash': case 'frenzy_claw': return 0.45;
    case 'howl_barrage': return 0.5;
    case 'pack_ring': return 0.45;
    case 'rending_rake': return 0.55;
    case 'moon_lance': return 0.5;
    case 'phase': return 1;
    case 'defeated': return 0.8;
    case 'land': return 0.35;
    default: return 0.3;
  }
}

/**
 * The clip-seconds window during which the claws' glowing trail is drawn: a short run-up to the impact and a tail after it. A spin shows its trail the
 * whole way round; a leap and a howl have none (the leap's blow is the landing, drawn by the shock ring).
 */
export function trailWindow(clip: WolfAction, timing: ClipTiming): [number, number] | null {
  switch (clip) {
    case 'claw': return [Math.max(0, timing.impact - 0.5), Math.min(timing.duration, timing.impact + 0.5)];
    case 'maul': return [Math.max(0, timing.impact - 0.4), Math.min(timing.duration, timing.impact + 0.12)];
    case 'whirl': return [Math.max(0, timing.impact - 0.6), Math.min(timing.duration, timing.impact + 0.6)];
    case 'rake': return [Math.max(0, timing.impact - 0.3), Math.min(timing.duration, timing.impact + 0.4)];
    default: return null;
  }
}
/** 0..1 strength of the trail at clip time `t` inside its window (fades in over the first quarter, out over the last 40 %). */
export function trailStrength(t: number, win: readonly [number, number] | null): number {
  if (!win || t < win[0] || t > win[1]) return 0;
  const u = (t - win[0]) / Math.max(1e-6, win[1] - win[0]);
  return smooth01(u / 0.25) * (1 - smooth01((u - 0.6) / 0.4));
}

/** A claw-trail ribbon (between the two hands): the last `cap` samples of (base, tip) pairs, newest first. `age` of each sample is its life in seconds. */
export interface TrailSample { bx: number; by: number; bz: number; tx: number; ty: number; tz: number; age: number }
export class BladeTrail {
  readonly samples: TrailSample[] = [];
  constructor(readonly cap = 24, readonly life = 0.28) {}
  /** Add a sample (only when the trail is being drawn) and age the old ones. */
  push(base: readonly [number, number, number], tip: readonly [number, number, number], dt: number, draw: boolean): void {
    for (const s of this.samples) s.age += dt;
    while (this.samples.length && (this.samples[this.samples.length - 1]!.age > this.life || this.samples.length > this.cap)) this.samples.pop();
    if (draw) this.samples.unshift({ bx: base[0], by: base[1], bz: base[2], tx: tip[0], ty: tip[1], tz: tip[2], age: 0 });
  }
  /** Fade (1 new .. 0 old) of sample i. */
  fade(i: number): number { const s = this.samples[i]; return s ? Math.max(0, 1 - s.age / this.life) : 0; }
  clear(): void { this.samples.length = 0; }
}

/** The spectral columns of a howl barrage / pack ring: a staggered start per mark so they do not all land in one frame. */
export function columnDelay(index: number, count: number): number { return count <= 1 ? 0 : (index / (count - 1)) * 0.35; }

/** Points along the rake's dust stream (for the particles): `n` samples spread over distance `len`, widening by `half` rad. Deterministic in `seed`. */
export function breathPoints(n: number, len: number, half: number, seed: number): { d: number; a: number }[] {
  const out: { d: number; a: number }[] = [];
  for (let i = 0; i < n; i++) {
    const h = Math.sin((seed + 1) * 12.9898 + i * 78.233) * 43758.5453, r1 = h - Math.floor(h);
    const h2 = Math.sin((seed + 3) * 39.3468 + i * 11.135) * 24634.6345, r2 = h2 - Math.floor(h2);
    out.push({ d: len * (0.12 + 0.88 * (i + r1 * 0.6) / n), a: (r2 * 2 - 1) * half * (0.25 + 0.75 * (i / n)) });
  }
  return out;
}

/** Idle-vs-action weights for the mixer: only the playing action (or `idle`) has weight; `fadeIn`/`fadeOut` in seconds are the cross-fade times. */
export const WOLF_FADE = { in: 0.18, out: 0.25, idle: 0.35 } as const;
/** Moon glow (0..1) of the body: rises through phases 2 and 3, a spike while he howls. */
export function wolfHeat(phase: number, frenzy: number, howling: boolean): number {
  return Math.min(1, 0.12 + 0.12 * Math.max(0, phase - 1) + 0.45 * frenzy + (howling ? 0.25 : 0));
}

/** The attacks whose marks are drawn as moon sigils during the telegraph. */
export const SIGIL_ATTACKS: readonly string[] = ['howl_barrage', 'pack_ring', 'moon_leap', 'rending_rake', 'moon_lance'];

export interface Pt2 { x: number; z: number }
export interface LanceSpike { x: number; z: number; /** seconds after the strike at which it erupts */ delay: number; /** distance from the origin (m) */ d: number }
/** The moon lance: spikes erupt one after another along the marks, nearest to him first, the whole line inside `total` s (so the first is at the strike). */
export function lanceSpikes(origin: Pt2, marks: readonly Pt2[], total = 0.3): LanceSpike[] {
  const pts = marks.map(m => ({ x: m.x, z: m.z, d: Math.hypot(m.x - origin.x, m.z - origin.z) })).sort((a, b) => a.d - b.d);
  return pts.map((p, i) => ({ ...p, delay: pts.length <= 1 ? 0 : (i / (pts.length - 1)) * total }));
}
/** The glowing strip the lance leaves on the floor: from `origin` to the farthest mark (null without marks). yaw: 0 = +Z, + toward +X. */
export function lanceBeam(origin: Pt2, marks: readonly Pt2[]): { x: number; z: number; yaw: number; len: number } | null {
  let far: Pt2 | null = null, fd = -1;
  for (const m of marks) { const d = Math.hypot(m.x - origin.x, m.z - origin.z); if (d > fd) { fd = d; far = m; } }
  if (!far || fd < 0.2) return null;
  return { x: (origin.x + far.x) / 2, z: (origin.z + far.z) / 2, yaw: Math.atan2(far.x - origin.x, far.z - origin.z), len: fd };
}
