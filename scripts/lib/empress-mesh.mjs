// Empress mesh preparation (Node only): merge the twelve ~65 k-vertex pieces of the scan (one sculpt, one material), weld them on
// position + uv, and simplify with meshoptimizer (normals and uvs weighed in) to a target triangle count. Returns plain arrays in the scan's
// own units and axes (the figure already faces +Z with her feet / hem toward -Y).
import { MeshoptSimplifier } from 'meshoptimizer';
import { readAccessor } from './glb-tools.mjs';

export async function prepareEmpress(j, bin, { targetTris = 36000 } = {}) {
  const P = [], N = [], U = [], I = [];
  for (const m of j.meshes) {
    const p = m.primitives[0], base = P.length / 3;
    const pos = readAccessor(j, bin, p.attributes.POSITION).data, nor = readAccessor(j, bin, p.attributes.NORMAL).data, uv = readAccessor(j, bin, p.attributes.TEXCOORD_0).data, idx = readAccessor(j, bin, p.indices).data;
    for (let i = 0; i < pos.length; i++) { P.push(pos[i]); N.push(nor[i]); }
    for (let i = 0; i < uv.length; i++) U.push(uv[i]);
    for (let i = 0; i < idx.length; i++) I.push(idx[i] + base);
  }
  const key = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], U[i * 2], U[i * 2 + 1]].map(v => Math.round(v * 1e5)).join(',');
  const remap = new Int32Array(P.length / 3), seen = new Map();
  let nv = 0; const wP = [], wN = [], wU = [];
  for (let i = 0; i < P.length / 3; i++) {
    const k = key(i); let v = seen.get(k);
    if (v === undefined) { v = nv++; seen.set(k, v); wP.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); wN.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]); wU.push(U[i * 2], U[i * 2 + 1]); }
    remap[i] = v;
  }
  const idx = new Uint32Array(I.length); for (let i = 0; i < I.length; i++) idx[i] = remap[I[i]];
  const pos = Float32Array.from(wP), nor = Float32Array.from(wN), uv = Float32Array.from(wU);
  const welded = { vertices: nv, triangles: idx.length / 3 };
  await MeshoptSimplifier.ready;
  const attr = new Float32Array(nv * 5);
  for (let i = 0; i < nv; i++) { attr.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], uv[i * 2], uv[i * 2 + 1]], i * 5); }
  let [sidx, err] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, 5, [1, 1, 1, 0.5, 0.5], null, Math.max(targetTris * 3, 0), 0.5, []);
  if (sidx.length > targetTris * 3 * 1.2) [sidx, err] = MeshoptSimplifier.simplifySloppy(sidx, pos, 3, null, targetTris * 3, 0.2);
  const used = new Map(), oP = [], oN = [], oU = [], oI = [];
  for (let k = 0; k < sidx.length; k++) {
    const v = sidx[k]; let o = used.get(v);
    if (o === undefined) { o = used.size; used.set(v, o); oP.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); oN.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); oU.push(uv[v * 2], uv[v * 2 + 1]); }
    oI.push(o);
  }
  return { pos: Float32Array.from(oP), nor: Float32Array.from(oN), uv: Float32Array.from(oU), idx: Uint32Array.from(oI), error: err, welded };
}
