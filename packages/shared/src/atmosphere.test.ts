import { describe, expect, it } from 'vitest';
import {
  ATMOSPHERE_EPOCH_MS, DAY_LENGTH_MS, LIGHTNING_DURATION_MS, WEATHERS, WEATHER_FRONT_MS, atmosphereAt, composeAtmosphere,
  lightningAt, phaseOf, sunDirectionAt, timeOfDayAt, weatherFrontAt, type AtmosphereState,
} from './atmosphere.js';

const T0 = Date.UTC(2026, 10, 5, 12, 0, 0);

/** Numeric fields that must be continuous in time (timeOfDay wraps by design; checked circularly). */
const CONTINUOUS: (keyof AtmosphereState)[] = ['daylight', 'severity', 'cloudCover', 'rain', 'storm', 'windStrength', 'windDirection', 'waveScale', 'visibility', 'fogDensity'];

describe('atmosphere model', () => {
  it('is deterministic: same time, same sky', () => {
    for (let i = 0; i < 200; i++) {
      const ms = T0 + i * 7919 * 13;
      expect(atmosphereAt(ms)).toEqual(atmosphereAt(ms));
      expect(lightningAt(ms)).toEqual(lightningAt(ms));
    }
  });

  it('day lasts DAY_LENGTH_MS (~24 min) and timeOfDay is 0 at the epoch', () => {
    expect(DAY_LENGTH_MS).toBe(24 * 60 * 1000);
    expect(timeOfDayAt(ATMOSPHERE_EPOCH_MS)).toBeCloseTo(0, 9);
    expect(timeOfDayAt(ATMOSPHERE_EPOCH_MS + DAY_LENGTH_MS / 2)).toBeCloseTo(0.5, 9);
    expect(timeOfDayAt(T0)).toBeCloseTo(timeOfDayAt(T0 + 5 * DAY_LENGTH_MS), 6);
    // Times before the epoch still work (negative modulo).
    const before = timeOfDayAt(ATMOSPHERE_EPOCH_MS - DAY_LENGTH_MS / 4);
    expect(before).toBeCloseTo(0.75, 9);
  });

  it('cycles through all four phases in order, with sun up by day and down at night', () => {
    const seen: string[] = [];
    for (let k = 0; k < 1000; k++) {
      const tod = k / 1000;
      const p = phaseOf(tod);
      if (seen[seen.length - 1] !== p) seen.push(p);
    }
    expect(seen).toEqual(['night', 'dawn', 'day', 'dusk', 'night']);
    expect(sunDirectionAt(0.5).y).toBeGreaterThan(0.8);
    expect(sunDirectionAt(0).y).toBeLessThan(-0.5);
    expect(sunDirectionAt(0.3).y).toBeGreaterThan(0);
    // The classic sunset look sits near tod 0.764 (sun ~11.5° up, toward -x/-z).
    const set = sunDirectionAt(0.764);
    expect(set.y).toBeGreaterThan(0.12); expect(set.y).toBeLessThan(0.3);
    expect(set.x).toBeLessThan(0); expect(set.z).toBeLessThan(0);
  });

  it('keeps every field in range', () => {
    for (let i = 0; i < 4000; i++) {
      const a = atmosphereAt(T0 + i * 37_003);
      expect(a.timeOfDay).toBeGreaterThanOrEqual(0); expect(a.timeOfDay).toBeLessThan(1);
      expect(Math.hypot(a.sunDirection.x, a.sunDirection.y, a.sunDirection.z)).toBeCloseTo(1, 6);
      expect(Math.hypot(a.moonDirection.x, a.moonDirection.y, a.moonDirection.z)).toBeCloseTo(1, 6);
      for (const k of ['daylight', 'weatherBlend', 'cloudCover', 'rain', 'storm', 'windStrength'] as const) {
        expect(a[k]).toBeGreaterThanOrEqual(0); expect(a[k]).toBeLessThanOrEqual(1);
      }
      expect(a.severity).toBeGreaterThanOrEqual(0); expect(a.severity).toBeLessThanOrEqual(3);
      expect(WEATHERS).toContain(a.weather);
      expect(a.waveScale).toBeGreaterThanOrEqual(1); expect(a.waveScale).toBeLessThanOrEqual(1.8);
      expect(a.visibility).toBeGreaterThan(400); expect(a.visibility).toBeLessThanOrEqual(1500);
      expect(a.fogDensity).toBeCloseTo(3.912 / a.visibility, 9);
    }
  }, 30000);

  it('is continuous: no jumps between consecutive 400 ms samples over two days', () => {
    let prev = atmosphereAt(T0);
    const maxStep: Record<string, number> = {};
    for (let ms = T0 + 400; ms < T0 + 2 * DAY_LENGTH_MS; ms += 400) {
      const a = atmosphereAt(ms);
      for (const k of CONTINUOUS) {
        const d = Math.abs((a[k] as number) - (prev[k] as number));
        maxStep[k] = Math.max(maxStep[k] ?? 0, d);
      }
      let dt = Math.abs(a.timeOfDay - prev.timeOfDay); dt = Math.min(dt, 1 - dt);
      maxStep.timeOfDay = Math.max(maxStep.timeOfDay ?? 0, dt);
      const ds = Math.hypot(a.sunDirection.x - prev.sunDirection.x, a.sunDirection.y - prev.sunDirection.y, a.sunDirection.z - prev.sunDirection.z);
      maxStep.sun = Math.max(maxStep.sun ?? 0, ds);
      prev = a;
    }
    // 400 ms is 1/3600 of a day; the steepest weather ease moves severity ≤ 1.5 × 0.4 s / 50 s ≈ 0.012 per step.
    expect(maxStep.timeOfDay).toBeLessThan(4e-4);
    expect(maxStep.sun).toBeLessThan(4e-3);
    for (const k of ['daylight', 'severity', 'cloudCover', 'rain', 'storm', 'windStrength', 'waveScale']) expect(maxStep[k], k).toBeLessThan(0.03);
    expect(maxStep.windDirection).toBeLessThan(4e-3);
    expect(maxStep.visibility).toBeLessThan(15);
  }, 60000);

  it('weather fronts last minutes, ease in smoothly and visit every kind of weather', () => {
    const seen = new Set<string>();
    let changes = 0, last = -1;
    for (let f = 0; f < 400; f++) {
      const start = ATMOSPHERE_EPOCH_MS + f * WEATHER_FRONT_MS;
      const w = weatherFrontAt(start);
      expect(w.front).toBe(f);
      // At a front boundary the severity still equals the previous front's settled target.
      expect(w.severity).toBeCloseTo(w.from, 9);
      const settled = weatherFrontAt(start + WEATHER_FRONT_MS - 1);
      expect(settled.severity).toBeCloseTo(settled.to, 9);
      seen.add(atmosphereAt(start + WEATHER_FRONT_MS - 1).weather);
      if (settled.to !== last) changes++;
      last = settled.to;
    }
    expect([...seen].sort()).toEqual([...WEATHERS].sort());
    expect(changes).toBeGreaterThan(150);
  }, 30000);

  it('weather worsens visibility, wind and waves monotonically', () => {
    const ms = T0;
    const levels = [0, 1, 2, 3].map((s) => composeAtmosphere(0.5, s, ms));
    for (let i = 1; i < 4; i++) {
      expect(levels[i].visibility).toBeLessThan(levels[i - 1].visibility);
      expect(levels[i].waveScale).toBeGreaterThan(levels[i - 1].waveScale);
      expect(levels[i].cloudCover).toBeGreaterThan(levels[i - 1].cloudCover);
    }
    expect(levels.map((l) => l.weather)).toEqual(['clear', 'overcast', 'rain', 'storm']);
    expect(levels[0].rain).toBe(0); expect(levels[3].rain).toBe(1); expect(levels[3].storm).toBe(1);
    // Night shortens visibility a little but stays playable.
    const night = composeAtmosphere(0, 3, ms);
    expect(night.visibility).toBeLessThan(levels[3].visibility);
    expect(night.visibility).toBeGreaterThan(400);
  });

  it('lightning only strikes in storms, briefly, at a plausible rate', () => {
    let strikes = 0, lastId = -1;
    for (let ms = T0; ms < T0 + 600_000; ms += 50) {
      const l = lightningAt(ms, 1);
      expect(l.flash).toBeGreaterThanOrEqual(0); expect(l.flash).toBeLessThanOrEqual(1);
      if (l.active) {
        expect(l.age).toBeLessThanOrEqual(LIGHTNING_DURATION_MS);
        if (l.id !== lastId) { strikes++; lastId = l.id; }
      }
      expect(lightningAt(ms, 0).active).toBe(false);
    }
    // ~0.13 per second at full storm → about 78 in 10 minutes.
    expect(strikes).toBeGreaterThan(40);
    expect(strikes).toBeLessThan(120);
  }, 30000);
});
