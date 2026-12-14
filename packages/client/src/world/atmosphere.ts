// Atmosphere, weather and scenery (GDD §14.2). Drives the existing Sky/Ocean/lights/fog from the shared,
// deterministic model in shared/src/atmosphere.ts (same sky on every client, synced to snapshot serverTime), and
// owns the weather effects (rain, lightning), cloud billboards, seagulls and the distant island backdrop.
//
// Wiring (world/index.ts, after `const ocean = new Ocean(scene)`):
//   const atmosphere = createAtmosphere(scene, renderer, store);
// and in the frame loop right before `sky.update(t, camera)`:
//   atmosphere.update(dt, t, camera);
//
// Debug override: URL `?tod=0.8&weather=storm` (weather: clear|overcast|rain|storm or severity 0..3; `timescale=60`
// speeds the clock up; `atmo=0` starts disabled) or live from the console: `__ahoyAtmo.set({ tod: 0.25, weather: 'rain', instant: true })`,
// `__ahoyAtmo.set({ tod: null, weather: null })` returns to the shared clock, `__ahoyAtmo.set({ enabled: false })`
// restores the original static sunset (baseline for cost measurements).
import { FIXED_QUALITY } from './quality';
import * as THREE from 'three';
import { FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS } from '@ahoy/shared';
import {
  WEATHERS, atmosphereAt, composeAtmosphere, lightningAt, timeOfDayAt, weatherFrontAt,
  type AtmosphereState, type LightningState, type Weather,
} from '@ahoy/shared';
import type { Quality, Store } from '../state/store';
import { applyNightFloor, gradeWeather, lookAt, newLook, overcastOf, type AtmoFrame } from './atmosphere-look';
import { Backdrop } from './backdrop';
import { Birds } from './birds';
import { Clouds } from './clouds';
import type { Ocean } from './ocean';
import type { Sky } from './sky';
import { cloudLayers, moonAmbientBoost, moonIllumination, moonKeyScale, moonPhaseAt, moonPhaseLight, moonShare, type CloudLayers } from './sky-params';
import { setWaveScale } from './waves';
import { LightningBolt, Rain } from './weatherfx';

interface QualityPlan {
  rain: number; clouds: number; birdsHarbor: number; birdsShip: number;
  deck: boolean; oceanWeather: boolean; bolt: boolean; backdrop: boolean;
  /** Minimum seconds between environment-map refreshes. */
  envEvery: number;
}

/** Low = colours + fog only (sky band clouds); medium adds nearly-free extras; high everything. */
export const ATMOSPHERE_QUALITY: Record<Quality, QualityPlan> = {
  // Weather, clouds, birds and the backdrop are the same on every level (fairness: quality never changes what is in the
  // world, incl. how far a storm lets you see). Only the environment-map refresh cadence is cheaper on low/medium.
  low: { rain: 6000, clouds: 56, birdsHarbor: 9, birdsShip: 9, deck: true, oceanWeather: true, bolt: true, backdrop: true, envEvery: 60 },
  medium: { rain: 6000, clouds: 56, birdsHarbor: 9, birdsShip: 9, deck: true, oceanWeather: true, bolt: true, backdrop: true, envEvery: 30 },
  high: { rain: 6000, clouds: 56, birdsHarbor: 9, birdsShip: 9, deck: true, oceanWeather: true, bolt: true, backdrop: true, envEvery: 4 },
};

export interface AtmosphereOverride {
  /** Fixed time of day 0..1 (null = shared clock). */
  tod?: number | null;
  /** Fixed weather (label or severity 0..3; null = shared fronts). */
  weather?: Weather | number | null;
  /** Clock speed multiplier (1 = real time). */
  timeScale?: number;
  /** false = restore the original static look and stop driving anything. */
  enabled?: boolean;
  /** Snap eased values (wave scale) immediately. */
  instant?: boolean;
}

export interface Atmosphere {
  update(dt: number, t: number, camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}

function parseWeather(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Math.max(0, Math.min(3, v));
  const i = WEATHERS.indexOf(v as Weather);
  if (i >= 0) return i;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(3, n)) : null;
}

function urlOverride(): AtmosphereOverride {
  try {
    const q = new URLSearchParams(location.search);
    const tod = q.get('tod');
    const o: AtmosphereOverride = {};
    if (tod !== null && Number.isFinite(Number(tod))) o.tod = ((Number(tod) % 1) + 1) % 1;
    const w = parseWeather(q.get('weather'));
    if (w !== null) o.weather = w;
    if (q.get('atmo') === '0') o.enabled = false;
    const ts = Number(q.get('timescale'));
    if (Number.isFinite(ts) && ts > 0) o.timeScale = ts;
    return o;
  } catch { return {}; }
}

function smoothstep(e0: number, e1: number, x: number): number { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

/** Remember the original (pre-atmosphere) state of everything we drive, to restore on disable/dispose. */
function snapshotDefaults(scene: THREE.Scene, sky: Sky, ocean: Ocean) {
  const cloneVal = (v: unknown) => (v as { clone?: () => unknown })?.clone ? (v as { clone: () => unknown }).clone() : v;
  const skyU = Object.fromEntries(Object.entries(sky.uniforms).map(([k, u]) => [k, cloneVal(u.value)]));
  const oceanU = Object.fromEntries(Object.entries(ocean.uniforms).filter(([k]) => k !== 'uWaveScale' && !k.startsWith('fog')).map(([k, u]) => [k, cloneVal(u.value)]));
  const fog = scene.fog as THREE.Fog;
  return {
    skyU, oceanU,
    fog: { color: fog.color.clone(), near: fog.near, far: fog.far },
    background: (scene.background as THREE.Color | null)?.clone?.() ?? null,
    envI: scene.environmentIntensity,
    sun: { color: sky.sunLight.color.clone(), i: sky.sunLight.intensity, dir: sky.lightDir.clone() },
    hemi: { sky: sky.hemi.color.clone(), ground: sky.hemi.groundColor.clone(), i: sky.hemi.intensity },
    fill: { color: sky.fill.color.clone(), i: sky.fill.intensity },
  };
}

function restoreDefaults(scene: THREE.Scene, sky: Sky, ocean: Ocean, d: ReturnType<typeof snapshotDefaults>): void {
  const put = (u: Record<string, THREE.IUniform>, vals: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(vals)) {
      const cur = u[k]?.value as { copy?: (x: unknown) => void } | undefined;
      if (cur && typeof cur === 'object' && cur.copy) cur.copy(v); else if (u[k]) u[k].value = v;
    }
  };
  put(sky.uniforms, d.skyU);
  put(ocean.uniforms, d.oceanU);
  const fog = scene.fog as THREE.Fog;
  fog.color.copy(d.fog.color); fog.near = d.fog.near; fog.far = d.fog.far;
  if (d.background && scene.background instanceof THREE.Color) scene.background.copy(d.background);
  scene.environmentIntensity = d.envI;
  sky.sunLight.color.copy(d.sun.color); sky.sunLight.intensity = d.sun.i; sky.lightDir.copy(d.sun.dir);
  sky.hemi.color.copy(d.hemi.sky); sky.hemi.groundColor.copy(d.hemi.ground); sky.hemi.intensity = d.hemi.i;
  sky.fill.color.copy(d.fill.color); sky.fill.intensity = d.fill.i;
  sky.setDetail(true);
  ocean.setWeatherDetail(false);
  setWaveScale(1);
}

export function createAtmosphere(scene: THREE.Scene, renderer: THREE.WebGLRenderer, store: Store): Atmosphere {
  let sky: Sky | null = null, ocean: Ocean | null = null;
  let defaults: ReturnType<typeof snapshotDefaults> | null = null;
  const override: AtmosphereOverride = { enabled: true, timeScale: 1, ...urlOverride() };
  let snapNext = true;
  let restored = false;

  const rain = new Rain(scene, ATMOSPHERE_QUALITY.high.rain);
  const bolt = new LightningBolt(scene);
  const clouds = new Clouds(scene, ATMOSPHERE_QUALITY.high.clouds);
  const birds = new Birds(scene, 4 * ATMOSPHERE_QUALITY.high.birdsHarbor + ATMOSPHERE_QUALITY.high.birdsShip);
  const backdrop = new Backdrop(scene);

  // ── clock: shared server time (snapshot serverTime at sea, Date.now() + last known offset in the lobby) ──
  let offset = 0, synced = false;
  let scaledBase = 0, scaledStart = 0;
  const serverNow = (dt: number): number => {
    const snap = store.snapshot;
    const sn = store.mode === 'sea' && snap && store.snapshotAt > 0 ? store.serverNow() : null;
    if (sn !== null) {
      const target = sn - Date.now();
      // Ease clock skew in over a few seconds; snap on first sync or after a huge jump.
      if (!synced || Math.abs(target - offset) > 120000) offset = target;
      else offset += (target - offset) * Math.min(1, dt * 0.4);
      synced = true;
    }
    const now = Date.now() + offset;
    const ts = override.timeScale ?? 1;
    if (ts === 1) return now;
    if (!scaledStart) { scaledStart = now; scaledBase = now; }
    return scaledBase + (now - scaledStart) * ts;
  };

  // ── quality ──
  let quality: Quality | null = null;
  let plan = ATMOSPHERE_QUALITY.high;
  const applyQuality = (q: Quality) => {
    quality = q;
    plan = ATMOSPHERE_QUALITY[q] ?? ATMOSPHERE_QUALITY.high;
    rain.setMax(plan.rain);
    clouds.setMax(plan.clouds);
    birds.setCounts(plan.birdsHarbor, plan.birdsShip);
    bolt.enabled = plan.bolt;
    backdrop.enabled = plan.backdrop;
    sky?.setDetail(plan.deck);
    sky?.setCloudQuality(q);
    ocean?.setWeatherDetail(plan.oceanWeather);
    envDue = true;
  };

  // ── scratch ──
  const look = newLook();
  const sunDir = new THREE.Vector3(), moonDir = new THREE.Vector3(), keyDir = new THREE.Vector3(), lightDir = new THREE.Vector3();
  const keyColor = new THREE.Color(), ambient = new THREE.Color(), fogColor = new THREE.Color(), tmpC = new THREE.Color();
  const focus = new THREE.Vector3(), fwd = new THREE.Vector3();
  const flashDir = new THREE.Vector3();
  const moonCol = new THREE.Color('#dce6ff');
  const cloudDir = new THREE.Vector3(), cloudLight = new THREE.Color();
  const layers: CloudLayers = cloudLayers({ cloudCover: 0, rain: 0, storm: 0 });
  const moonInfo = { phase: 0.5, illumination: 1, keyScale: 0, share: 0 };
  const foamBase = new THREE.Color('#f4efe6');
  const harborCentres: { x: number; z: number }[] = [];
  let harborSig = '';
  let wave = 1;
  let windU = 0, windV = 0;
  let envDue = true, envAt = -1e9;
  const envSig = new THREE.Color(), envSigNow = new THREE.Color();
  let lastState: AtmosphereState | null = null;
  let lastLightning: LightningState | null = null;
  let elapsed = 0;
  /** Self-timing (CPU ms of update(); env refreshes) for profiling via __ahoyAtmo.stats. */
  const stats = { frames: 0, updateMsAvg: 0, updateMsMax: 0, envRefreshes: 0, envMsLast: 0, envMsMax: 0 };

  const frame: AtmoFrame = {
    dt: 0, t: 0, camera: null as unknown as THREE.PerspectiveCamera, state: null as unknown as AtmosphereState, look, focus,
    flash: 0, keyDir, keyColor, ambient, fogColor, windX: 0, windZ: 0,
  };

  const updateHarbors = () => {
    const list = store.harbors.length ? store.harbors : FACTION_IDS.map((f) => ({ faction: f, ...HARBOR_POSITIONS[f], radius: HARBOR_RADIUS }));
    const sig = list.map((h) => `${h.x},${h.z},${h.radius}`).join('|');
    if (sig === harborSig) return;
    harborSig = sig;
    harborCentres.length = 0;
    // The lighthouse island sits just outside the harbor ring, toward the world corner (props.ts HarborVisual).
    for (const h of list) { const l = Math.hypot(h.x, h.z) || 1; harborCentres.push({ x: h.x + (h.x / l) * (h.radius + 30), z: h.z + (h.z / l) * (h.radius + 30) }); }
  };

  const api = {
    set(o: AtmosphereOverride) {
      if ('tod' in o) override.tod = o.tod === null || o.tod === undefined ? null : ((o.tod % 1) + 1) % 1;
      if ('weather' in o) override.weather = parseWeather(o.weather as string | number | null);
      if (o.timeScale !== undefined) { override.timeScale = o.timeScale; scaledStart = 0; }
      // Re-enabling re-applies the quality plan (restoreDefaults reset the sky/ocean defines).
      if (o.enabled !== undefined) { override.enabled = o.enabled; restored = false; envDue = true; quality = null; }
      if (o.instant) snapNext = true;
    },
    get override() { return { ...override }; },
    get state() { return lastState; },
    get lightning() { return lastLightning; },
    get quality() { return quality; },
    /** Moon state for debugging/effects: phase 0..1, illuminated fraction, key-light weight and its share of the sky lighting. */
    get moon() { return { ...moonInfo }; },
    get stats() { return { ...stats }; },
    resetStats() { Object.assign(stats, { frames: 0, updateMsAvg: 0, updateMsMax: 0, envRefreshes: 0, envMsLast: 0, envMsMax: 0 }); },
  };
  (window as unknown as { __ahoyAtmo?: typeof api }).__ahoyAtmo = api;

  const setOwnVisible = (v: boolean) => {
    for (const o of [rain.mesh, bolt.mesh, clouds.mesh, birds.mesh, backdrop.mesh, backdrop.lights]) o.visible = v && o.visible;
  };

  return {
    update(dt: number, t: number, camera: THREE.PerspectiveCamera): void {
      const t0 = performance.now();
      step(dt, t, camera);
      const ms = performance.now() - t0;
      stats.frames++;
      stats.updateMsAvg += (ms - stats.updateMsAvg) * (stats.frames < 20 ? 1 / stats.frames : 0.02);
      stats.updateMsMax = Math.max(stats.updateMsMax, ms);
    },
    dispose(): void {
      if (sky && ocean && defaults) restoreDefaults(scene, sky, ocean, defaults);
      setWaveScale(1);
      rain.dispose(); bolt.dispose(); clouds.dispose(); birds.dispose(); backdrop.dispose();
      const w = window as unknown as { __ahoyAtmo?: unknown };
      if (w.__ahoyAtmo === api) delete w.__ahoyAtmo;
    },
  };

  function step(dt: number, t: number, camera: THREE.PerspectiveCamera): void {
    {
      sky ??= (scene.userData.ahoySky as Sky | undefined) ?? null;
      ocean ??= (scene.userData.ahoyOcean as Ocean | undefined) ?? null;
      if (!sky || !ocean) return;
      if (!defaults) { defaults = snapshotDefaults(scene, sky, ocean); quality = null; }
      if (override.enabled === false) {
        if (!restored) { restoreDefaults(scene, sky, ocean, defaults); restored = true; wave = 1; }
        setOwnVisible(false);
        return;
      }
      if (quality !== FIXED_QUALITY) applyQuality(FIXED_QUALITY);
      elapsed += dt;

      // ── state ──
      const ms = serverNow(dt);
      const tod = override.tod ?? timeOfDayAt(ms);
      const sev = typeof override.weather === 'number' ? override.weather : weatherFrontAt(ms).severity;
      const forced = override.tod != null || typeof override.weather === 'number';
      const st = forced ? composeAtmosphere(tod, sev, ms) : atmosphereAt(ms);
      const lightning = lightningAt(ms, typeof override.weather === 'number' ? st.storm : undefined);
      lastState = st; lastLightning = lightning;
      lookAt(st.timeOfDay, look);
      const starsClear = look.stars;
      gradeWeather(look, st);
      applyNightFloor(look, st.daylight);
      const o = overcastOf(st);
      const flash = lightning.flash;

      // ── sun / moon / key light ──
      sunDir.set(st.sunDirection.x, st.sunDirection.y, st.sunDirection.z);
      moonDir.set(st.moonDirection.x, st.moonDirection.y, st.moonDirection.z);
      // The moon is a real second sun: the key light crossfades from sun to moon through twilight (no pop, no dip), the
      // shadow camera follows whichever dominates, and a set moon still leaves skyglow (sky-params.ts).
      const phase = moonPhaseAt(ms);
      const sunK = smoothstep(-0.03, 0.06, sunDir.y);
      const moonK = moonKeyScale(sunDir.y, moonDir.y) * moonPhaseLight(phase);
      const keyScale = Math.min(1, sunK + moonK);
      keyDir.set(0, 0, 0).addScaledVector(sunDir, sunK).addScaledVector(moonDir, moonK * (1 - sunK));
      if (keyDir.lengthSq() < 1e-6) keyDir.copy(moonDir); else keyDir.normalize();
      const ambBoost = moonAmbientBoost(sunDir.y, moonDir.y);
      const hemiI = look.hemiI * ambBoost;
      moonInfo.phase = phase; moonInfo.illumination = moonIllumination(phase); moonInfo.keyScale = moonK;
      moonInfo.share = moonShare(sunDir.y, moonDir.y, phase);
      // Shadows/lighting never come from below ~9°: keeps shading readable and the shadow camera sane at the horizon.
      lightDir.copy(keyDir);
      if (lightDir.y < 0.16) { lightDir.y = 0.16; }
      lightDir.normalize();
      sky.lightDir.copy(lightDir);
      sky.sunLight.position.copy(lightDir).multiplyScalar(180).add(sky.sunLight.target.position);
      sky.sunLight.color.copy(look.light);
      sky.sunLight.intensity = look.lightI * keyScale;
      keyColor.copy(look.light).multiplyScalar(look.lightI * keyScale);
      sky.hemi.color.copy(look.hemiSky);
      sky.hemi.groundColor.copy(look.hemiGround);
      sky.hemi.intensity = hemiI + flash * 2.2;
      ambient.copy(look.hemiSky).multiplyScalar(hemiI + flash * 2.2);
      sky.fill.color.copy(look.fill);
      sky.fill.intensity = look.fillI;

      // ── sky dome ──
      const su = sky.uniforms;
      (su.uZenith.value as THREE.Color).copy(look.zenith);
      (su.uMid.value as THREE.Color).copy(look.mid);
      (su.uHorizon.value as THREE.Color).copy(look.horizon);
      (su.uSun.value as THREE.Color).copy(look.sun);
      (su.uSunDir.value as THREE.Vector3).copy(sunDir);
      // The clouds themselves hide the sun now (the dome composites them over the disk); only the very thickest deck dims it.
      const sunVis = smoothstep(-0.1, 0.03, sunDir.y) * (1 - 0.5 * smoothstep(0.9, 1, st.cloudCover));
      su.uSunVis.value = sunVis;
      (su.uMoonDir.value as THREE.Vector3).copy(moonDir);
      (su.uMoonCol.value as THREE.Color).copy(moonCol);
      su.uStars.value = look.stars;
      const dayMoon = 0.3 * st.daylight * smoothstep(0.03, 0.2, moonDir.y);
      su.uMoonVis.value = Math.max(starsClear, dayMoon) * (1 - 0.35 * st.storm);
      su.uMoonGlow.value = 1 - 0.6 * o;
      su.uMoonPhase.value = phase;
      cloudLayers(st, layers);
      (su.uLayers.value as THREE.Vector4).set(layers.cirrus, layers.cirrocu, layers.altocu, layers.stratus);
      (su.uCu.value as THREE.Vector4).set(layers.cumulus, layers.cb, layers.dark, 0);
      // Cloud light: sun by day, moon by night, cross-faded through twilight.
      const wSun = smoothstep(-0.1, 0.05, sunDir.y), wMoon = moonInfo.share;
      cloudDir.set(0, 0, 0).addScaledVector(sunDir, wSun).addScaledVector(moonDir, wMoon * (1 - wSun));
      if (cloudDir.lengthSq() < 1e-6) cloudDir.copy(moonDir); else cloudDir.normalize();
      (su.uCloudLightDir.value as THREE.Vector3).copy(cloudDir);
      cloudLight.copy(look.sun).multiplyScalar(wSun).add(tmpC.copy(moonCol).multiplyScalar(wMoon * (1 - wSun) * 0.5));
      (su.uCloudLight.value as THREE.Color).copy(cloudLight);
      su.uWarm.value = (1 - smoothstep(0, 0.35, Math.abs(sunDir.y + 0.02))) * (1 - 0.6 * o);
      (su.uWindDir.value as THREE.Vector2).set(Math.cos(st.windDirection), Math.sin(st.windDirection));
      su.uHaze.value = Math.min(0.92, Math.max(0, (1500 - st.visibility) / 1100));
      su.uFlash.value = flash * 0.9;
      flashDir.set(Math.cos(lightning.azimuth), 0.18, Math.sin(lightning.azimuth)).normalize();
      (su.uFlashDir.value as THREE.Vector3).copy(flashDir);
      su.uBand.value = sky.cloudSteps > 0 ? 0 : plan.deck ? 0.25 + 0.25 * o : 0.4 + 0.4 * o;
      su.uBandCover.value = st.cloudCover;
      su.uDeck.value = plan.deck ? st.cloudCover * 0.95 : 0;
      (su.uDeckLit.value as THREE.Color).copy(look.cloudLit);
      (su.uDeckShade.value as THREE.Color).copy(look.cloudShade);
      const windSpeed = st.windStrength * 12;
      frame.windX = Math.cos(st.windDirection) * windSpeed;
      frame.windZ = Math.sin(st.windDirection) * windSpeed;
      windU = (windU + frame.windX * dt * 0.00012) % 1000; windV = (windV + frame.windZ * dt * 0.00012) % 1000;
      (su.uWind.value as THREE.Vector2).set(windU, windV);

      // ── fog: colour = horizon (seamless sea/sky), distance from visibility ──
      fogColor.copy(look.horizon);
      const fog = scene.fog as THREE.Fog | null;
      if (fog && (fog as THREE.Fog).isFog) {
        fog.color.copy(fogColor);
        fog.far = st.visibility;
        fog.near = st.visibility * 0.147;
      }
      if (scene.background instanceof THREE.Color) scene.background.copy(fogColor);

      // ── ocean ──
      const ou = ocean.uniforms;
      (ou.uDeep.value as THREE.Color).copy(look.deep);
      (ou.uShallow.value as THREE.Color).copy(look.shallow);
      (ou.uSkyHorizon.value as THREE.Color).copy(look.horizon).addScalar(flash * 0.35);
      (ou.uSkyTop.value as THREE.Color).copy(look.mid).addScalar(flash * 0.35);
      const seaSun = smoothstep(-0.03, 0.03, sunDir.y);
      (ou.uSunColor.value as THREE.Color).copy(moonCol).multiplyScalar(0.85).lerp(look.sun, seaSun);
      (ou.uSunDir.value as THREE.Vector3).copy(keyDir.y > 0.02 ? keyDir : lightDir);
      // Glints: dimmed under cloud, softer with a high sun (the regular ripple pattern reads as stripes from above),
      // and a modest moon path at night.
      const dayGlint = Math.max(0.15, keyScale) * (1 - 0.55 * smoothstep(0.35, 0.85, sunDir.y));
      ou.uGlint.value = (1 - 0.85 * o) * (seaSun * dayGlint + (1 - seaSun) * 0.55 * moonK);
      // Foam takes the scene's light: full white by day, a dim moonlit blue-grey at night, greyer under cloud.
      const night = 1 - st.daylight;
      const foamLight = Math.min(1, (0.3 + 0.7 * st.daylight + 0.32 * moonK * night) * (1 - 0.3 * o) + flash * 0.5);
      (ou.uFoam.value as THREE.Color).copy(foamBase).lerp(look.hemiSky, 0.45 * night).multiplyScalar(foamLight);
      ou.uRain.value = st.rain;
      ou.uFoamBoost.value = smoothstep(1.4, 3, st.severity);
      ou.uChop.value = Math.min(1.25, 0.85 + 0.45 * st.windStrength);

      // ── shared wave model (CPU sampler + GPU): ease toward the weather's scale ──
      const snap = snapNext; snapNext = false;
      wave = snap ? st.waveScale : wave + (st.waveScale - wave) * (1 - Math.exp(-dt * 0.35));
      setWaveScale(wave);

      // ── environment reflections: dimmer at night/overcast, refreshed when the sky changed enough ──
      scene.environmentIntensity = 0.45 * (0.45 + 0.55 * Math.max(st.daylight, 0.75 * moonInfo.share)) * (1 - 0.25 * o);
      envSigNow.copy(look.horizon).add(tmpC.copy(look.zenith)).add(tmpC.copy(look.mid));
      const delta = Math.abs(envSigNow.r - envSig.r) + Math.abs(envSigNow.g - envSig.g) + Math.abs(envSigNow.b - envSig.b);
      if (envDue || (delta > 0.05 && elapsed - envAt >= plan.envEvery)) {
        envDue = false; envAt = elapsed; envSig.copy(envSigNow);
        su.uFlash.value = 0;
        const e0 = performance.now();
        sky.createEnvironment(renderer, scene);
        stats.envMsLast = performance.now() - e0;
        stats.envMsMax = Math.max(stats.envMsMax, stats.envMsLast);
        stats.envRefreshes++;
        su.uFlash.value = flash * 0.9;
      }

      // ── sub-systems ──
      fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      if (fwd.y < -0.05) { const k = Math.min(220, -camera.position.y / fwd.y); focus.copy(camera.position).addScaledVector(fwd, k); }
      else focus.set(camera.position.x + fwd.x * 60, 0, camera.position.z + fwd.z * 60);
      focus.y = 0;
      frame.dt = dt; frame.t = t; frame.camera = camera; frame.state = st; frame.flash = flash;
      updateHarbors();
      rain.update(frame);
      bolt.update(frame, lightning);
      clouds.strength = sky.cloudSteps > 0 ? 0.3 : 1;
      clouds.update(frame, sunDir, sunVis);
      birds.update(frame, harborCentres);
      backdrop.update(frame);
    }
  }
}
