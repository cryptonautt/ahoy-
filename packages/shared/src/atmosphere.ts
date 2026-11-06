// AHOY shared atmosphere model (GDD §14.2): day/night cycle, weather fronts, fog/visibility, wind and wave scale.
// Pure, deterministic functions of server time in milliseconds — every client (and, later, the server) computes the
// same sky from the same clock. No randomness, no globals, no DOM.
//
// Timeline:
//  - One day lasts DAY_LENGTH_MS (24 real minutes). timeOfDay 0 = midnight, 0.5 = noon. Daylight is stretched to
//    DAYLIGHT_FRACTION of the cycle (sunrise 0.19, sunset 0.81) so nights stay short and playable.
//  - Weather comes in fronts of WEATHER_FRONT_MS. Each front has a hashed severity target (0 clear, 1 overcast,
//    2 rain, 3 storm); the continuous severity eases from the previous front's target over 50 s + 40 s per level,
//    so a clear → storm change rolls through overcast and rain on the way. Every derived value is a continuous
//    function of severity and time, so nothing ever jumps.

export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';
export type Weather = 'clear' | 'overcast' | 'rain' | 'storm';
export const WEATHERS: readonly Weather[] = ['clear', 'overcast', 'rain', 'storm'];

export const DAY_LENGTH_MS = 24 * 60 * 1000;
/** Fraction of the day the sun is above the horizon. */
export const DAYLIGHT_FRACTION = 0.62;
export const SUNRISE_TOD = 0.5 - DAYLIGHT_FRACTION / 2;
export const SUNSET_TOD = 0.5 + DAYLIGHT_FRACTION / 2;
/** Phase boundaries (timeOfDay). Dawn spans pre-sunrise twilight + golden hour; dusk the golden hour + twilight. */
export const PHASE_BOUNDS = { dawnStart: 0.15, dayStart: 0.26, duskStart: 0.74, nightStart: 0.85 } as const;
/** Length of one weather front. */
export const WEATHER_FRONT_MS = 6 * 60 * 1000;
/** Transition between fronts: base + per severity level changed. */
export const WEATHER_TRANSITION_BASE_MS = 50 * 1000;
export const WEATHER_TRANSITION_PER_LEVEL_MS = 40 * 1000;
/** Anchor: timeOfDay 0 (midnight) and front 0 start here. Any fixed value works; this one is 2026-01-01T00:00Z. */
export const ATMOSPHERE_EPOCH_MS = 1767225600000;
/** Weighted front table: probability of each severity target. */
export const WEATHER_WEIGHTS: Record<Weather, number> = { clear: 0.4, overcast: 0.27, rain: 0.2, storm: 0.13 };
/** Visibility (m) per weather level in daylight; night multiplies by NIGHT_VISIBILITY. Storm stays well above the
 *  longest cannon range (≈ 290 m) so combat remains readable. */
export const VISIBILITY_BY_LEVEL: readonly number[] = [1500, 1200, 800, 520];
export const NIGHT_VISIBILITY = 0.85;
/** Wave amplitude multiplier per level (shared wave model; 1 = the calm baseline sea). */
export const WAVE_SCALE_BY_LEVEL: readonly number[] = [1, 1.08, 1.28, 1.7];
/** Base wind strength 0..1 per level (gusts add up to ±15 %). */
export const WIND_BY_LEVEL: readonly number[] = [0.28, 0.42, 0.62, 0.95];
const CLOUD_BY_LEVEL: readonly number[] = [0.3, 0.82, 0.93, 1];
const RAIN_BY_LEVEL: readonly number[] = [0, 0, 0.7, 1];
/** Sun path tilt from vertical (rad): noon elevation = 90° − tilt. */
const SUN_TILT = 0.52;
/** Horizontal direction the sun rises toward (unit xz); it sets opposite, toward (-0.62, -0.76) as in the classic
 *  sunset palette. */
const EAST = { x: 0.632, z: 0.775 };
/** Horizontal "south" (perpendicular to EAST) the noon sun leans toward. */
const SOUTH = { x: -0.775, z: 0.632 };

export interface Vec3 { x: number; y: number; z: number }

export interface AtmosphereState {
  /** Server time this state was computed for (ms). */
  time: number;
  /** 0..1, 0 = midnight, 0.5 = noon. */
  timeOfDay: number;
  phase: DayPhase;
  /** Unit vector toward the sun (world, y up). Below the horizon at night. */
  sunDirection: Vec3;
  /** Unit vector toward the moon (roughly opposite the sun, never exactly). */
  moonDirection: Vec3;
  /** 0 at night → 1 in full day (smooth through twilight). */
  daylight: number;
  /** Dominant weather (floor of severity). */
  weather: Weather;
  /** Fraction (0..1) of the way from `weather` toward the next-worse level; 0 = exactly `weather`. */
  weatherBlend: number;
  /** Continuous weather severity 0 (clear) .. 3 (storm). */
  severity: number;
  /** 0..1 sky cloud cover. */
  cloudCover: number;
  /** 0..1 rain intensity. */
  rain: number;
  /** 0..1 thunderstorm intensity (lightning rate, darkness). */
  storm: number;
  /** 0..1 wind strength. */
  windStrength: number;
  /** Wind heading (rad, world xz: direction the wind blows toward = (cos, sin)). Slowly veers. */
  windDirection: number;
  /** Wave amplitude multiplier for the shared wave model. */
  waveScale: number;
  /** Meteorological visibility (m): distance at which contrast drops to ~2 %. */
  visibility: number;
  /** Exponential extinction coefficient (1/m) matching `visibility` (Koschmieder: 3.912 / visibility). */
  fogDensity: number;
}

export interface WeatherFront {
  /** Continuous severity 0..3. */
  severity: number;
  /** Target severity of the previous / current front. */
  from: number;
  to: number;
  /** 0..1 progress of the current transition (1 = settled). */
  progress: number;
  /** Index of the current front. */
  front: number;
}

export interface LightningState {
  /** 0..1 flash brightness right now (flickering envelope). */
  flash: number;
  /** True while a strike is visible. */
  active: boolean;
  /** Stable id of the strike (same on every client); changes per strike. */
  id: number;
  /** World compass bearing of the strike (rad, xz: (cos, sin)). */
  azimuth: number;
  /** 0..1 deterministic seed for bolt shape and distance. */
  seed: number;
  /** ms since the strike began. */
  age: number;
}

// ───────── helpers ─────────

function fract(x: number): number { return x - Math.floor(x); }
function clamp01(x: number): number { return x < 0 ? 0 : x > 1 ? 1 : x; }
function smoothstep(e0: number, e1: number, x: number): number { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }
/** Piecewise-linear lookup of a 4-entry per-level table at continuous severity 0..3. */
function byLevel(table: readonly number[], s: number): number {
  const c = Math.max(0, Math.min(3, s));
  const i = Math.min(2, Math.floor(c));
  const f = c - i;
  return table[i] + (table[i + 1] - table[i]) * f;
}
/** 32-bit integer hash → [0, 1). Works for negative and large indices. */
export function hash01(n: number, salt = 0): number {
  let h = (Math.floor(n) | 0) ^ Math.imul(salt + 0x9e3779b9, 0x85ebca6b);
  // Fold the high part of large indices in so two indices 2^32 apart don't collide.
  h ^= Math.floor(n / 4294967296) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ───────── time of day ─────────

/** 0..1 clock (0 = midnight). */
export function timeOfDayAt(ms: number): number {
  return fract((ms - ATMOSPHERE_EPOCH_MS) / DAY_LENGTH_MS);
}

export function phaseOf(tod: number): DayPhase {
  const t = fract(tod);
  if (t >= PHASE_BOUNDS.nightStart || t < PHASE_BOUNDS.dawnStart) return 'night';
  if (t < PHASE_BOUNDS.dayStart) return 'dawn';
  if (t < PHASE_BOUNDS.duskStart) return 'day';
  return 'dusk';
}

/** Solar hour angle 0..2π: 0 at sunrise, π at sunset; daylight is stretched over DAYLIGHT_FRACTION of the day. */
function hourAngle(tod: number): number {
  const t = fract(tod);
  if (t >= SUNRISE_TOD && t <= SUNSET_TOD) return Math.PI * (t - SUNRISE_TOD) / DAYLIGHT_FRACTION;
  const night = 1 - DAYLIGHT_FRACTION;
  const since = t > SUNSET_TOD ? t - SUNSET_TOD : t + 1 - SUNSET_TOD;
  return Math.PI + Math.PI * since / night;
}

function orbit(theta: number, tilt: number): Vec3 {
  // cos θ along EAST (rise) → −EAST (set); sin θ along the tilted "up" (leaning toward SOUTH).
  const c = Math.cos(theta), s = Math.sin(theta);
  const up = Math.cos(tilt), lean = Math.sin(tilt);
  const x = c * EAST.x + s * lean * SOUTH.x;
  const z = c * EAST.z + s * lean * SOUTH.z;
  const y = s * up;
  const l = Math.hypot(x, y, z) || 1;
  return { x: x / l, y: y / l, z: z / l };
}

export function sunDirectionAt(tod: number): Vec3 { return orbit(hourAngle(tod), SUN_TILT); }

/** The moon rides roughly opposite the sun on a slightly different path, so it is up all night. */
export function moonDirectionAt(tod: number): Vec3 { return orbit(hourAngle(tod) + Math.PI + 0.18, SUN_TILT + 0.12); }

// ───────── weather ─────────

function frontTarget(front: number): number {
  const r = hash01(front, 17);
  let acc = 0;
  for (let i = 0; i < WEATHERS.length; i++) {
    acc += WEATHER_WEIGHTS[WEATHERS[i]];
    if (r < acc) return i;
  }
  return 0;
}

export function weatherFrontAt(ms: number): WeatherFront {
  const rel = (ms - ATMOSPHERE_EPOCH_MS) / WEATHER_FRONT_MS;
  const front = Math.floor(rel);
  const elapsed = (rel - front) * WEATHER_FRONT_MS;
  const from = frontTarget(front - 1), to = frontTarget(front);
  const dur = WEATHER_TRANSITION_BASE_MS + WEATHER_TRANSITION_PER_LEVEL_MS * Math.abs(to - from);
  const progress = smoothstep(0, dur, elapsed);
  return { severity: from + (to - from) * progress, from, to, progress, front };
}

/** Slow, smooth gust factor around 1 (±15 %). */
function gust(ms: number): number {
  const s = ms / 1000;
  return 1 + 0.09 * Math.sin(s * 0.21 + 1.3) + 0.06 * Math.sin(s * 0.53 + 0.4);
}

/** Wind heading veers slowly over hours (and a little with each gust). */
function windDirection(ms: number): number {
  const h = (ms - ATMOSPHERE_EPOCH_MS) / 3600000;
  return 0.9 + 0.6 * Math.sin(h * 0.9) + 0.25 * Math.sin(h * 2.3 + 1.1);
}

// ───────── composition ─────────

/** Build the full state from explicit time-of-day and severity (used by atmosphereAt and by debug overrides). */
export function composeAtmosphere(timeOfDay: number, severity: number, ms: number): AtmosphereState {
  const tod = fract(timeOfDay);
  const s = Math.max(0, Math.min(3, severity));
  const sun = sunDirectionAt(tod);
  const daylight = smoothstep(-0.14, 0.18, sun.y);
  const level = Math.min(3, Math.floor(s));
  const visibility = byLevel(VISIBILITY_BY_LEVEL, s) * (NIGHT_VISIBILITY + (1 - NIGHT_VISIBILITY) * daylight);
  return {
    time: ms,
    timeOfDay: tod,
    phase: phaseOf(tod),
    sunDirection: sun,
    moonDirection: moonDirectionAt(tod),
    daylight,
    weather: WEATHERS[level],
    weatherBlend: level === 3 ? 0 : s - level,
    severity: s,
    cloudCover: byLevel(CLOUD_BY_LEVEL, s),
    rain: byLevel(RAIN_BY_LEVEL, s),
    storm: smoothstep(2, 3, s),
    windStrength: clamp01(byLevel(WIND_BY_LEVEL, s) * gust(ms)),
    windDirection: windDirection(ms),
    waveScale: byLevel(WAVE_SCALE_BY_LEVEL, s),
    visibility,
    fogDensity: 3.912 / visibility,
  };
}

/** The shared sky at server time `ms`. */
export function atmosphereAt(ms: number): AtmosphereState {
  return composeAtmosphere(timeOfDayAt(ms), weatherFrontAt(ms).severity, ms);
}

/** Severity for a weather label (for overrides / tests). */
export function severityOf(w: Weather): number { return WEATHERS.indexOf(w); }

// ───────── lightning ─────────

/** Strike buckets: at most one strike per bucket; probability scales with storm intensity. */
export const LIGHTNING_BUCKET_MS = 1000;
export const LIGHTNING_MAX_RATE = 0.13;
export const LIGHTNING_DURATION_MS = 620;

function flashEnvelope(age: number, seed: number): number {
  if (age < 0 || age > LIGHTNING_DURATION_MS) return 0;
  // Main stroke, then one or two return strokes.
  const pulse = (t0: number, a: number, w: number) => { const d = age - t0; return d < 0 ? 0 : a * Math.exp(-d / w); };
  return Math.min(1, pulse(0, 1, 70) + pulse(130 + seed * 90, 0.7, 60) + (seed > 0.45 ? pulse(300 + seed * 120, 0.45, 80) : 0));
}

/**
 * Deterministic lightning at time `ms`. `storm` overrides the storm intensity (0..1) used for the strike rate —
 * pass it when the weather is overridden locally; otherwise the shared weather decides.
 */
export function lightningAt(ms: number, storm?: number): LightningState {
  const rel = (ms - ATMOSPHERE_EPOCH_MS) / LIGHTNING_BUCKET_MS;
  const b0 = Math.floor(rel);
  let best: LightningState = { flash: 0, active: false, id: -1, azimuth: 0, seed: 0, age: 0 };
  // A strike from the previous bucket may still be flickering.
  for (const b of [b0 - 1, b0]) {
    const bucketStart = ATMOSPHERE_EPOCH_MS + b * LIGHTNING_BUCKET_MS;
    const intensity = storm ?? smoothstep(2, 3, weatherFrontAt(bucketStart).severity);
    if (intensity <= 0) continue;
    if (hash01(b, 101) >= LIGHTNING_MAX_RATE * intensity) continue;
    const start = bucketStart + hash01(b, 202) * LIGHTNING_BUCKET_MS * 0.6;
    const age = ms - start;
    const seed = hash01(b, 303);
    const flash = flashEnvelope(age, seed);
    if (age >= 0 && age <= LIGHTNING_DURATION_MS && flash >= best.flash) {
      best = { flash, active: true, id: b, azimuth: hash01(b, 404) * Math.PI * 2, seed, age };
    }
  }
  return best;
}
