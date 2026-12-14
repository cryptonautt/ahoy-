// The Blackwing Empress rig: joint layout (scan units, +Z forward, +Y up, +X = her left), skin weights by distance to the bone segments,
// and the three clips ('hover', 'flap', 'cast') authored as per-bone rotations. Pure maths (no files), shared by build-empress.mjs and tests.
import * as THREE from 'three';

// ───────── joints: [name, parent, [x, y, z], group] ─────────
// Right-hand (-x) joints are mirrored from the left (+x) ones; names end in _L / _R.
const J = [];
const add = (name, parent, p, group) => { J.push({ name, parent, p, group }); return J.length - 1; };
const mirror = (p) => [-p[0], p[1], p[2]];

const root = add('root', -1, [0, -0.95, 0], 'root');
const hips = add('hips', root, [0.03, -0.10, 0.12], 'spine');
const spine = add('spine', hips, [0.04, 0.15, 0.15], 'spine');
const chest = add('chest', spine, [0.05, 0.42, 0.14], 'spine');
const neck = add('neck', chest, [0.06, 0.62, 0.17], 'head');
const head = add('head', neck, [0.07, 0.76, 0.17], 'head');
const crown = add('crown', head, [0.07, 0.90, 0.16], 'head');

// skirt and train: two bones down each of four chains (they sway, lagging the hips)
const skirtChains = [
  ['skirt_F', [[0.05, -0.35, 0.28], [0.05, -0.65, 0.30], [0.05, -0.93, 0.36]]],
  ['skirt_B', [[0.05, -0.40, -0.10], [0.05, -0.68, -0.28], [0.05, -0.93, -0.50]]],
  ['skirt_L', [[0.30, -0.40, 0.12], [0.40, -0.68, 0.08], [0.50, -0.93, 0.0]]],
  ['skirt_R', [[-0.30, -0.40, 0.12], [-0.40, -0.68, 0.08], [-0.50, -0.93, 0.0]]],
];
for (const [n, pts] of skirtChains) { let prev = hips; pts.forEach((p, i) => { prev = add(`${n}${i + 1}`, prev, p, 'skirt'); }); }

for (const s of ['L', 'R']) {
  const m = s === 'L' ? (p) => p : mirror;
  // her arms hang asymmetrically in the scan (the right hand is further out), so the arm joints are read off it per side
  const A = s === 'L' ? { el: [0.28, 0.16, 0.13], ha: [0.28, -0.06, 0.17], fi: [0.29, -0.17, 0.20] } : { el: [-0.33, 0.17, 0.13], ha: [-0.38, -0.05, 0.17], fi: [-0.40, -0.16, 0.20] };
  const clav = add(`clavicle_${s}`, chest, m([0.10, 0.52, 0.10]), `arm_${s}`);
  const upper = add(`upperarm_${s}`, clav, m([0.20, 0.50, 0.10]), `arm_${s}`);
  const fore = add(`forearm_${s}`, upper, A.el, `arm_${s}`);
  const hand = add(`hand_${s}`, fore, A.ha, `arm_${s}`);
  add(`fingers_${s}`, hand, A.fi, `arm_${s}`);
  const g = `wing_${s}`;
  const wroot = add(`wing_root_${s}`, chest, m([0.12, 0.50, -0.05]), g);
  const warm = add(`wing_arm_${s}`, wroot, m([0.26, 0.68, -0.07]), g);
  const wrist = add(`wing_wrist_${s}`, warm, m([0.42, 0.77, -0.07]), g);
  const chain = (name, parent, pts) => { let prev = parent; pts.forEach((p, i) => { prev = add(`${name}${i + 1}_${s}`, prev, m(p), g); }); };
  chain('primary_out', wrist, [[0.52, 0.40, -0.10], [0.56, -0.05, -0.13], [0.57, -0.58, -0.17]]);
  chain('primary_mid', wrist, [[0.43, 0.38, -0.08], [0.46, -0.02, -0.11], [0.47, -0.44, -0.14]]);
  chain('inner', wroot, [[0.17, 0.30, -0.05], [0.20, 0.0, -0.07], [0.22, -0.22, -0.08]]);
  chain('secondary', warm, [[0.27, 0.30, -0.07], [0.31, 0.0, -0.10], [0.33, -0.30, -0.12]]);
}
export const JOINTS = J;
export const NAMES = J.map((j) => j.name);
export const indexOf = (n) => NAMES.indexOf(n);
export const CHILDREN = J.map((_, i) => J.flatMap((j, k) => (j.parent === i ? [k] : [])));

// ───────── skin weights ─────────
// Each joint owns the segment to the mean of its children (a leaf owns a stub along its parent's direction). R = influence radius; zs
// stretches the z distance (zs = R / Rz) so the thin wing sheet behind her back does not leak onto the torso in front of it.
const RAD = (n) => /^(hips|spine|chest)$/.test(n) ? [0.24, 0.17] : n === 'neck' ? [0.15, 0.15] : /^(head|crown)$/.test(n) ? [0.24, 0.22]
  : /^skirt_[FB]/.test(n) ? [0.32, 0.30] : /^skirt_[LR]/.test(n) ? [0.30, 0.26] : /^clavicle/.test(n) ? [0.15, 0.15]
  : /^(upperarm|forearm)/.test(n) ? [0.12, 0.12] : /^(hand|fingers)/.test(n) ? [0.10, 0.10]
  : /^wing_root/.test(n) ? [0.17, 0.10] : /^wing_arm/.test(n) ? [0.18, 0.10] : /^wing_wrist/.test(n) ? [0.16, 0.10]
  : /^(primary|secondary|inner)/.test(n) ? [0.15, 0.10] : [0.2, 0.2];
export const SEGMENTS = J.map((j, i) => {
  const a = new THREE.Vector3(...j.p);
  let b;
  const kids = CHILDREN[i];
  if (kids.length) { b = new THREE.Vector3(); kids.forEach((k) => b.add(new THREE.Vector3(...J[k].p))); b.multiplyScalar(1 / kids.length); }
  else { const pp = new THREE.Vector3(...J[j.parent].p); b = a.clone().add(a.clone().sub(pp).multiplyScalar(0.55)); }
  const [R, Rz] = RAD(j.name);
  return { a, b, R, zs: R / Rz, skip: j.name === 'root' };
});
const _v = new THREE.Vector3(), _ab = new THREE.Vector3(), _c = new THREE.Vector3();
const WING_FLOOR = -0.66;
export function skinWeights(p) {
  _v.set(p[0], p[1], p[2]);
  const cand = [];
  SEGMENTS.forEach((s, i) => {
    if (s.skip) return;
    if (_v.y < WING_FLOOR && J[i].group.startsWith('wing_')) return;   // below the longest primaries it is hem, not feather
    _ab.subVectors(s.b, s.a);
    const l2 = Math.max(1e-9, _ab.lengthSq());
    const t = Math.max(0, Math.min(1, _c.subVectors(_v, s.a).dot(_ab) / l2));
    _c.copy(s.a).addScaledVector(_ab, t);
    const dx = _v.x - _c.x, dy = _v.y - _c.y, dz = (_v.z - _c.z) * s.zs;
    const d = Math.hypot(dx, dy, dz);
    cand.push({ i, w: Math.pow(Math.max(0, 1 - d / s.R), 2.2), d: d / s.R });
  });
  // a vertex the wing bones claim belongs to the wing: the skirt and hips must not tug on its feather tips (the long primaries hang down beside the train)
  const claim = cand.reduce((m, c) => (J[c.i].group.startsWith('wing_') ? Math.max(m, c.w) : m), 0);
  if (claim > 0.2) for (const c of cand) if (J[c.i].group === 'skirt' || c.i === hips) c.w = 0;
  cand.sort((x, y) => y.w - x.w);
  let top = cand.slice(0, 4).filter((c) => c.w > 0.001);
  if (!top.length) { cand.sort((x, y) => x.d - y.d); top = [{ i: cand[0].i, w: 1 }]; }
  const sum = top.reduce((a, c) => a + c.w, 0);
  return top.map((c) => ({ i: c.i, w: c.w / sum }));
}

// ───────── clips ─────────
// Bones keep identity rest rotations, so every rotation below is about the MODEL axes at the bone's own pivot (a joint's children follow it):
// +Z rotation lifts a +x (left) wing / swings a hanging limb outward; for the right side the angle is mirrored (s = -1). Euler order Y * Z * X.
export const TAU = Math.PI * 2;
const sm = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
export const FLAP_DOWN = 0.55;   // fraction of the beat spent on the (slow) downstroke
/** Wing height wave r(phase) in [-1, 1]: 1 at the top of the upstroke, -1 at the bottom of the downstroke; slow down, quicker up; zero speed at both ends. Periodic. */
export function beat(phase) {
  const f = phase - Math.floor(phase);
  return f < FLAP_DOWN ? Math.cos(Math.PI * sm(f / FLAP_DOWN)) : -Math.cos(Math.PI * sm((f - FLAP_DOWN) / (1 - FLAP_DOWN)));
}
export const CLIPS = { hover: { duration: 5.5, fps: 20, loop: true }, flap: { duration: 3.0, fps: 30, loop: true }, cast: { duration: 2.0, fps: 30, loop: false } };

// per-chain wing joint parameters: [spread amplitude (rad), phase lag (fraction of a beat)] for bones 1..3
const CHAINS = {
  primary_out: [[0.30, 0.16], [0.18, 0.24], [0.14, 0.32]],
  primary_mid: [[0.22, 0.12], [0.14, 0.20], [0.10, 0.28]],
  secondary: [[0.14, 0.08], [0.09, 0.16], [0.07, 0.24]],
  inner: [[0.08, 0.04], [0.05, 0.10], [0.04, 0.16]],
};
const SKIRT_LAG = { skirt_F: 0.10, skirt_B: 0.18, skirt_L: 0.14, skirt_R: 0.22 };

/**
 * Pose of the rig as per-bone Euler angles [rx, ry, rz] (rad) plus the hips' lift (scan units).
 *   phase  beat phase (turns), amp  flap amplitude (1 = full flap, hover uses a fraction), idle  slow breathing / drift phase (turns),
 *   cast   0..1 how far the casting pose is blended in.
 */
export function poseOf({ phase, amp, idle, cast = 0 }) {
  const e = {};
  const set = (n, rx, ry, rz) => { const o = e[n] ?? (e[n] = [0, 0, 0]); o[0] += rx; o[1] += ry; o[2] += rz; };
  const r = (lag = 0) => beat(phase - lag);
  const A = amp, c = cast, br = Math.sin(TAU * idle);
  for (const [s, S] of [['L', 1], ['R', -1]]) {
    // wing: the whole wing lifts and sweeps; the wrist trails; every feather chain lags further along it
    set(`wing_root_${s}`, 0.03 * r(), -S * (0.04 * A - 0.09 * A * r() + 0.30 * c), S * (0.10 + A * (0.20 + 0.32 * r()) + 0.50 * c));
    set(`wing_arm_${s}`, 0, 0, S * (A * 0.10 * r(0.06) + 0.12 * c));
    set(`wing_wrist_${s}`, 0, -S * A * 0.06 * r(0.12), S * (A * 0.22 * r(0.12) + 0.10 * c));
    for (const [name, spec] of Object.entries(CHAINS)) spec.forEach(([a, lag], k) => set(`${name}${k + 1}_${s}`, A * 0.04 * r(lag), 0, S * (a * (0.35 + A * r(0.1 + lag)) + (name.startsWith('primary') ? 0.55 : 0.30) * c * (3 - k) / 3)));
    // arms: relaxed sway; raised forward and out when casting
    set(`upperarm_${s}`, -1.75 * c, 0, S * (0.05 * br + 0.06 * A * r(0.2) + 0.45 * c));
    set(`forearm_${s}`, -0.55 * c - 0.04 * A, 0, S * 0.03 * A * r(0.28));
    set(`hand_${s}`, -0.15 * c, 0, S * 0.05 * Math.sin(TAU * (idle * 2 + 0.25)));
    set(`clavicle_${s}`, 0, 0, S * 0.10 * c);
  }
  // body: rises on the downstroke, breathes, the head counters the pitch, the skirt trails the hips
  set('chest', 0.012 * br + 0.04 * A * r(0.04) - 0.10 * c, 0, 0);
  set('spine', 0.008 * br - 0.02 * c, 0, 0.012 * Math.sin(TAU * idle));
  set('neck', -0.02 * A * r(0.1) - 0.06 * c, 0.05 * Math.sin(TAU * idle + 1), 0);
  set('head', -0.015 * br - 0.04 * c, 0.04 * Math.sin(TAU * idle + 1.5), 0.02 * Math.sin(TAU * idle + 0.4));
  for (const [n, lag] of Object.entries(SKIRT_LAG)) {
    const side = n.endsWith('L') ? 1 : n.endsWith('R') ? -1 : 0;
    set(`${n}1`, 0.05 * A * -r(lag) + 0.015 * Math.sin(TAU * (idle - lag)), 0, side * (0.03 + 0.012 * Math.sin(TAU * (idle - lag))));
    set(`${n}2`, 0.09 * A * -r(lag + 0.1) + 0.028 * Math.sin(TAU * (idle - lag - 0.12)), 0, side * (0.05 + 0.02 * Math.sin(TAU * (idle - lag - 0.12))));
    set(`${n}3`, 0.12 * A * -r(lag + 0.2) + 0.04 * Math.sin(TAU * (idle - lag - 0.24)), 0, side * (0.06 + 0.03 * Math.sin(TAU * (idle - lag - 0.24))));
  }
  const lift = 0.045 * A * -r(0.06) + 0.012 * br + 0.05 * c;
  return { euler: e, lift };
}

/** The pose of a clip at time t (seconds). Hover = a gentle beat; flap = the full beat; cast = hover with the casting pose raised and held. */
export function clipPose(name, t) {
  const d = CLIPS[name].duration;
  if (name === 'flap') return poseOf({ phase: t / d, amp: 1, idle: t / d * 2 });
  if (name === 'hover') return poseOf({ phase: t / d, amp: 0.24, idle: t / d });
  // cast: ease in over 0.5 s, hold, ease out from 1.1 s; the beat slows while she casts
  const u = t / d * 1.6, k = sm(u / 0.5) * (1 - sm((u - 1.1) / 0.5));
  return poseOf({ phase: sm(t / d), amp: 0.5, idle: t / d, cast: k });
}
export const ANIMATED = NAMES.filter((n) => !['root', 'crown', 'fingers_L', 'fingers_R'].includes(n));
const _q = new THREE.Quaternion(), _qz = new THREE.Quaternion(), _qx = new THREE.Quaternion(), _qy = new THREE.Quaternion(), _a = new THREE.Vector3();
export function quatOfEuler(e, out = new THREE.Quaternion()) {
  _qy.setFromAxisAngle(_a.set(0, 1, 0), e[1]); _qz.setFromAxisAngle(_a.set(0, 0, 1), e[2]); _qx.setFromAxisAngle(_a.set(1, 0, 0), e[0]);
  return out.copy(_qy).multiply(_qz).multiply(_qx);
}

// ───────── posing on the CPU (build-time stretch check, tests, debug renders) ─────────
const _m = new THREE.Matrix4(), _t = new THREE.Matrix4(), _r = new THREE.Matrix4(), _p = new THREE.Vector3();
/** Joint skin matrices (world pose * inverse bind) of a pose from clipPose(), in scan units. */
export function skinMatrices(pose) {
  const W = [], q = new THREE.Quaternion(), out = [];
  J.forEach((jt, i) => {
    const par = jt.parent < 0 ? null : J[jt.parent].p;
    const loc = [jt.p[0] - (par?.[0] ?? 0), jt.p[1] - (par?.[1] ?? 0) + (jt.name === 'hips' ? pose.lift : 0), jt.p[2] - (par?.[2] ?? 0)];
    quatOfEuler(pose.euler[jt.name] ?? [0, 0, 0], q);
    _t.makeTranslation(loc[0], loc[1], loc[2]); _r.makeRotationFromQuaternion(q);
    W[i] = (jt.parent < 0 ? new THREE.Matrix4() : W[jt.parent].clone()).multiply(_t).multiply(_r);
    out[i] = W[i].clone().multiply(_m.makeTranslation(-jt.p[0], -jt.p[1], -jt.p[2]));
  });
  return out;
}
/** Skin `pos` (xyz triples, scan units) with 4 joints / weights (0..255) per vertex under `pose`. */
export function skinPositions(pos, joints, weights, pose) {
  const M = skinMatrices(pose), out = new Float32Array(pos.length), n = pos.length / 3;
  for (let v = 0; v < n; v++) {
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights[v * 4 + k] / 255; if (w <= 0) continue;
      _p.set(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]).applyMatrix4(M[joints[v * 4 + k]]);
      x += _p.x * w; y += _p.y * w; z += _p.z * w;
    }
    out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
  }
  return out;
}
/** The poses the stretch check looks at: the extremes of the beat, the cast. */
export const STRESS_POSES = [['flap', 0], ['flap', 0.55 * 3], ['flap', 0.3 * 3], ['flap', 0.8 * 3], ['cast', 1.1], ['cast', 0.6], ['hover', 0], ['hover', 2.75]];
