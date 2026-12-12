import { describe, expect, it } from 'vitest';
import { ISLANDS } from '@ahoy/shared';
import {
  ENV_MIN, GRAVITY, SET_PERIODS, TIER_COUNTS, WAVE_BOUND, WAVE_COUNT, WAVE_SCALE_MAX, buildSpectrum, jonswap, peakWavenumber, phaseSpeed,
  seaState, shelterAt, steepnessSum, surfaceAt, swellSet, waveBound, waveSurfaceGLSL, seaStateGLSL,
} from './ocean-spectrum';
import { WAVES, WAVE_GLSL, WAVE_MAX_AMP, setWaveCenter, setWaveScale, shoalAt, waveHeight } from './waves';

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

describe('wind-sea spectrum', () => {
  it('is deterministic and has 12 components', () => {
    expect(buildSpectrum()).toEqual(buildSpectrum());
    expect(WAVES.length).toBe(WAVE_COUNT);
    expect(TIER_COUNTS).toEqual({ low: 6, medium: 8, high: 12 });
  });
  it('obeys the deep-water dispersion relation: c = sqrt(g/k), long waves outrun short ones', () => {
    for (const w of WAVES) {
      expect(w.c).toBeCloseTo(Math.sqrt(GRAVITY / w.k), 9);
      expect(w.om).toBeCloseTo(Math.sqrt(GRAVITY * w.k), 9);
      expect(w.om).toBeCloseTo(w.k * w.c, 9);
    }
    const byK = [...WAVES].sort((a, b) => a.k - b.k);
    for (let i = 1; i < byK.length; i++) expect(byK[i]!.c).toBeLessThan(byK[i - 1]!.c);
    expect(phaseSpeed(0.1)).toBeGreaterThan(phaseSpeed(1));
  });
  it('JONSWAP peaks near the wind-sea peak wavenumber and falls off on both sides', () => {
    const kp = peakWavenumber(9.5);
    expect(jonswap(kp, kp)).toBeGreaterThan(jonswap(kp * 0.4, kp));
    expect(jonswap(kp, kp)).toBeGreaterThan(jonswap(kp * 3, kp));
    expect(jonswap(kp, kp, 3.3)).toBeGreaterThan(jonswap(kp, kp, 1));
  });
  it('steepness: no component group self-intersects at the storm ceiling', () => {
    expect(steepnessSum(WAVES, WAVE_SCALE_MAX)).toBeLessThanOrEqual(1);
    for (const w of WAVES) expect(w.k * w.a).toBeLessThanOrEqual(0.2801);
  });
  it('vertical amplitude is bounded and the shader tiers differ only by a small tail', () => {
    expect(waveBound(WAVES)).toBeLessThanOrEqual(WAVE_BOUND + 1e-6);
    expect(WAVE_MAX_AMP).toBeCloseTo(waveBound(WAVES), 9);
    const tail8 = WAVES.slice(8).reduce((s, w) => s + w.a, 0), tail6 = WAVES.slice(6).reduce((s, w) => s + w.a, 0);
    expect(tail8).toBeLessThan(0.1);
    expect(tail6).toBeLessThan(0.35);
    const R = rng(4);
    let rms8 = 0, rms6 = 0; const n = 20000;
    for (let i = 0; i < n; i++) {
      const x = (R() - 0.5) * 6000, z = (R() - 0.5) * 6000, t = R() * 4000;
      const full = surfaceAt(WAVES, x, z, t).y, y8 = surfaceAt(WAVES, x, z, t, 8).y, y6 = surfaceAt(WAVES, x, z, t, 6).y;
      rms8 += (full - y8) ** 2; rms6 += (full - y6) ** 2;
    }
    expect(Math.sqrt(rms8 / n)).toBeLessThan(0.03);
    expect(Math.sqrt(rms6 / n)).toBeLessThan(0.1);
  });
  it('has Stokes-like asymmetry: crests are higher than troughs are deep for a steep component', () => {
    const w = { ...WAVES[0]!, a: 1, sy: 0.5 * WAVES[0]!.k, dr: 0 };
    let mx = -9, mn = 9;
    for (let ph = 0; ph < 6.3; ph += 0.01) { const y = w.a * Math.sin(ph) - w.sy * (1 - 2 * Math.sin(ph) ** 2); mx = Math.max(mx, y); mn = Math.min(mn, y); }
    expect(mx).toBeGreaterThan(-mn - 1e-6);
  });
});

describe('sea state field', () => {
  it('stays within [ENV_MIN, 1] everywhere', () => {
    const R = rng(9);
    for (let i = 0; i < 20000; i++) {
      const e = seaState((R() - 0.5) * 20000, (R() - 0.5) * 20000, R() * 20000);
      expect(e).toBeGreaterThanOrEqual(ENV_MIN); expect(e).toBeLessThanOrEqual(1);
    }
  });
  it('is calm next to islands and rougher offshore (averaged over time)', () => {
    const avg = (x: number, z: number) => { let s = 0, n = 0; for (let t = 0; t < 1500; t += 7) { s += seaState(x, z, t); n++; } return s / n; };
    const i = ISLANDS[0]!;
    const near = avg(i.x + i.radius * 0.95, i.z);
    // open-sea reference points far from every island
    const far = [[3000, 3000], [-3000, 2500], [2500, -3000], [-2800, -2800]].map(([x, z]) => avg(x!, z!));
    expect(shelterAt(i.x, i.z)).toBe(1);
    expect(shelterAt(3000, 3000)).toBe(0);
    for (const f of far) expect(f).toBeGreaterThan(near * 1.8);
  });
  it('varies in space and time (squalls and lulls)', () => {
    const vals: number[] = [];
    for (let k = 0; k < 40; k++) vals.push(seaState(4000 + k * 400, -3000 + k * 130, k * 37));
    expect(Math.max(...vals) - Math.min(...vals)).toBeGreaterThan(0.25);
  });
  it('swell sets: wave groups recur with the set periods (every ~40..90 s) and are periodic', () => {
    const lcm = SET_PERIODS[0] * SET_PERIODS[1] / 1; // safe multiple of both
    for (const tau of [0, 13.7, 55.2, 101]) expect(swellSet(tau + lcm)).toBeCloseTo(swellSet(tau), 6);
    expect(SET_PERIODS[0]).toBeGreaterThanOrEqual(40); expect(SET_PERIODS[1]).toBeLessThanOrEqual(95);
    let mx = 0, mn = 9;
    for (let t = 0; t < 400; t += 0.5) { const v = swellSet(t); mx = Math.max(mx, v); mn = Math.min(mn, v); }
    expect(mx).toBeGreaterThan(1.2); expect(mn).toBeLessThan(0.8);
  });
});

describe('CPU / GPU model identity', () => {
  const num = String.raw`(-?\d+\.?\d*(?:e[-+]?\d+)?)`;
  it('the generated GLSL carries exactly the component table (all 12, in order)', () => {
    const src = waveSurfaceGLSL(WAVES);
    const re = new RegExp(String.raw`ph = ${num} \* \(${num} \* p\.x \+ ${num} \* p\.y\) - ${num} \* t \+ ${num};`, 'g');
    const found = [...src.matchAll(re)].map((m) => m.slice(1).map(Number));
    expect(found.length).toBe(WAVES.length);
    found.forEach(([k, dx, dz, om, phi], i) => {
      const w = WAVES[i]!;
      expect(k).toBeCloseTo(w.k, 6); expect(dx).toBeCloseTo(w.dx, 6); expect(dz).toBeCloseTo(w.dz, 6);
      expect(om).toBeCloseTo(w.om, 6); expect(phi).toBeCloseTo(w.phi, 6);
    });
    const amp = [...src.matchAll(new RegExp(String.raw`h = aw \* \(${num} \* c \+ ${num} \* c2\);`, 'g'))].map((m) => [Number(m[1]), Number(m[2])]);
    amp.forEach(([qa, dr], i) => { expect(qa).toBeCloseTo(WAVES[i]!.qa, 6); expect(dr).toBeCloseTo(WAVES[i]!.dr, 6); });
    expect(src).toContain('#if WAVE_TIER > 0'); expect(src).toContain('#if WAVE_TIER > 11');
  });
  it('re-evaluating the model from the numbers parsed out of the GLSL matches the CPU surface', () => {
    const src = waveSurfaceGLSL(WAVES);
    const get = (re: RegExp) => [...src.matchAll(new RegExp(re.source.replace(/NUM/g, num), 'g'))].map((m) => m.slice(1).map(Number));
    const ph = get(/ph = NUM \* \(NUM \* p\.x \+ NUM \* p\.y\) - NUM \* t \+ NUM;/);
    const aw = get(/aw = 1\.0 - NUM \* \(0\.5 \+ 0\.5 \* \(sw \* NUM \+ cw \* NUM\)\);/);
    const hh = get(/h = aw \* \(NUM \* c \+ NUM \* c2\);/);
    const yy = get(/aw \* \(NUM \* s - NUM \* c2\)/);
    const wanderW = Number(/float sw = sin\(t \* NUM\)/.source && src.match(new RegExp(String.raw`float sw = sin\(t \* ${num}\)`))![1]);
    const R = rng(21);
    for (let n = 0; n < 200; n++) {
      const x = (R() - 0.5) * 4000, z = (R() - 0.5) * 4000, t = R() * 3000;
      let ox = 0, oy = 0, oz = 0;
      const sw = Math.sin(t * wanderW), cw = Math.cos(t * wanderW);
      for (let i = 0; i < ph.length; i++) {
        const [k, dx, dz, om, phi] = ph[i]!;
        const p = k! * (dx! * x + dz! * z) - om! * t + phi!;
        const s = Math.sin(p), c = Math.cos(p), c2 = 1 - 2 * s * s;
        const a = 1 - aw[i]![0]! * (0.5 + 0.5 * (sw * aw[i]![1]! + cw * aw[i]![2]!));
        const h = a * (hh[i]![0]! * c + hh[i]![1]! * c2);
        ox += dx! * h; oz += dz! * h; oy += a * (yy[i]![0]! * s - yy[i]![1]! * c2);
      }
      const ref = surfaceAt(WAVES, x, z, t);
      expect(oy).toBeCloseTo(ref.y, 4); expect(ox).toBeCloseTo(ref.x, 4); expect(oz).toBeCloseTo(ref.z, 4);
    }
  });
  it('the sea-state GLSL constants are the ones the CPU uses', () => {
    const src = seaStateGLSL();
    for (const i of ISLANDS) expect(src).toContain(`vec2(${i.x.toPrecision(9).replace(/\.?0+$/, '')}`.slice(0, 8));
    expect(src).toContain('seaStateS');
    expect(WAVE_GLSL).toContain('vec3 waveDisplace(vec2 p, float t)');
  });
});

describe('wave height limits', () => {
  it('never exceeds the cap (bound x weather scale) at 100000 random points and times, storm included', () => {
    setWaveCenter(0, 0);
    const R = rng(77);
    for (const scale of [1, WAVE_SCALE_MAX]) {
      setWaveScale(scale);
      let m = 0;
      for (let i = 0; i < 100000; i++) m = Math.max(m, Math.abs(waveHeight((R() - 0.5) * 1200, (R() - 0.5) * 1200, R() * 100000)));
      expect(m).toBeLessThanOrEqual(WAVE_MAX_AMP * scale + 1e-6);
    }
    setWaveScale(1);
  });
  it('the highest open-sea crests are noticeable but bounded (about 2 m at scale 1)', () => {
    const R = rng(5); let mx = 0; const o = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 200000; i++) { surfaceAt(WAVES, (R() - 0.5) * 20000, (R() - 0.5) * 20000, R() * 8000, 12, o); mx = Math.max(mx, o.y); }
    expect(mx).toBeGreaterThan(1.8); expect(mx).toBeLessThan(3.0);
  });
  it('shoaling still zeroes the waves on the beach and keeps them fading to nothing at the patch edge', () => {
    setWaveScale(WAVE_SCALE_MAX);
    const i = ISLANDS[0]!;
    setWaveCenter(i.x, i.z);
    let found = 0;
    for (let d = 0; d < i.radius * 1.5; d += 1) {
      const x = i.x + d, z = i.z;
      if (shoalAt(x, z) === 0) { found++; for (let t = 0; t < 120; t += 3) expect(waveHeight(x, z, t)).toBe(0); }
    }
    expect(found).toBeGreaterThan(5);
    setWaveCenter(0, 0);
    for (let t = 0; t < 50; t += 5) expect(waveHeight(5000, 5000, t)).toBe(0);
    setWaveScale(1);
  });
  it('CPU height tracks the displaced surface: horizontal drift is compensated', () => {
    setWaveCenter(3000, 3000); setWaveScale(1);
    // surface point rendered at world q comes from label p with p + D(p) = q; the CPU must return that point's height.
    const R = rng(3); const o = { x: 0, y: 0, z: 0 };
    for (let n = 0; n < 200; n++) {
      const px = 3000 + (R() - 0.5) * 300, pz = 3000 + (R() - 0.5) * 300, t = R() * 500;
      surfaceAt(WAVES, px, pz, t, 12, o);
      const e = seaState(px, pz, t) * shoalAt(px, pz);
      const qx = px + o.x * e, qz = pz + o.z * e, yGpu = o.y * e;
      expect(Math.abs(waveHeight(qx, qz, t) - yGpu)).toBeLessThan(0.05);
    }
  });
});
