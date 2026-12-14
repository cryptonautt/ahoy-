#!/usr/bin/env node
// Offline baker for The Hollow Altar's stone set (Node only). Reads the git-excluded kit "cgt_116_assignment_3_doric_pillars_environment.glb"
// (repository root: an untextured lambert set of doric pillars, a stepped podium, a polygonal architrave ring and a fountain; 23.8 k triangles)
// and writes packages/client/src/world/altar-set-data.ts: a handful of compact vertex-coloured pieces the arena dressing instances.
//   node scripts/build-altar-set.mjs [--check]        (--check rebuilds in memory and compares with the file on disk)
//
// Space: the kit is built for a ring of 8 pillars 108 units from the centre, 48 units (12 m) tall once scaled by 0.25; the arena's pillar ring
// is 27 m out, so one unit is exactly 0.25 m. Every piece is in metres, standing on y = 0 (the pillar's base), axis through x = z = 0 (the ring
// pieces: the ring's axis; +Z = the middle of the sector).
//
// Pieces (all clipped from the kit's own meshes with real triangle clipping and a flat cap on every cut, so a snapped column has a solid,
// jagged top; no mesh is invented):
//   pillar      the full column (12 m, plinth to abacus)            pillar_lo  the same simplified (about a fifth of the triangles, flat shaded)
//   stump_a     snapped about 3 m up, a steep splintered top         stump_b    snapped about 6.4 m up
//   top_a       the fallen upper part cut off at stump_b (cut face at y = 0, capital at the far end)
//   drum        a 1.3 m slice of shaft (rubble)
//   arc / arcH  the architrave ring: a 45 degree sector (pillar to pillar) and a 22.5 degree half, beam underside on y = 0
//   bowl        the fountain's basin and its stub of a pedestal (the empty bowl on the altar's dais), 3.2 m across
// Colour: vertex colours only (stone grey-green, moss on the upward faces and the foot, soot in the lower dark, pale raw stone on the cuts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGlb, readAccessor, restWorlds } from './lib/glb-tools.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
export const SRC = path.join(ROOT, 'cgt_116_assignment_3_doric_pillars_environment.glb');
export const OUT = path.join(ROOT, 'packages/client/src/world/altar-set-data.ts');
const S = 0.25;
const hash = (x, y, z, s = 0) => { let h = Math.imul(Math.round(x * 997) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.round(y * 991) + s, 0xc2b2ae35) ^ Math.imul(Math.round(z * 983), 0x27d4eb2f); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return ((h >>> 0) % 100000) / 100000; };

// ───────── triangle soup (non-indexed): a vertex is [x,y,z,nx,ny,nz,cut] (cut 1 = on a clip cap) ─────────
function meshNode(glb, name) {
  const i = glb.json.nodes.findIndex((n) => n.name === name && n.mesh !== undefined);
  if (i < 0) throw new Error('node not found: ' + name);
  const { json, bin } = glb, p = json.meshes[json.nodes[i].mesh].primitives[0], M = glb.W[i].elements;
  const P = readAccessor(json, bin, p.attributes.POSITION).data, N = readAccessor(json, bin, p.attributes.NORMAL).data, I = readAccessor(json, bin, p.indices).data;
  const tv = (k) => {
    const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2], nx = N[k * 3], ny = N[k * 3 + 1], nz = N[k * 3 + 2];
    return [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14], M[0] * nx + M[4] * ny + M[8] * nz, M[1] * nx + M[5] * ny + M[9] * nz, M[2] * nx + M[6] * ny + M[10] * nz, 0];
  };
  const tris = [];
  for (let t = 0; t < I.length; t += 3) tris.push([tv(I[t]), tv(I[t + 1]), tv(I[t + 2])]);
  return tris;
}
const lerpV = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
/** Keep the side where f(p) <= 0 (f is linear in position); cut the rest. Returns the kept triangles and the cut segments (point pairs on the plane). */
function clip(tris, f) {
  const out = [], seg = [];
  for (const T of tris) {
    const d = T.map((v) => f(v)), inside = d.map((x) => x <= 0), n = inside.filter(Boolean).length;
    if (n === 3) { out.push(T); continue; }
    if (n === 0) continue;
    const cut = (i, j) => lerpV(T[i], T[j], d[i] / (d[i] - d[j]));
    if (n === 1) {
      const i = inside.indexOf(true), a = T[i], b = T[(i + 1) % 3], c = T[(i + 2) % 3], dA = d[i], dB = d[(i + 1) % 3], dC = d[(i + 2) % 3];
      const p = lerpV(a, b, dA / (dA - dB)), q = lerpV(a, c, dA / (dA - dC));
      out.push([a, p, q]); seg.push([p, q]);
    } else {
      const o = inside.indexOf(false), a = T[o], b = T[(o + 1) % 3], c = T[(o + 2) % 3], dA = d[o], dB = d[(o + 1) % 3], dC = d[(o + 2) % 3];
      const p = lerpV(a, b, dA / (dA - dB)), q = lerpV(a, c, dA / (dA - dC));
      out.push([p, b, c], [p, c, q]); seg.push([q, p]);
    }
  }
  return { tris: out, seg };
}
/** Close a cut: a fan round the centroid of the cut points (the cuts of these pieces are convex), facing `n` (outward from the kept solid). */
function cap(seg, n) {
  if (seg.length < 3) return [];
  // The cut can have several separate sections (a ring cut by a plane through its axis): fan each connected loop on its own.
  const pts = [], at = (v) => { let i = pts.findIndex((u) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]) < 1e-4); if (i < 0) { i = pts.length; pts.push(v); } return i; };
  const par = []; const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const ends = seg.map(([p, q]) => [at(p), at(q)]);
  pts.forEach((_, i) => { par[i] = i; });
  for (const [i, j] of ends) par[find(i)] = find(j);
  const groups = new Map(); pts.forEach((v, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(v); });
  const res = [];
  for (const loop of groups.values()) {
    if (loop.length < 3) continue;
    const c = [0, 0, 0]; for (const v of loop) for (let k = 0; k < 3; k++) c[k] += v[k] / loop.length;
    const a0 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = norm(cross(n, a0)), e2 = cross(n, e1);
    const ang = (v) => Math.atan2((v[0] - c[0]) * e2[0] + (v[1] - c[1]) * e2[1] + (v[2] - c[2]) * e2[2], (v[0] - c[0]) * e1[0] + (v[1] - c[1]) * e1[1] + (v[2] - c[2]) * e1[2]);
    loop.sort((a, b) => ang(a) - ang(b));
    const mid = [c[0], c[1], c[2], n[0], n[1], n[2], 1];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length], va = [a[0], a[1], a[2], n[0], n[1], n[2], 1], vb = [b[0], b[1], b[2], n[0], n[1], n[2], 1];
      const cr = cross([va[0] - mid[0], va[1] - mid[1], va[2] - mid[2]], [vb[0] - mid[0], vb[1] - mid[1], vb[2] - mid[2]]);
      res.push(cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0 ? [mid, va, vb] : [mid, vb, va]);
    }
  }
  return res;
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
/** Keep the half-space n·p <= d (n unit, outward), capped. */
function cutBy(tris, n, d) {
  const r = clip(tris, (v) => v[0] * n[0] + v[1] * n[1] + v[2] * n[2] - d);
  return [...r.tris, ...cap(r.seg, n)];
}
/** A tilted cut keeping everything below  y = h + a x + b z  (`up` false: keep above). */
const tilt = (tris, h, a, b, up = true) => {
  const n = norm([-a, 1, -b]), d = h / Math.hypot(a, 1, b);
  return up ? cutBy(tris, n, d) : cutBy(tris, n.map((v) => -v), -d);
};
const move = (tris, dx, dy, dz) => tris.map((T) => T.map((v) => [v[0] + dx, v[1] + dy, v[2] + dz, v[3], v[4], v[5], v[6]]));
const rotY = (tris, a) => { const c = Math.cos(a), s = Math.sin(a); return tris.map((T) => T.map((v) => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c, v[3] * c + v[5] * s, v[4], -v[3] * s + v[5] * c, v[6]])); };
const scale = (tris, k) => tris.map((T) => T.map((v) => [v[0] * k, v[1] * k, v[2] * k, v[3], v[4], v[5], v[6]]));

// ───────── colour ─────────
const STONE = [0.49, 0.52, 0.47], PALE = [0.66, 0.66, 0.6], MOSS = [0.3, 0.4, 0.24], SOOT = [0.22, 0.23, 0.22], RAW = [0.72, 0.7, 0.62];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), sm = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
function colour(v, height) {
  const [x, y, z, , ny, , cut] = v;
  const n1 = hash(x * 2.1, y * 1.3, z * 2.1, 1), n2 = hash(Math.floor(x * 5), Math.floor(y * 5), Math.floor(z * 5), 2), band = Math.sin(y * 9 + n1 * 5) * 0.5 + 0.5;
  let c = mix(STONE, PALE, sm(0.35, 0.9, n1) * 0.6);
  c = c.map((k) => k * (0.84 + 0.26 * n2 + (band - 0.5) * 0.08));
  const mossK = sm(0.45, 0.85, n1) * (0.35 + 0.65 * sm(0.2, 0.8, ny)) * (1 - sm(0.3, 0.9, y / Math.max(1, height)) * 0.55) + (1 - sm(0, 0.8, y)) * 0.5 * sm(0.3, 0.7, n2);
  c = mix(c, MOSS, Math.min(0.75, mossK * 0.7));
  c = mix(c, SOOT, (1 - sm(0, 0.35, y)) * 0.55 + sm(0.62, 0.92, hash(x * 0.7, y * 0.2, z * 0.7, 3)) * 0.2);
  if (cut) c = mix(c, RAW, 0.8).map((k) => k * (0.88 + 0.2 * hash(x * 9, y * 9, z * 9, 4)));
  return c;
}

// ───────── encode ─────────
/** Weld, quantise (int16 positions about a centre, int8 normals, uint8 sRGB colours) and index a triangle soup. */
function encode(tris, height) {
  const map = new Map(), V = [], idx = [];
  for (const T of tris) {
    const w = T.map((v) => {
      const ln = Math.hypot(v[3], v[4], v[5]) || 1, n = [v[3] / ln, v[4] / ln, v[5] / ln];
      const key = [v[0], v[1], v[2]].map((a) => Math.round(a * 400)).join(',') + '|' + n.map((a) => Math.round(a * 60)).join(',') + '|' + v[6];
      let i = map.get(key);
      if (i === undefined) { i = V.length; map.set(key, i); V.push({ p: [v[0], v[1], v[2]], n, c: colour([v[0], v[1], v[2], 0, n[1], 0, v[6]], height) }); }
      return i;
    });
    if (w[0] !== w[1] && w[1] !== w[2] && w[0] !== w[2]) idx.push(...w);
  }
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const v of V) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v.p[k]); hi[k] = Math.max(hi[k], v.p[k]); }
  const centre = lo.map((a, k) => (a + hi[k]) / 2), half = Math.max(...lo.map((a, k) => (hi[k] - a) / 2)) || 1;
  const nv = V.length, nt = idx.length / 3, bytes = Buffer.alloc(nv * 6 + nv * 3 + nv * 3 + (nv * 9) % 2 + nt * 6 + 4);
  let o = 0;
  for (const v of V) for (let k = 0; k < 3; k++) { bytes.writeInt16LE(Math.round(((v.p[k] - centre[k]) / half) * 32767), o); o += 2; }
  for (const v of V) for (let k = 0; k < 3; k++) { bytes.writeInt8(Math.round(v.n[k] * 127), o); o += 1; }
  for (const v of V) for (let k = 0; k < 3; k++) { bytes.writeUInt8(Math.round(Math.max(0, Math.min(1, v.c[k])) ** (1 / 2.2) * 255), o); o += 1; }
  if (o % 2) o++;
  for (const i of idx) { bytes.writeUInt16LE(i, o); o += 2; }
  return { bytes: bytes.subarray(0, o), meta: { nv, nt, centre: centre.map((a) => +a.toFixed(5)), half: +half.toFixed(5) } };
}

// ───────── pieces ─────────
export function buildPieces(glb) {
  // The kit's pillar nr. 0 stands at z = 108 on y = 10..58: move it onto the origin, the plinth on y = 0, and scale to metres.
  const raw = meshNode(glb, 'pillar_doric_lambert1_0');
  const base = scale(move(raw, 0, -10, -108), S);
  const H = 12;
  const pieces = {};
  pieces.pillar = { tris: base, height: H };
  pieces.stump_a = { tris: tilt(tilt(base, 3.1, 0.55, 0.12), 3.6, -0.5, 0.45), height: H };
  const bTop = tilt(tilt(base, 6.5, -0.4, 0.2), 7.2, 0.45, -0.5);
  pieces.stump_b = { tris: bTop, height: H };
  // The fallen top: what stump_b lost (above both cuts), cut face at the origin, capital at +y; the base of the shaft end is flat after the cut.
  const above = tilt(tilt(base, 6.5, -0.4, 0.2, false), 7.2, 0.45, -0.5, false);
  pieces.top_a = { tris: move(above, 0, -6.5, 0), height: H };
  pieces.drum = { tris: move(cutBy(cutBy(base, [0, -1, 0], -4.4), [0, 1, 0], 5.7), 0, -4.4, 0), height: 1.3 };
  // The architrave ring: pillar axis (108 units out) -> ring axis. Beam underside on y = 0.
  const ring = scale(move(meshNode(glb, 'podium_top1_lambert1_0'), 0, -58, 0), S);
  const sector = (a0, a1) => {
    // keep the angles a0..a1 (from +Z toward +X); two vertical planes through the axis
    const n0 = [Math.cos(a0), 0, -Math.sin(a0)], n1 = [-Math.cos(a1), 0, Math.sin(a1)];
    let t = cutBy(ring, n0.map((v) => -v), 0);
    t = cutBy(t, n1.map((v) => -v), 0);
    return t;
  };
  const arcFull = rotY(sector(0, Math.PI / 4), -Math.PI / 8), arcHalf = rotY(sector(0, Math.PI / 8), -Math.PI / 16);
  pieces.arc = { tris: arcFull, height: 1.5 };
  pieces.arcH = { tris: arcHalf, height: 1.5 };
  // The bowl: the fountain (origin at its centre; basin and pedestal), 20 units -> 3.2 m across.
  const fount = meshNode(glb, 'fountain1_lambert1_0');
  let fb = [1e9, 1e9, 1e9, -1e9]; for (const T of fount) for (const v of T) { fb[0] = Math.min(fb[0], v[0]); fb[1] = Math.min(fb[1], v[1]); fb[3] = Math.max(fb[3], Math.hypot(v[0], v[2])); }
  pieces.bowl = { tris: scale(move(fount, 0, -fb[1], 0), 3.2 / (fb[3] * 2)), height: 1.8 };
  return pieces;
}

/** A coarse copy of a piece (flat-shaded, meshoptimizer simplification of the welded positions): the low quality tier's columns. */
export async function simplified(tris, targetTris, height) {
  const { MeshoptSimplifier } = await import('meshoptimizer');
  await MeshoptSimplifier.ready;
  const map = new Map(), P = [], idx = [];
  for (const T of tris) for (const v of T) {
    const key = v.slice(0, 3).map((a) => Math.round(a * 1000)).join(',');
    let i = map.get(key); if (i === undefined) { i = P.length / 3; map.set(key, i); P.push(v[0], v[1], v[2]); }
    idx.push(i);
  }
  const [out] = MeshoptSimplifier.simplify(Uint32Array.from(idx), Float32Array.from(P), 3, targetTris * 3, 0.05, ['LockBorder']);
  const res = [];
  for (let t = 0; t < out.length; t += 3) {
    const a = [P[out[t] * 3], P[out[t] * 3 + 1], P[out[t] * 3 + 2]], b = [P[out[t + 1] * 3], P[out[t + 1] * 3 + 1], P[out[t + 1] * 3 + 2]], c = [P[out[t + 2] * 3], P[out[t + 2] * 3 + 1], P[out[t + 2] * 3 + 2]];
    const n = norm(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
    res.push([a, b, c].map((p) => [p[0], p[1], p[2], n[0], n[1], n[2], 0]));
  }
  return { tris: res, height };
}

/** Build the whole data module text. */
export async function buildData() {
  const glb = readGlb(SRC); glb.file = SRC; glb.W = restWorlds(glb.json.nodes);
  const pieces = buildPieces(glb);
  pieces.pillar_lo = await simplified(pieces.pillar.tris, 520, 12);
  const chunks = [], meta = {};
  let off = 0;
  for (const [name, p] of Object.entries(pieces)) {
    const e = encode(p.tris, p.height);
    meta[name] = { ...e.meta, off };
    const pad = e.bytes.length % 4 ? 4 - (e.bytes.length % 4) : 0;
    chunks.push(e.bytes, Buffer.alloc(pad)); off += e.bytes.length + pad;
  }
  const b64 = Buffer.concat(chunks).toString('base64').replace(/(.{120})/g, '$1\n');
  const text = `// GENERATED FILE: do not edit by hand. Re-generate with:  node scripts/build-altar-set.mjs   (from the repository root; needs
// cgt_116_assignment_3_doric_pillars_environment.glb in the repository root, which is git-excluded and never shipped. --check verifies this file is current.)
//
// The Hollow Altar's stone set (doric pillars, snapped stumps, a fallen top, a shaft drum, architrave arcs, a bowl), clipped from the kit and baked into
// compact vertex-coloured pieces in metres: per piece int16 positions (about centre, scaled by half), int8 normals, uint8 sRGB colours, uint16 indices.
// Decoded synchronously by altar-set.ts.
export const ALTAR_SET_META = ${JSON.stringify(meta)} as const;
export type AltarPieceName = keyof typeof ALTAR_SET_META;
export const ALTAR_SET_DATA = \`
${b64}
\`;
`;
  return { text, meta, bytes: off };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(SRC)) { console.error('missing ' + SRC); process.exit(1); }
  const { text, meta, bytes } = await buildData();
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur !== text) { console.error('altar-set-data.ts is out of date: run node scripts/build-altar-set.mjs'); process.exit(1); }
    console.log('altar-set-data.ts is current');
  } else {
    fs.writeFileSync(OUT, text);
    console.log('wrote', path.relative(ROOT, OUT), (text.length / 1024).toFixed(0) + ' KB', bytes + ' bytes of data');
    for (const [k, m] of Object.entries(meta)) console.log(' ', k.padEnd(9), m.nv + ' verts', m.nt + ' tris');
  }
}
