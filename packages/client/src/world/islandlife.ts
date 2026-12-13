// Island life helpers that need no THREE and no scene: the shared sky as the islands read it, wind sway amplitudes, wetness
// easing, lamp / firefly gating, villager fade rates, particle and light budgets. Pure, so they are unit-tested
// (islandlife.test.ts) and shared by world/islandweather.ts, world/nightlife.ts, world/settlements.ts and world/animals.ts.
import { composeAtmosphere, type AtmosphereState, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// ───────── The sky the islands share with the sea ─────────

const FALLBACK_SKY: AtmosphereState = composeAtmosphere(0.5, 0, 0);

/** The live shared sky (window.__ahoyAtmo.state), or a clear noon if the atmosphere is not running. */
export function currentSky(): AtmosphereState {
  const a = typeof window !== 'undefined' ? (window as unknown as { __ahoyAtmo?: { state?: AtmosphereState | null } }).__ahoyAtmo : undefined;
  return a?.state ?? FALLBACK_SKY;
}

/** Current lightning flash 0..1 (the same one that lights the sea), 0 when there is none. */
export function currentFlash(): number {
  const a = typeof window !== 'undefined' ? (window as unknown as { __ahoyAtmo?: { lightning?: { flash?: number } | null } }).__ahoyAtmo : undefined;
  const f = a?.lightning?.flash;
  return typeof f === 'number' && Number.isFinite(f) ? clamp01(f) : 0;
}

// ───────── Pure helpers (unit-tested) ─────────

export interface Sway {
  /** Displacement (m) at 10 m above the tree's base at the peak of a gust. */
  amp: number;
  /** Extra high-frequency thrash of palm fronds and leaves (m at the leaf tips). */
  flutter: number;
}

/** How far trees bend: a breeze barely stirs them, a gale and a storm throw them about. */
export function swayFor(wind: number, storm: number): Sway {
  const w = clamp01(wind), s = clamp01(storm);
  return { amp: 0.04 + 0.9 * w * w + 0.7 * s, flutter: 0.02 + 0.22 * w + 0.35 * s };
}

/** Unit wind vector on world x/z from the shared heading (the direction the wind blows TOWARD). */
export function windVector(windDirection: number): { x: number; z: number } {
  return { x: Math.cos(windDirection), z: Math.sin(windDirection) };
}

/**
 * Ease the island's wetness (0 dry .. 1 soaked) toward what the rain asks for: it soaks in over a few seconds and dries out
 * about ten times slower.
 */
export function easeWetness(current: number, rain: number, dt: number): number {
  const target = smooth(0.05, 0.6, rain);
  const rate = target > current ? 0.35 : 0.035;
  const k = 1 - Math.exp(-rate * Math.max(0, dt));
  return clamp01(current + (target - current) * k);
}

/** Colour multiplier of a wet surface (1 dry .. ~0.7 soaked). */
export function wetMultiplier(wet: number): number { return 1 - 0.3 * clamp01(wet); }
/** Roughness of a wet surface: shinier when soaked. */
export function wetRoughness(base: number, wet: number): number { return base * (1 - 0.35 * clamp01(wet)); }

/** Street lamps, torches and the plaza bonfire burn when the light fades. */
export function lampsOn(daylight: number): boolean { return daylight < 0.4; }
/** How brightly they burn 0..1 (full by true dusk, off by mid-morning). */
export function lampLevel(daylight: number): number { return 1 - smooth(0.15, 0.45, daylight); }

/** Fireflies come out at dusk and in the dark, and stay in when it rains or blows hard. */
export function fireflyLevel(daylight: number, rain: number, wind: number): number {
  return (1 - smooth(0.1, 0.5, daylight)) * (1 - smooth(0.05, 0.3, rain)) * (1 - smooth(0.6, 0.9, wind));
}

/** Move a 0..1 fade toward present/absent at `rate` per second. */
export function routineFade(current: number, present: boolean, dt: number, rate = 1.2): number {
  const target = present ? 1 : 0;
  const step = rate * Math.max(0, dt);
  return current < target ? Math.min(target, current + step) : Math.max(target, current - step);
}

/** Rain-on-land splash particles drawn around the camera. */
export function splashCount(rain: number, quality: Quality): number {
  const cap: Record<Quality, number> = { low: 300, medium: 300, high: 300 }; // same weather on every level
  return Math.round(cap[quality] * smooth(0.05, 0.7, rain));
}

/** Real point lights (lamps, bonfire) the scene may carry per quality. The rest of the lamps are emissive only. */
export const LIGHT_BUDGET: Record<Quality, number> = { low: 4, medium: 4, high: 4 }; // Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness).
/** Fireflies per island view per quality. */
export const FIREFLY_CAP: Record<Quality, number> = { low: 90, medium: 90, high: 90 }; // Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness).
/** Mist sprites per island (Sleeper's Isle is the mistiest) per quality. */
export function mistSprites(def: Pick<IslandDef, 'id'>, quality: Quality): number {
  void quality; // same mist on every level (fairness: quality never changes what is in the world)
  return def.id === 'sleepers_isle' ? 16 : 7;
}

/** A flag's cloth wave: per-vertex height offsets along the cloth (0 at the pole, 1 at the free edge). */
export function flagWave(u: number, t: number, wind: number, phase = 0): number {
  const amp = 0.06 + 0.32 * clamp01(wind);
  return Math.sin(t * (3 + 6 * wind) - u * 5 + phase) * amp * u;
}

