// Shared wave model. The same constants drive the GPU ocean (Gerstner vertex displacement) and the CPU
// sampler used to bob/roll ships, chests and wrecks, so floating things ride the visible water.
// Purely visual — the server simulation knows nothing about waves.

import { ISLANDS, seabedDepth, shoalFactor } from '@ahoy/shared';

const G = 9.81;

interface WaveDef { dir: number; length: number; steep: number }

/** Gentle, stylized swell: a long dominant wave plus a few shorter chop layers. */
const DEFS: WaveDef[] = [
  { dir: 0.55, length: 54, steep: 0.11 },
  { dir: -0.35, length: 33, steep: 0.09 },
  { dir: 1.85, length: 19, steep: 0.075 },
  { dir: 2.7, length: 11, steep: 0.06 },
];

export interface Wave { dx: number; dz: number; k: number; c: number; a: number }

export const WAVES: Wave[] = DEFS.map((d) => {
  const k = (2 * Math.PI) / d.length;
  return { dx: Math.cos(d.dir), dz: Math.sin(d.dir), k, c: Math.sqrt(G / k), a: d.steep / k };
});

/** Displacement fades out with distance from the ocean patch center (hides aliasing on coarse far facets). */
export const WAVE_FADE_START = 260;
export const WAVE_FADE_END = 900;

/** Current center of the ocean patch (follows the camera target). Kept here so CPU sampling matches the GPU fade. */
const center = { x: 0, z: 0 };
export function setWaveCenter(x: number, z: number): void { center.x = x; center.z = z; }

/**
 * Global wave amplitude multiplier (weather: storms raise the sea). The CPU sampler and the GPU ocean share it —
 * `waveScaleUniform` is attached by reference to the ocean material — so floating objects stay on the visible water.
 * Change it slowly (it is read before and after the ocean update within one frame).
 */
export const WAVE_SCALE_MAX = 1.8;
let waveScale = 1;
export const waveScaleUniform = { value: 1 };
export function setWaveScale(s: number): void {
  waveScale = Math.max(0, Math.min(WAVE_SCALE_MAX, s));
  waveScaleUniform.value = waveScale;
}
export function getWaveScale(): number { return waveScale; }

// ───────── Shoaling: waves die out toward the shore ─────────
// The real sea surface does not run up a beach: swell shoals and breaks in the shallows. We damp the wave amplitude by
// the water depth (shared `shoalFactor`), so the surface reaches the waterline at the still-water level and a crest can
// never wash over walkable beach. The damping is baked ONCE into a coarse grid (1 byte per cell) that BOTH the CPU
// sampler below and the ocean vertex shader (as a texture) read, so they agree to the pixel and the per-frame cost is
// a bilinear lookup instead of a terrain evaluation.

/** Cell size (m) of the shoal grid and its margin (m) around the islands (shelf depth passes 6 m by ~1.5 shorelines). */
export const SHOAL_CELL = 2;
const SHOAL_MARGIN = 140;

function bakeShoal() {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const i of ISLANDS) {
    const r = i.radius * 1.25 * 1.6 + SHOAL_MARGIN * 0.3;
    x0 = Math.min(x0, i.x - r); x1 = Math.max(x1, i.x + r); z0 = Math.min(z0, i.z - r); z1 = Math.max(z1, i.z + r);
  }
  x0 = Math.floor(x0 / SHOAL_CELL) * SHOAL_CELL; z0 = Math.floor(z0 / SHOAL_CELL) * SHOAL_CELL;
  const w = Math.ceil((x1 - x0) / SHOAL_CELL) + 1, h = Math.ceil((z1 - z0) / SHOAL_CELL) + 1;
  const data = new Uint8Array(w * h).fill(255);
  for (const i of ISLANDS) {
    const r = i.radius * 1.25 * 1.6 + SHOAL_MARGIN * 0.3;
    const ix0 = Math.max(0, Math.floor((i.x - r - x0) / SHOAL_CELL)), ix1 = Math.min(w - 1, Math.ceil((i.x + r - x0) / SHOAL_CELL));
    const iz0 = Math.max(0, Math.floor((i.z - r - z0) / SHOAL_CELL)), iz1 = Math.min(h - 1, Math.ceil((i.z + r - z0) / SHOAL_CELL));
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      data[iz * w + ix] = Math.round(shoalFactor(seabedDepth(x0 + ix * SHOAL_CELL, z0 + iz * SHOAL_CELL)) * 255);
    }
  }
  return { x0, z0, w, h, data };
}
/** The baked grid: texel (ix, iz) is the damping at world (x0 + ix*SHOAL_CELL, z0 + iz*SHOAL_CELL); 255 = full waves. */
export const SHOAL = bakeShoal();

/** Wave damping 0..1 at world (x, z) (bilinear in the baked grid; 1 away from every island). */
export function shoalAt(x: number, z: number): number {
  const fx = (x - SHOAL.x0) / SHOAL_CELL, fz = (z - SHOAL.z0) / SHOAL_CELL;
  if (fx < 0 || fz < 0 || fx > SHOAL.w - 1 || fz > SHOAL.h - 1) return 1;
  const ix = Math.min(SHOAL.w - 2, Math.floor(fx)), iz = Math.min(SHOAL.h - 2, Math.floor(fz));
  const u = fx - ix, v = fz - iz, d = SHOAL.data, w = SHOAL.w, o = iz * w + ix;
  return ((d[o]! * (1 - u) + d[o + 1]! * u) * (1 - v) + (d[o + w]! * (1 - u) + d[o + w + 1]! * u) * v) / 255;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Approximate water surface height at world (x, z) and time t (seconds). Ignores Gerstner horizontal shift (fine for bobbing). */
export function waveHeight(x: number, z: number, t: number): number {
  let y = 0;
  for (const w of WAVES) y += w.a * Math.sin(w.k * (w.dx * x + w.dz * z - w.c * t));
  const d = Math.hypot(x - center.x, z - center.z);
  return y * waveScale * (1 - smoothstep(WAVE_FADE_START, WAVE_FADE_END, d)) * shoalAt(x, z);
}

function f(n: number): string {
  const s = n.toFixed(6);
  return s;
}

/** GLSL: `vec3 waveDisplace(vec2 p, float t)` returning Gerstner (dx, dy, dz) at world xz. */
export const WAVE_GLSL = /* glsl */ `
vec3 waveDisplace(vec2 p, float t) {
  vec3 o = vec3(0.0);
  float ph;
${WAVES.map((w) => `  ph = ${f(w.k)} * (dot(vec2(${f(w.dx)}, ${f(w.dz)}), p) - ${f(w.c)} * t);
  o.x += ${f(w.dx * w.a)} * cos(ph);
  o.z += ${f(w.dz * w.a)} * cos(ph);
  o.y += ${f(w.a)} * sin(ph);`).join('\n')}
  return o;
}
`;

/** Sum of amplitudes — used to normalize crest height for foam. */
export const WAVE_MAX_AMP = WAVES.reduce((s, w) => s + w.a, 0);
