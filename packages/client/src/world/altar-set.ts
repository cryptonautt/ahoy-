// Decoder for The Hollow Altar's stone set (altar-set-data.ts, baked offline by scripts/build-altar-set.mjs from the doric-pillar kit): doric
// pillars, snapped stumps, a fallen capital piece, a shaft drum, architrave arcs and a bowl, in metres, standing on y = 0. Decoded
// synchronously and cached (a few typed arrays, about 130 KB); every call returns a fresh BufferGeometry sharing the decoded arrays.
import * as THREE from 'three';
import { ALTAR_SET_DATA, ALTAR_SET_META, type AltarPieceName } from './altar-set-data';

export type { AltarPieceName };
/** Height (m) of each piece, as baked: the pillar's 12 m is what the architrave ring rests on. */
export const ALTAR_PILLAR_H = 12;
/** Radius (m) of the kit's pillar ring: the arcs only fit a ring this wide. */
export const ALTAR_KIT_RING_R = 27;

interface Raw { pos: Float32Array; nor: Int8Array; col: Float32Array; idx: Uint16Array; nv: number; nt: number }
const cache = new Map<AltarPieceName, Raw>();
let bytes: Uint8Array | null = null;
const SRGB_TO_LINEAR = (() => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); } return t; })();

function data(): Uint8Array {
  if (bytes) return bytes;
  const bin = atob(ALTAR_SET_DATA.replace(/\s+/g, ''));
  bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function raw(name: AltarPieceName): Raw {
  const hit = cache.get(name);
  if (hit) return hit;
  const { nv, nt, off, centre, half } = ALTAR_SET_META[name], b = data(), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const pos = new Float32Array(nv * 3), nor = new Int8Array(nv * 3), col = new Float32Array(nv * 3), idx = new Uint16Array(nt * 3);
  for (let i = 0; i < nv * 3; i++) pos[i] = centre[i % 3]! + (dv.getInt16(off + i * 2, true) / 32767) * half;
  const no = off + nv * 6;
  for (let i = 0; i < nv * 3; i++) nor[i] = dv.getInt8(no + i);
  const co = no + nv * 3;
  for (let i = 0; i < nv * 3; i++) col[i] = SRGB_TO_LINEAR[b[co + i]!]!;
  let o = co + nv * 3; if (o % 2) o++;
  for (let i = 0; i < nt * 3; i++) idx[i] = dv.getUint16(o + i * 2, true);
  const r = { pos, nor, col, idx, nv, nt };
  cache.set(name, r);
  return r;
}

/** One piece of the set as an indexed geometry with position, normal and (linear) colour attributes. */
export function altarPiece(name: AltarPieceName): THREE.BufferGeometry {
  const r = raw(name), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(r.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(r.nor, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(r.col, 3));
  g.setIndex(new THREE.BufferAttribute(r.idx, 1));
  g.computeBoundingSphere();
  return g;
}

/** Vertex and triangle counts of every piece, and the bytes of the decoded blob. */
export function altarSetStats(): { bytes: number; pieces: Record<string, { verts: number; tris: number }> } {
  const pieces: Record<string, { verts: number; tris: number }> = {};
  for (const k of Object.keys(ALTAR_SET_META) as AltarPieceName[]) pieces[k] = { verts: ALTAR_SET_META[k].nv, tris: ALTAR_SET_META[k].nt };
  return { bytes: data().length, pieces };
}
