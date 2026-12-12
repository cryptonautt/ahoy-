// Pure, testable sky parameters (no three.js, no DOM): cloud layer mix per weather, moon phase and the night light curve.
// world/atmosphere.ts feeds these into the sky dome uniforms and the light rig; sky-glsl.ts consumes the layer mix.
import { ATMOSPHERE_EPOCH_MS, DAY_LENGTH_MS } from '@ahoy/shared';

function clamp01(x: number): number { return x < 0 ? 0 : x > 1 ? 1 : x; }
/** Ascending edges only (e0 < e1), like the GLSL in the sky shaders. */
export function smooth01(e0: number, e1: number, x: number): number { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }

// ───────── moon ─────────

export const SYNODIC_DAYS = 29.530588;
/** How far the game's moon swings around "full" (0.5): the moon is always a gibbous-to-full disk so nights stay bright. */
export const PHASE_SWING = 0.15;

/** Moon phase 0..1 (0 new, 0.5 full) from the shared server time. Periodic (one synodic month of game days), deterministic. */
export function moonPhaseAt(ms: number): number {
  const days = (ms - ATMOSPHERE_EPOCH_MS) / DAY_LENGTH_MS;
  return 0.5 + PHASE_SWING * Math.sin(2 * Math.PI * (days / SYNODIC_DAYS));
}

/** Illuminated fraction 0..1 of a phase. */
export function moonIllumination(phase: number): number { return (1 - Math.cos(2 * Math.PI * phase)) * 0.5; }

/** Light multiplier from the phase: a full moon is 1, the dimmest game phase about 0.93. */
export function moonPhaseLight(phase: number): number { return 0.85 + 0.15 * moonIllumination(phase); }

/**
 * Weight 0..1 of the moon as the key light. Zero once the sun is clearly up (sun above 0.06, where the sun key is already full, so day light is untouched; the key crossfades sun to moon through twilight, no
 * dip and no pop), full once the sun is well down and the moon is up. A moon below the horizon keeps a
 * share (35 %) (starlight/skyglow) so shadows and shading never vanish.
 */
export function moonKeyScale(sunY: number, moonY: number): number {
  const night = 1 - smooth01(-0.1, 0.06, sunY);
  return night * moonUp(moonY);
}

/** Share of the moon's full key strength by its elevation: 0.35 below the horizon (skyglow), 1 once it is clear of it. */
export function moonUp(moonY: number): number { return 0.35 + 0.65 * smooth01(-0.05, 0.12, moonY); }

/** Ambient multiplier that makes up for a low or set moon at night (the sky itself glows), 1 by day and with the moon high. */
export function moonAmbientBoost(sunY: number, moonY: number): number {
  const night = 1 - smooth01(-0.1, 0.06, sunY);
  return 1 + 0.5 * night * (1 - smooth01(-0.05, 0.12, moonY));
}

/** Moon share of the cloud/sea lighting 0..1 (continuous, shares the sun's weight so the two cross-fade through dusk). */
export function moonShare(sunY: number, moonY: number, phase: number): number {
  const sun = smooth01(-0.1, 0.05, sunY);
  return (1 - sun) * (0.2 + 0.8 * smooth01(-0.05, 0.15, moonY)) * moonPhaseLight(phase);
}

// ───────── night ambient floor ─────────

/** Minimum (luminance of hemisphere colour x intensity) at full night in any weather: nowhere is ever black. */
export const NIGHT_AMBIENT_FLOOR = 0.9;
/** Weight of the night floor given the sun's daylight (0..1): 1 at night, 0 by day. Smooth in daylight. */
export function nightFloorWeight(daylight: number): number { return 1 - smooth01(0.0, 0.6, daylight); }
/** The ambient floor to enforce for a given daylight. */
export function ambientFloor(daylight: number): number { return NIGHT_AMBIENT_FLOOR * nightFloorWeight(daylight); }

/** Relative scene brightness (linear): key on a flat surface plus ambient. Used by tests to tune night vs day. */
export function sceneBrightness(keyLum: number, keyI: number, keyScale: number, keyY: number, hemiLum: number, hemiI: number, fillLum: number, fillI: number): number {
  return keyLum * keyI * keyScale * Math.max(0.16, Math.min(1, keyY)) + hemiLum * hemiI * 0.9 + fillLum * fillI * 0.25;
}

// ───────── cloud layers ─────────

export interface CloudLayers {
  /** High thin cirrus streaks. */
  cirrus: number;
  /** Mackerel sky (cirrocumulus). */
  cirrocu: number;
  /** Mid-level altocumulus rolls. */
  altocu: number;
  /** Low flat grey stratus deck. */
  stratus: number;
  /** Cumulus coverage (volumetric). */
  cumulus: number;
  /** Cumulonimbus: tall dark towers with anvils (storm). */
  cb: number;
  /** Darkness of the cloud bases 0..1 (rain/storm). */
  dark: number;
}

export interface CloudWeather { cloudCover: number; rain: number; storm: number }

/**
 * Cloud type mix from the shared weather: clear = a few wispy fair-weather cumulus plus cirrus, partly cloudy = mackerel
 * sky and altocumulus rolls, overcast = thick grey stratus under heavy cumulus, storm = dark cumulonimbus with anvils.
 */
export function cloudLayers(w: CloudWeather, out: CloudLayers = { cirrus: 0, cirrocu: 0, altocu: 0, stratus: 0, cumulus: 0, cb: 0, dark: 0 }): CloudLayers {
  const c = clamp01(w.cloudCover), storm = clamp01(w.storm), rain = clamp01(w.rain);
  const over = smooth01(0.55, 0.95, c);
  out.cumulus = clamp01(0.12 + 1.05 * smooth01(0.1, 0.92, c));
  out.stratus = clamp01(over * (0.55 + 0.45 * rain) + 0.3 * storm);
  out.cirrus = clamp01((0.55 - 0.3 * smooth01(0.3, 0.9, c)) * (1 - 0.8 * over));
  out.cirrocu = clamp01(smooth01(0.2, 0.5, c) * (1 - smooth01(0.6, 0.9, c)) * 0.9);
  out.altocu = clamp01((0.15 + 0.7 * smooth01(0.3, 0.75, c)) * (1 - 0.55 * over));
  out.cb = storm;
  out.dark = clamp01(0.45 * rain + 0.55 * storm + 0.15 * over);
  return out;
}

/** Raymarch step counts per quality tier for the dome cloud march: [view steps, light steps]. Low = 2D layers only. */
export const SKY_CLOUD_STEPS = { low: [0, 0], medium: [6, 2], high: [12, 3] } as const satisfies Record<string, readonly [number, number]>;
