import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); const root = doc.getRoot();
  const m = root.listMaterials()[0];
  const p = root.listMeshes()[0].listPrimitives()[0];
  const uv = p.getAttribute('TEXCOORD_0');
  console.log(f.split('/').pop(), root.listExtensionsUsed().map((e) => e.extensionName), 'matExt', m.listExtensions().map((e) => e.extensionName), 'texInfoExt', m.getBaseColorTextureInfo()?.listExtensions().map((e) => e.extensionName), 'uv', uv?.getComponentType(), uv?.getNormalized(), 'min', uv?.getMin([]), 'max', uv?.getMax([]), 'baseTex', m.getBaseColorTexture()?.getName(), m.getBaseColorTexture()?.getURI(), 'sems', p.listSemantics().join('/'));
}
