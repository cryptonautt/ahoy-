// Seagull flocks: one InstancedMesh of tiny low-poly gulls (flapping/gliding in the vertex shader from a per-instance
// wing angle) circling the harbor islands and trailing the camera focus (your ship). Purely decorative: they roost at
// night and shelter in heavy rain. CPU work is one matrix per visible bird.
import * as THREE from 'three';
import type { AtmoFrame } from './atmosphere-look';

function gullGeometry(): THREE.BufferGeometry {
  // Local frame: +Z forward, +X right wing. flap weight: 0 body, 0.55 elbow, 1 tip.
  const v: number[] = [], c: number[] = [], w: number[] = [];
  const body = [1, 1, 1], wing = [0.86, 0.88, 0.9], tip = [0.18, 0.18, 0.2];
  const tri = (a: number[], b: number[], d: number[], col: number[][], fl: number[]) => {
    v.push(...a, ...b, ...d); c.push(...col[0], ...col[1], ...col[2]); w.push(...fl);
  };
  // Body (two triangles, crossed so it reads from the side too).
  tri([0, 0, 0.5], [-0.09, 0, -0.05], [0.09, 0, -0.05], [body, body, body], [0, 0, 0]);
  tri([-0.09, 0, -0.05], [0, 0, -0.5], [0.09, 0, -0.05], [body, body, body], [0, 0, 0]);
  tri([0, 0.07, 0.3], [0, -0.06, -0.1], [0, 0.02, -0.45], [body, body, body], [0, 0, 0]);
  for (const s of [-1, 1]) {
    const rf = [0.06 * s, 0, 0.13], rb = [0.06 * s, 0, -0.1];
    const ef = [0.5 * s, 0.05, 0.1], eb = [0.48 * s, 0.05, -0.1];
    const tp = [1.05 * s, -0.02, -0.2];
    tri(rf, ef, rb, [wing, wing, wing], [0, 0.55, 0]);
    tri(rb, ef, eb, [wing, wing, wing], [0, 0.55, 0.55]);
    tri(ef, tp, eb, [wing, tip, wing], [0.55, 1, 0.55]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.setAttribute('aFlap', new THREE.Float32BufferAttribute(w, 1));
  return g;
}

const vert = /* glsl */ `
attribute vec3 color;
attribute float aFlap;
attribute float iWing;
varying vec3 vColor;
#include <fog_pars_vertex>
void main() {
  vec3 p = position;
  // Rotate each wing about the body axis by the instance wing angle; the tip bends a little further.
  if (aFlap > 0.0) {
    float ang = iWing * (1.0 + aFlap * 0.35);
    float ax = abs(p.x);
    p.y += sin(ang) * ax;
    p.x = sign(p.x) * cos(ang) * ax;
  }
  vColor = color;
  vec4 mvPosition = viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const frag = /* glsl */ `
uniform vec3 uLight;
varying vec3 vColor;
#include <fog_pars_fragment>
void main() {
  gl_FragColor = vec4(vColor * uLight, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

interface Bird { flock: number; r: number; h: number; w: number; th: number; ph: number; rank: number }
interface Flock { x: number; z: number; active: boolean; follow: boolean }

export class Birds {
  readonly mesh: THREE.InstancedMesh;
  private mat: THREE.ShaderMaterial;
  private wing: Float32Array;
  private birds: Bird[] = [];
  private flocks: Flock[] = [];
  private perHarbor = 0;
  private perShip = 0;
  private followPos = new THREE.Vector3();
  private followInit = false;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private p = new THREE.Vector3(); private s = new THREE.Vector3(); private tint = new THREE.Color();
  private readonly capacity: number;

  constructor(scene: THREE.Scene, capacity = 48) {
    this.capacity = capacity;
    const geo = gullGeometry();
    this.wing = new Float32Array(capacity);
    geo.setAttribute('iWing', new THREE.InstancedBufferAttribute(this.wing, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, fog: true, side: THREE.DoubleSide,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uLight: { value: new THREE.Color(1, 1, 1) } }]),
    });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Birds per harbor flock and in the ship-following flock (quality); zero for both hides them. */
  setCounts(perHarbor: number, perShip: number): void { this.perHarbor = perHarbor; this.perShip = perShip; this.flocks.length = 0; this.birds.length = 0; }

  /** Island centres the harbor flocks circle (world xz). */
  private build(harbors: { x: number; z: number }[]): void {
    let s = 13579;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    this.flocks = [{ x: 0, z: 0, active: true, follow: true }, ...harbors.map((h) => ({ x: h.x, z: h.z, active: false, follow: false }))];
    this.birds = [];
    this.flocks.forEach((fl, fi) => {
      const n = fl.follow ? this.perShip : this.perHarbor;
      for (let i = 0; i < n && this.birds.length < this.capacity; i++) {
        const dir = rnd() < 0.8 ? 1 : -1;
        this.birds.push({
          flock: fi, r: fl.follow ? 9 + rnd() * 16 : 14 + rnd() * 34, h: fl.follow ? 13 + rnd() * 9 : 16 + rnd() * 28,
          w: dir * (0.25 + rnd() * 0.25), th: rnd() * Math.PI * 2, ph: rnd() * 100, rank: rnd(),
        });
      }
    });
  }

  update(f: AtmoFrame, harbors: { x: number; z: number }[]): void {
    if (this.perHarbor + this.perShip === 0) { this.mesh.visible = false; return; }
    if (this.flocks.length !== harbors.length + 1) this.build(harbors);
    for (let i = 0; i < harbors.length; i++) { this.flocks[i + 1].x = harbors[i].x; this.flocks[i + 1].z = harbors[i].z; }
    // Trail the focus with a lag so the flock eases after the ship instead of teleporting with the camera.
    if (!this.followInit || this.followPos.distanceTo(f.focus) > 250) { this.followPos.copy(f.focus); this.followInit = true; }
    else this.followPos.lerp(f.focus, 1 - Math.exp(-f.dt * 0.8));
    this.flocks[0].x = this.followPos.x; this.flocks[0].z = this.followPos.z;
    const cam = f.camera.position;
    for (const fl of this.flocks) fl.active = fl.follow || Math.hypot(fl.x - cam.x, fl.z - cam.z) < 650;
    // Roost at night, shelter from rain/storms.
    const present = Math.max(0, Math.min(1, (f.state.daylight - 0.2) / 0.4)) * (1 - Math.min(1, f.state.rain * 1.1));
    let n = 0;
    const t = f.t;
    for (const b of this.birds) {
      const fl = this.flocks[b.flock];
      if (!fl.active || b.rank >= present) continue;
      const th = b.th + b.w * t;
      const x = fl.x + Math.cos(th) * b.r, z = fl.z + Math.sin(th) * b.r;
      const y = b.h + Math.sin(t * 0.6 + b.ph) * 2.2;
      // Tangent heading (+Z forward), banked into the turn.
      const dx = -Math.sin(th) * Math.sign(b.w), dz = Math.cos(th) * Math.sign(b.w);
      this.e.set(Math.sin(t * 0.6 + b.ph) * 0.08, Math.atan2(dx, dz), -0.38 * Math.sign(b.w));
      this.q.setFromEuler(this.e);
      const scale = 1.25 * Math.min(1, (present - b.rank) / 0.08);
      this.m.compose(this.p.set(x, y, z), this.q, this.s.setScalar(scale));
      this.mesh.setMatrixAt(n, this.m);
      // Flap bursts between glides.
      const glide = Math.max(0, Math.min(1, (Math.sin(t * 0.45 + b.ph * 3) - 0.1) * 2.5));
      this.wing[n] = (1 - glide) * Math.sin(t * 9 + b.ph) * 0.6 + glide * 0.12;
      n++;
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    this.mesh.instanceMatrix.clearUpdateRanges(); this.mesh.instanceMatrix.addUpdateRange(0, n * 16); this.mesh.instanceMatrix.needsUpdate = true;
    const wa = this.mesh.geometry.getAttribute('iWing') as THREE.InstancedBufferAttribute;
    wa.clearUpdateRanges(); wa.addUpdateRange(0, n); wa.needsUpdate = true;
    const light = this.mat.uniforms.uLight.value as THREE.Color;
    light.copy(f.keyColor).multiplyScalar(0.3 * Math.max(0.2, f.keyDir.y + 0.3)).add(this.tint.copy(f.ambient).multiplyScalar(0.55));
  }

  dispose(): void { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}
