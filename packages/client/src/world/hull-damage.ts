// v4 visible hull damage (Ship spec §6.1, task F2): one HullDamage per ship visual.
//  - Hole decals ON the hull side at each public hole's (side, along, height): a dark splintered patch, plus a plank
//    patch that grows as the crew patches the hole (severity falls below the peak seen). Parented to the ship body so
//    they bob / roll / flood / sink with it.
//  - Drives the F1 particle effects each frame (Effects.holeLeak / breachGush / lowHullSmoke / sailTear).
//  - Pure helpers for the renderer: listRoll(ship) (→ body roll) and sailTatter(ship) (→ torn-sail visual).
//
// ───────── Wiring hook (W1: these lines are now in client/src/world/entities.ts) ─────────
//
//   import { HullDamage, listRoll } from './hull-damage';
//
//   // 1. ShipEntity gains a field:
//   interface ShipEntity { …; dmg: HullDamage }
//
//   // 2. syncShips(), where the visual is created (`const vis = ShipVisual.forClass(…)`), add to the entity literal:
//   e = { vis, key, …, crewFor: null, dmg: new HullDamage(vis) };
//
//   // 3. animateShip(): list toward the flooded side. Add it OUTSIDE the ±0.12 turn-heel clamp (max list is 0.26 rad):
//   vis.animate(t, dt, s.waterLevel, sinkP, heel + listRoll(s));
//
//   // 4. animateShip(), right after `const leaving = e.fade.dir < 0;`:
//   e.dmg.update(t, dt, s, fx, { fade: eased, fx: !leaving && Math.hypot(pose.x - this.focus.x, pose.z - this.focus.z) < SABOTAGE_FX_DIST });
//
//   // 5. removeShip(), before `e.vis.dispose()` (clear() goes through removeShip, so that is covered too):
//   e.dmg.dispose();
//
//   // 6. animateShip(), after vis.setFade(): torn sails (ShipVisual.setSailTatter, alpha-tested tear field):
//   vis.setSailTatter(sailTatter(s));
//
// Hull surface: decals are conformed vertex-by-vertex onto an exact copy of the faceted hull that ships.ts buildHull()
// generates (12 stations, linear between them, the same 5 ring points per station), built from ships.ts HULL_SHAPE.
// The keel line formula is mirrored here; hull-damage.test.ts ray-casts the real ShipVisual hull mesh to catch drift.
import * as THREE from 'three';
import { FLOOD, hullFreeboard, listAngle, type Hole, type ShipPublic } from '@ahoy/shared';
import type { Effects } from './effects';
import { HULL_SHAPE } from './ships';
import { waveHeight } from './waves';

// ───────── Contract with ShipVisual ─────────

/** What HullDamage needs from a ship visual. Every member already exists publicly on ShipVisual (ships.ts). */
export interface HullDamageHost {
  /** Bob / roll / flood / sink transform — decals are parented here. */
  readonly body: THREE.Object3D;
  readonly length: number;
  readonly beam: number;
  /** Midships freeboard used to build the hull (defaults to hullFreeboard(length) — same formula). */
  readonly freeboard?: number;
  /** Hull draft (defaults to the ships.ts formula 0.45 + beam·0.12). */
  readonly draft?: number;
  /** Mast placements (body-local), used to place sail-tear bursts. */
  readonly masts?: readonly { z: number; base: number; top: number }[];
  /** Hull half-width at body-local z (gunwale / paint-band width) — (beam/2)·halfWidth(t). */
  halfBeamAt(localZ: number): number;
  /** Walkable deck height at body-local z (gunwale − 0.18). */
  deckAt(localZ: number): number;
}

/** The effects HullDamage drives (a subset of Effects, so tests can pass a recorder). */
export type HullDamageFx = Pick<Effects, 'holeLeak' | 'breachGush' | 'lowHullSmoke' | 'sailTear'>;

export interface HullDamageUpdateOpts {
  /** Ship opacity (interest-range fade, 0..1). Decals fade themselves (the body's MaterialFader skips them). */
  fade?: number;
  /** Run particle effects this frame (gate by distance / leaving). Decals always update. Default true. */
  fx?: boolean;
}

// ───────── Pure helpers ─────────

/**
 * Roll (radians) to ADD to ShipVisual.animate()'s `heel` argument (which feeds body.rotation.z).
 * listAngle() is + = heeled down to PORT; in ships.ts body-local +X is port and a positive rotation.z lifts +X
 * (the wave roll `atan2(hPort − hStbd)` is positive when the port side rides higher). So the renderer needs −listAngle.
 */
export function listRoll(ship: Pick<ShipPublic, 'holes' | 'waterLevel'>): number {
  const a = listAngle(ship.holes ?? [], ship.waterLevel ?? 0);
  return Number.isFinite(a) && a !== 0 ? -a : 0;
}

/** 0..1 torn-sail amount for the sail visual (guards old snapshots without the field). */
export function sailTatter(ship: Pick<ShipPublic, 'sailDamage'>): number {
  const v = ship.sailDamage;
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

/** Body-local y of a hole's center: inverse of rules holeFromImpact (height = ballY / hullFreeboard(length)). */
export function holeLocalY(length: number, height: number): number {
  return Math.max(0, height) * hullFreeboard(length);
}

// ───────── Hull surface (mirror of ships.ts buildHull) ─────────

const {
  stations: STATIONS, gunwaleAboveDeck: GUNWALE_ABOVE_DECK, waterlineY: WATERLINE_Y, waterlineTaper: WATERLINE_TAPER,
  bilgeTaper: BILGE_TAPER, bilgeDepth: BILGE_DEPTH,
} = HULL_SHAPE;

export interface SurfacePoint { x: number; y: number; z: number; nx: number; ny: number; nz: number }

/**
 * Exact faceted hull side of a ShipVisual, as built by ships.ts buildHull(): per station s (t = s/12) the ring
 * [w, gunwale] → [w, gunwale − band] → [0.95w, 0.05] → [0.64w, −0.7·draft] → [0, keel], and between stations the two
 * triangles (a,c,d) / (a,d,b) of each quad. surface(z, y, side) returns the point on that mesh plus its face normal.
 */
export class HullProfile {
  readonly length: number;
  private zs = new Float64Array(STATIONS + 1);
  /** Ring point x / y per station: index s·5 + k (k = 0 gunwale … 4 keel). */
  private rx = new Float64Array((STATIONS + 1) * 5);
  private ry = new Float64Array((STATIONS + 1) * 5);

  constructor(host: HullDamageHost) {
    const L = host.length;
    this.length = L;
    const fb = host.freeboard ?? hullFreeboard(L);
    const draft = host.draft ?? 0.45 + host.beam * 0.12;
    const band = HULL_SHAPE.band(fb);
    for (let s = 0; s <= STATIONS; s++) {
      const t = s / STATIONS;
      const z = -L / 2 + t * L;
      this.zs[s] = z;
      const w = host.halfBeamAt(z);
      const gy = host.deckAt(z) + GUNWALE_ABOVE_DECK;
      const ky = -draft * (t < 0.82 ? 0.85 + 0.15 * Math.min(1, t / 0.2) : 1 - ((t - 0.82) / 0.18) * 0.55);
      const xs = [w, w, w * WATERLINE_TAPER, w * BILGE_TAPER, 0];
      const ys = [gy, gy - band, WATERLINE_Y, -draft * BILGE_DEPTH, ky];
      for (let k = 0; k < 5; k++) { this.rx[s * 5 + k] = xs[k]; this.ry[s * 5 + k] = ys[k]; }
    }
  }

  private station(z: number): { s: number; u: number } {
    const f = ((z + this.length / 2) / this.length) * STATIONS;
    const s = Math.max(0, Math.min(STATIONS - 1, Math.floor(f)));
    return { s, u: Math.max(0, Math.min(1, f - s)) };
  }

  /** Gunwale height (body-local y) on the faceted hull at z. */
  gunwaleAt(z: number): number {
    const { s, u } = this.station(z);
    return this.ry[s * 5] * (1 - u) + this.ry[(s + 1) * 5] * u;
  }

  /** Bilge-ring height (lowest point decals may reach) at z. */
  bilgeAt(z: number): number {
    const { s, u } = this.station(z);
    return this.ry[s * 5 + 3] * (1 - u) + this.ry[(s + 1) * 5 + 3] * u;
  }

  /** Point on the hull side at body-local (z, y); side +1 = port (+X), −1 = starboard. y is clamped to the side. */
  surface(z: number, y: number, side: 1 | -1, out: SurfacePoint = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 }): SurfacePoint {
    const L = this.length;
    const zc = Math.max(-L / 2, Math.min(L / 2, z));
    const { s, u } = this.station(zc);
    const top = this.gunwaleAt(zc);
    const bottom = this.ry[s * 5 + 4] * (1 - u) + this.ry[(s + 1) * 5 + 4] * u;
    const yc = Math.max(bottom, Math.min(top, y));
    const z0 = this.zs[s], z1 = this.zs[s + 1];
    const rx = this.rx, ry = this.ry;
    for (let k = 0; k < 4; k++) {
      const ia = s * 5 + k, ib = ia + 1, ic = (s + 1) * 5 + k, id = ic + 1;
      // Triangle (a, c, d): P = a(1−u) + c(u−v) + d·v, 0 ≤ v ≤ u.
      let den = ry[id] - ry[ic];
      if (Math.abs(den) > 1e-9) {
        const v = (yc - ry[ia] * (1 - u) - ry[ic] * u) / den;
        if (v >= -1e-7 && v <= u + 1e-7) {
          out.x = rx[ia] * (1 - u) + rx[ic] * (u - v) + rx[id] * v;
          this.normal(rx[ia], ry[ia], z0, rx[ic], ry[ic], z1, rx[id], ry[id], z1, out);
          return this.finish(out, yc, zc, side);
        }
      }
      // Triangle (a, d, b): P = a(1−v) + b(v−u) + d·u, u ≤ v ≤ 1.
      den = ry[ib] - ry[ia];
      if (Math.abs(den) > 1e-9) {
        const v = (yc - ry[ia] - u * (ry[id] - ry[ib])) / den;
        if (v >= u - 1e-7 && v <= 1 + 1e-7) {
          out.x = rx[ia] * (1 - v) + rx[ib] * (v - u) + rx[id] * u;
          this.normal(rx[ia], ry[ia], z0, rx[id], ry[id], z1, rx[ib], ry[ib], z0, out);
          return this.finish(out, yc, zc, side);
        }
      }
    }
    // Unreachable for clamped y; fall back to the gunwale width, facing straight out.
    out.x = rx[s * 5] * (1 - u) + rx[(s + 1) * 5] * u;
    out.nx = 1; out.ny = 0; out.nz = 0;
    return this.finish(out, yc, zc, side);
  }

  private normal(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, out: SurfacePoint): void {
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx < 0) { nx = -nx; ny = -ny; nz = -nz; } // port side faces +X
    const l = Math.hypot(nx, ny, nz) || 1;
    out.nx = nx / l; out.ny = ny / l; out.nz = nz / l;
  }

  private finish(out: SurfacePoint, y: number, z: number, side: 1 | -1): SurfacePoint {
    out.y = y; out.z = z;
    if (side < 0) { out.x = -out.x; out.nx = -out.nx; }
    return out;
  }
}

// ───────── Decals ─────────

/** Max decals kept per ship (highest peak severity first) and max holes emitting particles per frame. */
const MAX_DECALS = 16;
const MAX_FX_HOLES = 6;
const PATCH_OFFSET = 0.03;   // m off the hull along the face normal
const PLANK_OFFSET = 0.065;
const PLANKS = 3;
/** Submerged hysteresis band (m) around the sea surface, so waterline holes don't flicker jet ↔ swirl. */
const SUB_BAND = 0.12;

const COL = {
  hole: new THREE.Color('#0d0806'),
  char: new THREE.Color('#2a1a10'),
  splinter: new THREE.Color('#e0ad6e'),
  splinterDark: new THREE.Color('#a8733f'),
  plank: new THREE.Color('#c99a5e'),
  plankEdge: new THREE.Color('#6f4a29'),
};

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(s: string): number { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

/** (du, dv) → [x, y, z, nx, ny, nz] body-local. */
type DecalMap = (u: number, v: number, out: number[]) => void;
/** A decal piece in (du, dv) metres: vertices, their colors, triangles. */
interface DecalPart { uv: number[]; col: THREE.Color[]; idx: number[] }

/** Max chord sag (m) of a decal edge vs the hull under it; edges above it are split (they span a hull crease). */
const REFINE_TOL = 0.006;
const REFINE_PASSES = 6;

/**
 * Conform decal parts onto the hull. Vertices are mapped exactly, but a straight triangle edge across a convex hull
 * crease (the waterline knuckle is up to ~50°) would cut into the hull, so edges whose mapped midpoint deviates from
 * the chord are split (per edge, shared by both neighbours → no T-junction cracks) until they follow the facets.
 * Returns one geometry plus the cumulative index count after each part (for drawRange).
 */
function conformParts(parts: DecalPart[], map: DecalMap): { geo: THREE.BufferGeometry; ends: number[] } {
  const P: number[] = [], C: number[] = [], I: number[] = [], ends: number[] = [];
  const tmp = [0, 0, 0, 0, 0, 0];
  for (const part of parts) {
    const uv = part.uv.slice();
    const rgb: number[] = [];
    for (const c of part.col) rgb.push(c.r, c.g, c.b);
    const pn: number[] = [];
    for (let i = 0; i < uv.length / 2; i++) { map(uv[i * 2], uv[i * 2 + 1], tmp); pn.push(...tmp); }
    let idx = part.idx.slice();
    for (let pass = 0; pass < REFINE_PASSES; pass++) {
      const mids = new Map<number, number>();
      let split = false;
      const edge = (a: number, b: number): number => {
        const key = a < b ? a * 1048576 + b : b * 1048576 + a;
        const hit = mids.get(key);
        if (hit !== undefined) return hit;
        const mu = (uv[a * 2] + uv[b * 2]) / 2, mv = (uv[a * 2 + 1] + uv[b * 2 + 1]) / 2;
        map(mu, mv, tmp);
        const dev = Math.hypot(tmp[0] - (pn[a * 6] + pn[b * 6]) / 2, tmp[1] - (pn[a * 6 + 1] + pn[b * 6 + 1]) / 2, tmp[2] - (pn[a * 6 + 2] + pn[b * 6 + 2]) / 2);
        let m = -1;
        if (dev > REFINE_TOL) {
          m = uv.length / 2;
          uv.push(mu, mv);
          rgb.push((rgb[a * 3] + rgb[b * 3]) / 2, (rgb[a * 3 + 1] + rgb[b * 3 + 1]) / 2, (rgb[a * 3 + 2] + rgb[b * 3 + 2]) / 2);
          pn.push(...tmp);
          split = true;
        }
        mids.set(key, m);
        return m;
      };
      const out: number[] = [];
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t], b = idx[t + 1], c = idx[t + 2];
        const ab = edge(a, b), bc = edge(b, c), ca = edge(c, a);
        const n = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
        if (n === 0) out.push(a, b, c);
        else if (n === 3) out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
        else if (n === 1) {
          if (ab >= 0) out.push(a, ab, c, ab, b, c);
          else if (bc >= 0) out.push(b, bc, a, bc, c, a);
          else out.push(c, ca, b, ca, a, b);
        } else if (ca < 0) out.push(ab, b, bc, a, ab, bc, a, bc, c);
        else if (ab < 0) out.push(bc, c, ca, b, bc, ca, b, ca, a);
        else out.push(ca, a, ab, c, ca, ab, c, ab, b);
      }
      idx = out;
      if (!split) break;
    }
    const base = P.length / 6;
    P.push(...pn);
    C.push(...rgb);
    for (const i of idx) I.push(base + i);
    ends.push(I.length);
  }
  const n = P.length / 6;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = P[i * 6]; pos[i * 3 + 1] = P[i * 6 + 1]; pos[i * 3 + 2] = P[i * 6 + 2];
    nor[i * 3] = P[i * 6 + 3]; nor[i * 3 + 1] = P[i * 6 + 4]; nor[i * 3 + 2] = P[i * 6 + 5];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  g.setIndex(I);
  g.computeBoundingSphere();
  return { geo: g, ends };
}

/** Decal radius (m) for a hole of peak severity `sev` on a hull with midships freeboard `fb`. */
export function decalRadius(fb: number, sev: number): number {
  return fb * (0.2 + 0.16 * Math.min(1.5, Math.max(0, sev)));
}

interface DecalRec {
  id: number;
  side: 1 | -1;
  along: number;
  height: number;
  peak: number;
  cur: number;
  patch: THREE.Mesh;
  planks: THREE.Mesh;
  /** Cumulative index count after each plank in `planks` (drawRange end for 1, 2, 3 planks). */
  plankEnds: number[];
  planksShown: number;
  /** Hole center on the hull (body-local) and its outward face normal. */
  pos: THREE.Vector3;
  nrm: THREE.Vector3;
  sub: boolean;
}

/** Body-local anchor of a decal (exposed for tests / debug harnesses). */
export interface DecalAnchor { id: number; pos: THREE.Vector3; normal: THREE.Vector3; peak: number; severity: number; planksShown: number }

export class HullDamage {
  readonly group = new THREE.Group();
  readonly profile: HullProfile;
  private mat: THREE.MeshLambertMaterial;
  private decals = new Map<number, DecalRec>();
  /** Decals sorted by current severity (desc) — rebuilt when the holes array changes. */
  private order: DecalRec[] = [];
  private lastHoles: readonly Hole[] | null = null;
  private lastSail = -1;
  private fade = 1;
  private smoke: THREE.Vector3[] | null = null;
  private sp: SurfacePoint = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();

  constructor(private host: HullDamageHost) {
    this.profile = new HullProfile(host);
    this.mat = new THREE.MeshLambertMaterial({
      vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.group.name = 'hull-damage';
    host.body.add(this.group);
  }

  /** Number of hole decals currently shown. */
  get decalCount(): number { return this.decals.size; }

  /** Debug / tests: body-local anchors of every decal. */
  anchors(): DecalAnchor[] {
    return [...this.decals.values()].map((d) => ({
      id: d.id, pos: d.pos.clone(), normal: d.nrm.clone(), peak: d.peak, severity: d.cur,
      planksShown: d.planksShown,
    }));
  }

  /** Per frame, after ShipVisual.animate() (needs this frame's body transform). */
  update(t: number, dt: number, ship: ShipPublic, fx: HullDamageFx, opts: HullDamageUpdateOpts = {}): void {
    const holes = ship.holes ?? [];
    if (holes !== this.lastHoles) { this.syncHoles(holes); this.lastHoles = holes; }
    this.setFade(opts.fade ?? 1);

    const sail = sailTatter(ship);
    const tore = this.lastSail >= 0 && sail > this.lastSail + 0.005 ? sail - this.lastSail : 0;
    this.lastSail = sail;

    if (opts.fx === false || ship.sinking || this.fade < 0.3) return;
    const body = this.host.body;
    body.updateWorldMatrix(true, false);

    // Leaks: the most severe holes only.
    const n = Math.min(MAX_FX_HOLES, this.order.length);
    for (let i = 0; i < n; i++) {
      const d = this.order[i];
      const w = body.localToWorld(this.v1.copy(d.pos).addScaledVector(d.nrm, PLANK_OFFSET));
      const o = body.localToWorld(this.v2.copy(d.pos).addScaledVector(d.nrm, 1 + PLANK_OFFSET)).sub(w);
      const sea = waveHeight(w.x, w.z, t);
      d.sub = d.sub ? w.y < sea + SUB_BAND : w.y < sea - SUB_BAND;
      const y = d.sub ? sea + 0.1 : w.y;
      fx.holeLeak(w.x, y, w.z, o.x, o.z, d.cur, d.sub, dt);
      if (d.cur > 1) fx.breachGush(w.x, d.sub ? sea + 0.05 : w.y, w.z, o.x, o.z, dt);
    }

    // Battered-hull smoke under FLOOD.lowHullThreshold.
    const frac = ship.maxHullHealth > 0 ? ship.hullHealth / ship.maxHullHealth : 1;
    const th = FLOOD.lowHullThreshold;
    if (frac < th) {
      const pts = this.smokePoints(ship.id);
      const k = 1 - Math.max(0, frac) / th;
      for (const p of pts) {
        const w = body.localToWorld(this.v1.copy(p));
        fx.lowHullSmoke(w.x, w.y, w.z, dt, k);
      }
    }

    // Sails just tore: a scrap burst at one of the sails.
    if (tore > 0) {
      const masts = this.host.masts ?? [];
      const m = masts.length ? masts[Math.floor(Math.random() * masts.length)] : { z: 0, base: this.host.deckAt(0), top: this.host.deckAt(0) + 6 };
      const w = body.localToWorld(this.v1.set(0, m.base + (m.top - m.base) * (0.45 + Math.random() * 0.35), m.z + 0.3));
      fx.sailTear(w.x, w.y, w.z, 8 + tore * 120);
    }
  }

  dispose(): void {
    for (const d of this.decals.values()) this.disposeDecal(d);
    this.decals.clear();
    this.order.length = 0;
    this.group.removeFromParent();
    this.mat.dispose();
  }

  // ───────── internals ─────────

  private setFade(a: number): void {
    const v = Math.max(0, Math.min(1, a));
    if (v === this.fade) return;
    const wasT = this.mat.transparent;
    this.fade = v;
    this.mat.opacity = v;
    this.mat.transparent = v < 1;
    if (wasT !== this.mat.transparent) this.mat.needsUpdate = true;
    this.group.visible = v > 0.001;
  }

  private syncHoles(holes: readonly Hole[]): void {
    const keep = new Set<number>();
    // Highest severity first so the decal cap drops the least important holes.
    const sorted = [...holes].sort((a, b) => b.severity - a.severity).slice(0, MAX_DECALS);
    for (const h of sorted) {
      keep.add(h.id);
      const side: 1 | -1 = h.side === 'starboard' ? -1 : 1;
      let d = this.decals.get(h.id);
      if (d && (d.side !== side || d.along !== h.along || d.height !== h.height)) { this.disposeDecal(d); this.decals.delete(h.id); d = undefined; }
      if (!d) { d = this.buildDecal(h, side); this.decals.set(h.id, d); }
      d.cur = h.severity;
      if (h.severity > d.peak) d.peak = h.severity; // (patch geometry keeps its first size — holes only shrink)
      this.setPlanks(d);
    }
    for (const [id, d] of this.decals) if (!keep.has(id)) { this.disposeDecal(d); this.decals.delete(id); }
    this.order = [...this.decals.values()].sort((a, b) => b.cur - a.cur);
  }

  private setPlanks(d: DecalRec): void {
    const progress = d.peak > 0 ? 1 - d.cur / d.peak : 0;
    // The server rounds severity to 3 decimals: require a real drop before showing the first plank.
    const shown = d.cur < d.peak - 0.01 ? Math.max(1, Math.min(PLANKS, Math.ceil(progress * PLANKS))) : 0;
    d.planksShown = shown;
    d.planks.visible = shown > 0;
    d.planks.geometry.setDrawRange(0, shown > 0 ? d.plankEnds[shown - 1] : 0);
  }

  private buildDecal(h: Hole, side: 1 | -1): DecalRec {
    const L = this.host.length;
    const fb = this.host.freeboard ?? hullFreeboard(L);
    const z0 = Math.max(-0.47, Math.min(0.47, h.along)) * L;
    const gun = this.profile.gunwaleAt(z0);
    const y0 = Math.max(this.profile.bilgeAt(z0) + 0.05, Math.min(gun - 0.1, holeLocalY(L, h.height)));
    const c = this.profile.surface(z0, y0, side, { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 });
    const pos = new THREE.Vector3(c.x, c.y, c.z);
    const nrm = new THREE.Vector3(c.nx, c.ny, c.nz);
    // Arc-length along the hull → z: the side runs at an angle to the keel near the bow / stern.
    const e = 0.05;
    const xa = this.profile.surface(z0 - e, y0, side, this.sp).x;
    const xb = this.profile.surface(z0 + e, y0, side, this.sp).x;
    const kz = 1 / Math.sqrt(1 + ((xb - xa) / (2 * e)) ** 2);
    const r = decalRadius(fb, h.severity);
    const rz = r * 1.2, ryy = r * 0.85;
    const rnd = mulberry(h.id * 2654435761 + (side > 0 ? 17 : 91));

    // Splintered patch: center fan + two rings + jagged rim with splinter spikes.
    const N = 12;
    const uv: number[] = [0, 0];
    const col: THREE.Color[] = [COL.hole];
    const idx: number[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
      const ca = Math.cos(a), sa = Math.sin(a);
      const f1 = 0.38 * (0.85 + 0.3 * rnd());
      const f2 = 0.7 * (0.85 + 0.3 * rnd());
      const spike = rnd() < 0.35;
      const f3 = spike ? 1.2 + 0.4 * rnd() : 0.85 + 0.25 * rnd();
      uv.push(ca * rz * f1, sa * ryy * f1, ca * rz * f2, sa * ryy * f2, ca * rz * f3, sa * ryy * f3);
      col.push(COL.hole, COL.char, spike ? COL.splinter : COL.splinterDark);
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const r1 = 1 + i * 3, r2 = r1 + 1, r3 = r1 + 2, s1 = 1 + j * 3, s2 = s1 + 1, s3 = s1 + 2;
      idx.push(0, r1, s1);
      idx.push(r1, r2, s2, r1, s2, s1);
      idx.push(r2, r3, s3, r2, s3, s2);
    }
    const map = (off: number) => this.mapper(z0, y0, kz, side, off);
    const patch = new THREE.Mesh(conformParts([{ uv, col, idx }], map(PATCH_OFFSET)).geo, this.mat);

    // Plank patch: 3 tilted boards across the hole (middle first, then above, then below), 7×3 grid each.
    const parts: DecalPart[] = [];
    const COLS = 7, ROWS = 3;
    const ph = ryy * 0.62, pw = rz * 2.5;
    const rows = [0, ph * 1.05, -ph * 1.05];
    for (let p = 0; p < PLANKS; p++) {
      const part: DecalPart = { uv: [], col: [], idx: [] };
      const tilt = (rnd() - 0.5) * 0.18, shift = (rnd() - 0.5) * rz * 0.3;
      const tint = COL.plank.clone().multiplyScalar(0.85 + 0.25 * rnd());
      for (let cI = 0; cI < COLS; cI++) {
        const su = -pw / 2 + (cI / (COLS - 1)) * pw + shift;
        for (let rI = 0; rI < ROWS; rI++) {
          part.uv.push(su, rows[p] + (rI / (ROWS - 1) - 0.5) * ph + su * tilt);
          part.col.push(rI === 1 ? tint : COL.plankEdge);
        }
      }
      for (let cI = 0; cI < COLS - 1; cI++) {
        for (let rI = 0; rI < ROWS - 1; rI++) {
          const a = cI * ROWS + rI, b = a + 1, cc = a + ROWS, dd = cc + 1;
          part.idx.push(a, cc, dd, a, dd, b);
        }
      }
      parts.push(part);
    }
    const pl = conformParts(parts, map(PLANK_OFFSET));
    const planks = new THREE.Mesh(pl.geo, this.mat);
    for (const m of [patch, planks]) { m.userData.selfFade = true; m.renderOrder = 1; this.group.add(m); }
    planks.visible = false;
    return {
      id: h.id, side, along: h.along, height: h.height, peak: h.severity, cur: h.severity,
      patch, planks, plankEnds: pl.ends, planksShown: 0, pos, nrm, sub: false,
    };
  }

  /** (du, dv) metres on the hull around (z0, y0) → point on the hull + `off` along its face normal (written to `out`). */
  private mapper(z0: number, y0: number, kz: number, side: 1 | -1, off: number): DecalMap {
    const L = this.host.length, prof = this.profile, sp = this.sp;
    return (u, v, out) => {
      const z = Math.max(-L / 2 + 0.05, Math.min(L / 2 - 0.05, z0 + u * kz));
      const y = Math.max(prof.bilgeAt(z) + 0.02, Math.min(prof.gunwaleAt(z) - 0.03, y0 + v));
      prof.surface(z, y, side, sp);
      out[0] = sp.x + sp.nx * off; out[1] = sp.y + sp.ny * off; out[2] = sp.z + sp.nz * off;
      out[3] = sp.nx; out[4] = sp.ny; out[5] = sp.nz;
    };
  }

  private disposeDecal(d: DecalRec): void {
    d.patch.removeFromParent(); d.planks.removeFromParent();
    d.patch.geometry.dispose(); d.planks.geometry.dispose();
  }

  /** 1–3 deterministic deck points (body-local) the battered-hull smoke rises from. */
  private smokePoints(id: string): THREE.Vector3[] {
    if (this.smoke) return this.smoke;
    const L = this.host.length;
    const n = L < 16 ? 1 : L < 25 ? 2 : 3;
    const rnd = mulberry(hashStr(id));
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < n; k++) {
      const z = (((k + 0.5) / n - 0.5) * 0.6 + (rnd() - 0.5) * 0.08) * L;
      const x = (rnd() < 0.5 ? -1 : 1) * this.host.halfBeamAt(z) * (0.2 + 0.3 * rnd());
      pts.push(new THREE.Vector3(x, this.host.deckAt(z) + 0.25, z));
    }
    this.smoke = pts;
    return pts;
  }
}
