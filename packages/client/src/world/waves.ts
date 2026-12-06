// Shared wave model. The same constants drive the GPU ocean (Gerstner vertex displacement) and the CPU
// sampler used to bob/roll ships, chests and wrecks, so floating things ride the visible water.
// Purely visual — the server simulation knows nothing about waves.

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

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Approximate water surface height at world (x, z) and time t (seconds). Ignores Gerstner horizontal shift (fine for bobbing). */
export function waveHeight(x: number, z: number, t: number): number {
  let y = 0;
  for (const w of WAVES) y += w.a * Math.sin(w.k * (w.dx * x + w.dz * z - w.c * t));
  const d = Math.hypot(x - center.x, z - center.z);
  return y * waveScale * (1 - smoothstep(WAVE_FADE_START, WAVE_FADE_END, d));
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
