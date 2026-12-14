// Wind-sea model shared by the CPU sampler (waves.ts) and the GPU ocean (ocean.ts, fish.ts): pure and deterministic,
// no three.js, no document. A JONSWAP-like spectrum around a wind direction is sampled into 12 Gerstner components
// (deep-water dispersion c = sqrt(g/k): long waves outrun short ones), with Stokes-like sharper crests, a slow wind
// wander and a smooth SEA STATE field (calm in the lee of islands, rolling swell sets in the open sea).
// Everything the shader needs is generated from the SAME numbers, so the GPU and CPU agree.
import { ISLANDS } from '@ahoy/shared';

export const GRAVITY = 9.81;
export const TAU = Math.PI * 2;
/** Storm multiplier ceiling (weather writes 0..this through setWaveScale). */
export const WAVE_SCALE_MAX = 1.8;

/** Wave components per ocean quality tier on the GPU. The CPU sampler always uses all of them. */
export const TIER_COUNTS = { low: 6, medium: 8, high: 12 } as const;
export const WAVE_COUNT = 12;

/** Wind: speed (m/s) sets the spectral peak, dir (rad, direction the waves travel toward) their mean heading. */
export const WIND = { speed: 9.5, dir: 0.62 } as const;

/** Hard bound (m, at weather scale 1 and sea state 1) on the summed vertical displacement. */
export const WAVE_BOUND = 2.9;

export interface Wave {
  dx: number; dz: number;
  /** Wave number (rad/m). */
  k: number;
  /** Phase speed sqrt(g/k) (m/s). */
  c: number;
  /** Amplitude (m). */
  a: number;
  /** Angular frequency k*c (rad/s). */
  om: number;
  /** Initial phase (rad). */
  phi: number;
  /** Horizontal (orbital) Gerstner amplitude qh*a (m). */
  qa: number;
  /** Stokes second-harmonic vertical amplitude 0.5*k*a^2 (m) and horizontal drift amplitude 0.25*k*a^2 (m). */
  sy: number; dr: number;
  /** Wind-wander phase of this component (the energy of components left/right of the mean heading breathes slowly). */
  wc: number; ws: number;
}

/** Short-wave roll-off wavenumber (rad/m): shorter waves are left to the shader's detail normals. */
const HF_CUTOFF = 0.55;

/** JONSWAP spectral density per wavenumber S(k) (m^3/rad) for peak wavenumber kp (PM when gamma = 1). */
export function jonswap(k: number, kp: number, gamma = 3.3): number {
  const w = Math.sqrt(GRAVITY * k), wp = Math.sqrt(GRAVITY * kp);
  const sigma = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) * (w - wp)) / (2 * sigma * sigma * wp * wp));
  const sw = 0.0081 * GRAVITY * GRAVITY * Math.pow(w, -5) * Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(gamma, r);
  return sw * GRAVITY / (2 * w);
}

/** Peak wavenumber of a fully developed sea at wind speed U (PM: wp = 0.877 g / U, k = wp^2 / g). */
export function peakWavenumber(windSpeed: number): number {
  const wp = 0.877 * GRAVITY / windSpeed;
  return wp * wp / GRAVITY;
}

/** Deep-water phase speed. */
export function phaseSpeed(k: number): number { return Math.sqrt(GRAVITY / k); }

const frac = (x: number) => x - Math.floor(x);

/** Per-component vertical bound a (1 + k a / 2) (Gerstner + Stokes second harmonic). */
export function componentBound(w: { a: number; k: number }): number { return w.a * (1 + 0.5 * w.k * w.a); }
/** Bound on the summed vertical displacement at weather scale 1 / sea state 1. */
export function waveBound(ws: readonly Wave[]): number { return ws.reduce((s, w) => s + componentBound(w), 0); }

/**
 * Self-intersection measure: sum of k * |dH/dphase| over components (dH/dphase <= qa + 2*dr), times the weather scale.
 * The surface Jacobian stays positive (no looping crests) while this is <= 1.
 */
export function steepnessSum(ws: readonly Wave[], scale = 1): number {
  return scale * ws.reduce((s, w) => s + w.k * (w.qa + 2 * w.dr), 0);
}

/** Build the component table: deterministic, sorted by amplitude (so the first 6 / 8 carry nearly all the energy). */
export function buildSpectrum(maxScale = WAVE_SCALE_MAX, bound = WAVE_BOUND): Wave[] {
  const n = WAVE_COUNT, lMax = 82, lMin = 4.6;
  const ratio = Math.pow(lMax / lMin, 1 / (n - 1));
  const kp = peakWavenumber(WIND.speed);
  const raw: { dx: number; dz: number; k: number; a: number; phi: number; off: number }[] = [];
  for (let i = 0; i < n; i++) {
    const lambda = lMax / Math.pow(ratio, i);
    const k = TAU / lambda;
    const dk = k * Math.log(ratio);
    // Directional spread: narrow for long swell, wide for short chop; cos-shaped energy weight.
    const spread = 0.3 + 0.85 * (i / (n - 1));
    const off = (frac(i * 0.6180339887 + 0.31) - 0.5) * 2 * spread;
    const dirW = Math.max(0.2, Math.cos((off / spread) * Math.PI * 0.5));
    const dir = WIND.dir + off;
    raw.push({ dx: Math.cos(dir), dz: Math.sin(dir), k, a: Math.sqrt(2 * jonswap(k, kp) * dk * dirW) * Math.exp(-Math.pow(k / HF_CUTOFF, 2)), phi: TAU * frac(i * 0.7548776662 + 0.1), off });
  }
  // Normalise so the hard vertical bound is `bound`, then cap per-component steepness (k a <= 0.28).
  const raw0 = raw.reduce((s, w) => s + w.a, 0);
  for (const w of raw) { w.a = Math.min(w.a * bound / raw0 / 1.02, 0.28 / w.k); }
  for (let it = 0; it < 4; it++) {
    const b = raw.reduce((s, w) => s + w.a * (1 + 0.5 * w.k * w.a), 0);
    for (const w of raw) w.a = Math.min(w.a * bound / b, 0.28 / w.k);
  }
  raw.sort((p, q) => q.a - p.a);
  // Horizontal orbital share qh: as large as the self-intersection limit allows at the storm ceiling.
  const sa = raw.reduce((s, w) => s + w.k * w.a, 0), sa2 = raw.reduce((s, w) => s + w.k * w.k * w.a * w.a, 0);
  const qh = Math.max(0.25, Math.min(0.9, (0.94 / maxScale - sa2) / sa));
  return raw.map((w) => {
    const k = w.k;
    return {
      dx: w.dx, dz: w.dz, k, c: phaseSpeed(k), a: w.a, om: k * phaseSpeed(k), phi: w.phi,
      qa: qh * w.a, sy: 0.5 * k * w.a * w.a, dr: 0.25 * k * w.a * w.a,
      wc: Math.cos(w.off * 2.1 + 0.9), ws: Math.sin(w.off * 2.1 + 0.9),
    };
  });
}

// ───────── wind wander and sea state ─────────

/** Slow breathing of the wind direction (period ~ 7 min): left/right components trade energy; factor stays in [1-WANDER, 1]. */
export const WANDER = 0.28;
export const WANDER_W = TAU / 420;
export function wanderFactor(w: Wave, sw: number, cw: number): number { return 1 - WANDER * (0.5 + 0.5 * (sw * w.wc + cw * w.ws)); }

export const ENV_MIN = 0.12;
/** Island shelter: calm within the island radius + this margin fading out (m). */
export const SHELTER_FADE = 420;
export const SHELTER_DEPTH = 0.72;
/** Group (swell set) periods (s): sets of larger waves roll through every ~62 s and ~93 s, so ~40..90 s apart. */
export const SET_PERIODS = [62, 93] as const;
/** Group travel speed (m/s) along the wind: half the peak phase speed. */
export const GROUP_SPEED = 0.5 * phaseSpeed(peakWavenumber(WIND.speed));
export const SET_DEPTH = 0.28;
/** Squall/lull noise field: [direction x, z, spatial frequency (rad/m), temporal frequency (rad/s), phase, weight]. */
export const NOISE_TERMS: readonly (readonly [number, number, number, number, number, number])[] = [
  [0.83, 0.56, 0.0027, 0.011, 0.7, 0.5],
  [-0.41, 0.91, 0.0041, -0.0083, 2.9, 0.33],
  [0.97, -0.25, 0.0069, 0.0157, 5.1, 0.17],
];
export const OPEN_BASE = 0.7, OPEN_SWING = 0.32;

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Shelter 0..1 (1 right at an island, 0 beyond radius + SHELTER_FADE). */
export function shelterAt(x: number, z: number): number {
  let s = 0;
  for (const i of ISLANDS) s = Math.max(s, 1 - smoothstep(i.radius * 0.95, i.radius * 0.95 + SHELTER_FADE, Math.hypot(x - i.x, z - i.z)));
  return s;
}

/** Swell-set factor 1 +- SET_DEPTH at time-along-the-wind `tau` (periodic over lcm of SET_PERIODS = 5766 s). */
export function swellSet(tau: number): number {
  return 1 + SET_DEPTH * (Math.sin(tau * TAU / SET_PERIODS[0]) * 0.6 + Math.sin(tau * TAU / SET_PERIODS[1] + 1.7) * 0.4);
}

/** Open-water squall/lull noise in [OPEN_BASE - OPEN_SWING, OPEN_BASE + OPEN_SWING]. */
export function openNoise(x: number, z: number, t: number): number {
  let n = 0;
  for (const [dx, dz, ks, ws, ph, wt] of NOISE_TERMS) n += Math.sin((dx * x + dz * z) * ks + t * ws + ph) * wt;
  return OPEN_BASE + OPEN_SWING * n;
}

/** Sea state 0.12..1: the share of the full wind sea present at world (x, z) and time t. */
export function seaState(x: number, z: number, t: number, shelter = shelterAt(x, z)): number {
  const tau = t - (Math.cos(WIND.dir) * x + Math.sin(WIND.dir) * z) / GROUP_SPEED;
  const e = openNoise(x, z, t) * swellSet(tau) * (1 - SHELTER_DEPTH * shelter);
  return Math.max(ENV_MIN, Math.min(1, e));
}

// ───────── surface evaluation (the reference the GLSL mirrors) ─────────

export interface Surface { x: number; y: number; z: number }

/**
 * Unscaled Gerstner displacement of the first `count` components at label position (px, pz) and time t.
 * Multiply by (weather scale * fade * shoal * sea state) to get the visible surface.
 */
export function surfaceAt(ws: readonly Wave[], px: number, pz: number, t: number, count = ws.length, out: Surface = { x: 0, y: 0, z: 0 }): Surface {
  const sw = Math.sin(t * WANDER_W), cw = Math.cos(t * WANDER_W);
  let ox = 0, oy = 0, oz = 0;
  for (let i = 0; i < count; i++) {
    const w = ws[i]!;
    const ph = w.k * (w.dx * px + w.dz * pz) - w.om * t + w.phi;
    const s = Math.sin(ph), c = Math.cos(ph), c2 = 1 - 2 * s * s;
    const aw = wanderFactor(w, sw, cw);
    const h = aw * (w.qa * c + w.dr * c2);
    ox += w.dx * h; oz += w.dz * h;
    oy += aw * (w.a * s - w.sy * c2);
  }
  out.x = ox; out.y = oy; out.z = oz;
  return out;
}

// ───────── GLSL generation ─────────

function g(n: number): string {
  let s = n.toPrecision(9);
  if (!/[.e]/.test(s)) s += '.0';
  else if (/^-?\d+e/.test(s)) s = s.replace('e', '.0e');
  return s;
}

/** GLSL for the sea state: `float seaShelter(vec2 p)` and `float seaStateS(vec2 p, float t, float shelter)`. */
export function seaStateGLSL(): string {
  const isl = ISLANDS.map((i) => `  s = max(s, 1.0 - smoothstep(${g(i.radius * 0.95)}, ${g(i.radius * 0.95 + SHELTER_FADE)}, length(p - vec2(${g(i.x)}, ${g(i.z)}))));`).join('\n');
  const noise = NOISE_TERMS.map(([dx, dz, ks, ws, ph, wt]) => `  n += sin(dot(p, vec2(${g(dx)}, ${g(dz)})) * ${g(ks)} + t * ${g(ws)} + ${g(ph)}) * ${g(wt)};`).join('\n');
  return /* glsl */ `
float seaShelter(vec2 p) {
  float s = 0.0;
${isl}
  return s;
}
float seaStateS(vec2 p, float t, float shelter) {
  float n = 0.0;
${noise}
  float openS = ${g(OPEN_BASE)} + ${g(OPEN_SWING)} * n;
  float tau = t - dot(p, vec2(${g(Math.cos(WIND.dir))}, ${g(Math.sin(WIND.dir))})) * ${g(1 / GROUP_SPEED)};
  float swSet = 1.0 + ${g(SET_DEPTH)} * (sin(tau * ${g(TAU / SET_PERIODS[0])}) * 0.6 + sin(tau * ${g(TAU / SET_PERIODS[1])} + 1.7) * 0.4);
  return clamp(openS * swSet * (1.0 - ${g(SHELTER_DEPTH)} * shelter), ${g(ENV_MIN)}, 1.0);
}
float seaState(vec2 p, float t) { return seaStateS(p, t, seaShelter(p)); }
`;
}

/**
 * GLSL: `void waveSurface(vec2 p, float t, float amp, out vec3 d, out vec3 tx, out vec3 tz)` gives the displacement and
 * the surface tangents (d/dx, d/dz) of the first WAVE_TIER components, all scaled by `amp`; `vec3 waveDisplace(p, t)`
 * is the sea-state-scaled displacement used by fish and splashes. Component i is compiled in only when WAVE_TIER > i.
 */
export function waveSurfaceGLSL(ws: readonly Wave[]): string {
  const body = ws.map((w, i) => `#if WAVE_TIER > ${i}
  ph = ${g(w.k)} * (${g(w.dx)} * p.x + ${g(w.dz)} * p.y) - ${g(w.om)} * t + ${g(w.phi)};
  s = sin(ph); c = cos(ph); c2 = 1.0 - 2.0 * s * s; s2 = 2.0 * s * c;
  aw = 1.0 - ${g(WANDER)} * (0.5 + 0.5 * (sw * ${g(w.wc)} + cw * ${g(w.ws)}));
  h = aw * (${g(w.qa)} * c + ${g(w.dr)} * c2);
  dY = aw * (${g(w.a)} * c + ${g(2 * w.sy)} * s2);
  kH = ${g(w.k)} * aw * (-${g(w.qa)} * s - ${g(2 * w.dr)} * s2);
  d += vec3(${g(w.dx)} * h, aw * (${g(w.a)} * s - ${g(w.sy)} * c2), ${g(w.dz)} * h);
  txx += ${g(w.dx * w.dx)} * kH; txz += ${g(w.dx * w.dz)} * kH; tzz += ${g(w.dz * w.dz)} * kH;
  tyx += ${g(w.k * w.dx)} * dY; tyz += ${g(w.k * w.dz)} * dY;
#endif`).join('\n');
  return /* glsl */ `
#ifndef WAVE_TIER
#define WAVE_TIER ${ws.length}
#endif
${seaStateGLSL()}
void waveSurface(vec2 p, float t, float amp, out vec3 d, out vec3 tx, out vec3 tz) {
  d = vec3(0.0);
  float txx = 0.0, txz = 0.0, tzz = 0.0, tyx = 0.0, tyz = 0.0;
  float ph, s, c, c2, s2, aw, h, dY, kH;
  float sw = sin(t * ${g(WANDER_W)}), cw = cos(t * ${g(WANDER_W)});
${body}
  d *= amp;
  tx = vec3(1.0 + txx * amp, tyx * amp, txz * amp);
  tz = vec3(txz * amp, tyz * amp, 1.0 + tzz * amp);
}
vec3 waveDisplace(vec2 p, float t) {
  vec3 d, tx, tz;
  waveSurface(p, t, seaState(p, t), d, tx, tz);
  return d;
}
`;
}
