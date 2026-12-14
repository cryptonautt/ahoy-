// The ten Werewolf clips, authored as keyframed poses.
// A pose is { Bone: [rx, ry, rz] (degrees, world-axis deltas: +X = the figure's left, +Y up, +Z forward), hips: [dx, dy, dz] (metres from the bind hips position),
// legL / legR: [w, fx, fy, fz, rx, ry, rz] (IK weight 0..1, ankle offset from its bind position, the foot's world orientation; default planted, w = 1),
// armL / armR: [w, x, y, z] (IK weight, absolute wrist target; default off) }.
// With the arms hanging, a NEGATIVE rx swings a limb forward, a positive rx back; for the spine a positive rx leans forward; rz > 0 swings the left limbs out.
// Keyframes are interpolated with cubic Hermite (finite-difference tangents): smooth, no stops unless a key repeats.
import * as THREE from 'three';
import { FPS } from './werewolf-rig.mjs';
import { delta } from './werewolf-fk.mjs';
import { finishClip } from './werewolf-finish.mjs';

const TAU = Math.PI * 2, sin = Math.sin, cos = Math.cos;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, u) => a + (b - a) * u;

function hermite(p0, p1, m0, m1, h, u) { const u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * h * m1; }
function sampleKeys(keys, t, getter) {
  const n = keys.length;
  if (t <= keys[0][0]) return getter(keys[0][1]);
  if (t >= keys[n - 1][0]) return getter(keys[n - 1][1]);
  let k = 0; while (keys[k + 1][0] < t) k++;
  const [t0, a] = keys[k], [t1, b] = keys[k + 1], h = t1 - t0, u = (t - t0) / h;
  const va = getter(a), vb = getter(b);
  const tan = (kk, v) => { const p = keys[Math.max(0, kk - 1)], q = keys[Math.min(n - 1, kk + 1)]; const vp = getter(p[1]), vq = getter(q[1]); const dt = q[0] - p[0]; return dt > 0 ? v.map((_, c) => (vq[c] - vp[c]) / dt) : v.map(() => 0); };
  const m0 = tan(k, va), m1 = tan(k + 1, vb);
  const hold = va.every((x, c) => x === vb[c]);
  return va.map((x, c) => (hold ? x : hermite(x, vb[c], m0[c], m1[c], h, u)));
}
const ZERO3 = [0, 0, 0], LEG0 = [1, 0, 0, 0, 0, 0, 0];
const IK = ['legL', 'legR', 'armL', 'armR'];
/** Evaluate keyframes at t: { rot, hips, ik: { legL: [...], ... } }. Arm channels missing from a key hold the nearest keyed target with weight 0. */
export function poseAt(keys, t) {
  const bones = new Set(); for (const [, p] of keys) for (const k of Object.keys(p)) if (k !== 'hips' && !IK.includes(k)) bones.add(k);
  const rot = {}; for (const b of bones) rot[b] = sampleKeys(keys, t, (p) => p[b] ?? ZERO3);
  const ik = {};
  for (const c of IK) {
    const leg = c.startsWith('leg');
    const has = keys.map(([, p]) => p[c]);
    const fill = (idx) => {
      if (has[idx]) return has[idx];
      if (leg) return LEG0;
      let j = idx; while (j >= 0 && !has[j]) j--; if (j < 0) { j = idx; while (j < has.length && !has[j]) j++; }
      return has[j] ? [0, ...has[j].slice(1)] : [0, 0, 0, 0];
    };
    const filled = keys.map(([tt], i) => [tt, { v: fill(i) }]);
    ik[c] = sampleKeys(filled, t, (p) => p.v);
  }
  return { rot, hips: sampleKeys(keys, t, (p) => p.hips ?? ZERO3), ik };
}

/** Build the finished clip from a pose function pose(t) -> { rot, hips, ik }; `lift(t)` adds height above the ground contact. */
export function bakePose(rig, poseFn, duration, { loop = false, ground = 'clamp', info = {}, hangRate = 1 } = {}) {
  const n = Math.round(duration * FPS) + 1, poses = [];
  const hips0 = rig.joints[0].p;
  for (let f = 0; f < n; f++) {
    const t = Math.min(f / FPS, duration), p = poseFn(t);
    const L = rig.joints.map((jt) => delta(p.rot[jt.name] ?? ZERO3));
    const ik = {};
    for (const c of IK) {
      const v = p.ik[c], limb = rig.limbs[c];
      if (c.startsWith('leg')) ik[c] = { w: v[0], foot: new THREE.Vector3(v[1], v[2], v[3]), rot: [v[4], v[5], v[6]] };
      else ik[c] = { w: v[0], at: new THREE.Vector3(v[1], v[2], v[3]), pole: p.pole?.[c] ? new THREE.Vector3(...p.pole[c]) : undefined };
      void limb;
    }
    poses.push({ L, hips: new THREE.Vector3(hips0.x + p.hips[0], hips0.y + p.hips[1], hips0.z + p.hips[2]), ik });
  }
  const fin = finishClip(rig, poses, { ground, hangRate });
  return { duration, loop, info, ...fin };
}

/** Like add() but the second pose REPLACES the bones it names. */
export const ov = (a, b) => ({ ...a, ...b });
export const add = (...ps) => { const o = {}; for (const p of ps) for (const [k, v] of Object.entries(p)) { if (IK.includes(k) && o[k]) o[k] = v; else o[k] = o[k] ? o[k].map((x, c) => x + v[c]) : v.slice(); } return o; };
export { sin, cos, smooth, lerp, TAU };

// ───────── helpers ─────────
const LEGS = { legL: LEG0, legR: LEG0 };
/** Spread a bend over the four spine joints (degrees in total). */
const spine = (rx = 0, ry = 0, rz = 0, w = [0.2, 0.3, 0.3, 0.2]) => Object.fromEntries(['Spine', 'Spine1', 'Spine2', 'Spine3'].map((n, k) => [n, [rx * w[k], ry * w[k], rz * w[k]]]));
/** Curl (degrees, + closes the claws) of the fingers of one hand; the thumb rotates the other way. */
const claws = (side, curl) => {
  const sg = side === 'Left' ? -1 : 1, o = {};
  for (const k of [1, 2, 3]) { o[`${side}Finger${k}`] = [0, 0, sg * curl * 0.5]; o[`${side}Finger${k}1`] = [0, 0, sg * curl * 0.9]; o[`${side}Finger${k}2`] = [0, 0, sg * curl * 0.8]; }
  o[`${side}Finger0`] = [-curl * 0.3, 0, 0]; o[`${side}Finger01`] = [-curl * 0.5, 0, 0]; o[`${side}Finger02`] = [-curl * 0.4, 0, 0];
  return o;
};
const bothClaws = (c) => add(claws('Left', c), claws('Right', c));
const REST = {};
const IKOFF = { armL: [0, 0, 0, 0], armR: [0, 0, 0, 0] };

// ───────── idle: 4 s loop ─────────
const idlePose = (t) => {
  const ph = (t / 4) * TAU, br = sin(ph - 0.5), sway = sin(ph), sw2 = sin(ph * 2 + 1);
  const fl = (s) => 7 * sin(ph * 2 + s);   // claw flex (degrees), two per loop
  const rot = {
    Hips: [0, 2.0 * sin(ph + 0.4), 1.6 * sway], Spine: [1.0 * br, 0, -1.0 * sway], Spine1: [1.6 * br, 0, -0.8 * sway], Spine2: [2.4 * br, 1.5 * sin(ph + 1.2), 0.6 * sway],
    Spine3: [1.2 * br, 0, 0], Neck: [-1.0 * br, 3.5 * sin(ph - 0.4), 0], Head: [-1.2 * br + 0.8 * sw2, 5 * sin(ph - 0.4), 1.2 * sin(ph + 0.9)],
    LeftShoulder: [0, 0, 2.2 * br + 1.5 * sin(ph + 1)], RightShoulder: [0, 0, -2.2 * br - 1.5 * sin(ph + 2)],
    LeftArm: [1.2 * sin(ph + 0.7), 0, 1.0 * br], RightArm: [1.0 * br, 0, -0.8 * sin(ph + 0.2)], LeftForeArm: [-2 * sin(ph + 1.0), 0, 0], RightForeArm: [1.2 * br, 0, 0],
    LeftHand: [1.0 * sw2, 0, 0], RightHand: [1.2 * sin(ph * 2 + 2), 0, 0],
    LeftEar1: [0, 0, 6 * sin(ph * 3 + 1)], RightEar1: [0, 0, -6 * sin(ph * 3 + 2.4)],
  };
  for (const S of ['Left', 'Right']) for (const k of [0, 1, 2, 3]) {
    const names = k === 0 ? [`${S}Finger0`, `${S}Finger01`, `${S}Finger02`] : [`${S}Finger${k}`, `${S}Finger${k}1`, `${S}Finger${k}2`], s = S === 'Left' ? 0 : 1.9, sg = S === 'Left' ? -1 : 1;
    names.forEach((nm, b) => { const a = fl(s + k * 0.5 + b * 0.4) * (b === 0 ? 0.5 : 1); rot[nm] = k === 0 ? [a * 0.5, 0, 0] : [0, 0, sg * a]; });
  }
  return { rot, hips: [0.04 * sway, -0.03 - 0.05 * cos(ph * 2) * 0.5 - 0.04 * br, 0.04 * sin(ph + 1)], ik: { ...LEGS, ...IKOFF } };
};

// ───────── claw: right then left slash, impact (the right swipe lands) at 0.9 ─────────
export const CLAW = { impact: 0.9, dur: 1.8 };
const CLAW_BASE = add({ hips: [0, -0.3, 0.2], Head: [8, 0, 0], Neck: [6, 0, 0] }, spine(6, 0, 0), bothClaws(-10));
const CLAW_R_WIND = add(CLAW_BASE, spine(2, -34, 0), { hips: [-0.15, -0.45, -0.2], Hips: [0, -14, 0], Head: [4, 20, 0], RightShoulder: [0, 0, -14], RightArm: [-28, -10, -112], RightForeArm: [-34, 0, 0], RightHand: [0, 0, -10], LeftArm: [-30, 0, 22], LeftForeArm: [-30, 0, 0] }, claws('Right', -25));
const CLAW_R_HIT = add(CLAW_BASE, spine(12, 40, 0), { hips: [0.15, -0.35, 0.5], Hips: [4, 18, 0], Head: [6, -25, 0], RightShoulder: [0, 0, 6], RightArm: [-58, 0, -22], RightForeArm: [-18, 0, 0], RightHand: [20, 0, 0], LeftArm: [20, 0, 14], LeftForeArm: [-25, 0, 0] }, claws('Right', -30));
const CLAW_R_END = add(CLAW_BASE, spine(14, 52, 0), { hips: [0.2, -0.5, 0.55], Hips: [6, 26, 0], Head: [6, -32, 0], RightArm: [-30, 40, 0], RightForeArm: [-30, 0, 0], LeftArm: [-20, 0, 14], LeftForeArm: [-25, 0, 0] }, claws('Right', -10));
const CLAW_L_WIND = add(CLAW_BASE, spine(2, 34, 0), { hips: [0.15, -0.45, -0.2], Hips: [0, 14, 0], Head: [4, -20, 0], LeftShoulder: [0, 0, 14], LeftArm: [-28, 10, 112], LeftForeArm: [-34, 0, 0], LeftHand: [0, 0, 10], RightArm: [-30, 0, -22], RightForeArm: [-30, 0, 0] }, claws('Left', -25));
const CLAW_L_HIT = add(CLAW_BASE, spine(12, -40, 0), { hips: [-0.15, -0.35, 0.5], Hips: [4, -18, 0], Head: [6, 25, 0], LeftShoulder: [0, 0, -6], LeftArm: [-58, 0, 22], LeftForeArm: [-18, 0, 0], LeftHand: [20, 0, 0], RightArm: [20, 0, -14], RightForeArm: [-25, 0, 0] }, claws('Left', -30));
const CLAW_KEYS = [
  [0, REST], [0.25, add(CLAW_BASE, spine(0, -8, 0))], [0.62, CLAW_R_WIND], [0.8, ov(CLAW_R_WIND, { RightArm: [-32, -14, -118] })],
  [CLAW.impact, CLAW_R_HIT], [1.06, CLAW_R_END], [1.18, ov(CLAW_L_WIND, { LeftArm: [-22, 6, 96] })], [1.34, CLAW_L_WIND],
  [1.5, CLAW_L_HIT], [1.62, ov(CLAW_L_HIT, { Hips: [4, -24, 0], Head: [4, 18, 0], LeftArm: [-40, -20, 18] })], [1.8, REST],
];

// ───────── maul: both fists overhead, smashed into the floor; impact 1.2 ─────────
export const MAUL = { impact: 1.2, dur: 2.2 };
const MAUL_UP = add({ hips: [0, -0.3, -0.45], Hips: [-10, 0, 0], Head: [-4, 0, 0], Neck: [-10, 0, 0] }, spine(-26, 0, 0), { LeftShoulder: [0, 0, 8], RightShoulder: [0, 0, -8], LeftArm: [-168, 0, 22], RightArm: [-168, 0, -22], LeftForeArm: [-22, 0, 0], RightForeArm: [-22, 0, 0] }, bothClaws(25));
const MAUL_DOWN = add({ hips: [0, -0.75, 1.0], Hips: [24, 0, 0], Head: [-14, 0, 0], Neck: [-8, 0, 0] }, spine(30, 0, 0), { LeftShoulder: [0, 0, 4], RightShoulder: [0, 0, -4], LeftArm: [-70, 0, 18], RightArm: [-70, 0, -18], LeftForeArm: [-10, 0, 0], RightForeArm: [-10, 0, 0], LeftHand: [40, 0, 0], RightHand: [40, 0, 0], armL: [1, 1.7, 2.4, 2.8], armR: [1, -1.7, 2.4, 2.8] }, bothClaws(-5));
const MAUL_KEYS = [
  [0, REST], [0.3, add({ hips: [0, -0.1, -0.15], Hips: [-4, 0, 0] }, spine(-8, 0, 0), { LeftArm: [-40, 0, 12], RightArm: [-40, 0, -12], LeftForeArm: [-30, 0, 0], RightForeArm: [-30, 0, 0] })],
  [0.75, MAUL_UP], [0.98, ov(MAUL_UP, { Hips: [-16, 0, 0], hips: [0, -0.4, -0.55], LeftArm: [-174, 0, 22], RightArm: [-174, 0, -22] })],
  [CLAW.impact + 0.3 - 0.0, MAUL_DOWN], [1.35, ov(MAUL_DOWN, { hips: [0, -0.9, 1.1], Hips: [28, 0, 0] })], [1.6, MAUL_DOWN], [2.2, REST],
];


// ───────── whirl: coil, a fast full turn with the arms out and the claws spread, settle; impact mid-spin ─────────
export const WHIRL = { wind: 0.5, spin0: 0.5, spin1: 1.3, dur: 2.1 };
/** Body yaw (degrees): -55 at the end of the coil, a fast +360 turn, settling at 360 = 0. */
export function whirlYaw(t) {
  if (t < WHIRL.wind) return -55 * smooth(0, WHIRL.wind, t);
  if (t < WHIRL.spin1) return -55 + 360 * smooth(WHIRL.spin0, WHIRL.spin1, t);
  return 305 + 55 * smooth(WHIRL.spin1, WHIRL.dur, t);
}
const PIVOT = [0, -0.45], ANKLE = [1.53, -0.59];
/** Foot IK entry that pivots a planted foot about the body axis by `yaw` degrees (side = +1 left, -1 right). */
const footYaw = (side, yaw, lift = 0) => {
  const a = yaw * Math.PI / 180, c = cos(a), sn = sin(a), x = side * ANKLE[0] - PIVOT[0], z = ANKLE[1] - PIVOT[1];
  return [1, c * x + sn * z + PIVOT[0] - side * ANKLE[0], lift, -sn * x + c * z + PIVOT[1] - ANKLE[1], 0, yaw, 0];
};
const whirlPose = (t) => {
  const yaw = whirlYaw(t), wind = smooth(0, WHIRL.wind, t), spin = smooth(0.35, 0.7, t) * (1 - smooth(1.3, 1.8, t)), settle = smooth(1.3, WHIRL.dur, t);
  const crou = smooth(0, 0.45, t) * (1 - smooth(1.25, 2.0, t)), lag = whirlYaw(Math.max(0, t - 0.08)) - yaw;
  const arm = (s) => ({ [`${s}Shoulder`]: [0, 0, (s === 'Left' ? 1 : -1) * 6 * spin], [`${s}Arm`]: [-8 * spin + 10 * wind * (1 - spin), 0, (s === 'Left' ? 1 : -1) * (70 * spin + 10 * wind * (1 - spin))], [`${s}ForeArm`]: [-10 * spin, 0, 0] });
  const rot = add({ Hips: [0, yaw, 0], Spine: [3 * spin, 0.5 * lag, 0], Spine1: [4 * spin, 0.5 * lag, 0], Spine2: [3 * spin, 0.4 * lag, 0], Neck: [-4 * spin, -0.3 * lag, 0], Head: [-4 * spin, -0.4 * lag, 0] }, arm('Left'), arm('Right'), bothClaws(-30 * spin + 12 * (1 - spin)));
  return { rot, hips: [0, -0.4 * crou, 0], ik: { legL: footYaw(1, yaw), legR: footYaw(-1, yaw), ...IKOFF } };
};

// ───────── howl: the head thrown back at the ceiling, chest out, arms wide, trembling; peak 1.4 ─────────
export const HOWL = { peak: 1.4, dur: 3.0 };
const HOWL_PEAK = add({ hips: [0, 0.0, -0.45], Hips: [-8, 0, 0], Neck: [-34, 0, 0], Head: [-52, 0, 0] }, spine(-24, 0, 0),
  { LeftShoulder: [0, 0, 8], RightShoulder: [0, 0, -8], LeftArm: [14, 0, 48], RightArm: [14, 0, -48], LeftForeArm: [-14, 0, 0], RightForeArm: [-14, 0, 0], LeftHand: [0, 0, 20], RightHand: [0, 0, -20], LeftEar1: [0, 0, 20], RightEar1: [0, 0, -20] }, bothClaws(-24));
const HOWL_KEYS = [
  [0, REST], [0.35, add({ hips: [0, -0.2, 0.15], Hips: [4, 0, 0], Head: [10, 0, 0] }, spine(8, 0, 0), { LeftArm: [-8, 0, 6], RightArm: [-8, 0, -6] })],
  [0.9, ov(HOWL_PEAK, { Head: [-30, 0, 0], Neck: [-20, 0, 0], hips: [0, -0.1, -0.3], LeftArm: [4, 0, 30], RightArm: [4, 0, -30] })], [HOWL.peak, HOWL_PEAK], [2.3, add(HOWL_PEAK, { Head: [3, 0, 0], Spine2: [1.5, 0, 0] })], [3.0, REST],
];
const howlPose = (t) => {
  const p = poseAt(HOWL_KEYS, t), k = smooth(0.9, 1.35, t) * (1 - smooth(2.2, 2.7, t)), w = 2 * Math.PI * 6;
  const trem = (a, ph) => a * k * sin(w * t + ph);
  p.rot = add(p.rot, { Spine2: [trem(0.8, 0.4), 0, trem(0.6, 1)], Spine3: [trem(0.9, 1.7), 0, 0], Head: [trem(1.4, 0.9), trem(1.2, 2.4), trem(0.8, 4)], LeftArm: [trem(1.2, 5), 0, trem(1.0, 1)], RightArm: [trem(1.2, 2), 0, trem(1.0, 3)] });
  return p;
};

// ───────── leap: crouch, spring up and forward (3 m high), land hard on all fours ─────────
export const LEAP = { takeoff: 0.62, land: 1.62, peak: 3.0, dur: 2.4 };
const LEAP_CROUCH = add({ hips: [0, -0.85, -0.2], Hips: [14, 0, 0], Head: [-14, 0, 0] }, spine(18, 0, 0), { LeftArm: [34, 0, 8], RightArm: [34, 0, -8], LeftForeArm: [-20, 0, 0], RightForeArm: [-20, 0, 0] }, bothClaws(-20));
const LEAP_UP = add({ hips: [0, 0.05, 0.1], Hips: [-6, 0, 0], Head: [-10, 0, 0] }, spine(-14, 0, 0), { LeftArm: [-155, 0, 20], RightArm: [-155, 0, -20], LeftForeArm: [-14, 0, 0], RightForeArm: [-14, 0, 0], legL: [1, 0, 0, 0, 0, 0, 0], legR: [1, 0, 0, 0, 0, 0, 0] }, bothClaws(-20));
const LEAP_AIR = add({ hips: [0, 0, 0.2], Hips: [8, 0, 0], Head: [-12, 0, 0] }, spine(10, 0, 0), { LeftArm: [-120, 0, 22], RightArm: [-120, 0, -22], LeftForeArm: [-18, 0, 0], RightForeArm: [-18, 0, 0], legL: [1, 0, 0.5, 0.3, 0, 0, 0], legR: [1, 0, 0.5, 0.3, 0, 0, 0] }, bothClaws(-30));
const LEAP_FALL = add({ hips: [0, 0, 0.6], Hips: [20, 0, 0], Head: [-16, 0, 0] }, spine(22, 0, 0), { LeftArm: [-72, 0, 20], RightArm: [-72, 0, -20], LeftForeArm: [-12, 0, 0], RightForeArm: [-12, 0, 0], legL: [1, 0, 0.1, 0, 0, 0, 0], legR: [1, 0, 0.1, 0, 0, 0, 0] }, bothClaws(-30));
const LEAP_LAND = add({ hips: [0, -0.9, 1.0], Hips: [26, 0, 0], Head: [-14, 0, 0], Neck: [-6, 0, 0] }, spine(30, 0, 0), { LeftShoulder: [0, 0, 4], RightShoulder: [0, 0, -4], LeftArm: [-70, 0, 18], RightArm: [-70, 0, -18], LeftHand: [40, 0, 0], RightHand: [40, 0, 0], armL: [1, 1.7, 2.4, 2.6], armR: [1, -1.7, 2.4, 2.6] }, bothClaws(-5));
const LEAP_KEYS = [
  [0, REST], [0.3, add(LEAP_CROUCH, { hips: [0, 0.35, 0.2] })], [0.5, LEAP_CROUCH], [LEAP.takeoff, LEAP_UP], [1.0, LEAP_AIR], [1.3, LEAP_FALL], [LEAP.land - 0.05, ov(LEAP_FALL, { armL: [0.5, 1.7, 2.6, 2.4], armR: [0.5, -1.7, 2.6, 2.4], hips: [0, 0, 0.7] })],
  [LEAP.land, LEAP_LAND], [1.85, ov(LEAP_LAND, { hips: [0, -1.05, 1.05], Hips: [28, 0, 0] })], [2.1, add(LEAP_LAND, { hips: [0, 0.15, -0.2], Hips: [-4, 0, 0] })], [LEAP.dur, REST],
];
const leapPose = (t) => {
  const p = poseAt(LEAP_KEYS, t), u = (t - LEAP.takeoff) / (LEAP.land - LEAP.takeoff), lift = u > 0 && u < 1 ? LEAP.peak * 4 * u * (1 - u) : 0;
  p.hips[1] += lift; for (const c of ['legL', 'legR']) p.ik[c][2] += lift;
  return p;
};

// ───────── rake: plunge both claws into the floor ahead, drag them in, rear up; release (claws at the front) 0.9 ─────────
export const RAKE = { release: 0.9, dur: 1.8 };
const RAKE_WIND = add({ hips: [0, -0.5, -0.3], Hips: [-6, 0, 0], Head: [-6, 0, 0] }, spine(-10, 0, 0), { LeftShoulder: [0, 0, 8], RightShoulder: [0, 0, -8], LeftArm: [-40, 0, 80], RightArm: [-40, 0, -80], LeftForeArm: [-20, 0, 0], RightForeArm: [-20, 0, 0] }, bothClaws(-30));
const RAKE_FAR = add({ hips: [0, -0.8, 0.9], Hips: [24, 0, 0], Head: [-12, 0, 0] }, spine(28, 0, 0), { LeftArm: [-70, 0, 26], RightArm: [-70, 0, -26], LeftHand: [40, 0, 0], RightHand: [40, 0, 0], armL: [1, 2.3, 2.4, 3.0], armR: [1, -2.3, 2.4, 3.0] }, bothClaws(-25));
const RAKE_NEAR = add({ hips: [0, -0.8, 0.75], Hips: [24, 0, 0], Head: [-12, 0, 0] }, spine(28, 0, 0), { LeftArm: [-70, 0, 26], RightArm: [-70, 0, -26], LeftHand: [40, 0, 0], RightHand: [40, 0, 0], armL: [1, 1.0, 2.4, 1.2], armR: [1, -1.0, 2.4, 1.2] }, bothClaws(-25));
const RAKE_REAR = add({ hips: [0, -0.2, -0.5], Hips: [-12, 0, 0], Neck: [-16, 0, 0], Head: [-22, 0, 0] }, spine(-24, 0, 0), { LeftShoulder: [0, 0, 8], RightShoulder: [0, 0, -8], LeftArm: [-118, 0, 52], RightArm: [-118, 0, -52], LeftForeArm: [-16, 0, 0], RightForeArm: [-16, 0, 0] }, bothClaws(-30));
const RAKE_KEYS = [
  [0, REST], [0.38, RAKE_WIND], [0.7, ov(RAKE_FAR, { armL: [1, 2.3, 2.4, 3.1], armR: [1, -2.3, 2.4, 3.1] })], [RAKE.release, RAKE_FAR], [1.2, RAKE_NEAR], [1.5, RAKE_REAR], [RAKE.dur, REST],
];

// ───────── walk: a heavy hunched prowl, 1.2 s loop (two steps), root bob, arms swinging against the legs; planted feet slide back at WALK.stride m/s ─────────
export const WALK = { dur: 1.2, reach: 0.9, lift: 0.5 };
/** Metres per second the planted feet travel (the view scales the playback with the real ground speed): 2 * reach per half cycle. */
export const WALK_STRIDE = (2 * WALK.reach) / (WALK.dur / 2);
const walkFoot = (s) => {
  const f = s - Math.floor(s);
  if (f < 0.5) return [WALK.reach - 2 * WALK.reach * (f / 0.5), 0];                         // stance: slides back along the floor
  const u = (f - 0.5) / 0.5; return [-WALK.reach + 2 * WALK.reach * smooth(0, 1, u), WALK.lift * sin(Math.PI * u) ** 1.3];   // swing: up and forward
};
const walkPose = (t) => {
  const p = t / WALK.dur, a = p * TAU, c1 = cos(a), s1 = sin(a), c2 = cos(2 * a);
  const [zl, yl] = walkFoot(p), [zr, yr] = walkFoot(p + 0.5);
  const leg = (z, y, side) => [1, 0.12 * side * (y > 0.02 ? -1 : 0), y, z, 0, 0, 0];
  const rot = add(
    { Hips: [3 * c2, -7 * s1, 3 * s1], Neck: [6, 7 * s1, 0], Head: [-14, 6 * s1, -2 * s1], LeftEar1: [0, 0, 5 * sin(2 * a + 1)], RightEar1: [0, 0, -5 * sin(2 * a + 2)],
      LeftShoulder: [0, 0, 3 + 2 * c1], RightShoulder: [0, 0, -3 - 2 * c1],
      LeftArm: [24 * c1 - 6, 0, 9], RightArm: [-24 * c1 - 6, 0, -9], LeftForeArm: [-18 - 10 * Math.max(0, -c1), 0, 0], RightForeArm: [-18 - 10 * Math.max(0, c1), 0, 0] },
    spine(16, 9 * s1, -3 * s1), bothClaws(-14));
  return { rot, hips: [0.1 * s1, -0.42 + 0.07 * (1 - c2) * 0.5 * 2, 0.32 + 0.04 * c2], ik: { legL: leg(zl, yl, 1), legR: leg(zr, yr, -1), ...IKOFF } };
};

// ───────── hurt: a 0.7 s flinch ─────────
const HURT_BACK = add({ hips: [0, -0.15, -0.5], Hips: [-8, 4, 3], Neck: [-8, -4, 0], Head: [-22, -8, 0], LeftEar1: [0, 0, 18], RightEar1: [0, 0, -18] }, spine(-14, 6, 0),
  { RightShoulder: [0, 0, -8], RightArm: [14, 0, -22], LeftShoulder: [0, 0, 8], LeftArm: [20, 0, 34], LeftForeArm: [-20, 0, 0], RightForeArm: [-14, 0, 0] }, bothClaws(-25));
const HURT_KEYS = [[0, REST], [0.08, HURT_BACK], [0.2, add(HURT_BACK, { Hips: [-2, 1, 0], Head: [-4, 0, 0], hips: [0, 0, -0.08] })], [0.45, add({ hips: [0, -0.1, -0.15], Hips: [-3, 1, 0], Head: [-6, -3, 0] }, spine(-4, 2, 0))], [0.7, REST]];

// ───────── death: staggers, sinks to his knees, topples forward and lies still ─────────
export const DEATH = { dur: 3.2 };
const D_STAGGER = add({ hips: [0, -0.2, -0.5], Hips: [-8, 4, 3], Neck: [-6, -4, 0], Head: [-20, -10, 4] }, spine(-12, 5, 0), { RightArm: [10, 0, -12], LeftArm: [24, 0, 36], LeftForeArm: [-20, 0, 0] }, bothClaws(-20));
const D_KNEEL = add({ hips: [0, -1.75, 0.3], legL: [1, 0, 0.25, -0.9, 0, 0, 0], legR: [1, 0, 0.25, -0.9, 0, 0, 0], Hips: [20, 0, 0], Neck: [10, 0, 0], Head: [24, 4, 0], LeftEar1: [0, 0, 16], RightEar1: [0, 0, -16] }, spine(24, 0, 0), { LeftArm: [-10, 0, 10], RightArm: [-14, 0, -10], LeftForeArm: [-26, 0, 0], RightForeArm: [-30, 0, 0] }, bothClaws(5));
const D_FALL = add({ hips: [0, -1.6, 1.0], Hips: [70, 0, 0], Neck: [-5, 0, 0], Head: [10, 12, 0], legL: [0, 0, 0, 0, 0, 0, 0], legR: [0, 0, 0, 0, 0, 0, 0] }, spine(18, 0, 0), { LeftArm: [-120, 0, 18], RightArm: [-100, 0, -24], LeftForeArm: [-10, 0, 0], RightForeArm: [-14, 0, 0], LeftUpLeg: [55, 0, 12], RightUpLeg: [50, 0, -10], LeftLeg: [-92, 0, 0], RightLeg: [-88, 0, 0], LeftHock: [10, 0, 0], RightHock: [10, 0, 0] }, bothClaws(8));
const DEATH_KEYS = [[0, REST], [0.4, D_STAGGER], [0.6, add(D_STAGGER, { Hips: [3, 0, 0] })], [1.3, D_KNEEL], [1.7, add(D_KNEEL, { Head: [8, 0, 0], hips: [0, 0.0, 0.1] })], [2.2, ov(D_FALL, { hips: [0, -1.1, 0.7], Hips: [40, 0, 0], legL: [0.6, 0, 0, 0, 0, 0, 0], legR: [0.6, 0, 0, 0, 0, 0, 0] })], [2.75, D_FALL], [3.2, add(D_FALL, { Head: [0, 2, 0] })]];

export function authoredClips(rig) {
  const out = {};
  const wrap = (keys) => (t) => poseAt(keys, t);
  out.idle = bakePose(rig, idlePose, 4, { loop: true });
  out.walk = bakePose(rig, walkPose, WALK.dur, { loop: true, hangRate: 4 / WALK.dur, info: { stride: +WALK_STRIDE.toFixed(3) } });
  out.claw = bakePose(rig, wrap(CLAW_KEYS), CLAW.dur, { info: { impact: CLAW.impact } });
  out.maul = bakePose(rig, wrap(MAUL_KEYS), MAUL.dur, { info: { impact: MAUL.impact } });
  out.whirl = bakePose(rig, whirlPose, WHIRL.dur, { info: { impact: +((WHIRL.spin0 + WHIRL.spin1) / 2).toFixed(3) } });
  out.howl = bakePose(rig, howlPose, HOWL.dur, { info: { peak: HOWL.peak } });
  out.leap = bakePose(rig, leapPose, LEAP.dur, { info: { takeoff: LEAP.takeoff, impact: LEAP.land } });
  out.rake = bakePose(rig, wrap(RAKE_KEYS), RAKE.dur, { info: { release: RAKE.release } });
  out.hurt = bakePose(rig, wrap(HURT_KEYS), 0.7, {});
  out.death = bakePose(rig, wrap(DEATH_KEYS), DEATH.dur, { ground: 'exact' });
  return out;
}
export { REST };
