import { randomBytes } from 'node:crypto';
import { HARBOR_POSITIONS, HARBOR_RADIUS, WORLD_SIZE, FACTION_IDS, dist2, clearOfIslands } from '@ahoy/shared';

export type Rng = () => number;

export function randId(prefix: string, bytes = 6): string {
  return `${prefix}${randomBytes(bytes).toString('hex')}`;
}
export function randToken(): string { return randomBytes(24).toString('hex'); }

export function clamp(v: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, v)); }
export function round(v: number, digits = 2): number { const m = 10 ** digits; return Math.round(v * m) / m; }
/** √(x² + z²) — Math.hypot is several times slower in V8 and this runs per NPC per ship per tick. */
export function len2(x: number, z: number): number { return Math.sqrt(x * x + z * z); }
export function rand(rng: Rng, lo: number, hi: number): number { return lo + (hi - lo) * rng(); }
export function pick<T>(rng: Rng, arr: readonly T[]): T { return arr[Math.floor(rng() * arr.length) % arr.length]; }

/** Strip control characters, collapse whitespace, trim. */
export function sanitizeText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function minDistToHarbor(x: number, z: number): number {
  let best = Infinity;
  for (const f of FACTION_IDS) {
    const h = HARBOR_POSITIONS[f];
    best = Math.min(best, Math.sqrt(dist2(x, z, h.x, h.z)));
  }
  return best;
}

/** Random open-water point at least `minHarborDist` from every harbor center and `edgeMargin` inside the world edge. */
export function randomOpenWater(rng: Rng, minHarborDist: number, edgeMargin = 120, avoid: { x: number; z: number; r: number }[] = []): { x: number; z: number } {
  const half = WORLD_SIZE / 2 - edgeMargin;
  let best = { x: 0, z: 0 };
  for (let i = 0; i < 200; i++) {
    const x = rand(rng, -half, half), z = rand(rng, -half, half);
    if (minDistToHarbor(x, z) < Math.max(minHarborDist, HARBOR_RADIUS)) continue;
    if (avoid.some(a => dist2(x, z, a.x, a.z) < a.r * a.r)) continue;
    if (!clearOfIslands(x, z, 70)) continue;
    return { x, z };
  }
  return best;
}

/** Token bucket rate limiter. */
export class RateLimiter {
  private tokens: number;
  private last: number;
  constructor(private capacity: number, private perSec: number, now: number) { this.tokens = capacity; this.last = now; }
  take(now: number): boolean {
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) / 1000) * this.perSec);
    this.last = now;
    if (this.tokens >= 1) { this.tokens -= 1; return true; }
    return false;
  }
}
