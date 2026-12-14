#!/usr/bin/env node
// Builds packages/client/public/models/boss/werewolf.glb (and werewolf-low.glb) from the Sketchfab model wolf_guy.glb (repo root, untouched and git-excluded:
// a stylised armoured werewolf, two skinned meshes of 9.1 k vertices / 14.7 k triangles on a 3ds Max Biped skeleton of 86 joints, two tiny unskinned earring
// meshes, a pedestal plate, four materials on a shared 2048 px colour atlas, one 2 s idle animation):
//   1. the pedestal and the earrings are dropped, the two skinned meshes merged into one; the model is scaled to metres (WEREWOLF_HEIGHT_M = 6.5 from the
//      soles to the tops of the ears), the feet midpoint put on the origin, +Z forward; the low model is simplified with meshoptimizer to ~5 k triangles;
//   2. the Biped skeleton is kept (names cleaned, the thighs hung on the hips, a Mouth joint added at the snout tip) with identity bind rotations, and the
//      source's own skin weights (at most four influences) are used as they are (scripts/lib/werewolf-rig.mjs);
//   3. ten clips are authored as keyframed poses with two-bone IK for the legs and arms (scripts/lib/werewolf-authored.mjs): idle, walk, claw, maul, whirl, howl,
//      leap, rake, hurt, death. Rotation tracks are keyframe-reduced; the few welded bridges that would stretch in a clip are dropped (werewolf-mesh.mjs);
//   4. the textures are shrunk with ffmpeg (2048 px colour, 1024 px normal map, 512 px eyes for the full model; 512 px colour only for the low one);
//   5. the clip timings and a few sizes are written to packages/client/src/world/werewolf-boss-data.ts.
// Usage: node scripts/build-werewolf.mjs [--check]     (--check rebuilds in memory and compares byte for byte with the files on disk)
// WEREWOLF_NOTEX=1 skips the textures (debug builds, not byte-compared).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { BinBuilder, readGlb } from './lib/glb-tools.mjs';
import { BONES, FPS, WEREWOLF_HEIGHT_M, readWerewolf } from './lib/werewolf-rig.mjs';
import { ROT_TOL, POS_TOL, reduceKeys } from './lib/werewolf-finish.mjs';
import { CLIP_ORDER, LOOPS, buildClips } from './lib/werewolf-clips.mjs';
import { compact, cullStretched, simplifyMesh } from './lib/werewolf-mesh.mjs';

export { WEREWOLF_HEIGHT_M };
const root = new URL('..', import.meta.url).pathname;
export const SRC = path.join(root, 'wolf_guy.glb');
export const OUT_DIR = path.join(root, 'packages/client/public/models/boss');
export const DATA_FILE = path.join(root, 'packages/client/src/world/werewolf-boss-data.ts');
export const OUTPUTS = [
  { file: 'werewolf.glb', tris: 0, px: 2048, normalPx: 1024, emissivePx: 512 },
  { file: 'werewolf-low.glb', tris: 5000, px: 512, normalPx: 0, emissivePx: 0 },
];
const NOTEX = !!process.env.WEREWOLF_NOTEX;

function ffmpegPath() {
  const ff = process.env.FFMPEG || spawnSync('python3', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  if (!ff || !fs.existsSync(ff)) throw new Error('ffmpeg not found (set FFMPEG=/path/to/ffmpeg): the pictures have to be shrunk');
  return ff;
}
const cache = new Map();
const memo = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };
/** PNG bytes -> raw RGB at px x px (area filter). */
function decodeRgb(data, px) {
  return memo(`rgb:${data.length}:${px}`, () => {
    const r = spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', 'pipe:0', '-vf', `scale=${px}:${px}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: data, maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error('ffmpeg failed to decode a picture');
    return r.stdout;
  });
}
function encodeJpeg(rgb, px, q) {
  const r = spawnSync(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${px}x${px}`, '-i', 'pipe:0', '-q:v', String(q), '-map_metadata', '-1', '-f', 'mjpeg', 'pipe:1'], { input: rgb, maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('ffmpeg failed to encode a picture');
  return r.stdout;
}
const img = (src, i) => { const bv = src.j.bufferViews[src.j.images[i].bufferView]; return src.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength); };
/** The normal map for the merged mesh: the second mesh's own map (image 5) inside its uv islands, the body's (image 3) everywhere else. */
function mergedNormals(src, rig, px) {
  return memo(`normal:${px}`, () => {
    const a = decodeRgb(img(src, 3), px), b = decodeRgb(img(src, 5), px), mask = new Uint8Array(px * px), { uv, idx, part } = rig.mesh;
    for (let t = 0; t < idx.length; t += 3) {
      if (part[idx[t]] !== 1) continue;
      const P = [0, 1, 2].map((e) => [uv[idx[t + e] * 2] * px, uv[idx[t + e] * 2 + 1] * px]);
      const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0])) - 3), x1 = Math.min(px - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])) + 3);
      const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1])) - 3), y1 = Math.min(px - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])) + 3);
      const den = (P[1][1] - P[2][1]) * (P[0][0] - P[2][0]) + (P[2][0] - P[1][0]) * (P[0][1] - P[2][1]); if (Math.abs(den) < 1e-9) continue;
      const m = 3.5 / Math.sqrt(Math.abs(den)) ;           // a few pixels of margin in barycentric terms (roughly)
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const l1 = ((P[1][1] - P[2][1]) * (x - P[2][0]) + (P[2][0] - P[1][0]) * (y - P[2][1])) / den, l2 = ((P[2][1] - P[0][1]) * (x - P[2][0]) + (P[0][0] - P[2][0]) * (y - P[2][1])) / den, l3 = 1 - l1 - l2;
        if (Math.min(l1, l2, l3) >= -m) mask[y * px + x] = 1;
      }
    }
    const out = Buffer.from(a);
    for (let i = 0; i < px * px; i++) if (mask[i]) { out[i * 3] = b[i * 3]; out[i * 3 + 1] = b[i * 3 + 1]; out[i * 3 + 2] = b[i * 3 + 2]; }
    return out;
  });
}
const shrinkColour = (src, px, q) => memo(`col:${px}:${q}`, () => encodeJpeg(decodeRgb(img(src, 0), px), px, q));
const shrinkEmissive = (src, px) => memo(`em:${px}`, () => encodeJpeg(decodeRgb(img(src, 2), px), px, 2));

const f32 = Math.fround, r6 = (x) => +x.toFixed(6);

/** Everything that does not depend on the output variant: the rig and the clips. */
export function prepareRig(src) {
  const rig = readWerewolf(src);
  const clips = buildClips(rig);
  return { rig, clips };
}

/** Build one GLB (as { j, bin }) from the source. */
export async function buildWerewolf(src, prep, { tris, px, normalPx, emissivePx }) {
  const { rig, clips } = prep;
  let M = { pos: rig.mesh.pos, nor: rig.mesh.nor, uv: rig.mesh.uv, jnt: rig.mesh.jnt, wts: rig.mesh.wts, idx: rig.mesh.idx, part: rig.mesh.part };
  const pick = (a, n, Ctor, keep) => { const o = new Ctor(keep.length * n); keep.forEach((v, i) => { for (let c = 0; c < n; c++) o[i * n + c] = a[v * n + c]; }); return o; };
  const take = (keep, idx) => ({ pos: pick(M.pos, 3, Float32Array, keep), nor: pick(M.nor, 3, Float32Array, keep), uv: pick(M.uv, 2, Float32Array, keep), jnt: pick(M.jnt, 4, Uint8Array, keep), wts: pick(M.wts, 4, Uint8Array, keep), part: pick(M.part, 1, Uint8Array, keep), idx });
  if (tris) { const s = await simplifyMesh(M, tris); M = take(s.keep, s.idx); }
  const cull = cullStretched(rig, M, clips);
  const cc = compact(cull.idx, M.pos.length / 3); M = take(cc.keep, cc.idx);
  const V = M.pos.length / 3, J = rig.joints;
  const j = { asset: { version: '2.0', generator: 'ahoy build-werewolf.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
  j.nodes.push({ name: 'Werewolf', children: [1] });
  J.forEach((jt, i) => {
    const n = { name: jt.name, translation: (jt.parent < 0 ? jt.p : jt.p.clone().sub(J[jt.parent].p)).toArray().map(r6) };
    const ch = rig.children[i]; if (ch.length) n.children = ch.map((k) => k + 1);
    j.nodes.push(n);
  });
  const meshNode = j.nodes.length;
  j.nodes.push({ name: 'werewolf', mesh: 0, skin: 0 });
  j.nodes[0].children.push(meshNode);

  const b = new BinBuilder(j, Buffer.alloc(0));
  const addImage = (data, mimeType) => {
    const pad = (4 - b.len % 4) % 4; if (pad) { b.chunks.push(Buffer.alloc(pad)); b.len += pad; }
    j.bufferViews.push({ buffer: 0, byteOffset: b.len, byteLength: data.length }); b.chunks.push(data); b.len += data.length;
    j.images.push({ bufferView: j.bufferViews.length - 1, mimeType });
    j.textures.push({ sampler: 0, source: j.images.length - 1 });
    return j.textures.length - 1;
  };
  const mat = { name: 'werewolf', doubleSided: true, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.85 } };
  if (!NOTEX) {
    mat.pbrMetallicRoughness.baseColorTexture = { index: addImage(shrinkColour(src, px, 3), 'image/jpeg') };
    if (normalPx) mat.normalTexture = { index: addImage(encodeJpeg(mergedNormals(src, rig, normalPx), normalPx, 3), 'image/jpeg') };
    if (emissivePx) { mat.emissiveTexture = { index: addImage(shrinkEmissive(src, emissivePx), 'image/jpeg') }; mat.emissiveFactor = [1, 1, 1]; }
  }
  j.materials.push(mat);

  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < M.pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], M.pos[i + c]); mx[c] = Math.max(mx[c], M.pos[i + c]); }
  const aPos = b.add(M.pos, 'VEC3', 5126, { target: 34962, min: mn, max: mx });
  const aNor = b.add(M.nor, 'VEC3', 5126, { target: 34962 });
  const aUv = b.add(M.uv, 'VEC2', 5126, { target: 34962 });
  const aJ = b.add(M.jnt, 'VEC4', 5121, { target: 34962 });
  const aW = b.add(M.wts, 'VEC4', 5121, { target: 34962, normalized: true });
  const aIdx = b.add(Uint16Array.from(M.idx), 'SCALAR', 5123, { target: 34963 });
  j.meshes.push({ name: 'werewolf', primitives: [{ attributes: { POSITION: aPos, NORMAL: aNor, TEXCOORD_0: aUv, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: 0 }] });
  const ibm = new Float32Array(J.length * 16);
  J.forEach((jt, i) => new THREE.Matrix4().makeTranslation(-jt.p.x, -jt.p.y, -jt.p.z).toArray(ibm, i * 16));
  j.skins.push({ inverseBindMatrices: b.add(ibm, 'MAT4', 5126), joints: J.map((_, i) => i + 1), skeleton: 1 });

  // clips: keyframe-reduced rotation tracks (constant identity tracks are left out) and the hips' translation, packed into one buffer view
  j.animations = [];
  const animChunks = []; let animLen = 0;
  const bvIndex = j.bufferViews.length; j.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: 0 });
  const addAcc = (typed, type, extra = {}) => {
    const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    j.accessors.push({ bufferView: bvIndex, byteOffset: animLen, componentType: 5126, count: typed.length / (type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4), type, ...extra });
    animChunks.push(buf); animLen += buf.length; return j.accessors.length - 1;
  };
  const timeCache = new Map();
  for (const name of CLIP_ORDER.filter((n) => clips[n])) {
    const c = clips[name], samplers = [], channels = [];
    const addTrack = (data, dim, node, path, keys) => {
      const tk = keys.join(','); let tIn = timeCache.get(`${name}:${tk}`);
      if (tIn === undefined) { const times = Float32Array.from(keys, (f) => f32(f / FPS)); tIn = addAcc(times, 'SCALAR', { min: [times[0]], max: [times[times.length - 1]] }); timeCache.set(`${name}:${tk}`, tIn); }
      const out = new Float32Array(keys.length * dim); keys.forEach((f, k) => out.set(data.subarray(f * dim, f * dim + dim), k * dim));
      samplers.push({ input: tIn, output: addAcc(out, dim === 4 ? 'VEC4' : 'VEC3'), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node, path } });
    };
    for (let i = 0; i < J.length; i++) {
      const data = c.tracks.get(i); if (!data) continue;
      let constant = true; for (let f = 1; f < c.n && constant; f++) for (let k = 0; k < 4; k++) if (Math.abs(data[f * 4 + k] - data[k]) > 1e-5) { constant = false; break; }
      if (constant && Math.abs(data[3]) > 0.99999 && Math.abs(data[0]) + Math.abs(data[1]) + Math.abs(data[2]) < 1e-4) continue;
      addTrack(data, 4, i + 1, 'rotation', constant ? [0, c.n - 1] : reduceKeys(data, c.n, 4, ROT_TOL));
    }
    addTrack(c.hips, 3, 1, 'translation', reduceKeys(c.hips, c.n, 3, POS_TOL));
    j.animations.push({ name, samplers, channels });
  }
  const pad0 = (4 - b.len % 4) % 4; if (pad0) { b.chunks.push(Buffer.alloc(pad0)); b.len += pad0; }
  j.bufferViews[bvIndex] = { buffer: 0, byteOffset: b.len, byteLength: animLen };
  for (const ch of animChunks) { b.chunks.push(ch); b.len += ch.length; }
  const bin = b.finish();
  return { j, bin, tris: M.idx.length / 3, verts: V, dropped: cull.dropped };
}

/** Footprint radius of the body in metres (95th percentile of the horizontal distance of the vertices) measured on the model. */
export function measure(prep) {
  const m = prep.rig.mesh, r = []; for (let v = 0; v < m.V; v++) r.push(Math.hypot(m.pos[v * 3], m.pos[v * 3 + 2]));
  r.sort((a, c) => a - c);
  return { bodyRadius: Math.round(r[Math.floor(r.length * 0.95)] * 10) / 10 };
}

/** The generated TypeScript data file. */
export function dataFile(prep, m) {
  const num = (x) => (Number.isInteger(x) ? String(x) : String(+x.toFixed(3)));
  const lines = CLIP_ORDER.map((n) => {
    const c = prep.clips[n], parts = [`duration: ${num(+(c.n > 1 ? (c.n - 1) / FPS : 0).toFixed(3))}`, `loop: ${LOOPS[n]}`];
    for (const k of ['impact', 'release', 'takeoff', 'peak', 'stride']) if (c.info?.[k] !== undefined) parts.push(`${k}: ${num(c.info[k])}`);
    return `  ${n}: { ${parts.join(', ')} },`;
  });
  const bones = Object.entries(BONES).map(([k, v]) => `${k}: '${v}'`).join(', ');
  return `// GENERATED by scripts/build-werewolf.mjs from the wolf_guy model. Do not edit by hand:
// \`node scripts/build-werewolf.mjs\` rewrites it (and \`--check\` compares it) together with the two GLBs in public/models/boss/.
// Clip timings are in seconds from the start of each clip (all clips are authored at 30 fps).

/** Height of the boss model in metres, soles to the tops of the ears (the spikes on his back rise about 0.75 m higher). */
export const WEREWOLF_HEIGHT_M = ${WEREWOLF_HEIGHT_M};
export const WEREWOLF_URLS = { low: '/models/boss/werewolf-low.glb', medium: '/models/boss/werewolf.glb', high: '/models/boss/werewolf.glb' } as const;
export interface WerewolfClipInfo { duration: number; loop: boolean; impact?: number; release?: number; takeoff?: number; peak?: number; stride?: number }
/** impact: the claws / fists / body strike; release: the rake's claws are at the front; takeoff: the leap leaves the ground (its impact is the landing); peak: the howl's apex; stride: the walk's planted-foot speed in m/s (its playback rate = ground speed / stride). */
export const WEREWOLF_CLIPS: Record<'idle' | 'walk' | 'claw' | 'maul' | 'whirl' | 'howl' | 'leap' | 'rake' | 'hurt' | 'death', WerewolfClipInfo> = {
${lines.join('\n')}
};
/** Joint names of the skeleton the game attaches effects to. */
export const WEREWOLF_BONES = { ${bones} } as const;
/** Footprint radius of the body in metres at WEREWOLF_HEIGHT_M (the claws reach further when the arms are out). */
export const WEREWOLF_BODY_RADIUS_M = ${num(m.bodyRadius)};
`;
}

export function glbBytes(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const bp = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4, 0)]);
  const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bp.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.write('BIN\0', 4, 'latin1');
  return Buffer.concat([head, jh, js, bh, bp]);
}
export const sourcesPresent = () => fs.existsSync(SRC);
export const SOURCE_ERROR = 'werewolf --check: wolf_guy.glb is not present (git-excluded), nothing to compare';

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const check = process.argv.includes('--check');
  if (!sourcesPresent()) {
    if (check) { console.log(SOURCE_ERROR); process.exit(0); }
    throw new Error(`missing ${SRC}`);
  }
  const src = readGlb(SRC), prep = prepareRig(src);
  if (process.env.WEREWOLF_DEBUG) for (const [n, c] of Object.entries(prep.clips)) console.log(`clip ${n}: ${c.n} frames, lowest ${c.lowest.toFixed(3)} straps ${c.lowestHang.toFixed(3)}, ground raise up to ${c.maxRaise.toFixed(3)} m at ${c.finLo.map((r, f) => (r < -0.03 ? `LOW@${(f / FPS).toFixed(2)}:${r.toFixed(2)} ` : '')).join('') + c.raises.map((r, f) => (r > 0.02 ? (f / FPS).toFixed(2) + ':' + r.toFixed(2) : '')).filter(Boolean).join(' ')}`);
  const outDir = process.env.WEREWOLF_OUT || OUT_DIR, dataFile_ = process.env.WEREWOLF_OUT ? path.join(outDir, 'werewolf-boss-data.ts') : DATA_FILE;
  fs.mkdirSync(outDir, { recursive: true });
  let bad = 0;
  const cmp = (file, bytes, label, extra) => {
    if (check) { const same = fs.existsSync(file) && Buffer.compare(fs.readFileSync(file), bytes) === 0; console.log(`${label}: ${same ? 'up to date' : 'DIFFERENT from a fresh build'} (${bytes.length} bytes${extra})`); if (!same) bad++; }
    else { fs.writeFileSync(file, bytes); console.log(`${label}: ${bytes.length} bytes${extra}`); }
  };
  for (const o of OUTPUTS) {
    const { j, bin, tris, verts, dropped } = await buildWerewolf(src, prep, o);
    cmp(path.join(outDir, o.file), glbBytes(j, bin), o.file, `, ${verts} vertices, ${tris} triangles, ${prep.rig.N} bones, ${dropped} stretched triangles dropped`);
  }
  cmp(dataFile_, Buffer.from(dataFile(prep, measure(prep)), 'utf8'), 'werewolf-boss-data.ts', '');
  process.exit(bad ? 1 : 0);
}
