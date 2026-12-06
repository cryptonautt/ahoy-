// Geometry kit for hair, beards and headwear (reference-hair.ts): tapered locks, scalp caps with a hairline, bands
// that hug the skull, lathed hats and free-form grids. Everything is placed against the frozen HEAD envelope in
// sculpt.ts only, never against the current face parts, so the face can be re-sculpted underneath.
// Every builder returns an indexed BufferGeometry with smooth normals, in root space, ready for `s.add(g,0,0,0)`.
import * as T from 'three';
import { HEAD, type RefCtx } from './sculpt';

export type V3 = [number, number, number];
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smoothstep; a > b gives the falling edge. */
export const ss = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const add3 = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const norm3 = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Skull and jaw envelope for one figure (HEAD with the male or female radii picked). */
export interface Env {
  F: boolean; cy: number; rx: number; ry: number; rz: number; top: number; earX: number;
  jaw: { cy: number; cz: number; rx: number; ry: number; rz: number };
}
export function headEnv(r: Pick<RefCtx, 'F'>): Env {
  const g = r.F ? 'f' : 'm';
  return { F: r.F, cy: HEAD.cy, rx: HEAD.rx[g], ry: HEAD.ry[g], rz: HEAD.rz[g], top: HEAD.top[g], earX: HEAD.earX[g], jaw: HEAD.jaw[g] };
}

/** Outward normal of the skull ellipsoid through p. */
export function skullN(e: Env, p: V3): V3 { return norm3([p[0] / (e.rx * e.rx), (p[1] - e.cy) / (e.ry * e.ry), p[2] / (e.rz * e.rz)]); }
/** Normalised skull radius of p (1 = on the skull surface, < 1 inside). */
export function skullR(e: Env, p: V3): number { return Math.hypot(p[0] / e.rx, (p[1] - e.cy) / e.ry, p[2] / e.rz); }
/** Polar angle (0 = crown) of the skull latitude at height y. */
export function polAt(e: Env, y: number): number { return Math.acos(clamp((y - e.cy) / e.ry, -1, 1)); }
/**
 * Point on the skull at azimuth `az` (0 = front +Z, +PI/2 = character's left +X) and polar angle `pol` (0 = crown,
 * PI/2 = widest), pushed `off` metres out along the surface normal.
 */
export function skullPt(e: Env, az: number, pol: number, off = 0): V3 {
  const sp = Math.sin(pol), p: V3 = [e.rx * sp * Math.sin(az), e.cy + e.ry * Math.cos(pol), e.rz * sp * Math.cos(az)];
  return off ? add3(p, skullN(e, p), off) : p;
}
/** Same, addressed by height instead of polar angle. */
export const skullAtY = (e: Env, az: number, y: number, off = 0) => skullPt(e, az, polAt(e, y), off);

/** Distance from the vertical axis (x = 0, z = 0) to the far side of an ellipsoid along a horizontal ray, or 0. */
function rayEll(sx: number, sz: number, y: number, cy: number, cz: number, a: number, b: number, c: number): number {
  const q = 1 - ((y - cy) / b) ** 2;
  if (q <= 0) return 0;
  const A = (sx / a) ** 2 + (sz / c) ** 2, Bq = -2 * sz * cz / (c * c), C = (cz / c) ** 2 - q;
  const disc = Bq * Bq - 4 * A * C;
  return disc < 0 ? 0 : Math.max(0, (-Bq + Math.sqrt(disc)) / (2 * A));
}
/** Horizontal distance from the head axis to the face surface (union of skull and jaw) at azimuth az and height y. */
export function faceR(e: Env, az: number, y: number): number {
  const sx = Math.sin(az), sz = Math.cos(az), j = e.jaw;
  return Math.max(rayEll(sx, sz, y, e.cy, 0, e.rx, e.ry, e.rz), rayEll(sx, sz, y, j.cy, j.cz, j.rx, j.ry, j.rz));
}
/** Point on that face surface pushed `off` further out along the horizontal ray. */
export function facePt(e: Env, az: number, y: number, off = 0): V3 {
  const h = faceR(e, az, y) + off;
  return [Math.sin(az) * h, y, Math.cos(az) * h];
}

export interface GridOpt {
  /** Columns wrap around (u = i / nu) instead of running edge to edge (u = i / (nu - 1)). */
  wrapU?: boolean;
  /** Rows wrap around (v = j / nv). */
  wrapV?: boolean;
  /** Close row 0 / the last row with a single vertex (crown of a cap, tip of a lock). */
  poleStart?: V3; poleEnd?: V3;
  /** Keep only the quads for which this returns true (two-tone weaves are two masked grids). */
  mask?: (i: number, j: number) => boolean;
}
/** Generic quad grid: `at(u, v, i, j)` gives each vertex. The building block for every surface in this module. */
export function gridGeo(nu: number, nv: number, at: (u: number, v: number, i: number, j: number) => V3, o: GridOpt = {}): T.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const du = o.wrapU ? nu : Math.max(1, nu - 1), dv = o.wrapV ? nv : Math.max(1, nv - 1);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) pos.push(...at(i / du, j / dv, i, j));
  const id = (i: number, j: number) => (j % nv) * nu + (i % nu);
  const ci = o.wrapU ? nu : nu - 1, cj = o.wrapV ? nv : nv - 1;
  for (let j = 0; j < cj; j++) for (let i = 0; i < ci; i++) {
    if (o.mask && !o.mask(i, j)) continue;
    const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
    idx.push(a, b, d, b, c, d);
  }
  const pole = (p: V3, j: number, flip: boolean) => {
    const v = pos.length / 3; pos.push(...p);
    for (let i = 0; i < ci; i++) flip ? idx.push(v, id(i + 1, j), id(i, j)) : idx.push(v, id(i, j), id(i + 1, j));
  };
  if (o.poleStart) pole(o.poleStart, 0, false);
  if (o.poleEnd) pole(o.poleEnd, nv - 1, true);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface LockOpt {
  /** Half-width at the fullest point (m). */
  w: number;
  /** Thickness as a fraction of the width (1 = round, .3 = flat ribbon). */
  th?: number;
  /** Length segments and cross-section sides. */
  seg: number; rad: number;
  /** Root and tip size as a fraction of the full width (tip 0 closes to a point). */
  root?: number; tip?: number;
  /** Where (0..1 along the lock) it is fullest; the taper runs from there to the tip with exponent `pow`. */
  full?: number; pow?: number;
  /** Direction the flat side of the lock faces (default: away from the skull centre). */
  out?: (p: V3, t: number) => V3;
}
/** Width profile (0..1) along a lock: root volume, fullest at `full`, tapering to `tip`. */
export function lockProfile(t: number, o: Pick<LockOpt, 'root' | 'tip' | 'full' | 'pow'>): number {
  const root = o.root ?? .7, tip = o.tip ?? 0, full = o.full ?? .22, pow = o.pow ?? 1.5;
  if (t <= full) return lerp(root, 1, ss(0, full, t));
  return 1 - (1 - tip) * Math.pow((t - full) / (1 - full), pow);
}
/**
 * Tapered lock (hair clump, braid lobe, moustache, ribbon tail) along a centripetal Catmull-Rom curve through `pts`.
 * Elliptical cross-section whose wide axis lies flat against the `out` direction, so locks lie on the scalp instead
 * of twisting like Frenet-framed tubes. The root ring is left open (bury it in the scalp/skin); the tip closes.
 */
export function lockGeo(pts: V3[], o: LockOpt): T.BufferGeometry {
  const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], p[1], p[2])), false, 'centripetal');
  const n = Math.max(2, o.seg), rad = Math.max(3, o.rad), th = o.th ?? .6, tip = o.tip ?? 0;
  const rings = tip > 0 ? n + 1 : n;
  const frames: { p: T.Vector3; a: T.Vector3; b: T.Vector3; f: number }[] = [];
  let prevA: T.Vector3 | undefined;
  const out = new T.Vector3();
  for (let i = 0; i < rings; i++) {
    const t = i / n, p = curve.getPointAt(t), tg = curve.getTangentAt(t).normalize();
    if (o.out) out.set(...o.out([p.x, p.y, p.z], t)); else out.set(p.x, p.y - HEAD.cy, p.z);
    const a = new T.Vector3().crossVectors(tg, out);
    if (a.lengthSq() < 1e-12) a.copy(prevA ?? new T.Vector3(1, 0, 0)); else a.normalize();
    if (prevA && a.dot(prevA) < 0) a.negate();
    prevA = a;
    frames.push({ p, a, b: new T.Vector3().crossVectors(a, tg).normalize(), f: lockProfile(t, o) * o.w });
  }
  const tipP = curve.getPointAt(1);
  return gridGeo(rad, rings, (u, _v, _i, j) => {
    const { p, a, b, f } = frames[j], ang = u * Math.PI * 2;
    return [p.x + (a.x * Math.cos(ang) + b.x * Math.sin(ang) * th) * f, p.y + (a.y * Math.cos(ang) + b.y * Math.sin(ang) * th) * f, p.z + (a.z * Math.cos(ang) + b.z * Math.sin(ang) * th) * f];
  }, { wrapU: true, poleEnd: [tipP.x, tipP.y, tipP.z] });
}

export interface CapOpt {
  /** Hairline: polar angle (from the crown) where the hair ends, per azimuth. */
  edge: (az: number) => number;
  /** Hair thickness (m) over the skull at (az, pol). The cap tucks into the skin along the hairline. */
  thick: (az: number, pol: number) => number;
  nu: number; nv: number;
  /** Fraction of the crown→hairline span over which the thickness fades into the skin (default .2). */
  tuck?: number;
  /** Azimuth of the u = 0 seam (default the back of the head). */
  seam?: number;
}
/** Scalp volume that follows the skull from the crown to a shaped hairline (forehead, temples, around the ears, nape). */
export function capGeo(e: Env, o: CapOpt): T.BufferGeometry {
  const tuck = o.tuck ?? .2, seam = o.seam ?? Math.PI;
  return gridGeo(o.nu, o.nv, (u, v) => {
    const az = seam + u * Math.PI * 2, w = (v + 1 / o.nv) / (1 + 1 / o.nv), pol = w * o.edge(az);
    const fade = ss(1, 1 - tuck, w);
    return skullPt(e, az, pol, lerp(-.0025, o.thick(az, pol), fade));
  }, { wrapU: true, poleStart: skullPt(e, 0, 0, o.thick(0, 0)) });
}

/** Piecewise-linear table lookup, symmetric in |x| when `sym` (used for hairlines: [azimuth, height] pairs). */
export function table(pts: [number, number][], sym = true) {
  return (x: number) => {
    let a = sym ? Math.abs(Math.atan2(Math.sin(x), Math.cos(x))) : x;
    if (a <= pts[0][0]) return pts[0][1];
    for (let k = 1; k < pts.length; k++) if (a <= pts[k][0]) return lerp(pts[k - 1][1], pts[k][1], (a - pts[k - 1][0]) / (pts[k][0] - pts[k - 1][0]));
    return pts[pts.length - 1][1];
  };
}

export interface BandOpt {
  /** Centre-line height at azimuth az. */
  y: (az: number) => number;
  /** Gap between the skull and the band's inner face (hair under it). */
  gap: (az: number) => number;
  /** Half height and thickness of the rounded cross-section. */
  h: number | ((az: number) => number); t: number;
  nu: number; rad?: number;
  /** Azimuth range; the full circle when omitted (open bands bury their ends in hair). */
  az0?: number; az1?: number;
}
/** Cloth band, strap or metal headband hugging the skull at a (possibly tilted) height. */
export function bandGeo(e: Env, o: BandOpt): T.BufferGeometry {
  const full = o.az0 === undefined, a0 = o.az0 ?? -Math.PI, a1 = o.az1 ?? Math.PI, rad = o.rad ?? 6;
  const H = typeof o.h === 'number' ? () => o.h as number : o.h;
  const ctr = (az: number) => { const p = skullAtY(e, az, o.y(az)); return add3(p, skullN(e, p), o.gap(az) + o.t / 2); };
  return gridGeo(rad, o.nu, (u, v) => {
    const az = lerp(a0, a1, v), c = ctr(az), n = skullN(e, skullAtY(e, az, o.y(az))), c2 = ctr(az + .01);
    const d = norm3([c2[0] - c[0], c2[1] - c[1], c2[2] - c[2]]);
    // Up direction across the band: perpendicular to the normal and the band direction.
    let up: V3 = norm3([n[1] * d[2] - n[2] * d[1], n[2] * d[0] - n[0] * d[2], n[0] * d[1] - n[1] * d[0]]);
    if (up[1] < 0) up = [-up[0], -up[1], -up[2]];
    const ang = u * Math.PI * 2, cs = Math.cos(ang), sn = Math.sin(ang);
    const kx = Math.sign(cs) * Math.pow(Math.abs(cs), .6) * o.t / 2, ky = Math.sign(sn) * Math.pow(Math.abs(sn), .6) * H(az);
    return [c[0] + n[0] * kx + up[0] * ky, c[1] + n[1] * kx + up[1] * ky, c[2] + n[2] * kx + up[2] * ky];
  }, { wrapU: true, wrapV: full });
}

export interface LatheOpt {
  /** Elliptical footprint scale in x and z. */
  sx?: number; sz?: number;
  /** Per-azimuth deformation of each profile point (brim droop, dents): returns [r, y]. */
  warp?: (az: number, r: number, y: number, k: number) => [number, number];
  mask?: (i: number, j: number) => boolean;
  /** Close the last profile point (r = 0) with a single vertex. */
  pole?: boolean;
}
/** Surface of revolution around the y axis from a [radius, height] profile (hat crowns, brims, buttons). */
export function latheGeo(profile: [number, number][], nu: number, o: LatheOpt = {}): T.BufferGeometry {
  const sx = o.sx ?? 1, sz = o.sz ?? 1, last = profile.length - 1;
  const rows = o.pole ? last : profile.length;
  const pt = (az: number, k: number): V3 => {
    let [r, y] = profile[k];
    if (o.warp) [r, y] = o.warp(az, r, y, k);
    return [Math.sin(az) * r * sx, y, Math.cos(az) * r * sz];
  };
  const tip = o.pole ? pt(0, last) : undefined;
  return gridGeo(nu, rows, (u, _v, _i, j) => pt(u * Math.PI * 2, j), { wrapU: true, mask: o.mask, poleEnd: tip });
}

/** Deterministic hash noise in [-1, 1] (no Math.random: builds must be identical). */
export function hash(n: number): number { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; }
