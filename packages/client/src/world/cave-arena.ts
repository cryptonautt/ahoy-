// The boss arena of Hushwater's cave ("the sleeper's lair"): dressing for the huge circular chamber at the back of
// 'sleepers_isle.echo_hollow' (`cave.arena`, r 34 m). Everything here is visual: nothing changes `caveDepth`, so walking and
// collision stay exactly as the shared definition says. Solid-looking props keep to the rim (>= 70 % of the radius out, so the
// 24 m centre disc stays clear for the fight) and stay out of the wedge that the way in runs through.
//
//  * `planArena(cave, quality)`  pure, deterministic (seeded by cave.seed): where everything goes, capped per quality tier.
//  * `arenaAnchors(cave)`        { centre, gate, throne } world positions for the boss fight.
//  * `ArenaDressing`             builds the meshes (instanced, merged), animates them while the player is within reach.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { caveDepth, caveFloorY, caveRoofY, hash, type CaveDef } from '@ahoy/shared';
import { columnGeometry, speleothemGeometry } from './cave-geometry';
import type { Quality } from '../state/store';

const TAU = Math.PI * 2;
const sm = (a: number, b: number, v: number): number => THREE.MathUtils.smoothstep(v, a, b);
/** The centre disc kept free of solid props, as a fraction of the arena radius (0.7 of 34 m = 23.8 m). */
export const ARENA_CLEAR_FRAC = 0.7;
/** Dressing further than this from the player is hidden and not animated. */
export const ARENA_CULL_DIST = 120;

export interface V3 { x: number; y: number; z: number }
export interface ArenaAnchors { centre: V3; gate: V3; throne: V3 }

export interface ArenaCaps {
  pillars: number; tites: number; mites: number; braziers: number; crystals: number; statues: number;
  hoard: number; bones: number; ribs: number; drips: number; motes: number; embers: number; spores: number; flies: number; mist: number;
  runes: boolean; cracks: boolean; ray: boolean; fallen: number;
}
/** What each quality tier may spend. low: dais, gate, backdrop, pillars and a few braziers only. */
export const ARENA_CAPS: Record<Quality, ArenaCaps> = {
  low: { pillars: 8, tites: 0, mites: 0, braziers: 4, crystals: 0, statues: 0, hoard: 0, bones: 0, ribs: 0, drips: 0, motes: 0, embers: 0, spores: 0, flies: 0, mist: 0, runes: false, cracks: false, ray: false, fallen: 0 },
  medium: { pillars: 12, tites: 8, mites: 6, braziers: 8, crystals: 8, statues: 4, hoard: 14, bones: 8, ribs: 4, drips: 0, motes: 90, embers: 60, spores: 0, flies: 0, mist: 0, runes: true, cracks: true, ray: true, fallen: 1 },
  high: { pillars: 18, tites: 16, mites: 12, braziers: 12, crystals: 16, statues: 6, hoard: 28, bones: 16, ribs: 6, drips: 8, motes: 200, embers: 140, spores: 120, flies: 30, mist: 8, runes: true, cracks: true, ray: true, fallen: 3 },
};

// ───────── Plan (pure) ─────────

export type SolidTag = 'rim' | 'gate' | 'throne';
export interface Solid { x: number; z: number; r: number; tag: SolidTag }
export interface PillarSpot { x: number; z: number; kind: 'column' | 'broken' | 'fallen'; w: number; h: number; yaw: number; seed: number }
export interface TiteSpot { x: number; z: number; w: number; h: number; yaw: number }
export interface CrystalSpot { x: number; y: number; z: number; dx: number; dy: number; dz: number; s: number; hue: number }
export interface GateInfo { x: number; z: number; yaw: number; half: number; height: number }
export interface ThroneInfo { x: number; z: number; yaw: number; scale: number }
export interface ArenaPlan {
  anchors: ArenaAnchors; caps: ArenaCaps; r: number; cx: number; cz: number; gateAng: number; throneAng: number; hoardAng: number;
  gate: GateInfo; throne: ThroneInfo;
  pillars: PillarSpot[]; tites: TiteSpot[]; mites: TiteSpot[]; fallen: PillarSpot[];
  braziers: { x: number; z: number; s: number; gate: boolean }[];
  clusters: { x: number; y: number; z: number; crystals: CrystalSpot[]; hue: number }[];
  statues: { x: number; z: number; yaw: number; s: number }[];
  gold: { x: number; z: number; s: number }[];
  bones: { x: number; z: number; yaw: number; kind: 'bone' | 'skull' | 'blade' }[];
  ribs: { x: number; z: number; yaw: number; s: number }[];
  planks: { x: number; z: number; yaw: number; len: number }[];
  drips: { x: number; y: number; z: number; floorY: number }[];
  solids: Solid[];
}

const angDiff = (a: number, b: number): number => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return Math.abs(d); };

function arenaNode(cave: CaveDef): number {
  const a = cave.arena!; let best = 0, bd = 1e9;
  cave.nodes.forEach((n, i) => { const d = Math.hypot(n.x - a.x, n.z - a.z); if (d < bd) { bd = d; best = i; } });
  return best;
}

/** Where the tunnel runs into the arena: the first point (walking out from the centre toward the previous node) where the open span narrows to tunnel width. */
function findGate(cave: CaveDef): { x: number; z: number; ang: number; half: number; yaw: number } {
  const a = cave.arena!, ni = arenaNode(cave), prev = cave.nodes[Math.max(0, ni - 1)]!;
  const ang = Math.atan2(prev.z - a.z, prev.x - a.x), dx = Math.cos(ang), dz = Math.sin(ang), px = -dz, pz = dx;
  const openAt = (x: number, z: number): boolean => caveDepth(cave, x, z).d > 1.2;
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

export function arenaAnchors(cave: CaveDef): ArenaAnchors | null {
  if (!cave.arena) return null;
  const a = cave.arena, g = findGate(cave), ta = g.ang + Math.PI;
  const tx = a.x + Math.cos(ta) * (a.r - 6.5), tz = a.z + Math.sin(ta) * (a.r - 6.5);
  return {
    centre: { x: a.x, y: caveFloorY(cave, a.x, a.z), z: a.z },
    gate: { x: g.x, y: caveFloorY(cave, g.x, g.z), z: g.z },
    throne: { x: tx, y: caveFloorY(cave, tx, tz), z: tz },
  };
}

/** Distance from (x, z) to the segment a-b. */
export function distToSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax, abz = bz - az, l2 = abx * abx + abz * abz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / l2));
  return Math.hypot(x - (ax + abx * t), z - (az + abz * t));
}

export function planArena(cave: CaveDef, quality: Quality): ArenaPlan | null {
  if (!cave.arena) return null;
  const a = cave.arena, sd = cave.seed, caps = ARENA_CAPS[quality], anchors = arenaAnchors(cave)!, g = findGate(cave);
  const gateAng = g.ang, throneAng = g.ang + Math.PI, hoardAng = g.ang + 1.95;
  const clearR = a.r * ARENA_CLEAR_FRAC;
  const at = (ang: number, rad: number): [number, number] => [a.x + Math.cos(ang) * rad, a.z + Math.sin(ang) * rad];
  const angOf = (x: number, z: number): number => Math.atan2(z - a.z, x - a.x);
  const inWedge = (x: number, z: number, gateW = 0.52, throneW = 0.34): boolean => { const an = angOf(x, z); return angDiff(an, gateAng) < gateW || angDiff(an, throneAng) < throneW; };
  const solids: Solid[] = [];
  const free = (x: number, z: number, r: number, gap = 1.2): boolean => solids.every(s => Math.hypot(s.x - x, s.z - z) > s.r + r + gap);
  const roofH = caveRoofY(cave, a.x + Math.cos(throneAng) * (a.r - 3), a.z + Math.sin(throneAng) * (a.r - 3)) - caveFloorY(cave, a.x, a.z);

  // Gate: two jambs, the braziers just inside.
  const gate: GateInfo = { x: g.x, z: g.z, yaw: g.yaw, half: g.half, height: THREE.MathUtils.clamp(caveRoofY(cave, g.x, g.z) - caveFloorY(cave, g.x, g.z) - 3, 5.5, 10) };
  const lx = Math.cos(gate.yaw), lz = -Math.sin(gate.yaw), fx = Math.sin(gate.yaw), fz = Math.cos(gate.yaw);   // lateral and forward (into the arena) in world
  for (const sgn of [-1, 1]) solids.push({ x: g.x + lx * g.half * sgn, z: g.z + lz * g.half * sgn, r: 1.8, tag: 'gate' });
  const braziers: ArenaPlan['braziers'] = [];
  for (const sgn of [-1, 1]) {
    const x = g.x + lx * (g.half - 1.2) * sgn + fx * 2.2, z = g.z + lz * (g.half - 1.2) * sgn + fz * 2.2;
    braziers.push({ x, z, s: 1.25, gate: true }); solids.push({ x, z, r: 0.9, tag: 'gate' });
  }
  // Backdrop: the throne wall.
  const [thx, thz] = at(throneAng, a.r - 2.2);
  const throne: ThroneInfo = { x: thx, z: thz, yaw: Math.atan2(a.x - thx, a.z - thz), scale: THREE.MathUtils.clamp((roofH - 2) / 22, 0.6, 1.15) };
  solids.push({ x: thx, z: thz, r: 7, tag: 'throne' });

  // Pillars: a ring of towering columns, broken pillars, and (higher tiers) fallen ones.
  const pillars: PillarSpot[] = [], fallen: PillarSpot[] = [];
  const P = caps.pillars;
  for (let k = 0; k < P; k++) {
    const ang = gateAng + ((k + 0.5) / P) * TAU + (hash(k, 11, sd) - 0.5) * 0.12, rad = a.r * (0.76 + 0.1 * hash(k, 12, sd));
    const [x, z] = at(ang, rad);
    const isFallen = k % 6 === 5 && fallen.length < caps.fallen, kind: PillarSpot['kind'] = isFallen ? 'fallen' : k % 2 === 0 ? 'column' : 'broken';
    const w = kind === 'column' ? 2.4 + 1.6 * hash(k, 13, sd) : 2.2 + 1.2 * hash(k, 13, sd);
    const r = w * 0.55 * (isFallen ? 2.4 : 1);
    if (inWedge(x, z) || caveDepth(cave, x, z).d < 1.2 + r * 0.5 || !free(x, z, r)) continue;
    const gap = caveRoofY(cave, x, z) - caveFloorY(cave, x, z);
    const spot: PillarSpot = { x, z, kind, w, h: kind === 'column' ? gap + 0.6 : kind === 'broken' ? 6 + 6 * hash(k, 14, sd) : 9 + 3 * hash(k, 14, sd), yaw: ang + Math.PI / 2 + (hash(k, 15, sd) - 0.5) * 0.5, seed: sd % 97 + k };
    (isFallen ? fallen : pillars).push(spot); solids.push({ x, z, r, tag: 'rim' });
  }
  // Giant stalagmites between the pillars, colossal stalactites overhead (not solid: their tips stay > 6 m up).
  const mites: TiteSpot[] = [], tites: TiteSpot[] = [];
  for (let k = 0, tries = 0; mites.length < caps.mites && tries < 80; k++, tries++) {
    const ang = hash(k, 21, sd) * TAU, rad = a.r * (0.74 + 0.16 * hash(k, 22, sd)), [x, z] = at(ang, rad), w = 1.6 + 1.6 * hash(k, 23, sd), r = w * 0.5;
    if (inWedge(x, z) || caveDepth(cave, x, z).d < 1.5 + r || !free(x, z, r, 0.8)) continue;
    mites.push({ x, z, w, h: 3 + 5 * hash(k, 24, sd), yaw: hash(k, 25, sd) * TAU }); solids.push({ x, z, r, tag: 'rim' });
  }
  for (let k = 0, tries = 0; tites.length < caps.tites && tries < 120; k++, tries++) {
    const ang = hash(k, 31, sd) * TAU, rad = a.r * (0.5 + 0.42 * hash(k, 32, sd)), [x, z] = at(ang, rad);
    if (caveDepth(cave, x, z).d < 2.5) continue;
    const gap = caveRoofY(cave, x, z) - caveFloorY(cave, x, z), h = Math.min(gap - 7, 5 + 8 * hash(k, 33, sd));
    if (h < 3) continue;
    tites.push({ x, z, w: 2.4 + 2.6 * hash(k, 34, sd), h, yaw: hash(k, 35, sd) * TAU });
  }
  // Braziers around the ring.
  const around = Math.max(0, caps.braziers - braziers.length);
  for (let k = 0; k < around && braziers.length < caps.braziers; k++) {
    const ang = gateAng + ((k + 0.5) / around) * TAU, [x, z] = at(ang, a.r * 0.73);
    if (inWedge(x, z, 0.5, 0.2) || caveDepth(cave, x, z).d < 3 || !free(x, z, 0.9, 1.5)) continue;
    braziers.push({ x, z, s: 1, gate: false }); solids.push({ x, z, r: 0.9, tag: 'rim' });
  }
  // Statues set into the wall, facing in.
  const statues: ArenaPlan['statues'] = [];
  const statueSlots = caps.statues >= 6 ? [1, 2, 3, 5, 6, 7] : [1, 3, 5, 7];
  for (const k of statueSlots.slice(0, caps.statues)) {
    const ang = gateAng + (k / 8) * TAU, [x, z] = at(ang, a.r - 1.6);
    if (caveDepth(cave, x, z).d < 0.2 || caveDepth(cave, x, z).d > 4) continue;
    statues.push({ x, z, yaw: Math.atan2(a.x - x, a.z - z), s: 1.3 + 0.35 * hash(k, 41, sd) }); solids.push({ x, z, r: 2.2, tag: 'rim' });
  }
  // Hoard side: gold, bones, skulls, rusted blades, a wrecked ship's ribs and planks.
  const gold: ArenaPlan['gold'] = [], bones: ArenaPlan['bones'] = [], ribs: ArenaPlan['ribs'] = [], planks: ArenaPlan['planks'] = [];
  for (let k = 0; k < caps.hoard; k++) {
    const rad = a.r * (0.7 + 0.2 * hash(k, 51, sd)), ang = hoardAng + (hash(k, 52, sd) - 0.5) * 0.95, [x, z] = at(ang, rad);
    if (caveDepth(cave, x, z).d < 1.6) continue;
    gold.push({ x, z, s: 0.8 + 2.2 * Math.pow(hash(k, 53, sd), 1.5) * (1 - Math.abs(ang - hoardAng) * 0.5) });
  }
  const KINDS: ('bone' | 'skull' | 'blade')[] = ['bone', 'bone', 'skull', 'bone', 'blade'];
  for (let k = 0; k < caps.bones; k++) {
    const inHoard = hash(k, 61, sd) < 0.6, ang = inHoard ? hoardAng + (hash(k, 62, sd) - 0.5) * 1.3 : hash(k, 62, sd) * TAU, rad = a.r * (inHoard ? 0.62 + 0.28 * hash(k, 63, sd) : 0.5 + 0.38 * hash(k, 63, sd));
    const [x, z] = at(ang, rad);
    if (caveDepth(cave, x, z).d < 1.6 || angDiff(angOf(x, z), gateAng) < 0.4) continue;
    for (let j = 0; j < 5; j++) bones.push({ x: x + (hash(k, 64 + j, sd) - 0.5) * 2.4, z: z + (hash(k, 70 + j, sd) - 0.5) * 2.4, yaw: hash(k, 80 + j, sd) * TAU, kind: KINDS[j]! });
  }
  for (let k = 0; k < caps.ribs; k++) {
    const ang = hoardAng + (k - (caps.ribs - 1) / 2) * 0.085, rad = a.r * 0.83 + Math.sin(k * 1.3) * 0.8, [x, z] = at(ang, rad);
    if (caveDepth(cave, x, z).d < 2.4) continue;
    ribs.push({ x, z, yaw: ang, s: 0.8 + 0.3 * Math.sin(k * 0.9 + 0.6) }); solids.push({ x, z, r: 2.3, tag: 'rim' });
  }
  if (caps.ribs) for (let k = 0; k < 9; k++) {
    const ang = hoardAng + (hash(k, 91, sd) - 0.5) * 0.7, [x, z] = at(ang, a.r * (0.72 + 0.22 * hash(k, 92, sd)));
    if (caveDepth(cave, x, z).d < 1.8) continue;
    planks.push({ x, z, yaw: hash(k, 93, sd) * TAU, len: 3 + 4 * hash(k, 94, sd) });
  }
  // Crystals: clusters in the walls, the roof, and on the throne wall.
  const clusters: ArenaPlan['clusters'] = [];
  const makeCluster = (x: number, y: number, z: number, nx: number, ny: number, nz: number, hue: number, n: number, k: number): void => {
    const crystals: CrystalSpot[] = [];
    for (let j = 0; j < n; j++) {
      const ox = (hash(k, 100 + j, sd) - 0.5) * 0.9, oy = (hash(k, 110 + j, sd) - 0.5) * 0.9, oz = (hash(k, 120 + j, sd) - 0.5) * 0.9, l = Math.hypot(nx + ox, ny + oy, nz + oz) || 1;
      crystals.push({ x: x + (hash(k, 130 + j, sd) - 0.5) * 1.2, y: y + (hash(k, 140 + j, sd) - 0.5) * 1.2, z: z + (hash(k, 150 + j, sd) - 0.5) * 1.2, dx: (nx + ox) / l, dy: (ny + oy) / l, dz: (nz + oz) / l, s: 0.7 + 1.5 * hash(k, 160 + j, sd), hue });
    }
    clusters.push({ x, y, z, crystals, hue });
  };
  const per = quality === 'high' ? 5 : 4, nClusters = caps.crystals;
  if (nClusters >= 3) {            // the backdrop: forehead and both flanks
    const tf = Math.sin(throne.yaw), tc = Math.cos(throne.yaw), sc = throne.scale;
    const put = (lxx: number, ly: number, lzz: number, k: number): void => makeCluster(thx + tc * lxx + tf * lzz, caveFloorY(cave, thx, thz) + ly * sc, thz - tf * lxx + tc * lzz, tf, 0.35, tc, 0.5, per, 900 + k);
    put(0, 18.5, 2.2, 0); put(-11, 5, 2.6, 1); put(11, 5, 2.6, 2);
  }
  for (let k = 0, tries = 0; clusters.length < nClusters && tries < 100; k++, tries++) {
    const ang = hash(k, 171, sd) * TAU, hue = hash(k, 172, sd);
    if (angDiff(ang, gateAng) < 0.45 || angDiff(ang, throneAng) < 0.4) continue;
    if (k % 3 === 2) {            // roof
      const [x, z] = at(ang, a.r * (0.35 + 0.5 * hash(k, 173, sd)));
      makeCluster(x, caveRoofY(cave, x, z) - 0.4, z, 0, -1, 0, hue, per, k);
    } else {                      // wall
      let rad = a.r + 2; while (rad > a.r * 0.8 && caveDepth(cave, ...at(ang, rad)).d < 0.4) rad -= 0.3;
      const [x, z] = at(ang, rad), fy = caveFloorY(cave, x, z), ry = caveRoofY(cave, x, z), y = fy + 2 + hash(k, 174, sd) * Math.max(1, ry - fy - 6);
      makeCluster(x, y, z, -Math.cos(ang), 0.3, -Math.sin(ang), hue, per, k);
    }
  }
  // Drips: from the lower stalactites onto puddles.
  const drips: ArenaPlan['drips'] = [];
  for (const t of tites) {
    if (drips.length >= caps.drips) break;
    const fy = caveFloorY(cave, t.x, t.z), tip = caveRoofY(cave, t.x, t.z) + 0.25 - t.h;
    if (tip - fy >= 6) drips.push({ x: t.x, y: tip, z: t.z, floorY: fy });
  }
  return { anchors, caps, r: a.r, cx: a.x, cz: a.z, gateAng, throneAng, hoardAng, gate, throne, pillars, tites, mites, fallen, braziers, clusters, statues, gold, bones, ribs, planks, drips, solids };
}

/** 0..1: how deep into the arena the player is (the fog gathers, deepens and reaches further there). Pure. */
export function arenaFogMix(cave: CaveDef, x: number, z: number): number {
  const a = cave.arena; if (!a) return 0;
  return 1 - sm(a.r * 0.75, a.r * 1.4, Math.hypot(x - a.x, z - a.z));
}

/** World daylight 0..1 (the atmosphere publishes it); 1 when there is none (Node, tests). */
export function readDaylight(): number {
  const w = (typeof window !== 'undefined' ? (window as unknown as { __ahoyAtmo?: { state?: { daylight?: number } } }) : undefined);
  const d = w?.__ahoyAtmo?.state?.daylight;
  return typeof d === 'number' && Number.isFinite(d) ? Math.max(0, Math.min(1, d)) : 1;
}

// ───────── Textures (canvas; null where there is no DOM) ─────────

const hasDom = (): boolean => typeof document !== 'undefined' && typeof document.createElement === 'function';
function rng(seed: number): () => number { let s = (seed | 0) ^ 0x9e3779b9; return () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d); s = Math.imul(s ^ (s >>> 12), 0x297a2d39); s ^= s >>> 15; return (s >>> 0) / 4294967296; }; }
function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, S: number) => void): THREE.CanvasTexture | null {
  if (!hasDom()) return null;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); if (!g) return null;
  draw(g, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

/** Glowing rune rings for the floor decal (radius `R` m is the texture's half-width; `dais` the plinth radius, `moat` the moat's inner radius). */
export function makeRuneTexture(seed: number, size = 1024, R = 26, dais = 7.6): THREE.CanvasTexture | null {
  return canvasTexture(size, (g, S) => {
    const rnd = rng(seed + 17), cx = S / 2, k = S / 2 / R;          // px per metre
    g.translate(cx, cx); g.lineCap = 'round'; g.lineJoin = 'round';
    g.shadowColor = 'rgba(80,220,255,0.95)'; g.shadowBlur = S * 0.012; g.strokeStyle = 'rgba(150,240,255,0.95)';
    const ring = (rm: number, w: number, a = 1): void => { g.globalAlpha = a; g.lineWidth = w * k; g.beginPath(); g.arc(0, 0, rm * k, 0, TAU); g.stroke(); };
    ring(dais + 0.5, 0.12); ring(dais + 0.9, 0.05, 0.8); ring(12.6, 0.1); ring(13.1, 0.04, 0.7); ring(17.2, 0.1); ring(17.6, 0.05); ring(23.4, 0.14); ring(24.2, 0.05, 0.8);
    // Tick marks between the outer rings and glyph bands: little strokes, chevrons, dots, from the seed.
    const band = (r0: number, r1: number, n: number, glyphs: boolean): void => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rnd() * 0.01; g.save(); g.rotate(a); g.lineWidth = 0.07 * k; g.globalAlpha = 0.9;
        if (!glyphs) { g.beginPath(); g.moveTo(r0 * k, 0); g.lineTo((r0 + (i % 5 === 0 ? 0.9 : 0.4)) * k, 0); g.stroke(); }
        else {
          const m = (r0 + r1) / 2, h = (r1 - r0) / 2, kind = Math.floor(rnd() * 5);
          g.beginPath();
          if (kind === 0) { g.moveTo(m * k, -h * k); g.lineTo(m * k, h * k); g.moveTo((m - h * 0.6) * k, 0); g.lineTo((m + h * 0.6) * k, 0); }
          else if (kind === 1) { g.moveTo((m - h) * k, -h * 0.7 * k); g.lineTo((m + h) * k, 0); g.lineTo((m - h) * k, h * 0.7 * k); }
          else if (kind === 2) { g.arc(m * k, 0, h * 0.55 * k, 0, TAU); g.moveTo((m + h * 0.55) * k, 0); g.lineTo((m + h) * k, 0); }
          else if (kind === 3) { g.moveTo((m - h) * k, -h * 0.6 * k); g.lineTo((m + h) * k, -h * 0.6 * k); g.moveTo(m * k, -h * 0.6 * k); g.lineTo(m * k, h * k); }
          else { g.moveTo((m - h) * k, h * 0.7 * k); g.lineTo(m * k, -h * 0.8 * k); g.lineTo((m + h) * k, h * 0.7 * k); g.moveTo((m - h * 0.5) * k, h * 0.1 * k); g.lineTo((m + h * 0.5) * k, h * 0.1 * k); }
          g.stroke();
        }
        g.restore();
      }
    };
    band(dais + 1.2, dais + 2.6, 28, true); band(13.4, 16.8, 44, true); band(17.9, 18.7, 120, false); band(18.9, 23.0, 64, true); band(24.4, 25.2, 160, false);
    // An eight-pointed star and spokes between the plinth and the first ring.
    g.lineWidth = 0.06 * k; g.globalAlpha = 0.75;
    for (const step of [3, 2]) {
      g.beginPath();
      for (let i = 0; i <= 8; i++) { const a = ((i * step) % 8 / 8) * TAU + Math.PI / 8, r = 12.2 * k; if (i === 0) g.moveTo(Math.cos(a) * r, Math.sin(a) * r); else g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      g.stroke();
    }
    g.globalAlpha = 0.55;
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; g.beginPath(); g.moveTo(Math.cos(a) * (dais + 2.7) * k, Math.sin(a) * (dais + 2.7) * k); g.lineTo(Math.cos(a) * 12.4 * k, Math.sin(a) * 12.4 * k); g.stroke(); }
  });
}

/** Cracked, scorched floor with glowing fissures and the ring-shaped moat (inner radius `moat`, `R` m is the texture's half-width). */
export function makeCrackTexture(seed: number, size = 1024, R = 33, moat = 9.3): THREE.CanvasTexture | null {
  return canvasTexture(size, (g, S) => {
    const rnd = rng(seed + 29), cx = S / 2, k = S / 2 / R;
    g.translate(cx, cx); g.lineCap = 'round'; g.lineJoin = 'round';
    // Scorching: soot round the dais and in patches.
    const soot = g.createRadialGradient(0, 0, 0, 0, 0, 16 * k); soot.addColorStop(0, 'rgba(6,5,4,0.62)'); soot.addColorStop(0.55, 'rgba(8,6,5,0.34)'); soot.addColorStop(1, 'rgba(8,6,5,0)');
    g.fillStyle = soot; g.beginPath(); g.arc(0, 0, 16 * k, 0, TAU); g.fill();
    for (let i = 0; i < 26; i++) {
      const a = rnd() * TAU, d = (6 + rnd() * 24) * k, rr = (1.2 + rnd() * 3.4) * k, x = Math.cos(a) * d, y = Math.sin(a) * d;
      const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, 'rgba(4,3,3,0.55)'); gr.addColorStop(1, 'rgba(4,3,3,0)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr, 0, TAU); g.fill();
    }
    // The moat: a dark channel with a molten, pulsing rim, wobbling.
    const wob = (rm: number, ph: number): [number, number][] => { const pts: [number, number][] = []; for (let i = 0; i <= 160; i++) { const a = (i / 160) * TAU, r = rm + 0.16 * Math.sin(a * 7 + ph) + 0.1 * Math.sin(a * 13 + ph * 2); pts.push([Math.cos(a) * r * k, Math.sin(a) * r * k]); } return pts; };
    const path = (pts: [number, number][]): void => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
    g.strokeStyle = 'rgba(5,4,3,0.92)'; g.lineWidth = 1.7 * k; path(wob(moat + 0.8, 1)); g.stroke();
    g.shadowColor = 'rgba(255,110,30,1)'; g.shadowBlur = S * 0.02;
    g.strokeStyle = 'rgba(255,120,40,0.95)'; g.lineWidth = 0.18 * k; path(wob(moat - 0.02, 2)); g.stroke(); path(wob(moat + 1.62, 3)); g.stroke();
    g.strokeStyle = 'rgba(255,205,110,0.9)'; g.lineWidth = 0.07 * k; path(wob(moat - 0.02, 2)); g.stroke();
    g.shadowBlur = 0;
    // Cracks: random walks from the moat outward, branching; the big ones glow.
    const crack = (x: number, y: number, a: number, len: number, w: number, glow: boolean, depth: number): void => {
      const pts: [number, number][] = [[x, y]];
      for (let i = 0; i < len; i++) { a += (rnd() - 0.5) * 0.7; x += Math.cos(a) * 0.55 * k; y += Math.sin(a) * 0.55 * k; pts.push([x, y]); if (depth < 2 && rnd() < 0.06) crack(x, y, a + (rnd() < 0.5 ? 0.7 : -0.7), len * 0.45, w * 0.6, glow, depth + 1); }
      const stroke = (style: string, lw: number): void => { g.strokeStyle = style; g.lineWidth = lw; g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke(); };
      stroke('rgba(6,5,4,0.85)', w * k);
      if (glow) { g.shadowColor = 'rgba(255,100,20,0.9)'; g.shadowBlur = S * 0.012; stroke('rgba(255,125,45,0.85)', w * 0.32 * k); g.shadowBlur = 0; }
    };
    for (let i = 0; i < 46; i++) { const a = rnd() * TAU, d = (moat + 1 + rnd() * 20) * k; crack(Math.cos(a) * d, Math.sin(a) * d, a + (rnd() - 0.5) * 2, 18 + Math.floor(rnd() * 26), 0.14 + rnd() * 0.18, rnd() < 0.4, 0); }
    for (let i = 0; i < 12; i++) { const a = rnd() * TAU; crack(Math.cos(a) * (moat + 1.7) * k, Math.sin(a) * (moat + 1.7) * k, a + (rnd() - 0.5) * 0.6, 34 + Math.floor(rnd() * 20), 0.3, true, 0); }
  });
}

// ───────── Geometry helpers ─────────

interface Part { g: THREE.BufferGeometry; p?: [number, number, number]; r?: [number, number, number]; s?: [number, number, number]; c: THREE.ColorRepresentation }
/** Merge primitives into one coloured, non-indexed geometry (position, normal, color), with a little per-vertex tone variation. */
export function composeParts(parts: Part[], seed: number): THREE.BufferGeometry {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color(), out: THREE.BufferGeometry[] = [];
  for (const pt of parts) {
    const g = pt.g.index ? pt.g.toNonIndexed() : pt.g.clone();
    pt.g.dispose(); g.deleteAttribute('uv');
    e.set(...(pt.r ?? [0, 0, 0])); q.setFromEuler(e);
    m.compose(new THREE.Vector3(...(pt.p ?? [0, 0, 0])), q, new THREE.Vector3(...(pt.s ?? [1, 1, 1]))); g.applyMatrix4(m);
    const pos = g.getAttribute('position') as THREE.BufferAttribute, c = new Float32Array(pos.count * 3); col.set(pt.c);
    for (let i = 0; i < pos.count; i++) {
      const v = 0.82 + 0.3 * hash(Math.floor(pos.getX(i) * 9) * 31 + Math.floor(pos.getZ(i) * 9), Math.floor(pos.getY(i) * 9), seed);
      c[i * 3] = col.r * v; c[i * 3 + 1] = col.g * v; c[i * 3 + 2] = col.b * v;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); out.push(g);
  }
  const merged = mergeGeometries(out)!; out.forEach(g => g.dispose()); return merged;
}
const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 8): THREE.BufferGeometry => new THREE.CylinderGeometry(rt, rb, h, seg);
const cone = (r: number, h: number, seg = 6): THREE.BufferGeometry => new THREE.ConeGeometry(r, h, seg);

/** Unit-height ruined pillar (base radius 0.5): plinth, fluted shaft, a jagged broken top. */
export function brokenPillarGeometry(seed: number): THREE.BufferGeometry {
  const R = 7, P = 10, pos: number[] = [], col: number[] = [], idx: number[] = [], c = new THREE.Color(), base = new THREE.Color('#8a8272'), top = new THREE.Color('#a79f8c');
  for (let r = 0; r <= R; r++) {
    const t = r / R;
    for (let p = 0; p < P; p++) {
      const th = (p / P) * TAU, flute = 1 + 0.07 * Math.sin(th * 8 + seed), plinth = t < 0.08 ? 1.28 : 1, band = r === 2 || r === 5 ? 1.1 : 1;
      const jag = r === R ? 1 - 0.34 * (0.5 + 0.5 * Math.sin(th * 2 + seed)) * (0.6 + 0.4 * hash(p, seed, 7)) : t;
      const rad = 0.5 * flute * plinth * band * (0.94 + 0.12 * hash(p, r, seed));
      pos.push(Math.cos(th) * rad, r === R ? jag : t, Math.sin(th) * rad);
      c.copy(base).lerp(top, t).multiplyScalar(0.85 + 0.3 * hash(p, r + 40, seed)); col.push(c.r, c.g, c.b);
    }
  }
  for (let r = 0; r < R; r++) for (let p = 0; p < P; p++) { const a = r * P + p, b = r * P + ((p + 1) % P), d = (r + 1) * P + p, e = (r + 1) * P + ((p + 1) % P); idx.push(a, d, b, b, d, e); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

const STONE = '#8d8676', DARK = '#5d574d', PALE = '#aaa393', BONE = '#d9d1bb', RUST = '#7a4a2a', GOLD = '#d7a82c';

function statueGeometry(seed: number): THREE.BufferGeometry {
  return composeParts([
    { g: box(3.2, 0.7, 2.4), p: [0, 0.35, 0], c: DARK }, { g: cyl(0.95, 1.25, 2.6, 8), p: [0, 2, 0], c: STONE },
    { g: box(2.0, 2.4, 1.25), p: [0, 4.5, 0], c: STONE }, { g: box(3.1, 0.75, 1.4), p: [0, 5.55, 0], c: PALE },
    { g: box(0.62, 2.9, 0.72), p: [-1.7, 4.0, 0.1], c: STONE }, { g: box(0.62, 2.9, 0.72), p: [1.7, 4.0, 0.1], c: STONE },
    { g: box(0.7, 0.7, 0.8), p: [-1.7, 2.4, 0.5], c: PALE }, { g: box(0.7, 0.7, 0.8), p: [1.7, 2.4, 0.5], c: PALE },
    { g: box(1.15, 1.35, 1.15), p: [0, 6.55, 0.05], c: PALE }, { g: box(1.4, 0.26, 0.4), p: [0, 6.9, 0.55], c: DARK },
    { g: box(0.3, 0.7, 0.3), p: [0, 6.2, 0.62], c: DARK }, { g: cone(0.78, 1.4, 5), p: [0, 7.95, 0], c: STONE },
    { g: cone(0.28, 1.6, 4), p: [-0.8, 7.7, 0], r: [0, 0, 0.7], c: PALE }, { g: cone(0.28, 1.6, 4), p: [0.8, 7.7, 0], r: [0, 0, -0.7], c: PALE },
    { g: cyl(0.1, 0.1, 6.6, 5), p: [1.75, 3.6, 0.85], c: DARK }, { g: cone(0.3, 1.1, 4), p: [1.75, 7.1, 0.85], c: RUST },
  ], seed);
}
const statueEyes = (): THREE.BufferGeometry => composeParts([{ g: box(0.26, 0.1, 0.1), p: [-0.3, 6.6, 0.64], c: '#ffffff' }, { g: box(0.26, 0.1, 0.1), p: [0.3, 6.6, 0.64], c: '#ffffff' }], 1);

function throneGeometry(seed: number): THREE.BufferGeometry {
  const parts: Part[] = [
    { g: box(26, 3, 5), p: [0, 1.5, 0], c: DARK }, { g: box(20, 14, 3.6), p: [0, 9.5, 0], c: STONE }, { g: box(15, 5, 3.4), p: [0, 19.5, 0], c: DARK },
    { g: box(2.6, 20, 3.4), p: [-8, 11, 0.3], c: PALE }, { g: box(2.6, 20, 3.4), p: [8, 11, 0.3], c: PALE },
    { g: cone(1.7, 11, 6), p: [-7.5, 26, 0], r: [0, 0, 0.42], c: PALE }, { g: cone(1.7, 11, 6), p: [7.5, 26, 0], r: [0, 0, -0.42], c: PALE },
    { g: cone(1.0, 7, 5), p: [-3.5, 24, 0], r: [0, 0, 0.2], c: STONE }, { g: cone(1.0, 7, 5), p: [3.5, 24, 0], r: [0, 0, -0.2], c: STONE },
    // the carved face: heavy brow, nose, sunken eyes, cheeks, a fanged mouth, chin
    { g: box(12, 1.5, 1.6), p: [0, 15, 2.2], c: PALE }, { g: box(5.2, 1.1, 1.4), p: [-3.8, 15.6, 2.4], r: [0, 0, 0.25], c: PALE }, { g: box(5.2, 1.1, 1.4), p: [3.8, 15.6, 2.4], r: [0, 0, -0.25], c: PALE },
    { g: box(3.8, 1.8, 1.0), p: [-3.7, 13.4, 1.9], c: '#2c2924' }, { g: box(3.8, 1.8, 1.0), p: [3.7, 13.4, 1.9], c: '#2c2924' },
    { g: box(1.8, 6, 2.0), p: [0, 11.2, 2.4], c: STONE }, { g: box(4.2, 2.2, 1.3), p: [-5.4, 9.6, 2.2], c: PALE }, { g: box(4.2, 2.2, 1.3), p: [5.4, 9.6, 2.2], c: PALE },
    { g: box(9, 2.6, 1.5), p: [0, 6.6, 2.2], c: '#26231f' }, { g: box(7.4, 2.2, 1.9), p: [0, 4.4, 2.4], c: STONE },
    // seat steps and arms
    { g: box(12, 1.0, 6), p: [0, 0.5, 5], c: STONE }, { g: box(8, 1.2, 4.2), p: [0, 1.5, 4.2], c: PALE }, { g: box(2.2, 5, 6), p: [-5.6, 3, 5.6], c: STONE }, { g: box(2.2, 5, 6), p: [5.6, 3, 5.6], c: STONE },
  ];
  for (let i = 0; i < 9; i++) parts.push({ g: cone(0.42, 1.7 + (i % 3) * 0.4, 4), p: [-3.6 + i * 0.9, 5.7, 3.0], r: [Math.PI, 0, 0], c: BONE });
  return composeParts(parts, seed);
}
const throneEyes = (): THREE.BufferGeometry => composeParts([{ g: box(3.0, 0.7, 0.5), p: [-3.7, 13.4, 2.45], r: [0, 0, 0.12], c: '#ffffff' }, { g: box(3.0, 0.7, 0.5), p: [3.7, 13.4, 2.45], r: [0, 0, -0.12], c: '#ffffff' }], 2);

function gateGeometry(half: number, H: number, seed: number): THREE.BufferGeometry {
  const parts: Part[] = [];
  for (const s of [-1, 1]) {
    parts.push(
      { g: box(3.6, 1.6, 3.6), p: [s * half, 0.8, 0], c: DARK }, { g: box(2.6, H - 1.6, 2.8), p: [s * half, 1.6 + (H - 1.6) / 2, 0], c: STONE },
      { g: box(3.5, 1.2, 3.4), p: [s * half, H + 0.2, 0], c: PALE }, { g: box(3.2, 1.0, 2.8), p: [s * (half - 1.5), H - 0.5, 0], c: STONE }, { g: box(2.6, 0.9, 2.6), p: [s * (half - 3.0), H - 0.15, 0], c: PALE },
      { g: new THREE.SphereGeometry(0.62, 7, 5), p: [s * half, H + 1.5, 0.9], c: BONE },
    );
    for (let i = 0; i < 3; i++) parts.push({ g: box(0.5, 0.5, 0.12), p: [s * half + (i - 1) * 0.7, 3 + i * 2.2, 1.42], c: PALE });
  }
  parts.push({ g: box(2 * half + 5, 2.2, 3.4), p: [0, H + 1.9, 0], c: STONE }, { g: box(2 * half + 3, 1.3, 2.8), p: [0, H + 3.65, 0], c: DARK }, { g: box(2.1, 2.8, 3.6), p: [0, H + 0.3, 0], c: PALE });
  for (let i = 0; i < 9; i++) parts.push({ g: box(0.5, 0.9, 0.14), p: [(i - 4) * (half * 0.2 + 0.5), H + 1.9, 1.75], c: PALE });
  return composeParts(parts, seed);
}

function brazierGeometry(): THREE.BufferGeometry {
  const parts: Part[] = [{ g: cyl(1.0, 0.55, 0.75, 10), p: [0, 3.3, 0], c: '#3a342d' }, { g: new THREE.TorusGeometry(1.02, 0.07, 4, 12), p: [0, 3.68, 0], r: [Math.PI / 2, 0, 0], c: '#59493a' }, { g: new THREE.TorusGeometry(0.6, 0.06, 4, 10), p: [0, 1.7, 0], r: [Math.PI / 2, 0, 0], c: '#2e2a25' }, { g: cyl(0.14, 0.14, 0.5, 6), p: [0, 2.8, 0], c: '#2e2a25' }];
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; parts.push({ g: cyl(0.07, 0.11, 3.2, 5), p: [Math.cos(a) * 0.42, 1.55, Math.sin(a) * 0.42], r: [Math.sin(a) * 0.14, 0, -Math.cos(a) * 0.14], c: '#2a2622' }); }
  return composeParts(parts, 3);
}

function crystalGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.2, 0.3, 1.0, 6), tipG = new THREE.ConeGeometry(0.2, 0.5, 6);
  body.translate(0, 0.5, 0); tipG.translate(0, 1.25, 0);
  const g = mergeGeometries([body.toNonIndexed(), tipG.toNonIndexed()])!;
  g.deleteAttribute('uv'); body.dispose(); tipG.dispose(); return g;
}
function boneGeometry(): THREE.BufferGeometry {
  return composeParts([{ g: cyl(0.05, 0.05, 0.62, 5), r: [0, 0, Math.PI / 2], c: BONE }, ...[-0.32, 0.32].flatMap(x => [{ g: new THREE.SphereGeometry(0.075, 5, 4), p: [x, 0.03, 0.04] as [number, number, number], c: BONE }, { g: new THREE.SphereGeometry(0.075, 5, 4), p: [x, 0.03, -0.04] as [number, number, number], c: BONE }])], 4);
}
function skullGeometry(): THREE.BufferGeometry {
  return composeParts([{ g: new THREE.SphereGeometry(0.16, 7, 6), p: [0, 0.14, 0], s: [1, 0.92, 1.1], c: BONE }, { g: box(0.16, 0.08, 0.16), p: [0, 0.03, 0.13], c: '#bdb59d' }, { g: box(0.06, 0.06, 0.04), p: [-0.06, 0.15, 0.16], c: '#1a1714' }, { g: box(0.06, 0.06, 0.04), p: [0.06, 0.15, 0.16], c: '#1a1714' }], 5);
}
function bladeGeometry(): THREE.BufferGeometry {
  return composeParts([{ g: box(0.09, 1.1, 0.03), p: [0, 0.55, 0], c: RUST }, { g: cone(0.0636, 0.2, 4), p: [0, 1.2, 0], c: RUST }, { g: box(0.34, 0.06, 0.07), p: [0, 0.02, 0], c: '#3b2b1d' }, { g: cyl(0.03, 0.03, 0.26, 5), p: [0, -0.13, 0], c: '#2a1c12' }], 6);
}
function ribGeometry(): THREE.BufferGeometry {
  // A ship's rib: a heavy timber arc standing in the floor (axis along local x), splintered at the top.
  const g = new THREE.TorusGeometry(3.2, 0.26, 5, 14, Math.PI * 0.82); g.rotateZ(Math.PI * 0.09);
  const out = composeParts([{ g, p: [-0.1, -0.4, 0], c: '#5b4429' }, { g: box(0.5, 1.2, 0.5), p: [3.0, 2.6, 0], r: [0, 0, 0.3], c: '#4b3823' }], 7);
  return out;
}
function moundGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 2), pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), n = 0.85 + 0.3 * hash(Math.floor(x * 5) * 17 + Math.floor(z * 5), Math.floor(y * 5), seed); pos.setXYZ(i, x * n, Math.max(-0.1, y) * 0.55 * n, z * n); }
  g.computeVertexNormals(); return g;
}

/** A polar mesh over the floor: `radii` rings x `seg` segments, y = floor + yFn(rad); uv maps the disc of radius R to 0..1. */
function polarMesh(cave: CaveDef, radii: number[], seg: number, yFn: (rad: number) => number, uvR: number, color?: (rad: number, ang: number) => THREE.Color): THREE.BufferGeometry {
  const a = cave.arena!, n = radii.length, pos = new Float32Array(n * seg * 3), uv = new Float32Array(n * seg * 2), col = color ? new Float32Array(n * seg * 3) : null, idx: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) {
    const k = i * seg + j, an = (j / seg) * TAU, x = a.x + Math.cos(an) * radii[i]!, z = a.z + Math.sin(an) * radii[i]!;
    pos[k * 3] = x; pos[k * 3 + 1] = caveFloorY(cave, x, z) + yFn(radii[i]!); pos[k * 3 + 2] = z;
    uv[k * 2] = 0.5 + (x - a.x) / (2 * uvR); uv[k * 2 + 1] = 0.5 - (z - a.z) / (2 * uvR);
    if (col) { const c = color!(radii[i]!, an); col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const p = i * seg + j, q = i * seg + (j + 1) % seg, r = (i + 1) * seg + j, s = (i + 1) * seg + (j + 1) % seg; idx.push(p, r, q, q, r, s); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
const DAIS: [number, number][] = [[7.6, 0.14], [6.1, 0.28], [4.6, 0.42]];
/** Height of the plinth's steps (m above the floor) at `rad` from the centre: three low, walkable tiers. */
export function daisHeight(rad: number): number { let h = 0; for (const [R, t] of DAIS) h = Math.max(h, t * (1 - sm(R - 0.3, R, rad))); return h; }
function radiiFor(maxR: number, step: number): number[] {
  const set = new Set<number>([0]);
  for (let r = step; r < maxR; r += step) set.add(+r.toFixed(3));
  for (const [R] of DAIS) for (let d = -0.3; d <= 0.01; d += 0.1) set.add(+(R + d).toFixed(3));
  set.add(maxR); return [...set].sort((p, q) => p - q);
}

// ───────── Particles ─────────

const DRIFT_VS = `
uniform float uTime, uSpeed, uLoop, uSize, uPow, uSway, uFadeEnd, uBlink, uScale; uniform vec3 uVel;
attribute vec4 aRand; varying float vA;
void main(){
  float f = fract(uTime*uSpeed*aRand.y + aRand.x);
  vec3 p = position + uVel*pow(f,uPow)*uLoop;
  p.x += sin(uTime*0.7*aRand.y + aRand.z*6.283)*uSway*(0.4+f);
  p.z += cos(uTime*0.6*aRand.y + aRand.z*6.283)*uSway*(0.4+f);
  p.y += sin(uTime*0.5 + aRand.z*9.0)*uSway*0.25;
  vA = smoothstep(0.0,0.12,f)*(1.0-smoothstep(uFadeEnd,1.0,f));
  vA *= mix(1.0, 0.5+0.5*sin(uTime*2.0*aRand.y + aRand.z*20.0), uBlink);
  vec4 mv = modelViewMatrix*vec4(p,1.0);
  gl_Position = projectionMatrix*mv;
  gl_PointSize = clamp(uSize*aRand.w*uScale/max(0.5,-mv.z), 1.0, 40.0);
}`;
const DRIFT_FS = `
uniform vec3 uColor; uniform float uAlpha; varying float vA;
void main(){ float r = length(gl_PointCoord-0.5)*2.0; float a = pow(max(0.0,1.0-r),2.0); gl_FragColor = vec4(uColor, a*vA*uAlpha); }`;
const HALO_VS = `
uniform float uTime, uScale, uDay; attribute vec3 aColor; attribute float aSize, aDay; attribute vec4 aRand; varying vec3 vC; varying float vA;
void main(){
  float fl = 1.0 + aRand.y*0.5*sin(uTime*aRand.z + aRand.x*40.0) + aRand.y*0.5*sin(uTime*aRand.z*2.3 + aRand.x*17.0);
  vA = clamp(fl,0.0,1.7)*aRand.w*mix(1.0,uDay,aDay); vC = aColor;
  vec4 mv = modelViewMatrix*vec4(position,1.0);
  gl_Position = projectionMatrix*mv;
  gl_PointSize = clamp(aSize*(0.92+0.08*fl)*uScale/max(0.5,-mv.z), 1.0, 420.0);
}`;
const HALO_FS = `varying vec3 vC; varying float vA; void main(){ float r = length(gl_PointCoord-0.5)*2.0; float a = pow(max(0.0,1.0-r),2.0); gl_FragColor = vec4(vC, a*vA); }`;
const RAY_VS = `varying vec3 vN, vV; varying vec3 vP; void main(){ vP = position; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`;
const RAY_FS = `
uniform float uTime, uIntensity, uH; uniform vec3 uColor; varying vec3 vN, vV; varying vec3 vP;
void main(){
  float facing = pow(abs(dot(normalize(vN),normalize(vV))), 1.6);
  float h = clamp(vP.y/uH + 0.5, 0.0, 1.0);
  float ang = atan(vP.z, vP.x);
  float streak = 0.72 + 0.28*sin(ang*9.0 + uTime*0.25 + h*3.0)*sin(ang*4.0 - uTime*0.17);
  float a = facing*streak*mix(0.25,1.0,h)*smoothstep(0.0,0.12,h)*uIntensity;
  gl_FragColor = vec4(uColor, a);
}`;

type ShaderUniforms = Record<string, THREE.IUniform>;
function driftMaterial(u: { color: number; alpha: number; size: number; vel: [number, number, number]; loop: number; speed: number; sway: number; pow?: number; fadeEnd?: number; blink?: number }): THREE.ShaderMaterial {
  const uniforms: ShaderUniforms = {
    uTime: { value: 0 }, uSpeed: { value: u.speed }, uLoop: { value: u.loop }, uSize: { value: u.size }, uPow: { value: u.pow ?? 1 }, uSway: { value: u.sway }, uFadeEnd: { value: u.fadeEnd ?? 0.7 }, uBlink: { value: u.blink ?? 0 },
    uScale: { value: 900 }, uVel: { value: new THREE.Vector3(...u.vel) }, uColor: { value: new THREE.Color(u.color) }, uAlpha: { value: u.alpha },
  };
  return new THREE.ShaderMaterial({ uniforms, vertexShader: DRIFT_VS, fragmentShader: DRIFT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
}
function driftPoints(mat: THREE.ShaderMaterial, bases: [number, number, number][], seed: number): THREE.Points {
  const pos = new Float32Array(bases.length * 3), rand = new Float32Array(bases.length * 4);
  bases.forEach((b, i) => { pos.set(b, i * 3); rand.set([hash(i, 1, seed), 0.6 + 0.8 * hash(i, 2, seed), hash(i, 3, seed), 0.5 + hash(i, 4, seed)], i * 4); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aRand', new THREE.BufferAttribute(rand, 4));
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.userData.skipAutoShadow = true; return p;
}

// ───────── The dressing ─────────

export class ArenaDressing {
  readonly group = new THREE.Group();
  readonly plan: ArenaPlan;
  /** Flame positions for the layer's pooled lantern lights (the nearest two light themselves). */
  readonly lights: THREE.Vector3[] = [];
  private textures: THREE.Texture[] = [];
  private drift: THREE.ShaderMaterial[] = [];
  private halo: THREE.ShaderMaterial | null = null;
  private ray: THREE.ShaderMaterial | null = null;
  private runeMat: THREE.MeshBasicMaterial | null = null;
  private runeTex: THREE.Texture | null = null;
  private crackMat: THREE.MeshBasicMaterial | null = null;
  private crystalMat: THREE.MeshBasicMaterial | null = null;
  private flames: { mesh: THREE.InstancedMesh; base: THREE.Matrix4[] } | null = null;
  private moats: THREE.Mesh | null = null;
  private ripples: { m: THREE.Mesh; phase: number }[] = [];
  private mist: { s: THREE.Sprite; a0: number; rad: number; w: number }[] = [];
  private disposed = false;
  private tmp = new THREE.Matrix4();
  private eyeMats: THREE.MeshBasicMaterial[] = [];
  private haloPoints: { pos: number[]; col: number[]; size: number[]; rand: number[]; day: number[] } = { pos: [], col: [], size: [], rand: [], day: [] };

  constructor(readonly cave: CaveDef, readonly quality: Quality, private glowTex: THREE.Texture | null = null) {
    const plan = planArena(cave, quality);
    if (!plan) throw new Error(`cave ${cave.id} has no arena`);
    this.plan = plan; this.group.name = 'cave-arena';
    this.buildDais(); this.buildPillars(); this.buildGateAndThrone(); this.buildBraziers();
    if (plan.caps.statues) this.buildStatues();
    if (plan.caps.crystals) this.buildCrystals();
    if (plan.caps.hoard) this.buildHoard();
    if (plan.caps.ray) this.buildRay();
    if (plan.caps.drips) this.buildDrips();
    this.buildAir();
    this.finishHalos();
  }

  private mark<T extends THREE.Object3D>(o: T): T { o.frustumCulled = false; o.userData.skipAutoShadow = true; this.group.add(o); return o; }
  private stone(): THREE.MeshStandardMaterial { return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }); }
  private inst(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[]): THREE.InstancedMesh | null {
    if (!mats.length) { geo.dispose(); mat.dispose(); return null; }
    const m = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((x, i) => { m.setMatrixAt(i, x); if (colors) m.setColorAt(i, colors[i]!); });
    m.instanceMatrix.needsUpdate = true; return this.mark(m);
  }
  private addHalo(x: number, y: number, z: number, color: number, size: number, alpha: number, flicker: number, speed = 9, day = 0, seed = 0): void {
    const h = this.haloPoints, c = new THREE.Color(color), n = h.size.length;
    h.pos.push(x, y, z); h.col.push(c.r, c.g, c.b); h.size.push(size); h.day.push(day);
    h.rand.push(hash(n, 7, this.cave.seed + seed), flicker, speed * (0.8 + 0.5 * hash(n, 8, this.cave.seed)), alpha);
  }
  private finishHalos(): void {
    const h = this.haloPoints; if (!h.size.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(h.pos, 3)); g.setAttribute('aColor', new THREE.Float32BufferAttribute(h.col, 3)); g.setAttribute('aSize', new THREE.Float32BufferAttribute(h.size, 1));
    g.setAttribute('aRand', new THREE.Float32BufferAttribute(h.rand, 4)); g.setAttribute('aDay', new THREE.Float32BufferAttribute(h.day, 1));
    this.halo = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uScale: { value: 900 }, uDay: { value: 1 } }, vertexShader: HALO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.mark(new THREE.Points(g, this.halo));
  }
  private floor(x: number, z: number): number { return caveFloorY(this.cave, x, z); }

  /** Plinth, rune decal, cracks and the glowing moat: visual only, following the floor so the way to the centre is untouched. */
  private buildDais(): void {
    const c = this.cave, p = this.plan, hi = p.caps.runes;
    const stoneCol = new THREE.Color(), dark = new THREE.Color('#5a554b');
    const dais = polarMesh(c, radiiFor(7.9, 0.5), 72, r => daisHeight(r) - 0.38 * sm(7.6, 7.9, r), 8, (rad, an) => {
      const edge = DAIS.some(([R]) => Math.abs(rad - (R - 0.15)) < 0.2);
      stoneCol.set('#9b9484').multiplyScalar(0.88 + 0.2 * hash(Math.floor(rad * 2), Math.floor(an * 9), c.seed)); if (edge) stoneCol.lerp(dark, 0.6); return stoneCol.clone();
    });
    this.mark(new THREE.Mesh(dais, this.stone()));
    if (p.caps.cracks) {
      const tex = makeCrackTexture(c.seed, hi && this.quality === 'high' ? 1024 : 512);
      if (tex) {
        this.textures.push(tex);
        this.crackMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const m = this.mark(new THREE.Mesh(polarMesh(c, radiiFor(p.r - 0.5, 0.9), 112, r => daisHeight(r) + 0.02, 33), this.crackMat)); m.renderOrder = 1;
      }
    }
    if (p.caps.runes) {
      const tex = makeRuneTexture(c.seed, this.quality === 'high' ? 1024 : 512);
      if (tex) {
        this.textures.push(tex); this.runeTex = tex; tex.center.set(0.5, 0.5);
        this.runeMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, opacity: 0.8 });
        const m = this.mark(new THREE.Mesh(polarMesh(c, radiiFor(26, 0.7), 96, r => daisHeight(r) + 0.05, 26), this.runeMat)); m.renderOrder = 2;
      }
    }
  }

  private buildPillars(): void {
    const p = this.plan, c = this.cave, m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), mat = this.stone(), sd = c.seed;
    const cols: THREE.Matrix4[] = [], brk: THREE.Matrix4[] = [];
    for (const s of p.pillars) {
      q.setFromAxisAngle(up, s.yaw); const fy = this.floor(s.x, s.z);
      (s.kind === 'column' ? cols : brk).push(m.clone().compose(new THREE.Vector3(s.x, fy - 0.3, s.z), q, new THREE.Vector3(s.w, s.h, s.w)));
    }
    for (const s of p.fallen) {
      const dir = new THREE.Vector3(Math.cos(s.yaw), 0.08, Math.sin(s.yaw)).normalize();
      q.setFromUnitVectors(up, dir); const fy = this.floor(s.x, s.z), c0 = new THREE.Vector3(s.x, fy + s.w * 0.4, s.z).addScaledVector(dir, -s.h / 2);
      brk.push(m.clone().compose(c0, q, new THREE.Vector3(s.w * 1.2, s.h, s.w * 1.2)));
    }
    this.inst(columnGeometry(sd % 53 + 5), mat, cols);
    this.inst(brokenPillarGeometry(sd % 71), mat, brk);
    // Colossal stalactites overhead and giant stalagmites on the rim.
    const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI), yq = new THREE.Quaternion();
    const tites: THREE.Matrix4[][] = [[], []], mites: THREE.Matrix4[][] = [[], []];
    p.tites.forEach((t, i) => tites[i % 2]!.push(m.clone().compose(new THREE.Vector3(t.x, caveRoofY(c, t.x, t.z) + 0.3, t.z), q.copy(flip).premultiply(yq.setFromAxisAngle(up, t.yaw)), new THREE.Vector3(t.w, t.h, t.w))));
    p.mites.forEach((t, i) => mites[i % 2]!.push(m.clone().compose(new THREE.Vector3(t.x, this.floor(t.x, t.z) - 0.2, t.z), yq.setFromAxisAngle(up, t.yaw), new THREE.Vector3(t.w, t.h, t.w))));
    for (let v = 0; v < 2; v++) { this.inst(speleothemGeometry(sd % 41 + v * 19 + 7, false), mat, tites[v]!); this.inst(speleothemGeometry(sd % 37 + v * 23 + 11, true), mat, mites[v]!); }
  }

  private buildGateAndThrone(): void {
    const p = this.plan, g = p.gate, t = p.throne, c = this.cave, mat = this.stone();
    const gm = this.mark(new THREE.Mesh(gateGeometry(g.half, g.height, c.seed % 31), mat)); gm.position.set(g.x, this.floor(g.x, g.z) - 0.3, g.z); gm.rotation.y = g.yaw;
    const tm = this.mark(new THREE.Mesh(throneGeometry(c.seed % 29), mat)); const ty = this.floor(t.x, t.z) - 0.3; tm.position.set(t.x, ty, t.z); tm.rotation.y = t.yaw; tm.scale.setScalar(t.scale);
    // Eyes of the backdrop: burning, with halos. The throne wall is set back, so the eyes are in its local frame.
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff5a22 }); this.eyeMats.push(eyeMat);
    const em = this.mark(new THREE.Mesh(throneEyes(), eyeMat)); em.position.copy(tm.position); em.rotation.y = t.yaw; em.scale.setScalar(t.scale);
    const f = Math.sin(t.yaw), co = Math.cos(t.yaw), at = (lx: number, ly: number, lz: number): [number, number, number] => [t.x + (co * lx + f * lz) * t.scale, ty + ly * t.scale, t.z + (-f * lx + co * lz) * t.scale];
    for (const sx of [-3.7, 3.7]) { const [x, y, z] = at(sx, 13.4, 3.3); this.addHalo(x, y, z, 0xff5a22, 8, 0.9, 0.18, 3.5); }
    // Runes burning on the gate lintel.
    for (const sx of [-1, 0, 1]) { const x = g.x + Math.cos(g.yaw) * sx * g.half * 0.5 + Math.sin(g.yaw) * 2.1, z = g.z - Math.sin(g.yaw) * sx * g.half * 0.5 + Math.cos(g.yaw) * 2.1; this.addHalo(x, this.floor(g.x, g.z) + g.height + 1.8, z, 0x6fe8ff, 3.2, 0.55, 0.2, 2.5); }
  }

  private buildBraziers(): void {
    const p = this.plan, mats: THREE.Matrix4[] = [], flames: THREE.Matrix4[] = [], coals: THREE.Matrix4[] = [], q = new THREE.Quaternion(), embers: [number, number, number][] = [];
    for (const b of p.braziers) {
      const fy = this.floor(b.x, b.z), s = b.s;
      mats.push(new THREE.Matrix4().compose(new THREE.Vector3(b.x, fy - 0.1, b.z), q.identity(), new THREE.Vector3(s, s, s)));
      coals.push(new THREE.Matrix4().compose(new THREE.Vector3(b.x, fy + 3.62 * s, b.z), q.identity(), new THREE.Vector3(0.88 * s, 1, 0.88 * s)));
      const fp = new THREE.Vector3(b.x, fy + 4.5 * s, b.z);
      flames.push(new THREE.Matrix4().compose(fp, q.identity(), new THREE.Vector3(s, s, s)));
      this.lights.push(fp.clone().add(new THREE.Vector3(0, 0.3, 0))); embers.push([b.x, fy + 4.2 * s, b.z]);
      this.addHalo(b.x, fy + 4.6 * s, b.z, 0xff9a3c, 8.5 * s, 0.75, 0.35, 11);
    }
    this.inst(brazierGeometry(), this.stone(), mats);
    this.inst(new THREE.CylinderGeometry(1, 1, 0.08, 10), new THREE.MeshBasicMaterial({ color: 0xff7a28 }), coals);
    const fm = this.inst(new THREE.ConeGeometry(0.62, 1.9, 8, 1, true), new THREE.MeshBasicMaterial({ color: 0xffa24a, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }), flames);
    if (fm) this.flames = { mesh: fm, base: flames };
    const nE = this.plan.caps.embers; if (nE) {
      const bases: [number, number, number][] = [];
      for (let i = 0; i < nE; i++) { const b = embers[i % embers.length]!; bases.push([b[0] + (hash(i, 5, this.cave.seed) - 0.5) * 1.2, b[1], b[2] + (hash(i, 6, this.cave.seed) - 0.5) * 1.2]); }
      const mat = driftMaterial({ color: 0xff8a30, alpha: 1, size: 0.07, vel: [0, 1, 0], loop: 9, speed: 0.18, sway: 0.8, fadeEnd: 0.55 }); this.drift.push(mat);
      this.mark(driftPoints(mat, bases, this.cave.seed + 3));
    }
  }

  private buildStatues(): void {
    const p = this.plan, c = this.cave, m: THREE.Matrix4[] = [], q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const s of p.statues) m.push(new THREE.Matrix4().compose(new THREE.Vector3(s.x, this.floor(s.x, s.z) - 0.4, s.z), q.setFromAxisAngle(up, s.yaw), new THREE.Vector3(s.s, s.s, s.s)));
    this.inst(statueGeometry(c.seed % 23), this.stone(), m);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x66f0e0 }); this.eyeMats.push(eyeMat);
    this.inst(statueEyes(), eyeMat, m);
    for (const s of p.statues) this.addHalo(s.x + Math.sin(s.yaw) * 0.8 * s.s, this.floor(s.x, s.z) + 6.6 * s.s, s.z + Math.cos(s.yaw) * 0.8 * s.s, 0x66f0e0, 3.4, 0.6, 0.15, 3);
  }

  private buildCrystals(): void {
    const p = this.plan, list: THREE.Matrix4[] = [], cols: THREE.Color[] = [], q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3();
    const palette = [new THREE.Color('#38e8c8'), new THREE.Color('#3ab8ff'), new THREE.Color('#5cffa0')];
    for (const cl of p.clusters) {
      for (const k of cl.crystals) {
        d.set(k.dx, k.dy, k.dz); q.setFromUnitVectors(up, d);
        list.push(new THREE.Matrix4().compose(new THREE.Vector3(k.x, k.y, k.z), q.clone(), new THREE.Vector3(k.s * 0.55, k.s * 1.3, k.s * 0.55)));
        cols.push(palette[Math.floor(k.hue * 2.99)]!.clone().multiplyScalar(0.8 + 0.4 * hash(list.length, 3, this.cave.seed)));
      }
      this.addHalo(cl.x, cl.y, cl.z, palette[Math.floor(cl.hue * 2.99)]!.getHex(), 5.5, 0.55, 0.3, 2.2);
    }
    this.crystalMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.inst(crystalGeometry(), this.crystalMat, list, cols);
  }

  private buildHoard(): void {
    const p = this.plan, c = this.cave, sd = c.seed, q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), m4 = new THREE.Matrix4();
    // Gold: heaped mounds with a faint warm emissive, glints sparkling.
    const mounds: THREE.Matrix4[] = [];
    for (const g of p.gold) {
      mounds.push(m4.clone().compose(new THREE.Vector3(g.x, this.floor(g.x, g.z) - 0.05, g.z), q.setFromAxisAngle(up, hash(Math.floor(g.x), Math.floor(g.z), sd) * TAU), new THREE.Vector3(g.s * 1.4, g.s, g.s * 1.2)));
      if (g.s > 1.4 || hash(Math.floor(g.x * 3), Math.floor(g.z * 3), sd) < 0.35) this.addHalo(g.x, this.floor(g.x, g.z) + g.s * 0.7, g.z, 0xffd36a, 2.0 + g.s, 0.6, 0.9, 6.5);
    }
    this.inst(moundGeometry(sd % 19), new THREE.MeshStandardMaterial({ color: GOLD, metalness: 0.85, roughness: 0.34, emissive: 0x3a2606, emissiveIntensity: 0.8 }), mounds);
    const lists: Record<'bone' | 'skull' | 'blade', THREE.Matrix4[]> = { bone: [], skull: [], blade: [] };
    for (const b of p.bones) {
      const fy = this.floor(b.x, b.z); q.setFromEuler(new THREE.Euler(b.kind === 'blade' ? 1.45 : 0, b.yaw, b.kind === 'bone' ? 0.1 : 0));
      lists[b.kind].push(m4.clone().compose(new THREE.Vector3(b.x, fy + (b.kind === 'blade' ? 0.06 : 0.05), b.z), q.clone(), new THREE.Vector3(1.4, 1.4, 1.4)));
    }
    const bm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    this.inst(boneGeometry(), bm, lists.bone); this.inst(skullGeometry(), bm.clone(), lists.skull); this.inst(bladeGeometry(), bm.clone(), lists.blade);
    // The ship: ribs standing in the floor along an arc, planks and a snapped mast lying about.
    const ribs: THREE.Matrix4[] = [];
    for (const r of p.ribs) ribs.push(m4.clone().compose(new THREE.Vector3(r.x, this.floor(r.x, r.z), r.z), q.setFromAxisAngle(up, -r.yaw + Math.PI / 2), new THREE.Vector3(r.s, r.s * 1.1, r.s)));
    this.inst(ribGeometry(), bm.clone(), ribs);
    const planks: THREE.Matrix4[] = [];
    for (const pl of p.planks) planks.push(m4.clone().compose(new THREE.Vector3(pl.x, this.floor(pl.x, pl.z) + 0.25, pl.z), q.setFromEuler(new THREE.Euler((hash(Math.floor(pl.x), 3, sd) - 0.5) * 0.4, pl.yaw, (hash(Math.floor(pl.z), 4, sd) - 0.5) * 0.3)).clone(), new THREE.Vector3(pl.len, 1, 1)));
    const plankGeo = composeParts([{ g: box(1, 0.16, 0.42), c: '#5b4429' }], 8);
    this.inst(plankGeo, bm.clone(), planks);
  }

  private buildRay(): void {
    const p = this.plan, c = this.cave, fy = this.floor(p.cx, p.cz), ry = caveRoofY(c, p.cx, p.cz) - 0.5, H = ry - fy;
    const geo = new THREE.CylinderGeometry(3.4, 7.8, H, 36, 1, true);
    this.ray = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uIntensity: { value: 0.4 }, uColor: { value: new THREE.Color(0xbfdcff) }, uH: { value: H } }, vertexShader: RAY_VS, fragmentShader: RAY_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const m = this.mark(new THREE.Mesh(geo, this.ray)); m.position.set(p.cx, fy + H / 2, p.cz); m.renderOrder = 3;
    this.addHalo(p.cx, ry - 0.8, p.cz, 0xd8ecff, 11, 0.85, 0.05, 1.2, 1);
    this.addHalo(p.cx, fy + 0.9, p.cz, 0xbcd8ff, 15, 0.38, 0.04, 1.2, 1);
  }

  private buildDrips(): void {
    const p = this.plan, sd = this.cave.seed;
    const mat = driftMaterial({ color: 0xa6d8ff, alpha: 0.95, size: 0.1, vel: [0, 1, 0], loop: 1, speed: 0.4, sway: 0, pow: 2, fadeEnd: 0.995 }); this.drift.push(mat);
    const geo = new THREE.BufferGeometry(), pos: number[] = [], rand: number[] = [];
    p.drips.forEach((d, i) => { pos.push(d.x, d.y, d.z); rand.push(hash(i, 91, sd), 1, 0, 1); });
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('aRand', new THREE.Float32BufferAttribute(rand, 4));
    // Each drop falls from its own tip to the floor: the fall height is a per-drop attribute.
    geo.setAttribute('aFall', new THREE.Float32BufferAttribute(p.drips.map(d => d.floorY - d.y), 1));
    mat.vertexShader = mat.vertexShader.replace('attribute vec4 aRand;', 'attribute vec4 aRand; attribute float aFall;').replace('uVel*pow(f,uPow)*uLoop', 'uVel*pow(f,uPow)*aFall');
    mat.needsUpdate = true;
    const pts = new THREE.Points(geo, mat); this.mark(pts);
    const pud = new THREE.MeshPhongMaterial({ color: 0x1c2a33, transparent: true, opacity: 0.7, shininess: 120, specular: 0x8fb7d0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xcfe9ff, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const discs: THREE.Matrix4[] = [], q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    p.drips.forEach((d, i) => {
      const s = 1.2 + 0.9 * hash(i, 92, sd);
      discs.push(new THREE.Matrix4().compose(new THREE.Vector3(d.x, d.floorY + 0.04, d.z), q, new THREE.Vector3(s, s, 1)));
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 24), i === 0 ? ringMat : ringMat.clone());
      ring.rotation.x = -Math.PI / 2; ring.position.set(d.x, d.floorY + 0.06, d.z); this.mark(ring); this.ripples.push({ m: ring, phase: hash(i, 91, sd) });
    });
    this.inst(new THREE.CircleGeometry(1, 20), pud, discs);
  }

  /** Dust motes in the shaft, spores and fireflies near the walls, low mist. */
  private buildAir(): void {
    const p = this.plan, c = this.cave, sd = c.seed, fy = this.floor(p.cx, p.cz), ry = caveRoofY(c, p.cx, p.cz);
    if (p.caps.motes) {
      const bases: [number, number, number][] = [];
      for (let i = 0; i < p.caps.motes; i++) { const a = hash(i, 201, sd) * TAU, r = Math.sqrt(hash(i, 202, sd)) * 7, h = hash(i, 203, sd); bases.push([p.cx + Math.cos(a) * r * (0.45 + 0.55 * (1 - h)), fy + 0.5 + h * (ry - fy - 2), p.cz + Math.sin(a) * r * (0.45 + 0.55 * (1 - h))]); }
      const mat = driftMaterial({ color: 0xdcecff, alpha: 0.7, size: 0.05, vel: [0, 0.3, 0], loop: 2, speed: 0.05, sway: 0.7, fadeEnd: 0.8 }); this.drift.push(mat); this.mark(driftPoints(mat, bases, sd + 5));
    }
    const wallSpots = (n: number, salt: number, lo: number, hi: number, hmax: number): [number, number, number][] => {
      const out: [number, number, number][] = [];
      for (let i = 0; i < n; i++) { const a = hash(i, salt, sd) * TAU, r = p.r * (lo + (hi - lo) * hash(i, salt + 1, sd)); out.push([p.cx + Math.cos(a) * r, fy + 0.6 + hash(i, salt + 2, sd) * hmax, p.cz + Math.sin(a) * r]); }
      return out;
    };
    if (p.caps.spores) { const mat = driftMaterial({ color: 0x5affc0, alpha: 0.65, size: 0.07, vel: [0, 0.6, 0.2], loop: 5, speed: 0.04, sway: 1.5, fadeEnd: 0.8, blink: 0.6 }); this.drift.push(mat); this.mark(driftPoints(mat, wallSpots(p.caps.spores, 211, 0.35, 0.95, 7), sd + 7)); }
    if (p.caps.flies) { const mat = driftMaterial({ color: 0xc8ff7a, alpha: 0.95, size: 0.09, vel: [0, 0.2, 0], loop: 2, speed: 0.03, sway: 2.4, fadeEnd: 0.95, blink: 1 }); this.drift.push(mat); this.mark(driftPoints(mat, wallSpots(p.caps.flies, 221, 0.25, 0.9, 3), sd + 9)); }
    for (let i = 0; i < p.caps.mist; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0x7f98a6, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending }));
      const rad = p.r * (0.2 + 0.7 * hash(i, 231, sd)), a0 = hash(i, 232, sd) * TAU; s.scale.set(16, 5, 1); s.position.set(p.cx + Math.cos(a0) * rad, fy + 1.2, p.cz + Math.sin(a0) * rad);
      this.mark(s); this.mist.push({ s, a0, rad, w: (hash(i, 233, sd) - 0.5) * 0.03 });
    }
  }

  // ───────── Per frame ─────────

  /** Hide when the player is far, animate when near. `daylight` 0..1 brightens the shaft. */
  update(t: number, dt: number, own: { x: number; z: number } | null, camera?: THREE.PerspectiveCamera, daylight = readDaylight()): boolean {
    if (this.disposed) return false;
    const near = !!own && Math.hypot(own.x - this.plan.cx, own.z - this.plan.cz) < ARENA_CULL_DIST;
    this.group.visible = near;
    if (!near) return false;
    const scale = camera && typeof window !== 'undefined' ? window.innerHeight * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) : 900;
    for (const m of this.drift) { m.uniforms.uTime!.value = t; m.uniforms.uScale!.value = scale; }
    if (this.halo) { this.halo.uniforms.uTime!.value = t; this.halo.uniforms.uScale!.value = scale; this.halo.uniforms.uDay!.value = 0.22 + 0.78 * daylight; }
    if (this.ray) { this.ray.uniforms.uTime!.value = t; this.ray.uniforms.uIntensity!.value = 0.12 + 0.3 * daylight; }
    if (this.runeMat) { this.runeMat.opacity = 0.62 + 0.2 * Math.sin(t * 1.3) + 0.08 * Math.sin(t * 3.1); if (this.runeTex) this.runeTex.rotation = t * 0.015; }
    if (this.crackMat) { const k = 0.9 + 0.1 * Math.sin(t * 1.9); this.crackMat.color.setRGB(k, k, k); }
    if (this.crystalMat) { const k = 0.85 + 0.2 * Math.sin(t * 1.7); this.crystalMat.color.setRGB(k, k, k); }
    for (const e of this.eyeMats) { const k = 0.85 + 0.15 * Math.sin(t * 2.1 + 1); e.color.setScalar(1).multiplyScalar(k); }
    if (this.flames) {
      const { mesh, base } = this.flames, v = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pp = new THREE.Vector3();
      base.forEach((b, i) => {
        b.decompose(pp, q, v); const fl = 1 + Math.sin(t * 11 + i * 3) * 0.12 + Math.sin(t * 23 + i) * 0.08;
        s.set(v.x * (0.95 + 0.1 * Math.sin(t * 9 + i)), v.y * fl, v.z * (0.95 + 0.1 * Math.cos(t * 8 + i)));
        mesh.setMatrixAt(i, this.tmp.compose(pp, q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t * 2 + i), s));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const r of this.ripples) { const age = (t * 0.4 + r.phase) % 1, sc = 0.2 + age * 2.2; r.m.scale.set(sc, sc, 1); (r.m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.55 * (1 - age) * (age < 0.04 ? 0 : 1)); }
    for (const m of this.mist) { const a = m.a0 + t * m.w; m.s.position.x = this.plan.cx + Math.cos(a) * m.rad; m.s.position.z = this.plan.cz + Math.sin(a) * m.rad; }
    void dt;
    return true;
  }

  /** Tint and extend the cave fog toward the back of the arena. */
  applyFog(fog: THREE.Fog, own: { x: number; z: number }): void {
    const k = arenaFogMix(this.cave, own.x, own.z); if (k <= 0) return;
    fog.color.lerp(new THREE.Color(0x0a1618), k * 0.85); fog.near = THREE.MathUtils.lerp(fog.near, 12, k); fog.far = THREE.MathUtils.lerp(fog.far, 88, k);
  }

  /** Number of draw calls the dressing costs (meshes, instanced meshes and points). */
  drawCalls(): number { let n = 0; this.group.traverse(o => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) n++; }); return n; }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    const mats = new Set<THREE.Material>();
    this.group.traverse(o => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; g?.dispose();
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (m) (Array.isArray(m) ? m : [m]).forEach(x => mats.add(x));
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    });
    mats.forEach(m => m.dispose()); this.textures.forEach(t => t.dispose()); this.textures = [];
    this.group.removeFromParent(); this.group.clear(); this.lights.length = 0; this.ripples = []; this.mist = []; this.drift = [];
  }
}
