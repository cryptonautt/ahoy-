// Werewolf rig (Node only): reads the Sketchfab "wolf_guy.glb" (a stylised werewolf: two skinned meshes on a 3ds Max Biped skeleton of 86 joints, two tiny
// unskinned earring meshes, a pedestal plate, four materials sharing one 2048 px colour atlas, one 2 s idle 'Take 001') and turns it into the game's
// skeleton and one merged skinned mesh in metres:
//   * +Z forward (the source faces -Z), +Y up, +X = the figure's left, feet midpoint on the origin, soles on y = 0;
//   * WEREWOLF_HEIGHT_M (6.5 m) from the soles to the tops of the ears; the pedestal plate and the two earring meshes are dropped;
//   * the joints keep their Biped names, cleaned up (Hips, Spine..Spine3, Neck, Head, LeftShoulder / LeftArm / LeftForeArm / LeftHand, fingers, LeftUpLeg /
//     LeftLeg / LeftHock / LeftFoot / toes, ears, straps and chains), plus a 'Mouth' joint at the snout tip;
//   * every joint's bind rotation is the identity (only positions come from the source), so a clip's local rotation of a joint is simply its world-axis delta.
// The source's own bind pose (the raw mesh, upright) is the bind pose; its node rest pose (hunched) and Take 001 are not used.
import * as THREE from 'three';
import { nodeLocal, orderOf, parentsOf, readAccessor } from './glb-tools.mjs';
import { makeLimbs } from './werewolf-fk.mjs';

export const WEREWOLF_HEIGHT_M = 6.5;
export const FPS = 30;

const SKIP = new Set(['_rootJoint', 'Bip001_01']);
/** Source joint name -> clean name. */
function cleanName(raw) {
  let n = raw.replace(/_\d+$/, '');
  const special = {
    'Bone001(mirrored)': 'RightEar1', 'Bone002(mirrored)': 'RightEar2', Bone001: 'LeftEar1', Bone002: 'LeftEar2',
    Bone008: 'StrapL1', Bone009: 'StrapL2', Bone010: 'StrapL3',
    Bone003: 'StrapR1', Bone007: 'StrapR2', Bone004: 'StrapR3', Bone005: 'StrapR4', Bone006: 'StrapR5',
    Bone011: 'ChainR1', Bone013: 'ChainR2', Bone012: 'ChainR3', Bone014: 'ChainR4',
  };
  if (special[n]) return special[n];
  n = n.replace(/^Bip001 /, '');
  const map = { 'Pelvis': 'Hips', 'HeadNub': 'HeadTop' };
  if (map[n]) return map[n];
  const m = n.match(/^([LR]) (.*)$/);
  if (m) {
    const side = m[1] === 'L' ? 'Left' : 'Right';
    const part = { Clavicle: 'Shoulder', UpperArm: 'Arm', Forearm: 'ForeArm', Thigh: 'UpLeg', Calf: 'Leg', HorseLink: 'Hock' }[m[2]] ?? m[2];
    return side + part;
  }
  return n.replace(/ /g, '');
}

const f32 = Math.fround;

/** Read the source into the rig: { joints, names, mesh }. `src` = readGlb() of wolf_guy.glb. */
export function readWerewolf(src) {
  const { j, bin } = src;
  const nodes = j.nodes, par = parentsOf(nodes), order = orderOf(nodes), skin = j.skins[0];
  const ibm = readAccessor(j, bin, skin.inverseBindMatrices).data;
  // rest world matrices (the hunched node pose): used only to place the few joints the source gave no inverse bind matrix
  const W = new Array(nodes.length);
  for (const i of order) { const L = nodeLocal(nodes[i]).m; W[i] = par[i] < 0 ? L.clone() : W[par[i]].clone().multiply(L); }
  const jointSet = new Map(skin.joints.map((n, k) => [n, k]));
  const bindM = skin.joints.map((_, k) => {
    const m = new THREE.Matrix4().fromArray(ibm, k * 16);
    return m.elements.slice(12, 15).every((x, c) => Math.abs(x) < 1e-9) && Math.abs(m.elements[0] - 1) < 1e-9 && Math.abs(m.elements[5] - 1) < 1e-9 ? null : m.invert();
  });
  // included joints
  const keep = skin.joints.map((n, k) => ({ n, k, raw: nodes[n].name })).filter((e) => !SKIP.has(e.raw));
  const inc = new Map(keep.map((e, i) => [e.n, i]));
  const nearestParent = (n) => { let p = par[n]; while (p >= 0 && !inc.has(p)) p = par[p]; return p >= 0 ? inc.get(p) : -1; };
  const joints = keep.map((e) => ({ name: cleanName(e.raw), parent: nearestParent(e.n), node: e.n, k: e.k, p: null }));
  // the Biped hangs the thighs on the lowest spine joint; hang them on the hips instead so the legs follow the pelvis, not the belly
  const hipsI = joints.findIndex((e) => e.name === 'Hips');
  joints.forEach((e) => { if (/UpLeg$/.test(e.name)) e.parent = hipsI; });
  // bind positions in the source's mesh space: inverse bind matrix, or (joints without one) the parent's bind frame applied to the rest offset
  const rotOf = (m) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(m));
  const bindP = new Array(joints.length), bindR = new Array(joints.length);
  joints.forEach((jt, i) => {
    const bm = bindM[jt.k];
    if (bm) { bindP[i] = new THREE.Vector3().setFromMatrixPosition(bm); bindR[i] = rotOf(bm); return; }
    const p = jt.parent;
    const off = new THREE.Vector3().setFromMatrixPosition(W[jt.node]).sub(new THREE.Vector3().setFromMatrixPosition(W[joints[p].node]));
    const restRp = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(W[joints[p].node]));
    off.applyQuaternion(restRp.clone().invert()).applyQuaternion(bindR[p]);
    bindP[i] = bindP[p].clone().add(off); bindR[i] = bindR[p].clone();
  });
  // mesh: the two skinned meshes merged
  const parts = [0, 1].map((mi) => {
    const pr = j.meshes[mi].primitives[0];
    return { pos: readAccessor(j, bin, pr.attributes.POSITION).data, nor: readAccessor(j, bin, pr.attributes.NORMAL).data, uv: readAccessor(j, bin, pr.attributes.TEXCOORD_0).data,
      J: readAccessor(j, bin, pr.attributes.JOINTS_0).data, Wt: readAccessor(j, bin, pr.attributes.WEIGHTS_0).data, idx: readAccessor(j, bin, pr.indices).data, mi };
  });
  const V = parts.reduce((a, p) => a + p.pos.length / 3, 0);
  const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), uv = new Float32Array(V * 2), jnt = new Uint8Array(V * 4), wts = new Uint8Array(V * 4), part = new Uint8Array(V);
  const idxAll = []; let base = 0;
  const srcToOut = new Map(skin.joints.map((n, k) => [k, inc.get(n)]));
  for (const p of parts) {
    const n = p.pos.length / 3;
    for (let v = 0; v < n; v++) {
      const o = base + v; pos.set([p.pos[v * 3], p.pos[v * 3 + 1], p.pos[v * 3 + 2]], o * 3); nor.set([p.nor[v * 3], p.nor[v * 3 + 1], p.nor[v * 3 + 2]], o * 3); uv.set([p.uv[v * 2], p.uv[v * 2 + 1]], o * 2); part[o] = p.mi;
      // up to four influences, joints dropped from the skeleton (the two root dummies) handed to the next kept ancestor
      const acc = new Map();
      for (let c = 0; c < 4; c++) { const w = p.Wt[v * 4 + c]; if (w <= 0) continue; let ji = srcToOut.get(p.J[v * 4 + c]); if (ji === undefined) ji = 0; acc.set(ji, (acc.get(ji) ?? 0) + w); }
      const list = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4), tot = list.reduce((a, e) => a + e[1], 0) || 1;
      let sum = 0;
      list.forEach(([ji, w], c) => { jnt[o * 4 + c] = ji; wts[o * 4 + c] = Math.round((w / tot) * 255); sum += wts[o * 4 + c]; });
      wts[o * 4] += 255 - sum;
    }
    for (let i = 0; i < p.idx.length; i++) idxAll.push(p.idx[i] + base);
    base += n;
  }
  // output space: rotate 180 degrees about Y (the source faces -Z), scale to metres, soles on y = 0, feet midpoint on the origin
  let minY = 1e9; for (let v = 0; v < V; v++) minY = Math.min(minY, pos[v * 3 + 1]);
  const dom = (v) => { let b = 0, bw = -1; for (let c = 0; c < 4; c++) if (wts[v * 4 + c] > bw) { bw = wts[v * 4 + c]; b = jnt[v * 4 + c]; } return joints[b].name; };
  let topY = -1e9; for (let v = 0; v < V; v++) if (/^(Head|HeadTop|LeftEar|RightEar)/.test(dom(v))) topY = Math.max(topY, pos[v * 3 + 1]);
  const scale = WEREWOLF_HEIGHT_M / (topY - minY);
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let v = 0; v < V; v++) if (pos[v * 3 + 1] < minY + 0.12) { x0 = Math.min(x0, pos[v * 3]); x1 = Math.max(x1, pos[v * 3]); z0 = Math.min(z0, pos[v * 3 + 2]); z1 = Math.max(z1, pos[v * 3 + 2]); }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const toOut = (p) => [-(p[0] - cx) * scale, (p[1] - minY) * scale, -(p[2] - cz) * scale];
  for (let v = 0; v < V; v++) {
    pos.set(toOut([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]).map(f32), v * 3);
    nor.set([-nor[v * 3], nor[v * 3 + 1], -nor[v * 3 + 2]], v * 3);
  }
  joints.forEach((jt, i) => { jt.p = new THREE.Vector3(...toOut(bindP[i].toArray()).map((x) => +x.toFixed(5))); });
  // Mouth: the snout tip (most forward vertex of the head weights)
  let tip = -1; for (let v = 0; v < V; v++) if (/^(Head|HeadTop)$/.test(dom(v)) && wts[v * 4] > 128 && (tip < 0 || pos[v * 3 + 2] > pos[tip * 3 + 2])) tip = v;
  const head = joints.findIndex((e) => e.name === 'Head');
  joints.push({ name: 'Mouth', parent: head, p: new THREE.Vector3(0, +pos[tip * 3 + 1].toFixed(5), +(pos[tip * 3 + 2] - 0.05).toFixed(5)) });
  const names = joints.map((e) => e.name), N = joints.length;
  const children = joints.map(() => []); joints.forEach((e, i) => { if (e.parent >= 0) children[e.parent].push(i); });
  const idx = Uint32Array.from(idxAll);
  const rig = { joints, names, N, children, indexOf: (n) => names.indexOf(n), scale, mesh: { pos, nor, uv, jnt, wts, idx, part, V }, srcBind: { cx, cz, minY } };
  rig.limbs = makeLimbs(rig);
  // hanging chains (the straps and the chain on the right thigh): root joint, the joints below it, and where the lowest part of their skin hangs in bind pose
  rig.chains = [];
  joints.forEach((e, i) => {
    if (!/^(Strap[LR]|Chain[LR])1$/.test(e.name)) return;
    const bones = [i]; for (let k = 0; k < bones.length; k++) bones.push(...children[bones[k]]);
    const set = new Set(bones); let lowY = 1e9;
    for (let v = 0; v < V; v++) if (set.has(jnt[v * 4]) && wts[v * 4] > 128) lowY = Math.min(lowY, pos[v * 3 + 1]);
    let sx = 0, sz = 0, cnt = 0;
    for (let v = 0; v < V; v++) if (set.has(jnt[v * 4]) && wts[v * 4] > 128 && pos[v * 3 + 1] < lowY + 0.06) { sx += pos[v * 3]; sz += pos[v * 3 + 2]; cnt++; }
    rig.chains.push({ root: i, bones, tip: new THREE.Vector3(sx / cnt, lowY, sz / cnt) });
  });
  joints.forEach((e, i) => { if (e.parent >= i) throw new Error(`joint order: ${e.name}`); });
  return rig;
}

/** Joint names the game attaches things to. */
export const BONES = { hips: 'Hips', head: 'Head', mouth: 'Mouth', rightHand: 'RightHand', leftHand: 'LeftHand', leftFoot: 'LeftFoot', rightFoot: 'RightFoot' };

// ───────── forward kinematics and skinning (identity bind rotations: a joint's world rotation Rt[i] is its accumulated world-axis delta) ─────────
/** Joint world positions for per-joint world rotations Rt[] and the hips position. */
export function worldPositions(rig, Rt, hips) {
  const pos = new Array(rig.N);
  for (let i = 0; i < rig.N; i++) {
    const p = rig.joints[i].parent;
    pos[i] = p < 0 ? hips.clone() : rig.joints[i].p.clone().sub(rig.joints[p].p).applyQuaternion(Rt[p]).add(pos[p]);
  }
  return pos;
}
const _m = new THREE.Matrix4();
/** Skin one set of vertices (flat positions in bind pose, joints/weights as in the mesh) with the pose: Float32Array out. */
export function skinVertices(rig, bindPos, jnt, wts, Rt, pos, out = new Float32Array(bindPos.length)) {
  const R = Rt.map((q) => _m.makeRotationFromQuaternion(q).elements.slice()), V = bindPos.length / 3;
  for (let v = 0; v < V; v++) {
    const bx = bindPos[v * 3], by = bindPos[v * 3 + 1], bz = bindPos[v * 3 + 2];
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 4; k++) {
      const w = wts[v * 4 + k]; if (w === 0) continue;
      const i = jnt[v * 4 + k], P = rig.joints[i].p, e = R[i], dx = bx - P.x, dy = by - P.y, dz = bz - P.z, wf = w / 255;
      x += (pos[i].x + e[0] * dx + e[4] * dy + e[8] * dz) * wf; y += (pos[i].y + e[1] * dx + e[5] * dy + e[9] * dz) * wf; z += (pos[i].z + e[2] * dx + e[6] * dy + e[10] * dz) * wf;
    }
    out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
  }
  return out;
}
