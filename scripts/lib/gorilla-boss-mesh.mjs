// Mesh preparation for the Saltwick boss (Node only). The source is a Sketchfab download ("fantasy creature monster gorilla character": really a
// six-armed horned warlord with a snake's tail, 20 unnamed meshes, 204 k triangles, 13 materials / 36 textures, no skeleton):
//   * 12 of the 20 meshes are kept (torso+head, tail+carapace, four claw arms, blade gauntlets, bicep armour, sash, leather, straps, skull);
//     the other 8 are ~130 k triangles of loose chain loops, spikes and rings, dropped;
//   * the tail hangs straight down in the sculpt: it is re-bent into the designed rest curve (rig lib: the tail rears from the waist, lies on
//     the floor and trails back in a lazy S) by carrying every tail vertex along its own tube (rotation-minimising frames on the old and new
//     centre lines), after splitting long edges so the bends stay round;
//   * the blade gauntlets (mesh 4) are turned about the wrist so the blades point forward instead of into the floor;
//   * each part is welded and simplified with meshoptimizer to its triangle budget; the ten colour pictures are packed into one atlas.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readAccessor } from './glb-tools.mjs';
import { RAW_AXIS_X, RAW_WAIST_Y, S, TAIL_LEN, TAIL_RAW_LEN, TAIL_RAW_START, TAIL_STRETCH, buildTailCurve, tailCurve, toM, HUMAN_ARM, PINCERS } from './gorilla-boss-rig.mjs';

/** Parts: sculpt mesh -> part name, picture (texture index in the source) and triangle budgets [full, low]. */
export const PARTS = [
  { mesh: 17, name: 'torso', tex: 20, tris: [5600, 2300] },
  { mesh: 3, name: 'tail', tex: 0, tris: [4200, 1500], select: 'lower' },
  { mesh: 3, name: 'shell', tex: 0, tris: [3000, 900], select: 'upper' },
  { mesh: 0, name: 'pinc_lo_R', tex: 23, tris: [2300, 700] },
  { mesh: 1, name: 'pinc_lo_L', tex: 23, tris: [2300, 700] },
  { mesh: 18, name: 'pinc_hi_R', tex: 30, tris: [2700, 800] },
  { mesh: 2, name: 'pinc_hi_L', tex: 27, tris: [2300, 700] },
  { mesh: 4, name: 'hands', tex: 3, tris: [2600, 600], lockBorder: true },
  { mesh: 5, name: 'flaps', tex: 7, tris: [2200, 400], lockBorder: true },
  { mesh: 14, name: 'sash', tex: 14, tris: [1500, 300], lockBorder: true },
  { mesh: 15, name: 'leather', tex: 17, tris: [3300, 800], lockBorder: true },
  { mesh: 16, name: 'straps', tex: 14, tris: [700, 200], lockBorder: true },
  { mesh: 19, name: 'skull', tex: 32, tris: [800, 200], lockBorder: true },
];
/** Atlas layout (2048 px): [texture index in the source, x, y, size]. */
export const ATLAS = [[0, 0, 0, 1024], [20, 1024, 0, 1024], [3, 0, 1024, 512], [7, 512, 1024, 512], [14, 1024, 1024, 512], [17, 1536, 1024, 512], [23, 0, 1536, 512], [27, 512, 1536, 512], [30, 1024, 1536, 512], [32, 1536, 1536, 512]];

/** Read the kept source meshes into the model frame (x, y up, z forward = -sculpt y; raw units). */
export function readParts(j, bin) {
  const cache = new Map();
  const get = (mi) => {
    let m = cache.get(mi);
    if (m) return m;
    const p = j.meshes[mi].primitives[0];
    const P = readAccessor(j, bin, p.attributes.POSITION).data, N = readAccessor(j, bin, p.attributes.NORMAL).data;
    const uv = readAccessor(j, bin, p.attributes.TEXCOORD_0).data, idx = readAccessor(j, bin, p.indices).data;
    const pos = new Float32Array(P.length), nor = new Float32Array(P.length);
    for (let k = 0; k < P.length; k += 3) { pos[k] = P[k]; pos[k + 1] = P[k + 2]; pos[k + 2] = -P[k + 1]; nor[k] = N[k]; nor[k + 1] = N[k + 2]; nor[k + 2] = -N[k + 1]; }
    m = { pos, nor, uv: Float32Array.from(uv), idx: Uint32Array.from(idx) };
    cache.set(mi, m);
    return m;
  };
  return PARTS.map((pt) => {
    const m = get(pt.mesh);
    if (!pt.select) return { ...pt, ...m };
    // mesh 3 = tail (below y 1900) + the back carapace (above): no triangle crosses the split
    const keep = [];
    for (let t = 0; t < m.idx.length; t += 3) { const up = m.pos[m.idx[t] * 3 + 1] > 1900; if (up === (pt.select === 'upper')) keep.push(m.idx[t], m.idx[t + 1], m.idx[t + 2]); }
    return { ...pt, pos: m.pos, nor: m.nor, uv: m.uv, idx: Uint32Array.from(keep) };
  });
}

/** Drop the vertices a part does not use. */
export function compactPart(pt0) {
  // the sculpt double-sides some parts (every triangle twice, once flipped): keep one of each, the material is double sided anyway
  const seen = new Set(), keep0 = [];
  for (let t = 0; t < pt0.idx.length; t += 3) {
    const a = pt0.idx[t], b = pt0.idx[t + 1], c = pt0.idx[t + 2], k = [a, b, c].sort((x, y) => x - y).join();
    if (seen.has(k)) continue; seen.add(k); keep0.push(a, b, c);
  }
  const pt = { ...pt0, idx: Uint32Array.from(keep0) };
  const map = new Int32Array(pt.pos.length / 3).fill(-1), keep = [];
  const idx = new Uint32Array(pt.idx.length);
  for (let i = 0; i < pt.idx.length; i++) { const v = pt.idx[i]; if (map[v] < 0) { map[v] = keep.length; keep.push(v); } idx[i] = map[v]; }
  const pick = (a, n) => { const o = new Float32Array(keep.length * n); keep.forEach((v, i) => { for (let c = 0; c < n; c++) o[i * n + c] = a[v * n + c]; }); return o; };
  return { ...pt, pos: pick(pt.pos, 3), nor: pick(pt.nor, 3), uv: pick(pt.uv, 2), idx };
}

/** Split every edge longer than maxLen at its midpoint (all triangles sharing it follow, so the mesh stays watertight); repeated until none is. */
export function splitLongEdges(pt, maxLen, rounds = 3) {
  let pos = Array.from(pt.pos), nor = Array.from(pt.nor), uv = Array.from(pt.uv), idx = Array.from(pt.idx);
  for (let r = 0; r < rounds; r++) {
    const mid = new Map();
    const len = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
    const key = (a, b) => (a < b ? a * 4294967296 + b : b * 4294967296 + a);
    let any = false;
    const split = (a, b) => {
      const k = key(a, b); let m = mid.get(k);
      if (m !== undefined) return m;
      if (len(a, b) <= maxLen) { mid.set(k, -1); return -1; }
      m = pos.length / 3; mid.set(k, m); any = true;
      for (let c = 0; c < 3; c++) { pos.push((pos[a * 3 + c] + pos[b * 3 + c]) / 2); }
      const n = [0, 1, 2].map((c) => nor[a * 3 + c] + nor[b * 3 + c]), nl = Math.hypot(...n) || 1; nor.push(n[0] / nl, n[1] / nl, n[2] / nl);
      uv.push((uv[a * 2] + uv[b * 2]) / 2, (uv[a * 2 + 1] + uv[b * 2 + 1]) / 2);
      return m;
    };
    const out = [];
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      const ab = split(a, b), bc = split(b, c), ca = split(c, a);
      const n = (ab >= 0) + (bc >= 0) + (ca >= 0);
      if (n === 0) out.push(a, b, c);
      else if (n === 3) out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      else if (n === 1) { if (ab >= 0) out.push(a, ab, c, ab, b, c); else if (bc >= 0) out.push(b, bc, a, bc, c, a); else out.push(c, ca, b, ca, a, b); }
      else {
        // two split edges: cut the corner shared by them, then the remaining quad
        if (ab < 0) out.push(b, bc, ca, b, ca, a, bc, c, ca);        // bc and ca split; corner c
        else if (bc < 0) out.push(c, ca, ab, c, ab, b, ca, a, ab);   // ca and ab split; corner a
        else out.push(a, ab, bc, a, bc, c, ab, b, bc);               // ab and bc split; corner b
      }
    }
    idx = out;
    if (!any) break;
  }
  return { ...pt, pos: Float32Array.from(pos), nor: Float32Array.from(nor), uv: Float32Array.from(uv), idx: Uint32Array.from(idx) };
}

// ───────── the tail ─────────
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
/** Walk the sculpt's tail from its top ring downwards: ring centres, tangents and radii (raw units). */
export function walkTail(pos) {
  const verts = [];
  for (let i = 0; i < pos.length; i += 3) verts.push(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]));
  const refine = (c, t, gate = 450, slab = 100) => {
    let rad = 0, k = 0;
    for (let it = 0; it < 6; it++) {
      const sum = new THREE.Vector3(); k = 0; rad = 0;
      for (const v of verts) {
        const d = v.clone().sub(c), al = d.dot(t);
        if (Math.abs(al) > slab) continue;
        const pp = d.sub(t.clone().multiplyScalar(al)), l = pp.length();
        if (l > gate) continue;
        sum.add(pp); rad += l; k++;
      }
      if (!k) return null;
      c = c.clone().add(sum.multiplyScalar(1 / k)); rad /= k;
    }
    return { c, rad, k };
  };
  let c = V(TAIL_RAW_START).setY(1500), t = new THREE.Vector3(0, -1, 0);
  const out = []; let arc = 0;
  for (let i = 0; i < 400; i++) {
    const r = refine(c, t); if (!r) break;
    out.push({ c: r.c, rad: r.rad, arc });
    const r2 = refine(r.c.clone().addScaledVector(t, 140), t); if (!r2) break;
    const nt = r2.c.clone().sub(r.c), l = nt.length(); nt.multiplyScalar(1 / l);
    t = t.clone().multiplyScalar(0.4).add(nt.multiplyScalar(0.6)).normalize();
    arc += l; c = r2.c;
  }
  return { samples: out, length: arc };
}

/** Rotation-minimising frames along a polyline of points: { p, T, N, B, s } per point. */
function framesOf(points, n0) {
  const F = [];
  let N = n0.clone();
  for (let i = 0; i < points.length; i++) {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    const T = b.clone().sub(a).normalize();
    N = N.clone().sub(T.clone().multiplyScalar(N.dot(T))).normalize();
    F.push({ p: points[i], T, N, B: new THREE.Vector3().crossVectors(T, N), s: 0 });
  }
  let s = 0; F.forEach((f, i) => { if (i) s += f.p.distanceTo(F[i - 1].p); f.s = s; });
  return F;
}
/** Catmull-Rom resampling of a polyline at roughly `step` spacing. */
function resample(points, step) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const len = curve.getLength(), n = Math.max(2, Math.ceil(len / step));
  return curve.getSpacedPoints(n);
}

/**
 * Re-bend the tail part (raw sculpt units in, metres out): every vertex keeps its position in the local frame of its tube while the tube's centre
 * line is replaced by the designed rest curve (metres) with the length scaled by TAIL_STRETCH.
 */
export function bendTail(pt) {
  const { samples, length } = walkTail(pt.pos);
  if (Math.abs(length - TAIL_RAW_LEN) > 250) throw new Error(`the tail measures ${length.toFixed(0)} raw units, expected ${TAIL_RAW_LEN}`);
  const old = framesOf(resample(samples.map((s) => s.c), 20), new THREE.Vector3(1, 0, 0));
  // extend both ends linearly so the tip and the top cap project cleanly
  const nw0 = tailCurve().map((c) => V(c.p));
  const cur = tailCurve();
  const nwPts = nw0.filter((_, i) => i % 5 === 0 || i === nw0.length - 1);
  const nw = framesOf(resample(nwPts, 0.03), new THREE.Vector3(1, 0, 0));
  // pair old and new frames by arc fraction; the roll about the tube is fixed so the new frame starts like the old one (both start heading down)
  const L0 = old[old.length - 1].s, L1 = nw[nw.length - 1].s;
  const at = (F, f) => {
    const s = f * F[F.length - 1].s;
    let lo = 0, hi = F.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m].s <= s) lo = m; else hi = m; }
    const u = (s - F[lo].s) / ((F[hi].s - F[lo].s) || 1);
    const l = (a, b) => a.clone().lerp(b, u);
    return { p: l(F[lo].p, F[hi].p), T: l(F[lo].T, F[hi].T).normalize(), N: l(F[lo].N, F[hi].N).normalize(), B: l(F[lo].B, F[hi].B).normalize() };
  };
  const roll = pt.roll ?? 0;
  const n = pt.pos.length / 3, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  const qroll = (v, T) => v.applyAxisAngle(T, roll);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3(pt.pos[i * 3], pt.pos[i * 3 + 1], pt.pos[i * 3 + 2]);
    // nearest old point
    let best = 0, bd = 1e18;
    for (let k = 0; k < old.length; k++) { const d = v.distanceToSquared(old[k].p); if (d < bd) { bd = d; best = k; } }
    // refine along the segments around `best` (projection on the tangent line)
    const f0 = old[best], d = v.clone().sub(f0.p), al = d.dot(f0.T);
    const frac = Math.min(1.02, Math.max(-0.02, (f0.s + al) / L0));
    const o = at(old, Math.min(1, Math.max(0, frac))), nwf = at(nw, Math.min(1, Math.max(0, frac)));
    const off = v.clone().sub(o.p);
    const aT = off.dot(o.T), aN = off.dot(o.N), aB = off.dot(o.B);
    const sc = (x) => x * S;
    const tail = (frac < 0 || frac > 1) ? 0 : 0;
    const P1 = nwf.p.clone().addScaledVector(nwf.T, sc(aT) * TAIL_STRETCH).addScaledVector(qroll(nwf.N.clone(), nwf.T), sc(aN)).addScaledVector(qroll(nwf.B.clone(), nwf.T), sc(aB));
    pos[i * 3] = P1.x; pos[i * 3 + 1] = P1.y; pos[i * 3 + 2] = P1.z;
    const nn = new THREE.Vector3(pt.nor[i * 3], pt.nor[i * 3 + 1], pt.nor[i * 3 + 2]);
    const nT = nn.dot(o.T), nN = nn.dot(o.N), nB = nn.dot(o.B);
    const N1 = nwf.T.clone().multiplyScalar(nT).addScaledVector(qroll(nwf.N.clone(), nwf.T), nN).addScaledVector(qroll(nwf.B.clone(), nwf.T), nB).normalize();
    nor[i * 3] = N1.x; nor[i * 3 + 1] = N1.y; nor[i * 3 + 2] = N1.z;
  }
  return { ...pt, pos, nor, samples };
}

/** Turn each blade gauntlet about its wrist so the blade points forward (a little outward, 22 degrees below horizontal). Returns the part in raw units. */
export function poseHands(pt) {
  const pos = Float32Array.from(pt.pos), nor = Float32Array.from(pt.nor);
  const info = {};
  for (const sg of [1, -1]) {
    const verts = []; for (let i = 0; i < pos.length; i += 3) if ((pos[i] - RAW_AXIS_X) * sg > 0) verts.push(i);
    const W = V([RAW_AXIS_X + sg * HUMAN_ARM.wrist[0], HUMAN_ARM.wrist[1], HUMAN_ARM.wrist[2]]);
    // the blade: the vertices farthest from the wrist
    let far = null, fd = 0; for (const i of verts) { const d = W.distanceTo(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2])); if (d > fd) { fd = d; far = new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]); } }
    const cur = far.clone().sub(W).normalize();
    const want = new THREE.Vector3(0.18 * sg, -0.37, 0.91).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(cur, want), M = new THREE.Matrix4().makeRotationFromQuaternion(q);
    for (const i of verts) {
      const p = new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]).sub(W).applyMatrix4(M).add(W); pos[i] = p.x; pos[i + 1] = p.y; pos[i + 2] = p.z;
      const n = new THREE.Vector3(nor[i], nor[i + 1], nor[i + 2]).applyQuaternion(q); nor[i] = n.x; nor[i + 1] = n.y; nor[i + 2] = n.z;
    }
    info[sg] = { tipRaw: far.clone().sub(W).applyMatrix4(M).add(W).toArray(), length: fd };
  }
  return { ...pt, pos, nor, info };
}

/** Raw sculpt units -> metres (in place copy), mirroring nothing. */
export function toMetres(pt) {
  const pos = new Float32Array(pt.pos.length);
  for (let i = 0; i < pos.length; i += 3) { const m = toM(pt.pos[i], pt.pos[i + 1], pt.pos[i + 2]); pos[i] = m[0]; pos[i + 1] = m[1]; pos[i + 2] = m[2]; }
  return { ...pt, pos };
}

/** Weld on position + uv, then simplify with the normals and uvs weighed in down to `tris` triangles. */
export async function simplifyPart(pt, tris, flags = []) {
  await MeshoptSimplifier.ready;
  const key = (i) => [pt.pos[i * 3], pt.pos[i * 3 + 1], pt.pos[i * 3 + 2], pt.uv[i * 2], pt.uv[i * 2 + 1]].map((v) => Math.round(v * 2e4)).join(',');
  const remap = new Int32Array(pt.pos.length / 3), seen = new Map(), P = [], N = [], U = [];
  for (let i = 0; i < pt.pos.length / 3; i++) {
    const k = key(i); let v = seen.get(k);
    if (v === undefined) { v = seen.size; seen.set(k, v); P.push(pt.pos[i * 3], pt.pos[i * 3 + 1], pt.pos[i * 3 + 2]); N.push(pt.nor[i * 3], pt.nor[i * 3 + 1], pt.nor[i * 3 + 2]); U.push(pt.uv[i * 2], pt.uv[i * 2 + 1]); }
    remap[i] = v;
  }
  const idx = new Uint32Array(pt.idx.length); for (let i = 0; i < idx.length; i++) idx[i] = remap[pt.idx[i]];
  const nv = P.length / 3, pos = Float32Array.from(P);
  const attr = new Float32Array(nv * 5); for (let i = 0; i < nv; i++) attr.set([N[i * 3], N[i * 3 + 1], N[i * 3 + 2], U[i * 2], U[i * 2 + 1]], i * 5);
  let sidx = idx;
  // vertices on a uv seam (the same position welded more than once) are locked: collapsing across an island border drags the uvs over the
  // neighbouring island (black chevrons on the armour plates)
  const lock = new Uint8Array(nv), byPos = new Map();
  for (let i = 0; i < nv; i++) { const k = `${Math.round(pos[i * 3] * 2e4)},${Math.round(pos[i * 3 + 1] * 2e4)},${Math.round(pos[i * 3 + 2] * 2e4)}`; const a = byPos.get(k); if (a) a.push(i); else byPos.set(k, [i]); }
  for (const a of byPos.values()) if (a.length > 1) for (const i of a) lock[i] = 1;
  if (idx.length / 3 > tris) {
    [sidx] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, 5, [1, 1, 1, 0.6, 0.6], lock, tris * 3, 0.6, flags);
    if (sidx.length > tris * 3 * 1.25) [sidx] = MeshoptSimplifier.simplifySloppy(sidx, pos, 3, null, tris * 3, 0.3);
  }
  const used = new Map(), oP = [], oN = [], oU = [], oI = [];
  for (let k = 0; k < sidx.length; k++) {
    const v = sidx[k]; let o = used.get(v);
    if (o === undefined) { o = used.size; used.set(v, o); oP.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); oN.push(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]); oU.push(U[v * 2], U[v * 2 + 1]); }
    oI.push(o);
  }
  return { ...pt, pos: Float32Array.from(oP), nor: Float32Array.from(oN), uv: Float32Array.from(oU), idx: Uint32Array.from(oI) };
}

// ───────── the atlas ─────────
function ffmpegPath() {
  const ff = process.env.FFMPEG || spawnSync('python3', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  if (!ff || !fs.existsSync(ff)) throw new Error('ffmpeg not found (set FFMPEG=/path/to/ffmpeg): the pictures have to be decoded and shrunk');
  return ff;
}
/** Pack the source colour pictures into one 2048 px atlas; returns { rgba: Buffer(2048*2048*4), jpg: Buffer }. `lift` brightens the very dark skin. */
export function buildAtlas(j, bin, size = 2048, lift = {}) {
  const ff = ffmpegPath(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gboss-'));
  const k = size / 2048;
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) rgba[i * 4 + 3] = 255;
  const alphaStats = {};
  for (const [tex, x0, y0, cell] of ATLAS) {
    const im = j.images[j.textures[tex].source], bv = j.bufferViews[im.bufferView];
    const f = path.join(dir, `t${tex}.${im.mimeType === 'image/png' ? 'png' : 'jpg'}`), o = path.join(dir, `t${tex}.rgba`), c = Math.round(cell * k);
    fs.writeFileSync(f, bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength));
    const r = spawnSync(ff, ['-v', 'error', '-y', '-i', f, '-vf', `scale=${c}:${c}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgba', o]);
    if (r.status !== 0) throw new Error('ffmpeg failed on texture ' + tex);
    const d = fs.readFileSync(o), g = lift[tex] ?? 1;
    // transparent texels (PNG alpha under 128) take the colour of the nearest opaque texels: grown outwards a few texels, so no dark halos at the
    // island borders and in the lower mip levels
    const mask = new Uint8Array(c * c);
    for (let i = 0; i < c * c; i++) mask[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
    let transparent = 0; for (let i = 0; i < c * c; i++) if (!mask[i]) transparent++;
    if (transparent) {
      for (let pass = 0; pass < 10; pass++) {
        const grow = [];
        for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) {
          const i = y * c + x; if (mask[i]) continue;
          let r = 0, g2 = 0, b2 = 0, n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= c || yy >= c) continue; const k = yy * c + xx; if (mask[k]) { r += d[k * 4]; g2 += d[k * 4 + 1]; b2 += d[k * 4 + 2]; n++; } }
          if (n) grow.push(i, r / n, g2 / n, b2 / n);
        }
        for (let q = 0; q < grow.length; q += 4) { const i = grow[q]; d[i * 4] = grow[q + 1]; d[i * 4 + 1] = grow[q + 2]; d[i * 4 + 2] = grow[q + 3]; mask[i] = 1; }
        if (!grow.length) break;
      }
    }
    alphaStats[tex] = +(transparent / (c * c)).toFixed(3);
    for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) {
      const p = (y * c + x) * 4, q = ((Math.round(y0 * k) + y) * size + Math.round(x0 * k) + x) * 4;
      for (let ch = 0; ch < 3; ch++) rgba[q + ch] = Math.min(255, Math.round(255 * Math.pow(d[p + ch] / 255, 1 / g)));
    }
  }
  const raw = path.join(dir, 'atlas.rgba'), out = path.join(dir, 'atlas.jpg');
  fs.writeFileSync(raw, rgba);
  const r = spawnSync(ff, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${size}x${size}`, '-i', raw, '-q:v', '3', '-map_metadata', '-1', out]);
  const jpg = r.status === 0 ? fs.readFileSync(out) : null;
  fs.rmSync(dir, { recursive: true, force: true });
  if (!jpg) throw new Error('ffmpeg failed to encode the atlas');
  return { rgba, jpg, alphaStats };
}
/** Remap a part's uvs into its atlas cell (a margin keeps the mip levels from bleeding into the neighbours). */
export function atlasUv(pt, size = 2048) {
  const cell = ATLAS.find((a) => a[0] === pt.tex); if (!cell) throw new Error('texture not in the atlas: ' + pt.tex);
  const k = size / 2048, [, x0, y0, c] = cell, m = 3 / (c * k);
  const uv = new Float32Array(pt.uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    const u = Math.min(1, Math.max(0, pt.uv[i])), v = Math.min(1, Math.max(0, pt.uv[i + 1]));
    // glTF v runs down from the top of the picture; the source uvs are already glTF ones
    uv[i] = (x0 + c * (m + u * (1 - 2 * m))) / 2048; uv[i + 1] = (y0 + c * (m + v * (1 - 2 * m))) / 2048;
  }
  return { ...pt, uv };
}

/** The measured claw frames of the four claw arms, from the +x claw meshes (raw units, torso-relative x): { lo|hi: { base, tip, open (unit, +x), hinge } }. */
export function measureClaw(pt, wrist, tip, sg) {
  const pts = [];
  for (let i = 0; i < pt.pos.length; i += 3) { const x = pt.pos[i] * sg; if (x > wrist[0] - 130) pts.push(new THREE.Vector3(pt.pos[i], pt.pos[i + 1], pt.pos[i + 2])); }
  const axis = V(tip).sub(V(wrist)); axis.x *= sg; // tip/wrist are given for +x; the part is on side sg
  return { n: pts.length, axis };
}
