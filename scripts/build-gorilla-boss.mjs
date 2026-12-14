#!/usr/bin/env node
// Builds packages/client/public/models/boss/gorilla-boss.glb (and gorilla-boss-low.glb), the Saltwick island boss, from the Sketchfab download
// fantasy_creature_monster_gorilla_character.glb at the repo root (untouched, git-excluded; 84 MB, 20 meshes, 204 k triangles, 36 pictures,
// no skeleton, no animation). Despite the name it is not a gorilla: it is a six-armed, horned, ape-faced warlord with a snake's tail instead
// of legs, two humanoid arms ending in blade gauntlets and four scorpion-claw arms on a spiked carapace.
//   1. 12 of the 20 meshes are kept (the other 8 are loose chain loops, spikes and rings: ~130 k triangles); each part is welded and simplified
//      with meshoptimizer to its own budget (~34 k triangles in total; ~10 k for the low model);
//   2. the tail, which hangs straight down in the sculpt, is re-bent into a rest curve that rears from the waist and lies along the floor (every
//      vertex follows its tube), the blade gauntlets are turned so the blades point forward, everything is scaled to metres (the horn tip is at
//      about 6.2 m with the waist 2.25 m up: the tail rears), +Z forward, the floor at y = 0;
//   3. the ten colour pictures are packed into one 2048 px atlas (1024 px for the low model);
//   4. a 48-bone skeleton is laid inside him (scripts/lib/gorilla-boss-rig.mjs): root, hips, three spine bones, neck, head, jaw, the carapace,
//      nine tail bones, four loincloth flaps, two humanoid arms (clavicle, upper, fore, hand, fingers) and four claw arms (upper, fore, claw,
//      moving blade), weighted by the distance to the bone segments (a family per part so a claw never tugs on the chest);
//   5. the twelve clips are authored in scripts/lib/gorilla-boss-clips.mjs and baked as glTF animations.
// Usage: node scripts/build-gorilla-boss.mjs [--check]     (--check rebuilds in memory and compares byte for byte with the files on disk)
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { BinBuilder, readGlb } from './lib/glb-tools.mjs';
import { JOINTS, CHILDREN, skinWeights, STANDING_HEIGHT, COIL_HEIGHT } from './lib/gorilla-boss-rig.mjs';
import { ATLAS, atlasUv, bendTail, buildAtlas, compactPart, poseHands, readParts, simplifyPart, splitLongEdges, toMetres } from './lib/gorilla-boss-mesh.mjs';

const root = new URL('..', import.meta.url).pathname;
export const SRC = path.join(root, 'fantasy_creature_monster_gorilla_character.glb');
export const OUT_DIR = path.join(root, 'packages/client/public/models/boss');
export const OUTPUTS = [
  { file: 'gorilla-boss.glb', tier: 0, px: 2048 },
  { file: 'gorilla-boss-low.glb', tier: 1, px: 1024 },
];
/** Skin brightening of the (very dark) source pictures: gamma by texture index. */
export const LIFT = { 20: 1.25, 0: 1.1, 23: 1.15, 27: 1.15, 30: 1.15 };

const f32 = Math.fround;

export function glbBytes(json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const bp = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4, 0)]);
  const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bp.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.write('BIN\0', 4, 'latin1');
  return Buffer.concat([head, jh, js, bh, bp]);
}

/** The geometry of one tier, merged into one indexed mesh with skin weights (metres, bind pose). */
export async function buildGeometry(src, tier, px) {
  const parts = readParts(src.j, src.bin);
  const prepared = [];
  for (const raw0 of parts) {
    let pt = compactPart(raw0);
    if (pt.name === 'tail') { pt = bendTail(splitLongEdges(pt, 140, 3)); }
    else { if (pt.name === 'hands') pt = poseHands(pt); pt = toMetres(pt); }
    pt = await simplifyPart(pt, pt.tris[tier], pt.lockBorder ? ['LockBorder'] : []);
    pt = atlasUv(pt, px);
    prepared.push(pt);
  }
  const V = prepared.reduce((a, p) => a + p.pos.length / 3, 0);
  const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), uv = new Float32Array(V * 2), joints = new Uint8Array(V * 4), wts = new Uint8Array(V * 4);
  const idx = []; let o = 0; const counts = {};
  for (const pt of prepared) {
    const n = pt.pos.length / 3;
    pos.set(pt.pos, o * 3); nor.set(pt.nor, o * 3); uv.set(pt.uv, o * 2);
    for (let v = 0; v < n; v++) {
      const w = skinWeights(pt.name, [pt.pos[v * 3], pt.pos[v * 3 + 1], pt.pos[v * 3 + 2]]);
      let acc = 0;
      for (let k = 0; k < 4; k++) { const e = w[k]; joints[(o + v) * 4 + k] = e ? e.i : 0; wts[(o + v) * 4 + k] = e ? Math.round(e.w * 255) : 0; acc += wts[(o + v) * 4 + k]; }
      wts[(o + v) * 4] += 255 - acc;
    }
    for (let i = 0; i < pt.idx.length; i++) idx.push(pt.idx[i] + o);
    counts[pt.name] = pt.idx.length / 3; o += n;
  }
  for (let i = 0; i < pos.length; i++) pos[i] = f32(pos[i]);
  return { pos, nor, uv, joints, wts, idx: Uint32Array.from(idx), counts, parts: prepared };
}

/** Build one GLB (Buffer parts) for a tier. */
export async function buildBoss(src, { tier, px }) {
  const g = await buildGeometry(src, tier, px);
  const atlas = buildAtlas(src.j, src.bin, px, LIFT);
  const jp = JOINTS.map((jt) => jt.p);
  const j = { asset: { version: '2.0', generator: 'ahoy build-gorilla-boss.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
  j.nodes.push({ name: 'GorillaBoss', children: [1] });
  JOINTS.forEach((jt, i) => {
    const pp = jt.parent < 0 ? [0, 0, 0] : jp[jt.parent];
    const n = { name: jt.name, translation: [0, 1, 2].map((c) => +(jp[i][c] - pp[c]).toFixed(6)) };
    if (CHILDREN[i].length) n.children = CHILDREN[i].map((k) => k + 1);
    j.nodes.push(n);
  });
  const meshNode = j.nodes.length;
  j.nodes.push({ name: 'gorilla_boss', mesh: 0, skin: 0 });
  j.nodes[0].children.push(meshNode);
  const b = new BinBuilder(j, Buffer.alloc(0));
  { const pad = (4 - b.len % 4) % 4; if (pad) { b.chunks.push(Buffer.alloc(pad)); b.len += pad; } j.bufferViews.push({ buffer: 0, byteOffset: b.len, byteLength: atlas.jpg.length }); b.chunks.push(atlas.jpg); b.len += atlas.jpg.length; }
  j.images.push({ bufferView: j.bufferViews.length - 1, mimeType: 'image/jpeg' });
  j.textures.push({ sampler: 0, source: 0 });
  j.materials.push({ name: 'gorilla_boss', doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.85 } });
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < g.pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], g.pos[i + c]); mx[c] = Math.max(mx[c], g.pos[i + c]); }
  const aPos = b.add(g.pos, 'VEC3', 5126, { target: 34962, min: mn, max: mx });
  const aNor = b.add(g.nor, 'VEC3', 5126, { target: 34962 });
  const aUv = b.add(g.uv, 'VEC2', 5126, { target: 34962 });
  const aJ = b.add(g.joints, 'VEC4', 5121, { target: 34962 });
  const aW = b.add(g.wts, 'VEC4', 5121, { target: 34962, normalized: true });
  const aIdx = b.add(Uint16Array.from(g.idx), 'SCALAR', 5123, { target: 34963 });
  j.meshes.push({ name: 'gorilla_boss', primitives: [{ attributes: { POSITION: aPos, NORMAL: aNor, TEXCOORD_0: aUv, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: 0 }] });
  const ibm = new Float32Array(JOINTS.length * 16);
  JOINTS.forEach((_, i) => new THREE.Matrix4().makeTranslation(-jp[i][0], -jp[i][1], -jp[i][2]).toArray(ibm, i * 16));
  j.skins.push({ inverseBindMatrices: b.add(ibm, 'MAT4', 5126), joints: JOINTS.map((_, i) => i + 1), skeleton: 1 });
  j.animations = [];
  let clipInfo = [];
  try {
    const { addClips } = await import('./lib/gorilla-boss-clips.mjs');
    clipInfo = addClips(j, b, g);
  } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
  const bin = b.finish();
  return { j, bin, tris: g.idx.length / 3, verts: g.pos.length / 3, counts: g.counts, geometry: g, alphaStats: atlas.alphaStats, clipInfo };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const check = process.argv.includes('--check');
  if (!fs.existsSync(SRC)) {
    if (check) { console.log('gorilla-boss --check: the source model is not present (it is git-excluded), nothing to compare'); process.exit(0); }
    console.log(`gorilla-boss: ${SRC} is not present (it is git-excluded); skipping, the committed outputs in ${OUT_DIR} stay as they are`);
    process.exit(0);
  }
  const src = readGlb(SRC);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let bad = 0;
  for (const o of OUTPUTS) {
    const r = await buildBoss(src, o);
    const bytes = glbBytes(r.j, r.bin), file = path.join(OUT_DIR, o.file);
    if (check) {
      const same = fs.existsSync(file) && Buffer.compare(fs.readFileSync(file), bytes) === 0;
      console.log(`${o.file}: ${same ? 'up to date' : 'DIFFERENT from a fresh build'} (${bytes.length} bytes, ${r.tris} triangles)`);
      if (!same) bad++;
    } else {
      fs.writeFileSync(file, bytes);
      console.log(`${o.file}: ${bytes.length} bytes, ${r.verts} vertices, ${r.tris} triangles, ${JOINTS.length} bones, atlas ${o.px} px, standing ${STANDING_HEIGHT.toFixed(2)} m (waist ${COIL_HEIGHT} m), clips ${r.j.animations.map((a) => a.name).join('/') || 'none yet'}`);
      console.log('  parts', JSON.stringify(r.counts), 'transparent texel share', JSON.stringify(r.alphaStats));
    }
  }
  process.exit(bad ? 1 : 0);
}
