// One character instance: a rigid-skinned SkinnedMesh (shared cached geometry + shared material, per-instance bones),
// hand props, procedural pose solving (FK + analytic two-bone IK) and smooth pose transitions.
// Per-instance GPU resources: the skeleton's bone texture and, only while fading, one transparent material clone.
import * as THREE from 'three';
import { hashSeed } from '@ahoy/shared';
import type { Character, CharacterOptions, Pose } from './index';
import { acquireBody, releaseBody, resolveStyle } from './body';
import { characterMaterial, ownCharacterMaterial, type CharMaterial } from './materials';
import { B, BONE_COUNT, LEN, PARENT, createBones } from './rig';
import { LIMBS, POSES, PoseState, type PoseCtx } from './poses';
import { ROD_TIP, propGeometry, type PropId } from './props';
import { referenceDims, referenceSpec } from './reference-cast';

const BLEND_SEC = 0.32;
const SIDES = [1, -1] as const;
/** Animation tick per quality (low/medium figures re-solve at a reduced rate; high every frame). */
const TICK: Record<string, number> = { low: 1 / 20, medium: 1 / 30, high: 0 };
let instanceCounter = 0;

// Scratch (never allocate per frame).
const _inv = new THREE.Matrix4();
const _mA = new THREE.Matrix4();
const _mB = new THREE.Matrix4();
const _mC = new THREE.Matrix4();
const _basis = new THREE.Matrix4();
const _T = new THREE.Vector3();
const _P = new THREE.Vector3();
const _D = new THREE.Vector3();
const _Pp = new THREE.Vector3();
const _u = new THREE.Vector3();
const _f = new THREE.Vector3();
const _X = new THREE.Vector3();
const _Yv = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);
const _down = new THREE.Vector3(0, -1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

const ss = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };

/**
 * Analytic two-bone IK in the parent's space. Writes the upper bone's local rotation into `outQ` and returns the lower
 * bone's local x-rotation. `fold` = +1 for arms (forearm folds toward local +Z), -1 for legs (shin folds toward -Z).
 */
function solveTwoBone(parentWorld: THREE.Matrix4, rest: THREE.Vector3, a: number, b: number, target: THREE.Vector3, pole: THREE.Vector3, fold: 1 | -1, outQ: THREE.Quaternion): number {
  _inv.copy(parentWorld).invert();
  _T.copy(target).applyMatrix4(_inv);
  _P.copy(pole).transformDirection(_inv);
  _D.subVectors(_T, rest);
  let d = _D.length();
  if (d < 1e-5) _D.set(0, -1, 0); else _D.divideScalar(d);
  d = Math.max(Math.abs(a - b) + 0.02, Math.min(d, (a + b) * 0.9995));
  const cosA = (a * a + d * d - b * b) / (2 * a * d);
  const alpha = Math.acos(Math.max(-1, Math.min(1, cosA)));
  const cosE = (a * a + b * b - d * d) / (2 * a * b);
  const bend = Math.PI - Math.acos(Math.max(-1, Math.min(1, cosE)));
  _Pp.copy(_P).addScaledVector(_D, -_P.dot(_D));
  if (_Pp.lengthSq() < 1e-8) { _Pp.set(0, 0, 1).addScaledVector(_D, -_D.z); if (_Pp.lengthSq() < 1e-8) _Pp.set(1, 0, 0); }
  _Pp.normalize();
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  _u.copy(_D).multiplyScalar(ca).addScaledVector(_Pp, sa);           // upper-bone direction (toward the pole)
  _f.copy(_D).multiplyScalar(sa).addScaledVector(_Pp, -ca);          // in-plane perpendicular toward the target side
  _Yv.copy(_u).negate();
  _Z.copy(_f).multiplyScalar(fold);
  _X.crossVectors(_Yv, _Z);
  _basis.makeBasis(_X, _Yv, _Z);
  outQ.setFromRotationMatrix(_basis);
  return fold > 0 ? -bend : bend;
}

export class CharacterFigure implements Character {
  readonly root = new THREE.Group();
  readonly height: number;
  private readonly mesh: THREE.SkinnedMesh;
  private readonly bones: THREE.Bone[];
  private readonly rest: THREE.Vector3[];
  private readonly skeleton: THREE.Skeleton;
  private readonly bodyKey: string;
  private readonly P = new PoseState();
  private readonly ctx: PoseCtx;
  private readonly tq: THREE.Quaternion[] = [];
  private readonly fromQ: THREE.Quaternion[] = [];
  private readonly hipsT = new THREE.Vector3();
  private readonly fromHips = new THREE.Vector3();
  private readonly quality: CharacterOptions['quality'];
  /** Prop meshes keyed by `${hand}:${id}` ('R:cutlass', 'L:cutlass', 'line'). */
  private readonly props = new Map<string, THREE.Mesh>();
  private readonly phase: number;
  private readonly rate: number;
  private pose: Pose = 'idle';
  private blend = 1;
  private started = false;
  private own = false;
  private fade = 1;
  private fadeMat: CharMaterial | null = null;
  private fadeOwn = false;
  private disposed = false;
  private acc = 0;

  constructor(opts: CharacterOptions, height: number) {
    this.height = height;
    this.quality = opts.quality;
    const style = resolveStyle(opts.look, opts.role);
    const ref = opts.referenceId === 'custom' ? undefined : opts.referenceId;
    if (ref) style.dims = referenceDims(ref);
    const { key, geo } = acquireBody(opts.look, opts.role, opts.owner, opts.quality, ref);
    this.root.name = ref ?? 'custom-character';
    if (ref) this.root.userData = { referenceId: ref, title: referenceSpec(ref).name, status: 'stylized-first-pass' };
    this.bodyKey = key;
    const { bones, rest } = createBones(style.dims);
    this.bones = bones; this.rest = rest;
    this.mesh = new THREE.SkinnedMesh(geo, characterMaterial());
    this.mesh.add(bones[0]);
    this.skeleton = new THREE.Skeleton(bones);
    this.mesh.bind(this.skeleton);
    // Generous fixed bounds covering every pose (swim stretches ~1.5 m fore/aft, climb reaches overhead).
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 2.4);
    this.root.add(this.mesh);
    for (let i = 0; i < BONE_COUNT; i++) { this.tq.push(new THREE.Quaternion()); this.fromQ.push(new THREE.Quaternion()); }
    const seed = (hashSeed(`${opts.look}:${opts.role}:${opts.owner}`) ^ Math.imul(++instanceCounter, 0x9e3779b1)) >>> 0;
    this.phase = (seed % 10007) / 10007 * 97;
    this.rate = 0.93 + ((seed >>> 14) % 1000) / 1000 * 0.14;
    this.ctx = { d: style.dims, T: 0, variant: style.variant, role: opts.role, ref };
    this.update(0, 0);
  }

  setPose(pose: Pose): void {
    if (pose === this.pose) return;
    this.pose = pose;
    if (!this.started) return;
    for (let i = 0; i < BONE_COUNT; i++) this.fromQ[i].copy(this.bones[i].quaternion);
    this.fromHips.copy(this.bones[B.hips].position);
    this.blend = 0;
  }

  update(dt: number, t: number): void {
    if (this.disposed) return;
    this.acc += dt;
    if (this.started && this.acc < (TICK[this.quality] ?? 0)) return;
    dt = this.acc; this.acc = 0;
    const c = this.ctx;
    c.T = t * this.rate + this.phase;
    POSES[this.pose](this.P, c);
    this.solve();
    const bones = this.bones;
    if (this.blend < 1 && this.started) {
      this.blend = Math.min(1, this.blend + dt / BLEND_SEC);
      const w = ss(this.blend);
      for (let i = 0; i < BONE_COUNT; i++) bones[i].quaternion.slerpQuaternions(this.fromQ[i], this.tq[i], w);
      bones[B.hips].position.lerpVectors(this.fromHips, this.hipsT, w);
    } else {
      for (let i = 0; i < BONE_COUNT; i++) bones[i].quaternion.copy(this.tq[i]);
      bones[B.hips].position.copy(this.hipsT);
      this.blend = 1;
    }
    this.started = true;
    this.placeProps();
  }

  private local(i: number, q: THREE.Quaternion, out: THREE.Matrix4): THREE.Matrix4 {
    return out.compose(i === B.hips ? this.hipsT : this.rest[i], q, _one);
  }

  private solve(): void {
    const P = this.P, q = this.tq;
    q[B.root].identity();
    q[B.hips].setFromEuler(P.hips);
    q[B.spine].setFromEuler(P.spine);
    q[B.chest].setFromEuler(P.chest);
    q[B.head].setFromEuler(P.head);
    this.hipsT.copy(P.hipsPos);
    const wHips = this.local(B.hips, q[B.hips], _mA);
    const wChest = _mB.multiplyMatrices(wHips, this.local(B.spine, q[B.spine], _mC));
    wChest.multiply(this.local(B.chest, q[B.chest], _mC));

    for (const side of SIDES) {
      const a = side > 0 ? P.armL : P.armR;
      const ua = side > 0 ? B.uaL : B.uaR, fa = side > 0 ? B.faL : B.faR, hd = side > 0 ? B.hdL : B.hdR;
      let elbow: number;
      if (a.ik) elbow = solveTwoBone(wChest, this.rest[ua], LIMBS.upper, LIMBS.fore, a.target, a.pole, 1, q[ua]);
      else { q[ua].setFromEuler(a.upper); elbow = a.elbow; }
      q[fa].setFromAxisAngle(X_AXIS, elbow);
      q[hd].setFromEuler(a.hand);
    }
    for (const side of SIDES) {
      const l = side > 0 ? P.legL : P.legR;
      const th = side > 0 ? B.thL : B.thR, sh = side > 0 ? B.shL : B.shR, ft = side > 0 ? B.ftL : B.ftR;
      let knee: number;
      if (l.ik) knee = solveTwoBone(wHips, this.rest[th], LIMBS.thigh, LIMBS.shin, l.target, l.pole, -1, q[th]);
      else { q[th].setFromEuler(l.thigh); knee = l.knee; }
      q[sh].setFromAxisAngle(X_AXIS, knee);
      // Coat skirt panel follows the thigh part-way (so crouches don't lift a rigid slab).
      q[side > 0 ? B.skL : B.skR].identity().slerp(q[th], 0.5);
      if (l.pitch === null) q[ft].identity();
      else {
        // Keep the foot level (or at a set pitch) in root space regardless of the leg above it.
        _q.copy(q[B.hips]).multiply(q[th]).multiply(q[sh]).invert();
        _q2.setFromAxisAngle(X_AXIS, l.pitch);
        q[ft].multiplyQuaternions(_q, _q2);
      }
    }
  }

  /** Root-space matrix of a bone from the CURRENT (blended) bone transforms. */
  private boneWorld(i: number, out: THREE.Matrix4): THREE.Matrix4 {
    out.identity();
    const chain: number[] = CHAINS[i];
    for (const j of chain) {
      const b = this.bones[j];
      _mC.compose(b.position, b.quaternion, _one);
      out.multiply(_mC);
    }
    return out;
  }

  private prop(key: string, id: PropId): THREE.Mesh {
    let m = this.props.get(key);
    if (!m) {
      m = new THREE.Mesh(propGeometry(id, this.quality), this.currentMaterial());
      this.props.set(key, m);
      this.root.add(m);
    }
    return m;
  }

  private placeProps(): void {
    const P = this.P;
    const show = this.blend > 0.55;
    const keyR = P.propR ? `R:${P.propR}` : '', keyL = P.propL ? `L:${P.propL}` : '';
    for (const [key, m] of this.props) m.visible = show && (key === keyR || key === keyL || (key === 'line' && P.line > 0 && P.propR === 'rod'));
    if (!show) return;
    if (P.propR) {
      const m = this.prop(keyR, P.propR);
      const gripR = this.grip(B.hdR, _v);
      if (P.propR === 'ball') {
        const gripL = this.grip(B.hdL, _v2);
        m.position.addVectors(gripR, gripL).multiplyScalar(0.5);
        m.position.y += 0.02;
        m.quaternion.identity();
      } else {
        m.position.copy(gripR);
        orient(m.quaternion, P.propDir, P.propUp);
      }
      if (P.propR === 'rod' && P.line > 0) {
        const line = this.prop('line', 'line');
        line.visible = true;
        _v2.copy(m.position).addScaledVector(P.propDir, ROD_TIP);
        line.position.copy(_v2);
        _D.subVectors(P.lineEnd, _v2);
        const len = Math.max(0.01, _D.length());
        line.quaternion.setFromUnitVectors(_down, _D.divideScalar(len));
        line.scale.set(1, len, 1);
      }
    }
    if (P.propL) {
      const m = this.prop(keyL, P.propL);
      m.position.copy(this.grip(B.hdL, _v));
      orient(m.quaternion, P.propLDir, P.propLUp);
    }
  }

  private grip(hand: number, out: THREE.Vector3): THREE.Vector3 {
    this.boneWorld(hand, _mA);
    return out.set(0, -LEN.grip, 0.01).applyMatrix4(_mA);
  }

  private currentMaterial(): THREE.Material {
    return this.fadeMat ?? (this.own ? ownCharacterMaterial() : characterMaterial());
  }

  private applyMaterials(): void {
    const base = this.own ? ownCharacterMaterial() : characterMaterial();
    if (this.fade >= 0.999) {
      if (this.fadeMat) { this.fadeMat.dispose(); this.fadeMat = null; }
    } else {
      if (!this.fadeMat || this.fadeOwn !== this.own) {
        this.fadeMat?.dispose();
        this.fadeMat = base.clone();
        this.fadeMat.transparent = true;
        this.fadeOwn = this.own;
      }
      this.fadeMat.opacity = this.fade;
    }
    const mat = this.fadeMat ?? base;
    this.mesh.material = mat;
    for (const m of this.props.values()) m.material = mat;
    this.root.visible = this.fade > 0.01;
  }

  setOwn(own: boolean): void {
    if (own === this.own) return;
    this.own = own;
    this.applyMaterials();
  }

  setFade(alpha: number): void {
    const a = Math.max(0, Math.min(1, alpha));
    if (a === this.fade && (a >= 0.999) === (this.fadeMat === null)) return;
    this.fade = a;
    this.applyMaterials();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    this.fadeMat?.dispose();
    this.fadeMat = null;
    this.skeleton.dispose();
    releaseBody(this.bodyKey);
  }

  /** Debug/perf: triangles drawn for this figure (body + visible props). */
  get triangles(): number {
    let n = (this.mesh.geometry.getAttribute('position').count / 3);
    for (const m of this.props.values()) if (m.visible) n += m.geometry.getAttribute('position').count / 3;
    return n;
  }
}

function orient(out: THREE.Quaternion, dir: THREE.Vector3, up: THREE.Vector3): void {
  _Z.copy(dir).normalize();
  _Yv.copy(up).addScaledVector(_Z, -up.dot(_Z));
  if (_Yv.lengthSq() < 1e-8) _Yv.set(0, 1, 0).addScaledVector(_Z, -_Z.y);
  _Yv.normalize();
  _X.crossVectors(_Yv, _Z);
  _basis.makeBasis(_X, _Yv, _Z);
  out.setFromRotationMatrix(_basis);
}

/** Bone chains root → bone (inclusive), for root-space matrices. */
const CHAINS: number[][] = (() => {
  const out: number[][] = [];
  for (let i = 0; i < PARENT.length; i++) {
    const c: number[] = [];
    for (let j = i; j >= 0; j = PARENT[j]) c.unshift(j);
    out.push(c);
  }
  return out;
})();
