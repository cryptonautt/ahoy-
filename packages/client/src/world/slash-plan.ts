// Pure planning for the melee slash trails (no THREE, no DOM): when in a clip the blade is striking, how a combo step is
// coloured and sized, the fixed-fan fallback when the blade prop cannot be sampled, and the cross-section of a trail column.
// slash-fx.ts turns these into pooled additive ribbons.
import { IMPACT_U } from '@ahoy/shared';

export type V3 = readonly [number, number, number];
export type SlashPose = 'slash' | 'stab' | 'lunge';
export const isSlashPose = (p: string): p is SlashPose => p === 'slash' || p === 'stab' || p === 'lunge';

/** Seconds from the start of an attack clip during which the trail is drawn: around the impact phase, the cut itself. */
export function strikeWindow(pose: SlashPose, clipSec: number): { start: number; end: number } {
  const u = IMPACT_U[pose], before = pose === 'slash' ? 0.17 : 0.12, after = pose === 'slash' ? 0.15 : 0.14;
  return { start: Math.max(0, u - before) * clipSec, end: Math.min(1, u + after) * clipSec };
}

/** 0 = opener, 1 = follow-up, 2 = finisher (the last step of a chain longer than one). */
export function comboStep(comboIndex: number, comboLength: number): 0 | 1 | 2 {
  if (comboLength > 1 && comboIndex >= comboLength - 1) return 2;
  return comboIndex % 2 === 0 ? 0 : 1;
}

/** [core, edge] colours per step: cyan-white, gold, magenta-white. */
export const STEP_COLORS: readonly (readonly [number, number])[] = [[0xeafcff, 0x2fd0ff], [0xfff3c4, 0xffb020], [0xffe6fa, 0xff3fd0]];

export interface SlashStyle {
  step: 0 | 1 | 2; core: number; edge: number;
  /** Ribbon width multiplier and peak alpha (finisher and higher tiers: wider and brighter). */
  width: number; alpha: number;
  /** Seconds a column of the trail lives, and the spark count at its end. */
  life: number; sparks: number;
}
export function slashStyle(comboIndex: number, comboLength: number, tier: number): SlashStyle {
  const step = comboStep(comboIndex, comboLength), t = Math.max(1, Math.min(4, Math.round(tier)));
  const fin = step === 2;
  return {
    step, core: STEP_COLORS[step][0], edge: STEP_COLORS[step][1],
    width: (fin ? 1.35 : 1) * (1 + 0.07 * (t - 1)), alpha: Math.min(1, (fin ? 0.95 : 0.8) + 0.04 * (t - 1)),
    life: fin ? 0.25 : 0.19 + 0.005 * t, sparks: fin ? 14 : 6,
  };
}

/** Sweep geometry of a combo step: opener right to left, follow-up back left to right, finisher an overhead chop. Angles in rad. */
export function sweepAngles(step: 0 | 1 | 2): { from: number; to: number; vertical: boolean } {
  if (step === 0) return { from: 1.15, to: -1.0, vertical: false };
  if (step === 1) return { from: -1.0, to: 1.15, vertical: false };
  return { from: 1.35, to: -0.45, vertical: true };
}

/**
 * Fixed fan used when the blade prop cannot be found: base and tip in the fighter's local frame (x right, y up, z forward),
 * `u` the 0..1 progress through the strike window, `reach` the weapon reach in metres.
 */
export function fanAnchors(pose: SlashPose, step: 0 | 1 | 2, u: number, reach: number): { base: V3; tip: V3 } {
  const k = Math.max(0, Math.min(1, u));
  if (pose !== 'slash') {
    const ext = reach * (0.45 + 0.55 * Math.sin(k * Math.PI * 0.5));
    return { base: [0, 1.15, ext * 0.45], tip: [0, 1.15, ext] };
  }
  const { from, to, vertical } = sweepAngles(step), a = from + (to - from) * k;
  const dir: V3 = vertical ? [0, Math.sin(a), Math.cos(a)] : [Math.sin(a), 0.1, Math.cos(a)];
  const y = vertical ? 1.2 : 1.1;
  return { base: [dir[0] * reach * 0.3, y + dir[1] * reach * 0.3, dir[2] * reach * 0.3], tip: [dir[0] * reach, y + dir[1] * reach, dir[2] * reach] };
}

/** Trail column fade: 1 at birth to 0 at `life`, eased so the tail thins out. */
export const columnFade = (age: number, life: number): number => Math.pow(Math.max(0, 1 - age / life), 1.6);

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The three rows of one trail column: [inner, middle, outer] points, plus per-row alpha (outer row = white core).
 * A cut spans from the blade root toward the tip (older columns thin toward the tip so the crescent tapers); a thrust is a
 * narrow ribbon about the tip, sideways to the blade.
 */
export function columnRows(pose: SlashPose, base: V3, tip: V3, age01: number, width: number): { pts: [V3, V3, V3]; alpha: [number, number, number] } {
  const thin = 1 - 0.75 * Math.min(1, Math.max(0, age01));
  if (pose === 'slash') {
    const inner = lerp(base, tip, Math.min(0.9, 0.38 + (0.5 / Math.max(0.6, width)) * (1 - thin) )), outer = lerp(base, tip, 1.06);
    const innerW = lerp(inner, outer, 1 - Math.min(1, width * 0.85) * thin);
    return { pts: [innerW, lerp(innerW, outer, 0.55), outer], alpha: [0, 0.55, 1] };
  }
  const dir = norm(sub(tip, base)), side = cross(dir, [0, 1, 0]), s = norm(Math.hypot(...side) < 1e-4 ? [1, 0, 0] : side), h = 0.09 * width * thin;
  const at = (k: number): V3 => [tip[0] + s[0] * h * k, tip[1] + s[1] * h * k, tip[2] + s[2] * h * k];
  return { pts: [at(-1), at(0), at(1)], alpha: [0, 1, 0] };
}
