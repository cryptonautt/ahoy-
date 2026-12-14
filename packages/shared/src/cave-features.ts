// Solid features of a cave interior, and the landmarks that guide you through it. Pure and deterministic (seeded by the cave's seed):
// the SERVER walks with the colliders computed here and the CLIENT draws its meshes at the very same positions, so what you
// see is what stops you.
//
//  * `planCaveFeatures`  stalagmites, columns, breakdown boulders, cairns, crates, timbers, crystals, fungus, camps ... each with a
//                        collider radius (0 = low enough to walk over), plus the worn trail and the painted markers of the way on.
//  * `arenaGate` / `arenaCanon`  the boss arena's tier-independent solid props (gate jambs, braziers, throne, the ring of pillars).
//
// Every solid keeps a clear lane (at least 2.4 m wide) along each passage's centre line, so a feature can never block the way.
import { hash } from './islands.js';
import type { CaveDef } from './caves.js';
import type { PartKind } from './cave-templates.js';

const TAU = Math.PI * 2;

/** The cave shape functions the planner needs (passed in by caves.ts: this file never imports it at run time). */
export interface CaveFns {
  depth(x: number, z: number): { d: number; r: number };
  floorY(x: number, z: number): number;
  roofY(x: number, z: number): number;
}
export interface CaveCollider { x: number; z: number; r: number }
export type FeatureKind =
  | 'mite' | 'column' | 'boulder' | 'cairn' | 'arrow' | 'cross' | 'post' | 'beam' | 'crystal' | 'shroom' | 'crate' | 'barrel' | 'fire' | 'skeleton' | 'cascade' | 'lantern';
export interface CaveFeature {
  kind: FeatureKind; x: number; z: number;
  /** Collider radius (m): 0 = low or soft enough to walk over. */
  r: number;
  /** Height (m), width scale, facing, a 0..1 random for variants. */
  h: number; w: number; yaw: number; seed: number;
  part: PartKind;
  /** Wall markers / cascades: unit normal of the wall (pointing into the open space). */
  nx?: number; nz?: number;
  /** Rope posts: posts with the same group are joined by a rope in order. */
  grp?: number;
}
/** One footprint of the worn trail along the way on. */
export interface TrailMark { x: number; z: number; yaw: number; left: boolean }
export interface FeaturePlan { features: CaveFeature[]; colliders: CaveCollider[]; trail: TrailMark[] }

/** Clear lane (m) kept either side of every passage's centre line, beyond the collider and the walker's body (0.5). */
export const LANE_HALF = 1.2;
export const CAVE_WALKER_R = 0.5;

/** Distance from (x, z) to the segment a-b. */
export function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax, abz = bz - az, l2 = abx * abx + abz * abz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / l2));
  return Math.hypot(x - (ax + abx * t), z - (az + abz * t));
}
/** Distance from a point to the nearest passage centre line of the cave. */
export function laneDist(c: Pick<CaveDef, 'nodes' | 'edges'>, x: number, z: number): number {
  let best = 1e9;
  for (const [a, b] of c.edges) { const A = c.nodes[a]!, B = c.nodes[b]!; best = Math.min(best, segDist(x, z, A.x, A.z, B.x, B.z)); }
  return best;
}

// ───────── The way on ─────────

/** The centre line of the way on, as a polyline through `cave.main`. */
export function mainRoute(c: Pick<CaveDef, 'nodes' | 'main'>): { x: number; z: number }[] { return c.main.map(i => ({ x: c.nodes[i]!.x, z: c.nodes[i]!.z })); }

// ───────── Arena (Hushwater's boss chamber) ─────────

export interface ArenaPillar { x: number; z: number; kind: 'column' | 'broken' | 'fallen'; w: number; h: number; yaw: number; seed: number }
export interface ArenaGate { x: number; z: number; ang: number; half: number; yaw: number }
export interface ArenaCanon {
  gate: ArenaGate; gateAng: number; throneAng: number;
  throne: { x: number; z: number; yaw: number; r: number };
  jambs: CaveCollider[]; gateBraziers: CaveCollider[]; pillars: ArenaPillar[]; ringBraziers: CaveCollider[];
}
const angDiff = (a: number, b: number): number => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return Math.abs(d); };
/** Number of tier-independent solid pillars in the arena's ring (every quality tier draws at least these). */
export const ARENA_RING_PILLARS = 8;
/** The Hollow Altar's ring has more pillars (most of them snapped). The altar at the centre has NO collider (the fight's disc stays free of solids): it is low, a visual only. */
/** The altar ring: radius (m), and per position (from the gate, anticlockwise) whether the column still stands or is a snapped stump. */
export const ALTAR_RING_R = 27;
export const ALTAR_RING_KINDS: ArenaPillar['kind'][] = ['column', 'column', 'broken', 'column', 'broken', 'column', 'column', 'broken'];
export const ALTAR_SOLID_R = 0;

function arenaNodeOf(c: Pick<CaveDef, 'nodes' | 'arena'>): number {
  const a = c.arena!; let best = 0, bd = 1e9;
  c.nodes.forEach((n, i) => { const d = Math.hypot(n.x - a.x, n.z - a.z); if (d < bd) { bd = d; best = i; } });
  return best;
}

/** Where the tunnel runs into the arena: the first point (walking out from the centre toward the previous node) where the open span narrows to tunnel width. */
export function arenaGate(c: Pick<CaveDef, 'nodes' | 'arena'>, fx: Pick<CaveFns, 'depth'>): ArenaGate {
  const a = c.arena!, ni = arenaNodeOf(c), prev = c.nodes[Math.max(0, ni - 1)]!;
  const ang = Math.atan2(prev.z - a.z, prev.x - a.x), dx = Math.cos(ang), dz = Math.sin(ang), px = -dz, pz = dx;
  const openAt = (x: number, z: number): boolean => fx.depth(x, z).d > 1.2;
  let found: { s: number; l: number; rr: number } | null = null;
  for (let s = a.r * 0.6; s <= a.r + 12; s += 0.5) {
    const x = a.x + dx * s, z = a.z + dz * s;
    if (!openAt(x, z)) continue;
    let l = 0, rr = 0;
    while (l < 26 && openAt(x - px * (l + 0.5), z - pz * (l + 0.5))) l += 0.5;
    while (rr < 26 && openAt(x + px * (rr + 0.5), z + pz * (rr + 0.5))) rr += 0.5;
    if (l + rr <= 16) { found = { s, l, rr }; break; }
  }
  const f = found ?? { s: a.r * 0.92, l: 8, rr: 8 };
  const off = (f.rr - f.l) / 2;
  const x = a.x + dx * f.s + px * off, z = a.z + dz * f.s + pz * off;
  return { x, z, ang, half: Math.max(3.5, (f.l + f.rr) / 2 - 1.4), yaw: Math.atan2(a.x - x, a.z - z) };
}

/** The arena's tier-independent solids: gate jambs and braziers, the throne, a ring of pillars and two braziers on the ring. */
export function arenaCanon(c: Pick<CaveDef, 'nodes' | 'arena' | 'seed'>, fx: CaveFns): ArenaCanon {
  const a = c.arena!, sd = c.seed, g = arenaGate(c, fx), gateAng = g.ang, throneAng = g.ang + Math.PI;
  const at = (ang: number, rad: number): [number, number] => [a.x + Math.cos(ang) * rad, a.z + Math.sin(ang) * rad];
  const angOf = (x: number, z: number): number => Math.atan2(z - a.z, x - a.x);
  const altar = a.style === 'altar';
  const inWedge = (x: number, z: number, gateW = 0.52, throneW = altar ? -1 : 0.34): boolean => { const an = angOf(x, z); return angDiff(an, gateAng) < gateW || angDiff(an, throneAng) < throneW; };
  const solids: CaveCollider[] = [];
  const free = (x: number, z: number, r: number, gap = 1.2): boolean => solids.every(s => Math.hypot(s.x - x, s.z - z) > s.r + r + gap);
  const lx = Math.cos(g.yaw), lz = -Math.sin(g.yaw), fxx = Math.sin(g.yaw), fz = Math.cos(g.yaw);
  const jambs: CaveCollider[] = [], gateBraziers: CaveCollider[] = [];
  for (const sgn of [-1, 1]) { const j = { x: g.x + lx * g.half * sgn, z: g.z + lz * g.half * sgn, r: 1.8 }; jambs.push(j); solids.push(j); }
  for (const sgn of [-1, 1]) {
    const b = { x: g.x + lx * (g.half - 1.2) * sgn + fxx * 2.2, z: g.z + lz * (g.half - 1.2) * sgn + fz * 2.2, r: 0.9 };
    gateBraziers.push(b); solids.push(b);
  }
  // Hushwater: the throne against the far wall. The Hollow Altar: the broken altar at the very centre of the chamber (not solid: the clear disc
  // stays free for the fight; the slab and its dais are low).
  const [thx, thz] = altar ? [a.x, a.z] : at(throneAng, a.r - 2.2);
  const tr = altar ? ALTAR_SOLID_R : 7;
  const throne = { x: thx, z: thz, yaw: altar ? g.yaw : Math.atan2(a.x - thx, a.z - thz), r: tr };
  if (tr > 0) solids.push({ x: thx, z: thz, r: tr });
  const pillars: ArenaPillar[] = [];
  if (altar) {
    // The Hollow Altar's colonnade: the 8 columns of a ring (the kit's own proportions: 12 m tall, a 3.3 m plinth), exactly ALTAR_RING_R from the
    // centre, one every 45 degrees with the gate between two of them. Which still stand and which are snapped stumps is fixed (ALTAR_RING_KINDS).
    for (let k = 0; k < ALTAR_RING_KINDS.length; k++) {
      const ang = gateAng + ((k + 0.5) / ALTAR_RING_KINDS.length) * TAU, [x, z] = at(ang, ALTAR_RING_R), kind = ALTAR_RING_KINDS[k]!, w = 3.3, r = w * 0.55;
      if (fx.depth(x, z).d < 1.2 + r * 0.5 || !free(x, z, r)) continue;
      pillars.push({ x, z, kind, w, h: kind === 'column' ? 12 : 3 + 3.4 * hash(k, 14, sd), yaw: ang + Math.PI / 2, seed: sd % 97 + k });
      solids.push({ x, z, r });
    }
  } else {
    const P = ARENA_RING_PILLARS;
    for (let k = 0; k < P; k++) {
      const ang = gateAng + ((k + 0.5) / P) * TAU + (hash(k, 11, sd) - 0.5) * 0.12, rad = a.r * (0.76 + 0.1 * hash(k, 12, sd));
      const [x, z] = at(ang, rad);
      const kind: ArenaPillar['kind'] = k % 2 === 0 ? 'column' : 'broken';
      const w = kind === 'column' ? 2.4 + 1.6 * hash(k, 13, sd) : 2.2 + 1.2 * hash(k, 13, sd);
      const r = w * 0.55;
      if (inWedge(x, z) || fx.depth(x, z).d < 1.2 + r * 0.5 || !free(x, z, r)) continue;
      const gap = fx.roofY(x, z) - fx.floorY(x, z);
      pillars.push({ x, z, kind, w, h: kind === 'column' ? gap + 0.6 : 6 + 6 * hash(k, 14, sd), yaw: ang + Math.PI / 2 + (hash(k, 15, sd) - 0.5) * 0.5, seed: sd % 97 + k });
      solids.push({ x, z, r });
    }
  }
  const ringBraziers: CaveCollider[] = [];
  for (let k = 0; k < 2; k++) {
    const ang = gateAng + ((k + 0.5) / 2) * TAU, [x, z] = at(ang, a.r * 0.73);
    if (inWedge(x, z, 0.5, 0.2) || fx.depth(x, z).d < 3 || !free(x, z, 0.9, 1.5)) continue;
    const b = { x, z, r: 0.9 }; ringBraziers.push(b); solids.push(b);
  }
  return { gate: g, gateAng, throneAng, throne, jambs, gateBraziers, pillars, ringBraziers };
}
/** The colliders of the canon (pillar radius = 0.55 of its width). */
export function arenaColliders(canon: ArenaCanon): CaveCollider[] {
  return [...canon.jambs, ...canon.gateBraziers, ...(canon.throne.r > 0 ? [{ x: canon.throne.x, z: canon.throne.z, r: canon.throne.r }] : []), ...canon.pillars.map(p => ({ x: p.x, z: p.z, r: p.w * 0.55 })), ...canon.ringBraziers];
}

// ───────── Features ─────────

/** How crowded each kind of part is with rock formations (0 = none). */
const DENSITY: Record<PartKind, number> = {
  mouth: 0.15, hall: 1, tunnel: 0.55, junction: 0.5, pool: 0.9, squeeze: 0.25, ledge: 0.6, alcove: 0.6, grotto: 0.9, camp: 0.45, collapse: 0.8, fungus: 0.7, falls: 1, nook: 0.8, approach: 0.35, arena: 0,
};

export function planCaveFeatures(c: CaveDef, fx: CaveFns): FeaturePlan {
  const sd = c.seed + 7001, features: CaveFeature[] = [], colliders: CaveCollider[] = [], trail: TrailMark[] = [];
  const nodes = c.nodes, arena = c.arena ?? null;
  const h = (i: number, k: number): number => hash(i, k, sd);
  // Everything already fixed in place (arena solids, containers, decor props) is an obstacle for the planner too.
  const fixed: CaveCollider[] = [];
  const canon = arena ? arenaCanon(c, fx) : null;
  if (canon) fixed.push(...arenaColliders(canon));
  for (const k of c.containers) fixed.push({ x: k.x, z: k.z, r: 0.5 });
  for (const d of c.decor) if (d.kind === 'crate' || d.kind === 'barrel') fixed.push({ x: d.x, z: d.z, r: 0.5 });
  const nearest = (x: number, z: number): number => {
    let best = 0, bs = 1e9;
    nodes.forEach((n, i) => { const s = Math.hypot(x - n.x, z - n.z) / n.r; if (s < bs) { bs = s; best = i; } });
    return best;
  };
  const partAt = (x: number, z: number): PartKind => c.zones[nearest(x, z)]!;
  const inArena = (x: number, z: number, f = 0.7): boolean => !!arena && Math.hypot(x - arena.x, z - arena.z) < arena.r * f;
  const nearPool = (x: number, z: number, pad: number): boolean => !!c.pool && Math.hypot(x - c.pool.x, z - c.pool.z) < c.pool.r + pad;
  const keepClear = [c.spawn, c.exit, nodes[0]!].map(p => ({ x: p.x, z: p.z }));
  const room = (x: number, z: number, r: number, gap: number): boolean => {
    for (const o of colliders) if (Math.hypot(o.x - x, o.z - z) < o.r + r + gap) return false;
    for (const o of fixed) if (Math.hypot(o.x - x, o.z - z) < o.r + r + gap) return false;
    return true;
  };
  /** Can a solid of radius r stand here: lane open, spawn and exit clear, not in the pool or the arena's centre, nothing overlapping. */
  const okSolid = (x: number, z: number, r: number, gap = 0.5, wall = false): boolean => {
    const dp = fx.depth(x, z).d;
    if (wall ? dp < -0.45 || dp > 0.7 : dp < r + 0.8) return false;
    if (laneDist(c, x, z) < r + CAVE_WALKER_R + LANE_HALF + 0.1) return false;
    if (keepClear.some(p => Math.hypot(p.x - x, p.z - z) < r + 5)) return false;
    if (nearPool(x, z, r + 0.4) || inArena(x, z)) return false;
    return room(x, z, r, gap);
  };
  const add = (f: CaveFeature): CaveFeature => { features.push(f); if (f.r > 0) colliders.push({ x: f.x, z: f.z, r: f.r }); return f; };
  const feat = (kind: FeatureKind, x: number, z: number, r: number, hh: number, w: number, yaw: number, seed: number, extra: Partial<CaveFeature> = {}): CaveFeature => ({ kind, x, z, r, h: hh, w, yaw, seed, part: partAt(x, z), ...extra });
  const wallAt = (x0: number, z0: number, ang: number, maxLen: number): { x: number; z: number; nx: number; nz: number } | null => {
    const dx = Math.cos(ang), dz = Math.sin(ang);
    let s = 0;
    while (s < maxLen && fx.depth(x0 + dx * s, z0 + dz * s).d > 0.35) s += 0.35;
    if (s >= maxLen || s < 1) return null;
    const x = x0 + dx * s, z = z0 + dz * s, e = 0.3;
    const gx = fx.depth(x + e, z).d - fx.depth(x - e, z).d, gz = fx.depth(x, z + e).d - fx.depth(x, z - e).d, gl = Math.hypot(gx, gz);
    if (gl < 1e-6) return null;
    return { x, z, nx: gx / gl, nz: gz / gl };
  };

  // 1. Part landmarks, node by node.
  nodes.forEach((n, ni) => {
    const part = c.zones[ni]!;
    const spot = (k: number, lo: number, hi: number, r: number, wall = false): { x: number; z: number } | null => {
      for (let t = 0; t < 40; t++) {
        const a = h(ni * 53 + k, t + 5) * TAU, rr = n.r * (lo + (hi - lo) * h(ni * 53 + k, t + 70));
        const x = n.x + Math.cos(a) * rr, z = n.z + Math.sin(a) * rr;
        if (okSolid(x, z, r, 0.5, wall)) return { x, z };
      }
      return null;
    };
    const loose = (k: number, lo: number, hi: number): { x: number; z: number } | null => {
      for (let t = 0; t < 30; t++) {
        const a = h(ni * 59 + k, t + 9) * TAU, rr = n.r * (lo + (hi - lo) * h(ni * 59 + k, t + 90)), x = n.x + Math.cos(a) * rr, z = n.z + Math.sin(a) * rr;
        if (fx.depth(x, z).d > 1 && !nearPool(x, z, 0.3) && !inArena(x, z) && laneDist(c, x, z) > 1.4) return { x, z };
      }
      return null;
    };
    if (part === 'grotto') {
      // A glowing crystal garden: tall clusters of crystal growing out of the floor.
      for (let k = 0; k < 12; k++) {
        const s = h(ni, 200 + k), hh = 1.1 + s * 2.2, p = spot(k, 0.2, 0.85, 0.35 + hh * 0.12);
        if (p) add(feat('crystal', p.x, p.z, 0.3 + hh * 0.1, hh, 0.8 + s * 0.6, h(ni, 220 + k) * TAU, s, { part }));
      }
    } else if (part === 'fungus') {
      for (let k = 0; k < 26; k++) {
        const s = h(ni, 240 + k), hh = 0.3 + s * 1.1, p = loose(k, 0.1, 0.9);
        if (!p) continue;
        const f = feat('shroom', p.x, p.z, hh >= 0.5 ? 0.22 : 0, hh, 0.6 + s * 0.8, h(ni, 260 + k) * TAU, s, { part });
        if (f.r > 0 && !okSolid(p.x, p.z, f.r, 0.2)) f.r = 0;
        add(f);
      }
    } else if (part === 'camp') {
      const mid = loose(0, 0.25, 0.55);
      if (mid) {
        add(feat('fire', mid.x, mid.z, 0, 0.3, 1, h(ni, 3) * TAU, h(ni, 4), { part }));
        for (let k = 0; k < 2; k++) { const a = h(ni, 10 + k) * TAU; add(feat('skeleton', mid.x + Math.cos(a) * 1.9, mid.z + Math.sin(a) * 1.9, 0, 0.3, 1, a, h(ni, 12 + k), { part })); }
        for (let k = 0; k < 4; k++) {
          const p = spot(k, 0.45, 0.85, 0.5);
          if (p) add(feat(k % 2 ? 'barrel' : 'crate', p.x, p.z, 0.5, k % 2 ? 0.75 : 0.65, 1, h(ni, 30 + k) * TAU, h(ni, 34 + k), { part }));
        }
      }
    } else if (part === 'alcove') {
      const mid = loose(1, 0.15, 0.45);
      if (mid) {
        add(feat('skeleton', mid.x, mid.z, 0, 0.3, 1, h(ni, 6) * TAU, h(ni, 7), { part }));
        const p = spot(2, 0.45, 0.8, 0.5);
        if (p) add(feat('crate', p.x, p.z, 0.5, 0.65, 1, h(ni, 8) * TAU, h(ni, 9), { part }));
      }
    } else if (part === 'collapse') {
      // A collapsed mining section: broken posts, lying beams and heaps of fallen rock off to the sides.
      for (let k = 0; k < 5; k++) {
        const p = spot(k, 0.3, 0.9, 0.16);
        if (p) add(feat('post', p.x, p.z, 0.16, 2.4 + h(ni, 300 + k) * 1.2, 1, (h(ni, 310 + k) - 0.5) * 0.5, h(ni, 320 + k), { part }));
      }
      for (let k = 0; k < 3; k++) { const p = loose(10 + k, 0.2, 0.9); if (p) add(feat('beam', p.x, p.z, 0, 0.3, 1.6 + h(ni, 330 + k) * 1.4, h(ni, 340 + k) * Math.PI, h(ni, 350 + k), { part })); }
      for (let k = 0; k < 3; k++) {
        const s = 0.9 + h(ni, 360 + k) * 0.8, p = spot(20 + k, 0.55, 0.95, s * 0.7, true);
        if (p) add(feat('boulder', p.x, p.z, s * 0.7, s * 0.9, s, h(ni, 370 + k) * TAU, h(ni, 380 + k), { part }));
      }
    } else if (part === 'falls') {
      // A thin cascade pouring from the roof into the pool, on the wall of the pool hall.
      for (let t = 0; t < 12; t++) {
        const w = wallAt(n.x, n.z, h(ni, 400 + t) * TAU, n.r + 4);
        if (w && (!c.pool || Math.hypot(w.x - c.pool.x, w.z - c.pool.z) < c.pool.r + n.r * 0.7)) { add(feat('cascade', w.x + w.nx * 0.5, w.z + w.nz * 0.5, 0, Math.max(3, fx.roofY(w.x, w.z) - fx.floorY(w.x, w.z)), 1.4, 0, h(ni, 410), { nx: w.nx, nz: w.nz, part })); break; }
      }
    } else if (part === 'pool' && c.pool) {
      for (let t = 0; t < 12; t++) {
        const w = wallAt(n.x, n.z, h(ni, 420 + t) * TAU, n.r + 4);
        if (w) { add(feat('cascade', w.x + w.nx * 0.5, w.z + w.nz * 0.5, 0, Math.max(3, fx.roofY(w.x, w.z) - fx.floorY(w.x, w.z)) * 0.9, 0.9, 0, h(ni, 430), { nx: w.nx, nz: w.nz, part })); break; }
      }
    }
  });

  // 2. Rope posts along every squeeze edge (one side), joined by a rope.
  let grp = 1;
  c.edges.forEach(([a, b]) => {
    if (c.zones[a] !== 'squeeze' && c.zones[b] !== 'squeeze') return;
    const A = nodes[a]!, B = nodes[b]!, L = Math.hypot(B.x - A.x, B.z - A.z), tx = (B.x - A.x) / (L || 1), tz = (B.z - A.z) / (L || 1);
    const side = h(a * 31 + b, 1) > 0.5 ? 1 : -1;
    for (let s = 1.5; s < L - 1; s += 3.2) {
      const t = s / L, r = A.r + (B.r - A.r) * t, off = Math.max(1.85, Math.min(r - 0.9, 2.2)), x = A.x + tx * s - tz * side * off, z = A.z + tz * s + tx * side * off;
      if (fx.depth(x, z).d < 0.6 || laneDist(c, x, z) < 0.16 + CAVE_WALKER_R + LANE_HALF) continue;
      add(feat('post', x, z, 0.12, 1.3, 1, 0, h(a * 17 + b, 40 + Math.round(s)), { part: 'squeeze', grp }));
    }
    grp++;
  });

  // 3. The scatter: breakdown boulders at the walls, stalagmite clusters and columns, thicker in the big chambers.
  const bx0 = c.bounds.x0, bz0 = c.bounds.z0, bw = c.bounds.x1 - c.bounds.x0, bd = c.bounds.z1 - c.bounds.z0;
  const tries = Math.min(18000, Math.round(bw * bd * 0.5));
  let columns = 0;
  for (let k = 0; k < tries; k++) {
    const x = bx0 + h(k, 1) * bw, z = bz0 + h(k, 2) * bd, dd = fx.depth(x, z);
    if (dd.d < -0.45) continue;
    const part = partAt(x, z), den = DENSITY[part];
    if (den <= 0 || inArena(x, z, 0.78)) continue;
    const roll = h(k, 3), rr = h(k, 4);
    if (dd.d < 0.6) {
      // Breakdown at the foot of the wall.
      if (roll < 0.1 * den) {
        const s = 0.8 + rr * 1.3, R = 0.68 * s;
        if (okSolid(x, z, R, 0.9, true)) add(feat('boulder', x, z, R, s * 0.95, s, h(k, 5) * TAU, rr, { part }));
      }
      continue;
    }
    const wide = Math.min(8, 3.6 + dd.r * 0.28);
    if (dd.d > 0.9 && dd.d < 1.9 && roll < 0.012 * den && columns < 16) {
      const gap = fx.roofY(x, z) - fx.floorY(x, z), w = 0.9 + rr * 1.1, R = 0.5 * w * 0.9;
      if (gap > 2.2 && gap < 16 && okSolid(x, z, R, 0.9)) { add(feat('column', x, z, R, gap + 0.45, w, h(k, 6) * TAU, rr, { part })); columns++; }
    } else if (dd.d > 1.2 && dd.d < wide && roll > 0.5 && roll < 0.5 + 0.075 * den) {
      // A stalagmite with a few smaller ones round it.
      const n = 1 + Math.floor(h(k, 7) * 3.2);
      for (let j = 0; j < n; j++) {
        const a = h(k, 8 + j) * TAU, off = j === 0 ? 0 : 0.7 + h(k, 20 + j) * 1.1, mx = x + Math.cos(a) * off, mz = z + Math.sin(a) * off, q = j === 0 ? rr : h(k, 30 + j);
        const hh = 0.3 + Math.pow(q, 1.6) * 1.9, w = 0.55 + q * 0.9, R = hh >= 0.5 ? 0.5 * w * 0.8 : 0;
        if (fx.depth(mx, mz).d < 1 + R) continue;
        if (R > 0 ? !okSolid(mx, mz, R, 0.25) : laneDist(c, mx, mz) < 0.7 || nearPool(mx, mz, 0.3)) continue;
        add(feat('mite', mx, mz, R, hh, w, h(k, 40 + j) * TAU, q, { part }));
      }
    }
  }

  // 4. Guidance: cairns and painted arrows where the way on forks, a worn trail of footprints along it.
  const deg = nodes.map(() => 0);
  for (const [a, b] of c.edges) { deg[a]!++; deg[b]!++; }
  const mainSet = new Set(c.main);
  const heading = (i: number): { x: number; z: number } => {
    const k = c.main.indexOf(i), A = nodes[i]!, B = nodes[c.main[Math.min(c.main.length - 1, k + 1)]!]!, l = Math.hypot(B.x - A.x, B.z - A.z) || 1;
    return { x: (B.x - A.x) / l, z: (B.z - A.z) / l };
  };
  nodes.forEach((n, ni) => {
    if (deg[ni]! < 3 || !mainSet.has(ni) || ni === 0) return;
    const dir = heading(ni), side = h(ni, 500) > 0.5 ? 1 : -1;
    // a cairn beside the lanes at the fork, its top stone leaning the way on: the nearest clear spot to the way on's flank
    let placed = false;
    for (let rr = 2.8; rr <= Math.max(3, n.r - 1.3) && !placed; rr += 0.7) {
      for (let k = 0; k < 16 && !placed; k++) {
        const a = Math.atan2(dir.z, dir.x) + side * Math.PI / 2 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.35, x = n.x + Math.cos(a) * rr, z = n.z + Math.sin(a) * rr;
        if (okSolid(x, z, 0.4, 0.5)) { add(feat('cairn', x, z, 0.4, 1.0, 1, Math.atan2(dir.x, dir.z), h(ni, 501), { part: c.zones[ni]! })); placed = true; }
      }
    }
    // painted arrows on the walls of the fork: toward the way on from the main route, crosses on the side passages
    for (const [a, b] of c.edges) {
      if (a !== ni && b !== ni) continue;
      const o = a === ni ? b : a, O = nodes[o]!, ol = Math.hypot(O.x - n.x, O.z - n.z) || 1, ang = Math.atan2(O.z - n.z, O.x - n.x);
      const wall = wallAt(n.x + (O.x - n.x) / ol * 5, n.z + (O.z - n.z) / ol * 5, ang + (h(o, 502) > 0.5 ? 1.2 : -1.2), 14);
      if (!wall) continue;
      const toward = mainSet.has(o) && c.main.indexOf(o) > c.main.indexOf(ni);
      add(feat(toward ? 'arrow' : 'cross', wall.x + wall.nx * 0.04, wall.z + wall.nz * 0.04, 0, 1.7, 1, Math.atan2(toward ? O.x - n.x : 0, toward ? O.z - n.z : 1), h(o, 503), { nx: wall.nx, nz: wall.nz, part: c.zones[ni]! }));
    }
  });
  // An arrow on the wall every ~38 m of the way on, alternating sides.
  let run = 24, sideSign = 1;
  for (let i = 0; i < c.main.length - 1; i++) {
    const A = nodes[c.main[i]!]!, B = nodes[c.main[i + 1]!]!, L = Math.hypot(B.x - A.x, B.z - A.z), tx = (B.x - A.x) / L, tz = (B.z - A.z) / L;
    for (let s = 0; s < L; s += 1.7) {
      // footprints, alternating feet, never in the pool or the arena
      const x = A.x + tx * s, z = A.z + tz * s, left = Math.round(s / 1.7) % 2 === 0, lat = (left ? -1 : 1) * 0.28 + (h(i * 97 + Math.round(s), 600) - 0.5) * 0.3;
      const px = x - tz * lat, pz = z + tx * lat;
      if (!nearPool(px, pz, 0.2) && !inArena(px, pz, 0.7) && fx.depth(px, pz).d > 0.8) trail.push({ x: px, z: pz, yaw: Math.atan2(tx, tz) + (h(i * 97 + Math.round(s), 601) - 0.5) * 0.3, left });
      run += 1.7;
      if (run > 38 && s > 4 && s < L - 4 && i > 0) {
        const wall = wallAt(x, z, Math.atan2(tz, tx) + sideSign * Math.PI / 2, 14);
        if (wall && fx.depth(x, z).d > 1.5 && !inArena(wall.x, wall.z, 0.75)) { add(feat('arrow', wall.x + wall.nx * 0.04, wall.z + wall.nz * 0.04, 0, 1.7, 1, Math.atan2(tx, tz), h(i, 610 + Math.round(s)), { nx: wall.nx, nz: wall.nz, part: c.zones[c.main[i]!]! })); run = 0; sideSign = -sideSign; }
      }
    }
  }
  return { features, colliders, trail };
}
