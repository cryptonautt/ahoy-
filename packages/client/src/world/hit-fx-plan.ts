// Pure planning for the feedback a regular enemy shows when a player lands a hit (no THREE, no DOM): which blood the creature
// has and how many droplets, the deterministic droplet spray, and the stagger (lean back and a small step away from the attacker).
// enemies-view.ts applies it; blood-fx.ts draws the droplets.
import type { HitEvent } from '@ahoy/shared';

export type BloodKind = 'blood' | 'ecto' | 'sap';
export type FxQuality = 'low' | 'medium' | 'high';

/** A hit that connected: damage dealt and neither blocked nor parried. Only these flash, bleed and stagger. */
export const isSuccessfulHit = (h: Pick<HitEvent, 'targetKind' | 'damage' | 'blocked' | 'parried'>): boolean => h.targetKind === 'enemy' && h.damage > 0 && !h.blocked && !h.parried;

/** Big creatures only rock a little: the visible stagger is a third of the normal one. */
export const HEAVY_ARCHETYPES: ReadonlySet<string> = new Set(['silverback', 'gorilla', 'croc_brute', 'wolf_boss']);
export const isHeavy = (archetype: string, scale: number): boolean => HEAVY_ARCHETYPES.has(archetype) || scale >= 2.5;

/** Wraiths bleed pale ectoplasm, snakes a little green sap, everything else blood. */
export const bloodKind = (archetype: string, animal?: string): BloodKind => (animal === 'wraith' || archetype === 'wraith' ? 'ecto' : animal === 'snake' || archetype === 'snake' ? 'sap' : 'blood');
export const BLOOD_COLOR: Readonly<Record<BloodKind, number>> = { blood: 0x7a0c12, ecto: 0xcfe9e6, sap: 0x6f8a2c };

/** Droplets per hit: 8..14 of blood (a crit adds a few), fewer on low quality, a few for sap. */
export function dropletCount(kind: BloodKind, quality: FxQuality, crit: boolean): number {
  const base = kind === 'sap' ? 5 : kind === 'ecto' ? 8 : 10;
  const n = base + (crit ? 4 : 0);
  return Math.max(3, Math.min(14, quality === 'low' ? Math.round(n * 0.6) : n));
}

export interface Droplet { vx: number; vy: number; vz: number; life: number; size: number }
const rnd = (seed: number, i: number): number => { const s = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453; return s - Math.floor(s); };

/** Spray cone about the unit direction (dx, dz) pointing away from the attacker: ~±0.8 rad wide, 1.6..3.4 m/s, a little up, 0.4..0.6 s. */
export function dropletPlan(n: number, dx: number, dz: number, seed: number): Droplet[] {
  const l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, out: Droplet[] = [];
  for (let i = 0; i < n; i++) {
    const a = (rnd(seed, i * 3) - 0.5) * 1.6, sp = 1.6 + rnd(seed, i * 3 + 1) * 1.8, c = Math.cos(a), s = Math.sin(a);
    out.push({ vx: (ux * c - uz * s) * sp, vz: (ux * s + uz * c) * sp, vy: 0.9 + rnd(seed, i * 3 + 2) * 1.7, life: 0.4 + rnd(seed, i * 3 + 5) * 0.2, size: 0.045 + rnd(seed, i * 3 + 7) * 0.035 });
  }
  return out;
}

export interface StaggerPlan { dur: number; /** metres stepped back at the peak */ step: number; /** radians leaned back at the peak */ lean: number }
export const staggerPlan = (heavy: boolean): StaggerPlan => (heavy ? { dur: 0.26, step: 0.34 / 3, lean: 0.24 / 3 } : { dur: 0.26, step: 0.34, lean: 0.24 });

/** 0..1 displacement over a stagger of length `dur`: a fast eased rise to the peak (first 30 %), then an eased return to 0. */
export function staggerCurve(age: number, dur: number): number {
  const p = age / dur; if (p <= 0 || p >= 1) return 0;
  if (p < 0.3) { const q = p / 0.3; return 1 - Math.pow(1 - q, 3); }
  const q = (p - 0.3) / 0.7; return 1 - q * q * (3 - 2 * q);
}
