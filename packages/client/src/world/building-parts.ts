// Building parts: the reusable geometry the detailed village buildings are assembled from, drawn into a Mesher in BUILDING-LOCAL
// coordinates (+X across the front, +Z toward the door, +Y up, origin at the floor centre). Everything is pure and deterministic
// (hash keys, never Math.random). A wall `Frame` maps (u along the wall as seen from outside, y, n outward) to local space, so
// the same code dresses the front, back and side walls and the roof slopes.
//
// Surface kinds are tagged on the vertices (Mesher.setMat) so the building shader (building-textures.ts) can lay the right
// detail picture over the vertex colours: 0 timber, 1 plaster / stone, 2 thatch, 3 shingle / tile.
import * as THREE from 'three';
import { hashStr, type Mesher } from './mesher';

export type P3 = [number, number, number];
export type RoofStyle = 'thatch' | 'plank' | 'tile';
/** 0 = silhouette only, 1 = most detail, 2 = everything (matches settlements' Detail). */
export type Lod = 0 | 1 | 2;
export const MAT = { timber: 0, plaster: 1, thatch: 2, shingle: 3 } as const;

// ───────── Colour helpers ─────────
const _c = new THREE.Color();
const _c2 = new THREE.Color();
/** Multiply a colour's brightness (linear). Returns a hex number the Mesher accepts. */
export function shade(hex: string | number, f: number): number {
  _c.set(hex as THREE.ColorRepresentation);
  _c.r = Math.min(1, _c.r * f); _c.g = Math.min(1, _c.g * f); _c.b = Math.min(1, _c.b * f);
  return _c.getHex();
}
/** Blend two colours (t = 0 gives `a`). */
export function mixc(a: string | number, b: string | number, t: number): number {
  _c.set(a as THREE.ColorRepresentation); _c2.set(b as THREE.ColorRepresentation);
  return _c.lerp(_c2, Math.max(0, Math.min(1, t))).getHex();
}
/** A colour varied by a hash key (brightness +-amt, a hint of warm / cool). */
export function jit(hex: string | number, key: string, salt: number, amt: number): number {
  const r = hashStr(key, salt);
  return shade(hex, 1 + (r - 0.5) * 2 * amt);
}
export const rnd = (key: string, salt = 0): number => hashStr(key, salt);
export const pickOf = <T,>(arr: readonly T[], h: number): T => arr[Math.min(arr.length - 1, Math.floor(h * arr.length))];

// ───────── Frames ─────────
export interface Frame { ox: number; oz: number; ux: number; uz: number; nx: number; nz: number }
/** Wall frames of a w x d building: u runs to the right as seen from outside, n points out of the wall. */
export const frameFront = (_w: number, d: number): Frame => ({ ox: 0, oz: d / 2, ux: 1, uz: 0, nx: 0, nz: 1 });
export const frameBack = (_w: number, d: number): Frame => ({ ox: 0, oz: -d / 2, ux: -1, uz: 0, nx: 0, nz: -1 });
export const frameRight = (w: number, _d: number): Frame => ({ ox: w / 2, oz: 0, ux: 0, uz: -1, nx: 1, nz: 0 });
export const frameLeft = (w: number, _d: number): Frame => ({ ox: -w / 2, oz: 0, ux: 0, uz: 1, nx: -1, nz: 0 });
/** Local point from wall coordinates. */
export const fp = (f: Frame, u: number, y: number, n: number): P3 => [f.ox + f.ux * u + f.nx * n, y, f.oz + f.uz * u + f.nz * n];

// ───────── Primitives ─────────
/** A quad whose winding is fixed by a hint direction (the side that should face the viewer). */
export function qn(m: Mesher, a: P3, b: P3, c: P3, d: P3, color: string | number, hint: P3): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) m.quad(d, c, b, a, color); else m.quad(a, b, c, d, color);
}
/** A triangle whose winding is fixed by a hint direction. */
export function tn(m: Mesher, a: P3, b: P3, c: P3, color: string | number, hint: P3): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) m.tri3(a, c, b, color); else m.tri3(a, b, c, color);
}
/** An upright quad on a wall: u0..u1 across, y0..y1 up, at distance n from the wall plane. */
export function fq(m: Mesher, f: Frame, u0: number, y0: number, u1: number, y1: number, n: number, color: string | number): void {
  m.quad(fp(f, u0, y0, n), fp(f, u1, y0, n), fp(f, u1, y1, n), fp(f, u0, y1, n), color);
}
/** A slab standing on a wall (front face, both ends and the top; the back is against the wall). */
export function slabF(m: Mesher, f: Frame, u0: number, u1: number, y0: number, y1: number, n0: number, n1: number, color: string | number, top: string | number = color, ends = true): void {
  fq(m, f, u0, y0, u1, y1, n1, color);
  if (ends) {
    qn(m, fp(f, u0, y0, n1), fp(f, u0, y1, n1), fp(f, u0, y1, n0), fp(f, u0, y0, n0), color, [-f.ux, 0, -f.uz]);
    qn(m, fp(f, u1, y0, n1), fp(f, u1, y1, n1), fp(f, u1, y1, n0), fp(f, u1, y0, n0), color, [f.ux, 0, f.uz]);
  }
  qn(m, fp(f, u0, y1, n0), fp(f, u1, y1, n0), fp(f, u1, y1, n1), fp(f, u0, y1, n1), top, [0, 1, 0]);
}
/** An oriented box from `a` to `b` (tw wide across the horizontal-ish side, th across the other). Used for beams, braces, rafters. */
export function beam(m: Mesher, a: P3, b: P3, tw: number, th: number, color: string | number, capEnds = true): void {
  const ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2], L = Math.hypot(ax, ay, az) || 1;
  const x = ax / L, y = ay / L, z = az / L;
  // s = axis x ref (ref = up unless nearly vertical), t = axis x s.
  let rx = 0, ry = 1, rz = 0;
  if (Math.abs(y) > 0.96) { rx = 1; ry = 0; rz = 0; }
  let sx = y * rz - z * ry, sy = z * rx - x * rz, sz = x * ry - y * rx; const sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
  const tx = y * sz - z * sy, ty = z * sx - x * sz, tz = x * sy - y * sx;
  const corner = (end: P3, i: number): P3 => {
    const a1 = i === 0 || i === 3 ? 1 : -1, b1 = i < 2 ? 1 : -1;
    return [end[0] + sx * a1 * tw / 2 + tx * b1 * th / 2, end[1] + sy * a1 * tw / 2 + ty * b1 * th / 2, end[2] + sz * a1 * tw / 2 + tz * b1 * th / 2];
  };
  const A = [0, 1, 2, 3].map(i => corner(a, i)), B = [0, 1, 2, 3].map(i => corner(b, i));
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, cz = (a[2] + b[2]) / 2;
  const face = (p: P3[]) => {
    const fx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4 - cx, fy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4 - cy, fz = (p[0][2] + p[1][2] + p[2][2] + p[3][2]) / 4 - cz;
    qn(m, p[0], p[1], p[2], p[3], color, [fx, fy, fz]);
  };
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; face([A[i], A[j], B[j], B[i]]); }
  if (capEnds) { face([A[0], A[1], A[2], A[3]]); face([B[0], B[1], B[2], B[3]]); }
}

// ───────── Stone ─────────
const STONES = ['#8d887e', '#7c776d', '#9a9486', '#6e695f', '#a39c8c'];
const CORAL = ['#b9ad96', '#a89c86', '#c5b9a0', '#9d917c'];
/** Courses of irregular stone blocks on a wall frame (front faces only, tiny relief, dark mortar shows between). */
export function stoneCourses(m: Mesher, f: Frame, W: number, y0: number, y1: number, seed: string, coral: boolean, lod: Lod): void {
  const pal = coral ? CORAL : STONES, rows = Math.max(2, Math.round((y1 - y0) / (lod > 1 ? 0.17 : 0.24))), rh = (y1 - y0) / rows;
  m.setMat(MAT.plaster);
  for (let r = 0; r < rows; r++) {
    let u = -W / 2 - 0.04 - rnd(seed, r) * 0.3, i = 0;
    while (u < W / 2 + 0.04) {
      const bw = 0.32 + rnd(seed, r * 31 + i) * 0.55, ua = Math.max(u, -W / 2 - 0.04), ub = Math.min(u + bw, W / 2 + 0.04);
      if (ub - ua > 0.05) {
        const lift = 0.012 + rnd(seed, r * 57 + i + 3) * 0.035;
        fq(m, f, ua + 0.012, y0 + r * rh + 0.008, ub - 0.012, y0 + (r + 1) * rh - 0.008, lift, jit(pickOf(pal, rnd(seed, r * 13 + i + 9)), seed, r * 91 + i, 0.1));
      }
      u += bw; i++;
    }
  }
  m.setMat(MAT.timber);
}

// ───────── Roofs ─────────
export interface SlopeOpts { style: RoofStyle; colors: readonly (string | number)[]; seed: string; dark: string | number; lod: Lod }
const ROW_H: Record<RoofStyle, number> = { thatch: 0.5, plank: 0.3, tile: 0.34 };
const SEG_W: Record<RoofStyle, number> = { thatch: 0.42, plank: 0.62, tile: 0.4 };
const THICK: Record<RoofStyle, number> = { thatch: 0.22, plank: 0.05, tile: 0.045 };

/**
 * Courses of thatch bundles, shingles or clay tiles up one roof slope. In wall coordinates the slope runs from the eave edge
 * (y0, n0) up to (y1, n1); u0..u1 is along the eave. Each course overlaps the one below (its lower edge stands proud), bundles
 * are staggered row to row and every piece has its own colour; thatch gets a thick, ragged, dripping lower edge.
 */
export function slopeRows(m: Mesher, f: Frame, u0: number, u1: number, y0: number, n0: number, y1: number, n1: number, o: SlopeOpts): void {
  const dn = n1 - n0, dy = y1 - y0, L = Math.hypot(dn, dy);
  const nrmN = dy / L, nrmY = -dn / L;                 // outward normal in (n, y)
  const rows = Math.max(2, Math.round(L / ROW_H[o.style]));
  const segW = SEG_W[o.style] * (o.lod > 1 ? 1 : 1.6), th = THICK[o.style];
  const pt = (u: number, s: number, off: number): P3 => fp(f, u, y0 + dy * s + nrmY * off, n0 + dn * s + nrmN * off);
  const out: P3 = [f.nx * nrmN, nrmY, f.nz * nrmN];
  const down: P3 = [-f.nx * dn / L, -dy / L, -f.nz * dn / L];
  m.setMat(o.style === 'thatch' ? MAT.thatch : MAT.shingle);
  const step = o.style === 'thatch' ? 0.07 : 0.035;
  for (let r = 0; r < rows; r++) {
    const s0 = r / rows, s1 = (r + 1) / rows;
    const topOff = th * (1 - s1 * 0.55), baseOff = th * (1 - s0 * 0.55);
    const stag = rnd(o.seed, r * 7 + 1) * segW;
    let u = u0 - stag, k = 0;
    while (u < u1 - 0.01) {
      const wv = segW * (0.8 + rnd(o.seed, r * 101 + k) * 0.5);
      const ua = Math.max(u, u0), ub = Math.min(u + wv, u1);
      if (ub - ua > 0.04) {
        const key = `${o.seed}.${r}.${k}`;
        let col = jit(pickOf(o.colors, rnd(key, 1)), key, 2, o.style === 'thatch' ? 0.13 : 0.16);
        if (o.style === 'tile' && k % 2) col = shade(col, 0.9);   // pan / cover tiles alternate
        // The foot of a roof is damp and mossy; rows near the ridge are bleached.
        if (r === 0) col = mixc(col, 0x55603a, 0.18 * rnd(key, 3));
        const lo = baseOff + step * (0.8 + 0.7 * rnd(key, 4)) + (o.style === 'thatch' ? (rnd(key, 5) - 0.5) * 0.05 : 0);
        // Ragged eave: bundles hang to different lengths.
        const sLo = r === 0 && o.style === 'thatch' ? s0 - 0.04 * rnd(key, 6) : s0;
        m.quad(pt(ua, sLo, lo), pt(ub, sLo, lo), pt(ub, s1, topOff), pt(ua, s1, topOff), col);
        if (o.lod > 0) {
          const edge = lo - th * (o.style === 'thatch' ? 0.75 : 0.9) - 0.01;
          qn(m, pt(ua, sLo, lo), pt(ub, sLo, lo), pt(ub, sLo, edge), pt(ua, sLo, edge), o.dark, down);
        }
      }
      u += wv; k++;
    }
  }
  m.setMat(MAT.timber);
}

export interface RoofSpec {
  w: number; d: number; h: number; rise: number; ov: number; gov: number; ridgeX: boolean; style: RoofStyle; colors: readonly (string | number)[]; seed: string; wood: string; lod: Lod; crossed?: boolean;
}
export interface RoofInfo { ridgeY: number; L: number; hs: number; sl: number; eaveY: number; fa: Frame; fb: Frame; y0: number; n0: number; y1: number }

/** Roof frames: slopes face +n of `fa` and -n of `fb`. u runs along the ridge. */
export function roofFrames(w: number, d: number, ridgeX: boolean): { fa: Frame; fb: Frame } {
  if (ridgeX) return { fa: { ox: 0, oz: 0, ux: 1, uz: 0, nx: 0, nz: 1 }, fb: { ox: 0, oz: 0, ux: -1, uz: 0, nx: 0, nz: -1 } };
  void w; void d;
  return { fa: { ox: 0, oz: 0, ux: 0, uz: -1, nx: 1, nz: 0 }, fb: { ox: 0, oz: 0, ux: 0, uz: 1, nx: -1, nz: 0 } };
}

/**
 * A gabled roof with covered slopes, overhanging eaves, barge boards, fascia, ridge cap and protruding ridge ends. The wall top is
 * at `h`; the slope passes through the outer wall edge there. The gable end WALLS are the caller's (gableWall).
 */
export function gableRoof(m: Mesher, s: RoofSpec): RoofInfo {
  const hs = (s.ridgeX ? s.d : s.w) / 2, L = (s.ridgeX ? s.w : s.d) + 2 * s.gov, sl = s.rise / hs;
  const { fa, fb } = roofFrames(s.w, s.d, s.ridgeX);
  const y0 = s.h - sl * s.ov, n0 = hs + s.ov, y1 = s.h + s.rise;
  const dark = shade(s.wood, 0.55);
  const opts: SlopeOpts = { style: s.style, colors: s.colors, seed: s.seed, dark, lod: s.lod };
  const woodCol = s.wood;
  for (const [f, tag] of [[fa, 'a'], [fb, 'b']] as const) {
    slopeRows(m, f, -L / 2, L / 2, y0, n0, y1, 0, { ...opts, seed: `${s.seed}.${tag}` });
    if (s.lod > 0) {
      // Fascia along the eave, and barge boards up both gable edges.
      beam(m, fp(f, -L / 2, y0 - 0.03, n0 + 0.02), fp(f, L / 2, y0 - 0.03, n0 + 0.02), 0.04, 0.15, woodCol);
      for (const sgn of [-1, 1]) {
        const e0 = fp(f, sgn * (L / 2 + 0.02), y0 + 0.02, n0 + 0.01), e1 = fp(f, sgn * (L / 2 + 0.02), y1 + 0.02, 0.0);
        beam(m, e0, e1, 0.05, s.style === 'thatch' ? 0.1 : 0.2, woodCol);
      }
      // Soffit under the eave (dark underside of the overhang).
      qn(m, fp(f, -L / 2, y0 - 0.1, n0), fp(f, L / 2, y0 - 0.1, n0), fp(f, L / 2, s.h - 0.05, hs), fp(f, -L / 2, s.h - 0.05, hs), shade(woodCol, 0.45), [0, -1, 0]);
    }
    if (s.lod > 1 && s.style !== 'thatch') {
      // Rafter tails poking out under the eave.
      for (let u = -L / 2 + 0.45; u < L / 2 - 0.2; u += 0.85) beam(m, fp(f, u, y0 - 0.06, n0 - s.ov * 0.55), fp(f, u, y0 - 0.1, n0 + 0.01), 0.07, 0.1, shade(woodCol, 0.8));
    }
  }
  // Ridge cap.
  const ra = fp(fa, -L / 2 - 0.1, y1, 0), rb = fp(fa, L / 2 + 0.1, y1, 0);
  if (s.style === 'thatch') {
    m.setMat(MAT.thatch);
    beam(m, [ra[0], ra[1] + 0.07, ra[2]], [rb[0], rb[1] + 0.07, rb[2]], 0.42, 0.3, shade(s.colors[0], 0.92));
    beam(m, [ra[0], ra[1] + 0.2, ra[2]], [rb[0], rb[1] + 0.2, rb[2]], 0.3, 0.12, shade(s.colors[0], 1.05));
    m.setMat(MAT.timber);
  } else if (s.style === 'tile') {
    m.setMat(MAT.shingle);
    const col = shade(s.colors[0], 0.8);
    for (let u = -L / 2; u < L / 2; u += 0.36) beam(m, fp(fa, u + 0.01, y1 + 0.07, 0), fp(fa, Math.min(u + 0.35, L / 2), y1 + 0.07, 0), 0.34, 0.17, jit(col, s.seed, Math.round(u * 10), 0.08));
    m.setMat(MAT.timber);
  } else {
    for (const f of [fa, fb]) beam(m, fp(f, -L / 2 - 0.05, y1 + 0.02, 0.04), fp(f, L / 2 + 0.05, y1 + 0.02, 0.04), 0.03, 0.26, shade(woodCol, 0.9), true);
  }
  // Ridge pole protruding at the gable ends with crossed spars or a finial.
  if (s.lod > 0) {
    for (const sgn of [-1, 1]) {
      const base = fp(fa, sgn * (L / 2 + 0.05), y1 + 0.28, 0), tip = fp(fa, sgn * (L / 2 + 0.38), y1 + 0.5, 0);
      beam(m, base, tip, 0.07, 0.07, woodCol);
      if (s.lod > 1 && s.crossed) for (const sg of [-1, 1]) beam(m, fp(fa, sgn * (L / 2 + 0.06), y1 - 0.15, -sg * 0.38), fp(fa, sgn * (L / 2 + 0.06), y1 + 0.55, sg * 0.38), 0.05, 0.05, woodCol);
    }
  }
  return { ridgeY: y1, L, hs, sl, eaveY: y0, fa, fb, y0, n0, y1 };
}

// ───────── Props ─────────
/** A barrel: bulging staves in two frusta, iron hoops and a lid. */
export function barrel(m: Mesher, x: number, y: number, z: number, key: string, lod: Lod, r = 0.36, h = 0.85): void {
  const seg = lod > 1 ? 9 : 6, col = jit('#7a5230', key, 1, 0.14);
  m.cyl(x, y, z, r * 0.86, r, h * 0.5, seg, col);
  m.cyl(x, y + h * 0.5, z, r, r * 0.86, h * 0.5, seg, col, true);
  if (lod > 1) {
    const iron = '#38383a';
    m.cyl(x, y + h * 0.1, z, r * 0.9 + 0.012, r * 0.92 + 0.012, 0.05, seg, iron);
    m.cyl(x, y + h * 0.5 - 0.03, z, r + 0.013, r + 0.013, 0.06, seg, iron);
    m.cyl(x, y + h * 0.86, z, r * 0.9 + 0.012, r * 0.9 + 0.012, 0.05, seg, iron);
  }
}
/** A slatted crate. */
export function crate(m: Mesher, x: number, y: number, z: number, s: number, key: string, lod: Lod): void {
  const col = jit('#a07a48', key, 2, 0.15);
  m.box(x, y, z, s, s, s, col, shade(col, 1.1));
  if (lod > 1) {
    const bar = shade(col, 0.62), e = 0.008;
    for (const sg of [-1, 1]) {
      m.quad([x - s / 2, y + s * 0.12, z + sg * (s / 2 + e)], [x + s / 2, y + s * 0.12, z + sg * (s / 2 + e)], [x + s / 2, y + s * 0.28, z + sg * (s / 2 + e)], [x - s / 2, y + s * 0.28, z + sg * (s / 2 + e)], bar);
      m.quad([x - s / 2, y + s * 0.72, z + sg * (s / 2 + e)], [x + s / 2, y + s * 0.72, z + sg * (s / 2 + e)], [x + s / 2, y + s * 0.88, z + sg * (s / 2 + e)], [x - s / 2, y + s * 0.88, z + sg * (s / 2 + e)], bar);
    }
    m.box(x, y + s, z, s * 0.9, 0.025, 0.09, bar);
  }
}
/** A grain sack, slumped, tied at the neck. */
export function sack(m: Mesher, x: number, y: number, z: number, key: string): void {
  const col = jit('#b8a27a', key, 3, 0.12);
  m.cyl(x, y, z, 0.2, 0.27, 0.3, 6, col);
  m.cyl(x, y + 0.3, z, 0.27, 0.13, 0.14, 6, shade(col, 1.06), false);
  m.cone(x, y + 0.44, z, 0.1, 0.1, 5, shade(col, 0.85));
}
/** A hay bale with two twine bands. */
export function hayBale(m: Mesher, x: number, y: number, z: number, key: string): void {
  const col = jit('#c9a94e', key, 4, 0.12);
  m.box(x, y, z, 0.95, 0.46, 0.52, col, shade(col, 1.08));
  for (const dx of [-0.25, 0.25]) m.quad([x + dx - 0.02, y + 0.462, z - 0.265], [x + dx + 0.02, y + 0.462, z - 0.265], [x + dx + 0.02, y + 0.462, z + 0.265], [x + dx - 0.02, y + 0.462, z + 0.265], '#5a4630');
}
/** A split-log stack: a dark body with the pale end-grain of every log showing on its +Z end. */
export function firewood(m: Mesher, x: number, z: number, cols: number, rows: number, len: number, key: string, lod: Lod): void {
  const lw = 0.17, W = cols * lw, H = rows * lw;
  m.box(x, 0, z, W, H, len, '#4a3822', '#5a4630');
  if (lod < 1) return;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const cx = x - W / 2 + (c + 0.5) * lw, cy = r * lw + lw / 2, e = z + len / 2 + 0.005;
    const col = jit(r % 2 ? '#c9a574' : '#bf9a68', key, r * 9 + c, 0.12), hw = lw * 0.46;
    m.quad([cx - hw, cy - hw, e], [cx + hw, cy - hw, e], [cx + hw, cy + hw, e], [cx - hw, cy + hw, e], col);
    if (lod > 1) m.quad([cx - hw * 0.4, cy - hw * 0.4, e + 0.004], [cx + hw * 0.4, cy - hw * 0.4, e + 0.004], [cx + hw * 0.4, cy + hw * 0.4, e + 0.004], [cx - hw * 0.4, cy + hw * 0.4, e + 0.004], shade(col, 0.72));
  }
}
/** A plank bench. */
export function bench(m: Mesher, x: number, z: number, w: number, alongX: boolean, key: string): void {
  const col = jit('#8a6a46', key, 5, 0.1), dx = alongX ? w : 0.34, dz = alongX ? 0.34 : w;
  m.box(x, 0.4, z, dx, 0.06, dz, col, shade(col, 1.08));
  for (const sg of [-1, 1]) m.box(x + (alongX ? sg * (w / 2 - 0.12) : 0), 0, z + (alongX ? 0 : sg * (w / 2 - 0.12)), alongX ? 0.07 : 0.3, 0.4, alongX ? 0.3 : 0.07, shade(col, 0.7));
}
/** A water butt with a lid and a tap. */
export function waterButt(m: Mesher, x: number, z: number, key: string, lod: Lod): void {
  barrel(m, x, 0, z, key, lod, 0.34, 0.8);
  m.cyl(x, 0.8, z, 0.3, 0.3, 0.03, 8, '#2a3a42');
}
/** A tool (rake / shovel) leaning against a wall: handle, and a head at the foot. Wall on the -x side of `x`. */
export function leaningTool(m: Mesher, x: number, z: number, wallSide: 1 | -1, key: string): void {
  const top: P3 = [x - wallSide * 0.03, 1.55, z], foot: P3 = [x + wallSide * 0.28, 0.04, z];
  beam(m, foot, top, 0.045, 0.045, '#8a6a46');
  const rake = rnd(key, 6) < 0.5;
  if (rake) { beam(m, [foot[0] + wallSide * 0.0, 0.06, z - 0.17], [foot[0], 0.06, z + 0.17], 0.04, 0.05, '#4a4a48'); }
  else m.box(foot[0] + wallSide * 0.02, 0.0, z, 0.06, 0.32, 0.2, '#58585a');
}
/** A pole-and-net drying rack along a wall (poles at +-hl along local Z at x), a sagging net with cork floats. */
export function netRack(m: Mesher, x: number, z: number, hl: number, side: 1 | -1, key: string, lod: Lod): void {
  const wood = '#6a4a30', net = '#6a6650';
  for (const sg of [-1, 1]) beam(m, [x, 0, z + sg * hl], [x, 2.1, z + sg * hl], 0.09, 0.09, wood);
  beam(m, [x, 2.05, z - hl], [x, 2.05, z + hl], 0.06, 0.06, wood);
  const n = 4;
  for (let i = 0; i < n; i++) {
    const za = z - hl + (i / n) * 2 * hl, zb = z - hl + ((i + 1) / n) * 2 * hl;
    const sag = (k: number) => 0.55 + 0.45 * Math.sin((k / n) * Math.PI);
    const ya = 2.0 - sag(i) * 0.9, yb = 2.0 - sag(i + 1) * 0.9;
    const c = jit(net, key, i, 0.12);
    qn(m, [x, ya, za], [x, yb, zb], [x, 2.0, zb], [x, 2.0, za], c, [side, 0, 0]);
    qn(m, [x, ya, za], [x, yb, zb], [x, 2.0, zb], [x, 2.0, za], shade(c, 0.8), [-side, 0, 0]);
  }
  if (lod > 1) for (let i = 0; i <= 6; i++) m.box(x + side * 0.02, 1.9 - 0.05, z - hl + (i / 6) * 2 * hl, 0.07, 0.1, 0.07, '#d8b070');
}
/** A little fenced herb / vegetable bed with rows of plants. (x0..x1 by z0..z1). */
export function gardenBed(m: Mesher, x0: number, x1: number, z0: number, z1: number, key: string, lod: Lod): void {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, wx = x1 - x0, wz = z1 - z0, post = '#6a4a30', rail = '#8a6a46';
  m.box(cx, 0, cz, wx - 0.1, 0.1, wz - 0.1, '#4a3624', '#5a4430');
  // Fence: corner and middle posts, two rails along every side.
  for (const [px, pz] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [cx, z0], [cx, z1], [x0, cz], [x1, cz]] as const) m.box(px, 0, pz, 0.07, 0.55, 0.07, post);
  for (const y of [0.22, 0.42]) {
    m.box(cx, y, z0, wx, 0.04, 0.035, rail); m.box(cx, y, z1, wx, 0.04, 0.035, rail);
    m.box(x0, y, cz, 0.035, 0.04, wz, rail); m.box(x1, y, cz, 0.035, 0.04, wz, rail);
  }
  if (lod < 2) return;
  const rows = 3, cols = 4;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const px = x0 + wx * (0.2 + 0.6 * r / (rows - 1)), pz = z0 + wz * (0.12 + 0.76 * c / (cols - 1)), k = `${key}.${r}.${c}`;
    m.cone(px, 0.1, pz, 0.1 + rnd(k) * 0.05, 0.22 + rnd(k, 2) * 0.12, 5, jit(r === 1 ? '#6a9a4a' : '#4f8a3c', k, 3, 0.15));
    if (rnd(k, 4) < 0.4) m.box(px, 0.32, pz, 0.06, 0.06, 0.06, pickOf(['#d94f3a', '#e8c43a', '#c46ad0', '#e8e8e0'], rnd(k, 5)));
  }
}
