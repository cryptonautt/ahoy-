// Displaced head mesh for the reference cast (used by reference-head.ts).
// One welded lat/long grid cast from a point inside the skull: the base surface is the smooth union of the frozen
// skull and jaw ellipsoids (sculpt.ts HEAD), then analytic bumps sculpt the brow ridge, eye sockets, cheekbones,
// nose, philtrum, lips, chin, jaw angle and age folds. Face displacements move vertices along +Z only, so a face
// point keeps its (x, y) and overlay parts (lips, brows, folds) can be laid on the same surface with `at(x, y)`.
// Deterministic: no randomness; the same shape always yields the same geometry.
import * as T from 'three';
import { HEAD } from './sculpt';

export interface FaceShape {
  F: boolean;
  /** 0 = young, 1 = old (folds, crow's feet, heavier brow). */
  age: number;
  /** 0 = low (no socket carving, mild bumps), 1 = medium, 2 = high. */
  lod: 0 | 1 | 2;
  /** Brow ridge height (m). */
  brow: number;
  cheekbone: number; hollow: number; roundCheek: number;
  chin: number; jawAngle: number; jawCut: number;
  /** Inward pull of the lower face sides (cheeks to jaw), narrowing toward the chin. */
  taper: number;
  nose: { proj: number; bridge: number; tip: number; ala: number; alaX: number; hump: number; ball: number; tipY: number };
  lips: { w: number; upper: number; lower: number; smile: number };
  eye: { rx: number; ry: number; rz: number; sink: number };
}

/** Ray origin: inside both the skull and the jaw ellipsoid (male and female), forward of centre so the face
 *  subtends a wide angle and gets most of the grid. */
const O = { x: 0, y: 1.775, z: .045 };
const g = (dx: number, sx: number, dy: number, sy: number) => Math.exp(-((dx / sx) ** 2) - (dy / sy) ** 2);
const sstep = (e0: number, e1: number, x: number) => { const c = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return c * c * (3 - 2 * c); };
const smax = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k / 4; };

function rayEll(dx: number, dy: number, dz: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) {
  const ox = (O.x - cx) / rx, oy = (O.y - cy) / ry, oz = (O.z - cz) / rz, ex = dx / rx, ey = dy / ry, ez = dz / rz;
  const a = ex * ex + ey * ey + ez * ez, b = 2 * (ox * ex + oy * ey + oz * ez), c = ox * ox + oy * oy + oz * oz - 1;
  return (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
}

export class HeadSurface {
  readonly sk: { rx: number; ry: number; rz: number };
  readonly jaw: { cy: number; cz: number; rx: number; ry: number; rz: number };
  /** Eyeball centre z (eyes at ±HEAD.eyeX, HEAD.eyeY). */
  readonly eyeZ: number;
  constructor(readonly S: FaceShape) {
    const k = S.F ? 'f' : 'm';
    this.sk = { rx: HEAD.rx[k], ry: HEAD.ry[k], rz: HEAD.rz[k] };
    this.jaw = HEAD.jaw[k];
    // Eyeball front lands just behind the un-carved face surface at the eye centre.
    this.eyeZ = this.faceZ(HEAD.eyeX, HEAD.eyeY) - S.eye.rz - S.eye.sink;
  }
  /** Base radial distance along unit direction d (smooth union of skull and jaw). */
  ray(dx: number, dy: number, dz: number) {
    const { sk, jaw } = this;
    const a = rayEll(dx, dy, dz, 0, HEAD.cy, 0, sk.rx, sk.ry, sk.rz);
    const b = rayEll(dx, dy, dz, 0, jaw.cy, jaw.cz, jaw.rx, jaw.ry, jaw.rz);
    return smax(a, b, .018);
  }
  /** Front weight: face displacements fade out toward the sides/back. */
  private w(dz: number) { return sstep(.05, .42, dz); }
  /** Face relief (m, along +Z) at face point (x, y). */
  dz(x: number, y: number) {
    const S = this.S, X = Math.abs(x), F = S.F, lo = S.lod === 0;
    let d = 0;
    // Brow ridge (fades out above y 1.905 so fringes keep their clearance) and glabella.
    const browFade = 1 - sstep(1.896, 1.91, y);
    d += browFade * (S.brow * g(X - .05, .042, y - 1.886, .0135) + S.brow * .55 * g(x, .017, y - 1.877, .013));
    // Socket shadow around the eye (the eyeball itself is carved below).
    d -= (lo ? .002 : .0035) * g(X - HEAD.eyeX, .03, y - HEAD.eyeY, .02);
    // Cheekbones, hollows under them, round apple cheeks.
    d += S.cheekbone * g(X - .074, .026, y - 1.826, .016);
    d -= S.hollow * g(X - .074, .02, y - 1.772, .02);
    d += S.roundCheek * g(X - .058, .026, y - 1.786, .019);
    d += this.nose(x, y);
    // Muzzle (the lip/teeth mass), philtrum ridges.
    d += .006 * g(x, .04, y - 1.764, .024);
    if (!lo) d += .0013 * g(X - .0065, .0028, y - 1.770, .009) - .0008 * g(x, .003, y - 1.770, .009);
    // Lips: upper and lower roll, stomion groove, corner pockets.
    const L = S.lips, ux = x / L.w, env = Math.max(0, 1 - ux * ux), ym = HEAD.mouthY + L.smile * ux * ux;
    d += L.upper * Math.sqrt(env) * g(0, 1, y - (ym + .0058), .0045);
    d += L.lower * Math.sqrt(env) * g(0, 1, y - (ym - .0078), .0058);
    d -= .0022 * env * g(0, 1, y - ym, .0022);
    d -= .0025 * g(X - L.w * 1.05, .0045, y - (HEAD.mouthY + L.smile), .005);
    // Mentolabial sulcus and chin.
    d -= .0035 * g(x, .026, y - (F ? 1.729 : 1.726), .0065);
    d += S.chin * (F ? g(x, .019, y - 1.703, .016) : g(x, .029, y - 1.69, .02));
    // Age: nasolabial fold (crease + cheek bulge), under-eye bags.
    if (S.age > 0 && !lo) {
      const ax = .026, ay = 1.791, bx = .041 + L.w * .25, by = 1.742, vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy;
      const t = Math.min(1, Math.max(0, ((X - ax) * vx + (y - ay) * vy) / l2)), px = ax + vx * t, py = ay + vy * t;
      const sd = ((X - px) * -vy + (y - py) * vx) / Math.sqrt(l2), dist = Math.hypot(X - px, y - py);
      const ends = sstep(0, .12, t) * (1 - sstep(.9, 1.15, t));
      d += S.age * ends * (-.0026 * Math.exp(-(((dist) / .0035) ** 2)) + .0024 * Math.exp(-(((sd - .0065) / .0045) ** 2)));
      d += S.age * .0018 * g(X - .055, .014, y - 1.834, .0045);
    }
    return d;
  }
  /** Nose relief: dorsum from the nasion to the tip, steep columella underside, rounded tip and alar wings. */
  nose(x: number, y: number) {
    const n = this.S.nose, X = Math.abs(x), top = 1.873, tip = n.tipY, base = 1.783;
    let h: number, w: number;
    if (y >= tip) {
      const t = Math.min(1, Math.max(0, (top - y) / (top - tip)));
      h = n.proj * (.13 + .87 * t ** 1.25) + n.hump * Math.sin(Math.PI * t * .9) * t;
      w = n.bridge + (n.tip - n.bridge) * t * t;
      if (y > top) h *= Math.max(0, 1 - (y - top) / .012);
    } else {
      const u = Math.min(1, (tip - y) / (tip - base));
      h = n.proj * (1 - u * u);
      w = n.tip * (1 - .25 * u);
    }
    const ux = x / w, prof = ux * ux < 1 ? (1 - ux * ux) ** 2 : 0;
    let d = h * prof;
    d += n.ball * g(x, n.tip * .85, y - tip, .0075);
    d += n.ala * g(X - n.alaX, .0062, y - (base + .0075), .0062);
    d -= .0018 * g(X - (n.alaX + .0075), .0028, y - (base + .008), .007);
    return d;
  }
  /** Face z before eye carving (base + relief) at face point (x, y). */
  faceZ(x: number, y: number) { return this.solve(x, y).z; }
  /** Direction from O whose base hit has the given (x, y) on the front of the head. */
  private solve(x: number, y: number) {
    let zg = .11, t = 0, dx = 0, dy = 0, dz = 1;
    for (let k = 0; k < 8; k++) {
      const vx = x - O.x, vy = y - O.y, vz = zg - O.z, L = Math.hypot(vx, vy, vz);
      dx = vx / L; dy = vy / L; dz = vz / L; t = this.ray(dx, dy, dz);
      const zn = O.z + t * dz, done = Math.abs(zn - zg) < 1e-6;
      zg = zn;
      if (done) break;
    }
    return { x: O.x + t * dx, y: O.y + t * dy, z: zg + this.w(dz) * this.dz(x, y) + dz * this.radial(x, y, zg, dz), dz };
  }
  /** Eye carving: inside the eye ellipse the face is pulled behind the eyeball (lids cover the rim). */
  carve(x: number, y: number, z: number) {
    const E = this.S.eye;
    if (this.S.lod === 0) return z;
    for (const side of [-1, 1]) {
      const nx = (x - side * HEAD.eyeX) / E.rx, ny = (y - HEAD.eyeY) / E.ry, rho = Math.hypot(nx, ny);
      if (rho > 1.4) continue;
      // Pulled fully behind the eyeball out to the eye ellipse, back to the face by 1.38 (the lids, which merge into
      // the face by 1.3, always rise sooner than this, so they stay on top).
      const b = 1 - sstep(1.0, 1.38, rho);
      const zc = (rho < 1 ? this.eyeZ + E.rz * Math.sqrt(1 - rho * rho) : this.eyeZ) - .0018;
      z = z + (Math.min(z, zc) - z) * b;
    }
    return z;
  }
  /** Radial relief (m, along the ray) on the sides: temple hollow, jaw angle, lower-face taper, jawline. */
  radial(x: number, y: number, z: number, dz: number) {
    const S = this.S, X = Math.abs(x), side = Math.max(0, 1 - Math.abs(dz) * 1.4);
    let r = side * (-.0028 * g(X - .125, .022, y - 1.885, .024)) + S.jawAngle * g(X - .105, .024, y - 1.695, .022) * sstep(-.02, .03, z);
    r -= S.taper * (1 - sstep(1.70, 1.80, y)) * sstep(.025, .085, X) * sstep(-.045, .02, z);
    // Jawline: pull the underside of the jaw in below a line from the chin to the jaw angle, so the mandible edge reads.
    const below = 1.668 + .42 * Math.min(X, .12) - y;
    if (below > 0) r -= S.jawCut * sstep(0, .028, below) * sstep(.018, .05, X) * sstep(-.03, .02, z);
    return r;
  }
  /** Final surface point for a ray direction. */
  vertex(dx: number, dy: number, dz: number, carved = true): [number, number, number] {
    const t = this.ray(dx, dy, dz);
    let x = O.x + t * dx, y = O.y + t * dy, z = O.z + t * dz;
    const r = this.radial(x, y, z, dz);
    x += dx * r; y += dy * r; z += dz * r;
    const wz = this.w(dz);
    if (wz > 0) { z += wz * this.dz(x, y); if (carved) z = this.carve(x, y, z); }
    return [x, y, z];
  }
  /** Final front surface point at (x, y). */
  at(x: number, y: number): T.Vector3 {
    const p = this.solve(x, y);
    return new T.Vector3(x, y, this.carve(x, y, p.z));
  }
  /** Outward unit normal of the front surface at (x, y) (`carved` false: the face before the eye sockets are cut). */
  normalAt(x: number, y: number, e = .0015, carved = true): T.Vector3 {
    const z = (px: number, py: number) => carved ? this.at(px, py).z : this.faceZ(px, py);
    const zx = (z(x + e, y) - z(x - e, y)) / (2 * e), zy = (z(x, y + e) - z(x, y - e)) / (2 * e);
    return new T.Vector3(-zx, -zy, 1).normalize();
  }
}

/** Inverse-CDF warp: n+1 samples on [a, b] spaced inversely to `dens`. */
function warp(n: number, a: number, b: number, dens: (v: number) => number): number[] {
  const K = 1024, cum = [0];
  for (let k = 0; k < K; k++) cum.push(cum[k] + dens(a + (b - a) * (k + .5) / K));
  const out: number[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const target = cum[K] * i / n;
    while (k < K - 1 && cum[k + 1] < target) k++;
    out.push(a + (b - a) * (k + Math.min(1, (target - cum[k]) / (cum[k + 1] - cum[k]))) / K);
  }
  out[0] = a; out[n] = b;
  return out;
}

/** Move the sample nearest to `v` onto it (keeps order: only if it stays between its neighbours). */
function snap(a: number[], v: number) {
  let best = 1;
  for (let i = 1; i < a.length - 1; i++) if (Math.abs(a[i] - v) < Math.abs(a[best] - v)) best = i;
  if (v > a[best - 1] && v < a[best + 1]) a[best] = v;
}

/** Grid resolution per LOD: columns (even) around Y, rows pole to pole. */
export const HEAD_GRID = { 0: { n: 18, m: 14 }, 1: { n: 34, m: 28 }, 2: { n: 46, m: 37 } } as const;

/** Welded lat/long head mesh: columns crowd toward +Z, rows crowd into the face band (y ≈ 1.69–1.90). */
export function headMesh(surf: HeadSurface): T.BufferGeometry {
  const { n, m } = HEAD_GRID[surf.S.lod];
  // How strongly the grid crowds into the face: the low grid keeps more rows/columns on the crown and the silhouette.
  const wf = [2.2, 6, 9][surf.S.lod];
  const fz = .075; // approx. distance from O to the face plane, for mapping angles to face coordinates
  const half = warp(n / 2, 0, Math.PI, th => {
    const x = fz * Math.tan(Math.min(th, 1.4)), dxdth = fz / Math.cos(Math.min(th, 1.4)) ** 2;
    const face = th < 1.4 ? (1 + .7 * Math.exp(-((x / .02) ** 2)) + .45 * Math.exp(-(((x - HEAD.eyeX) / .018) ** 2))) * Math.exp(-((x / .11) ** 4)) : 0;
    return .32 + wf * face * dxdth;
  });
  snap(half, Math.PI / 2);
  const thetas = [...half, ...half.slice(1, -1).reverse().map(t => -t)];
  const phis = warp(m, -Math.PI / 2, Math.PI / 2, ph => {
    const c = Math.max(-1.35, Math.min(1.35, ph)), y = O.y + fz * Math.tan(c), dydph = fz / Math.cos(c) ** 2;
    const face = Math.abs(ph) < 1.35 ? (.7 + 1.1 * Math.exp(-(((y - 1.787) / .028) ** 2)) + .6 * Math.exp(-(((y - HEAD.eyeY) / .016) ** 2))) * sstep(1.66, 1.70, y) * (1 - sstep(1.90, 1.94, y)) : 0;
    return .38 + wf * face * dydph;
  });
  // A row through the skull's widest ring (side silhouette at HEAD.cy) and one through the eye line.
  snap(phis, Math.atan2(HEAD.cy - O.y, surf.sk.rx));
  const pos: number[] = [], pos0: number[] = [], idx: number[] = [];
  // O sits forward of the skull centre, so the rows near the crown are tilted back until the top pole hits the apex.
  const apex = Math.atan2(O.z, surf.sk.ry + HEAD.cy - O.y);
  const v = (th: number, ph: number) => {
    const dx = Math.cos(ph) * Math.sin(th), dy = Math.sin(ph), dz = Math.cos(ph) * Math.cos(th), a = apex * sstep(.6, Math.PI / 2, ph);
    const ex = dy * Math.cos(a) + dz * Math.sin(a), ez = -dy * Math.sin(a) + dz * Math.cos(a);
    const q = surf.vertex(dx, ex, ez, false);
    pos0.push(...q); pos.push(q[0], q[1], ez > .05 ? surf.carve(q[0], q[1], q[2]) : q[2]);
  };
  v(0, -Math.PI / 2);
  for (let j = 1; j < m; j++) for (const th of thetas) v(th, phis[j]);
  v(0, Math.PI / 2);
  const N = thetas.length, ring = (j: number, i: number) => 1 + (j - 1) * N + (i % N), top = 1 + (m - 1) * N;
  for (let i = 0; i < N; i++) idx.push(0, ring(1, i + 1), ring(1, i));
  for (let j = 1; j < m - 1; j++) for (let i = 0; i < N; i++) {
    const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
    idx.push(a, b, c, a, c, d);
  }
  for (let i = 0; i < N; i++) idx.push(ring(m - 1, i), ring(m - 1, i + 1), top);
  const geo = new T.BufferGeometry();
  // Normals come from the un-carved face: the socket pit is hidden under the lids, and its steep walls would
  // otherwise darken a ring of skin around each eye.
  geo.setAttribute('position', new T.Float32BufferAttribute(pos0, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  return geo;
}

/** A patch laid on the front surface: `uv(s, t)` gives face (x, y) for s, t in [0, 1]; `lift(s, t)` raises it along
 *  the surface normal (m). Grid ns × nt quads. */
export function surfacePatch(surf: HeadSurface, ns: number, nt: number, uv: (s: number, t: number) => [number, number], lift: (s: number, t: number) => number): T.BufferGeometry {
  return gridGeometry(ns, nt, (s, t) => {
    const [x, y] = uv(s, t), p = surf.at(x, y);
    return p.addScaledVector(surf.normalAt(x, y), lift(s, t));
  });
}

/** Indexed (ns+1) × (nt+1) grid from a point function, normals facing +Z overall (winding fixed automatically). */
export function gridGeometry(ns: number, nt: number, pt: (s: number, t: number) => T.Vector3, facing = new T.Vector3(0, 0, 1)): T.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= ns; i++) for (let j = 0; j <= nt; j++) { const p = pt(i / ns, j / nt); pos.push(p.x, p.y, p.z); }
  for (let i = 0; i < ns; i++) for (let j = 0; j < nt; j++) {
    const a = i * (nt + 1) + j, b = a + nt + 1;
    idx.push(a, b, b + 1, a, b + 1, a + 1);
  }
  return finishGeo(pos, idx, facing);
}

/** Disc fan + rings from a point function pt(angle 0..1, radius 0..1); rings ≥ 1. */
export function discGeometry(segs: number, rings: number, pt: (a: number, r: number) => T.Vector3, facing = new T.Vector3(0, 0, 1)): T.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const c = pt(0, 0); pos.push(c.x, c.y, c.z);
  for (let k = 1; k <= rings; k++) for (let i = 0; i < segs; i++) { const p = pt(i / segs, k / rings); pos.push(p.x, p.y, p.z); }
  const v = (k: number, i: number) => 1 + (k - 1) * segs + (i % segs);
  for (let i = 0; i < segs; i++) idx.push(0, v(1, i), v(1, i + 1));
  for (let k = 1; k < rings; k++) for (let i = 0; i < segs; i++) idx.push(v(k, i), v(k + 1, i), v(k + 1, i + 1), v(k, i), v(k + 1, i + 1), v(k, i + 1));
  return finishGeo(pos, idx, facing);
}

function finishGeo(pos: number[], idx: number[], facing: T.Vector3) {
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nrm = geo.getAttribute('normal');
  let sum = 0; for (let i = 0; i < nrm.count; i++) sum += nrm.getX(i) * facing.x + nrm.getY(i) * facing.y + nrm.getZ(i) * facing.z;
  if (sum < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    geo.setIndex(idx); geo.computeVertexNormals();
  }
  return geo;
}

/** Thin tube through points with explicit segment counts (Sculpt.line picks its own, which is too dense here). */
export function tube(points: number[][], r: number, segs: number, radial: number): T.BufferGeometry {
  const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(p[0], p[1], p[2])));
  return new T.TubeGeometry(curve, segs, r, radial, false);
}
