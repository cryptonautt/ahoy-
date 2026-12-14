#!/usr/bin/env node
// Builds packages/client/public/models/flora/flora.glb from the two tree files in the repository root:
//   gravel_rally_tree_pack_27_trees_3_seasons.glb         27 tree types in spring / summer / autumn (bark + leaf cards, textured)
//   siberian-tiger-rigged-animated-fur-amur 4/pine_forest_at_sunset.glb   a forest scene: ponderosa pines, seedlings, rocks, grass
// Neither file is copied whole (38 MB and 145 MB, 2.5 million triangles): a chosen set of trees is pulled out, each one
//   - baked to world space, turned to stand on y = 0, centred on its trunk and scaled to ONE unit tall (the game scales a tree to its height),
//   - split into bark and leaves (two materials: the leaf cards are alpha-tested pictures),
//   - made in three detail tiers (full, mid ~35 %, low ~14 % of the triangles; meshoptimizer),
//   - quantised (colour uint8, normal int8: KHR_mesh_quantization) so the whole file stays a few megabytes.
// Only the base-colour pictures are kept (the normal maps use a second uv set, and trees are seen from metres away).
//
// Contract read by packages/client/src/world/env-models.ts (parseFloraModels):
//   node  <id>            extras { kind: 'broadleaf' | 'pine', season }  children:
//   mesh  <id>_bark | <id>_leaves, and _mid / _low for the lighter tiers
// Usage: node scripts/build-flora.mjs [--pack file] [--forest file]
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readAccessor, readGlb, restWorlds, writeGlb, BinBuilder } from './lib/glb-tools.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const args = process.argv.slice(2);
const argv = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const PACK = path.resolve(argv('--pack', path.join(ROOT, 'gravel_rally_tree_pack_27_trees_3_seasons.glb')));
const FOREST = path.resolve(argv('--forest', path.join(ROOT, 'siberian-tiger-rigged-animated-fur-amur 4/pine_forest_at_sunset.glb')));
const OUT = path.join(ROOT, 'packages/client/public/models/flora/flora.glb');

/** What to take from the tree pack: [id, node name in the file, game kind]. */
const PACK_PICK = [
  ['beech_summer', 'Beech (summer)', 'broadleaf'], ['birch_summer', 'Birch (summer)', 'broadleaf'], ['oak_summer', 'Oak (summer)', 'broadleaf'],
  ['poplar_summer', 'Poplar (summer)', 'broadleaf'], ['plane_summer', 'Plane (summer)', 'broadleaf'], ['walnut_summer', 'Walnut (summer)', 'broadleaf'],
  ['fruit_summer', 'Fruit tree (summer)', 'broadleaf'], ['cypress_summer', 'Cypress (summer)', 'pine'],
  ['pine_summer', 'Pine (summer)', 'pine'], ['tallpine_summer', 'Tall black pine (summer)', 'pine'],
  ['oak_autumn', 'Oak (autumn)', 'broadleaf'], ['beech_autumn', 'Beech (autumn)', 'broadleaf'], ['birch_autumn', 'Birch (autumn)', 'broadleaf'], ['plane_autumn', 'Plane (autumn)', 'broadleaf'],
  ['birch_spring', 'Birch (spring)', 'broadleaf'], ['fruit_spring', 'Fruit tree (spring)', 'broadleaf'],
  ['bare_oak', 'Bare oak (spring)', 'broadleaf'], ['dead_pine', 'Dead pine (spring)', 'pine'],
];
const TIERS = { full: 1, mid: 0.35, low: 0.14 };
const TARGET_FULL = 5000;      // the heaviest tiers are cut to this many triangles (the willow-class trees, the ponderosas)

await MeshoptSimplifier.ready;

// ───────── reading ─────────
const colorOf = (j, bin, acc) => {
  const a = readAccessor(j, bin, acc), norm = j.accessors[acc].normalized, d = a.data, div = d instanceof Uint8Array ? 255 : d instanceof Uint16Array ? 65535 : 1;
  const out = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = norm || div > 1 ? d[i * a.n + c] / div : d[i * a.n + c];
  return out;
};
/** A mesh node as world-space arrays (position, normal, uv, colour?, indices). */
function worldMesh(file, nodeIdx) {
  const { j, bin, worlds } = file, node = j.nodes[nodeIdx], prim = j.meshes[node.mesh].primitives[0], M = worlds[nodeIdx];
  const pos = readAccessor(j, bin, prim.attributes.POSITION).data, nor = prim.attributes.NORMAL !== undefined ? readAccessor(j, bin, prim.attributes.NORMAL).data : null;
  const uv = readAccessor(j, bin, prim.attributes.TEXCOORD_0).data;
  const col = prim.attributes.COLOR_0 !== undefined ? colorOf(j, bin, prim.attributes.COLOR_0) : null;
  const idx = prim.indices !== undefined ? readAccessor(j, bin, prim.indices).data : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const P = new Float32Array(pos.length), N = new Float32Array(pos.length), v = new THREE.Vector3(), n3 = new THREE.Matrix3().getNormalMatrix(M);
  for (let i = 0; i < pos.length / 3; i++) {
    v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(M); P.set([v.x, v.y, v.z], i * 3);
    if (nor) { v.set(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]).applyMatrix3(n3).normalize(); N.set([v.x, v.y, v.z], i * 3); } else N.set([0, 1, 0], i * 3);
  }
  return { pos: P, nor: N, uv: Float32Array.from(uv), col, idx: Uint32Array.from(idx), material: prim.material };
}
function open(fileName) {
  const { j, bin } = readGlb(fileName);
  const nodes = j.nodes, worldsM = restWorlds(nodes);    // THREE.Matrix4 per node
  return { j, bin, worlds: worldsM, name: path.basename(fileName) };
}
const meshKids = (j, i) => { const out = []; const walk = (k) => { const n = j.nodes[k]; if (n.mesh !== undefined) out.push(k); (n.children ?? []).forEach(walk); }; walk(i); return out; };

// ───────── shaping ─────────
/** Stand a tree (list of parts) on y = 0, centre it on its trunk, make it one unit tall. Returns the scale used. */
function normalise(parts) {
  let minY = 1e9, maxY = -1e9;
  for (const p of parts) for (let i = 1; i < p.pos.length; i += 3) { minY = Math.min(minY, p.pos[i]); maxY = Math.max(maxY, p.pos[i]); }
  const H = maxY - minY;
  // trunk centre = mean of the vertices of the first (bark) part in its lowest 5 %
  let cx = 0, cz = 0, n = 0;
  const base = parts[0];
  for (let i = 0; i < base.pos.length / 3; i++) if (base.pos[i * 3 + 1] < minY + 0.05 * H) { cx += base.pos[i * 3]; cz += base.pos[i * 3 + 2]; n++; }
  cx /= n || 1; cz /= n || 1;
  for (const p of parts) for (let i = 0; i < p.pos.length / 3; i++) { p.pos[i * 3] = (p.pos[i * 3] - cx) / H; p.pos[i * 3 + 1] = (p.pos[i * 3 + 1] - minY) / H; p.pos[i * 3 + 2] = (p.pos[i * 3 + 2] - cz) / H; }
  return H;
}
function compactMesh(m, idx) {
  const map = new Map(), P = [], N = [], U = [], C = [], I = [];
  for (let k = 0; k < idx.length; k++) {
    const v = idx[k]; let o = map.get(v);
    if (o === undefined) { o = map.size; map.set(v, o); P.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]); N.push(m.nor[v * 3], m.nor[v * 3 + 1], m.nor[v * 3 + 2]); U.push(m.uv[v * 2], m.uv[v * 2 + 1]); if (m.col) C.push(m.col[v * 3], m.col[v * 3 + 1], m.col[v * 3 + 2]); }
    I.push(o);
  }
  return { pos: Float32Array.from(P), nor: Float32Array.from(N), uv: Float32Array.from(U), col: m.col ? Float32Array.from(C) : null, idx: Uint32Array.from(I), material: m.material };
}
/** Reduce a part to a fraction of its triangles (never below `minTris`); leaf cards use the sloppy simplifier for the light tiers. */
function reduce(m, tris, sloppy) {
  const want = Math.max(24, Math.round(tris)) * 3;
  if (m.idx.length <= want) return compactMesh(m, m.idx);
  const attr = new Float32Array((m.pos.length / 3) * 5);
  for (let i = 0; i < m.pos.length / 3; i++) { attr.set([m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2], m.uv[i * 2], m.uv[i * 2 + 1]], i * 5); }
  let out;
  if (sloppy) out = MeshoptSimplifier.simplifySloppy(m.idx, m.pos, 3, null, want, 0.3)[0];
  else {
    out = MeshoptSimplifier.simplifyWithAttributes(m.idx, m.pos, 3, attr, 5, [0.8, 0.8, 0.8, 0.5, 0.5], null, want, 0.5, [])[0];
    if (out.length > want * 1.6) out = MeshoptSimplifier.simplifySloppy(out, m.pos, 3, null, want, 0.3)[0];
  }
  return compactMesh(m, out);
}

// ───────── writing ─────────
const out = { asset: { version: '2.0', generator: 'ahoy build-flora.mjs' }, extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'], scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }], accessors: [], bufferViews: [], buffers: [] };
const bin = new BinBuilder(out, Buffer.alloc(0));
const matMap = new Map(), imgMap = new Map();

/** Scale a picture down to 512 px (ffmpeg, if it can be found; else the picture is kept as it is). */
function shrinkPicture(data, mime) {
  const ff = process.env.FFMPEG || spawnSync('python3', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  if (!ff || !fs.existsSync(ff)) { console.warn('ffmpeg not found: keeping a big picture as it is (set FFMPEG=/path/to/ffmpeg)'); return data; }
  const ext = mime === 'image/png' ? 'png' : 'jpg', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flora-')), src = path.join(dir, 'in.' + ext), dst = path.join(dir, 'out.' + ext);
  fs.writeFileSync(src, data);
  const r = spawnSync(ff, ['-y', '-loglevel', 'error', '-i', src, '-vf', 'scale=512:512:flags=area', ...(ext === 'jpg' ? ['-q:v', '4'] : []), dst]);
  const small = r.status === 0 && fs.existsSync(dst) ? fs.readFileSync(dst) : data;
  fs.rmSync(dir, { recursive: true, force: true });
  return small.length < data.length ? small : data;
}

/** Copy a source material (name, base-colour picture, alpha mode) into the output; one output material per source material and file. */
function useMaterial(file, mi) {
  const key = file.name + ':' + mi;
  if (matMap.has(key)) return matMap.get(key);
  const src = file.j.materials[mi], pbr = src.pbrMetallicRoughness ?? {};
  const mat = { name: src.name.replace(/[^\w.-]+/g, '_').slice(0, 32), pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: pbr.roughnessFactor ?? 0.9, baseColorFactor: pbr.baseColorFactor ?? [1, 1, 1, 1] } };
  if (pbr.baseColorTexture) {
    const ti = pbr.baseColorTexture.index, srcImg = file.j.textures[ti].source, ik = file.name + ':img' + srcImg;
    if (!imgMap.has(ik)) {
      const im = file.j.images[srcImg], bv = file.j.bufferViews[im.bufferView];
      let data = file.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      if (data.length > 600_000) data = shrinkPicture(data, im.mimeType);    // the forest scene's 1024 px pictures: trees are seen from metres away
      const pad = (4 - bin.len % 4) % 4; if (pad) { bin.chunks.push(Buffer.alloc(pad)); bin.len += pad; }
      out.bufferViews.push({ buffer: 0, byteOffset: bin.len, byteLength: data.length }); bin.chunks.push(Buffer.from(data)); bin.len += data.length;
      out.images.push({ bufferView: out.bufferViews.length - 1, mimeType: im.mimeType });
      out.textures.push({ sampler: 0, source: out.images.length - 1 }); imgMap.set(ik, out.textures.length - 1);
    }
    mat.pbrMetallicRoughness.baseColorTexture = { index: imgMap.get(ik) };
  }
  if (src.alphaMode === 'MASK') { mat.alphaMode = 'MASK'; mat.alphaCutoff = src.alphaCutoff ?? 0.5; }
  if (src.doubleSided) mat.doubleSided = true;
  out.materials.push(mat); matMap.set(key, out.materials.length - 1);
  return out.materials.length - 1;
}
function addMesh(name, m, material) {
  if (m.pos.length / 3 > 65535) throw new Error(`${name}: ${m.pos.length / 3} vertices does not fit uint16 indices`);
  const nv = m.pos.length / 3, mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = 0; i < nv; i++) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], m.pos[i * 3 + c]); mx[c] = Math.max(mx[c], m.pos[i * 3 + c]); }
  const nor = new Int8Array(nv * 4); for (let i = 0; i < nv; i++) for (let c = 0; c < 3; c++) nor[i * 4 + c] = Math.round(Math.max(-1, Math.min(1, m.nor[i * 3 + c])) * 127);
  const attrs = {
    POSITION: bin.add(m.pos, 'VEC3', 5126, { target: 34962, min: mn, max: mx }),
    NORMAL: bin.add(nor, 'VEC3', 5120, { target: 34962, normalized: true }),
    TEXCOORD_0: bin.add(m.uv, 'VEC2', 5126, { target: 34962 }),   // bark uv tile past 0..1, so they stay float
  };
  // the int8 normal is a 3-byte element padded to 4: declare the stride on its view
  out.bufferViews[out.accessors[attrs.NORMAL].bufferView].byteStride = 4;
  out.accessors[attrs.NORMAL].count = nv;      // BinBuilder counted the padded bytes as three-component elements
  if (m.col) { const c8 = new Uint8Array(nv * 4).fill(255); for (let i = 0; i < nv; i++) for (let c = 0; c < 3; c++) c8[i * 4 + c] = Math.round(Math.max(0, Math.min(1, m.col[i * 3 + c])) * 255); attrs.COLOR_0 = bin.add(c8, 'VEC4', 5121, { target: 34962, normalized: true }); }
  const indices = bin.add(Uint16Array.from(m.idx), 'SCALAR', 5123, { target: 34963 });
  out.meshes.push({ primitives: [{ attributes: attrs, indices, material }] });   // unnamed: GLTFLoader would rename a node that shares its mesh's name (x_1)
  return out.meshes.length - 1;
}

const report = [];
/** Add one tree: its parts (bark first) at every tier as meshes under one node. */
function addTree(id, kind, season, file, partNodes) {
  const parts = partNodes.map(i => worldMesh(file, i));
  const H = normalise(parts);
  const children = [];
  const fullTris = parts.reduce((s, p) => s + p.idx.length / 3, 0), fullTarget = Math.min(fullTris, TARGET_FULL);
  const tri = {};
  for (const [tier, frac] of Object.entries(TIERS)) {
    const target = frac * fullTarget;                  // the lighter tiers are fractions of what the full tier ended up as
    const total = fullTris;
    parts.forEach((p, k) => {
      const share = (p.idx.length / 3) / total;
      const r = reduce(p, target * share, false);
      const mat = useMaterial(file, p.material);
      const mesh = addMesh(`${id}_${k === 0 ? 'bark' : 'leaves'}${tier === 'full' ? '' : '_' + tier}`, r, mat);
      children.push(out.nodes.length + 1 + children.length - 0);   // placeholder, fixed below
      tri[tier] = (tri[tier] ?? 0) + r.idx.length / 3;
      children[children.length - 1] = { mesh, name: `${id}_${k === 0 ? 'bark' : 'leaves'}${tier === 'full' ? '' : '_' + tier}` };
    });
  }
  const parent = out.nodes.length;
  out.nodes.push({ name: id, extras: { kind, season, height: +H.toFixed(3) }, children: [] });
  for (const c of children) { out.nodes.push({ name: c.name, mesh: c.mesh }); out.nodes[parent].children.push(out.nodes.length - 1); }
  out.scenes[0].nodes.push(parent);
  report.push(`${id.padEnd(16)} ${kind.padEnd(9)} H=${H.toFixed(1).padStart(6)}  tris full ${tri.full}  mid ${tri.mid}  low ${tri.low}`);
}

// ───────── the tree pack ─────────
const pack = open(PACK);
const packNode = (name) => pack.j.nodes.findIndex(n => (n.name ?? '').startsWith(name + '_') && /\)_\d+$/.test(n.name));
for (const [id, name, kind] of PACK_PICK) {
  const ni = packNode(name);
  if (ni < 0) throw new Error(`tree pack has no node "${name}"`);
  const kids = meshKids(pack.j, ni);
  // bark first (its material name starts with bark), then leaves
  kids.sort((a, b) => (pack.j.materials[pack.j.meshes[pack.j.nodes[a].mesh].primitives[0].material].name.startsWith('bark') ? 0 : 1) - (pack.j.materials[pack.j.meshes[pack.j.nodes[b].mesh].primitives[0].material].name.startsWith('bark') ? 0 : 1));
  addTree(id, kind, /\((\w+)\)/.exec(name)[1], pack, kids);
}
// ───────── the pine forest: the three ponderosas, and a seedling ─────────
const forest = open(FOREST);
const fnode = (name) => forest.j.nodes.findIndex(n => n.name === name);
for (const [id, a, b] of [['ponderosa_a', 'FlorasynthTree_branches_7', 'FlorasynthTree_foliage_8'], ['ponderosa_b', 'FlorasynthTree.001_branches_2', 'FlorasynthTree.001_foliage_3'], ['ponderosa_c', 'FlorasynthTree.002_branches_5', 'FlorasynthTree.002_foliage_6']]) {
  const ia = fnode(a), ib = fnode(b);
  if (ia < 0 || ib < 0) throw new Error(`pine forest has no ${a} / ${b}`);
  addTree(id, 'pine', 'summer', forest, [...meshKids(forest.j, ia), ...meshKids(forest.j, ib)]);
}
const seedA = forest.j.nodes.findIndex(n => (n.name ?? '').startsWith('Ponderosa Pine seedling_branches'));
const seedB = forest.j.nodes.findIndex((n, i) => i > seedA && (n.name ?? '').startsWith('Ponderosa Pine seedling_foliage'));
if (seedA >= 0 && seedB >= 0) addTree('ponderosa_young', 'pine', 'summer', forest, [...meshKids(forest.j, seedA), ...meshKids(forest.j, seedB)]);

const binOut = bin.finish();
fs.mkdirSync(path.dirname(OUT), { recursive: true });
writeGlb(OUT, out, binOut);
console.log(report.join('\n'));
console.log(`\n${out.scenes[0].nodes.length} trees, ${out.meshes.length} meshes, ${out.materials.length} materials, ${out.images.length} pictures -> ${(fs.statSync(OUT).size / 1e6).toFixed(2)} MB  ${path.relative(ROOT, OUT)}`);
