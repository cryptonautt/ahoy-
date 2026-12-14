// Hand-authored poses for a skeleton, baked into clips (Node only). A pose is a set of WORLD-space rotation deltas per bone (applied on top of
// the bone's rest world rotation) plus a translation of the root bone; the solver turns that into local rotations down the hierarchy exactly like
// scripts/lib/retarget.mjs does, and can report any bone's world position, so a pose can be tuned against the ground (feet, haunches, paws).
import * as THREE from 'three';
import { nodeLocal, orderOf, parentsOf, quatOf, restWorlds } from './glb-tools.mjs';

export function makeSolver(j, rootBone) {
  const nodes = j.nodes, parent = parentsOf(nodes), order = orderOf(nodes), rest = restWorlds(nodes);
  const idx = new Map(); nodes.forEach((n, i) => { if (n.name) idx.set(n.name, i); });
  const locals = nodes.map(n => nodeLocal(n));
  const restQ = nodes.map((_, i) => quatOf(rest[i]));
  const rootI = idx.get(rootBone);
  /**
   * pose = { root: [dx, dy, dz] (world units), rot: { boneName: { x, y, z } degrees: world-axis rotations, applied z, then x, then y } }.
   * Returns { M: world matrices, local: Map(node -> local Quaternion) for the bones the pose rotates, T: root local translation }.
   */
  function solve(pose) {
    const Rw = new Array(nodes.length), M = new Array(nodes.length), local = new Map();
    let rootT = null;
    for (const i of order) {
      const p = parent[i], pq = p < 0 ? new THREE.Quaternion() : Rw[p];
      const name = nodes[i].name, r = pose.rot?.[name];
      let q = locals[i].q.clone(), t = locals[i].t.clone();
      if (r) {
        const D = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0)).clone();
        const qz = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (r.z ?? 0) * Math.PI / 180);
        const qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (r.x ?? 0) * Math.PI / 180);
        const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (r.y ?? 0) * Math.PI / 180);
        D.premultiply(qz).premultiply(qx).premultiply(qy);
        const Rd = D.multiply(restQ[i]);
        q = pq.clone().invert().multiply(Rd);
        local.set(i, q.clone());
        Rw[i] = Rd;
      } else Rw[i] = pq.clone().multiply(q);
      if (i === rootI && pose.root) {
        const dP = new THREE.Vector3(...pose.root);
        t = t.clone().add(dP.applyQuaternion(pq.clone().invert()));
        rootT = t.clone();
      }
      M[i] = (p < 0 ? new THREE.Matrix4() : M[p]).clone().multiply(new THREE.Matrix4().compose(t, q, locals[i].s));
    }
    return { M, local, rootT };
  }
  const pos = (sol, name) => new THREE.Vector3().setFromMatrixPosition(sol.M[idx.get(name)]);
  return { solve, pos, idx, nodes, rootI };
}

/** Sample pose(t) at `fps` for `duration` seconds into tracks of the same shape retarget() produces ({ node, path, times, values }). */
export function bakePose(solver, poseAt, duration, fps, loop = false) {
  const tracks = new Map();
  const frames = Math.round(duration * fps);
  for (let f = 0; f <= frames; f++) {
    const t = f / fps, sol = solver.solve(poseAt(Math.min(t, duration)));
    for (const [i, q] of sol.local) {
      const k = i + 'r'; if (!tracks.has(k)) tracks.set(k, { node: i, path: 'rotation', times: [], values: [] });
      const tr = tracks.get(k); tr.times.push(t); tr.values.push(q.x, q.y, q.z, q.w);
    }
    if (sol.rootT) {
      const k = solver.rootI + 't'; if (!tracks.has(k)) tracks.set(k, { node: solver.rootI, path: 'translation', times: [], values: [] });
      const tr = tracks.get(k); tr.times.push(t); tr.values.push(sol.rootT.x, sol.rootT.y, sol.rootT.z);
    }
  }
  return [...tracks.values()];
}
