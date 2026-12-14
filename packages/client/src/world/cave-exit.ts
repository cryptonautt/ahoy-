// The way OUT, seen from inside a cave: a jagged arch of daylight in the rock where the interior's mouth (node 0, the `exit`
// circle of CaveDef) leads back to the island. Visual only: nothing here changes `caveDepth`, walking or collision.
//
//  * `planExit(cave)`      pure: where the opening sits (just in front of the closing wall behind node 0), which way it faces,
//                          its size (fitted to the open space) and whether it looks onto Hushwater's waterfall.
//  * `exitRim(plan, seed)` pure: the ragged outline of the arch.
//  * `skyColors(sky)`      pure: the colour of the world seen through the opening (warm by day, dark blue with moon and stars at night).
//  * `ExitOpening`         meshes: sky/sea disc with a soft edge, rock lips with moss, hanging roots, a light shaft with floating
//                          dust, bloom sprites, a floor light patch, a worn path with footprints and a glowing ring on the exit circle.
import * as THREE from 'three';
import { caveDepth, caveFloorY, caveRoofY, hash, type CaveDef } from '@ahoy/shared';
import { ROCK_STYLES, realisticRock } from './rock-geometry';
import { fernGeometry, vineGeometry } from './cave-geometry';
import { GLSL_NOISE, clamp01, pointScale, radialTexture, sm, TAU, type SkyInfo } from './cave-fx';
import type { Quality } from '../state/store';

export interface ExitPlan {
  /** Bottom centre of the opening (world). */
  x: number; y: number; z: number;
  /** Unit horizontal direction toward the outside world (away from the tunnel), and the yaw whose +Z faces into the cave. */
  out: { x: number; z: number }; yaw: number;
  halfW: number; height: number;
  /** The opening looks onto a waterfall curtain (Hushwater). */
  falls: boolean;
}

/** Where and how big the exit opening is for a cave. Deterministic; sits in open space (depth about 0.8 m) just in front of the closing wall. */
export function planExit(c: CaveDef): ExitPlan {
  const n0 = c.nodes[0]!, n1 = c.nodes[1]!;
  const ol = Math.hypot(n0.x - n1.x, n0.z - n1.z) || 1, ox = (n0.x - n1.x) / ol, oz = (n0.z - n1.z) / ol;
  let s = n0.r * 0.9;
  for (let k = 0; k <= n0.r * 10 + 30; k++) { const q = k * 0.1; if (caveDepth(c, n0.x + ox * q, n0.z + oz * q).d < 0.8) { s = Math.max(0.3, q - 0.1); break; } }
  const x = n0.x + ox * s, z = n0.z + oz * s, floor = caveFloorY(c, x, z), roof = caveRoofY(c, x, z);
  const px = -oz, pz = ox;
  const ext = (sg: number): number => { let k = 0; while (k < 5.5 && caveDepth(c, x + px * sg * (k + 0.2), z + pz * sg * (k + 0.2)).d >= 0.3) k += 0.2; return k; };
  const halfW = THREE.MathUtils.clamp(Math.min(ext(1), ext(-1)) * 0.92, 1.0, 4.2);
  const height = Math.max(2.1, Math.min(roof - floor - 0.05, 7.5));
  return { x, y: floor - 0.12, z, out: { x: ox, z: oz }, yaw: Math.atan2(-ox, -oz), halfW, height, falls: c.template === 'cavern' };
}

/** The ragged outline of the arch from the left foot over the top to the right foot (local u across, y up). */
export function exitRim(plan: Pick<ExitPlan, 'halfW' | 'height'>, seed: number, n = 24): { u: number; y: number }[] {
  const out: { u: number; y: number }[] = [], cy = plan.height * 0.4, e = 2 / 2.5;
  for (let i = 0; i <= n; i++) {
    const a = Math.PI * (1 - i / n), cu = Math.cos(a), sa = Math.sin(a);
    let u = plan.halfW * Math.sign(cu) * Math.pow(Math.abs(cu), e), y = plan.height * Math.pow(Math.max(0, sa), e);
    const jag = (hash(i, 3, seed) - 0.5) * 0.3 + Math.sin(i * 1.7 + seed) * 0.08, edge = Math.min(1, Math.min(i, n - i) / 2);
    const dx = u, dy = y - cy, l = Math.hypot(dx, dy) || 1;
    u += (dx / l) * jag * edge; y = i === 0 || i === n ? 0 : Math.max(0.05, y + (dy / l) * jag * edge);
    out.push({ u, y });
  }
  return out;
}

/** Colour of the world beyond the opening for the current sky (0..1 RGB): warm by day, orange at dusk, dark blue at night. */
export function skyColors(sky: SkyInfo): { top: [number, number, number]; hor: [number, number, number]; sun: [number, number, number]; dusk: number } {
  const day = clamp01(sky.daylight), dusk = day * sm(0.4, 0.0, sky.sunY) * (1 - sky.cloud * 0.5), grey = sky.cloud * 0.5;
  const mix = (a: [number, number, number], b: [number, number, number], k: number): [number, number, number] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  let top = mix([0.03, 0.05, 0.14], [0.5, 0.74, 1.0], day), hor = mix([0.07, 0.11, 0.24], [0.96, 0.97, 0.92], day);
  hor = mix(hor, [1.0, 0.62, 0.34], dusk * 0.95); top = mix(top, [0.55, 0.5, 0.62], dusk * 0.4);
  top = mix(top, [0.7, 0.74, 0.78], grey * day); hor = mix(hor, [0.85, 0.87, 0.88], grey * day);
  return { top, hor, sun: mix([0.2, 0.3, 0.5], [1.0, 0.9, 0.65], day), dusk };
}

/** The pooled "mouth" light (intensity and warm/cool colour) for the current sky: daylight pours in by day, a pale glow at night. */
export function exitLight(sky: SkyInfo): { intensity: number; color: THREE.Color } {
  const day = clamp01(sky.daylight);
  return { intensity: 2.5 + 11 * day * (1 - 0.4 * sky.cloud), color: new THREE.Color(0x7d96d0).lerp(new THREE.Color(0xfff0d6), day) };
}

// ───────── Geometry ─────────

/** The disc of the outside seen through the opening: rings from the ragged rim to the middle; `aR` is 1 at the rim (soft edge). */
export function buildExitDisc(plan: Pick<ExitPlan, 'halfW' | 'height'>, seed: number): THREE.BufferGeometry {
  const rim = exitRim(plan, seed), per: [number, number][] = rim.map(p => [p.u, p.y]);
  for (let i = 1; i <= 5; i++) per.push([rim[rim.length - 1]!.u * (1 - i / 6) + rim[0]!.u * (i / 6), 0]);
  const L = per.length, C: [number, number] = [0, plan.height * 0.42], rings = [1, 0.78, 0.5, 0.2], pos: number[] = [], aR: number[] = [], idx: number[] = [];
  rings.forEach(f => per.forEach(p => { pos.push(C[0] + (p[0] - C[0]) * f, C[1] + (p[1] - C[1]) * f, 0); aR.push(f); }));
  const mid = pos.length / 3; pos.push(C[0], C[1], 0); aR.push(0);
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < L; i++) {
    const a = r * L + i, b = r * L + (i + 1) % L, c2 = (r + 1) * L + i, d = (r + 1) * L + (i + 1) % L;
    idx.push(a, c2, b, b, c2, d);
  }
  const last = (rings.length - 1) * L;
  for (let i = 0; i < L; i++) idx.push(last + i, mid, last + (i + 1) % L);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aR', new THREE.Float32BufferAttribute(aR, 1)); g.setIndex(idx);
  return g;
}

/** The rock lip around the arch: three jagged rings stepping out and toward the viewer, coloured rock, backlit at the rim, mossy on top. */
export function buildExitLip(plan: Pick<ExitPlan, 'halfW' | 'height'>, seed: number): THREE.BufferGeometry {
  const rim = exitRim(plan, seed), cy = plan.height * 0.4, R = 3, pos: number[] = [], col: number[] = [], idx: number[] = [];
  const rock = new THREE.Color('#6d665b'), warm = new THREE.Color('#f3e6c4'), moss = new THREE.Color('#587a36'), c = new THREE.Color();
  const OUT = [0, 0.35, 0.95], Z = [0.0, 0.35, 0.8];
  rim.forEach((p, i) => {
    const dx = p.u, dy = p.y - cy, l = Math.hypot(dx, dy) || 1;
    for (let k = 0; k < R; k++) {
      const o = OUT[k]! * (0.75 + 0.6 * hash(i, 11 + k, seed)), z = Z[k]! * (0.8 + 0.5 * hash(i, 21 + k, seed));
      pos.push(p.u + (dx / l) * o, Math.max(-0.2, p.y + (dy / l) * o), z);
      c.copy(rock).multiplyScalar(0.65 + 0.7 * hash(i, 31 + k, seed)).lerp(warm, k === 0 ? 0.6 : k === 1 ? 0.12 : 0);
      const top = sm(0.55, 0.95, p.y / plan.height);
      c.lerp(moss, k > 0 ? top * sm(0.35, 0.65, hash(i, 41 + k, seed)) * 0.75 : 0);
      col.push(c.r, c.g, c.b);
    }
  });
  for (let i = 0; i < rim.length - 1; i++) for (let k = 0; k < R - 1; k++) {
    const a = i * R + k, b = (i + 1) * R + k;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** A floor-draped grid in WORLD coordinates: `halfW` across, from v0 to v1 metres along (dx, dz); uv.x -1..1 across, uv.y 0..1 along. */
export function drapedStrip(c: CaveDef, ox: number, oz: number, dx: number, dz: number, halfW: number, v0: number, v1: number, nu = 10, nv = 14, lift = 0.07): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], px = -dz, pz = dx;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = (i / nu * 2 - 1) * halfW, v = v0 + (v1 - v0) * (j / nv), x = ox + dx * v + px * u, z = oz + dz * v + pz * u;
    pos.push(x, caveFloorY(c, x, z) + lift, z); uv.push(i / nu * 2 - 1, j / nv);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, d = a + nu + 1, e = d + 1; idx.push(a, d, b, b, d, e); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

// ───────── Shaders ─────────

const DISC_VS = /* glsl */ `
uniform float uHalf, uH; attribute float aR; varying vec2 vUv; varying float vR;
void main(){ vUv = vec2(position.x / uHalf, position.y / uH); vR = aR; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const DISC_FS = /* glsl */ `
uniform float uTime, uDay, uFalls, uWarm, uSunK; uniform vec3 uTop, uHor, uSun; uniform vec2 uSunUV; varying vec2 vUv; varying float vR;
${GLSL_NOISE}
void main(){
  float v = clamp(vUv.y, 0.0, 1.0);
  vec3 col = mix(uHor, uTop, smoothstep(0.05, 0.95, v));
  float sd = distance(vUv, uSunUV);
  col += uSun * (exp(-sd * 2.6) * 0.55 + exp(-sd * 9.0) * 0.9) * uSunK;
  float night = 1.0 - uDay;
  vec2 g = floor(vUv * vec2(36.0, 28.0)); float hs = hash21(g);
  col += vec3(step(0.987, hs) * night * (0.5 + 0.5 * sin(uTime * 2.0 + hs * 60.0)));
  float md = distance(vUv, vec2(0.42, 0.66));
  col += vec3(0.7, 0.82, 1.0) * smoothstep(0.1, 0.075, md) * night * 0.9 + vec3(0.18, 0.28, 0.5) * exp(-md * 4.5) * night * 0.5;
  if (uFalls > 0.0) {
    float s1 = vnoise(vec2(vUv.x * 11.0, vUv.y * 1.5 + uTime * 2.6)), s2 = vnoise(vec2(vUv.x * 34.0, vUv.y * 5.0 + uTime * 4.8));
    float streak = 0.35 + 0.65 * s1 * (0.5 + 0.5 * s2);
    vec3 w = vec3(0.78, 0.92, 1.0) * (0.35 + 0.75 * uDay) * streak + vec3(0.04, 0.07, 0.12) * night;
    col = mix(col, w + smoothstep(0.55, 0.0, v) * 0.35, uFalls * 0.85);
  }
  col += uWarm * vec3(1.0, 0.5, 0.18) * (0.55 + 0.45 * vnoise(vec2(uTime * 7.0, 1.0))) * smoothstep(0.75, 0.0, v) * 0.55;
  col += vec3(1.0, 0.95, 0.85) * smoothstep(0.6, 1.0, vR) * 0.35 * uDay;
  gl_FragColor = vec4(col, 1.0 - smoothstep(0.8, 1.0, vR));
}`;
const SHAFT_VS = /* glsl */ `
attribute float aZ; varying float vZ; varying float vF; varying vec3 vW;
void main(){ vZ = aZ; vec4 mv = modelViewMatrix * vec4(position, 1.0); vW = (modelMatrix * vec4(position, 1.0)).xyz;
  vF = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }`;
const SHAFT_FS = /* glsl */ `
uniform float uTime, uInt; uniform vec3 uCol; varying float vZ; varying float vF; varying vec3 vW;
${GLSL_NOISE}
void main(){
  float a = pow(1.0 - vZ, 1.6) * pow(vF, 1.4) * (0.65 + 0.35 * vnoise(vW.xz * 0.7 + vW.y * 0.4 + uTime * 0.12)) * smoothstep(0.0, 0.04, vZ);
  gl_FragColor = vec4(uCol, a * uInt);
}`;
const DUST_VS = /* glsl */ `
attribute vec4 aS; uniform float uTime, uScale, uL, uHW, uHH, uInt; varying float vA;
void main(){
  float t = uTime * aS.y + aS.x * 50.0; vec3 p = position;
  p.x = p.x * uHW * (0.9 + 0.45 * p.z) + sin(t * 0.7 + aS.x * 30.0) * 0.35;
  p.y = p.y * uHH * (0.9 + 0.45 * p.z) + sin(t * 0.5 + aS.x * 17.0) * 0.3;
  p.z = p.z * uL + sin(t * 0.4 + aS.x * 9.0) * 0.5;
  vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.5, aS.z * uScale / max(0.1, -mv.z));
  vA = uInt * (0.55 + 0.45 * sin(t * 1.9 + aS.x * 40.0)) * (1.0 - position.z * 0.6);
}`;
const DUST_FS = /* glsl */ `
uniform vec3 uCol; varying float vA;
void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(uCol, smoothstep(1.0, 0.0, r) * vA); }`;
const PLAIN_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const PATCH_FS = /* glsl */ `
uniform float uInt, uReach; uniform vec3 uCol; varying vec2 vUv;
void main(){ float along = clamp(vUv.y / uReach, 0.0, 1.0), a = pow(1.0 - along, 1.5) * smoothstep(1.0, 0.25, abs(vUv.x)) * smoothstep(0.0, 0.06, vUv.y);
  gl_FragColor = vec4(uCol, a * uInt); }`;
const PATH_FS = /* glsl */ `
uniform float uLen, uHalf; varying vec2 vUv;
${GLSL_NOISE}
void main(){
  float across = vUv.x * uHalf, along = vUv.y * uLen;
  float edge = smoothstep(1.0, 0.4, abs(vUv.x)), fadeEnd = smoothstep(1.0, 0.5, vUv.y) * smoothstep(0.0, 0.04, vUv.y);
  float worn = edge * fadeEnd * (0.5 + 0.5 * vnoise(vec2(across * 3.0, along * 1.4)));
  float cell = floor(along / 0.85), side = mod(cell, 2.0) * 2.0 - 1.0;
  vec2 q = vec2(across - side * 0.22 + (hash21(vec2(cell, 1.0)) - 0.5) * 0.1, (fract(along / 0.85) - 0.5) * 0.85);
  float print = smoothstep(1.0, 0.7, length(q / vec2(0.085, 0.17)));
  gl_FragColor = vec4(vec3(0.07, 0.055, 0.04), clamp(worn * 0.4 + print * 0.5 * edge * fadeEnd, 0.0, 0.85));
}`;
const RING_FS = /* glsl */ `
uniform float uTime, uInt, uHalf; uniform vec3 uCol; varying vec2 vUv;
void main(){ float r = length(vec2(vUv.x, vUv.y * 2.0 - 1.0)) * uHalf, pulse = 0.75 + 0.25 * sin(uTime * 2.4);
  float ring = smoothstep(0.14, 0.0, abs(r - 1.05)) * pulse, glow = smoothstep(1.3, 0.0, r) * 0.28;
  gl_FragColor = vec4(uCol, (ring + glow) * uInt); }`;

const CAPS: Record<Quality, { motes: number; vines: number; moss: number; ferns: number; rocks: number }> = {
  low: { motes: 0, vines: 5, moss: 8, ferns: 3, rocks: 4 },
  medium: { motes: 90, vines: 10, moss: 16, ferns: 6, rocks: 8 },
  high: { motes: 200, vines: 18, moss: 28, ferns: 10, rocks: 14 },
};
export const EXIT_CAPS = CAPS;

/** Everything visible of one cave's exit. Add `group` to the cave's interior group; call `update` every frame it is shown. */
export class ExitOpening {
  readonly plan: ExitPlan;
  readonly group = new THREE.Group();
  private frame = new THREE.Group();
  private shaft = new THREE.Group();
  private disc: THREE.ShaderMaterial; private shaftMat: THREE.ShaderMaterial; private dustMat: THREE.ShaderMaterial | null = null;
  private patchMat: THREE.ShaderMaterial; private ringMat: THREE.ShaderMaterial; private lipMat: THREE.MeshLambertMaterial;
  private glare: THREE.Sprite; private bloom: THREE.Sprite;
  private disposed = false;

  constructor(cave: CaveDef, quality: Quality) {
    const p = this.plan = planExit(cave), sd = cave.seed + 777, caps = CAPS[quality];
    this.group.name = 'cave-exit';
    this.frame.position.set(p.x, p.y, p.z); this.frame.rotation.y = p.yaw;
    const inX = -p.out.x, inZ = -p.out.z;
    // 1. The disc of the outside world.
    const U = (v: number | THREE.Vector3 | THREE.Vector2): { value: unknown } => ({ value: v });
    this.disc = new THREE.ShaderMaterial({
      vertexShader: DISC_VS, fragmentShader: DISC_FS, transparent: true, side: THREE.DoubleSide, fog: false,
      uniforms: { uHalf: U(p.halfW), uH: U(p.height), uTime: U(0), uDay: U(1), uFalls: U(p.falls ? 1 : 0), uWarm: U(0), uSunK: U(0.5), uTop: U(new THREE.Vector3(0.5, 0.74, 1)), uHor: U(new THREE.Vector3(0.96, 0.97, 0.92)), uSun: U(new THREE.Vector3(1, 0.9, 0.65)), uSunUV: U(new THREE.Vector2(0.2, 0.55)) } as Record<string, THREE.IUniform>,
    });
    const discMesh = new THREE.Mesh(buildExitDisc(p, sd), this.disc); discMesh.position.z = 0.02; discMesh.name = 'exit-disc'; discMesh.frustumCulled = false;
    this.frame.add(discMesh);
    // 2. Rock lips, moss, boulders and roots round the opening.
    this.lipMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const lip = new THREE.Mesh(buildExitLip(p, sd), this.lipMat); lip.frustumCulled = false; this.frame.add(lip);
    const rim = exitRim(p, sd), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
    const vines = new THREE.InstancedMesh(vineGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), caps.vines);
    for (let i = 0; i < caps.vines; i++) {
      const r = rim[Math.min(rim.length - 2, 4 + Math.floor(hash(i, 51, sd) * (rim.length - 8)))]!, len = 0.7 + hash(i, 52, sd) * Math.min(2.6, p.height * 0.45);
      ps.set(r.u + (hash(i, 53, sd) - 0.5) * 0.3, r.y + 0.25, 0.5 + hash(i, 54, sd) * 0.4); sc.set(0.8 + hash(i, 55, sd) * 0.9, len, 0.8 + hash(i, 56, sd) * 0.9);
      e.set((hash(i, 57, sd) - 0.5) * 0.25, 0, (hash(i, 58, sd) - 0.5) * 0.25); q.setFromEuler(e); vines.setMatrixAt(i, m4.compose(ps, q, sc));
    }
    vines.frustumCulled = false; this.frame.add(vines);
    const mossM = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x16240c }), caps.moss);
    for (let i = 0; i < caps.moss; i++) {
      const r = rim[1 + Math.floor(hash(i, 61, sd) * (rim.length - 2))]!, s = 0.14 + hash(i, 62, sd) * 0.3;
      ps.set(r.u * (1.02 + hash(i, 63, sd) * 0.12), r.y + 0.1, 0.3 + hash(i, 64, sd) * 0.4); sc.set(s * 1.5, s * 0.7, s); q.identity();
      mossM.setMatrixAt(i, m4.compose(ps, q, sc)); mossM.setColorAt(i, new THREE.Color('#4a6a2c').lerp(new THREE.Color('#78a043'), hash(i, 65, sd)));
    }
    mossM.frustumCulled = false; this.frame.add(mossM);
    const rocks = new THREE.InstancedMesh(realisticRock(sd % 211 + 900, ROCK_STYLES.rock), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), caps.rocks);
    for (let i = 0; i < caps.rocks; i++) {
      const side = i % 2 ? 1 : -1, s = 0.25 + hash(i, 71, sd) * 0.5;
      ps.set(side * (p.halfW * (0.55 + hash(i, 72, sd) * 0.5) + 0.2), s * 0.2, 0.2 + hash(i, 73, sd) * 1.6); sc.set(s * 1.2, s * 0.8, s);
      e.set(hash(i, 74, sd), hash(i, 75, sd) * TAU, 0); q.setFromEuler(e); rocks.setMatrixAt(i, m4.compose(ps, q, sc)); rocks.setColorAt(i, new THREE.Color('#5c574f').lerp(new THREE.Color('#9a9484'), hash(i, 76, sd)));
    }
    rocks.frustumCulled = false; this.frame.add(rocks);
    // 3. Light shaft and floating dust (pitched down with the sun).
    const hw = p.halfW, hh = p.height * 0.5, Ls = 12, N = 18, spos: number[] = [], snor: number[] = [], sz: number[] = [], sidx: number[] = [];
    for (let r = 0; r < 2; r++) for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU, k = r === 0 ? 0.92 : 1.4;
      spos.push(Math.cos(a) * hw * k, Math.sin(a) * hh * k, r * Ls); snor.push(Math.cos(a), Math.sin(a), 0); sz.push(r);
    }
    for (let i = 0; i < N; i++) { const a = i, b = (i + 1) % N; sidx.push(a, a + N, b, b, a + N, b + N); }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3)); sg.setAttribute('normal', new THREE.Float32BufferAttribute(snor, 3)); sg.setAttribute('aZ', new THREE.Float32BufferAttribute(sz, 1)); sg.setIndex(sidx);
    this.shaftMat = new THREE.ShaderMaterial({ vertexShader: SHAFT_VS, fragmentShader: SHAFT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, uniforms: { uTime: U(0), uInt: U(0.5), uCol: U(new THREE.Vector3(1, 0.93, 0.75)) } as Record<string, THREE.IUniform> });
    const shaftMesh = new THREE.Mesh(sg, this.shaftMat); shaftMesh.frustumCulled = false; shaftMesh.name = 'exit-shaft';
    this.shaft.position.set(0, hh, 0.1); this.shaft.add(shaftMesh);
    if (caps.motes > 0) {
      const mp: number[] = [], ms: number[] = [];
      for (let i = 0; i < caps.motes; i++) { mp.push(hash(i, 81, sd) * 2 - 1, hash(i, 82, sd) * 2 - 1, hash(i, 83, sd)); ms.push(hash(i, 84, sd), 0.3 + hash(i, 85, sd) * 0.7, 0.025 + hash(i, 86, sd) * 0.03, 0); }
      const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.Float32BufferAttribute(mp, 3)); dg.setAttribute('aS', new THREE.Float32BufferAttribute(ms, 4));
      this.dustMat = new THREE.ShaderMaterial({ vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, uniforms: { uTime: U(0), uScale: U(900), uL: U(Ls), uHW: U(hw), uHH: U(hh), uInt: U(0.6), uCol: U(new THREE.Vector3(1, 0.93, 0.78)) } as Record<string, THREE.IUniform> });
      const dust = new THREE.Points(dg, this.dustMat); dust.frustumCulled = false; this.shaft.add(dust);
    }
    this.frame.add(this.shaft);
    // 4. Glare that blooms down the tunnel.
    const spr = (scale: number, op: number): THREE.Sprite => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(), color: 0xfff0d0, transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      s.scale.set(scale, scale, 1); return s;
    };
    const big = THREE.MathUtils.clamp(p.halfW * 5, 7, 18);
    this.glare = spr(big, 0.9); this.bloom = spr(big * 3.2, 0.3);
    this.glare.position.set(p.x + inX * 0.5, p.y + p.height * 0.45, p.z + inZ * 0.5); this.bloom.position.copy(this.glare.position);
    this.group.add(this.frame, this.glare, this.bloom);
    // 5. The floor: light patch, worn path with footprints, ring on the exit circle, ferns.
    const n0 = cave.nodes[0]!, patchLen = 12;
    this.patchMat = new THREE.ShaderMaterial({ vertexShader: PLAIN_VS, fragmentShader: PATCH_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, uniforms: { uInt: U(0.5), uReach: U(0.7), uCol: U(new THREE.Vector3(1, 0.93, 0.74)) } as Record<string, THREE.IUniform> });
    const patch = new THREE.Mesh(drapedStrip(cave, p.x, p.z, inX, inZ, Math.max(1.4, p.halfW * 1.15), 0, patchLen, 10, 16, 0.09), this.patchMat); patch.frustumCulled = false; patch.renderOrder = 2; this.group.add(patch);
    const pathLen = 16, pathMat = new THREE.ShaderMaterial({ vertexShader: PLAIN_VS, fragmentShader: PATH_FS, transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, uniforms: { uLen: U(pathLen), uHalf: U(1.1) } as Record<string, THREE.IUniform> });
    const path = new THREE.Mesh(drapedStrip(cave, p.x, p.z, inX, inZ, 1.1, 0, pathLen, 6, 24, 0.05), pathMat); path.frustumCulled = false; path.renderOrder = 1; this.group.add(path);
    this.ringMat = new THREE.ShaderMaterial({ vertexShader: PLAIN_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, uniforms: { uTime: U(0), uInt: U(0.6), uHalf: U(1.6), uCol: U(new THREE.Vector3(1, 0.9, 0.6)) } as Record<string, THREE.IUniform> });
    const ring = new THREE.Mesh(drapedStrip(cave, n0.x, n0.z, 0, 1, 1.6, -1.6, 1.6, 12, 12, 0.1), this.ringMat); ring.frustumCulled = false; ring.renderOrder = 3; this.group.add(ring);
    const ferns = new THREE.InstancedMesh(fernGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), caps.ferns);
    let nf = 0;
    for (let i = 0; i < caps.ferns * 6 && nf < caps.ferns; i++) {
      const lat = (hash(i, 91, sd) < 0.5 ? -1 : 1) * (1.5 + hash(i, 92, sd) * 2.6), al = 0.6 + hash(i, 93, sd) * 7;
      const x = p.x + inX * al + -inZ * lat, z = p.z + inZ * al + inX * lat;
      if (caveDepth(cave, x, z).d < 0.8) continue;
      sc.setScalar(0.5 + hash(i, 94, sd) * 0.7); e.set(0, hash(i, 95, sd) * TAU, 0); q.setFromEuler(e); ps.set(x, caveFloorY(cave, x, z) - 0.03, z);
      ferns.setMatrixAt(nf++, m4.compose(ps, q, sc));
    }
    ferns.count = nf; ferns.frustumCulled = false; this.group.add(ferns);
    this.update(0, null, { daylight: 1, sunY: 0.8, cloud: 0 }, 0, 1);
  }

  /** Per frame: sky colours, light shaft and patch (they follow the sun and weather), bloom (it fades up close), the outside torches' glow at night. */
  update(t: number, camera: THREE.PerspectiveCamera | null, sky: SkyInfo, outsideLit: number, dtScale = 1): void {
    if (this.disposed) return;
    const day = clamp01(sky.daylight), night = 1 - day, sc = skyColors(sky), p = this.plan;
    const u = this.disc.uniforms as Record<string, THREE.IUniform>;
    u.uTime!.value = t; u.uDay!.value = day; u.uWarm!.value = outsideLit * night;
    (u.uTop!.value as THREE.Vector3).set(...sc.top); (u.uHor!.value as THREE.Vector3).set(...sc.hor); (u.uSun!.value as THREE.Vector3).set(...sc.sun);
    u.uSunK!.value = clamp01(sky.sunY * 2.5) * day * (1 - sky.cloud * 0.6);
    (u.uSunUV!.value as THREE.Vector2).set(0.15, THREE.MathUtils.clamp(0.25 + sky.sunY * 0.7, 0.15, 0.95));
    const sunny = clamp01(sky.sunY * 3), shaftInt = (0.07 + 0.55 * day * (0.35 + 0.65 * sunny)) * (1 - 0.55 * sky.cloud) + night * 0.05;
    const warm = new THREE.Vector3(1, 0.93, 0.75).lerp(new THREE.Vector3(0.55, 0.66, 1.0), night);
    const sU = this.shaftMat.uniforms as Record<string, THREE.IUniform>; sU.uTime!.value = t; sU.uInt!.value = shaftInt; (sU.uCol!.value as THREE.Vector3).copy(warm);
    const el = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(sky.sunY, -1, 1)), 0.14, 1.1) * (day > 0.1 ? 1 : 0.4);
    this.shaft.rotation.x = el;
    if (this.dustMat) { const d = this.dustMat.uniforms as Record<string, THREE.IUniform>; d.uTime!.value = t; d.uScale!.value = pointScale(camera ?? undefined); d.uInt!.value = 0.25 + shaftInt * 1.1; (d.uCol!.value as THREE.Vector3).copy(warm); }
    const pU = this.patchMat.uniforms as Record<string, THREE.IUniform>; pU.uInt!.value = 0.12 + 0.7 * day * (0.4 + 0.6 * sunny) * (1 - 0.5 * sky.cloud) + 0.04 * night;
    pU.uReach!.value = THREE.MathUtils.clamp(p.height / Math.tan(el) / 12, 0.3, 1); (pU.uCol!.value as THREE.Vector3).copy(warm);
    const rU = this.ringMat.uniforms as Record<string, THREE.IUniform>; rU.uTime!.value = t; rU.uInt!.value = 0.35 + 0.45 * day;
    this.lipMat.color.setScalar(0.4 + 0.6 * day); this.lipMat.emissive.setRGB(sc.hor[0] * 0.14 * day, sc.hor[1] * 0.14 * day, sc.hor[2] * 0.14 * day);
    const dist = camera ? camera.position.distanceTo(this.glare.position) : 30, near = sm(2.5, 13, dist);
    const gOp = (0.2 + 0.7 * day) * (0.4 + 0.6 * near), tint = new THREE.Color(sc.hor[0], sc.hor[1], sc.hor[2]).lerp(new THREE.Color(1, 1, 1), 0.4);
    const gm = this.glare.material, bm = this.bloom.material; gm.opacity = gOp * (1 - 0.3 * Math.sin(t * 0.8) * 0.1); bm.opacity = (0.08 + 0.3 * day) * near; gm.color.copy(tint); bm.color.copy(tint);
    void dtScale;
  }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.group.traverse(n => {
      const m = n as THREE.Mesh; m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined; if (Array.isArray(mat)) mat.forEach(x => x.dispose()); else mat?.dispose();
      if ((n as THREE.InstancedMesh).isInstancedMesh) (n as THREE.InstancedMesh).dispose();
    });
    this.group.removeFromParent();
  }
}
