// Procedural skin textures for sea creatures. The pixel generators are pure (Node-safe, tested); the texture wrappers need
// a canvas and return null when `document` is missing (vitest runs without it).
import * as THREE from 'three';

/** Grey scale-pattern pixels (RGBA, size x size, tiles seamlessly): bright scale centres, dark rims. Used as bump + roughness. */
export function scalePixels(size = 64, rows = 8): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gy = (y / size) * rows;
      const row = Math.floor(gy);
      const gx = (x / size) * rows + (row % 2) * 0.5;
      const fx = gx - Math.floor(gx) - 0.5, fy = gy - row - 0.5;
      const d = Math.hypot(fx, fy * 1.15); // distance from the scale centre
      const dome = Math.max(0, 1 - Math.pow(d / 0.62, 2));
      const rim = Math.max(0, 1 - Math.abs(d - 0.5) / 0.08);
      // Stable per-scale variation so the sheet doesn't look printed.
      const cell = Math.floor(gx) * 7.13 + row * 3.71;
      const jitter = (Math.sin(cell * 12.9898) * 43758.5453) % 1;
      const v = 150 + dome * 80 + Math.abs(jitter) * 20 - rim * 70;
      const o = (y * size + x) * 4;
      px[o] = px[o + 1] = px[o + 2] = Math.max(0, Math.min(255, v));
      px[o + 3] = 255;
    }
  }
  return px;
}

let scaleTex: THREE.CanvasTexture | null | undefined;

/** Shared tiling scale bump/roughness map, or null without a canvas (Node tests). */
export function scaleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (scaleTex !== undefined) return scaleTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) { scaleTex = null; return null; }
  const img = ctx.createImageData(size, size);
  img.data.set(scalePixels(size));
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  scaleTex = t;
  return t;
}

/** Free the shared texture (a later call regenerates it). */
export function disposeFishTextures(): void {
  if (scaleTex) scaleTex.dispose();
  scaleTex = undefined;
}
