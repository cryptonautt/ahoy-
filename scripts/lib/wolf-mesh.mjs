// Wolf mesh preparation (Node only): merge the five pieces of the scan, weld them, turn the body to face +Z with the feet on y = 0,
// simplify it (meshoptimizer, normals and UVs weighed in) and hand back plain arrays: positions, normals, uv0, indices.
import { MeshoptSimplifier } from 'meshoptimizer';
import { readAccessor } from './glb-tools.mjs';

/** The scan stands diagonal to its axes: this turn about +Y (rad) puts its spine along +Z (found by principal axes of the torso). */
export const WOLF_YAW = 35.6 * Math.PI / 180;

export async function prepareWolf(j, bin, { targetTris = 30000, scale = 1 } = {}) {
  const P = [], N = [], U = [], I = [];
  for (const m of j.meshes) {
    const p = m.primitives[0], base = P.length / 3;
    const pos = readAccessor(j, bin, p.attributes.POSITION).data, nor = readAccessor(j, bin, p.attributes.NORMAL).data, uv = readAccessor(j, bin, p.attributes.TEXCOORD_0).data, idx = readAccessor(j, bin, p.indices).data;
    for (let i = 0; i < pos.length; i++) { P.push(pos[i]); N.push(nor[i]); }
    for (let i = 0; i < uv.length; i++) U.push(uv[i]);
    for (let i = 0; i < idx.length; i++) I.push(idx[i] + base);
  }
  // weld vertices that share position and uv (the pieces were cut at 65 532 vertices)
  const key = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], U[i * 2], U[i * 2 + 1]].map(v => Math.round(v * 1e5)).join(',');
  const remap = new Int32Array(P.length / 3), seen = new Map();
  let nv = 0; const wP = [], wN = [], wU = [];
  for (let i = 0; i < P.length / 3; i++) {
    const k = key(i); let v = seen.get(k);
    if (v === undefined) { v = nv++; seen.set(k, v); wP.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); wN.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]); wU.push(U[i * 2], U[i * 2 + 1]); }
    remap[i] = v;
  }
  let idx = new Uint32Array(I.length); for (let i = 0; i < I.length; i++) idx[i] = remap[I[i]];
  // rotate and ground
  const c = Math.cos(WOLF_YAW), s = Math.sin(WOLF_YAW);
  const pos = new Float32Array(wP.length), nor = new Float32Array(wN.length);
  for (let i = 0; i < nv; i++) {
    const x = wP[i * 3], y = wP[i * 3 + 1], z = wP[i * 3 + 2];
    pos[i * 3] = (x * c + z * s) * scale; pos[i * 3 + 1] = y * scale; pos[i * 3 + 2] = (-x * s + z * c) * scale;
    const nx = wN[i * 3], ny = wN[i * 3 + 1], nz = wN[i * 3 + 2];
    nor[i * 3] = nx * c + nz * s; nor[i * 3 + 1] = ny; nor[i * 3 + 2] = -nx * s + nz * c;
  }
  let minY = 1e9; for (let i = 0; i < nv; i++) minY = Math.min(minY, pos[i * 3 + 1]);
  for (let i = 0; i < nv; i++) pos[i * 3 + 1] -= minY;
  if (!targetTris) return { pos, nor, uv: Float32Array.from(wU), idx, error: 0, minY, welded: nv };
  await MeshoptSimplifier.ready;
  const uv = Float32Array.from(wU);
  const attr = new Float32Array(nv * 5); for (let i = 0; i < nv; i++) { attr.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]], i * 5); attr[i * 5 + 3] = uv[i * 2]; attr[i * 5 + 4] = uv[i * 2 + 1]; }
  // The scan is ~19 000 loose fur clumps, so edge collapse alone stalls near 120 000 triangles: collapse what it can (keeps the UV
  // islands intact), then cluster the rest down to the target (shape error about 1 % of the body length).
  const [mid] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, 5, [1, 1, 1, 0.6, 0.6], null, Math.min(idx.length, targetTris * 3 * 4), 0.6, []);
  const [sidx, err] = mid.length > targetTris * 3 ? MeshoptSimplifier.simplifySloppy(mid, pos, 3, null, targetTris * 3, 0.2) : [mid, 0];
  // compact
  const used = new Map(), oP = [], oN = [], oU = [], oI = [];
  for (let k = 0; k < sidx.length; k++) {
    const v = sidx[k]; let o = used.get(v);
    if (o === undefined) { o = used.size; used.set(v, o); oP.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); oN.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); oU.push(uv[v * 2], uv[v * 2 + 1]); }
    oI.push(o);
  }
  return { pos: Float32Array.from(oP), nor: Float32Array.from(oN), uv: Float32Array.from(oU), idx: Uint32Array.from(oI), error: err, minY, welded: nv };
}
