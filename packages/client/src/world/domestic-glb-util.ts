// @ts-nocheck: the client tsconfig carries no Node types; this file only reads the model files from the repo.
// Node-side helpers for the domestic-animal tests and tools: read a GLB's JSON and binary chunk without WebGL, pull accessors out
// as typed arrays, and strip the texture references so three's GLTFLoader can parse the file in Node (no image decoding).
// Not imported by the game.
export interface GlbRaw { json: any; bin: Buffer }
export function readGlb(file: Buffer): GlbRaw {
  const jl = file.readUInt32LE(12);
  const json = JSON.parse(file.toString('utf8', 20, 20 + jl));
  const bl = file.readUInt32LE(20 + jl);
  return { json, bin: file.subarray(28 + jl, 28 + jl + bl) };
}
const COMP: Record<number, any> = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NC: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
export function accessor(g: GlbRaw, i: number): any {
  const a = g.json.accessors[i], v = g.json.bufferViews[a.bufferView], C = COMP[a.componentType], n = NC[a.type]!;
  const off = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = v.byteStride ?? n * C.BYTES_PER_ELEMENT;
  const out = new C(a.count * n);
  const dv = new DataView(g.bin.buffer, g.bin.byteOffset, g.bin.byteLength);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
    const o = off + k * stride + c * C.BYTES_PER_ELEMENT, t = a.componentType;
    out[k * n + c] = t === 5126 ? dv.getFloat32(o, true) : t === 5125 ? dv.getUint32(o, true) : t === 5123 ? dv.getUint16(o, true) : t === 5122 ? dv.getInt16(o, true) : t === 5121 ? dv.getUint8(o) : dv.getInt8(o);
  }
  return out;
}
/** The same GLB with every texture reference removed (three can then parse it in Node). */
export function stripTextures(file: Buffer): ArrayBuffer {
  const jl = file.readUInt32LE(12), json = JSON.parse(file.toString('utf8', 20, 20 + jl));
  delete json.textures; delete json.images;
  for (const m of json.materials ?? []) { delete m.pbrMetallicRoughness?.baseColorTexture; delete m.pbrMetallicRoughness?.metallicRoughnessTexture; delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture; delete m.extensions; }
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20); file.copy(head, 0, 0, 20); head.writeUInt32LE(js.length, 12);
  const all = Buffer.concat([head, js, file.subarray(20 + jl)]);
  all.writeUInt32LE(all.length, 8);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer;
}
