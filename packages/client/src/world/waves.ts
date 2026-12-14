// Shared wave model. The same constants drive the GPU ocean (Gerstner vertex displacement) and the CPU
// sampler used to bob/roll ships, chests and wrecks, so floating things ride the visible water.
// Purely visual — the server simulation knows nothing about waves.

import { ISLANDS, seabedDepth, shoalFactor } from '@ahoy/shared';

import { WAVE_SCALE_MAX as SPECTRUM_SCALE_MAX, buildSpectrum, seaState, surfaceAt, waveBound, waveSurfaceGLSL, type Surface, type Wave } from './ocean-spectrum';

export type { Wave };

/**
 * The wind-sea table: 12 Gerstner components from a JONSWAP-like spectrum (ocean-spectrum.ts), sorted by amplitude. The CPU
 * sampler below always uses all of them; the GPU compiles the first 6 / 8 / 12 per quality tier (the tail is small).
 */
export const WAVES: Wave[] = buildSpectrum(SPECTRUM_SCALE_MAX);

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
export const WAVE_SCALE_MAX = SPECTRUM_SCALE_MAX;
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

const scratch: Surface = { x: 0, y: 0, z: 0 };

/**
 * Water surface height at world (x, z) and time t (seconds): the same model as the GPU vertex shader. The visible vertex
 * at world position q was displaced horizontally from its label position p (Gerstner), so one fixed-point step finds p and
 * the height is read there, which keeps the CPU within a few cm of the rendered surface even in steep seas.
 */
export function waveHeight(x: number, z: number, t: number): number {
  const d = Math.hypot(x - center.x, z - center.z);
  const amp = waveScale * (1 - smoothstep(WAVE_FADE_START, WAVE_FADE_END, d)) * shoalAt(x, z);
  if (amp <= 0) return 0;
  const a = amp * seaState(x, z, t);
  surfaceAt(WAVES, x, z, t, WAVES.length, scratch);
  const px = x - scratch.x * a, pz = z - scratch.z * a;
  return surfaceAt(WAVES, px, pz, t, WAVES.length, scratch).y * a;
}

/** GLSL: `waveSurface`, `waveDisplace(vec2 p, float t)` (Gerstner dx, dy, dz at world xz, sea state applied), `seaState`. */
export const WAVE_GLSL = waveSurfaceGLSL(WAVES);

/** Hard bound (m) on |waveHeight| at weather scale 1; multiply by the weather scale for storms. */
export const WAVE_MAX_AMP = waveBound(WAVES);
/** Reference crest height (m) the ocean shader normalises foam against (a typical open-sea crest, not the bound). */
export const WAVE_CREST_REF = 1.7;
