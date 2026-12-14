// Where Hushwater's crocodiles and cave guards stand. Pure and deterministic (seeded): the server spawns exactly this plan and tests check it.
// All numbers (counts, leashes, separations, respawns) live in HUSHWATER_TUNING.spawns (combat/enemies.ts).
//
// Water bodies Hushwater has: the plunge pool under the waterfall, the short outflow stream that runs from the pool down across the plain
// (the same path the client draws, waterfall-stream.ts), and the sea shore. Crocs lie on dry land 1-4 m from the waterline of each.
import { HUSHWATER_TUNING, KILLER_CROC_DOWN_FLAG as KILLER_FLAG } from './combat/enemies.js';
import { makeRng } from './combat/rules.js';
import { groundY, islandById, landAt, shoreRadius } from './islands.js';
import { waterfallOf, type Falls } from './hushwater.js';
import { HUSHWATER_ISLAND_ID, echoHollow } from './hushwater-lair.js';
import { pierOf } from './docking.js';
import { islandLayout, pushOutOfStructures } from './settlements.js';

export type HushwaterRole = 'croc' | 'guard';
export interface HushwaterSpawnPlan {
  id: string; role: HushwaterRole; archetype: 'croc' | 'croc_brute';
  x: number; z: number; heading: number;
  /** Idle roaming radius (0 = lies / stands where it is) and the leash beyond which a target is dropped. */
  wander: number; leash: number; respawnSec: number;
  /** Which water the croc lies beside (crocs only). */
  water?: 'pool' | 'stream' | 'shore';
  /** Guards stop respawning (and do not spawn) while this world flag is set: Gorgath is down. */
  noRespawnFlag?: string;
}

const T = HUSHWATER_TUNING.spawns;
const standable = (x: number, z: number): boolean => landAt(x, z)?.id === HUSHWATER_ISLAND_ID && !pushOutOfStructures(x, z, 0.45).blocked;
const bearing = (fx: number, fz: number, tx: number, tz: number): number => Math.atan2(tx - fx, tz - fz);

/** Distance from a point to the pier deck (a rectangle approximated by its centre line, padded by half its width). */
function pierDistance(x: number, z: number): number {
  const def = islandById(HUSHWATER_ISLAND_ID); const pier = def && pierOf(def);
  if (!pier) return Infinity;
  const fx = Math.sin(pier.yaw), fz = Math.cos(pier.yaw), h = pier.d / 2;
  const t = Math.max(-h, Math.min(h, (x - pier.x) * fx + (z - pier.z) * fz));
  return Math.max(0, Math.hypot(x - (pier.x + fx * t), z - (pier.z + fz * t)) - pier.w / 2);
}
/** Distance to the nearest settlement structure of the island (the pier counts via pierDistance too). */
function settlementDistance(x: number, z: number): number {
  const def = islandById(HUSHWATER_ISLAND_ID); if (!def) return Infinity;
  let best = Infinity;
  for (const s of islandLayout(def).settlements) for (const b of s.buildings) best = Math.min(best, Math.hypot(x - b.x, z - b.z) - Math.max(b.w, b.d) / 2);
  return best;
}
const farFromTown = (x: number, z: number): boolean => pierDistance(x, z) >= T.crocs.safeFromLanding && settlementDistance(x, z) >= T.crocs.safeFromSettlement;

/** True where the plunge pool holds water. */
const poolWet = (f: Falls, x: number, z: number): boolean => Math.hypot(x - f.pool.x, z - f.pool.z) < f.pool.r * 1.4 && groundY(x, z) < f.pool.y;
const poolDry = (f: Falls, x: number, z: number): boolean => groundY(x, z) >= f.pool.y + 0.02;

/** The outflow stream from the pool across the plain (mirrors client waterfall-stream.ts, <= 40 m; empty if the land does not fall away). */
function outflow(f: Falls, maxLen = 40): { x: number; z: number }[] {
  const STEP = 2, SEA_MIN = 0.35;
  let ang = f.yaw, x = f.pool.x + Math.sin(ang) * f.pool.r * 0.92, z = f.pool.z + Math.cos(ang) * f.pool.r * 0.92;
  let cur = Math.max(groundY(x, z), f.pool.y);
  const pts: { x: number; z: number }[] = [];
  let len = 0;
  if (groundY(x, z) < SEA_MIN) return pts;
  pts.push({ x, z });
  while (len + STEP <= maxLen) {
    let best = Infinity, bk = 0, bx = x, bz = z, bg = 0;
    for (let k = -2; k <= 2; k++) {
      const a = ang + k * 0.3, nx = x + Math.sin(a) * STEP, nz = z + Math.cos(a) * STEP, g = groundY(nx, nz), score = g + Math.abs(k) * 0.08;
      if (score < best) { best = score; bk = k; bx = nx; bz = nz; bg = g; }
    }
    if (bg < SEA_MIN || bg > cur + 0.02) break;
    ang += bk * 0.3 * 0.6; x = bx; z = bz; cur = Math.min(cur, bg); len += STEP;
    pts.push({ x, z });
  }
  return pts.length >= 3 ? pts : [];
}

/** The guards' post: the porch in front of the waterfall cave's mouth (mouth centre and the direction it faces). */
export function hushwaterGuardPost(): { x: number; z: number; yaw: number } {
  const c = echoHollow();
  if (c) return { x: c.x, z: c.z, yaw: c.yaw };
  const def = islandById(HUSHWATER_ISLAND_ID)!, f = waterfallOf(def);
  return { x: f.x, z: f.z, yaw: f.yaw };
}

export function hushwaterSpawnPlan(): HushwaterSpawnPlan[] {
  const def = islandById(HUSHWATER_ISLAND_ID);
  if (!def) return [];
  const rng = makeRng(T.seed), f = waterfallOf(def);
  const out: HushwaterSpawnPlan[] = [];

  // Guards: a loose arc across the porch, facing out of the cave. Dry, standable; nudged back toward the rock if the spot is wet.
  const post = hushwaterGuardPost(), sy = Math.sin(post.yaw), cy = Math.cos(post.yaw);
  T.guards.spread.slice(0, T.guards.count).forEach((u, i) => {
    for (let k = 0; k < 8; k++) {
      const w = Math.max(0.5, T.guards.standOff + T.guards.flare * Math.abs(u) - k * 0.4);
      const x = post.x + u * cy + w * sy, z = post.z - u * sy + w * cy;
      if (!standable(x, z) || !poolDry(f, x, z)) continue;
      out.push({ id: `croc_brute:${i}`, role: 'guard', archetype: 'croc_brute', x, z, heading: post.yaw + (u < 0 ? 0.15 : -0.15), wander: HUSHWATER_TUNING.guard.wander, leash: T.guards.leash, respawnSec: T.guards.respawnSec, noRespawnFlag: KILLER_FLAG });
      return;
    }
  });
  const guards = out.filter(p => p.role === 'guard');

  const sep = T.crocs.minSeparation, crocs: HushwaterSpawnPlan[] = [];
  const okSpot = (x: number, z: number): boolean => {
    if (!standable(x, z) || !farFromTown(x, z)) return false;
    if (Math.hypot(x - post.x, z - post.z) < T.crocs.safeFromMouth) return false;
    for (const g of guards) if (Math.hypot(x - g.x, z - g.z) < T.crocs.safeFromGuards) return false;
    for (const o of [...crocs, ...guards]) if (o.role === 'croc' && Math.hypot(x - o.x, z - o.z) < sep) return false;
    return true;
  };
  const put = (water: 'pool' | 'stream' | 'shore', x: number, z: number, heading: number): void => {
    crocs.push({ id: `croc:${crocs.length}`, role: 'croc', archetype: 'croc', x, z, heading, wander: 0, leash: T.crocs.leash, respawnSec: T.crocs.respawnSec, water });
  };
  const edge = () => T.crocs.edgeMin + rng() * (T.crocs.edgeMax - T.crocs.edgeMin);

  // 1. Round the plunge pool: scan 72 directions from the pool centre to where the water ends and stand 1-4 m beyond it. Then sweep the rim
  //    from every start direction, taking each spot that is far enough from the last, and keep the sweep that places the most (evenly spread).
  const nPool = T.crocs.atPool - 2;   // the last two lie along the outflow stream when the land lets it run (else they also take pool spots)
  const poolCands: { x: number; z: number; a: number }[] = [];
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
    let r = 0; while (r < f.pool.r * 1.5 && poolWet(f, f.pool.x + dx * r, f.pool.z + dz * r)) r += 0.25;
    if (r >= f.pool.r * 1.5 || r < 3) continue;
    for (const off of [T.crocs.edgeMax - 0.5, (T.crocs.edgeMin + T.crocs.edgeMax) / 2, T.crocs.edgeMin + 0.3]) poolCands.push({ x: f.pool.x + dx * (r + off), z: f.pool.z + dz * (r + off), a });
  }
  const usable = poolCands.filter(c => okSpot(c.x, c.z) && poolDry(f, c.x, c.z));
  let bestSweep: typeof usable = [];
  for (let s0 = 0; s0 < usable.length; s0++) {
    const taken: typeof usable = [];
    for (let k = 0; k < usable.length; k++) {
      const c = usable[(s0 + k) % usable.length]!;
      if (taken.every(t => Math.hypot(c.x - t.x, c.z - t.z) >= sep)) taken.push(c);
    }
    if (taken.length > bestSweep.length) bestSweep = taken;
  }
  for (const c of bestSweep) { if (crocs.length >= nPool) break; put('pool', c.x, c.z, bearing(c.x, c.z, f.pool.x, f.pool.z)); }

  // 2. Along the outflow stream below the falls: lie on the bank (3-4 m to the side of the water line), looking at the stream.
  const stream = outflow(f);
  const wantStream = T.crocs.atPool - crocs.length;
  for (let k = 0, placed = 0; stream.length && placed < wantStream && k < stream.length * 2; k++) {
    const i = Math.min(stream.length - 2, 2 + ((k * 3) % Math.max(1, stream.length - 3))), p = stream[i]!, q = stream[i + 1]!;
    const side = k % 2 === 0 ? 1 : -1, ang = bearing(p.x, p.z, q.x, q.z) + (Math.PI / 2) * side, d = 2 + rng() * 2;
    const x = p.x + Math.sin(ang) * d, z = p.z + Math.cos(ang) * d;
    if (okSpot(x, z) && poolDry(f, x, z)) { put('stream', x, z, bearing(x, z, p.x, p.z)); placed++; }
  }
  // Still short (no stream, crowded porch)? Take any more pool spots.
  for (const c of bestSweep) { if (crocs.length >= T.crocs.atPool) break; if (okSpot(c.x, c.z)) put('pool', c.x, c.z, bearing(c.x, c.z, f.pool.x, f.pool.z)); }

  // 3. The rest along the sea shore (lagoons, coves, beaches): 96 shoreline samples 1-4 m inland, taken evenly round the island.
  const shore: { x: number; z: number; a: number }[] = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2, R = shoreRadius(def, a);
    let r = R * 1.05;   // walk in from the sea until there is land
    while (r > R * 0.5 && landAt(def.x + Math.cos(a) * r, def.z + Math.sin(a) * r)?.id !== HUSHWATER_ISLAND_ID) r -= 0.5;
    const d = r - edge();
    shore.push({ x: def.x + Math.cos(a) * d, z: def.z + Math.sin(a) * d, a });
  }
  const nShore = T.crocs.count - crocs.length, off = rng() * (Math.PI * 2) / Math.max(1, nShore);
  for (let i = 0; i < nShore; i++) {
    const target = off + (i / nShore) * Math.PI * 2;
    const angDist = (a: number) => Math.abs(Math.atan2(Math.sin(a - target), Math.cos(a - target)));
    const c = shore.filter(s => okSpot(s.x, s.z)).sort((p, q) => angDist(p.a) - angDist(q.a))[0];
    if (c) put('shore', c.x, c.z, bearing(def.x, def.z, c.x, c.z));
  }
  return [...crocs, ...guards];
}

