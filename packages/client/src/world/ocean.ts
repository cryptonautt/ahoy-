// One camera-following ocean grid: a wind-sea spectrum of Gerstner waves (ocean-spectrum.ts) under a moving sea-state field,
// shaded as water: Schlick Fresnel sky reflection, GGX sun glints, Beer-Lambert depth colour, Jacobian whitecaps. No render targets or texture downloads.
import * as THREE from 'three';
import { FOG_FAR, PALETTE, SUN_DIR } from './palette';
import { acquireDetailTexture, releaseDetailTexture, seaDetail } from './ocean-textures';
import { SHOAL, SHOAL_CELL, WAVES, WAVE_CREST_REF, WAVE_FADE_END, WAVE_FADE_START, WAVE_GLSL, setWaveCenter, waveScaleUniform } from './waves';
import { TIER_COUNTS } from './ocean-spectrum';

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
varying vec2 vLabel;
varying float vH;
varying float vFade;
varying float vShoal;
varying float vShelter;
varying float vEnv;
varying float vJ;
varying float vTrail;
#include <fog_pars_vertex>
${WAVE_GLSL}
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // Gerstner label position: the surface particle that ends up at wp + d. Detail textures are indexed by it, so they ride the waves.
  vec2 label = wp.xz;
  float fade = 1.0 - smoothstep(${WAVE_FADE_START.toFixed(1)}, ${WAVE_FADE_END.toFixed(1)}, distance(label, uCenter));
  // uWaveScale (weather) multiplies every amplitude exactly like the CPU sampler in waves.ts.
  // Outside the baked rect the clamped edge texel is 1 (open water), so no branch is needed.
  float shoal = texture2D(uShoal, (label - uShoalRect.xy) * uShoalRect.zw).r;
  float shelter = seaShelter(label);
  float env = seaStateS(label, uTime, shelter);
  float amp = fade * uWaveScale * shoal * env;
  vec3 d, tx, tz;
  waveSurface(label, uTime, amp, d, tx, tz);
  vNormal = normalize(cross(tz, tx));
  // Jacobian of the horizontal map: < 1 where the surface pinches together (breaking crests).
  vJ = tx.x * tz.z - tx.z * tz.x;
  vShoal = shoal;
  vShelter = shelter;
  vEnv = env;
  vLabel = label;
  wp.xyz += d;
  vWorld = wp.xyz;
  // Crest height normalized to a typical open-sea crest, so foam/crest shading follows the real sea state.
  vH = d.y / (${WAVE_CREST_REF.toFixed(3)} * max(uWaveScale, 0.05));
  vFade = fade;
  // Foam that the two longest waves leave behind their crests, decaying with the phase since the crest passed.
  float tp0 = ${WAVES[0]!.k.toFixed(6)} * (${WAVES[0]!.dx.toFixed(6)} * label.x + ${WAVES[0]!.dz.toFixed(6)} * label.y) - ${WAVES[0]!.om.toFixed(6)} * uTime + ${WAVES[0]!.phi.toFixed(6)};
  float tp1 = ${WAVES[1]!.k.toFixed(6)} * (${WAVES[1]!.dx.toFixed(6)} * label.x + ${WAVES[1]!.dz.toFixed(6)} * label.y) - ${WAVES[1]!.om.toFixed(6)} * uTime + ${WAVES[1]!.phi.toFixed(6)};
  float ag0 = mod(1.5707963 - tp0, 6.2831853), ag1 = mod(1.5707963 - tp1, 6.2831853);
  vTrail = max(exp(-ag0 * 1.4), exp(-ag1 * 1.4) * 0.8) * smoothstep(0.45, 0.85, amp);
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
varying float vShelter;
varying float vEnv;
varying float vJ;
varying float vTrail;
varying vec2 vLabel;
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

// Detail texture rotations (different angles per layer hide the tiling) and their inverses for the slopes.
const mat2 ROT1 = mat2(0.8253, -0.5646, 0.5646, 0.8253);
const mat2 ROT2 = mat2(0.6216, 0.7833, -0.7833, 0.6216);
const mat2 ROT3 = mat2(-0.5048, -0.8632, 0.8632, -0.5048);

void main() {
  vec3 n = normalize(vNormal);
  vec2 p = vLabel;
  float camDist = distance(cameraPosition, vWorld);
  // Light wind keeps a faint capillary shimmer, dead calm goes glassy, a rough sea shows full chop.
  float calmK = 0.4 + 0.6 * smoothstep(0.1, 0.65, vEnv);
  float capK = smoothstep(0.1, 0.35, vEnv) * (1.0 - smoothstep(0.55, 0.95, vEnv));
  float detailSlope = 0.0;
#ifdef OCEAN_DETAIL
  vec2 ripples = rippleSlope(p, vec2(0.94, 0.34), 2.4, -1.8, 0.065 * uChop);
  ripples += rippleSlope(p, vec2(-0.44, 0.90), 4.1, 2.2, 0.038 * uChop);
  ripples += rippleSlope(p, vec2(0.72, -0.69), 7.3, -3.1, 0.019 * uChop);
  float rippleFade = 1.0 - smoothstep(50.0, 240.0, camDist);
#ifdef OCEAN_WEATHER
  if (uRain > 0.01) {
    // Ripple spatter near the camera only; filtered out where cells shrink below a few pixels.
    float near = (1.0 - smoothstep(18.0, 55.0, camDist)) * (1.0 - smoothstep(0.25, 0.6, fwidth(p.x * 1.3)));
    vec2 rr = rainRings(p, 1.3, 1.25, 0.0) + rainRings(p + 0.37, 2.1, 1.6, 19.0) * 0.7;
    ripples += rr * 0.55 * near;
  }
#endif
  n = normalize(n + vec3(-ripples.x, 0.0, -ripples.y) * 0.6 * rippleFade * vFade * calmK);
  // Multi-scale texture normals, indexed by the Gerstner label (so they are carried along by the wave motion) and
  // scrolled with the wind. Each scale uses its own rotation; the swell scale blends two rotations/scales so no tile
  // repeat shows. Mip filtering removes the far ones; the distance fades just keep them calm near the horizon.
  vec2 wind = vec2(0.82, 0.57);
  vec4 d1a = texture2D(uDetailMap, ROT1 * p * 0.021 + uTime * wind * 0.010);
  vec4 d1b = texture2D(uDetailMap, ROT2 * p * 0.0137 + uTime * wind * 0.007 + 0.43);
  vec4 d2 = texture2D(uDetailMap, ROT3 * p * 0.083 + uTime * wind * 0.026 + 0.37);
  vec4 d3 = texture2D(uDetailMap, ROT1 * p * 0.31 + uTime * wind * 0.05 + 0.71);
  vec2 s1 = ((d1a.xy * 2.0 - 1.0) * ROT1 + (d1b.xy * 2.0 - 1.0) * ROT2) * 0.5 * 1.35;
  vec2 s2 = (d2.xy * 2.0 - 1.0) * ROT3;
  vec2 s3 = (d3.xy * 2.0 - 1.0) * ROT1;
  vec2 ds = s1 * 0.55 + s2 * 0.4 * (1.0 - smoothstep(120.0, 420.0, camDist))
          + s3 * 0.28 * (1.0 - smoothstep(40.0, 170.0, camDist));
#ifdef OCEAN_HQ
  // Capillary layer: very fine, quick, only near the camera; strongest in light wind.
  vec4 d4 = texture2D(uDetailMap, ROT2 * p * 0.83 + uTime * vec2(0.09, -0.07));
  ds += (d4.xy * 2.0 - 1.0) * ROT2 * 0.22 * capK * (1.0 - smoothstep(14.0, 70.0, camDist));
#endif
  ds *= calmK;
  detailSlope = length(ds);
  n = normalize(n + vec3(-ds.x, 0.0, -ds.y) * uNormStrength * 0.45 * vFade);
#endif
  vec3 v = normalize(cameraPosition - vWorld);
  float ndv = max(dot(n, v), 0.0);
  vec3 L = normalize(uSunDir);

  // Roughness (GGX alpha): from the weather's glint power, calmer water is glassier, and distance folds the filtered-out
  // normal detail back into the lobe so far water glitters in a broad path instead of aliasing.
  float alphaBase = sqrt(2.0 / (uGlintPower + 2.0)) * 0.75;
  float alpha = clamp(alphaBase * (0.55 + 0.45 * vEnv) + 0.22 * smoothstep(120.0, 900.0, camDist) + 0.05 * detailSlope, 0.02, 0.5);
  // Fresnel (Schlick, F0 = 0.02 for water); rough surfaces lose a little of the grazing reflection.
  float f5 = pow(1.0 - ndv, 5.0);
  float fres = 0.02 + (max(1.0 - alpha, 0.02) - 0.02) * f5;

  float crest = clamp(vH * 0.5 + 0.5, 0.0, 1.0);
  float diff = max(dot(n, L), 0.0);
  vec3 water = mix(uDeep, uShallow, crest * 0.45 + diff * 0.18);
  // Troughs sink to deep navy.
  water *= mix(vec3(0.72, 0.82, 1.0), vec3(1.0), smoothstep(0.1, 0.55, crest));
  // Open ocean (far from every island shelter): darker and more saturated blue-green, as in deep water.
  float off = 1.0 - vShelter;
  water = mix(water, water * vec3(0.6, 0.86, 1.05), off * 0.65);
  // Depth colour: vShoal is 0 on the waterline and 1 from ~6 m down. Shallows turn turquoise over pale sand.
  float shal = 1.0 - vShoal;
  shal = shal * shal * (3.0 - 2.0 * shal);
  float lum = clamp(dot(uSunColor, vec3(0.3, 0.55, 0.15)), 0.0, 1.0);
  water = mix(water, vec3(0.16, 0.62, 0.6) * (0.45 + 0.55 * lum), shal * 0.75);

  // Reflected sky: gradient with a brighter, broader band at the horizon and a soft sun halo.
  vec3 r = reflect(-v, n);
  float rh = clamp(r.y * 1.6, 0.0, 1.0);
  vec3 sky = mix(uSkyHorizon, uSkyTop, rh);
  sky = mix(sky, uSkyHorizon * 1.1, pow(1.0 - rh, 5.0) * 0.4);
  sky += uSunColor * pow(max(dot(r, L), 0.0), 18.0) * 0.07 * (1.0 - alpha);
  // Rays that would dive under the surface (steep ripples at grazing view) fall back to the water colour.
  sky = mix(sky, water * 0.8, smoothstep(0.0, -0.3, r.y));
  // Shallows are see-through: fade the sky reflection a little so the sand/seabed tint shows.
  vec3 col = mix(water * (0.85 + 0.25 * diff), sky, fres * 0.92 * (1.0 - 0.45 * shal));
#ifdef OCEAN_DETAIL
  // Beer-Lambert extinction over a depth estimate (m): red dies first, so deep water goes blue-green. Seabed seen
  // through the shallows: sand tone with a drifting caustic net, dimmed and tinted by the water column.
  float depthM = mix(0.5, 6.0, vShoal) + off * 28.0;
  vec3 sigma = vec3(0.42, 0.075, 0.05);
  float cn = texture2D(uDetailMap, p * 0.17 + uTime * vec2(0.021, 0.013)).b * texture2D(uDetailMap, p * 0.11 - uTime * vec2(0.017, -0.02)).b;
  vec3 sand = vec3(0.78, 0.7, 0.5) * (0.35 + 0.65 * lum) * (0.8 + 1.1 * cn) * exp(-sigma * depthM * 1.8);
  float seen = exp(-0.5 * depthM) * (1.0 - fres);
  col = mix(col, mix(col, sand, 0.7), seen * 0.85);
  // Backlit, thin crests glow turquoise/emerald (cheap subsurface scatter); steeper, higher crests transmit more.
  float sss = pow(clamp(dot(v, -normalize(L + n * 0.35)), 0.0, 1.0), 3.0) * smoothstep(0.35, 0.95, crest) * lum;
  col += vec3(0.04, 0.5, 0.42) * sss * (0.55 + 0.35 * smoothstep(0.9, 0.5, vJ));
#endif

#ifdef OCEAN_DETAIL
  // Sun specular: GGX microfacet lobe (D) with Smith-Schlick visibility and Schlick Fresnel.
  vec3 h = normalize(L + v);
  float nh = max(dot(n, h), 0.0);
  float ndl = max(dot(n, L), 0.0);
  float a2 = alpha * alpha;
  float dd = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * dd * dd);
  float kk = alpha * 0.5;
  float vis = 0.25 / ((ndl * (1.0 - kk) + kk) * (ndv * (1.0 - kk) + kk) + 1e-4);
  float fh = 0.02 + 0.98 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  float spec = min(D * vis * fh * ndl, 9.0);
  col += uSunColor * spec * uGlint * (1.0 - 0.6 * smoothstep(0.0, 0.2, 0.2 - L.y) );

  // Foam. Three sources: broken crests (height), surface pinching (Jacobian of the Gerstner sum < 1) and streaks that
  // trail behind big crests. The foam texture is indexed by the surface label, so it is carried by the water.
  vec2 q = p + n.xz * 7.0;
  float nse = sin(dot(q, vec2(0.83, 0.31)) + 2.2 * sin(dot(q, vec2(-0.27, 0.91)) * 0.6 - uTime * 0.7) + uTime * 0.9);
  vec4 ft = texture2D(uDetailMap, p * 0.09 + uTime * vec2(0.008, -0.004));
  vec4 ft2 = texture2D(uDetailMap, ROT2 * p * 0.37 - uTime * vec2(0.012, 0.006));
  float lacy = clamp(ft.a * 0.8 + ft2.b * 0.6 + ft.b * 0.3, 0.0, 1.0);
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
  // Jacobian foam (thick where the surface pinches) and the thinning trail behind it.
  float pinch = smoothstep(0.82 + 0.08 * uFoamBoost, 0.5, vJ) * vFade;
  float thick = smoothstep(0.15, 0.6, lacy + pinch * 0.55) * pinch;
  float trail = vTrail * vFade * smoothstep(0.3, 0.75, lacy) * 0.7;
  foam = max(foam, max(thick, trail));
  // Foam texture breaks the white into lace: ridge network + blobs, drifting with the surface.
  foam *= smoothstep(0.2, 0.7, lacy + foam * 0.5);
  // Shoreline: surf lines that creep up the beach plus a thin foam fringe at the waterline.
  float surf = sin((1.0 - vShoal) * 38.0 - uTime * 0.9 + ft.a * 3.0) * 0.5 + 0.5;
  float fringe = smoothstep(0.12, 0.0, vShoal) * (0.55 + 0.45 * ft2.b) + smoothstep(0.55, 0.0, vShoal) * smoothstep(0.55, 0.9, surf) * 0.45 * lacy;
  foam = max(foam, fringe * smoothstep(0.0, 0.03, 1.0 - vShoal));
  // Foam is a diffuse white: it also covers the reflection underneath.
  col = mix(col, uFoam * (0.78 + 0.22 * clamp(diff + 0.3, 0.0, 1.0)), foam * 0.7);
  // Wet sand sheen at the water's edge: the thinnest water goes slightly glossy/dark.
  col *= 1.0 - 0.12 * smoothstep(0.08, 0.0, vShoal);
#else
  col = mix(col, uFoam, smoothstep(0.75, 1.0, vH) * vFade * 0.35);
#endif
  // Aerial perspective: grazing reflections of the far sea melt into the horizon colour; scene fog finishes the job.
  float graz = pow(1.0 - clamp(v.y, 0.0, 1.0), 10.0);
  col = mix(col, uSkyHorizon, graz * 0.3 * smoothstep(200.0, 900.0, camDist));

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
      defines: { OCEAN_DETAIL: 1, OCEAN_HQ: 1, WAVE_TIER: TIER_COUNTS.high },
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
    const defs = this.material.defines;
    let dirty = false;
    const flag = (name: string, on: boolean) => {
      if ((name in defs) === on) return;
      if (on) defs[name] = 1; else delete defs[name];
      dirty = true;
    };
    flag('OCEAN_DETAIL', detail);
    // Fewer wave components and no capillary layer on lighter tiers (the CPU sampler keeps all of them; the tail is small).
    flag('OCEAN_HQ', detail && segments >= 150);
    const tier = segments >= 150 ? TIER_COUNTS.high : segments >= 110 ? TIER_COUNTS.medium : TIER_COUNTS.low;
    if (defs.WAVE_TIER !== tier) { defs.WAVE_TIER = tier; dirty = true; }
    if (dirty) this.material.needsUpdate = true;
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
