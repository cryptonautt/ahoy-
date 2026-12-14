// Burning torches for the caves (inside, along the walls, and at the entrances on the island).
//
//  * `planInteriorTorches(cave, quality)`  pure, deterministic (seeded by cave.seed): torch sites planted on the rock where the floor
//                                          slopes up into the wall, every ~12-18 m along tunnels (alternating walls), round the halls,
//                                          in a pair either side of the exit opening and at the arena gate. Never in the route.
//  * `planEntranceTorches(cave)`           two posts flanking the mouth (clear of the face's rocks) and one on the recess wall.
//  * `torchLit(inside, daylight)`          0..1: inside torches always burn; outside ones ignite at dusk and go out at dawn.
//  * `TorchSet`                            one instanced torch kit (shaft, cloth wrap, charred head, iron bracket), shader flames
//                                          (core + outer, noise flicker), glow, wall / floor light pools, soot, rising embers and smoke.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { caveDepth, caveFloorY, entrancePostSpots, hash, mouthHalfWidthAt, type CaveDef } from '@ahoy/shared';
import { arenaAnchors } from './cave-arena';
import { planExit } from './cave-exit';
import { GLSL_NOISE, instancedQuad, planeMatrix, pointScale, sm, TAU, wallMount } from './cave-fx';
import type { Quality } from '../state/store';

export type TorchKind = 'exit' | 'gate' | 'tunnel' | 'hall' | 'entrance' | 'recess';
export interface TorchSite {
  /** Where the shaft meets the rock / post top. */
  x: number; y: number; z: number;
  /** Unit horizontal direction the torch faces (away from the wall, into the open). */
  nx: number; nz: number;
  mount: 'wall' | 'post'; inside: boolean; kind: TorchKind;
  /** Post sites: the ground the post stands on. */
  baseY?: number;
}

export interface TorchCaps { inside: number; embers: number; smoke: number; lights: number }
/** What each quality tier may spend: torches per interior, embers per torch, smoke puffs per torch, pooled real lights fed by torches. */
export const TORCH_CAPS: Record<Quality, TorchCaps> = {
  low: { inside: 10, embers: 0, smoke: 0, lights: 2 },
  medium: { inside: 24, embers: 3, smoke: 1, lights: 3 },
  high: { inside: 40, embers: 6, smoke: 1, lights: 4 },
};
/** Daylight below which outside torches burn, and the ramp width. */
export const TORCH_ON = 0.5, TORCH_OFF = 0.34;
/** How strongly a torch burns: inside ones always, outside ones from dusk (smooth ramp) until dawn. */
export function torchLit(inside: boolean, daylight: number): number {
  return inside ? 1 : 1 - sm(TORCH_OFF, TORCH_ON, daylight);
}

const MIN_GAP = 5;

/** Torch sites inside a cave (see the file header). Sorted: exit pair, gate pair, the torches along the way on, then side passages and halls. */
export function planInteriorTorches(c: CaveDef, quality: Quality): TorchSite[] {
  const cap = TORCH_CAPS[quality].inside, sd = c.seed + 1301, out: TorchSite[] = [], extra: TorchSite[] = [];
  const arena = c.arena ?? null;
  const inArena = (x: number, z: number): boolean => !!arena && Math.hypot(x - arena.x, z - arena.z) < arena.r * 0.9;
  const add = (list: TorchSite[], m: ReturnType<typeof wallMount>, kind: TorchKind, force = false): boolean => {
    if (!m || inArena(m.x, m.z)) return false;
    if (!force && [...out, ...extra].some(o => Math.hypot(o.x - m.x, o.z - m.z) < MIN_GAP)) return false;
    list.push({ x: m.x, y: m.y + 0.1, z: m.z, nx: m.nx, nz: m.nz, mount: 'wall', inside: true, kind });
    return true;
  };
  const open = (x: number, z: number, d = 0.6): boolean => caveDepth(c, x, z).d > d;
  // 1. A pair either side of the exit opening.
  const ex = planExit(c), ix = -ex.out.x, iz = -ex.out.z, px = -iz, pz = ix;
  const ex0 = ex.x + ix * 1.6, ez0 = ex.z + iz * 1.6;
  if (open(ex0, ez0)) for (const sg of [1, -1]) add(out, wallMount(c, ex0, ez0, px * sg, pz * sg, 0.9, 8), 'exit', true);
  // 2. A pair at the arena gate (the arena itself has its braziers).
  const an = arenaAnchors(c);
  if (an && arena) {
    const gl = Math.hypot(arena.x - an.gate.x, arena.z - an.gate.z) || 1, gx = (arena.x - an.gate.x) / gl, gz = (arena.z - an.gate.z) / gl;
    for (const back of [2.5, 4.5, 7]) {
      const sx = an.gate.x - gx * back, sz = an.gate.z - gz * back;
      if (!open(sx, sz, 1.0)) continue;
      let n = 0; for (const sg of [1, -1]) if (add(out, wallMount(c, sx, sz, -gz * sg, gx * sg, 0.9, 12), 'gate', true)) n++;
      if (n) break;
    }
  }
  // 3. Along the way on (the main route, in order): a torch every 12-16 m, alternating sides, so the lit torches lead you through the cave.
  let side = 1;
  const mainEdges = c.main.slice(0, -1).map((a, i) => [a, c.main[i + 1]!] as [number, number]);
  const alongEdge = (a: number, b: number, ei: number, list: TorchSite[], kind: TorchKind, first: number, gap: number): void => {
    const A = c.nodes[a]!, B = c.nodes[b]!, L = Math.hypot(B.x - A.x, B.z - A.z), tx = (B.x - A.x) / (L || 1), tz = (B.z - A.z) / (L || 1);
    let s = first + hash(ei, 1, sd) * 4, i = 0;
    while (s < L - 2) {
      const x = A.x + tx * s, z = A.z + tz * s;
      if (open(x, z, 0.6) && !inArena(x, z)) {
        for (const sg of [side, -side]) if (add(list, wallMount(c, x, z, -tz * sg, tx * sg, 0.9, 16), kind)) { side = -sg; break; }
      }
      s += gap + hash(ei, 2 + i++, sd) * 4;
    }
  };
  mainEdges.forEach(([a, b], k) => alongEdge(a, b, 100 + k, out, 'tunnel', 3, 11));
  // 3b. The side passages: sparser, further apart (they are not the way on).
  c.edges.forEach(([a, b], ei) => {
    if (mainEdges.some(([p, q]) => (p === a && q === b) || (p === b && q === a))) return;
    alongEdge(a, b, ei, extra, 'tunnel', 6, 16);
  });
  // 4. Round the halls: a ring of torches on the walls of the big chambers.
  c.nodes.forEach((n, ni) => {
    if (ni === 0 || n.r < 5 || (arena && Math.hypot(n.x - arena.x, n.z - arena.z) < 1)) return;
    const k = Math.min(6, Math.floor(n.r / 2.6)), a0 = hash(ni, 5, sd) * TAU;
    for (let i = 0; i < k; i++) {
      const a = a0 + (i / k) * TAU;
      if (open(n.x, n.z, 0.5)) add(extra, wallMount(c, n.x, n.z, Math.cos(a), Math.sin(a), 0.9, n.r + 3), 'hall');
    }
  });
  const room = Math.max(0, cap - out.length);
  if (extra.length > room) {
    const keep = new Set<number>(); const stride = extra.length / Math.max(1, room);
    for (let i = 0; i < room; i++) keep.add(Math.floor(i * stride));
    return [...out, ...extra.filter((_, i) => keep.has(i))].slice(0, cap);
  }
  return [...out, ...extra].slice(0, cap);
}

/** The torches of the outside entrance: two on posts flanking the mouth (clear of the rocks of the face), one on the recess wall. */
export function planEntranceTorches(c: CaveDef): TorchSite[] {
  const m = c.mouth, cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), out: TorchSite[] = [];
  const at = (u: number, w: number): [number, number] => [c.x + u * cy + w * sy, c.z - u * sy + w * cy];
  // The two posts stand where the shared plan put them (clear of the face's rocks): they are solid for walkers too.
  for (const p of entrancePostSpots(c)) out.push({ x: p.x, y: p.groundY + 1.65, z: p.z, nx: sy, nz: cy, mount: 'post', inside: false, kind: 'entrance', baseY: p.groundY - 0.05 });
  const side = hash(1, 9, c.seed) > 0.5 ? 1 : -1, w = -3.2, u = side * Math.max(0.8, mouthHalfWidthAt(m, 1.8) - 0.75), [x, z] = at(u, w);
  out.push({ x, y: c.padY + 1.1, z, nx: -side * cy, nz: side * sy, mount: 'wall', inside: false, kind: 'recess' });
  return out;
}

// ───────── The kit ─────────

function paint(g: THREE.BufferGeometry, hex: number, jitter = 0): THREE.BufferGeometry {
  const n = g.getAttribute('position').count, col = new Float32Array(n * 3), c = new THREE.Color(hex);
  for (let i = 0; i < n; i++) { const k = 1 + (jitter ? Math.sin(i * 12.9898) * jitter : 0); col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** One torch, base at the origin, standing along +Y, its wall side toward -Z: wooden shaft, rope-bound cloth wrap, charred head, iron bracket. */
export function torchKitGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.032, 0.042, 0.86, 6).translate(0, 0.43, 0), 0x5b4128, 0.12));
  parts.push(paint(new THREE.CylinderGeometry(0.075, 0.058, 0.26, 7).translate(0, 0.74, 0), 0x9a8460, 0.18));
  for (const y of [0.66, 0.74, 0.82]) parts.push(paint(new THREE.TorusGeometry(0.068, 0.012, 4, 8).rotateX(Math.PI / 2).translate(0, y, 0), 0x3a2c1c));
  parts.push(paint(new THREE.SphereGeometry(0.085, 7, 5).scale(1, 0.8, 1).translate(0, 0.9, 0), 0x1c1712, 0.2));
  parts.push(paint(new THREE.BoxGeometry(0.13, 0.2, 0.03).translate(0, 0.32, -0.06), 0x2b2a2c));
  parts.push(paint(new THREE.TorusGeometry(0.05, 0.012, 4, 8).rotateX(Math.PI / 2).translate(0, 0.5, 0), 0x2b2a2c));
  parts.push(paint(new THREE.BoxGeometry(0.03, 0.03, 0.09).translate(0, 0.5, -0.03), 0x2b2a2c));
  const g = mergeGeometries(parts)!; parts.forEach(p => p.dispose());
  return g;
}

const FLAME_VS = /* glsl */ `
attribute vec3 iPos; attribute vec2 iPS; uniform float uLit; uniform float uWide; varying vec2 vUv; varying float vSeed;
void main(){
  vUv = uv; vSeed = iPS.x;
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  float s = iPS.y * (0.4 + 0.6 * uLit);
  vec2 q = position.xy; if (uWide < 0.5) { q = vec2(q.x * 0.55, q.y + 0.5); }
  mv.xy += q * s;
  gl_Position = projectionMatrix * mv;
}`;
const FLAME_FS = /* glsl */ `
uniform float uTime, uLit; varying vec2 vUv; varying float vSeed;
${GLSL_NOISE}
void main(){
  vec2 p = vec2(vUv.x - 0.5, vUv.y); float t = uTime + vSeed * 10.0;
  float wob = (vnoise(vec2(p.y * 3.0 - t * 3.4, vSeed * 7.0)) - 0.5) * 0.4 * p.y;
  float x = (p.x + wob) / mix(0.3, 0.04, pow(p.y, 0.85));
  float body = 1.0 - smoothstep(0.0, 1.0, abs(x));
  float flick = 0.85 + 0.12 * sin(t * 17.0) + 0.1 * vnoise(vec2(t * 6.0, 3.0));
  float top = 1.0 - smoothstep(0.5, 1.0, p.y + (vnoise(vec2(p.x * 5.0, t * 5.0)) - 0.5) * 0.3);
  float shape = body * top * smoothstep(0.0, 0.07, p.y);
  float core = pow(shape, 2.6) * smoothstep(0.7, 0.0, p.y);
  vec3 col = vec3(1.0, 0.4, 0.07) * shape + vec3(1.0, 0.7, 0.2) * pow(shape, 2.0) + vec3(1.0, 0.95, 0.75) * core * 0.9;
  float a = shape * uLit * flick;
  gl_FragColor = vec4(col * 1.15, a);
}`;
const GLOW_FS = /* glsl */ `
uniform float uTime, uLit; varying vec2 vUv; varying float vSeed;
void main(){ float r = length(vUv - 0.5) * 2.0, t = uTime * 9.0 + vSeed * 40.0;
  float a = pow(clamp(1.0 - r, 0.0, 1.0), 2.2) * uLit * 0.55 * (0.88 + 0.08 * sin(t) + 0.06 * sin(t * 2.7));
  gl_FragColor = vec4(1.0, 0.58, 0.22, a); }`;
const DECAL_VS = /* glsl */ `
varying vec2 vUv; varying float vP;
void main(){ vUv = uv; vP = instanceMatrix[3].x * 12.9898 + instanceMatrix[3].z * 78.233; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`;
const POOL_FS = /* glsl */ `
uniform float uTime, uLit; varying vec2 vUv; varying float vP;
void main(){ float r = length(vUv - 0.5) * 2.0, t = uTime * 8.0 + vP;
  float a = pow(clamp(1.0 - r, 0.0, 1.0), 1.8) * uLit * 0.5 * (0.86 + 0.09 * sin(t) + 0.05 * sin(t * 2.3));
  gl_FragColor = vec4(1.0, 0.6, 0.24, a); }`;
const SOOT_FS = /* glsl */ `
varying vec2 vUv; varying float vP;
void main(){ vec2 d = (vUv - 0.5) * 2.0; float r = length(d * vec2(1.0, 0.8)) + sin(vUv.x * 9.0 + vP) * 0.06;
  gl_FragColor = vec4(0.03, 0.025, 0.02, smoothstep(1.0, 0.15, r) * 0.55); }`;
const SPARK_VS = /* glsl */ `
attribute vec4 aS; uniform float uTime, uScale, uLit, uSmoke; varying float vA;
void main(){
  float life = fract(uTime * aS.y + aS.x);
  float rise = uSmoke > 0.5 ? (0.3 + life * 1.4) : life * (0.9 + aS.y);
  vec3 p = position + vec3(aS.z * life * 0.5 + sin(life * 9.0 + aS.x * 20.0) * 0.05 * life, rise, aS.w * life * 0.5);
  vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
  float sz = uSmoke > 0.5 ? (0.12 + life * 0.35) : 0.04;
  gl_PointSize = max(uSmoke > 0.5 ? 2.0 : 1.5, sz * uScale / max(0.1, -mv.z));
  vA = (uSmoke > 0.5 ? 0.16 * (1.0 - life) * smoothstep(0.0, 0.2, life) : (1.0 - life) * smoothstep(0.0, 0.08, life)) * uLit;
}`;
const SPARK_FS = /* glsl */ `
uniform float uSmoke; varying float vA;
void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, r) * vA;
  gl_FragColor = uSmoke > 0.5 ? vec4(0.22, 0.2, 0.19, a) : vec4(1.0, 0.62, 0.2, a); }`;

/** A set of torches drawn together (one cave interior, or every entrance). All share one burn level (`lit`). */
export class TorchSet {
  readonly group = new THREE.Group();
  /** World positions of the flames (feed the pooled lantern lights). */
  readonly flames: THREE.Vector3[] = [];
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private shared = { uTime: { value: 0 }, uLit: { value: 1 }, uScale: { value: 900 } };
  private flameParts: THREE.Object3D[] = [];
  private disposed = false;

  constructor(readonly sites: TorchSite[], quality: Quality, readonly floorAt: (x: number, z: number) => number, name = 'torches') {
    this.group.name = name;
    const n = sites.length;
    if (!n) return;
    const caps = TORCH_CAPS[quality], q = new THREE.Quaternion(), tilt = new THREE.Quaternion(), yaw = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
    const kit = new THREE.InstancedMesh(torchKitGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    const postSites = sites.filter(s => s.mount === 'post'), posts = postSites.length ? new THREE.InstancedMesh(paint(new THREE.CylinderGeometry(0.055, 0.075, 1, 6).translate(0, 0.5, 0), 0x4a3724, 0.15), new THREE.MeshLambertMaterial({ vertexColors: true }), postSites.length) : null;
    const iPos: number[] = [], iPS: number[] = [], wallM: THREE.Matrix4[] = [], floorM: THREE.Matrix4[] = [], sootM: THREE.Matrix4[] = [];
    const m4 = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3(), v = new THREE.Vector3();
    let pi = 0;
    sites.forEach((s, i) => {
      yaw.setFromAxisAngle(up, Math.atan2(s.nx, s.nz)); tilt.setFromAxisAngle(X, s.mount === 'wall' ? 0.32 : 0.05); q.copy(yaw).multiply(tilt);
      pos.set(s.x, s.y, s.z); kit.setMatrixAt(i, m4.compose(pos, q, one));
      if (posts) { const h = Math.max(0.3, s.y - (s.baseY ?? s.y - 1.6)); if (s.mount === 'post') posts.setMatrixAt(pi++, m4.compose(v.set(s.x, s.baseY ?? s.y - 1.6, s.z), yaw, new THREE.Vector3(1, h, 1))); }
      const f = new THREE.Vector3(0, 0.98, 0.04).applyQuaternion(q).add(pos);
      this.flames.push(f); iPos.push(f.x, f.y, f.z); iPS.push(hash(i, 3, 77), 0.9 + hash(i, 4, 77) * 0.25);
      const N = new THREE.Vector3(s.nx * 0.55, 0.85, s.nz * 0.55);
      if (s.mount === 'wall') {
        wallM.push(planeMatrix(pos.clone().addScaledVector(N, 0.14), N, new THREE.Vector3(0, 1, 0), 3.8, 3.8));
        const T = new THREE.Vector3(-s.nx * 0.85, 0.55, -s.nz * 0.85).normalize();
        sootM.push(planeMatrix(pos.clone().addScaledVector(T, 0.85).addScaledVector(N, 0.05), N, T, 0.9, 1.8));
      }
      const fx = s.x + s.nx * (s.mount === 'wall' ? 1.1 : 0), fz = s.z + s.nz * (s.mount === 'wall' ? 1.1 : 0);
      floorM.push(planeMatrix(new THREE.Vector3(fx, floorAt(fx, fz) + 0.07, fz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(s.nx, 0, s.nz), 5.2, 5.2));
    });
    kit.frustumCulled = false; kit.userData.skipAutoShadow = true; this.group.add(kit);
    if (posts) { posts.frustumCulled = false; posts.userData.skipAutoShadow = true; this.group.add(posts); this.geos.push(posts.geometry); this.mats.push(posts.material as THREE.Material); }
    this.geos.push(kit.geometry); this.mats.push(kit.material as THREE.Material);
    const U = this.shared;
    const decal = (list: THREE.Matrix4[], fs: string, additive: boolean, order: number): void => {
      if (!list.length) return;
      const mat = new THREE.ShaderMaterial({ vertexShader: DECAL_VS, fragmentShader: fs, transparent: true, depthWrite: false, fog: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide, uniforms: { uTime: U.uTime, uLit: additive ? U.uLit : { value: 1 } } });
      const g = new THREE.PlaneGeometry(1, 1), mesh = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m)); mesh.frustumCulled = false; mesh.renderOrder = order; mesh.userData.skipAutoShadow = true;
      this.group.add(mesh); if (additive) this.flameParts.push(mesh); this.geos.push(g); this.mats.push(mat);
    };
    decal(sootM, SOOT_FS, false, 1);
    decal(wallM, POOL_FS, true, 2); decal(floorM, POOL_FS, true, 2);
    // Flames and glow: camera-facing quads, one instance per torch.
    const qg = instancedQuad(n, { iPos: [3, iPos], iPS: [2, iPS] }), glowG = instancedQuad(n, { iPos: [3, iPos.map((x, i) => (i % 3 === 1 ? x + 0.06 : x))], iPS: [2, iPS.map((x, i) => (i % 2 === 1 ? 2.8 * x : x))] });
    const bill = (g: THREE.InstancedBufferGeometry, fs: string, wide: number, order: number): void => {
      const mat = new THREE.ShaderMaterial({ vertexShader: FLAME_VS, fragmentShader: fs, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, uniforms: { uTime: U.uTime, uLit: U.uLit, uWide: { value: wide } } });
      const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = order; mesh.userData.skipAutoShadow = true;
      this.flameParts.push(mesh); this.group.add(mesh); this.geos.push(g); this.mats.push(mat);
    };
    bill(glowG, GLOW_FS, 1, 3); bill(qg, FLAME_FS, 0, 4);
    // Embers rising, smoke drifting off the top.
    const points = (per: number, smoke: boolean): void => {
      if (per <= 0) return;
      const P: number[] = [], S: number[] = [];
      this.flames.forEach((f, i) => { for (let k = 0; k < per; k++) { P.push(f.x, f.y + 0.05, f.z); S.push(hash(i, 100 + k, 77), 0.25 + hash(i, 120 + k, 77) * 0.5, (hash(i, 140 + k, 77) - 0.5) * 0.8, (hash(i, 160 + k, 77) - 0.5) * 0.8); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aS', new THREE.Float32BufferAttribute(S, 4));
      const mat = new THREE.ShaderMaterial({ vertexShader: SPARK_VS, fragmentShader: SPARK_FS, transparent: true, depthWrite: false, blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending, fog: false, uniforms: { uTime: U.uTime, uScale: U.uScale, uLit: U.uLit, uSmoke: { value: smoke ? 1 : 0 } } });
      const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.userData.skipAutoShadow = true; this.flameParts.push(pts); this.group.add(pts); this.geos.push(g); this.mats.push(mat);
    };
    points(caps.embers, false); points(caps.smoke, true);
  }

  /** Per frame: `lit` 0..1 (see torchLit). Below ~2 % the flames, glow, embers and pools are not drawn at all. */
  update(t: number, camera: THREE.PerspectiveCamera | null, lit: number): void {
    if (this.disposed) return;
    this.shared.uTime.value = t; this.shared.uLit.value = lit; this.shared.uScale.value = pointScale(camera ?? undefined);
    this.flameParts.forEach(o => { o.visible = lit > 0.02; });
  }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.group.traverse(o => { if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); });
    this.geos.forEach(g => g.dispose()); this.mats.forEach(m => m.dispose());
    this.group.removeFromParent();
  }
}

/** The floor height function of a cave interior (for TorchSet's light pools). */
export function interiorFloor(c: CaveDef): (x: number, z: number) => number { return (x, z) => caveFloorY(c, x, z); }
