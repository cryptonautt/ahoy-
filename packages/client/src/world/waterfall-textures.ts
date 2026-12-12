// Procedural flow-noise texture for the Hushfall sheets: generated once, tileable. R = soft blobs, G = streaks stretched along
// the flow, B = fine grain. The pure data builder works anywhere (Node tests); the texture needs a canvas and is null without one,
// in which case the shader falls back to its own procedural noise.
import * as THREE from 'three';
import { hash } from '@ahoy/shared';

const sm = (t: number): number => t * t * (3 - 2 * t);

/** Tileable value noise with `cx` x `cy` lattice cells. */
function tile(size: number, cx: number, cy: number, seed: number, out: Float32Array): void {
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = (x / size) * cx, fy = (y / size) * cy, ix = Math.floor(fx), iy = Math.floor(fy), tx = sm(fx - ix), ty = sm(fy - iy);
    const h = (i: number, j: number): number => hash(((i % cx) + cx) % cx, ((j % cy) + cy) % cy, seed);
    const a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * tx, b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * tx;
    out[y * size + x] = a + (b - a) * ty;
  }
}

/** RGBA bytes (size x size), deterministic and tileable in both axes. */
export function flowNoiseData(size = 128, seed = 7): Uint8Array {
  const n = size * size, a = new Float32Array(n), b = new Float32Array(n), c = new Float32Array(n), d = new Float32Array(n), e = new Float32Array(n);
  tile(size, 4, 4, seed, a); tile(size, 8, 8, seed + 1, b);
  tile(size, 24, 3, seed + 2, c); tile(size, 12, 2, seed + 3, d);
  tile(size, 32, 32, seed + 4, e);
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = Math.round(Math.min(1, a[i]! * 0.65 + b[i]! * 0.35) * 255);
    out[i * 4 + 1] = Math.round(Math.min(1, c[i]! * 0.6 + d[i]! * 0.4) * 255);
    out[i * 4 + 2] = Math.round(e[i]! * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** The texture, or null when there is no document/canvas (Node tests, workers). */
export function makeFlowTexture(size = 128): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(size, size);
  img.data.set(flowNoiseData(size));
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  return tex;
}
