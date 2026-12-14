// Common tail of every Werewolf clip: per-frame pose -> world rotations, ground contact, local rotation tracks, keyframe reduction.
import * as THREE from 'three';
import { FPS, skinVertices } from './werewolf-rig.mjs';
import { HANG, evalPose } from './werewolf-fk.mjs';

/**
 * poses: [{ L, hips, ik }] one per frame. Returns { n, tracks: Map(joint -> Float32Array(n * 4)), hips: Float32Array(n * 3), lowest: min height of any probe vertex }.
 * hangRate: speed of the strap / chain sway clock (a loop of d s passes 4 / d so that the sway, which repeats every 4 s, loops with it).
 * ground: 'clamp' raises the whole body when anything would sink below y = 0; 'exact' puts the lowest probe on y = 0 every frame.
 */
export function finishClip(rig, poses, { ground = 'clamp', hangRate = 1 } = {}) {
  const n = poses.length, probeIdx = []; for (let v = 0; v < rig.mesh.V; v++) probeIdx.push(v);
  const bp = new Float32Array(probeIdx.length * 3), pj = new Uint8Array(probeIdx.length * 4), pw = new Uint8Array(probeIdx.length * 4);
  probeIdx.forEach((v, k) => { bp.set(rig.mesh.pos.subarray(v * 3, v * 3 + 3), k * 3); pj.set(rig.mesh.jnt.subarray(v * 4, v * 4 + 4), k * 4); pw.set(rig.mesh.wts.subarray(v * 4, v * 4 + 4), k * 4); });
  const frames = [], worlds = [];
  let lowest = 1e9, lowestHang = 1e9, maxRaise = 0; const raises = [], hangs = [], hangLows = [];
  // vertices carried by the hanging straps / chains: they may not sink through the floor either, but they are free to swing, so the ground contact ignores them
  // and instead the straps hang less plumb (more like the body) where the floor is close
  const isHang = new Uint8Array(probeIdx.length);
  probeIdx.forEach((v, k) => { isHang[k] = HANG.test(rig.names[rig.mesh.jnt[v * 4]]) ? 1 : 0; });
  const lows = (sk) => { let lo = 1e9, lh = 1e9; for (let k = 0; k < isHang.length; k++) { const y = sk[k * 3 + 1]; if (isHang[k]) lh = Math.min(lh, y); else lo = Math.min(lo, y); } return [lo, lh]; };
  const evalAt = (pose, f, hang) => { pose.hang = hang; const e = evalPose(rig, rig.limbs, pose, f / FPS * hangRate); return { ...e, sk: skinVertices(rig, bp, pj, pw, e.Rt, e.pos) }; };
  let finLo;
  const raiseOf = (lo, mode) => (mode === 'exact' ? -lo : lo < 0 ? -lo : 0);
  for (let f = 0; f < n; f++) {
    const pose = poses[f];
    // (iterated: raising the hips changes the legs that follow them, so one step is not exact)
    let e = evalAt(pose, f, 0.78), lo = lows(e.sk)[0], dy = 0;
    for (let it = 0; it < 24; it++) { const r = raiseOf(lo, ground); if (Math.abs(r) < 1e-4) break; dy += r; pose.hips.y += r; e = evalAt(pose, f, 0.78); lo = lows(e.sk)[0]; }
    if (dy) maxRaise = Math.max(maxRaise, Math.abs(dy));
    const lh = lows(e.sk)[1];
    lowest = Math.min(lowest, lo); lowestHang = Math.min(lowestHang, lh); hangLows.push(lh); raises.push(dy); hangs.push(0.78); (finLo ??= []).push(lo);
    frames.push({ Rt: e.Rt, hips: pose.hips.clone() }); worlds.push({ Rt: e.Rt, pos: e.pos });
  }
  // local rotation tracks, shortest path
  const tracks = new Map();
  for (let i = 0; i < rig.N; i++) {
    if (rig.names[i] === 'Mouth') continue;
    const out = new Float32Array(n * 4), p = rig.joints[i].parent; let pq = null;
    frames.forEach((fr, f) => {
      const q = (p < 0 ? fr.Rt[i].clone() : fr.Rt[p].clone().invert().multiply(fr.Rt[i])).normalize();
      if (pq && q.x * pq.x + q.y * pq.y + q.z * pq.z + q.w * pq.w < 0) { q.x = -q.x; q.y = -q.y; q.z = -q.z; q.w = -q.w; }
      pq = q; out.set([q.x, q.y, q.z, q.w], f * 4);
    });
    tracks.set(i, out);
  }
  const hips = new Float32Array(n * 3); frames.forEach((fr, f) => hips.set([fr.hips.x, fr.hips.y, fr.hips.z], f * 3));
  return { n, tracks, hips, lowest, finLo, lowestHang, hangLows, hangs, worlds, maxRaise, raises };
}

/** Greedy keyframe reduction of a track of `dim` floats per frame (quaternions when dim = 4): returns the kept frame indices. */
export function reduceKeys(data, n, dim, tol) {
  const keep = new Set([0, n - 1]);
  const at = (f) => data.subarray(f * dim, f * dim + dim);
  const err = (a, b, f) => {
    const u = (f - a) / (b - a), A = at(a), B = at(b), C = at(f);
    if (dim === 4) {
      const qa = new THREE.Quaternion(...A), qb = new THREE.Quaternion(...B), qm = qa.slerp(qb, u);
      return 2 * Math.acos(Math.min(1, Math.abs(qm.x * C[0] + qm.y * C[1] + qm.z * C[2] + qm.w * C[3])));
    }
    let e = 0; for (let c = 0; c < dim; c++) e = Math.max(e, Math.abs(A[c] + (B[c] - A[c]) * u - C[c])); return e;
  };
  const rec = (a, b) => {
    if (b - a < 2) return;
    let worst = -1, wf = -1;
    for (let f = a + 1; f < b; f++) { const e = err(a, b, f); if (e > worst) { worst = e; wf = f; } }
    if (worst > tol) { keep.add(wf); rec(a, wf); rec(wf, b); }
  };
  rec(0, n - 1);
  return [...keep].sort((a, b) => a - b);
}
export const ROT_TOL = 0.0012, POS_TOL = 0.002;
