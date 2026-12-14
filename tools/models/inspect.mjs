// Prints a summary of every source model in incoming-models/ (run from tools/models; uses tools/ships' node_modules).
import { readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, '..', '..', 'incoming-models');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const only = process.argv[2];
for (const dir of readdirSync(SRC)) {
  const d = join(SRC, dir); if (!statSync(d).isDirectory()) continue;
  for (const f of readdirSync(d)) {
    if (!f.endsWith('.glb') || (only && !f.includes(only))) continue;
    const doc = await io.read(join(d, f)); const root = doc.getRoot();
    let tris = 0; for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { const i = p.getIndices(); tris += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; }
    const b = getBounds(root.getDefaultScene() ?? root.listScenes()[0]);
    const r = (v) => v.map((x) => +x.toFixed(2));
    console.log(`\n== ${dir}/${f}  ${(statSync(join(d, f)).size / 1048576).toFixed(1)}MB  nodes ${root.listNodes().length} meshes ${root.listMeshes().length} tris ${Math.round(tris)} mats ${root.listMaterials().length} skins ${root.listSkins().length}`);
    console.log(`   bounds min ${r(b.min)} max ${r(b.max)}`);
    console.log(`   textures: ${root.listTextures().map((t) => `${t.getMimeType().split('/')[1]} ${t.getSize()?.join('x')} ${(t.getImage().byteLength / 1048576).toFixed(1)}MB`).join(' | ')}`);
    console.log(`   anims: ${root.listAnimations().map((a) => a.getName()).join(', ')}`);
    console.log(`   mats: ${root.listMaterials().slice(0, 12).map((m) => `${m.getName()}[${m.getAlphaMode()}${m.getDoubleSided() ? ',2s' : ''}]`).join(', ')}`);
    const names = root.listNodes().filter((n) => n.getMesh()).map((n) => n.getName());
    console.log(`   mesh nodes(${names.length}): ${names.slice(0, 25).join(', ')}`);
    if (root.listSkins().length) console.log(`   joints: ${root.listSkins()[0].listJoints().map((j) => j.getName()).join(' ')}`);
  }
}
