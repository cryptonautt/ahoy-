// Stylized low-poly ocean: one camera-following grid (dense near the center, coarse toward the horizon),
// Gerstner-displaced in the vertex shader from world position, flat-shaded via derivatives, fresnel sky
// reflection, sun glint and crest foam. One draw call.
import * as THREE from 'three';
import { FOG_FAR, PALETTE, SUN_DIR } from './palette';
import { WAVE_FADE_END, WAVE_FADE_START, WAVE_GLSL, WAVE_MAX_AMP, setWaveCenter } from './waves';

const HALF = FOG_FAR * 2.2;
/** Grid coordinate warp: x = HALF * (A*u + (1-A)*u^3), u in [-1, 1]. */
const A = 0.07;
/** Inner grid step for a given density — the patch snaps to it so facets don't swim. */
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
      // Alternate diagonals for a more organic facet pattern.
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
varying vec3 vWorld;
varying float vH;
varying float vFade;
#include <fog_pars_vertex>
${WAVE_GLSL}
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float fade = 1.0 - smoothstep(${WAVE_FADE_START.toFixed(1)}, ${WAVE_FADE_END.toFixed(1)}, distance(wp.xz, uCenter));
  vec3 d = waveDisplace(wp.xz, uTime) * fade;
  wp.xyz += d;
  vWorld = wp.xyz;
  vH = d.y / ${WAVE_MAX_AMP.toFixed(4)};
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
varying vec3 vWorld;
varying float vH;
varying float vFade;
#include <fog_pars_fragment>

void main() {
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (n.y < 0.0) n = -n;
  vec3 v = normalize(cameraPosition - vWorld);
  float ndv = max(dot(n, v), 0.0);
  float fres = pow(1.0 - ndv, 4.0);

  float crest = clamp(vH * 0.5 + 0.5, 0.0, 1.0);
  float diff = max(dot(n, uSunDir), 0.0);
  vec3 water = mix(uDeep, uShallow, crest * 0.75 + diff * 0.25);

  vec3 r = reflect(-v, n);
  vec3 sky = mix(uSkyHorizon, uSkyTop, clamp(r.y * 1.6, 0.0, 1.0));
  vec3 col = mix(water, sky, clamp(fres * 0.7 + 0.04, 0.0, 0.8));
  col *= 0.8 + 0.3 * diff;

#ifdef OCEAN_DETAIL
  vec3 h = normalize(uSunDir + v);
  float spec = pow(max(dot(n, h), 0.0), 260.0);
  col += uSunColor * spec * 1.3;

  // Crest foam: only the highest crests, broken up by smooth drifting interference bands.
  vec2 p = vWorld.xz;
  float nse = sin(dot(p, vec2(0.83, 0.31)) + uTime * 0.9) * sin(dot(p, vec2(-0.27, 0.91)) * 1.3 - uTime * 0.7);
  float foam = smoothstep(0.66, 0.95, vH + nse * 0.14) * vFade;
  col = mix(col, uFoam, foam * 0.5);
#else
  col = mix(col, uFoam, smoothstep(0.75, 1.0, vH) * vFade * 0.35);
#endif

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

export class Ocean {
  readonly mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private segments = 150;
  private snap = snapFor(150);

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
        },
      ]),
    });
    this.mesh = new THREE.Mesh(buildGrid(this.segments), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    scene.add(this.mesh);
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

  /** Follow the focus point (snapped to the inner grid step to avoid facet swimming) and advance time. */
  update(t: number, focusX: number, focusZ: number): void {
    const x = Math.round(focusX / this.snap) * this.snap;
    const z = Math.round(focusZ / this.snap) * this.snap;
    this.mesh.position.set(x, 0, z);
    this.material.uniforms.uTime.value = t;
    (this.material.uniforms.uCenter.value as THREE.Vector2).set(x, z);
    setWaveCenter(x, z);
  }
}
