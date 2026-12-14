// Procedural sea-creature models for the diver view (world/sealife.ts): lofted fish bodies with heads, eyes, gill lines and
// ray-banded fins, a domed turtle, a winged manta, a bell jellyfish and an octopus. All geometry is plain indexed
// BufferGeometry (Node-safe) with attributes position, normal, color, uv and aFlex (vec2: x = how far a vertex swings in the
// swim shader, 0 rigid .. 1 free tip; y = part kind: 0 body/wing/bell, 1 trailing limb (tail, tentacle, arm), 2 hind flipper).
// Nose points +Z, dorsal +Y, the creature's left is +X.
import * as THREE from 'three';

export type RGB = [number, number, number];
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const rgb = (c: THREE.ColorRepresentation): RGB => { const k = new THREE.Color(c); return [k.r, k.g, k.b]; };
export const mixRGB = (a: RGB, b: RGB, t: number): RGB => { t = clamp01(t); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
const shade = (a: RGB, f: number): RGB => [a[0] * f, a[1] * f, a[2] * f];
const hash2 = (x: number, y: number): number => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

/** Small indexed-mesh accumulator; `build()` computes smooth normals and welds them across coincident seams. */
export class MeshBuilder {
  private pos: number[] = [];
  private col: number[] = [];
  private uvs: number[] = [];
  private flex: number[] = [];
  private idx: number[] = [];

  get vertexCount(): number { return this.pos.length / 3; }

  vertex(x: number, y: number, z: number, c: RGB, u = 0, v = 0, fx = 0, fy = 0): number {
    this.pos.push(x, y, z); this.col.push(c[0], c[1], c[2]); this.uvs.push(u, v); this.flex.push(fx, fy);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }

  /** (rows+1) x (cols+1) lattice; `fn(r, c)` gives the vertex. `flip` reverses the winding. */
  grid(rows: number, cols: number, fn: (r: number, c: number) => { p: [number, number, number]; c: RGB; uv?: [number, number]; flex?: [number, number] }, flip = false): void {
    const base = this.vertexCount;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const o = fn(r, c);
        this.vertex(o.p[0], o.p[1], o.p[2], o.c, o.uv?.[0] ?? 0, o.uv?.[1] ?? 0, o.flex?.[0] ?? 0, o.flex?.[1] ?? 0);
      }
    }
    const w = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = base + r * w + c, b = a + 1, d = a + w, e = d + 1;
        if (flip) { this.tri(a, b, d); this.tri(b, e, d); } else { this.tri(a, d, b); this.tri(b, d, e); }
      }
    }
  }

  /** Merge a stock three.js geometry, transformed by `m`, coloured by `color` (constant or per local position). */
  addGeometry(g: THREE.BufferGeometry, color: RGB | ((x: number, y: number, z: number) => RGB), flex?: (x: number, y: number, z: number) => [number, number], m?: THREE.Matrix4): void {
    const p = g.getAttribute('position'), uv = g.getAttribute('uv'), base = this.vertexCount, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const lx = v.x, ly = v.y, lz = v.z;
      if (m) v.applyMatrix4(m);
      const f = flex ? flex(lx, ly, lz) : [0, 0] as [number, number];
      this.vertex(v.x, v.y, v.z, typeof color === 'function' ? color(lx, ly, lz) : color, uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0, f[0], f[1]);
    }
    const index = g.index;
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    g.dispose();
  }

  /** Ellipsoid with the given centre / radii / rotation. */
  ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: RGB | ((x: number, y: number, z: number) => RGB), flex?: (x: number, y: number, z: number) => [number, number], rot?: THREE.Euler, seg = 10): void {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(cx, cy, cz), new THREE.Quaternion().setFromEuler(rot ?? new THREE.Euler()), new THREE.Vector3(rx, ry, rz));
    this.addGeometry(new THREE.SphereGeometry(1, seg, Math.max(4, Math.round(seg * 0.7))), color, flex, m);
  }

  /** Tapered tube along `pts`; `radius(s)` and `colorAt(s)` are sampled along s in 0..1; flex = [s*scale, kind]. */
  tube(pts: [number, number, number][], radius: (s: number) => number, color: RGB | ((s: number, a: number) => RGB), sides = 5, flexKind = 0, flexScale = 0): void {
    const n = pts.length;
    const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), prev = new THREE.Vector3(0, 1, 0);
    const base = this.vertexCount;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      N.copy(prev).addScaledVector(T, -prev.dot(T));
      if (N.lengthSq() < 1e-6) N.set(1, 0, 0).addScaledVector(T, -T.x);
      N.normalize(); B.crossVectors(T, N); prev.copy(N);
      const s = i / (n - 1), r = radius(s);
      for (let j = 0; j <= sides; j++) {
        const ang = (j / sides) * Math.PI * 2, cs = Math.cos(ang), sn = Math.sin(ang);
        const c = typeof color === 'function' ? color(s, ang) : color;
        this.vertex(pts[i][0] + (N.x * cs + B.x * sn) * r, pts[i][1] + (N.y * cs + B.y * sn) * r, pts[i][2] + (N.z * cs + B.z * sn) * r, c, s, j / sides, s * flexScale, flexKind);
      }
    }
    const w = sides + 1;
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) { const a = base + i * w + j; this.tri(a, a + w, a + 1); this.tri(a + 1, a + w, a + w + 1); }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aFlex', new THREE.Float32BufferAttribute(this.flex, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    // Weld normals of coincident vertices (UV seams, sphere poles) so the shading has no creases.
    const n = g.getAttribute('normal') as THREE.BufferAttribute, p = g.getAttribute('position');
    const sums = new Map<string, number[]>(), keys: string[] = [];
    for (let i = 0; i < p.count; i++) {
      const k = `${Math.round(p.getX(i) * 2000)},${Math.round(p.getY(i) * 2000)},${Math.round(p.getZ(i) * 2000)}`;
      keys.push(k);
      const s = sums.get(k) ?? [0, 0, 0];
      s[0] += n.getX(i); s[1] += n.getY(i); s[2] += n.getZ(i);
      sums.set(k, s);
    }
    for (let i = 0; i < p.count; i++) {
      const s = sums.get(keys[i])!, l = Math.hypot(s[0], s[1], s[2]) || 1;
      n.setXYZ(i, s[0] / l, s[1] / l, s[2] / l);
    }
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// ───────────────────────── fish bodies ─────────────────────────

export interface FishSpec {
  /** Body length (snout to peduncle), height, width (model units). */
  length: number; depth: number; width: number;
  /** Where the deepest section sits, as a fraction of the length from the snout. */
  peak: number;
  /** Snout roundness exponent (smaller = blunter) and tail taper exponent (larger = longer, thinner stalk). */
  headPow: number; tailPow: number;
  /** Peduncle height as a fraction of full depth. */
  peduncle: number;
}
export const FISH_SPECS: Record<'reef' | 'angel', FishSpec> = {
  reef: { length: 1.0, depth: 0.62, width: 0.22, peak: 0.4, headPow: 0.55, tailPow: 1.25, peduncle: 0.17 },
  angel: { length: 0.8, depth: 0.95, width: 0.16, peak: 0.45, headPow: 0.6, tailPow: 1.0, peduncle: 0.12 },
};

export interface Station { z: number; w: number; h: number; cy: number }

/** Cross-section stations from snout (z = +L/2) to tail stalk (z = -L/2): half width, half height, centre height. Pure. */
export function fishProfile(spec: FishSpec, rings = 24): Station[] {
  const out: Station[] = [];
  for (let i = 0; i <= rings; i++) {
    const u = i / rings;
    let s: number;
    if (u < spec.peak) s = Math.pow(Math.sin((u / spec.peak) * Math.PI / 2), spec.headPow);
    else s = spec.peduncle + (1 - spec.peduncle) * Math.pow(Math.cos(((u - spec.peak) / (1 - spec.peak)) * Math.PI / 2), spec.tailPow);
    out.push({ z: spec.length / 2 - u * spec.length, w: (spec.width / 2) * Math.pow(s, 0.85), h: (spec.depth / 2) * s, cy: -spec.depth * 0.03 * s });
  }
  return out;
}

/** Linear interpolation of the stations at height-position z (clamped to the body). */
export function stationAt(st: Station[], z: number): Station {
  if (z >= st[0].z) return st[0];
  if (z <= st[st.length - 1].z) return st[st.length - 1];
  let k = 0;
  while (k < st.length - 2 && z < st[k + 1].z) k++;
  const a = st[k], b = st[k + 1], t = (a.z - z) / (a.z - b.z);
  return { z, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t, cy: a.cy + (b.cy - a.cy) * t };
}

type Skin = (u: number, sy: number) => RGB;
const bandAt = (u: number, c: number, w: number): number => 1 - smooth(w * 0.55, w, Math.abs(u - c));

function reefSkin(base: RGB): Skin {
  const back = shade(base, 0.72), belly = mixRGB(base, [1, 0.93, 0.8], 0.6), white: RGB = [0.92, 0.93, 0.9], black: RGB = [0.03, 0.025, 0.03];
  return (u, sy) => {
    let c = sy > 0 ? mixRGB(base, back, Math.pow(sy, 1.6) * 0.8) : mixRGB(base, belly, -sy * 0.85);
    for (const [pos, w] of [[0.22, 0.06], [0.52, 0.075], [0.84, 0.05]] as const) {
      c = mixRGB(c, black, bandAt(u, pos, w + 0.02)); c = mixRGB(c, white, bandAt(u, pos, w));
    }
    return c;
  };
}
function angelSkin(base: RGB): Skin {
  const back = shade(base, 0.55), belly: RGB = [0.82, 0.9, 1], yellow: RGB = [1, 0.85, 0.2], dark: RGB = [0.04, 0.1, 0.3];
  return (u, sy) => {
    let c = sy > 0 ? mixRGB(base, back, Math.pow(sy, 1.4) * 0.9) : mixRGB(base, belly, -sy * 0.75);
    c = mixRGB(c, dark, bandAt(u, 0.38, 0.035) * 0.8); c = mixRGB(c, dark, bandAt(u, 0.62, 0.035) * 0.7);
    c = mixRGB(c, yellow, 1 - smooth(0.14, 0.26, u));
    return c;
  };
}

/** Ray-banded double-sided fin: `base` / `tip` are matching point lists, rows subdivide base to tip. Tips flex most. */
function finSheet(b: MeshBuilder, base: [number, number, number][], tip: [number, number, number][], c0: RGB, c1: RGB, flexMax: number, rows = 3, kind = 0): void {
  const n = base.length;
  b.grid(rows, n - 1, (r, c) => {
    const t = r / rows;
    // Rays: every other column a touch lighter, fading to the margin colour at the tip; slight dark edge.
    const ray = 1 + (c % 2 === 0 ? 0.1 : -0.1) * (0.4 + t);
    const edge = c === 0 || c === n - 1 ? 0.8 : 1;
    const col = shade(mixRGB(c0, c1, Math.pow(t, 1.3)), ray * edge);
    const p: [number, number, number] = [base[c][0] + (tip[c][0] - base[c][0]) * t, base[c][1] + (tip[c][1] - base[c][1]) * t, base[c][2] + (tip[c][2] - base[c][2]) * t];
    return { p, c: col, uv: [0, 0], flex: [flexMax * t, kind] };
  });
}

function fishBody(b: MeshBuilder, st: Station[], skin: Skin, spec: FishSpec): void {
  const S = 16, R = st.length - 1, start = b.vertexCount;
  b.grid(R, S, (r, j) => {
    const q = st[r], a = (j / S) * Math.PI * 2, sy = Math.sin(a);
    return { p: [Math.cos(a) * q.w, q.cy + sy * q.h, q.z], c: skin(r / R, sy), uv: [(r / R) * 14, (j / S) * 5] };
  });
  // Close the tail stalk.
  const t = st[R], centre = b.vertex(0, t.cy, t.z, skin(1, 0), 0, 0);
  const rowStart = start + R * (S + 1);
  for (let j = 0; j < S; j++) b.tri(rowStart + j, centre, rowStart + j + 1);
  void spec;
}

function eye(b: MeshBuilder, st: Station[], z: number, y: number, r: number, iris: RGB): void {
  const q = stationAt(st, z);
  for (const s of [-1, 1]) {
    const x = s * q.w * 0.86;
    b.ellipsoid(x, y, z, r * 0.7, r, r, [0.9, 0.9, 0.82]);
    b.ellipsoid(x + s * r * 0.3, y, z, r * 0.5, r * 0.82, r * 0.82, iris);
    b.ellipsoid(x + s * r * 0.55, y, z, r * 0.3, r * 0.52, r * 0.52, [0.01, 0.01, 0.015]);
    b.ellipsoid(x + s * r * 0.8, y + r * 0.32, z + r * 0.22, r * 0.1, r * 0.17, r * 0.17, [1, 1, 1], undefined, undefined, 6);
  }
}

function gillAndMouth(b: MeshBuilder, st: Station[], spec: FishSpec, gillZ: number, line: RGB): void {
  const q = stationAt(st, gillZ);
  for (const s of [-1, 1]) {
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      const a = (-0.55 + (i / 8) * 1.7) * Math.PI * 0.5 + 0.2; // arc from the belly side up the flank
      const zz = gillZ - Math.cos(a * 1.2) * spec.length * 0.025;
      const qq = stationAt(st, zz);
      pts.push([s * qq.w * Math.cos(a) * 1.01, qq.cy + qq.h * Math.sin(a) * 0.95, zz]);
    }
    b.tube(pts, () => spec.length * 0.0075, line, 4);
  }
  void q;
  const nose = st[0];
  b.ellipsoid(0, nose.cy - spec.depth * 0.03, nose.z - spec.length * 0.01, spec.width * 0.2, spec.depth * 0.025, spec.length * 0.03, [0.2, 0.06, 0.05]);
}

function caudal(b: MeshBuilder, st: Station[], len: number, fork: number, c0: RGB, c1: RGB): void {
  const t = st[st.length - 1], n = 9, base: [number, number, number][] = [], tip: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const v = (i / (n - 1)) * 2 - 1;
    base.push([0, t.cy + v * t.h, t.z]);
    const reach = len * (1 - fork * (1 - Math.pow(Math.abs(v), 1.3))) * (1 - 0.25 * v * v * (1 - fork));
    tip.push([0, t.cy + v * t.h * (1 + 4.5 * (1 - 0.25 * (1 - fork))), t.z - reach]);
  }
  finSheet(b, base, tip, c0, c1, 0, 4);
}

function dorsalLike(b: MeshBuilder, st: Station[], z0: number, z1: number, height: (t: number) => number, back: (t: number) => number, top: boolean, c0: RGB, c1: RGB, flutter: number): void {
  const n = 10, base: [number, number, number][] = [], tip: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), z = z0 + (z1 - z0) * t, q = stationAt(st, z);
    const y = top ? q.cy + q.h * 0.97 : q.cy - q.h * 0.97;
    base.push([0, y, z]);
    tip.push([0, y + (top ? 1 : -1) * height(t), z - back(t)]);
  }
  finSheet(b, base, tip, c0, c1, flutter, 3);
}

function pairFin(b: MeshBuilder, st: Station[], z: number, y: number, span: number, sweep: number, drop: number, c0: RGB, c1: RGB, flex: number): void {
  const q = stationAt(st, z);
  for (const s of [-1, 1]) {
    const base: [number, number, number][] = [], tip: [number, number, number][] = [];
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      base.push([s * q.w * 0.93, y - t * span * 0.12, z - t * span * 0.35]);
      tip.push([s * (q.w + span), y - drop - t * span * 0.1, z - sweep - t * span * 0.55]);
    }
    finSheet(b, base, tip, c0, c1, flex, 3);
  }
}

export function buildFishGeometry(kind: 'reef' | 'angel', color = kind === 'reef' ? '#ffb347' : '#4aa3ff'): THREE.BufferGeometry {
  const spec = FISH_SPECS[kind], st = fishProfile(spec), b = new MeshBuilder(), base = rgb(color);
  if (kind === 'reef') {
    const fin0 = shade(base, 1.05), fin1 = mixRGB(base, [0.03, 0.02, 0.03], 0.55);
    fishBody(b, st, reefSkin(base), spec);
    dorsalLike(b, st, 0.26, -0.3, t => 0.17 * (0.75 + 0.25 * Math.sin(Math.PI * (0.15 + t * 0.7))), t => 0.04 + 0.14 * t, true, fin0, fin1, 0.9);
    dorsalLike(b, st, 0.0, -0.3, t => 0.12 * (1 - 0.3 * t), t => 0.03 + 0.1 * t, false, fin0, fin1, 0.9);
    pairFin(b, st, 0.2, -0.02, 0.17, 0.02, 0.07, fin0, mixRGB(base, [1, 0.9, 0.7], 0.4), 1);
    pairFin(b, st, 0.05, -st[8].h * 0.88 + 0.0, 0.09, 0.04, 0.1, fin0, fin1, 0.6);
    caudal(b, st, 0.28, 0.35, fin0, fin1);
    eye(b, st, 0.34, 0.05, 0.05, [0.85, 0.6, 0.2]);
    gillAndMouth(b, st, spec, 0.24, shade(base, 0.35));
  } else {
    const fin0 = mixRGB(base, [1, 0.85, 0.2], 0.5), fin1 = mixRGB(base, [0.05, 0.1, 0.35], 0.7);
    fishBody(b, st, angelSkin(base), spec);
    // Tall dorsal and anal fins with trailing filaments.
    dorsalLike(b, st, 0.2, -0.3, t => 0.12 + 0.55 * Math.pow(t, 1.3), t => 0.04 + 0.7 * Math.pow(t, 3), true, fin0, fin1, 1.2);
    dorsalLike(b, st, 0.1, -0.3, t => 0.1 + 0.5 * Math.pow(t, 1.3), t => 0.04 + 0.65 * Math.pow(t, 3), false, fin0, fin1, 1.2);
    pairFin(b, st, 0.18, -0.02, 0.16, 0.02, 0.06, fin0, mixRGB(base, [1, 0.9, 0.4], 0.5), 1);
    // Long trailing pelvic filaments.
    pairFin(b, st, 0.1, -st[10].h * 0.9, 0.05, 0.3, 0.2, fin0, fin1, 1);
    caudal(b, st, 0.24, 0.1, fin0, fin1);
    eye(b, st, 0.28, 0.07, 0.045, [0.9, 0.7, 0.15]);
    gillAndMouth(b, st, spec, 0.2, shade(base, 0.3));
  }
  return b.build();
}

// ───────────────────────── turtle ─────────────────────────

/** Voronoi shell plates: `seam` 0 on the borders .. 1 inside a plate, `id` a stable 0..1 value per plate. Pure. */
export function scutePattern(x: number, z: number, scale = 5): { seam: number; id: number } {
  const px = x * scale, pz = z * scale, cx = Math.floor(px), cz = Math.floor(pz);
  let f1 = 9, f2 = 9, id = 0;
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      const gx = cx + i, gz = cz + j;
      const d = Math.hypot(gx + hash2(gx, gz) - px, gz + hash2(gz + 7.3, gx - 2.1) - pz);
      if (d < f1) { f2 = f1; f1 = d; id = hash2(gx * 1.7, gz * 2.3); } else if (d < f2) f2 = d;
    }
  }
  return { seam: smooth(0.02, 0.2, f2 - f1), id };
}

export function buildTurtleGeometry(color = '#5fae6f'): THREE.BufferGeometry {
  const b = new MeshBuilder(), skin = rgb(color), shellA = mixRGB(skin, [0.34, 0.3, 0.12], 0.7), shellB = mixRGB(skin, [0.2, 0.17, 0.08], 0.75);
  const flesh = mixRGB(skin, [0.65, 0.62, 0.35], 0.35), under: RGB = [0.86, 0.8, 0.55];
  // Carapace: a dome with a slightly flared rim, notched at the neck and pointed at the rear.
  const A = 28, V = 9;
  b.grid(V, A, (r, j) => {
    const v = r / V, a = (j / A) * Math.PI * 2, rad = Math.cos(v * Math.PI / 2);
    const lenK = 0.62 + (Math.sin(a) < 0 ? 0.08 * (-Math.sin(a)) : 0), wide = 0.5 * (1 + 0.05 * Math.cos(a * 2));
    const x = Math.cos(a) * rad * wide, z = Math.sin(a) * rad * lenK;
    const y = 0.26 * Math.pow(Math.sin(v * Math.PI / 2), 0.8) + (v < 0.12 ? -0.02 : 0) + 0.03 * Math.pow(rad, 6);
    const pat = scutePattern(x, z, 6.5);
    const rim = smooth(0.82, 1, rad) * (0.5 + 0.5 * Math.sin(a * 22));
    const c = mixRGB(mixRGB(shellA, shellB, pat.id), shade(shellB, 0.45), (1 - pat.seam) * 0.9 + rim * 0.4);
    return { p: [x, y, z], c, uv: [(x + 1) * 3, (z + 1) * 3] };
  });
  // Plastron (belly plate).
  b.ellipsoid(0, -0.01, 0.0, 0.43, 0.06, 0.55, under);
  // Head, beak, eyes, neck.
  b.ellipsoid(0, 0.06, 0.58, 0.07, 0.07, 0.15, flesh, undefined, new THREE.Euler(0.15, 0, 0), 10);
  b.ellipsoid(0, 0.11, 0.78, 0.09, 0.08, 0.12, flesh, undefined, undefined, 12);
  b.ellipsoid(0, 0.085, 0.89, 0.045, 0.03, 0.05, shade(flesh, 0.7));
  for (const s of [-1, 1]) {
    b.ellipsoid(s * 0.075, 0.14, 0.8, 0.022, 0.026, 0.026, [0.02, 0.02, 0.02], undefined, undefined, 8);
    b.ellipsoid(s * 0.083, 0.15, 0.81, 0.006, 0.009, 0.009, [1, 1, 1], undefined, undefined, 5);
  }
  // Flippers: big front paddles (unison stroke), small hind ones (alternating), tail. Weight rises toward the tip.
  for (const s of [-1, 1]) {
    b.ellipsoid(s * 0.5, -0.02, 0.22, 0.34, 0.025, 0.12, flesh, lx => [smooth(-0.35, 1, lx * s), 0], new THREE.Euler(0, s * 0.35, 0, 'YXZ'), 10);
    b.ellipsoid(s * 0.3, -0.02, -0.46, 0.18, 0.02, 0.09, flesh, lx => [smooth(-0.35, 1, lx * s) * 0.6, 2], new THREE.Euler(0, -s * 0.5, 0, 'YXZ'), 8);
  }
  b.ellipsoid(0, 0.0, -0.66, 0.025, 0.02, 0.08, flesh);
  return b.build();
}

// ───────────────────────── manta ray ─────────────────────────

export interface MantaShape { halfSpan: number; lead(ax: number): number; trail(ax: number): number; thick(ax: number, v: number): number }
export function mantaShape(halfSpan = 1.7): MantaShape {
  return {
    halfSpan,
    lead: ax => 0.55 - 0.53 * Math.pow(ax, 1.6),
    trail: ax => -0.42 + 0.44 * Math.pow(ax, 1.8),
    thick: (ax, v) => 0.17 * Math.pow(Math.max(0, 1 - Math.pow(ax, 1.3)), 0.9) * Math.pow(Math.sin(Math.PI * clamp01(v)), 0.6),
  };
}

export function buildMantaGeometry(color = '#3b4658'): THREE.BufferGeometry {
  const b = new MeshBuilder(), sh = mantaShape(), top = shade(rgb(color), 0.55), topLight = rgb(color), white: RGB = [0.94, 0.95, 0.96];
  const C = 28, Rw = 10;
  for (const upper of [true, false]) {
    b.grid(Rw, C, (r, c) => {
      const s = (c / C) * 2 - 1, ax = Math.abs(s), v = r / Rw;
      const z = sh.lead(ax) + (sh.trail(ax) - sh.lead(ax)) * v, th = sh.thick(ax, v);
      const y = upper ? th : -th * 0.55;
      const x = s * sh.halfSpan;
      let col: RGB;
      if (upper) {
        col = mixRGB(top, topLight, 0.3 + 0.4 * (1 - ax));
        // White shoulder chevrons behind the head.
        const chev = Math.max(0, 1 - Math.abs(Math.abs(x) * 0.8 + z * 0.7 - 0.05 - 0.15) * 9) * smooth(0.05, 0.25, ax) * (1 - smooth(0.45, 0.6, ax)) * (z > -0.12 ? 1 : 0);
        col = mixRGB(col, white, chev);
      } else {
        const spot = hash2(Math.floor(x * 9), Math.floor(z * 9)) > 0.86 && ax < 0.7 && ax > 0.15 ? 0.7 : 0;
        col = mixRGB(white, [0.15, 0.17, 0.2], spot + smooth(0.78, 1, ax) * 0.4);
      }
      return { p: [x, y, z], c: col, uv: [x, z], flex: [ax, 0] };
    }, !upper);
  }
  // Cephalic fins, mouth and whip tail.
  for (const s of [-1, 1]) {
    b.tube([[s * 0.17, -0.02, 0.52], [s * 0.2, -0.05, 0.7], [s * 0.15, -0.09, 0.88]], t => 0.055 * (1 - t) + 0.008, mixRGB(top, white, 0.2), 6);
    b.ellipsoid(s * 0.13, 0.07, 0.4, 0.028, 0.03, 0.03, [0.02, 0.02, 0.02], undefined, undefined, 6);
  }
  b.ellipsoid(0, -0.06, 0.5, 0.2, 0.02, 0.05, [0.12, 0.1, 0.12]);
  b.tube([[0, 0, -0.45], [0, 0, -0.9], [0, 0, -1.5], [0, 0, -2.1]], t => 0.03 * (1 - t) + 0.004, mixRGB(top, [0, 0, 0], 0.3), 4, 1, 1);
  return b.build();
}

// ───────────────────────── jellyfish ─────────────────────────

export function buildJellyGeometry(color = '#d9a8ff'): THREE.BufferGeometry {
  const b = new MeshBuilder(), base = rgb(color), pale = mixRGB(base, [1, 1, 1], 0.55), deep = mixRGB(base, [0.6, 0.2, 0.9], 0.3);
  // Bell: a hemisphere with a scalloped, slightly flared rim and radial canals as faint stripes.
  const A = 32, V = 12;
  b.grid(V, A, (r, j) => {
    const v = r / V, a = (j / A) * Math.PI * 2;
    const ang = v * Math.PI * 0.53, scallop = 1 + 0.045 * Math.cos(a * 16) * Math.pow(v, 4), flare = 1 + 0.07 * smooth(0.85, 1, v);
    const rad = Math.sin(ang) * 0.5 * scallop * flare, y = Math.cos(ang) * 0.34 - (v > 0.9 ? 0.03 : 0);
    const canal = Math.pow(Math.abs(Math.cos(a * 4)), 14) * smooth(0.1, 0.5, v);
    const c = mixRGB(mixRGB(pale, base, v), deep, canal * 0.5 + smooth(0.88, 1, v) * 0.35);
    return { p: [Math.cos(a) * rad, y, Math.sin(a) * rad], c, uv: [j / A, v], flex: [Math.pow(v, 1.4), 0] };
  });
  // Gonad horseshoes under the dome.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2, pts: [number, number, number][] = [];
    for (let k = 0; k <= 8; k++) { const t = (k / 8) * Math.PI * 1.6 - 0.8; pts.push([Math.cos(a) * 0.14 + Math.cos(a + t) * 0.07, 0.12, Math.sin(a) * 0.14 + Math.sin(a + t) * 0.07]); }
    b.tube(pts, () => 0.012, [1, 0.62, 0.95], 4, 0, 0);
  }
  // Frilly oral arms and fine marginal tentacles (trailing: swing with a lag in the shader).
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4, pts: [number, number, number][] = [];
    for (let k = 0; k <= 6; k++) { const s = k / 6; pts.push([Math.cos(a) * 0.07 * (1 + s), 0.05 - s * 0.62, Math.sin(a) * 0.07 * (1 + s)]); }
    b.tube(pts, s => 0.022 * (1 - s * 0.6), (s) => mixRGB(pale, base, s), 6, 1, 1);
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, len = 0.55 + 0.4 * hash2(i, 3), pts: [number, number, number][] = [];
    for (let k = 0; k <= 5; k++) { const s = k / 5; pts.push([Math.cos(a) * 0.46 * (1 - s * 0.15), -0.02 - s * len, Math.sin(a) * 0.46 * (1 - s * 0.15)]); }
    b.tube(pts, s => 0.006 * (1 - s * 0.7) + 0.0015, s => mixRGB(base, pale, s), 3, 1, 1);
  }
  return b.build();
}

// ───────────────────────── octopus ─────────────────────────

export function buildOctopusGeometry(color = '#c1553a'): THREE.BufferGeometry {
  const b = new MeshBuilder(), base = rgb(color), pale = mixRGB(base, [1, 0.85, 0.75], 0.55), dark = shade(base, 0.6);
  const mottle = (x: number, y: number, z: number): RGB => mixRGB(base, dark, hash2(Math.floor(x * 14), Math.floor(z * 14 + y * 5)) * 0.6);
  b.ellipsoid(0, 0.3, -0.05, 0.2, 0.3, 0.22, mottle, undefined, new THREE.Euler(-0.3, 0, 0), 14); // mantle
  b.ellipsoid(0, 0.12, 0.12, 0.2, 0.15, 0.2, mottle, undefined, undefined, 12); // head
  for (const s of [-1, 1]) {
    b.ellipsoid(s * 0.16, 0.2, 0.2, 0.05, 0.06, 0.05, [0.9, 0.78, 0.35], undefined, undefined, 8);
    b.ellipsoid(s * 0.195, 0.2, 0.215, 0.012, 0.045, 0.012, [0.01, 0.01, 0.01], undefined, undefined, 6);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2, ca = Math.cos(a), sa = Math.sin(a), curl = (i % 2 ? 1 : -1) * (0.4 + 0.3 * hash2(i, 9)), pts: [number, number, number][] = [];
    for (let k = 0; k <= 8; k++) {
      const s = k / 8, r = 0.1 + s * 0.55, ang = a + curl * s * s;
      pts.push([Math.cos(ang) * r, 0.1 - Math.sin(Math.min(1, s * 1.3) * 1.2) * 0.12 * (1 - s) - s * 0.06 + (s > 0.6 ? (s - 0.6) * 0.3 : 0), Math.sin(ang) * r]);
    }
    void ca; void sa;
    b.tube(pts, s => 0.06 * Math.pow(1 - s, 0.9) + 0.008, (s, ang) => (Math.sin(ang) < -0.2 ? mixRGB(pale, base, 0.3 + 0.2 * Math.sin(s * 40)) : mixRGB(base, dark, 0.2)), 6, 1, 1);
  }
  return b.build();
}
