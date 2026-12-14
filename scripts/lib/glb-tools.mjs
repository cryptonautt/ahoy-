// Small GLB toolkit for the offline model scripts (Node only; three is used for its maths, nothing is rendered).
//   readGlb / writeGlb          container parse and write (JSON chunk + one BIN chunk)
//   BinBuilder                  appends accessors / buffer views to a GLB's BIN chunk
//   Skeleton helpers            rest TRS, parents, rest world matrices of a glTF node tree
//   sampleClips                 evaluates a glTF animation at a fixed rate into per-node world rotations and positions
import fs from 'node:fs';
import * as THREE from 'three';

export function readGlb(file) {
  const b = fs.readFileSync(file), jl = b.readUInt32LE(12);
  const j = JSON.parse(b.toString('utf8', 20, 20 + jl));
  return { j, json: j, bin: Buffer.from(b.subarray(28 + jl, 28 + jl + b.readUInt32LE(20 + jl))) };
}
export function writeGlb(file, json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const bp = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4, 0)]);
  const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bp.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.write('BIN\0', 4, 'latin1');
  fs.writeFileSync(file, Buffer.concat([head, jh, js, bh, bp]));
}

const CT = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array, 5121: Uint8Array, 5122: Int16Array, 5120: Int8Array };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
/** Read an accessor as a flat typed array (handles byteStride). */
export function readAccessor(j, bin, i) {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView], n = NC[a.type], C = CT[a.componentType];
  const off = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = v.byteStride || n * C.BYTES_PER_ELEMENT;
  const out = new C(a.count * n), dv = new DataView(bin.buffer, bin.byteOffset + off);
  const get = { 5126: (o) => dv.getFloat32(o, true), 5123: (o) => dv.getUint16(o, true), 5125: (o) => dv.getUint32(o, true), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true), 5120: (o) => dv.getInt8(o) }[a.componentType];
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = get(k * stride + c * C.BYTES_PER_ELEMENT);
  return { data: out, n, count: a.count };
}

export class BinBuilder {
  constructor(json, bin) { this.j = json; this.chunks = [bin]; this.len = bin.length; }
  /** Append a typed array as a new buffer view + accessor; returns the accessor index. */
  add(typed, type, componentType, { target, min, max, normalized } = {}) {
    const pad = (4 - this.len % 4) % 4; if (pad) { this.chunks.push(Buffer.alloc(pad)); this.len += pad; }
    const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    const bv = { buffer: 0, byteOffset: this.len, byteLength: buf.length }; if (target) bv.target = target;
    this.chunks.push(buf); this.len += buf.length;
    this.j.bufferViews.push(bv);
    const acc = { bufferView: this.j.bufferViews.length - 1, componentType, count: typed.length / NC[type], type };
    if (min) acc.min = min; if (max) acc.max = max; if (normalized) acc.normalized = true;
    this.j.accessors.push(acc);
    return this.j.accessors.length - 1;
  }
  finish() { const bin = Buffer.concat(this.chunks); this.j.buffers = [{ byteLength: bin.length }]; return bin; }
}

// ───────── node tree ─────────
export function nodeLocal(n) {
  const m = new THREE.Matrix4();
  if (n.matrix) m.fromArray(n.matrix);
  else m.compose(new THREE.Vector3(...(n.translation ?? [0, 0, 0])), new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])), new THREE.Vector3(...(n.scale ?? [1, 1, 1])));
  const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); m.decompose(t, q, s);
  return { t, q, s, m };
}
export function parentsOf(nodes) { const p = nodes.map(() => -1); nodes.forEach((n, i) => (n.children ?? []).forEach(c => { p[c] = i; })); return p; }
/** Topological order (parents first). */
export function orderOf(nodes) { const p = parentsOf(nodes), out = [], seen = new Set(); const visit = (i) => { if (seen.has(i)) return; if (p[i] >= 0) visit(p[i]); seen.add(i); out.push(i); }; nodes.forEach((_, i) => visit(i)); return out; }
export function restWorlds(nodes) {
  const p = parentsOf(nodes), W = [], w = (i) => W[i] ??= (p[i] < 0 ? nodeLocal(nodes[i]).m.clone() : w(p[i]).clone().multiply(nodeLocal(nodes[i]).m));
  nodes.forEach((_, i) => w(i));
  return W;
}
export const quatOf = (m) => { const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); m.decompose(t, q, s); return q; };

/**
 * Evaluate every animation of a glTF at `fps` over its duration (looping clips: the last sample is not repeated).
 * Returns [{ name, duration, frames, world: (frame) => { quats: Quaternion[], pos: Vector3[] } }] for the nodes asked in `want`.
 */
export function sampleClips(j, bin, want, fps = 30) {
  const nodes = j.nodes, parent = parentsOf(nodes), order = orderOf(nodes);
  const out = [];
  for (const anim of j.animations ?? []) {
    const tracks = new Map();
    let duration = 0;
    for (const ch of anim.channels) {
      const s = anim.samplers[ch.sampler], times = readAccessor(j, bin, s.input).data, vals = readAccessor(j, bin, s.output);
      duration = Math.max(duration, times[times.length - 1]);
      const e = tracks.get(ch.target.node) ?? {}; e[ch.target.path] = { times, vals: vals.data, n: vals.n, interp: s.interpolation ?? 'LINEAR' }; tracks.set(ch.target.node, e);
    }
    const frames = Math.max(1, Math.round(duration * fps));
    const worlds = [];
    for (let f = 0; f < frames; f++) {
      const t = (f / frames) * duration;
      const W = new Array(nodes.length);
      for (const i of order) {
        const base = nodeLocal(nodes[i]);
        const tr = tracks.get(i);
        let T = base.t.clone(), Q = base.q.clone(), S = base.s.clone();
        if (tr) {
          const ev = (k, comps) => {
            const { times, vals, n } = k;
            let lo = 0, hi = times.length - 1;
            if (t <= times[0]) return vals.slice(0, n);
            if (t >= times[hi]) return vals.slice(hi * n, hi * n + n);
            while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
            const u = k.interp === 'STEP' ? 0 : (t - times[lo]) / (times[hi] - times[lo]);
            const a = vals.slice(lo * n, lo * n + n), b = vals.slice(hi * n, hi * n + n);
            return comps === 4 ? (() => { const qa = new THREE.Quaternion(...a), qb = new THREE.Quaternion(...b); return qa.slerp(qb, u).toArray(); })() : a.map((x, c) => x + (b[c] - x) * u);
          };
          if (tr.translation) T = new THREE.Vector3(...ev(tr.translation, 3));
          if (tr.rotation) Q = new THREE.Quaternion(...ev(tr.rotation, 4));
          if (tr.scale) S = new THREE.Vector3(...ev(tr.scale, 3));
        }
        const L = new THREE.Matrix4().compose(T, Q, S);
        W[i] = parent[i] < 0 ? L : W[parent[i]].clone().multiply(L);
      }
      const rec = {};
      for (const i of want) { const t3 = new THREE.Vector3(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(); W[i].decompose(t3, q, s3); rec[i] = { q, p: t3, m: W[i] }; }
      worlds.push(rec);
    }
    out.push({ name: anim.name, duration, frames, worlds });
  }
  return out;
}

/** Drop every accessor / buffer view the glTF no longer references (e.g. the old animation data after clips were replaced) and repack the BIN chunk. */
export function compact(j, bin) {
  const usedAcc = new Set();
  const markAcc = (i) => { if (i !== undefined) usedAcc.add(i); };
  for (const m of j.meshes ?? []) for (const p of m.primitives) { Object.values(p.attributes).forEach(markAcc); markAcc(p.indices); for (const t of p.targets ?? []) Object.values(t).forEach(markAcc); }
  for (const s of j.skins ?? []) markAcc(s.inverseBindMatrices);
  for (const a of j.animations ?? []) for (const s of a.samplers) { markAcc(s.input); markAcc(s.output); }
  const accMap = new Map(), bvMap = new Map(), accessors = [], bufferViews = [], chunks = [];
  let len = 0;
  const putView = (bi) => {
    if (bvMap.has(bi)) return bvMap.get(bi);
    const v = j.bufferViews[bi], pad = (4 - len % 4) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); len += pad; }
    const data = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const nv = { ...v, byteOffset: len }; chunks.push(Buffer.from(data)); len += data.length;
    bufferViews.push(nv); bvMap.set(bi, bufferViews.length - 1); return bufferViews.length - 1;
  };
  [...usedAcc].sort((a, b) => a - b).forEach(i => { const a = { ...j.accessors[i] }; if (a.bufferView !== undefined) a.bufferView = putView(a.bufferView); accessors.push(a); accMap.set(i, accessors.length - 1); });
  for (const im of j.images ?? []) if (im.bufferView !== undefined) im.bufferView = putView(im.bufferView);
  const remap = (o, k) => { if (o[k] !== undefined) o[k] = accMap.get(o[k]); };
  for (const m of j.meshes ?? []) for (const p of m.primitives) { for (const k of Object.keys(p.attributes)) remap(p.attributes, k); remap(p, 'indices'); for (const t of p.targets ?? []) for (const k of Object.keys(t)) remap(t, k); }
  for (const s of j.skins ?? []) remap(s, 'inverseBindMatrices');
  for (const a of j.animations ?? []) for (const s of a.samplers) { remap(s, 'input'); remap(s, 'output'); }
  j.accessors = accessors; j.bufferViews = bufferViews;
  const out = Buffer.concat(chunks); j.buffers = [{ byteLength: out.length }];
  return out;
}
