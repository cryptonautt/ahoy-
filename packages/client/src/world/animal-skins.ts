// Procedural skin detail for the island animals: grey fur / feather / scale / hide / shell / chitin maps (used both as albedo
// modulation and as bump) generated ONCE on a canvas and shared. The pixel generators are pure (Node-safe, deterministic, tested);
// the texture wrappers return null when there is no `document` (vitest runs in Node). Materials are MeshStandardMaterial so the
// scene's lights, shadows, fog and sky reflections all apply; colour comes from vertex colours (markings are painted into the
// geometry), the map only adds fine detail, and a per-model tint gives every individual its own shade.
import * as THREE from 'three';
import { scalePixels } from './fish-textures';

export type SkinKind = 'fur' | 'feather' | 'scale' | 'hide' | 'shell' | 'membrane' | 'chitin' | 'eye' | 'beak';

const hash2 = (x: number, y: number, s: number): number => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };

/** Tileable value noise on an n-periodic lattice. */
function tileNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number): number => hash2(((i % period) + period) % period, ((j % period) + period) % period, seed);
  const a = h(x0, y0), b = h(x0 + 1, y0), c = h(x0, y0 + 1), d = h(x0 + 1, y0 + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function grey(px: Uint8ClampedArray, size: number, fn: (x: number, y: number) => number): Uint8ClampedArray {
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4, v = Math.max(0, Math.min(255, fn(x, y)));
    px[o] = px[o + 1] = px[o + 2] = v; px[o + 3] = 255;
  }
  return px;
}

/** Fine hair: thin streaks running down the texture's v axis (along the body), clumped, with soft mottling. */
export function furPixels(size = 128, seed = 1): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  return grey(px, size, (x, y) => {
    const strand = tileNoise(x * 0.5, y * 0.06, size / 2, seed) * 0.6 + hash2(x, Math.floor(y / 5), seed) * 0.4;
    const clump = tileNoise(x / 9, y / 22, Math.ceil(size / 9), seed + 3);
    return 150 + strand * 70 + clump * 30 - 25;
  });
}

/** Feather barbs: overlapping rows of rounded plumes with a darker rim and a pale shaft. */
export function featherPixels(size = 128, seed = 2): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  const rows = 8;
  return grey(px, size, (x, y) => {
    const gy = (y / size) * rows, row = Math.floor(gy), gx = (x / size) * rows + (row % 2) * 0.5;
    const fx = gx - Math.floor(gx) - 0.5, fy = gy - row;
    const edge = Math.abs(fx) * 2, tip = Math.pow(fy, 2.2), shaft = Math.max(0, 1 - Math.abs(fx) * 18);
    const barb = tileNoise(x * 0.7, y * 0.35, size / 2, seed) * 28;
    return 205 - tip * 55 - Math.max(0, edge - 0.6) * 90 + shaft * 22 + barb - 20 * hash2(Math.floor(gx), row, seed);
  });
}

/** Leathery hide: low wrinkles plus pores. */
export function hidePixels(size = 128, seed = 3): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  return grey(px, size, (x, y) => {
    const w = tileNoise(x / 14, y / 14, Math.ceil(size / 14), seed), w2 = tileNoise(x / 5, y / 5, Math.ceil(size / 5), seed + 1);
    const fold = Math.abs(w - 0.5) * 2;
    return 160 + fold * 45 + w2 * 35 - 30;
  });
}

/** Tortoise-shell scutes / hex plates with dark seams and growth rings. */
export function shellPixels(size = 128, seed = 4): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  return grey(px, size, (x, y) => {
    const s = 4, gx = (x / size) * s, gy = (y / size) * s * 1.1547, row = Math.floor(gy), ox = gx + (row % 2) * 0.5;
    const fx = ox - Math.floor(ox) - 0.5, fy = gy - row - 0.5, d = Math.max(Math.abs(fx) * 1.8, Math.abs(fy) * 1.6);
    const seam = Math.max(0, d - 0.82) * 5.5, ring = Math.sin(Math.hypot(fx, fy) * 38 + hash2(Math.floor(ox), row, seed) * 6) * 9;
    return 175 - seam * 120 + ring + tileNoise(x / 6, y / 6, Math.ceil(size / 6), seed) * 30;
  });
}

/** Chitin: smooth with faint ridges and pits. */
export function chitinPixels(size = 128, seed = 5): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  return grey(px, size, (x, y) => 185 + tileNoise(x / 3, y / 3, Math.ceil(size / 3), seed) * 28 - Math.max(0, tileNoise(x / 12, y / 12, Math.ceil(size / 12), seed + 2) - 0.7) * 120 - 14);
}

/** Thin skin of a bat's wing: faint veins fanning from one edge. */
export function membranePixels(size = 128, seed = 6): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  return grey(px, size, (x, y) => {
    const vein = Math.max(0, 1 - Math.abs(Math.sin((x / size) * 14 + tileNoise(x / 20, y / 20, Math.ceil(size / 20), seed) * 2)) * 6);
    return 205 - vein * 55 + tileNoise(x / 4, y / 4, size / 4, seed) * 18 - 9;
  });
}

const PIXELS: Record<Exclude<SkinKind, 'eye' | 'beak'>, (size: number) => Uint8ClampedArray> = {
  fur: s => furPixels(s), feather: s => featherPixels(s), scale: s => scalePixels(s, 10), hide: s => hidePixels(s),
  shell: s => shellPixels(s), chitin: s => chitinPixels(s), membrane: s => membranePixels(s),
};

const texCache = new Map<string, THREE.CanvasTexture | null>();

/** The shared detail texture of a skin kind, or null when there is no canvas (Node) or the skin has none. */
export function skinTexture(kind: SkinKind, size = 128): THREE.CanvasTexture | null {
  if (kind === 'eye' || kind === 'beak') return null;
  if (typeof document === 'undefined') return null;
  const key = `${kind}:${size}`;
  if (texCache.has(key)) return texCache.get(key)!;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.createImageData !== 'function') { texCache.set(key, null); return null; }
  const img = ctx.createImageData(size, size);
  img.data.set(PIXELS[kind](size));
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  texCache.set(key, tex);
  return tex;
}

interface SkinLook { roughness: number; metalness: number; bump: number; double: boolean; map: boolean }
export const SKIN_LOOK: Record<SkinKind, SkinLook> = {
  fur: { roughness: 0.95, metalness: 0, bump: 0.6, double: false, map: true },
  feather: { roughness: 0.78, metalness: 0, bump: 0.8, double: true, map: true },
  scale: { roughness: 0.55, metalness: 0.02, bump: 1.2, double: false, map: true },
  hide: { roughness: 0.82, metalness: 0, bump: 0.9, double: false, map: true },
  shell: { roughness: 0.5, metalness: 0.02, bump: 1.5, double: false, map: true },
  chitin: { roughness: 0.35, metalness: 0.08, bump: 0.6, double: false, map: true },
  membrane: { roughness: 0.7, metalness: 0, bump: 0.4, double: true, map: true },
  eye: { roughness: 0.08, metalness: 0, bump: 0, double: false, map: false },
  beak: { roughness: 0.4, metalness: 0, bump: 0, double: false, map: false },
};

/** A fresh material of a skin kind (own colour for the per-individual tint; the texture is shared). Caller disposes it. */
export function createSkinMaterial(kind: SkinKind): THREE.MeshStandardMaterial {
  const look = SKIN_LOOK[kind];
  const tex = look.map ? skinTexture(kind) : null;
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: look.roughness, metalness: look.metalness, side: look.double ? THREE.DoubleSide : THREE.FrontSide,
    envMapIntensity: kind === 'eye' ? 1.6 : 0.5,
  });
  if (tex) { m.map = tex; m.bumpMap = tex; m.bumpScale = look.bump * 0.6; }
  m.userData.baseRoughness = look.roughness;
  return m;
}

/** Per-individual shade multiplier (deterministic from a 0..1 seed): slightly different value and warmth for every animal. */
export function tintFor(seed: number, spread = 0.1): [number, number, number] {
  const a = hash2(seed * 91.7, 1.3, 7), b = hash2(seed * 37.1, 2.9, 8), c = hash2(seed * 53.3, 4.1, 9);
  const v = 1 + (a - 0.5) * 2 * spread;
  return [v * (1 + (b - 0.5) * spread), v, v * (1 + (c - 0.5) * spread)];
}

/** Soak a material for rain / wet sand: darker and shinier. `wet` 0..1. */
export function applyWetness(m: THREE.MeshStandardMaterial, wet: number): void {
  const base = (m.userData.baseRoughness as number | undefined) ?? 0.8;
  m.roughness = base * (1 - 0.45 * wet);
}

export function disposeSkinTextures(): void {
  for (const t of texCache.values()) t?.dispose();
  texCache.clear();
}
