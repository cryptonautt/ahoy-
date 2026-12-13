// Test fixture: reads the real chimpanzee.glb in Node (parses the GLB container itself) into the plain arrays the rig works on.
// The client's tsconfig carries no Node types; only the tests import this.
// @ts-ignore
import { readFileSync } from 'node:fs';
import type { SourceMesh } from './primate-rig';

export const CHIMP_GLB = new URL('../../public/models/animals/chimpanzee.glb', import.meta.url);
const COMP: Record<number, any> = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3 };

export function readGlb(url: URL = CHIMP_GLB): { json: any; bin: Uint8Array; bytes: number } {
  const b = readFileSync(url) as { length: number; toString(enc: string, a: number, b: number): string; readUInt32LE(o: number): number; subarray(a: number, b: number): Uint8Array };
  if (b.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a GLB');
  const jl = b.readUInt32LE(12), json = JSON.parse(b.toString('utf8', 20, 20 + jl)), bl = b.readUInt32LE(20 + jl);
  return { json, bin: b.subarray(28 + jl, 28 + jl + bl), bytes: b.length };
}
export function accessor(g: { json: any; bin: Uint8Array }, i: number): any {
  const a = g.json.accessors[i], v = g.json.bufferViews[a.bufferView], C = COMP[a.componentType], n = NCOMP[a.type]!;
  const off = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  return new C(g.bin.buffer.slice(g.bin.byteOffset + off, g.bin.byteOffset + off + a.count * n * C.BYTES_PER_ELEMENT));
}
export function chimpSource(): SourceMesh {
  const g = readGlb(), p = g.json.meshes[0].primitives[0];
  return { positions: accessor(g, p.attributes.POSITION), normals: accessor(g, p.attributes.NORMAL), uvs: accessor(g, p.attributes.TEXCOORD_0), index: accessor(g, p.indices) };
}
