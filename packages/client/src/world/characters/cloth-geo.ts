// Cloth primitives for the reference-cast bodies (reference-body.ts): parametric sheets with real thickness, lathed
// sleeves/trousers/torsos with sculpted folds, and thick open cuffs. Each returns an indexed BufferGeometry carrying
// only `position` + `normal` in root space, ready for `Sculpt.add(geo, 0,0,0)` (which bakes colour/bone/skin).
// Everything here is deterministic (no Math.random): tatters and fold jitter come from `hash`.
import * as T from 'three';

export type V3 = [number, number, number];
/** Sheet surface: u across the cloth [0,1], v from the attached edge (0) to the hem (1). */
export type SheetFn = (u: number, v: number) => V3;

/** Deterministic 0..1 hash of an integer (and optional seed). */
export function hash(i: number, seed = 0): number {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
}
export const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
/** Soft bump: 1 at x = c, 0 beyond ±w. */
export const bump = (x: number, c: number, w: number) => { const t = Math.min(1, Math.abs(x - c) / w); return (1 - t * t) * (1 - t * t); };

/**
 * Torn hem profile in [0,1] across u (1 = lowest point, i.e. at the full hem length). `teeth` points per unit u;
 * tooth depth varies by hash so the edge reads torn rather than zig-zag. Sample with nu = 2·teeth (or a multiple)
 * so grid columns land on tips and notches.
 */
export function tatter(u: number, teeth: number, seed: number, irregular = .55): number {
  const x = u * teeth, k = Math.min(teeth - 1, Math.floor(x)), t = x - k;
  const tip = 1 - Math.abs(2 * t - 1); // 0 at notches, 1 at tips
  const depth = 1 - irregular * hash(k, seed);
  return 1 - (1 - tip) * depth;
}

export interface SheetOpts {
  /** Back-face offset (m) behind the surface; 0 = single face (the character material is double-sided). */
  thick?: number;
  /** Shift the whole sheet outward along its normal (m), e.g. so a binding band stands proud of the cloth. */
  lift?: number;
  /** Which boundary edges get a rim strip when thick > 0 (v=1 hem, u=0/u=1 sides, v=0 top). Default: hem + sides. */
  rims?: { hem?: boolean; u0?: boolean; u1?: boolean; top?: boolean };
  /** Outward hint for orienting normals (default radial from the Y axis). */
  out?: (p: V3) => V3;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

class Builder {
  pos: number[] = [];
  idx: number[] = [];
  v(p: V3) { this.pos.push(p[0], p[1], p[2]); return this.pos.length / 3 - 1; }
  /** Triangle, flipped if needed so its normal faces `want`. */
  tri(a: number, b: number, c: number, want?: V3) {
    if (want) {
      const P = (i: number): V3 => [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]];
      const n = cross(sub(P(b), P(a)), sub(P(c), P(a)));
      if (dot(n, want) < 0) { this.idx.push(a, c, b); return; }
    }
    this.idx.push(a, b, c);
  }
  geo() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/**
 * Parametric cloth sheet with optional thickness: front face, a back face offset `thick` behind it, and rim strips
 * along the chosen boundary edges (separate vertices, so the rim reads as a crisp edge).
 */
export function clothSheet(f: SheetFn, nu: number, nv: number, o: SheetOpts = {}): T.BufferGeometry {
  const thick = o.thick ?? 0, lift = o.lift ?? 0, out = o.out ?? ((p: V3): V3 => [p[0], 0, p[2]]);
  const rims = o.rims ?? { hem: true, u0: true, u1: true };
  const P: V3[] = [], N: V3[] = [];
  const e = 1e-3;
  let sign = 0;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = j / nv;
    const p = f(u, v);
    const du = sub(f(Math.min(1, u + e), v), f(Math.max(0, u - e), v));
    const dv = sub(f(u, Math.min(1, v + e)), f(u, Math.max(0, v - e)));
    const n = norm(cross(du, dv));
    sign += dot(n, out(p));
    P.push(p); N.push(n);
  }
  const s = sign >= 0 ? 1 : -1;
  const at = (i: number, j: number) => j * (nu + 1) + i;
  const front = P.map((p, k): V3 => [p[0] + N[k][0] * s * lift, p[1] + N[k][1] * s * lift, p[2] + N[k][2] * s * lift]);
  const back = front.map((p, k): V3 => [p[0] - N[k][0] * s * thick, p[1] - N[k][1] * s * thick, p[2] - N[k][2] * s * thick]);
  const b = new Builder();
  const F = front.map(p => b.v(p));
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = F[at(i, j)], c = F[at(i + 1, j)], d = F[at(i + 1, j + 1)], g = F[at(i, j + 1)];
    const want: V3 = [N[at(i, j)][0] * s, N[at(i, j)][1] * s, N[at(i, j)][2] * s];
    b.tri(a, c, d, want); b.tri(a, d, g, want);
  }
  if (thick > 0) {
    const K = back.map(p => b.v(p));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = K[at(i, j)], c = K[at(i + 1, j)], d = K[at(i + 1, j + 1)], g = K[at(i, j + 1)];
      const want: V3 = [-N[at(i, j)][0] * s, -N[at(i, j)][1] * s, -N[at(i, j)][2] * s];
      b.tri(a, c, d, want); b.tri(a, d, g, want);
    }
    const rim = (ks: number[], dir: (k: number, k2: number) => V3) => {
      for (let m = 0; m < ks.length - 1; m++) {
        const k = ks[m], k2 = ks[m + 1];
        const a = b.v(front[k]), c = b.v(front[k2]), d = b.v(back[k2]), g = b.v(back[k]);
        const w = dir(k, k2);
        b.tri(a, c, d, w); b.tri(a, d, g, w);
      }
    };
    const range = (n: number, fn: (m: number) => number) => Array.from({ length: n + 1 }, (_, m) => fn(m));
    // Rim faces point away from the sheet interior: along +v at the hem, -u / +u at the sides, -v at the top.
    if (rims.hem) rim(range(nu, i => at(i, nv)), (k) => sub(P[k], P[k - (nu + 1)]));
    if (rims.top) rim(range(nu, i => at(i, 0)), (k) => sub(P[k], P[k + (nu + 1)]));
    if (rims.u0) rim(range(nv, j => at(0, j)), (k) => sub(P[k], P[k + 1]));
    if (rims.u1) rim(range(nv, j => at(nu, j)), (k) => sub(P[k], P[k - 1]));
  }
  return b.geo();
}

/** One cross-section ring of a lathe: height, half widths (x / z) and centre offset. */
export interface Ring { y: number; r: number; rz?: number; x?: number; z?: number }
/** Radial displacement (m) for a lathe vertex at angle `th` (0 = +Z front, PI/2 = +X) and height `y`. */
export type Fold = (th: number, y: number) => number;

export interface LatheOpts {
  fold?: Fold;
  /** Segments around, overriding the caller's default (e.g. more for angular folds). */
  seg?: number;
  /** Close the ends with a fan to a pole (height offset of the pole from its end ring; NaN/undefined = open). */
  capTop?: number; capBot?: number;
  /** Thick open tube: inner wall offset (m) inward, plus rims at the open ends. */
  thick?: number;
}

/** Lathed tube through `rings` (top → bottom), `seg` around, with optional fold displacement, caps or thickness. */
export function foldLathe(rings: Ring[], segDefault: number, o: LatheOpts = {}): T.BufferGeometry {
  const b = new Builder(), fold = o.fold ?? (() => 0), seg = o.seg ?? segDefault;
  const ring = (R: Ring, inset: number) => {
    const ids: number[] = [];
    for (let i = 0; i < seg; i++) {
      const th = i / seg * Math.PI * 2, f = fold(th, R.y) - inset;
      ids.push(b.v([(R.x ?? 0) + Math.sin(th) * (R.r + f), R.y, (R.z ?? 0) + Math.cos(th) * ((R.rz ?? R.r) + f)]));
    }
    return ids;
  };
  const wall = (rs: number[][], outward: boolean) => {
    for (let k = 0; k < rs.length - 1; k++) for (let i = 0; i < seg; i++) {
      const a = rs[k][i], c = rs[k][(i + 1) % seg], d = rs[k + 1][(i + 1) % seg], g = rs[k + 1][i];
      if (outward) { b.idx.push(a, g, c, c, g, d); } else { b.idx.push(a, c, g, c, d, g); }
    }
  };
  const outer = rings.map(R => ring(R, 0));
  wall(outer, true);
  const cap = (ids: number[], R: Ring, dy: number, top: boolean) => {
    const p = b.v([R.x ?? 0, R.y + dy, R.z ?? 0]);
    for (let i = 0; i < seg; i++) { const a = ids[i], c = ids[(i + 1) % seg]; if (top) b.idx.push(p, a, c); else b.idx.push(p, c, a); }
  };
  if (o.thick) {
    const inner = rings.map(R => ring(R, o.thick!));
    wall(inner, false);
    // End rims (separate vertices for a crisp edge).
    for (const [k, top] of [[0, true], [rings.length - 1, false]] as const) {
      if (top ? o.capTop !== undefined : o.capBot !== undefined) continue;
      const ro = ring(rings[k], 0), ri = ring(rings[k], o.thick);
      if (top) wall([ri, ro], true); else wall([ro, ri], true);
    }
  }
  if (o.capTop !== undefined && !Number.isNaN(o.capTop)) cap(o.thick ? ring(rings[0], o.thick) : outer[0], rings[0], o.capTop, true);
  if (o.capBot !== undefined && !Number.isNaN(o.capBot)) cap(o.thick ? ring(rings[rings.length - 1], o.thick) : outer[rings.length - 1], rings[rings.length - 1], o.capBot, false);
  return b.geo();
}

/** A fold band on a lathe: rings every `step` m within `w` of height `c`. */
export interface Zone { c: number; w: number; step: number }

/**
 * Ring heights from y0 (top) to y1 (bottom): `n` base rings (denser near the ends, where an ellipsoid profile curves
 * fastest) plus evenly spaced rings inside each fold zone, so fold displacement is sampled finely where it lives and
 * nowhere else.
 */
export function zoneYs(y0: number, y1: number, n: number, zones: Zone[] = []): number[] {
  const ys: number[] = [];
  for (let k = 0; k < n; k++) ys.push(y0 + (y1 - y0) * (.5 - .5 * Math.cos(Math.PI * k / (n - 1))));
  const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
  for (const z of zones) for (let y = z.c - z.w; y <= z.c + z.w + 1e-9; y += z.step) if (y > lo && y < hi) ys.push(y);
  ys.sort((a, b) => (y1 < y0 ? b - a : a - b));
  const out: number[] = [];
  for (const y of ys) if (!out.length || Math.abs(y - out[out.length - 1]) > .004) out.push(y);
  if (Math.abs(out[out.length - 1] - y1) > 1e-6) out[out.length - 1] = y1;
  return out;
}

/**
 * Rings sampling the outer envelope (max radius) of several vertical ellipsoids (cx, cy, rx, ry, rz) between y0 and
 * y1 (top → bottom): `n` rings, or explicit heights (see zoneYs). Lets a single lathe replace a stack of overlapping
 * ellipsoid parts. `ex` > 2 squares the profile off (a fuller, more tubular garment).
 */
export function ellRings(ells: { x?: number; z?: number; cy: number; rx: number; ry: number; rz: number }[], y0: number, y1: number, n: number | number[], ex = 2, minR = .004): Ring[] {
  const ys = typeof n === 'number' ? zoneYs(y0, y1, n) : n;
  return ys.map((y) => {
    let best: Ring = { y, r: minR, rz: minR, x: ells[0].x ?? 0, z: ells[0].z ?? 0 };
    for (const e of ells) {
      const q = Math.abs(y - e.cy) / e.ry;
      if (q >= 1) continue;
      const f = Math.pow(1 - Math.pow(q, ex), 1 / ex);
      if (e.rx * f > best.r) best = { y, r: Math.max(minR, e.rx * f), rz: Math.max(minR, e.rz * f), x: e.x ?? 0, z: e.z ?? 0 };
    }
    return best;
  });
}
