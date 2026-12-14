#!/usr/bin/env node
// Builds packages/client/public/models/animals/wolf-lesser.glb, the "lesser wolf" of Turtle Cove's pack, from the animated, skinned wolf
// "wolf_with_animations.glb" (repo root, untouched; see CREDITS.md). What is done to it:
//   1. only the wolf stays: the ground plane (Plane_unnamed_0), the lamp helper and the empty FBX helper nodes are dropped; the skeleton
//      (49 joints), the skin and the five meshes (coat, fur ruff, eyes, claws, teeth) are kept as they are;
//   2. the Sketchfab / FBX root is re-turned and scaled so that the wolf faces +Z, stands with its paws on y = 0, its paw centre on x = z = 0,
//      in metres (the source faces -X, y up, and is 1.14 m high with the ears at the source scale; SCALE below makes it 82 % of the scan wolf);
//   3. the glTF spec-gloss materials become plain metallic-roughness ones with the base-colour picture only; the 4096 x 2048 body picture
//      and the 2048 x 2048 fur picture are shrunk with ffmpeg (the 6 MB specular map and the 2.4 MB one are dropped);
//   4. the five clips are renamed to what ClipCanineRig plays, thinned (keys the interpolation reproduces are dropped) and, where the source has
//      no such gait, made from the nearest clip by time-stretching (see CLIPS). There is no source "trot" and no "roar"/howl.
// Usage: node scripts/build-wolf-young.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { BinBuilder, compact, nodeLocal, parentsOf, readAccessor, readGlb, restWorlds, writeGlb } from './lib/glb-tools.mjs';
import { naturalSpeed } from './lib/retarget.mjs';

const root = new URL('..', import.meta.url).pathname;
const SRC = path.join(root, 'wolf_with_animations.glb');
const OUT = path.join(root, 'packages/client/public/models/animals/wolf-lesser.glb');
/** Source units -> metres, on top of the source's own root matrix (which already scales by 1.976). The scan wolf (wolf.glb) is 0.889 m high
 *  with the ears up, this one is 1.142 m at the source scale: 0.64 gives 0.731 m, 82 % of it. */
const SCALE = 0.64;
/** Joints of the four paws (Vorderpfote_L/R, Pfote2_L/R): the paw centre and the natural speeds are measured on them. */
const PAWS = ['Vorderpfote_L_026', 'Vorderpfote_R_035', 'Pfote2_L_043', 'Pfote2_R_047'];
/**
 * Output clip <- source clip. `time` multiplies the key times (0.5 = twice as fast). The source has idle, walk, creep (a low stalking walk),
 * run and sit (down, hold, up) clips only:
 *   idle    <- 04_Idle   as is (41 s)
 *   walk    <- 02_walk   at twice the speed: the source walk is a slow 1.6 s cycle of a short stride, the pack walks at 0.4 to 1.3 m/s
 *   trot    <- 01_Run    at 1.5 times as long: no trot in the file, a slowed-down run is the nearest gait between the walk and the run
 *   gallop  <- 01_Run    as is
 *   creep   <- 03_creep  as is (not played yet; for stalking when wolf attacks come)
 *   sit     <- 05_site   only the sitting-down part (0 to 1.7 s, then it holds); ClipCanineRig plays it backwards to stand up again
 */
const CLIPS = [
  { out: 'idle', src: '04_Idle' },
  { out: 'walk', src: '02_walk', time: 0.5 },
  { out: 'trot', src: '01_Run', time: 1.5 },
  { out: 'gallop', src: '01_Run' },
  { out: 'creep', src: '03_creep' },
  { out: 'sit', src: '05_site', cut: 1.7 },
];

// ───────── ffmpeg ─────────
function shrinkPicture(data, mime, maxSide) {
  const ff = process.env.FFMPEG || spawnSync('python3', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  if (!ff || !fs.existsSync(ff)) { console.warn('ffmpeg not found: keeping a big picture as it is (set FFMPEG=/path/to/ffmpeg)'); return data; }
  const ext = mime === 'image/png' ? 'png' : 'jpg', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolfy-')), src = path.join(dir, 'in.' + ext), dst = path.join(dir, 'out.' + ext);
  fs.writeFileSync(src, data);
  const vf = `scale='min(${maxSide},iw)':'min(${maxSide},ih)':force_original_aspect_ratio=decrease:flags=area`;
  const r = spawnSync(ff, ['-y', '-loglevel', 'error', '-i', src, '-vf', vf, ...(ext === 'jpg' ? ['-q:v', '4'] : []), dst]);
  const small = r.status === 0 && fs.existsSync(dst) ? fs.readFileSync(dst) : data;
  fs.rmSync(dir, { recursive: true, force: true });
  return small.length < data.length ? small : data;
}

// ───────── read, measure ─────────
const src = readGlb(SRC), j = src.j;
let bin = src.bin;
const skin = j.skins[0], joints = skin.joints;
const jointNamed = (n) => joints.find(i => j.nodes[i].name === n);
const rest = restWorlds(j.nodes);
const ibm = readAccessor(j, bin, skin.inverseBindMatrices).data;
const skinM = joints.map((jn, ji) => rest[jn].clone().multiply(new THREE.Matrix4().fromArray(ibm, ji * 16)));
const bb = new THREE.Box3();
for (const n of j.nodes) {
  if (n.mesh === undefined || n.skin === undefined) continue;
  for (const p of j.meshes[n.mesh].primitives) {
    const pos = readAccessor(j, bin, p.attributes.POSITION).data, jt = readAccessor(j, bin, p.attributes.JOINTS_0).data, wt = readAccessor(j, bin, p.attributes.WEIGHTS_0).data;
    const norm8 = j.accessors[p.attributes.WEIGHTS_0].componentType === 5121;
    for (let v = 0; v < pos.length / 3; v++) {
      const q = new THREE.Vector3(), a = new THREE.Vector3(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
      let ws = 0;
      for (let k = 0; k < 4; k++) { let w = wt[v * 4 + k]; if (norm8) w /= 255; if (w > 0) { ws += w; q.add(a.clone().applyMatrix4(skinM[jt[v * 4 + k]]).multiplyScalar(w)); } }
      if (ws) bb.expandByPoint(q.multiplyScalar(1 / ws));
    }
  }
}
const pawC = new THREE.Vector3(); PAWS.forEach(n => pawC.add(new THREE.Vector3().setFromMatrixPosition(rest[jointNamed(n)])));
pawC.multiplyScalar(1 / PAWS.length);

// ───────── keep only the wolf ─────────
const parent = parentsOf(j.nodes), keep = new Set();
const markUp = (i) => { for (let k = i; k >= 0 && !keep.has(k); k = parent[k]) keep.add(k); };
joints.forEach(markUp);
j.nodes.forEach((n, i) => { if (n.mesh !== undefined && n.skin !== undefined) markUp(i); });
const nodeMap = new Map(); let nn = 0; j.nodes.forEach((_, i) => { if (keep.has(i)) nodeMap.set(i, nn++); });
const dropped = j.nodes.filter((_, i) => !keep.has(i)).map(n => n.name);
const oldNodes = j.nodes;
j.nodes = oldNodes.filter((_, i) => keep.has(i)).map(n => { const c = { ...n }; if (c.children) { c.children = c.children.filter(k => keep.has(k)).map(k => nodeMap.get(k)); if (!c.children.length) delete c.children; } return c; });
j.scenes[0].nodes = j.scenes[0].nodes.map(k => nodeMap.get(k));
skin.joints = joints.map(k => nodeMap.get(k)); skin.skeleton = nodeMap.get(skin.skeleton);
const usedMeshes = [...new Set(j.nodes.filter(n => n.mesh !== undefined).map(n => n.mesh))].sort((a, b) => a - b);
const meshMap = new Map(usedMeshes.map((m, i) => [m, i]));
const oldMeshes = j.meshes;
j.meshes = usedMeshes.map(m => oldMeshes[m]);
for (const n of j.nodes) if (n.mesh !== undefined) n.mesh = meshMap.get(n.mesh);

// ───────── orientation: face +Z, paws on y = 0, paw centre on the origin, metres ─────────
// source world p -> P p, P = T * SCALE * RotY(+90 deg) (the source faces -X: Ry(90) turns (-1,0,0) into (0,0,1))
const Ry = new THREE.Matrix4().makeRotationY(Math.PI / 2);
const rotC = pawC.clone().applyMatrix4(Ry).multiplyScalar(SCALE);
const P = new THREE.Matrix4().makeTranslation(-rotC.x, -bb.min.y * SCALE, -rotC.z).multiply(new THREE.Matrix4().makeScale(SCALE, SCALE, SCALE)).multiply(Ry);
const top = j.nodes[j.scenes[0].nodes[0]];
const oldTop = nodeLocal(top).m;
top.matrix = P.clone().multiply(oldTop).toArray(); delete top.translation; delete top.rotation; delete top.scale;

// ───────── materials: base colour only, metallic-roughness ─────────
const usedMats = [...new Set(j.meshes.flatMap(m => m.primitives.map(p => p.material)))].sort((a, b) => a - b);
const oldMats = j.materials, oldTex = j.textures, oldImgs = j.images;
const imgOut = [], texOut = [], texMap = new Map();
const pictureOf = (ti, maxSide) => {
  if (texMap.has(ti)) return texMap.get(ti);
  const im = oldImgs[oldTex[ti].source], bv = j.bufferViews[im.bufferView];
  let data = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
  if (data.length > 100_000) data = shrinkPicture(data, im.mimeType, maxSide);
  imgOut.push({ data: Buffer.from(data), mimeType: im.mimeType }); texOut.push(imgOut.length - 1); texMap.set(ti, texOut.length - 1);
  return texOut.length - 1;
};
const ROUGH = { fur__fella3_jpg_001: 0.9, Material__wolf_col_tga: 0.95, eyes: 0.35, claws: 0.8, teeth__nor2_tga: 0.6 };
j.materials = usedMats.map(mi => {
  const s = oldMats[mi], sg = s.extensions?.KHR_materials_pbrSpecularGlossiness ?? {};
  const m = { name: s.name, pbrMetallicRoughness: { baseColorFactor: sg.diffuseFactor ?? [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: ROUGH[s.name] ?? 0.9 } };
  if (sg.diffuseTexture) m.pbrMetallicRoughness.baseColorTexture = { index: pictureOf(sg.diffuseTexture.index, s.name.startsWith('fur') ? 512 : 1024) };
  // the fur ruff is cards with a soft alpha edge: cut-out (sorting-free) rather than blended
  if (s.alphaMode === 'BLEND') { m.alphaMode = 'MASK'; m.alphaCutoff = 0.3; }
  if (s.doubleSided) m.doubleSided = true;
  return m;
});
const matMap = new Map(usedMats.map((m, i) => [m, i]));
for (const m of j.meshes) for (const p of m.primitives) p.material = matMap.get(p.material);
delete j.extensionsUsed; delete j.extensions;

// ───────── animations ─────────
const quatErr = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
function lerpAt(t, times, vals, n, quat, lo) {
  const hi = lo + 1, u = (t - times[lo]) / (times[hi] - times[lo]), a = vals.subarray(lo * n, lo * n + n), b = vals.subarray(hi * n, hi * n + n);
  if (quat) return new THREE.Quaternion(...a).slerp(new THREE.Quaternion(...b), u).toArray();
  return Array.from(a, (x, c) => x + (b[c] - x) * u);
}
/** Keep the keys up to `T` (adding one at T). */
function cutAt(times, vals, n, quat, T) {
  let k = 0; while (k < times.length && times[k] < T - 1e-6) k++;
  if (k >= times.length) return { times, vals };
  if (Math.abs(times[k] - T) < 1e-6) return { times: times.slice(0, k + 1), vals: vals.slice(0, (k + 1) * n) };
  const end = lerpAt(T, times, vals, n, quat, k - 1);
  return { times: Float32Array.from([...times.slice(0, k), T]), vals: Float32Array.from([...vals.slice(0, k * n), ...end]) };
}
/** Drop the keys that linear / spherical interpolation between the kept ones reproduces (rotation within `eps` rad, others within `eps`). */
function thin(times, vals, n, quat, eps) {
  const N = times.length;
  if (N < 3) return { times, vals };
  const kept = new Uint8Array(N); kept[0] = kept[N - 1] = 1;
  const stack = [[0, N - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    let worst = -1, we = 0;
    for (let i = a + 1; i < b; i++) {
      const u = (times[i] - times[a]) / (times[b] - times[a]);
      const A = vals.subarray(a * n, a * n + n), B = vals.subarray(b * n, b * n + n), V = vals.subarray(i * n, i * n + n);
      let e;
      if (quat) { const q = new THREE.Quaternion(...A).slerp(new THREE.Quaternion(...B), u); e = quatErr(q.toArray(), V); }
      else { e = 0; for (let c = 0; c < n; c++) e = Math.max(e, Math.abs(A[c] + (B[c] - A[c]) * u - V[c])); }
      if (e > we) { we = e; worst = i; }
    }
    if (we > eps) { kept[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  const ts = [], vs = [];
  for (let i = 0; i < N; i++) if (kept[i]) { ts.push(times[i]); for (let c = 0; c < n; c++) vs.push(vals[i * n + c]); }
  return { times: Float32Array.from(ts), vals: Float32Array.from(vs) };
}
const b = new BinBuilder(j, bin);
const oldAnims = j.animations;
j.animations = [];
const stats = {};
for (const c of CLIPS) {
  const a = oldAnims.find(x => x.name === c.src);
  if (!a) throw new Error(`source clip ${c.src} missing`);
  const out = { name: c.out, channels: [], samplers: [] };
  let keys = 0;
  for (const ch of a.channels) {
    const s = a.samplers[ch.sampler];
    if ((s.interpolation ?? 'LINEAR') !== 'LINEAR') throw new Error(`${c.src}: only LINEAR sampled clips are handled`);
    if (!nodeMap.has(ch.target.node)) continue;
    const quat = ch.target.path === 'rotation', n = quat ? 4 : 3;
    let times = readAccessor(j, bin, s.input).data, vals = readAccessor(j, bin, s.output).data;
    if (c.cut) ({ times, vals } = cutAt(times, vals, n, quat, c.cut));
    ({ times, vals } = thin(times, vals, n, quat, quat ? 0.002 : ch.target.path === 'scale' ? 0.002 : 0.0004));
    if (c.time) times = times.map(t => t * c.time);
    keys += times.length;
    const input = b.add(times, 'SCALAR', 5126, { min: [times[0]], max: [times[times.length - 1]] });
    const output = b.add(vals, n === 4 ? 'VEC4' : 'VEC3', 5126);
    out.samplers.push({ input, output, interpolation: 'LINEAR' });
    out.channels.push({ sampler: out.samplers.length - 1, target: { node: nodeMap.get(ch.target.node), path: ch.target.path } });
  }
  j.animations.push(out); stats[c.out] = keys;
}

// ───────── pictures into the BIN, then repack ─────────
j.images = []; j.textures = [];
imgOut.forEach((im, i) => {
  const pad = (4 - b.len % 4) % 4; if (pad) { b.chunks.push(Buffer.alloc(pad)); b.len += pad; }
  j.bufferViews.push({ buffer: 0, byteOffset: b.len, byteLength: im.data.length }); b.chunks.push(im.data); b.len += im.data.length;
  j.images.push({ bufferView: j.bufferViews.length - 1, mimeType: im.mimeType });
  j.textures.push({ sampler: 0, source: i });
});
j.asset = { version: '2.0', generator: 'ahoy build-wolf-young.mjs (from wolf_with_animations.glb)' };
const packed = compact(j, b.finish());
writeGlb(OUT, j, packed);

// ───────── report ─────────
const again = readGlb(OUT);
const nameOf = (n) => again.j.nodes.findIndex(x => x.name === n);
const feet = PAWS.map(nameOf), natural = {};
for (const c of ['walk', 'trot', 'gallop']) natural[c] = +naturalSpeed(again.j, again.bin, c, feet, new THREE.Vector3(0, 0, 1), 1, 0.15).toFixed(3);
const tris = again.j.meshes.reduce((s, m) => s + m.primitives.reduce((t, p) => t + again.j.accessors[p.indices].count / 3, 0), 0);
console.log(`wolf-lesser.glb ${fs.statSync(OUT).size} bytes; scale x${SCALE} on top of the source root; dropped nodes: ${dropped.join(', ')}`);
console.log(`source height ${(bb.max.y - bb.min.y).toFixed(3)} (source units) -> ${((bb.max.y - bb.min.y) * SCALE).toFixed(3)} m; tris ${tris}; clips ${again.j.animations.map(a => a.name).join(', ')}; keys ${JSON.stringify(stats)}`);
console.log('natural speeds (m/s, ts 1, tol .15)', JSON.stringify(natural));
