// Pure, deterministic logic of the Hushfall's splash and spray: ballistic droplets (the GPU mirrors `dropletAt`), the expanding
// pool ripple rings, secondary rings where big drops land, the layered curtain offsets and quality caps. No three.js here.
import { hash } from '@ahoy/shared';
import type { Quality } from '../state/store';

export const GRAVITY = 9.8;
/** Primary pool rings: one every RING_PERIOD s, each lives RING_LIFE = 6 periods and spreads at RING_SPEED m/s. */
export const RING_PERIOD = 0.55, RING_COUNT = 6, RING_LIFE = RING_PERIOD * RING_COUNT, RING_SPEED = 3.4;
/** Secondary rings (big drops landing). */
export const SEC_LIFE = 1.2, SEC_SPEED = 1.8, SEC_MAX = 8;

export function dropletCap(q: Quality, kind: 'impact' | 'brow'): number {
  if (q === 'low') return 0;
  const full = kind === 'impact' ? 320 : 90;
  return q === 'high' ? full : Math.round(full / 2);
}
/** Mist sprites (soft puffs). */
export function mistCap(q: Quality): number { return q === 'low' ? 0 : q === 'high' ? 360 : 160; }
/** Offsets (m, away from the mouth) of the stacked curtain sheets. */
export function curtainLayerOffsets(q: Quality): number[] { return q === 'low' ? [0] : q === 'medium' ? [0, 0.45] : [0, 0.4, 0.85]; }

export interface Droplet {
  /** launch point in the falls frame: u across, w out, y above the emitter's base */
  u: number; w: number; y: number;
  vu: number; vw: number; vy: number;
  life: number; off: number; size: number; big: boolean; rand: number;
}

/** `span`: half-width of the emitter; `w0`: where it sits out from the mouth. Lands back at its launch height at phase 1. */
export function makeDroplets(kind: 'impact' | 'brow', n: number, span: number, w0: number): Droplet[] {
  const out: Droplet[] = [], salt = kind === 'impact' ? 41 : 57;
  for (let i = 0; i < n; i++) {
    const h = (k: number): number => hash(i, k, salt);
    const big = h(9) > 0.82;
    const vy = kind === 'impact' ? 3.5 + h(1) * 7.5 : 2 + h(1) * 4.5;
    const dir = (h(2) - 0.5) * 2.2;                          // angle off the outward direction
    const sp = (kind === 'impact' ? 1.2 : 0.8) + h(3) * (kind === 'impact' ? 4.2 : 2.2);
    out.push({
      u: (h(4) * 2 - 1) * span, w: w0 + (h(5) - 0.5) * 0.8, y: 0,
      vu: Math.sin(dir) * sp * 0.9, vw: Math.max(0.2, Math.cos(dir) * sp),
      vy, life: (2 * vy) / GRAVITY, off: h(6), size: big ? 2.2 + h(7) * 1.2 : 0.9 + h(7) * 0.7, big, rand: h(8),
    });
  }
  return out;
}

export function dropletPhase(d: Droplet, t: number): number { const x = t / d.life + d.off; return x - Math.floor(x); }
/** Position in the falls frame (u, w) and height above the emitter base, plus fade; wind pushes along world axes (caller's frame). */
export function dropletAt(d: Droplet, t: number): { u: number; w: number; y: number; ph: number } {
  const ph = dropletPhase(d, t), tau = ph * d.life;
  return { u: d.u + d.vu * tau, w: d.w + d.vw * tau, y: d.y + d.vy * tau - 0.5 * GRAVITY * tau * tau, ph };
}

/** Ages (s since spawn) of the primary rings at time t; ring i spawns at i * RING_PERIOD, mod RING_LIFE. */
export function ringAges(t: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < RING_COUNT; i++) { const a = (t - i * RING_PERIOD) % RING_LIFE; out.push(a < 0 ? a + RING_LIFE : a); }
  return out;
}
export const ringRadius = (age: number): number => age * RING_SPEED;

/** Secondary rings: where big drops are landing right now (just wrapped phase = just landed). */
export function secondaryRings(drops: Droplet[], t: number, max = SEC_MAX): { u: number; w: number; age: number }[] {
  const out: { u: number; w: number; age: number }[] = [];
  for (const d of drops) {
    if (!d.big) continue;
    const age = dropletPhase(d, t) * d.life;
    if (age < SEC_LIFE) out.push({ u: d.u + d.vu * d.life, w: d.w + d.vw * d.life, age });
    if (out.length >= max) break;
  }
  return out;
}

/** Spray density 0..1 from rain and wind (heavier in storms). */
export function sprayDensity(rain: number, wind: number): number { return Math.max(0.4, Math.min(1, 0.6 + 0.4 * rain + 0.12 * Math.min(1, wind))); }
