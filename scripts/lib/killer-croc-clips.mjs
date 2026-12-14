// The Killer Croc's clips, authored as poses of a controller set and baked into glTF rotation tracks (Node only; nothing is rendered here).
//
// The skeleton's bind pose has identity rotations, so a local rotation is a turn about the model's axes (+X = its left, +Y up, +Z forward):
//   about +X = pitch forward (the torso leans forward, the jaw opens, a foot's toes go down), about +Y = turn to its left, about +Z = roll to its right.
// A pose is a flat set of controls (CTL below: hips offset, spine lean / twist / bend, neck, head, jaw, clavicles, arm reach targets, foot targets,
// tail, loincloth, chains). The solver (solve()) turns the controls into one local rotation per bone:
//   - hips, spine, neck, head, tail, cloth: plain rotations;
//   - arms: two-bone IK. The hand target is a vector from the shoulder in the CHEST's yaw frame ("armL.x/y/z": x outward, y up, z forward; only the
//     chest's turn counts, not its lean, so a fist stays at its height when the torso folds forward); "pole" is the direction the elbow points;
//   - legs: two-bone IK to an ankle target in the CHARACTER's frame (feet.x outward): planted feet stay planted whatever the hips and torso do,
//     which is what keeps walk and run free of sliding and lets the attacks lunge and crouch with their feet on the floor.
// Clips are timelines of controls (keyframes with ease curves), or procedural functions of the phase for the loops. Everything is deterministic.
import * as THREE from 'three';
import { BONES, boneIndex } from './killer-croc-rig.mjs';

export const FPS = 30;
const D = Math.PI / 180;
const NB = BONES.length;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const idQ = () => new THREE.Quaternion();
const eul = (rx, ry, rz) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * D, ry * D, rz * D, 'YXZ'));
const sm = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ───────── controls ─────────
const arm = (s) => ({ [`arm${s}.x`]: 0.22, [`arm${s}.y`]: -0.76, [`arm${s}.z`]: 0.08, [`arm${s}.px`]: 0.5, [`arm${s}.py`]: -0.1, [`arm${s}.pz`]: -1, [`arm${s}.hx`]: 0, [`arm${s}.hy`]: 0, [`arm${s}.hz`]: 0, [`arm${s}.curl`]: 0.6, [`arm${s}.thumb`]: 0.3 });
const foot = (s) => ({ [`foot${s}.x`]: 0.30, [`foot${s}.y`]: 0, [`foot${s}.z`]: -0.044, [`foot${s}.pitch`]: 0, [`foot${s}.yaw`]: 0, [`foot${s}.toe`]: 0, [`foot${s}.px`]: 0.25 });
const clav = (s) => ({ [`clav${s}.up`]: 0, [`clav${s}.fwd`]: 0 });
/** Every control and its standing value (metres and degrees; arms/feet in the "own side" frame: x positive = away from the body). */
export const CTL = {
  'hips.x': 0, 'hips.y': -0.05, 'hips.z': 0, 'hips.pitch': 0, 'hips.yaw': 0, 'hips.roll': 0,
  'spine.lean': 4, 'spine.twist': 0, 'spine.bend': 0,
  'neck.pitch': -10, 'neck.yaw': 0, 'neck.roll': 0, 'head.pitch': -10, 'head.yaw': 0, 'head.roll': 0, 'jaw': 3,
  ...clav('L'), ...clav('R'), ...arm('L'), ...arm('R'), ...foot('L'), ...foot('R'),
  'tail.yaw': 0, 'tail.pitch': 0, 'tail.sway': 0, 'tail.phase': 0, 'tail.lag': 0.55,
  'cloth.F': 0, 'cloth.B': 0, 'cloth.L': 0, 'cloth.R': 0, 'chain.x': 0, 'chain.z': 0, 'belt.x': 0, 'belt.z': 0,
};
export const STAND = { ...CTL };
export const ctlNames = Object.keys(CTL);

/** Rough radius of the tail around each tail bone: the bone's centre line stays at least this high (the tail rests on the ground when it lies). */
const TAIL_RADIUS = [0.28, 0.24, 0.2, 0.16, 0.13, 0.1, 0.08, 0.06];

// ───────── skeleton ─────────
export function makeRig(j) {
  const idx = {}, parent = [], O = [], P0 = [];
  BONES.forEach((b, i) => {
    const n = j.nodes.findIndex(x => x.name === b.name); if (n < 0) throw new Error('bone node missing: ' + b.name);
    idx[b.name] = i; parent[i] = b.parent ? boneIndex(b.parent) : -1;
    O[i] = V3(...j.nodes[n].translation);
    P0[i] = (parent[i] < 0 ? V3() : P0[parent[i]].clone()).add(O[i]);
  });
  // BONES is topologically ordered (parents first)
  const I = (n) => idx[n];
  const len = (a, b) => P0[I(b)].distanceTo(P0[I(a)]);
  const dir = (a, b) => P0[I(b)].clone().sub(P0[I(a)]).normalize();
  const limbs = {};
  for (const s of ['L', 'R']) {
    limbs['arm' + s] = { root: `clavicle_${s}`, a: `upperarm_${s}`, b: `forearm_${s}`, c: `hand_${s}`, L1: len(`upperarm_${s}`, `forearm_${s}`), L2: len(`forearm_${s}`, `hand_${s}`), d1: dir(`upperarm_${s}`, `forearm_${s}`), d2: dir(`forearm_${s}`, `hand_${s}`) };
    limbs['leg' + s] = { root: 'hips', a: `thigh_${s}`, b: `shin_${s}`, c: `foot_${s}`, L1: len(`thigh_${s}`, `shin_${s}`), L2: len(`shin_${s}`, `foot_${s}`), d1: dir(`thigh_${s}`, `shin_${s}`), d2: dir(`shin_${s}`, `foot_${s}`) };
  }
  return { idx, parent, O, P0, limbs, I, restAnkleY: P0[I('foot_L')].y, restFootX: P0[I('foot_L')].x, restFootZ: P0[I('foot_L')].z, hipsY: P0[I('hips')].y };
}

/** Full forward kinematics: local rotations (+ hips offset) -> world rotations and positions. */
export function fk(rig, local, hipsOff) {
  const Q = new Array(NB), P = new Array(NB);
  for (let i = 0; i < NB; i++) {
    const p = rig.parent[i];
    const off = rig.O[i].clone(); if (i === rig.idx.hips) off.add(hipsOff);
    if (p < 0) { Q[i] = local[i].clone(); P[i] = off; } else { Q[i] = Q[p].clone().multiply(local[i]); P[i] = P[p].clone().add(off.applyQuaternion(Q[p])); }
  }
  return { Q, P };
}

/** Two-bone IK. Returns the world rotations of the first two bones and the reached end point. */
function ik2(l, p0, target, pole, d1, d2) {
  const to = target.clone().sub(p0); let D2 = to.length();
  const reach = l.L1 + l.L2 - 1e-4, lo = Math.abs(l.L1 - l.L2) + 1e-3;
  const a = to.clone().normalize();
  D2 = clamp(D2, lo, reach);
  const x = (D2 * D2 + l.L1 * l.L1 - l.L2 * l.L2) / (2 * D2), y = Math.sqrt(Math.max(0, l.L1 * l.L1 - x * x));
  let pp = pole.clone().sub(a.clone().multiplyScalar(pole.dot(a)));
  if (pp.lengthSq() < 1e-8) pp = V3(0, 0, 1).sub(a.clone().multiplyScalar(a.z));
  pp.normalize();
  const knee = p0.clone().addScaledVector(a, x).addScaledVector(pp, y), end = p0.clone().addScaledVector(a, D2);
  const q1 = new THREE.Quaternion().setFromUnitVectors(d1, knee.clone().sub(p0).normalize());
  const q2 = new THREE.Quaternion().setFromUnitVectors(d2, end.clone().sub(knee).normalize());
  return { q1, q2, knee, end, clamped: to.length() > reach ? to.length() - reach : 0 };
}

/**
 * Controls -> { local: Quaternion[] (per bone), hipsOff: Vector3, info }. `c` holds a number for every name in CTL.
 */
export function solve(rig, c) {
  const local = Array.from({ length: NB }, idQ), I = rig.I;
  const set = (n, q) => { local[I(n)] = q; };
  const hipsOff = V3(c['hips.x'], c['hips.y'], c['hips.z']);
  set('hips', eul(c['hips.pitch'], c['hips.yaw'], c['hips.roll']));
  const lean = c['spine.lean'], tw = c['spine.twist'], bd = c['spine.bend'];
  set('spine1', eul(lean * 0.30, tw * 0.20, bd * 0.25)); set('spine2', eul(lean * 0.35, tw * 0.40, bd * 0.35)); set('spine3', eul(lean * 0.35, tw * 0.40, bd * 0.40));
  set('neck', eul(c['neck.pitch'], c['neck.yaw'], c['neck.roll'])); set('head', eul(c['head.pitch'], c['head.yaw'], c['head.roll']));
  set('jaw', eul(c['jaw'], 0, 0));
  for (const s of ['L', 'R']) { const m = s === 'L' ? 1 : -1; set('clavicle_' + s, eul(0, -m * c[`clav${s}.fwd`], m * c[`clav${s}.up`])); }
  for (let i = 1; i <= 8; i++) {
    const prof = [0.6, 0.8, 1, 1.15, 1.3, 1.4, 1.5, 1.5][i - 1];
    const yaw = c['tail.yaw'] / 8 + c['tail.sway'] * prof * Math.sin(c['tail.phase'] - (i - 1) * c['tail.lag']);
    const pit = c['tail.pitch'] / 8 + 0.35 * c['tail.sway'] * prof * Math.sin(c['tail.phase'] * 2 - (i - 1) * c['tail.lag'] * 2) - (i === 1 ? 0.9 * c['hips.pitch'] : 0);   // the tail does not follow the hips' pitch
    set('tail' + i, eul(pit, yaw, 0));
  }
  set('cloth_F', eul(c['cloth.F'], 0, 0)); set('cloth_B', eul(c['cloth.B'], 0, 0)); set('cloth_L', eul(0, 0, c['cloth.L'])); set('cloth_R', eul(0, 0, c['cloth.R']));
  set('chain_neck1', eul(c['chain.x'], 0, c['chain.z'])); set('chain_neck2', eul(c['chain.x'] * 0.8, 0, c['chain.z'] * 0.8));
  set('belt_chain1', eul(c['belt.x'], 0, c['belt.z'])); set('belt_chain2', eul(c['belt.x'] * 0.8, 0, c['belt.z'] * 0.8));
  // the tail never sinks into the ground: from the root outwards, a segment that would dip below its bind-pose height is raised about the segment before it
  for (let pass = 0; pass < 2; pass++) for (let i = 2; i <= 8; i++) {
    const g = fk(rig, local, hipsOff), y = g.P[I('tail' + i)].y, floor = TAIL_RADIUS[i - 1];
    if (y >= floor) continue;
    const par = I('tail' + (i - 1)), len = rig.O[I('tail' + i)].length();
    const rot = new THREE.Euler().setFromQuaternion(local[par], 'YXZ');
    rot.x += Math.asin(Math.min(1, (floor - y) / len)) * 1.0;
    local[par] = new THREE.Quaternion().setFromEuler(rot);
  }
  // phase A: everything except the limbs
  let f = fk(rig, local, hipsOff);
  const info = { clamped: {} };
  for (const s of ['L', 'R']) {
    const m = s === 'L' ? 1 : -1;
    // arm: target in the chest frame (the spine3 bone's world frame)
    const l = rig.limbs['arm' + s], chestQ = f.Q[I('spine3')], cf = V3(0, 0, 1).applyQuaternion(chestQ);
    const chest = new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.atan2(cf.x, cf.z));      // the chest's turn only (not its lean): hands keep their height when the torso folds
    const shoulder = f.P[I('upperarm_' + s)];
    const tgt = shoulder.clone().add(V3(m * c[`arm${s}.x`], c[`arm${s}.y`], c[`arm${s}.z`]).applyQuaternion(chest));
    const pole = V3(m * c[`arm${s}.px`], c[`arm${s}.py`], c[`arm${s}.pz`]).applyQuaternion(chest);
    const r = ik2(l, shoulder, tgt, pole, l.d1, l.d2);
    const qc = f.Q[I('clavicle_' + s)];
    local[I('upperarm_' + s)] = qc.clone().invert().multiply(r.q1);
    local[I('forearm_' + s)] = r.q1.clone().invert().multiply(r.q2);
    local[I('hand_' + s)] = eul(c[`arm${s}.hx`], m * c[`arm${s}.hy`], m * c[`arm${s}.hz`]);
    const cu = c[`arm${s}.curl`], th = c[`arm${s}.thumb`];
    local[I('fingers_' + s)] = eul(0, 0, -m * 95 * cu); local[I('fingertips_' + s)] = eul(0, 0, -m * 70 * cu);
    local[I('thumb_' + s)] = eul(0, 0, -m * 55 * th);
    info.clamped['arm' + s] = r.clamped;
    // leg: ankle target in the character frame
    const ll = rig.limbs['leg' + s], hip = f.P[I('thigh_' + s)];
    const lt = V3(m * c[`foot${s}.x`], rig.restAnkleY + c[`foot${s}.y`], c[`foot${s}.z`]);
    const lr = ik2(ll, hip, lt, V3(m * c[`foot${s}.px`], 1.2, 1), ll.d1, ll.d2);
    const footWorld = eul(c[`foot${s}.pitch`], m * c[`foot${s}.yaw`], 0), toeQ = eul(c[`foot${s}.toe`], 0, 0);
    // heel, ball and toe tips of the foot stay above the floor: the ankle target rises by whatever the pitched foot would sink
    const toeJ = rig.O[I('toe_' + s)].clone(); toeJ.x *= m; toeJ.applyQuaternion(footWorld);
    const tip = V3(0, -0.027, 0.24).applyQuaternion(footWorld.clone().multiply(toeQ)).add(toeJ);
    const heel = V3(0, -0.149, -0.15).applyQuaternion(footWorld);
    const sink = Math.min(lt.y + heel.y, lt.y + toeJ.y - 0.027, lt.y + tip.y);
    let lr2 = lr;
    if (sink < 0) { lt.y -= sink; lr2 = ik2(ll, hip, lt, V3(m * c[`foot${s}.px`], 1.2, 1), ll.d1, ll.d2); }
    local[I('thigh_' + s)] = f.Q[I('hips')].clone().invert().multiply(lr2.q1);
    local[I('shin_' + s)] = lr2.q1.clone().invert().multiply(lr2.q2);
    local[I('foot_' + s)] = lr2.q2.clone().invert().multiply(footWorld);
    local[I('toe_' + s)] = toeQ;
    info.clamped['leg' + s] = lr2.clamped;
  }
  return { local, hipsOff, info };
}

// ───────── timelines ─────────
const EASE = {
  lin: (x) => x, smooth: sm, in: (x) => x * x, in3: (x) => x * x * x, out: (x) => 1 - (1 - x) * (1 - x), out3: (x) => 1 - Math.pow(1 - x, 3),
  back: (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  hold: () => 0,
};
/** keys = [{ t, e?: ease name (how it arrives), ...partial controls }]. Returns t -> complete controls (a control with no key stays standing). */
export function timeline(keys, base = STAND) {
  const per = {};
  for (const k of keys) for (const [n, v] of Object.entries(k)) { if (n === 't' || n === 'e') continue; if (!(n in CTL)) throw new Error('unknown control ' + n); (per[n] ??= []).push([k.t, v, k.e ?? 'smooth']); }
  for (const [n, ks] of Object.entries(per)) if (ks[0][0] > 0) ks.unshift([0, base[n], 'lin']);
  return (t) => {
    const c = { ...base };
    for (const [n, ks] of Object.entries(per)) {
      if (t <= ks[0][0]) { c[n] = ks[0][1]; continue; }
      if (t >= ks[ks.length - 1][0]) { c[n] = ks[ks.length - 1][1]; continue; }
      let i = 0; while (ks[i + 1][0] < t) i++;
      const [t0, v0] = ks[i], [t1, v1, e] = ks[i + 1];
      c[n] = lerp(v0, v1, EASE[e]((t - t0) / (t1 - t0)));
    }
    return c;
  };
}

// ───────── baking ─────────
/** Sample controls(t) at FPS over `duration` and return glTF tracks (node = bone index + 1) plus the sampled controls/pose per frame (for checks). */
export function bake(rig, fn, duration, { loop = false } = {}) {
  const N = Math.round(duration * FPS), frames = [];
  for (let f = 0; f <= N; f++) {
    const t = Math.min(f / FPS, duration), c = loop && f === N ? frames[0].c : fn(t, f === N && loop ? 0 : t / duration);
    const s = solve(rig, c); frames.push({ t, c, ...s });
  }
  const tracks = [];
  for (let b = 0; b < NB; b++) {
    const qs = frames.map(fr => fr.local[b].clone());
    for (let k = 1; k < qs.length; k++) if (qs[k].dot(qs[k - 1]) < 0) qs[k].set(-qs[k].x, -qs[k].y, -qs[k].z, -qs[k].w);
    const moving = qs.some(q => 2 * Math.acos(Math.min(1, Math.abs(q.w))) > 0.0008);
    if (moving) tracks.push({ node: b + 1, path: 'rotation', times: frames.map(fr => +fr.t.toFixed(5)), values: qs.flatMap(q => [q.x, q.y, q.z, q.w].map(v => +v.toFixed(5))) });
  }
  const h = rig.idx.hips, hips = frames.map(fr => fr.hipsOff);
  if (hips.some(v => v.lengthSq() > 1e-10)) {
    const base = rig.O[h];
    tracks.push({ node: h + 1, path: 'translation', times: frames.map(fr => +fr.t.toFixed(5)), values: hips.flatMap(v => [base.x + v.x, base.y + v.y, base.z + v.z].map(x => +x.toFixed(5))) });
  }
  return { tracks, frames, N };
}

// ───────── gait helpers ─────────
const periodic = (a, k) => a.map((_, i) => { let s = 0, w = 0; for (let d = -k; d <= k; d++) { const g = Math.exp(-(d * d) / (k * k / 2 + 1e-9)); s += a[(i + d + a.length * 4) % a.length] * g; w += g; } return s / w; });

/**
 * A walking/running cycle: planted feet move back at the body's speed in the character frame, swinging feet arc forward; the hips ride at the
 * highest height both planted legs allow (smoothed), the torso, arms, head and tail answer.
 */
function gaitClip(rig, o) {
  const T = o.T, stride = o.stride, A = stride * o.duty / 2, N = Math.round(T * FPS);
  const footAt = (u, off) => {
    const ph = (((u + off) % 1) + 1) % 1, d = o.duty;
    if (ph < d) { const s = ph / d; return { z: o.zc + A - 2 * A * s, y: 0, stance: true, s, w: 0 }; }
    const w = (ph - d) / (1 - d), e = o.swingEase(w);
    return { z: o.zc - A + 2 * A * e, y: o.lift * Math.pow(Math.sin(Math.PI * w), 0.85), stance: false, s: 1, w };
  };
  const Lmax = rig.limbs.legL.L1 + rig.limbs.legL.L2, Leff = Lmax * o.legK;
  // hips height per frame from the planted legs
  const raw = [];
  for (let f = 0; f < N; f++) {
    const u = f / N, hs = [];
    for (const off of [0, 0.5]) { const ft = footAt(u, off); if (ft.stance) { const dz = ft.z - 0, dx = o.footX - 0; hs.push(Math.sqrt(Math.max(0.05, Leff * Leff - dz * dz - dx * dx * 0)) + rig.restAnkleY); } }
    raw.push(hs.length ? Math.min(...hs) : NaN);
  }
  // flight: bridge the gaps with an arc rising above both ends
  for (let f = 0; f < N; f++) if (Number.isNaN(raw[f])) {
    let a = f, b = f; while (Number.isNaN(raw[(a - 1 + N) % N])) a--; while (Number.isNaN(raw[(b + 1) % N])) b++;
    const y0 = raw[(a - 1 + N) % N], y1 = raw[(b + 1) % N], span = b - a + 2, t = (f - a + 1) / span;
    raw[f] = lerp(y0, y1, t) + o.flight * 4 * t * (1 - t);
  }
  const hipsY = periodic(raw, Math.max(1, Math.round(N * o.smooth))).map(y => y - rig.hipsY - o.sink);
  const fn = (t, u0) => {
    const u = t / T, f = Math.min(N - 1, Math.round(u * N) % N), c = { ...STAND };
    const w = 2 * Math.PI * u, cw = Math.cos(w), sw = Math.sin(w);
    const Lf = footAt(u, 0), Rf = footAt(u, 0.5);
    for (const [s, ft] of [['L', Lf], ['R', Rf]]) {
      c[`foot${s}.x`] = o.footX; c[`foot${s}.z`] = ft.z; c[`foot${s}.y`] = ft.y;
      const sp = ft.stance ? (ft.s > 0.82 ? (ft.s - 0.82) / 0.18 : 0) : 0;
      c[`foot${s}.pitch`] = ft.stance ? o.heelOff * sp * sp - (ft.s < 0.12 ? (1 - ft.s / 0.12) * 6 : 0) : lerp(o.heelOff, -o.toeUp, EASE.smooth(Math.min(1, ft.w * 1.4)));
      c[`foot${s}.toe`] = ft.stance ? 35 * sp : lerp(35, 0, Math.min(1, ft.w * 2));
    }
    c['hips.y'] = hipsY[f];
    c['hips.x'] = o.sway * Math.sin(w + o.swayPh);
    c['hips.yaw'] = -o.hipYaw * cw; c['hips.roll'] = o.hipRoll * Math.sin(w + o.swayPh); c['hips.pitch'] = o.hipPitch * Math.cos(2 * w);
    c['spine.twist'] = o.twist * cw; c['spine.bend'] = -o.hipRoll * 1.1 * Math.sin(w + o.swayPh);
    c['spine.lean'] = o.lean + o.leanBob * Math.cos(2 * w + o.bobPh);
    c['neck.pitch'] = o.neck - o.leanBob * 0.8 * Math.cos(2 * w + o.bobPh); c['head.pitch'] = STAND['head.pitch'] + o.headPitch - o.leanBob * 0.4 * Math.cos(2 * w + o.bobPh);
    c['neck.yaw'] = -o.twist * 0.55 * cw + 3 * Math.sin(w + 1); c['head.yaw'] = -o.twist * 0.25 * cw; c['neck.roll'] = 2.5 * Math.sin(w + o.swayPh);
    c['jaw'] = 3 + o.jaw * (0.5 + 0.5 * Math.cos(2 * w));
    for (const [s, sg] of [['L', 1], ['R', -1]]) {
      const ph = w + (s === 'R' ? Math.PI : 0) + o.armLag;       // arm swings against the same-side leg
      c[`arm${s}.z`] = o.armZ + o.armSwing * Math.cos(ph + Math.PI) * (1);
      c[`arm${s}.y`] = o.armY - 0.05 * Math.abs(Math.cos(ph)) * o.armLift;
      c[`arm${s}.x`] = o.armX + 0.03 * Math.sin(ph);
      c[`arm${s}.px`] = o.pole[0]; c[`arm${s}.py`] = o.pole[1] + 0.3 * Math.cos(ph) * o.armLift; c[`arm${s}.pz`] = o.pole[2];
      c[`arm${s}.curl`] = o.curl; c[`arm${s}.thumb`] = 0.3;
      c[`clav${s}.up`] = o.shrug * Math.sin(2 * w + o.bobPh + 1) + o.shrug0; c[`clav${s}.fwd`] = sg * 2 * Math.sin(w);
    }
    c['tail.sway'] = o.tailSway; c['tail.phase'] = w + o.tailPh; c['tail.lag'] = 0.55; c['tail.yaw'] = o.hipYaw * cw * 0.6;
    c['tail.pitch'] = o.tailPitch + o.tailBob * Math.cos(2 * w + o.bobPh);
    c['cloth.F'] = o.cloth * Math.cos(w); c['cloth.B'] = -o.cloth * Math.cos(w) * 0.7; c['cloth.L'] = o.cloth * 0.5 * Math.sin(w); c['cloth.R'] = o.cloth * 0.5 * Math.sin(w + 1);
    c['chain.x'] = o.chain * Math.cos(2 * w - 0.8); c['chain.z'] = o.chain * 0.6 * Math.sin(w); c['belt.x'] = o.chain * 1.2 * Math.cos(2 * w - 0.4); c['belt.z'] = o.chain * Math.sin(w + 0.5);
    return c;
  };
  return { fn, T, stride, naturalSpeed: stride / T };
}

// ───────── the clip definitions ─────────
export function buildClips(j) {
  const rig = makeRig(j), clips = [];
  const add = (name, duration, fn, { loop = false, markers = {}, extras } = {}) => {
    const b = bake(rig, fn, duration, { loop });
    const mk = { ...markers };
    if (mk.impact !== undefined) {      // where the fists are at the impact frame (scale 1, metres from the character's origin = the hips' ground point)
      const fr = b.frames[Math.round(mk.impact * FPS)], P = fk(rig, fr.local, fr.hipsOff).P, hands = ['hand_L', 'hand_R'].map(n => P[rig.idx[n]]);
      mk.reach = Math.max(...hands.map(h => Math.hypot(h.x, h.z))) + 0.12;
      mk.hitHeight = Math.min(...hands.map(h => h.y));
    }
    for (const k of Object.keys(mk)) if (typeof mk[k] === 'number') mk[k] = +mk[k].toFixed(4);
    clips.push({ name, duration, loop, tracks: b.tracks, markers: mk, extras, frames: b.frames });
  };

  // idle: calm breathing (one breath per 2 s), heavy shoulders rising, the head swings slowly from side to side, the tail sways
  add('idle', 4, (t, u) => {
    const w = 2 * Math.PI * (t / 4), c = { ...STAND }, br = Math.sin(2 * w - 0.3), br2 = Math.sin(2 * w - 0.9);
    c['hips.y'] = STAND['hips.y'] + 0.006 * br; c['hips.x'] = 0.022 * Math.sin(w); c['hips.roll'] = 1.6 * Math.sin(w); c['hips.yaw'] = 1.5 * Math.sin(w + 0.8);
    c['spine.lean'] = 5 + 1.4 * br; c['spine.bend'] = -1.8 * Math.sin(w); c['spine.twist'] = -2 * Math.sin(w + 0.8);
    c['clavL.up'] = 3.2 * br2; c['clavR.up'] = 3.2 * br2; c['clavL.fwd'] = 1.5 * br; c['clavR.fwd'] = 1.5 * br;
    c['neck.yaw'] = 20 * Math.sin(w - 0.5); c['head.yaw'] = 12 * Math.sin(w - 0.9); c['neck.roll'] = 3 * Math.sin(w - 0.5); c['head.roll'] = 2 * Math.sin(w - 1);
    c['neck.pitch'] = STAND['neck.pitch'] + 2.5 * br2 + 1.2 * Math.sin(w + 2); c['head.pitch'] = STAND['head.pitch'] - 1.5 * br2;
    c['jaw'] = 3 + 2.2 * (0.5 + 0.5 * Math.sin(2 * w + 1));
    for (const [s, sg] of [['L', 1], ['R', -1]]) {
      const p = w + (s === 'R' ? 0.9 : 0);
      c[`arm${s}.z`] = 0.08 + 0.025 * Math.sin(p + 0.5) + 0.01 * br; c[`arm${s}.y`] = -0.76 + 0.015 * br2; c[`arm${s}.x`] = 0.22 + 0.025 * Math.sin(p);
      c[`arm${s}.curl`] = 0.55 + 0.08 * Math.sin(w * 2 + (s === 'R' ? 1.7 : 0)); c[`arm${s}.thumb`] = 0.3 + 0.1 * Math.sin(w + sg);
    }
    c['tail.sway'] = 5; c['tail.phase'] = w - 0.4; c['tail.lag'] = 0.5; c['tail.yaw'] = 3 * Math.sin(w + 1); c['tail.pitch'] = 0.4 * br;
    c['cloth.F'] = 2.5 * Math.sin(w + 0.2) + 1.2 * br; c['cloth.B'] = -2 * Math.sin(w + 0.2); c['cloth.L'] = 2 * Math.sin(w + 1.2); c['cloth.R'] = 2 * Math.sin(w + 2);
    c['chain.x'] = 3 * Math.sin(w + 0.4) + 2 * br; c['chain.z'] = 2 * Math.sin(w * 2 + 1); c['belt.x'] = 3 * Math.sin(w - 0.6); c['belt.z'] = 2.5 * Math.sin(w + 0.9);
    return c;
  }, { loop: true });

  const WALK = {
    T: 1.2, stride: 1.05, duty: 0.64, zc: 0.02, footX: 0.30, lift: 0.13, legK: 0.975, smooth: 0.05, flight: 0, sink: 0.0, swingEase: (w) => EASE.smooth(w) * 0.85 + w * 0.15,
    sway: 0.05, swayPh: 0.3, hipYaw: 6, hipRoll: 3.2, hipPitch: 1, twist: 11, lean: 8, leanBob: 1.6, bobPh: 0.3, neck: -12, headPitch: 0, jaw: 3,
    armZ: 0.10, armSwing: 0.17, armY: -0.74, armX: 0.24, armLift: 1, armLag: -0.35, pole: [0.5, -0.1, -1], curl: 0.6, shrug: 2, shrug0: 0,
    tailSway: 9, tailPh: -0.6, tailPitch: 0, tailBob: 1.5, heelOff: 22, toeUp: 12, cloth: 5, chain: 4,
  };
  const walk = gaitClip(rig, WALK);
  add('walk', WALK.T, walk.fn, { loop: true, markers: { stride: WALK.stride, naturalSpeed: +walk.naturalSpeed.toFixed(3) } });

  const RUN = {
    T: 0.7, stride: 2.1, duty: 0.42, zc: 0.05, footX: 0.30, lift: 0.34, legK: 0.93, smooth: 0.05, flight: 0.05, sink: 0.04, swingEase: (w) => EASE.smooth(w) * 0.8 + w * 0.2,
    sway: 0.04, swayPh: 0.3, hipYaw: 8, hipRoll: 2.5, hipPitch: 2, twist: 18, lean: 26, leanBob: 3, bobPh: 0.2, neck: -38, headPitch: -6, jaw: 14,
    armZ: 0.20, armSwing: 0.32, armY: -0.5, armX: 0.28, armLift: 2, armLag: -0.3, pole: [0.6, -0.1, -1], curl: 0.9, shrug: 3, shrug0: 3,
    tailSway: 7, tailPh: -0.8, tailPitch: 3, tailBob: 3, heelOff: 30, toeUp: 5, cloth: 9, chain: 8,
  };
  const run = gaitClip(rig, RUN);
  add('run', RUN.T, run.fn, { loop: true, markers: { stride: RUN.stride, naturalSpeed: +run.naturalSpeed.toFixed(3) } });

  addAttacks(rig, add);
  return clips;
}

// ───────── attacks and reactions (feet planted by IK; only the keyed controls change) ─────────
// Arm targets are (outward, up, forward) from the shoulder in the chest's yaw frame; the reach of an arm is about 0.84.
const ARMS = (v) => Object.fromEntries(['L', 'R'].flatMap(s => [[`arm${s}.x`, v[0]], [`arm${s}.y`, v[1]], [`arm${s}.z`, v[2]]]));
const BOTH = (name, v) => ({ [`armL.${name}`]: v, [`armR.${name}`]: v });
const REST_ARMS = { ...ARMS([0.22, -0.76, 0.08]), ...BOTH('px', 0.5), ...BOTH('py', -0.1), ...BOTH('pz', -1), ...BOTH('curl', 0.6), 'clavL.up': 0, 'clavR.up': 0 };
const REST = { 'hips.x': 0, 'hips.y': -0.05, 'hips.z': 0, 'hips.pitch': 0, 'hips.yaw': 0, 'hips.roll': 0, 'spine.lean': 4, 'spine.twist': 0, 'spine.bend': 0, 'neck.pitch': -10, 'neck.yaw': 0, 'neck.roll': 0, 'head.pitch': -10, 'head.yaw': 0, 'head.roll': 0, 'jaw': 3, 'footL.x': 0.30, 'footR.x': 0.30, 'footL.z': -0.044, 'footR.z': -0.044, 'footL.y': 0, 'footR.y': 0, ...REST_ARMS, 'tail.yaw': 0, 'tail.pitch': 0, 'tail.sway': 0 };
/** Key times sit on the 30 fps frame grid so an impact pose is baked exactly. */
const F = (t) => Math.round(t * FPS) / FPS;
const at = (t, e, o) => ({ t: F(t), e, ...o });
const wide = { 'footL.x': 0.36, 'footR.x': 0.36 };

function addAttacks(rig, add) {
  // swing_overhead: both fists up over the head while the body arches back, a held beat, then a crushing double-fist slam, rebound, recovery
  const OH = { T: 1.5, impact: F(1.1) };
  add('swing_overhead', OH.T, timeline([
    { t: 0, ...REST },
    at(0.14, 'smooth', { ...wide, 'hips.y': -0.13, 'spine.lean': 0, ...ARMS([0.2, -0.45, 0.22]), ...BOTH('curl', 0.95), 'neck.pitch': -30, 'head.pitch': -34, 'jaw': 8 }),
    at(0.58, 'smooth', { 'hips.y': -0.07, 'hips.z': -0.09, 'hips.pitch': -6, 'spine.lean': -22, ...ARMS([0.14, 0.55, 0.05]), ...BOTH('px', 0.9), ...BOTH('pz', -0.7), 'neck.pitch': -38, 'head.pitch': -34, 'jaw': 24, 'clavL.up': 9, 'clavR.up': 9 }),
    at(0.86, 'out', { 'hips.y': -0.03, 'hips.z': -0.12, 'hips.pitch': -9, 'spine.lean': -34, ...ARMS([0.1, 0.76, -0.1]), 'neck.pitch': -46, 'head.pitch': -36, 'jaw': 40, 'clavL.up': 13, 'clavR.up': 13 }),
    at(0.97, 'smooth', { 'hips.y': -0.02, 'hips.z': -0.13, 'spine.lean': -37, 'jaw': 44, ...ARMS([0.1, 0.8, -0.12]) }),
    // the slam: the torso folds forward, the hips drop and shift, the fists hammer the ground in front
    at(OH.impact, 'in', { 'hips.y': -0.38, 'hips.z': 0.26, 'hips.pitch': 14, 'spine.lean': 68, ...ARMS([0.16, -0.82, 0.22]), ...BOTH('px', 1), ...BOTH('pz', -0.5), 'neck.pitch': -8, 'head.pitch': -14, 'jaw': 30, 'clavL.up': -3, 'clavR.up': -3, 'footL.z': 0.10, 'footR.z': -0.08 }),
    at(1.22, 'out', { 'hips.y': -0.33, 'hips.z': 0.21, 'spine.lean': 62, 'jaw': 12, 'neck.pitch': -18, 'head.pitch': -22, 'clavL.up': 0, 'clavR.up': 0 }),
    at(OH.T, 'smooth', { ...REST, 'footL.z': -0.044, 'footR.z': -0.044 }),
  ]), { markers: { impact: OH.impact } });

  // swing_sweep: a wide haymaker with the right arm. The torso winds up to the right with the arm drawn back, the body unwinds through the front
  // (the arm stays out straight, so the fist sweeps a 100 degree arc at chest height), follow-through across the body, recovery.
  const SW = { T: 1.4, impact: F(0.7), wind: 0.5, follow: F(0.9) };
  add('swing_sweep', SW.T, timeline([
    { t: 0, ...REST },
    at(0.16, 'smooth', { ...wide, 'hips.y': -0.12, 'hips.yaw': -8, 'spine.twist': -12, 'spine.lean': 8, 'jaw': 14, 'neck.pitch': -16, 'neck.yaw': 8, ...{ 'armL.x': 0.2, 'armL.y': -0.35, 'armL.z': 0.4 }, 'armR.x': 0.4, 'armR.y': -0.35, 'armR.z': -0.2 }),
    at(SW.wind, 'out', { 'hips.y': -0.16, 'hips.x': -0.04, 'hips.yaw': -26, 'hips.roll': -3, 'spine.twist': -38, 'spine.bend': 5, 'spine.lean': 10, 'jaw': 30, 'neck.pitch': -16, 'neck.yaw': 40, 'head.yaw': 22,
      'armR.x': 0.62, 'armR.y': 0.12, 'armR.z': -0.52, 'armR.px': 0.2, 'armR.py': -0.6, 'armR.pz': -1, 'armR.curl': 1, 'armL.x': 0.12, 'armL.y': -0.15, 'armL.z': 0.52, 'armL.curl': 1, 'clavR.fwd': -8, 'clavR.up': 5, 'tail.yaw': 20 }),
    at(F(SW.wind + 0.09), 'smooth', { 'hips.yaw': -29, 'spine.twist': -42, 'armR.z': -0.55, 'jaw': 34 }),
    // the sweep: unwind through the front
    at(SW.impact, 'in', { 'hips.y': -0.18, 'hips.x': 0.04, 'hips.yaw': 24, 'hips.roll': 2, 'spine.twist': 38, 'spine.bend': -3, 'spine.lean': 16, 'jaw': 24, 'neck.yaw': -18, 'head.yaw': -10,
      'armR.x': 0.7, 'armR.y': 0.04, 'armR.z': 0.28, 'armR.px': 0.3, 'armR.py': -0.8, 'armR.pz': -0.6, 'armL.x': 0.3, 'armL.y': -0.5, 'armL.z': 0.1, 'clavR.fwd': 6, 'tail.yaw': -26, 'footL.z': 0.06 }),
    at(SW.follow, 'out', { 'hips.y': -0.14, 'hips.yaw': 34, 'spine.twist': 50, 'spine.lean': 14, 'armR.x': 0.3, 'armR.y': 0.0, 'armR.z': 0.7, 'neck.yaw': -30, 'head.yaw': -18, 'tail.yaw': -34, 'jaw': 16 }),
    at(SW.T, 'smooth', { ...REST, 'footL.z': -0.044 }),
  ]), { markers: { impact: SW.impact, windup: SW.wind, followThrough: SW.follow } });

  // swing_backhand: the quick return stroke with the same arm for combos: a short snap to the cross-body position, then the backhand through the front
  const BH = { T: 0.9, impact: F(0.33), cock: F(0.13) };
  add('swing_backhand', BH.T, timeline([
    { t: 0, ...REST },
    at(BH.cock, 'out3', { ...wide, 'hips.y': -0.14, 'hips.yaw': 30, 'spine.twist': 46, 'spine.lean': 12, 'jaw': 16, 'neck.yaw': -30, 'head.yaw': -16,
      'armR.x': 0.15, 'armR.y': 0.0, 'armR.z': 0.7, 'armR.px': 0.3, 'armR.py': -0.8, 'armR.pz': -0.6, 'armR.curl': 1, 'armL.x': 0.2, 'armL.y': -0.4, 'armL.z': 0.2, 'tail.yaw': -30 }),
    at(BH.impact, 'in', { 'hips.y': -0.18, 'hips.x': -0.03, 'hips.yaw': -6, 'spine.twist': -10, 'spine.lean': 18, 'jaw': 26, 'neck.yaw': 6, 'head.yaw': 4,
      'armR.x': 0.4, 'armR.y': 0.0, 'armR.z': 0.72, 'tail.yaw': 5, 'footR.z': 0.04 }),
    at(F(0.45), 'out', { 'hips.yaw': -26, 'spine.twist': -44, 'spine.lean': 14, 'armR.x': 0.74, 'armR.y': 0.0, 'armR.z': 0.05, 'neck.yaw': 30, 'head.yaw': 16, 'tail.yaw': 32, 'jaw': 14 }),
    at(F(0.5), 'lin', { 'hips.yaw': -27, 'spine.twist': -46 }),
    at(BH.T, 'smooth', { ...REST, 'footR.z': -0.044 }),
  ]), { markers: { impact: BH.impact, cock: BH.cock } });

  // roar: gather (crouch, fists to the chest), then the head is thrown back, jaw wide, arms spread, the chest heaving; holds, then settles
  const RO = { T: 2.0, peak: F(0.7), end: F(1.6) };
  const roarFn = timeline([
    { t: 0, ...REST },
    at(F(0.4), 'smooth', { ...wide, 'hips.y': -0.12, 'spine.lean': 16, 'neck.pitch': -12, 'head.pitch': -18, 'jaw': 4, ...ARMS([0.12, -0.5, 0.42]), ...BOTH('curl', 1), 'clavL.up': 7, 'clavR.up': 7, 'tail.pitch': -4 }),
    at(RO.peak, 'back', { ...wide, 'hips.y': -0.02, 'hips.pitch': -5, 'spine.lean': -24, 'neck.pitch': -72, 'head.pitch': -42, 'jaw': 56, ...ARMS([0.78, 0.2, 0.22]), ...BOTH('px', 0.2), ...BOTH('py', -1), ...BOTH('pz', -0.3), ...BOTH('curl', 0.12), ...BOTH('thumb', 0), 'clavL.up': 10, 'clavR.up': 10, 'tail.pitch': 10 }),
    at(RO.end, 'lin', { 'jaw': 56 }),
    at(RO.T, 'smooth', { ...REST, 'footL.x': 0.30, 'footR.x': 0.30 }),
  ]);
  add('roar', RO.T, (t) => {
    const c = roarFn(t), act = sm((t - RO.peak + 0.1) / 0.2) * (1 - sm((t - RO.end) / 0.3)), w = 2 * Math.PI * 9 * t;
    c['spine.lean'] += act * 1.6 * Math.sin(w); c['clavL.up'] += act * 2.5 * Math.sin(w + 0.6); c['clavR.up'] += act * 2.5 * Math.sin(w + 0.6);
    c['jaw'] += act * 4 * Math.sin(w * 1.5); c['hips.y'] += act * 0.006 * Math.sin(w + 1); c['head.roll'] = act * 2.5 * Math.sin(w * 0.5); c['neck.yaw'] = act * 5 * Math.sin(w * 0.35);
    c['tail.sway'] = 4 * act; c['tail.phase'] = w * 0.2; c['cloth.F'] = 6 * act * Math.sin(w + 1); c['cloth.B'] = -5 * act * Math.sin(w + 1);
    return c;
  }, { markers: { peak: RO.peak, holdEnd: RO.end } });

  // hurt: a flinch: the body is knocked back, the head snaps up, the arms jolt out, then it shakes it off
  add('hurt', 0.5, timeline([
    { t: 0, ...REST },
    at(F(0.1), 'out3', { 'hips.y': -0.12, 'hips.z': -0.13, 'hips.pitch': -5, 'spine.lean': -12, 'spine.twist': 14, 'spine.bend': 7, 'neck.pitch': -48, 'neck.yaw': 18, 'head.pitch': -38, 'head.roll': 8, 'jaw': 34,
      ...ARMS([0.5, -0.45, 0.15]), ...BOTH('curl', 0.2), 'clavL.up': 9, 'clavR.up': 7, 'tail.yaw': -14, 'tail.pitch': 6 }),
    at(F(0.2), 'smooth', { 'hips.y': -0.09, 'hips.z': -0.09, 'spine.lean': -6, 'spine.twist': 8, 'jaw': 22, 'neck.pitch': -42 }),
    at(0.5, 'smooth', { ...REST }),
  ]), { markers: { peak: F(0.1) } });

  // death: staggers back with the arms flung up, the knees buckle, it falls forward onto its fists and chest, and lies; the last pose is held
  const DT = { T: 2.5 };
  add('death', DT.T, timeline([
    { t: 0, ...REST },
    at(F(0.3), 'out', { ...wide, 'hips.y': -0.12, 'hips.z': -0.20, 'hips.pitch': -6, 'spine.lean': -20, 'spine.twist': 10, 'neck.pitch': -60, 'neck.yaw': 12, 'head.pitch': -40, 'jaw': 48, ...ARMS([0.6, 0.4, 0.1]), ...BOTH('curl', 0.15), 'clavL.up': 10, 'clavR.up': 10, 'footR.z': -0.30, 'tail.pitch': 8 }),
    at(F(0.55), 'smooth', { 'hips.y': -0.2, 'hips.z': -0.14, 'spine.lean': -10, 'neck.pitch': -48, 'head.pitch': -34, 'jaw': 30, ...ARMS([0.5, -0.35, 0.2]), 'footR.z': -0.34, 'footR.y': 0 }),
    // buckle: the knees give way
    at(F(1.1), 'in', { 'hips.y': -0.50, 'hips.z': -0.02, 'hips.pitch': 6, 'spine.lean': 22, 'neck.pitch': -14, 'head.pitch': -20, 'jaw': 16, ...ARMS([0.3, -0.7, 0.28]), ...BOTH('curl', 0.4), 'clavL.up': 0, 'clavR.up': 0,
      'footL.x': 0.34, 'footR.x': 0.34, 'footL.z': -0.52, 'footR.z': -0.52, 'footL.y': -0.04, 'footR.y': -0.04, 'footL.pitch': 40, 'footR.pitch': 40, 'tail.pitch': -4 }),
    // topple forward
    at(F(1.8), 'in', { 'hips.y': -0.40, 'hips.z': 0.30, 'hips.pitch': 26, 'spine.lean': 74, 'neck.pitch': 10, 'head.pitch': 10, 'jaw': 8, ...ARMS([0.3, -0.6, 0.55]), 'footL.x': 0.34, 'footR.x': 0.34, 'footL.z': -0.60, 'footR.z': -0.60, 'footL.y': -0.04, 'footR.y': -0.04, 'footL.pitch': 55, 'footR.pitch': 55, 'tail.pitch': -10 }),
    at(F(2.2), 'out', { 'hips.y': -0.43, 'hips.z': 0.34, 'hips.pitch': 32, 'spine.lean': 86, 'neck.pitch': 16, 'head.pitch': 8, 'jaw': 10, ...ARMS([0.5, -0.5, 0.5]), 'tail.pitch': -12 }),
    at(DT.T, 'smooth', { 'hips.y': -0.44, 'hips.z': 0.36, 'spine.lean': 88, 'jaw': 12 }),
  ]), { markers: { collapse: F(1.1), floor: F(1.8) } });
}
