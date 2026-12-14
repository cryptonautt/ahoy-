// Plays a baked motion clip (clip-data.ts, from the Mixamo animations; scripts/bake-clips.mjs) on a PoseState.
// The clip is expressed in the pose system's own vocabulary: the pelvis path and the torso rotations are written as they are, the
// hands and feet become IK targets with elbow / knee poles, and a held weapon gets its direction. Lengths are in leg lengths
// (pelvis, feet) and arm lengths (hands, measured from the shoulder in chest axes), so the clip plays on every body build and
// the hands stay with the chest however it turns.
import * as THREE from 'three';
import { CLIPS, CLIP_STRIDE, type ClipData, type ClipId } from './clip-data';
import { B, LEN, Y, restJoints, type BuildDims } from './rig';
import type { PoseState } from './poses';

/** Our leg unit (hip joint to ankle at rest) and arm unit (shoulder to wrist). */
const LEG = Y.hipJoint - Y.ankle;
/** Our pelvis bone sits this far above the hip-joint midpoint (the clip's pelvis is the midpoint). */
const HIP_DROP = Y.hips - Y.hipJoint;
const ARM = LEN.upperArm + LEN.foreArm;

// Channel offsets in a frame (see scripts/bake-clips.mjs).
const C = { hip: 0, qH: 3, qS: 7, qC: 11, qK: 15, wrL: 19, poleL: 22, wrR: 25, poleR: 28, ankL: 31, kneeL: 34, pitchL: 37, ankR: 38, kneeR: 41, pitchR: 44, dir: 45, up: 48 } as const;

const frame = new Float64Array(CLIP_STRIDE);
const _qH = new THREE.Quaternion(), _qS = new THREE.Quaternion(), _qC = new THREE.Quaternion(), _qK = new THREE.Quaternion();
const _qHS = new THREE.Quaternion(), _qR = new THREE.Quaternion(), _q = new THREE.Quaternion();
const _v = new THREE.Vector3(), _sh = new THREE.Vector3(), _sp = new THREE.Vector3(), _cp = new THREE.Vector3(), _w = new THREE.Vector3();
const restCache = new WeakMap<BuildDims, { spine: THREE.Vector3; chest: THREE.Vector3; armL: THREE.Vector3; armR: THREE.Vector3 }>();

function restOffsets(d: BuildDims) {
  let r = restCache.get(d);
  if (!r) {
    const j = restJoints(d);
    r = { spine: j[B.spine]!.clone().sub(j[B.hips]!), chest: j[B.chest]!.clone().sub(j[B.spine]!), armL: j[B.uaL]!.clone().sub(j[B.chest]!), armR: j[B.uaR]!.clone().sub(j[B.chest]!) };
    restCache.set(d, r);
  }
  return r;
}

/** Catmull-Rom through four values. */
const cr = (p0: number, p1: number, p2: number, p3: number, f: number): number => {
  const f2 = f * f, f3 = f2 * f;
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
};

/**
 * One frame of a clip at `t` seconds from its first frame (looping clips wrap, one-shots clamp). Positions and directions
 * are spline-interpolated, rotations blended along the short way.
 */
export function sampleClip(id: ClipId, t: number, out: Float64Array = frame): Float64Array {
  const c: ClipData = CLIPS[id], n = c.frames, S = CLIP_STRIDE;
  let x = t * c.fps;
  if (c.loop) { x %= n; if (x < 0) x += n; } else x = Math.max(0, Math.min(n - 1, x));
  const i = Math.min(n - 1, Math.floor(x)), f = x - i;
  const at = (k: number): number => (c.loop ? ((k % n) + n) % n : Math.max(0, Math.min(n - 1, k))) * S;
  const a0 = at(i - 1), a1 = at(i), a2 = at(i + 1), a3 = at(i + 2), D = c.data;
  for (let k = 0; k < S; k++) out[k] = cr(D[a0 + k]!, D[a1 + k]!, D[a2 + k]!, D[a3 + k]!, f);
  // Rotations: nlerp between the two nearest frames, shortest way.
  for (let q = C.qH; q < C.wrL; q += 4) {
    let dot = 0; for (let k = 0; k < 4; k++) dot += D[a1 + q + k]! * D[a2 + q + k]!;
    const sg = dot < 0 ? -1 : 1;
    let len = 0;
    for (let k = 0; k < 4; k++) { const v = D[a1 + q + k]! * (1 - f) + sg * D[a2 + q + k]! * f; out[q + k] = v; len += v * v; }
    len = Math.sqrt(len) || 1; for (let k = 0; k < 4; k++) out[q + k]! /= len;
  }
  return out;
}

export interface ClipPlay {
  /** Re-anchor the clip's mean pelvis height (the pelvis bone) to this height above the root (m): water poses hang the body at the surface. */
  anchorY?: number;
  /** Likewise for the mean forward offset. */
  anchorZ?: number;
  /** Take out the clip's own rise of the body (pelvis and feet) over its first frame: the caller lifts the whole figure instead (the hop). */
  grounded?: boolean;
  /** Write the weapon direction (the pose names the prop). */
  prop?: boolean;
}

/**
 * Pose `P` from clip `id` at `t` seconds. Everything the clip drives is overwritten (pelvis, torso, head, both arms and legs as IK
 * targets); the caller sets props and anything else it wants afterwards.
 */
const _f0 = new Float64Array(51);
export function applyClip(P: PoseState, d: BuildDims, id: ClipId, t: number, opt: ClipPlay = {}): void {
  const F = sampleClip(id, t), clip = CLIPS[id];
  const dy = (opt.anchorY !== undefined ? opt.anchorY - (Y.ankle + clip.mean[1] * LEG + HIP_DROP) : 0) - (opt.grounded ? Math.max(0, F[C.hip + 1]! - sampleClip(id, 0, _f0)[C.hip + 1]!) * LEG : 0);
  const dz = opt.anchorZ !== undefined ? opt.anchorZ - clip.mean[2] * LEG : 0;
  _qH.set(F[C.qH]!, F[C.qH + 1]!, F[C.qH + 2]!, F[C.qH + 3]!);
  // The clip's pelvis is the midpoint of the hip joints: put ours there, then back up to the pelvis bone along the pelvis' own up axis.
  _v.set(0, HIP_DROP, 0).applyQuaternion(_qH);
  P.hipsPos.set(F[C.hip]! * LEG + _v.x, Y.ankle + F[C.hip + 1]! * LEG + dy + _v.y, F[C.hip + 2]! * LEG + dz + _v.z);
  _qS.set(F[C.qS]!, F[C.qS + 1]!, F[C.qS + 2]!, F[C.qS + 3]!);
  _qC.set(F[C.qC]!, F[C.qC + 1]!, F[C.qC + 2]!, F[C.qC + 3]!);
  _qK.set(F[C.qK]!, F[C.qK + 1]!, F[C.qK + 2]!, F[C.qK + 3]!);
  P.hips.setFromQuaternion(_qH); P.spine.setFromQuaternion(_qS); P.chest.setFromQuaternion(_qC); P.head.setFromQuaternion(_qK);

  // The shoulders in root space (the same chain figure.ts solves), so the hand targets ride on the chest.
  const rest = restOffsets(d);
  _sp.copy(rest.spine).applyQuaternion(_qH).add(P.hipsPos);
  _qHS.copy(_qH).multiply(_qS);
  _cp.copy(rest.chest).applyQuaternion(_qHS).add(_sp);
  _qR.copy(_qHS).multiply(_qC);
  for (const [a, side] of P.arms) {
    const o = side > 0 ? C.wrL : C.wrR, p = side > 0 ? C.poleL : C.poleR;
    _sh.copy(side > 0 ? rest.armL : rest.armR).applyQuaternion(_qR).add(_cp);
    _w.set(F[o]!, F[o + 1]!, F[o + 2]!);
    const l = _w.length(); if (l > 0.995) _w.multiplyScalar(0.995 / l);        // never past full stretch
    a.ik = true;
    a.target.copy(_w).multiplyScalar(ARM).applyQuaternion(_qR).add(_sh);
    a.pole.set(F[p]!, F[p + 1]!, F[p + 2]!).applyQuaternion(_qR);
    a.hand.set(0, 0, 0);
  }
  for (const [l, side] of P.legs) {
    const o = side > 0 ? C.ankL : C.ankR, k = side > 0 ? C.kneeL : C.kneeR, pi = side > 0 ? C.pitchL : C.pitchR;
    l.ik = true;
    l.target.set(F[o]! * LEG, Y.ankle + F[o + 1]! * LEG + dy, F[o + 2]! * LEG + dz);
    l.pole.set(F[k]!, F[k + 1]!, F[k + 2]!);
    l.pitch = F[pi]!;
  }
  if (opt.prop && clip.hasProp) {
    P.propDir.set(F[C.dir]!, F[C.dir + 1]!, F[C.dir + 2]!).normalize();
    P.propUp.set(F[C.up]!, F[C.up + 1]!, F[C.up + 2]!);
    P.propUp.addScaledVector(P.propDir, -P.propUp.dot(P.propDir)).normalize();
  }
  void _q;
}

/** Clip time (s) for a one-shot phase u (0..1), with the clip's blow / shot placed at `impactU` (the shared timing's IMPACT_U). */
export function oneShotTime(id: ClipId, u: number, impactU: number): number {
  const c = CLIPS[id], imp = c.impact ?? 0, dur = c.duration;
  const x = Math.max(0, Math.min(1, u));
  if (impactU <= 0) return imp + x * (dur - imp);
  return x < impactU ? (x / impactU) * imp : imp + ((x - impactU) / (1 - impactU)) * (dur - imp);
}
