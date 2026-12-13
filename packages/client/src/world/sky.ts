// Sky dome (gradient + sun disk/halo/bloom + cratered moon with phase, glare and corona + stars/Milky Way + layered volumetric
// clouds: cirrus, mackerel sky, altocumulus, stratus and a raymarched cumulus/cumulonimbus slab), scene fog and the
// fixed light rig. Defaults reproduce the warm sunset; world/atmosphere.ts drives the uniforms, light colours and
// directions for the day/night cycle and weather.
// Lights are created once and never added/removed at runtime (avoids material recompiles).
import * as THREE from 'three';
import { FOG_FAR, FOG_NEAR, PALETTE, SUN_DIR } from './palette';
import type { Quality } from '../state/store';
import { SKY_CLOUDS_GLSL, SKY_CLOUD_UNIFORMS_GLSL, SKY_MOON_GLSL, SKY_NOISE_GLSL } from './sky-glsl';
import { SKY_CLOUD_STEPS } from './sky-params';

const vertexShader = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

export const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform float uTime;
// Atmosphere controls (defaults = classic sunset): sun disk/glow visibility, night (stars + moon), horizon haze
// toward the fog colour, lightning flash, cloud band strength/cover and the procedural cloud deck.
uniform float uSunVis;
uniform vec3 uMoonDir;
uniform vec3 uMoonCol;
uniform float uStars;
uniform float uHaze;
uniform float uFlash;
uniform vec3 uFlashCol;
uniform vec3 uFlashDir;
uniform float uBand;
uniform float uBandCover;
uniform float uDeck;
uniform vec3 uDeckLit;
uniform vec3 uDeckShade;
uniform vec2 uWind;
// Set by three.js (material.fog = true) in OUTPUT colour space, the value fog_fragment mixes into fogged geometry
// after tone mapping. Blending to it after our own output conversion makes the sky meet the fogged sea seamlessly.
uniform vec3 fogColor;
varying vec3 vDir;
uniform float uMoonGlow;
${SKY_NOISE_GLSL}
${SKY_MOON_GLSL}
#ifdef SKY_DETAIL
${SKY_CLOUD_UNIFORMS_GLSL}
${SKY_CLOUDS_GLSL}
#endif

float skyHash(vec3 c) { return fract(sin(dot(c, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float skyHash2(vec2 c) { return fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash2(i), skyHash2(i + vec2(1.0, 0.0)), u.x), mix(skyHash2(i + vec2(0.0, 1.0)), skyHash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = vnoise(p) * 0.55;
  v += vnoise(p * 2.03 + 11.3) * 0.28;
  v += vnoise(p * 4.11 + 3.7) * 0.17;
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 col;
  if (y > 0.0) {
    float a = pow(clamp(y, 0.0, 1.0), 0.45);
    col = mix(uHorizon, uMid, smoothstep(0.0, 0.45, a));
    col = mix(col, uZenith, smoothstep(0.35, 1.0, a));
  } else {
    col = uHorizon;
  }

  float mdot = dot(d, uMoonDir);
  float mg = max(mdot, 0.0);
  float aboveHorizon = smoothstep(-0.004, 0.008, y);

  // Night: stars (one jittered point per sky cell, gently twinkling), dimmed by the moon's glare; Milky Way; shooting star.
  if (uStars > 0.01 && y > 0.0) {
    float starDim = (1.0 - 0.4 * uMoonVis) * (1.0 - 0.9 * smoothstep(0.9, 0.995, mg) * uMoonVis);
    vec3 sp = d * 95.0;
    vec3 cell = floor(sp);
    float h = skyHash(cell);
    if (h > 0.972) {
      vec3 o = vec3(skyHash(cell + 1.7), skyHash(cell + 4.3), skyHash(cell + 8.9)) - 0.5;
      float dist = length(fract(sp) - 0.5 - o * 0.5);
      float tw = 0.65 + 0.35 * sin(uTime * (0.8 + h * 3.0) + h * 91.0);
      float star = (1.0 - smoothstep(0.02, 0.17, dist)) * tw * (0.35 + 0.65 * fract(h * 37.0));
      col += vec3(0.85, 0.9, 1.0) * star * uStars * smoothstep(0.03, 0.2, y) * starDim;
    }
#ifdef SKY_MILKY
    float band = dot(d, normalize(vec3(0.35, 0.78, 0.52)));
    float mw = exp(-band * band * 22.0) * (0.35 + 0.9 * f2(d.xy * 6.0 + d.z * 5.0));
    col += vec3(0.2, 0.24, 0.36) * mw * 0.16 * uStars * smoothstep(0.02, 0.2, y) * starDim;
    // Rare, deterministic shooting star: a short streak every ~41 s (about half of the slots).
    float per = 41.0;
    float k = floor(uTime / per);
    float tp = uTime - k * per;
    if (skyHash2(vec2(k, 3.1)) > 0.5 && tp < 1.1) {
      vec3 a0 = normalize(vec3(skyHash2(vec2(k, 1.3)) - 0.5, 0.45 + 0.4 * skyHash2(vec2(k, 2.2)), skyHash2(vec2(k, 5.1)) - 0.5));
      vec3 v = normalize(vec3(skyHash2(vec2(k, 8.8)) - 0.5, -0.3, skyHash2(vec2(k, 9.9)) - 0.5)) * 0.5;
      vec3 head = normalize(a0 + v * tp);
      vec3 tail = normalize(a0 + v * max(tp - 0.12, 0.0));
      vec3 e = head - tail;
      float el2 = dot(e, e) + 1e-6;
      float u = clamp(dot(d - tail, e) / el2, 0.0, 1.0);
      vec3 dv = d - (tail + e * u);
      col += vec3(0.9, 0.95, 1.0) * exp(-dot(dv, dv) * 250000.0) * u * sin(3.14159 * tp / 1.1) * uStars;
    }
#endif
  }

  // Moon: wide glare, halo, then the cratered disk with its phase. Clouds composite over it below.
  if (uMoonVis > 0.01) {
    float glare = pow(mg, 10.0) * 0.07 + pow(mg, 150.0) * 0.2 + pow(mg, 1500.0) * 0.4;
    col += uMoonCol * (glare + pow(mg, 3.0) * 0.025 * uMoonGlow) * uMoonVis * aboveHorizon;
    if (mdot > 0.98) {
      vec4 md = moonDisk(d, mdot);
      col = mix(col, md.rgb, md.a * uMoonVis * aboveHorizon);
    }
  }

  float s = max(dot(d, uSunDir), 0.0);
  col += uSun * (pow(s, 6.0) * 0.35 + pow(s, 60.0) * 0.6 + pow(s, 900.0) * 0.5) * uSunVis;
  col = mix(col, uSun * 1.4, smoothstep(0.9985, 0.9993, s) * uSunVis);

  float cloudA = 0.0;
#ifdef SKY_DETAIL
  if (y > 0.0) {
#if CLOUD_STEPS == 0
    // Low quality: a cheap 2D self-shadowed cumulus deck (drifting with the wind) under the shared 2D high layers.
    if (uDeck > 0.01) {
      vec2 uv = d.xz / (y + 0.06) * 0.55 + uWind;
      float n = fbm(uv);
      float n2d = fbm(uv + normalize(uSunDir.xz + 1e-4) * 0.12);
      float cover = uDeck;
      float dens = smoothstep(1.0 - cover - 0.08, 1.0 - cover + 0.42, n + cover * 0.25);
      float lit = clamp(0.55 + (n - n2d) * 3.0, 0.0, 1.0);
      vec3 cc = mix(uDeckShade, uDeckLit, lit);
      cc += uSun * pow(s, 8.0) * (1.0 - dens) * 0.5 * uSunVis;
      float da = dens * smoothstep(0.0, 0.1, y) * (1.0 - 0.6 * smoothstep(0.0, 0.5, uLayers.w));
      col = mix(col, cc, da);
      cloudA = da;
    }
#endif
    float layerA;
    col = skyClouds(col, d, y, s, layerA);
    cloudA = max(cloudA, layerA);
  }
#endif

  // Light through thin cloud: silver glow around the sun, a faint corona ring around sun and moon, shafts from cloud gaps.
  float thin = smoothstep(0.02, 0.25, cloudA) * (1.0 - smoothstep(0.5, 0.95, cloudA));
  float angM = sqrt(max(2.0 * (1.0 - mg), 0.0));
  float angS = sqrt(max(2.0 * (1.0 - s), 0.0));
  float rm = (angM - 0.1) / 0.02;
  float rs = (angS - 0.38) / 0.05;
  vec3 ringTint = mix(vec3(0.65, 0.75, 1.0), vec3(1.0, 0.72, 0.6), smoothstep(0.08, 0.13, angM));
  col += ringTint * exp(-rm * rm) * thin * uMoonVis * 0.16 * aboveHorizon;
  col += uSun * (exp(-rs * rs) * 0.05 + pow(s, 10.0) * 0.4 * (0.4 + 0.6 * smoothstep(0.1, 0.6, cloudA))) * thin * uSunVis;

  // Stylized cloud streaks low over the horizon (low-quality fallback only: uBand is 0 when the layered clouds run).
  float ang = atan(d.z, d.x);
  float bandM = smoothstep(0.03, 0.09, y) * (1.0 - smoothstep(0.12 + uBandCover * 0.1, 0.3 + uBandCover * 0.2, y));
  float streak = sin(ang * 5.0 + sin(ang * 3.0 + uTime * 0.01) * 1.5) * 0.5 + 0.5;
  streak *= sin(ang * 11.0 + 1.3) * 0.35 + 0.65;
  float cloud = bandM * smoothstep(0.55 - uBandCover * 0.6, 0.9 - uBandCover * 0.3, streak);
  vec3 cloudCol = mix(uMid * 0.85, uSun, (pow(s, 3.0) * 0.8 + 0.1) * uSunVis);
  col = mix(col, cloudCol, cloud * uBand);

  // Low visibility: the horizon colour (= fog colour) climbs up the sky.
  col = mix(col, uHorizon, uHaze * (1.0 - smoothstep(0.0, 0.45, y)));

  // Lightning: whole-sky flash, brightest toward the strike.
  if (uFlash > 0.0) col += uFlashCol * uFlash * (0.25 + 0.75 * pow(max(dot(d, uFlashDir), 0.0), 3.0));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Horizon seam fix: at and below the horizon the sky IS the fog colour; the blend climbs higher in low visibility.
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - smoothstep(0.0, mix(0.035, 0.5, uHaze), y));
}
`;

export class Sky {
  readonly dome: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fill: THREE.DirectionalLight;
  /** Direction toward the key light (sun by day, moon by night); the shadow camera follows it. */
  readonly lightDir = SUN_DIR.clone();
  private envScene: THREE.Scene | null = null;
  private envGenerator: THREE.PMREMGenerator | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;

  constructor(scene: THREE.Scene) {
    scene.fog = new THREE.Fog(new THREE.Color(PALETTE.skyHorizon), FOG_NEAR, FOG_FAR);
    scene.background = new THREE.Color(PALETTE.skyHorizon);

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      // fog: true only so three.js keeps `fogColor` current (no fog chunks are included).
      fog: true,
      defines: { SKY_DETAIL: 1, CLOUD_STEPS: SKY_CLOUD_STEPS.high[0], CLOUD_LIGHT_STEPS: SKY_CLOUD_STEPS.high[1], SKY_MILKY: 1 } as Record<string, number | string>,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uZenith: { value: new THREE.Color(PALETTE.skyZenith) },
        uMid: { value: new THREE.Color(PALETTE.skyMid) },
        uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
        uSun: { value: new THREE.Color(PALETTE.sun) },
        uSunDir: { value: SUN_DIR.clone() },
        uTime: { value: 0 },
        uSunVis: { value: 1 },
        uMoonDir: { value: SUN_DIR.clone().negate() },
        uMoonCol: { value: new THREE.Color('#dfe8ff') },
        uMoonPhase: { value: 0.5 },
        uMoonVis: { value: 0 },
        uMoonGlow: { value: 1 },
        uLayers: { value: new THREE.Vector4(0, 0, 0, 0) },
        uCu: { value: new THREE.Vector4(0, 0, 0, 0) },
        uCloudLightDir: { value: SUN_DIR.clone() },
        uCloudLight: { value: new THREE.Color('#ffffff') },
        uWarm: { value: 0 },
        uWindDir: { value: new THREE.Vector2(1, 0) },
        uStars: { value: 0 },
        uHaze: { value: 0 },
        uFlash: { value: 0 },
        uFlashCol: { value: new THREE.Color('#dfe6ff') },
        uFlashDir: { value: new THREE.Vector3(1, 0.2, 0).normalize() },
        uBand: { value: 0.4 },
        uBandCover: { value: 0 },
        uDeck: { value: 0 },
        uDeckLit: { value: new THREE.Color('#ffffff') },
        uDeckShade: { value: new THREE.Color('#9aa4b0') },
        uWind: { value: new THREE.Vector2() },
      },
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -2;
    scene.add(this.dome);

    this.hemi = new THREE.HemisphereLight('#d9e8ff', '#74634f', 1.65);
    scene.add(this.hemi);
    this.sunLight = new THREE.DirectionalLight(new THREE.Color(PALETTE.sunLight), 2.4);
    this.sunLight.position.copy(SUN_DIR).multiplyScalar(500);
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);
    const shadow = this.sunLight.shadow;
    Object.assign(shadow.camera, { left: -65, right: 65, top: 65, bottom: -65, near: 1, far: 380 });
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -0.00012;
    shadow.normalBias = 0.035;
    shadow.radius = 2;
    this.fill = new THREE.DirectionalLight('#b6d9ec', 0.55);
    this.fill.position.set(80, 60, 100);
    scene.add(this.fill);
    scene.userData.ahoySky = this;
  }

  /** Shader uniforms the atmosphere drives. */
  get uniforms(): Record<string, THREE.IUniform> { return this.material.uniforms; }

  /** Procedural cloud deck on/off (quality); recompiles the dome once. */
  setDetail(on: boolean): void {
    const has = 'SKY_DETAIL' in this.material.defines;
    if (has === on) return;
    if (on) this.material.defines.SKY_DETAIL = 1; else delete this.material.defines.SKY_DETAIL;
    this.material.needsUpdate = true;
  }

  /** Cloud march quality: low = 2D layers only, medium = short march, high = full march + Milky Way / shooting stars. */
  setCloudQuality(q: Quality): void {
    const [steps, lightSteps] = SKY_CLOUD_STEPS[q] ?? SKY_CLOUD_STEPS.high;
    const d = this.material.defines as Record<string, number | string>;
    const milky = q === 'high';
    if (d.CLOUD_STEPS === steps && d.CLOUD_LIGHT_STEPS === lightSteps && ('SKY_MILKY' in d) === milky) return;
    d.CLOUD_STEPS = steps; d.CLOUD_LIGHT_STEPS = lightSteps;
    if (milky) d.SKY_MILKY = 1; else delete d.SKY_MILKY;
    this.material.needsUpdate = true;
  }

  /** Number of view steps of the cloud march currently compiled (0 = 2D fallback). */
  get cloudSteps(): number { return Number((this.material.defines as Record<string, number | string>).CLOUD_STEPS ?? 0); }

  /** Capture the sky for filtered material reflections, without external assets. Call again to refresh it (the
   *  generator and capture scene are reused; the previous target is disposed). */
  createEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    if (!this.envScene) {
      this.envScene = new THREE.Scene();
      this.envScene.add(new THREE.Mesh(this.dome.geometry, this.material));
    }
    this.envGenerator ??= new THREE.PMREMGenerator(renderer);
    const target = this.envGenerator.fromScene(this.envScene, 0.06, 0.1, 2000, { size: 128 });
    const first = !this.envTarget;
    this.envTarget?.dispose();
    this.envTarget = target;
    scene.environment = target.texture;
    if (first) scene.environmentIntensity = 0.45;
  }

  setShadowQuality(size: number): void {
    this.sunLight.castShadow = size > 0;
    const shadow = this.sunLight.shadow;
    if (size === 0 || shadow.mapSize.x !== size) {
      shadow.map?.dispose();
      shadow.map = null;
      if (size > 0) shadow.mapSize.set(size, size);
    }
  }

  followFocus(x: number, z: number): void {
    const step = 130 / this.sunLight.shadow.mapSize.x;
    const sx = Math.round(x / step) * step, sz = Math.round(z / step) * step;
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position.copy(this.lightDir).multiplyScalar(180).add(this.sunLight.target.position);
  }

  update(t: number, camera: THREE.Camera): void {
    this.dome.position.copy(camera.position);
    this.material.uniforms.uTime.value = t;
  }
}
