#!/usr/bin/env node
// Builds packages/client/public/models/animals/killer-croc.glb from the Sketchfab "Killer Croc - textured and rigged" character
// (killer_croc_-_textured_and_rigged.glb at the repository root, git-excluded, untouched). The source is a 3.8 m bipedal reptilian brute:
// 13 skinned pieces, 112 k triangles, 39 PNG maps in 13 materials, ONE skin of 617 joints, no animation. Here it becomes the game model for the
// waterfall-cave guards (scale 1) and the cave boss (a larger scale of the same model):
//   1. the skeleton is cut down to 51 game bones (root, hips, three spine bones, neck, head, jaw; per arm clavicle / upper / fore / hand /
//      thumb / fingers / fingertips; per leg thigh / shin / foot / toe; an eight-bone tail; two neck-chain, two belt-chain and four loincloth
//      bones; scripts/lib/killer-croc-rig.mjs). Every dropped joint collapses into its nearest kept ancestor, so each vertex keeps its source
//      weights, merged onto the kept bones (top four influences). The loincloth is re-weighted to its four swing bones by height and angle;
//   2. the bind pose is rebuilt with every bone a plain translation (identity rotation) so clips are authored in model axes; the source tail,
//      which dives 2.4 m below the feet, is bent level in the bind pose (rigid per-bone turns of the tail vertices);
//   3. metres, feet on y = 0, +Z forward, +X = its left; scaled so the highest point of the back is HEIGHT_M (2.4 m) above the soles;
//   4. every piece is simplified with meshoptimizer (borders locked so the pieces stay joined), LOD0 about 29 k triangles, LOD1 about 8 k, both
//      skinned to the same skeleton as two mesh nodes (killer_croc, killer_croc_lod1);
//   5. the 12 base-colour maps are packed into ONE 2048 px atlas (JPEG); normal / roughness / specular maps are dropped, the source's invisible
//      physics-proxy flags are ignored (its APEX cloth is the loincloth and is kept; the transparent eye lens is dropped);
//   6. the clips (idle walk run swing_overhead swing_sweep swing_backhand roar hurt death) come from scripts/lib/killer-croc-clips.mjs.
// Usage: node scripts/build-killer-croc.mjs [--check]   (--check rebuilds in memory and fails if the shipped file differs)
// Needs ffmpeg for the atlas (env FFMPEG, else python's imageio_ffmpeg).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { BinBuilder, readAccessor, readGlb, restWorlds } from './lib/glb-tools.mjs';
import { BONES, BONE_NAMES, CLOTH, TAIL_PITCH, boneIndex, bonePositions, collapseMap } from './lib/killer-croc-rig.mjs';
import { buildClips } from './lib/killer-croc-clips.mjs';

const root = new URL('..', import.meta.url).pathname;
export const SRC = process.env.KILLER_CROC_SRC || path.join(root, 'killer_croc_-_textured_and_rigged.glb');
export const OUT = path.join(root, 'packages/client/public/models/animals/killer-croc.glb');
export const HEIGHT_M = 2.4;
export const LOD0_TARGET = { 0: 5000, 1: 4600, 2: 420, 4: 4300, 5: 2100, 6: 2700, 7: 800, 8: 3000, 9: 650, 10: 1700, 11: 1500, 12: 2000 };
export const LOD1_RATIO = 0.28;
const SRC_TO_M = 0.01;

// ───────── ffmpeg ─────────
function ffmpegPath() {
  const cands = [process.env.FFMPEG, '/home/codespace/.local/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-v9.0.2'];
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  const r = spawnSync('python3', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' });
  const p = r.stdout?.trim(); if (p && fs.existsSync(p)) return p;
  const w = spawnSync('which', ['ffmpeg'], { encoding: 'utf8' }).stdout.trim(); if (w) return w;
  return null;
}
export const hasFfmpeg = () => !!ffmpegPath();

// ───────── atlas ─────────
// [source material, x, y, size, kind]; 2048 x 2048. The cloth material is used by two pieces (7 = the right forearm's strap, 12 = the loincloth).
const TILES = {
  head: { mat: 0, x: 0, y: 0, size: 1024 }, back: { mat: 1, x: 1024, y: 0, size: 512 }, arms: { mat: 4, x: 1536, y: 0, size: 512 },
  belly: { mat: 5, x: 1024, y: 512, size: 512 }, legs: { mat: 6, x: 1536, y: 512, size: 512 },
  tail1: { mat: 10, x: 0, y: 1024, size: 512 }, tail2: { mat: 11, x: 512, y: 1024, size: 512 }, metal: { mat: 8, x: 1024, y: 1024, size: 512 },
  cloth: { mat: 7, x: 1536, y: 1024, size: 512 }, eyes: { mat: 2, x: 0, y: 1536, size: 512, gain: 1.5 }, rope: { mat: 9, x: 512, y: 1536, size: 64, solid: true },
};
const PIECE_TILE = { 0: 'head', 1: 'back', 2: 'eyes', 4: 'arms', 5: 'belly', 6: 'legs', 7: 'cloth', 8: 'metal', 9: 'rope', 10: 'tail1', 11: 'tail2', 12: 'cloth' };
const ATLAS = 2048, PAD = 6;

function imageBytes(src, mat) {
  const t = src.j.materials[mat].pbrMetallicRoughness.baseColorTexture.index, im = src.j.images[src.j.textures[t].source], bv = src.j.bufferViews[im.bufferView];
  return src.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
}
function ffmpegRun(args, input) {
  const r = spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', ...args], { input, maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + String(r.stderr));
  return r.stdout;
}
function buildAtlas(src) {
  const px = Buffer.alloc(ATLAS * ATLAS * 3, 0x30);
  for (const [name, t] of Object.entries(TILES)) {
    const data = imageBytes(src, t.mat);
    if (t.solid) {
      const c = ffmpegRun(['-i', 'pipe:0', '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], data);
      for (let y = 0; y < t.size; y++) for (let x = 0; x < t.size; x++) { const o = ((t.y + y) * ATLAS + t.x + x) * 3; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; }
      continue;
    }
    const inner = t.size - 2 * PAD;
    const raw = ffmpegRun(['-i', 'pipe:0', '-vf', `scale=${inner}:${inner}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], data);
    const g = t.gain ?? 1;
    for (let y = 0; y < t.size; y++) for (let x = 0; x < t.size; x++) {   // the border is the picture's edge pixels repeated (mip-map bleeding stays inside the tile)
      const sx = Math.min(inner - 1, Math.max(0, x - PAD)), sy = Math.min(inner - 1, Math.max(0, y - PAD)), o = ((t.y + y) * ATLAS + t.x + x) * 3, s = (sy * inner + sx) * 3;
      for (let c = 0; c < 3; c++) px[o + c] = Math.min(255, Math.round(raw[s + c] * g));
    }
  }
  const jpg = ffmpegRun(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${ATLAS}x${ATLAS}`, '-i', 'pipe:0', '-q:v', '4', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', 'pipe:1'], px);
  return jpg;
}
/** Source uv of a piece -> atlas uv. */
function atlasUv(piece, u, v) {
  const t = TILES[PIECE_TILE[piece]];
  if (t.solid) return [(t.x + t.size / 2) / ATLAS, (t.y + t.size / 2) / ATLAS];
  const inner = t.size - 2 * PAD, cu = Math.min(1, Math.max(0, u)), cv = Math.min(1, Math.max(0, v));
  return [(t.x + PAD + cu * inner) / ATLAS, (t.y + PAD + cv * inner) / ATLAS];
}

// ───────── geometry ─────────
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Everything read from the source that does not depend on the build options. */
export function readSource(src) {
  const sk = src.j.skins[0], names = sk.joints.map(n => src.j.nodes[n].name);
  const parentNode = new Map(); src.j.nodes.forEach((n, i) => (n.children ?? []).forEach(c => parentNode.set(c, i)));
  const jIdx = new Map(sk.joints.map((n, k) => [n, k]));
  const parent = sk.joints.map(n => jIdx.get(parentNode.get(n)) ?? -1);
  const W = restWorlds(src.j.nodes);
  const worldPos = sk.joints.map(n => new THREE.Vector3().setFromMatrixPosition(W[n]).toArray());
  return { sk, names, parent, worldPos, map: collapseMap(names, parent) };
}

function pieceVertices(src, rs, mi) {
  const p = src.j.meshes[mi].primitives[0];
  const pos = readAccessor(src.j, src.bin, p.attributes.POSITION).data, nor = readAccessor(src.j, src.bin, p.attributes.NORMAL).data, uv = readAccessor(src.j, src.bin, p.attributes.TEXCOORD_0).data;
  const J = readAccessor(src.j, src.bin, p.attributes.JOINTS_0).data, Wt = readAccessor(src.j, src.bin, p.attributes.WEIGHTS_0).data, idx = readAccessor(src.j, src.bin, p.indices).data;
  const n = pos.length / 3, P = new Float64Array(n * 3), N = new Float64Array(n * 3), inf = [];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) { P[i * 3 + c] = pos[i * 3 + c] * SRC_TO_M; N[i * 3 + c] = nor[i * 3 + c]; }
    const acc = new Map();
    for (let c = 0; c < 4; c++) { const w = Wt[i * 4 + c]; if (w <= 0) continue; const b = rs.map[J[i * 4 + c]]; if (b < 0) throw new Error(`piece ${mi}: joint ${rs.names[J[i * 4 + c]]} has no kept ancestor`); acc.set(b, (acc.get(b) ?? 0) + w); }
    inf.push([...acc.entries()]);
  }
  return { P, N, uv, idx, inf, n };
}

/** The bind-pose tail fix: returns the new bone positions and applies a rigid turn per tail bone to the vertices weighted to it. */
function bendTail(bpos, pieces) {
  const ti = [1, 2, 3, 4, 5, 6, 7, 8].map(i => boneIndex('tail' + i));
  const origDir = [], len = [];
  for (let k = 0; k < 7; k++) { const a = new THREE.Vector3(...bpos[ti[k]]), b = new THREE.Vector3(...bpos[ti[k + 1]]); len.push(a.distanceTo(b)); origDir.push(b.sub(a).normalize()); }
  const newDir = TAIL_PITCH.map(d => new THREE.Vector3(0, -Math.sin(d * Math.PI / 180), -Math.cos(d * Math.PI / 180)));
  const R = []; for (let k = 0; k < 8; k++) { const kk = Math.min(k, 6); R.push(new THREE.Quaternion().setFromUnitVectors(origDir[kk], newDir[kk])); }
  const newPos = [new THREE.Vector3(...bpos[ti[0]])];
  for (let k = 0; k < 7; k++) newPos.push(newPos[k].clone().addScaledVector(newDir[k], len[k]));
  const role = new Map(ti.map((b, k) => [b, k]));
  const v = new THREE.Vector3(), o = new THREE.Vector3(), acc = new THREE.Vector3(), nacc = new THREE.Vector3();
  for (const pc of Object.values(pieces)) for (let i = 0; i < pc.n; i++) {
    let tw = 0; for (const [b, w] of pc.inf[i]) if (role.has(b)) tw += w;
    if (tw <= 0) continue;
    const sum = pc.inf[i].reduce((a, [, w]) => a + w, 0);
    v.set(pc.P[i * 3], pc.P[i * 3 + 1], pc.P[i * 3 + 2]); acc.set(0, 0, 0); nacc.set(0, 0, 0);
    const n = new THREE.Vector3(pc.N[i * 3], pc.N[i * 3 + 1], pc.N[i * 3 + 2]);
    for (const [b, w] of pc.inf[i]) {
      const k = role.get(b), ww = w / sum;
      if (k === undefined) { acc.addScaledVector(v, ww); nacc.addScaledVector(n, ww); continue; }
      o.copy(v).sub(new THREE.Vector3(...bpos[b])).applyQuaternion(R[k]).add(newPos[k]); acc.addScaledVector(o, ww);
      nacc.addScaledVector(n.clone().applyQuaternion(R[k]), ww);
    }
    nacc.normalize();
    pc.P.set([acc.x, acc.y, acc.z], i * 3); pc.N.set([nacc.x, nacc.y, nacc.z], i * 3);
  }
  const out = bpos.map(p => p.slice()); ti.forEach((b, k) => { out[b] = newPos[k].toArray(); });
  return out;
}

/** Loincloth weights: the collapsed source weights (top two) share the vertex with two of the four swing bones, more towards the hem. */
function clothWeights(inf, p, bpos, hemFinal) {
  const pivot = bpos[boneIndex('cloth_F')][1];
  const t = Math.min(1, Math.max(0, (pivot - p[1]) / (pivot - hemFinal)));
  const share = CLOTH.share * smooth(0.05, 0.85, t);
  if (share <= 0) return inf;
  const base = inf.slice().sort((a, b) => b[1] - a[1]).slice(0, 2), bs = base.reduce((a, [, w]) => a + w, 0) || 1;
  const ang = Math.atan2(p[0] - CLOTH.centre[0], p[2] - bpos[boneIndex('hips')][2]);   // 0 = front (+Z), +90 deg = +X
  const f = ((ang / (Math.PI / 2)) % 4 + 4) % 4, s0 = Math.floor(f) % 4, s1 = (s0 + 1) % 4, w1 = f - Math.floor(f);
  const out = base.map(([b, w]) => [b, w / bs * (1 - share)]);
  out.push([boneIndex('cloth_' + CLOTH.sectors[s0]), share * (1 - w1)], [boneIndex('cloth_' + CLOTH.sectors[s1]), share * w1]);
  return out;
}

function top4(inf) {
  const a = inf.filter(([, w]) => w > 1e-5).sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 4);
  const s = a.reduce((t, [, w]) => t + w, 0) || 1;
  const q = a.map(([b, w]) => [b, Math.round(w / s * 255)]);
  q[0][1] += 255 - q.reduce((t, [, w]) => t + w, 0);
  while (q.length < 4) q.push([0, 0]);
  return q;
}

/** Simplify a piece (indices over its own vertices) to about `target` triangles, borders locked; returns the surviving index list. */
function simplifyPiece(P, N, UV, idx, target) {
  const n = P.length / 3, pos = Float32Array.from(P), attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) attr.set([N[i * 3], N[i * 3 + 1], N[i * 3 + 2], UV[i * 2] * 1.0, UV[i * 2 + 1] * 1.0], i * 5);
  const tri = idx.length / 3;
  if (tri <= target) return Uint32Array.from(idx);
  let [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(idx), pos, 3, attr, 5, [1, 1, 1, 0.5, 0.5], null, target * 3, 0.5, ['LockBorder']);
  if (out.length / 3 > target * 1.3) [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(idx), pos, 3, attr, 5, [1, 1, 1, 0.5, 0.5], null, target * 3, 1.0, []);
  return out;
}

/** Build one LOD: pieces simplified to `scale * target`, welded into two primitives (solid / two-sided). */
function buildLod(pieces, scale, hasTarget) {
  const prims = { solid: { P: [], N: [], U: [], J: [], W: [], I: [] }, cloth: { P: [], N: [], U: [], J: [], W: [], I: [] } };
  const TWO_SIDED = new Set([7, 8, 9, 12]);
  for (const [mi, pc] of Object.entries(pieces)) {
    const idx = simplifyPiece(pc.P, pc.N, pc.UVa, pc.idx, Math.round(hasTarget[mi] * scale));
    const dst = prims[TWO_SIDED.has(Number(mi)) ? 'cloth' : 'solid'], remap = new Map(), base = dst.P.length / 3;
    for (let k = 0; k < idx.length; k++) {
      const v = idx[k]; let o = remap.get(v);
      if (o === undefined) {
        o = remap.size; remap.set(v, o);
        dst.P.push(pc.P[v * 3], pc.P[v * 3 + 1], pc.P[v * 3 + 2]); dst.N.push(pc.N[v * 3], pc.N[v * 3 + 1], pc.N[v * 3 + 2]); dst.U.push(pc.UVa[v * 2], pc.UVa[v * 2 + 1]);
        const q = top4(pc.infFinal[v]); for (const [b, w] of q) { dst.J.push(b); dst.W.push(w); }
      }
      dst.I.push(base + o);
    }
  }
  return prims;
}

/** Deterministic build of the whole GLB; returns { glb: Buffer, stats }. */
export async function buildKillerCroc(src = readGlb(SRC)) {
  await MeshoptSimplifier.ready;
  const rs = readSource(src);
  const bpos0 = bonePositions(rs.names, rs.worldPos);
  const pieces = {};
  for (const mi of Object.keys(LOD0_TARGET).map(Number)) pieces[mi] = pieceVertices(src, rs, mi);
  const bposT = bendTail(bpos0, pieces);
  // ground the feet (soles of the legs piece) and scale
  let minY = 1e9, maxY = -1e9;
  for (let i = 0; i < pieces[6].n; i++) minY = Math.min(minY, pieces[6].P[i * 3 + 1]);
  for (const pc of Object.values(pieces)) for (let i = 0; i < pc.n; i++) maxY = Math.max(maxY, pc.P[i * 3 + 1]);
  const K = HEIGHT_M / (maxY - minY);
  const zS = -bposT[boneIndex('hips')][2];      // origin = the hips' ground point (the body's middle; the head is ahead of it, the tail behind)
  const bpos = bposT.map(p => [p[0] * K, (p[1] - minY) * K, (p[2] + zS) * K]);
  bpos[0][1] = 0;
  for (const [mi, pc] of Object.entries(pieces)) {
    for (let i = 0; i < pc.n; i++) { pc.P[i * 3] *= K; pc.P[i * 3 + 1] = (pc.P[i * 3 + 1] - minY) * K; pc.P[i * 3 + 2] = (pc.P[i * 3 + 2] + zS) * K; }
    pc.UVa = new Float32Array(pc.n * 2);
    for (let i = 0; i < pc.n; i++) { const [u, v] = atlasUv(Number(mi), pc.uv[i * 2], pc.uv[i * 2 + 1]); pc.UVa[i * 2] = u; pc.UVa[i * 2 + 1] = v; }
    pc.infFinal = pc.inf.map((inf, i) => (Number(mi) === 12 ? clothWeights(inf, [pc.P[i * 3], pc.P[i * 3 + 1], pc.P[i * 3 + 2]], bpos, (CLOTH.hemY - minY) * K) : inf));
  }
  const lods = [buildLod(pieces, 1, LOD0_TARGET), buildLod(pieces, LOD1_RATIO, LOD0_TARGET)];
  const atlas = buildAtlas(src);

  // ───────── glTF ─────────
  const NB = BONES.length;
  const j = {
    asset: { version: '2.0', generator: 'ahoy build-killer-croc.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], animations: [],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }],
  };
  j.nodes.push({ name: 'KillerCroc', children: [] });
  const kids = BONES.map((_, i) => BONES.flatMap((b, k) => (b.parent === BONES[i].name ? [k] : [])));
  BONES.forEach((b, i) => {
    const pp = b.parent ? bpos[boneIndex(b.parent)] : [0, 0, 0];
    j.nodes.push({ name: b.name, translation: bpos[i].map((x, c) => +(x - pp[c]).toFixed(6)), children: kids[i].map(c => c + 1) });
  });
  j.nodes[0].children.push(1);
  for (const n of j.nodes) if (n.children && !n.children.length) delete n.children;
  const bin = new BinBuilder(j, Buffer.alloc(0));
  { const pad = (4 - bin.len % 4) % 4; if (pad) { bin.chunks.push(Buffer.alloc(pad)); bin.len += pad; } j.bufferViews.push({ buffer: 0, byteOffset: bin.len, byteLength: atlas.length }); bin.chunks.push(atlas); bin.len += atlas.length; }
  j.images.push({ bufferView: 0, mimeType: 'image/jpeg' }); j.textures.push({ sampler: 0, source: 0 });
  const mat = (name, doubleSided) => ({ name, doubleSided, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.78 } });
  j.materials.push(mat('killer_croc', false), mat('killer_croc_cloth', true));
  const ibm = new Float32Array(NB * 16);
  for (let k = 0; k < NB; k++) new THREE.Matrix4().makeTranslation(-bpos[k][0], -bpos[k][1], -bpos[k][2]).toArray(ibm, k * 16);
  j.skins.push({ inverseBindMatrices: bin.add(ibm, 'MAT4', 5126), joints: Array.from({ length: NB }, (_, k) => k + 1), skeleton: 1, name: 'killer_croc_skin' });
  const stats = { lod: [] };
  lods.forEach((lod, li) => {
    const prims = [];
    for (const [k, mi] of [['solid', 0], ['cloth', 1]]) {
      const d = lod[k]; if (!d.I.length) continue;
      const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
      for (let i = 0; i < d.P.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], d.P[i + c]); mx[c] = Math.max(mx[c], d.P[i + c]); }
      const nv = d.P.length / 3;
      prims.push({
        attributes: {
          POSITION: bin.add(Float32Array.from(d.P), 'VEC3', 5126, { target: 34962, min: mn, max: mx }), NORMAL: bin.add(Float32Array.from(d.N), 'VEC3', 5126, { target: 34962 }),
          TEXCOORD_0: bin.add(Float32Array.from(d.U), 'VEC2', 5126, { target: 34962 }), JOINTS_0: bin.add(Uint8Array.from(d.J), 'VEC4', 5121, { target: 34962 }),
          WEIGHTS_0: bin.add(Uint8Array.from(d.W), 'VEC4', 5121, { target: 34962, normalized: true }),
        },
        indices: bin.add(nv < 65536 ? Uint16Array.from(d.I) : Uint32Array.from(d.I), 'SCALAR', nv < 65536 ? 5123 : 5125, { target: 34963 }), material: mi,
      });
      (stats.lod[li] ??= { tris: 0, verts: 0 }); stats.lod[li].tris += d.I.length / 3; stats.lod[li].verts += nv;
    }
    const name = li === 0 ? 'killer_croc' : 'killer_croc_lod1';
    j.meshes.push({ name, primitives: prims });
    j.nodes.push({ name, mesh: li, skin: 0 }); j.nodes[0].children.push(j.nodes.length - 1);
  });

  // ───────── clips ─────────
  const clips = buildClips(j);
  stats.clips = clips.map(c => ({ name: c.name, duration: c.duration, loop: c.loop, markers: c.markers ?? {} }));
  for (const c of clips) {
    const samplers = [], channels = [];
    for (const t of c.tracks) {
      const input = bin.add(new Float32Array(t.times), 'SCALAR', 5126, { min: [t.times[0]], max: [t.times[t.times.length - 1]] });
      const output = bin.add(new Float32Array(t.values), t.path === 'rotation' ? 'VEC4' : 'VEC3', 5126);
      samplers.push({ input, output, interpolation: 'LINEAR' }); channels.push({ sampler: samplers.length - 1, target: { node: t.node, path: t.path } });
    }
    const anim = { name: c.name, samplers, channels };
    if (c.extras) anim.extras = c.extras;
    j.animations.push(anim);
  }
  // a small manifest on the scene root so the client reads the timing from the file (also exported as KILLER_CROC_CLIPS in killer-croc.ts)
  j.nodes[0].extras = { scale: K, heightM: HEIGHT_M, bones: NB, clips: Object.fromEntries(clips.map(c => [c.name, { duration: +c.duration.toFixed(4), loop: !!c.loop, ...(c.markers ?? {}) }])) };
  const binOut = bin.finish();
  const glb = packGlb(j, binOut);
  stats.size = glb.length; stats.bones = NB; stats.scale = K; stats.bpos = bpos; stats.atlas = atlas.length;
  return { glb, stats, json: j, bin: binOut };
}

function packGlb(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const bp = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4, 0)]);
  const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bp.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.write('BIN\0', 4, 'latin1');
  return Buffer.concat([head, jh, js, bh, bp]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(SRC)) { console.error('source not found: ' + SRC); process.exit(2); }
  if (!hasFfmpeg()) { console.error('ffmpeg not found (set FFMPEG=/path/to/ffmpeg)'); process.exit(2); }
  const { glb, stats } = await buildKillerCroc();
  const lines = [`killer-croc.glb ${glb.length} bytes (atlas ${stats.atlas}), ${stats.bones} bones, scale ${stats.scale.toFixed(5)}`, ...stats.lod.map((l, i) => `  LOD${i}: ${l.tris} triangles, ${l.verts} vertices`), ...stats.clips.map(c => `  clip ${c.name}: ${c.duration.toFixed(3)} s ${JSON.stringify(c.markers)}`)];
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT) : null;
    if (!cur || !cur.equals(glb)) { console.error('killer-croc.glb is out of date: run node scripts/build-killer-croc.mjs'); process.exit(1); }
    console.log('killer-croc.glb is up to date');
  } else { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, glb); console.log(lines.join('\n')); }
}
