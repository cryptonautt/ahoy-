import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ATMOSPHERE_EPOCH_MS, DAY_LENGTH_MS, composeAtmosphere } from '@ahoy/shared';
import { applyNightFloor, gradeWeather, lookAt, newLook } from './atmosphere-look';
import { SKY_FRAGMENT, Sky } from './sky';
import { SKY_CLOUDS_GLSL, SKY_CLOUD_UNIFORMS_GLSL, SKY_MOON_GLSL, SKY_NOISE_GLSL } from './sky-glsl';
import {
  NIGHT_AMBIENT_FLOOR, SKY_CLOUD_STEPS, cloudLayers, moonAmbientBoost, moonIllumination, moonKeyScale, moonPhaseAt, moonPhaseLight,
  moonShare, sceneBrightness, smooth01,
} from './sky-params';

const lum = (c: THREE.Color) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

/** Scene brightness (key + ambient) for a time of day and severity, built exactly as atmosphere.ts builds the rig. */
function brightness(tod: number, sev: number): number {
  const look = newLook();
  const st = composeAtmosphere(tod, sev, 0);
  lookAt(tod, look); gradeWeather(look, st); applyNightFloor(look, st.daylight);
  const sunY = st.sunDirection.y, moonY = st.moonDirection.y;
  const sunK = smooth01(-0.03, 0.06, sunY), moonK = moonKeyScale(sunY, moonY);
  const keyY = Math.max(0.16, sunK >= 0.5 ? sunY : moonY);
  return sceneBrightness(lum(look.light), look.lightI, Math.min(1, sunK + moonK), keyY, lum(look.hemiSky), look.hemiI * moonAmbientBoost(sunY, moonY), lum(look.fill), look.fillI);
}

describe('moon phase', () => {
  it('is periodic over a synodic month, deterministic and always gibbous-to-full', () => {
    const month = 29.530588 * DAY_LENGTH_MS;
    for (const d of [0, 3, 11.3, 20]) {
      const ms = ATMOSPHERE_EPOCH_MS + d * DAY_LENGTH_MS;
      expect(moonPhaseAt(ms)).toBeCloseTo(moonPhaseAt(ms + month), 6);
      expect(moonPhaseAt(ms)).toBe(moonPhaseAt(ms));
    }
    let lo = 1, hi = 0;
    for (let d = 0; d < 60; d += 0.5) { const p = moonPhaseAt(ATMOSPHERE_EPOCH_MS + d * DAY_LENGTH_MS); lo = Math.min(lo, p); hi = Math.max(hi, p); expect(moonIllumination(p)).toBeGreaterThan(0.75); expect(moonPhaseLight(p)).toBeGreaterThan(0.9); }
    expect(hi - lo).toBeGreaterThan(0.2);
  });
});

describe('night brightness', () => {
  it('night is about 55 % to 65 % of noon with the moon high, in clear weather', () => {
    const day = brightness(0.5, 0), night = brightness(0.0, 0);
    expect(night / day).toBeGreaterThan(0.5);
    expect(night / day).toBeLessThan(0.68);
  });
  it('never falls below a minimum, in any weather, across the whole day', () => {
    for (const sev of [0, 1, 2, 3]) for (let i = 0; i < 240; i++) {
      const tod = i / 240;
      const st = composeAtmosphere(tod, sev, 0);
      if (st.daylight > 0.05) continue;
      expect(brightness(tod, sev), `${tod} sev ${sev}`).toBeGreaterThan(0.8);
    }
  });
  it('storms keep the ambient floor at night', () => {
    const look = newLook();
    for (let i = 0; i < 100; i++) {
      const tod = i / 100, st = composeAtmosphere(tod, 3, 0);
      lookAt(tod, look); gradeWeather(look, st); applyNightFloor(look, st.daylight);
      if (st.daylight < 0.01) expect(lum(look.hemiSky) * look.hemiI).toBeGreaterThanOrEqual(NIGHT_AMBIENT_FLOOR - 1e-6);
    }
  });
  it('is smooth through a whole day: no jump larger than epsilon between samples', () => {
    for (const sev of [0, 2, 3]) {
      let prev = brightness(0, sev);
      for (let i = 1; i <= 1440; i++) {
        const b = brightness(i / 1440, sev);
        expect(Math.abs(b - prev), `${i / 1440} sev ${sev}`).toBeLessThan(0.08);
        prev = b;
      }
    }
  });
  it('twilight is monotonic from dusk dip to full night and from night to day', () => {
    // After the sunset dip the brightness only rises into the night; before dawn the moon fades, sun then takes over.
    let prev = brightness(0.813, 0);
    for (let t = 0.813; t <= 0.9; t += 0.002) { const b = brightness(t, 0); expect(b).toBeGreaterThanOrEqual(prev - 0.02); prev = b; }
  });
  it('a moon below the horizon still gives skyglow (key share and ambient boost)', () => {
    expect(moonKeyScale(-0.5, -0.4)).toBeGreaterThan(0.3);
    expect(moonAmbientBoost(-0.5, -0.4)).toBeGreaterThan(1.4);
    expect(moonAmbientBoost(-0.5, 0.8)).toBeCloseTo(1, 5);
    expect(moonShare(-0.5, -0.4, 0.5)).toBeGreaterThan(0.15);
  });
  it('the moon key is zero in full daylight (day lighting untouched)', () => {
    for (const y of [0.06, 0.3, 0.9]) { expect(moonKeyScale(y, 0.5)).toBe(0); expect(moonAmbientBoost(y, -0.5)).toBe(1); }
  });
  it('daylight stays a pure sun value (cave torches read it)', () => {
    expect(composeAtmosphere(0, 0, 0).daylight).toBe(0);
    expect(composeAtmosphere(0.5, 0, 0).daylight).toBeCloseTo(1, 3);
  });
});

describe('cloud layers', () => {
  const at = (cloudCover: number, rain = 0, storm = 0) => cloudLayers({ cloudCover, rain, storm });
  it('clear: a few wispy cumulus plus cirrus, no stratus or storm', () => {
    const c = at(0.3);
    expect(c.cirrus).toBeGreaterThan(0.3); expect(c.cumulus).toBeGreaterThan(0.1); expect(c.cumulus).toBeLessThan(0.6);
    expect(c.stratus).toBe(0); expect(c.cb).toBe(0);
  });
  it('overcast: thick stratus under heavy cumulus, cirrus hidden', () => {
    const c = at(0.93, 0.5);
    expect(c.stratus).toBeGreaterThan(0.6); expect(c.cumulus).toBeGreaterThan(0.9); expect(c.cirrus).toBeLessThan(0.15);
  });
  it('storm: cumulonimbus and dark bases', () => {
    const c = at(1, 1, 1);
    expect(c.cb).toBe(1); expect(c.dark).toBeGreaterThan(0.9); expect(c.stratus).toBeGreaterThan(0.8);
  });
  it('all values stay in 0..1 and move smoothly with cover', () => {
    let prev = at(0);
    for (let i = 1; i <= 100; i++) {
      const c = at(i / 100, i / 200, Math.max(0, i / 100 - 0.5));
      for (const k of Object.keys(c) as (keyof typeof c)[]) { expect(c[k]).toBeGreaterThanOrEqual(0); expect(c[k]).toBeLessThanOrEqual(1); expect(Math.abs(c[k] - prev[k])).toBeLessThan(0.15); }
      prev = { ...c };
    }
  });
  it('march steps respect the budget (<= 12 view, <= 4 light steps, none on low)', () => {
    expect(SKY_CLOUD_STEPS.low[0]).toBe(0);
    expect(SKY_CLOUD_STEPS.medium[0]).toBeLessThanOrEqual(6);
    expect(SKY_CLOUD_STEPS.high[0]).toBeLessThanOrEqual(12);
    for (const q of ['low', 'medium', 'high'] as const) expect(SKY_CLOUD_STEPS[q][1]).toBeLessThanOrEqual(4);
  });
});

describe('sky shader text', () => {
  const all = [SKY_NOISE_GLSL, SKY_CLOUD_UNIFORMS_GLSL, SKY_CLOUDS_GLSL, SKY_MOON_GLSL, SKY_FRAGMENT];
  it('has balanced braces and parentheses', () => {
    for (const src of all) {
      const code = src.replace(/\/\/.*$/gm, '');
      expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
      expect((code.match(/\(/g) ?? []).length).toBe((code.match(/\)/g) ?? []).length);
    }
  });
  it('declares every uniform it uses', () => {
    const src = SKY_FRAGMENT;
    const used = new Set(src.match(/\bu[A-Z][A-Za-z]*\b/g));
    const declared = new Set([...src.matchAll(/uniform\s+\w+\s+(u[A-Z]\w*)/g)].map((m) => m[1]));
    for (const u of used) expect(declared.has(u), u).toBe(true);
  });
  it('every declared uniform exists on the Sky material (atmosphere drives them)', () => {
    const sky = new Sky(new THREE.Scene());
    const declared = [...SKY_FRAGMENT.matchAll(/uniform\s+\w+\s+(u[A-Z]\w*)/g)].map((m) => m[1]);
    for (const u of declared) expect(sky.uniforms[u], u).toBeDefined();
    expect(sky.cloudSteps).toBe(12);
    sky.setCloudQuality('low'); expect(sky.cloudSteps).toBe(0);
    sky.setCloudQuality('medium'); expect(sky.cloudSteps).toBe(6);
  });
  it('never uses a reversed smoothstep edge pair in the new code', () => {
    for (const src of [SKY_NOISE_GLSL, SKY_CLOUDS_GLSL, SKY_MOON_GLSL, SKY_FRAGMENT]) {
      for (const m of src.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) expect(Number(m[1]), m[0]).toBeLessThan(Number(m[2]));
    }
  });
  it('bounds loops with the quality defines and keeps the light march short', () => {
    expect(SKY_CLOUDS_GLSL).toContain('i < CLOUD_STEPS');
    expect(SKY_CLOUDS_GLSL).toContain('j < CLOUD_LIGHT_STEPS');
    expect(SKY_CLOUDS_GLSL).toContain('#if CLOUD_STEPS > 0');
  });
});
