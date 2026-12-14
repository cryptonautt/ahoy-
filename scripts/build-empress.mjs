#!/usr/bin/env node
// Builds packages/client/public/models/boss/empress.glb (and empress-low.glb) from the Sketchfab scan "Mourniel, the Blackwing Empress"
// (mourniel__the_blackwing_empress.glb at the repo root, untouched; one 2 MB colour texture, twelve ~65 k-vertex pieces, 1.16 M triangles,
// no skeleton, no animation):
//   1. the pieces are merged, welded and simplified with meshoptimizer (normals and uvs weighed in) to ~36 k triangles (~12 k for the low model);
//   2. a 55-bone skeleton is laid inside her (scripts/lib/empress-rig.mjs): root, hips, spine, chest, neck, head, crown, an arm chain per side,
//      per side a wing (root -> arm -> wrist and four feather chains of three bones hanging from them: outer and middle primaries,
//      secondaries, inner coverts) and four skirt / train chains of two bones; the wings are separated from the body by geometry (thin sheet
//      behind her back, distance to the wing bones measured with a stretched z), skin weights fall off smoothly with the distance to the
//      bone segments (four influences per vertex);
//   3. three clips are authored as glTF animations: hover (idle: breathing, drift, a gentle beat, 4.5 s), flap (the full wing beat, 2.2 s)
//      and cast (arms up, wings flared, 1.6 s);
//   4. the colour texture is shrunk to 1024 px (512 for the low model); metres, hem on y = 0, +Z forward, origin below her.
// Usage: node scripts/build-empress.mjs [--check]     (--check rebuilds in memory and compares byte for byte with the files on disk)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { BinBuilder, readGlb } from './lib/glb-tools.mjs';
import { prepareEmpress } from './lib/empress-mesh.mjs';
import { ANIMATED, CHILDREN, CLIPS, JOINTS, STRESS_POSES, clipPose, indexOf, quatOfEuler, skinPositions, skinWeights } from './lib/empress-rig.mjs';

const root = new URL('..', import.meta.url).pathname;
export const SRC = path.join(root, 'mourniel__the_blackwing_empress.glb');
export const OUT_DIR = path.join(root, 'packages/client/public/models/boss');
export const OUTPUTS = [
  { file: 'empress.glb', tris: 36000, px: 1024 },
  { file: 'empress-low.glb', tris: 12000, px: 512 },
];
/** Size of the Empress: multiplies the base 2.6 m figure the boss was first specified at. 2.3 gives a towering ~6 m body (crown to hem). */
export const EMPRESS_SCALE = 2.3;
/** Standing height of the model in metres (crown to hem). */
export const HEIGHT_M = 2.6 * EMPRESS_SCALE;
/** The scan's wings are short for a boss: the wing geometry is lengthened by these factors about the shoulder (a wingspan of about 16 m in the flared cast pose). */
export const WING_STRETCH = [3.0, 1.3, 1.5];   // x (outward), y (down the feathers: more would hang below the hem), z

function shrinkPicture(data, mime, px) {
  const ff = process.env.FFMPEG || spawnSync('python3', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  if (!ff || !fs.existsSync(ff)) throw new Error('ffmpeg not found (set FFMPEG=/path/to/ffmpeg): the picture has to be shrunk');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'empress-')), s = path.join(dir, mime === 'image/png' ? 'in.png' : 'in.jpg'), d = path.join(dir, 'out.jpg');
  fs.writeFileSync(s, data);
  const r = spawnSync(ff, ['-y', '-loglevel', 'error', '-i', s, '-vf', `scale=${px}:${px}:flags=area`, '-q:v', '4', '-map_metadata', '-1', d]);
  const out = r.status === 0 && fs.existsSync(d) ? fs.readFileSync(d) : null;
  fs.rmSync(dir, { recursive: true, force: true });
  if (!out) throw new Error('ffmpeg failed to shrink the picture');
  return out;
}

const f32 = (x) => Math.fround(x);

/** Build one GLB (as a Buffer) from the scan. */
export async function buildEmpress(src, { tris, px }) {
  const raw = await prepareEmpress(src.j, src.bin, { targetTris: tris });
  const { mesh, culled } = cullStretched(raw);
  const V = mesh.pos.length / 3;
  let minY = 1e9, maxY = -1e9; for (let i = 0; i < V; i++) { minY = Math.min(minY, mesh.pos[i * 3 + 1]); maxY = Math.max(maxY, mesh.pos[i * 3 + 1]); }
  const S = HEIGHT_M / (maxY - minY);
  // skin weights in scan units (before the metre conversion)
  const joints = new Uint8Array(V * 4), wts = new Uint8Array(V * 4);
  for (let v = 0; v < V; v++) {
    const w = skinWeights([mesh.pos[v * 3], mesh.pos[v * 3 + 1], mesh.pos[v * 3 + 2]]);
    let acc = 0;
    for (let k = 0; k < 4; k++) { const e = w[k]; joints[v * 4 + k] = e ? e.i : 0; wts[v * 4 + k] = e ? Math.round(e.w * 255) : 0; acc += wts[v * 4 + k]; }
    wts[v * 4] += 255 - acc;
  }
  // lengthen the wings about their shoulders: vertices in proportion to the weight the wing bones carry, wing joints fully
  const pivot = { L: JOINTS[indexOf('wing_root_L')].p, R: JOINTS[indexOf('wing_root_R')].p };
  const wingSide = (i) => (JOINTS[i].group === 'wing_L' ? 'L' : JOINTS[i].group === 'wing_R' ? 'R' : null);
  for (let v = 0; v < V; v++) for (const side of ['L', 'R']) {
    let w = 0; for (let k = 0; k < 4; k++) if (wingSide(joints[v * 4 + k]) === side) w += wts[v * 4 + k] / 255;
    if (w > 0) for (let c = 0; c < 3; c++) mesh.pos[v * 3 + c] += w * (WING_STRETCH[c] - 1) * (mesh.pos[v * 3 + c] - pivot[side][c]);
  }
  const jpos = JOINTS.map((jt, i) => { const sd = wingSide(i); if (!sd || jt.name.startsWith('wing_root')) return jt.p; return jt.p.map((x, c) => pivot[sd][c] + WING_STRETCH[c] * (x - pivot[sd][c])); });
  const pos = new Float32Array(V * 3);
  for (let i = 0; i < V; i++) { pos[i * 3] = f32(mesh.pos[i * 3] * S); pos[i * 3 + 1] = f32((mesh.pos[i * 3 + 1] - minY) * S); pos[i * 3 + 2] = f32(mesh.pos[i * 3 + 2] * S); }
  const jp = JOINTS.map((jt, i) => (i === 0 ? [0, 0, 0] : [jpos[i][0] * S, (jpos[i][1] - minY) * S, jpos[i][2] * S]));

  const j = { asset: { version: '2.0', generator: 'ahoy build-empress.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
  j.nodes.push({ name: 'Empress', children: [1] });
  JOINTS.forEach((jt, i) => {
    const pp = jt.parent < 0 ? [0, 0, 0] : jp[jt.parent];
    const n = { name: jt.name, translation: [0, 1, 2].map((c) => +(jp[i][c] - pp[c]).toFixed(6)) };
    if (CHILDREN[i].length) n.children = CHILDREN[i].map((k) => k + 1);
    j.nodes.push(n);
  });
  const meshNode = j.nodes.length;
  j.nodes.push({ name: 'empress', mesh: 0, skin: 0 });
  j.nodes[0].children.push(meshNode);

  const b = new BinBuilder(j, Buffer.alloc(0));
  const jpg = shrinkPicture(readImage(src), 'image/jpeg', px);
  { const pad = (4 - b.len % 4) % 4; if (pad) { b.chunks.push(Buffer.alloc(pad)); b.len += pad; } j.bufferViews.push({ buffer: 0, byteOffset: b.len, byteLength: jpg.length }); b.chunks.push(jpg); b.len += jpg.length; }
  j.images.push({ bufferView: j.bufferViews.length - 1, mimeType: 'image/jpeg' });
  j.textures.push({ sampler: 0, source: 0 });
  j.materials.push({ name: 'empress', doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.8 } });
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pos[i + c]); mx[c] = Math.max(mx[c], pos[i + c]); }
  const aPos = b.add(pos, 'VEC3', 5126, { target: 34962, min: mn, max: mx });
  const aNor = b.add(mesh.nor, 'VEC3', 5126, { target: 34962 });
  const aUv = b.add(mesh.uv, 'VEC2', 5126, { target: 34962 });
  const aJ = b.add(joints, 'VEC4', 5121, { target: 34962 });
  const aW = b.add(wts, 'VEC4', 5121, { target: 34962, normalized: true });
  const aIdx = b.add(Uint16Array.from(mesh.idx), 'SCALAR', 5123, { target: 34963 });
  j.meshes.push({ name: 'empress', primitives: [{ attributes: { POSITION: aPos, NORMAL: aNor, TEXCOORD_0: aUv, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: 0 }] });
  const ibm = new Float32Array(JOINTS.length * 16);
  JOINTS.forEach((_, i) => new THREE.Matrix4().makeTranslation(-jp[i][0], -jp[i][1], -jp[i][2]).toArray(ibm, i * 16));
  j.skins.push({ inverseBindMatrices: b.add(ibm, 'MAT4', 5126), joints: JOINTS.map((_, i) => i + 1), skeleton: 1 });

  // clips: a rotation track per animated bone, and the hips' lift
  j.animations = [];
  const q = new THREE.Quaternion();
  for (const [name, spec] of Object.entries(CLIPS)) {
    const frames = Math.round(spec.duration * spec.fps), times = new Float32Array(frames + 1);
    for (let f = 0; f <= frames; f++) times[f] = f32(f / spec.fps);
    const poses = Array.from({ length: frames + 1 }, (_, f) => clipPose(name, f / spec.fps));
    const tIn = b.add(times, 'SCALAR', 5126, { min: [0], max: [times[frames]] });
    const samplers = [], channels = [];
    for (const bone of ANIMATED) {
      const out = new Float32Array((frames + 1) * 4);
      let prev = null;
      for (let f = 0; f <= frames; f++) {
        quatOfEuler(poses[f].euler[bone] ?? [0, 0, 0], q);
        if (prev && q.x * prev[0] + q.y * prev[1] + q.z * prev[2] + q.w * prev[3] < 0) q.set(-q.x, -q.y, -q.z, -q.w);   // shortest way round
        prev = [q.x, q.y, q.z, q.w]; out.set(prev, f * 4);
      }
      samplers.push({ input: tIn, output: b.add(out, 'VEC4', 5126), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: indexOf(bone) + 1, path: 'rotation' } });
    }
    const hips = indexOf('hips'), base = j.nodes[hips + 1].translation, tr = new Float32Array((frames + 1) * 3);
    for (let f = 0; f <= frames; f++) tr.set([base[0], f32(base[1] + poses[f].lift * S), base[2]], f * 3);
    samplers.push({ input: tIn, output: b.add(tr, 'VEC3', 5126), interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: hips + 1, path: 'translation' } });
    j.animations.push({ name, samplers, channels });
  }
  const bin = b.finish();
  return { j, bin, tris: mesh.idx.length / 3, verts: V, culled };
}

/**
 * The scan overlaps feathers, cloth and body in thin layers, and the simplifier bridges some of them with a few long triangles; at rest they are
 * hidden, but when a wing lifts or an arm rises they would stretch into flat sheets. Every triangle whose edge grows by more than 2x (and 0.1 scan
 * units) in any of the stress poses of the clips is dropped, and the vertices are compacted.
 */
export function cullStretched(raw) {
  const V = raw.pos.length / 3, jt = new Uint8Array(V * 4), wt = new Uint8Array(V * 4);
  for (let v = 0; v < V; v++) {
    const w = skinWeights([raw.pos[v * 3], raw.pos[v * 3 + 1], raw.pos[v * 3 + 2]]);
    let acc = 0;
    for (let k = 0; k < 4; k++) { const e = w[k]; jt[v * 4 + k] = e ? e.i : 0; wt[v * 4 + k] = e ? Math.round(e.w * 255) : 0; acc += wt[v * 4 + k]; }
    wt[v * 4] += 255 - acc;
  }
  const T = raw.idx.length / 3, bad = new Uint8Array(T), len = (A, a, b) => Math.hypot(A[a * 3] - A[b * 3], A[a * 3 + 1] - A[b * 3 + 1], A[a * 3 + 2] - A[b * 3 + 2]);
  for (const [c, t] of STRESS_POSES) {
    const P = skinPositions(raw.pos, jt, wt, clipPose(c, t));
    for (let f = 0; f < T; f++) for (let e = 0; e < 3; e++) { const a = raw.idx[f * 3 + e], b = raw.idx[f * 3 + (e + 1) % 3], l0 = len(raw.pos, a, b), l1 = len(P, a, b); if (l1 - l0 > 0.10 && l1 / l0 > 2) bad[f] = 1; }
  }
  const map = new Int32Array(V).fill(-1), keep = [], idx = [];
  for (let f = 0; f < T; f++) {
    if (bad[f]) continue;
    for (let e = 0; e < 3; e++) { const v = raw.idx[f * 3 + e]; if (map[v] < 0) { map[v] = keep.length; keep.push(v); } idx.push(map[v]); }
  }
  const pick = (a, n) => { const o = new Float32Array(keep.length * n); keep.forEach((v, i) => { for (let c = 0; c < n; c++) o[i * n + c] = a[v * n + c]; }); return o; };
  return { mesh: { pos: pick(raw.pos, 3), nor: pick(raw.nor, 3), uv: pick(raw.uv, 2), idx: Uint32Array.from(idx) }, culled: bad.reduce((x, y) => x + y, 0) };
}

function readImage(src) {
  const bv = src.j.bufferViews[src.j.images[0].bufferView];
  return src.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
}

export function glbBytes(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const bp = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4, 0)]);
  const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bp.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.write('BIN\0', 4, 'latin1');
  return Buffer.concat([head, jh, js, bh, bp]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const check = process.argv.includes('--check');
  if (!fs.existsSync(SRC)) {
    if (check) { console.log('empress --check: the scan is not present (it is git-excluded), nothing to compare'); process.exit(0); }
    throw new Error(`missing ${SRC}`);
  }
  const src = readGlb(SRC);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let bad = 0;
  for (const o of OUTPUTS) {
    const { j, bin, tris, verts, culled } = await buildEmpress(src, o);
    const bytes = glbBytes(j, bin), file = path.join(OUT_DIR, o.file);
    if (check) {
      const same = fs.existsSync(file) && Buffer.compare(fs.readFileSync(file), bytes) === 0;
      console.log(`${o.file}: ${same ? 'up to date' : 'DIFFERENT from a fresh build'} (${bytes.length} bytes, ${tris} triangles)`);
      if (!same) bad++;
    } else { fs.writeFileSync(file, bytes); console.log(`${o.file}: ${bytes.length} bytes, ${verts} vertices, ${tris} triangles (${culled} stretched ones dropped), ${JOINTS.length} bones, clips ${Object.keys(CLIPS).join('/')}`); }
  }
  process.exit(bad ? 1 : 0);
}
