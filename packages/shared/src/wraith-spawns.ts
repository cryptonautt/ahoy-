// Where Whisper Steps' ghosts stand. Pure and deterministic (seeded): the server spawns exactly this plan and tests check it.
// All numbers (counts, leashes, safe distances) live in WRAITH_TUNING (combat/enemies.ts).
import { WRAITH_TUNING } from './combat/enemies.js';
import { makeRng } from './combat/rules.js';
import { groundY, islandById, islandRel, landAt } from './islands.js';
import { pierOf } from './docking.js';
import { cavesOf, caveDepth } from './caves.js';
import { pushOutOfStructures } from './settlements.js';
import { WHISPER_ISLAND_ID, altarCave } from './whisper-lair.js';

export type WraithRole = 'roamer' | 'guard' | 'cave';
export interface WraithSpawnPlan {
  id: string; role: WraithRole; x: number; z: number; heading: number;
  /** Roaming radius around home while idle, and the leash beyond which a target is dropped. */
  wander: number; leash: number; respawnSec: number;
}

const standable = (x: number, z: number): boolean => landAt(x, z)?.id === WHISPER_ISLAND_ID && !pushOutOfStructures(x, z, 0.45).blocked;

/** Distance from a point to the pier's deck (a rectangle approximated by its centre line, padded by half its width). */
function pierDistance(x: number, z: number): number {
  const def = islandById(WHISPER_ISLAND_ID); const pier = def && pierOf(def);
  if (!pier) return Infinity;
  const fx = Math.sin(pier.yaw), fz = Math.cos(pier.yaw), h = pier.d / 2;
  const t = Math.max(-h, Math.min(h, (x - pier.x) * fx + (z - pier.z) * fz));
  return Math.max(0, Math.hypot(x - (pier.x + fx * t), z - (pier.z + fz * t)) - pier.w / 2);
}

let summitCache: { x: number; z: number } | undefined;
/** The island's highest ground: where the cave is meant to be, and the fallback guard post if it does not exist yet. */
export function whisperSummit(): { x: number; z: number } {
  if (summitCache) return summitCache;
  const def = islandById(WHISPER_ISLAND_ID)!;
  let best = { x: def.x, z: def.z }, bestY = -Infinity;
  for (let dx = -def.radius; dx <= def.radius; dx += 6) for (let dz = -def.radius; dz <= def.radius; dz += 6) {
    const x = def.x + dx, z = def.z + dz;
    if (islandRel(def, x, z) > 0.7 || !standable(x, z)) continue;
    const y = groundY(x, z); if (y > bestY) { bestY = y; best = { x, z }; }
  }
  return (summitCache = best);
}

/** The guards' post: the plaza in front of the altar cave's mouth, else the summit. */
export function wraithGuardPost(): { x: number; z: number; yaw: number } {
  const c = altarCave();
  if (c) return { x: c.outside.x, z: c.outside.z, yaw: c.yaw };
  const s = whisperSummit(); return { ...s, yaw: 0 };
}

export function wraithSpawnPlan(): WraithSpawnPlan[] {
  const T = WRAITH_TUNING, def = islandById(WHISPER_ISLAND_ID);
  if (!def) return [];
  const rng = makeRng(T.seed);
  const out: WraithSpawnPlan[] = [];
  // Guards: a ring round the post, nudged outwards until the spot is standable.
  const post = wraithGuardPost();
  for (let i = 0; i < T.guards.count; i++) {
    const a = (i / T.guards.count) * Math.PI * 2 + 0.3;
    for (let k = 0; k < 10; k++) {
      const r = T.guards.ringRadius + k * 0.8, x = post.x + Math.sin(a) * r, z = post.z + Math.cos(a) * r;
      if (!standable(x, z)) continue;
      out.push({ id: `wraith:guard:${i}`, role: 'guard', x, z, heading: a + Math.PI, wander: T.guards.wander, leash: T.guards.leash, respawnSec: T.guards.respawnSec });
      break;
    }
  }
  // Roamers: seeded best-candidate sampling over the island with a minimum separation that relaxes if the island is crowded.
  const mouths = cavesOf(WHISPER_ISLAND_ID);
  const okSpot = (x: number, z: number, sep: number): boolean => {
    if (!standable(x, z) || islandRel(def, x, z) > T.maxShoreFrac) return false;
    if (pierDistance(x, z) < T.safeFromLanding) return false;
    for (const c of mouths) if (Math.hypot(x - c.x, z - c.z) < T.safeFromCaves) return false;
    for (const o of out) if (Math.hypot(x - o.x, z - o.z) < (o.role === 'guard' ? Math.min(sep, T.guards.leash) : sep)) return false;
    return true;
  };
  let sep = T.roamers.minSeparation;
  for (let i = 0; i < T.roamers.count; i++) {
    let placed = false;
    for (let tries = 0; !placed && tries < 600; tries++) {
      if (tries > 0 && tries % 150 === 0) sep *= 0.7;
      const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * def.radius * T.maxShoreFrac;
      const x = def.x + Math.sin(a) * r, z = def.z + Math.cos(a) * r;
      if (!okSpot(x, z, sep)) continue;
      out.push({ id: `wraith:roam:${i}`, role: 'roamer', x, z, heading: rng() * Math.PI * 2, wander: T.roamers.wander, leash: T.roamers.leash, respawnSec: T.roamers.respawnSec });
      placed = true;
    }
  }
  // Cave ghosts: inside the altar cave, on the wide chambers of the way in (interior metres), clear of the boss arena.
  const cave = altarCave();
  if (cave) {
    const arena = cave.arena;
    const nodes = cave.main.filter((n, i) => i >= 1 && cave.nodes[n]!.r >= 5 && (!arena || Math.hypot(cave.nodes[n]!.x - arena.x, cave.nodes[n]!.z - arena.z) > arena.r + 30));
    const placed: { x: number; z: number }[] = [];
    for (let i = 0; i < T.cave.count && nodes.length; i++) {
      const nd = cave.nodes[nodes[i % nodes.length]!]!;
      let x = nd.x, z = nd.z;
      for (let k = 0; k < 30; k++) {
        const a = rng() * Math.PI * 2, d = nd.r * (0.15 + rng() * 0.45);
        x = nd.x + Math.cos(a) * d; z = nd.z + Math.sin(a) * d;
        if (caveDepth(cave, x, z).d > 2 && !placed.some(p => Math.hypot(p.x - x, p.z - z) < T.cave.minSeparation)) break;
      }
      placed.push({ x, z });
      out.push({ id: `wraith:cave:${i}`, role: 'cave', x, z, heading: rng() * Math.PI * 2, wander: T.cave.wander, leash: T.cave.leash, respawnSec: T.cave.respawnSec });
    }
  }
  return out;
}
