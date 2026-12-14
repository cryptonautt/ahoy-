#!/usr/bin/env node
// Offline gait baker (Node only, no dependencies). Reads two motion-capture clips and writes the retargeting tables
//   packages/client/src/world/characters/gait-data.ts
// Run from the repo root:   node scripts/bake-gait.mjs [--walk path/to/mr_man_walking.glb] [--run path/to/low_poly_pirate_rigged_model.glb] [--check]
// Defaults: ./mr_man_walking.glb and ./Fast Run.fbx (a Mixamo download; a .glb run clip such as low_poly_pirate_rigged_model.glb also works).
// The source files are git-excluded; only the motion tables are committed, the meshes are never copied.
// It is deterministic (no clock, no randomness): the output header carries a fixed bake date, so running it twice gives
// an identical file. `--check` re-bakes in memory and fails if the committed gait-data.ts differs.
//
// Method. Parse the GLB container (JSON chunk + BIN chunk), evaluate the node hierarchy with the animation tracks at
// dense uniform times (linear translation / scale, slerp rotation) and take world-space joint positions and
// orientations. A character frame is derived from the joints (x = character's left, y = up, z = forward = x × y).
// Everything is expressed per cycle phase in units of leg length L (hip joint to ankle, thigh + shin), so any
// skeleton retargets by proportion: pelvis height / sway / bob, pelvis + chest + head rotation (world-axis deltas from
// the cycle mean), each foot (ankle position in the root frame, foot pitch, knee pole direction, ground contact),
// each arm (swing, abduction, elbow flexion). Left foot strike is shifted to phase 0, then the tables are made exactly
// left/right symmetric by averaging with the half-cycle-shifted mirror.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FbxClip } from './lib/fbx-clip.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'packages/client/src/world/characters/gait-data.ts');
const BAKE_DATE = '2026-12-12';
const args = process.argv.slice(2);
const argv = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const WALK_FILE = path.resolve(argv('--walk', path.join(ROOT, 'mr_man_walking.glb')));
const RUN_FILE = path.resolve(argv('--run', path.join(ROOT, 'Fast Run.fbx')));

// ───────── tiny linear algebra (column-major 4x4 like glTF; vectors are [x,y,z]) ─────────
const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
function trs(t, q, s) {
  const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
const pos = (m) => [m[12], m[13], m[14]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => scl(a, 1 / (len(a) || 1));
const lerp = (a, b, t) => a + (b - a) * t;
function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb = d < 0 ? b.map((v) => -v) : b; d = Math.abs(d);
  if (d > 0.9995) { const r = a.map((v, i) => lerp(v, bb[i], t)); const n = Math.hypot(...r); return r.map((v) => v / n); }
  const th = Math.acos(d), s = Math.sin(th), w1 = Math.sin((1 - t) * th) / s, w2 = Math.sin(t * th) / s;
  return a.map((v, i) => v * w1 + bb[i] * w2);
}
// 3x3 rotation as row-major [r00 r01 r02, r10 ...] helpers.
const rotOf = (m) => { // orthonormal rotation from a world matrix (strip scale), row-major 3x3
  const c0 = nrm([m[0], m[1], m[2]]), c1 = nrm([m[4], m[5], m[6]]), c2 = nrm([m[8], m[9], m[10]]);
  return [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]];
};
const m3mul = (a, b) => { const o = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return o; };
const m3t = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
/** Chordal mean of rotations: orthonormalise the summed matrix (Gram-Schmidt). */
function m3mean(list) {
  const s = new Array(9).fill(0); for (const m of list) for (let i = 0; i < 9; i++) s[i] += m[i];
  let c0 = nrm([s[0], s[3], s[6]]), c1 = [s[1], s[4], s[7]]; c1 = nrm(sub(c1, scl(c0, dot(c0, c1)))); const c2 = cross(c0, c1);
  return [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]];
}
/** three.js Euler 'XYZ' from a row-major rotation matrix. */
function eulerXYZ(m) {
  const y = Math.asin(Math.max(-1, Math.min(1, m[2])));
  if (Math.abs(m[2]) < 0.9999999) return [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])];
  return [Math.atan2(m[7], m[4]), y, 0];
}
const basisM3 = (bx, by, bz) => [bx[0], by[0], bz[0], bx[1], by[1], bz[1], bx[2], by[2], bz[2]]; // columns = char axes in world
const toChar = (B, v) => [dot(B.x, v), dot(B.y, v), dot(B.z, v)];

// ───────── GLB ─────────
function loadGlb(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  let o = 12, json = null, bin = null;
  while (o < b.length) {
    const l = b.readUInt32LE(o), t = b.readUInt32LE(o + 4), d = b.subarray(o + 8, o + 8 + l);
    if (t === 0x4e4f534a) json = JSON.parse(d.toString('utf8')); else if (t === 0x004e4942) bin = d;
    o += 8 + l;
  }
  return { json, bin };
}
function accessor(g, i) {
  const a = g.json.accessors[i], bv = g.json.bufferViews[a.bufferView];
  const comps = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
  if (a.componentType !== 5126) throw new Error('only float accessors are used by the animation');
  const stride = bv.byteStride || comps * 4, base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const out = [];
  for (let k = 0; k < a.count; k++) { const r = []; for (let c = 0; c < comps; c++) r.push(g.bin.readFloatLE(base + k * stride + c * 4)); out.push(comps === 1 ? r[0] : r); }
  return out;
}
class Clip {
  constructor(file) {
    const g = loadGlb(file); this.g = g; const j = g.json;
    this.nodes = j.nodes; this.parent = new Array(j.nodes.length).fill(-1);
    j.nodes.forEach((n, i) => (n.children || []).forEach((c) => { this.parent[c] = i; }));
    this.tracks = new Map();
    const an = j.animations[0]; this.duration = 0;
    for (const ch of an.channels) {
      const s = an.samplers[ch.sampler]; if ((s.interpolation || 'LINEAR') === 'CUBICSPLINE') throw new Error('cubic spline not supported');
      const times = accessor(g, s.input), vals = accessor(g, s.output);
      this.duration = Math.max(this.duration, times[times.length - 1]);
      const e = this.tracks.get(ch.target.node) || {}; e[ch.target.path] = { times, vals, step: s.interpolation === 'STEP' }; this.tracks.set(ch.target.node, e);
    }
    this.byName = new Map(j.nodes.map((n, i) => [n.name, i]));
  }
  find(re) { const i = this.nodes.findIndex((n) => re.test(n.name)); if (i < 0) throw new Error(`joint ${re} not found`); return i; }
  static sampleTrack(tr, t, quat) {
    const { times, vals } = tr; const n = times.length;
    if (t <= times[0]) return vals[0]; if (t >= times[n - 1]) return vals[n - 1];
    let k = 0; while (times[k + 1] < t) k++;
    const f = (t - times[k]) / (times[k + 1] - times[k]);
    if (tr.step) return vals[k];
    return quat ? slerp(vals[k], vals[k + 1], f) : vals[k].map((v, i) => lerp(v, vals[k + 1][i], f));
  }
  local(i, t) {
    const n = this.nodes[i], tk = this.tracks.get(i) || {};
    if (n.matrix && !tk.translation && !tk.rotation && !tk.scale) return n.matrix.slice();
    const T = tk.translation ? Clip.sampleTrack(tk.translation, t) : n.translation || [0, 0, 0];
    const R = tk.rotation ? Clip.sampleTrack(tk.rotation, t, true) : n.rotation || [0, 0, 0, 1];
    const S = tk.scale ? Clip.sampleTrack(tk.scale, t) : n.scale || [1, 1, 1];
    return trs(T, R, S);
  }
  /** World matrices of every node at time t. */
  world(t) {
    const W = new Array(this.nodes.length); const done = new Array(this.nodes.length).fill(false);
    const get = (i) => { if (done[i]) return W[i]; const p = this.parent[i]; const l = this.local(i, t); W[i] = p < 0 ? l : mul(get(p), l); done[i] = true; return W[i]; };
    for (let i = 0; i < this.nodes.length; i++) get(i);
    return W;
  }
}

// ───────── per-rig joint maps ─────────
const RIGS = {
  mixamo: {
    hips: /mixamorig:Hips/, chest: /mixamorig:Spine2/, neck: /mixamorig:Neck/, head: /mixamorig:Head_/,
    L: { hip: /mixamorig:LeftUpLeg/, knee: /mixamorig:LeftLeg/, ankle: /mixamorig:LeftFoot/, toe: /mixamorig:LeftToeBase/, sh: /mixamorig:LeftArm/, el: /mixamorig:LeftForeArm/, wr: /mixamorig:LeftHand_/ },
    R: { hip: /mixamorig:RightUpLeg/, knee: /mixamorig:RightLeg/, ankle: /mixamorig:RightFoot/, toe: /mixamorig:RightToeBase/, sh: /mixamorig:RightArm/, el: /mixamorig:RightForeArm/, wr: /mixamorig:RightHand_/ },
  },
  // Mixamo FBX downloads: exact bone names without the glTF colon / suffix.
  mixamofbx: {
    hips: /^mixamorigHips$/, chest: /^mixamorigSpine2$/, neck: /^mixamorigNeck$/, head: /^mixamorigHead$/,
    L: { hip: /^mixamorigLeftUpLeg$/, knee: /^mixamorigLeftLeg$/, ankle: /^mixamorigLeftFoot$/, toe: /^mixamorigLeftToeBase$/, sh: /^mixamorigLeftArm$/, el: /^mixamorigLeftForeArm$/, wr: /^mixamorigLeftHand$/ },
    R: { hip: /^mixamorigRightUpLeg$/, knee: /^mixamorigRightLeg$/, ankle: /^mixamorigRightFoot$/, toe: /^mixamorigRightToeBase$/, sh: /^mixamorigRightArm$/, el: /^mixamorigRightForeArm$/, wr: /^mixamorigRightHand$/ },
  },
  pirate: {
    hips: /^spine_01/, chest: /^spine\.002_03|^chest_04/, neck: /^chest_04/, head: /^head_06/,
    L: { hip: /^thigh\.L/, knee: /^shin\.L/, ankle: /^foot\.L/, toe: /^toe\.L_0/, sh: /^upper_arm\.L/, el: /^forearm\.L/, wr: /^hand\.L/ },
    R: { hip: /^thigh\.R/, knee: /^shin\.R/, ankle: /^foot\.R/, toe: /^toe\.R_0/, sh: /^upper_arm\.R/, el: /^forearm\.R/, wr: /^hand\.R/ },
  },
};

/** Raw per-time samples in the character frame. */
function capture(clip, rig, count) {
  const J = {}; for (const k of ['hips', 'chest', 'neck', 'head']) J[k] = clip.find(rig[k]);
  for (const s of ['L', 'R']) for (const k of Object.keys(rig[s])) J[s + k] = clip.find(rig[s][k]);
  // Character frame from the first sample: left = (left hip - right hip); up = pelvis -> head; forward = left x up.
  const W0 = clip.world(0);
  // Both files are Sketchfab exports (glTF is Y-up), so world +Y is the vertical; assert the head is above the hips.
  const up0 = [0, 1, 0];
  if (pos(W0[J.head])[1] <= pos(W0[J.hips])[1]) throw new Error('clip is not Y-up');
  let left = sub(pos(W0[J.Lhip]), pos(W0[J.Rhip])); left = nrm(sub(left, scl(up0, dot(left, up0))));
  const B = { x: left, y: up0, z: cross(left, up0) };
  const frames = [];
  for (let k = 0; k < count; k++) {
    const t = (k / count) * clip.duration, W = clip.world(t), P = {};
    for (const key of Object.keys(J)) P[key] = toChar(B, pos(W[J[key]]));
    P.R_hips = rotOf(W[J.hips]); P.R_chest = rotOf(W[J.chest]); P.R_head = rotOf(W[J.head]);
    const Bm = basisM3(B.x, B.y, B.z);
    for (const key of ['R_hips', 'R_chest', 'R_head']) P[key] = m3mul(m3t(Bm), m3mul(P[key], Bm)); // into the char frame
    frames.push(P);
  }
  return { frames, J };
}

// ───────── periodic helpers ─────────
const wrap = (i, n) => ((i % n) + n) % n;
/** Catmull-Rom (uniform) on a periodic array. */
function cr(arr, u) {
  const n = arr.length, x = u * n, i = Math.floor(x), f = x - i;
  const p0 = arr[wrap(i - 1, n)], p1 = arr[wrap(i, n)], p2 = arr[wrap(i + 1, n)], p3 = arr[wrap(i + 2, n)];
  return 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
}
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const resample = (arr, n, shift = 0) => Array.from({ length: n }, (_, k) => cr(arr, (k / n + shift) % 1));
const smooth = (x) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
/** Unwrap an angle series. */
function unwrapAng(a) { const o = [a[0]]; for (let i = 1; i < a.length; i++) { let d = a[i] - a[i - 1]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; o.push(o[i - 1] + d); } return o; }

// ───────── analysis ─────────
const DENSE = 240;
function analyse(file, rigName, N, label) {
  const clip = file.endsWith('.fbx') ? new FbxClip(file) : new Clip(file), rig = RIGS[rigName];
  const { frames: F } = capture(clip, rig, DENSE);
  const T = clip.duration, dt = T / DENSE;
  // Leg length L: thigh + shin, averaged over time and legs.
  const L = mean(F.flatMap((f) => ['L', 'R'].map((s) => len(sub(f[s + 'hip'], f[s + 'knee'])) + len(sub(f[s + 'knee'], f[s + 'ankle'])))));
  const hipMid = F.map((f) => scl(add(f.Lhip, f.Rhip), 0.5));
  // Pelvis drift (root motion): linear fit of the horizontal position over the cycle (closed loop: end - start).
  const drift = [0, 1, 2].map((a) => { const xs = hipMid.map((p) => p[a]); const n = xs.length; let sx = 0, sy = 0, sxx = 0, sxy = 0; for (let i = 0; i < n; i++) { const t = i * dt; sx += t; sy += xs[i]; sxx += t * t; sxy += t * xs[i]; } return (n * sxy - sx * sy) / (n * sxx - sx * sx); });
  drift[1] = 0; // no vertical drift
  // Root frame: pelvis path = P0 + drift t, so anything periodic remains periodic.
  const t_ = (i) => i * dt;
  const rootRel = (v, i) => sub(v, scl(drift, t_(i)));
  const mid0 = [mean(hipMid.map((p, i) => rootRel(p, i)[0])), 0, mean(hipMid.map((p, i) => rootRel(p, i)[2]))];
  const ankleMinY = Math.min(...F.flatMap((f) => [f.Lankle[1], f.Rankle[1]]));
  const hwData = mean(F.map((f) => Math.abs(f.Lhip[0] - f.Rhip[0]) / 2));
  const per = { L: {}, R: {} };
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? 1 : -1;
    const ank = F.map((f, i) => rootRel(f[s + 'ankle'], i)), toe = F.map((f, i) => rootRel(f[s + 'toe'], i));
    const knee = F.map((f, i) => rootRel(f[s + 'knee'], i)), hip = F.map((f, i) => rootRel(f[s + 'hip'], i));
    per[s].fx = ank.map((p) => ((p[0] - mid0[0]) * side - hwData) / L);
    per[s].fy = ank.map((p) => (p[1] - ankleMinY) / L);
    per[s].fz = ank.map((p) => (p[2] - mid0[2]) / L);
    // Foot pitch (+ = toes down): ankle -> toe-base vector in the sagittal plane.
    per[s].fpitch = F.map((f, i) => { const v = sub(toe[i], ank[i]); return Math.atan2(-v[1], Math.hypot(v[0], v[2])); });
    // Knee pole: the knee's offset from the hip-ankle line (unit), outward lateral component signed by side.
    per[s].kp = F.map((f, i) => { const ax = nrm(sub(ank[i], hip[i])); const v = sub(knee[i], hip[i]); let o = sub(v, scl(ax, dot(ax, v))); o = nrm(o); return [o[0] * side, o[1], o[2]]; });
    // Arm: swing / abduction of shoulder -> elbow, elbow flexion. Hanging arm = (0,-1,0); our Euler XYZ maps dir =
    // (sin a, -cos a cos w, -cos a sin w) with a = abduction (outward +), w = swing (negative raises forward).
    const sh = F.map((f, i) => rootRel(f[s + 'sh'], i)), el = F.map((f, i) => rootRel(f[s + 'el'], i)), wr = F.map((f, i) => rootRel(f[s + 'wr'], i));
    const ud = F.map((_, i) => nrm(sub(el[i], sh[i]))), fd = F.map((_, i) => nrm(sub(wr[i], el[i])));
    per[s].aabd = ud.map((d) => Math.asin(Math.max(-1, Math.min(1, d[0] * side))));
    per[s].aswing = ud.map((d) => Math.atan2(-d[2], -d[1]));
    per[s].aflex = ud.map((d, i) => Math.acos(Math.max(-1, Math.min(1, dot(d, fd[i])))));
  }
  // Stance detection and foot-strike time: left foot forward-most (max z in the root frame) = heel strike = phase 0.
  const lz = per.L.fz; let strike = 0; for (let i = 0; i < DENSE; i++) if (lz[i] > lz[strike]) strike = i;
  // sub-sample refine with parabola
  const a = lz[wrap(strike - 1, DENSE)], b = lz[strike], c = lz[wrap(strike + 1, DENSE)];
  const off = (a - c) / (2 * (a - 2 * b + c) || 1);
  const shiftU = (strike + off) / DENSE;     // fraction of the cycle at which the source is at left strike
  const idx = (i) => wrap(i, DENSE);
  const at = (arr, u) => cr(arr, ((u + shiftU) % 1 + 1) % 1);     // sample a dense array at our phase u (strike at 0)
  const out = { ch: {} };
  const samples = (arr) => Array.from({ length: N }, (_, k) => at(arr, k / N));
  // Pelvis: height ratio (absolute), lateral & forward offsets from the mean, rotation deltas about the mean (world axes).
  const pel = { y: hipMid.map((p) => (p[1] - ankleMinY) / L), x: hipMid.map((p, i) => (rootRel(p, i)[0] - mid0[0]) / L), z: hipMid.map((p, i) => (rootRel(p, i)[2] - mid0[2]) / L) };
  const meanR = (key) => m3mean(F.map((f) => f[key]));
  const eul = (key) => { const M = meanR(key), Mt = m3t(M); const e = F.map((f) => eulerXYZ(m3mul(f[key], Mt))); return { x: e.map((v) => v[0]), y: e.map((v) => v[1]), z: e.map((v) => v[2]) }; };
  const ep = eul('R_hips'), ec = eul('R_chest'), eh = eul('R_head');
  // Mean torso lean (rad, forward +): hip midpoint -> chest line away from vertical.
  const lean = mean(F.map((f, i) => { const v = sub(f.chest, hipMid[i]); return Math.atan2(v[2], v[1]); }));
  // Foot contact weight: flat foot on the ground = ankle low and foot near flat.
  const contactOf = (s) => per[s].fy.map((h, i) => 1 - smooth((h - 0.012) / 0.05));
  // Natural travel per cycle: -mean velocity of the planted foot (z) in the root frame, over frames with solid contact.
  const dz = (arr, i) => (arr[idx(i + 1)] - arr[idx(i - 1)]) / (2 * dt);
  let num = 0, den = 0;
  for (const s of ['L', 'R']) { const w = contactOf(s); for (let i = 0; i < DENSE; i++) if (w[i] > 0.95) { num += -dz(per[s].fz, i) * L; den += 1; } }
  const V = num / den;                                // m/s in source units (centimetres/s etc.)
  const strideLL = (V * T) / L;                       // cycle distance in leg lengths
  // Flatten the planted foot: during flat contact the foot's ground position (z + strideLL u) is held constant.
  // Done in unshifted time on the dense data, then everything is shifted together.
  const flat = {};
  for (const s of ['L', 'R']) {
    const w = contactOf(s), g = per[s].fz.map((z, i) => z + strideLL * (i / DENSE)); // ground-frame position (non-periodic ramp)
    // Contact runs: find runs where w > 0.5 and hold their weighted mean.
    const fz = per[s].fz.slice();
    const runs = []; let start = -1;
    for (let i = 0; i < 2 * DENSE; i++) { const on = w[idx(i)] > 0.5; if (on && start < 0) start = i; if (!on && start >= 0) { runs.push([start, i - 1]); start = -1; } }
    if (start >= 0) runs.push([start, 2 * DENSE - 1]);
    const seen = new Set();
    for (const [a0, b0] of runs) {
      if (b0 - a0 + 1 >= DENSE) continue;
      const key = wrap(a0, DENSE); if (seen.has(key)) continue; seen.add(key);
      let sw = 0, sg = 0;
      for (let i = a0; i <= b0; i++) { const ww = w[idx(i)]; const gi = per[s].fz[idx(i)] + strideLL * (i / DENSE); sw += ww; sg += ww * gi; }
      const gm = sg / sw;
      for (let i = a0 - 6; i <= b0 + 6; i++) {
        const ww = w[idx(i)]; if (ww <= 0) continue;
        const target = gm - strideLL * (i / DENSE);
        fz[idx(i)] = lerp(per[s].fz[idx(i)], target, ww);
      }
    }
    flat[s] = fz;
  }
  per.L.fz = flat.L; per.R.fz = flat.R;
  // Resample + shift to N keys. Left table and right table (right = left shifted by half a cycle; symmetrise).
  const sym = (a, mirror) => { // a, b arrays length N: c(u) vs mirror(c(u + 1/2))
    const h = N / 2; return a.map((v, k) => 0.5 * (v + (mirror ? -1 : 1) * a[(k + h) % N]));
  };
  const symLR = (l, r) => { const h = N / 2; return l.map((v, k) => 0.5 * (v + r[(k + h) % N])); };
  const fl = (name) => symLR(samples(per.L[name]), samples(per.R[name]));
  const kpL = samples(per.L.kp.map((v) => v[0])), kpR = samples(per.R.kp.map((v) => v[0]));
  const ch = {
    // pelvis
    py: sym(samples(pel.y), false), px: sym(samples(pel.x), true), pz: sym(samples(pel.z), false),
    pyaw: sym(samples(ep.y), true), ppitch: sym(samples(ep.x), false), proll: sym(samples(ep.z), true),
    // chest (world delta), head (world delta)
    cyaw: sym(samples(ec.y), true), cpitch: sym(samples(ec.x), false), croll: sym(samples(ec.z), true),
    hyaw: sym(samples(eh.y), true), hpitch: sym(samples(eh.x), false), hroll: sym(samples(eh.z), true),
    // left foot (right = shifted by half a cycle; lateral values are outward-positive)
    fx: fl('fx'), fy: fl('fy'), fz: fl('fz'), fpitch: fl('fpitch'),
    kx: symLR(kpL, kpR), ky: symLR(samples(per.L.kp.map((v) => v[1])), samples(per.R.kp.map((v) => v[1]))), kz: symLR(samples(per.L.kp.map((v) => v[2])), samples(per.R.kp.map((v) => v[2]))),
    // left arm
    aswing: fl('aswing'), aabd: fl('aabd'), aflex: fl('aflex'),
  };
  // Pelvis absolute height ratio is relative to the lowest ankle; foot pitch relative to the flat foot reference.
  const flatRef = mean(ch.fpitch.filter((_, k) => ch.fy[k] < 0.02));
  ch.fpitch = ch.fpitch.map((v) => v - flatRef);
  // Symmetrisation can shift the planted foot a little: re-flatten against the final tables below via contact weights.
  ch.fc = ch.fy.map((h, k) => 1 - smooth((h - 0.012) / 0.05));
  // Re-plant the symmetrised left foot exactly: ground position held within each contact run.
  const gp = (k) => ch.fz[k] + strideLL * (k / N);
  {
    const runs = []; let start = -1;
    for (let i = 0; i < 2 * N; i++) { const on = ch.fc[i % N] > 0.5; if (on && start < 0) start = i; if (!on && start >= 0) { runs.push([start, i - 1]); start = -1; } }
    if (start >= 0) runs.push([start, 2 * N - 1]);
    const seen = new Set();
    for (const [a0, b0] of runs) {
      const key = a0 % N; if (seen.has(key) || b0 - a0 + 1 >= N) continue; seen.add(key);
      let sw = 0, sg = 0; for (let i = a0; i <= b0; i++) { const ww = ch.fc[i % N]; sw += ww; sg += ww * (ch.fz[i % N] + strideLL * (i / N)); }
      const gm = sg / sw;
      for (let i = a0 - 2; i <= b0 + 2; i++) { const ww = ch.fc[wrap(i, N)]; if (ww <= 0) continue; ch.fz[wrap(i, N)] = lerp(ch.fz[wrap(i, N)], gm - strideLL * (i / N), ww); }
    }
  }
  void gp;
  const out2 = {
    label, duration: T, strideLL, speedLL: strideLL / T, legUnit: L, lean, leftStrikeShift: shiftU,
    hipHalfWidth: hwData / L, ankleHeightMean: mean(ch.fy), hipHeightMean: mean(ch.py), keys: N, ch,
  };
  return out2;
}

// ───────── emit ─────────
const r5 = (v) => { const x = Math.round(v * 1e5) / 1e5; return Object.is(x, -0) ? 0 : x; };
function emit(tbl, name) {
  const lines = [];
  lines.push(`export const ${name}: GaitTable = {`);
  lines.push(`  /** ${tbl.label} */`);
  lines.push(`  duration: ${r5(tbl.duration)},          // s per full cycle (two steps) in the source clip`);
  lines.push(`  strideLL: ${r5(tbl.strideLL)},          // ground distance per cycle in leg lengths (the planted foot sweeps this much back)`);
  lines.push(`  lean: ${r5(tbl.lean)},                // mean forward torso lean (rad) of the source clip`);
  lines.push(`  keys: ${tbl.keys},`);
  lines.push(`  ch: {`);
  for (const [k, arr] of Object.entries(tbl.ch)) {
    const a = arr.slice(); a.push(arr[0]);   // closed loop: last = first
    lines.push(`    ${k}: [${a.map(r5).join(', ')}],`);
  }
  lines.push('  },');
  lines.push('};');
  return lines.join('\n');
}

function build() {
  const walk = analyse(WALK_FILE, 'mixamo', 32, 'WALK: Mr Man Walking (Mixamo rig, 1.033 s loop)');
  const runFbx = RUN_FILE.endsWith('.fbx');
  const run = analyse(RUN_FILE, runFbx ? 'mixamofbx' : 'pirate', 24, runFbx ? `RUN: ${path.basename(RUN_FILE, '.fbx')} (Mixamo, loop of the downloaded clip)` : 'RUN: Low Poly Pirate Rigged Model (retargeted Mixamo run, 0.633 s loop)');
  if (args.includes('--report')) for (const [n, t] of [['walk', walk], ['run', run]]) console.error(`${n}: duration ${t.duration.toFixed(3)} s, stride ${t.strideLL.toFixed(2)} L, legUnit ${t.legUnit.toFixed(1)}, speed ${t.speedLL.toFixed(2)} L/s, lean ${t.lean.toFixed(3)}, hipH ${t.hipHeightMean.toFixed(3)}`);
  const head = `// GENERATED FILE: do not edit by hand. Re-generate with:  node scripts/bake-gait.mjs   (from the repo root; needs the two
// source clips next to the script's parent folder: mr_man_walking.glb and Fast Run.fbx, which are
// git-excluded and are never shipped. --check verifies this file is up to date.)
//
// Motion-reference tables for the walk and run cycles of every character (player, crews, villagers, enemies). Only the
// MOTION of the two clips was used (joint trajectories, normalised by leg length): no mesh, texture or skeleton data
// is stored or shipped. Baked ${BAKE_DATE} by scripts/bake-gait.mjs.
//   WALK  'Mr Man Walking' by Instinto Ideal Studio, CC-BY-4.0
//         https://sketchfab.com/3d-models/mr-man-walking-98ccac2b0e2845789b6f789978ca06ed
//   RUN   'Fast Run' (Mixamo animation download; licence terms not recorded in the file, see /CREDITS.md)
//   License text: https://creativecommons.org/licenses/by/4.0/  (credited in /CREDITS.md)
//
// Conventions (character frame: x = the character's left, y = up, z = forward; units = leg lengths L, hip joint to
// ankle). Every channel has \`keys\` + 1 samples over one full cycle, phase 0..1, LEFT FOOT STRIKE AT PHASE 0 (the left foot
// is forward-most), last sample = first (closed loop). The right side is the left side shifted by half a cycle, and
// the tables were symmetrised by averaging with that shifted mirror image.
//   py / px / pz        pelvis height above the lowest ankle (absolute), lateral and forward offset from the cycle mean
//   pyaw ppitch proll   pelvis rotation deltas about the cycle mean (rad, world-axis Euler XYZ; yaw + = turns left)
//   cyaw cpitch croll   chest (upper torso) rotation delta, same convention, in the world (not relative to the pelvis)
//   hyaw hpitch hroll   head rotation delta, same convention, in the world
//   fx fy fz            LEFT ankle: lateral (outward +, from the hip width), height above the standing ankle, forward;
//                       fx/fz are relative to the pelvis' mean path (the root frame), so the planted foot moves BACK at
//                       strideLL / duration leg lengths per second and the data is held still on the ground while flat
//   fpitch fc           foot pitch (+ toes down; 0 = flat) and 0..1 flat-foot ground contact weight
//   kx ky kz            LEFT knee pole: unit direction of the knee off the hip-ankle line (x outward +)
//   aswing aabd aflex   LEFT arm: shoulder->elbow swing (rad, - raises forward), abduction (+ outward), elbow flexion (+ bends)
export interface GaitTable {
  label?: string;
  /** Source cycle time (s) and ground distance per cycle in leg lengths. */
  duration: number; strideLL: number;
  /** Mean forward torso lean (rad). */ lean: number;
  /** Distinct keys per cycle (each channel has keys + 1 samples, last = first). */ keys: number;
  ch: Record<'py' | 'px' | 'pz' | 'pyaw' | 'ppitch' | 'proll' | 'cyaw' | 'cpitch' | 'croll' | 'hyaw' | 'hpitch' | 'hroll'
    | 'fx' | 'fy' | 'fz' | 'fpitch' | 'fc' | 'kx' | 'ky' | 'kz' | 'aswing' | 'aabd' | 'aflex', number[]>;
}

`;
  return head + emit(walk, 'WALK_TABLE').replace(/^/, '') + '\n\n' + emit(run, 'RUN_TABLE') + '\n';
}

const text = build();
if (args.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== text) { console.error('gait-data.ts is out of date: run node scripts/bake-gait.mjs'); process.exit(1); }
  console.log('gait-data.ts is up to date');
} else if (args.includes('--stdout')) process.stdout.write(text);
else { fs.writeFileSync(OUT, text); console.log(`wrote ${path.relative(ROOT, OUT)} (${text.length} bytes)`); }
