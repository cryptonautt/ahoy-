// Procedural cloth / leather texture for the one-draw-call character material. The figures have no UVs, so the shader samples
// this tile triplanar from bind-pose position (it rides the skeleton). Pure typed-array DataTexture: no canvas or document, so it
// works in Node/vitest too. Created lazily on the first acquire, shared by every figure, disposed when the last figure is disposed.
//
// Channels (all tileable, 0..1):  R plain-weave height (linen, with slubs)  G leather grain (pebble cells + creases)
//                                 B wool twill height (diagonal ribs, fuzzy)  A low-frequency mottling (wear / dye unevenness)
import * as THREE from 'three';

export const FABRIC_TILE = 0.16;   // metres covered by one tile
export const FABRIC_SIZE = 128;    // texels per side (128 keeps the memory at 64 KB)
const THREADS = 20;                // weave threads across one tile

const hash2 = (x: number, y: number, s: number): number => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
/** Tileable value noise on a `period` x `period` lattice, smooth interpolation. */
function vnoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period, y = v * period, xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const w = (a: number, b: number) => hash2(((a % period) + period) % period, ((b % period) + period) % period, seed);
  const top = w(xi, yi) + (w(xi + 1, yi) - w(xi, yi)) * sx, bot = w(xi, yi + 1) + (w(xi + 1, yi + 1) - w(xi, yi + 1)) * sx;
  return top + (bot - top) * sy;
}
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The raw RGBA bytes of the tile (exported so tests can inspect it without a GL context). */
export function fabricPixels(size = FABRIC_SIZE): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  // Leather: jittered cell centres on a 14 x 14 grid (tileable); grain = distance to the nearest centre.
  const cells = 14, cx: number[] = [], cy: number[] = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) { cx.push((i + 0.15 + 0.7 * hash2(i, j, 1)) / cells); cy.push((j + 0.15 + 0.7 * hash2(i, j, 2)) / cells); }
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const u = (px + 0.5) / size, v = (py + 0.5) / size, o = (py * size + px) * 4;
    // Plain weave: threads alternate over / under; each thread gets a slub (thickness) from a hash, rounded cross-section.
    const tu = u * THREADS, tv = v * THREADS, iu = Math.floor(tu), iv = Math.floor(tv), fu = tu - iu, fv = tv - iv;
    const warpUp = (iu + iv) % 2 === 0;
    const round = (f: number) => Math.sin(Math.PI * clamp01(f));
    const slubU = 0.75 + 0.25 * hash2(iu % THREADS, 0, 7), slubV = 0.75 + 0.25 * hash2(0, iv % THREADS, 9);
    const weave = warpUp ? 0.35 + 0.65 * round(fu) * slubU : 0.35 + 0.65 * round(fv) * slubV;
    const r = clamp01(weave * (0.9 + 0.1 * vnoise(u, v, 24, 3)));
    // Leather pebble: nearest-centre distance with wrap-around.
    let d1 = 9;
    for (let k = 0; k < cx.length; k++) {
      let dx = Math.abs(u - cx[k]), dy = Math.abs(v - cy[k]);
      if (dx > 0.5) dx = 1 - dx; if (dy > 0.5) dy = 1 - dy;
      const d = dx * dx + dy * dy; if (d < d1) d1 = d;
    }
    const pebble = clamp01(1 - Math.sqrt(d1) * cells * 0.95);
    const crease = 1 - Math.min(1, Math.abs(vnoise(u, v, 6, 11) - 0.5) * 14);
    const g = clamp01(pebble * 0.75 + vnoise(u, v, 48, 5) * 0.25 - crease * 0.3);
    // Wool twill: 2/2 diagonal ribs with a fuzzy noise break-up.
    const diag = ((tu + tv) * 0.5) % 1, rib = 0.5 + 0.5 * Math.cos(diag * Math.PI * 2 * 2);
    const b = clamp01(rib * 0.7 + vnoise(u, v, 40, 13) * 0.3);
    const a = clamp01(0.5 + (vnoise(u, v, 4, 17) - 0.5) * 0.9 + (vnoise(u, v, 12, 19) - 0.5) * 0.4);
    out[o] = Math.round(r * 255); out[o + 1] = Math.round(g * 255); out[o + 2] = Math.round(b * 255); out[o + 3] = Math.round(a * 255);
  }
  return out;
}

let tex: THREE.DataTexture | null = null;
let users = 0;
/** Uniform object shared by every CharMaterial program; `.value` is filled by acquireFabricTexture. */
export const fabricUniform: { value: THREE.Texture | null } = { value: null };

/** The shared texture, created on first use and cached. */
export function fabricTexture(): THREE.DataTexture {
  if (!tex) {
    tex = new THREE.DataTexture(fabricPixels(), FABRIC_SIZE, FABRIC_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter; // mips fade the weave into flat colour at distance: no shimmer
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.name = 'ahoy-character-fabric';
    tex.needsUpdate = true;
  }
  fabricUniform.value = tex;
  return tex;
}
/** Figures call these from their constructor / dispose; the texture is freed with the last one and rebuilt lazily by the next. */
export function acquireFabricTexture(): void { users++; fabricTexture(); }
export function releaseFabricTexture(): void {
  users = Math.max(0, users - 1);
  if (users === 0 && tex) { tex.dispose(); tex = null; fabricUniform.value = null; }
}
export function fabricTextureAlive(): boolean { return tex !== null; }
