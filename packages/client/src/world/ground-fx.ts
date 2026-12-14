// Ground interaction effects for walkers: soft contact shadows under every figure, footprints and dust puffs in sand,
// ring ripples and spray where feet land in the shallows. ONE instanced draw call with a tiny procedural shader (no
// textures, so it is Node-safe), pooled with hard caps per quality tier. Footfall effects only spawn near the camera.
// The contact shadow cooperates with the sun's real shadow map: weaker where the map already darkens the ground
// (medium/high within its ~65 m reach), full strength where there is none (low tier, far figures).
import * as THREE from 'three';
import type { Quality } from '../state/store';

/** Pool sizes per quality tier: contact shadows, then transient effects (footprints, puffs, ripples, spray). */
export const GROUND_FX_CAPS: Record<Quality, { shadows: number; fx: number; footprints: boolean; spray: number; range: number }> = {
  low: { shadows: 16, fx: 48, footprints: false, spray: 0, range: 24 },
  medium: { shadows: 32, fx: 120, footprints: true, spray: 1, range: 34 },
  high: { shadows: 56, fx: 240, footprints: true, spray: 2, range: 44 },
};

/** What a foot landed on. */
export type FootSurface = 'shallow' | 'wet-sand' | 'sand' | 'dirt';
/** Surface from the ground height (m above the sea) under a foot. */
export function footSurface(y: number): FootSurface {
  if (y < -0.04) return 'shallow';
  if (y < 0.4) return 'wet-sand';
  if (y < 1.5) return 'sand';
  return 'dirt';
}

/** Contact shadow strength (0..1) by quality and camera distance (m): faint AO under the real shadow, full without one. */
export function contactStrength(q: Quality, dist: number): number {
  const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  if (q === 'low') return 0.5 * (1 - ss(30, 80, dist));
  return (0.22 + 0.25 * ss(48, 66, dist)) * (1 - ss(70, 120, dist));
}

/** Horizontal shadow direction (unit, away from the sun) and how long the shadow of a 2 m body is, from the direction TO the sun. */
export function shadowFromSun(sx: number, sy: number, sz: number, out: { dx: number; dz: number; len: number }): boolean {
  const h = Math.hypot(sx, sz);
  if (sy < 0.06 || !Number.isFinite(h)) return false;
  if (h < 1e-5) { out.dx = 0; out.dz = 1; out.len = 0; return true; }
  out.dx = -sx / h; out.dz = -sz / h;
  out.len = Math.min(1.6, (h / sy) * 0.5);   // tan(zenith) × half the body height, capped at low sun
  return true;
}

const KIND = { shadow: 0, print: 1, ring: 2, puff: 3, spray: 4 } as const;
const S = 18;   // floats per particle
// layout: 0 kind, 1 x, 2 y, 3 z, 4 nx, 5 ny, 6 nz, 7 yaw, 8 size, 9 age, 10 life, 11 strength, 12-14 vel, 15-17 colour
const VERT = /* glsl */`
  attribute vec4 aParams;   // kind, strength, fade/age (0..1), grow
  attribute vec3 aColor;
  varying vec2 vP; varying vec4 vParams; varying vec3 vColor;
  void main() {
    vP = (uv - 0.5) * 2.0; vParams = aParams; vColor = aColor;
    vec4 pos;
    if (aParams.x > 2.5) {
      vec3 c = vec3(instanceMatrix[3]);
      float sz = length(vec3(instanceMatrix[0]));
      vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      pos = vec4(c + (right * vP.x + up * vP.y) * sz * 0.5, 1.0);
    } else pos = instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * pos;
  }`;
const FRAG = /* glsl */`
  uniform float uLight;
  varying vec2 vP; varying vec4 vParams; varying vec3 vColor;
  void main() {
    float k = vParams.x, s = vParams.y, r = length(vP), a = 0.0;
    if (k < 0.5) a = pow(1.0 - smoothstep(0.0, 1.0, r), 1.3) * s;
    else if (k < 1.5) { vec2 q = vec2(vP.x * 1.0, vP.y + 0.15 * vP.x * vP.x); float e = length(q * vec2(1.0, 0.8)); a = (1.0 - smoothstep(0.62, 1.0, e)) * s * (0.75 + 0.25 * smoothstep(0.2, 0.7, e)); }
    else if (k < 2.5) a = smoothstep(0.55, 0.8, r) * (1.0 - smoothstep(0.86, 1.0, r)) * s;
    else a = pow(1.0 - min(r, 1.0), 2.0) * s;
    if (a < 0.004) discard;
    vec3 col = vColor * mix(0.3, 1.0, uLight);
    gl_FragColor = vec4(col, a);
  }`;

export interface SunInfo { dx: number; dy: number; dz: number; light: number }

/** Find the key directional light in a scene: direction TO it and 0..1 brightness. Null when there is none. */
export function sunOf(scene: THREE.Scene, out: SunInfo): boolean {
  for (const o of scene.children) {
    const l = o as THREE.DirectionalLight;
    if (!l.isDirectionalLight || !l.visible) continue;
    const t = l.target;
    const dx = l.position.x - t.position.x, dy = l.position.y - t.position.y, dz = l.position.z - t.position.z;
    const n = Math.hypot(dx, dy, dz);
    if (n < 1e-6) continue;
    out.dx = dx / n; out.dy = dy / n; out.dz = dz / n;
    out.light = Math.max(0, Math.min(1, l.intensity / 2.4));
    return true;
  }
  return false;
}

export class GroundFx {
  readonly mesh: THREE.InstancedMesh;
  private readonly geo: THREE.PlaneGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly aParams: THREE.InstancedBufferAttribute;
  private readonly aColor: THREE.InstancedBufferAttribute;
  private readonly cap: number;
  private readonly total: number;
  private readonly fxCap: number;
  private readonly pool: Float32Array;
  private readonly alive: Uint8Array;
  private head = 0;
  private liveCount = 0;
  /** Shadow requests this frame (flat: x y z nx ny nz size strength). */
  private readonly shadowReq: Float32Array;
  private shadowN = 0;
  private spawnedThisFrame = 0;
  private disposed = false;
  private readonly sun = { dx: 0.3, dy: 0.8, dz: 0.3, light: 1 };
  private readonly sdir = { dx: 0, dz: 1, len: 0.5 };
  private hasSun = true;
  private readonly _m = new THREE.Matrix4();
  private readonly _n = new THREE.Vector3();
  private readonly _f = new THREE.Vector3();
  private readonly _r = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene, readonly quality: Quality) {
    const c = GROUND_FX_CAPS[quality];
    this.cap = c.shadows; this.fxCap = c.fx; this.total = c.shadows + c.fx;
    this.pool = new Float32Array(this.fxCap * S);
    this.alive = new Uint8Array(this.fxCap);
    this.shadowReq = new Float32Array(this.cap * 8);
    this.geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.aParams = new THREE.InstancedBufferAttribute(new Float32Array(this.total * 4), 4);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(this.total * 3), 3);
    this.aParams.setUsage(THREE.DynamicDrawUsage); this.aColor.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aParams', this.aParams);
    this.geo.setAttribute('aColor', this.aColor);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: { uLight: { value: 1 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, this.total);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.castShadow = false; this.mesh.receiveShadow = false;
    this.mesh.userData.skipAutoShadow = true;
    this.mesh.userData.keepInCave = true;
    this.mesh.name = 'ground-fx';
    scene.add(this.mesh);
  }

  /** Live transient effects (never above the tier's cap). */
  get active(): number { return this.liveCount; }
  get capacity(): { shadows: number; fx: number } { return { shadows: this.cap, fx: this.fxCap }; }

  /** Ask for a contact shadow under a figure this frame (ground point + normal; `size` = body scale; `strength` 0..1). */
  shadow(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, strength: number): void {
    if (this.shadowN >= this.cap || strength < 0.01) return;
    const o = this.shadowN++ * 8, r = this.shadowReq;
    r[o] = x; r[o + 1] = y; r[o + 2] = z; r[o + 3] = nx; r[o + 4] = ny; r[o + 5] = nz; r[o + 6] = size; r[o + 7] = strength;
  }

  private spawn(kind: number, x: number, y: number, z: number, n: readonly [number, number, number], yaw: number, size: number, life: number, strength: number, vel: readonly [number, number, number], col: readonly [number, number, number]): void {
    if (this.spawnedThisFrame >= 10) return;
    this.spawnedThisFrame++;
    const i = this.head; this.head = (this.head + 1) % this.fxCap;
    const o = i * S, p = this.pool;
    p[o] = kind; p[o + 1] = x; p[o + 2] = y; p[o + 3] = z; p[o + 4] = n[0]; p[o + 5] = n[1]; p[o + 6] = n[2]; p[o + 7] = yaw;
    p[o + 8] = size; p[o + 9] = 0; p[o + 10] = life; p[o + 11] = strength; p[o + 12] = vel[0]; p[o + 13] = vel[1]; p[o + 14] = vel[2];
    p[o + 15] = col[0]; p[o + 16] = col[1]; p[o + 17] = col[2];
    if (!this.alive[i]) { this.alive[i] = 1; this.liveCount++; }
  }

  /**
   * A foot landed at (x, y, z) heading `yaw`, on a surface from `footSurface`. `side` = +1 left foot, -1 right.
   * `distToCam` gates the effect (only near figures leave marks); `speed` scales the puff.
   */
  footfall(x: number, y: number, z: number, yaw: number, side: 1 | -1, surface: FootSurface, speed: number, distToCam: number, n: readonly [number, number, number] = [0, 1, 0]): void {
    const c = GROUND_FX_CAPS[this.quality];
    if (distToCam > c.range || this.disposed) return;
    const run = Math.min(1, speed / 6);
    if (surface === 'shallow') {
      this.spawn(KIND.ring, x, 0.03, z, [0, 1, 0], 0, 0.9 + 0.4 * run, 0.9, 0.5, [0, 0, 0], [0.92, 0.97, 1]);
      for (let i = 0; i < c.spray; i++) {
        const a = yaw + (Math.random() - 0.5) * 2.4;
        this.spawn(KIND.spray, x, 0.05, z, [0, 1, 0], 0, 0.1 + 0.05 * Math.random(), 0.45, 0.55, [Math.sin(a) * (0.5 + run), 1.3 + run * 1.3, Math.cos(a) * (0.5 + run)], [0.95, 0.98, 1]);
      }
      return;
    }
    if (surface === 'dirt' && speed < 3.5) return;
    const sand: readonly [number, number, number] = surface === 'wet-sand' ? [0.45, 0.4, 0.33] : surface === 'sand' ? [0.78, 0.7, 0.52] : [0.5, 0.44, 0.36];
    if (c.footprints && surface !== 'dirt') {
      this.spawn(KIND.print, x, y, z, n, yaw + side * 0.08, 0.34, this.quality === 'high' ? 22 : 14, surface === 'wet-sand' ? 0.42 : 0.3, [0, 0, 0], surface === 'wet-sand' ? [0.2, 0.17, 0.12] : [0.42, 0.36, 0.26]);
    }
    if (surface !== 'wet-sand' || speed > 3) {
      const k = this.quality === 'low' ? 1 : 1 + Math.round(run);
      for (let i = 0; i < k; i++) {
        this.spawn(KIND.puff, x + (Math.random() - 0.5) * 0.15, y + 0.04, z + (Math.random() - 0.5) * 0.15, [0, 1, 0], 0, 0.3 + 0.2 * run, 0.55, 0.32 + 0.1 * run, [(Math.random() - 0.5) * 0.4 - Math.sin(yaw) * 0.4 * run, 0.35 + 0.25 * run, (Math.random() - 0.5) * 0.4 - Math.cos(yaw) * 0.4 * run], sand);
      }
    }
  }

  /** Advance, age and upload. `camera` is unused for placement (puffs billboard in the shader) but kept for distance rules. */
  update(dt: number, sunScene: THREE.Scene = this.scene): void {
    if (this.disposed) return;
    this.spawnedThisFrame = 0;
    this.hasSun = sunOf(sunScene, this.sun) && shadowFromSun(this.sun.dx, this.sun.dy, this.sun.dz, this.sdir);
    this.mat.uniforms.uLight.value = this.sun.light;
    const m = this._m, n = this._n, f = this._f, r = this._r;
    const am = this.mesh.instanceMatrix.array as Float32Array;
    let count = 0;
    // Contact shadows first: a soft blob under the feet, stretched away from the sun, scaled by its elevation.
    const lightK = Math.min(1, this.sun.light * 1.6);
    for (let i = 0; i < this.shadowN && this.hasSun; i++) {
      const o = i * 8, q = this.shadowReq;
      const size = q[o + 6], len = this.sdir.len * size;
      const str = q[o + 7] * lightK * (0.55 + 0.45 * Math.min(1, this.sun.dy * 1.6));
      if (str < 0.01) continue;
      n.set(q[o + 3], q[o + 4], q[o + 5]);
      const yaw = Math.atan2(this.sdir.dx, this.sdir.dz);
      const wid = 0.62 * size, ln = (0.62 + 0.9 * len) * size;
      const off = 0.25 * len;
      this.compose(m, f, r, n, yaw, wid, ln, q[o] + this.sdir.dx * off, q[o + 1] + 0.035, q[o + 2] + this.sdir.dz * off, am, count);
      this.setAttr(count, KIND.shadow, str, 0, 0, 0, 0, 0);
      count++;
    }
    this.shadowN = 0;
    // Transient effects.
    const p = this.pool;
    for (let i = 0; i < this.fxCap && count < this.total; i++) {
      if (!this.alive[i]) continue;
      const o = i * S;
      p[o + 9] += dt;
      const age = p[o + 9] / p[o + 10];
      if (age >= 1) { this.alive[i] = 0; this.liveCount--; continue; }
      const kind = p[o];
      p[o + 1] += p[o + 12] * dt; p[o + 3] += p[o + 14] * dt;
      if (kind === KIND.spray) { p[o + 13] -= 9 * dt; p[o + 2] += p[o + 13] * dt; if (p[o + 2] < 0.02) p[o + 2] = 0.02; }
      else if (kind === KIND.puff) { p[o + 2] += p[o + 13] * dt; p[o + 12] *= 0.96; p[o + 14] *= 0.96; }
      let size = p[o + 8], str = p[o + 11];
      if (kind === KIND.ring) { size *= 0.25 + 0.75 * Math.sqrt(age); str *= (1 - age); }
      else if (kind === KIND.puff) { size *= 0.6 + 1.1 * age; str *= (1 - age) * (1 - age); }
      else if (kind === KIND.spray) str *= 1 - age * age;
      else str *= 1 - age * age * age;   // prints linger, then fade
      n.set(p[o + 4], p[o + 5], p[o + 6]);
      this.compose(m, f, r, n, p[o + 7], size * (kind === KIND.print ? 0.55 : 1), size, p[o + 1], p[o + 2] + (kind === KIND.print ? 0.03 : 0.02), p[o + 3], am, count);
      this.setAttr(count, kind, str, 0, p[o + 15], p[o + 16], p[o + 17], 0);
      count++;
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aParams.needsUpdate = true; this.aColor.needsUpdate = true;
  }

  private setAttr(i: number, kind: number, strength: number, fade: number, r: number, g: number, b: number, _grow: number): void {
    const a = this.aParams.array as Float32Array, c = this.aColor.array as Float32Array;
    a[i * 4] = kind; a[i * 4 + 1] = strength; a[i * 4 + 2] = fade; a[i * 4 + 3] = 0;
    c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b;
  }

  /** Matrix with basis (right, normal, forward) scaled (sx, 1, sz) at (x, y, z); `forward` follows the heading `yaw`. */
  private compose(m: THREE.Matrix4, f: THREE.Vector3, r: THREE.Vector3, n: THREE.Vector3, yaw: number, sx: number, sz: number, x: number, y: number, z: number, out: Float32Array, i: number): void {
    n.normalize();
    f.set(Math.sin(yaw), 0, Math.cos(yaw));
    f.addScaledVector(n, -f.dot(n));
    if (f.lengthSq() < 1e-6) f.set(0, 0, 1);
    f.normalize();
    r.crossVectors(n, f);
    m.makeBasis(r.multiplyScalar(sx), n, f.multiplyScalar(sz));
    m.setPosition(x + n.x * 0.0, y, z);
    m.toArray(out, i * 16);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
    this.alive.fill(0); this.liveCount = 0; this.shadowN = 0;
  }
}
