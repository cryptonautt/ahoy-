// One camera-following ocean grid, with smooth Gerstner normals, wind ripples,
// Fresnel sky reflection and broken crest foam. No render targets or texture downloads.
import * as THREE from 'three';
import { FOG_FAR, PALETTE, SUN_DIR } from './palette';
import { acquireDetailTexture, releaseDetailTexture, seaDetail } from './ocean-textures';
import { SHOAL, SHOAL_CELL, WAVES, WAVE_FADE_END, WAVE_FADE_START, WAVE_GLSL, WAVE_MAX_AMP, setWaveCenter, waveScaleUniform } from './waves';

const HALF = FOG_FAR * 2.2;
/** Grid coordinate warp: x = HALF * (A*u + (1-A)*u^3), u in [-1, 1]. */
const A = 0.07;
/** Inner grid step for a given density — the patch snaps to keep tessellation stable. */
function snapFor(segments: number): number { return HALF * A * (2 / segments); }

function warp(u: number): number { return HALF * (A * u + (1 - A) * u * u * u); }

function buildGrid(SEGMENTS: number): THREE.BufferGeometry {
  const n = SEGMENTS + 1;
  const pos = new Float32Array(n * n * 3);
  let i = 0;
  for (let iz = 0; iz < n; iz++) {
    const z = warp((iz / SEGMENTS) * 2 - 1);
    for (let ix = 0; ix < n; ix++) {
      pos[i++] = warp((ix / SEGMENTS) * 2 - 1);
      pos[i++] = 0;
      pos[i++] = z;
    }
  }
  const idx = new Uint32Array(SEGMENTS * SEGMENTS * 6);
  let j = 0;
  for (let iz = 0; iz < SEGMENTS; iz++) {
    for (let ix = 0; ix < SEGMENTS; ix++) {
      const a = iz * n + ix, b = a + 1, c = a + n, d = c + 1;
      // Alternate diagonals to distribute tessellation evenly.
      if ((ix + iz) & 1) { idx[j++] = a; idx[j++] = c; idx[j++] = b; idx[j++] = b; idx[j++] = c; idx[j++] = d; }
      else { idx[j++] = a; idx[j++] = c; idx[j++] = d; idx[j++] = a; idx[j++] = d; idx[j++] = b; }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), HALF * 1.5);
  return g;
}

const vertexShader = /* glsl */ `
uniform float uTime;
uniform vec2 uCenter;
uniform float uWaveScale;
// Shoreline damping (waves.ts SHOAL): wave amplitude 0 at the waterline .. 1 in open water.
uniform sampler2D uShoal;
uniform vec4 uShoalRect; // x0, z0, 1/(w*cell), 1/(h*cell)
varying vec3 vWorld;
varying vec3 vNormal;
varying float vH;
varying float vFade;
varying float vShoal;
#include <fog_pars_vertex>
${WAVE_GLSL}
// Analytic tangents of the same four waves that drive displacement and ship buoyancy.
// Interpolating these avoids deriving a separate, flat normal for every triangle.
vec3 waveNormal(vec2 p, float t, float fade) {
  vec3 tx = vec3(1.0, 0.0, 0.0);
  vec3 tz = vec3(0.0, 0.0, 1.0);
  float ph;
  float s;
  float c;
${WAVES.map((w) => `
  ph = ${w.k.toFixed(6)} * (dot(vec2(${w.dx.toFixed(6)}, ${w.dz.toFixed(6)}), p) - ${w.c.toFixed(6)} * t);
  s = sin(ph) * ${(w.a * w.k).toFixed(6)} * fade;
  c = cos(ph) * ${(w.a * w.k).toFixed(6)} * fade;
  tx += vec3(-${(w.dx * w.dx).toFixed(6)} * s, ${w.dx.toFixed(6)} * c, ${(-w.dx * w.dz).toFixed(6)} * s);
  tz += vec3(${(-w.dx * w.dz).toFixed(6)} * s, ${w.dz.toFixed(6)} * c, -${(w.dz * w.dz).toFixed(6)} * s);`).join('\n')}
  return normalize(cross(tz, tx));
}
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float fade = 1.0 - smoothstep(${WAVE_FADE_START.toFixed(1)}, ${WAVE_FADE_END.toFixed(1)}, distance(wp.xz, uCenter));
  // uWaveScale (weather) multiplies every amplitude exactly like the CPU sampler in waves.ts.
  // Outside the baked rect the clamped edge texel is 1 (open water), so no branch is needed.
  float shoal = texture2D(uShoal, (wp.xz - uShoalRect.xy) * uShoalRect.zw).r;
  vShoal = shoal;
  vec3 d = waveDisplace(wp.xz, uTime) * fade * uWaveScale * shoal;
  vNormal = waveNormal(wp.xz, uTime, fade * uWaveScale * shoal);
  wp.xyz += d;
  vWorld = wp.xyz;
  // Crest height normalized to the current sea state, so foam/crest shading keep their calm-sea distribution.
  vH = d.y / (${WAVE_MAX_AMP.toFixed(4)} * max(uWaveScale, 0.05));
  vFade = fade;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyTop;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uFoam;
// Weather (driven by world/atmosphere.ts; defaults reproduce the calm look): rain ripple density 0..1, extra crest
// foam 0..1, wind-ripple strength multiplier, sun/moon glint multiplier.
uniform float uRain;
uniform float uFoamBoost;
uniform float uChop;
uniform float uGlint;
uniform sampler2D uDetailMap; // ocean-textures.ts: RG slope, B ridge network, A blobs (tileable)
uniform float uNormStrength;
uniform float uGlintPower;
varying float vShoal;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vH;
varying float vFade;
#include <fog_pars_fragment>

#ifdef OCEAN_WEATHER
float oceanHash(vec2 c) { return fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453); }

// Raindrop rings: one expanding ring per jittered cell, density gated by uRain. Returns a surface slope.
vec2 rainRings(vec2 p, float scale, float speed, float seed) {
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = oceanHash(id + seed);
  if (h > uRain) return vec2(0.0);
  vec2 off = (vec2(oceanHash(id + seed + 3.1), oceanHash(id + seed + 7.7)) - 0.5) * 0.4;
  float ph = fract(uTime * speed + h * 7.0);
  vec2 dv = f - off;
  float r = length(dv);
  float x = (r - ph * 0.42) * 22.0;
  float w = exp(-x * x) * (1.0 - ph) * (1.0 - ph);
  return dv / max(r, 1e-3) * w;
}
#endif

// Derivative filtering removes tiny wind ripples before they shimmer at distance.
vec2 rippleSlope(vec2 p, vec2 direction, float frequency, float speed, float strength) {
  float phase = dot(p, direction) * frequency + uTime * speed;
  float filterWidth = fwidth(phase);
  // Fade a ripple out well before it approaches the pixel frequency: the three regular sines otherwise beat into a
  // diagonal moire grid in the mid-distance.
  return direction * cos(phase) * strength * (1.0 - smoothstep(0.2, 0.85, filterWidth));
}

void main() {
  vec3 n = normalize(vNormal);
#ifdef OCEAN_DETAIL
  vec2 p = vWorld.xz;
  vec2 ripples = rippleSlope(p, vec2(0.94, 0.34), 2.4, -1.8, 0.065 * uChop);
  ripples += rippleSlope(p, vec2(-0.44, 0.90), 4.1, 2.2, 0.038 * uChop);
  ripples += rippleSlope(p, vec2(0.72, -0.69), 7.3, -3.1, 0.019 * uChop);
  float camDist = distance(cameraPosition, vWorld);
  float rippleFade = 1.0 - smoothstep(50.0, 240.0, camDist);
#ifdef OCEAN_WEATHER
  if (uRain > 0.01) {
    // Ripple spatter near the camera only; filtered out where cells shrink below a few pixels.
    float near = (1.0 - smoothstep(18.0, 55.0, camDist)) * (1.0 - smoothstep(0.25, 0.6, fwidth(p.x * 1.3)));
    vec2 rr = rainRings(p, 1.3, 1.25, 0.0) + rainRings(p + 0.37, 2.1, 1.6, 19.0) * 0.7;
    ripples += rr * 0.55 * near;
  }
#endif
  n = normalize(n + vec3(-ripples.x, 0.0, -ripples.y) * 0.6 * rippleFade * vFade);
  // Multi-scale texture normals: swell-scale, chop and fine ripples scroll in different directions. Mip filtering
  // removes the far ones by itself; the distance fades just keep them calm near the horizon.
  vec4 d1 = texture2D(uDetailMap, p * 0.021 + uTime * vec2(0.010, 0.004));
  vec4 d2 = texture2D(uDetailMap, p * 0.083 + uTime * vec2(-0.022, 0.016) + 0.37);
  vec4 d3 = texture2D(uDetailMap, p * 0.31 + uTime * vec2(0.041, -0.057) + 0.71);
  vec2 ds = (d1.xy * 2.0 - 1.0) * 0.55 + (d2.xy * 2.0 - 1.0) * 0.4 * (1.0 - smoothstep(120.0, 420.0, camDist))
          + (d3.xy * 2.0 - 1.0) * 0.28 * (1.0 - smoothstep(40.0, 170.0, camDist));
  n = normalize(n + vec3(-ds.x, 0.0, -ds.y) * uNormStrength * 0.45 * vFade);
#endif
  vec3 v = normalize(cameraPosition - vWorld);
  float ndv = max(dot(n, v), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  float crest = clamp(vH * 0.5 + 0.5, 0.0, 1.0);
  float diff = max(dot(n, uSunDir), 0.0);
  vec3 water = mix(uDeep, uShallow, crest * 0.45 + diff * 0.18);
  // Troughs sink to deep navy.
  water *= mix(vec3(0.72, 0.82, 1.0), vec3(1.0), smoothstep(0.1, 0.55, crest));
  // Depth colour: vShoal is 0 on the waterline and 1 from ~6 m down. Shallows turn turquoise over pale sand.
  float shal = 1.0 - vShoal;
  shal = shal * shal * (3.0 - 2.0 * shal);
  float lum = clamp(dot(uSunColor, vec3(0.3, 0.55, 0.15)), 0.0, 1.0);
  water = mix(water, vec3(0.16, 0.62, 0.6) * (0.45 + 0.55 * lum), shal * 0.75);

  vec3 r = reflect(-v, n);
  vec3 sky = mix(uSkyHorizon, uSkyTop, clamp(r.y * 1.6, 0.0, 1.0));
  // Shallows are see-through: fade the sky reflection a little so the sand/seabed tint shows.
  vec3 col = mix(water * (0.85 + 0.25 * diff), sky, fres * 0.88 * (1.0 - 0.45 * shal));
#ifdef OCEAN_DETAIL
  // Seabed seen through the shallows: sand tone with a drifting caustic net.
  float cn = texture2D(uDetailMap, p * 0.17 + uTime * vec2(0.021, 0.013)).b * texture2D(uDetailMap, p * 0.11 - uTime * vec2(0.017, -0.02)).b;
  vec3 sand = vec3(0.78, 0.7, 0.5) * (0.35 + 0.65 * lum) * (0.8 + 1.1 * cn);
  col = mix(col, mix(col, sand, 0.55), shal * shal * (1.0 - fres) * 0.8);
  // Backlit, thin crests glow turquoise/emerald (cheap subsurface scatter).
  float sss = pow(clamp(dot(v, -normalize(uSunDir + n * 0.35)), 0.0, 1.0), 3.0) * smoothstep(0.35, 0.95, crest) * lum;
  col += vec3(0.04, 0.5, 0.42) * sss * 0.55;
#endif

#ifdef OCEAN_DETAIL
  vec3 h = normalize(uSunDir + v);
  float nh = max(dot(n, h), 0.0);
  // Glitter streaks stretch toward the sun: squash the slope along the sun's horizontal direction.
  vec2 sh = normalize(uSunDir.xz + 1e-4);
  float along = dot(n.xz, sh);
  vec3 ng = normalize(vec3(n.x, n.y * 1.0, n.z) - vec3(sh.x, 0.0, sh.y) * along * 0.55);
  float nhg = max(dot(ng, h), 0.0);
  float spec = pow(nh, uGlintPower * 0.7) * 0.5 + pow(nhg, uGlintPower * 1.6) * 0.45 + pow(nh, 28.0) * 0.10;
  col += uSunColor * spec * uGlint;

  // Crest foam: only the highest crests, broken up by smooth drifting bands. The original product of two
  // near-perpendicular sines formed a checkerboard of soft squares near the camera; a phase-modulated band
  // (same two sin() calls) gives curving, irregular streaks instead, sampled at coordinates warped by the surface
  // normal (one multiply-add).
  vec2 q = p + n.xz * 7.0;
  float nse = sin(dot(q, vec2(0.83, 0.31)) + 2.2 * sin(dot(q, vec2(-0.27, 0.91)) * 0.6 - uTime * 0.7) + uTime * 0.9);
#ifdef OCEAN_WEATHER
  // Storms (high quality): lower threshold and wider breakup → whitecaps across the swell, plus streaky wind foam.
  // Sum of three drifting bands at unrelated angles: a quasi-random breakup instead of the two-sine grid.
  float brk = (sin(dot(q, vec2(0.83, 0.31)) * 1.07 + uTime * 0.9) + sin(dot(q, vec2(-0.27, 0.96)) * 1.31 - uTime * 0.7)
             + sin(dot(q, vec2(0.62, -0.78)) * 0.71 + uTime * 0.43)) * 0.42;
  float foamLo = 0.64 - uFoamBoost * 0.14;
  float foam = smoothstep(foamLo, foamLo + 0.3, vH + brk * 0.14) * smoothstep(-0.25 - uFoamBoost * 0.2, 0.6, brk) * vFade;
  // Wind-driven streaks on the crest backs (storm only).
  float streak = sin(dot(p, vec2(0.31, 0.95)) * 0.9 + brk * 2.5) * sin(dot(p, vec2(0.95, -0.31)) * 0.21 - uTime * 0.4);
  foam = max(foam, smoothstep(0.86, 1.0, streak) * uFoamBoost * 0.35 * vFade * smoothstep(0.0, 0.6, vH));
  // Lacy edges: finer drifting bands eat into thin foam, so patches break up instead of reading as flat cut-outs.
  float lace = sin(dot(q, vec2(2.3, 1.1)) + uTime * 1.3) * sin(dot(q, vec2(-0.9, 2.7)) - uTime * 1.1);
  foam *= smoothstep(0.05, 0.75, foam * 1.3 + lace * 0.35 - 0.1);
#else
  // Medium: the original foam (storm waves still raise vH, so whitecaps grow with the sea).
  float foam = smoothstep(0.62, 0.9, vH + nse * 0.12) * smoothstep(-0.3, 0.65, nse) * vFade;
#endif
  // Foam texture breaks the white into lace: ridge network + blobs, drifting with the wind.
  vec4 ft = texture2D(uDetailMap, p * 0.09 + uTime * vec2(0.012, -0.008));
  vec4 ft2 = texture2D(uDetailMap, p * 0.37 - uTime * vec2(0.02, 0.01));
  float lacy = clamp(ft.a * 0.8 + ft2.b * 0.6 + ft.b * 0.3, 0.0, 1.0);
  foam *= smoothstep(0.2, 0.7, lacy + foam * 0.5);
  // Shoreline: surf lines that creep up the beach plus a thin foam fringe at the waterline.
  float surf = sin((1.0 - vShoal) * 38.0 - uTime * 0.9 + ft.a * 3.0) * 0.5 + 0.5;
  float fringe = smoothstep(0.12, 0.0, vShoal) * (0.55 + 0.45 * ft2.b) + smoothstep(0.55, 0.0, vShoal) * smoothstep(0.55, 0.9, surf) * 0.45 * lacy;
  foam = max(foam, fringe * smoothstep(0.0, 0.03, 1.0 - vShoal));
  col = mix(col, uFoam, foam * 0.65);
  // Wet sand sheen at the water's edge: the thinnest water goes slightly glossy/dark.
  col *= 1.0 - 0.12 * smoothstep(0.08, 0.0, vShoal);
#else
  col = mix(col, uFoam, smoothstep(0.75, 1.0, vH) * vFade * 0.35);
#endif

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

/** The baked shoreline wave damping as an R8 texture (linear filtered; edge-clamped = open water). */
function shoalTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(SHOAL.data, SHOAL.w, SHOAL.h, THREE.RedFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

export class Ocean {
  readonly mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private segments = 150;
  private snap = snapFor(150);
  private detail = acquireDetailTexture();
  private disposed = false;
  private exposed: Record<string, THREE.IUniform> | null = null;

  constructor(scene: THREE.Scene) {
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      fog: true,
      defines: { OCEAN_DETAIL: 1 },
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uCenter: { value: new THREE.Vector2() },
          uDeep: { value: new THREE.Color(PALETTE.waterDeep) },
          uShallow: { value: new THREE.Color(PALETTE.waterShallow) },
          uSkyHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
          uSkyTop: { value: new THREE.Color(PALETTE.skyMid) },
          uSunColor: { value: new THREE.Color(PALETTE.sun) },
          uSunDir: { value: SUN_DIR.clone() },
          uFoam: { value: new THREE.Color(PALETTE.foam) },
          uShoal: { value: shoalTexture() },
          uShoalRect: { value: new THREE.Vector4(SHOAL.x0 - 0.5 * SHOAL_CELL, SHOAL.z0 - 0.5 * SHOAL_CELL, 1 / (SHOAL.w * SHOAL_CELL), 1 / (SHOAL.h * SHOAL_CELL)) },
          uRain: { value: 0 },
          uFoamBoost: { value: 0 },
          uChop: { value: 1 },
          uGlint: { value: 1 },
          uDetailMap: { value: this.detail },
          uNormStrength: { value: 0.55 },
          uGlintPower: { value: 220 },
        },
      ]),
    });
    // By reference (merge() clones): the CPU sampler and the shader always see the same weather wave scale.
    this.material.uniforms.uWaveScale = waveScaleUniform;
    scene.userData.ahoyOcean = this;
    this.mesh = new THREE.Mesh(buildGrid(this.segments), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    scene.add(this.mesh);
  }

  /** High-quality weather shading (rain ripple rings, storm whitecaps/streaks); recompiles once on change. */
  setWeatherDetail(on: boolean): void {
    const has = 'OCEAN_WEATHER' in this.material.defines;
    if (has === on) return;
    if (on) this.material.defines.OCEAN_WEATHER = 1; else delete this.material.defines.OCEAN_WEATHER;
    this.material.needsUpdate = true;
  }

  /** Shader uniforms the atmosphere drives (colors, sun direction, rain, foam, chop, glint). */
  get uniforms(): Record<string, THREE.IUniform> {
    // The detail texture (and the roughness uniforms derived here) stay private: the atmosphere snapshots / restores
    // every uniform it can see, and a cloned texture would not re-upload.
    if (!this.exposed) {
      const o: Record<string, THREE.IUniform> = {};
      for (const [k, u] of Object.entries(this.material.uniforms)) if (k !== 'uDetailMap' && k !== 'uNormStrength' && k !== 'uGlintPower') o[k] = u;
      this.exposed = o;
    }
    return this.exposed;
  }

  /** Free the grid, material and textures. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    releaseDetailTexture();
    (this.material.uniforms.uShoal.value as THREE.Texture).dispose();
  }

  /** Quality level: grid density (rebuilds the geometry) and the glint/foam shading toggle (recompiles once). */
  setQuality(segments: number, detail: boolean): void {
    if (segments !== this.segments) {
      this.segments = segments;
      this.snap = snapFor(segments);
      const old = this.mesh.geometry;
      this.mesh.geometry = buildGrid(segments);
      old.dispose();
    }
    const has = 'OCEAN_DETAIL' in this.material.defines;
    if (has !== detail) {
      if (detail) this.material.defines.OCEAN_DETAIL = 1; else delete this.material.defines.OCEAN_DETAIL;
      this.material.needsUpdate = true;
    }
  }

  /** Follow the focus point on stable grid steps and advance time. */
  update(t: number, focusX: number, focusZ: number): void {
    const x = Math.round(focusX / this.snap) * this.snap;
    const z = Math.round(focusZ / this.snap) * this.snap;
    this.mesh.position.set(x, 0, z);
    const u = this.material.uniforms;
    u.uTime.value = t;
    // Sea state from the weather values the atmosphere writes (no allocation: three scalars).
    const sd = seaDetail(u.uChop.value as number, u.uFoamBoost.value as number, u.uRain.value as number);
    u.uNormStrength.value = sd.normalStrength;
    u.uGlintPower.value = sd.glintPower;
    (this.material.uniforms.uCenter.value as THREE.Vector2).set(x, z);
    setWaveCenter(x, z);
  }
}
