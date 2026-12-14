// Pose evaluation for the Werewolf: forward kinematics on the identity-bind skeleton (a joint's local rotation is its world-axis delta relative to its
// parent's accumulated rotation), two-bone IK for the digitigrade legs (hip - knee - hock, the foot kept flat and planted) and for the arms
// (shoulder - elbow - wrist), and hanging straps / chains.
import * as THREE from 'three';

const RAD = Math.PI / 180;
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
const _x = new THREE.Quaternion(), _y = new THREE.Quaternion(), _z = new THREE.Quaternion();
/** Delta rotation: yaw (about Y) after pitch (about X) after roll (about Z), degrees. */
export function delta([rx = 0, ry = 0, rz = 0], out = new THREE.Quaternion()) {
  _y.setFromAxisAngle(AY, ry * RAD); _x.setFromAxisAngle(AX, rx * RAD); _z.setFromAxisAngle(AZ, rz * RAD);
  return out.copy(_y).multiply(_x).multiply(_z);
}
const arc = (a, b) => new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());

/** The limbs solved by IK: root, middle and end joint (leg: hip, knee, hock; arm: shoulder-joint, elbow, wrist) and the ankle joint the leg plants. */
export function makeLimbs(rig) {
  const ix = (n) => rig.indexOf(n), out = {};
  for (const S of ['Left', 'Right']) {
    out[`leg${S[0]}`] = { name: `leg${S[0]}`, root: ix(`${S}UpLeg`), mid: ix(`${S}Leg`), end: ix(`${S}Hock`), foot: ix(`${S}Foot`), kind: 'leg' };
    out[`arm${S[0]}`] = { name: `arm${S[0]}`, root: ix(`${S}Arm`), mid: ix(`${S}ForeArm`), end: ix(`${S}Hand`), foot: -1, kind: 'arm' };
  }
  for (const l of Object.values(out)) {
    const P = (i) => rig.joints[i].p, H = P(l.root), K = P(l.mid), T = P(l.end);
    l.a = K.distanceTo(H); l.b = T.distanceTo(K);
    const d0 = T.clone().sub(H).normalize(), k0 = K.clone().sub(H);
    l.pole0 = k0.sub(d0.clone().multiplyScalar(k0.dot(d0))).normalize();   // bind knee / elbow direction, perpendicular to the hip - hock line
    l.parent = rig.joints[l.root].parent;
  }
  return out;
}

/** Hanging joints (straps, chains): they keep a fraction of their parent's rotation, the rest hangs plumb, plus a lag sway. */
export const HANG = /^(Strap|Chain)/;

/**
 * Evaluate a pose into per-joint world rotations Rt and positions pos.
 * pose = { L: Quaternion[] (local deltas), hips: Vector3 (absolute), ik: { legL: { w, foot: Vector3, rot: [rx, ry, rz] }, armR: { w, at: Vector3, pole?: Vector3 }, ... } }
 * (the leg's `foot` is the ankle's offset from its bind position, `rot` the foot's absolute world orientation; the arm's `at` is the absolute wrist target)
 */
export function evalPose(rig, limbs, pose, hangT = 0) {
  const N = rig.N, Rt = new Array(N), pos = new Array(N), J = rig.joints;
  const byRoot = new Map(), byEnd = new Map(), solved = new Map();
  for (const l of Object.values(limbs)) { byRoot.set(l.root, l); byEnd.set(l.end, l); }
  for (let i = 0; i < N; i++) {
    const p = J[i].parent;
    if (p < 0) { Rt[i] = pose.L[i].clone(); pos[i] = pose.hips.clone(); continue; }
    pos[i] = J[i].p.clone().sub(J[p].p).applyQuaternion(Rt[p]).add(pos[p]);
    Rt[i] = Rt[p].clone().multiply(pose.L[i]);
    if (HANG.test(J[i].name)) {
      const k = +J[i].name.match(/\d+$/)[0], ph = (J[i].name.startsWith('Strap') ? 0 : 1.7) + k * 0.8;
      const sway = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.025 * k * Math.sin(hangT * Math.PI / 2 + ph), 0, 0.04 * Math.sin(hangT * 3 * Math.PI / 2 + ph * 1.3)));
      Rt[i] = new THREE.Quaternion().slerp(Rt[p], 1 - (pose.hang ?? 0.78)).multiply(sway).multiply(pose.L[i]);
    }
    const lr = byRoot.get(i), ik = lr ? pose.ik?.[lr.name] : null;
    if (lr && ik && ik.w > 0) {
      const H = pos[i], Rparent = Rt[lr.parent];
      let target, Rend = null;
      if (lr.kind === 'leg') {
        Rend = delta(ik.rot ?? [0, 0, 0]);
        const ankle = J[lr.foot].p.clone().add(ik.foot ?? new THREE.Vector3());
        target = ankle.sub(J[lr.foot].p.clone().sub(J[lr.end].p).applyQuaternion(Rend));
      } else target = ik.at.clone();
      const dv = target.clone().sub(H); let dist = dv.length();
      dist = Math.min(lr.a + lr.b - 1e-3, Math.max(Math.abs(lr.a - lr.b) + 1e-3, dist));
      const u = dv.normalize(), A = Math.acos(Math.max(-1, Math.min(1, (lr.a * lr.a + dist * dist - lr.b * lr.b) / (2 * lr.a * dist))));
      const pole = (ik.pole ? ik.pole.clone() : lr.pole0.clone().applyQuaternion(Rparent));
      pole.sub(u.clone().multiplyScalar(pole.dot(u))); if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1).sub(u.clone().multiplyScalar(u.z)); pole.normalize();
      const K = H.clone().add(u.clone().multiplyScalar(lr.a * Math.cos(A))).add(pole.multiplyScalar(lr.a * Math.sin(A))), T = H.clone().add(u.clone().multiplyScalar(dist));
      const d0 = J[lr.mid].p.clone().sub(J[lr.root].p), d1 = J[lr.end].p.clone().sub(J[lr.mid].p);
      const qRoot = arc(d0.clone().applyQuaternion(Rparent), K.clone().sub(H)).multiply(Rparent);   // least twist about the bone: the shortest arc from the parent's frame
      const qMid = arc(d1.clone().applyQuaternion(qRoot), T.clone().sub(K)).multiply(qRoot);
      solved.set(lr.name, { qMid, Rend, w: Math.min(1, ik.w) });
      Rt[i] = Rt[i].clone().slerp(qRoot, Math.min(1, ik.w));
    }
    for (const l of Object.values(limbs)) {
      const s = solved.get(l.name);
      if (!s) continue;
      if (l.mid === i) Rt[i] = Rt[i].clone().slerp(s.qMid, s.w);
      else if (l.end === i && s.Rend) Rt[i] = Rt[i].clone().slerp(s.Rend.clone().multiply(pose.L[i]), s.w);
    }
  }
  // the hanging chains may not sink through the floor: where one would, it swings forward (over the thigh) just enough to stay on it
  for (const ch of rig.chains ?? []) {
    const r = ch.root, v = ch.tip.clone().sub(J[r].p), d = v.clone().applyQuaternion(Rt[r]), tipY = pos[r].y + d.y;
    if (tipY >= FLOOR_CLEARANCE) continue;
    const len = v.length(), yt = Math.min(0, FLOOR_CLEARANCE - pos[r].y), rest = len * len - yt * yt - d.x * d.x;
    const nd = new THREE.Vector3(d.x, yt, rest > 0 ? Math.sqrt(rest) : 0), q = arc(d, nd).multiply(Rt[r]);
    for (const b of ch.bones) { Rt[b] = q.clone(); if (b !== r) pos[b] = J[b].p.clone().sub(J[r].p).applyQuaternion(q).add(pos[r]); }
  }
  return { Rt, pos };
}
const FLOOR_CLEARANCE = 0.05;
