// Measures the Siberian tiger's stride offline (no WebGL): samples the paw bones of every locomotion clip over one loop and
// prints, per clip, the clip duration and the "natural speed" in m/s at timeScale 1 (the ground speed at which the planted
// paws do not slide). Also prints the facing axis and the standing height. The results are baked into
// packages/client/src/world/tiger-plan.ts (TIGER_CLIPS). Usage: node scripts/measure-tiger-stride.mjs [file.glb]
// Default input is the optimised base file in the client's public folder.
import fs from 'node:fs';
import * as THREE from 'three';

const file = process.argv[2] ?? new URL('../packages/client/public/models/animals/siberian_tiger.glb', import.meta.url).pathname;
const buf = fs.readFileSync(file);
const jl = buf.readUInt32LE(12), j = JSON.parse(buf.toString('utf8', 20, 20 + jl));
const binOff = 20 + jl + 8;
const bin = buf.subarray(binOff);

function acc(i) {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const C = { 5126: Float32Array, 5123: Uint16Array, 5121: Uint8Array, 5125: Uint32Array }[a.componentType];
  const off = binOff + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const copy = buf.buffer.slice(buf.byteOffset + off, buf.byteOffset + off + a.count * n * C.BYTES_PER_ELEMENT);
  return { data: new C(copy), n, count: a.count };
}

const nodes = j.nodes;
const parent = new Array(nodes.length).fill(-1);
nodes.forEach((n, i) => (n.children ?? []).forEach(c => { parent[c] = i; }));
const order = [];
const seen = new Set();
const visit = i => { if (seen.has(i)) return; if (parent[i] >= 0) visit(parent[i]); seen.add(i); order.push(i); };
nodes.forEach((_, i) => visit(i));

function local(i, pose) {
  const n = nodes[i], p = pose.get(i) ?? {};
  const t = p.t ?? n.translation ?? [0, 0, 0], r = p.r ?? n.rotation ?? [0, 0, 0, 1], s = p.s ?? n.scale ?? [1, 1, 1];
  return new THREE.Matrix4().compose(new THREE.Vector3(...t), new THREE.Quaternion(...r), new THREE.Vector3(...s));
}
function worlds(pose) {
  const W = new Array(nodes.length);
  for (const i of order) { const L = local(i, pose); W[i] = parent[i] >= 0 ? new THREE.Matrix4().multiplyMatrices(W[parent[i]], L) : L; }
  return W;
}
function sample(anim, t) {
  const pose = new Map();
  for (const ch of anim.channels) {
    const s = anim.samplers[ch.sampler];
    const inp = acc(s.input), out = acc(s.output), ts = inp.data, n = out.n;
    if (s.interpolation === 'CUBICSPLINE') throw new Error('cubic spline not handled');
    let k = 0; while (k < ts.length - 2 && ts[k + 1] <= t) k++;
    const t0 = ts[k], t1 = ts[Math.min(k + 1, ts.length - 1)];
    const f = s.interpolation === 'STEP' || t1 === t0 ? 0 : Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    const a = Array.from(out.data.subarray(k * n, k * n + n)), b = Array.from(out.data.subarray(Math.min(k + 1, ts.length - 1) * n, Math.min(k + 1, ts.length - 1) * n + n));
    const e = pose.get(ch.target.node) ?? {}; pose.set(ch.target.node, e);
    if (ch.target.path === 'rotation') e.r = new THREE.Quaternion(...a).slerp(new THREE.Quaternion(...b), f).toArray();
    else e[ch.target.path === 'translation' ? 't' : 's'] = a.map((v, q) => v + (b[q] - v) * f);
  }
  return pose;
}

const byName = n => nodes.findIndex(x => x.name === n);
const toeIds = nodes.map((n, i) => [n.name, i]).filter(([n]) => /^DEF-(toe|digit)_3\.03\.[LR]$/.test(n));
const W0 = worlds(new Map());
const jaw = W0[byName('DEF-jaw')], pel = W0[byName('DEF-pelvis')];
const vp = m => new THREE.Vector3().setFromMatrixPosition(m);
console.log('toe bones used:', toeIds.map(x => x[0]).join(', '));
console.log('rest: jaw', vp(jaw).toArray().map(v => +v.toFixed(2)), 'pelvis', vp(pel).toArray().map(v => +v.toFixed(2)));

for (const anim of j.animations) {
  const dur = acc(anim.samplers[0].input).data.at(-1);
  const N = 240, dt = dur / N;
  const tracks = toeIds.map(() => []);
  let minY = Infinity;
  for (let k = 0; k <= N; k++) {
    const W = worlds(sample(anim, Math.min(dur, k * dt)));
    toeIds.forEach(([, id], q) => { const p = vp(W[id]); tracks[q].push(p); minY = Math.min(minY, p.y); });
  }
  // Forward axis = +Z (checked above). Stance = frames where the paw is within 2.5 cm of its own lowest point; its backward speed along Z is the ground speed.
  const speeds = [], perPaw = [];
  tracks.forEach((tr, q) => {
    const mine = [];
    const lo = Math.min(...tr.map(p => p.y));
    for (let k = 1; k < tr.length; k++) if (tr[k].y < lo + 0.025 && tr[k - 1].y < lo + 0.025) { const v = -(tr[k].z - tr[k - 1].z) / dt; speeds.push(v); mine.push(v); }
    mine.sort((a, b) => a - b); perPaw.push(`${toeIds[q][0].replace('DEF-', '')} ${(mine[mine.length >> 1] ?? 0).toFixed(2)}`);
  });
  speeds.sort((a, b) => a - b);
  const med = speeds.length ? speeds[Math.floor(speeds.length / 2)] : 0;
  const q = f => speeds.length ? speeds[Math.floor(speeds.length * f)] : 0;
  console.log(`${anim.name}: duration ${dur.toFixed(3)} s, stance samples ${speeds.length}, natural speed median ${med.toFixed(2)} m/s (p25 ${q(0.25).toFixed(2)}, p75 ${q(0.75).toFixed(2)}), lowest toe y ${minY.toFixed(3)}\n    per paw median: ${perPaw.join(', ')}`);
}
