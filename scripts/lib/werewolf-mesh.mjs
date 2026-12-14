// Werewolf mesh preparation (Node only): simplification of the merged skinned mesh with meshoptimizer (normals and uvs weighed in) to a target triangle
// count, keeping a map to the source vertices so the skin weights come along; and the removal of triangles that would stretch into sheets in the clips.
import { MeshoptSimplifier } from 'meshoptimizer';
import { skinVertices } from './werewolf-rig.mjs';

/** Returns { idx, keep } where keep[i] is the source vertex of output vertex i. */
export async function simplifyMesh(m, targetTris) {
  await MeshoptSimplifier.ready;
  const nv = m.pos.length / 3, attr = new Float32Array(nv * 5);
  for (let i = 0; i < nv; i++) attr.set([m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2], m.uv[i * 2], m.uv[i * 2 + 1]], i * 5);
  let [sidx] = MeshoptSimplifier.simplifyWithAttributes(m.idx, m.pos, 3, attr, 5, [1, 1, 1, 0.5, 0.5], null, targetTris * 3, 0.5, []);
  if (sidx.length > targetTris * 3 * 1.2) [sidx] = MeshoptSimplifier.simplifySloppy(sidx, m.pos, 3, null, targetTris * 3, 0.2);
  return compact(sidx, nv);
}
/** Keep only the used vertices of an index list, in first-use order. */
export function compact(idx, nv) {
  const map = new Int32Array(nv).fill(-1), keep = [], out = new Uint32Array(idx.length);
  for (let k = 0; k < idx.length; k++) { const v = idx[k]; if (map[v] < 0) { map[v] = keep.length; keep.push(v); } out[k] = map[v]; }
  return { idx: out, keep };
}

export const STRETCH_M = 0.7;
/**
 * Triangles whose edge grows by more than STRETCH_M metres (and 2.5x) in any sampled frame of any clip are dropped (a welded bridge between two limbs).
 * `mesh` = { pos, jnt, wts, idx } of the variant being built; clips carry worlds[f] = { Rt, pos } per frame.
 */
export function cullStretched(rig, mesh, clips, step = 4) {
  const V = mesh.pos.length / 3, T = mesh.idx.length / 3, bad = new Uint8Array(T), P = new Float32Array(V * 3);
  const len = (A, a, b) => Math.hypot(A[a * 3] - A[b * 3], A[a * 3 + 1] - A[b * 3 + 1], A[a * 3 + 2] - A[b * 3 + 2]);
  for (const clip of Object.values(clips)) {
    for (let f = 0; f < clip.n; f += step) {
      const w = clip.worlds[f];
      skinVertices(rig, mesh.pos, mesh.jnt, mesh.wts, w.Rt, w.pos, P);
      for (let t = 0; t < T; t++) {
        if (bad[t]) continue;
        for (let e = 0; e < 3; e++) { const a = mesh.idx[t * 3 + e], b = mesh.idx[t * 3 + (e + 1) % 3], l0 = len(mesh.pos, a, b), l1 = len(P, a, b); if (l1 - l0 > STRETCH_M && l1 / Math.max(l0, 1e-4) > 2.5) bad[t] = 1; }
      }
    }
  }
  const idx = []; for (let t = 0; t < T; t++) if (!bad[t]) idx.push(mesh.idx[t * 3], mesh.idx[t * 3 + 1], mesh.idx[t * 3 + 2]);
  return { idx: Uint32Array.from(idx), dropped: bad.reduce((a, b) => a + b, 0) };
}
