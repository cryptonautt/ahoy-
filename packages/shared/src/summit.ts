// The summit of Whisper Steps (island 'rumour_rock'): where the boss cave, The Hollow Altar, opens. Pure and deterministic, and kept
// free of any dependency on caves / settlements / POIs (they all read it): the highest ground near the island's centre is found on the
// island's own raw land, and a flat plaza is levelled round it, so guards and the player have room in front of the great mouth.
//
//  * `summitOf(def)`     the site: the mouth's centre, which way it faces, the level of the plaza, the plaza's extent.
//  * `summitShape(...)`  terrain shaping used by groundY: a level capsule (behind the mouth to well in front of it) blended into the hill.
//  * `inSummitPlaza`     for scatter (trees, rocks, sites) to keep the plaza and the approach clear.
import { islandRel, rawLand, type IslandDef } from './islands.js';

export const SUMMIT_ISLAND = 'rumour_rock';
/** The mouth faces the landing (south-east of the centre), so the way up from the beach looks straight into it. */
const FACING = Math.atan2(0.797, -0.604);
/** The level plaza: radius (m) of the capsule round the axis, how far it runs behind (into the hill) and in front of the mouth, and the blend into the hill. */
export const SUMMIT_PLAZA = { r: 15, behind: 24, ahead: 14, blend: 20 } as const;

export interface Summit {
  /** Centre of the mouth plane, the direction it faces (radians from +Z toward +X: (sin, cos) points out of the cave) and the plaza's level. */
  x: number; z: number; yaw: number; y: number;
}

const memo = new Map<string, Summit | null>();

export function summitOf(def: IslandDef): Summit | null {
  if (def.id !== SUMMIT_ISLAND) return null;
  let hit = memo.get(def.id);
  if (hit !== undefined) return hit;
  // The highest raw ground within 50 m of the centre (a little pull toward the centre keeps the choice at the top and centre).
  let best = { x: def.x, z: def.z, s: -1e9, y: 0 };
  for (let dx = -50; dx <= 50; dx += 2) for (let dz = -50; dz <= 50; dz += 2) {
    const x = def.x + dx, z = def.z + dz, r = islandRel(def, x, z);
    if (r >= 1) continue;
    const y = rawLand(def, x, z, r), s = y - Math.hypot(dx, dz) * 0.06;
    if (s > best.s) best = { x, z, s, y };
  }
  // The plaza is levelled at the mean height of its own footprint (cut the knoll, fill the dips), so the hill round it stays gentle.
  let sum = 0, n = 0;
  const ox = Math.sin(FACING), oz = Math.cos(FACING);
  for (let w = -SUMMIT_PLAZA.behind; w <= SUMMIT_PLAZA.ahead; w += 4) for (let u = -SUMMIT_PLAZA.r; u <= SUMMIT_PLAZA.r; u += 4) {
    const x = best.x + u * Math.cos(FACING) + w * ox, z = best.z - u * Math.sin(FACING) + w * oz, r = islandRel(def, x, z);
    if (r < 1 && Math.hypot(u, Math.max(0, Math.abs(w) - 10)) <= SUMMIT_PLAZA.r) { sum += rawLand(def, x, z, r); n++; }
  }
  hit = { x: best.x, z: best.z, yaw: FACING, y: n ? sum / n : best.y };
  memo.set(def.id, hit);
  return hit;
}

/** Distance (m) from (x, z) to the plaza's axis segment (from `behind` the mouth to `ahead` of it). */
function plazaDist(s: Summit, x: number, z: number): number {
  const ox = Math.sin(s.yaw), oz = Math.cos(s.yaw);
  const ax = s.x - ox * SUMMIT_PLAZA.behind, az = s.z - oz * SUMMIT_PLAZA.behind, bx = s.x + ox * SUMMIT_PLAZA.ahead, bz = s.z + oz * SUMMIT_PLAZA.ahead;
  const abx = bx - ax, abz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz)));
  return Math.hypot(x - (ax + abx * t), z - (az + abz * t));
}

const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Terrain shaping for groundY: the plaza is level at the summit's height, blended into the hill round it. */
export function summitShape(def: IslandDef, x: number, z: number, low: number): number {
  const s = summitOf(def);
  if (!s || Math.abs(x - s.x) > 80 || Math.abs(z - s.z) > 80) return low;
  const d = plazaDist(s, x, z), w = 1 - smooth(SUMMIT_PLAZA.r, SUMMIT_PLAZA.r + SUMMIT_PLAZA.blend, d);
  return w <= 0 ? low : low + (s.y - low) * w;
}

/** True when (x, z) lies on the plaza (plus `pad` m): nothing may be scattered there. */
export function inSummitPlaza(def: IslandDef, x: number, z: number, pad = 0): boolean {
  const s = summitOf(def);
  return !!s && Math.abs(x - s.x) < 60 && Math.abs(z - s.z) < 60 && plazaDist(s, x, z) < SUMMIT_PLAZA.r + pad;
}

// ───────── The way up: the colonnade flanking the approach (shared: the client draws it, the server collides with it) ─────────

export type ColumnVariant = 'full' | 'lean' | 'stump_a' | 'stump_b';
export interface ColonnadeColumn { x: number; z: number; /** Solid footprint radius (m). */ r: number; variant: ColumnVariant; yaw: number; /** Where it stands along the way: metres in front of the mouth, and the side (-1 / +1). */ w: number; side: number }
/** Metres in front of the mouth plane where the column pairs stand, and their distance from the axis. */
export const SUMMIT_COLONNADE = { w: [8, 15, 22, 29, 36], u: 8.6, r: 1.7 } as const;
const VARIANTS: ColumnVariant[][] = [['full', 'full'], ['lean', 'stump_b'], ['stump_a', 'full'], ['full', 'stump_a'], ['stump_b', 'lean']];

/** The columns along the way in: at least one pair is still standing at the top, the rest lean or are snapped. Empty for any other island. */
export function summitColonnade(def: IslandDef): ColonnadeColumn[] {
  const s = summitOf(def);
  if (!s) return [];
  const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), out: ColonnadeColumn[] = [];
  SUMMIT_COLONNADE.w.forEach((w, i) => [-1, 1].forEach((side, j) => {
    const u = side * SUMMIT_COLONNADE.u + (((i * 7 + j * 3) % 5) - 2) * 0.18, ww = w + (((i * 5 + j) % 3) - 1) * 0.5;
    out.push({ x: s.x + u * cy + ww * sy, z: s.z - u * sy + ww * cy, r: SUMMIT_COLONNADE.r, variant: VARIANTS[i]![j]!, yaw: (i * 1.3 + j * 2.1) % 6.283, w, side });
  }));
  return out;
}
