#!/usr/bin/env node
// Builds packages/client/public/models/animals/wolf.glb from the static scan "Medium Poly Wolf Animal 3D model free" (repo root, untouched):
//   1. the five pieces of the scan are merged, welded, turned to face +Z with the feet on y = 0 and simplified (scripts/lib/wolf-mesh.mjs);
//   2. a 40-bone skeleton is laid inside the body (joint places read off the scan's silhouette) and the mesh is skinned to it by distance
//      to the bone segments (four influences per vertex);
//   3. the Siberian tiger's five clips (idle, walk, trot, gallop, roar) are retargeted onto it (scripts/lib/retarget.mjs), the same way as for
//      the German Shepherd (scripts/build-canine-clips.mjs), so the wolf moves like the tiger does;
//   4. base-colour texture only (the scan's normal / roughness maps use second and third UV sets), metres, written as one GLB.
// Usage: node scripts/build-wolf.mjs [--debug-dir dir]
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { BinBuilder, readGlb, writeGlb } from './lib/glb-tools.mjs';
import { attachClips, naturalSpeed, retarget } from './lib/retarget.mjs';
import { prepareWolf } from './lib/wolf-mesh.mjs';

const root = new URL('..', import.meta.url).pathname, M = path.join(root, 'packages/client/public/models/animals');
const SRC = path.join(root, 'midium_poly_wolf_animal_3d_model_free.glb');
const S = 0.62;                 // scan units -> metres (a 0.9 m wolf at the withers)
const debugDir = process.argv.includes('--debug-dir') ? process.argv[process.argv.indexOf('--debug-dir') + 1] : null;

// ───────── skeleton (scan units; +Z forward, +X left, +Y up; feet read from the scan: FL (0.16, 0.38) FR (-0.44, 0.40) HL (0.29, -0.54) HR (-0.37, -0.64)) ─────────
const XL = { f: 0.16, h: 0.29 }, XR = { f: -0.44, h: -0.37 };
const J = [];   // { name, parent, p: [x, y, z] }
const add = (name, parent, p, tiger) => { J.push({ name, parent, p, tiger }); return J.length - 1; };
const root0 = add('wolf_root', -1, [0, 0, 0]);
const pelvis = add('pelvis', root0, [-0.04, 0.86, -0.55], 'DEF-pelvis');
let prev = pelvis;
[['tail1', [-0.02, 0.80, -0.86], 'DEF-tail.02'], ['tail2', [0, 0.63, -1.0], 'DEF-tail.04'], ['tail3', [0, 0.46, -1.1], 'DEF-tail.06'], ['tail4', [0, 0.31, -1.17], 'DEF-tail.08']]
  .forEach(([n, p, t]) => { prev = add(n, prev, p, t); });
const spine = [];
prev = pelvis;
[['spine1', [-0.07, 0.92, -0.30], 'DEF-spine.02'], ['spine2', [-0.10, 0.98, 0.0], 'DEF-spine.03'], ['spine3', [-0.13, 1.02, 0.25], 'DEF-spine.04'], ['spine4', [-0.10, 1.02, 0.45], 'DEF-spine.05']]
  .forEach(([n, p, t]) => { prev = add(n, prev, p, t); spine.push(prev); });
const neck1 = add('neck1', spine[3], [-0.02, 1.03, 0.58], 'DEF-neck.01');
const neck2 = add('neck2', neck1, [0.06, 1.04, 0.70], 'DEF-neck.02');
const head = add('head', neck2, [0.13, 1.02, 0.80], 'DEF-head');
add('jaw', head, [0.15, 0.93, 0.86], 'DEF-jaw');
add('ear_L', head, [0.20, 1.24, 0.74], 'DEF-ear.01.L'); add('ear_R', head, [0.04, 1.24, 0.74], 'DEF-ear.01.R');
const leg = (side, x, hindX) => {
  const L = side === 'L', t = L ? 'L' : 'R';
  // front: scapula -> shoulder -> elbow -> wrist -> toe
  const sc = add(`scapula_${t}`, spine[2], [x.f, 1.20, 0.20], `DEF-scapula.${t}`);
  const sh = add(`shoulder_${t}`, sc, [x.f, 0.96, 0.30], `DEF-upper_arm.${t}`);
  const el = add(`elbow_${t}`, sh, [x.f, 0.60, 0.31], `DEF-forearm.${t}`);
  const wr = add(`wrist_${t}`, el, [x.f, 0.22, 0.38], `DEF-hand.${t}`);
  add(`fpaw_${t}`, wr, [x.f, 0.03, 0.46], `DEF-digit_3.01.${t}`);
  // hind: hip -> stifle -> hock -> toe
  const hp = add(`hip_${t}`, pelvis, [x.h, 0.86, -0.58], `DEF-thigh.${t}`);
  const st = add(`stifle_${t}`, hp, [x.h, 0.56, -0.44], `DEF-shin.${t}`);
  const hk = add(`hock_${t}`, st, [x.h, 0.34, -0.70], `DEF-foot.${t}`);
  add(`hpaw_${t}`, hk, [x.h, 0.03, -0.58], `DEF-toe_3.01.${t}`);
};
leg('L', XL); leg('R', XR);
const NAMES = J.map(j => j.name);

// ───────── skinning: nearest bone segments ─────────
// every joint owns the segment to its children (a leaf owns a short stub along its parent's direction); influence radius per bone kind
const kids = J.map((_, i) => J.filter(j => j.parent === i).map(j => J.indexOf(j)));
const segs = J.map((j, i) => {
  const a = new THREE.Vector3(...j.p);
  let b;
  if (kids[i].length) { b = new THREE.Vector3(); kids[i].forEach(k => b.add(new THREE.Vector3(...J[k].p))); b.multiplyScalar(1 / kids[i].length); }
  else { const pp = J[j.parent]?.p ?? j.p; b = a.clone().add(a.clone().sub(new THREE.Vector3(...pp)).multiplyScalar(0.45)); }
  const n = j.name;
  const R = /^(spine|pelvis)/.test(n) ? 0.50 : /neck/.test(n) ? 0.34 : /^head/.test(n) ? 0.30 : /jaw/.test(n) ? 0.16 : /ear/.test(n) ? 0.12 : /tail/.test(n) ? 0.28 : /paw/.test(n) ? 0.16 : /^(scapula)/.test(n) ? 0.30 : 0.22;
  return { a, b, R, skip: n === 'wolf_root' };
});
function weights(p) {
  const v = new THREE.Vector3(...p), cand = [];
  segs.forEach((s, i) => {
    if (s.skip) return;
    const ab = s.b.clone().sub(s.a), t = Math.max(0, Math.min(1, v.clone().sub(s.a).dot(ab) / Math.max(1e-9, ab.lengthSq())));
    const d = v.distanceTo(s.a.clone().add(ab.multiplyScalar(t)));
    const w = Math.pow(Math.max(0, 1 - d / s.R), 2.2);
    cand.push({ i, w, d: d / s.R });
  });
  cand.sort((x, y) => y.w - x.w);
  let top = cand.slice(0, 4).filter(c => c.w > 0.001);
  if (!top.length) { cand.sort((x, y) => x.d - y.d); top = [{ i: cand[0].i, w: 1 }]; }
  const sum = top.reduce((a, c) => a + c.w, 0);
  return top.map(c => ({ i: c.i, w: c.w / sum }));
}

// ───────── build ─────────
const src = readGlb(SRC);
const mesh = await prepareWolf(src.j, src.bin, { targetTris: 40000, scale: 1 });
const V = mesh.pos.length / 3;
const joints = new Uint8Array(V * 4), wts = new Uint8Array(V * 4);
for (let v = 0; v < V; v++) {
  const w = weights([mesh.pos[v * 3], mesh.pos[v * 3 + 1], mesh.pos[v * 3 + 2]]);
  let acc = 0;
  for (let k = 0; k < 4; k++) {
    const e = w[k]; joints[v * 4 + k] = e ? e.i : 0;
    wts[v * 4 + k] = e ? Math.round(e.w * 255) : 0; acc += wts[v * 4 + k];
  }
  wts[v * 4] += 255 - acc;      // weights sum to exactly 255
}
if (debugDir) {
  fs.mkdirSync(debugDir, { recursive: true });
  fs.writeFileSync(path.join(debugDir, 'wolf-prep.json'), JSON.stringify({ pos: [...mesh.pos] }));
  fs.writeFileSync(path.join(debugDir, 'wolf-joints.json'), JSON.stringify(J.map(j => ({ n: j.name, p: j.p, parent: j.parent }))));
}
// metres
for (let i = 0; i < mesh.pos.length; i++) mesh.pos[i] *= S;
const jp = J.map(j => j.p.map(c => c * S));

const j = { asset: { version: '2.0', generator: 'ahoy build-wolf.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
// node 0: the model root; nodes 1..: the joints (translation only, relative to the parent); last: the skinned mesh
j.nodes.push({ name: 'Wolf', children: [] });
J.forEach((jt, i) => {
  const pp = jt.parent < 0 ? [0, 0, 0] : jp[jt.parent];
  j.nodes.push({ name: jt.name, translation: [jp[i][0] - pp[0], jp[i][1] - pp[1], jp[i][2] - pp[2]], children: kids[i].map(k => k + 1) });
});
j.nodes[0].children.push(1);                     // skeleton root
const meshNode = j.nodes.length;
j.nodes.push({ name: 'wolf', mesh: 0, skin: 0 });
j.nodes[0].children.push(meshNode);
for (const n of j.nodes) if (n.children && !n.children.length) delete n.children;

// the original base-colour image, byte for byte
const imgIdx = src.j.textures[src.j.materials[0].pbrMetallicRoughness.baseColorTexture.index].source;
const imgView = src.j.bufferViews[src.j.images[imgIdx].bufferView];
const imgBytes = src.bin.subarray(imgView.byteOffset ?? 0, (imgView.byteOffset ?? 0) + imgView.byteLength);
const b = new BinBuilder(j, Buffer.alloc(0));
const iv = (() => { const pad = (4 - b.len % 4) % 4; if (pad) { b.chunks.push(Buffer.alloc(pad)); b.len += pad; } j.bufferViews.push({ buffer: 0, byteOffset: b.len, byteLength: imgBytes.length }); b.chunks.push(Buffer.from(imgBytes)); b.len += imgBytes.length; return j.bufferViews.length - 1; })();
j.images.push({ bufferView: iv, mimeType: src.j.images[imgIdx].mimeType });
j.textures.push({ sampler: 0, source: 0 });
j.materials.push({ name: 'wolf', doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.9 } });

const bb = (() => { const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < mesh.pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], mesh.pos[i + c]); mx[c] = Math.max(mx[c], mesh.pos[i + c]); } return { mn, mx }; })();
const aPos = b.add(mesh.pos, 'VEC3', 5126, { target: 34962, min: bb.mn, max: bb.mx });
const aNor = b.add(mesh.nor, 'VEC3', 5126, { target: 34962 });
const aUv = b.add(mesh.uv, 'VEC2', 5126, { target: 34962 });
const aJ = b.add(joints, 'VEC4', 5121, { target: 34962 });
const aW = b.add(wts, 'VEC4', 5121, { target: 34962, normalized: true });
const aIdx = b.add(V < 65535 ? Uint16Array.from(mesh.idx) : mesh.idx, 'SCALAR', V < 65535 ? 5123 : 5125, { target: 34963 });
j.meshes.push({ name: 'wolf', primitives: [{ attributes: { POSITION: aPos, NORMAL: aNor, TEXCOORD_0: aUv, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: 0 }] });
// inverse bind matrices: the joints have identity rest rotation, so inverse(translate(rest world position))
const ibm = new Float32Array(J.length * 16);
J.forEach((_, i) => { new THREE.Matrix4().makeTranslation(-jp[i][0], -jp[i][1], -jp[i][2]).toArray(ibm, i * 16); });
j.skins.push({ inverseBindMatrices: b.add(ibm, 'MAT4', 5126), joints: J.map((_, i) => i + 1), skeleton: 1 });

// clips from the tiger
const tiger = readGlb(path.join(M, 'siberian_tiger.glb'));
const MAP = {}; J.forEach(jt => { if (jt.tiger) MAP[jt.name] = jt.tiger; });
const clips = retarget(tiger, { j }, MAP, { F: new THREE.Quaternion(), hips: { target: 'pelvis', tiger: 'DEF-pelvis', scale: (0.86 * S) / 0.83 }, scaleRot: { jaw: 0.8 } });
attachClips(j, b, clips);
const bin = b.finish();
writeGlb(path.join(M, 'wolf.glb'), j, bin);

const again = readGlb(path.join(M, 'wolf.glb'));
const nm = (n) => again.j.nodes.findIndex(x => x.name === n);
const feet = ['fpaw_L', 'fpaw_R', 'hpaw_L', 'hpaw_R'].map(nm);
const res = {}; for (const c of ['walk', 'trot', 'gallop']) res[c] = naturalSpeed(again.j, again.bin, c, feet, new THREE.Vector3(0, 0, 1), 1, 0.2);
console.log('wolf.glb', fs.statSync(path.join(M, 'wolf.glb')).size, 'bytes; verts', V, 'tris', mesh.idx.length / 3, 'natural speeds (m/s)', JSON.stringify(res));
