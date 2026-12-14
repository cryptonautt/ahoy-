// Sculpting toolkit for the island animals: lofted bodies (elliptical rings along a smooth path, with painted coat markings in
// the vertex colours), eyes with a specular highlight, feather ribbons, bird wings (arm, coverts, secondaries and a primary
// fan), bat membranes, hoofs, paws and toes. Plain indexed-then-flattened BufferGeometry (Node-safe) with attributes position,
// normal, color and uv. Nose points +Z, up is +Y, the animal's right is +X (all in the part's own joint-local frame).
// The species themselves (which parts, where the joints are) live in animal-species.ts.
import * as THREE from 'three';
import { MeshBuilder, mixRGB, rgb, type RGB } from './fish-models';

export { MeshBuilder, mixRGB, rgb };
export type { RGB };
export type V3 = [number, number, number];

/** Level of detail a geometry is built at: 0 near (full rings), 1 far (about half the triangles). */
export type Lod = 0 | 1;
export interface BuildCtx { lod: Lod }

export const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
export const smoothstep = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const shade = (c: RGB, f: number): RGB => [c[0] * f, c[1] * f, c[2] * f];

// ───────── Noise (for coat mottling; deterministic) ─────────

const h3 = (x: number, y: number, z: number): number => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
/** Smooth value noise, 0..1. */
export function noise3(x: number, y: number, z: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const fx = x - x0, fy = y - y0, fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  const L = (a: number, b: number, t: number): number => a + (b - a) * t;
  return L(
    L(L(h3(x0, y0, z0), h3(x0 + 1, y0, z0), sx), L(h3(x0, y0 + 1, z0), h3(x0 + 1, y0 + 1, z0), sx), sy),
    L(L(h3(x0, y0, z0 + 1), h3(x0 + 1, y0, z0 + 1), sx), L(h3(x0, y0 + 1, z0 + 1), h3(x0 + 1, y0 + 1, z0 + 1), sx), sy), sz);
}
export const fbm3 = (x: number, y: number, z: number): number => noise3(x, y, z) * 0.6 + noise3(x * 2.3, y * 2.3, z * 2.3) * 0.28 + noise3(x * 5.1, y * 5.1, z * 5.1) * 0.12;

// ───────── Lofting ─────────

/** One station of a lofted shape: centre, half-width across the body (rx) and half-height (ry). */
export interface St { p: V3; rx: number; ry: number }
export const st = (x: number, y: number, z: number, rx: number, ry: number): St => ({ p: [x, y, z], rx, ry });

export interface LoftSample {
  /** Position along the shape 0..1. */
  s: number;
  /** Angle round the ring (0 = up, +pi/2 = the animal's right). */
  ang: number;
  /** Vertex position and outward unit direction. */
  p: V3;
  out: V3;
}
export type Shader = (a: LoftSample) => RGB;

const cr = (a: number, b: number, c: number, d: number, t: number): number => {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
};

/** Smooth Catmull-Rom resample of a few control stations into `n` stations. */
export function resample(sts: St[], n: number): St[] {
  const out: St[] = [], m = sts.length - 1;
  for (let i = 0; i < n; i++) {
    const u = n === 1 ? 0 : (i / (n - 1)) * m, k = Math.min(m - 1, Math.floor(u)), t = u - k;
    const a = sts[Math.max(0, k - 1)], b = sts[k], c = sts[k + 1], d = sts[Math.min(m, k + 2)];
    out.push({
      p: [cr(a.p[0], b.p[0], c.p[0], d.p[0], t), cr(a.p[1], b.p[1], c.p[1], d.p[1], t), cr(a.p[2], b.p[2], c.p[2], d.p[2], t)],
      rx: Math.max(0.0015, cr(a.rx, b.rx, c.rx, d.rx, t)), ry: Math.max(0.0015, cr(a.ry, b.ry, c.ry, d.ry, t)),
    });
  }
  return out;
}

export interface LoftOpts {
  sides: number;
  color: Shader;
  /** Close the first / last ring with a pole. */
  capStart?: boolean;
  capEnd?: boolean;
  /** The direction the ring's "ry" axis prefers (default up, or +Z for vertical paths). */
  up?: V3;
  /** Texture repeat along the path (per metre). */
  uvScale?: number;
}

/** Loft elliptical rings along the stations (already resampled). Smooth outward normals come from MeshBuilder.build(). */
export function loft(mb: MeshBuilder, rings: St[], o: LoftOpts): void {
  const n = rings.length, w = o.sides + 1, base = mb.vertexCount;
  const T = new THREE.Vector3(), U = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3();
  let len = 0;
  const uvs = o.uvScale ?? 4;
  for (let i = 0; i < n; i++) {
    const a = rings[Math.max(0, i - 1)].p, b = rings[Math.min(n - 1, i + 1)].p, p = rings[i].p;
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (T.lengthSq() < 1e-12) T.set(0, 0, 1);
    T.normalize();
    if (i > 0) { const q = rings[i - 1].p; len += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
    if (o.up) U.set(...o.up); else if (Math.abs(T.y) > 0.88) U.set(0, 0, 1); else U.set(0, 1, 0);
    N.copy(U).addScaledVector(T, -U.dot(T));
    if (N.lengthSq() < 1e-8) N.set(1, 0, 0).addScaledVector(T, -T.x);
    N.normalize();
    B.crossVectors(T, N);
    const { rx, ry } = rings[i], s = n === 1 ? 0 : i / (n - 1);
    for (let j = 0; j <= o.sides; j++) {
      const ang = (j / o.sides) * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
      const x = p[0] + N.x * ca * ry + B.x * sa * rx, y = p[1] + N.y * ca * ry + B.y * sa * rx, z = p[2] + N.z * ca * ry + B.z * sa * rx;
      const ox = N.x * ca / ry + B.x * sa / rx, oy = N.y * ca / ry + B.y * sa / rx, oz = N.z * ca / ry + B.z * sa / rx, ol = Math.hypot(ox, oy, oz) || 1;
      const out: V3 = [ox / ol, oy / ol, oz / ol];
      mb.vertex(x, y, z, o.color({ s, ang, p: [x, y, z], out }), (j / o.sides) * Math.max(0.05, (rx + ry) * Math.PI * uvs), len * uvs);
    }
  }
  // Counter-clockwise seen from outside (checked by the signed volume in animal-models.test.ts).
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < o.sides; j++) {
    const a = base + i * w + j;
    mb.tri(a, a + 1, a + w); mb.tri(a + 1, a + w + 1, a + w);
  }
  const cap = (i: number, flip: boolean): void => {
    const c = rings[i].p, col = o.color({ s: i === 0 ? 0 : 1, ang: 0, p: c, out: [0, 1, 0] });
    const pole = mb.vertex(c[0], c[1], c[2], col, 0.5, 0);
    for (let j = 0; j < o.sides; j++) { const a = base + i * w + j; if (flip) mb.tri(pole, a + 1, a); else mb.tri(pole, a, a + 1); }
  };
  if (o.capStart) cap(0, true);
  if (o.capEnd) cap(n - 1, false);
}

/** Resample then loft, with the ring count scaled by the level of detail. */
export function body(mb: MeshBuilder, ctl: St[], c: BuildCtx, color: Shader, o: Partial<LoftOpts> & { rings?: number; sides?: number } = {}): void {
  const rings = Math.max(3, Math.round((o.rings ?? 10) * (c.lod ? 0.55 : 1)));
  loft(mb, resample(ctl, rings), { sides: o.sides ?? (c.lod ? 6 : 10), color, capStart: o.capStart ?? true, capEnd: o.capEnd ?? true, up: o.up, uvScale: o.uvScale });
}

/** Turn a mesh builder into final geometry: smooth welded normals, flattened to plain triangles, bounds computed. */
export function finish(mb: MeshBuilder): THREE.BufferGeometry {
  const g = mb.build();
  const flat = g.index ? g.toNonIndexed() : g;
  if (flat !== g) g.dispose();
  flat.deleteAttribute('aFlex');
  flat.computeBoundingBox(); flat.computeBoundingSphere();
  return flat;
}

/** Build one geometry with a callback. */
export function make(fn: (mb: MeshBuilder) => void): THREE.BufferGeometry {
  const mb = new MeshBuilder();
  fn(mb);
  return finish(mb);
}

// ───────── Colouring ─────────

export interface CoatOpts {
  belly?: RGB;
  /** How strongly the belly colour takes over on undersides (0..1). */
  bellyAmt?: number;
  back?: RGB;
  mottle?: RGB;
  mottleAmt?: number;
  mottleScale?: number;
  seed?: number;
  /** Extra tweak given the sample (markings, stripes, socks). */
  mark?: (a: LoftSample, c: RGB) => RGB;
}
/** Countershaded, mottled coat: dark back, light belly, patchy noise. */
export function coat(base: RGB, o: CoatOpts = {}): Shader {
  const sd = o.seed ?? 0;
  return a => {
    let c = base;
    if (o.back) c = mixRGB(c, o.back, smoothstep(0.1, 0.9, a.out[1]) * 0.7);
    if (o.belly) c = mixRGB(c, o.belly, smoothstep(-0.05, -0.75, a.out[1]) * (o.bellyAmt ?? 0.85));
    const f = o.mottleScale ?? 14;
    const n = fbm3(a.p[0] * f + sd, a.p[1] * f, a.p[2] * f - sd);
    if (o.mottle) c = mixRGB(c, o.mottle, smoothstep(0.52, 0.72, n) * (o.mottleAmt ?? 0.6));
    const v = 0.93 + (fbm3(a.p[0] * 40, a.p[1] * 40, a.p[2] * 40) - 0.45) * 0.14;
    c = shade(c, v);
    return o.mark ? o.mark(a, c) : c;
  };
}
export const flat = (c: RGB): Shader => () => c;

// ───────── Details ─────────

/** An eye with a dark glossy ball and a pale highlight, `side` = +1 right / -1 left, on a head that faces +Z. */
export function eye(mb: MeshBuilder, x: number, y: number, z: number, r: number, side: number, iris?: RGB): void {
  const dark = rgb('#0d0a09');
  if (iris) mb.ellipsoid(x, y, z, r * 1.05, r * 1.05, r * 1.05, iris, undefined, undefined, 7);
  mb.ellipsoid(x + side * r * 0.08, y, z + r * 0.05, r * 0.82, r * 0.9, r * 0.82, dark, undefined, undefined, 7);
  mb.ellipsoid(x + side * r * 0.5, y + r * 0.45, z + r * 0.45, r * 0.26, r * 0.26, r * 0.26, [1, 1, 1], undefined, undefined, 4);
}

/** Small dark nostril pit on a snout. */
export function nostril(mb: MeshBuilder, x: number, y: number, z: number, r: number, color: RGB = rgb('#15100e')): void {
  mb.ellipsoid(x, y, z, r, r * 0.7, r * 0.8, color, undefined, undefined, 5);
}

/**
 * One feather lying roughly along `dir` from `base`: a ribbon `width` wide with a pale shaft ridge down the middle and a rounded
 * tip, curling `curl` (m of sag at the tip, along -Y of the ribbon's plane). `plane` is the feather's flat-face normal.
 */
export function feather(mb: MeshBuilder, base: V3, dir: V3, len: number, width: number, curl: number, plane: V3, cBase: RGB, cTip: RGB, shaft: RGB, rows = 5): void {
  const d = new THREE.Vector3(...dir).normalize(), nrm = new THREE.Vector3(...plane);
  nrm.addScaledVector(d, -nrm.dot(d)).normalize();
  const side = new THREE.Vector3().crossVectors(d, nrm).normalize();
  const b0 = mb.vertexCount;
  for (let r = 0; r <= rows; r++) {
    const s = r / rows, wv = width * 0.5 * Math.sqrt(Math.max(0, 1 - Math.pow(s, 2.6))) * (0.55 + 0.45 * Math.min(1, s * 4));
    const cx = base[0] + d.x * len * s + nrm.x * curl * s * s, cy = base[1] + d.y * len * s + nrm.y * curl * s * s, cz = base[2] + d.z * len * s + nrm.z * curl * s * s;
    const col = mixRGB(cBase, cTip, smoothstep(0.45, 1, s));
    const rise = 0.0012;
    mb.vertex(cx - side.x * wv, cy - side.y * wv, cz - side.z * wv, shade(col, 0.92), 0, s * len * 8);
    mb.vertex(cx + nrm.x * rise, cy + nrm.y * rise, cz + nrm.z * rise, mixRGB(col, shaft, 0.55), 0.5, s * len * 8);
    mb.vertex(cx + side.x * wv, cy + side.y * wv, cz + side.z * wv, shade(col, 0.92), 1, s * len * 8);
  }
  for (let r = 0; r < rows; r++) {
    const a = b0 + r * 3;
    mb.tri(a, a + 3, a + 1); mb.tri(a + 1, a + 3, a + 4); mb.tri(a + 1, a + 4, a + 2); mb.tri(a + 2, a + 4, a + 5);
  }
}

/** A cloven hoof pair (or a single hoof when `split` is 0) at height y, centred on x/z, facing +Z. */
export function hoof(mb: MeshBuilder, x: number, y: number, z: number, w: number, h: number, color: RGB, split = 1): void {
  const halves = split ? [-1, 1] : [0];
  for (const s of halves) {
    const cx = x + s * w * 0.28, rw = split ? w * 0.34 : w * 0.5;
    loft(mb, [st(cx, y + h, z, rw * 0.85, rw * 0.9), st(cx, y + h * 0.45, z + w * 0.05, rw * 0.95, rw * 1.05), st(cx, y + 0.002, z + w * 0.12, rw, rw * 1.2)].map(r => ({ ...r })), { sides: 6, color: () => color, capEnd: true });
  }
}

/** A paw: pad, toes and claws, with the ankle at (x, y + h, z). Faces +Z. */
export function paw(mb: MeshBuilder, x: number, y: number, z: number, w: number, h: number, fur: RGB, claw: RGB, toes = 4): void {
  mb.ellipsoid(x, y + h * 0.5, z + w * 0.2, w * 0.5, h * 0.5, w * 0.8, fur, undefined, undefined, 6);
  for (let i = 0; i < toes; i++) {
    const tx = x + (i - (toes - 1) / 2) * w * 0.3;
    mb.ellipsoid(tx, y + h * 0.28, z + w * 0.85, w * 0.15, h * 0.28, w * 0.28, fur, undefined, undefined, 5);
    mb.ellipsoid(tx, y + h * 0.18, z + w * 1.12, w * 0.05, h * 0.12, w * 0.12, claw, undefined, undefined, 4);
  }
}

/** Bird toes: `n` forward toes (fan) and one hind toe, tubes lying on the ground at y. Ankle at (0, y + 0.004, 0). */
export function toes(mb: MeshBuilder, y: number, len: number, r: number, color: RGB, claw: RGB, n = 3, spread = 0.5, hind = 0.45): void {
  for (let i = 0; i < n; i++) {
    const a = n === 1 ? 0 : (i / (n - 1) - 0.5) * 2 * spread, tx = Math.sin(a) * len, tz = Math.cos(a) * len;
    loft(mb, [st(0, y + r * 1.2, 0, r, r * 0.8), st(tx * 0.5, y + r * 0.9, tz * 0.5, r * 0.9, r * 0.7), st(tx, y + r * 0.6, tz, r * 0.55, r * 0.5)], { sides: 5, color: () => color, capEnd: true });
    mb.ellipsoid(tx * 1.08, y + r * 0.5, tz * 1.08, r * 0.35, r * 0.35, r * 0.7, claw, undefined, undefined, 4);
  }
  if (hind > 0) loft(mb, [st(0, y + r * 1.2, 0, r, r * 0.8), st(0, y + r * 0.8, -len * hind, r * 0.6, r * 0.55)], { sides: 5, color: () => color, capEnd: true });
}

// ───────── Bird wings ─────────

export interface WingStyle {
  /** Arm length (shoulder to wrist) and hand-wing length (wrist to tip), chord at the arm. */
  arm: number; hand: number; chord: number;
  cover: RGB; second: RGB; primary: RGB; tip: RGB; shaftCol: RGB;
  /** Number of primaries (hand) and secondaries (arm). */
  nPrim: number; nSec: number;
  /** Leading-edge thickness. */
  thick: number;
}

/** The arm part of a wing, built along +X (mirror with `side` = -1): humerus-forearm, covert rows, secondaries. */
export function wingArm(c: BuildCtx, w: WingStyle, side: number): THREE.BufferGeometry {
  return make(mb => {
    const sx = side;
    // Leading edge: the arm and its muscle.
    loft(mb, [st(0, 0, 0.0, w.thick * 1.1, w.thick), st(sx * w.arm * 0.45, 0.004, 0.012, w.thick * 1.5, w.thick * 1.1), st(sx * w.arm, 0, 0.0, w.thick * 0.9, w.thick * 0.8)].map(r => r), { sides: c.lod ? 5 : 7, color: coat(w.cover), capEnd: true, up: [0, 1, 0] });
    // Coverts (short rows over the arm), then the long secondaries trailing behind.
    const rows = c.lod ? 2 : 3;
    for (let r = 0; r < rows; r++) {
      const n = c.lod ? 4 : 6 + r, len = w.chord * (0.28 + 0.12 * r), y = 0.003 + r * 0.0012;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n, x = sx * w.arm * u, z = -0.004 - r * w.chord * 0.1;
        feather(mb, [x, y, z], [sx * 0.12, 0, -1], len, w.arm / n * 1.5, -0.006, [0, 1, 0], mixRGB(w.cover, w.second, r / rows), shade(w.second, 0.9), w.shaftCol, 3);
      }
    }
    const ns = c.lod ? Math.ceil(w.nSec / 2) : w.nSec;
    for (let i = 0; i < ns; i++) {
      const u = (i + 0.5) / ns, x = sx * w.arm * u, len = w.chord * (0.92 + 0.12 * Math.sin(u * 2.4));
      feather(mb, [x, -0.002, -0.014], [sx * (0.06 + 0.25 * u), 0, -1], len, w.arm / ns * 1.7, -0.01 * (1 - u), [0, 1, 0], shade(w.second, 0.96), shade(w.second, 0.8), w.shaftCol, 4);
    }
  });
}

/** The hand of a wing (wrist to tip) built along +X: a fan of primaries, longest at the tip. */
export function wingHand(c: BuildCtx, w: WingStyle, side: number): THREE.BufferGeometry {
  return make(mb => {
    const sx = side, np = c.lod ? Math.ceil(w.nPrim * 0.6) : w.nPrim;
    loft(mb, [st(0, 0, 0, w.thick * 0.9, w.thick * 0.8), st(sx * w.hand * 0.5, 0.002, 0.004, w.thick * 0.7, w.thick * 0.6), st(sx * w.hand * 0.92, 0, 0.0, w.thick * 0.4, w.thick * 0.35)], { sides: 5, color: coat(w.primary), capEnd: true, up: [0, 1, 0] });
    for (let i = 0; i < np; i++) {
      const u = np === 1 ? 0 : i / (np - 1), x = sx * w.hand * (0.08 + 0.78 * u);
      const len = w.chord * (0.95 + 0.55 * Math.sin(Math.min(1, u * 1.15 + 0.05) * Math.PI * 0.5));
      const yaw = 0.05 + 0.33 * u;   // outer primaries sweep further out: the splayed tip
      feather(mb, [x, 0, -0.005], [sx * yaw, 0, -1], len, w.hand / np * 1.8, -0.006 * (1 - u), [0, 1, 0], shade(w.primary, 0.98), w.tip, w.shaftCol, 4);
    }
    // Covert row on the hand.
    for (let i = 0; i < (c.lod ? 3 : 5); i++) {
      const u = (i + 0.5) / (c.lod ? 3 : 5);
      feather(mb, [sx * w.hand * 0.8 * u, 0.004, -0.002], [sx * 0.1, 0, -1], w.chord * 0.3, w.hand / 5 * 1.4, -0.004, [0, 1, 0], w.cover, mixRGB(w.cover, w.primary, 0.5), w.shaftCol, 3);
    }
  });
}

// ───────── Bat wings ─────────

/** Bat arm (shoulder to wrist) along +X: slim bones and the inner membrane (patagium) down to the body. */
export function batArm(c: BuildCtx, arm: number, chord: number, fur: RGB, membrane: RGB, bone: RGB, side: number): THREE.BufferGeometry {
  return make(mb => {
    const sx = side;
    loft(mb, [st(0, 0, 0, 0.014, 0.012), st(sx * arm * 0.5, 0.004, 0.0, 0.007, 0.006), st(sx * arm, 0, 0.0, 0.006, 0.006)], { sides: 5, color: coat(fur), capEnd: true, up: [0, 1, 0] });
    // Membrane between the arm and the trailing edge (flat, double sided).
    const cols = 5;
    mb.grid(1, cols, (r, k) => {
      const u = k / cols, x = sx * arm * u;
      const z = r === 0 ? 0.002 : -chord * (0.8 - 0.25 * u) - 0.01 * Math.sin(u * Math.PI);
      return { p: [x, -0.001 - 0.004 * r * u, z], c: mixRGB(membrane, shade(membrane, 0.8), r * 0.5), uv: [u * 3, r * 2] };
    }, side < 0);
    // A couple of forearm veins.
    for (const f of [0.35, 0.7]) loft(mb, [st(sx * arm * f, 0.001, -0.002, 0.002, 0.002), st(sx * arm * (f + 0.1), 0.001, -chord * 0.55, 0.0016, 0.0016)], { sides: 3, color: () => bone, capEnd: true });
  });
}

/** Bat hand: four long finger bones fanning from the wrist with scalloped membrane between them, along +X. */
export function batHand(c: BuildCtx, hand: number, chord: number, membrane: RGB, bone: RGB, side: number): THREE.BufferGeometry {
  return make(mb => {
    const sx = side;
    // Finger tips: thumb stays short (a small claw), the others fan out and back.
    const tips: V3[] = [[sx * hand * 0.96, 0.0, chord * 0.35], [sx * hand * 0.82, 0, -chord * 0.35], [sx * hand * 0.52, 0, -chord * 0.8], [sx * hand * 0.2, 0, -chord * 1.0]];
    tips.forEach((t, i) => {
      loft(mb, [st(0, 0, 0, 0.005, 0.005), st(t[0] * 0.5, 0.001, t[2] * 0.5, 0.0035, 0.0035), st(t[0], 0, t[2], 0.0018, 0.0018)], { sides: c.lod ? 3 : 4, color: () => bone, capEnd: true });
      if (i === 0) mb.ellipsoid(t[0], 0, t[2] + 0.004, 0.003, 0.003, 0.008, rgb('#1d1613'), undefined, undefined, 4);
    });
    // Scalloped membranes between neighbouring fingers: the free edge between two finger tips is pulled in toward the wrist.
    for (let i = 1; i < tips.length; i++) {
      const a = tips[i - 1], b = tips[i], seg = c.lod ? 2 : 4;
      mb.grid(seg, 2, (r, k) => {
        const u = r / seg;
        const px = k === 0 ? a[0] : k === 2 ? b[0] : (a[0] + b[0]) / 2, pz = k === 0 ? a[2] : k === 2 ? b[2] : (a[2] + b[2]) / 2;
        const pull = k === 1 ? 1 - 0.24 * u * u * u : 1;
        return { p: [px * u * pull, -0.0006, pz * u * pull], c: shade(membrane, 0.82 + 0.18 * (1 - u)), uv: [k * 0.5, u * 2] };
      }, side < 0);
    }
  });
}
