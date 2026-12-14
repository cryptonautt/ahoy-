import { describe, expect, it } from 'vitest';
import { composeAtmosphere } from '@ahoy/shared';
import {
  FIREFLY_CAP, LIGHT_BUDGET, currentFlash, currentSky, easeWetness, fireflyLevel, flagWave, lampLevel, lampsOn, mistSprites, routineFade,
  splashCount, swayFor, windVector, wetMultiplier, wetRoughness,
} from './islandlife';

describe('wind sway', () => {
  it('grows with the wind and the storm, and a calm still moves a little', () => {
    const calm = swayFor(0.1, 0), breezy = swayFor(0.4, 0), gale = swayFor(0.9, 0.3), storm = swayFor(1, 1);
    expect(calm.amp).toBeGreaterThan(0);
    expect(breezy.amp).toBeGreaterThan(calm.amp);
    expect(gale.amp).toBeGreaterThan(breezy.amp);
    expect(storm.amp).toBeGreaterThan(gale.amp);
    expect(storm.flutter).toBeGreaterThan(calm.flutter);
    expect(swayFor(5, 5)).toEqual(swayFor(1, 1)); // clamped
    expect(swayFor(-1, -1)).toEqual(swayFor(0, 0));
  });
  it('blows along the shared heading as a unit vector', () => {
    for (const a of [0, 1, 2.5, -3]) { const v = windVector(a); expect(Math.hypot(v.x, v.z)).toBeCloseTo(1, 9); expect(v.x).toBeCloseTo(Math.cos(a), 9); expect(v.z).toBeCloseTo(Math.sin(a), 9); }
  });
  it('waves a flag more in more wind, and never at the pole', () => {
    expect(flagWave(0, 3, 1)).toBe(0);
    let calm = 0, gale = 0;
    for (let t = 0; t < 10; t += 0.05) { calm = Math.max(calm, Math.abs(flagWave(1, t, 0.1))); gale = Math.max(gale, Math.abs(flagWave(1, t, 1))); }
    expect(gale).toBeGreaterThan(calm * 2);
  });
});

describe('wetness', () => {
  it('soaks in over seconds in rain and dries about ten times slower', () => {
    let w = 0;
    for (let i = 0; i < 100; i++) w = easeWetness(w, 1, 0.1); // 10 s of heavy rain
    expect(w).toBeGreaterThan(0.9);
    const soaked = w;
    for (let i = 0; i < 100; i++) w = easeWetness(w, 0, 0.1); // 10 s of dry
    expect(w).toBeLessThan(soaked);
    expect(w).toBeGreaterThan(0.6); // still damp
    for (let i = 0; i < 3000; i++) w = easeWetness(w, 0, 0.1); // 5 minutes
    expect(w).toBeLessThan(0.05);
  });
  it('stays in 0..1, ignores a drizzle and never moves backwards in time', () => {
    expect(easeWetness(0, 0.02, 10)).toBe(0);
    expect(easeWetness(0.5, 1, -5)).toBe(0.5);
    for (const r of [0, 0.3, 1, 5]) expect(easeWetness(0.4, r, 1)).toBeGreaterThanOrEqual(0);
    expect(easeWetness(0.99, 5, 100)).toBeLessThanOrEqual(1);
  });
  it('darkens and shines wet surfaces', () => {
    expect(wetMultiplier(0)).toBe(1);
    expect(wetMultiplier(1)).toBeLessThan(0.75);
    expect(wetRoughness(1, 1)).toBeLessThan(wetRoughness(1, 0));
    expect(wetMultiplier(9)).toBe(wetMultiplier(1));
  });
});

describe('night gating', () => {
  it('lights the lamps when the light fades and eases them in', () => {
    expect(lampsOn(1)).toBe(false);
    expect(lampsOn(0.39)).toBe(true);
    expect(lampLevel(1)).toBe(0);
    expect(lampLevel(0)).toBe(1);
    expect(lampLevel(0.3)).toBeGreaterThan(lampLevel(0.4));
    let prev = 2;
    for (let d = 0; d <= 1; d += 0.05) { const l = lampLevel(d); expect(l).toBeLessThanOrEqual(prev + 1e-9); prev = l; }
  });
  it('lets fireflies out at dusk and in the dark, but not by day, in rain or in a gale', () => {
    expect(fireflyLevel(1, 0, 0.2)).toBe(0);
    expect(fireflyLevel(0, 0, 0.2)).toBeGreaterThan(0.9);
    expect(fireflyLevel(0.2, 0, 0.2)).toBeGreaterThan(0.3);
    expect(fireflyLevel(0, 0.8, 0.2)).toBe(0);
    expect(fireflyLevel(0, 0, 0.95)).toBe(0);
    expect(fireflyLevel(0, 0.1, 0.4)).toBeLessThan(fireflyLevel(0, 0, 0.4));
  });
  it('fades villagers in and out at a fixed rate and never overshoots', () => {
    expect(routineFade(0, true, 0.5)).toBeCloseTo(0.6, 9);
    expect(routineFade(0.9, true, 5)).toBe(1);
    expect(routineFade(1, false, 0.5)).toBeCloseTo(0.4, 9);
    expect(routineFade(0.1, false, 5)).toBe(0);
    expect(routineFade(0.5, true, -1)).toBe(0.5);
  });
});

describe('budgets', () => {
  it('scales rain splashes with the rain, the same on every quality (fairness)', () => {
    expect(splashCount(0, 'high')).toBe(0);
    expect(splashCount(0.3, 'high')).toBeLessThan(splashCount(1, 'high'));
    expect(splashCount(1, 'low')).toBe(splashCount(1, 'high'));
    expect(splashCount(1, 'medium')).toBe(splashCount(1, 'high'));
  });
  it('gives every quality the same lights, fireflies and mist (fairness)', () => {
    expect(LIGHT_BUDGET).toEqual({ low: 4, medium: 4, high: 4 });
    expect(FIREFLY_CAP.low).toBe(FIREFLY_CAP.high);
    expect(FIREFLY_CAP.medium).toBe(FIREFLY_CAP.high);
    expect(mistSprites({ id: 'sleepers_isle' }, 'high')).toBeGreaterThan(mistSprites({ id: 'lone_palm' }, 'high'));
    for (const id of ['lone_palm', 'sleepers_isle']) expect(mistSprites({ id }, 'low')).toBe(mistSprites({ id }, 'high'));
  });
});

describe('the shared sky', () => {
  it('falls back to a clear noon without the atmosphere, and reads the live state when present', () => {
    expect(currentSky().daylight).toBeGreaterThan(0.9);
    expect(currentFlash()).toBe(0);
    const g = globalThis as unknown as { window?: unknown };
    const live = composeAtmosphere(0, 3, 0);
    g.window = { __ahoyAtmo: { state: live, lightning: { flash: 0.6 } } };
    try { expect(currentSky()).toBe(live); expect(currentFlash()).toBeCloseTo(0.6, 9); }
    finally { delete g.window; }
    g.window = { __ahoyAtmo: { state: null, lightning: { flash: 7 } } };
    try { expect(currentSky().daylight).toBeGreaterThan(0.9); expect(currentFlash()).toBe(1); }
    finally { delete g.window; }
  });
});
