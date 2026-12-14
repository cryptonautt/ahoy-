import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const depthMax = +process.argv[3] || 3, maxKids = +process.argv[4] || 12;
const walk = (n, d) => {
  const m = n.getMesh();
  const t = n.getTranslation().map((x) => +x.toFixed(2)), s = n.getScale().map((x) => +x.toFixed(3));
  console.log(`${'  '.repeat(d)}${n.getName()} ${m ? `[mesh ${m.listPrimitives().map((p) => `${p.getMaterial()?.getName()}:${(p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3}t ${p.listSemantics().join('/')}`).join(',')}]` : ''} t=${t} s=${s} kids=${n.listChildren().length}`);
  if (d < depthMax) n.listChildren().slice(0, maxKids).forEach((c) => walk(c, d + 1));
};
for (const n of doc.getRoot().getDefaultScene().listChildren()) walk(n, 0);
