// Gait retargeting: turns the baked motion-reference tables (gait-data.ts: Mr Man Walking for the walk, Low Poly Pirate
// for the run; see the credits) into pose values for OUR skeleton. Pure maths (no three.js, no DOM): unit-tested in
// gait-retarget.test.ts. The tables are normalised by leg length, so every build / body scales by proportion.
//
// Master clock: the distance-driven gait phase of locomotion.ts (phase 0..1, LEFT foot strikes at 0, stride D = ground
// distance per cycle). A planted foot's root-space z is  fz · D / strideLL  and the root advances D per cycle, so a flat
// foot is EXACTLY stationary on the ground at any D (any speed) without touching the table's timing.
import { RUN_TABLE, WALK_TABLE, type GaitTable } from './gait-data';

export type GaitName = 'walk' | 'run';

/** Rig numbers the retargeting needs (rig.ts: Y.hipJoint - Y.ankle, Y.hips - Y.hipJoint, Y.ankle, BuildDims.hw). */
export interface GaitDims {
  /** Leg length, hip joint to ankle (m). */ leg: number;
  /** Hip joint half spacing (BuildDims.hw). */ hw: number;
  /** Ankle height of a flat standing foot (Y.ankle). */ ankle: number;
  /** Hips bone height above the hip joint line (Y.hips - Y.hipJoint). */ hipsAboveJoint: number;
}

/** Foot rocker contact points relative to the ankle (boot sole: heel and toe ball) and the sole's rest height. */
export const FOOT = { heelY: -0.09, heelZ: -0.1, toeY: -0.09, toeZ: 0.18, sole: 0.01 } as const;

const CHANNELS = ['py', 'px', 'pz', 'pyaw', 'ppitch', 'proll', 'cyaw', 'cpitch', 'croll', 'hyaw', 'hpitch', 'hroll',
  'fx', 'fy', 'fz', 'fpitch', 'fc', 'kx', 'ky', 'kz', 'aswing', 'aabd', 'aflex'] as const;
type Ch = (typeof CHANNELS)[number];
const IDX = Object.fromEntries(CHANNELS.map((c, i) => [c, i])) as Record<Ch, number>;
const NC = CHANNELS.length;

interface Prepared { table: GaitTable; keys: number; data: Float64Array; }
function prepare(table: GaitTable): Prepared {
  const keys = table.keys, data = new Float64Array(NC * keys);
  CHANNELS.forEach((c, i) => { for (let k = 0; k < keys; k++) data[i * keys + k] = table.ch[c][k]; });
  return { table, keys, data };
}
const PREP: Record<GaitName, Prepared> = { walk: prepare(WALK_TABLE), run: prepare(RUN_TABLE) };
export const TABLES: Record<GaitName, GaitTable> = { walk: WALK_TABLE, run: RUN_TABLE };

/** Periodic Catmull-Rom sample of every channel at cycle phase u (any real number). */
function evalAt(p: Prepared, u: number, out: Float64Array): void {
  const n = p.keys, x = (u - Math.floor(u)) * n, i = Math.floor(x), f = x - i, f2 = f * f, f3 = f2 * f;
  const i0 = (i - 1 + n) % n, i1 = i % n, i2 = (i + 1) % n, i3 = (i + 2) % n;
  const w0 = 0.5 * (-f + 2 * f2 - f3), w1 = 0.5 * (2 - 5 * f2 + 3 * f3), w2 = 0.5 * (f + 4 * f2 - 3 * f3), w3 = 0.5 * (-f2 + f3);
  for (let c = 0; c < NC; c++) { const o = c * n; out[c] = w0 * p.data[o + i0] + w1 * p.data[o + i1] + w2 * p.data[o + i2] + w3 * p.data[o + i3]; }
}

/** Raw (normalised) table values at a phase: `left` and `right` hold every channel (right = the half-cycle-shifted side). */
export function sampleGait(kind: GaitName, phase: number, left: Float64Array, right: Float64Array): void {
  evalAt(PREP[kind], phase, left);
  evalAt(PREP[kind], phase + 0.5, right);
}
export const channelIndex = (c: string): number => IDX[c as Ch];
export const channelCount = NC;

// ───────── natural proportions ─────────
/** Natural ground distance per cycle (m) for a leg length. */
export const naturalStride = (kind: GaitName, leg: number): number => TABLES[kind].strideLL * leg;
/** Natural cycle time (s). */
export const naturalDuration = (kind: GaitName): number => TABLES[kind].duration;
/** Natural travel speed (m/s) of the clip scaled to a leg length. */
export const naturalSpeed = (kind: GaitName, leg: number): number => naturalStride(kind, leg) / naturalDuration(kind);

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (x: number) => { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); };

/** Stride may stretch or shrink to this fraction of the natural stride, at (speed / natural speed)^exp. */
const STRIDE_RULE: Record<GaitName, { exp: number; lo: number; hi: number }> = {
  walk: { exp: 0.55, lo: 0.55, hi: 1.4 },
  // lo keeps the run's shortest stride above the walk's longest (about 2.1 m), so the walk -> run cross-fade never shortens the stride
  run: { exp: 0.6, lo: 0.85, hi: 1.4 },
};
/**
 * Ground distance per cycle (m) at a ground speed: the natural stride scaled by (speed / natural speed)^exp within the
 * limits above (step length and cadence both grow with speed, as in people). Never changes the game's travel speed.
 */
export function strideFor(kind: GaitName, speed: number, leg: number): number {
  const r = STRIDE_RULE[kind];
  return naturalStride(kind, leg) * clamp(Math.pow(Math.max(speed, 1e-3) / naturalSpeed(kind, leg), r.exp), r.lo, r.hi);
}
export const maxStride = (kind: GaitName, leg: number): number => naturalStride(kind, leg) * STRIDE_RULE[kind].hi;

// ───────── solving ─────────
export interface GaitFootOut { x: number; y: number; z: number; /** + = toes down (0 = flat). */ pitch: number; poleX: number; poleY: number; poleZ: number; /** 0..1 flat-foot ground contact. */ contact: number }
export interface GaitArmOut { /** Upper arm swing (rad, - = forward), abduction (+ outward) and elbow flexion (+ bends). */ swing: number; abd: number; flex: number }
export interface GaitPoseOut {
  hipsX: number; hipsY: number; hipsZ: number;
  hips: [number, number, number]; spine: [number, number, number]; chest: [number, number, number]; head: [number, number, number];
  /** [left, right]. */ foot: [GaitFootOut, GaitFootOut]; arm: [GaitArmOut, GaitArmOut];
}
const footOut = (): GaitFootOut => ({ x: 0, y: 0, z: 0, pitch: 0, poleX: 0, poleY: 0, poleZ: 1, contact: 0 });
const armOut = (): GaitArmOut => ({ swing: 0, abd: 0, flex: 0 });
export const gaitPoseOut = (): GaitPoseOut => ({
  hipsX: 0, hipsY: 0, hipsZ: 0, hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
  foot: [footOut(), footOut()], arm: [armOut(), armOut()],
});

/** Torso lean split between hips / spine / chest, and the head's gaze pitch in the world (rad, + = down). */
const LEAN_SPLIT = [0.4, 0.35, 0.25] as const;
const HEAD_GAZE: Record<GaitName, number> = { walk: 0, run: 0.05 };
const ARM_SWING_LIMIT = [-1.0, 1.15] as const;

const _L = new Float64Array(NC), _R = new Float64Array(NC);
const _A = gaitPoseOut(), _B = gaitPoseOut();

/** The lowest ankle height (m) at which neither the heel nor the toe ball of a foot pitched by `p` is below the ground. */
export function footFloor(p: number): number {
  const cp = Math.cos(p), sp = Math.sin(p);
  const h = FOOT.sole - (FOOT.heelY * cp - FOOT.heelZ * sp), t = FOOT.sole - (FOOT.toeY * cp - FOOT.toeZ * sp);
  return Math.max(h, t);
}

function solveOne(kind: GaitName, phase: number, D: number, speed: number, dims: GaitDims, o: GaitPoseOut): void {
  sampleGait(kind, phase, _L, _R);
  const tab = TABLES[kind], leg = dims.leg;
  const zs = D / naturalStride(kind, leg);                  // exact planting scale of z
  const a = clamp(zs, 0.5, 1.5);                              // amplitude scale of everything else
  const aa = Math.pow(a, 0.8), ah = Math.pow(a, 0.7), ac = clamp(Math.pow(a, 0.5), 0.6, 1.3);
  const vn = naturalSpeed(kind, leg);
  const lean = Math.max(0, tab.lean) * clamp(0.5 + 0.5 * speed / vn, 0.6, 1.25);
  const S = _L;
  // Pelvis: crouch (1 - height ratio) scaled with the stride; sway and bob; rotation about the mean.
  o.hipsX = S[IDX.px] * leg * aa; o.hipsZ = S[IDX.pz] * leg * aa;
  const hipJointY = dims.ankle + leg * (1 - (1 - S[IDX.py]) * ac);
  o.hipsY = hipJointY + dims.hipsAboveJoint;
  const py = S[IDX.pyaw] * aa, pp = S[IDX.ppitch] * aa, pr = S[IDX.proll] * aa;
  const cy = S[IDX.cyaw] * aa, cp = S[IDX.cpitch] * aa, cr = S[IDX.croll] * aa;
  o.hips[0] = pp + lean * LEAN_SPLIT[0]; o.hips[1] = py; o.hips[2] = pr;
  // Torso relative to the pelvis: yaw / roll difference split 60 / 40 between spine and chest.
  o.spine[0] = lean * LEAN_SPLIT[1] + 0.6 * (cp - pp); o.spine[1] = 0.6 * (cy - py); o.spine[2] = 0.6 * (cr - pr);
  o.chest[0] = lean * LEAN_SPLIT[2] + 0.4 * (cp - pp); o.chest[1] = 0.4 * (cy - py); o.chest[2] = 0.4 * (cr - pr);
  // Head: world-stabilised: gaze pitch + its own wobble, minus everything above it.
  const hy = S[IDX.hyaw] * aa, hp = S[IDX.hpitch] * aa, hr = S[IDX.hroll] * aa;
  o.head[0] = HEAD_GAZE[kind] + hp - lean - cp; o.head[1] = hy - cy; o.head[2] = hr - cr;
  // Feet.
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? 1 : -1, V = i === 0 ? _L : _R, f = o.foot[i];
    f.x = s * (dims.hw + V[IDX.fx] * leg);
    f.z = V[IDX.fz] * D / tab.strideLL;
    f.pitch = V[IDX.fpitch] * Math.pow(a, 0.5);
    f.contact = clamp(V[IDX.fc], 0, 1);
    const air = V[IDX.fy] * leg * ah;
    // Never below the ground: raise to the sole floor; planted feet sit exactly on it.
    const floor = footFloor(f.pitch);
    f.y = Math.max(floor, lerp(dims.ankle + air, floor, f.contact));
    const kx = V[IDX.kx] * s, ky = V[IDX.ky], kz = V[IDX.kz];
    f.poleX = kx; f.poleY = ky; f.poleZ = kz;
    // A planted leg must reach: lower the pelvis if the stance foot is further than the leg can stretch.
    const dx = f.x - s * dims.hw - o.hipsX, dz = f.z - o.hipsZ, reach = 0.985 * leg;
    const need = f.y + Math.sqrt(Math.max(0, reach * reach - dx * dx - dz * dz));
    const k = smooth(f.contact * 1.5);
    const cap = lerp(o.hipsY - dims.hipsAboveJoint, Math.min(o.hipsY - dims.hipsAboveJoint, need), k);
    o.hipsY = Math.min(o.hipsY, cap + dims.hipsAboveJoint);
  }
  // Arms (left = table sample, right = the half-cycle-shifted one).
  for (let i = 0; i < 2; i++) {
    const V = i === 0 ? _L : _R, r = o.arm[i];
    r.swing = clamp(V[IDX.aswing] * aa, ARM_SWING_LIMIT[0], ARM_SWING_LIMIT[1]);
    r.abd = V[IDX.aabd]; r.flex = V[IDX.aflex];
  }
}

function mix(a: GaitPoseOut, b: GaitPoseOut, w: number, o: GaitPoseOut): void {
  o.hipsX = lerp(a.hipsX, b.hipsX, w); o.hipsY = lerp(a.hipsY, b.hipsY, w); o.hipsZ = lerp(a.hipsZ, b.hipsZ, w);
  for (const key of ['hips', 'spine', 'chest', 'head'] as const) for (let i = 0; i < 3; i++) o[key][i] = lerp(a[key][i], b[key][i], w);
  for (let i = 0; i < 2; i++) {
    const p = a.foot[i], q = b.foot[i], r = o.foot[i];
    r.x = lerp(p.x, q.x, w); r.y = lerp(p.y, q.y, w); r.z = lerp(p.z, q.z, w); r.pitch = lerp(p.pitch, q.pitch, w);
    r.poleX = lerp(p.poleX, q.poleX, w); r.poleY = lerp(p.poleY, q.poleY, w); r.poleZ = lerp(p.poleZ, q.poleZ, w); r.contact = lerp(p.contact, q.contact, w);
    const m = a.arm[i], n = b.arm[i], t = o.arm[i];
    t.swing = lerp(m.swing, n.swing, w); t.abd = lerp(m.abd, n.abd, w); t.flex = lerp(m.flex, n.flex, w);
  }
}

/** Run-table weight for a ground speed (0 = walk table, 1 = run table): continuous, so the pose switch walk <-> run is invisible. */
export function runWeight(speed: number, runExit = 2.4, runEnter = 3.1): number { return smooth((speed - runExit) / (runEnter + 0.4 - runExit)); }

/**
 * Retargeted gait for one frame. `D` = ground distance per cycle (m), `speed` the ground speed (m/s), `wRun` the
 * weight of the run table (the walk table gets 1 - wRun; both are phase-matched, left foot strike at phase 0, and
 * both plant their flat foot at the same D, so the cross-fade never slides the stance foot). Writes into `out`.
 * Ankle targets are root space; feet are never below the ground nor farther from the hip than the leg can reach.
 */
export function solveGait(out: GaitPoseOut, phase: number, D: number, speed: number, wRun: number, dims: GaitDims): GaitPoseOut {
  const w = clamp(wRun, 0, 1);
  if (w <= 1e-4) { solveOne('walk', phase, D, speed, dims, out); return finish(out, dims); }
  if (w >= 1 - 1e-4) { solveOne('run', phase, D, speed, dims, out); return finish(out, dims); }
  solveOne('walk', phase, D, speed, dims, _A); solveOne('run', phase, D, speed, dims, _B);
  mix(_A, _B, w, out);
  return finish(out, dims);
}

/** Final safety: keep every ankle target inside the leg's reach of its hip joint. */
function finish(o: GaitPoseOut, dims: GaitDims): GaitPoseOut {
  const reach = 0.995 * dims.leg, hy = o.hipsY - dims.hipsAboveJoint;
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? 1 : -1, f = o.foot[i];
    f.y = Math.max(f.y, footFloor(f.pitch));           // a cross-faded foot may dip: its mixed pitch has its own floor
    const dx = f.x - (s * dims.hw + o.hipsX), dy = f.y - hy, dz = f.z - o.hipsZ, d = Math.hypot(dx, dy, dz);
    if (d > reach) { const k = reach / d; f.x = s * dims.hw + o.hipsX + dx * k; f.y = Math.max(footFloor(f.pitch), hy + dy * k); f.z = o.hipsZ + dz * k; }
  }
  return o;
}
