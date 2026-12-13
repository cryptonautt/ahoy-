// Distant island / coastline silhouettes on the horizon, all well OUTSIDE the sailable square (|x|,|z| ≤ WORLD_SIZE/2):
// pure backdrop, no collision. One merged mesh, one draw call, its own distance haze toward the current horizon colour
// (it sits beyond the scene fog, which would otherwise erase it). A few warm village lights glow at night.
import * as THREE from 'three';
import { WORLD_SIZE } from '@ahoy/shared';
import type { AtmoFrame } from './atmosphere-look';

/** Minimum gap between the world edge and the nearest point of any backdrop island (m). */
export const BACKDROP_MARGIN = 320;

/**
 * A backdrop landmass. `ridge` (0..1, optional) makes it a mountain range: sharp ridged crests, peaks, valleys and
 * rock-and-forest colouring instead of a low green island.
 */
interface IslandDef { x: number; z: number; rx: number; rz: number; rot: number; h: number; seed: number; ridge?: number }

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** Deterministic island layout around the world square. Exported for tests/tools. */
export function backdropIslands(): IslandDef[] {
  const rnd = rng(4242);
  const half = WORLD_SIZE / 2;
  const out: IslandDef[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
    const rx = 220 + rnd() * 320, rz = 110 + rnd() * 170;
    const reach = Math.max(rx, rz) * 1.3; // shoreline wobble reaches ≤ 1.26 × radius
    const need = half + BACKDROP_MARGIN + reach + rnd() * 700;
    // Distance along the ray at which the square's Chebyshev distance reaches `need`.
    const d = need / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    out.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, rx, rz, rot: a + Math.PI / 2 + (rnd() - 0.5) * 0.8, h: 45 + rnd() * 110, seed: rnd() * 1000 });
  }
  // Mountain ranges further out, between and behind the islands: large, high, ridged landmasses that give the world a
  // sense of scale (layered behind the nearer islands, softened by more haze). Tropical: rock and dark forest, no snow.
  const ranges = 6;
  for (let i = 0; i < ranges; i++) {
    const a = ((i + 0.5) / ranges) * Math.PI * 2 + (rnd() - 0.5) * 0.35;
    const rx = 650 + rnd() * 500, rz = 260 + rnd() * 160;
    const reach = Math.max(rx, rz) * 1.3;
    const need = half + BACKDROP_MARGIN + 700 + rnd() * 500 + rz * 1.3;
    const d = Math.max(need, (half + BACKDROP_MARGIN + reach) * 0.8) / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    out.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, rx, rz, rot: a + Math.PI / 2 + (rnd() - 0.5) * 0.5, h: 260 + rnd() * 260, seed: rnd() * 1000, ridge: 0.7 + rnd() * 0.3 });
  }
  return out;
}

/** Ridged multi-octave value noise in 0..1 (crests where the noise crosses its middle): mountain-crest relief. */
function ridged(u: number, v: number, seed: number): number {
  let sum = 0, amp = 0.55, f = 2.2, norm = 0;
  for (let o = 0; o < 4; o++) {
    const n = Math.sin(u * f * 3.1 + seed + o * 1.7) * Math.cos(v * f * 2.3 - seed * 0.7 + o) * 0.6
      + Math.sin((u + v) * f * 1.9 + seed * 1.3 + o * 2.9) * 0.4;
    sum += (1 - Math.abs(n)) ** 2 * amp; norm += amp;
    amp *= 0.5; f *= 2.05;
  }
  return sum / norm;
}

export function islandGeometry(defs: IslandDef[]): { geo: THREE.BufferGeometry; lights: number[] } {
  const pos: number[] = [], col: number[] = [], idx: number[] = [], lights: number[] = [];
  const sand = new THREE.Color('#8f8a6c'), green = new THREE.Color('#3d5b38'), rock = new THREE.Color('#6d6a62'), c = new THREE.Color();
  const forest = new THREE.Color('#2f4a2f'), slope = new THREE.Color('#5c6650'), cliff = new THREE.Color('#77726a'), crest = new THREE.Color('#8f8a82');
  for (const d of defs) {
    const mountain = d.ridge ?? 0;
    const RINGS = mountain ? 22 : 9, SEGS = mountain ? 96 : 40;
    const rnd = rng(Math.floor(d.seed * 1000) + 7);
    const k1 = 2 + Math.floor(rnd() * 3), k2 = 5 + Math.floor(rnd() * 4), p1 = rnd() * 6.28, p2 = rnd() * 6.28;
    const peak = { u: (rnd() - 0.5) * 0.5, v: (rnd() - 0.5) * 0.4 };
    // Several summits of different height and width → an irregular ridgeline instead of a dome.
    const peaks = Array.from({ length: 3 + Math.floor(rnd() * 3) }, (_, i) => ({
      u: i === 0 ? peak.u : (rnd() - 0.5) * 1.3, v: i === 0 ? peak.v : (rnd() - 0.5) * 0.9,
      h: i === 0 ? 1 : 0.35 + rnd() * 0.5, w: 0.16 + rnd() * 0.22,
    }));
    const relief = (u: number, v: number) => {
      let h = 0;
      for (const pk of peaks) { const du = u - pk.u, dv = v - pk.v; h = Math.max(h, pk.h * Math.exp(-(du * du + dv * dv) / (pk.w * pk.w))); }
      // Low rolling shoulders + a little crinkle so the skyline is never smooth.
      const base = h * 0.85 + 0.12 + 0.05 * Math.sin(u * 23 + p1) * Math.sin(v * 17 + p2);
      if (!mountain) return base;
      // Mountains: sharp ridged crests carved into the massif, deeper valleys between the summits.
      const rg = ridged(u, v, d.seed);
      return Math.max(0.04, base * (0.55 + 0.45 * mountain) + mountain * (rg - 0.35) * 0.55 * (0.35 + base));
    };
    const base = pos.length / 3;
    const cr = Math.cos(d.rot), sr = Math.sin(d.rot);
    // Centre vertex then rings outward.
    const vert = (u: number, v: number, y: number, hf: number) => {
      pos.push(d.x + (u * d.rx) * cr - (v * d.rz) * sr, y, d.z + (u * d.rx) * sr + (v * d.rz) * cr);
      if (mountain) {
        // Forested foothills, scrubby slopes, bare cliffs and pale crests.
        if (hf < 0.06) c.copy(sand).lerp(forest, hf / 0.06);
        else if (hf < 0.4) c.copy(forest).lerp(slope, (hf - 0.06) / 0.34);
        else if (hf < 0.75) c.copy(slope).lerp(cliff, (hf - 0.4) / 0.35);
        else c.copy(cliff).lerp(crest, Math.min(1, (hf - 0.75) / 0.25));
      } else if (hf < 0.12) c.copy(sand); else if (hf < 0.7) c.copy(green).lerp(rock, (hf - 0.12) * 0.4); else c.copy(rock);
      col.push(c.r, c.g, c.b);
    };
    vert(peak.u, peak.v, d.h * relief(peak.u, peak.v), 1);
    for (let r = 1; r <= RINGS; r++) {
      const rr = r / RINGS;
      for (let s = 0; s < SEGS; s++) {
        const th = (s / SEGS) * Math.PI * 2;
        const wob = 1 + 0.18 * Math.sin(th * k1 + p1) + 0.08 * Math.sin(th * k2 + p2);
        const u = Math.cos(th) * rr * wob + peak.u * (1 - rr), v = Math.sin(th) * rr * wob + peak.v * (1 - rr);
        const hf = r === RINGS ? 0 : Math.min(1, relief(u, v) * (1 - Math.pow(rr, 6)));
        vert(u, v, r === RINGS ? -8 : d.h * hf + 1.5, hf);
      }
    }
    for (let s = 0; s < SEGS; s++) idx.push(base, base + 1 + ((s + 1) % SEGS), base + 1 + s);
    for (let r = 1; r < RINGS; r++) {
      const a0 = base + 1 + (r - 1) * SEGS, b0 = base + 1 + r * SEGS;
      for (let s = 0; s < SEGS; s++) {
        const s1 = (s + 1) % SEGS;
        idx.push(a0 + s, a0 + s1, b0 + s, a0 + s1, b0 + s1, b0 + s);
      }
    }
    // Village lights along the shore (night).
    const nl = mountain ? 1 + Math.floor(rnd() * 2) : 2 + Math.floor(rnd() * 4);
    for (let i = 0; i < nl; i++) {
      const th = rnd() * Math.PI * 2, rr = 0.8 + rnd() * 0.12;
      const u = Math.cos(th) * rr, v = Math.sin(th) * rr;
      lights.push(d.x + (u * d.rx) * cr - (v * d.rz) * sr, 4 + rnd() * 6, d.z + (u * d.rx) * sr + (v * d.rz) * cr);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return { geo, lights };
}

const vert = /* glsl */ `
attribute vec3 color;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const frag = /* glsl */ `
uniform vec3 uKeyDir;
uniform vec3 uKey;
uniform vec3 uAmb;
uniform vec3 fogColor; // three.js output-space fog colour (material.fog = true)
uniform float uHazeK;
uniform float uFlash;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  float dif = max(dot(normalize(vNormal), uKeyDir), 0.0);
  vec3 col = vColor * (uAmb * 0.5 + uKey * dif * 0.55);
  float d = distance(cameraPosition.xz, vWorld.xz);
  float haze = max(1.0 - exp(-d * uHazeK), 0.3);
  haze = mix(haze, 1.0, (1.0 - smoothstep(-6.0, 45.0, vWorld.y)) * 0.35);
  // Atmospheric perspective on the mountains: the base sinks into the haze, the high crests stand out of it a little,
  // and a soft bluish tint takes the colour out of the far slopes.
  haze *= 1.0 - smoothstep(80.0, 420.0, vWorld.y) * 0.22;
  col = mix(col, col * vec3(0.82, 0.9, 1.08), smoothstep(2500.0, 4200.0, d) * 0.6);
  gl_FragColor = vec4(col + uFlash * 0.12, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Haze toward the exact colour fogged sea gets at the horizon (after output conversion): no seam.
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, haze);
}
`;

const lightVert = /* glsl */ `
uniform float uScale;
uniform float uHazeK;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(7.0 * uScale / max(-mv.z, 1.0), 1.5, 5.0);
  float d = distance(cameraPosition.xz, position.xz);
  vA = exp(-d * uHazeK * 0.55);
  gl_Position = projectionMatrix * mv;
}
`;
const lightFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, r) * vA * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Viewport height, cached on resize (no per-frame layout reads). */
let viewHeight = typeof window !== 'undefined' ? window.innerHeight || 800 : 800;
if (typeof window !== 'undefined') window.addEventListener('resize', () => { viewHeight = window.innerHeight || viewHeight; });

export class Backdrop {
  readonly mesh: THREE.Mesh;
  readonly lights: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private lightMat: THREE.ShaderMaterial;
  enabled = true;

  constructor(scene: THREE.Scene) {
    const { geo, lights } = islandGeometry(backdropIslands());
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, fog: true,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uKeyDir: { value: new THREE.Vector3(0, 1, 0) }, uKey: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() },
        uHazeK: { value: 0.001 }, uFlash: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = -1;
    scene.add(this.mesh);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3));
    lg.computeBoundingSphere();
    this.lightMat = new THREE.ShaderMaterial({
      vertexShader: lightVert, fragmentShader: lightFrag, fog: false,
      uniforms: { uColor: { value: new THREE.Color('#ffc477') }, uOpacity: { value: 0 }, uScale: { value: 400 }, uHazeK: { value: 0.001 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.lights = new THREE.Points(lg, this.lightMat);
    this.lights.renderOrder = 2;
    scene.add(this.lights);
  }

  update(f: AtmoFrame): void {
    this.mesh.visible = this.enabled;
    const night = 1 - Math.min(1, f.state.daylight / 0.5);
    this.lights.visible = this.enabled && night > 0.02;
    if (!this.enabled) return;
    const u = this.mat.uniforms;
    (u.uKeyDir.value as THREE.Vector3).copy(f.keyDir);
    (u.uKey.value as THREE.Color).copy(f.keyColor);
    (u.uAmb.value as THREE.Color).copy(f.ambient);
    // ~86 % haze at 1.7× visibility: faint silhouettes in clear air, gone in a storm.
    u.uHazeK.value = 2 / (f.state.visibility * 1.7);
    u.uFlash.value = f.flash;
    const lu = this.lightMat.uniforms;
    lu.uOpacity.value = night * (1 - f.state.rain * 0.6);
    lu.uHazeK.value = u.uHazeK.value;
    lu.uScale.value = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(f.camera.fov) / 2));
  }

  dispose(): void {
    this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mat.dispose();
    this.lights.removeFromParent(); this.lights.geometry.dispose(); this.lightMat.dispose();
  }
}
