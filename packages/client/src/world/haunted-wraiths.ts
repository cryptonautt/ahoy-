// The wraiths of Whisper Steps: tall hooded reapers (a black void for a face, a heavy robe with deep folds, wide sleeves, bony hands
// with a cold glow at the fingertips, and a hem shredded into dripping tatters, no legs) that float over the whole island, slowly
// drifting along small wandering loops. Purely visual and client side: they never react, fight, chase or collide.
//   * placement: seeded, best-candidate (Poisson-like) spacing over the walkable island, a few near the landing but never within
//     10 m of the pier or the landing point (positions AND drift loops are validated against land and the exclusion zones);
//   * motion: pure function of time (wraithState): hover 1.0..1.6 m above the ground, a slow bob, an elliptical wandering drift,
//     yaw towards the drift direction, lean away from the 'relative wind' (island wind minus the wraith's own velocity, with gusts);
//   * rendering: ONE instanced mesh for every body (shared geometry and shader; per-instance phase, tint, arm pose and wind in
//     instance attributes, only the wraiths near the camera are written) plus ONE instanced ground-shadow patch = 2 draw calls.
//     All cloth motion (streaming downwind, travelling waves with phase lag down the robe, billowing hem, whipping tatters, flapping
//     sleeves) is vertex-shader work; nothing is simulated on the CPU and nothing is allocated per frame.
import * as THREE from 'three';
import { groundY, hash as ihash, islandLayout, islandRel, shoreRadius, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';

export interface WraithTier { count: number; near: number; detail: 0 | 1 | 2; range: number; minDist: number }
// Counts were 6 / 18 / 32 before the real (server) ghosts of Whisper Steps joined them; these ambient ones now keep the island haunted without doubling the crowd.
export const WRAITH_TIERS: Record<Quality, WraithTier> = {
  low: { count: 4, near: 1, detail: 0, range: 60, minDist: 22 },
  medium: { count: 12, near: 3, detail: 1, range: 80, minDist: 18 },
  high: { count: 20, near: 5, detail: 2, range: 120, minDist: 14 },
};
/** Triangle budget of one wraith per detail level. */
export const WRAITH_TRI_BUDGET = [900, 2500, 6000] as const;

/** Wraiths never come closer than this (m) to the pier or the landing point, and neither do their drift loops. */
export const LANDING_CLEARANCE = 10;
export const MODEL_HEIGHT = 2.2;

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

// ───────────────────────── Wind (pure, tested) ─────────────────────────

/** Gust multiplier of the island wind at a time and place: periodic layered sines, always within [0.35, 1.65]. */
export function gustAt(t: number, x: number, z: number): number {
  const g = 0.45 * Math.sin(TAU * t / 9.0 + (x * 0.021 + z * 0.017))
    + 0.30 * Math.sin(TAU * t / 4.3 + (x * 0.043 - z * 0.037) + 1.7)
    + 0.15 * Math.sin(TAU * t / 2.1 + (z * 0.071 + x * 0.05) + 4.1);
  return 1 + 0.65 * (g / 0.9);   // |g| <= 0.9
}

export interface RelWind {
  /** Relative wind in the wraith's local frame (+X right, +Z forward), scaled for the shader: roughly 0..1.4. */
  lx: number; lz: number;
  /** Relative wind speed (m/s) and the gust multiplier used. */
  speed: number; gust: number;
  /** Body lean (rad) away from the streaming cloth: bounded by MAX_LEAN. */
  pitch: number; roll: number;
}
export const MAX_LEAN = 0.35;
/** Island wind strength 0..1 to m/s (a calm island keeps a faint breeze). */
export const windSpeedOf = (strength: number): number => 0.8 + 9 * clamp01(strength);

/**
 * The wind as the cloth feels it: the island wind (heading `windDir`, rad, blowing toward (cos, sin) in world xz; strength 0..1,
 * gusting) minus the wraith's own velocity (vx, vz in m/s), rotated into the wraith's frame (`yaw` about Y, forward = (sin, cos)).
 * Also the lean: the body tilts into the relative wind (the cloth streams the other way), always <= MAX_LEAN.
 */
export function relativeWind(windDir: number, windStrength: number, vx: number, vz: number, yaw: number, t: number, x: number, z: number, out: RelWind): RelWind {
  const gust = gustAt(t, x, z), sp = windSpeedOf(windStrength) * gust;
  const rx = Math.cos(windDir) * sp - vx, rz = Math.sin(windDir) * sp - vz;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const lx = rx * c - rz * s, lz = rx * s + rz * c;
  const speed = Math.hypot(rx, rz);
  const k = speed > 1e-6 ? 1 / speed : 0;
  const lean = Math.min(MAX_LEAN, 0.03 + 0.045 * speed);
  const sc = clamp(speed / 7, 0, 1.4) * k;
  out.lx = lx * sc; out.lz = lz * sc; out.speed = speed; out.gust = gust;
  out.pitch = -lz * k * lean; out.roll = lx * k * lean;
  return out;
}

// ───────────────────────── Placement and motion (pure, tested) ─────────────────────────

export interface WraithSpec {
  /** Anchor of the drift loop (island-local metres). */
  ax: number; az: number;
  /** Loop radii (m), orientation, angular speed (rad/s) and phases. */
  rx: number; rz: number; rot: number; omega: number; ph: number; ph2: number; ph3: number;
  /** Hover height above the ground (m), bob amplitude (m) and angular speed (rad/s) and phase. */
  hover: number; bobAmp: number; bobW: number; bobPh: number;
  scale: number; tint: number; pose: number; phase: number; yawWob: number;
}

export interface WraithState { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; ground: number; vx: number; vz: number; vy: number; wind: RelWind }
export const newWraithState = (): WraithState => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, ground: 0, vx: 0, vz: 0, vy: 0, wind: { lx: 0, lz: 0, speed: 0, gust: 1, pitch: 0, roll: 0 } });

/** Arm poses: [left pitch, left roll, right pitch, right roll] (pitch = raised forward, roll = swung outward; negative roll crosses over). */
export const ARM_POSES: readonly (readonly [number, number, number, number])[] = [
  [0.05, 0.16, 1.25, 0.32],   // right arm beckoning, left hanging
  [1.2, 0.3, 0.05, 0.16],     // left arm beckoning
  [0.1, 0.18, 0.08, 0.2],     // both hanging
  [0.95, -0.55, 0.95, -0.55], // crossed over the chest
  [1.35, 0.12, 1.2, 0.18],    // both reaching forward
  [0.05, 0.15, 0.2, 1.35],    // one arm held out sideways
];

const LOOP_EXTENT = 1.25;   // the drift never strays further than this multiple of the larger loop radius from the anchor

function pathAt(w: WraithSpec, t: number, out: { x: number; z: number }): void {
  const th = w.ph + w.omega * t;
  const ex = w.rx * Math.cos(th) + 0.2 * w.rx * Math.cos(2.37 * th + w.ph2);
  const ez = w.rz * Math.sin(th) + 0.2 * w.rz * Math.sin(1.71 * th + w.ph3);
  const c = Math.cos(w.rot), s = Math.sin(w.rot);
  out.x = w.ax + ex * c - ez * s; out.z = w.az + ex * s + ez * c;
}

const _p0 = { x: 0, z: 0 }, _p1 = { x: 0, z: 0 };

/** Everything about a wraith at time t: position (island-local), hover height, yaw, lean. Pure; no allocation. */
export function wraithState(w: WraithSpec, t: number, defX: number, defZ: number, windDir: number, windStrength: number, out: WraithState): WraithState {
  pathAt(w, t, _p0); pathAt(w, t + 0.25, _p1);
  const vx = (_p1.x - _p0.x) * 4, vz = (_p1.z - _p0.z) * 4;
  const gy = groundY(defX + _p0.x, defZ + _p0.z);
  const bob = w.bobAmp * Math.sin(w.bobW * t + w.bobPh);
  out.x = _p0.x; out.z = _p0.z; out.ground = gy; out.vx = vx; out.vz = vz;
  out.y = gy + w.hover + bob;
  out.vy = w.bobAmp * w.bobW * Math.cos(w.bobW * t + w.bobPh);
  out.yaw = Math.atan2(vx, vz) + w.yawWob * Math.sin(0.23 * t + w.ph2);   // faces where it drifts, turning a little
  relativeWind(windDir, windStrength, vx, vz, out.yaw, t, defX + _p0.x, defZ + _p0.z, out.wind);
  out.pitch = 0.05 + out.wind.pitch; out.roll = out.wind.roll + 0.03 * Math.sin(0.4 * t + w.ph3);
  return out;
}

/** The pier and the landing point: exclusion zones (island-local). */
export function landingPoints(def: IslandDef): { x: number; z: number }[] {
  const lay = islandLayout(def), s = lay.settlements[0];
  const pts: { x: number; z: number }[] = [];
  if (!s) return pts;
  pts.push({ x: s.x - def.x, z: s.z - def.z });
  const dock = s.buildings.find(b => b.kind === 'dock');
  if (dock) {
    const sx = Math.sin(dock.yaw), cz = Math.cos(dock.yaw), cx = dock.x - def.x, cy = dock.z - def.z, h = dock.d / 2;
    pts.push({ x: cx, z: cy }, { x: cx + sx * h, z: cy + cz * h }, { x: cx - sx * h, z: cy - cz * h });
  }
  return pts;
}

const SPECS_CACHE = new Map<string, WraithSpec[]>();

/** Deterministic placement of the wraiths of one island and quality. */
export function placeWraiths(def: IslandDef, quality: Quality, seedKey = 'wraiths'): WraithSpec[] {
  const key = `${def.id}|${quality}|${seedKey}`;
  const hit = SPECS_CACHE.get(key);
  if (hit) return hit;
  const tier = WRAITH_TIERS[quality];
  const sd = (def.id.length * 7919 + seedKey.length * 131 + def.seed) | 0;
  const h = (k: number, salt: number): number => ihash(k, salt, sd);
  const avoid = landingPoints(def);
  const landing = avoid[0] ?? { x: 0, z: 0 };
  const onLand = (x: number, z: number): boolean => groundY(def.x + x, def.z + z) > 0.8 && islandRel(def, def.x + x, def.z + z) < 0.92;
  const clearOfLanding = (x: number, z: number, m: number): boolean => { for (const a of avoid) if (Math.hypot(x - a.x, z - a.z) < LANDING_CLEARANCE + m) return false; return true; };
  const loopValid = (ax: number, az: number, r: number): boolean => {
    const R = r * LOOP_EXTENT;
    if (!onLand(ax, az) || !clearOfLanding(ax, az, R)) return false;
    for (let k = 0; k < 16; k++) for (const f of [0.5, 1]) {
      const a = k / 16 * TAU;
      if (!onLand(ax + Math.cos(a) * R * f, az + Math.sin(a) * R * f)) return false;
    }
    return true;
  };
  const specs: WraithSpec[] = [];
  const far = (x: number, z: number): number => { let m = Infinity; for (const s of specs) m = Math.min(m, Math.hypot(x - s.ax, z - s.az)); return m; };
  for (let i = 0; i < tier.count; i++) {
    const nearLanding = i < tier.near;
    let best: { x: number; z: number; sc: number } | null = null;
    for (const dmin of [tier.minDist, tier.minDist * 0.75, tier.minDist * 0.5]) {
      for (let c = 0; c < 40; c++) {
        let x: number, z: number;
        if (nearLanding) { const a = h(i * 97 + c, 1) * TAU, r = 14 + 36 * h(i * 97 + c, 2); x = landing.x + Math.cos(a) * r; z = landing.z + Math.sin(a) * r; }
        else { const a = h(i * 97 + c, 3) * TAU, r = Math.sqrt(h(i * 97 + c, 4)) * 0.9 * shoreRadius(def, a); x = Math.cos(a) * r; z = Math.sin(a) * r; }
        const sc = far(x, z);
        if (sc < dmin || !loopValid(x, z, 3)) continue;
        if (!best || sc > best.sc) best = { x, z, sc };
      }
      if (best) break;
    }
    if (!best) continue;
    // loop radius: 3..9 m, shrunk until the whole envelope is on land and clear of the landing
    let r = 3 + 6 * h(i, 5);
    while (r > 2 && !loopValid(best.x, best.z, r)) r *= 0.8;
    if (!loopValid(best.x, best.z, r)) r = 0.5;   // stand-in: a tiny loop (anchor was validated for radius 3, so this is rare)
    const speed = 0.2 + 0.4 * h(i, 6), asp = 0.6 + 0.4 * h(i, 7);
    const period = 3 + 3 * h(i, 8);
    specs.push({
      ax: best.x, az: best.z, rx: r, rz: r * asp, rot: h(i, 9) * TAU, omega: (speed / Math.max(r, 1.5)) * (h(i, 10) < 0.5 ? -1 : 1),
      ph: h(i, 11) * TAU, ph2: h(i, 12) * TAU, ph3: h(i, 13) * TAU,
      hover: 1.0 + 0.6 * h(i, 14), bobAmp: 0.15 + 0.15 * h(i, 15), bobW: TAU / period, bobPh: h(i, 16) * TAU,
      scale: 0.9 + 0.25 * h(i, 17), tint: h(i, 18), pose: Math.min(ARM_POSES.length - 1, Math.floor(h(i, 19) * ARM_POSES.length)), phase: h(i, 20) * 100, yawWob: 0.25 + 0.5 * h(i, 21),
    });
  }
  SPECS_CACHE.set(key, specs);
  return specs;
}

// ───────────────────────── Geometry ─────────────────────────

type V3 = [number, number, number];
const PART = { robe: 0, voidHole: 1, bone: 2, tatter: 3, wisp: 4, pin: 5 } as const;

class GB {
  pos: number[] = []; dat: number[] = []; att: number[] = []; idx: number[] = [];
  vert(p: V3, part: number, sway: number, rnd: number, side: number, a: V3 = [0, 0, 0]): number {
    this.pos.push(p[0], p[1], p[2]); this.dat.push(part, sway, rnd, side); this.att.push(a[0], a[1], a[2]);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  /** A rows x cols vertex grid; `flip` reverses the winding. */
  grid(rows: number, cols: number, wrap: boolean, flip: boolean, fn: (i: number, j: number) => { p: V3; sway?: number }, part: number, rnd: number, side: number, skip?: (i: number, j: number) => boolean): void {
    const base = this.pos.length / 3;
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const v = fn(i, j); this.vert(v.p, part, v.sway ?? 0, rnd, side); }
    const jmax = wrap ? cols : cols - 1;
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < jmax; j++) {
      if (skip && skip(i, j)) continue;
      const a = base + i * cols + j, b = base + i * cols + (j + 1) % cols, c = a + cols, d = b + cols;
      if (flip) { this.tri(a, b, c); this.tri(b, d, c); } else { this.tri(a, c, b); this.tri(b, c, d); }
    }
  }
}

/** A thin tube along a polyline (rings at each point), optionally capped at the end. */
function limb(b: GB, pts: V3[], radii: number[], sides: number, part: number, swayOf: (k: number) => number, rnd: number, side: number, cap: boolean): void {
  const n = pts.length;
  const frames: { e1: V3; e2: V3 }[] = [];
  for (let k = 0; k < n; k++) {
    const p0 = pts[Math.max(0, k - 1)], p1 = pts[Math.min(n - 1, k + 1)];
    let d: V3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const dl = Math.hypot(...d) || 1; d = [d[0] / dl, d[1] / dl, d[2] / dl];
    const ref: V3 = Math.abs(d[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
    let e1: V3 = [d[1] * ref[2] - d[2] * ref[1], d[2] * ref[0] - d[0] * ref[2], d[0] * ref[1] - d[1] * ref[0]];
    const el = Math.hypot(...e1) || 1; e1 = [e1[0] / el, e1[1] / el, e1[2] / el];
    const e2: V3 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
    frames.push({ e1, e2 });
  }
  b.grid(n, sides, true, true, (k, j) => {
    const a = j / sides * TAU, f = frames[k], r = radii[k];
    const c = Math.cos(a) * r, s = Math.sin(a) * r;
    return { p: [pts[k][0] + f.e1[0] * c + f.e2[0] * s, pts[k][1] + f.e1[1] * c + f.e2[1] * s, pts[k][2] + f.e1[2] * c + f.e2[2] * s], sway: swayOf(k) };
  }, part, rnd, side);
  if (cap) {
    const last = pts[n - 1], prev = pts[n - 2] ?? last;
    const apex = b.vert([last[0] + (last[0] - prev[0]) * 0.25, last[1] + (last[1] - prev[1]) * 0.25, last[2] + (last[2] - prev[2]) * 0.25], part, swayOf(n - 1), rnd, side);
    const ring = apex - sides;
    for (let j = 0; j < sides; j++) b.tri(apex, ring + j, ring + (j + 1) % sides);
  }
}

/** A tapering, jagged-tipped ribbon (a tatter or a wisp) hanging from `a`. */
function ribbon(b: GB, a: V3, tan: V3, down: V3, out: V3, len: number, w0: number, rows: number, jag: number, part: number, rnd: number, side: number, attach: V3): void {
  const base = b.pos.length / 3;
  for (let k = 0; k < rows; k++) {
    const s = k / rows, w = w0 * (1 - 0.75 * s * s) * (1 + 0.15 * Math.sin(k * 2.1 + rnd * 9)) * 0.5;
    const o = 0.22 * s * s;
    const cx = a[0] + (down[0] * s + out[0] * o) * len, cy = a[1] + (down[1] * s + out[1] * o) * len, cz = a[2] + (down[2] * s + out[2] * o) * len;
    b.vert([cx - tan[0] * w, cy - tan[1] * w, cz - tan[2] * w], part, s, rnd, side, attach);
    b.vert([cx + tan[0] * w, cy + tan[1] * w, cz + tan[2] * w], part, s, rnd, side, attach);
  }
  const jw = w0 * jag * (rnd - 0.5) * 0.8;
  const tip = b.vert([a[0] + (down[0] + out[0] * 0.22) * len + tan[0] * jw, a[1] + (down[1] + out[1] * 0.22) * len, a[2] + (down[2] + out[2] * 0.22) * len + tan[2] * jw], part, 1, rnd, side, attach);
  for (let k = 0; k < rows - 1; k++) {
    const p = base + k * 2;
    b.tri(p, p + 1, p + 2); b.tri(p + 1, p + 3, p + 2);
  }
  const l = base + (rows - 1) * 2;
  b.tri(l, l + 1, tip);
}

interface Detail { robeRings: number; robeSeg: number; hoodRows: number; hoodSeg: number; voidRows: number; voidSeg: number; sleeveSides: number; sleeveRings: number; fingerSides: number; fingers: number; thumb: boolean; hemStrips: number; stripRows: number; sleeveStrips: number; wisps: number; pins: boolean }
const DETAIL: Detail[] = [
  { robeRings: 9, robeSeg: 10, hoodRows: 4, hoodSeg: 10, voidRows: 4, voidSeg: 6, sleeveSides: 5, sleeveRings: 4, fingerSides: 3, fingers: 2, thumb: false, hemStrips: 14, stripRows: 3, sleeveStrips: 1, wisps: 0, pins: false },
  { robeRings: 14, robeSeg: 18, hoodRows: 6, hoodSeg: 14, voidRows: 6, voidSeg: 10, sleeveSides: 7, sleeveRings: 5, fingerSides: 3, fingers: 3, thumb: true, hemStrips: 16, stripRows: 4, sleeveStrips: 3, wisps: 4, pins: true },
  { robeRings: 22, robeSeg: 28, hoodRows: 8, hoodSeg: 20, voidRows: 8, voidSeg: 12, sleeveSides: 10, sleeveRings: 7, fingerSides: 4, fingers: 4, thumb: true, hemStrips: 20, stripRows: 5, sleeveStrips: 5, wisps: 8, pins: true },
];

const ROBE_PROFILE: [number, number, number][] = [[2.0, 0.17, 0.17], [1.9, 0.24, 0.2], [1.8, 0.31, 0.22], [1.62, 0.29, 0.22], [1.3, 0.26, 0.21], [0.95, 0.28, 0.23], [0.55, 0.4, 0.34], [0.2, 0.62, 0.52], [0, 0.8, 0.68]];
function robeProfile(y: number): [number, number] {
  for (let i = 0; i < ROBE_PROFILE.length - 1; i++) {
    const a = ROBE_PROFILE[i], b = ROBE_PROFILE[i + 1];
    if (y <= a[0] && y >= b[0]) { const t = (a[0] - y) / (a[0] - b[0]), s = t * t * (3 - 2 * t); return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]; }
  }
  const e = ROBE_PROFILE[y > 1 ? 0 : ROBE_PROFILE.length - 1]; return [e[1], e[2]];
}
/** Vertical fold ridges: integer angular frequencies so the surface closes; deeper towards the hem. */
function foldRadius(a: number, y: number): number {
  const f = 0.5 * Math.abs(Math.sin(5 * a + 0.35 * y + 0.7)) - 0.25 + 0.15 * Math.sin(8 * a - 0.6 * y + 2.1) + 0.12 * Math.sin(13 * a + 1.1 * y);
  return 1 + (0.02 + 0.2 * Math.pow(1 - y / 2, 1.8)) * f;
}
const trainZ = (y: number): number => (y < 1 ? -0.3 * (1 - y) * (1 - y) : 0);
const robePoint = (a: number, y: number, k = 1): V3 => { const [rx, rz] = robeProfile(y), f = foldRadius(a, y) * k; return [Math.sin(a) * rx * f, y, Math.cos(a) * rz * f + trainZ(y)]; };

const SHOULDER_X = 0.3, SHOULDER_Y = 1.78, SLEEVE_LEN = 0.64;

/** One wraith, about 2.2 m tall, hem at y = 0 with tatters hanging below, facing +Z. Shared by every instance. */
export function wraithGeometry(detail: 0 | 1 | 2): THREE.BufferGeometry {
  const d = DETAIL[detail], b = new GB();
  const rr = (i: number, salt: number): number => ihash(i, salt, 4242 + detail);

  // Robe: lofted rings from the neck to the flared hem, fold-displaced; the open hem is covered by the tatters.
  b.grid(d.robeRings, d.robeSeg, true, false, (i, j) => ({ p: robePoint(j / d.robeSeg * TAU, 2.0 * (1 - i / (d.robeRings - 1))) }), PART.robe, 0, 0);

  // Hood (apex to base) with the front cut open, and the black void behind the opening.
  const hoodP = (i: number, j: number): V3 => {
    const t = 1 - i / (d.hoodRows - 1), a = j / d.hoodSeg * TAU, e = Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.4)));
    return [Math.sin(a) * 0.215 * e, 1.82 + 0.4 * t, Math.cos(a) * 0.245 * e + 0.03 - 0.1 * t * t];
  };
  b.grid(d.hoodRows, d.hoodSeg, true, false, (i, j) => ({ p: hoodP(i, j) }), PART.robe, 0.5, 0, (i, j) => {
    const t = 1 - (i + 0.5) / (d.hoodRows - 1), am = (j + 0.5) / d.hoodSeg * TAU;
    const da = Math.abs(((am + Math.PI) % TAU) - Math.PI);   // angular distance from the front (+Z)
    const half = 1.0 * Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.5) / 0.46, 2)));
    return t > 0.1 && t < 0.96 && da < half;
  });
  b.grid(d.voidRows, d.voidSeg, true, false, (i, j) => {
    const ph = (i / (d.voidRows - 1)) * Math.PI, th = j / d.voidSeg * TAU;
    return { p: [Math.sin(ph) * Math.sin(th) * 0.15, 2.0 + Math.cos(ph) * 0.19, 0.01 + Math.sin(ph) * Math.cos(th) * 0.15] };
  }, PART.voidHole, 0, 0);
  if (d.pins) for (const sx of [-1, 1]) {
    const c: V3 = [sx * 0.045, 2.03, 0.152], base = b.pos.length / 3;
    const R = 0.012, ring = 5;
    const top = b.vert([c[0], c[1] + R, c[2]], PART.pin, 0, 0, 0), bot = b.vert([c[0], c[1] - R, c[2]], PART.pin, 0, 0, 0);
    for (let j = 0; j < ring; j++) { const a = j / ring * TAU; b.vert([c[0] + Math.cos(a) * R, c[1], c[2] + Math.sin(a) * R + 0.002], PART.pin, 0, 0, 0); }
    for (let j = 0; j < ring; j++) { const p = base + 2 + j, q = base + 2 + (j + 1) % ring; b.tri(top, p, q); b.tri(bot, q, p); }
  }

  // Arms: a wide bell sleeve (open at the cuff), a bony hand, and ragged strips hanging from the cuff. Modelled hanging straight
  // down from the shoulder; the shader poses them per instance.
  for (const side of [-1, 1]) {
    const sx = side * SHOULDER_X, rnd = 0.3 + 0.1 * side;
    const pts: V3[] = [], rad: number[] = [];
    const n = d.sleeveRings;
    for (let k = 0; k < n; k++) { const u = k / (n - 1); pts.push([sx, SHOULDER_Y - SLEEVE_LEN * u, 0]); rad.push(0.08 + 0.03 * u + 0.065 * Math.pow(u, 2.4)); }
    limb(b, pts, rad, d.sleeveSides, PART.robe, () => 0, rnd, side, false);
    // hand
    const wrist = SHOULDER_Y - 0.56;
    limb(b, [[sx, wrist, 0], [sx, wrist - 0.07, 0], [sx, wrist - 0.14, 0]], [0.022, 0.032, 0.026], d.fingerSides + 1, PART.bone, k => k * 0.08, rnd, side, false);
    const palmY = wrist - 0.14;
    const lens = [0.085, 0.095, 0.088, 0.07], offs = [-0.021, -0.007, 0.007, 0.021];
    for (let f = 0; f < d.fingers; f++) {
      const fi = d.fingers === 2 ? f * 2 : f, L = lens[fi] ?? 0.08, x0 = sx + (offs[fi] ?? 0) * side;
      const th = [0.1 + 0.05 * f, 0.5, 0.8], seg = [0.42, 0.33, 0.25];
      const pf: V3[] = [[x0, palmY, 0]]; const rf = [0.0085];
      let cy = palmY, cz = 0;
      for (let s = 0; s < 3; s++) { cy -= Math.cos(th[s]) * L * seg[s]; cz += Math.sin(th[s]) * L * seg[s]; pf.push([x0, cy, cz]); rf.push(0.0075 - 0.0017 * (s + 1)); }
      limb(b, pf, rf, d.fingerSides, PART.bone, k => 0.35 + 0.65 * (k / 3), rnd, side, true);
    }
    if (d.thumb) {
      const x0 = sx - side * 0.026, pf: V3[] = [[x0, palmY + 0.05, 0], [x0 - side * 0.02, palmY - 0.005, 0.018], [x0 - side * 0.03, palmY - 0.04, 0.045]];
      limb(b, pf, [0.01, 0.0085, 0.006], d.fingerSides, PART.bone, k => 0.3 + 0.7 * (k / 2), rnd, side, true);
    }
    // cuff tatters
    for (let s = 0; s < d.sleeveStrips; s++) {
      const a = (s + 0.5 * rr(s + side * 9, 1)) / d.sleeveStrips * TAU, r = 0.15;
      const top: V3 = [sx + Math.sin(a) * r, SHOULDER_Y - SLEEVE_LEN + 0.03, Math.cos(a) * r];
      ribbon(b, top, [Math.cos(a), 0, -Math.sin(a)], [0, -1, 0], [Math.sin(a), 0, Math.cos(a)], 0.22 + 0.28 * rr(s + side * 9, 2), 0.09 + 0.05 * rr(s + side * 9, 3), Math.max(3, d.stripRows - 1), 1, PART.tatter, rr(s + side * 9, 4), side, top);
    }
  }

  // Hem tatters: long separate shredded strips round the skirt, and (higher tiers) trailing wisps beneath.
  for (let s = 0; s < d.hemStrips; s++) {
    const a = (s + 0.6 * rr(s, 11)) / d.hemStrips * TAU, p = robePoint(a, 0.04, 0.97);
    const o: V3 = [Math.sin(a), 0, Math.cos(a)], down: V3 = [0, -1, -0.12];
    ribbon(b, p, [Math.cos(a), 0, -Math.sin(a)], down, o, 0.25 + 0.5 * rr(s, 12), 0.2 + 0.12 * rr(s, 13), d.stripRows, 1, PART.tatter, rr(s, 14), 0, [0, 0, 0]);
  }
  for (let s = 0; s < d.wisps; s++) {
    const a = (s + 0.5 * rr(s, 21)) / d.wisps * TAU, p = robePoint(a, 0.02, 0.9);
    ribbon(b, p, [Math.cos(a), 0, -Math.sin(a)], [0, -1, -0.3], [Math.sin(a), 0, Math.cos(a)], 0.9 + 0.5 * rr(s, 22), 0.2, 4, 0.6, PART.wisp, rr(s, 23), 0, [0, 0, 0]);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('aData', new THREE.Float32BufferAttribute(b.dat, 4));
  g.setAttribute('aAttach', new THREE.Float32BufferAttribute(b.att, 3));
  g.setIndex(b.idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────── Shaders ─────────────────────────

export const VERT = /* glsl */ `
attribute vec4 aData;   // part, sway (0..1 along a strip; fingertip glow for bones), random id, arm side (-1/0/1)
attribute vec3 aAttach; // where a sleeve strip hangs from (pre-pose)
attribute vec4 aInstA;  // phase, tint, fade, 0
attribute vec4 aPose;   // left pitch, left roll, right pitch, right roll
attribute vec4 aWind;   // relative wind in the wraith frame (x, z), gust, vertical bob speed
uniform float uTime;
varying vec3 vN; varying vec3 vWP; varying vec4 vData; varying vec3 vInst; varying float vSide; varying float vFlash;
#include <fog_pars_vertex>
mat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }
mat3 rotZ(float a){ float c = cos(a), s = sin(a); return mat3(c,s,0., -s,c,0., 0.,0.,1.); }
vec3 poseArm(vec3 p, inout vec3 n, float side, vec4 pose, float t){
  float pitch = (side < 0. ? pose.x : pose.z) + 0.05 * sin(t * 0.7 + side * 1.3);
  float roll = (side < 0. ? pose.y : pose.w) + 0.04 * sin(t * 0.9 + side * 2.1);
  vec3 S = vec3(side * 0.3, 1.78, 0.);
  vec3 q = p - S;
  float wgt = smoothstep(0.26, 0.40, -q.y);
  float bend = 0.2 + 0.5 * pitch + 0.06 * sin(t * 1.3 + side);
  mat3 Rb = rotX(-bend);
  vec3 E = vec3(0., -0.33, 0.);
  q = mix(q, E + Rb * (q - E), wgt);
  mat3 R = rotZ(roll * side) * rotX(-pitch);
  n = R * mix(n, Rb * n, wgt);
  return S + R * q;
}
void main(){
  float part = aData.x, sw = aData.y, rnd = aData.z, side = aData.w;
  float ph = aInstA.x, T = uTime;
  vec3 p = position, n = normal;
  float ly0 = p.y;
  bool arm = abs(side) > 0.5, tat = part > 2.5 && part < 4.5;
  if (arm) {
    vec3 nn = n;
    if (part > 2.5 && part < 3.5) { vec3 off = p - aAttach; p = poseArm(aAttach, nn, side, aPose, T + ph) + off; }
    else p = poseArm(p, nn, side, aPose, T + ph);
    n = nn;
  }
  // How freely this bit of cloth moves: stiff hood and shoulders, free hem, tatters and sleeve ends.
  float h = p.y;
  float fw = pow(clamp((1.75 - h) / 1.75, 0., 1.), 1.5);
  if (h < 0.) fw = 1. + min(-h, 0.9) * 0.4;
  if (arm && part < 0.5) fw = max(fw, smoothstep(0.3, 1.0, clamp((1.78 - position.y) / 0.64, 0., 1.)) * 0.85);
  if (arm && part > 1.5 && part < 2.5) fw = 0.;
  vec2 W = aWind.xy; float wl = length(W); vec2 wd = W / max(wl, 1e-3), perp = vec2(-wd.y, wd.x);
  float gust = aWind.z, vy = aWind.w;
  vec2 rad = normalize(p.xz + vec2(1e-4, 0.));
  float f2 = fw * fw;
  // streaming downwind (the skirt and sleeves trail off the side opposite the relative wind), swelling and easing as it gusts
  float stream = wl * (0.16 + 0.07 * sin(T * 1.1 + h * 2.4 + ph)) * f2;
  p.xz += wd * stream; p.y += stream * 0.3;
  // waves travelling down the cloth (phase lag with distance below the shoulders), fold ridges rippling, the hem billowing outward
  float ang = atan(p.x, p.z);
  p.xz += rad * (fw * 0.025 * sin(ang * 5. + T * 1.5 + h * 3.2 + ph));
  float bil = sin(T * 1.7 + h * 3.0 + ph * 2. + gust * 2.5);
  p.xz += rad * f2 * (0.03 + 0.07 * gust * min(wl, 1.2)) * bil;
  p.xz += perp * f2 * 0.05 * sin(T * 1.3 + h * 3.6 + ph * 1.7) * (0.4 + wl);
  // the cloth lags the body's bob: it settles and lifts after it
  p.y += -vy * 0.28 * f2 + 0.03 * f2 * bil;
  if (tat) {
    float k = part > 3.5 ? 1.8 : 1.;
    float amp = sw * sw * k;
    float spring = sin(T * (3.4 + rnd * 2.6) + rnd * 31. - sw * 4.5) + 0.3 * sin(T * (6.1 + rnd * 3.) + rnd * 57. - sw * 7.);
    float whip = amp * (0.12 + wl * 0.55);
    p.xz += wd * whip * (0.7 + 0.3 * spring);
    p.xz += perp * amp * (0.06 + 0.08 * wl) * spring;
    p.xz += wd * amp * wl * 0.12 * sin(T * 0.9 + rnd * 20. - sw * 2.);   // slow follow-through overshoot
    p.y += whip * 0.45 + amp * 0.04 * spring;
  }
  mat4 M = modelMatrix * instanceMatrix;
  vec4 wp = M * vec4(p, 1.);
  vWP = wp.xyz; vN = normalize(mat3(M) * n);
  vData = vec4(part, sw, rnd, ly0); vInst = aInstA.xyz; vSide = side; vFlash = aInstA.w;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

export const FRAG = /* glsl */ `
uniform float uNight, uAlpha; uniform vec3 uRim;
varying vec3 vN; varying vec3 vWP; varying vec4 vData; varying vec3 vInst; varying float vSide; varying float vFlash;
#include <fog_pars_fragment>
void main(){
  int part = int(vData.x + 0.5);
  float sw = vData.y, rnd = vData.z, ly = vData.w;
  bool front = gl_FrontFacing;
  vec3 N = normalize(vN); if (!front) N = -N;
  vec3 V = normalize(cameraPosition - vWP);
  float ndv = clamp(dot(N, V), 0., 1.);
  float fres = pow(1. - ndv, 2.8);
  vec3 L = normalize(vec3(0.35, 0.85, 0.4));
  float diff = max(dot(N, L), 0.);
  float tint = vInst.y;
  vec3 base = mix(mix(vec3(.050, .056, .078), vec3(.034, .040, .072), smoothstep(0., .5, tint)), vec3(.075, .052, .092), smoothstep(.5, 1., tint));
  float wet = 1. - smoothstep(0., 1.1, ly);
  float spec = pow(max(dot(reflect(-L, N), V), 0.), 22.) * 0.18 * wet;
  vec3 col; float alpha = 1.; bool soft = true;
  if (part == 1) {
    col = vec3(.003, .004, .007) + uRim * 0.12 * pow(1. - ndv, 3.) * (.5 + .5 * uNight); soft = false;
  } else if (part == 2) {
    col = vec3(.5, .56, .62) * (0.4 + 0.7 * diff) + uRim * (0.2 + 1.6 * sw * sw) * (0.5 + 1.0 * uNight); soft = false;
  } else if (part == 5) {
    if (uNight < 0.06) discard;
    col = vec3(.7, .9, 1.) * 2.; alpha = uNight; soft = false;
  } else if (part == 4) {
    col = uRim * 0.12; alpha = 0.2 * pow(1. - sw, 1.3) * (0.6 + 0.4 * uNight);
  } else if (part == 3) {
    vec3 lit = base * 0.8 * (0.55 + 1.0 * diff * (0.5 + 0.9 * uNight)) + vec3(.5, .6, .8) * spec;
    col = lit * lit * 1.6 + uRim * fres * (0.04 + 0.12 * uNight);
    if (rnd > 0.78) col = mix(col, vec3(.022, .002, .004), (front ? 0.2 : 0.4) * (0.4 + 0.6 * sw));
    alpha = (0.5 + 0.5 * rnd) * (1. - 0.55 * sw * sw);
  } else {
    if (front) {
      vec3 lit = base * (0.55 + 1.1 * diff * (0.5 + 0.9 * uNight)) + vec3(.5, .6, .8) * spec;
      col = lit * lit * 1.6 + uRim * fres * (0.05 + 0.14 * uNight) * (0.4 + 0.6 * smoothstep(0., 2., ly));
    } else {
      col = base * base * 0.5;
      if (abs(vSide) > 0.5) col += vec3(.004, .0007, .001);
      if (ly > 1.8) col = vec3(.002);
    }
    alpha = mix(.28, 1., smoothstep(0., .5, ly));
  }
  if (soft) alpha *= uAlpha;
  col += vec3(.55, .7, 1.) * vFlash * (part == 1 ? 0.3 : 1.);   // hit flash (server wraith enemies; ambient ones leave aInstA.w at 0)
  alpha *= vInst.z;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const SHADOW_VERT = /* glsl */ `
attribute float aA;
varying vec2 vUv; varying float vA;
#include <fog_pars_vertex>
void main(){
  vUv = position.xz; vA = aA;
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SHADOW_FRAG = /* glsl */ `
uniform float uNight;
varying vec2 vUv; varying float vA;
#include <fog_pars_fragment>
void main(){
  float r = length(vUv);
  if (r > 1.) discard;
  float core = pow(1. - r, 1.8);
  float ring = exp(-pow((r - 0.72) / 0.18, 2.)) * uNight;
  vec3 col = mix(vec3(0., .01, .02), vec3(.2, .35, .5), clamp(ring, 0., 1.) * 0.7);
  float a = (core * 0.9 + ring * 0.12) * vA;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// ───────────────────────── The wraiths of one island ─────────────────────────

export interface Wraiths {
  group: THREE.Group;
  body: THREE.InstancedMesh | null;
  shadow: THREE.InstancedMesh | null;
  specs: WraithSpec[];
  /** Instances drawn last frame. */
  readonly visible: number;
  readonly drawCalls: number;
  triangles: number;
  range: number;
  update(t: number, night: number, cam: THREE.Vector3, defX: number, defZ: number, rain: number, windDir: number, windStrength: number): void;
  dispose(): void;
}

export function buildWraiths(def: IslandDef, quality: Quality, seedKey = 'wraiths'): Wraiths {
  const tier = WRAITH_TIERS[quality];
  const specs = placeWraiths(def, quality, seedKey);
  const group = new THREE.Group(); group.name = 'haunted-wraiths';
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(o: T): T => { owned.push(o); return o; };
  const n = specs.length;
  let body: THREE.InstancedMesh | null = null, shadow: THREE.InstancedMesh | null = null;
  let triangles = 0;
  const A = new Float32Array(n * 4), P = new Float32Array(n * 4), Wd = new Float32Array(n * 4), SA = new Float32Array(n);
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uNight: { value: 0 }, uAlpha: { value: 0.6 }, uRim: { value: new THREE.Color(0.36, 0.55, 0.8) } }]);
  const sUniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uNight: uniforms.uNight }]);
  if (n) {
    const geo = own(wraithGeometry(tier.detail));
    triangles = (geo.index?.count ?? 0) / 3;
    const mat = own(new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: true, side: THREE.DoubleSide, fog: true }));
    geo.setAttribute('aInstA', new THREE.InstancedBufferAttribute(A, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aPose', new THREE.InstancedBufferAttribute(P, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aWind', new THREE.InstancedBufferAttribute(Wd, 4).setUsage(THREE.DynamicDrawUsage));
    body = new THREE.InstancedMesh(geo, mat, n);
    body.frustumCulled = false; body.castShadow = false; body.userData.skipAutoShadow = true; body.count = 0; body.visible = false;
    body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    body.name = 'wraith-bodies';
    group.add(body);

    const sg = own(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2));
    sg.deleteAttribute('uv'); sg.deleteAttribute('normal');
    sg.setAttribute('aA', new THREE.InstancedBufferAttribute(SA, 1).setUsage(THREE.DynamicDrawUsage));
    const sm = own(new THREE.ShaderMaterial({ uniforms: sUniforms, vertexShader: SHADOW_VERT, fragmentShader: SHADOW_FRAG, transparent: true, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    shadow = new THREE.InstancedMesh(sg, sm, n);
    shadow.frustumCulled = false; shadow.castShadow = false; shadow.userData.skipAutoShadow = true; shadow.count = 0; shadow.visible = false; shadow.renderOrder = -1;
    shadow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shadow.name = 'wraith-shadows';
    group.add(shadow);
  }

  const st = newWraithState();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(0, 0, 0, 'YXZ'), pv = new THREE.Vector3(), sv = new THREE.Vector3(), qI = new THREE.Quaternion();
  const out: Wraiths = {
    group, body, shadow, specs, visible: 0, drawCalls: n ? 2 : 0, triangles, range: tier.range,
    update(t, night, cam, defX, defZ, rain, windDir, windStrength): void {
      if (!body || !shadow) return;
      uniforms.uTime.value = t;
      uniforms.uNight.value = night;
      uniforms.uAlpha.value = (0.6 + 0.32 * night) * (1 - 0.25 * clamp01(rain));
      const R = tier.range, R2 = (R + 12) * (R + 12);
      let k = 0;
      for (let i = 0; i < n; i++) {
        const w = specs[i];
        const adx = defX + w.ax - cam.x, adz = defZ + w.az - cam.z;
        if (adx * adx + adz * adz > R2) continue;   // far: costs nothing
        wraithState(w, t, defX, defZ, windDir, windStrength, st);
        const dx = defX + st.x - cam.x, dz = defZ + st.z - cam.z, dy = st.y - cam.y;
        const dist = Math.sqrt(dx * dx + dz * dz + dy * dy * 0.25);
        const fade = 1 - smooth(R * 0.72, R, dist);
        if (fade <= 0.01) continue;
        q.setFromEuler(eu.set(st.pitch, st.yaw, st.roll));
        m4.compose(pv.set(st.x, st.y, st.z), q, sv.setScalar(w.scale));
        body.setMatrixAt(k, m4);
        const pose = ARM_POSES[w.pose];
        A[k * 4] = w.phase; A[k * 4 + 1] = w.tint; A[k * 4 + 2] = fade; A[k * 4 + 3] = 0;
        P[k * 4] = pose[0]; P[k * 4 + 1] = pose[1]; P[k * 4 + 2] = pose[2]; P[k * 4 + 3] = pose[3];
        Wd[k * 4] = st.wind.lx; Wd[k * 4 + 1] = st.wind.lz; Wd[k * 4 + 2] = st.wind.gust; Wd[k * 4 + 3] = st.vy;
        // ground patch: smaller and fainter the higher the wraith floats
        const hh = clamp((st.y - st.ground - 1) / 1.0, 0, 1);
        m4.compose(pv.set(st.x, st.ground + 0.1, st.z), qI, sv.setScalar(1.7 - 0.5 * hh));
        shadow.setMatrixAt(k, m4);
        SA[k] = (0.34 - 0.16 * hh) * fade * (0.8 + 0.2 * (1 - night));
        k++;
      }
      body.count = shadow.count = k;
      body.visible = shadow.visible = k > 0;
      (out as { visible: number }).visible = k;
      if (k) {
        body.instanceMatrix.needsUpdate = shadow.instanceMatrix.needsUpdate = true;
        (body.geometry.getAttribute('aInstA') as THREE.BufferAttribute).needsUpdate = true;
        (body.geometry.getAttribute('aPose') as THREE.BufferAttribute).needsUpdate = true;
        (body.geometry.getAttribute('aWind') as THREE.BufferAttribute).needsUpdate = true;
        (shadow.geometry.getAttribute('aA') as THREE.BufferAttribute).needsUpdate = true;
      }
    },
    dispose(): void {
      for (const o of owned) o.dispose();
      body?.dispose(); shadow?.dispose();
      group.removeFromParent();
    },
  };
  return out;
}
