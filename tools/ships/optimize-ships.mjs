// Offline optimiser for the Blender ship GLBs.
//
//   cd tools/ships && npm install && npm run optimize            # all ships in SHIPS below
//   node optimize-ships.mjs classic_galleon                         # just one
//
// Reads the untouched originals in incoming-ships/ and writes web-ready copies to
// packages/client/public/models/ships/<id>.glb. The originals are never modified.
//
// What it does, per ship:
//   1. Measures the hull (node "Hull") and main deck (node "MainDeck") in model space and prints the numbers that go
//      into packages/shared/src/ship-models.ts (hull length/centre, beam, deck height). Waterline is the model origin y = 0.
//   2. Keeps the animated parts as their own named nodes (square sails, jibs, gaff/lateen/sprit sails, flags) so the
//      game can furl / wave them; every other node is merged by material (≈ 300 draw calls → ≈ 15).
//   3. Materials keep their names (wood / canvas colours are applied in the game by material name, because the Blender
//      export has them all plain white).
//   4. dedup, prune, weld, simplify (meshoptimizer), textures → WebP ≤ 1024 px, then EXT_meshopt_compression.
//      The client registers MeshoptDecoder on its GLTFLoader (packages/client/src/world/ship-models.ts).
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join as pathJoin, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, PropertyType, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const SRC = pathJoin(repo, 'incoming-ships');
const OUT = pathJoin(repo, 'packages', 'client', 'public', 'models', 'ships');

/** design id → source file in incoming-ships/. Add a line here to bring in another ship. */
export const SHIPS = {
  classic_galleon: 'classic.glb',
  crimson_raider: 'crimson.glb',
  emerald_viper: 'emerald.glb',
  phantom_wraith: 'ghost.glb',
  royal_sovereign: 'royal.glb',
};

/** Nodes the game animates (must keep their names and stay separate meshes). Keep in sync with ship-models.ts. */
export const ANIMATED = /^((Fore|Main|Mizzen)Sail\d|Jib(Inner|Outer)|MizzenGaffSail|MizzenLateen|BonaventureLateen|Spritsail|\w*Flag)$/;

/** Simplifier target: fraction of triangles to keep, and max error (fraction of mesh extent). */
const SIMPLIFY = { ratio: 0.12, error: 0.0015 };

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

function tris(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const idx = p.getIndices();
    n += (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3;
  }
  return Math.round(n);
}

function measure(doc) {
  const nodes = doc.getRoot().listNodes();
  const hull = nodes.find((n) => n.getName() === 'Hull');
  const deck = nodes.find((n) => n.getName() === 'MainDeck');
  if (!hull || !deck) throw new Error('expected nodes "Hull" and "MainDeck"');
  const hb = getBounds(hull), db = getBounds(deck), all = getBounds(doc.getRoot().getDefaultScene());
  const r = (v) => Math.round(v * 1000) / 1000;
  return {
    // Model axes: bow = +X, up = +Y, waterline y = 0 (model origin).
    hullLength: r(hb.max[0] - hb.min[0]),
    hullCenterX: r((hb.max[0] + hb.min[0]) / 2),
    hullBeam: r(hb.max[2] - hb.min[2]),
    keelY: r(all.min[1]),
    deckY: r(db.max[1]),
    topY: r(all.max[1]),
  };
}

async function optimise(id, file) {
  const src = pathJoin(SRC, file);
  const dst = pathJoin(OUT, `${id}.glb`);
  const doc = await io.read(src);
  const before = { bytes: statSync(src).size, tris: tris(doc), meshes: doc.getRoot().listMeshes().length };
  const m = measure(doc);

  // Unname everything static so join() may merge it; animated nodes keep their names (join keepNamed).
  const sceneRoot = doc.getRoot().getDefaultScene().listChildren()[0];
  for (const node of doc.getRoot().listNodes()) {
    if (node === sceneRoot) continue;
    if (!ANIMATED.test(node.getName())) { node.setName(''); node.getMesh()?.setName(''); }
  }
  await doc.transform(
    // Materials are NOT deduplicated: the Blender export left HullWood / DarkWood / MastWood / DeckWood / BandWood / Sail
    // all plain white, so they look identical, but the game tints each one by name (ship-models.ts `tints`).
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] }),
    prune(),
    flatten(),
    join({ keepNamed: true }),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: SIMPLIFY.ratio, error: SIMPLIFY.error, lockBorder: false }),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024] }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const animated = doc.getRoot().listNodes().filter((n) => ANIMATED.test(n.getName())).map((n) => n.getName());
  await io.write(dst, doc);
  const after = { bytes: statSync(dst).size, tris: tris(doc), meshes: doc.getRoot().listMeshes().length };
  return { id, file, before, after, measure: m, animated };
}

const only = process.argv.slice(2);
if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
const rows = [];
for (const [id, file] of Object.entries(SHIPS)) {
  if (only.length && !only.includes(id)) continue;
  const r = await optimise(id, file);
  rows.push(r);
  const mb = (b) => (b / 1048576).toFixed(2) + ' MB';
  console.log(`${id.padEnd(16)} ${mb(r.before.bytes)} → ${mb(r.after.bytes)}   tris ${r.before.tris} → ${r.after.tris}   meshes ${r.before.meshes} → ${r.after.meshes}`);
  console.log(`   measure ${JSON.stringify(r.measure)}`);
  console.log(`   animated ${r.animated.join(' ')}`);
}
