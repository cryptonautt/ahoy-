#!/usr/bin/env node
// Builds packages/client/public/models/animals/crocodile.glb from the Sketchfab "Mississippi alligator" scene
// (mississippi_alligator_animated_downloadable.glb at the repo root, untouched):
//   1. only the alligator is kept: the skinned meshes of the 65-joint skeleton (the scene's reeds, river, grass, backdrop, eyeball
//      shells and the other two rigs are dropped); the three 65 532-vertex pieces are merged and welded;
//   2. the 275 k triangles are simplified to about TARGET_TRIS with meshoptimizer (normals, uv and the skin weights are weighed in; an
//      edge collapse keeps one of the two vertices, so every surviving vertex keeps its own JOINTS_0 / WEIGHTS_0);
//   3. the bind pose is rebuilt from the inverse bind matrices (the scene's node rest pose is NOT the bind pose): every joint is a
//      plain translation (identity rotation) at its bind position, so the clips below are authored in model axes;
//   4. the source has no walking clip (its one clip, "Play", moves the jaw of the alligator and objects of the scene), so four clips are
//      authored here: idle (lying on the belly, legs splayed, slow breath), walk (a lateral-sequence walk with body and tail S-bend),
//      run (a diagonal trot-bound, body up, tail up) and gape (mouth wide open, hissing);
//   5. base-colour picture only, shrunk to 1024 px JPEG; metres, feet on y = 0, +Z forward, origin at the middle of the body (mid-way
//      between the shoulder and hip joints).
// Usage: node scripts/build-crocodile.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { BinBuilder, readAccessor, readGlb, writeGlb } from './lib/glb-tools.mjs';

const root = new URL('..', import.meta.url).pathname;
const SRC = path.join(root, 'mississippi_alligator_animated_downloadable.glb');
const OUT = path.join(root, 'packages/client/public/models/animals/crocodile.glb');
export const LENGTH_M = 3.5;          // nose to tail tip, a big Mississippi alligator is 3.5 to 4 m
const TARGET_TRIS = 16000;
const SKIN = 2, MESH_NODES = [100, 101, 102];

const src = readGlb(SRC);
const sk = src.j.skins[SKIN];
const NJ = sk.joints.length;
const ibm = readAccessor(src.j, src.bin, sk.inverseBindMatrices).data;
const parentOfNode = new Map(); src.j.nodes.forEach((n, i) => (n.children ?? []).forEach(c => parentOfNode.set(c, i)));
const jIndex = new Map(sk.joints.map((n, k) => [n, k]));
const parent = sk.joints.map(n => jIndex.get(parentOfNode.get(n)) ?? -1);
const bindPos = sk.joints.map((_, k) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(ibm, k * 16).invert()));

// ───────── mesh: merge, weld, simplify ─────────
const P = [], N = [], U = [], JT = [], WT = [], I = [];
for (const ni of MESH_NODES) {
  const p = src.j.meshes[src.j.nodes[ni].mesh].primitives[0], base = P.length / 3;
  const rd = (dst, a, f = (x) => x) => { for (const x of readAccessor(src.j, src.bin, a).data) dst.push(f(x)); };
  rd(P, p.attributes.POSITION); rd(N, p.attributes.NORMAL); rd(U, p.attributes.TEXCOORD_0);
  rd(JT, p.attributes.JOINTS_0); rd(WT, p.attributes.WEIGHTS_0);
  rd(I, p.indices, (x) => x + base);
}
const key = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], U[i * 2], U[i * 2 + 1]].map(v => Math.round(v * 1e4)).join(',');
const remap = new Int32Array(P.length / 3), seen = new Map(), keep = [];
for (let i = 0; i < P.length / 3; i++) { const k = key(i); let v = seen.get(k); if (v === undefined) { v = keep.length; seen.set(k, v); keep.push(i); } remap[i] = v; }
const nv = keep.length;
const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), jt = new Uint16Array(nv * 4), wt = new Float32Array(nv * 4);
keep.forEach((s, v) => { for (let c = 0; c < 3; c++) { pos[v * 3 + c] = P[s * 3 + c]; nor[v * 3 + c] = N[s * 3 + c]; } for (let c = 0; c < 2; c++) uv[v * 2 + c] = U[s * 2 + c]; for (let c = 0; c < 4; c++) { jt[v * 4 + c] = JT[s * 4 + c]; wt[v * 4 + c] = WT[s * 4 + c]; } });
let idx = new Uint32Array(I.length); for (let i = 0; i < I.length; i++) idx[i] = remap[I[i]];
console.log(`merged: ${nv} vertices, ${idx.length / 3} triangles`);

await MeshoptSimplifier.ready;
const attr = new Float32Array(nv * 9);
for (let v = 0; v < nv; v++) { attr.set([nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2], uv[v * 2], uv[v * 2 + 1], wt[v * 4], wt[v * 4 + 1], wt[v * 4 + 2], wt[v * 4 + 3]], v * 9); }
const AW = [1, 1, 1, 0.8, 0.8, 0.5, 0.5, 0.5, 0.5];
let [sidx, err] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, 9, AW, null, TARGET_TRIS * 3, 0.5, []);
console.log(`simplified: ${sidx.length / 3} triangles (error ${err.toFixed(4)} of the mesh extent)`);
if (sidx.length / 3 > TARGET_TRIS * 1.25) { [sidx, err] = MeshoptSimplifier.simplifySloppy(sidx, pos, 3, null, TARGET_TRIS * 3, 0.2); console.log(`sloppy: ${sidx.length / 3} triangles`); }

// compact; renormalise the weights to exactly 255 in uint8
const used = new Map(), oP = [], oN = [], oU = [], oJ = [], oW = [], oI = [];
for (let k = 0; k < sidx.length; k++) {
  const v = sidx[k]; let o = used.get(v);
  if (o === undefined) {
    o = used.size; used.set(v, o);
    oP.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); oN.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); oU.push(uv[v * 2], uv[v * 2 + 1]);
    const w = [0, 1, 2, 3].map(c => Math.max(0, wt[v * 4 + c])), s = w.reduce((a, b) => a + b, 0) || 1;
    const q = w.map(x => Math.round(x / s * 255)); q[q.indexOf(Math.max(...q))] += 255 - q.reduce((a, b) => a + b, 0);
    for (let c = 0; c < 4; c++) { oJ.push(q[c] ? jt[v * 4 + c] : 0); oW.push(q[c]); }
  }
  oI.push(o);
}
const V = oP.length / 3, TRIS = oI.length / 3;
// ───────── metres, feet on y = 0, +Z forward (the alligator already faces +Z), origin mid-way between shoulders and hips ─────────
let minZ = 1e9, maxZ = -1e9, minY = 1e9; for (let i = 0; i < V; i++) { minZ = Math.min(minZ, oP[i * 3 + 2]); maxZ = Math.max(maxZ, oP[i * 3 + 2]); minY = Math.min(minY, oP[i * 3 + 1]); }
const S = LENGTH_M / (maxZ - minZ);
const hipZ = bindPos[16].z, shoulderZ = bindPos[36].z, midZ = (hipZ + shoulderZ) / 2;
const toM = (p) => new THREE.Vector3((p.x) * S, (p.y - minY) * S, (p.z - midZ) * S);
const mpos = new Float32Array(V * 3); for (let i = 0; i < V; i++) { const m = toM(new THREE.Vector3(oP[i * 3], oP[i * 3 + 1], oP[i * 3 + 2])); mpos.set([m.x, m.y, m.z], i * 3); }
const jpos = bindPos.map(p => toM(p));
// leaf joints (no weights, identity bind matrix): put them a stub beyond their parent so the skeleton stays tidy
const weighted = new Set(); for (let i = 0; i < V; i++) for (let c = 0; c < 4; c++) if (oW[i * 4 + c]) weighted.add(oJ[i * 4 + c]);
const kids = sk.joints.map((_, k) => parent.map((p, i) => (p === k ? i : -1)).filter(i => i >= 0));
for (let k = 0; k < NJ; k++) if (!weighted.has(k) && bindPos[k].lengthSq() < 1e-9 && parent[k] >= 0) {
  const pp = parent[k], gp = parent[pp] >= 0 ? jpos[parent[pp]] : jpos[pp].clone().add(new THREE.Vector3(0, 0, -0.1));
  jpos[k] = jpos[pp].clone().add(jpos[pp].clone().sub(gp).multiplyScalar(0.5));
}
const bad = [...weighted].filter(k => bindPos[k].lengthSq() < 1e-9 && k !== 0);
if (bad.length) throw new Error('weighted joints with a degenerate bind matrix: ' + bad.join());

// ───────── glTF skeleton ─────────
const j = { asset: { version: '2.0', generator: 'ahoy build-crocodile.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
const ROLE = { 0: 'root', 1: 'pelvis_base', 2: 'pelvis', 9: 'tail1', 10: 'tail2', 11: 'tail3', 12: 'tail4', 13: 'tail5', 14: 'tail6', 15: 'tail_tip', 16: 'hip_L', 17: 'knee_L', 18: 'ankle_L', 19: 'toe_L', 20: 'hip_R', 21: 'knee_R', 22: 'ankle_R', 23: 'toe_R', 24: 'spine1', 25: 'spine2', 26: 'spine3', 27: 'spine4', 28: 'chest', 32: 'shoulder_R', 33: 'elbow_R', 34: 'wrist_R', 35: 'fpaw_R', 36: 'shoulder_L', 37: 'elbow_L', 38: 'wrist_L', 39: 'fpaw_L', 40: 'neck', 47: 'head', 48: 'jaw', 49: 'jaw_tip', 51: 'skull', 58: 'snout' };
const jname = (k) => ROLE[k] ?? `j${k}`;
j.nodes.push({ name: 'Crocodile', children: [] });
for (let k = 0; k < NJ; k++) {
  const pp = parent[k] >= 0 ? jpos[parent[k]] : new THREE.Vector3();
  j.nodes.push({ name: jname(k), translation: jpos[k].clone().sub(pp).toArray().map(x => +x.toFixed(6)), children: kids[k].map(c => c + 1) });
}
j.nodes[0].children.push(1);
j.nodes.push({ name: 'crocodile', mesh: 0, skin: 0 }); j.nodes[0].children.push(j.nodes.length - 1);
for (const n of j.nodes) if (n.children && !n.children.length) delete n.children;

// the base-colour picture, shrunk
function shrinkPicture(data, mime, px) {
  const ff = process.env.FFMPEG || spawnSync('python3', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  if (!ff || !fs.existsSync(ff)) { console.warn('ffmpeg not found: keeping the picture as it is (set FFMPEG=/path/to/ffmpeg)'); return { data, mime }; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'croc-')), s = path.join(dir, mime === 'image/png' ? 'in.png' : 'in.jpg'), d = path.join(dir, 'out.jpg');
  fs.writeFileSync(s, data);
  const r = spawnSync(ff, ['-y', '-loglevel', 'error', '-i', s, '-vf', `scale=${px}:${px}:flags=area`, '-q:v', '3', d]);
  const out = r.status === 0 && fs.existsSync(d) ? fs.readFileSync(d) : null;
  fs.rmSync(dir, { recursive: true, force: true });
  return out ? { data: out, mime: 'image/jpeg' } : { data, mime };
}
const bin = new BinBuilder(j, Buffer.alloc(0));
const imgSrc = src.j.images[src.j.textures[src.j.materials[7].pbrMetallicRoughness.baseColorTexture.index].source];
const bv = src.j.bufferViews[imgSrc.bufferView];
const pic = shrinkPicture(src.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength), imgSrc.mimeType, 1024);
{ const pad = (4 - bin.len % 4) % 4; if (pad) { bin.chunks.push(Buffer.alloc(pad)); bin.len += pad; } j.bufferViews.push({ buffer: 0, byteOffset: bin.len, byteLength: pic.data.length }); bin.chunks.push(Buffer.from(pic.data)); bin.len += pic.data.length; }
j.images.push({ bufferView: j.bufferViews.length - 1, mimeType: pic.mime });
j.textures.push({ sampler: 0, source: 0 });
j.materials.push({ name: 'crocodile', doubleSided: false, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.55 } });

const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < V; i++) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], mpos[i * 3 + c]); mx[c] = Math.max(mx[c], mpos[i * 3 + c]); }
const aPos = bin.add(mpos, 'VEC3', 5126, { target: 34962, min: mn, max: mx });
const aNor = bin.add(Float32Array.from(oN), 'VEC3', 5126, { target: 34962 });
const aUv = bin.add(Float32Array.from(oU), 'VEC2', 5126, { target: 34962 });
const aJ = bin.add(Uint8Array.from(oJ), 'VEC4', 5121, { target: 34962 });
const aW = bin.add(Uint8Array.from(oW), 'VEC4', 5121, { target: 34962, normalized: true });
const aIdx = bin.add(Uint16Array.from(oI), 'SCALAR', 5123, { target: 34963 });
j.meshes.push({ name: 'crocodile', primitives: [{ attributes: { POSITION: aPos, NORMAL: aNor, TEXCOORD_0: aUv, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: 0 }] });
const ibmOut = new Float32Array(NJ * 16);
for (let k = 0; k < NJ; k++) new THREE.Matrix4().makeTranslation(-jpos[k].x, -jpos[k].y, -jpos[k].z).toArray(ibmOut, k * 16);
j.skins.push({ inverseBindMatrices: bin.add(ibmOut, 'MAT4', 5126), joints: Array.from({ length: NJ }, (_, k) => k + 1), skeleton: 1 });

// ───────── clips ─────────
// Every joint has an identity bind rotation, so a rotation track is a turn in model axes: +X pitches the nose DOWN, +Y turns to the model's
// right (-X side), +Z rolls the left (+X) side down. The legs hang from hip_* / shoulder_*: swinging them about X moves the paw fore-aft.
const FPS = 30;
const qx = (a) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a);
const qy = (a) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
const qz = (a) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a);
const TAU = Math.PI * 2;
const TAIL = [9, 10, 11, 12, 13, 14], SPINE = [24, 25, 26, 27], LEGS = { HL: [16, 17], HR: [20, 21], FL: [36, 37], FR: [32, 33] };
const PAW = { HL: 18, HR: 22, FL: 38, FR: 34 };
const LEFT = { HL: true, FL: true, HR: false, FR: false };
/** How far a leg abducts (rad about Z) to bring the paw back to the same height when the body drops by `drop` metres. */
function abduct(hip, foot, drop, left) {
  const d = jpos[foot].clone().sub(jpos[hip]), dx = Math.abs(d.x), dy = d.y;     // rotate (dx, dy) about the hip until y' = dy + drop
  for (let a = 0; a < 1.4; a += 0.002) { const y = dx * Math.sin(a) + dy * Math.cos(a); if (y >= dy + drop) return left ? a : -a; }
  return left ? 1.4 : -1.4;
}
const FOOT = { HL: 18, HR: 22, FL: 38, FR: 34 };
const REST_DROP = 0.12;
const restAbd = Object.fromEntries(Object.keys(LEGS).map(l => [l, abduct(LEGS[l][0], FOOT[l], REST_DROP, LEFT[l])]));

/** frames(f in 0..1) -> { joint: Quaternion } and { root: y } ; builds loop tracks */
function clip(name, seconds, fn) {
  const N = Math.max(2, Math.round(seconds * FPS)), rot = new Map(), times = [], rootY = [];
  for (let f = 0; f <= N; f++) {
    const u = (f % N) / N, pose = fn(u); times.push(f / FPS);
    for (const [k, q] of Object.entries(pose.rot)) { if (!rot.has(k)) rot.set(k, []); rot.get(k).push(...q.toArray()); }
    rootY.push(pose.y ?? 0);
  }
  const tracks = [...rot.entries()].map(([k, values]) => ({ node: Number(k) + 1, path: 'rotation', times, values }));
  if (rootY.some(v => Math.abs(v) > 1e-6)) tracks.push({ node: 1, path: 'translation', times, values: rootY.flatMap(y => { const t = j.nodes[1].translation; return [t[0], t[1] + y, t[2]]; }) });
  return { name, tracks, seconds };
}
const add = (pose, k, q) => { pose.rot[k] = (pose.rot[k] ?? new THREE.Quaternion()).multiply(q); };
const sin = (u, ph = 0) => Math.sin(TAU * u + ph);

function gait(name, seconds, o) {
  return clip(name, seconds, (u) => {
    const pose = { rot: {}, y: o.bounce * Math.abs(sin(u * 2)) + o.height };
    // leg phases: lateral sequence (walk) or diagonal pairs (run)
    const ph = o.diagonal ? { HL: 0, FR: 0, FL: 0.5, HR: 0.5 } : { HL: 0, FL: 0.25, HR: 0.5, FR: 0.75 };
    for (const [l, [hip, knee]] of Object.entries(LEGS)) {
      const p = u + ph[l], fwd = Math.cos(TAU * p), lift = Math.max(0, -Math.sin(TAU * p));   // foot forward at p=0, then drawn back (stance), then lifted and swung forward
      add(pose, hip, qx(-o.swing * fwd * (l[0] === 'F' ? o.frontK : 1)));
      add(pose, hip, qz((LEFT[l] ? 1 : -1) * o.splay));
      add(pose, knee, qx(o.fold * lift));
      add(pose, PAW[l], qx(o.swing * fwd * (l[0] === 'F' ? o.frontK : 1) * 0.9 - o.fold * lift * 0.7));   // keep the paw flat on the ground
    }
    // S-bend of the body and a lagging wave through the tail; the head holds its direction
    const bend = o.bend;
    add(pose, 2, qy(bend * 0.8 * sin(u, 0.0)));
    SPINE.forEach((k, i) => add(pose, k, qy(-bend * 0.5 * sin(u, 0.35 * i + 0.5))));
    TAIL.forEach((k, i) => { add(pose, k, qy(o.tail * (0.7 + 0.12 * i) * sin(u, -0.7 * (i + 1) + Math.PI))); add(pose, k, qx(o.tailUp)); });
    add(pose, 47, qy(-bend * 0.7 * sin(u, 1.0)));
    add(pose, 40, qx(-o.headUp));
    add(pose, 48, qx(o.jaw));
    if (o.pitch) { add(pose, 24, qx(o.pitch * sin(u * 2, 0.6))); add(pose, 2, qx(-o.pitch * 0.5 * sin(u * 2, 0.6))); }
    return pose;
  });
}
const CLIPS = [];
CLIPS.push(clip('idle', 5, (u) => {
  const pose = { rot: {}, y: -REST_DROP + 0.004 * sin(u) };
  for (const [l, [hip, knee]] of Object.entries(LEGS)) { add(pose, hip, qz(restAbd[l])); add(pose, knee, qx(-0.15)); }
  // tail lies on the ground, curved a little to the left, sways very slowly
  TAIL.forEach((k, i) => { add(pose, k, qx(-0.012)); add(pose, k, qy(0.10 + 0.05 * sin(u, -0.9 * i))); });
  SPINE.forEach((k, i) => add(pose, k, qy(0.02 * sin(u, 0.5 * i))));
  add(pose, 40, qx(0.05 + 0.012 * sin(u * 2)));               // the throat breathes
  add(pose, 48, qx(0.03 + 0.02 * (0.5 + 0.5 * sin(u * 2, 1.2))));
  add(pose, 47, qy(0.12 * sin(u, 0.3)));                      // looks a little to one side, then the other
  return pose;
}));
CLIPS.push(gait('walk', 1.5, { swing: 0.55, frontK: 0.45, fold: 0.9, splay: 0.12, bend: 0.075, tail: 0.075, tailUp: 0.02, headUp: 0.06, jaw: 0.04, bounce: 0.006, height: 0.03, pitch: 0 }));
CLIPS.push(gait('run', 0.5, { diagonal: true, swing: 0.85, frontK: 0.5, fold: 1.2, splay: 0.05, bend: 0.10, tail: 0.10, tailUp: 0.035, headUp: 0.16, jaw: 0.10, bounce: 0.03, height: 0.03, pitch: 0.05 }));
CLIPS.push(clip('gape', 3, (u) => {
  const e = Math.min(1, u / 0.2) * (u < 0.75 ? 1 : Math.max(0, 1 - (u - 0.75) / 0.2));          // open 0.6 s, hold, close
  const pose = { rot: {}, y: -REST_DROP + 0.012 * e };
  for (const [l, [hip, knee]] of Object.entries(LEGS)) { add(pose, hip, qz(restAbd[l] * (1 - 0.15 * e))); add(pose, knee, qx(-0.15)); }
  TAIL.forEach((k) => { add(pose, k, qx(-0.012)); add(pose, k, qy(0.10)); });
  add(pose, 40, qx(-0.30 * e)); add(pose, 47, qx(-0.12 * e)); add(pose, 48, qx(0.62 * e + 0.03));
  add(pose, 28, qx(-0.06 * e));
  return pose;
}));
// write the clips
j.animations = [];
for (const c of CLIPS) {
  const samplers = [], channels = [];
  for (const t of c.tracks) {
    const input = bin.add(new Float32Array(t.times), 'SCALAR', 5126, { min: [t.times[0]], max: [t.times[t.times.length - 1]] });
    const output = bin.add(new Float32Array(t.values), t.path === 'rotation' ? 'VEC4' : 'VEC3', 5126);
    samplers.push({ input, output, interpolation: 'LINEAR' }); channels.push({ sampler: samplers.length - 1, target: { node: t.node, path: t.path } });
  }
  j.animations.push({ name: c.name, samplers, channels });
}
writeGlb(OUT, j, bin.finish());
console.log(`crocodile.glb ${fs.statSync(OUT).size} bytes; ${V} vertices, ${TRIS} triangles; scale ${S.toFixed(6)} m per source unit (source ${((maxZ - minZ) / 100).toFixed(2)} m long if 1 unit = 1 cm); clips ${CLIPS.map(c => `${c.name} ${c.seconds}s`).join(', ')}; picture ${pic.mime} ${pic.data.length} bytes`);
console.log('rest abduction (rad):', JSON.stringify(restAbd));
