// Cheap pooled particle system: one THREE.Points per blend mode, struct-of-arrays on the CPU,
// dead particles swap-removed so the live range stays contiguous (single draw call each).
import * as THREE from 'three';

const vert = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.1), 1.0, 256.0);
  gl_Position = projectionMatrix * mv;
}
`;
const frag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  float a = smoothstep(0.5, 0.15, d) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface ParticleOpts {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  life: number;
  size: number; sizeEnd?: number;
  color: THREE.Color;
  alpha?: number;
  gravity?: number;
  drag?: number;
  /** Clamp to stay at/above this y (floating debris). */
  floor?: number;
}

export class ParticleSystem {
  readonly points: THREE.Points;
  private cap: number;
  private budget: number;
  private n = 0;
  private pos: Float32Array; private col: Float32Array; private size: Float32Array; private alpha: Float32Array;
  private vel: Float32Array; private life: Float32Array; private maxLife: Float32Array;
  private s0: Float32Array; private s1: Float32Array; private a0: Float32Array;
  private grav: Float32Array; private drag: Float32Array; private floor: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene, capacity: number, additive: boolean) {
    this.cap = capacity;
    this.budget = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.s0 = new Float32Array(capacity);
    this.s1 = new Float32Array(capacity);
    this.a0 = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.floor = new Float32Array(capacity);
    this.geo = new THREE.BufferGeometry();
    const mk = (arr: Float32Array, n: number) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', mk(this.pos, 3));
    this.geo.setAttribute('aColor', mk(this.col, 3));
    this.geo.setAttribute('aSize', mk(this.size, 1));
    this.geo.setAttribute('aAlpha', mk(this.alpha, 1));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag,
      uniforms: { uScale: { value: 500 } },
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 7 : 6;
    scene.add(this.points);
  }

  /** Pixel scale so `size` is in world meters: viewportHeight / (2 tan(fov/2)). */
  setScale(s: number): void { this.mat.uniforms.uScale.value = s; }

  get count(): number { return this.n; }

  /** Soft cap on live particles (quality level); never above the allocated capacity. */
  setBudget(n: number): void { this.budget = Math.max(16, Math.min(this.cap, Math.floor(n))); }

  spawn(o: ParticleOpts): void {
    if (this.n >= this.budget) return;
    const i = this.n++;
    const i3 = i * 3;
    this.pos[i3] = o.x; this.pos[i3 + 1] = o.y; this.pos[i3 + 2] = o.z;
    this.vel[i3] = o.vx ?? 0; this.vel[i3 + 1] = o.vy ?? 0; this.vel[i3 + 2] = o.vz ?? 0;
    this.col[i3] = o.color.r; this.col[i3 + 1] = o.color.g; this.col[i3 + 2] = o.color.b;
    this.life[i] = 0; this.maxLife[i] = o.life;
    this.s0[i] = o.size; this.s1[i] = o.sizeEnd ?? o.size;
    this.a0[i] = o.alpha ?? 1;
    this.grav[i] = o.gravity ?? 0;
    this.drag[i] = o.drag ?? 0;
    this.floor[i] = o.floor ?? -1e9;
    this.size[i] = o.size; this.alpha[i] = this.a0[i];
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.n) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) { this.kill(i); continue; }
      const i3 = i * 3;
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= dr; this.vel[i3 + 2] *= dr;
      this.vel[i3 + 1] = this.vel[i3 + 1] * dr - this.grav[i] * dt;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.pos[i3 + 1] < this.floor[i]) { this.pos[i3 + 1] = this.floor[i]; this.vel[i3 + 1] = 0; }
      const k = this.life[i] / this.maxLife[i];
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * k;
      // Quick fade-in, smooth fade-out.
      this.alpha[i] = this.a0[i] * Math.min(1, k * 8) * (1 - k * k);
      i++;
    }
    this.geo.setDrawRange(0, this.n);
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) {
      const attr = this.geo.getAttribute(name) as THREE.BufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, this.n * attr.itemSize);
      attr.needsUpdate = true;
    }
  }

  clear(): void { this.n = 0; this.geo.setDrawRange(0, 0); }

  private kill(i: number): void {
    const last = --this.n;
    if (i === last) return;
    const i3 = i * 3, l3 = last * 3;
    for (let c = 0; c < 3; c++) {
      this.pos[i3 + c] = this.pos[l3 + c]; this.vel[i3 + c] = this.vel[l3 + c]; this.col[i3 + c] = this.col[l3 + c];
    }
    this.life[i] = this.life[last]; this.maxLife[i] = this.maxLife[last];
    this.s0[i] = this.s0[last]; this.s1[i] = this.s1[last]; this.a0[i] = this.a0[last];
    this.grav[i] = this.grav[last]; this.drag[i] = this.drag[last]; this.floor[i] = this.floor[last];
    this.size[i] = this.size[last]; this.alpha[i] = this.alpha[last];
  }
}
