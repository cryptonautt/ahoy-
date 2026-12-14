// Retargets the Siberian tiger's clips (idle, walk, trot, gallop, roar) onto another quadruped skeleton by WORLD-SPACE ROTATION DELTAS:
//   for a mapped bone b (target) <- s (tiger):   Rworld_target(b, t) = F * ( Rworld_tiger(s, t) * Rworld_tiger(s, ref)^-1 ) * F^-1 * Rworld_rest_target(b)
// `ref` is the tiger's idle pose at time 0, F rotates the tiger's frame (+Z forward, +X left, +Y up) into the target's. Unmapped bones keep
// their local rest rotation, so everything below a mapped bone (ears, toes, fur cards) follows it. The pelvis also gets the tiger's body
// bob and sway (its world displacement from the reference, scaled by the ratio of the two body heights).
// Pure Node. Used by scripts/build-canine-clips.mjs.
import * as THREE from 'three';
import { nodeLocal, orderOf, parentsOf, quatOf, restWorlds, sampleClips } from './glb-tools.mjs';

export const TIGER_CLIP_NAMES = ['01_Idle', '02_Walk', '03_Trot', '04_Gallop', '05_Roar'];
export const OUT_NAMES = { '01_Idle': 'idle', '02_Walk': 'walk', '03_Trot': 'trot', '04_Gallop': 'gallop', '05_Roar': 'roar' };
export const FPS = { '01_Idle': 15, '02_Walk': 30, '03_Trot': 30, '04_Gallop': 30, '05_Roar': 20 };

const idxByName = (j) => { const m = new Map(); j.nodes.forEach((n, i) => { if (n.name) m.set(n.name, i); }); return m; };

/**
 * @param tiger  { j, bin }                       the tiger GLB
 * @param target { j, bin? }                      the target GLB (only its node tree is read)
 * @param map    { targetBoneName: tigerBoneName }
 * @param opts   { F: THREE.Quaternion, hips: { target, tiger, scale }, scaleRot?: { targetBoneName: factor } }
 * @returns [{ name, duration, tracks: [{ node, path: 'rotation'|'translation', times: number[], values: number[] }] }]
 */
export function retarget(tiger, target, map, opts) {
  const tn = idxByName(tiger.j), dn = idxByName(target.j);
  const want = new Set([...Object.values(map), opts.hips.tiger]);
  const wantIdx = [...want].map(n => { if (!tn.has(n)) throw new Error('tiger has no bone ' + n); return tn.get(n); });
  const clips = sampleClips(tiger.j, tiger.bin, wantIdx, 30).filter(c => TIGER_CLIP_NAMES.includes(c.name));
  // sampleClips runs at one fps; re-sample per clip at its own rate
  const out = [];
  const dparent = parentsOf(target.j.nodes), dorder = orderOf(target.j.nodes), drest = restWorlds(target.j.nodes);
  const F = opts.F, Fi = F.clone().invert();
  const idle0 = clips.find(c => c.name === '01_Idle');
  if (!idle0) throw new Error('tiger has no 01_Idle');
  const ref = idle0.worlds[0];
  const mapped = new Map(); for (const [d, s] of Object.entries(map)) { if (!dn.has(d)) throw new Error('target has no bone ' + d); mapped.set(dn.get(d), tn.get(s)); }
  const hipsT = dn.get(opts.hips.target), hipsS = tn.get(opts.hips.tiger);
  for (const name of TIGER_CLIP_NAMES) {
    const fps = FPS[name];
    const clip = sampleClips({ ...tiger.j, animations: tiger.j.animations.filter(a => a.name === name) }, tiger.bin, wantIdx, fps)[0];
    if (!clip) throw new Error('tiger has no clip ' + name);
    const tracks = new Map();
    const track = (node, path) => { const k = node + path; if (!tracks.has(k)) tracks.set(k, { node, path, times: [], values: [] }); return tracks.get(k); };
    for (let f = 0; f <= clip.frames; f++) {
      const fr = clip.worlds[f % clip.frames];     // the last key repeats the first: a seamless loop
      const t = (f / clip.frames) * clip.duration;
      const Rw = new Array(target.j.nodes.length);
      for (const i of dorder) {
        const p = dparent[i], restQ = nodeLocal(target.j.nodes[i]).q;
        const parentQ = p < 0 ? new THREE.Quaternion() : Rw[p];
        if (mapped.has(i)) {
          const s = mapped.get(i);
          const delta = fr[s].q.clone().multiply(ref[s].q.clone().invert());
          let D = F.clone().multiply(delta).multiply(Fi);
          const k = opts.scaleRot?.[target.j.nodes[i].name];
          if (k !== undefined) D = new THREE.Quaternion().slerp(D, k);
          const Rd = D.multiply(quatOf(drest[i]));
          Rw[i] = Rd;
          const local = parentQ.clone().invert().multiply(Rd);
          const tr = track(i, 'rotation'); tr.times.push(t); tr.values.push(local.x, local.y, local.z, local.w);
        } else Rw[i] = parentQ.clone().multiply(restQ);
      }
      // hips: the tiger's body bob and sway, in the target's frame and units
      const dP = fr[hipsS].p.clone().sub(ref[hipsS].p).applyQuaternion(F).multiplyScalar(opts.hips.scale);
      const hp = dparent[hipsT], hpq = hp < 0 ? new THREE.Quaternion() : Rw[hp];
      const rest = nodeLocal(target.j.nodes[hipsT]).t;
      const local = rest.clone().add(dP.applyQuaternion(hpq.clone().invert()));
      const tr = track(hipsT, 'translation'); tr.times.push(t); tr.values.push(local.x, local.y, local.z);
    }
    out.push({ name, outName: OUT_NAMES[name], duration: clip.duration, tracks: [...tracks.values()] });
  }
  return out;
}

/** Append retargeted clips to a glTF (json + BinBuilder), replacing any animations it had. */
export function attachClips(j, builder, clips) {
  j.animations = [];
  for (const c of clips) {
    const samplers = [], channels = [];
    for (const t of c.tracks) {
      const input = builder.add(new Float32Array(t.times), 'SCALAR', 5126, { min: [t.times[0]], max: [t.times[t.times.length - 1]] });
      const output = builder.add(new Float32Array(t.values), t.path === 'rotation' ? 'VEC4' : 'VEC3', 5126);
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: t.node, path: t.path } });
    }
    j.animations.push({ name: c.outName, samplers, channels });
  }
}

/**
 * Natural ground speed of a baked clip (world units/s along `fwd`): while a foot is on the ground it moves backward at the ground speed.
 * `feet` = node indices, `unit` = metres per world unit. Stance = the foot is within `tol` of its lowest point of the cycle.
 */
export function naturalSpeed(j, bin, clipName, feet, fwd, unit, tol = 0.08) {
  const clip = sampleClips({ ...j, animations: j.animations.filter(a => a.name === clipName) }, bin, feet, 30)[0];
  const speeds = [];
  for (const n of feet) {
    const ys = clip.worlds.map(w => w[n].p.y), lo = Math.min(...ys), hi = Math.max(...ys), band = lo + Math.max(tol * (hi - lo + 1e-9), 0.02 * unit);
    const xs = clip.worlds.map(w => w[n].p.dot(fwd));
    const dt = clip.duration / clip.frames;
    let sum = 0, cnt = 0;
    for (let f = 0; f < clip.frames; f++) {
      const g = (f + 1) % clip.frames;
      if (ys[f] <= band && ys[g] <= band) { sum += -(xs[g] - xs[f]) / dt; cnt++; }
    }
    if (cnt > 2) speeds.push(sum / cnt * unit);
  }
  speeds.sort((a, b) => a - b);
  return speeds.length ? speeds[Math.floor(speeds.length / 2)] : 0;
}
