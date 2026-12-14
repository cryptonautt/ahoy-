// Hushwater's crocodiles, the pure part (no three.js, no DOM): which clip an attack plays, how a clip is stretched so its impact lands on the
// server's strike, the shake / jaw / roll / sink curves, and the planner for Gorgath's earthshaker cracks. Everything here is deterministic
// and unit tested (hushwater-fight.test.ts); croc-figure.ts, killer-croc-figure.ts and gorgath-view.ts only draw what these return.

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const smooth01 = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

// ───────── clips of the upright Killer Croc ─────────
export type KillerAction = 'none' | 'swing_overhead' | 'swing_sweep' | 'swing_backhand' | 'roar' | 'hurt' | 'dead';
export interface ClipTiming { duration: number; /** Second of the clip at which the blow lands (or the chest-out peak of a roar). */ impact: number }
/** Used when the model's own table has no entry (the authored values of scripts/lib/killer-croc-clips.mjs win when present). */
export const FALLBACK_TIMING: Record<Exclude<KillerAction, 'none'>, ClipTiming> = {
  swing_overhead: { duration: 1.5, impact: 1.08 }, swing_sweep: { duration: 1.4, impact: 0.9 }, swing_backhand: { duration: 1.0, impact: 0.55 },
  roar: { duration: 2.4, impact: 0.9 }, hurt: { duration: 0.8, impact: 0.2 }, dead: { duration: 2.6, impact: 1.0 },
};
/** The swing clip for a server attack id (enemy attacks and boss attacks), or null when it is not a swing. */
export function swingFor(attackId: string | undefined): KillerAction | null {
  switch (attackId) {
    case 'overhead_slam': case 'frenzy_slam': case 'earthshaker': return 'swing_overhead';
    case 'sweeping_haymaker': case 'frenzy_sweep': return 'swing_sweep';
    case 'backhand': return 'swing_backhand';
    case 'intro': case 'acid_spit': return 'roar';   // the spit: he rears back (the roar clip, chest out at the moment of the strike)
    default: return null;
  }
}
/** Pull `{duration, impact}` out of whatever the rig module exports for a clip (it may use other keys), falling back to the table above. */
export function timingOf(table: unknown, clip: Exclude<KillerAction, 'none'>): ClipTiming {
  const raw = (table as Record<string, unknown> | null | undefined)?.[clip] as Record<string, unknown> | undefined;
  const fb = FALLBACK_TIMING[clip];
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const duration = num(raw?.duration) ?? num(raw?.seconds) ?? fb.duration;
  const impact = num(raw?.impact) ?? num((raw?.markers as Record<string, unknown> | undefined)?.impact) ?? Math.min(fb.impact, duration * 0.95);
  return { duration, impact: Math.min(impact, duration) };
}
/** Clip-seconds per real second while winding up so that the impact lands exactly at `seconds`. */
export const windupRate = (impact: number, seconds: number): number => clamp(impact / Math.max(0.05, seconds), 0.25, 4);
/**
 * Where in the clip (seconds) an attack is `elapsed` seconds after its telegraph: the wind-up (0..seconds) is stretched onto 0..impact, then the
 * recovery plays at the natural rate. Clamped to the clip's length.
 */
export function actionClipTime(elapsed: number, seconds: number, timing: ClipTiming): number {
  const e = Math.max(0, elapsed), s = Math.max(0.05, seconds);
  const t = e <= s ? (e / s) * timing.impact : timing.impact + (e - s);
  return Math.min(timing.duration, t);
}
/** True when the clip has run to its end (the figure may go back to walking). */
export const actionFinished = (elapsed: number, seconds: number, timing: ClipTiming): boolean => actionClipTime(elapsed, seconds, timing) >= timing.duration - 1e-6;
/** Rig speed argument (walk/run blend) for a ground speed: standing, a heavy walk, or the lumbering run. */
export const killerPace = (speed: number): number => (speed < 0.12 ? 0 : speed);

// ───────── shake ─────────
/** Camera shake after a heavy blow: `peak` at the impact, falling to nothing over `dur` seconds (quadratic). */
export function shakeAmp(age: number, peak: number, dur: number): number {
  if (age < 0 || age >= dur) return 0;
  const k = 1 - age / dur;
  return peak * k * k;
}
/** How hard the blow at `dist` m shakes the viewer: full inside `near`, none beyond `far`. */
export const shakeFalloff = (dist: number, near = 6, far = 38): number => 1 - smooth01((dist - near) / (far - near));
export const SLAM_SHAKE = { acid_spit: 0.18, overhead_slam: 0.55, frenzy_slam: 0.65, earthshaker: 0.4, sweeping_haymaker: 0.28, frenzy_sweep: 0.34, backhand: 0.16, phase: 0.7, defeated: 0.5, footstep: 0.05 } as const;
export const shakeOf = (attack: string): number => (SLAM_SHAKE as Record<string, number>)[attack] ?? 0.2;

// ───────── the four-legged crocodile ─────────
/** Jaw opening 0..1 for a bite `elapsed` seconds after its telegraph: rises through the wind-up, snaps shut right after the strike. */
export function jawOpen(elapsed: number, windup: number): number {
  const w = Math.max(0.1, windup);
  if (elapsed < 0) return 0;
  if (elapsed <= w) return smooth01(elapsed / (w * 0.8));
  return 1 - smooth01((elapsed - w) / 0.11);
}
/** Roll angle (rad) of the death roll: a small counter-coil during the wind-up, then two full turns during the 0.4 s lunge. */
export function deathRollAngle(elapsed: number, windup: number, active = 0.4): number {
  if (elapsed <= 0) return 0;
  if (elapsed < windup) return -0.35 * smooth01(elapsed / windup);
  const u = clamp((elapsed - windup) / active, 0, 1);
  return -0.35 + (TAU * 2 + 0.35) * (1 - Math.pow(1 - u, 2));
}
/** How much of the death-roll lunge (0..1) has been covered. */
export const lungeProgress = (elapsed: number, windup: number, active = 0.4): number => smooth01((elapsed - windup) / active);
/** Death: rolls onto its back over 0.9 s (roll 0..PI), lies, then sinks 1 m over 3 s from 4 s on, fading out from 6 s. */
export function crocDeath(age: number): { roll: number; sink: number; fade: number } {
  return { roll: Math.PI * smooth01(age / 0.9), sink: smooth01((age - 4) / 3), fade: 1 - smooth01((age - 6) / 2.5) };
}
/** Breathing and twitching of a resting croc: [chest rise 0..1, tail twitch -1..1, eye blink 0..1]. */
export function crocRest(t: number, seed: number): { breath: number; tail: number; blink: number } {
  const s = seed * 1.7;
  const breath = 0.5 + 0.5 * Math.sin(t * 0.9 + s);
  const tw = Math.max(0, Math.sin(t * 0.37 + s * 3)) ** 12;
  const blink = Math.max(0, Math.sin(t * 0.23 + s * 5.1)) ** 24;
  return { breath, tail: tw * Math.sin(t * 9 + s), blink };
}
/** Body sway (rad of yaw wobble) while chasing: grows with speed. */
export const chaseSway = (t: number, speed: number): number => 0.09 * clamp(speed / 5, 0, 1) * Math.sin(t * 7.5);
/** Eased slow-down factor for a rise from the water: 0 submerged .. 1 up. */
export const wakeRise = (age: number, dur = 0.8): number => smooth01(age / dur);

// ───────── Gorgath: the earthshaker ─────────
export interface Pt { x: number; z: number }
export interface CrackLine {
  /** Heading (rad, atan2(dx, dz)) from the fists to the last mark. */
  angle: number; length: number;
  /** The marks on this line, near to far, each with the fraction (0..1) of the telegraph at which the crack front reaches it. */
  marks: { x: number; z: number; dist: number; reach: number }[];
  /** The jagged path of the crack (floor x/z), from the origin to the farthest mark. */
  path: Pt[];
}
/** Deterministic noise 0..1. */
const hash = (a: number, b: number): number => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
/** A jagged line from `a` to `b` in `segs` pieces: sideways offsets up to `jag` metres, none at the ends. Pure: same inputs, same crack. */
export function crackPath(a: Pt, b: Pt, segs: number, jag: number, seed = 0): Pt[] {
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1, nx = -dz / len, nz = dx / len, out: Pt[] = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs, edge = Math.sin(Math.PI * u), off = (hash(i, seed) - 0.5) * 2 * jag * edge;
    out.push({ x: a.x + dx * u + nx * off, z: a.z + dz * u + nz * off });
  }
  return out;
}
/**
 * Group the earthshaker's marks into crack lines (marks within `tol` rad of heading from the boss share a line; the server sends at most two lines)
 * and time each so the crack front travels from his fists and reaches every mark just before the strike. Pure.
 */
export function planEarthCracks(origin: Pt, marks: readonly Pt[], tol = 0.3, seed = 0): CrackLine[] {
  const items = marks.map(m => ({ ...m, dist: Math.hypot(m.x - origin.x, m.z - origin.z), ang: Math.atan2(m.x - origin.x, m.z - origin.z) }));
  const groups: typeof items[] = [];
  for (const it of items) {
    const g = groups.find(q => { let d = Math.abs(q[0].ang - it.ang) % TAU; if (d > Math.PI) d = TAU - d; return d < tol; });
    if (g) g.push(it); else groups.push([it]);
  }
  return groups.map((g, gi) => {
    g.sort((a, b) => a.dist - b.dist);
    const far = g[g.length - 1], length = far.dist;
    return {
      angle: far.ang, length,
      marks: g.map(m => ({ x: m.x, z: m.z, dist: m.dist, reach: length > 0 ? 0.92 * (m.dist / length) : 0.92 })),
      path: crackPath(origin, far, Math.max(3, Math.ceil(length / 1.6)), 0.55, seed + gi * 17),
    };
  });
}
/** The first `u` (0..1) of a path's length, as the points to draw (the crack front travelling). */
export function pathPrefix(path: readonly Pt[], u: number): Pt[] {
  if (path.length < 2) return [...path];
  const segs: number[] = []; let total = 0;
  for (let i = 1; i < path.length; i++) { const d = Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z); segs.push(d); total += d; }
  let want = clamp(u, 0, 1) * total; const out: Pt[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const d = segs[i - 1];
    if (want >= d) { out.push(path[i]); want -= d; continue; }
    const k = d > 0 ? want / d : 0; out.push({ x: path[i - 1].x + (path[i].x - path[i - 1].x) * k, z: path[i - 1].z + (path[i].z - path[i - 1].z) * k }); break;
  }
  return out;
}

// ───────── Gorgath's attacks as effects ─────────
export type BossFx = 'ground_slam' | 'arc_sweep' | 'backhand' | 'earthshaker' | 'acid_spit';
export function bossFxOf(attack: string): BossFx | null {
  switch (attack) {
    case 'overhead_slam': case 'frenzy_slam': return 'ground_slam';
    case 'sweeping_haymaker': case 'frenzy_sweep': return 'arc_sweep';
    case 'backhand': return 'backhand';
    case 'earthshaker': return 'earthshaker';
    case 'acid_spit': return 'acid_spit';
    default: return null;
  }
}
/** Fraction of the telegraph an attack's clip may start BEFORE the event (0): the clip starts with the event, so the impact is exactly at strike. */
export const bossIsFrenzy = (phase: number): boolean => phase >= 3;
/** Total pebbles shaken from the roof for a phase roar (by quality). */
export const PEBBLES = { low: 0, medium: 16, high: 36 } as const;

// ───────── Gorgath's acid spit (ranged skill) ─────────
/** Flight time (s) of an acid glob; it leaves `flight` s before the strike so it LANDS at the strike. Several globs land within `stagger` s of one another. */
export const ACID = { flight: 0.55, stagger: 0.12 } as const;
export interface AcidGlob { mark: Pt; /** seconds after the telegraph began at which the glob leaves the mouth */ launchAt: number; dur: number }
/** One glob per mark, each leaving so that it arrives at the strike (`seconds` after the telegraph began): the nearest lands exactly at the strike, the rest within `ACID.stagger` s after. */
export function planAcidGlobs(origin: Pt, marks: readonly Pt[], seconds: number): AcidGlob[] {
  const sorted = marks.slice().sort((a, b) => Math.hypot(a.x - origin.x, a.z - origin.z) - Math.hypot(b.x - origin.x, b.z - origin.z));
  return sorted.map((m, i) => {
    const dur = ACID.flight + 0.03 * Math.min(4, Math.hypot(m.x - origin.x, m.z - origin.z) / 4), arrive = seconds + (sorted.length > 1 ? (i / (sorted.length - 1)) * ACID.stagger : 0);
    return { mark: m, launchAt: Math.max(0, arrive - dur), dur };
  });
}
/** Height of a glob's arc above the straight line for a throw of `d` metres. */
export const acidArcHeight = (d: number): number => 1.6 + 0.18 * Math.min(d, 20);
