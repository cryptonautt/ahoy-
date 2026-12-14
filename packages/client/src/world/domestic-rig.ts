// Domestic animals: the rigs. A rig wraps a loaded (or procedurally skinned) model and poses its bones from a `Pose`
// (domestic-anim.ts): body height / pitch / roll from the paw contacts, spine flexion, head, ears, jaw, tail, breathing, and the
// four legs solved with two-bone IK onto the paw targets the gait generator planted on the terrain. Everything is solved in
// WORLD space with two helpers (`aim`: swing a bone so that its child points at a target, `rotateAbout`: turn a bone about a world
// axis), so it does not care how the artist oriented the bones.
//
//   DogRig  the 'German Shepherd Rig' skeleton (63 nodes, 43 bones, NO clips): every motion here is authored.
//   RatRig  the static rat mesh bound by domestic-rat-skin.ts to a skeleton laid inside it: a spine, a six bone tail, four legs.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { solveTwoBone, type V3 } from './domestic-ik';
import { RAT_BONES, RAT_ZC, skinRat, type RatSkin } from './domestic-rat-skin';
import type { Pose } from './domestic-anim';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();

/** Swing `bone` so that the line from it to `child` points at `target` (world). Parents' matrices must be current. */
export function aim(bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3): void {
  bone.updateWorldMatrix(false, false);
  child.updateWorldMatrix(true, false);
  bone.getWorldPosition(_a); child.getWorldPosition(_b);
  _b.sub(_a);
  _c.copy(target).sub(_a);
  if (_b.lengthSq() < 1e-12 || _c.lengthSq() < 1e-12) return;
  _q1.setFromUnitVectors(_b.normalize(), _c.normalize());
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q1);
  if (bone.parent) { bone.parent.getWorldQuaternion(_q3); _q3.invert(); _q2.premultiply(_q3); }
  bone.quaternion.copy(_q2);
  bone.updateMatrixWorld(true);
}

/** Turn `bone` by `angle` about a world axis (through the bone's own joint). */
export function rotateAbout(bone: THREE.Object3D, axisWorld: THREE.Vector3, angle: number): void {
  if (Math.abs(angle) < 1e-7) return;
  bone.updateWorldMatrix(true, false);
  _q1.setFromAxisAngle(axisWorld, angle);
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q1);
  if (bone.parent) { bone.parent.getWorldQuaternion(_q3); _q3.invert(); _q2.premultiply(_q3); }
  bone.quaternion.copy(_q2);
  bone.updateMatrixWorld(true);
}

const sanitize = (n: string): string => THREE.PropertyBinding.sanitizeNodeName(n);
const find = (root: THREE.Object3D, raw: string): THREE.Object3D | null => root.getObjectByName(sanitize(raw)) ?? root.getObjectByName(raw) ?? null;

// ───────── the dog ─────────

/** glTF node names of the German Shepherd skeleton, grouped by what they do (a test checks every one exists in the real file). */
export const DOG_BONES = {
  hips: 'spine.004_45',
  back: ['spine.005_34', 'spine.006_33', 'spine.007_32', 'spine.008_31'],
  neck: ['spine.009_18', 'spine.010_17'],
  head: 'Head_16',
  jaw: 'Jaw_11',
  earL: 'Ear_L_9', earR: 'Ear_R_7', earTipL: 'EarTip_L.001_8', earTipR: 'EarTip_R.001_6',
  tail: ['spine.003_5', 'spine.002_4', 'spine.001_3', 'spine_2'],
  // [thigh (shoulder joint), shin (elbow / knee), foot (wrist / hock), toe]
  legs: [
    ['front_thigh.L_22', 'front_shin.L_21', 'front_foot.L_20', 'front_toe.L_19'],
    ['front_thigh.R_27', 'front_shin.R_26', 'front_foot.R_25', 'front_toe.R_24'],
    ['thigh.L_40', 'shin.L_39', 'foot.L_38', 'toe.L_37'],
    ['thigh.R_44', 'shin.R_43', 'foot.R_42', 'toe.R_41'],
  ],
} as const;
export const DOG_BONE_LIST: string[] = [DOG_BONES.hips, ...DOG_BONES.back, ...DOG_BONES.neck, DOG_BONES.head, DOG_BONES.jaw, DOG_BONES.earL, DOG_BONES.earR, DOG_BONES.earTipL, DOG_BONES.earTipR, ...DOG_BONES.tail, ...DOG_BONES.legs.flat()];

export const DOG_MODEL = {
  /** Mesh units to metres: 3.4 units at the shoulders become a 0.68 m shepherd. */
  SCALE: 0.2,
  /** The mesh's x of the body centre (between the front and hind toes): the rig puts it on the body origin. */
  CENTRE_X: -0.305,
  /** How far the body is lowered from the rest pose so the (nearly straight) legs have room to stride, m. */
  CROUCH: 0.045,
} as const;

export interface LegRest { l1: number; l2: number; l3: number; toeH: number; footDir: THREE.Vector2 }

export interface Rig {
  readonly root: THREE.Group;
  apply(p: Pose, dt: number): void;
  dispose(): void;
}

function setShadows(root: THREE.Object3D, on: boolean): void {
  root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = on; m.receiveShadow = false; m.frustumCulled = false; } });
}

abstract class QuadRig implements Rig {
  readonly root = new THREE.Group();
  /** tilt pivot at the body centre height, then the model wrapper (orientation, scale, offset). */
  protected readonly tilt = new THREE.Group();
  protected readonly wrapper = new THREE.Group();
  protected readonly model: THREE.Object3D;
  protected legs: THREE.Object3D[][] = [];
  protected rest: LegRest[] = [];
  protected readonly axisLeft = new THREE.Vector3();
  protected readonly axisUp = new THREE.Vector3();
  protected readonly axisFwd = new THREE.Vector3();
  protected standH = 0.4;
  protected readonly poleSign: number[] = [-1, -1, 1, 1];
  constructor(model: THREE.Object3D) { this.model = model; }

  protected build(scale: number, yaw: number, centre: THREE.Vector3, standH: number): void {
    this.standH = standH;
    this.wrapper.rotation.y = yaw;
    this.wrapper.scale.setScalar(scale);
    // wrapper maps the model centre to the tilt pivot
    const off = centre.clone().multiplyScalar(scale).applyAxisAngle(UP, yaw).negate();
    this.wrapper.position.copy(off);
    this.wrapper.add(this.model);
    this.tilt.add(this.wrapper);
    this.tilt.position.y = standH;
    this.root.add(this.tilt);
    this.root.updateMatrixWorld(true);
  }

  /** Measure every leg's segment lengths (m) and the toe's height above the sole, at rest. */
  protected measureLegs(): void {
    this.root.updateMatrixWorld(true);
    this.rest = this.legs.map(([t, s, f, toe]) => {
      const p = (o: THREE.Object3D, v: THREE.Vector3): THREE.Vector3 => o.getWorldPosition(v);
      const T = p(t!, new THREE.Vector3()), S = p(s!, new THREE.Vector3()), F = p(f!, new THREE.Vector3()), O = p(toe!, new THREE.Vector3());
      const fd = O.clone().sub(F);
      // foot direction in the body frame (x forward, y up), kept for flexing the paw
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.quaternion);
      return { l1: T.distanceTo(S), l2: S.distanceTo(F), l3: F.distanceTo(O), toeH: O.y - this.root.position.y - 0, footDir: new THREE.Vector2(fd.dot(fwd), fd.y) };
    });
  }

  protected setBodyTransform(p: Pose, extraDrop: number, extraPitch: number): void {
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.set(0, p.yaw, 0);
    this.tilt.rotation.set(-(p.pitch + extraPitch), 0, p.roll, 'YXZ');
    this.tilt.position.y = this.standH - extraDrop + p.bob;
    this.root.updateMatrixWorld(true);
    this.axisLeft.set(1, 0, 0).transformDirection(this.tilt.matrixWorld);
    this.axisUp.set(0, 1, 0).transformDirection(this.tilt.matrixWorld);
    this.axisFwd.set(0, 0, 1).transformDirection(this.tilt.matrixWorld);
  }

  /** Solve one leg onto a paw contact (world point on the ground) with the paw lifted by `lift`; `flex` folds the paw during the swing. */
  protected solveLeg(i: number, paw: THREE.Vector3, flex: number, footFlat: number): void {
    const [t, s, f, toe] = this.legs[i]!;
    const r = this.rest[i]!;
    const toeT = new THREE.Vector3().copy(paw); toeT.y += r.toeH;
    // wrist (or hock) = toe target minus the foot vector, rotated back by the flex angle
    const ang = -flex;
    const fx = r.footDir.x * Math.cos(ang) - r.footDir.y * Math.sin(ang), fy = r.footDir.x * Math.sin(ang) + r.footDir.y * Math.cos(ang);
    const fd = new THREE.Vector3().copy(this.axisFwd).multiplyScalar(fx * (1 - footFlat) + Math.sign(fx || 1) * r.l3 * footFlat);
    fd.y = fy * (1 - footFlat);
    const wristT = new THREE.Vector3().copy(toeT).sub(fd);
    t!.updateWorldMatrix(true, false);
    const hip = t!.getWorldPosition(new THREE.Vector3());
    const pole = this.axisFwd.clone().multiplyScalar(this.poleSign[i]!);
    const sol = solveTwoBone(hip.toArray() as V3, wristT.toArray() as V3, r.l1, r.l2, pole.toArray() as V3);
    const knee = new THREE.Vector3(...sol.knee), ankle = new THREE.Vector3(...sol.ankle);
    aim(t!, s!, knee);
    aim(s!, f!, ankle);
    aim(f!, toe!, toeT);
  }

  apply(_p: Pose, _dt: number): void { /* subclass */ }
  dispose(): void { this.root.removeFromParent(); }
}

export class DogRig extends QuadRig {
  private readonly bones: Record<string, THREE.Object3D | null> = {};
  private readonly restQ = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly restP = new Map<THREE.Object3D, THREE.Vector3>();
  private readonly list: THREE.Object3D[] = [];
  private readonly back: THREE.Object3D[];
  private readonly neck: THREE.Object3D[];
  private readonly tail: THREE.Object3D[];
  private readonly head: THREE.Object3D | null;
  private readonly jaw: THREE.Object3D | null;
  private readonly ears: (THREE.Object3D | null)[];
  private readonly hips: THREE.Object3D | null;
  /** Bone names this rig could not find in the model (empty for the shipped file). */
  readonly missing: string[] = [];
  private readonly pawW = new THREE.Vector3();

  constructor(scene: THREE.Object3D, shadows = false) {
    super(cloneSkinned(scene));
    const m = this.model;
    const get = (n: string): THREE.Object3D | null => { const o = find(m, n); if (!o) this.missing.push(n); else if (!this.restQ.has(o)) { this.restQ.set(o, o.quaternion.clone()); this.restP.set(o, o.position.clone()); this.list.push(o); } return o; };
    this.hips = get(DOG_BONES.hips);
    this.back = DOG_BONES.back.map(get).filter(Boolean) as THREE.Object3D[];
    this.neck = DOG_BONES.neck.map(get).filter(Boolean) as THREE.Object3D[];
    this.tail = DOG_BONES.tail.map(get).filter(Boolean) as THREE.Object3D[];
    this.head = get(DOG_BONES.head); this.jaw = get(DOG_BONES.jaw);
    this.ears = [get(DOG_BONES.earL), get(DOG_BONES.earR), get(DOG_BONES.earTipL), get(DOG_BONES.earTipR)];
    this.legs = DOG_BONES.legs.map(l => l.map(get) as THREE.Object3D[]);
    this.build(DOG_MODEL.SCALE, -Math.PI / 2, new THREE.Vector3(DOG_MODEL.CENTRE_X, 0, 0), 0);
    this.measureLegs();
    // the body's centre height (hips) so the tilt pivots there
    const hp = this.hips ? this.hips.getWorldPosition(new THREE.Vector3()).y : 0.5;
    this.standH = hp;
    this.wrapper.position.y -= hp;     // (wrapper is inside tilt, which sits at standH)
    this.tilt.position.y = hp;
    this.root.updateMatrixWorld(true);
    setShadows(this.root, shadows);
  }

  apply(p: Pose, dt: number): void {
    // 1. back to the rest pose
    for (const o of this.list) { o.quaternion.copy(this.restQ.get(o)!); o.position.copy(this.restP.get(o)!); }
    const sit = p.sit;
    // sitting: the body drops and the front end rises; the hind legs fold under
    this.setBodyTransform(p, DOG_MODEL.CROUCH + sit * 0.17, sit * 0.5);
    const L = this.axisLeft, U = this.axisUp;
    // 2. spine: flex (arch), the nod of breathing, sit curl
    const breathe = p.breathe * 0.012;
    const flex = p.flex;
    this.back.forEach((b, i) => rotateAbout(b, L, (i < 2 ? -flex * 0.5 : flex * 0.5) + breathe * (i === 2 ? 1 : 0) - sit * (i === 0 ? 0.1 : 0)));
    // 3. neck and head: look, nod, bob
    const hy = p.headYaw, hp = p.headPitch + p.headBob * 0.05 + p.sit * 0.3 - p.flex * 0.4;
    this.neck.forEach(n => { rotateAbout(n, U, hy * 0.35); rotateAbout(n, L, hp * 0.3); });
    if (this.head) { rotateAbout(this.head, U, hy * 0.3); rotateAbout(this.head, L, hp * 0.4); }
    if (this.jaw) rotateAbout(this.jaw, L, p.jaw);
    // 4. ears: back with speed, a flick now and then
    const [eL, eR, tL, tR] = this.ears;
    if (eL) { rotateAbout(eL, L, -p.earBack * 0.6); rotateAbout(eL, U, p.earFlick); }
    if (eR) { rotateAbout(eR, L, -p.earBack * 0.6); rotateAbout(eR, U, -p.earFlick); }
    if (tL) rotateAbout(tL, L, -p.earBack * 0.3);
    if (tR) rotateAbout(tR, L, -p.earBack * 0.3);
    // 5. tail: lift and a travelling swish
    this.tail.forEach((b, i) => {
      rotateAbout(b, L, p.tailLift * (i === 0 ? 0.9 : 0.3));
      rotateAbout(b, U, p.tailSwish * (0.5 + i * 0.35) * (i === 0 ? 0.7 : Math.cos(p.tailPhase * 0.2 + i * 0.5)) + (i > 0 ? Math.sin(p.tailPhase - i * 0.7) * 0.08 : 0));
    });
    this.root.updateMatrixWorld(true);
    // 6. legs onto the paws
    for (let i = 0; i < 4; i++) {
      const pw = p.paws[i]!;
      let x = pw.x, z = pw.z, y = pw.ground + pw.lift, flex2 = Math.min(1.1, (pw.lift / 0.07) * 0.9), flat = 0;
      if (i >= 2 && sit > 0) {
        // hind paws slide forward and lie along the floor (the hock on the ground)
        const f = Math.sin(p.yaw), c = Math.cos(p.yaw);
        const k = sit * 0.15;
        x += f * k; z += c * k;
        y = pw.ground + 0.02 * (1 - sit) + pw.lift;
        flat = sit * 0.9; flex2 = flex2 * (1 - sit);
      }
      if (p.scratch > 0.01 && i === 2) {
        // scratching: the left hind paw lifts and flicks at the flank
        const w = Math.sin(this.scratchPhase(p) * Math.PI * 2);
        const f = Math.sin(p.yaw), c = Math.cos(p.yaw), lx = c, lz = -f;
        x += f * 0.1 * p.scratch + lx * 0.04 * p.scratch; z += c * 0.1 * p.scratch + lz * 0.04 * p.scratch;
        y += (0.2 + 0.03 * w) * p.scratch; flex2 = 0.9 * p.scratch; flat = 0;
      }
      this.pawW.set(x, y, z);
      this.solveLeg(i, this.pawW, flex2, flat);
    }
    void dt;
  }
  private scratchPhase(p: Pose): number { return p.tailPhase * 0.6; }
}

// ───────── the rat ─────────

export const RAT_MODEL = {
  /** Mesh units to metres: the 0.65 unit body (hips to nose) becomes a 0.2 m rat; the tail adds the rest. */
  SCALE: 0.3,
  CENTRE: new THREE.Vector3(0.1, 0, RAT_ZC),
} as const;

const skinCache = new WeakMap<THREE.BufferGeometry, RatSkin>();

export class RatRig extends QuadRig {
  readonly bones: THREE.Bone[] = [];
  private readonly restQ: THREE.Quaternion[] = [];
  private readonly byName = new Map<string, number>();
  private skinned: THREE.SkinnedMesh | null = null;
  private readonly tip = new THREE.Object3D();
  private tailRest: THREE.Vector3[] = [];
  private readonly pawW = new THREE.Vector3();
  readonly missing: string[] = [];
  /** Seconds a hide/appear fade has run (see domestic-animals.ts). */
  constructor(scene: THREE.Object3D, shadows = false) {
    super(new THREE.Group());
    const meshes: THREE.Mesh[] = [];
    scene.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    const mesh = meshes[0] ?? null;
    // skeleton: bones at the joint positions, identity rotations (parents before children)
    RAT_BONES.forEach((b, i) => {
      const bone = new THREE.Bone(); bone.name = b.name;
      const par = b.parent >= 0 ? RAT_BONES[b.parent]! : null;
      bone.position.set(b.head[0] - (par ? par.head[0] : 0), b.head[1] - (par ? par.head[1] : 0), b.head[2] - (par ? par.head[2] : 0));
      if (par) this.bones[b.parent]!.add(bone);
      this.bones.push(bone); this.restQ.push(bone.quaternion.clone()); this.byName.set(b.name, i);
    });
    const tailEnd = RAT_BONES[RAT_BONES.length - 1]!;
    void tailEnd;
    const lastTail = this.bones[this.byName.get('tail5')!]!;
    const t5 = RAT_BONES[this.byName.get('tail5')!]!;
    this.tip.position.set(t5.tail[0] - t5.head[0], t5.tail[1] - t5.head[1], t5.tail[2] - t5.head[2]);
    lastTail.add(this.tip);
    const m = this.model as THREE.Group;
    m.add(this.bones[0]!);
    if (mesh) {
      const src = mesh;
      let skin = skinCache.get(src.geometry);
      if (!skin) { skin = skinRat(src.geometry.getAttribute('position').array as Float32Array); skinCache.set(src.geometry, skin); }
      const g = src.geometry.clone();
      g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(skin.index), 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(skin.weight), 4));
      const sm = new THREE.SkinnedMesh(g, src.material as THREE.Material);
      sm.frustumCulled = false;
      m.add(sm);
      m.updateMatrixWorld(true);
      sm.bind(new THREE.Skeleton(this.bones), sm.matrixWorld);
      this.skinned = sm;
    }
    const id = (n: string): THREE.Object3D => this.bones[this.byName.get(n)!]!;
    this.legs = [['foreUpper.L', 'foreLower.L', 'forePaw.L'], ['foreUpper.R', 'foreLower.R', 'forePaw.R'], ['thigh.L', 'shin.L', 'hindFoot.L'], ['thigh.R', 'shin.R', 'hindFoot.R']]
      .map(([a, b, c]) => { const tip = new THREE.Object3D(); const cb = id(c!); const rb = RAT_BONES[this.byName.get(c!)!]!; tip.position.set(rb.tail[0] - rb.head[0], rb.tail[1] - rb.head[1], rb.tail[2] - rb.head[2]); cb.add(tip); return [id(a!), id(b!), cb, tip]; });
    // the model faces -x: turn it to face +z; its centre of mass on the tilt pivot
    this.build(RAT_MODEL.SCALE, Math.PI / 2, RAT_MODEL.CENTRE, 0);
    this.measureLegs();
    // the forepaws are held up at the chest in the model's own pose: for walking their soles are a centimetre thick
    this.rest[0]!.toeH = 0.012; this.rest[1]!.toeH = 0.012;
    const hp = this.bones[0]!.getWorldPosition(new THREE.Vector3()).y;
    this.standH = hp + 0.012;
    this.wrapper.position.y -= this.standH;
    this.tilt.position.y = this.standH;
    this.root.updateMatrixWorld(true);
    this.tailRest = RAT_BONES.filter(b => b.name.startsWith('tail')).map(b => new THREE.Vector3(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]).normalize());
    setShadows(this.root, shadows);
  }

  apply(p: Pose, dt: number): void {
    this.bones.forEach((b, i) => b.quaternion.copy(this.restQ[i]!));
    const id = (n: string): THREE.Object3D => this.bones[this.byName.get(n)!]!;
    // hunch: a walking rat bends its spine forward; a reared rat stands in the model's own pose
    const moving = p.speed > 0.05;
    const hunch = (1 - p.rear) * (moving ? 0.95 : 0.8);
    this.setBodyTransform(p, 0, 0);
    this.root.updateMatrixWorld(true);
    const L = this.axisLeft, U = this.axisUp;
    // the spine bends about the model's own z axis: that is the body's left axis too (the wrapper only turns about y)
    const bend = (b: THREE.Object3D, a: number): void => rotateAbout(b, L, a);
    bend(id('hips'), hunch * 0.35 - p.flex * 0.5);
    bend(id('spine'), hunch * 0.4 + p.flex * 0.3);
    bend(id('chest'), hunch * 0.2 + p.flex * 0.3);
    // head: sniff / look / nod
    const head = id('head');
    rotateAbout(head, U, p.headYaw * 0.8);
    bend(head, -hunch * 0.55 + p.headPitch * 0.6 - p.rear * 0.1);
    // tail: curled on the floor at rest, streaming behind a moving rat, swishing
    const curl = (1 - Math.min(1, p.speed * 2.5)) * (1 - 0.2 * p.rear);
    const back = this.axisFwd.clone().multiplyScalar(-1);
    const lat = this.axisLeft.clone();
    const tailBones = ['tail0', 'tail1', 'tail2', 'tail3', 'tail4', 'tail5'].map(id);
    let prevPos = tailBones[0]!.getWorldPosition(new THREE.Vector3());
    const scale = RAT_MODEL.SCALE;
    tailBones.forEach((b, i) => {
      const next = i + 1 < tailBones.length ? tailBones[i + 1]! : this.tip;
      next.updateWorldMatrix(true, false);
      const len = b.getWorldPosition(new THREE.Vector3()).distanceTo(next.getWorldPosition(new THREE.Vector3()));
      const rd = this.tailRest[i]!.clone().applyQuaternion(this.wrapper.getWorldQuaternion(new THREE.Quaternion())).normalize();
      // streaming direction: behind and slightly up, with a travelling swish to the sides
      const sw = Math.sin(p.tailPhase - i * 0.9) * (0.28 + i * 0.07) * (moving ? 1 : 0.6) + p.tailSwish * 0.4;
      const stream = back.clone().multiplyScalar(Math.cos(0.1 + 0.07 * i)).addScaledVector(this.axisUp, Math.sin(0.1 + p.tailLift * 0.1 - i * 0.05)).addScaledVector(lat, sw).normalize();
      const dir = rd.clone().multiplyScalar(curl).addScaledVector(stream, 1 - curl).normalize();
      const target = prevPos.clone().addScaledVector(dir, len);
      aim(b, next, target);
      prevPos = next.getWorldPosition(new THREE.Vector3());
      void scale;
    });
    this.root.updateMatrixWorld(true);
    // legs
    for (let i = 0; i < 4; i++) {
      const pw = p.paws[i]!;
      let x = pw.x, z = pw.z, y = pw.ground + pw.lift;
      let flex = Math.min(1, (pw.lift / 0.014) * 0.8);
      if (p.rear > 0.01 && i < 2) {
        // reared: the forepaws are held up at the chest
        const f = Math.sin(p.yaw), c = Math.cos(p.yaw);
        x += f * 0.02 * p.rear; z += c * 0.02 * p.rear; y += 0.09 * p.rear; flex = Math.max(flex, 0.6 * p.rear);
      }
      this.pawW.set(x, y, z);
      this.solveLeg(i, this.pawW, flex, 0);
    }
    void dt;
  }
}
