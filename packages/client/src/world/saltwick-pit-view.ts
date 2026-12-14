// THE MOUND: the boss arena of Saltwick (island 'saltborn_cay', shared/src/saltwick-pit.ts). A great circle of standing stones on the
// island's high ground, closed but for a wide gate that faces the landing and two narrow gaps; the stones wear jungle vines, moss, claw
// gouges and glowing carvings of the things that sleep under the mound (a coiled serpent, scorpion pincers, a horned ape-face, a
// six-armed sigil); chains, hide and leaf banners and feathered rope totems hang between them; two braziers burn at the gate, skulls
// are stacked beside it, a slither trail and a worn path of rubble lead in from the landing. Inside: the cracked dome of earth and
// roots where Gorrak lies buried (orange light seeping through the gaps), giant bones, a war drum, broken weapons, cracked eggs and
// shed skins. Everything static is merged into a handful of meshes (ring+props: 2-3 draw calls; glyphs: one InstancedMesh per kind).
// The dynamic part (rumble, cracks, flung rocks, dust, embers, smoke, birds, the eruption itself) is pit-eruption.ts.
//
// Island-local coordinates (the group is a child of the island's own group); the root sits at the arena's centre at floor level.
import * as THREE from 'three';
import { SALTWICK_ISLAND_ID, PIT_RING_R, PIT_MOUND_R, groundY, pitRing, saltwickPit, type IslandDef, type PitStone } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { PIT_TIERS, type PitTier } from './pit-timeline';
import { Acc, between, h01, quadOn, xf, type Tint } from './pit-geo';
import { GLYPH_KINDS, glyphTexture, scorchTexture, trailTexture } from './pit-materials';
import { ROCK_STYLES, realisticRock } from './rock-geometry';
import { PitEruption } from './pit-eruption';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

/** The handle the eruption drives: the mound's pieces. */
export interface MoundRig {
  group: THREE.Group;
  /** Dome wedges and the direction (radians) each slides toward. */
  wedges: { mesh: THREE.Mesh; dx: number; dz: number; tilt: number }[];
  /** The orange glow under the dome (visible through the gaps) and the crater disc that shows once it is split. */
  glow: THREE.Mesh; crater: THREE.Mesh; craterGlow: THREE.Mesh;
  /** The lumpy heap of earth round the boss's waist (hides the seam where he meets the floor). */
  heap: THREE.Mesh;
}

/** Everything the static build produced (also what the CPU render check draws). */
export interface PitStatic {
  root: THREE.Group;
  /** The ring and everything fixed to it: shudders as one when the ground heaves. */
  ringG: THREE.Group;
  arenaG: THREE.Group;
  mound: MoundRig;
  glyphMats: THREE.MeshBasicMaterial[];
  banners: THREE.Object3D[];
  /** Tops of the stones (local to the root), for falling pebbles and embers. */
  tops: THREE.Vector3[];
  braziers: THREE.Vector3[];
  stats: { stones: number; stoneTris: number; propTris: number; glyphs: number; drawCalls: number };
  /** Meshes by name for tooling / tests: stones, props. */
  geoms: { name: string; geometry: THREE.BufferGeometry }[];
  dispose(): void;
}

// ───────── Stones ─────────

const STONE_TONES = ['#8e8779', '#7d786d', '#938b7a', '#6f6c66', '#867e70', '#7a7466'];
const MOSS = new THREE.Color('#4d6532'), SOOT = new THREE.Color('#2a2622'), EMBER = new THREE.Color('#ff7a2a');

function shapeStone(unit: THREE.BufferGeometry, s: PitStone, seed: number): THREE.BufferGeometry {
  unit.computeBoundingBox();
  const bb = unit.boundingBox!, bw = bb.max.x - bb.min.x, bh = bb.max.y - bb.min.y, bd = bb.max.z - bb.min.z;
  const g = unit.clone(), p = g.getAttribute('position') as THREE.BufferAttribute;
  const cx = (bb.max.x + bb.min.x) / 2, cz = (bb.max.z + bb.min.z) / 2;
  const slab = s.kind === 'slab';
  const lean = s.lean;
  for (let i = 0; i < p.count; i++) {
    const nx = (p.getX(i) - cx) / (bw / 2), ny = (p.getY(i) - bb.min.y) / bh, nz = (p.getZ(i) - cz) / (bd / 2);
    const taper = slab ? 1 : 1 - (s.kind === 'stub' ? 0.16 : 0.24) * ny * ny + 0.06 * Math.sin(ny * 9 + seed);
    const wob = 1 + 0.07 * Math.sin(ny * 6.5 + seed * 1.7 + nx * 2);
    const ax = slab ? 1.45 : s.kind === 'stub' ? 1.05 : 1.14, az = slab ? 0.95 : s.kind === 'stub' ? 0.85 : 0.66;   // standing stones are slabs across the ring's tangent
    p.setXYZ(i, nx * s.r * taper * wob * ax, ny * s.h - (slab ? 0.1 : 0.55), nz * s.r * taper * wob * az);
  }
  g.computeVertexNormals();
  void lean;
  return g;
}

function buildStones(acc: Acc, tier: PitTier, cx: number, cz: number, seedBase: number): { first: number; count: number; s: PitStone }[] {
  const ring = pitRing();
  const units = Array.from({ length: 6 }, (_, i) => realisticRock(seedBase + i * 13, ROCK_STYLES[tier.stoneDetail]));
  const out: { first: number; count: number; s: PitStone }[] = [];
  ring.stones.forEach((s, i) => {
    const lx = s.x - cx, lz = s.z - cz;
    const geo = shapeStone(units[i % 6]!, s, i * 1.31);
    const toC = new THREE.Vector3(-lx, 0, -lz).normalize();
    const tone = new THREE.Color(STONE_TONES[(i * 5 + 1) % STONE_TONES.length]!);
    const tint: Tint = (p, n, c) => {
      const lift = Math.max(0, p.y);
      // Soot and old burning low down, moss in the damp lower third and on the tops, a warm underlight on the faces that look into the arena.
      c.lerp(SOOT, Math.max(0, 1 - lift / 1.6) * 0.45);
      const mossy = Math.max(0, n.y - 0.25) * 0.8 + Math.max(0, 1 - lift / 2.4) * 0.28 * (0.5 + 0.5 * Math.sin(p.x * 3.1 + p.z * 2.3 + i));
      c.lerp(MOSS, Math.min(0.75, mossy));
      const inward = Math.max(0, n.x * toC.x + n.z * toC.z);
      if (inward > 0.3) c.lerp(EMBER, (inward - 0.3) * 0.12 * (1 - lift / 7));
    };
    // Lean: stones tilt a little off true (away from the centre for fallen slabs).
    const tilt = s.kind === 'slab' ? 0.18 * (h01(i, 3) - 0.5) : s.lean;
    const m = xf(lx, 0, lz, s.yaw, 1, 1, 1, tilt, tilt * 0.6);
    const first = acc.add(geo, m, tone, tint);
    out.push({ first, count: geo.getAttribute('position').count / 3, s });
    geo.dispose();
  });
  units.forEach(u => u.dispose());
  return out;
}

// ───────── Props ─────────

const SKULL = '#d9d0b6', BONE = '#cfc4a4', BONE_DARK = '#a69b7c', IRON = '#3b3835', WOOD = '#5d4630', WOOD_DARK = '#3d2e20', HIDE = '#8a5a34', HIDE_RED = '#8c3a26', LEAF = '#4a7a38', LEAF_DARK = '#2f5a2c';
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 7, 1),
  cylSmooth: new THREE.CylinderGeometry(1, 1, 1, 12, 1),
  cone: new THREE.ConeGeometry(1, 1, 6, 1),
  sph: new THREE.SphereGeometry(1, 7, 5),
  sphLo: new THREE.SphereGeometry(1, 5, 4),
  dome: new THREE.SphereGeometry(1, 9, 5, 0, TAU, 0, Math.PI * 0.6),
  tor: new THREE.TorusGeometry(1, 0.12, 5, 14),
  quad: new THREE.PlaneGeometry(1, 1),
  dod: new THREE.DodecahedronGeometry(1, 0),
};

function skull(acc: Acc, x: number, y: number, z: number, yaw: number, k = 1, tilt = 0): void {
  const m = (ox: number, oy: number, oz: number, sx: number, sy: number, sz: number) => xf(x, y, z, yaw, 1, 1, 1, tilt).multiply(xf(ox * k, oy * k, oz * k, 0, sx * k, sy * k, sz * k));
  acc.add(G.sph, m(0, 0.2, 0, 0.19, 0.2, 0.23), SKULL);
  acc.add(G.box, m(0, 0.07, 0.17, 0.12, 0.09, 0.12), SKULL);
  acc.add(G.box, m(0, -0.0, 0.13, 0.13, 0.05, 0.14), BONE_DARK);
  acc.add(G.sphLo, m(-0.075, 0.21, 0.185, 0.055, 0.06, 0.04), '#1a1511');
  acc.add(G.sphLo, m(0.075, 0.21, 0.185, 0.055, 0.06, 0.04), '#1a1511');
}
function bone(acc: Acc, a: THREE.Vector3, b: THREE.Vector3, thick: number, color = BONE): void {
  acc.add(G.cyl, between(a, b, thick), color);
  acc.add(G.sphLo, xf(a.x, a.y, a.z, 0, thick * 1.7, thick * 1.5, thick * 1.7), color);
  acc.add(G.sphLo, xf(b.x, b.y, b.z, 0, thick * 1.7, thick * 1.5, thick * 1.7), color);
}
function feather(acc: Acc, base: THREE.Vector3, dir: THREE.Vector3, len: number, color: string): void {
  acc.add(G.cone, between(base, base.clone().addScaledVector(dir, len), 0.05), color);
}
function chainBetween(acc: Acc, a: THREE.Vector3, b: THREE.Vector3, sag: number, links = 9): THREE.Vector3 {
  let prev = a.clone(), mid = a.clone();
  for (let i = 1; i <= links; i++) {
    const t = i / links, p = a.clone().lerp(b, t); p.y -= Math.sin(t * Math.PI) * sag;
    acc.add(G.cyl, between(prev, p, 0.035), IRON);
    if (i === Math.ceil(links / 2)) mid = p.clone();
    prev = p;
  }
  return mid;
}

/** A feathered rope totem: pole, rope wraps, a skull at the top, feathers and hanging bones. */
function totem(acc: Acc, x: number, y: number, z: number, h: number, seed: number): void {
  acc.add(G.cyl, xf(x, y + h / 2, z, 0, 0.13, h, 0.13), WOOD);
  for (let k = 0; k < 6; k++) acc.add(G.tor, xf(x, y + 0.9 + k * (h - 1.4) / 5, z, 0, 0.17, 0.17, 0.17, Math.PI / 2), k % 2 ? '#b09a68' : '#8d7648');
  acc.add(G.box, xf(x, y + h - 0.7, z, seed, 1.0, 0.09, 0.09), WOOD_DARK);
  skull(acc, x, y + h - 0.05, z, seed + 0.4, 1.35);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + seed, d = new THREE.Vector3(Math.cos(a) * 0.55, -0.35 + 0.35 * h01(i, 7, Math.floor(seed * 10)), Math.sin(a) * 0.55).normalize();
    feather(acc, new THREE.Vector3(x + Math.cos(a) * 0.14, y + h - 0.35, z + Math.sin(a) * 0.14), d, 0.7 + 0.35 * h01(i, 9, Math.floor(seed * 10)), ['#b3321f', '#1f7a72', '#d6a626', '#2a4f8c'][(i + Math.floor(seed * 7)) % 4]!);
  }
  for (let i = 0; i < 3; i++) bone(acc, new THREE.Vector3(x + 0.2, y + h - 0.7, z + (i - 1) * 0.1), new THREE.Vector3(x + 0.2 + 0.05 * i, y + h - 1.5 - 0.2 * i, z + (i - 1) * 0.1), 0.025);
}

function brazier(acc: Acc, x: number, y: number, z: number): void {
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.5; acc.add(G.cyl, between(new THREE.Vector3(x + Math.cos(a) * 0.55, y, z + Math.sin(a) * 0.55), new THREE.Vector3(x + Math.cos(a) * 0.2, y + 1.15, z + Math.sin(a) * 0.2), 0.055), IRON); }
  acc.add(new THREE.CylinderGeometry(0.72, 0.4, 0.5, 10, 1, true), xf(x, y + 1.4, z), IRON);
  acc.add(new THREE.CylinderGeometry(0.72, 0.72, 0.06, 10), xf(x, y + 1.66, z, 0, 1, 1, 1), '#2a2825');
  acc.add(G.sph, xf(x, y + 1.62, z, 0, 0.62, 0.18, 0.62), '#3a1608');
  acc.add(G.tor, xf(x, y + 1.66, z, 0, 0.72, 0.72, 0.72, Math.PI / 2), IRON);
}

function drum(acc: Acc, x: number, y: number, z: number, yaw: number): void {
  const m = (ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, ry = 0) => xf(x, y, z, yaw).multiply(xf(ox, oy, oz, ry, sx, sy, sz));
  acc.add(new THREE.CylinderGeometry(0.95, 0.8, 1.4, 14), m(0, 1.0, 0, 1, 1, 1), WOOD);
  acc.add(new THREE.CylinderGeometry(1.0, 1.0, 0.07, 14), m(0, 1.72, 0, 1, 1, 1), HIDE);
  acc.add(G.tor, m(0, 1.72, 0, 1.0, 1.0, 1.0, 0).multiply(xf(0, 0, 0, 0, 1, 1, 1, Math.PI / 2)), IRON);
  acc.add(G.tor, m(0, 0.55, 0, 0.9, 0.9, 0.9).multiply(xf(0, 0, 0, 0, 1, 1, 1, Math.PI / 2)), IRON);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; acc.add(G.cyl, between(new THREE.Vector3(Math.cos(a) * 0.98, 1.62, Math.sin(a) * 0.98).applyAxisAngle(UP, yaw).add(new THREE.Vector3(x, y, z)), new THREE.Vector3(Math.cos(a + 0.26) * 0.84, 0.6, Math.sin(a + 0.26) * 0.84).applyAxisAngle(UP, yaw).add(new THREE.Vector3(x, y, z)), 0.018), '#b9a77a'); }
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.4; acc.add(G.cyl, between(new THREE.Vector3(Math.cos(a) * 0.85, 0.9, Math.sin(a) * 0.85).applyAxisAngle(UP, yaw).add(new THREE.Vector3(x, y, z)), new THREE.Vector3(Math.cos(a) * 1.2, 0, Math.sin(a) * 1.2).applyAxisAngle(UP, yaw).add(new THREE.Vector3(x, y, z)), 0.1), WOOD_DARK); }
  skull(acc, x + Math.cos(yaw + 1) * 0.98, y + 1.2, z - Math.sin(yaw + 1) * 0.98, yaw + 1.2, 0.9);
  bone(acc, new THREE.Vector3(x + 1.6, y + 0.1, z + 0.9), new THREE.Vector3(x + 2.8, y + 0.15, z + 1.3), 0.06);
  bone(acc, new THREE.Vector3(x + 1.5, y + 0.1, z + 1.2), new THREE.Vector3(x + 2.6, y + 0.12, z + 2.0), 0.06);
}

function ribcage(acc: Acc, x: number, y: number, z: number, yaw: number, scale: number): void {
  acc.add(G.cyl, between(new THREE.Vector3(x, y + 0.3, z).add(new THREE.Vector3(-1, 0, 0).applyAxisAngle(UP, yaw).multiplyScalar(scale * 4.2)), new THREE.Vector3(x, y + 0.3, z).add(new THREE.Vector3(1, 0, 0).applyAxisAngle(UP, yaw).multiplyScalar(scale * 4.2)), 0.2 * scale), BONE_DARK);
  for (let i = 0; i < 8; i++) {
    const u = (i - 3.5) / 3.5, along = u * scale * 3.6, R = scale * (2.0 - 0.9 * u * u), side = i % 3 === 2 ? 0.55 : 1;
    const g = new THREE.TorusGeometry(R, 0.13 * scale, 5, 12, Math.PI * (0.75 * side));
    const m = xf(x, y + 0.3, z, yaw).multiply(xf(along, 0, 0, Math.PI / 2, 1, 1, 1, 0, 0)).multiply(xf(0, 0, 0, 0, 1, 1, 1, 0, Math.PI * 0.12));
    acc.add(g, m, i % 2 ? BONE : BONE_DARK); g.dispose();
  }
}

function weapon(acc: Acc, x: number, y: number, z: number, kind: number, yaw: number): void {
  const m = (ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, rx = 0, rz = 0) => xf(x, y, z, yaw).multiply(xf(ox, oy, oz, 0, sx, sy, sz, rx, rz));
  if (kind === 0) { acc.add(G.cyl, m(0, 0.55, 0, 0.035, 1.6, 0.035, 0.35, 0.1), WOOD); acc.add(G.cone, m(0.0, 1.45, 0.3, 0.07, 0.35, 0.03, 0.35, 0.1), '#7d7f80'); }       // spear, leaning
  else if (kind === 1) { acc.add(G.box, m(0, 0.04, 0, 0.1, 0.03, 1.0, 0, 0), '#7d7f80'); acc.add(G.box, m(0, 0.06, -0.7, 0.05, 0.05, 0.3, 0, 0), WOOD_DARK); acc.add(G.box, m(0, 0.05, -0.55, 0.3, 0.05, 0.05), IRON); }   // snapped sword
  else if (kind === 2) { acc.add(G.cyl, m(0, 0.05, 0, 0.55, 0.06, 0.55), HIDE_RED); acc.add(G.tor, m(0, 0.08, 0, 0.55, 0.55, 0.55, Math.PI / 2), IRON); acc.add(G.box, m(0, 0.12, 0, 0.1, 0.06, 0.9), '#6b4a30'); }  // shield
  else { acc.add(G.cyl, m(0, 0.04, 0, 0.04, 1.0, 0.04, Math.PI / 2 - 0.1, 0), WOOD); acc.add(G.box, m(0, 0.1, 0.55, 0.28, 0.05, 0.3), '#6f7172'); }   // axe
}

function egg(acc: Acc, x: number, y: number, z: number, r: number, yaw: number): void {
  const half = new THREE.SphereGeometry(1, 9, 5, 0, TAU, 0, Math.PI * 0.62);
  acc.add(half, xf(x, y, z, yaw, r, r * 1.25, r, 0.35, 0), '#c8bf9a');
  acc.add(G.sph, xf(x, y + 0.04, z, yaw, r * 0.86, r * 0.5, r * 0.86), '#2d3a1c');
  acc.add(half, xf(x + r * 1.9, y, z + r * 0.6, yaw + 1, r * 0.8, r * 1.0, r * 0.8, 2.5, 0.4), '#bdb490');
  half.dispose();
}

function husk(acc: Acc, x: number, z: number, y0: number, yaw: number, len: number): void {
  const n = 14;
  for (let i = 0; i < n; i++) {
    const t = i / n, a = yaw + Math.sin(t * 5.5) * 0.7, px = x + Math.cos(yaw) * t * len + Math.sin(t * 6) * 0.45, pz = z + Math.sin(yaw) * t * len + Math.cos(t * 5) * 0.2;
    acc.add(G.box, xf(px, y0 + 0.03 + 0.05 * Math.sin(t * 9), pz, a, 0.36 * (1 - 0.35 * t), 0.025, len / n * 1.15), t < 0.12 ? '#d7cfae' : i % 2 ? '#b9b08c' : '#c5bc98');
  }
}

function leafFrond(acc: Acc, base: THREE.Vector3, yaw: number, len: number, droop: number): void {
  const n = 5;
  let prev = base.clone();
  for (let i = 1; i <= n; i++) {
    const t = i / n, p = base.clone().add(new THREE.Vector3(Math.sin(yaw) * t * len, -droop * t * t * len * 0.8 + 0.25 * (1 - t), Math.cos(yaw) * t * len));
    acc.add(G.box, between(prev, p, 0.01).multiply(xf(0, 0, 0, 0, 1, 1, 1)), LEAF_DARK);
    const w = 0.5 * (1 - t * 0.55);
    acc.add(G.quad, quadOn(prev.clone().lerp(p, 0.5), new THREE.Vector3(Math.cos(yaw), 0.6, -Math.sin(yaw)).normalize(), new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), w, len / n * 1.15), i % 2 ? LEAF : '#5c8c40');
    prev = p;
  }
}

function banner(acc: Acc, x: number, y: number, z: number, yaw: number, h: number, color: string): void {
  acc.add(G.cyl, xf(x, y + h / 2, z, 0, 0.06, h, 0.06), WOOD_DARK);
  acc.add(G.box, xf(x, y + h - 0.05, z, yaw, 0.04, 0.04, 1.0), WOOD_DARK);
  const m = xf(x, y + h - 1.05, z, yaw).multiply(xf(0, 0, 0.0, 0, 1, 1, 1, 0.05, 0));
  acc.add(G.box, m.clone().multiply(xf(0, 0, 0, 0, 0.03, 1.8, 0.88)), color);
  acc.add(G.box, m.clone().multiply(xf(0, -0.95, 0, 0, 0.03, 0.3, 0.5)), color);
  acc.add(G.box, m.clone().multiply(xf(0.021, 0.1, 0, 0, 0.03, 0.55, 0.12)), '#1a1512');
  for (let i = 0; i < 3; i++) leafFrond(acc, new THREE.Vector3(x, y + h - 0.15, z), yaw + (i - 1) * 0.55 + Math.PI, 1.2, 0.9);
}

function vine(acc: Acc, p: THREE.Vector3, n: THREE.Vector3, len: number, seed: number): void {
  let prev = p.clone().addScaledVector(n, 0.05);
  const steps = Math.max(3, Math.round(len / 0.5));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const q = p.clone().addScaledVector(n, 0.06 + 0.05 * t); q.y = p.y - t * len; q.x += Math.sin(t * 7 + seed) * 0.07; q.z += Math.cos(t * 6 + seed * 2) * 0.07;
    acc.add(G.cyl, between(prev, q, 0.022 * (1.1 - 0.5 * t)), '#3a5a2a');
    if (i % 2 === 0) acc.add(G.quad, quadOn(q.clone().addScaledVector(n, 0.04), n.clone().add(new THREE.Vector3(Math.sin(i + seed) * 0.4, 0.4, Math.cos(i * 2 + seed) * 0.4)).normalize(), UP, 0.3, 0.22), h01(i, Math.floor(seed * 99)) < 0.5 ? LEAF : LEAF_DARK);
    prev = q;
  }
}

// ───────── The mound ─────────

function buildMound(tier: PitTier, owned: { dispose(): void }[]): MoundRig {
  const group = new THREE.Group(); group.name = 'mound';
  const R = PIT_MOUND_R, H = 3.3, N = 8;
  const soil = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true });
  owned.push(soil);
  const wedges: MoundRig['wedges'] = [];
  const hRock = (x: number, y: number, z: number): number => h01(Math.floor(x * 3.1 + 100), Math.floor(y * 3.1 + 100), Math.floor(z * 3.1 + 100));
  for (let w = 0; w < N; w++) {
    const phi0 = (w / N) * TAU + 0.07, dphi = TAU / N - 0.14;
    const geo = new THREE.SphereGeometry(1, 11, 9, phi0, dphi, 0, Math.PI / 2);
    const p = geo.getAttribute('position') as THREE.BufferAttribute, col: number[] = [];
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const lump = 1 + 0.16 * (hRock(x, y, z) - 0.5) + 0.12 * Math.sin(x * 5 + z * 4) * Math.cos(y * 6);
      p.setXYZ(i, x * R * lump, y * H * lump - 0.15, z * R * lump);
      const dry = 0.5 + 0.5 * Math.sin(x * 9 + y * 11 + z * 7);
      c.set('#3a2c20').lerp(new THREE.Color('#5b4733'), dry * 0.55 + y * 0.3).lerp(new THREE.Color('#1f1914'), (1 - y) * 0.35);
      col.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    // Roots over the wedge (merged into the same geometry so they travel with it).
    const roots = new Acc();
    for (let k = 0; k < 2; k++) {
      const a = phi0 + dphi * (0.3 + 0.4 * k), pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 6; s++) {
        const t = s / 6, el = 0.08 + t * 1.25, r = R * Math.cos(el) * 1.03, yy = H * Math.sin(el) * 1.03 - 0.1 + 0.08;
        pts.push(new THREE.Vector3(Math.sin(a + 0.15 * Math.sin(t * 6 + w + k)) * r, yy, Math.cos(a + 0.15 * Math.sin(t * 6 + w + k)) * r));
      }
      for (let s = 0; s < 6; s++) roots.add(G.cyl, between(pts[s]!, pts[s + 1]!, 0.2 * (1 - s * 0.1)), '#2b2118');
    }
    const merged = new Acc(); merged.pos.push(...Array.from(geo.toNonIndexed().getAttribute('position').array)); 
    const ng = geo.toNonIndexed(); const cn = ng.getAttribute('normal'), cc = ng.getAttribute('color');
    merged.nor.push(...Array.from(cn.array)); merged.col.push(...Array.from(cc.array));
    merged.pos.push(...roots.pos); merged.nor.push(...roots.nor); merged.col.push(...roots.col);
    const bg = merged.build();
    geo.dispose(); ng.dispose();
    const mesh = new THREE.Mesh(bg, soil);
    mesh.userData.skipAutoShadow = true; mesh.castShadow = true; mesh.receiveShadow = true;
    owned.push(bg);
    const phi = phi0 + dphi / 2;   // SphereGeometry: x = -cos(phi) sin(theta), z = sin(phi) sin(theta)
    wedges.push({ mesh, dx: -Math.cos(phi), dz: Math.sin(phi), tilt: 0.55 + 0.4 * h01(w, 5) });
    group.add(mesh);
  }
  // The glow under the dome and the crater it leaves.
  const glowMat = new THREE.MeshBasicMaterial({ color: '#ff6a1c', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const glow = new THREE.Mesh(new THREE.SphereGeometry(R * 0.93, 14, 8, 0, TAU, 0, Math.PI / 2).scale(1, H / R * 0.93, 1), glowMat);
  glow.userData.skipAutoShadow = true;
  const craterMat = new THREE.MeshBasicMaterial({ color: '#1b1410', transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const crater = new THREE.Mesh(new THREE.CircleGeometry(R * 1.35, 24).rotateX(-Math.PI / 2), craterMat); crater.position.y = 0.07; crater.userData.skipAutoShadow = true; crater.renderOrder = 3;
  const cgMat = new THREE.MeshBasicMaterial({ color: '#ff5a10', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, map: radialTexture() });
  const craterGlow = new THREE.Mesh(new THREE.CircleGeometry(R * 1.7, 24).rotateX(-Math.PI / 2), cgMat); craterGlow.position.y = 0.1; craterGlow.userData.skipAutoShadow = true; craterGlow.renderOrder = 4;
  // The heap of earth round the boss's waist.
  const hg = new THREE.TorusGeometry(R * 0.78, 1.05, 8, 20).rotateX(Math.PI / 2);
  const hp = hg.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < hp.count; i++) { const x = hp.getX(i), y = hp.getY(i), z = hp.getZ(i), k = 1 + 0.35 * (hRock(x * 0.7, y, z * 0.7) - 0.5); hp.setXYZ(i, x * k, Math.max(-0.2, y * 0.7 * k), z * k); }
  hg.computeVertexNormals();
  const heap = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ color: '#4a3827', roughness: 1, flatShading: true }));
  heap.scale.setScalar(0.001); heap.position.y = 0.1; heap.castShadow = true; heap.userData.skipAutoShadow = true;
  owned.push(glow.geometry, glowMat, crater.geometry, craterMat, craterGlow.geometry, cgMat, hg, heap.material as THREE.Material);
  group.add(glow, crater, craterGlow, heap);
  void tier;
  return { group, wedges, glow, crater, craterGlow, heap };
}

let radial: THREE.DataTexture | null = null;
function radialTexture(): THREE.DataTexture {
  if (radial) return radial;
  const N = 64, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const r = Math.min(1, Math.hypot((x + 0.5) / N * 2 - 1, (y + 0.5) / N * 2 - 1)), a = Math.pow(1 - r, 1.6), o = (y * N + x) * 4; d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = Math.round(a * 255); }
  radial = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); radial.needsUpdate = true; return radial;
}
export { radialTexture };

// ───────── The whole static pit ─────────

export function buildPitStatic(def: IslandDef, quality: Quality): PitStatic {
  const tier = PIT_TIERS[quality];
  const pit = saltwickPit(), ring = pitRing();
  const cx = pit.x - def.x, cz = pit.z - def.z;
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(o: T): T => { owned.push(o); return o; };
  const root = new THREE.Group(); root.name = 'saltwick-pit'; root.position.set(cx, pit.floorY, cz);
  const ringG = new THREE.Group(), arenaG = new THREE.Group();
  root.add(arenaG, ringG);
  const geoms: PitStatic['geoms'] = [];
  const localY = (wx: number, wz: number): number => groundY(wx, wz) - pit.floorY;
  const sx = Math.sin(pit.yaw), sz = Math.cos(pit.yaw);       // out of the gate
  const px = Math.cos(pit.yaw), pz = -Math.sin(pit.yaw);      // across the gate

  // ── The stones ──
  const stoneAcc = new Acc();
  const stones = buildStones(stoneAcc, tier, pit.x, pit.z, 4400);
  const stoneGeo = own(stoneAcc.build());
  const stoneMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }));
  const stoneMesh = new THREE.Mesh(stoneGeo, stoneMat); stoneMesh.castShadow = true; stoneMesh.receiveShadow = true; stoneMesh.userData.skipAutoShadow = true; stoneMesh.name = 'pit-stones';
  ringG.add(stoneMesh); geoms.push({ name: 'stones', geometry: stoneGeo });
  const stoneTris = stoneAcc.triangles;

  // ── Props (merged) ──
  const P = new Acc();
  const tops: THREE.Vector3[] = [];
  const big = stones.filter(q => q.s.kind === 'megalith' || q.s.kind === 'gatepost');
  const loc = (s: PitStone): THREE.Vector3 => new THREE.Vector3(s.x - pit.x, 0, s.z - pit.z);
  for (const q of stones) tops.push(loc(q.s).setY(q.s.h * 0.9));

  // Vines and chains between the tall stones.
  let vinesLeft = tier.vines;
  big.forEach((q, i) => {
    const c = loc(q.s), inward = c.clone().negate().setY(0).normalize();
    for (let k = 0; k < 2 && vinesLeft > 0; k++, vinesLeft--) {
      const a = (k ? 1 : -1) * (0.5 + 0.4 * h01(i, k, 3)), dir = inward.clone().applyAxisAngle(UP, a);
      const o = c.clone().addScaledVector(dir, q.s.r * 3).setY(q.s.h * (0.72 + 0.2 * h01(i, k, 4)));
      const hit = stoneAcc.cast(q.first, q.count, o, dir.clone().negate());
      if (hit) vine(P, hit.p, hit.n, 1.5 + 2.8 * h01(i, k, 5), i + k * 0.7);
    }
  });
  const mids: THREE.Vector3[] = [];
  if (quality !== 'low') for (let i = 0; i < big.length; i++) {
    const a = big[i]!, b = big[(i + 1) % big.length]!;
    if (a.s.a < 0.01 && b.s.a > 6) continue;                                  // across the gate: the rope below
    const d = Math.hypot(a.s.x - b.s.x, a.s.z - b.s.z);
    if (d > 14 || i % 3 === 1) continue;
    const A = loc(a.s).multiplyScalar(0.93).setY(a.s.h * 0.78), B = loc(b.s).multiplyScalar(0.93).setY(b.s.h * 0.78);
    mids.push(chainBetween(P, A, B, 0.5 + d * 0.08));
  }
  mids.forEach((m, i) => { if (i % 2 === 0) skull(P, m.x, m.y - 0.32, m.z, i, 1.0, 0); else { feather(P, m.clone(), new THREE.Vector3(0.2, -1, 0.1).normalize(), 0.9, ['#b3321f', '#1f7a72', '#d6a626'][i % 3]!); } });

  // The gate: posts, a rope of skulls and feathers across it, braziers, skull stacks.
  const [pa, pb] = ring.posts;
  const ga = loc(pa).setY(pa.h * 0.8), gb = loc(pb).setY(pb.h * 0.8);
  const gm = chainBetween(P, ga.clone().multiplyScalar(0.96), gb.clone().multiplyScalar(0.96), 0.9, 12);
  for (let i = 0; i < 5; i++) { const t = (i + 0.5) / 5, p = ga.clone().lerp(gb, t).multiplyScalar(0.96); p.y -= Math.sin(t * Math.PI) * 0.9 + 0.1; skull(P, p.x, p.y - 0.36, p.z, pit.yaw + Math.PI, 1.1); }
  void gm;
  const brazierPos: THREE.Vector3[] = [];
  for (const side of [-1, 1]) {
    const bx = sx * (PIT_RING_R + 3.3) + px * side * 6.0, bz = sz * (PIT_RING_R + 3.3) + pz * side * 6.0;
    const by = localY(pit.x + bx, pit.z + bz);
    brazier(P, bx, by, bz); brazierPos.push(new THREE.Vector3(bx, by + 1.75, bz));
    // Stack of skulls beside each post, outside.
    const kx = sx * (PIT_RING_R + 2.2) + px * side * 4.3, kz = sz * (PIT_RING_R + 2.2) + pz * side * 4.3, ky = localY(pit.x + kx, pit.z + kz);
    const layers = quality === 'low' ? 2 : 3;
    for (let L = 0; L < layers; L++) { const n = layers - L + 1; for (let i = 0; i < n; i++) skull(P, kx + px * (i - (n - 1) / 2) * 0.42 + sx * 0.03 * L, ky + L * 0.26, kz + pz * (i - (n - 1) / 2) * 0.42, pit.yaw + (h01(i, L, side + 3) - 0.5) * 0.9, 1.05, (h01(i, L, 9) - 0.5) * 0.3); }
    for (let i = 0; i < 4; i++) bone(P, new THREE.Vector3(kx - px * 0.9 + sx * i * 0.3, ky + 0.08, kz - pz * 0.9 + sz * i * 0.3), new THREE.Vector3(kx + px * (0.4 + 0.3 * i) * side + sx * 0.9, ky + 0.1, kz + pz * (0.4 + 0.3 * i) * side + sz * 0.9), 0.05, BONE_DARK);
  }

  // Totems along the approach and two inside the ring; banners on the tall stones.
  const lane = (along: number, across: number): THREE.Vector3 => { const x = sx * along + px * across, z = sz * along + pz * across; return new THREE.Vector3(x, localY(pit.x + x, pit.z + z), z); };
  const totemSpots = [lane(PIT_RING_R + 7, 4.6), lane(PIT_RING_R + 7, -4.6), lane(PIT_RING_R + 15, 5.2), lane(PIT_RING_R + 15, -5.2), lane(PIT_RING_R + 25, 4.4), lane(PIT_RING_R + 25, -4.4)];
  const nTotems = Math.max(2, Math.round(totemSpots.length * tier.props));
  totemSpots.slice(0, nTotems).forEach((p, i) => totem(P, p.x, p.y, p.z, 4.2 + 0.7 * h01(i, 2), i * 1.7 + 0.3));
  for (const k of [2.2, 4.1]) { const p = lane(-PIT_RING_R * 0.0 + 11 * (k > 3 ? -1 : 1), k > 3 ? 11 : -11); totem(P, p.x, 0, p.z, 4.6, k); }
  const bannerCols = [HIDE_RED, HIDE, '#6d2f28', '#7a6a2e'];
  big.filter((_, i) => i % 3 === 0 || _.s.kind === 'gatepost').forEach((q, i) => {
    const c = loc(q.s), topY = q.s.h - 0.55, inward = c.clone().negate().normalize();
    banner(P, c.x + inward.x * q.s.r * 0.25, topY, c.z + inward.z * q.s.r * 0.25, Math.atan2(inward.x, inward.z), 2.4 + 0.5 * h01(i, 6), bannerCols[i % 4]!);
  });

  // Rubble, bones and a slither of scales on the way in.
  const rubbleN = Math.round(30 * tier.props);
  for (let i = 0; i < rubbleN; i++) {
    const along = PIT_RING_R + 1.5 + 30 * h01(i, 1, 21), across = (h01(i, 2, 21) - 0.5) * 7.5 * (1 - along / 80);
    const p = lane(along, across), isBone = i % 3 === 0;
    if (isBone) bone(P, new THREE.Vector3(p.x, p.y + 0.08, p.z), new THREE.Vector3(p.x + Math.cos(i) * (0.5 + 0.6 * h01(i, 3)), p.y + 0.1, p.z + Math.sin(i) * (0.5 + 0.6 * h01(i, 3))), 0.04 + 0.03 * h01(i, 4), i % 2 ? BONE : BONE_DARK);
    else P.add(G.dod, xf(p.x, p.y + 0.05, p.z, i, 0.18 + 0.28 * h01(i, 5), 0.12 + 0.12 * h01(i, 6), 0.18 + 0.25 * h01(i, 7)), STONE_TONES[i % 6]!);
  }
  // Inside: giant bones, drum, weapons, eggs, husks.
  const around = (a: number, r: number): THREE.Vector3 => new THREE.Vector3(Math.sin(pit.yaw + a) * r, 0, Math.cos(pit.yaw + a) * r);
  const bigBones: [number, number, number][] = [[1.55, 14.5, 1.2], [-1.9, 15.5, 0.95], [3.7, 13, 1.0]];
  bigBones.slice(0, tier.props < 0.7 ? 2 : 3).forEach(([a, r, s], i) => { const p = around(a, r); ribcage(P, p.x, 0, p.z, pit.yaw + a + i, s); });
  [[2.5, 17, 0.5], [-2.7, 11.5, 0.8], [0.7, 18.5, 1.9]].forEach(([a, r, ry], i) => {
    const p = around(a!, r!), d = new THREE.Vector3(Math.cos(ry!), 0, Math.sin(ry!)), len = 2.2 + i * 0.6;
    bone(P, p.clone().addScaledVector(d, -len / 2).setY(0.28), p.clone().addScaledVector(d, len / 2).setY(0.22), 0.2 + 0.03 * i);
    P.add(G.sphLo, xf(p.x + d.x * len / 2, 0.3, p.z + d.z * len / 2, 0, 0.42, 0.34, 0.42), BONE);
  });
  {   // A beast's great skull, half sunk, with curling horns.
    const p = around(-0.95, 17), yy = 0.5;
    P.add(G.sph, xf(p.x, yy + 0.5, p.z, 0.7, 1.0, 0.8, 1.35), BONE);
    P.add(G.box, xf(p.x + 0.9, yy + 0.2, p.z - 0.6, 0.7, 0.8, 0.5, 0.9), BONE_DARK);
    P.add(G.sphLo, xf(p.x + 0.35, yy + 0.8, p.z - 0.3, 0, 0.3, 0.3, 0.2), '#1a1511'); P.add(G.sphLo, xf(p.x - 0.4, yy + 0.8, p.z + 0.35, 0, 0.3, 0.3, 0.2), '#1a1511');
    for (const s of [-1, 1]) P.add(G.cone, between(new THREE.Vector3(p.x + s * 0.5, yy + 1.2, p.z), new THREE.Vector3(p.x + s * 1.7, yy + 2.5, p.z + 0.3), 0.26), BONE_DARK);
  }
  { const p = around(2.35, 15.5); drum(P, p.x, 0, p.z, pit.yaw + 2.35 + Math.PI); }
  const wN = Math.round(14 * tier.props);
  for (let i = 0; i < wN; i++) {
    const a = h01(i, 1, 31) * TAU, r = 5.5 + 15 * h01(i, 2, 31);
    const rel = Math.atan2(Math.sin(a), Math.cos(a)); if (Math.abs(rel) < 0.5) continue;
    const p = around(a, r); weapon(P, p.x, 0, p.z, i % 4, h01(i, 3, 31) * TAU);
  }
  const eggs: [number, number, number][] = [[0.9, 8.6, 0.42], [1.15, 9.5, 0.35], [-0.3, 9.2, 0.5], [3.2, 7.4, 0.4], [-2.6, 8.4, 0.38]];
  eggs.slice(0, Math.max(3, Math.round(5 * tier.props))).forEach(([a, r, s], i) => { const p = around(a, r); egg(P, p.x, 0, p.z, s, i * 1.3); });
  [[-1.2, 9.5, 5.5], [1.9, 11.5, 4], [-3.1, 7.2, 3.5]].slice(0, tier.props < 0.7 ? 1 : 3).forEach(([a, r, l], i) => { const p = around(a!, r!); husk(P, p.x, p.z, 0, i * 2.1, l!); });
  // Shed scales scattered round the mound and along the trail.
  const nScales = Math.round(120 * tier.props);
  for (let i = 0; i < nScales; i++) {
    const t = i / nScales, along = -2 + t * (PIT_RING_R + 18), lat = Math.sin(along * 0.42) * 1.6 + (h01(i, 1, 41) - 0.5) * 2.2;
    const p = lane(along, lat), s = 0.07 + 0.09 * h01(i, 2, 41);
    P.add(G.quad, xf(p.x, p.y + 0.06 + 0.002 * (i % 7), p.z, h01(i, 3, 41) * TAU, s, s * 1.5, 1, -Math.PI / 2 + (h01(i, 4, 41) - 0.5) * 0.3), ['#6b7a3a', '#8a6a2c', '#4f6a3c', '#a28a46'][i % 4]!);
  }
  const propsGeo = own(P.build());
  const propsMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.05, side: THREE.DoubleSide }));
  const propsMesh = new THREE.Mesh(propsGeo, propsMat); propsMesh.castShadow = false; propsMesh.receiveShadow = true; propsMesh.userData.skipAutoShadow = true; propsMesh.name = 'pit-props';
  ringG.add(propsMesh); geoms.push({ name: 'props', geometry: propsGeo });

  // ── Glyphs and claw marks (instanced quads on the stones) ──
  const glyphMats: THREE.MeshBasicMaterial[] = [];
  const glyphMeshes: THREE.InstancedMesh[] = [];
  const quadGeo = own(new THREE.PlaneGeometry(1, 1));
  const spots: { m: THREE.Matrix4; kind: number }[] = [], claws: THREE.Matrix4[] = [];
  const hint = new THREE.Vector3();
  let gi = 0;
  for (let i = 0; i < big.length && gi < tier.glyphs; i++) {
    const q = big[i]!, c = loc(q.s), inward = c.clone().negate().setY(0).normalize();
    const faces = q.s.kind === 'gatepost' ? [inward, new THREE.Vector3(sx, 0, sz).addScaledVector(inward, -0.2).normalize()] : [inward];
    faces.forEach((dir, k) => {
      if (gi >= tier.glyphs) return;
      const o = c.clone().addScaledVector(dir, q.s.r * 3).setY(q.s.h * (0.45 + 0.18 * h01(i, k, 61)));
      const hit = stoneAcc.cast(q.first, q.count, o, dir.clone().negate()); if (!hit) return;
      const size = Math.min(2.0, q.s.r * 1.25);
      spots.push({ m: quadOn(hit.p.clone().addScaledVector(hit.n, 0.05), hit.n, hint.copy(UP), size, size), kind: (i + k * 2) % 4 }); gi++;
      const o2 = c.clone().addScaledVector(dir.clone().applyAxisAngle(UP, 0.9 * (i % 2 ? 1 : -1)), q.s.r * 3).setY(q.s.h * 0.3);
      const h2 = stoneAcc.cast(q.first, q.count, o2, dir.clone().applyAxisAngle(UP, 0.9 * (i % 2 ? 1 : -1)).negate());
      if (h2 && i % 2 === 0) claws.push(quadOn(h2.p.clone().addScaledVector(h2.n, 0.04), h2.n, UP, 1.5, 1.7));
    });
  }
  // Put the glyph kinds on their own instanced meshes.
  for (let kind = 0; kind < 4; kind++) {
    const list = spots.filter(s => s.kind === kind); if (!list.length) { continue; }
    const tex = own(glyphTexture(kind));
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: '#ff7a24', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
    own(mat); glyphMats.push(mat);
    const im = new THREE.InstancedMesh(quadGeo, mat, list.length); list.forEach((s, j) => im.setMatrixAt(j, s.m));
    im.instanceMatrix.needsUpdate = true; im.frustumCulled = false; im.renderOrder = 6; im.userData.skipAutoShadow = true; im.name = `pit-glyph-${kind}`;
    ringG.add(im); glyphMeshes.push(im);
  }
  if (claws.length) {
    const cm = own(new THREE.MeshBasicMaterial({ map: own(glyphTexture(4)), color: '#0f0b08', transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }));
    const im = new THREE.InstancedMesh(quadGeo, cm, claws.length); claws.forEach((m, j) => im.setMatrixAt(j, m)); im.instanceMatrix.needsUpdate = true; im.frustumCulled = false; im.userData.skipAutoShadow = true;
    ringG.add(im);
  }
  void GLYPH_KINDS;

  // ── The floor: scorched earth, the slither trail ──
  const floorTex = own(scorchTexture());
  const floorMat = own(new THREE.MeshLambertMaterial({ map: floorTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const floor = new THREE.Mesh(own(new THREE.CircleGeometry(36, 40).rotateX(-Math.PI / 2)), floorMat); floor.position.y = 0.05; floor.renderOrder = 1; floor.userData.skipAutoShadow = true; floor.receiveShadow = true;
  arenaG.add(floor);
  {
    // The trail: a sinuous ribbon from the mound out through the gate and down the way in.
    const segs = 70, len = PIT_RING_R + 34, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs, along = t * len - 1.5, lat = Math.sin(along * 0.42) * 1.6 * (0.4 + 0.6 * Math.min(1, t * 3));
      const w = 1.0 - 0.35 * t;
      for (const sd of [-1, 1]) {
        const x = sx * along + px * (lat + sd * w), z = sz * along + pz * (lat + sd * w);
        pos.push(x, localY(pit.x + x, pit.z + z) + 0.075, z); uv.push(sd < 0 ? 0 : 1, t * 14);
      }
      if (i < segs) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const tg = own(new THREE.BufferGeometry()); tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); tg.setIndex(idx); tg.computeVertexNormals();
    const tm = own(new THREE.MeshLambertMaterial({ map: own(trailTexture()), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: THREE.DoubleSide }));
    const trail = new THREE.Mesh(tg, tm); trail.renderOrder = 2; trail.userData.skipAutoShadow = true; trail.frustumCulled = false;
    arenaG.add(trail);
  }

  // ── The mound ──
  const mound = buildMound(tier, owned);
  arenaG.add(mound.group);

  // Banners / things the update animates.
  const banners: THREE.Object3D[] = [];

  const stats = { stones: stones.length, stoneTris, propTris: P.triangles, glyphs: spots.length, drawCalls: 2 + glyphMeshes.length + (claws.length ? 1 : 0) + 3 + mound.wedges.length + 4 };
  return {
    root, ringG, arenaG, mound, glyphMats, banners, tops, braziers: brazierPos, stats, geoms,
    dispose() { for (const o of owned) o.dispose(); owned.length = 0; root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry) m.geometry.dispose?.(); }); },
  };
}

// ───────── The island extra ─────────

export interface PitView extends IslandExtra { stat: PitStatic; eruption: PitEruption }

/** Mounted by island-extras.ts: null for every island but Saltwick. */
export function buildSaltwickPitView(def: IslandDef, quality: Quality): IslandExtra | null {
  if (def.id !== SALTWICK_ISLAND_ID) return null;
  const stat = buildPitStatic(def, quality);
  const eruption = new PitEruption(def, stat, quality);
  stat.root.add(eruption.group);
  const view: PitView = {
    name: 'saltwick-pit', group: stat.root, stat, eruption,
    update(c: IslandExtraCtx) { eruption.update(c); },
    dispose() { eruption.dispose(); stat.dispose(); },
  };
  return view;
}
