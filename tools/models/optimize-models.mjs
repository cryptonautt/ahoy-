// Offline optimiser for the source models in incoming-models/ (characters, animals, buildings, ships, trees, props).
//
//   cd tools/ships && npm install          # once: this script shares that folder's node_modules (see ../models/node_modules link)
//   cd ../models && node optimize-models.mjs            # everything
//   node optimize-models.mjs characters ships           # only some groups
//   node optimize-models.mjs wolf banyan                # only some models (ids below)
//
// Reads the untouched originals (up to 148 MB and 2.5 M triangles each) and writes web-ready copies to
// packages/client/public/models/world/<group>/<id>.glb: joined, simplified (meshoptimizer), base-colour texture only,
// WebP, EXT_meshopt_compression. The client loads them through world/model-library.ts, which registers the decoder,
// measures each model and scales it to the size the game wants, so nothing here needs to normalise units or origins.
//
// Rigged models (characters-animated, animals-animated) keep their skeleton and clips. Rigged SHIPS are baked to their
// rest pose (the game furls nothing on them). The nature pack is cut into three files: the forest's trees (three detail
// tiers, split into trunk and leaves by colour) and the undergrowth scatter.
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join as pathJoin, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, Logger, NodeIO, PropertyType, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, flatten, join, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const SRC = pathJoin(repo, 'incoming-models');
const OUT = pathJoin(repo, 'packages', 'client', 'public', 'models', 'world');

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await MeshoptSimplifier.ready;

// ───────── Recipes ─────────
// tris: triangle target. tex: longest texture side (px). drop: node-name pattern removed before anything else.
// colors: the texture is baked into vertex colours and dropped. Scanned / generated models are a patchwork of thousands of
//   tiny UV islands: they cannot be simplified far with their UVs intact (the careful pass stops at ~10x the budget, the
//   sloppy pass smears the atlas). Sampled at the source's millions of vertices and welded by position, they simplify
//   cleanly and match the game's vertex-coloured look. flat: no normals in the file (the loader shades the faces flat).
// Up to 34 villagers are on screen at once (settlements.ts VILLAGER_CAP): 4.5 k triangles each keeps a village near 150 k.
const RIGGED = { tris: 4500, tex: 512 };
const MODELS = {
  characters: {
    crimson_pirate: { src: 'characters-animated/crimson_pirate_the_rain_duelist.glb', rigged: true, ...RIGGED },
    dwarf_runesmith: { src: 'characters-animated/dwarven_runesmith_with_rune_war_hammer.glb', rigged: true, ...RIGGED },
    goblin_scavenger: { src: 'characters-animated/goblin_scavenger_with_pot_helmet.glb', rigged: true, ...RIGGED },
    bounty_hunter: { src: 'characters-animated/grim_bounty_hunter_dark_fantasy_manhunter.glb', rigged: true, ...RIGGED },
    harbour_cutthroat: { src: 'characters-animated/harbour_cutthroat_iron_hook_brigand.glb', rigged: true, ...RIGGED },
    crimson_warlord: { src: 'characters-animated/low_poly_crimson_warlord.glb', rigged: true, ...RIGGED },
    minotaur: { src: 'characters-animated/minotaur_warrior_with_labrys_axe.glb', rigged: true, ...RIGGED },
    mercenary_captain: { src: 'characters-animated/scarred_mercenary_captain_looted_armor.glb', rigged: true, ...RIGGED },
    sellsword: { src: 'characters-animated/sellsword_duelist_rapier_and_buckler.glb', rigged: true, ...RIGGED },
  },
  creatures: {
    dog_warrior: { src: 'characters-static/dog_warrior.glb', tris: 5000, tex: 512 },
    female_spirit: { src: 'characters-static/female_spirit.glb', tris: 7000, colors: true },
    orc_warchief: { src: 'characters-static/orc_warchief_with_iron_crown_and_cleaver.glb', tris: 7000, colors: true },
    guardian_angel: { src: 'characters-static/rhythm_guardian_angel.glb', tris: 7000, tex: 512 },
    orc_brute: { src: 'characters-static/skull_belted_orc_brute.glb', tris: 7000, colors: true },
    varkhen: { src: 'characters-static/varkhen_the_obsidian_oathbreaker.glb', tris: 7000, tex: 512 },
  },
  animals: {
    deer: { src: 'animals-animated/male_deer_animal.glb', rigged: true, tris: 3500, tex: 512 },
    wolf: { src: 'animals-animated/midium_poly_wolf_animal.glb', rigged: true, tris: 4500, colors: true },
    donkey: { src: 'animals-static/donkey_standing.glb', tris: 4500, colors: true },
    elephant: { src: 'animals-static/giant_elephant.glb', tris: 7000, colors: true },
    highland_cattle: { src: 'animals-static/highland_cattle_standing.glb', tris: 4500, colors: true },
    chital: { src: 'animals-static/low_poly_chital_deer.glb', tris: 3500, tex: 512 },
  },
  buildings: {
    rusty_house_a: { src: 'buildings/rusty_roof_wooden_house.glb', tris: 5000, colors: true, flat: true },
    rusty_house_b: { src: 'buildings/wooden_house_with_rusty_roof.glb', tris: 5000, colors: true, flat: true },
    rusty_house_c: { src: 'buildings/wooden_with_rusty_roof_house.glb', tris: 5000, colors: true, flat: true },
    // CC-BY-NC-4.0: non-commercial only (incoming-models/CREDITS.md). Remove this line and the file for a commercial build.
    prehistoric_house: { src: 'buildings/prehistoric_house_asparn.glb', tris: 8000, colors: true },
    tree_house: { src: 'buildings/tree_house.glb', tris: 40000, tex: 512, drop: /^Sphere/ },
  },
  props: {
    meat_rail: { src: 'props/butcher_meat_hook_rail_cured_ham_sausages.glb', tris: 3000, colors: true },
  },
  ships: {
    pirate_galleon: { src: 'ships/pirate_ship.glb', tris: 42000, tex: 512, bake: true, error: 0.004 },
    black_corsair: { src: 'ships/pirate_ship_1.glb', tris: 26000, tex: 512, bake: true, error: 0.004 },
    pinnace: { src: 'ships/pirate_ship_rigged.glb', tris: 42000, tex: 1024, bake: true, error: 0.004 },
  },
  trees: {
    banyan: { src: 'trees/big_banyan_tree.glb', tris: 20000, tex: 512, tree: true, colors: true },
    old_tree: { src: 'trees/low_poly_big_old_tree.glb', tris: 9000, tex: 512, tree: true, colors: true },
  },
};

// ───────── Helpers ─────────

const primTris = (p) => (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
function tris(doc) { let n = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) n += primTris(p); return Math.round(n); }
const mb = (b) => (b / 1048576).toFixed(2) + ' MB';
const r3 = (v) => v.map((x) => Math.round(x * 1000) / 1000);

function mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; }

/** Skinned meshes → plain meshes in their rest pose (world space), so they can be joined and simplified like the rest. */
function bakeSkins(doc) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  let baked = 0;
  for (const node of doc.getRoot().listNodes()) {
    const skin = node.getSkin(), mesh = node.getMesh();
    if (!skin || !mesh) continue;
    const joints = skin.listJoints(), ibm = skin.getInverseBindMatrices();
    const mats = joints.map((j, i) => { const inv = new Array(16); if (ibm) ibm.getElement(i, inv); else inv.splice(0, 16, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1); return mul(j.getWorldMatrix(), inv); });
    const copy = mesh.clone();
    for (const p of copy.listPrimitives()) {
      const pos = p.getAttribute('POSITION').clone(), nor = p.getAttribute('NORMAL')?.clone();
      const J = p.getAttribute('JOINTS_0'), Wt = p.getAttribute('WEIGHTS_0');
      const v = [0, 0, 0], n = [0, 0, 0], j = [0, 0, 0, 0], w = [0, 0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v); J.getElement(i, j); Wt.getElement(i, w); if (nor) nor.getElement(i, n);
        const sum = w[0] + w[1] + w[2] + w[3] || 1;
        let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0;
        for (let k = 0; k < 4; k++) {
          if (!w[k]) continue;
          const m = mats[j[k]], f = w[k] / sum;
          x += f * (m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12]); y += f * (m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13]); z += f * (m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]);
          nx += f * (m[0] * n[0] + m[4] * n[1] + m[8] * n[2]); ny += f * (m[1] * n[0] + m[5] * n[1] + m[9] * n[2]); nz += f * (m[2] * n[0] + m[6] * n[1] + m[10] * n[2]);
        }
        pos.setElement(i, [x, y, z]);
        if (nor) { const l = Math.hypot(nx, ny, nz) || 1; nor.setElement(i, [nx / l, ny / l, nz / l]); }
      }
      p.setAttribute('POSITION', pos); if (nor) p.setAttribute('NORMAL', nor);
      p.setAttribute('JOINTS_0', null); p.setAttribute('WEIGHTS_0', null);
    }
    // A skinned mesh ignores its own node transform: the baked copy lives at the scene root.
    const out = doc.createNode(node.getName()).setMesh(copy);
    scene.addChild(out);
    node.setMesh(null).setSkin(null);
    baked++;
  }
  for (const s of doc.getRoot().listSkins()) s.dispose();
  for (const a of doc.getRoot().listAnimations()) a.dispose();
  return baked;
}

/** Keep the base colour (texture and factor) only: the game is lit simply and has no environment map for PBR maps. */
function plainMaterials(doc, { roughness = 0.9 } = {}) {
  for (const m of doc.getRoot().listMaterials()) {
    m.setNormalTexture(null).setOcclusionTexture(null).setMetallicRoughnessTexture(null).setEmissiveTexture(null);
    m.setMetallicFactor(0).setRoughnessFactor(roughness).setEmissiveFactor([0, 0, 0]);
    for (const ext of m.listExtensions()) ext.dispose();
    // BLEND sorts badly on instanced scenery: cut-out instead.
    if (m.getAlphaMode() === 'BLEND') m.setAlphaMode('MASK').setAlphaCutoff(0.4);
  }
  // The base colour may read any UV set (generated models use TEXCOORD_1 or _2): make it TEXCOORD_0 and drop the rest.
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const set = p.getMaterial()?.getBaseColorTextureInfo()?.getTexCoord() ?? 0;
    if (set > 0 && p.getAttribute(`TEXCOORD_${set}`)) p.setAttribute('TEXCOORD_0', p.getAttribute(`TEXCOORD_${set}`));
    p.setAttribute('TANGENT', null);
    for (let k = 1; k < 8; k++) p.setAttribute(`TEXCOORD_${k}`, null);
  }
  for (const m of doc.getRoot().listMaterials()) m.getBaseColorTextureInfo()?.setTexCoord(0);
}

/**
 * Simplify every primitive toward `target` triangles in all. First the careful pass (keeps UV seams and silhouettes);
 * scanned / generated meshes are a patchwork of UV islands that refuses to collapse, so whatever is still well over
 * the target goes through the sloppy pass (position only). Vertices are reused, so UVs and skin weights survive.
 */
function simplifyTo(doc, target, error, { keepCutouts = false } = {}) {
  // Leaf cards (cut-out materials) are loose quads: simplifying tears them apart, so a tree keeps them all.
  const skip = (p) => keepCutouts && p.getMaterial()?.getAlphaMode() !== 'OPAQUE';
  let fixed = 0, total = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) { if (skip(p)) fixed += primTris(p); else total += primTris(p); }
  target = Math.max(100, target - fixed);
  if (total <= target) return;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const I = p.getIndices(), P = p.getAttribute('POSITION');
    if (!I || p.getMode() !== 4 || skip(p)) continue;
    const want = Math.max(4, Math.floor(primTris(p) * target / total));
    const pos = new Float32Array(P.getCount() * 3), v = [0, 0, 0];
    for (let i = 0; i < P.getCount(); i++) { P.getElement(i, v); pos[i * 3] = v[0]; pos[i * 3 + 1] = v[1]; pos[i * 3 + 2] = v[2]; }
    let [out] = MeshoptSimplifier.simplify(new Uint32Array(I.getArray()), pos, 3, want * 3, error);
    if (out.length / 3 > want * 1.35) {
      const [s] = MeshoptSimplifier.simplifySloppy(out, pos, 3, null, want * 3, 0.5);
      if (s.length >= 12) out = s;
      console.warn(`   ! ${p.getMaterial()?.getName()}: sloppy pass used (UVs may smear): consider colors: true`);
    }
    p.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(I.getBuffer()));
    compactPrimitive(p);
  }
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Texture → vertex colours, then weld by position (colours averaged; the first vertex's other attributes are kept, so a
 * skinned mesh keeps its joints and weights), simplify with the colours as attributes, and rebuild smooth normals.
 */
async function bakeColorsAndSimplify(doc, target, { flat = false, keepCutouts = false } = {}) {
  const skip = (p) => keepCutouts && p.getMaterial()?.getAlphaMode() !== 'OPAQUE';
  let total = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) { if (skip(p)) target -= primTris(p); else total += primTris(p); }
  target = Math.max(500, target);
  const bakedMats = new Set();
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    if (skip(p)) continue;
    bakedMats.add(p.getMaterial());
    const mat = p.getMaterial(), tex = mat?.getBaseColorTexture(), factor = mat?.getBaseColorFactor() ?? [1, 1, 1, 1];
    const P = p.getAttribute('POSITION'), UV = p.getAttribute('TEXCOORD_0'), I = p.getIndices();
    const n = P.getCount();
    let img = null;
    if (tex && UV) { const r = await sharp(Buffer.from(tex.getImage())).resize(2048, 2048, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true }); img = { data: r.data, w: r.info.width, h: r.info.height, ch: r.info.channels }; }
    // Weld by position.
    const b = { min: P.getMin([]), max: P.getMax([]) }, ext = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) || 1, q = 20000 / ext;
    const remap = new Uint32Array(n), first = [], sum = [], cnt = [], key = new Map(), v = [0, 0, 0], uv = [0, 0];
    for (let i = 0; i < n; i++) {
      P.getElement(i, v);
      const k = `${Math.round(v[0] * q)},${Math.round(v[1] * q)},${Math.round(v[2] * q)}`;
      let j = key.get(k);
      if (j === undefined) { j = first.length; key.set(k, j); first.push(i); sum.push(0, 0, 0); cnt.push(0); }
      remap[i] = j;
      let r = factor[0], g = factor[1], bl = factor[2];
      if (img) {
        UV.getElement(i, uv);
        const x = Math.min(img.w - 1, Math.max(0, Math.floor((uv[0] - Math.floor(uv[0])) * img.w))), y = Math.min(img.h - 1, Math.max(0, Math.floor((uv[1] - Math.floor(uv[1])) * img.h))), o = (y * img.w + x) * img.ch;
        r *= srgbToLinear(img.data[o] / 255); g *= srgbToLinear(img.data[o + 1] / 255); bl *= srgbToLinear(img.data[o + 2] / 255);
      }
      sum[j * 3] += r; sum[j * 3 + 1] += g; sum[j * 3 + 2] += bl; cnt[j]++;
    }
    const m = first.length, pos = new Float32Array(m * 3), col = new Float32Array(m * 3);
    for (let j = 0; j < m; j++) { P.getElement(first[j], v); pos.set(v, j * 3); for (let c = 0; c < 3; c++) col[j * 3 + c] = sum[j * 3 + c] / cnt[j]; }
    const src = I ? I.getArray() : null, nIdx = I ? I.getCount() : n, idx = [];
    for (let t = 0; t < nIdx; t += 3) { const a = remap[src ? src[t] : t], bb = remap[src ? src[t + 1] : t + 1], c = remap[src ? src[t + 2] : t + 2]; if (a !== bb && bb !== c && a !== c) idx.push(a, bb, c); }
    const want = Math.max(12, Math.floor(primTris(p) * target / total)) * 3;
    let [out] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(idx), pos, 3, col, 3, [0.4, 0.4, 0.4], null, want, 0.05);
    if (out.length > want * 1.35) { const [s2] = MeshoptSimplifier.simplifySloppy(out, pos, 3, null, want, 0.5); if (s2.length >= 12) out = s2; }
    // Compact to the vertices still used; smooth normals from the faces.
    const used = new Int32Array(m).fill(-1); let k = 0;
    for (const j of out) if (used[j] < 0) used[j] = k++;
    const oP = new Float32Array(k * 3), oC = new Uint16Array(k * 3), oN = new Float32Array(k * 3), oI = new Uint32Array(out.length), from = new Uint32Array(k);
    for (let j = 0; j < m; j++) { const u = used[j]; if (u < 0) continue; from[u] = first[j]; for (let c = 0; c < 3; c++) { oP[u * 3 + c] = pos[j * 3 + c]; oC[u * 3 + c] = Math.round(Math.min(1, Math.max(0, col[j * 3 + c])) * 65535); } }
    for (let t = 0; t < out.length; t += 3) {
      const a = used[out[t]], bb = used[out[t + 1]], c = used[out[t + 2]]; oI[t] = a; oI[t + 1] = bb; oI[t + 2] = c;
      const ux = oP[bb * 3] - oP[a * 3], uy = oP[bb * 3 + 1] - oP[a * 3 + 1], uz = oP[bb * 3 + 2] - oP[a * 3 + 2], wx = oP[c * 3] - oP[a * 3], wy = oP[c * 3 + 1] - oP[a * 3 + 1], wz = oP[c * 3 + 2] - oP[a * 3 + 2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      for (const e of [a, bb, c]) { oN[e * 3] += nx; oN[e * 3 + 1] += ny; oN[e * 3 + 2] += nz; }
    }
    for (let u = 0; u < k; u++) { const l = Math.hypot(oN[u * 3], oN[u * 3 + 1], oN[u * 3 + 2]) || 1; oN[u * 3] /= l; oN[u * 3 + 1] /= l; oN[u * 3 + 2] /= l; }
    const buf = P.getBuffer();
    // Skin attributes follow their vertex.
    for (const sem of ['JOINTS_0', 'WEIGHTS_0']) {
      const A = p.getAttribute(sem); if (!A) continue;
      const size = A.getElementSize(), arr = new (A.getArray().constructor)(k * size), e = [];
      for (let u = 0; u < k; u++) { A.getElement(from[u], e); arr.set(e.slice(0, size), u * size); }
      p.setAttribute(sem, doc.createAccessor().setType(A.getType()).setArray(arr).setNormalized(A.getNormalized()).setBuffer(buf));
    }
    for (const sem of p.listSemantics()) if (!['JOINTS_0', 'WEIGHTS_0'].includes(sem)) p.setAttribute(sem, null);
    p.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(oP).setBuffer(buf));
    p.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(oC).setNormalized(true).setBuffer(buf));
    if (!flat) p.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(oN).setBuffer(buf));
    p.setIndices(doc.createAccessor().setType('SCALAR').setArray(oI).setBuffer(buf));
  }
  for (const m of bakedMats) m?.setBaseColorTexture(null).setBaseColorFactor([1, 1, 1, 1]);
}

async function finish(doc, dst, { tex = 1024, level = 'medium' } = {}) {
  await doc.transform(prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [tex, tex], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level }));
  mkdirSync(dirname(dst), { recursive: true });
  await io.write(dst, doc);
}

async function optimise(group, id, r) {
  const src = pathJoin(SRC, r.src), dst = pathJoin(OUT, group, `${id}.glb`);
  const doc = await io.read(src);
  doc.setLogger(new Logger(Logger.Verbosity.SILENT));
  const before = { bytes: statSync(src).size, tris: tris(doc) };
  if (r.drop) for (const n of doc.getRoot().listNodes()) if (r.drop.test(n.getName())) n.dispose();
  if (r.bake) bakeSkins(doc);
  plainMaterials(doc);
  if (r.rigged) {
    // One skinned mesh: weld and simplify in place (joints and weights ride along with the vertices).
    await doc.transform(dedup(), weld());
  } else {
    await doc.transform(
      dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE, PropertyType.MATERIAL] }),
      prune(), flatten(), join({ keepNamed: false }), weld(),
    );
  }
  if (r.colors) await bakeColorsAndSimplify(doc, r.tris, { flat: r.flat, keepCutouts: r.tree });
  else simplifyTo(doc, r.tris, r.error ?? 0.03, { keepCutouts: r.tree });
  await finish(doc, dst, { tex: r.tex ?? 1024 });
  const b = getBounds(doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]);
  console.log(`${(group + '/' + id).padEnd(30)} ${mb(before.bytes).padStart(10)} → ${mb(statSync(dst).size).padStart(8)}   tris ${String(before.tris).padStart(8)} → ${String(tris(doc)).padStart(6)}   size ${r3([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]])}`);
}

// ───────── Nature pack: forest trees (three tiers) + undergrowth ─────────

/** The pack's assets by family: node name prefix → world-space triangles with per-face colours, feet at the origin. */
function packAssets(doc) {
  const out = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const m = /^([a-z]+)_([a-z_]+)_(\d+)_\d+$/.exec(node.getName());
    if (!m) continue;
    const child = node.listChildren().find((c) => c.getMesh());
    if (!child) continue;
    const pos = [], col = [];
    for (const p of child.getMesh().listPrimitives()) {
      const P = p.getAttribute('POSITION'), C = p.getAttribute('COLOR_0'), I = p.getIndices();
      const n = I ? I.getCount() : P.getCount(), v = [0, 0, 0], c = [1, 1, 1, 1];
      for (let i = 0; i < n; i++) { const k = I ? I.getScalar(i) : i; P.getElement(k, v); if (C) C.getElement(k, c); pos.push(v[0], v[1], v[2]); col.push(c[0], c[1], c[2]); }
    }
    let minY = Infinity, maxY = -Infinity, r = 0;
    for (let i = 0; i < pos.length; i += 3) { minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]); r = Math.max(r, Math.hypot(pos[i], pos[i + 2])); }
    for (let i = 1; i < pos.length; i += 3) pos[i] -= minY;
    const key = `${m[1]}_${m[2]}`;
    const list = out.get(key) ?? [];
    list.push({ name: node.getName(), n: Number(m[3]), pos, col, h: maxY - minY, r, tris: pos.length / 9 });
    out.set(key, list);
  }
  return out;
}

/** Weld by position + colour (the pack is flat-shaded: normals are rebuilt by the client), then simplify to `target` triangles. */
function simplifyFlat(pos, col, target, sloppy = true, error = 0.08) {
  const key = new Map(), P = [], C = [], idx = [];
  for (let i = 0; i < pos.length / 3; i++) {
    const k = `${pos[i * 3].toFixed(4)},${pos[i * 3 + 1].toFixed(4)},${pos[i * 3 + 2].toFixed(4)}|${col[i * 3].toFixed(2)},${col[i * 3 + 1].toFixed(2)},${col[i * 3 + 2].toFixed(2)}`;
    let v = key.get(k);
    if (v === undefined) { v = P.length / 3; key.set(k, v); P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); C.push(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]); }
    idx.push(v);
  }
  let indices = new Uint32Array(idx);
  if (target < indices.length / 3) {
    const [out] = MeshoptSimplifier.simplify(indices, new Float32Array(P), 3, Math.max(12, Math.floor(target) * 3), error);
    indices = out;
    // Flat low-poly crowns often refuse to collapse far enough across colour seams: the sloppy pass ignores topology.
    if (sloppy && indices.length / 3 > target * 1.6 && MeshoptSimplifier.simplifySloppy) {
      const [s] = MeshoptSimplifier.simplifySloppy(new Uint32Array(idx), new Float32Array(P), 3, null, Math.max(12, Math.floor(target) * 3), 0.2);
      if (s.length >= 12) indices = s;
    }
  }
  const oP = [], oC = [];
  for (const k of indices) { oP.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]); oC.push(C[k * 3], C[k * 3 + 1], C[k * 3 + 2]); }
  return { pos: oP, col: oC };
}

/** Foliage (green / blossom) or wood (brown / grey), from a face colour (linear RGB). */
function isFoliage(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max - min < 0.03) return false;                 // grey: bark, stone
  if (g >= r && g >= b) return true;                  // any green
  if (r > 0.5 && b > 0.3 && b > g * 0.9) return true; // pink blossom
  return false;                                       // brown
}

function addMesh(doc, scene, mat, name, pos, col, scale = 1) {
  if (!pos.length) return 0;
  const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const P = new Float32Array(pos.length); for (let i = 0; i < pos.length; i++) P[i] = pos[i] * scale;
  const C = new Uint8Array(col.length); for (let i = 0; i < col.length; i++) C[i] = Math.max(0, Math.min(255, Math.round(col[i] * 255)));
  const prim = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(P).setBuffer(buf))
    .setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(C).setNormalized(true).setBuffer(buf));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  return pos.length / 9;
}

/** `count` assets of a family spread over its sizes (smallest excluded: the pack's first entries are saplings). */
function spread(list, count, { minTris = 0, maxTris = Infinity } = {}) {
  const ok = list.filter((a) => a.tris >= minTris && a.tris <= maxTris).sort((a, b) => a.h - b.h);
  if (ok.length <= count) return ok;
  return Array.from({ length: count }, (_, i) => ok[Math.round(((i + 0.5) / count) * (ok.length - 1))]);
}

async function nature() {
  const src = pathJoin(SRC, 'trees/low_poly_nature_pack_1000_game_assets.glb');
  const pack = packAssets(await io.read(src));
  console.log(`nature pack families: ${[...pack].map(([k, v]) => `${k}(${v.length})`).join(' ')}`);

  // Forest trees, in the names world/env-models.ts parseTreeModels reads: <kind>_<n>_trunk|_leaves[_mid|_low], 1 unit tall.
  const KINDS = {
    broadleaf: [...spread(pack.get('tree_oak') ?? [], 4, { minTris: 900 }), ...spread(pack.get('tree_sakura') ?? [], 2, { minTris: 900 })],
    pine: spread(pack.get('tree_spruce') ?? [], 5, { minTris: 900 }),
    bush: [...spread(pack.get('shrub_azalea') ?? [], 2), ...spread(pack.get('shrub_boxwood') ?? [], 2), ...spread(pack.get('shrub_juniper') ?? [], 2)],
  };
  const TIERS = [['', 1], ['_mid', 0.4], ['_low', 0.12]];
  {
    const doc = new Document(); doc.createBuffer();
    const scene = doc.createScene('trees'); doc.getRoot().setDefaultScene(scene);
    const mat = doc.createMaterial('face_colors').setRoughnessFactor(1).setMetallicFactor(0);
    const rows = [];
    for (const [kind, list] of Object.entries(KINDS)) list.forEach((a, n) => {
      const counts = [];
      // Wood and foliage are split first and simplified apart: a trunk is a thin tube that the topology-blind pass
      // (needed for the lumpy crowns) would collapse to nothing, leaving the crown floating over a stump.
      const wood = { pos: [], col: [] }, crown = { pos: [], col: [] };
      for (let t = 0; t < a.pos.length / 9; t++) {
        // A shrub is all crown (its blossom colours are not "green"); its stems are too thin to matter.
        const o = t * 9, into = kind === 'bush' || isFoliage(a.col[o], a.col[o + 1], a.col[o + 2]) ? crown : wood;
        for (let k = 0; k < 9; k++) { into.pos.push(a.pos[o + k]); into.col.push(a.col[o + k]); }
      }
      // From far away a trunk is a tapered six-sided post from the foot to the middle of the crown, in the bark's colour.
      const post = () => {
        const out = { pos: [], col: [] };
        if (!wood.pos.length) return out;
        let n = 0, cr = 0, cg = 0, cb = 0, r0 = 0, top = 0, lo = Infinity, hi = -Infinity;
        for (let i = 0; i < crown.pos.length; i += 3) { lo = Math.min(lo, crown.pos[i + 1]); hi = Math.max(hi, crown.pos[i + 1]); }
        top = crown.pos.length ? lo + (hi - lo) * 0.45 : a.h;
        for (let i = 0; i < wood.pos.length; i += 3) { cr += wood.col[i]; cg += wood.col[i + 1]; cb += wood.col[i + 2]; n++; if (wood.pos[i + 1] < a.h * 0.12) r0 = Math.max(r0, Math.hypot(wood.pos[i], wood.pos[i + 2])); }
        r0 = Math.min(Math.max(r0 * 0.75, a.h * 0.02), a.h * 0.09);
        const r1 = r0 * 0.45, c = [cr / n, cg / n, cb / n];
        for (let k = 0; k < 6; k++) {
          const a0 = (k / 6) * Math.PI * 2, a1 = ((k + 1) / 6) * Math.PI * 2;
          const p = (ang, r, y) => [Math.cos(ang) * r, y, Math.sin(ang) * r];
          out.pos.push(...p(a0, r0, 0), ...p(a0, r1, top), ...p(a1, r0, 0), ...p(a1, r0, 0), ...p(a0, r1, top), ...p(a1, r1, top));
          for (let v = 0; v < 6; v++) out.col.push(...c);
        }
        return out;
      };
      for (const [suffix, ratio] of TIERS) {
        const low = suffix === '_low';
        const trunk = ratio === 1 ? wood : low ? post() : simplifyFlat(wood.pos, wood.col, Math.max(40, (wood.pos.length / 9) * 0.5), false, 0.3);
        const leaves = ratio === 1 ? crown : simplifyFlat(crown.pos, crown.col, low ? Math.min(170, (crown.pos.length / 9) * ratio) : (crown.pos.length / 9) * ratio);
        trunk.pos = [...trunk.pos]; trunk.col = [...trunk.col]; leaves.pos = [...leaves.pos]; leaves.col = [...leaves.col];
        // A bush is all leaves; the forest needs both parts, so give the trunk one hidden sliver.
        if (!trunk.pos.length) { trunk.pos.push(0, 0, 0, 0.001, 0, 0, 0, 0, 0.001); trunk.col.push(0.3, 0.2, 0.1, 0.3, 0.2, 0.1, 0.3, 0.2, 0.1); }
        if (!leaves.pos.length) { leaves.pos.push(0, 0, 0, 0.001, 0, 0, 0, 0, 0.001); leaves.col.push(0.3, 0.5, 0.2, 0.3, 0.5, 0.2, 0.3, 0.5, 0.2); }
        const sc = 1 / a.h;
        counts.push(addMesh(doc, scene, mat, `${kind}_${n}_trunk${suffix}`, trunk.pos, trunk.col, sc) + addMesh(doc, scene, mat, `${kind}_${n}_leaves${suffix}`, leaves.pos, leaves.col, sc));
      }
      rows.push(`${kind}_${n} ← ${a.name} (h ${a.h.toFixed(2)}, r/h ${(a.r / a.h).toFixed(2)}) tris ${counts.join(' / ')}`);
    });
    const dst = pathJoin(OUT, 'nature', 'trees.glb');
    await finish(doc, dst, { level: 'medium' });
    console.log(`nature/trees.glb  ${mb(statSync(dst).size)}\n   ${rows.join('\n   ')}`);
  }

  // Undergrowth: small things scattered between the trees. One mesh each, <kind>_<n>, real size (the pack is in metres).
  const SCATTER = {
    flower: [[...spread(pack.get('flower_daisy') ?? [], 2), ...spread(pack.get('flower_lavender') ?? [], 2), ...spread(pack.get('flower_tulip') ?? [], 2)], 110],
    fern: [[...spread(pack.get('foliage_fern') ?? [], 3), ...spread(pack.get('foliage_hosta') ?? [], 2)], 140],
    succulent: [spread(pack.get('foliage_succulent') ?? [], 2), 120],
    grass: [[...spread(pack.get('grass_dry') ?? [], 2), ...spread(pack.get('grass_meadow') ?? [], 2)], 90],
    reed: [spread(pack.get('grass_reed') ?? [], 3), 110],
    mushroom: [[...spread(pack.get('mushroom_fly_agaric') ?? [], 2), ...spread(pack.get('mushroom_forest') ?? [], 2), ...spread(pack.get('mushroom_lavender') ?? [], 1)], 100],
    rock: [[...spread(pack.get('rock_granite') ?? [], 2), ...spread(pack.get('rock_river') ?? [], 2), ...spread(pack.get('rock_sandstone') ?? [], 2), ...spread(pack.get('rock_slate') ?? [], 2)], 90],
  };
  {
    const doc = new Document(); doc.createBuffer();
    const scene = doc.createScene('undergrowth'); doc.getRoot().setDefaultScene(scene);
    const mat = doc.createMaterial('face_colors').setRoughnessFactor(1).setMetallicFactor(0);
    const rows = [];
    for (const [kind, [list, target]] of Object.entries(SCATTER)) list.forEach((a, n) => {
      const s = simplifyFlat(a.pos, a.col, target);
      rows.push(`${kind}_${n} ← ${a.name} h ${a.h.toFixed(2)} tris ${addMesh(doc, scene, mat, `${kind}_${n}`, s.pos, s.col)}`);
    });
    const dst = pathJoin(OUT, 'nature', 'undergrowth.glb');
    await finish(doc, dst, { level: 'medium' });
    console.log(`nature/undergrowth.glb  ${mb(statSync(dst).size)}\n   ${rows.join('\n   ')}`);
  }
}

// ───────── Pine forest scene: three single ponderosa pines ─────────

async function pines() {
  const src = pathJoin(SRC, 'trees/pine_forest_at_sunset.glb');
  const doc = await io.read(src);
  const before = { bytes: statSync(src).size, tris: tris(doc) };
  const keep = /^FlorasynthTree(\.00[12])?_(branches|foliage)_\d+$/;
  const scene = doc.getRoot().getDefaultScene();
  const picked = [];
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName();
    if (keep.test(name)) { picked.push(node); continue; }
    if (node.listChildren().length === 0 || /^(grass|log|rock|ground|Florasynth)/.test(name)) { if (!picked.includes(node.listParents().find((p) => picked.includes(p)))) node.dispose(); }
  }
  // Each tree's vertices sit where the tree stood in the scene: move every pair so its trunk foot is the origin.
  const trees = new Map();
  for (const node of picked) { const k = /^FlorasynthTree(\.\d+)?/.exec(node.getName())[0]; (trees.get(k) ?? trees.set(k, []).get(k)).push(node); }
  let n = 0;
  for (const [, pair] of trees) {
    const br = pair.find((p) => /_branches_/.test(p.getName()));
    const P = br.listChildren()[0].getMesh().listPrimitives()[0].getAttribute('POSITION');
    let minY = Infinity; const v = [0, 0, 0];
    for (let i = 0; i < P.getCount(); i++) { P.getElement(i, v); if (v[1] < minY) minY = v[1]; }
    let sx = 0, sz = 0, c = 0;
    for (let i = 0; i < P.getCount(); i++) { P.getElement(i, v); if (v[1] < minY + 0.6) { sx += v[0]; sz += v[2]; c++; } }
    const holder = doc.createNode(`pine_${n++}`).setTranslation([-sx / c, -minY, -sz / c]);
    scene.addChild(holder);
    for (const p of pair) { holder.addChild(p); p.setName(/_branches_/.test(p.getName()) ? 'wood' : 'needles'); }
  }
  plainMaterials(doc);
  for (const m of doc.getRoot().listMaterials()) if (/leaves/.test(m.getName())) m.setAlphaMode('MASK').setAlphaCutoff(0.4).setDoubleSided(true);
  await doc.transform(prune(), weld());
  // Bark simplifies hard; needle cards only a little (they are separate quads and fall apart quickly).
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const wood = !/leaves/.test(p.getMaterial().getName());
    const I = p.getIndices(), P = p.getAttribute('POSITION');
    const target = Math.floor(primTris(p) * (wood ? 0.14 : 0.45)) * 3;
    const [out] = MeshoptSimplifier.simplify(new Uint32Array(I.getArray()), new Float32Array(P.getArray()), 3, target, wood ? 0.01 : 0.02);
    p.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(I.getBuffer()));
  }
  const dst = pathJoin(OUT, 'trees', 'pines.glb');
  await finish(doc, dst, { tex: 512 });
  console.log(`${'trees/pines'.padEnd(30)} ${mb(before.bytes).padStart(10)} → ${mb(statSync(dst).size).padStart(8)}   tris ${String(before.tris).padStart(8)} → ${String(tris(doc)).padStart(6)}   (${n} trees)`);
}

// ───────── Run ─────────

const only = process.argv.slice(2);
const want = (group, id) => !only.length || only.includes(group) || only.includes(id);
if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
for (const [group, models] of Object.entries(MODELS)) for (const [id, r] of Object.entries(models)) {
  if (!want(group, id)) continue;
  try { await optimise(group, id, r); } catch (err) { console.error(`${group}/${id} FAILED`, err); process.exitCode = 1; }
}
if (want('trees', 'pines')) await pines();
if (want('nature', 'nature')) await nature();
