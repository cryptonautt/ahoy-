// The primate animator: turns a body (position, heading, ground speed, turn rate, a pose name, a look target) into the local rotations
// of the 22 bones of the procedural rig (primate-rig.ts). No WebGL: three.js maths only, so Node tests run it.
//
// How a frame is built:
//  1. the gait generator (primate-gait.ts) says where each of the four contacts wants to be in the body frame; a contact that
//     touches down is LOCKED in the world (x, z and the terrain height under it) and stays there for the whole stance, so a planted
//     foot or knuckle cannot slide; a lifted limb swings along its arc and its error to the locked point fades out;
//  2. pelvis and shoulders ride on critically damped springs (body lag, weight transfer, soft landings on every touchdown, a damped
//     overshoot when stopping), the torso pitch FOLLOWS from the heights of hips and shoulders over the terrain under the
//     contacts, the roll from the left/right terrain difference, a lean into turns and the sway toward the supporting limbs;
//  3. torso, neck and head are set (the head counter-rotates and looks at its target); 2-bone IK puts the ankles and the wrists on
//     their contacts (the knuckle, not the palm, rests on the ground: fingers curled), with elbow and knee poles;
//  4. idle poses (stand, look, sit, forage, scratch, bipedal stand, chest-beat) are the same machinery with other stance numbers and
//     free (non-planted) arms, cross-faded by springs.
// Frames: bone transforms are in the animal's own frame (+Z forward, +X left, y = world height); the owner places it at (x, z) and yaw.
import * as THREE from 'three';
import type { PrimateFx } from './primate-fight';
import { BONE, side, type SkeletonDef, type V3 } from './primate-rig';
import {
  GAITS, POSES, RUN_FROM, Spring, clamp, deriveProfile, footPitch, gaitSample, lerp, smoothstep, stanceOf, twoBone, wrapAngle,
  type GaitKind, type GaitSample, type PoseName, type Profile, type IkResult,
} from './primate-gait';

export interface AnimInput {
  /** World position and heading (rad, forward = (sin, cos)). */
  x: number; z: number; yaw: number;
  /** Ground speed (m/s) and yaw rate (rad/s, + = left). */
  speed: number; turn: number;
  pose: PoseName;
  /** A world point to look at (the player), or null. */
  look: { x: number; z: number } | null;
  /** Ground height (the terrain). */
  ground: (x: number, z: number) => number;
  /** A fight overlay (primate-fight.ts): free-arm targets, a torso lean and a head offset layered over the pose. */
  fx?: PrimateFx | null;
}

interface LimbState {
  stance: boolean;
  /** World lock point of the contact (sole centre / knuckle ground point). */
  lx: number; ly: number; lz: number;
  /** Swing: error (body frame) at lift-off, fading out. */
  ex: number; ez: number;
  landing: number;
  /** Last solved contact in world space and whether the IK could reach it. */
  wx: number; wy: number; wz: number; over: number;
  weight: number;
}

const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _e3 = new THREE.Vector3(), _m = new THREE.Matrix4();
/** The rotation taking the world axes to the frame (d, s): d is the first axis, s fixes the roll about it. */
function frameQ(d: THREE.Vector3, s: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  _e1.copy(d).normalize();
  _e2.copy(s).addScaledVector(_e1, -s.dot(_e1));
  if (_e2.lengthSq() < 1e-8) { _e2.set(0, 1, 0).addScaledVector(_e1, -_e1.y); if (_e2.lengthSq() < 1e-8) _e2.set(1, 0, 0); }
  _e2.normalize();
  _e3.crossVectors(_e1, _e2);
  _m.makeBasis(_e1, _e2, _e3);
  return out.setFromRotationMatrix(_m);
}
const _eul = new THREE.Euler(0, 0, 0, 'YXZ');
const euler = (pitch: number, yaw: number, roll: number, out: THREE.Quaternion): THREE.Quaternion => { _eul.set(pitch, yaw, roll, 'YXZ'); return out.setFromEuler(_eul); };
const v3 = (a: V3): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);

/** Rest frame of a limb bone: the direction to its child and the roll reference (the direction its joint bends toward). */
const REST_S: Record<string, V3> = { arm: [0, 0, -1], leg: [0, 0, 1], hand: [0, -1, 0] };

export class PrimateAnimator {
  readonly profile: Profile;
  /** Output: the pelvis position and every bone's LOCAL rotation (the bones' local positions are the rest offsets, unchanged). */
  readonly rootPos = new THREE.Vector3();
  readonly quats: THREE.Quaternion[] = Array.from({ length: 22 }, () => new THREE.Quaternion());
  /** The gait the legs are in, its phase 0..1, and whether the body counts as moving. */
  kind: GaitKind = 'walk';
  phase = 0;
  moving = false;
  readonly limbs: LimbState[] = Array.from({ length: 4 }, () => ({ stance: true, lx: 0, ly: 0, lz: 0, ex: 0, ez: 0, landing: 0, wx: 0, wy: 0, wz: 0, over: 0, weight: 1 }));
  /** The last sample used (for tests and the preview overlay). */
  sample: GaitSample;
  /** Smoothed values (read by tests): hip and shoulder heights and the resulting torso pitch (rad above horizontal). */
  readonly hipY = new Spring(0, 15, 1);
  readonly shY = new Spring(0, 13, 1);
  torsoElev = 0;
  time = 0;

  private skel: SkeletonDef;
  private restQ: THREE.Quaternion[] = [];
  private restInv: THREE.Quaternion[] = [];
  private offs: THREE.Vector3[] = [];
  private hipOff: THREE.Vector3;
  private seed: number;
  private ready = false;
  private prevKind: GaitKind = 'walk';
  private blend = 1;
  private gw = 0;
  private prevSpeed = 0;
  private accel = 0;
  private bufA: GaitSample; private bufB: GaitSample; private bufC: GaitSample;
  // springs
  private rollS = new Spring(0, 9, 1);
  private pitchBias = new Spring(0, 10, 0.45);
  private lagX = new Spring(0, 8, 1); private lagZ = new Spring(0, 8, 0.6);
  private yawS = new Spring(0, 7, 1);
  private headYaw = new Spring(0, 9, 0.9); private headPitch = new Spring(0, 8, 0.9); private headRoll = new Spring(0, 8, 1);
  private vertL = new Spring(0, 5, 1); private vertA = new Spring(0, 5, 1); private fzL = new Spring(0, 5, 1);
  private upright = new Spring(0, 4, 1); private lean = new Spring(0, 4, 1); private hindWide = new Spring(1, 5, 1);
  private armFree = [new Spring(0, 6, 1), new Spring(0, 6, 1)];
  private armTarget = [new THREE.Vector3(), new THREE.Vector3()];
  private headWorldYaw = 0;
  private ik: IkResult = { elbow: [0, 0, 0], end: [0, 0, 0], over: 0 };
  // scratch
  private Qp = new THREE.Quaternion(); private Qc = new THREE.Quaternion(); private Qh = new THREE.Quaternion();
  private Q1 = new THREE.Quaternion(); private Q2 = new THREE.Quaternion(); private Qn = new THREE.Quaternion();
  private W: THREE.Quaternion[] = Array.from({ length: 22 }, () => new THREE.Quaternion());
  private tmpA = new THREE.Vector3(); private tmpB = new THREE.Vector3(); private tmpC = new THREE.Vector3();

  constructor(skel: SkeletonDef, seed = 1) {
    this.skel = skel; this.seed = seed;
    this.profile = deriveProfile(skel);
    this.bufA = gaitSample(this.profile, 'walk', 0, 0);
    this.bufB = gaitSample(this.profile, 'walk', 0, 0);
    this.bufC = gaitSample(this.profile, 'walk', 0, 0);
    this.sample = this.bufA;
    const B = skel.bones;
    for (let b = 0; b < 22; b++) {
      const bd = B[b]!;
      this.offs[b] = v3(bd.local);
      const d = v3(bd.tail).sub(v3(bd.head)).normalize();
      const s = b === BONE.handL || b === BONE.handR || b === BONE.fingersL || b === BONE.fingersR ? REST_S.hand! : b >= 6 && (b % 8 === 6 || b % 8 === 7) ? REST_S.arm! : REST_S.leg!;
      this.restQ[b] = frameQ(d, v3(s), new THREE.Quaternion());
      this.restInv[b] = this.restQ[b]!.clone().invert();
    }
    const hm = this.profile.hipOff;
    this.hipOff = new THREE.Vector3(0, hm[1], hm[2]);
    this.time = (seed % 97) * 0.37;
  }

  // ── frame conversions (body frame <-> world) ──
  private cy = 1; private sy = 0; private ox = 0; private oz = 0;
  private wx(lx: number, lz: number): number { return this.ox + lx * this.cy + lz * this.sy; }
  private wz(lx: number, lz: number): number { return this.oz - lx * this.sy + lz * this.cy; }
  private lxOf(wx: number, wz: number): number { return (wx - this.ox) * this.cy - (wz - this.oz) * this.sy; }
  private lzOf(wx: number, wz: number): number { return (wx - this.ox) * this.sy + (wz - this.oz) * this.cy; }

  /** The contact of limb i in the body frame (x, y world height, z). */
  contactLocal(i: number): V3 { const l = this.limbs[i]!; return [this.lxOf(l.wx, l.wz), l.wy, this.lzOf(l.wx, l.wz)]; }

  private mix(a: GaitSample, b: GaitSample, w: number, out: GaitSample): GaitSample {
    for (let i = 0; i < 4; i++) {
      const A = a.limbs[i]!, Bb = b.limbs[i]!, O = out.limbs[i]!, flag = w < 0.5 ? A : Bb;
      O.x = lerp(A.x, Bb.x, w); O.z = lerp(A.z, Bb.z, w); O.lift = lerp(A.lift, Bb.lift, w); O.stance = flag.stance; O.s = flag.s; O.weight = lerp(A.weight, Bb.weight, w);
    }
    for (const k of ['sway', 'bob', 'pitch', 'spine', 'pelvisRoll', 'shoulderRoll', 'pelvisYaw', 'shoulderYaw', 'headYaw', 'headRoll', 'headPitch', 'f', 'A'] as const) out[k] = lerp(a[k], b[k], w);
    out.stanceInfo = w < 0.5 ? a.stanceInfo : b.stanceInfo;
    return out;
  }

  update(dtRaw: number, inp: AnimInput): void {
    const first = !this.ready;
    const dt = first ? 1 / 60 : clamp(dtRaw, 0, 0.1);
    if (dt === 0) return;
    this.time += dt;
    const P = this.profile, ground = inp.ground, v = Math.max(0, inp.speed);
    this.ox = inp.x; this.oz = inp.z; this.cy = Math.cos(inp.yaw); this.sy = Math.sin(inp.yaw);

    // ── gait choice, phase ──
    if (this.moving ? v < 0.07 : v > 0.12) this.moving = !this.moving;
    const want: GaitKind = this.kind === 'walk' ? (v > RUN_FROM + 0.15 ? 'run' : 'walk') : (v < RUN_FROM - 0.3 ? 'walk' : 'run');
    if (want !== this.kind) { this.prevKind = this.kind; this.kind = want; this.blend = 0; }
    this.blend = Math.min(1, this.blend + dt / 0.35);
    const cur = gaitSample(P, this.kind, this.phase, v, this.bufA);
    let s = cur;
    if (this.blend < 1) s = this.mix(gaitSample(P, this.prevKind, this.phase, v, this.bufB), cur, this.blend, this.bufC);
    this.sample = s;
    if (this.moving) this.phase = (this.phase + s.f * dt) % 1;
    const st = s.stanceInfo;
    this.gw = lerp(this.gw, this.moving ? 1 : 0, Math.min(1, dt * 6));
    const gw = this.gw;
    const pose = POSES[inp.pose];

    // ── accelerations ──
    const acc = first ? 0 : (v - this.prevSpeed) / dt;
    this.accel = lerp(this.accel, acc, Math.min(1, dt * 8));
    this.prevSpeed = v;

    // ── posture (smoothed) ──
    const wide = lerp(pose.biped ? 1.0 : GAITS.walk.hindWide, st.hipX / P.hipHalf, gw);
    const tVertL = lerp(pose.legFlex * P.legLen, st.vertL, gw), tFzL = lerp(pose.legFwd * P.legLen, st.fzL, gw);
    if (first) { this.vertL.reset(tVertL); this.fzL.reset(tFzL); this.hindWide.reset(wide); this.vertA.reset(st.vertA); this.upright.reset(pose.upright); this.lean.reset(pose.lean); }
    this.vertL.update(tVertL, dt); this.fzL.update(tFzL, dt); this.hindWide.update(wide, dt); this.vertA.update(st.vertA, dt);
    this.upright.update(pose.upright * (1 - gw), dt); this.lean.update(pose.lean * (1 - gw), dt);
    const hipX = P.hipHalf * this.hindWide.x, shX = st.shX;
    const handsFree = pose.arms !== 'plant' && gw < 0.5;
    for (let a = 0; a < 2; a++) this.armFree[a]!.update(handsFree ? 1 : 0, dt);

    // ── limb contacts: lock on touchdown, swing otherwise ──
    const fwdNeutralDz = this.fzL.x - st.fzL;
    const spineHNow = st.spineH;
    const pos: THREE.Vector3[] = [this.tmpA, this.tmpB];
    void pos;
    for (let i = 0; i < 4; i++) {
      const L = this.limbs[i]!, sm = s.limbs[i]!, hind = i < 2, left = i === 0 || i === 2;
      const nx = (left ? 1 : -1) * (hind ? hipX : shX);
      const tx = sm.x + (hind ? nx - sm.x : 0), tz = sm.z + (hind ? fwdNeutralDz : 0);
      const moving = this.moving;
      if (first) { L.lx = this.wx(nx, hind ? this.fzL.x : spineHNow + st.fzA); L.lz = this.wz(nx, hind ? this.fzL.x : spineHNow + st.fzA); L.stance = true; }
      if (!moving) {
        // Idle: planted, easing toward the neutral spot of the current pose (a shuffle, slow).
        if (!L.stance) { L.stance = true; L.lx = L.wx; L.lz = L.wz; }
        const gz = hind ? this.fzL.x : spineHNow + st.fzA;
        const nwx = this.wx(nx, gz), nwz = this.wz(nx, gz), dx = nwx - L.lx, dz = nwz - L.lz, d = Math.hypot(dx, dz), step = Math.min(d, 0.55 * P.scale * dt);
        if (d > 1e-6) { L.lx += dx / d * step; L.lz += dz / d * step; }
      } else if (sm.stance) {
        if (!L.stance) {
          L.stance = true;
          L.lx = this.wx(tx, tz); L.lz = this.wz(tx, tz);
          L.landing = (0.012 + 0.006 * Math.min(4, v)) * P.scale;   // soft landing
        }
      } else if (L.stance) {
        L.stance = false;
        L.ex = this.lxOf(L.lx, L.lz) - tx; L.ez = this.lzOf(L.lx, L.lz) - tz;
      }
      L.landing *= Math.exp(-dt / 0.11);
      L.weight = L.stance ? 1 : 0;
      if (L.stance) {
        L.ly = ground(L.lx, L.lz);
        L.wx = L.lx; L.wz = L.lz; L.wy = L.ly;
      } else {
        const k = (1 - sm.s) * (1 - sm.s);
        const lx = tx + L.ex * k, lz = tz + L.ez * k;
        L.wx = this.wx(lx, lz); L.wz = this.wz(lx, lz);
        L.wy = ground(L.wx, L.wz) + sm.lift;
      }
    }

    // ── heights of hips and shoulders over the contacts ──
    const Lh = this.limbs;
    const wH = (i: number): number => 0.35 + 0.65 * (Lh[i]!.stance ? 1 : 0);
    const hindY = (Lh[0]!.wy * wH(0) + Lh[1]!.wy * wH(1)) / (wH(0) + wH(1));
    const foreY = (Lh[2]!.wy * wH(2) + Lh[3]!.wy * wH(3)) / (wH(2) + wH(3));
    const landHind = (Lh[0]!.landing + Lh[1]!.landing) * 0.5, landFore = (Lh[2]!.landing + Lh[3]!.landing) * 0.5;
    const wristH = P.knuckleR + 0.86 * P.hand;
    const hipTarget = hindY + P.ankleH + this.vertL.x + s.bob - landHind;
    const plane = foreY + wristH + this.vertA.x + s.bob * 0.6 - landFore;
    const standHip = hipTarget;   // the pelvis rides on the hind legs
    if (first) { this.hipY.reset(hipTarget); this.shY.reset(plane); }
    this.hipY.update(hipTarget, dt);
    const up = this.upright.x;
    const shTargetUpright = this.hipY.x + P.torsoLen * Math.cos(this.lean.x);
    this.shY.update(lerp(plane, shTargetUpright, up), dt);
    void standHip;

    // ── torso orientation ──
    const hipMid = { y: this.hipY.x };
    const dy = this.shY.x - hipMid.y;
    const shRest = P.shOff, hpRest = P.hipOff;
    const vy = shRest[1] - hpRest[1], vz = shRest[2] - hpRest[2], vl = Math.hypot(vy, vz), phi0 = Math.atan2(vz, vy);
    const cosA = clamp(dy / vl, -0.98, 1);
    const alpha0 = Math.acos(cosA) - phi0;
    this.torsoElev = Math.PI / 2 - alpha0;
    this.pitchBias.update(clamp(0.03 * this.accel, -0.09, 0.09), dt);
    const breathe = 0.014 * Math.sin(this.time * 2.2 + this.seed);
    // roll: terrain difference between the left and the right contacts, the gait's roll, a lean into the turn
    const terrRoll = Math.atan2((Lh[0]!.wy + Lh[2]!.wy) - (Lh[1]!.wy + Lh[3]!.wy), 2 * (hipX + shX)) * 0.7;
    const turnRoll = -0.07 * clamp(inp.turn, -2.5, 2.5) * clamp(v / 2, 0, 1);
    this.rollS.update(terrRoll + turnRoll, dt);
    const rollP = this.rollS.x + s.pelvisRoll, rollC = this.rollS.x + s.shoulderRoll;
    // yaw lag of the torso behind the heading
    const yawTarget = inp.yaw;
    if (first) this.yawS.reset(yawTarget);
    // unwrap the target near the spring state
    const tgt = this.yawS.x + wrapAngle(yawTarget - this.yawS.x);
    this.yawS.update(tgt, dt);
    const lag = wrapAngle(this.yawS.x - inp.yaw);
    const yawP = s.pelvisYaw + 0.7 * lag, yawC = s.shoulderYaw + 0.4 * lag;
    // lateral and longitudinal body lag (starting and stopping, leaning into turns)
    this.lagX.update(clamp(-0.02 * inp.turn * clamp(v / 2, 0, 1), -0.05, 0.05) * P.scale, dt);
    this.lagZ.update(-clamp(0.012 * this.accel, -0.06, 0.06) * P.scale, dt);
    const bend = s.spine * (this.kind === 'run' ? 1 : 0.6) * (0.5 + 0.5 * gw) + breathe;
    const fxl = inp.fx?.lean ?? 0;
    const pitchP = alpha0 + this.pitchBias.x - bend * 0.5 + s.pitch + fxl * 0.4, pitchC = alpha0 + this.pitchBias.x * 0.5 + bend * 0.5 + s.pitch + fxl;
    euler(pitchP, yawP, rollP, this.Qp); euler(pitchC, yawC, rollC, this.Qc);

    // head
    const L0 = this.limbs[0]!;
    void L0;
    let lookYaw = 0, lookPitch = 0;
    if (inp.look) {
      const lx = this.lxOf(inp.look.x, inp.look.z), lz = this.lzOf(inp.look.x, inp.look.z);
      lookYaw = clamp(Math.atan2(lx, lz) - (yawC) * 0, -1.1, 1.1);
      const d = Math.hypot(lx, lz);
      lookPitch = clamp(-Math.atan2(1.2 - P.legLen * 1.2, Math.max(2, d)) * 0.5, -0.2, 0.2);
    } else {
      lookYaw = pose.scan * Math.sin(this.time * 0.55 + this.seed) * (0.6 + 0.4 * Math.sin(this.time * 0.23 + this.seed * 2));
    }
    const quad = 1 - this.upright.x;
    const thrust = P.species === 'gorilla' ? 0.2 : 0.12;   // head carried forward and low while walking on all fours
    const tHeadPitch = lerp(pose.headPitch, thrust, gw * quad) + lookPitch + s.headPitch + (inp.fx?.head ?? 0);
    const tHeadYaw = lookYaw + (inp.fx?.headYaw ?? 0) + s.headYaw - yawC * 0.5 + 0.1 * clamp(inp.turn, -2, 2) * clamp(v / 1.5, 0, 1);
    if (first) { this.headYaw.reset(tHeadYaw); this.headPitch.reset(tHeadPitch); }
    this.headYaw.update(tHeadYaw, dt); this.headPitch.update(tHeadPitch, dt); this.headRoll.update(s.headRoll - rollC * 0.5, dt);
    // The head's own orientation (level, counter-rotating): relative to the body frame, not the torso.
    euler(this.headPitch.x, this.headYaw.x, this.headRoll.x, this.Qh);

    // ── forward kinematics of the torso ──
    this.Q1.slerpQuaternions(this.Qp, this.Qc, 1 / 3); this.Q2.slerpQuaternions(this.Qp, this.Qc, 2 / 3);
    this.Qn.slerpQuaternions(this.Qc, this.Qh, 0.5);
    const hip = this.tmpC.copy(this.hipOff).applyQuaternion(this.Qp);
    const bx = this.lagX.x + s.sway, bz = this.lagZ.x;
    const pelvis = this.rootPos.set(bx - hip.x, this.hipY.x - hip.y, bz - hip.z);
    const o = this.offs;
    const P1 = new THREE.Vector3().copy(o[BONE.spine1]!).applyQuaternion(this.Qp).add(pelvis);
    const P2 = new THREE.Vector3().copy(o[BONE.spine2]!).applyQuaternion(this.Q1).add(P1);
    const Pc = new THREE.Vector3().copy(o[BONE.chest]!).applyQuaternion(this.Q2).add(P2);
    const W = this.W;
    W[BONE.pelvis]!.copy(this.Qp); W[BONE.spine1]!.copy(this.Q1); W[BONE.spine2]!.copy(this.Q2); W[BONE.chest]!.copy(this.Qc);
    W[BONE.neck]!.copy(this.Qn); W[BONE.head]!.copy(this.Qh);

    // ── limbs ──
    const hdir = new THREE.Vector3(), pole = new THREE.Vector3(), tgt3 = new THREE.Vector3(), root3 = new THREE.Vector3(), dtmp = new THREE.Vector3(), stmp = new THREE.Vector3();
    const E = new THREE.Vector3(), Wr = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const slope = (x: number, z: number): number => {
      const fx = this.sy * 0.12, fz = this.cy * 0.12;
      return Math.atan2(ground(x + fx, z + fz) - ground(x - fx, z - fz), 0.24);
    };
    for (const sd of [0, 1] as const) {
      const sg = sd === 0 ? 1 : -1;   // +X for the left
      const b = side(sd);
      // ── leg ──
      {
        const li = sd, L = this.limbs[li]!, sm = s.limbs[li]!;
        root3.copy(o[b.thigh]!).applyQuaternion(this.Qp).add(pelvis);
        const prog = sm.s;
        const th = (L.stance ? footPitch(true, this.moving ? prog : 0.3) : footPitch(false, prog)) + slope(L.wx, L.wz);
        const heelUp = Math.max(0, -th) * P.ballLen * 0.9;
        tgt3.set(this.lxOf(L.wx, L.wz), L.wy + P.ankleH + heelUp, this.lzOf(L.wx, L.wz));
        pole.set(sg * 0.25, 0.1, 1);
        twoBone([root3.x, root3.y, root3.z], [tgt3.x, tgt3.y, tgt3.z], P.thigh, P.shin, [pole.x, pole.y, pole.z], this.ik);
        L.over = this.ik.over;
        E.set(this.ik.elbow[0], this.ik.elbow[1], this.ik.elbow[2]); Wr.set(this.ik.end[0], this.ik.end[1], this.ik.end[2]);
        dtmp.copy(E).sub(root3); frameQ(dtmp, pole, q); W[b.thigh]!.copy(q).multiply(this.restInv[b.thigh]!);
        dtmp.copy(Wr).sub(E); frameQ(dtmp, pole, q); W[b.shin]!.copy(q).multiply(this.restInv[b.shin]!);
        euler(-th, sg * 0.12, 0, W[b.foot]!);
        euler(-Math.max(0, th), sg * 0.12, 0, W[b.toe]!);
      }
      // ── arm ──
      {
        const li = 2 + sd, L = this.limbs[li]!, sm = s.limbs[li]!;
        root3.copy(o[b.upperarm]!).applyQuaternion(this.Qc).add(Pc);
        const afx = inp.fx?.arms[sd];
        const fxw = afx ? afx.w : 0;
        const free = Math.max(this.armFree[sd]!.x, fxw);
        // knuckle-walking hand: the wrist above and behind the knuckle, the hand pointing forward and down, fingers curled under
        const swing = L.stance ? 0 : Math.sin(Math.PI * sm.s);
        const fwdDown = lerp(0.5, 0.85, swing);
        hdir.set(sg * 0.1, -lerp(0.85, 0.45, swing), fwdDown).normalize();
        const cx = this.lxOf(L.wx, L.wz), cz = this.lzOf(L.wx, L.wz);
        const wx = cx - hdir.x * P.hand, wy = L.wy + P.knuckleR - hdir.y * P.hand, wz = cz - hdir.z * P.hand;
        // free arm target (offsets from the shoulder in the body frame)
        this.freeArmTarget(inp.pose, sd, root3, this.armTarget[sd]!);
        if (afx && fxw > 0) { const A = P.armLen; this.armTarget[sd]!.set(lerp(this.armTarget[sd]!.x, root3.x + afx.x * A, fxw), lerp(this.armTarget[sd]!.y, root3.y + afx.y * A, fxw), lerp(this.armTarget[sd]!.z, root3.z + afx.z * A, fxw)); }
        tgt3.set(lerp(wx, this.armTarget[sd]!.x, free), lerp(wy, this.armTarget[sd]!.y, free), lerp(wz, this.armTarget[sd]!.z, free));
        pole.set(sg * 0.6, -0.1, -0.8);
        twoBone([root3.x, root3.y, root3.z], [tgt3.x, tgt3.y, tgt3.z], P.upper, P.fore, [pole.x, pole.y, pole.z], this.ik);
        L.over = this.ik.over;
        E.set(this.ik.elbow[0], this.ik.elbow[1], this.ik.elbow[2]); Wr.set(this.ik.end[0], this.ik.end[1], this.ik.end[2]);
        dtmp.copy(E).sub(root3); frameQ(dtmp, pole, q); W[b.upperarm]!.copy(q).multiply(this.restInv[b.upperarm]!);
        dtmp.copy(Wr).sub(E); frameQ(dtmp, pole, q); W[b.forearm]!.copy(q).multiply(this.restInv[b.forearm]!);
        // the hand: planted = knuckle pose; free = a relaxed continuation of the forearm (a fist while beating)
        const fore = dtmp.copy(Wr).sub(E).normalize();
        const hd = hdir.clone().lerp(fore.clone().add(new THREE.Vector3(0, -0.25, 0.15)).normalize(), free).normalize();
        const back = stmp.set(-sg * 0.15, 0, -1).addScaledVector(hd, 0);
        frameQ(hd, back, q); W[b.hand]!.copy(q).multiply(this.restInv[b.hand]!);
        const fist = free > 0.5 && inp.pose === 'beat';
        let curl = free > 0.5 ? (fist ? 1.7 : 0.9) : lerp(1.15, 1.75, L.stance ? 1 : 1 - swing);
        if (afx && fxw > 0) curl = lerp(curl, afx.curl, fxw);
        const sh = stmp.clone().projectOnPlane(hd).normalize();
        const df = hd.clone().multiplyScalar(Math.cos(curl)).addScaledVector(sh, Math.sin(curl));
        const sf = sh.clone().multiplyScalar(Math.cos(curl)).addScaledVector(hd, -Math.sin(curl));
        frameQ(df, sf, q); W[b.fingers]!.copy(q).multiply(this.restInv[b.fingers]!);
      }
    }
    // local rotations
    for (let bI = 0; bI < 22; bI++) {
      const p = this.skel.bones[bI]!.parent;
      if (p < 0) this.quats[bI]!.copy(W[bI]!);
      else this.quats[bI]!.copy(W[p]!).invert().multiply(W[bI]!);
    }
    this.ready = true;
  }

  /** Where a free arm's wrist goes (body frame), relative to its shoulder, for a pose. */
  private freeArmTarget(pose: PoseName, sd: 0 | 1, shoulder: THREE.Vector3, out: THREE.Vector3): void {
    const A = this.profile.armLen, t = this.time, out_ = sd === 0 ? 1 : -1;
    let x = out_ * 0.12 * A, y = -0.84 * A, z = 0.1 * A;
    switch (pose) {
      case 'forage':
        if (sd === 1) { x = out_ * 0.05 * A; y = -0.9 * A; z = (0.5 + 0.06 * Math.sin(t * 3)) * A; }
        else { x = -out_ * 0.05 * A; y = (-0.15 + 0.07 * Math.sin(t * 5.5)) * A; z = 0.4 * A; }
        break;
      case 'scratch':
        if (sd === 1) { x = out_ * 0.02 * A; y = (0.5 + 0.05 * Math.sin(t * 9)) * A; z = 0.22 * A; }
        break;
      case 'beat': {
        const cyc = (t * 2.4 + (sd === 0 ? 0 : 0.5)) % 1;
        const hit = Math.pow(Math.max(0, Math.sin(cyc * Math.PI)), 2);
        x = -out_ * 0.22 * A; y = (-0.38 + 0.3 * hit) * A; z = (0.32 + 0.05 * hit) * A;
        break;
      }
      case 'biped': case 'sit': case 'stand': case 'look': default:
        x += out_ * 0.02 * A * Math.sin(t * 1.3 + sd * 2); z += 0.04 * A * Math.sin(t * 1.3 + sd * 3);
    }
    out.set(shoulder.x + x, shoulder.y + y, shoulder.z + z);
  }

  /** Re-seat after a teleport or a long pause: the next update snaps instead of easing. */
  reset(): void { this.ready = false; this.phase = 0; this.moving = false; this.gw = 0; this.blend = 1; for (const l of this.limbs) { l.stance = true; l.landing = 0; } }
}

export { stanceOf, smoothstep };
