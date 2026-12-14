// The Saltwick boss rig. NOTE: despite the file name (a Sketchfab download called "fantasy creature monster gorilla character") the model is a
// six-armed, horned, ape-faced warlord with a python's tail instead of legs: two humanoid arms ending in grey snake-head gauntlets with long
// blades, four huge scorpion-claw arms growing from a spiked carapace on his back, a skull belt, and a spotted snake tail.
// Pure data and maths (no files): joint layout, the designed rest curve of the tail, skin weights, the pose solver (forward kinematics with
// "aim" constraints) shared by the build script, its clips, the tests and the debug renders.
//
// Frames: metres, +Z forward (the face), +Y up, +X = his left, the ground is y = 0. The sculpt (raw units, see RAW_*) is mapped by toM().
import * as THREE from 'three';

// ───────── the sculpt's frame ─────────
/** Metres per raw sculpt unit. The torso (waist to horn tip, 2076 raw units) comes out about 3.9 m tall. */
export const S = 0.0019;
/** Height of the waist (the hips joint) above the ground in the rest pose: the tail rears up from the ground to here. */
export const COIL_HEIGHT = 2.25;
/** Raw y of the waist (where the torso meets the tail) and of the torso's centre line (x). */
export const RAW_WAIST_Y = 1650, RAW_AXIS_X = -33;
/** Standing height (horn tip) in metres in the rest pose. 3726 = raw y of the horn tip. */
export const STANDING_HEIGHT = (3726 - RAW_WAIST_Y) * S + COIL_HEIGHT;
/** Raw point -> metres (the sculpt is already +Z forward / +Y up in the frame the loader hands over). */
export const toM = (x, y, z) => [(x - RAW_AXIS_X) * S, (y - RAW_WAIST_Y) * S + COIL_HEIGHT, z * S];

// ───────── the tail's rest curve ─────────
/** Arc length (raw units) of the sculpt's tail, measured by the build (centre line walk through the 16-vertex rings): asserted there. */
export const TAIL_RAW_LEN = 7247;
/** The tail is shortened to this fraction (about 9 m after the rest curve is laid out) so the arena stays playable. */
export const TAIL_STRETCH = 0.7;
export const TAIL_LEN = TAIL_RAW_LEN * S * TAIL_STRETCH;
/** Tail start (centre of the first ring; raw), where it meets the torso. */
export const TAIL_RAW_START = [61, 1500, 76];
/** Raw radius of the tail along its length (arc fraction -> radius, from the build's measurement), used to rest the tube on the floor. */
export const TAIL_RADII = [[0, 318], [0.12, 329], [0.25, 290], [0.37, 276], [0.5, 262], [0.62, 255], [0.74, 227], [0.86, 186], [0.95, 128], [1.0, 45]];
export function tailRadius(f) {
  for (let i = 1; i < TAIL_RADII.length; i++) if (f <= TAIL_RADII[i][0]) { const [f0, r0] = TAIL_RADII[i - 1], [f1, r1] = TAIL_RADII[i]; return (r0 + (r1 - r0) * (f - f0) / (f1 - f0)) * S; }
  return TAIL_RADII[TAIL_RADII.length - 1][1] * S;
}
/**
 * The designed rest curve of the tail: a quarter ellipse from the waist (heading straight down) to the floor (heading backwards, -Z), then a
 * lazy S along the ground. Returns dense samples { p: [x, y, z], s } (arc length, metres) covering TAIL_LEN.
 */
export function buildTailCurve(step = 0.02) {
  const [sx, sy, sz] = toM(...TAIL_RAW_START);
  const rg = tailRadius(0.2) * 1.22, drop = sy - rg, back = 1.7;
  const out = [];
  const N = 400;
  let arc = 0;
  for (let i = 0; i <= N; i++) {
    const f = (i / N) * Math.PI / 2, p = [sx, rg + drop * Math.cos(f), sz - back * Math.sin(f)];
    if (i) arc += Math.hypot(p[0] - out[i - 1].p[0], p[1] - out[i - 1].p[1], p[2] - out[i - 1].p[2]);
    out.push({ p, s: arc });
  }
  // lazy S: the heading (from -Z) swings by amp * sin(2 pi u / lam), the amplitude fading in over the first 1.5 m
  let x = sx, z = sz - back, s = arc;
  const lam = 8, amp = 0.5;
  for (let u = step; s < TAIL_LEN; u += step) {
    const psi = amp * Math.min(1, u / 1.5) * Math.sin(2 * Math.PI * u / lam);
    x += Math.sin(psi) * step; z -= Math.cos(psi) * step; s += step;
    out.push({ p: [x, Math.max(tailRadius(s / TAIL_LEN) * 1.2, 0.02), z], s });
  }
  return out;
}
let _curve = null;
export const tailCurve = () => (_curve ??= buildTailCurve());
/** Position on the rest curve at arc length s (metres). */
export function tailAt(s) {
  const c = tailCurve();
  if (s <= 0) return c[0].p.slice();
  let lo = 0, hi = c.length - 1;
  if (s >= c[hi].s) return c[hi].p.slice();
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m].s <= s) lo = m; else hi = m; }
  const u = (s - c[lo].s) / (c[hi].s - c[lo].s);
  return [0, 1, 2].map((k) => c[lo].p[k] + (c[hi].p[k] - c[lo].p[k]) * u);
}
/** Arc lengths (metres) of the twelve tail bones. */
export const TAIL_JOINTS_S = [0, 0.5, 1.1, 1.7, 2.4, 3.1, 3.9, 4.7, 5.6, 6.5, 7.5, 8.6];

// ───────── joints ─────────
export const JOINTS = [];
const add = (name, parent, p, group) => { JOINTS.push({ name, parent, p, group }); return JOINTS.length - 1; };
const mir = (p) => [-p[0], p[1], p[2]];
const raw = (x, y, z) => toM(x, y, z);

const root = add('root', -1, [0, 0, 0], 'root');
const hips = add('hips', root, raw(RAW_AXIS_X, 1650, 0), 'spine');
const spine1 = add('spine1', hips, raw(RAW_AXIS_X, 1950, 0), 'spine');
const spine2 = add('spine2', spine1, raw(RAW_AXIS_X, 2400, -10), 'spine');
const spine3 = add('spine3', spine2, raw(RAW_AXIS_X, 2850, -40), 'spine');
const neck = add('neck', spine3, raw(RAW_AXIS_X, 3060, -40), 'head');
const head = add('head', neck, raw(RAW_AXIS_X, 3190, -30), 'head');
const jaw = add('jaw', head, raw(RAW_AXIS_X, 3320, -20), 'head');
const shell = add('shell', spine3, raw(RAW_AXIS_X, 2850, -300), 'shell');
// the tail: twelve bones along the designed rest curve, hanging from the hips
{ let prev = hips; TAIL_JOINTS_S.forEach((s, i) => { prev = add(`tail${i + 1}`, prev, tailAt(s), 'tail'); }); }
// loincloth flaps (hips children, hem at ~raw y 1790)
for (const [n, dx, dz] of [['F', 0, 330], ['B', 0, -300], ['L', 480, 0], ['R', -480, 0]]) add(`cloth_${n}`, hips, raw(RAW_AXIS_X + dx * 0.55, 1990, dz * 0.55), 'cloth');

// the four scorpion arms (+x side measured on the sculpt, -x mirrored): [shoulder, elbow, wrist] raw (x relative to the torso axis), plus the claw
// frame the build measures (tip of the claw, hinge of the moving blade, direction the blade opens along) written back by CLAW below.
export const PINCERS = {
  lo: { shoulder: [90, 2500, -560], elbow: [750, 2500, -890], wrist: [1330, 2490, -960], tip: [1685, 1756, 483] },
  hi: { shoulder: [90, 2890, -560], elbow: [800, 3230, -1000], wrist: [1400, 3440, -1100], tip: [1805, 2679, 523] },
};
export const HUMAN_ARM = { clavicle: [150, 2960, -40], shoulder: [460, 2920, -60], elbow: [740, 2320, 0], wrist: [950, 1790, 110], fingers: [1010, 1700, 230], tip: [1290, 460, 800] };
const side = (s) => (s === 'L' ? 1 : -1);
const rx = (v, S_) => [RAW_AXIS_X + S_ * v[0], v[1], v[2]];
const rp = (v, S_) => [S_ * v[0], v[1], v[2]];   // the claws are symmetric about raw x = 0 (the torso's axis is at -33)
for (const s of ['L', 'R']) {
  const sg = side(s), H = HUMAN_ARM;
  const clav = add(`clavicle_${s}`, spine3, raw(...rx(H.clavicle, sg)), 'arm');
  const up = add(`upperarm_${s}`, clav, raw(...rx(H.shoulder, sg)), 'arm');
  const fo = add(`forearm_${s}`, up, raw(...rx(H.elbow, sg)), 'arm');
  const ha = add(`hand_${s}`, fo, raw(...rx(H.wrist, sg)), 'arm');
  add(`fingers_${s}`, ha, raw(...rx(H.fingers, sg)), 'arm');
}
for (const s of ['L', 'R']) {
  const sg = side(s);
  for (const k of ['lo', 'hi']) {
    const P = PINCERS[k];
    const u = add(`pinc_${k}_upper_${s}`, shell, raw(...rp(P.shoulder, sg)), `pinc_${k}_${s}`);
    const f = add(`pinc_${k}_fore_${s}`, u, raw(...rp(P.elbow, sg)), `pinc_${k}_${s}`);
    const c = add(`pinc_${k}_claw_${s}`, f, raw(...rp(P.wrist, sg)), `pinc_${k}_${s}`);
    // moving blade: hinge half way along the claw (the build computes the real hinge; this is the designed one)
    const t = 0.5, h = P.wrist.map((v, i) => v + (P.tip[i] - v) * t);
    add(`pinc_${k}_jaw_${s}`, c, raw(...rp(h, sg)), `pinc_${k}_${s}`);
  }
}
export const NAMES = JOINTS.map((j) => j.name);
export const indexOf = (n) => { const i = NAMES.indexOf(n); if (i < 0) throw new Error('no bone ' + n); return i; };
export const CHILDREN = JOINTS.map((_, i) => JOINTS.flatMap((j, k) => (j.parent === i ? [k] : [])));
export const BONE_COUNT = JOINTS.length;

// ───────── skin weights ─────────
// Each bone owns a segment (joint -> mean of its children, or an explicit tip); a vertex takes the bones whose segment is within the bone's reach R
// (metres), weighted (1 - d/R)^2.2, the strongest four, normalised. Parts only see the bones of their own family so a claw never tugs on the chest.
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const TIPS = {
  jaw: raw(RAW_AXIS_X, 3150, 110),
  tail12: tailAt(TAIL_LEN),
  fingers_L: raw(RAW_AXIS_X + 1290, 1235, 1475), fingers_R: raw(RAW_AXIS_X - 1290, 1235, 1475),
  cloth_F: raw(RAW_AXIS_X, 1780, 420), cloth_B: raw(RAW_AXIS_X, 1780, -400), cloth_L: raw(RAW_AXIS_X + 640, 1780, 0), cloth_R: raw(RAW_AXIS_X - 640, 1780, 0),
  head: raw(RAW_AXIS_X, 3330, -30),
};
for (const s of ['L', 'R']) for (const k of ['lo', 'hi']) { const sg = side(s); TIPS[`pinc_${k}_claw_${s}`] = raw(...rp(PINCERS[k].tip, sg)); TIPS[`pinc_${k}_jaw_${s}`] = raw(...rp(PINCERS[k].tip, sg)); }
const REACH = (n) => /^(hips)$/.test(n) ? 0.55 : /^spine/.test(n) ? 0.5 : n === 'neck' ? 0.3 : n === 'head' ? 0.5 : n === 'jaw' ? 0.3 : /^clavicle/.test(n) ? 0.3
  : /^upperarm/.test(n) ? 0.32 : /^forearm/.test(n) ? 0.3 : /^hand/.test(n) ? 0.3 : /^fingers/.test(n) ? 0.5 : /^cloth/.test(n) ? 0.5 : n === 'shell' ? 0.9
  : /^pinc_\w+_upper/.test(n) ? 0.55 : /^pinc_\w+_fore/.test(n) ? 0.5 : /^pinc_\w+_claw/.test(n) ? 0.6 : /^pinc_\w+_jaw/.test(n) ? 0.5 : 0.4;
export const SEGMENTS = JOINTS.map((j, i) => {
  const a = v3(j.p), kids = CHILDREN[i];
  let b;
  if (TIPS[j.name]) b = v3(TIPS[j.name]);
  else if (kids.length) { b = new THREE.Vector3(); kids.forEach((k) => b.add(v3(JOINTS[k].p))); b.multiplyScalar(1 / kids.length); }
  else { const pp = v3(JOINTS[j.parent].p); b = a.clone().add(a.clone().sub(pp).multiplyScalar(0.5)); }
  return { a, b, R: REACH(j.name), skip: j.name === 'root' };
});
const _ab = new THREE.Vector3(), _c = new THREE.Vector3(), _v = new THREE.Vector3();
function segDist(i, p) {
  const s = SEGMENTS[i];
  _ab.subVectors(s.b, s.a);
  const l2 = Math.max(1e-9, _ab.lengthSq()), t = Math.max(0, Math.min(1, _c.subVectors(p, s.a).dot(_ab) / l2));
  _c.copy(s.a).addScaledVector(_ab, t);
  return { d: p.distanceTo(_c), t };
}
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function pick(cand) {
  cand.sort((x, y) => y.w - x.w);
  let top = cand.slice(0, 4).filter((c) => c.w > 0.001);
  if (!top.length) { cand.sort((x, y) => x.d - y.d); top = [{ i: cand[0].i, w: 1 }]; }
  const sum = top.reduce((a, c) => a + c.w, 0);
  return top.map((c) => ({ i: c.i, w: c.w / sum }));
}
const byName = (names) => names.map(indexOf);
const BODY = byName(['hips', 'spine1', 'spine2', 'spine3', 'neck', 'head', 'jaw']);
const ARM = (s) => byName([`clavicle_${s}`, `upperarm_${s}`, `forearm_${s}`, `hand_${s}`, `fingers_${s}`]);
const FAMILY = { body: [...BODY, ...ARM('L'), ...ARM('R')], cloth: byName(['cloth_F', 'cloth_B', 'cloth_L', 'cloth_R']) };
const TAIL_IDX = TAIL_JOINTS_S.map((_, i) => indexOf(`tail${i + 1}`));
/** Nearest point on the rest curve (arc length in metres) for the tail weights. */
export function curveParam(p) {
  const c = tailCurve();
  let best = 0, bd = 1e18;
  for (let i = 0; i < c.length; i += 1) { const d = (c[i].p[0] - p[0]) ** 2 + (c[i].p[1] - p[1]) ** 2 + (c[i].p[2] - p[2]) ** 2; if (d < bd) { bd = d; best = i; } }
  return c[best].s;
}
/** Blade split of a claw: how much of the vertex belongs to the moving blade (0..1). `sg` = +1 for the left (+x) claws. */
export function bladeShare(k, sg, p) {
  const P = PINCERS[k];
  const W = v3(raw(...rp(P.wrist, sg))), T = v3(raw(...rp(P.tip, sg))), A = T.clone().sub(W), L = A.length(); A.normalize();
  const t = _v.copy(p).sub(W).dot(A) / L;
  const open = CLAW_OPEN[k].clone(); open.x *= sg;
  const lat = p.clone().sub(W).addScaledVector(A, -(p.clone().sub(W).dot(A))).dot(open) / S;   // raw units across the blades
  return sstep(0.28, 0.5, t) * sstep(-25, 60, lat);
}
/** The direction the moving blade opens along (unit, for the +x claw): measured on the sculpt's blade split (see build). */
export const CLAW_OPEN = { lo: new THREE.Vector3(1, 0.06, -0.04).normalize(), hi: new THREE.Vector3(0.84, 0.51, 0.21).normalize() };

/** Skin weights of a vertex of `part` at metres position `pm` = [x, y, z]: [{ i: bone, w }] (up to four, summing to 1). */
export function skinWeights(part, pm) {
  const p = v3(pm), cand = [];
  const add2 = (i, wScale = 1) => { const { d } = segDist(i, p), R = SEGMENTS[i].R; cand.push({ i, w: Math.pow(Math.max(0, 1 - d / R), 2.2) * wScale, d: d / R }); };
  if (part === 'tail') {
    const s = curveParam(pm), k = (() => { let q = 0; while (q + 1 < TAIL_JOINTS_S.length && TAIL_JOINTS_S[q + 1] <= s) q++; return q; })();
    const out = [];
    const hipsW = 1 - sstep(0.0, 0.9, s);
    if (hipsW > 0.001) out.push({ i: indexOf('hips'), w: hipsW });
    const rest = 1 - hipsW;
    if (k + 1 < TAIL_JOINTS_S.length) { const u = sstep(0, 1, (s - TAIL_JOINTS_S[k]) / (TAIL_JOINTS_S[k + 1] - TAIL_JOINTS_S[k])); out.push({ i: TAIL_IDX[k], w: rest * (1 - u) }, { i: TAIL_IDX[k + 1], w: rest * u }); }
    else out.push({ i: TAIL_IDX[k], w: rest });
    const f = out.filter((e) => e.w > 0.002), sum = f.reduce((a, e) => a + e.w, 0);
    return f.map((e) => ({ i: e.i, w: e.w / sum }));
  }
  if (part === 'shell') {
    return [{ i: indexOf('shell'), w: 1 }];
  }
  const pm2 = /^pinc_(lo|hi)_([LR])$/.exec(part);
  if (pm2) {
    const [, k, s] = pm2, sg = side(s);
    for (const n of ['upper', 'fore', 'claw']) add2(indexOf(`pinc_${k}_${n}_${s}`));
    const r = pick(cand), jawI = indexOf(`pinc_${k}_jaw_${s}`), clawI = indexOf(`pinc_${k}_claw_${s}`), share = bladeShare(k, sg, p);
    const out = [];
    for (const e of r) { if (e.i === clawI) { out.push({ i: clawI, w: e.w * (1 - share) }); out.push({ i: jawI, w: e.w * share }); } else out.push(e); }
    return out.filter((e) => e.w > 0.002);
  }
  // body family (torso, hands, bicep armour, sash, leather, straps, skull)
  const sgn = p.x >= 0 ? 'L' : 'R';
  for (const i of FAMILY.body) { const n = JOINTS[i].name; if (/_([LR])$/.test(n) && !n.endsWith('_' + sgn) && Math.abs(p.x) > 0.25) continue; if (n === 'jaw') continue; add2(i); }
  if (part === 'torso') {
    // the jaw: vertices below the mouth line (raw y 3215), in front of the ears
    const rawY = (p.y - COIL_HEIGHT) / S + RAW_WAIST_Y, rawZ = p.z / S;
    const jawW = sstep(3235, 3190, rawY) * sstep(-30, 40, rawZ) * (rawY > 3050 ? 1 : 0);
    if (jawW > 0.01) { const out = pick(cand).map((e) => ({ i: e.i, w: e.w * (1 - jawW) })); out.push({ i: indexOf('jaw'), w: jawW }); return out.filter((e) => e.w > 0.002); }
  }
  if (part === 'skull') return [{ i: indexOf('hips'), w: 0.4 }, { i: indexOf('spine1'), w: 0.6 }];
  let r = pick(cand);
  if (part === 'flaps' || part === 'sash' || part === 'straps') {
    const rawY = (p.y - COIL_HEIGHT) / S + RAW_WAIST_Y;
    const f = sstep(2330, 1980, rawY) * (part === 'sash' ? 0.5 : 1);
    if (f > 0.01) {
      const ang = Math.atan2(p.x, p.z), sec = { F: 0, L: Math.PI / 2, B: Math.PI, R: -Math.PI / 2 };
      const cw = Object.entries(sec).map(([n, a]) => ({ n, w: Math.pow(Math.max(0, Math.cos(Math.atan2(Math.sin(ang - a), Math.cos(ang - a)))), 2) })), cs = cw.reduce((a, e) => a + e.w, 0) || 1;
      const out = r.map((e) => ({ i: e.i, w: e.w * (1 - f) }));
      for (const e of cw) if (e.w > 0.01) out.push({ i: indexOf(`cloth_${e.n}`), w: f * e.w / cs });
      out.sort((a, b) => b.w - a.w); const top = out.slice(0, 4), sum = top.reduce((a, e) => a + e.w, 0);
      return top.map((e) => ({ i: e.i, w: e.w / sum }));
    }
  }
  return r;
}

// ───────── posing ─────────
// A pose SPEC is { rot: { bone: [rx, ry, rz] degrees }, aim: { bone: [dx, dy, dz] }, hips: [x, y, z], root: [x, y, z] }.
//   rot: a turn of the bone about the model axes (+X = his left, +Y up, +Z forward; about +X = pitch forward, +Y = turn left, +Z = roll right),
//        applied in the bone's own frame AFTER any aim;
//   aim: the direction (model frame) the bone's segment points at; the solver turns the bone by the smallest swing that gets there, whatever its
//        parents did (so an arm can be posed by where it points, mirrored by flipping x);
//   hips / root: offsets (metres) of the hips joint / the root.
const D2R = Math.PI / 180;
export const REST_DIR = SEGMENTS.map((s) => s.b.clone().sub(s.a).normalize());
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _e = new THREE.Euler(), _d = new THREE.Vector3();
export const eulerQ = (rx, ry, rz, out = new THREE.Quaternion()) => out.setFromEuler(_e.set(rx * D2R, ry * D2R, rz * D2R, 'YXZ'));
export const emptyPose = () => ({ rot: {}, aim: {}, blade: {}, hips: [0, 0, 0], root: [0, 0, 0] });
/** Hinge axis of each claw's moving blade: a positive angle swings the blade tip along +open (away from the fixed blade). */
export const BLADE_AXIS = {};
for (const s of ['L', 'R']) for (const k of ['lo', 'hi']) {
  const sg = side(s), P = PINCERS[k], A = v3(P.tip).sub(v3(P.wrist)).normalize(); A.x *= sg;
  const open = CLAW_OPEN[k].clone(); open.x *= sg;
  BLADE_AXIS[`pinc_${k}_jaw_${s}`] = A.clone().cross(open).normalize();
}
/** Local rotations (one Quaternion per joint) and the world matrices of a pose spec. */
export function solve(spec) {
  const n = JOINTS.length, W = new Array(n), local = new Array(n), M = new Array(n), skin = new Array(n);
  const Mt = new THREE.Matrix4(), Mr = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const jt = JOINTS[i], name = jt.name;
    const Pw = jt.parent < 0 ? new THREE.Quaternion() : W[jt.parent];
    let q = new THREE.Quaternion();
    const aim = spec.aim?.[name];
    if (aim) {
      _d.set(aim[0], aim[1], aim[2]).normalize();
      const cur = REST_DIR[i].clone().applyQuaternion(Pw);
      const sw = new THREE.Quaternion().setFromUnitVectors(cur, _d);                  // world swing
      q = Pw.clone().invert().multiply(sw).multiply(Pw);                               // as a local rotation
    }
    const r = spec.rot?.[name];
    if (r) q.multiply(eulerQ(r[0], r[1], r[2], _qb));
    const bj = spec.blade?.[name];
    if (bj) q.multiply(_qa.setFromAxisAngle(BLADE_AXIS[name], bj * D2R));
    local[i] = q; W[i] = Pw.clone().multiply(q);
    const par = jt.parent < 0 ? [0, 0, 0] : JOINTS[jt.parent].p;
    const t = [jt.p[0] - par[0], jt.p[1] - par[1], jt.p[2] - par[2]];
    if (name === 'hips') { t[0] += spec.hips?.[0] ?? 0; t[1] += spec.hips?.[1] ?? 0; t[2] += spec.hips?.[2] ?? 0; }
    if (name === 'root') { t[0] += spec.root?.[0] ?? 0; t[1] += spec.root?.[1] ?? 0; t[2] += spec.root?.[2] ?? 0; }
    Mt.makeTranslation(t[0], t[1], t[2]); Mr.makeRotationFromQuaternion(q);
    M[i] = (jt.parent < 0 ? new THREE.Matrix4() : M[jt.parent].clone()).multiply(Mt).multiply(Mr);
    skin[i] = M[i].clone().multiply(new THREE.Matrix4().makeTranslation(-jt.p[0], -jt.p[1], -jt.p[2]));
  }
  return { local, world: W, M, skin, trans: { root: [spec.root?.[0] ?? 0, spec.root?.[1] ?? 0, spec.root?.[2] ?? 0], hips: [JOINTS[hips].p[0] - 0 + (spec.hips?.[0] ?? 0), JOINTS[hips].p[1] + (spec.hips?.[1] ?? 0), JOINTS[hips].p[2] + (spec.hips?.[2] ?? 0)] } };
}
/** World position of a joint in a solved pose. */
export const jointPos = (sol, name) => new THREE.Vector3().setFromMatrixPosition(sol.M[indexOf(name)]);
/** Skin `pos` (xyz triples, metres) with 4 joints / weights (0..255) per vertex under a solved pose. */
export function skinPositions(pos, joints, weights, sol, out = new Float32Array(pos.length)) {
  const n = pos.length / 3, p = new THREE.Vector3();
  for (let v = 0; v < n; v++) {
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 4; k++) { const w = weights[v * 4 + k] / 255; if (w <= 0) continue; p.set(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]).applyMatrix4(sol.skin[joints[v * 4 + k]]); x += p.x * w; y += p.y * w; z += p.z * w; }
    out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
  }
  return out;
}
/** Linear blend of two pose specs (aim by normalised lerp, rot / offsets by lerp; a bone missing on one side counts as rest). */
export function lerpPose(a, b, u) {
  const out = emptyPose();
  for (const k of new Set([...Object.keys(a.rot ?? {}), ...Object.keys(b.rot ?? {})])) { const x = a.rot?.[k] ?? [0, 0, 0], y = b.rot?.[k] ?? [0, 0, 0]; out.rot[k] = [0, 1, 2].map((c) => x[c] + (y[c] - x[c]) * u); }
  for (const k of new Set([...Object.keys(a.aim ?? {}), ...Object.keys(b.aim ?? {})])) {
    const x = a.aim?.[k] ?? REST_DIR[indexOf(k)].toArray(), y = b.aim?.[k] ?? REST_DIR[indexOf(k)].toArray();
    const v = new THREE.Vector3(...x).normalize().lerp(new THREE.Vector3(...y).normalize(), u).normalize(); out.aim[k] = v.toArray();
  }
  for (const k of Object.keys(BLADE_AXIS)) { const x = a.blade?.[k] ?? 0, y = b.blade?.[k] ?? 0; if (x || y) out.blade[k] = x + (y - x) * u; }
  for (const k of ['hips', 'root']) out[k] = [0, 1, 2].map((c) => (a[k]?.[c] ?? 0) + ((b[k]?.[c] ?? 0) - (a[k]?.[c] ?? 0)) * u);
  return out;
}
