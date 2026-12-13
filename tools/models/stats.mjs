import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const byMat = new Map();
for (const n of doc.getRoot().listNodes()) { const m = n.getMesh(); if (!m) continue; for (const p of m.listPrimitives()) { const k = p.getMaterial()?.getName(); const e = byMat.get(k) ?? { prims: 0, tris: 0, skinned: 0 }; e.prims++; e.tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; if (n.getSkin()) e.skinned++; byMat.set(k, e); } }
for (const [k, e] of byMat) { const mat = doc.getRoot().listMaterials().find((m) => m.getName() === k); console.log(k, JSON.stringify(e), 'base', mat?.getBaseColorFactor().map((x) => +x.toFixed(2)).join(','), 'tex', mat?.getBaseColorTexture()?.getSize()?.join('x'), mat?.getAlphaMode()); }
