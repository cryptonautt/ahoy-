// A server-driven ghost (enemy archetype 'wraith', kit.animal === 'wraith'): the same hooded reaper as the ambient wraiths of Whisper Steps
// (haunted-wraiths.ts: its geometry and cloth shader are reused as they are), floating 1.0..1.6 m above the ground with a slow bob, faces
// where it goes, and fights with its hands: during the wind-up the arms rise and draw back, at the strike both hands sweep across in an arc,
// then they recover (wraith-swing.ts). Death: it dissolves (fades, sinks, a pale burst). Implements the slice of Character that enemies-view
// uses (like AnimalFigure). One non-instanced draw (an InstancedMesh of one) per ghost; the geometry buffers and the material are shared.
import * as THREE from 'three';
import type { Pose } from './characters';
import { FRAG, MODEL_HEIGHT, VERT, wraithGeometry } from './haunted-wraiths';
import { IDLE_ARMS, dissolve, lunge, swingPose, type ArmPose } from './wraith-swing';
import type { Quality } from '../state/store';

const DETAIL: Record<Quality, 0 | 1 | 2> = { low: 0, medium: 1, high: 2 };
const base = new Map<number, THREE.BufferGeometry>();
let mat: THREE.ShaderMaterial | null = null;
let refs = 0;
const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uNight: { value: 0.6 }, uAlpha: { value: 0.8 }, uRim: { value: new THREE.Color(0.55, 0.75, 1.0) } }]);
// uNight 0.6 even by day: the pale rim and the translucent robe stay readable against bright ground, but they stay ghostly.
function sharedMaterial(): THREE.ShaderMaterial {
  return mat ??= new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: true, side: THREE.DoubleSide, fog: true });
}
function sharedGeometry(d: 0 | 1 | 2): THREE.BufferGeometry { let g = base.get(d); if (!g) { g = wraithGeometry(d); base.set(d, g); } return g; }
/** Free the shared geometry / material (tests, world teardown). */
export function disposeWraithShared(): void { for (const g of base.values()) g.dispose(); base.clear(); mat?.dispose(); mat = null; refs = 0; }

export const WRAITH_HOVER = 1.15, WRAITH_BOB = 0.18;

export class WraithFigure {
  readonly root = new THREE.Group();
  readonly height = MODEL_HEIGHT;
  private mesh: THREE.InstancedMesh;
  private geo: THREE.BufferGeometry;
  private A = new Float32Array(4); private P = new Float32Array(4); private W = new Float32Array(4);
  private phase: number; private bobPh: number;
  private clipT = -1; private clipDur = 1; private shot: Pose | null = null; private hold = false;
  private pose: Pose = 'idle';
  private dead = -1; private burst: THREE.Points | null = null;
  private last = new THREE.Vector3(); private has = false; private vx = 0; private vz = 0;
  private idle: ArmPose;
  private flashV = 0;

  constructor(quality: Quality, seed = 0) {
    this.phase = (seed % 97) * 1.37; this.bobPh = (seed % 13) * 0.9;
    this.idle = (seed % 5 === 0 ? [0.95, -0.3, 0.9, -0.3] : seed % 3 === 0 ? [0.05, 0.16, 1.1, 0.3] : [...IDLE_ARMS]) as ArmPose;
    const src = sharedGeometry(DETAIL[quality]);
    this.geo = new THREE.BufferGeometry();
    for (const n of Object.keys(src.attributes)) this.geo.setAttribute(n, src.getAttribute(n));   // shared buffers
    this.geo.setIndex(src.index);
    this.geo.setAttribute('aInstA', new THREE.InstancedBufferAttribute(this.A, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aPose', new THREE.InstancedBufferAttribute(this.P, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aWind', new THREE.InstancedBufferAttribute(this.W, 4).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.InstancedMesh(this.geo, sharedMaterial(), 1);
    this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.userData.skipAutoShadow = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.mesh);
    refs++;
    this.A.set([this.phase, (seed % 7) / 7, 1, 0]);
    this.P.set(this.idle);
    this.write(0, 0, 0, 0, 1);
  }
  setWeapon(): void { /* hands only */ }
  setPose(p: Pose): void { if (this.shot) return; this.pose = p; }
  play(pose: Pose, sec: number, hold = false): void {
    if (this.dead >= 0) return;
    if (pose === 'fall') { this.dead = 0; this.hold = true; return; }
    this.shot = pose; this.clipT = 0; this.clipDur = Math.max(0.2, Number.isFinite(sec) ? sec : 1); this.hold = hold;
  }
  stopPlay(): void { this.shot = null; this.clipT = -1; if (this.dead >= 0) { this.dead = -1; this.A[2] = 1; this.burstOff(); } }
  playing(): Pose | null { return this.dead >= 0 ? 'fall' : this.shot; }
  /** Hit flash 0..1 (enemies-view passes its flash timer). */
  setFlash(v: number): void { this.flashV = v; }

  private matrix = new THREE.Matrix4(); private q = new THREE.Quaternion(); private eu = new THREE.Euler(0, 0, 0, 'YXZ'); private pv = new THREE.Vector3(); private sv = new THREE.Vector3(1, 1, 1);
  private write(y: number, pitch: number, roll: number, z: number, scale: number): void {
    this.q.setFromEuler(this.eu.set(pitch, 0, roll));
    this.matrix.compose(this.pv.set(0, y, z), this.q, this.sv.setScalar(scale));
    this.mesh.setMatrixAt(0, this.matrix); this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, t: number): void {
    uniforms.uTime.value = t;
    // velocity from the root's own movement (enemies-view lerps it), for the cloth's relative wind and lean
    const p = this.root.position;
    if (this.has && dt > 0) { this.vx = (p.x - this.last.x) / dt; this.vz = (p.z - this.last.z) / dt; }
    this.last.copy(p); this.has = true;
    const yaw = this.root.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
    const rx = -this.vx, rz = -this.vz, lx = rx * c - rz * s, lz = rx * s + rz * c, sp = Math.hypot(rx, rz) || 1;
    const sc = Math.min(1.4, sp / 7) / sp;
    this.W[0] = lx * sc; this.W[1] = lz * sc; this.W[2] = 1; this.W[3] = 0.15 * Math.cos(t * 1.9 + this.bobPh) * WRAITH_BOB * 4;
    // attack clip
    let u = 2;
    if (this.clipT >= 0) { this.clipT += dt; u = this.clipT / this.clipDur; if (u >= 1) { this.clipT = -1; this.shot = null; u = 2; } }
    const arms = swingPose(u, this.idle, this.P as unknown as ArmPose);
    void arms;
    const L = u <= 1 ? lunge(u) : 0;
    let alpha = 1, sink = 0;
    if (this.dead >= 0) {
      this.dead += dt;
      const d = dissolve(this.dead);
      alpha = d.alpha; sink = d.sink;
      this.updateBurst(d.burst);
    }
    const bob = WRAITH_BOB * Math.sin(1.9 * t + this.bobPh) + 0.06 * Math.sin(0.7 * t + this.phase);
    const y = WRAITH_HOVER + bob - sink;
    this.write(y, 0.05 + 0.1 * L + Math.min(0.3, sp * 0.02) * Math.min(1, sp), 0.03 * Math.sin(0.8 * t + this.phase), 0.55 * L, 1);
    this.A[2] = alpha; this.A[3] = this.flashV > 0 ? Math.min(1, this.flashV / 0.12) * 0.8 : 0;
    for (const n of ['aInstA', 'aPose', 'aWind']) (this.geo.getAttribute(n) as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateBurst(k: number): void {
    if (!this.burst) {
      const n = 24, pos = new Float32Array(n * 3), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.burst = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.16, color: 0xcfe6ff, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.burst.frustumCulled = false; this.root.add(this.burst);
    }
    const g = this.burst.geometry, pos = (g.getAttribute('position') as THREE.BufferAttribute), n = pos.count;
    for (let i = 0; i < n; i++) {
      const a = i * 2.399, h = ((i * 0.618) % 1), r = (0.2 + 1.3 * k) * (0.4 + h), y = 0.4 + 1.4 * h + 0.6 * k - 0.5 * k * k;
      pos.setXYZ(i, Math.cos(a) * r, y + WRAITH_HOVER * (1 - k), Math.sin(a) * r);
    }
    pos.needsUpdate = true; (this.burst.material as THREE.PointsMaterial).opacity = 0.9 * (1 - k);
  }
  private burstOff(): void { if (this.burst) { this.burst.geometry.dispose(); (this.burst.material as THREE.Material).dispose(); this.root.remove(this.burst); this.burst = null; } }

  dispose(): void {
    this.burstOff(); this.geo.dispose();   // the geometry here only owns the instanced attributes; the shared buffers are cached
    this.root.removeFromParent();
    refs = Math.max(0, refs - 1);
  }
}
