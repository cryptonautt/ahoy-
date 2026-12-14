// Saltwick's boss arena, "the Mound" (island 'saltborn_cay'): the clearing where Gorrak, the Mound King, lies buried. Pure and
// deterministic, and kept free of any dependency on settlements / POIs / caves (they all read it, like summit.ts): the site is
// SEARCHED on the island's own raw land, the ground inside is levelled by `saltwickPitShape` (used by groundY), a great ring of
// standing stones closes the clearing except at one wide gate (facing the landing) and two narrow gaps, and the stones collide
// like POI solids (`pushOutOfPit`, called from pushOutOfStructures, so the server, the client and the enemies all agree).
//
//  * `saltwickPit()`      the site: centre (= the mound where he erupts), arena radius, floor level, which way the gate faces.
//  * `pitRing()`          the standing stones (collision circles) and the gate / gap frames.
//  * `saltwickPitShape`   terrain shaping for groundY: a level disc blended into the hill.
//  * `inSaltwickPit`      for scatter (trees, rocks, sites) to keep the pit and the way in clear.
//  * `pushOutOfPit`       collision (stones + the mound).
import { ISLANDS, hash, islandRel, noise2, rawLand, shoreRadius, type IslandDef } from './islands.js';

export const SALTWICK_ISLAND_ID = 'saltborn_cay';
export const GORILLA_KING_ID = 'boss_gorilla_king';
export const GORILLA_KING_NAME = 'Gorrak, the Mound King';

/** Where the Net Landing / village sits (the way in comes from there); a test pins it to the real village so a terrain change cannot drift it. */
export const SALTWICK_LANDING_HINT = { x: -442, z: -378 } as const;

/** Arena radius (m): the open ground inside the stones. */
export const PIT_ARENA_R = 22;
/** Radius (m) of the circle the standing stones are centred on. */
export const PIT_RING_R = 25;
/** The ground is level to this radius (m) from the centre, then blends into the hill over PIT_BLEND metres. */
export const PIT_FLAT_R = 32;
export const PIT_BLEND = 26;
/** Clear width (m) between the two gate posts, and of each narrow gap. */
export const PIT_GATE_W = 7;
export const PIT_GAP_W = 2.4;
/** Footprint radius (m) of the mound's collision (the dome you cannot walk over until he has risen). */
export const PIT_MOUND_R = 4.6;

export interface SaltwickPit {
  /** Centre of the arena = where the boss erupts (the mound). */
  x: number; z: number;
  /** Arena radius (m). */
  r: number;
  /** Level of the floor (m above the sea). */
  floorY: number;
  /** Direction the gate faces: (sin yaw, cos yaw) points from the centre out of the gate, toward the landing. */
  yaw: number;
  /** Centre of the gate opening (on the ring). */
  gate: { x: number; z: number };
  /** The mound (the same point as x, z). */
  mound: { x: number; z: number };
}

const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

interface Site { x: number; z: number; floorY: number; yaw: number }
let siteMemo: Site | null | undefined;

/** The island whose arena this is. */
function saltwickDef(): IslandDef | undefined { return ISLANDS.find(i => i.id === SALTWICK_ISLAND_ID); }

function search(def: IslandDef): Site | null {
  const L = SALTWICK_LANDING_HINT;
  let best: (Site & { score: number }) | null = null;
  for (let dx = -def.radius; dx <= def.radius; dx += 6) for (let dz = -def.radius; dz <= def.radius; dz += 6) {
    const x = def.x + dx, z = def.z + dz, rel = islandRel(def, x, z);
    if (rel < 0.2 || rel > 0.72) continue;
    const toL = Math.hypot(L.x - x, L.z - z);
    if (toL < 150 || toL > 330) continue;
    const yaw = Math.atan2(L.x - x, L.z - z), sx = Math.sin(yaw), sz = Math.cos(yaw);
    // The disc the pit levels: its mean height is the floor, its worst departure the cost of levelling it.
    let sum = 0, n = 0, lo = 1e9, hi = -1e9;
    for (let ring = 0; ring <= 3; ring++) for (let k = 0; k < (ring ? 12 : 1); k++) {
      const a = (k / 12) * TAU, rr = ring * 11, px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr, pr = islandRel(def, px, pz);
      if (pr >= 0.9) { lo = -1e9; continue; }
      const h = rawLand(def, px, pz, pr);
      sum += h; n++; lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    const floor = sum / n;
    if (lo < 6 || hi - lo > 6.5) continue;
    // The backdrop: higher ground behind the boss (away from the landing); the approach should run gently downhill to the landing.
    let behind = 0, ahead = 0;
    for (const off of [-0.5, 0, 0.5]) {
      const bx = x - sx * 58 + Math.cos(yaw) * 30 * off, bz = z - sz * 58 - Math.sin(yaw) * 30 * off;
      const br = islandRel(def, bx, bz); behind += br < 0.95 ? rawLand(def, bx, bz, br) : 0;
      const ax = x + sx * 52 + Math.cos(yaw) * 30 * off, az = z + sz * 52 - Math.sin(yaw) * 30 * off;
      const ar = islandRel(def, ax, az); ahead += ar < 0.95 ? rawLand(def, ax, az, ar) : 0;
    }
    behind = behind / 3 - floor; ahead = ahead / 3 - floor;
    if (ahead > 2.5 || ahead < -9) continue;
    const score = Math.min(behind, 14) * 1.0 - (hi - lo) * 1.2 - Math.abs(ahead + 2.5) * 0.35 + (rel > 0.35 && rel < 0.6 ? 1.5 : 0) - Math.abs(toL - 210) * 0.01;
    if (!best || score > best.score) best = { x, z, floorY: floor, yaw, score };
  }
  return best ? { x: best.x, z: best.z, floorY: best.floorY, yaw: best.yaw } : null;
}

function site(): Site | null {
  if (siteMemo !== undefined) return siteMemo;
  const def = saltwickDef();
  siteMemo = def ? search(def) : null;
  return siteMemo;
}

/** The pit. Throws nowhere: Saltwick always has one (the search is wide and falls back to the island's centre-ish ground). */
export function saltwickPit(): SaltwickPit {
  const s = site() ?? { x: -300, z: -190, floorY: 20, yaw: Math.atan2(SALTWICK_LANDING_HINT.x + 300, SALTWICK_LANDING_HINT.z + 190) };
  const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw);
  return { x: s.x, z: s.z, r: PIT_ARENA_R, floorY: s.floorY, yaw: s.yaw, gate: { x: s.x + sx * PIT_RING_R, z: s.z + sz * PIT_RING_R }, mound: { x: s.x, z: s.z } };
}

/** Terrain shaping for groundY: the arena is level at the floor's height, blended into the hill round it. */
export function saltwickPitShape(def: IslandDef, x: number, z: number, low: number): number {
  if (def.id !== SALTWICK_ISLAND_ID) return low;
  const s = site();
  if (!s || Math.abs(x - s.x) > PIT_FLAT_R + PIT_BLEND || Math.abs(z - s.z) > PIT_FLAT_R + PIT_BLEND) return low;
  const w = 1 - smooth(PIT_FLAT_R, PIT_FLAT_R + PIT_BLEND, Math.hypot(x - s.x, z - s.z));
  return w <= 0 ? low : low + (s.floorY - low) * w;
}

/** True when (x, z) lies in the pit (plus `pad` m) or on the short approach to its gate: nothing may be scattered there. */
export function inSaltwickPit(def: IslandDef, x: number, z: number, pad = 0): boolean {
  if (def.id !== SALTWICK_ISLAND_ID) return false;
  const s = site();
  if (!s || Math.abs(x - s.x) > 80 || Math.abs(z - s.z) > 80) return false;
  const d = Math.hypot(x - s.x, z - s.z);
  if (d < PIT_RING_R + 5 + pad) return true;
  // The way in: a 9 m wide lane for 30 m straight out of the gate.
  const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw), along = (x - s.x) * sx + (z - s.z) * sz, across = Math.abs((x - s.x) * sz - (z - s.z) * sx);
  return along > 0 && along < PIT_RING_R + 30 && across < 4.5 + pad;
}

// ───────── The ring of standing stones ─────────

export type PitStoneKind = 'megalith' | 'stub' | 'slab' | 'gatepost';
export interface PitStone {
  x: number; z: number;
  /** Footprint (collision) radius (m). */
  r: number;
  /** Height (m) above the floor. */
  h: number;
  yaw: number;
  kind: PitStoneKind;
  /** Angle (radians, 0 = the gate) round the ring. */
  a: number;
  /** Lean (radians) away from upright; fallen slabs lie almost flat. */
  lean: number;
}
export interface PitOpening { kind: 'gate' | 'gap'; x: number; z: number; /** Angle round the ring from the gate. */ a: number; /** Clear width (m). */ width: number }
export interface PitRing { stones: PitStone[]; openings: PitOpening[]; /** The two gate posts. */ posts: [PitStone, PitStone]; centre: { x: number; z: number }; radius: number }

let ringMemo: PitRing | undefined;

/**
 * The great circle: tall megaliths (3-6 m) with shorter stubs and broken fallen slabs between them, edge to edge so the ring reads as a
 * circle from afar, closed all the way round except the 7 m gate (facing the landing) and two narrow gaps. Sizes are scaled so the stones
 * exactly fill the arc between the openings.
 */
export function pitRing(): PitRing {
  if (ringMemo) return ringMemo;
  const p = saltwickPit(), R = PIT_RING_R, seed = 4021;
  const at = (a: number): { x: number; z: number } => ({ x: p.x + Math.sin(p.yaw + a) * R, z: p.z + Math.cos(p.yaw + a) * R });
  const postR = 2.3;
  // Angles measured round the ring from the gate centre. Openings: the gate at 0, two narrow gaps (the left one a little off the back).
  const gapAt = [2.05 + 0.16 * (hash(1, 7, seed) - 0.5), TAU - 2.3 + 0.16 * (hash(2, 7, seed) - 0.5)];
  const openings: PitOpening[] = [{ kind: 'gate', ...at(0), a: 0, width: PIT_GATE_W }, ...gapAt.map((a): PitOpening => ({ kind: 'gap', ...at(a), a, width: PIT_GAP_W }))];
  const stones: PitStone[] = [];
  const posts: PitStone[] = [];
  // Arcs between the openings (as stone-edge arc lengths in metres).
  const edges = [{ a0: PIT_GATE_W / 2 / R, a1: gapAt[0]! - PIT_GAP_W / 2 / R }, { a0: gapAt[0]! + PIT_GAP_W / 2 / R, a1: gapAt[1]! - PIT_GAP_W / 2 / R }, { a0: gapAt[1]! + PIT_GAP_W / 2 / R, a1: TAU - PIT_GATE_W / 2 / R }];
  edges.forEach((e, ei) => {
    const len = (e.a1 - e.a0) * R;
    // Draw radii until the arc is full, then scale them so they fit exactly (gaps of ~0.25 m between neighbours).
    const radii: number[] = [];
    let used = 0;
    for (let i = 0; used < len - 2.2; i++) {
      const r = 1.35 + 1.05 * hash(i, ei + 11, seed);
      radii.push(r); used += 2 * r + 0.25;
    }
    const f = (len - 0.25 * radii.length + 0.25) / (radii.reduce((s, r) => s + 2 * r, 0));
    let s = 0;
    radii.forEach((r0, i) => {
      const r = r0 * f, c = (e.a0 * R + s + r) / R;
      s += 2 * r + 0.25;
      const a = e.a0 + (c - e.a0), pos = at(a), u = hash(i, ei + 21, seed);
      const first = i === 0 && (ei === 0 || ei === 2), last = i === radii.length - 1 && (ei === 0 || ei === 2);
      const post = (ei === 0 && i === 0) || (ei === 2 && i === radii.length - 1);
      void first; void last;
      const kind: PitStoneKind = post ? 'gatepost' : u < 0.5 ? 'megalith' : u < 0.74 ? 'stub' : 'slab';
      const h = post ? 6.2 : kind === 'megalith' ? 3.2 + 2.6 * hash(i, ei + 31, seed) : kind === 'stub' ? 1.6 + 1.3 * hash(i, ei + 41, seed) : 0.7 + 0.5 * hash(i, ei + 51, seed);
      const st: PitStone = { x: pos.x, z: pos.z, r, h, yaw: p.yaw + a + (hash(i, ei + 61, seed) - 0.5) * 0.5, kind, a, lean: kind === 'slab' ? 1.2 + 0.3 * hash(i, ei + 71, seed) : (hash(i, ei + 81, seed) - 0.5) * 0.14 };
      stones.push(st);
      if (post) posts.push(st);
    });
  });
  void postR; void noise2; void shoreRadius;
  ringMemo = { stones, openings, posts: [posts[0]!, posts[1]!], centre: { x: p.x, z: p.z }, radius: R };
  return ringMemo;
}

/** The solid circles of the pit: every stone and the mound. */
export function pitSolids(): { x: number; z: number; r: number }[] {
  const ring = pitRing(), p = saltwickPit();
  return [...ring.stones.map(s => ({ x: s.x, z: s.z, r: s.r })), { x: p.mound.x, z: p.mound.z, r: PIT_MOUND_R }];
}

/** Push a walker out of the ring's stones and the mound. Called by pushOutOfStructures for every island; only Saltwick has a pit. */
export function pushOutOfPit(islandId: string, x: number, z: number, radius: number): { x: number; z: number; blocked: boolean } {
  if (islandId !== SALTWICK_ISLAND_ID) return { x, z, blocked: false };
  const s = site();
  if (!s || Math.abs(x - s.x) > PIT_RING_R + 8 || Math.abs(z - s.z) > PIT_RING_R + 8) return { x, z, blocked: false };
  let blocked = false;
  for (const o of pitSolids()) {
    const dx = x - o.x, dz = z - o.z, r = o.r + radius;
    if (Math.abs(dx) > r || Math.abs(dz) > r) continue;
    const d = Math.hypot(dx, dz);
    if (d < r) { blocked = true; const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0; x = o.x + ux * r; z = o.z + uz * r; }
  }
  return { x, z, blocked };
}
