// Decoder for the player captain's scanned head, hat/bandana and hands (captain-scan-data.ts, baked offline by
// scripts/bake-captain-scan.mjs). Builds ready-to-merge BufferGeometry parts with the attributes every Sculpt part carries
// (position, normal, color in linear RGB, characterSurface, skinIndex, skinWeight; non-indexed, no uv), synchronously: the decoded
// typed arrays are cached per quality, each call returns fresh geometries because sculptCaptain scales the head parts in place.
//
// Space: the head, hat and bandana are in the same pre-HEAD_SCALE space as the procedural head parts (captain-body.ts scales them about
// (0, 1.6, 0) afterwards, so they must be added AFTER `headFrom`); the hands are placed at the rig's wrist and must be added BEFORE it.
// Weights: head skin above SCAN_HEAD_BONE_Y follows B.head, the neck below it B.chest (skin-weights.ts blends them near the neck joint);
// the hat and the bandana band follow B.head; bandana vertices below the knot blend into B.tailL (x > 0) / B.tailR, which
// captain-motion.ts drives with springs; each hand is rigid on B.hdL / B.hdR.
import * as T from 'three';
import { B } from './rig';
import type { Sculpt } from './sculpt';
import { CHARACTER_SURFACES } from './materials';
import type { Quality } from '../../state/store';
import { SCAN_DATA, SCAN_HEAD_BONE_Y, SCAN_META, type ScanPartMeta, type ScanPartName } from './captain-scan-data';

export type ScanRegion = 'head' | 'headwear' | 'hands';
export interface ScanPart { name: ScanPartName | 'handR'; region: ScanRegion; geo: T.BufferGeometry; tris: number }

/** Bandana cloth: plain cloth response with the tidy grain, so the shader leaves out the random sewn patches (see TIDY_CLOTH in sculpt.ts). */
const TIDY_CLOTH = [CHARACTER_SURFACES.cloth[0], CHARACTER_SURFACES.cloth[1], 0.0575] as const;
const SURFACE: Record<ScanPartName, readonly [number, number, number]> = {
  head: CHARACTER_SURFACES.skin, hat: CHARACTER_SURFACES.leather, bandana: TIDY_CLOTH, hand: CHARACTER_SURFACES.skin,
};
const REGION: Record<ScanPartName, ScanRegion> = { head: 'head', hat: 'headwear', bandana: 'headwear', hand: 'hands' };

interface Raw { meta: ScanPartMeta; pos: Float32Array; col: Float32Array; w: Uint8Array | null; idx: Uint16Array }
const cache = new Map<Quality, Raw[]>();
const SRGB_TO_LINEAR = (() => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); } return t; })();

function decode(quality: Quality): Raw[] {
  const hit = cache.get(quality);
  if (hit) return hit;
  const text = SCAN_DATA[quality].replace(/\s+/g, ''), bin = atob(text), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const dv = new DataView(bytes.buffer);
  const parts = SCAN_META[quality].map((meta): Raw => {
    const { nv, nt, off, centre, half } = meta;
    const pos = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    for (let i = 0; i < nv * 3; i++) pos[i] = centre[i % 3] + dv.getInt16(off + i * 2, true) / 32767 * half;
    const co = off + nv * 6;
    for (let i = 0; i < nv * 3; i++) col[i] = SRGB_TO_LINEAR[bytes[co + i]];
    let o = co + nv * 3, w: Uint8Array | null = null;
    if (meta.weights) { w = bytes.slice(o, o + nv); o += nv; }
    if (o % 2) o++;
    const idx = new Uint16Array(nt * 3);
    for (let i = 0; i < nt * 3; i++) idx[i] = dv.getUint16(o + i * 2, true);
    return { meta, pos, col, w, idx };
  });
  cache.set(quality, parts);
  return parts;
}

/** One decoded part as a non-indexed geometry with all Sculpt attributes. `mirror`/`at` place the hand (mirrored about its wrist for the right side). */
function build(raw: Raw, bone: (i: number, x: number, y: number, z: number) => [number, number, number, number, number, number, number, number], at?: { x: number; y: number; z: number; mirror: boolean }): T.BufferGeometry {
  const { meta } = raw, nv = meta.nv;
  const pos = new Float32Array(nv * 3), idx = raw.idx.slice();
  const sx = at?.mirror ? -1 : 1;
  for (let i = 0; i < nv; i++) {
    pos[i * 3] = raw.pos[i * 3] * sx + (at?.x ?? 0); pos[i * 3 + 1] = raw.pos[i * 3 + 1] + (at?.y ?? 0); pos[i * 3 + 2] = raw.pos[i * 3 + 2] + (at?.z ?? 0);
  }
  if (at?.mirror) for (let t = 0; t < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('color', new T.BufferAttribute(raw.col.slice(), 3));
  g.setIndex(new T.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const si = new Uint16Array(nv * 4), sw = new Float32Array(nv * 4), surf = new Float32Array(nv * 3), s = SURFACE[meta.name];
  for (let i = 0; i < nv; i++) {
    const [b0, b1, w0, w1] = bone(i, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    si[i * 4] = b0; sw[i * 4] = w0;
    if (w1 > 0) { si[i * 4 + 1] = b1; sw[i * 4 + 1] = w1; }
    surf[i * 3] = s[0]; surf[i * 3 + 1] = s[1]; surf[i * 3 + 2] = s[2];
  }
  g.setAttribute('characterSurface', new T.BufferAttribute(surf, 3));
  g.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
  const flat = g.toNonIndexed();
  g.dispose();
  return flat;
}

type Bones = [number, number, number, number, number, number, number, number];
const rigid = (b: number): Bones => [b, 0, 1, 0, 0, 0, 0, 0];

/** Head, hat and bandana (pre-HEAD_SCALE space; add them after `headFrom`). */
export function scanHeadParts(quality: Quality): ScanPart[] {
  const out: ScanPart[] = [];
  for (const raw of decode(quality)) {
    const name = raw.meta.name;
    if (name === 'hand') continue;
    let geo: T.BufferGeometry;
    if (name === 'head') geo = build(raw, (_i, _x, y) => rigid(y >= SCAN_HEAD_BONE_Y ? B.head : B.chest));
    else if (name === 'hat') geo = build(raw, () => rigid(B.head));
    else {
      geo = build(raw, (i, x) => {
        const t = raw.w![i] / 255;
        if (t <= 0) return rigid(B.head);
        const tail = x > 0 ? B.tailL : B.tailR, w = Math.fround(t), r = Math.fround(1 - w);
        return t >= 0.5 ? [tail, B.head, w, r, 0, 0, 0, 0] : [B.head, tail, r, w, 0, 0, 0, 0];
      });
    }
    out.push({ name, region: REGION[name], geo, tris: raw.meta.nt });
  }
  return out;
}

/** The two hands at the rig's wrist points (shoulder x = ±`sh`, wrist height `wrist`); add them before `headFrom`. Left (+X) is B.hdL. */
export function scanHandParts(quality: Quality, sh: number, wrist: number): ScanPart[] {
  const raw = decode(quality).find((r) => r.meta.name === 'hand')!;
  return [1, -1].map((side) => ({
    name: side > 0 ? 'hand' : 'handR', region: 'hands', tris: raw.meta.nt,
    geo: build(raw, () => rigid(side > 0 ? B.hdL : B.hdR), { x: side * sh, y: wrist, z: 0, mirror: side < 0 }),
  } as ScanPart));
}

/** Add decoded parts to a Sculpt the way Sculpt.add does (part list + per-region triangle tally). */
export function addScanParts(s: Sculpt, parts: ScanPart[]): void {
  for (const p of parts) {
    s.parts.push(p.geo);
    s.regionTris.set(p.region, (s.regionTris.get(p.region) ?? 0) + p.tris);
  }
}
