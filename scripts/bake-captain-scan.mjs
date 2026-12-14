#!/usr/bin/env node
// Offline baker for the player captain's scanned head, hat and hands (Node only). Reads two GLB files from the repository root
//   face.glb                              a head scan (centimetres, one mesh, one baseColor JPEG)
//   jack_sparrow_ready_for_animation.glb  a skinned character in a T/A-pose (Sketchfab export; only its tricorn, bandana and hands are used)
// and writes packages/client/src/world/characters/captain-scan-data.ts.   Run from the repo root:
//   node scripts/bake-captain-scan.mjs [--check]
// The GLBs are inputs only (git-excluded); the texture images are decoded with ffmpeg (FFMPEG env var, `ffmpeg` on PATH, or the
// imageio-ffmpeg binary) and baked into VERTEX COLOURS at full texture resolution, before the meshes are simplified, so the game
// ships no image, no UVs and no skeleton: just int16 positions, uint8 colours and uint16 indices (captain-scan.ts decodes them).
//
// Space. Everything is baked into the same space the procedural captain parts use, BEFORE the captain's HEAD_SCALE: metres, feet
// on y = 0, facing +Z, character's left = +X, head envelope = HEAD in sculpt.ts. Hands are stored relative to their wrist joint
// (left hand only, the right one is mirrored), so the decoder places them at the rig's wrist.
//
// Head: the scan is turned/scaled by ONE similarity transform so that its eye line sits on HEAD.eyeY and its skull top on
// ~HEAD.top; its neck is straightened (the scan leans forward), slimmed, and cut flat inside the shirt collar. Hat: Sparrow's tricorn and red
// bandana move with ONE affine map from Sparrow's head frame (skull top, skull centre, skull width/depth) onto the scan's, so the hat sits on the new skull
// the way it sat on his; the bandana tails are shortened. Hands: Sparrow's hands (wrist joint to fingertips, plus a short forearm stub)
// are rotated from the A-pose so the fingers hang, scaled to the game's hand size, and tinted to the scan's skin tone.
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readGlb, readAccessor, restWorlds } from './lib/glb-tools.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'packages/client/src/world/characters/captain-scan-data.ts');
const FACE = path.join(ROOT, 'face.glb'), SPARROW = path.join(ROOT, 'jack_sparrow_ready_for_animation.glb');
const BAKE_DATE = '2026-12-14';
const args = process.argv.slice(2);

// Rig bone ids (rig.ts B) and the frozen head envelope (sculpt.ts HEAD) this bake is fitted to.
const BONE = { head: 4, chest: 3, hdL: 7, tailL: 20, tailR: 21 };
const ENV = { eyeY: 1.855, top: 2.033, neckY: 1.63 };
export const TIERS = ['high', 'medium', 'low'];
/** Triangle targets per tier. */
export const TARGET = {
  head: { high: 8800, medium: 3400, low: 1000 },
  hat: { high: 1700, medium: 560, low: 220 },
  bandana: { high: 1350, medium: 520, low: 250 },
  /** Per hand: the arm mesh (wrist stub + hand) and its fingernails. */
  hand: { high: 1550, medium: 620, low: 190 },
  nails: { high: 280, medium: 0, low: 0 },
};

// ───────────────────────── image decoding ─────────────────────────
function ffmpegBin() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  const probe = cp.spawnSync('ffmpeg', ['-version']);
  if (!probe.error) return 'ffmpeg';
  const home = process.env.HOME ?? '';
  for (const p of [path.join(home, '.local/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-v9.0.2')]) if (fs.existsSync(p)) return p;
  throw new Error('ffmpeg not found (set FFMPEG=/path/to/ffmpeg)');
}
function imageSize(buf) {
  if (buf.readUInt32BE(0) === 0x89504e47) return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  let o = 2;
  while (o < buf.length) { // JPEG: find a start-of-frame marker
    if (buf[o] !== 0xff) { o++; continue; }
    const m = buf[o + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [buf.readUInt16BE(o + 7), buf.readUInt16BE(o + 5)];
    o += 2 + buf.readUInt16BE(o + 2);
  }
  throw new Error('unknown image');
}
const decoded = new Map();
/** Decode an image of the GLB at full resolution to {w,h,d} (RGBA8, row 0 = top). */
function decodeImage(glb, i) {
  const key = glb.file + ':' + i;
  if (decoded.has(key)) return decoded.get(key);
  const im = glb.json.images[i], bv = glb.json.bufferViews[im.bufferView];
  const buf = Buffer.from(glb.bin.buffer, glb.bin.byteOffset + (bv.byteOffset ?? 0), bv.byteLength);
  const [w, h] = imageSize(buf);
  const r = cp.spawnSync(ffmpegBin(), ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { input: buf, maxBuffer: w * h * 4 + 1024 });
  if (r.status !== 0 || r.stdout.length !== w * h * 4) throw new Error('ffmpeg failed on image ' + i + ': ' + r.stderr);
  const t = { w, h, d: r.stdout };
  decoded.set(key, t);
  return t;
}
/** Bilinear sample (clamped, glTF uv: v down) -> [r,g,b,a] in 0..255 (sRGB). */
function sampleTex(t, u, v) {
  const x = Math.min(Math.max(u * t.w - 0.5, 0), t.w - 1), y = Math.min(Math.max(v * t.h - 0.5, 0), t.h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, t.w - 1), y1 = Math.min(y0 + 1, t.h - 1), fx = x - x0, fy = y - y0;
  const o = [(y0 * t.w + x0) * 4, (y0 * t.w + x1) * 4, (y1 * t.w + x0) * 4, (y1 * t.w + x1) * 4], w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
  const out = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) for (let c = 0; c < 4; c++) out[c] += t.d[o[k] + c] * w[k];
  return out;
}
const s2l = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const l2s = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// ───────────────────────── glb access ─────────────────────────
function openGlb(file) { const g = readGlb(file); g.file = file; g.W = restWorlds(g.json.nodes); return g; }
/** Positions (world matrix applied if `world`), uv, indices and texture image of a mesh node. */
function meshOf(glb, nodeIndex, world) {
  const { json, bin } = glb, n = json.nodes[nodeIndex], p = json.meshes[n.mesh].primitives[0];
  const pos = Float64Array.from(readAccessor(json, bin, p.attributes.POSITION).data);
  if (world) {
    const M = glb.W[nodeIndex].elements;
    for (let k = 0; k < pos.length; k += 3) { const x = pos[k], y = pos[k + 1], z = pos[k + 2]; pos[k] = M[0] * x + M[4] * y + M[8] * z + M[12]; pos[k + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; pos[k + 2] = M[2] * x + M[6] * y + M[10] * z + M[14]; }
  }
  const mat = json.materials[p.material], ti = mat.pbrMetallicRoughness.baseColorTexture.index;
  return { pos, uv: readAccessor(json, bin, p.attributes.TEXCOORD_0).data, idx: Uint32Array.from(readAccessor(json, bin, p.indices).data), tex: decodeImage(glb, json.textures[ti].source) };
}
/** Real (skinned) Sparrow mesh by node name; skinned meshes are in bind pose in their own coordinates. */
const sparrowNode = (glb, name) => glb.json.nodes.findIndex((n) => n.name === name && n.skin !== undefined);

// ───────────────────────── mesh toolkit ─────────────────────────
/** Weld vertices that share a position (uv seams); returns the welded positions and the old->new remap. */
function weldPositions(pos, tol = 1e-4) {
  const nv = pos.length / 3, map = new Map(), remap = new Int32Array(nv), P = [];
  for (let i = 0; i < nv; i++) {
    const key = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]].map((v) => Math.round(v / tol)).join(',');
    let v = map.get(key);
    if (v === undefined) { v = P.length / 3; map.set(key, v); P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    remap[i] = v;
  }
  return { pos: Float64Array.from(P), remap };
}
/** Bake a texture into vertex colours: every texel inside a UV triangle is split among that triangle's three welded vertices by its
 *  barycentric weights, so a vertex gets the (linear) average of the texture around it rather than one point sample, and seam
 *  vertices collect from both sides. Texels with alpha < 0.35 are ignored. Returns {pos, col (linear), idx}. */
function bakeTexture(m, { tol = 1e-4 } = {}) {
  const w = weldPositions(m.pos, tol), nv = w.pos.length / 3, acc = new Float64Array(nv * 4), T = m.tex;
  const lin = new Float32Array(256); for (let i = 0; i < 256; i++) lin[i] = s2l(i);
  const keep = [];
  for (let t = 0; t < m.idx.length; t += 3) {
    const o = [m.idx[t], m.idx[t + 1], m.idx[t + 2]], v = o.map((k) => w.remap[k]);
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    keep.push(v[0], v[1], v[2]);
    // uv may lie outside 0..1 (repeat wrap): shift each triangle by whole tiles so its centroid is inside, sample texels modulo the size
    const su = Math.floor((m.uv[o[0] * 2] + m.uv[o[1] * 2] + m.uv[o[2] * 2]) / 3), sv = Math.floor((m.uv[o[0] * 2 + 1] + m.uv[o[1] * 2 + 1] + m.uv[o[2] * 2 + 1]) / 3);
    const U = o.map((k) => (m.uv[k * 2] - su) * T.w - 0.5), V = o.map((k) => (m.uv[k * 2 + 1] - sv) * T.h - 0.5);
    const det = (U[1] - U[0]) * (V[2] - V[0]) - (U[2] - U[0]) * (V[1] - V[0]);
    if (Math.abs(det) < 1e-9) continue;
    const x0 = Math.floor(Math.min(...U) - 1), x1 = Math.ceil(Math.max(...U) + 1), y0 = Math.floor(Math.min(...V) - 1), y1 = Math.ceil(Math.max(...V) + 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const l1 = ((x - U[0]) * (V[2] - V[0]) - (U[2] - U[0]) * (y - V[0])) / det, l2 = ((U[1] - U[0]) * (y - V[0]) - (x - U[0]) * (V[1] - V[0])) / det, l0 = 1 - l1 - l2;
      if (l0 < -0.02 || l1 < -0.02 || l2 < -0.02) continue;
      const q = ((((y % T.h) + T.h) % T.h) * T.w + (((x % T.w) + T.w) % T.w)) * 4; if (T.d[q + 3] < 90) continue;
      const r = lin[T.d[q]], g = lin[T.d[q + 1]], b = lin[T.d[q + 2]], c = [Math.max(l0, 0), Math.max(l1, 0), Math.max(l2, 0)];
      for (let k = 0; k < 3; k++) { const a = v[k] * 4; acc[a] += c[k] * r; acc[a + 1] += c[k] * g; acc[a + 2] += c[k] * b; acc[a + 3] += c[k]; }
    }
  }
  const col = new Float64Array(nv * 3);
  for (let i = 0; i < nv; i++) { const a = acc[i * 4 + 3]; if (a > 1e-9) for (let c = 0; c < 3; c++) col[i * 3 + c] = acc[i * 4 + c] / a; }
  return { pos: w.pos, col, idx: Uint32Array.from(keep) };
}
/** Drop unreferenced vertices. */
function compact(pos, col, idx, extra = {}) {
  const used = new Map(), P = [], C = [], X = Object.fromEntries(Object.keys(extra).map((k) => [k, []])), I = new Uint32Array(idx.length);
  for (let k = 0; k < idx.length; k++) {
    const v = idx[k]; let o = used.get(v);
    if (o === undefined) { o = used.size; used.set(v, o); P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); C.push(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]); for (const key of Object.keys(extra)) X[key].push(extra[key][v]); }
    I[k] = o;
  }
  return { pos: Float64Array.from(P), col: Float64Array.from(C), idx: I, extra: Object.fromEntries(Object.entries(X).map(([k, v]) => [k, Float64Array.from(v)])) };
}
/** Simplify (position + colour weighed) towards `tris` triangles, then re-gather each kept vertex's colour from the full-resolution
 *  vertices around it (a small gaussian), which anti-aliases the texture bake. */
async function simplifyColoured(m, tris, { colourWeight = 0.5, lockBorder = false, error = 0.05, gather = 1.0 } = {}) {
  await MeshoptSimplifier.ready;
  const nv = m.pos.length / 3;
  if (m.idx.length / 3 <= tris) return { ...m };
  const pos = Float32Array.from(m.pos), attr = new Float32Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) attr[i] = m.col[i];
  let [sidx] = MeshoptSimplifier.simplifyWithAttributes(m.idx, pos, 3, attr, 3, [colourWeight, colourWeight, colourWeight], null, tris * 3, error, lockBorder ? ['LockBorder'] : []);
  const out = compact(m.pos, m.col, sidx);
  if (gather > 0) {
    // hash grid of the original vertices; each kept vertex averages the originals within r = gather x its mean edge length
    const edge = new Float64Array(out.pos.length / 3), ec = new Int32Array(out.pos.length / 3);
    for (let t = 0; t < out.idx.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = out.idx[t + e], b = out.idx[t + (e + 1) % 3], d = Math.hypot(out.pos[a * 3] - out.pos[b * 3], out.pos[a * 3 + 1] - out.pos[b * 3 + 1], out.pos[a * 3 + 2] - out.pos[b * 3 + 2]);
      edge[a] += d; edge[b] += d; ec[a]++; ec[b]++;
    }
    let mean = 0; for (let i = 0; i < edge.length; i++) { edge[i] /= ec[i]; mean += edge[i]; } mean /= edge.length;
    const cell = mean * 1.2, grid = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
    for (let i = 0; i < nv; i++) { const k = key(Math.floor(m.pos[i * 3] / cell), Math.floor(m.pos[i * 3 + 1] / cell), Math.floor(m.pos[i * 3 + 2] / cell)); (grid.get(k) ?? grid.set(k, []).get(k)).push(i); }
    for (let v = 0; v < out.pos.length / 3; v++) {
      const px = out.pos[v * 3], py = out.pos[v * 3 + 1], pz = out.pos[v * 3 + 2], r = Math.max(edge[v] * gather, 1e-9), reach = Math.ceil(r * 2 / cell);
      const cx = Math.floor(px / cell), cy = Math.floor(py / cell), cz = Math.floor(pz / cell);
      let wsum = 0, c0 = 0, c1 = 0, c2 = 0;
      for (let x = cx - reach; x <= cx + reach; x++) for (let y = cy - reach; y <= cy + reach; y++) for (let z = cz - reach; z <= cz + reach; z++) {
        for (const i of grid.get(key(x, y, z)) ?? []) {
          const d2 = (m.pos[i * 3] - px) ** 2 + (m.pos[i * 3 + 1] - py) ** 2 + (m.pos[i * 3 + 2] - pz) ** 2, w = Math.exp(-d2 / (2 * (r * 0.6) ** 2));
          wsum += w; c0 += w * m.col[i * 3]; c1 += w * m.col[i * 3 + 1]; c2 += w * m.col[i * 3 + 2];
        }
      }
      if (wsum > 1e-12) { out.col[v * 3] = c0 / wsum; out.col[v * 3 + 1] = c1 / wsum; out.col[v * 3 + 2] = c2 / wsum; }
    }
  }
  return out;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ───────────────────────── the head ─────────────────────────
// Landmarks of the scan (cm, after the node transform; measured on renders of the front/side views).
const SCAN = { cx: 269.649, eyeY: 165.4, chinY: 155.45, topY: 176.75, neckZ: -9.2 };
/** Scan (cm) -> game metres. One uniform scale, eye line on HEAD.eyeY, neck axis on the collar centre. */
export const HEAD_FIT = { k: 0.0165, neckZ: -0.025 };
const headToGame = (x, y, z) => [(x - SCAN.cx) * HEAD_FIT.k, ENV.eyeY + (y - SCAN.eyeY) * HEAD_FIT.k, (z - SCAN.neckZ) * HEAD_FIT.k + HEAD_FIT.neckZ];
/** The neck is cut flat here (game y), inside the shirt collar. */
const NECK_CUT = 1.575;
/** Head vertices above this (game y) follow the head bone, the neck below it the chest; skin-weights.ts blends the two. */
export const HEAD_BONE_Y = 1.665;

/** Straighten + slim the scan's neck (cm space), in place. The scan's neck leans back ~25 degrees (forward head posture) and is
 *  thicker than the collar: shear it vertical under the chin, then pull it in to a neck-sized ellipse. */
function shapeNeck(pos) {
  const yc = SCAN.chinY + 0.2;
  const ramp = (t) => (t <= 0 ? 0 : t < 1.5 ? t * t / 3 : t - 0.75);
  for (let i = 0; i < pos.length; i += 3) {
    const y = pos[i + 1];
    pos[i + 2] += 0.5 * ramp(yc - y);
    const t = smooth(yc - 1.2, yc - 4.2, y);
    if (t > 0) {
      const dx = pos[i] - SCAN.cx, dz = pos[i + 2] - SCAN.neckZ, e = Math.hypot(dx / 5.2, dz / 5.8);
      if (e > 1) { const s = 1 + (1 / e - 1) * t; pos[i] = SCAN.cx + dx * s; pos[i + 2] = SCAN.neckZ + dz * s; }
    }
  }
}

/** Raw (full resolution) head: game-space positions, linear colours, indices. */
function headFull(face) {
  const nodeIndex = face.json.nodes.findIndex((n) => n.mesh !== undefined);
  const w = bakeTexture(meshOf(face, nodeIndex, true));
  shapeNeck(w.pos);
  const pos = new Float64Array(w.pos.length);
  for (let i = 0; i < pos.length; i += 3) { const g = headToGame(w.pos[i], w.pos[i + 1], w.pos[i + 2]); pos[i] = g[0]; pos[i + 1] = Math.max(g[1], NECK_CUT); pos[i + 2] = g[2]; }
  // triangles flattened onto the cut plane (all three vertices on it) vanish
  const keep = [];
  for (let t = 0; t < w.idx.length; t += 3) { const a = w.idx[t], b = w.idx[t + 1], c = w.idx[t + 2]; if (pos[a * 3 + 1] <= NECK_CUT + 1e-9 && pos[b * 3 + 1] <= NECK_CUT + 1e-9 && pos[c * 3 + 1] <= NECK_CUT + 1e-9) continue; keep.push(a, b, c); }
  return compact(pos, w.col, Uint32Array.from(keep));
}

// ───────────────────────── the hat ─────────────────────────
// Sparrow's head frame (his bind-pose units; measured: head-back mesh top, widest skull row, face depth) and the scan's (cm).
const SPARROW_HEAD = { cx: -0.09, topY: 10.563, cz: 0, width: 0.92, depth: 1.35 };
const SCAN_SKULL = { cx: 269.649, topY: 176.75, cz: -5.65, width: 14.2, depth: 21.35 };
/** Sparrow head frame -> scan (cm): uniform scale from the skull width and depth, skull top on skull top, skull centres on each other. */
export const HAT_FIT = {
  scale: ((SCAN_SKULL.width / SPARROW_HEAD.width) + (SCAN_SKULL.depth / SPARROW_HEAD.depth)) / 2,
  /** Extra lift (scan cm) and horizontal growth about the skull axis, so the felt and the bandana clear the scalp and the forehead. */
  lift: 0.4, grow: 1.06,
};
const hatToScan = (x, y, z) => [SCAN_SKULL.cx + (x - SPARROW_HEAD.cx) * HAT_FIT.scale * HAT_FIT.grow, SCAN_SKULL.topY + (y - SPARROW_HEAD.topY) * HAT_FIT.scale + HAT_FIT.lift, SCAN_SKULL.cz + (z - SPARROW_HEAD.cz) * HAT_FIT.scale * HAT_FIT.grow];
/** Bandana tails: length factor below the knot (his tails reach his mid-back; the captain's coat would swallow that much cloth). */
const TAIL = { knotY: 10.0, keep: 0.5 };

function hatFull(sp, name, { tails = false } = {}) {
  const w = bakeTexture(meshOf(sp, sparrowNode(sp, name), false));
  const pos = new Float64Array(w.pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    let y = w.pos[i + 1];
    if (tails && y < TAIL.knotY) y = TAIL.knotY - (TAIL.knotY - y) * TAIL.keep;
    const s = hatToScan(w.pos[i], y, w.pos[i + 2]), g = headToGame(s[0], s[1], s[2]);
    pos[i] = g[0]; pos[i + 1] = g[1]; pos[i + 2] = g[2];
  }
  return compact(pos, w.col, w.idx);
}

// ───────────────────────── the hands ─────────────────────────
// Sparrow's left hand (A-pose, bind units). Wrist joint and forearm joint positions come from his skeleton (LeftHand, LeftForeArm).
/** Metres per Sparrow unit for the hands (his hand is ~0.95 units from wrist to fingertip: ~0.19 m, a little larger than the procedural hand to suit the big head). */
export const HAND_SCALE = 0.2;
/** Forearm stub kept above the wrist (Sparrow units): the sleeve cuff / bracer hides it. */
const HAND_STUB = 0.2;
const v3 = { dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm: (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); } };
const jointPos = (sp, name) => { const i = sp.json.nodes.findIndex((n) => n.name === name); const e = sp.W[i].elements; return [e[12], e[13], e[14]]; };

/** The left hand frame in his bind pose: wrist point, forearm axis, L (wrist -> fingertips), N (out of the dorsum, thin axis), K (toward the thumb). */
function handFrame(sp, arms) {
  const wr = jointPos(sp, 'mixamorig:LeftHand_11'), fa = jointPos(sp, 'mixamorig:LeftForeArm_12');
  const ax = v3.norm(v3.sub(wr, fa)), P = (i) => [arms.pos[i * 3], arms.pos[i * 3 + 1], arms.pos[i * 3 + 2]];
  const hand = [];
  for (let i = 0; i < arms.pos.length / 3; i++) { const p = P(i); if (v3.dot(v3.sub(p, wr), ax) > 0.1 && p[0] > 0) hand.push(p); }
  let dmax = 0; for (const p of hand) dmax = Math.max(dmax, Math.hypot(...v3.sub(p, wr)));
  const tips = hand.filter((p) => Math.hypot(...v3.sub(p, wr)) > dmax * 0.88), tc = [0, 1, 2].map((k) => tips.reduce((s, p) => s + p[k], 0) / tips.length);
  const L = v3.norm(v3.sub(tc, wr)), c = [0, 1, 2].map((k) => hand.reduce((s, p) => s + p[k], 0) / hand.length);
  const e1 = v3.norm(v3.cross(L, [0, 0, 1])), e2 = v3.cross(L, e1), C = [0, 0, 0];
  for (const p of hand) { const d = v3.sub(p, c), a = v3.dot(d, e1), b = v3.dot(d, e2); C[0] += a * a; C[1] += a * b; C[2] += b * b; }
  const th = 0.5 * Math.atan2(2 * C[1], C[0] - C[2]), major = [Math.cos(th), Math.sin(th)], minor = [-major[1], major[0]];
  const N = v3.norm([0, 1, 2].map((k) => minor[0] * e1[k] + minor[1] * e2[k])), K = v3.cross(N, L);
  return { wr, ax, L, N, K };
}
/** Hand-space coordinates (metres-to-be, wrist joint at the origin): x = out of the dorsum (the palm faces -x, toward the thigh), y = down the fingers, z = toward the thumb. */
function handPoint(F, p) { const d = v3.sub(p, F.wr); return [-v3.dot(d, F.N), -v3.dot(d, F.L), v3.dot(d, F.K)]; }
/** Relaxed fingers: close the spread a little and curl the four fingers toward the palm about the knuckle line (the thumb stays). Sparrow units, hand space. */
function relax([x, y, z]) {
  const thumb = 1 - smooth(0.26, 0.4, z), spread = smooth(-0.34, -0.5, y);
  z *= 1 - 0.22 * spread * thumb;                                  // fingers lie closer together
  const MCP = -0.43, kappa = 1.15, PHIMAX = 0.62, dist = MCP - y;
  if (dist > 0 && thumb > 0) {
    // bend about a circle on the palm side (centre (-R, MCP)); past the maximum angle the finger carries on straight
    const R = 1 / kappa, d = Math.min(dist, PHIMAX / kappa), phi = d * kappa, extra = dist - d, r = R + x;
    const bx = -R + r * Math.cos(phi) - extra * Math.sin(phi), by = MCP - r * Math.sin(phi) - extra * Math.cos(phi);
    x += (bx - x) * thumb; y += (by - y) * thumb;
  }
  return [x, y, z];
}

async function handBake(sp, tier, tint) {
  const armsFull = bakeTexture(meshOf(sp, sparrowNode(sp, 'Object_109'), false)), nailsFull = bakeTexture(meshOf(sp, sparrowNode(sp, 'Object_123'), false));
  const F = handFrame(sp, armsFull);
  const cut = (m) => {
    const keepV = new Uint8Array(m.pos.length / 3);
    for (let i = 0; i < keepV.length; i++) { const p = [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]]; keepV[i] = v3.dot(v3.sub(p, F.wr), F.ax) > -HAND_STUB && p[0] > 0 ? 1 : 0; }
    const idx = []; for (let t = 0; t < m.idx.length; t += 3) if (keepV[m.idx[t]] && keepV[m.idx[t + 1]] && keepV[m.idx[t + 2]]) idx.push(m.idx[t], m.idx[t + 1], m.idx[t + 2]);
    return compact(m.pos, m.col, Uint32Array.from(idx));
  };
  const place = (m) => { const pos = new Float64Array(m.pos.length); for (let i = 0; i < pos.length; i += 3) { const q = relax(handPoint(F, [m.pos[i], m.pos[i + 1], m.pos[i + 2]])); pos[i] = q[0] * HAND_SCALE; pos[i + 1] = q[1] * HAND_SCALE; pos[i + 2] = q[2] * HAND_SCALE; } return { ...m, pos }; };
  const tintCol = (m) => { const col = Float64Array.from(m.col); for (let i = 0; i < col.length; i += 3) for (let c = 0; c < 3; c++) col[i + c] = Math.min(1, col[i + c] * tint[c]); return { ...m, col }; };
  const a = place(cut(armsFull)), n = place(cut(nailsFull));
  return { arms: a, nails: n, tintBase: a };
}

// ───────────────────────── build all tiers ─────────────────────────
/** Mean linear skin colour of the scan's cheeks and forehead (game space), used to tint the hands. */
function skinMean(head) {
  const acc = [0, 0, 0]; let n = 0;
  for (let i = 0; i < head.pos.length / 3; i++) {
    const x = head.pos[i * 3], y = head.pos[i * 3 + 1], z = head.pos[i * 3 + 2];
    if (y > 1.74 && y < 1.83 && Math.abs(x) > 0.03 && Math.abs(x) < 0.075 && z > 0.03) { for (let c = 0; c < 3; c++) acc[c] += head.col[i * 3 + c]; n++; }
  }
  return acc.map((v) => v / n);
}
/** Bandana vertices below the knot hang from the tail bones: tail share per vertex (0 = head, 1 = tail bone), 0..255. */
function tailShare(band) {
  const w = new Uint8Array(band.pos.length / 3);
  for (let i = 0; i < w.length; i++) { const y = band.pos[i * 3 + 1], z = band.pos[i * 3 + 2]; w[i] = Math.round(255 * smooth(1.9, 1.84, y) * smooth(0.0, -0.04, z)); }
  return w;
}

/** Everything the runtime needs, per tier: parts with game-space positions, linear colours, indices (+ tail share for the bandana). */
export async function buildScan() {
  const face = openGlb(FACE), sp = openGlb(SPARROW);
  const headF = headFull(face), hatF = hatFull(sp, 'Object_37'), banF = hatFull(sp, 'Object_157', { tails: true });
  const skin = skinMean(headF);
  const hands = await handBake(sp, null, [1, 1, 1]);
  const handMean = [0, 0, 0]; let hn = 0;
  for (let i = 0; i < hands.arms.pos.length / 3; i++) if (hands.arms.pos[i * 3 + 1] < -0.04) { for (let c = 0; c < 3; c++) handMean[c] += hands.arms.col[i * 3 + c]; hn++; }
  const tint = handMean.map((v, c) => Math.min(2.4, Math.max(0.5, skin[c] / (v / hn))));
  const tinted = (m) => { const col = Float64Array.from(m.col); for (let i = 0; i < col.length; i += 3) for (let c = 0; c < 3; c++) col[i + c] = Math.min(1, col[i + c] * tint[c]); return { ...m, col }; };
  const out = { tint, skin, tiers: {} };
  for (const tier of TIERS) {
    const head = await simplifyColoured(headF, TARGET.head[tier], { colourWeight: 0.6, lockBorder: true, error: 0.2 });
    const hat = await simplifyColoured(hatF, TARGET.hat[tier], { colourWeight: 0.3, error: 0.1 });
    const band = await simplifyColoured(banF, TARGET.bandana[tier], { colourWeight: 0.3, error: 0.1 });
    let hand = await simplifyColoured(tinted(hands.arms), TARGET.hand[tier], { colourWeight: 0.5, error: 0.2 });
    if (TARGET.nails[tier] > 0) {
      const nails = await simplifyColoured(tinted(hands.nails), TARGET.nails[tier], { colourWeight: 0.3, error: 0.2 });
      const base = hand.pos.length / 3;
      hand = { pos: Float64Array.from([...hand.pos, ...nails.pos]), col: Float64Array.from([...hand.col, ...nails.col]), idx: Uint32Array.from([...hand.idx, ...Array.from(nails.idx, (v) => v + base)]) };
    }
    out.tiers[tier] = [
      { name: 'head', ...head },
      { name: 'hat', ...hat },
      { name: 'bandana', ...band, w: tailShare(band) },
      { name: 'hand', ...hand },
    ];
  }
  return out;
}

// ───────────────────────── encode ─────────────────────────
const SRGB_ROUND = (c) => Math.min(255, Math.max(0, Math.round(l2s(Math.min(1, Math.max(0, c))))));
/** One part -> bytes (int16 positions about the part's centre, uint8 sRGB colours, optional uint8 weights, uint16 indices) + metadata. */
function encodePart(part, offset) {
  const nv = part.pos.length / 3, nt = part.idx.length / 3;
  if (nv > 65535) throw new Error(part.name + ': too many vertices');
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], part.pos[i * 3 + k]); mx[k] = Math.max(mx[k], part.pos[i * 3 + k]); }
  const centre = mn.map((v, k) => Math.round((v + mx[k]) / 2 * 1e5) / 1e5), half = Math.round(Math.max(...mn.map((v, k) => (mx[k] - v) / 2 + Math.abs((v + mx[k]) / 2 - centre[k]))) * 1e5 + 1) / 1e5;
  const pos = Buffer.alloc(nv * 6), col = Buffer.alloc(nv * 3), w = part.w ? Buffer.alloc(nv) : Buffer.alloc(0);
  for (let i = 0; i < nv; i++) {
    for (let k = 0; k < 3; k++) pos.writeInt16LE(Math.round((part.pos[i * 3 + k] - centre[k]) / half * 32767), (i * 3 + k) * 2);
    for (let k = 0; k < 3; k++) col[i * 3 + k] = SRGB_ROUND(part.col[i * 3 + k]);
    if (part.w) w[i] = part.w[i];
  }
  const pad = (nv * 3 + (part.w ? nv : 0)) % 2 ? Buffer.alloc(1) : Buffer.alloc(0);
  const idx = Buffer.alloc(nt * 6); for (let k = 0; k < nt * 3; k++) idx.writeUInt16LE(part.idx[k], k * 2);
  const bytes = Buffer.concat([pos, col, w, pad, idx]);
  return { bytes, meta: { name: part.name, nv, nt, off: offset, centre, half, weights: !!part.w } };
}

function emit(scan) {
  const meta = {}, blobs = {}, stats = [];
  for (const tier of TIERS) {
    let off = 0; const chunks = [], metas = [];
    for (const part of scan.tiers[tier]) { const e = encodePart(part, off); chunks.push(e.bytes); metas.push(e.meta); off += e.bytes.length; }
    meta[tier] = metas; blobs[tier] = Buffer.concat(chunks).toString('base64');
    stats.push(`${tier}: ` + metas.map((m) => `${m.name} ${m.nt}t/${m.nv}v`).join(', ') + `, ${(off / 1024).toFixed(0)} KB raw`);
  }
  const wrap = (b64) => b64.replace(/(.{160})/g, '$1\n');
  const f = (v) => JSON.stringify(v);
  const text = `// GENERATED FILE: do not edit by hand. Re-generate with:  node scripts/bake-captain-scan.mjs   (from the repository root; needs face.glb and
// jack_sparrow_ready_for_animation.glb in the repository root, which are git-excluded and never shipped. --check verifies this file is current.)
//
// The player captain's scanned head (face.glb: neck cut inside the shirt collar), Jack Sparrow's tricorn hat and red bandana, and his left hand
// (the right hand is its mirror), baked into compact vertex-coloured meshes. The textures were baked into vertex colours at full resolution before
// the meshes were simplified; no image, UV or skeleton is stored. Baked ${BAKE_DATE} by scripts/bake-captain-scan.mjs. Sources and credits: see /CREDITS.md.
// Space: metres in the procedural captain's pre-HEAD_SCALE space (feet at y = 0, facing +Z, left = +X); the hand is relative to its wrist joint.
// Layout of each tier's blob, per part in order: int16 x3 positions (centre + q/32767*half), uint8 x3 sRGB colours, uint8 tail shares (bandana only),
// a pad byte to keep the indices 2-aligned, uint16 x3 indices. Decoded by characters/captain-scan.ts.
export type ScanPartName = 'head' | 'hat' | 'bandana' | 'hand';
export interface ScanPartMeta { name: ScanPartName; nv: number; nt: number; off: number; centre: [number, number, number]; half: number; weights: boolean }
/** Head vertices above this y (pre-HEAD_SCALE metres) follow the head bone, the neck below it the chest bone (skin-weights.ts blends the two). */
export const SCAN_HEAD_BONE_Y = ${HEAD_BONE_Y};
/** The hands were scaled by this many metres per source unit (informational). */
export const SCAN_HAND_SCALE = ${HAND_SCALE};
export const SCAN_META: Record<'high' | 'medium' | 'low', ScanPartMeta[]> = ${f(meta)};
export const SCAN_DATA: Record<'high' | 'medium' | 'low', string> = {
${TIERS.map((t) => `  ${t}: \`\n${wrap(blobs[t])}\n\`,`).join('\n')}
};
`;
  return { text, stats };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { text, stats } = emit(await buildScan());
  if (args.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur !== text) { console.error('captain-scan-data.ts is out of date: run node scripts/bake-captain-scan.mjs'); process.exit(1); }
    console.log('captain-scan-data.ts is up to date');
  } else if (args.includes('--stdout')) process.stdout.write(text);
  else { fs.writeFileSync(OUT, text); console.log(stats.join('\n')); console.log(`wrote ${path.relative(ROOT, OUT)} (${(text.length / 1024).toFixed(0)} KB)`); }
}

export const internals = { openGlb, meshOf, sparrowNode, bakeTexture, simplifyColoured, compact, headFull, hatFull, handBake, buildScan, s2l, l2s, smooth, FACE, SPARROW, BONE, ENV, SCAN, NECK_CUT, ROOT, sampleTex, HAND_SCALE };
