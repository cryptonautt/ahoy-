// The Hollow Altar's chamber (cave 'rumour_rock.altar_cave', `cave.arena.style === 'altar'`): the boss arena under the summit of Whisper Steps,
// dressed as a ruined, desolate temple. Everything here is visual (nothing changes `caveDepth`); the solids (the ring of columns, the gate jambs
// and braziers) are the shared canon (cave-features.ts arenaCanon), exactly the ones the server collides with, and the centre disc
// (ARENA_CLEAR_FRAC) holds nothing solid: the broken altar at its middle is low and has no collider, the Empress hovers above it.
//
//  * `altarAnchors(cave)`   { centre, altar, gate, hover } world positions (y = floor; `hover` is ALTAR_HOVER_ABOVE m over the altar's top) for the fight.
//  * `planAltar(cave, q)`   pure, deterministic (seeded by cave.seed): where everything goes, capped per quality tier.
//  * `AltarDressing`        builds the meshes (instanced, merged) and animates them while the player is within reach (same surface as ArenaDressing).
//
// The stone comes from the doric-pillar kit (altar-set.ts): 8 columns on a 27 m ring, some standing (with the architrave ring still resting on
// them), some leaning, some snapped to stumps with their tops lying on the floor, drums and rubble; the broken altar (a wide slab on a stepped
// dais, split in two, one half fallen) with the empty bowl, candle stubs, bones and rusted offerings; cracked floor with a cold glow along the
// fissures and dead runes; cobwebs and roots hanging, a few braziers still burning a cold ghost-fire, dust and slow pale wisps.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ALTAR_RING_KINDS, ALTAR_RING_R, arenaCanon, arenaGate, caveDepth, caveFloorY, caveRoofY, hash, type CaveDef, type CaveFns } from '@ahoy/shared';
import { altarPiece, ALTAR_PILLAR_H, type AltarPieceName } from './altar-set';
import { vineGeometry } from './cave-geometry';
import { ARENA_CLEAR_FRAC, ARENA_CULL_DIST, arenaFogMix, readDaylight, type V3 } from './cave-arena';
import type { Quality } from '../state/store';

const TAU = Math.PI * 2;
const hasDom = (): boolean => typeof document !== 'undefined' && typeof document.createElement === 'function';

/** The Empress floats this far (m) above the altar's top. */
export const ALTAR_HOVER_ABOVE = 3;
/** The altar (plinth, slab, bowl) is this much bigger than the kit-sized pieces; it stands on the dais' top step (0.36 m): plinth 0.55 + slab 0.7, times this. */
export const ALTAR_SCALE = 1.4;
/** Height (m) of the altar's top above the floor at the centre. */
export const ALTAR_TOP = 0.36 + (0.55 + 0.7) * ALTAR_SCALE;
/** The stepped dais: radius and top height of each step (visual only: the floor you walk on is the cave's own). */
export const ALTAR_DAIS: [number, number][] = [[7.4, 0.12], [6.1, 0.24], [4.9, 0.36]];

export interface AltarAnchors { centre: V3; altar: V3; gate: V3; /** Where the Empress hovers: above the altar's top. */ hover: V3; altarTopY: number }

const fnsOf = (c: CaveDef): CaveFns => ({ depth: (x, z) => caveDepth(c, x, z), floorY: (x, z) => caveFloorY(c, x, z), roofY: (x, z) => caveRoofY(c, x, z) });

export const isAltarCave = (c: CaveDef): boolean => c.arena?.style === 'altar';

/** Anchors of The Hollow Altar's chamber, or null for any other cave. */
export function altarAnchors(cave: CaveDef): AltarAnchors | null {
  if (!isAltarCave(cave)) return null;
  const a = cave.arena!, g = arenaGate(cave, fnsOf(cave)), fy = caveFloorY(cave, a.x, a.z);
  return {
    centre: { x: a.x, y: fy, z: a.z },
    altar: { x: a.x, y: fy, z: a.z },
    gate: { x: g.x, y: caveFloorY(cave, g.x, g.z), z: g.z },
    hover: { x: a.x, y: fy + ALTAR_TOP + ALTAR_HOVER_ABOVE, z: a.z },
    altarTopY: fy + ALTAR_TOP,
  };
}

// ───────── Plan (pure) ─────────

export interface AltarCaps {
  rubble: number; candles: number; bones: number; offerings: number; webs: number; roots: number; motes: number; wisps: number; braziers: number;
  fullPillars: boolean; runes: boolean; cracks: boolean; ray: boolean; arcs: boolean;
}
/** What each quality tier may spend. low: columns (coarse), the altar, dais, floor cracks, a little rubble and the cold braziers only. */
export const ALTAR_CAPS: Record<Quality, AltarCaps> = {
  low: { rubble: 26, candles: 4, bones: 6, offerings: 3, webs: 0, roots: 0, motes: 0, wisps: 0, braziers: 4, fullPillars: false, runes: false, cracks: true, ray: false, arcs: true },
  medium: { rubble: 64, candles: 12, bones: 14, offerings: 8, webs: 5, roots: 10, motes: 80, wisps: 6, braziers: 8, fullPillars: true, runes: true, cracks: true, ray: true, arcs: true },
  high: { rubble: 120, candles: 20, bones: 26, offerings: 14, webs: 9, roots: 22, motes: 180, wisps: 12, braziers: 12, fullPillars: true, runes: true, cracks: true, ray: true, arcs: true },
};

export type RingVariant = 'full' | 'lean' | 'stump_a' | 'stump_b';
export interface RingSlot { k: number; x: number; z: number; ang: number; variant: RingVariant; yaw: number; leanAng: number; leanDir: number }
export interface ArcSpot { mid: number; kind: 'full' | 'half'; y: number }
export interface FallenPiece { piece: AltarPieceName; x: number; z: number; y: number; dirX: number; dirZ: number; roll: number; tilt: number; /** An architrave piece lying on the ring: the direction (rad) of its middle. */ arcMid?: number }
export interface AltarPlan {
  anchors: AltarAnchors; caps: AltarCaps; r: number; cx: number; cz: number; gateAng: number; yaw: number;
  gate: { x: number; z: number; yaw: number; half: number };
  ring: RingSlot[]; arcs: ArcSpot[]; fallen: FallenPiece[];
  drums: { x: number; z: number; yaw: number; tip: number; s: number }[];
  rubble: { x: number; z: number; s: number; yaw: number; tone: number }[];
  /** Candle stubs (floor spots; `onAltar` ones are in the altar's local frame). */
  candles: { x: number; z: number; h: number; lit: boolean; onAltar: boolean; y: number }[];
  bones: { x: number; z: number; yaw: number; kind: 'bone' | 'skull' | 'blade' | 'cup' | 'coin' }[];
  braziers: { x: number; z: number; s: number; lit: boolean; gate: boolean }[];
  webs: { x: number; y: number; z: number; yaw: number; w: number; h: number }[];
  roots: { x: number; y: number; z: number; len: number; s: number }[];
  motes: [number, number, number][];
  wisps: [number, number, number][];
  /** Level of the architrave ring's underside (m, world). */
  ringY: number;
}

const angDiff = (a: number, b: number): number => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return Math.abs(d); };
const VARIANT_BY_K: RingVariant[] = ['full', 'full', 'stump_b', 'lean', 'stump_a', 'full', 'full', 'stump_b'];

export function planAltar(cave: CaveDef, quality: Quality): AltarPlan | null {
  if (!isAltarCave(cave)) return null;
  const a = cave.arena!, sd = cave.seed, caps = ALTAR_CAPS[quality], anchors = altarAnchors(cave)!, fns = fnsOf(cave), g = arenaGate(cave, fns);
  const canon = arenaCanon(cave, fns), gateAng = g.ang, fy0 = anchors.centre.y;
  const at = (ang: number, rad: number): [number, number] => [a.x + Math.cos(ang) * rad, a.z + Math.sin(ang) * rad];
  const clearR = a.r * ARENA_CLEAR_FRAC, N = ALTAR_RING_KINDS.length;
  // The ring: the canon's columns (some may have been dropped by the planner), each with the look the kit gives it.
  const ring: RingSlot[] = [];
  for (const p of canon.pillars) {
    const ang = Math.atan2(p.z - a.z, p.x - a.x), k = (((Math.round(((ang - gateAng) / TAU) * N - 0.5) % N) + N) % N);
    const variant = VARIANT_BY_K[k]!;
    ring.push({ k, x: p.x, z: p.z, ang, variant, yaw: hash(k, 3, sd) * TAU, leanAng: 0.09 + 0.05 * hash(k, 4, sd), leanDir: ang + (hash(k, 5, sd) - 0.5) * 2.2 });
  }
  const slot = (k: number): RingSlot | undefined => ring.find(s => s.k === k);
  const baseY = (s: RingSlot): number => caveFloorY(cave, s.x, s.z);
  const ringY = (ring.length ? Math.min(...ring.map(baseY)) : fy0) + ALTAR_PILLAR_H - 0.12;
  // Architrave: a full arc where two columns still stand, a half arc hanging from a standing column whose neighbour fell.
  const arcs: ArcSpot[] = [];
  if (caps.arcs) for (let k = 0; k < N - 1; k++) {
    const s0 = slot(k), s1 = slot(k + 1), mid = gateAng + ((k + 1) / N) * TAU;
    const up0 = s0?.variant === 'full', up1 = s1?.variant === 'full';
    if (up0 && up1) arcs.push({ mid, kind: 'full', y: ringY });
    else if (up0) arcs.push({ mid: mid - TAU / N / 4 - 0.0, kind: 'half', y: ringY });
    else if (up1) arcs.push({ mid: mid + TAU / N / 4, kind: 'half', y: ringY });
  }
  // Fallen pieces: the tops of the snapped columns lie across the floor along the ring (never into the clear centre disc), a beam that came down.
  const fallen: FallenPiece[] = [];
  for (const s of ring) {
    if (s.variant === 'stump_b') {
      const tdir = s.ang + (hash(s.k, 6, sd) < 0.5 ? Math.PI / 2 : -Math.PI / 2);
      const [x, z] = at(s.ang, ALTAR_RING_R - 0.2);
      fallen.push({ piece: 'top_a', x: x + Math.cos(tdir) * 2.0, z: z + Math.sin(tdir) * 2.0, y: 0, dirX: Math.cos(tdir), dirZ: Math.sin(tdir), roll: hash(s.k, 7, sd) * TAU, tilt: 0.05 });
    }
  }
  if (caps.arcs) {
    // a broken beam lying on the floor between two ruined columns, and one leaning against the wall at the back
    const bk = ring.find(s => s.variant === 'stump_a');
    if (bk) { const mid = bk.ang + TAU / N / 2, [x, z] = at(mid, ALTAR_RING_R); fallen.push({ piece: 'arcH', x, z, y: 0, dirX: 0, dirZ: 1, roll: 1.3, tilt: 0, arcMid: mid }); }
  }
  const drums: AltarPlan['drums'] = [];
  for (const s of ring) {
    if (s.variant === 'full' || s.variant === 'lean') continue;
    const n = s.variant === 'stump_a' ? 3 : 2;
    for (let j = 0; j < n; j++) { const ang = hash(s.k, 20 + j, sd) * TAU, d = 2.4 + 2.6 * hash(s.k, 30 + j, sd); drums.push({ x: s.x + Math.cos(ang) * d, z: s.z + Math.sin(ang) * d, yaw: hash(s.k, 40 + j, sd) * TAU, tip: hash(s.k, 50 + j, sd) < 0.5 ? 0 : 1.2 + 0.4 * hash(s.k, 60 + j, sd), s: 0.7 + 0.35 * hash(s.k, 70 + j, sd) }); }
  }
  // Rubble: thick round the stumps and the walls, scattered across the floor, and only pebbles in the fight's disc.
  const rubble: AltarPlan['rubble'] = [];
  for (let k = 0, tries = 0; rubble.length < caps.rubble && tries < caps.rubble * 6; k++, tries++) {
    const near = ring.filter(s => s.variant !== 'full');
    let x: number, z: number, s: number;
    const roll = hash(k, 80, sd);
    if (roll < 0.45 && near.length) { const p = near[Math.floor(hash(k, 81, sd) * near.length)]!, ang = hash(k, 82, sd) * TAU, d = 1.8 + 5 * hash(k, 83, sd); x = p.x + Math.cos(ang) * d; z = p.z + Math.sin(ang) * d; s = 0.3 + 1.2 * Math.pow(hash(k, 84, sd), 1.6); }
    else if (roll < 0.8) { const ang = hash(k, 85, sd) * TAU, d = a.r * (0.62 + 0.34 * hash(k, 86, sd)); [x, z] = at(ang, d); s = 0.25 + 1.0 * Math.pow(hash(k, 87, sd), 1.8); }
    else { const ang = hash(k, 88, sd) * TAU, d = a.r * 0.62 * Math.sqrt(hash(k, 89, sd)); [x, z] = at(ang, d); s = 0.1 + 0.16 * hash(k, 90, sd); }
    if (caveDepth(cave, x, z).d < 0.6 || angDiff(Math.atan2(z - a.z, x - a.x), gateAng) < 0.3 && Math.hypot(x - a.x, z - a.z) > a.r * 0.7) continue;
    if (Math.hypot(x - a.x, z - a.z) < clearR && s > 0.28) continue;       // the fight's disc: nothing bigger than a pebble
    rubble.push({ x, z, s, yaw: hash(k, 91, sd) * TAU, tone: hash(k, 92, sd) });
  }
  // Candle stubs: on the altar, down the dais steps, in the dirt round it.
  const candles: AltarPlan['candles'] = [];
  for (let k = 0; k < caps.candles; k++) {
    if (k < 4) { const lx = (k - 1.5) * 1.15 + (hash(k, 100, sd) - 0.5) * 0.3; candles.push({ x: lx, z: (hash(k, 101, sd) - 0.5) * 1.2, h: 0.1 + 0.12 * hash(k, 102, sd), lit: k === 1, onAltar: true, y: ALTAR_TOP }); continue; }
    const ang = hash(k, 103, sd) * TAU, d = 5.4 + 3.4 * hash(k, 104, sd), [x, z] = at(ang, d);
    candles.push({ x, z, h: 0.08 + 0.2 * hash(k, 105, sd), lit: k % 5 === 0, onAltar: false, y: 0 });
  }
  // Bones, rusted blades, cups and a few dull coins: round the altar, thick on the gate side where the supplicants knelt.
  const bones: AltarPlan['bones'] = [];
  const KIND: AltarPlan['bones'][number]['kind'][] = ['bone', 'bone', 'skull', 'bone', 'blade', 'cup', 'coin', 'coin'];
  for (let k = 0; k < caps.bones + caps.offerings; k++) {
    const kneel = hash(k, 110, sd) < 0.6, ang = kneel ? gateAng + Math.PI + (hash(k, 111, sd) - 0.5) * 1.6 + Math.PI : hash(k, 111, sd) * TAU, d = 4.6 + 9 * hash(k, 112, sd);
    const [x, z] = at(ang, d);
    if (caveDepth(cave, x, z).d < 1) continue;
    bones.push({ x, z, yaw: hash(k, 113, sd) * TAU, kind: k < caps.bones ? KIND[Math.floor(hash(k, 114, sd) * 5)]! : KIND[5 + Math.floor(hash(k, 114, sd) * 3)]! });
  }
  // Braziers: the canon's two at the gate and two on the ring (solid), cold flames on some, then a few against the walls (not solid).
  const braziers: AltarPlan['braziers'] = [];
  for (const b of canon.gateBraziers) braziers.push({ x: b.x, z: b.z, s: 1.2, lit: true, gate: true });
  canon.ringBraziers.forEach((b, i) => braziers.push({ x: b.x, z: b.z, s: 1, lit: i === 0, gate: false }));
  for (let k = 0, tries = 0; braziers.length < caps.braziers && tries < 60; k++, tries++) {
    const ang = gateAng + hash(k, 120, sd) * TAU, [x, z] = at(ang, a.r * 0.9), d = caveDepth(cave, x, z).d;
    if (angDiff(ang, gateAng) < 0.4 || d < 1.2 || d > 3.4 || braziers.some(b => Math.hypot(b.x - x, b.z - z) < 4)) continue;
    braziers.push({ x, z, s: 0.95, lit: braziers.length % 3 === 1, gate: false });
  }
  // Cobwebs hung between the columns, roots from the roof.
  const webs: AltarPlan['webs'] = [];
  for (let k = 0; k < caps.webs; k++) {
    const s = ring.length ? ring[k % ring.length]! : null; if (!s) break;
    const w = 3.4 + 3 * hash(k, 130, sd), y = fy0 + 5.5 + 5 * hash(k, 131, sd), ang = s.ang + (hash(k, 132, sd) - 0.5) * 0.3, [x, z] = at(ang, ALTAR_RING_R + 1.2 + 2 * hash(k, 133, sd));
    webs.push({ x, y, z, yaw: Math.atan2(a.x - x, a.z - z) + (hash(k, 134, sd) - 0.5) * 0.8, w, h: w * (0.8 + 0.5 * hash(k, 135, sd)) });
  }
  const roots: AltarPlan['roots'] = [];
  for (let k = 0, tries = 0; roots.length < caps.roots && tries < 80; k++, tries++) {
    const ang = hash(k, 140, sd) * TAU, [x, z] = at(ang, a.r * (0.5 + 0.42 * hash(k, 141, sd)));
    if (caveDepth(cave, x, z).d < 1.5) continue;
    const ry = caveRoofY(cave, x, z), fy = caveFloorY(cave, x, z), len = Math.min(ry - fy - 5, 4 + 8 * hash(k, 142, sd));
    if (len < 2.5) continue;
    roots.push({ x, y: ry + 0.3, z, len, s: 0.9 + 1.4 * hash(k, 143, sd) });
  }
  // Motes and wisps float in the chamber, the wisps over the floor and low.
  const motes: [number, number, number][] = [], wisps: [number, number, number][] = [];
  for (let k = 0; k < caps.motes; k++) { const ang = hash(k, 150, sd) * TAU, d = a.r * 0.95 * Math.sqrt(hash(k, 151, sd)), [x, z] = at(ang, d); motes.push([x, caveFloorY(cave, x, z) + 0.5 + 8 * hash(k, 152, sd), z]); }
  for (let k = 0; k < caps.wisps; k++) { const ang = hash(k, 160, sd) * TAU, d = a.r * (0.2 + 0.6 * hash(k, 161, sd)), [x, z] = at(ang, d); wisps.push([x, caveFloorY(cave, x, z) + 1.4 + 4 * hash(k, 162, sd), z]); }
  return { anchors, caps, r: a.r, cx: a.x, cz: a.z, gateAng, yaw: g.yaw, gate: { x: g.x, z: g.z, yaw: g.yaw, half: g.half }, ring, arcs, fallen, drums, rubble, candles, bones, braziers, webs, roots, motes, wisps, ringY };
}

// ───────── Textures (canvas; null where there is no DOM) ─────────

function rng(seed: number): () => number { let s = (seed | 0) ^ 0x9e3779b9; return () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d); s = Math.imul(s ^ (s >>> 12), 0x297a2d39); s ^= s >>> 15; return (s >>> 0) / 4294967296; }; }
function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, S: number) => void): THREE.CanvasTexture | null {
  if (!hasDom()) return null;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); if (!g) return null;
  draw(g, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

/** Dead runes round the dais (`R` m is the half-width): rings and glyph bands, eaten away by gaps and cracks. */
export function makeAltarRuneTexture(seed: number, size = 512, R = 11): THREE.CanvasTexture | null {
  return canvasTexture(size, (g, S) => {
    const rnd = rng(seed + 41), k = S / 2 / R;
    g.translate(S / 2, S / 2); g.lineCap = 'round'; g.lineJoin = 'round';
    g.shadowColor = 'rgba(110,230,210,0.9)'; g.shadowBlur = S * 0.01; g.strokeStyle = 'rgba(170,245,228,0.95)';
    const ring = (rm: number, w: number, a = 1): void => { g.globalAlpha = a; g.lineWidth = w * k; g.beginPath(); g.arc(0, 0, rm * k, 0, TAU); g.stroke(); };
    ring(7.9, 0.1); ring(8.2, 0.04, 0.8); ring(9.9, 0.08); ring(10.2, 0.04, 0.7);
    const n = 40;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU; g.save(); g.rotate(a); g.globalAlpha = 0.9; g.lineWidth = 0.07 * k;
      const m = 9.05, h = 0.55, kind = Math.floor(rnd() * 5); g.beginPath();
      if (kind === 0) { g.moveTo(m * k, -h * k); g.lineTo(m * k, h * k); g.moveTo((m - h * 0.6) * k, 0); g.lineTo((m + h * 0.6) * k, 0); }
      else if (kind === 1) { g.moveTo((m - h) * k, -h * 0.7 * k); g.lineTo((m + h) * k, 0); g.lineTo((m - h) * k, h * 0.7 * k); }
      else if (kind === 2) { g.arc(m * k, 0, h * 0.55 * k, 0, TAU); g.moveTo((m + h * 0.55) * k, 0); g.lineTo((m + h) * k, 0); }
      else if (kind === 3) { g.moveTo((m - h) * k, -h * 0.6 * k); g.lineTo((m + h) * k, -h * 0.6 * k); g.moveTo(m * k, -h * 0.6 * k); g.lineTo(m * k, h * k); }
      else { g.moveTo((m - h) * k, h * 0.7 * k); g.lineTo(m * k, -h * 0.8 * k); g.lineTo((m + h) * k, h * 0.7 * k); }
      g.stroke(); g.restore();
    }
    // Eight spokes toward the dais, each broken.
    g.globalAlpha = 0.6; g.lineWidth = 0.05 * k;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.2; g.beginPath(); g.moveTo(Math.cos(a) * 7.6 * k, Math.sin(a) * 7.6 * k); g.lineTo(Math.cos(a) * 7.9 * k, Math.sin(a) * 7.9 * k); g.stroke(); }
    // Dead: erase bites out of everything, as lines and blots.
    g.shadowBlur = 0; g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 1; g.strokeStyle = '#000'; g.fillStyle = '#000';
    for (let i = 0; i < 34; i++) { const a = rnd() * TAU, d = (7.4 + rnd() * 3) * k; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d, (0.15 + rnd() * 0.5) * k, 0, TAU); g.fill(); }
    for (let i = 0; i < 12; i++) { const a = rnd() * TAU; g.lineWidth = (0.12 + rnd() * 0.16) * k; g.beginPath(); g.moveTo(Math.cos(a) * 7.3 * k, Math.sin(a) * 7.3 * k); g.lineTo(Math.cos(a + (rnd() - 0.5) * 0.5) * 10.4 * k, Math.sin(a + (rnd() - 0.5) * 0.5) * 10.4 * k); g.stroke(); }
  });
}

/** Cracked floor decals. `dark` is the black fissure and soot layer (normal blending), `glow` the faint cold light along some fissures (additive). */
export function makeAltarCrackTextures(seed: number, size = 1024, R = 26): { dark: THREE.CanvasTexture | null; glow: THREE.CanvasTexture | null } {
  const walks: { pts: [number, number][]; w: number; glow: boolean }[] = [];
  const rnd = rng(seed + 53);
  const crack = (x: number, y: number, a: number, len: number, w: number, glow: boolean, depth: number): void => {
    const pts: [number, number][] = [[x, y]];
    for (let i = 0; i < len; i++) { a += (rnd() - 0.5) * 0.8; x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5; pts.push([x, y]); if (depth < 2 && rnd() < 0.07) crack(x, y, a + (rnd() < 0.5 ? 0.8 : -0.8), len * 0.5, w * 0.6, glow, depth + 1); }
    walks.push({ pts, w, glow });
  };
  for (let i = 0; i < 40; i++) { const a = rnd() * TAU, d = 4.6 + rnd() * 18; crack(Math.cos(a) * d, Math.sin(a) * d, a + (rnd() - 0.5) * 1.6, 16 + Math.floor(rnd() * 30), 0.1 + rnd() * 0.16, rnd() < 0.35, 0); }
  for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU + rnd() * 0.3; crack(Math.cos(a) * 5.2, Math.sin(a) * 5.2, a, 34 + Math.floor(rnd() * 20), 0.26, i % 2 === 0, 0); }
  const draw = (layer: 'dark' | 'glow') => (g: CanvasRenderingContext2D, S: number): void => {
    const k = S / 2 / R; g.translate(S / 2, S / 2); g.lineCap = 'round'; g.lineJoin = 'round';
    const r2 = rng(seed + 59);
    if (layer === 'dark') {
      // Soot and old stains round the dais and in patches.
      const soot = g.createRadialGradient(0, 0, 0, 0, 0, 15 * k); soot.addColorStop(0, 'rgba(5,6,6,0.55)'); soot.addColorStop(0.6, 'rgba(6,7,7,0.28)'); soot.addColorStop(1, 'rgba(6,7,7,0)');
      g.fillStyle = soot; g.beginPath(); g.arc(0, 0, 15 * k, 0, TAU); g.fill();
      for (let i = 0; i < 30; i++) { const a = r2() * TAU, d = (5 + r2() * 20) * k, rr = (1 + r2() * 3.2) * k, x = Math.cos(a) * d, y = Math.sin(a) * d; const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, 'rgba(4,5,5,0.5)'); gr.addColorStop(1, 'rgba(4,5,5,0)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr, 0, TAU); g.fill(); }
    }
    for (const w of walks) {
      if (layer === 'glow' && !w.glow) continue;
      g.strokeStyle = layer === 'dark' ? 'rgba(4,5,5,0.9)' : 'rgba(120,235,210,0.8)'; g.lineWidth = (layer === 'dark' ? w.w : w.w * 0.3) * k;
      if (layer === 'glow') { g.shadowColor = 'rgba(100,220,200,0.9)'; g.shadowBlur = S * 0.01; }
      g.beginPath(); w.pts.forEach(([px, py], i) => (i ? g.lineTo(px * k, py * k) : g.moveTo(px * k, py * k))); g.stroke();
    }
  };
  return { dark: canvasTexture(size, draw('dark')), glow: canvasTexture(size, draw('glow')) };
}

/** A cobweb: radial threads and spiral rings on a transparent canvas (tattered where `tear` bites). */
function makeWebTexture(seed: number, size = 256): THREE.CanvasTexture | null {
  return canvasTexture(size, (g, S) => {
    const rnd = rng(seed + 67), c = S / 2; g.translate(c, c); g.strokeStyle = 'rgba(210,225,222,0.8)'; g.lineWidth = Math.max(1, S / 200); g.lineCap = 'round';
    const spokes = 11 + Math.floor(rnd() * 4), rr: number[] = Array.from({ length: spokes }, () => c * (0.7 + 0.3 * rnd()));
    for (let i = 0; i < spokes; i++) { const a = (i / spokes) * TAU + (rnd() - 0.5) * 0.15; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * rr[i]!, Math.sin(a) * rr[i]!); g.stroke(); }
    for (let ring = 1; ring <= 7; ring++) {
      const f = ring / 7.5; g.beginPath();
      for (let i = 0; i <= spokes; i++) { const a = ((i % spokes) / spokes) * TAU, r = rr[i % spokes]! * f * (1 + (rnd() - 0.5) * 0.05), x = Math.cos(a) * r - (Math.sin(a) * 0) , y = Math.sin(a) * r + f * f * 2; if (i === 0) g.moveTo(x, y); else g.lineTo(x * 0.5 + Math.cos(a) * r * 0.5, y); }
      g.stroke();
    }
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000';
    for (let i = 0; i < 6; i++) { const a = rnd() * TAU, d = c * (0.45 + 0.55 * rnd()); g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d, c * (0.12 + 0.2 * rnd()), 0, TAU); g.fill(); }
  });
}

// ───────── Geometry helpers ─────────

const STONE = '#8a9086', DARK = '#4d524b', PALE = '#b3b4a6', BONE = '#d7d1bc', RUST = '#74482a', WAX = '#d8d2bd', IRON = '#2b2e2c', MOSS = '#4d6240';
interface Part { g: THREE.BufferGeometry; p?: [number, number, number]; r?: [number, number, number]; s?: [number, number, number]; c: THREE.ColorRepresentation }
/** Merge primitives into one coloured, non-indexed geometry (position, normal, color) with a little per-vertex tone variation. */
function compose(parts: Part[], seed: number): THREE.BufferGeometry {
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

/** A rough-hewn block: a box with its vertices pushed about (coincident vertices move together, so it stays closed), flat shaded. */
function roughBlock(w: number, h: number, d: number, seed: number, jit: number, hex: string): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, Math.max(2, Math.round(w * 1.6)), 2, Math.max(2, Math.round(d * 1.6)));
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = (n: number): number => (hash(Math.round(x * 40) + n, Math.round(y * 40), Math.round(z * 40) + seed) - 0.5) * 2 * jit;
    p.setXYZ(i, x + k(1), y + k(2) * 0.6, z + k(3));
  }
  g.computeVertexNormals();
  return compose([{ g, c: hex }], seed);
}

/** A lumpy rock of unit radius: a jittered icosahedron, flat shaded, with a lighter top. */
function rockGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.72 + 0.5 * hash(Math.round(x * 20), Math.round(y * 20) + seed, Math.round(z * 20));
    p.setXYZ(i, x * k * 1.1, Math.max(-0.2, y * k * 0.7), z * k);
  }
  const out = compose([{ g, c: '#9a9c90' }], seed); out.computeVertexNormals(); return out;
}

function brazierGeometry(): THREE.BufferGeometry {
  const parts: Part[] = [{ g: cyl(0.95, 0.5, 0.7, 10), p: [0, 2.9, 0], c: '#363934' }, { g: new THREE.TorusGeometry(0.97, 0.07, 4, 12), p: [0, 3.25, 0], r: [Math.PI / 2, 0, 0], c: '#59564a' }, { g: cyl(0.14, 0.14, 0.5, 6), p: [0, 2.4, 0], c: IRON }, { g: cyl(0.38, 0.5, 0.25, 8), p: [0, 0.12, 0], c: DARK }];
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; parts.push({ g: cyl(0.07, 0.11, 2.9, 5), p: [Math.cos(a) * 0.38, 1.4, Math.sin(a) * 0.38], r: [Math.sin(a) * 0.13, 0, -Math.cos(a) * 0.13], c: IRON }); }
  return compose(parts, 3);
}
export const boneGeometry = (): THREE.BufferGeometry => compose([{ g: cyl(0.05, 0.05, 0.62, 5), r: [0, 0, Math.PI / 2], c: BONE }, ...[-0.32, 0.32].flatMap(x => [{ g: new THREE.SphereGeometry(0.075, 5, 4), p: [x, 0.03, 0.04] as [number, number, number], c: BONE }, { g: new THREE.SphereGeometry(0.075, 5, 4), p: [x, 0.03, -0.04] as [number, number, number], c: BONE }])], 4);
export const skullGeometry = (): THREE.BufferGeometry => compose([{ g: new THREE.SphereGeometry(0.16, 7, 6), p: [0, 0.14, 0], s: [1, 0.92, 1.1], c: BONE }, { g: box(0.16, 0.08, 0.16), p: [0, 0.03, 0.13], c: '#bdb59d' }, { g: box(0.06, 0.06, 0.04), p: [-0.06, 0.15, 0.16], c: '#161814' }, { g: box(0.06, 0.06, 0.04), p: [0.06, 0.15, 0.16], c: '#161814' }], 5);
const bladeGeometry = (): THREE.BufferGeometry => compose([{ g: box(0.09, 1.1, 0.03), p: [0, 0.015, 0], r: [Math.PI / 2, 0, 0], c: RUST }, { g: box(0.34, 0.07, 0.06), p: [0, 0.04, -0.5], c: '#3b2b1d' }, { g: cyl(0.03, 0.03, 0.26, 5), p: [0, 0.04, -0.68], r: [Math.PI / 2, 0, 0], c: '#2a1c12' }], 6);
const cupGeometry = (): THREE.BufferGeometry => compose([{ g: cyl(0.1, 0.06, 0.17, 7), p: [0, 0.085, 0], c: '#6b4a2c' }, { g: cyl(0.04, 0.04, 0.06, 5), p: [0, 0.01, 0], c: '#4a3320' }], 7);
const coinGeometry = (): THREE.BufferGeometry => compose([{ g: cyl(0.06, 0.06, 0.012, 8), p: [0, 0.008, 0], c: '#7a6431' }, { g: cyl(0.06, 0.06, 0.012, 8), p: [0.09, 0.008, 0.05], c: '#6a5628' }], 8);
const candleGeometry = (): THREE.BufferGeometry => compose([{ g: cyl(0.045, 0.06, 1, 6), p: [0, 0.5, 0], c: WAX }], 9);

/** The dais: three low round steps (the altar stands on the top one). */
function altarStoneGeometry(seed: number): THREE.BufferGeometry {
  const parts: Part[] = [];
  ALTAR_DAIS.forEach(([r, h], i) => parts.push({ g: cyl(r, r + 0.12, h + 0.7, 28), p: [0, h / 2 - 0.35, 0], r: [0, i * 0.07, 0], c: i === 2 ? '#8b8f84' : '#7d8177' }));
  return compose(parts, seed);
}
/** The standing half of the slab (x from -3.1 to 0, broken edge at x = 0) and the fallen half (the same shape mirrored, placed by the caller). */
function slabHalfGeometry(seed: number): THREE.BufferGeometry {
  const g = roughBlock(3.1, 0.7, 2.3, seed, 0.06, '#8d9187');
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  // the broken end: jagged teeth along the split, one corner missing
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (x > 1.0) { const t = (x - 1.0) / 0.55; p.setX(i, x - t * (0.18 + 0.5 * Math.abs(Math.sin(z * 2.6 + seed))) - (z > 0.6 && y > 0 ? t * 0.7 : 0)); }
  }
  g.translate(-1.55, 0, 0);
  g.computeVertexNormals();
  return g;
}

// ───────── Shaders ─────────

const DRIFT_VS = `
uniform float uTime, uSpeed, uLoop, uSize, uSway, uScale, uMax; uniform vec3 uVel;
attribute vec4 aRand; varying float vA;
void main(){
  float f = fract(uTime*uSpeed*aRand.y + aRand.x);
  vec3 p = position + uVel*f*uLoop;
  p.x += sin(uTime*0.35*aRand.y + aRand.z*6.283)*uSway*(0.4+f);
  p.z += cos(uTime*0.3*aRand.y + aRand.z*6.283)*uSway*(0.4+f);
  p.y += sin(uTime*0.25 + aRand.z*9.0)*uSway*0.2;
  vA = smoothstep(0.0,0.15,f)*(1.0-smoothstep(0.7,1.0,f));
  vec4 mv = modelViewMatrix*vec4(p,1.0);
  gl_Position = projectionMatrix*mv;
  gl_PointSize = clamp(uSize*aRand.w*uScale/max(0.5,-mv.z), 1.0, uMax);
}`;
const DRIFT_FS = `uniform vec3 uColor; uniform float uAlpha; varying float vA; void main(){ float r = length(gl_PointCoord-0.5)*2.0; float a = pow(max(0.0,1.0-r),2.0); gl_FragColor = vec4(uColor, a*vA*uAlpha); }`;
const HALO_VS = `
uniform float uTime, uScale; attribute vec3 aColor; attribute float aSize; attribute vec4 aRand; varying vec3 vC; varying float vA;
void main(){
  float fl = 1.0 + aRand.y*0.5*sin(uTime*aRand.z + aRand.x*40.0) + aRand.y*0.5*sin(uTime*aRand.z*2.3 + aRand.x*17.0);
  vA = clamp(fl,0.0,1.7)*aRand.w; vC = aColor;
  vec4 mv = modelViewMatrix*vec4(position,1.0);
  gl_Position = projectionMatrix*mv;
  gl_PointSize = clamp(aSize*(0.92+0.08*fl)*uScale/max(0.5,-mv.z), 1.0, 300.0);
}`;
const HALO_FS = `varying vec3 vC; varying float vA; void main(){ float r = length(gl_PointCoord-0.5)*2.0; float a = pow(max(0.0,1.0-r),2.0); gl_FragColor = vec4(vC, a*vA); }`;
const RAY_VS = `varying vec3 vN, vV, vP; void main(){ vP = position; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`;
const RAY_FS = `
uniform float uTime, uIntensity, uH; uniform vec3 uColor; varying vec3 vN, vV, vP;
void main(){
  float facing = pow(abs(dot(normalize(vN),normalize(vV))), 1.8);
  float h = clamp(vP.y/uH + 0.5, 0.0, 1.0);
  float ang = atan(vP.z, vP.x);
  float streak = 0.7 + 0.3*sin(ang*7.0 + uTime*0.2 + h*2.0)*sin(ang*3.0 - uTime*0.13);
  gl_FragColor = vec4(uColor, facing*streak*mix(0.15,1.0,h)*smoothstep(0.0,0.1,h)*uIntensity);
}`;

// ───────── The dressing ─────────

export class AltarDressing {
  readonly group = new THREE.Group();
  readonly plan: AltarPlan;
  /** Pooled-light flame positions (none: the cold fire lights itself with glow only, the layer's pooled lights are warm lantern light). */
  readonly lights: THREE.Vector3[] = [];
  private textures: THREE.Texture[] = [];
  private drift: THREE.ShaderMaterial[] = [];
  private halo: THREE.ShaderMaterial | null = null;
  private ray: THREE.ShaderMaterial | null = null;
  private runeMat: THREE.MeshBasicMaterial | null = null;
  private glowMat: THREE.MeshBasicMaterial | null = null;
  private flames: { mesh: THREE.InstancedMesh; base: THREE.Matrix4[] } | null = null;
  private disposed = false;
  private tmp = new THREE.Matrix4();
  private haloPoints: { pos: number[]; col: number[]; size: number[]; rand: number[] } = { pos: [], col: [], size: [], rand: [] };

  constructor(readonly cave: CaveDef, readonly quality: Quality, private glowTex: THREE.Texture | null = null) {
    const plan = planAltar(cave, quality);
    if (!plan) throw new Error(`cave ${cave.id} has no altar chamber`);
    this.plan = plan; this.group.name = 'cave-altar';
    this.buildFloor(); this.buildAltar(); this.buildColumns(); this.buildGate(); this.buildRubble(); this.buildBraziers(); this.buildOfferings();
    if (plan.caps.webs) this.buildWebs();
    if (plan.caps.roots) this.buildRoots();
    if (plan.caps.ray) this.buildRay();
    this.buildAir();
    this.finishHalos();
  }

  private mark<T extends THREE.Object3D>(o: T): T { o.frustumCulled = false; o.userData.skipAutoShadow = true; this.group.add(o); return o; }
  private stone(): THREE.MeshStandardMaterial { return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }); }
  private inst(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[]): THREE.InstancedMesh | null {
    if (!mats.length) { geo.dispose(); mat.dispose(); return null; }
    const m = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((x, i) => { m.setMatrixAt(i, x); if (colors) m.setColorAt(i, colors[i]!); });
    m.instanceMatrix.needsUpdate = true; return this.mark(m);
  }
  private floor(x: number, z: number): number { return caveFloorY(this.cave, x, z); }
  private addHalo(x: number, y: number, z: number, color: number, size: number, alpha: number, flicker: number, speed = 8): void {
    const h = this.haloPoints, c = new THREE.Color(color), n = h.size.length;
    h.pos.push(x, y, z); h.col.push(c.r, c.g, c.b); h.size.push(size);
    h.rand.push(hash(n, 7, this.cave.seed), flicker, speed * (0.8 + 0.5 * hash(n, 8, this.cave.seed)), alpha);
  }
  private finishHalos(): void {
    const h = this.haloPoints; if (!h.size.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(h.pos, 3)); g.setAttribute('aColor', new THREE.Float32BufferAttribute(h.col, 3)); g.setAttribute('aSize', new THREE.Float32BufferAttribute(h.size, 1)); g.setAttribute('aRand', new THREE.Float32BufferAttribute(h.rand, 4));
    this.halo = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uScale: { value: 900 } }, vertexShader: HALO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.mark(new THREE.Points(g, this.halo));
  }
  /** A disc of ground hugging the floor (for decals): UVs map -R..R to 0..1. */
  private floorDisc(R: number, rings: number, seg: number, lift: number): THREE.BufferGeometry {
    const c = this.cave, p = this.plan, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= rings; i++) for (let j = 0; j < seg; j++) {
      const rad = (i / rings) * R, a = (j / seg) * TAU, x = p.cx + Math.cos(a) * rad, z = p.cz + Math.sin(a) * rad;
      pos.push(x, caveFloorY(c, x, z) + lift, z); uv.push(0.5 + (Math.cos(a) * rad) / (2 * R), 0.5 - (Math.sin(a) * rad) / (2 * R));
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * seg + j, b = i * seg + (j + 1) % seg, d = (i + 1) * seg + j, e = (i + 1) * seg + (j + 1) % seg; idx.push(a, d, b, b, d, e); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
  }

  /** Dead runes round the dais and cracked, sooty floor with a cold glow along some fissures: decals following the floor. */
  private buildFloor(): void {
    const p = this.plan, c = this.cave, hi = this.quality === 'high';
    if (p.caps.cracks) {
      const t = makeAltarCrackTextures(c.seed, hi ? 1024 : 512, 26);
      if (t.dark) {
        this.textures.push(t.dark);
        const m = this.mark(new THREE.Mesh(this.floorDisc(26, 22, 64, 0.04), new THREE.MeshBasicMaterial({ map: t.dark, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))); m.renderOrder = 1;
      }
      if (t.glow && this.quality !== 'low') {
        this.textures.push(t.glow);
        this.glowMat = new THREE.MeshBasicMaterial({ map: t.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
        const m = this.mark(new THREE.Mesh(this.floorDisc(26, 22, 64, 0.05), this.glowMat)); m.renderOrder = 2;
      }
    }
    if (p.caps.runes) {
      const tex = makeAltarRuneTexture(c.seed, hi ? 1024 : 512, 11);
      if (tex) {
        this.textures.push(tex);
        this.runeMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
        const m = this.mark(new THREE.Mesh(this.floorDisc(11, 10, 72, 0.06), this.runeMat)); m.renderOrder = 3;
      }
    }
  }

  /** The altar group sits at the chamber's centre, turned so its broad face looks at the gate. */
  private buildAltar(): void {
    const p = this.plan, c = this.cave, sd = c.seed, mat = this.stone(), fy = this.floor(p.cx, p.cz);
    const root = new THREE.Group(); root.position.set(p.cx, fy, p.cz); root.rotation.y = p.yaw; this.mark(root); root.name = 'altar';
    const add = (par: THREE.Object3D, g: THREE.BufferGeometry, mm: THREE.Material = mat): THREE.Mesh => { const m = new THREE.Mesh(g, mm); m.frustumCulled = false; m.userData.skipAutoShadow = true; par.add(m); return m; };
    add(root, altarStoneGeometry(sd % 41));
    // the altar proper stands on the top step, bigger than the kit pieces
    const alt = new THREE.Group(); alt.position.y = ALTAR_DAIS[2]![1]; alt.scale.setScalar(ALTAR_SCALE); root.add(alt);
    const top = 0.55;
    add(alt, roughBlock(4.9, 0.55, 2.0, sd % 29, 0.05, '#777c72')).position.set(0.1, top / 2, 0);
    const half = add(alt, slabHalfGeometry(sd % 37)); half.position.set(-0.1, top + 0.35, 0); half.rotation.set(0.02, 0.03, 0.035);
    // the other half slid off and lies against the steps, one end on the floor
    const fallen = add(alt, slabHalfGeometry(sd % 37 + 5)); fallen.position.set(2.7, 0.25, 1.5); fallen.rotation.set(0.12, -0.55, -0.6);
    // the empty bowl, cracked, on the standing half
    const bowl = add(alt, altarPiece('bowl')); bowl.scale.setScalar(0.5); bowl.position.set(-1.7, top + 0.7, 0.1); bowl.rotation.set(0.03, 0.3, 0.05);
    root.updateMatrixWorld(true);
    // cold light in the split of the slab
    if (this.quality !== 'low') {
      const crack = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.07), new THREE.MeshBasicMaterial({ color: 0x86f0d8, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      crack.rotation.set(-Math.PI / 2, 0, 0.3); crack.position.set(-0.08, top + 0.71, 0.1); crack.frustumCulled = false; crack.userData.skipAutoShadow = true; alt.add(crack);
      const w = new THREE.Vector3(-0.08, top + 0.9, 0.1); alt.localToWorld(w);
      this.addHalo(w.x, w.y, w.z, 0x7be8d0, 2.2, 0.35, 0.3, 2.5);
    }
    // candles on the altar
    p.candles.filter(cd => cd.onAltar).forEach(cd => this.candleAt(alt, cd.x, top + 0.7, cd.z, cd.h, cd.lit, true));
  }
  private candleAt(root: THREE.Object3D, x: number, y: number, z: number, h: number, lit: boolean, local: boolean): void {
    const m = new THREE.Mesh(candleGeometry(), this.stoneBasic()); m.scale.set(1, h, 1); m.position.set(x, y, z); m.frustumCulled = false; m.userData.skipAutoShadow = true; root.add(m);
    if (lit) {
      const q = new THREE.Vector3(x, y + h + 0.06, z); if (local) root.localToWorld(q);
      this.addHalo(q.x, q.y, q.z, 0x9ff5df, 0.55, 0.8, 0.45, 12);
    }
  }
  private stoneBasic(): THREE.MeshStandardMaterial { return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 }); }

  private pillarGeometry(name: AltarPieceName): THREE.BufferGeometry { return altarPiece(name); }

  /** The colonnade: standing, leaning and snapped columns, the architrave on top of those that still stand, the tops and drums on the floor. */
  private buildColumns(): void {
    const p = this.plan, mat = this.stone(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4(), s1 = new THREE.Vector3(1, 1, 1);
    const full = p.caps.fullPillars ? 'pillar' : 'pillar_lo';
    const lists: Record<string, THREE.Matrix4[]> = { [full]: [], stump_a: [], stump_b: [], top_a: [], drum: [], arc: [], arcH: [] };
    for (const s of p.ring) {
      const y = this.floor(s.x, s.z) - 0.14;
      q.setFromAxisAngle(up, s.yaw);
      if (s.variant === 'lean') { const ax = new THREE.Vector3(-Math.sin(s.leanDir), 0, Math.cos(s.leanDir)).normalize(); q.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, s.leanAng)); lists[full]!.push(m.clone().compose(new THREE.Vector3(s.x, y, s.z), q.clone(), s1)); }
      else lists[s.variant === 'full' ? full : s.variant]!.push(m.clone().compose(new THREE.Vector3(s.x, y, s.z), q.clone(), s1));
    }
    for (const f of p.fallen) {
      const dir = new THREE.Vector3(f.dirX, 0, f.dirZ).normalize(), fy = this.floor(f.x, f.z);
      if (f.piece === 'top_a') {
        // lying: the piece's +y (capital end) points along `dir`; its shaft radius is about 1.1 m
        q.setFromUnitVectors(up, dir.clone().add(new THREE.Vector3(0, f.tilt, 0)).normalize()); q.multiply(new THREE.Quaternion().setFromAxisAngle(up, f.roll));
        lists.top_a!.push(m.clone().compose(new THREE.Vector3(f.x, fy + 1.15, f.z), q.clone(), s1));
      } else {
        // a beam that came down along the ring: it lies on its side where the ring's curve puts it (local +Z = the middle of the piece, outward)
        // (rotated about its own middle: the piece's centre is 26 m out along its local +Z and 0.75 m up)
        q.setFromAxisAngle(up, Math.PI / 2 - (f.arcMid ?? 0)); q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), f.roll));
        lists.arcH!.push(m.clone().compose(new THREE.Vector3(f.x, fy + 0.9, f.z), q.clone(), s1).multiply(new THREE.Matrix4().makeTranslation(0, -0.75, -26.05)));
      }
    }
    for (const d of p.drums) {
      const fy = this.floor(d.x, d.z);
      q.setFromAxisAngle(up, d.yaw); if (d.tip) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), d.tip));
      lists.drum!.push(m.clone().compose(new THREE.Vector3(d.x, fy + (d.tip ? 0.9 : 0.1), d.z), q.clone(), new THREE.Vector3(d.s, d.s, d.s)));
    }
    for (const a of p.arcs) {
      // local +Z of the arc piece points at world direction `mid`: yaw = PI/2 - mid
      q.setFromAxisAngle(up, Math.PI / 2 - a.mid);
      (a.kind === 'full' ? lists.arc : lists.arcH)!.push(m.clone().compose(new THREE.Vector3(p.cx, a.y, p.cz), q.clone(), s1));
    }
    for (const [name, mats] of Object.entries(lists)) this.inst(this.pillarGeometry(name as AltarPieceName), mat, mats);
  }

  /** The gate: one jamb a standing column, the other snapped, cold braziers beside them (the canon's solids). */
  private buildGate(): void {
    const p = this.plan, g = p.gate, mat = this.stone(), lx = Math.cos(g.yaw), lz = -Math.sin(g.yaw), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4();
    const jam = [-1, 1].map(sg => ({ x: g.x + lx * g.half * sg, z: g.z + lz * g.half * sg }));
    const mats: [AltarPieceName, THREE.Matrix4][] = [];
    jam.forEach((j, i) => { q.setFromAxisAngle(up, hash(i, 9, this.cave.seed) * TAU); mats.push([i === 0 ? (p.caps.fullPillars ? 'pillar' : 'pillar_lo') : 'stump_a', m.clone().compose(new THREE.Vector3(j.x, this.floor(j.x, j.z) - 0.14, j.z), q.clone(), new THREE.Vector3(0.62, i === 0 ? 0.92 : 1, 0.62))]); });
    for (const name of new Set(mats.map(x => x[0]))) this.inst(altarPiece(name), mat, mats.filter(x => x[0] === name).map(x => x[1]));
  }

  private buildRubble(): void {
    const p = this.plan, mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const by: THREE.Matrix4[][] = [[], [], []], cols: THREE.Color[][] = [[], [], []], c = new THREE.Color(), lo = new THREE.Color('#5d625a'), hi = new THREE.Color('#9da097');
    p.rubble.forEach((r, i) => {
      const v = i % 3; q.setFromAxisAngle(up, r.yaw);
      by[v]!.push(m.clone().compose(new THREE.Vector3(r.x, this.floor(r.x, r.z) - 0.05 * r.s, r.z), q.clone(), new THREE.Vector3(r.s, r.s * (0.7 + 0.5 * r.tone), r.s * (0.8 + 0.4 * ((r.tone * 7.3) % 1)))));
      cols[v]!.push(c.clone().lerpColors(lo, hi, r.tone));
    });
    for (let v = 0; v < 3; v++) this.inst(rockGeometry(this.cave.seed % 31 + v * 11), v === 0 ? mat : mat.clone(), by[v]!, cols[v]);
    if (!by.some(b => b.length)) mat.dispose();
    // drums of dust: none. Moss on the stumps' feet is in the baked colours.
    void MOSS; void PALE; void STONE;
  }

  /** Braziers: stone bowls on iron legs; the lit ones burn a cold teal-violet ghost-fire (a flame mesh and a halo). */
  private buildBraziers(): void {
    const p = this.plan, m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), mats: THREE.Matrix4[] = [], flameBase: THREE.Matrix4[] = [];
    p.braziers.forEach((b, i) => {
      const y = this.floor(b.x, b.z); q.setFromAxisAngle(up, i * 1.7);
      mats.push(m.clone().compose(new THREE.Vector3(b.x, y - 0.1, b.z), q.clone(), new THREE.Vector3(b.s, b.s, b.s)));
      if (b.lit) {
        const fy = y + 3.3 * b.s; flameBase.push(m.clone().compose(new THREE.Vector3(b.x, fy, b.z), new THREE.Quaternion(), new THREE.Vector3(0.7 * b.s, 1.35 * b.s, 0.7 * b.s)));
        this.addHalo(b.x, fy + 0.5 * b.s, b.z, i % 2 ? 0x8fffe4 : 0xa88cff, 5.5 * b.s, 0.7, 0.25, 6);
      } else {
        // a dead bowl: a little ash heap
      }
    });
    this.inst(brazierGeometry(), this.stone(), mats);
    if (flameBase.length) {
      const g = new THREE.ConeGeometry(0.5, 1.4, 7, 1, true); g.translate(0, 0.7, 0);
      const mesh = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0x9ffbe6, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), flameBase.length);
      flameBase.forEach((b, i) => mesh.setMatrixAt(i, b)); mesh.instanceMatrix.needsUpdate = true; this.mark(mesh); this.flames = { mesh, base: flameBase };
    }
  }

  /** Candle stubs, bones, rusted blades, cups and coins. */
  private buildOfferings(): void {
    const p = this.plan, m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), mat = this.stoneBasic();
    const lists: Record<string, THREE.Matrix4[]> = { bone: [], skull: [], blade: [], cup: [], coin: [], candle: [] };
    for (const b of p.bones) { q.setFromAxisAngle(up, b.yaw); lists[b.kind]!.push(m.clone().compose(new THREE.Vector3(b.x, this.floor(b.x, b.z) + 0.01, b.z), q.clone(), new THREE.Vector3(1, 1, 1))); }
    for (const cd of p.candles) {
      if (cd.onAltar) continue;
      const y = this.floor(cd.x, cd.z); q.setFromAxisAngle(up, 0);
      lists.candle!.push(m.clone().compose(new THREE.Vector3(cd.x, y, cd.z), q.clone(), new THREE.Vector3(1, cd.h, 1)));
      if (cd.lit) this.addHalo(cd.x, y + cd.h + 0.08, cd.z, 0x9ff5df, 0.55, 0.75, 0.45, 12);
    }
    const geos: Record<string, () => THREE.BufferGeometry> = { bone: boneGeometry, skull: skullGeometry, blade: bladeGeometry, cup: cupGeometry, coin: coinGeometry, candle: candleGeometry };
    for (const [k, l] of Object.entries(lists)) this.inst(geos[k]!(), k === 'bone' ? mat : mat.clone(), l);
    if (!Object.values(lists).some(l => l.length)) mat.dispose();
  }

  /** Cobwebs hanging between the columns: translucent, ragged, double sided. */
  private buildWebs(): void {
    const p = this.plan, tex = makeWebTexture(this.cave.seed);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, fog: true });
    if (tex) this.textures.push(tex);
    const g = new THREE.PlaneGeometry(1, 1);
    const mats = p.webs.map(w => new THREE.Matrix4().compose(new THREE.Vector3(w.x, w.y, w.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.15, w.yaw, 0.1, 'YXZ')), new THREE.Vector3(w.w, w.h, 1)));
    this.inst(g, mat, mats);
  }

  /** Roots hanging from the roof (the cave's own vine geometry, stretched and darkened). */
  private buildRoots(): void {
    const p = this.plan, mats: THREE.Matrix4[] = [], q = new THREE.Quaternion();
    for (const r of p.roots) { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (r.x * 7.3 + r.z) % TAU); mats.push(new THREE.Matrix4().compose(new THREE.Vector3(r.x, r.y, r.z), q.clone(), new THREE.Vector3(r.s * 3, r.len, r.s * 3))); }
    this.inst(vineGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, color: 0x9a8a78 }), mats);   // dead roots: the vine's green greyed to dry brown
  }

  /** A faint pale shaft over the altar: light through a crack in the roof, open-ended and additive. */
  private buildRay(): void {
    const p = this.plan, c = this.cave, fy = this.floor(p.cx, p.cz), ry = caveRoofY(c, p.cx, p.cz), H = ry - fy;
    const g = new THREE.CylinderGeometry(1.7, 3.4, H, 20, 1, true); g.translate(p.cx, fy + H / 2, p.cz);
    const uniforms = { uTime: { value: 0 }, uIntensity: { value: 0.12 }, uH: { value: H }, uColor: { value: new THREE.Color(0xa6f3e4) } };
    // the shader reads the local y relative to the cylinder's centre: keep the geometry about its own centre and move the mesh
    g.translate(-p.cx, -(fy + H / 2), -p.cz);
    this.ray = new THREE.ShaderMaterial({ uniforms, vertexShader: RAY_VS, fragmentShader: RAY_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const m = this.mark(new THREE.Mesh(g, this.ray)); m.position.set(p.cx, fy + H / 2, p.cz); m.renderOrder = 4;
  }

  /** Dust motes and the slow pale wisps. */
  private buildAir(): void {
    const p = this.plan, sd = this.cave.seed;
    const pts = (bases: [number, number, number][], mat: THREE.ShaderMaterial, seed: number): void => {
      const pos = new Float32Array(bases.length * 3), rand = new Float32Array(bases.length * 4);
      bases.forEach((b, i) => { pos.set(b, i * 3); rand.set([hash(i, 1, seed), 0.6 + 0.8 * hash(i, 2, seed), hash(i, 3, seed), 0.5 + hash(i, 4, seed)], i * 4); });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aRand', new THREE.BufferAttribute(rand, 4));
      this.mark(new THREE.Points(g, mat));
    };
    const mk = (u: { color: number; alpha: number; size: number; vel: [number, number, number]; loop: number; speed: number; sway: number; max: number }): THREE.ShaderMaterial => {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uSpeed: { value: u.speed }, uLoop: { value: u.loop }, uSize: { value: u.size }, uSway: { value: u.sway }, uScale: { value: 900 }, uMax: { value: u.max }, uVel: { value: new THREE.Vector3(...u.vel) }, uColor: { value: new THREE.Color(u.color) }, uAlpha: { value: u.alpha } },
        vertexShader: DRIFT_VS, fragmentShader: DRIFT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      this.drift.push(mat); return mat;
    };
    if (p.motes.length) pts(p.motes, mk({ color: 0xcfe9e2, alpha: 0.55, size: 0.05, vel: [0, 0.8, 0.15], loop: 4, speed: 0.025, sway: 1.2, max: 8 }), sd + 3);
    if (p.wisps.length) pts(p.wisps, mk({ color: 0x9fe8d6, alpha: 0.1, size: 2.4, vel: [0.6, 0.5, 0.3], loop: 6, speed: 0.012, sway: 2.2, max: 150 }), sd + 5);
  }

  // ───────── Per frame ─────────

  update(t: number, dt: number, own: { x: number; z: number } | null, camera?: THREE.PerspectiveCamera, daylight = readDaylight()): boolean {
    if (this.disposed) return false;
    const near = !!own && Math.hypot(own.x - this.plan.cx, own.z - this.plan.cz) < ARENA_CULL_DIST;
    this.group.visible = near;
    if (!near) return false;
    const scale = camera && typeof window !== 'undefined' ? window.innerHeight * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) : 900;
    for (const m of this.drift) { m.uniforms.uTime!.value = t; m.uniforms.uScale!.value = scale; }
    if (this.halo) { this.halo.uniforms.uTime!.value = t; this.halo.uniforms.uScale!.value = scale; }
    if (this.ray) { this.ray.uniforms.uTime!.value = t; this.ray.uniforms.uIntensity!.value = 0.1 + 0.08 * daylight + 0.03 * Math.sin(t * 0.7); }
    if (this.runeMat) this.runeMat.opacity = 0.26 + 0.1 * Math.sin(t * 0.9) * Math.sin(t * 2.3 + 1) + (Math.sin(t * 7.1) > 0.97 ? 0.25 : 0);   // dead, with a rare flicker
    if (this.glowMat) this.glowMat.opacity = 0.5 + 0.12 * Math.sin(t * 1.1);
    if (this.flames) {
      const { mesh, base } = this.flames, v = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pp = new THREE.Vector3();
      base.forEach((b, i) => {
        b.decompose(pp, q, v); const fl = 1 + Math.sin(t * 8 + i * 3) * 0.12 + Math.sin(t * 19 + i) * 0.07;
        s.set(v.x * (0.95 + 0.1 * Math.sin(t * 7 + i)), v.y * fl, v.z * (0.95 + 0.1 * Math.cos(t * 6 + i)));
        mesh.setMatrixAt(i, this.tmp.compose(pp, q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t * 1.5 + i), s));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    void dt;
    return true;
  }

  /** Cold, green-black fog toward the back of the chamber. */
  applyFog(fog: THREE.Fog, own: { x: number; z: number }): void {
    const k = arenaFogMix(this.cave, own.x, own.z); if (k <= 0) return;
    fog.color.lerp(new THREE.Color(0x0a1415), k * 0.85); fog.near = THREE.MathUtils.lerp(fog.near, 12, k); fog.far = THREE.MathUtils.lerp(fog.far, 92, k);
  }

  /** Draw calls the dressing costs (meshes, instanced meshes and points). */
  drawCalls(): number { let n = 0; this.group.traverse(o => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) n++; }); return n; }
  /** Triangles drawn (instances counted). */
  triangles(): number {
    let n = 0;
    this.group.traverse(o => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const g = m.geometry as THREE.BufferGeometry, per = g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
      n += per * ((o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1);
    });
    return Math.round(n);
  }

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
    this.group.removeFromParent(); this.group.clear(); this.lights.length = 0; this.drift = []; void this.glowTex;
  }
}
