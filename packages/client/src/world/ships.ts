import { SHIP_DESIGNS, isShipDesign, shipDesign, shipModel, shipModelScale, type SailPattern, type ShipDesignId, type ShipModelDef } from '@ahoy/shared';
// Procedural low-poly ships built from primitives (no external assets).
// Geometry is generated once per hull config and shared; materials are cached per look (faction/NPC/merchant).
// Models are built facing +Z so `root.rotation.y = heading` points them forward (see types.ts convention).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FACTIONS, SHIP_CLASSES, hullFreeboard, type FactionId, type ShipClassId } from '@ahoy/shared';
import { PALETTE } from './palette';
import { additiveSprite, glowTexture, surfaceMaps, surfaceUVs, woodMaterial } from './textures';
import { waveHeight } from './waves';
import { MaterialFader } from './fade';
import { buildDeckLayout, type CastleBox, type DeckLayout, type HullInfo } from './deck';
import { loadShipModel, shipModelNow, type ShipModelInstance } from './ship-models';
import type { HullDamageHost } from './hull-damage';

// ───────── Hull configs ─────────

interface HullConfig {
  length: number;
  beam: number;
  masts: number;
  tiers: number;
  guns: number;
  bowGuns: number;
  bowsprit: boolean;
  castle: boolean;
  /** Max figures on deck (crew capacity) and fishing spots — used for station anchors (deck.ts). */
  crew: number;
  fishers: number;
}

const MAST_LAYOUT: Record<number, { z: number[]; h: number[] }> = {
  1: { z: [0.05], h: [1] },
  2: { z: [0.2, -0.16], h: [1, 0.84] },
  3: { z: [0.29, 0.02, -0.26], h: [0.87, 1, 0.78] },
  4: { z: [0.34, 0.12, -0.1, -0.31], h: [0.82, 1, 0.93, 0.74] },
};
const TIER_WEIGHTS: Record<number, number[]> = { 1: [1], 2: [0.56, 0.44], 3: [0.42, 0.33, 0.25] };

const CLASS_RIG: Record<ShipClassId, { masts: number; tiers: number; bowsprit: boolean; castle: boolean }> = {
  light_skiff: { masts: 1, tiers: 1, bowsprit: false, castle: false },
  coastal_cutter: { masts: 2, tiers: 1, bowsprit: true, castle: true },
  storm_brig: { masts: 3, tiers: 2, bowsprit: true, castle: true },
  iron_frigate: { masts: 3, tiers: 3, bowsprit: true, castle: true },
  sovereign: { masts: 4, tiers: 3, bowsprit: true, castle: true },
};

function classConfig(c: ShipClassId, design?: ShipDesignId): HullConfig {
  const s = SHIP_CLASSES[c];
  return { length: s.length, beam: s.beam, guns: s.gunsPerSide, bowGuns: s.bowGuns, crew: s.crewCapacity, fishers: s.fishersAllowed, ...CLASS_RIG[c], ...(design ? {
    masts: Math.max(1, Math.min(4, CLASS_RIG[c].masts + SHIP_DESIGNS[design].mastDelta)),
    tiers: Math.min(CLASS_RIG[c].tiers + 1, SHIP_DESIGNS[design].tiers),
    castle: s.length >= 14 && SHIP_DESIGNS[design].castle,
    bowsprit: true,
  } : {}) };
}

/** Merchants: fat-bellied trader, distinct from every player class. */
const MERCHANT_CONFIG: HullConfig = { length: 22, beam: 8, masts: 2, tiers: 1, guns: 2, bowGuns: 1, bowsprit: true, castle: true, crew: 3, fishers: 0 };

// ───────── Geometry ─────────

interface SailSpec { geo: THREE.BufferGeometry; x: number; y: number; z: number; w: number; h: number }

interface ShipGeometry {
  cfg: HullConfig;
  hull: THREE.BufferGeometry;   // groups: 0 wood, 1 paint band, 2 deck
  spars: THREE.BufferGeometry;  // masts, yards, bowsprit
  rigging: THREE.BufferGeometry;
  fittings: THREE.BufferGeometry;
  windows: THREE.BufferGeometry | null;
  guns: THREE.BufferGeometry | null;
  carriages: THREE.BufferGeometry | null;
  sails: SailSpec[];
  jib: THREE.BufferGeometry | null;
  flagGeo: THREE.BufferGeometry;
  flagPos: THREE.Vector3;
  freeboard: number;
  draft: number;
  mastTop: number;
  mainSail: number;             // index into sails of the largest (main) sail
  masts: MastPoint[];
  /** Helm wheel + pedestal (centered at the origin; placed at `helm`), castle steps, and the station anchors (deck.ts). */
  wheel: THREE.BufferGeometry;
  steps: THREE.BufferGeometry | null;
  helm: HelmPoint;
  layout: DeckLayout;
}

/** Ship-local helm wheel placement: wheel center (x = 0) and radius. */
export interface HelmPoint { y: number; z: number; r: number }

/** Ship-local mast placement (z along the keel, base/top heights). */
export interface MastPoint { z: number; base: number; top: number }

/** Hull half-width profile, t = 0 at the stern .. 1 at the bow, as a fraction of beam/2. */
export function halfWidth(t: number): number {
  if (t <= 0.42) return 0.8 + 0.2 * Math.sin((t / 0.42) * Math.PI * 0.5);
  const u = (t - 0.42) / 0.58;
  return Math.pow(Math.max(0, 1 - u * u), 0.5);
}

/**
 * Hull cross-section constants used by buildHull — exported so hull-damage.ts (hole decals) conforms to exactly the
 * same faceted surface. Per station (t = i/stations): [w, gunwale] → [w, gunwale − band] → [w·waterlineTaper,
 * waterlineY] → [w·bilgeTaper, −draft·bilgeDepth] → [0, keel].
 */
export const HULL_SHAPE = {
  stations: 12,
  /** The deck mesh sits this far below the gunwale curve. */
  gunwaleAboveDeck: 0.18,
  waterlineY: 0.05,
  waterlineTaper: 0.95,
  bilgeTaper: 0.64,
  bilgeDepth: 0.7,
  /** Paint-band height below the gunwale. */
  band: (freeboard: number): number => Math.min(0.55, freeboard * 0.32),
} as const;

/** Walkable main-deck height (body-local y) at body-local z — the deck mesh sits 0.18 below the gunwale curve. */
function deckSurface(length: number, fb: number, localZ: number): number {
  const t = Math.max(0, Math.min(1, localZ / length + 0.5));
  return fb + 0.35 * fb * Math.pow(1 - t, 3) + 0.5 * fb * Math.pow(t, 3) - HULL_SHAPE.gunwaleAboveDeck;
}

function buildHull(cfg: HullConfig, freeboard: number, draft: number, deckY: (t: number) => number): THREE.BufferGeometry {
  const L = cfg.length, B = cfg.beam;
  const H = HULL_SHAPE;
  const NS = H.stations;
  const band = H.band(freeboard);
  type P = [number, number, number];
  const rings: P[][] = [];
  for (let s = 0; s <= NS; s++) {
    const t = s / NS;
    const z = -L / 2 + t * L;
    const w = (B / 2) * halfWidth(t);
    const dy = deckY(t);
    const ky = -draft * (t < 0.82 ? 0.85 + 0.15 * Math.min(1, t / 0.2) : 1 - ((t - 0.82) / 0.18) * 0.55);
    rings.push([[w, dy, z], [w, dy - band, z], [w * H.waterlineTaper, H.waterlineY, z], [w * H.bilgeTaper, -draft * H.bilgeDepth, z], [0, ky, z]]);
  }
  const groups: number[][] = [[], [], []];
  const tri = (g: number, a: P, b: P, c: P) => { groups[g].push(...a, ...b, ...c); };
  const mx = (p: P): P => [-p[0], p[1], p[2]];
  for (let s = 0; s < NS; s++) {
    for (let k = 0; k < 4; k++) {
      const a = rings[s][k], b = rings[s][k + 1], c = rings[s + 1][k], d = rings[s + 1][k + 1];
      const g = k === 0 ? 1 : 0;
      tri(g, a, c, d); tri(g, a, d, b);
      tri(g, mx(a), mx(d), mx(c)); tri(g, mx(a), mx(b), mx(d));
    }
    // Deck, slightly below the gunwale to suggest a bulwark.
    const a = rings[s][0], c = rings[s + 1][0];
    const dA: P = [a[0], a[1] - H.gunwaleAboveDeck, a[2]], dC: P = [c[0], c[1] - H.gunwaleAboveDeck, c[2]];
    tri(2, dA, mx(dA), mx(dC)); tri(2, dA, mx(dC), dC);
  }
  // Transom (flat stern) — fan around its centroid.
  const r0 = rings[0];
  const outline: P[] = [...r0, ...r0.slice(0, 4).reverse().map(mx)];
  const cy = outline.reduce((acc, p) => acc + p[1], 0) / outline.length;
  const center: P = [0, cy, r0[0][2]];
  for (let i = 0; i < outline.length - 1; i++) tri(0, center, outline[i], outline[i + 1]);
  tri(0, center, outline[outline.length - 1], outline[0]);

  // Raised stern castle (larger classes): a box merged into the wood group, deck-colored top via group 2.
  if (cfg.castle) {
    // Keep in sync with castleBox() (deck layout walkable top).
    const cl = L * 0.2, cw = B * 0.74, ch = Math.max(1, freeboard * 0.6);
    const box = new THREE.BoxGeometry(cw, ch, cl).toNonIndexed();
    box.translate(0, deckY(0.1) + ch / 2 - 0.2, -L / 2 + cl / 2 + 0.2);
    const p = box.getAttribute('position').array as Float32Array;
    // BoxGeometry face order: +x, -x, +y, -y, +z, -z (6 verts each when non-indexed).
    for (let f = 0; f < 6; f++) {
      const g = f === 2 ? 2 : f === 4 || f === 5 ? 1 : 0;
      for (let v = 0; v < 18; v++) groups[g].push(p[f * 18 + v]);
    }
    box.dispose();
  }

  const all = new Float32Array(groups[0].length + groups[1].length + groups[2].length);
  const geo = new THREE.BufferGeometry();
  let off = 0;
  groups.forEach((arr, gi) => {
    all.set(arr, off);
    geo.addGroup(off / 3, arr.length / 3, gi);
    off += arr.length;
  });
  geo.setAttribute('position', new THREE.BufferAttribute(all, 3));
  geo.computeVertexNormals();
  return surfaceUVs(geo);
}

function cylinderBetween(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg = 10): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
  const dir = new THREE.Vector3().subVectors(b, a).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  g.applyQuaternion(q);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/** Square sail: top edge at y=0 (the yard), hanging to y=-h, billowing toward +Z. */
function sailGeometry(w: number, h: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, 12, 10);
  g.translate(0, -h / 2, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / (w / 2);
    const y = -p.getY(i) / h;
    p.setZ(i, h * 0.16 * (1 - x * x * 0.85) * Math.sin(Math.PI * Math.min(1, y * 0.92 + 0.08)));
  }
  g.computeVertexNormals();
  return g;
}

const geoCache = new Map<string, ShipGeometry>();

/** Castle box dims — shared by buildHull (mesh) and the deck layout (walkable top). */
function castleBox(cfg: HullConfig, freeboard: number, deckY: (t: number) => number): CastleBox | null {
  if (!cfg.castle) return null;
  const L = cfg.length, cl = L * 0.2, ch = Math.max(1, freeboard * 0.6);
  return { z0: -L / 2 + 0.2, z1: -L / 2 + 0.2 + cl, halfW: (cfg.beam * 0.74) / 2, top: deckY(0.1) + ch - 0.2 };
}

/**
 * Deck fittings in body-local space: the spoked helm wheel on a pedestal (wheel plane faces fore/aft) and, on castle
 * hulls, the steps up to the castle top at the deck layout's stair spots.
 */
function fittingsGeometry(r: number, height: number, layout: DeckLayout, castle: CastleBox | null, deckAt: (z: number) => number): { wheel: THREE.BufferGeometry; steps: THREE.BufferGeometry | null } {
  const parts: THREE.BufferGeometry[] = [];
  const steps: THREE.BufferGeometry[] = [];
  if (castle) {
    for (const st of layout.stairs) {
      for (let k = 0; k < st.steps; k++) {
        const d = st.run / st.steps;
        const zc = castle.z1 + st.run - (k + 0.5) * d;
        const base = deckAt(zc) - 0.05;
        const top = castle.top - st.rise + (st.rise * (k + 1)) / st.steps;
        const b = new THREE.BoxGeometry(st.width, top - base, d);
        b.translate(st.x, (top + base) / 2, zc);
        steps.push(b);
      }
    }
  }
  parts.push(new THREE.TorusGeometry(r, Math.max(0.045, r * 0.08), 4, 12));
  for (let i = 0; i < 4; i++) {
    const sp = new THREE.BoxGeometry(r * 2.3, 0.06, 0.06);
    sp.rotateZ((i / 4) * Math.PI);
    parts.push(sp);
  }
  const hub = new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.2, 6);
  hub.rotateX(Math.PI / 2);
  parts.push(hub);
  const post = new THREE.BoxGeometry(0.2, height, 0.22);
  post.translate(0, -height / 2, 0.16);
  parts.push(post);
  const merge = (list: THREE.BufferGeometry[]) => {
    const g = mergeGeometries(list.map((p) => p.toNonIndexed()));
    list.forEach((p) => p.dispose());
    return g;
  };
  return { wheel: merge(parts), steps: steps.length ? merge(steps) : null };
}

/** Rails, hull wales, stern gallery and ratlines inspired by the reference vessels.
 * These are merged per hull and ride the same body transform as deck stations. */
function buildStructure(cfg: HullConfig, fb: number, deckY: (t: number) => number, castle: CastleBox | null) {
  const L = cfg.length, B = cfg.beam;
  const wood: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [];
  const box = (list: THREE.BufferGeometry[], w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); list.push(g);
  };
  const railHeight = Math.min(0.95, 0.55 + L * 0.012);
  // Follow the curved gunwale; the open rail sits outside all station anchors.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 24; i++) {
      const t0 = 0.025 + i / 24 * 0.94, t1 = 0.025 + (i + 1) / 24 * 0.94;
      const a = new THREE.Vector3(side * B / 2 * halfWidth(t0), deckY(t0) + railHeight, (t0 - 0.5) * L);
      const b = new THREE.Vector3(side * B / 2 * halfWidth(t1), deckY(t1) + railHeight, (t1 - 0.5) * L);
      wood.push(cylinderBetween(a, b, 0.075, 0.075, 5));
      if (i % 2 === 0) wood.push(cylinderBetween(new THREE.Vector3(a.x, deckY(t0) - 0.1, a.z), a, 0.065, 0.065, 5));
      // Two heavy horizontal hull ribs give the rounded body a layered wooden silhouette.
      for (const f of [0.32, 0.7]) {
        wood.push(cylinderBetween(new THREE.Vector3(a.x * 0.97, deckY(t0) * f, a.z), new THREE.Vector3(b.x * 0.97, deckY(t1) * f, b.z), 0.075 + L * 0.001, 0.075 + L * 0.001, 5));
      }
    }
  }
  if (castle) {
    const z = castle.z0 - 0.035, w = castle.halfW;
    // Stern gallery windows, timber mullions and a broad upper transom cap.
    const n = Math.max(3, Math.round(B * 0.65));
    for (let i = 0; i < n; i++) {
      const x = -w * 0.8 + (i / (n - 1)) * w * 1.6;
      box(glass, w * 1.25 / n, 0.5, 0.07, x, castle.top - 0.65, z);
      box(wood, 0.06, 0.62, 0.1, x, castle.top - 0.65, z - 0.03);
    }
    box(wood, w * 2.08, 0.18, 0.25, 0, castle.top, z);
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 5; i++) {
        const rz = castle.z0 + (castle.z1 - castle.z0) * i / 5;
        box(wood, 0.1, railHeight, 0.1, side * w, castle.top + railHeight / 2, rz);
      }
      box(wood, 0.14, 0.14, castle.z1 - castle.z0, side * w, castle.top + railHeight, (castle.z0 + castle.z1) / 2);
    }
    box(wood, w * 2, 0.14, 0.14, 0, castle.top + railHeight, castle.z0);
    for (let i = -3; i <= 3; i++) box(wood, 0.09, railHeight, 0.09, i / 3 * w, castle.top + railHeight / 2, castle.z0);
  }
  if (!castle) {
    // Close the starter ship stern at the same height as its side rails.
    const z = -L / 2, w = B / 2 * halfWidth(0), y = deckY(0);
    box(wood, w * 2, 0.3, 0.16, 0, y + 0.1, z);
    box(wood, w * 2 + 0.12, 0.14, 0.16, 0, y + railHeight, z);
    for (let i = -3; i <= 3; i++) box(wood, 0.1, railHeight, 0.12, i / 3 * w, y + railHeight / 2, z);
  }
  // Rope ladders climb the outer shrouds, with individually readable rungs.
  const mastLayout = MAST_LAYOUT[cfg.masts];
  mastLayout.z.forEach((zf, mi) => {
    const z = zf * L, base = deckY(zf + 0.5) - 0.2;
    const h = (3.5 + L * 0.78) * mastLayout.h[mi] * 0.85;
    for (const side of [-1, 1]) for (let y = 0.6; y < h; y += 0.55) {
      const f = 1 - y / h;
      const x = side * B * 0.38 * f;
      wood.push(cylinderBetween(new THREE.Vector3(x, base + y, z - 0.55 * f), new THREE.Vector3(x, base + y, z + 0.55 * f), 0.018, 0.018, 4));
    }
  });
  const merge = (parts: THREE.BufferGeometry[]) => {
    const result = mergeGeometries(parts.map(p => p.toNonIndexed()));
    parts.forEach(p => p.dispose()); return result;
  };
  return { wood: merge(wood), windows: glass.length ? merge(glass) : null };
}

function buildShipGeometry(cfg: HullConfig): ShipGeometry {
  const L = cfg.length, B = cfg.beam;
  const freeboard = hullFreeboard(L);
  const draft = 0.55 + B * 0.16;
  const deckY = (t: number) => freeboard + 0.35 * freeboard * Math.pow(1 - t, 3) + 0.5 * freeboard * Math.pow(t, 3);
  const hull = buildHull(cfg, freeboard, draft, deckY);

  const spars: THREE.BufferGeometry[] = [];
  const rigging: THREE.BufferGeometry[] = [];
  const sails: SailSpec[] = [];
  const layout = MAST_LAYOUT[cfg.masts];
  const mainH = 3.5 + L * 0.78;
  const mastR = 0.15 + L * 0.007;
  let mastTop = 0;
  let flagPos = new THREE.Vector3();
  let mainSail = 0;
  let mainArea = 0;
  let foreTop = new THREE.Vector3();
  let foreBase = new THREE.Vector3();
  const masts: MastPoint[] = [];

  layout.z.forEach((zf, mi) => {
    const z = zf * L;
    const t = z / L + 0.5;
    const base = deckY(t) - 0.2;
    const h = mainH * layout.h[mi];
    const top = base + h;
    masts.push({ z, base, top });
    // Shrouds brace each mast; shared merged geometry adds one draw call per ship.
    for (const side of [-1, 1]) for (const offset of [-0.55, 0.55]) {
      rigging.push(cylinderBetween(new THREE.Vector3(side * B * 0.38, base + 0.12, z + offset), new THREE.Vector3(0, top - h * 0.15, z), 0.022, 0.022, 4));
    }
    spars.push(cylinderBetween(new THREE.Vector3(0, base, z), new THREE.Vector3(0, top, z), mastR, mastR * 0.55));
    if (top > mastTop) { mastTop = top; flagPos = new THREE.Vector3(0, top, z); }
    if (mi === 0) { foreTop = new THREE.Vector3(0, base + h * 0.82, z); foreBase = new THREE.Vector3(0, base + 1.2, z); }

    const sailBottom = base + 1.4 + L * 0.03;
    const sailTop = top - 0.5;
    const weights = TIER_WEIGHTS[cfg.tiers];
    let yCursor = sailTop;
    const span = sailTop - sailBottom;
    // Upper tiers first (top-down), narrower.
    for (let ti = cfg.tiers - 1; ti >= 0; ti--) {
      const sh = span * weights[ti];
      const sw = (B * 1.3 + 0.6) * Math.pow(0.82, ti) * (0.85 + 0.15 * layout.h[mi]);
      const yard = yCursor;
      const zs = z + mastR + 0.12;
      spars.push(cylinderBetween(new THREE.Vector3(-sw * 0.54, yard, zs - 0.05), new THREE.Vector3(sw * 0.54, yard, zs - 0.05), mastR * 0.45, mastR * 0.45, 5));
      const idx = sails.length;
      sails.push({ geo: sailGeometry(sw, sh * 0.96), x: 0, y: yard, z: zs, w: sw, h: sh * 0.96 });
      if (sw * sh > mainArea) { mainArea = sw * sh; mainSail = idx; }
      yCursor -= sh;
    }
  });

  let jib: THREE.BufferGeometry | null = null;
  if (cfg.bowsprit) {
    const bowY = deckY(1);
    const a = new THREE.Vector3(0, bowY - 0.1, L / 2 - 0.4);
    const tip = new THREE.Vector3(0, bowY + L * 0.07, L / 2 + L * 0.24);
    spars.push(cylinderBetween(a, tip, mastR * 0.7, mastR * 0.4, 5));
    const jg = new THREE.BufferGeometry();
    const top = foreTop.clone().lerp(foreBase, 0.05);
    const low = new THREE.Vector3(0, foreBase.y + 0.6, (foreBase.z + L / 2) * 0.5 + L * 0.02);
    jg.setAttribute('position', new THREE.Float32BufferAttribute([tip.x, tip.y, tip.z, top.x, top.y, top.z, low.x, low.y, low.z], 3));
    jg.setAttribute('uv', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0], 2));
    jg.computeVertexNormals();
    jib = jg;
  }

  let guns: THREE.BufferGeometry | null = null;
  let carriages: THREE.BufferGeometry | null = null;
  const carriageParts: THREE.BufferGeometry[] = [];
  const gunInfo: HullInfo['guns'] = [];
  const bowInfo: HullInfo['bowGuns'] = [];
  if (cfg.guns > 0 || cfg.bowGuns > 0) {
    const parts: THREE.BufferGeometry[] = [];
    const gr = 0.19 + B * 0.018;
    const gl = 0.9 + B * 0.06;
    for (let i = 0; i < cfg.guns; i++) {
      const t = cfg.guns === 1 ? 0.45 : 0.22 + (i / (cfg.guns - 1)) * 0.5;
      const z = -L / 2 + t * L;
      const w = (B / 2) * halfWidth(t);
      const y = deckY(t) + gr * 0.6;
      gunInfo.push({ z, inboard: w - 0.3, r: gr });
      for (const side of [1, -1]) {
        // Raised trunnion mount and muzzle collar make each battery readable from the sailing camera.
        const mount = new THREE.BoxGeometry(0.52, 0.28, gr * 2.4);
        mount.translate(side * (w - 0.3), y - gr, z);
        carriageParts.push(mount);
        for (const dz of [-gr * 0.9, gr * 0.9]) {
          const wheel = new THREE.CylinderGeometry(gr * 0.55, gr * 0.55, 0.12, 8);
          wheel.rotateZ(Math.PI / 2);
          wheel.translate(side * (w - 0.3), y - gr * 1.15, z + dz);
          carriageParts.push(wheel);
        }
        const collar = new THREE.TorusGeometry(gr * 0.86, gr * 0.18, 6, 12);
        collar.rotateY(Math.PI / 2);
        collar.translate(side * (w + gl * 0.5), y, z);
        parts.push(collar);
        parts.push(cylinderBetween(new THREE.Vector3(side * (w - 0.3), y, z), new THREE.Vector3(side * (w + gl * 0.5), y, z), gr, gr * 0.85, 12));
      }
    }
    for (let i = 0; i < cfg.bowGuns; i++) {
      const x = cfg.bowGuns === 1 ? 0 : (i / (cfg.bowGuns - 1) - 0.5) * B * 0.35;
      const y = deckY(0.9) + 0.15;
      const z = L * 0.36;
      const mount = new THREE.BoxGeometry(gr * 2.4, 0.25, gl * 0.75);
      mount.translate(x, y - gr, z);
      carriageParts.push(mount);
      bowInfo.push({ x, z0: z - gl * 0.5, z1: z + gl * 0.6, r: gr });
      parts.push(cylinderBetween(new THREE.Vector3(x, y, z - gl * 0.5), new THREE.Vector3(x, y, z + gl * 0.6), gr, gr * 0.85, 12));
    }
    carriages = carriageParts.length ? mergeGeometries(carriageParts.map(p => p.toNonIndexed())) : null;
    carriageParts.forEach(p => p.dispose());
    guns = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    parts.forEach((p) => p.dispose());
  }

  const ropeGeo = mergeGeometries(rigging.map((p) => p.toNonIndexed()));
  rigging.forEach((p) => p.dispose());
  const sparGeo = mergeGeometries(spars.map((p) => p.toNonIndexed()));
  spars.forEach((p) => p.dispose());
  const fw = 1.3 + L * 0.05;
  const flagGeo = new THREE.PlaneGeometry(fw, fw * 0.62, 3, 1);
  flagGeo.rotateY(Math.PI / 2);
  flagGeo.translate(0, -fw * 0.31, fw / 2);

  // Helm wheel (same spot as the sabotage indicator & helm sparks: -0.36 L), on the castle top when there is one.
  const castle = castleBox(cfg, freeboard, deckY);
  const deckAt = (z: number) => deckSurface(L, freeboard, z);
  const hz = -L * 0.36;
  const standY = castle && hz < castle.z1 ? castle.top : deckAt(hz);
  const wr = 0.45 + L * 0.005;
  const wheelLift = 1.12 + wr * 0.25;
  const helm: HelmPoint = { y: standY + wheelLift, z: hz, r: wr };
  const deckLayout = buildDeckLayout({
    length: L, beam: B, deckAt, halfBeamAt: (z) => (B / 2) * halfWidth(Math.max(0, Math.min(1, z / L + 0.5))),
    masts: masts.map((m) => ({ z: m.z, r: mastR })), guns: gunInfo, bowGuns: bowInfo, castle,
    wheel: { z: hz, r: wr }, fishers: cfg.fishers, capacity: cfg.crew,
  });
  const structure = buildStructure(cfg, freeboard, deckY, castle);
  const { wheel, steps } = fittingsGeometry(wr, wheelLift, deckLayout, castle, deckAt);

  return {
    cfg, hull, spars: sparGeo, rigging: ropeGeo, fittings: structure.wood, windows: structure.windows, guns, carriages, sails, jib, flagGeo, flagPos, freeboard, draft, mastTop, mainSail, masts, wheel, steps, helm, layout: deckLayout,
  };
}

function shipGeometry(key: string, cfg: HullConfig): ShipGeometry {
  let g = geoCache.get(key);
  if (!g) { g = buildShipGeometry(cfg); geoCache.set(key, g); }
  return g;
}

// ───────── Materials ─────────

export type ShipLook =
  | { kind: 'faction'; faction: FactionId }
  | { kind: 'npc' }
  | { kind: 'merchant' }
  | { kind: 'neutral' };

interface LookMaterials {
  hull: THREE.Material[];
  spar: THREE.Material;
  metal: THREE.Material;
  sail: THREE.Material;
  flag: THREE.Material;
}

const matCache = new Map<string, LookMaterials>();
const ropeMaterial = new THREE.MeshStandardMaterial({ color: '#85725a', roughness: 1 });
const lambert = (color: THREE.ColorRepresentation, extra: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });

function lookKey(l: ShipLook): string { return l.kind === 'faction' ? `f:${l.faction}` : l.kind; }

function lookMaterials(l: ShipLook, design?: ShipDesignId): LookMaterials {
  const key = lookKey(l) + '|' + (design ?? '-');
  const hit = matCache.get(key);
  if (hit) return hit;
  let sail: THREE.Color, band: THREE.Color, flag: THREE.Color, hullWood = new THREE.Color(PALETTE.wood);
  let sailEmissive = new THREE.Color(0x000000);
  switch (l.kind) {
    case 'faction': {
      const fc = new THREE.Color(FACTIONS[l.faction].color);
      sail = new THREE.Color(PALETTE.canvas).lerp(fc, 0.85);
      band = fc.clone().multiplyScalar(0.8);
      flag = fc;
      break;
    }
    case 'npc':
      sail = new THREE.Color(PALETTE.npcSail); band = new THREE.Color(PALETTE.npcBand); flag = new THREE.Color(PALETTE.npcFlag);
      hullWood = new THREE.Color(PALETTE.woodDark);
      break;
    case 'merchant':
      sail = new THREE.Color(PALETTE.merchantSail); band = new THREE.Color(PALETTE.merchantBand); flag = new THREE.Color(PALETTE.gold);
      hullWood = new THREE.Color('#7a4f2a');
      sailEmissive = new THREE.Color('#fff6dc').multiplyScalar(0.35);
      break;
    default:
      sail = new THREE.Color(PALETTE.canvas); band = new THREE.Color('#7a2e22'); flag = new THREE.Color(PALETTE.canvas);
  }
  if (design) {
    const style = SHIP_DESIGNS[design];
    sail = new THREE.Color(style.sail); band = new THREE.Color(style.trim); hullWood = new THREE.Color(style.hull);
  }
  // Patterned designs: the colour lives in a small pattern texture (white material colour); the canvas bump keeps the weave.
  const style = design ? shipDesign(design) : null;
  const patterned = style?.pattern && style.accent ? sailPatternTexture(style.pattern, style.sail, style.accent) : null;
  const sailMaps = patterned ? { map: patterned, bumpMap: surfaceMaps('canvas').bumpMap } : surfaceMaps('canvas');
  const sailColor = patterned ? new THREE.Color('#ffffff') : sail;
  const m: LookMaterials = {
    hull: [woodMaterial(hullWood), woodMaterial(band), woodMaterial('#c4a578')],
    spar: woodMaterial('#79604a'),
    metal: new THREE.MeshStandardMaterial({ color: '#565b5c', metalness: 0.72, roughness: 0.38 }),
    // A touch of self-illumination keeps backlit (sun-behind) sails readable, like light through canvas.
    sail: new THREE.MeshStandardMaterial({ color: sailColor, ...sailMaps, roughness: 0.96, bumpScale: 0.018, emissive: sailEmissive.add(sail.clone().multiplyScalar(0.18)), side: THREE.DoubleSide }),
    flag: new THREE.MeshStandardMaterial({ color: flag, ...surfaceMaps('canvas'), roughness: 0.94, bumpScale: 0.01, side: THREE.DoubleSide, emissive: flag.clone().multiplyScalar(0.15) }),
  };
  matCache.set(key, m);
  return m;
}

/**
 * Sail motif for patterned designs as a tiny DataTexture (node-safe, like the tatter field): `base` canvas with an `accent`
 * motif. UV: u across the sail, v = 0 at the free bottom edge. Cached per pattern + colours.
 */
const patternCache = new Map<string, THREE.DataTexture>();
export function sailPatternTexture(pattern: SailPattern, base: string, accent: string): THREE.DataTexture {
  const key = `${pattern}|${base}|${accent}`;
  const hit = patternCache.get(key);
  if (hit) return hit;
  const S = 64;
  const a = new THREE.Color(base), b = new THREE.Color(accent);
  const data = new Uint8Array(S * S * 4);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const u = (i + 0.5) / S, v = (j + 0.5) / S;
      let on = false;
      switch (pattern) {
        case 'stripes': on = Math.floor(v * 6) % 2 === 1; break;
        case 'band': on = Math.abs(v - 0.5) < 0.14; break;
        case 'cross': on = Math.abs(u - v) < 0.09 || Math.abs(u + v - 1) < 0.09; break;
        case 'chevron': { const d = v - (0.35 + Math.abs(u - 0.5) * 0.9); on = d > 0 && d < 0.2; break; }
        case 'quarters': on = (u < 0.5) !== (v < 0.5); break;
      }
      const c = on ? b : a;
      // A faint weave tint so flat colour still reads as canvas.
      const shade = 0.94 + 0.06 * (((i * 7 + j * 13) % 5) / 4);
      const k = (j * S + i) * 4;
      data[k] = Math.round(Math.min(1, c.r * shade) * 255);
      data[k + 1] = Math.round(Math.min(1, c.g * shade) * 255);
      data[k + 2] = Math.round(Math.min(1, c.b * shade) * 255);
      data[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  // THREE.Color holds linear values: the bytes above are linear, so leave the colour space linear.
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  patternCache.set(key, tex);
  return tex;
}

const cabinGlass = new THREE.MeshStandardMaterial({ color: '#193c43', metalness: 0.35, roughness: 0.28, emissive: '#a47e39', emissiveIntensity: 0.18 });

let goldMat: THREE.MeshStandardMaterial | null = null;
export function goldMaterial(): THREE.MeshStandardMaterial {
  if (!goldMat) goldMat = new THREE.MeshStandardMaterial({ color: PALETTE.gold, metalness: 0.72, roughness: 0.3, emissive: new THREE.Color(PALETTE.gold).multiplyScalar(0.12) });
  return goldMat;
}

let ringGeo: THREE.RingGeometry | null = null;
let ringMat: THREE.MeshBasicMaterial | null = null;

// ───────── Torn sails (v4, ShipPublic.sailDamage) ─────────
// One tiny shared "tear order" field per variant (DataTexture, node-safe): each texel holds the tatter level at which it
// is cut away. A per-ship sail material uses it as alphaMap with alphaTest = sailDamage·TATTER_MAX, so the free bottom
// and side edges fray first, then holes open and grow. One discard per sail fragment — cheap on every quality level.

/** alphaTest at sailDamage = 1 (≈ how much of the field is cut away when fully shredded). */
const TATTER_MAX = 0.5;
const TATTER_SIZE = 64;
const tatterTex: (THREE.DataTexture | null)[] = [null, null];

function tatterTexture(variant: number): THREE.DataTexture {
  const hit = tatterTex[variant];
  if (hit) return hit;
  let seed = 0x9e3779b9 ^ (variant * 0x85ebca6b);
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const blobs = Array.from({ length: 11 }, () => ({ u: 0.15 + rnd() * 0.7, v: 0.12 + rnd() * 0.7, r: 0.06 + rnd() * 0.1, a: 0.06 + rnd() * 0.42 }));
  const S = TATTER_SIZE;
  const data = new Uint8Array(S * S * 4);
  // Edge raggedness: a few sine octaves along each free edge.
  const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const u = (i + 0.5) / S, v = (j + 0.5) / S; // v = 0 is the bottom (free) edge; the yard (v = 1) never frays
      const jag = 0.5 + 0.25 * Math.sin(u * 23 + ph[0]) + 0.15 * Math.sin(u * 57 + ph[1]) + 0.1 * Math.sin(v * 41 + ph[2]);
      let f = 0.02 + Math.min(v * 1.5, Math.min(u, 1 - u) * 2.2) * (0.8 + 0.4 * jag);
      for (const b of blobs) {
        const d = Math.hypot((u - b.u) * 1.2, v - b.v) / b.r;
        f = Math.min(f, b.a + d * 0.32 * (0.85 + 0.3 * jag));
      }
      f = Math.max(0, Math.min(1, f + (rnd() - 0.5) * 0.03));
      const k = (j * S + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = data[k + 3] = Math.round(f * 255);
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  tatterTex[variant] = tex;
  return tex;
}

/** The tear field on the second UV set (model sails carry a planar `uv1`; their `uv` belongs to the emblem). */
const tatterTexUv1: (THREE.DataTexture | null)[] = [null, null];
function tatterTextureUv1(variant: number): THREE.DataTexture {
  let t = tatterTexUv1[variant];
  if (!t) { t = tatterTexture(variant).clone(); t.channel = 1; t.needsUpdate = true; tatterTexUv1[variant] = t; }
  return t;
}

// ───────── Ship visual ─────────

/** Sail level → (height scale, billow scale). 0 = furled against the yard. */
const SAIL_SHAPE = [[0.1, 0.2], [0.5, 0.65], [0.78, 0.85], [1, 1], [1, 1.06], [1, 1.12]] as const;

export class ShipVisual {
  /** World placement: position on the sea plane, rotation.y = heading. */
  readonly root = new THREE.Group();
  /** Bob / roll / flood / sink transform. */
  readonly body = new THREE.Group();
  readonly length: number;
  readonly beam: number;
  readonly freeboard: number;
  readonly draft: number;
  readonly mastTop: number;
  readonly masts: readonly MastPoint[];
  /**
   * Deck-crew layer (K3): a sibling of `body` that mirrors its bob/roll/flood/sink transform every animate(), so
   * figures ride the ship exactly like body children — but stay outside the body's MaterialFader (characters fade
   * themselves via Character.setFade).
   */
  readonly deck = new THREE.Group();
  /** Station anchors for this hull (ship-body-local). */
  readonly layout: DeckLayout;
  /** Helm wheel center (ship-body-local) and radius. */
  readonly helm: HelmPoint;
  private wheel: THREE.Mesh;
  private fader: MaterialFader;
  private helmMark: { root: THREE.Group; glow: THREE.Sprite; wheel: THREE.Mesh } | null = null;
  private sails: THREE.Mesh[] = [];
  private sailMat: THREE.Material;
  /** Per-ship torn-sail materials (two tear patterns, alternating by sail), only while sailDamage > 0. */
  private tatterMats: THREE.MeshLambertMaterial[] | null = null;
  private tatter = 0;
  private jib: THREE.Mesh | null = null;
  private flag: THREE.Mesh;
  private ring: THREE.Mesh | null = null;
  private extras: THREE.Object3D[] = [];
  private sailLevel = 3;
  private sailTarget = 3;
  /** 0..1: how calm the hull rides (1 = moored alongside a pier: far less pitch, roll and bob). */
  private calm = 0;
  private calmTarget = 0;
  private bobY = 0;
  private pitch = 0;
  private roll = 0;
  /** Smoothed `heel` argument of animate() (turn heel + list), so `motion` can report wave-only roll. */
  private heelS = 0;
  private waterS = 0;
  private phase = Math.random() * 10;
  private first = true;
  /** Blender model (ship-models.ts) shown instead of the procedural meshes once loaded; null = procedural ship. */
  private model: (ShipModelInstance & { def: ShipModelDef; scale: number }) | null = null;
  /** Procedural meshes hidden while a model is shown (kept: they are the fallback and carry no per-instance cost). */
  private procedural: THREE.Object3D[] = [];
  /** Per-ship torn-sail clones of the model's sail materials (keyed by the shared original). */
  private modelTatter: Map<THREE.Material, THREE.Material> | null = null;
  /** Crew layer lift (deck-local y) so figures stand on the model's deck instead of the procedural one. */
  private deckLift = 0;
  private damageHostValue: HullDamageHost = this;
  private disposed = false;

  constructor(geoKey: string, cfg: HullConfig, look: ShipLook, design?: ShipDesignId) {
    const g = shipGeometry(geoKey, cfg);
    const m = lookMaterials(look, design);
    this.length = cfg.length; this.beam = cfg.beam;
    this.freeboard = g.freeboard; this.draft = g.draft; this.mastTop = g.mastTop;
    this.masts = g.masts;
    this.layout = g.layout;
    this.helm = g.helm;
    this.fader = new MaterialFader(this.body);
    this.sailMat = m.sail;

    this.body.add(new THREE.Mesh(g.hull, m.hull));
    this.body.add(new THREE.Mesh(g.spars, m.spar));
    this.body.add(new THREE.Mesh(g.rigging, ropeMaterial));
    this.body.add(new THREE.Mesh(g.fittings, m.spar));
    if (g.windows) this.body.add(new THREE.Mesh(g.windows, cabinGlass));
    if (g.guns) this.body.add(new THREE.Mesh(g.guns, m.metal));
    if (g.carriages) this.body.add(new THREE.Mesh(g.carriages, m.spar));
    for (const s of g.sails) {
      const mesh = new THREE.Mesh(s.geo, m.sail);
      mesh.position.set(s.x, s.y, s.z);
      this.sails.push(mesh);
      this.body.add(mesh);
    }
    if (g.jib) { this.jib = new THREE.Mesh(g.jib, m.sail); this.body.add(this.jib); }
    this.flag = new THREE.Mesh(g.flagGeo, m.flag);
    this.flag.position.copy(g.flagPos);
    this.body.add(this.flag);
    this.wheel = new THREE.Mesh(g.wheel, m.spar);
    this.wheel.position.set(0, g.helm.y, g.helm.z);
    this.body.add(this.wheel);
    if (g.steps) this.body.add(new THREE.Mesh(g.steps, m.hull[2]));

    if (look.kind === 'merchant') this.addMerchantDressing(g);
    this.body.traverse((object) => { if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; } });
    this.root.add(this.body);
    this.deck.name = 'deck-crew';
    this.root.add(this.deck);

    const modelDef = shipModel(design);
    if (modelDef) {
      this.procedural = [...this.body.children];
      const now = shipModelNow(design!);
      if (now) this.attachModel(now, modelDef);
      else if (now === undefined) void loadShipModel(design!).then(() => {
        if (this.disposed) return;
        const inst = shipModelNow(design!);
        if (inst) this.attachModel(inst, modelDef);
      });
    }
  }

  /** True once a Blender model replaced the procedural meshes. */
  get hasModel(): boolean { return this.model !== null; }

  /**
   * What HullDamage should conform hole decals to: the procedural hull, or (once a model is shown) a hull of the
   * model's scaled beam and deck height. Changes once when the model attaches (entities.ts rebuilds HullDamage).
   */
  get damageHost(): HullDamageHost { return this.damageHostValue; }

  private attachModel(inst: ShipModelInstance, def: ShipModelDef): void {
    const scale = shipModelScale(def, this.length);
    inst.root.scale.setScalar(scale);
    this.model = { ...inst, def, scale };
    for (const o of this.procedural) o.visible = false;
    this.body.add(inst.root);
    // Crew stand on the model's main deck (midships): lift the crew layer by the difference to the procedural deck.
    const modelDeck = def.deckY * scale + def.transform.lift;
    this.deckLift = modelDeck - this.deckAt(0);
    // Hole decals: a procedural-profile hull with the model's beam and freeboard (model hulls are slimmer).
    const beam = def.hullBeam * scale;
    const freeboard = modelDeck + HULL_SHAPE.gunwaleAboveDeck;
    const body = this.body, length = this.length, masts = this.masts, lift = this.deckLift;
    this.damageHostValue = {
      body, length, beam, freeboard, draft: 0.55 + beam * 0.16, masts,
      halfBeamAt: (z) => (beam / 2) * halfWidth(Math.max(0, Math.min(1, z / length + 0.5))),
      deckAt: (z) => this.deckAt(z) + lift,
    };
    // Re-apply a partial fade so the model's materials are swapped too.
    const a = this.fader.alpha;
    if (a < 1) { this.fader.set(1); this.fader.set(a); }
    if (this.tatter > 0.002) { const t = this.tatter; this.tatter = 0; this.setSailTatter(t); }
  }

  static forClass(shipClass: ShipClassId, look: ShipLook, design?: ShipDesignId): ShipVisual {
    const selected = isShipDesign(design) ? design : undefined;
    return new ShipVisual(shipClass + '|' + (selected ?? '-'), classConfig(shipClass, selected), look, selected);
  }

  static merchant(): ShipVisual {
    const v = new ShipVisual('merchant', MERCHANT_CONFIG, { kind: 'merchant' });
    v.setSail(3, true);
    return v;
  }

  private addMerchantDressing(g: ShipGeometry): void {
    const main = this.sails[g.mainSail];
    const spec = g.sails[g.mainSail];
    const r = Math.min(spec.w, spec.h) * 0.26;
    const coinGeo = new THREE.CylinderGeometry(r, r, 0.2, 20);
    coinGeo.rotateX(Math.PI / 2);
    const coin = new THREE.Mesh(coinGeo, goldMaterial());
    coin.position.set(0, -spec.h * 0.5, spec.h * 0.16 + 0.12);
    main.add(coin);
    // Floating spinning coin beacon above the masthead + soft glow, so merchants read from afar.
    const beaconGeo = new THREE.CylinderGeometry(1.8, 1.8, 0.35, 24);
    beaconGeo.rotateX(Math.PI / 2);
    const beacon = new THREE.Mesh(beaconGeo, goldMaterial());
    beacon.position.set(0, g.mastTop + 5, 0);
    beacon.name = 'beacon';
    this.body.add(beacon);
    this.extras.push(beacon);
    const glow = additiveSprite(glowTexture(), '#ffe9a8', 0.45);
    glow.scale.setScalar(this.length * 2.4);
    glow.position.set(0, g.mastTop * 0.55, 0);
    this.body.add(glow);
    const beaconGlow = additiveSprite(glowTexture(), PALETTE.gold, 0.7);
    beaconGlow.scale.setScalar(9);
    beaconGlow.position.copy(beacon.position);
    this.body.add(beaconGlow);
  }

  /** Deck surface height (body-local y) at body-local z. Mirrors buildShipGeometry's deck curve. */
  deckAt(localZ: number): number {
    return deckSurface(this.length, this.freeboard, localZ);
  }

  /** Hull half-width (m) at body-local z, at the waterline-ish widest band. */
  halfBeamAt(localZ: number): number {
    const t = Math.max(0, Math.min(1, localZ / this.length + 0.5));
    return (this.beam / 2) * halfWidth(t);
  }

  /** Moored (or mooring) at a pier: ride calmly. */
  setMoored(on: boolean): void { this.calmTarget = on ? 1 : 0; }

  /** Opacity of the whole ship (interest-range fade). Swaps to private material clones while < 1. */
  setFade(alpha: number): void {
    this.fader.set(alpha);
    if (this.ring) this.ring.visible = alpha > 0.5;
  }

  /** Damaged-helm indicator (sabotage 'helm'): a red-glowing wheel on the stern deck. */
  setHelmDamaged(on: boolean, t: number): void {
    if (on && !this.helmMark) {
      const root = new THREE.Group();
      const r = this.helm.r * 1.08;
      const wheelGeo = new THREE.TorusGeometry(r, r * 0.12, 4, 10);
      const wheel = new THREE.Mesh(wheelGeo, lambert('#3a2414', { emissive: new THREE.Color('#ff3b1f'), emissiveIntensity: 0.6 }));
      wheel.position.set(0, this.helm.y, this.helm.z);
      this.wheel.visible = false;
      root.add(wheel);
      const glow = additiveSprite(glowTexture(), '#ff4a2a', 0.8);
      glow.userData.selfFade = true;
      glow.scale.setScalar(r * 7);
      glow.position.copy(wheel.position);
      root.add(glow);
      this.body.add(root);
      this.helmMark = { root, glow, wheel };
    } else if (!on && this.helmMark) {
      this.helmMark.root.removeFromParent();
      this.helmMark.wheel.geometry.dispose();
      (this.helmMark.wheel.material as THREE.Material).dispose();
      (this.helmMark.glow.material as THREE.Material).dispose();
      this.helmMark = null;
      this.wheel.visible = !this.model;
    }
    if (this.helmMark) {
      // Jerky, broken wobble + pulsing glow.
      this.helmMark.wheel.rotation.z = Math.sin(t * 7) * 0.5 + Math.sin(t * 2.3) * 0.8;
      (this.helmMark.glow.material as THREE.SpriteMaterial).opacity = (0.45 + 0.4 * Math.abs(Math.sin(t * 4))) * this.fader.alpha;
    }
  }

  /** Gold pulsing ring on the water marking the player's own ship. */
  setHighlight(on: boolean): void {
    if (on && !this.ring) {
      if (!ringGeo) ringGeo = new THREE.RingGeometry(0.92, 1, 48).rotateX(-Math.PI / 2);
      if (!ringMat) ringMat = new THREE.MeshBasicMaterial({ color: PALETTE.ownHighlight, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      this.ring = new THREE.Mesh(ringGeo, ringMat);
      this.ring.scale.set(this.beam * 1.6, 1, this.length * 0.85);
      this.ring.position.y = 0.4;
      this.ring.renderOrder = 3;
      this.root.add(this.ring);
    } else if (!on && this.ring) {
      this.root.remove(this.ring);
      this.ring = null;
    }
  }

  /**
   * Torn sails (v4): 0..1 (hull-damage.ts sailTatter(ship)). Frays the free edges, then cuts growing holes. The jib is
   * left whole. Material swaps wait while the ship is mid-fade (the MaterialFader owns the materials then).
   */
  setSailTatter(amount: number): void {
    const t = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    if (Math.abs(t - this.tatter) < 0.002 && (t > 0) === (this.tatterMats !== null)) return;
    if (this.fader.alpha < 1) return;
    this.tatter = t;
    if (this.model) this.setModelTatter(t);
    if (t <= 0.002) {
      if (this.tatterMats) {
        for (const s of this.sails) s.material = this.sailMat;
        for (const m of this.tatterMats) m.dispose();
        this.tatterMats = null;
      }
      return;
    }
    if (!this.tatterMats) {
      const base = this.sailMat as THREE.MeshLambertMaterial;
      this.tatterMats = [0, 1].map((v) => {
        const m = base.clone();
        m.alphaMap = tatterTexture(v);
        m.alphaTest = 0.01;
        return m;
      });
      this.sails.forEach((s, i) => { s.material = this.tatterMats![i % 2]; });
    }
    for (const m of this.tatterMats) m.alphaTest = Math.max(0.01, t * TATTER_MAX);
  }

  /** Torn sails on a model: per-ship clones of its sail materials with the tear field on the planar `uv1` set. */
  private setModelTatter(t: number): void {
    const model = this.model!;
    if (t <= 0.002) {
      if (this.modelTatter) {
        const back = new Map([...this.modelTatter].map(([orig, clone]) => [clone, orig]));
        for (const m of model.sailMeshes) m.material = back.get(m.material as THREE.Material) ?? m.material;
        for (const c of this.modelTatter.values()) c.dispose();
        this.modelTatter = null;
      }
      return;
    }
    if (!this.modelTatter) {
      this.modelTatter = new Map();
      model.sailMeshes.forEach((mesh, i) => {
        const orig = mesh.material as THREE.Material;
        const key = orig;
        let c = this.modelTatter!.get(key);
        if (!c) {
          c = orig.clone();
          (c as THREE.MeshStandardMaterial).alphaMap = tatterTextureUv1(i % 2);
          c.alphaTest = 0.01;
          this.modelTatter!.set(key, c);
        }
        mesh.material = c;
      });
    }
    for (const c of this.modelTatter.values()) c.alphaTest = Math.max(0.01, t * TATTER_MAX);
  }

  setSail(level: number, immediate = false): void {
    this.sailTarget = level;
    if (immediate) this.sailLevel = level;
  }

  /**
   * Per-frame animation.
   * @param t       global time (s), @param dt frame delta (s)
   * @param water   0..1 flooding, @param sinkP 0..1 sinking animation progress, @param heel extra roll (turning)
   */
  animate(t: number, dt: number, water: number, sinkP: number, heel: number): void {
    // Sails ease toward their target level.
    const k = 1 - Math.exp(-dt * 2.5);
    this.sailLevel += (this.sailTarget - this.sailLevel) * k;
    const lv = Math.max(0, Math.min(SAIL_SHAPE.length - 1, this.sailLevel));
    const i0 = Math.floor(lv), i1 = Math.min(SAIL_SHAPE.length - 1, i0 + 1), f = lv - i0;
    const sy = SAIL_SHAPE[i0][0] + (SAIL_SHAPE[i1][0] - SAIL_SHAPE[i0][0]) * f;
    const sz = SAIL_SHAPE[i0][1] + (SAIL_SHAPE[i1][1] - SAIL_SHAPE[i0][1]) * f;
    const flutter = 1 + Math.sin(t * 2.3 + this.phase) * 0.04 * sz;
    for (const s of this.sails) s.scale.set(1, sy, sz * flutter);
    if (this.jib) { const js = Math.min(1, lv / 1.5); this.jib.visible = js > 0.08 && !this.model; this.jib.scale.setScalar(Math.max(0.05, js)); }
    if (this.model) {
      // Model space: square sails billow fore-and-aft (x), fore-and-aft sails billow sideways (z); both shorten
      // toward their yard (y). Flags swing about their pole.
      for (const { pivot, kind } of this.model.parts) {
        if (kind === 'square') pivot.scale.set(sz * flutter, sy, 1);
        else if (kind === 'foreaft') { pivot.scale.set(1, Math.max(0.05, sy), sz * flutter); pivot.visible = sy > 0.12; }
        else pivot.rotation.y = Math.sin(t * 3.1 + this.phase) * 0.28;
      }
    }
    this.flag.rotation.y = Math.sin(t * 3.1 + this.phase) * 0.28;
    for (const e of this.extras) if (e.name === 'beacon') e.rotation.y = t * 1.6;
    if (this.ring) (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.25 * Math.sin(t * 3);

    // Ride the waves: sample center, bow/stern and port/starboard in world space.
    const r = this.root;
    const h = r.rotation.y;
    const fx = Math.sin(h), fz = Math.cos(h);
    const half = this.length * 0.42, side = this.beam * 0.5;
    const h0 = waveHeight(r.position.x, r.position.z, t);
    const hb = waveHeight(r.position.x + fx * half, r.position.z + fz * half, t);
    const hs = waveHeight(r.position.x - fx * half, r.position.z - fz * half, t);
    const hp = waveHeight(r.position.x + fz * side, r.position.z - fx * side, t);
    const hsb = waveHeight(r.position.x - fz * side, r.position.z + fx * side, t);
    // Moored ships ride the swell far more gently (and do not heel into turns they are not making).
    this.calm += (this.calmTarget - this.calm) * (1 - Math.exp(-dt * 1.5));
    const wave = 1 - 0.7 * this.calm;
    const tPitch = Math.atan2(hs - hb, half * 2) * 0.8 * wave;
    const tRoll = Math.atan2(hp - hsb, side * 2) * 0.35 * wave + heel;
    const tY = (h0 * 0.6 + (hb + hs) * 0.2) * (1 - 0.35 * this.calm);
    const kb = this.first ? 1 : 1 - Math.exp(-dt * 5);
    this.first = false;
    this.bobY += (tY - this.bobY) * kb;
    this.pitch += (tPitch - this.pitch) * kb;
    this.roll += (tRoll - this.roll) * kb;
    this.heelS += (heel - this.heelS) * kb;

    const wl = Math.max(0, Math.min(1, water));
    this.waterS = wl;
    const sinkDepth = Math.pow(sinkP, 1.5) * (this.mastTop + this.draft + 3);
    this.body.position.y = this.bobY - wl * this.freeboard * 0.75 - sinkDepth;
    this.body.rotation.x = this.pitch + wl * 0.09 + sinkP * 0.55;
    this.body.rotation.z = this.roll + wl * 0.05 + sinkP * 0.35;
    this.deck.position.copy(this.body.position);
    this.deck.quaternion.copy(this.body.quaternion);
    if (this.deckLift !== 0) this.deck.translateY(this.deckLift);
    if (this.ring) this.ring.visible = sinkP <= 0;
  }

  /**
   * v4 Phase C (on-board camera): the parts of the body tilt, smoothed exactly as applied in animate(). `pitch`/`roll`
   * are the wave-only components; `heel` is the smoothed heel argument (turn heel + list, split by the caller);
   * `floodPitch`/`floodRoll` the flooding tilt. Sinking is not reported (the on-board view exits on sinking).
   */
  get motion(): { pitch: number; roll: number; heel: number; floodPitch: number; floodRoll: number } {
    return { pitch: this.pitch, roll: this.roll - this.heelS, heel: this.heelS, floodPitch: this.waterS * 0.09, floodRoll: this.waterS * 0.05 };
  }

  dispose(): void {
    // Geometry & materials are shared via caches; only per-instance merchant coin geometry is owned.
    this.disposed = true;
    this.setHelmDamaged(false, 0);
    if (this.modelTatter) { for (const c of this.modelTatter.values()) c.dispose(); this.modelTatter = null; }
    this.fader.dispose();
    if (this.tatterMats) { for (const m of this.tatterMats) m.dispose(); this.tatterMats = null; }
    this.root.removeFromParent();
  }
}

/** Look for a snapshot ship (faction id or 'npc'). */
export function lookFor(faction: FactionId | 'npc'): ShipLook {
  return faction === 'npc' ? { kind: 'npc' } : { kind: 'faction', faction };
}
