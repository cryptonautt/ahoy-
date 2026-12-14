// CPU posing of a Werewolf GLB (Node only): evaluates a clip at a time, gives joint world matrices and skinned vertex positions.
// Used by the tests and the debug renders; it reads only the glTF, so it checks what the game will load.
import * as THREE from 'three';
import { nodeLocal, parentsOf, readAccessor } from './glb-tools.mjs';

export class WerewolfPoser {
  constructor(j, bin) {
    this.j = j; this.bin = bin;
    this.parent = parentsOf(j.nodes);
    this.skin = j.skins[0];
    this.jointNodes = this.skin.joints;
    this.jointOf = new Map(this.jointNodes.map((n, i) => [j.nodes[n].name, i]));
    this.ibm = readAccessor(j, bin, this.skin.inverseBindMatrices).data;
    const prim = j.meshes[0].primitives[0];
    this.pos = readAccessor(j, bin, prim.attributes.POSITION).data;
    this.joints = readAccessor(j, bin, prim.attributes.JOINTS_0).data;
    this.weights = readAccessor(j, bin, prim.attributes.WEIGHTS_0);
    this.idx = readAccessor(j, bin, prim.indices).data;
    this.anims = new Map();
    for (const a of j.animations ?? []) {
      const tr = new Map(); let dur = 0;
      for (const ch of a.channels) {
        const s = a.samplers[ch.sampler], times = readAccessor(j, bin, s.input).data, v = readAccessor(j, bin, s.output);
        dur = Math.max(dur, times[times.length - 1]);
        const e = tr.get(ch.target.node) ?? {}; e[ch.target.path] = { times, vals: v.data, n: v.n }; tr.set(ch.target.node, e);
      }
      this.anims.set(a.name, { tr, duration: dur });
    }
    this.order = []; const seen = new Set(); const visit = (i) => { if (seen.has(i)) return; if (this.parent[i] >= 0) visit(this.parent[i]); seen.add(i); this.order.push(i); }; j.nodes.forEach((_, i) => visit(i));
  }
  /** World matrices of every node; `clip` null = rest pose. */
  world(clip, t = 0) {
    const nodes = this.j.nodes, W = new Array(nodes.length), a = clip ? this.anims.get(clip) : null;
    const key = (k, comps) => {
      const { times, vals, n } = k; const last = times.length - 1;
      if (t <= times[0]) return Array.from(vals.slice(0, n)); if (t >= times[last]) return Array.from(vals.slice(last * n, last * n + n));
      let lo = 0, hi = last; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; }
      const u = (t - times[lo]) / (times[hi] - times[lo]), p = vals.slice(lo * n, lo * n + n), q = vals.slice(hi * n, hi * n + n);
      if (comps === 4) return new THREE.Quaternion(p[0], p[1], p[2], p[3]).slerp(new THREE.Quaternion(q[0], q[1], q[2], q[3]), u).toArray();
      return Array.from(p, (x, c) => x + (q[c] - x) * u);
    };
    for (const i of this.order) {
      const base = nodeLocal(nodes[i]); let T = base.t, Q = base.q;
      const e = a?.tr.get(i);
      if (e?.translation) T = new THREE.Vector3(...key(e.translation, 3));
      if (e?.rotation) Q = new THREE.Quaternion(...key(e.rotation, 4));
      const L = new THREE.Matrix4().compose(T, Q, base.s);
      W[i] = this.parent[i] < 0 ? L : W[this.parent[i]].clone().multiply(L);
    }
    return W;
  }
  jointPos(W, name) { return new THREE.Vector3().setFromMatrixPosition(W[this.jointNodes[this.jointOf.get(name)]]); }
  /** Skinned vertex positions for the world matrices W. */
  skinned(W) {
    const nJ = this.jointNodes.length, M = [];
    for (let k = 0; k < nJ; k++) M.push(W[this.jointNodes[k]].clone().multiply(new THREE.Matrix4().fromArray(this.ibm, k * 16)));
    const out = new Float32Array(this.pos.length), p = new THREE.Vector3(), V = this.pos.length / 3, wn = this.weights.data instanceof Uint8Array ? 255 : this.weights.data instanceof Uint16Array ? 65535 : 1;
    for (let v = 0; v < V; v++) {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 4; k++) { const w = this.weights.data[v * 4 + k] / wn; if (w <= 0) continue; p.set(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]).applyMatrix4(M[this.joints[v * 4 + k]]); x += p.x * w; y += p.y * w; z += p.z * w; }
      out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
    }
    return out;
  }
  posed(clip, t) { return this.skinned(this.world(clip, t)); }
}
