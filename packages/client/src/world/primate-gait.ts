// Gait generator for the chimpanzee and the gorilla (pure numbers: no three.js, no DOM). Tuned from the reference video of a
// gorilla knuckle-walking (IMG_0258.MOV, a 13.7 s turntable; its author and source are unknown, see CREDITS.md). What the video shows
// and what is built here:
//   * a hunched torso pitched 35 to 50 degrees above horizontal with the shoulders well above the hips: the torso pitch is not
//     an animation curve here, it FOLLOWS from the stance heights (shoulder joint at the arm's reach above the knuckles, hip joint
//     at 0.8 of the leg's length above the ankle), so it also follows slopes;
//   * the arms planted on the KNUCKLES (fingers curled, weight on the backs of the middle phalanges), long arms nearly straight;
//   * hind legs deeply bent (hip joint at 0.8 of the leg length above the ankle at mid-stance), feet flat, heel first;
//   * a wide base, a heavy lateral sway toward the supporting limbs, shoulders rolling opposite to the pelvis;
//   * a diagonal-sequence walk, each hind foot landing shortly before the opposite hand: LH 0, RF 0.20, RH 0.50, LF 0.70, duty 0.70,
//     about 1 stride/s at the gorilla's walking speed; and a bound for the run (duty 0.5, hind feet land first, the hands 0.4 later).
// Body frame: +Z forward, +X left, +Y up, origin on the ground under the pelvis (hip centre). Limb order: LH, RH, LF, RF.
//
// Planted feet do not slide: in stance a contact moves back in the body frame at exactly the travel speed, i.e. it is at rest
// in the world. The stance excursion is 2A = speed * duty / f (A is the half excursion), f the stride frequency, which is raised
// when needed so that no limb ever has to reach farther than its length (A <= reachFrac x the limb's reserve).
import { BONE, proportions, side, type SkeletonDef, type V3 } from './primate-rig';

export const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Wrap an angle to -PI..PI. */
export const wrapAngle = (a: number): number => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const fract = (x: number): number => x - Math.floor(x);

// ───────── Springs ─────────

/**
 * A damped spring toward a target. zeta 1 is critical damping (no overshoot); below 1 overshoots and settles. Integrated in
 * sub-steps small enough for the stiffness, so it is stable and bounded for any dt and any omega used here.
 */
export class Spring {
  x: number; v = 0;
  constructor(x = 0, public omega = 10, public zeta = 1) { this.x = x; }
  update(target: number, dt: number): number {
    if (!(dt > 0)) return this.x;
    const w = this.omega, z = this.zeta;
    const n = Math.max(1, Math.ceil(dt * w * 6));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-w * w * (this.x - target) - 2 * z * w * this.v) * h;
      this.x += this.v * h;
    }
    if (!Number.isFinite(this.x)) { this.x = target; this.v = 0; }
    return this.x;
  }
  reset(x: number): void { this.x = x; this.v = 0; }
}

// ───────── Two-bone IK ─────────

export interface IkResult { elbow: V3; end: V3; /** The distance asked for beyond the reach (m), 0 when reachable. */ over: number }
/**
 * Analytic two-bone IK: a chain root -> middle -> end with segment lengths l1 and l2 reaching toward `target`; the middle joint bends
 * toward `pole`. The reach is clamped to [|l1 - l2| + eps, l1 + l2 - eps], so the end never lies farther than l1 + l2 from the root.
 */
export function twoBone(root: V3, target: V3, l1: number, l2: number, pole: V3, out: IkResult = { elbow: [0, 0, 0], end: [0, 0, 0], over: 0 }): IkResult {
  let dx = target[0] - root[0], dy = target[1] - root[1], dz = target[2] - root[2];
  let d = Math.hypot(dx, dy, dz);
  if (d < 1e-9) { dx = 0; dy = -1; dz = 0; d = 1e-9; }
  const ux = dx / d, uy = dy / d, uz = dz / d;
  const lo = Math.abs(l1 - l2) + 1e-4, hi = (l1 + l2) * 0.9995;
  const dc = clamp(d, lo, hi);
  out.over = Math.max(0, d - hi);
  const a = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // pole direction made perpendicular to the chain axis
  const pu = pole[0] * ux + pole[1] * uy + pole[2] * uz;
  let nx = pole[0] - pu * ux, ny = pole[1] - pu * uy, nz = pole[2] - pu * uz;
  let nl = Math.hypot(nx, ny, nz);
  if (nl < 1e-6) { nx = uy; ny = -ux; nz = 0; nl = Math.hypot(nx, ny, nz) || 1; }
  nx /= nl; ny /= nl; nz /= nl;
  out.elbow[0] = root[0] + ux * a + nx * h; out.elbow[1] = root[1] + uy * a + ny * h; out.elbow[2] = root[2] + uz * a + nz * h;
  out.end[0] = root[0] + ux * dc; out.end[1] = root[1] + uy * dc; out.end[2] = root[2] + uz * dc;
  return out;
}

// ───────── The body's measures ─────────

export interface Profile {
  species: SkeletonDef['species'];
  /** Hip joint to ankle, shoulder joint to wrist (m), and their two segments. */
  legLen: number; thigh: number; shin: number; armLen: number; upper: number; fore: number;
  /** Wrist to knuckle (finger base), finger length, knuckle radius, ankle height above the sole, ball of the foot ahead of the ankle. */
  hand: number; fingers: number; knuckleR: number; ankleH: number; ballLen: number;
  /** Half widths of the hips and the shoulders. */
  hipHalf: number; shHalf: number;
  /** Rest offsets (y up, z forward) of the hip centre and the shoulder centre from the pelvis bone. */
  hipOff: V3; shOff: V3;
  /** Shoulder centre to hip centre (m). */
  torsoLen: number;
  /** Seed for per-animal variation is elsewhere; this is the mass scale (m per mesh unit). */
  scale: number;
}
const dv = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export function deriveProfile(s: SkeletonDef): Profile {
  const B = s.bones, L = side(0), R = side(1), P = B[BONE.pelvis]!.head;
  const hipMid: V3 = [0, (B[L.thigh]!.head[1] + B[R.thigh]!.head[1]) / 2 - P[1], (B[L.thigh]!.head[2] + B[R.thigh]!.head[2]) / 2 - P[2]];
  const shMid: V3 = [0, (B[L.upperarm]!.head[1] + B[R.upperarm]!.head[1]) / 2 - P[1], (B[L.upperarm]!.head[2] + B[R.upperarm]!.head[2]) / 2 - P[2]];
  const pr = proportions(s);
  return {
    species: s.species,
    legLen: dv(B[L.thigh]!.head, B[L.shin]!.head) + dv(B[L.shin]!.head, B[L.foot]!.head), thigh: dv(B[L.thigh]!.head, B[L.shin]!.head), shin: dv(B[L.shin]!.head, B[L.foot]!.head),
    armLen: pr.armLen, upper: dv(B[L.upperarm]!.head, B[L.forearm]!.head), fore: dv(B[L.forearm]!.head, B[L.hand]!.head),
    hand: dv(B[L.hand]!.head, B[L.fingers]!.head), fingers: dv(B[L.fingers]!.head, B[L.fingers]!.tail), knuckleR: 0.028 * s.scale,
    ankleH: B[L.foot]!.head[1], ballLen: dv(B[L.foot]!.head, B[L.toe]!.head),
    hipHalf: pr.hipHalf, shHalf: pr.shoulderHalf, hipOff: hipMid, shOff: shMid,
    torsoLen: Math.hypot(shMid[1] - hipMid[1], shMid[2] - hipMid[2]), scale: s.scale,
  };
}

// ───────── Gaits ─────────

export type GaitKind = 'walk' | 'run';
export const LIMB = { LH: 0, RH: 1, LF: 2, RF: 3 } as const;
export const isHind = (i: number): boolean => i < 2;
export const isLeft = (i: number): boolean => i === 0 || i === 2;

export interface GaitSpec {
  duty: number;
  /** Touchdown phase of LH, RH, LF, RF. */
  offsets: readonly [number, number, number, number];
  /** Hip joint height over the ankle at mid-stance as a fraction of the leg length; shoulder joint over the wrist, of the arm length. */
  legFlex: number; armFlex: number;
  /** Stride frequency f = fBase + fSlope * speed (strides/s), raised to keep the reach. */
  fBase: number; fSlope: number;
  /** Where the neutral foot / hand lies ahead of its joint, as a fraction of the limb length. */
  legFwd: number; armFwd: number;
  /** Fraction of the geometric reach that the stance excursion may use. */
  reachFrac: number;
  /** Vertical bob (fraction of leg length), sway gain toward the supporting limbs, pelvis/shoulder roll (rad per m of sway / hipHalf), spine flexion amplitude (rad), step height (fraction of leg length). */
  bob: number; sway: number; roll: number; spine: number; step: number;
  /** Width of the base: foot and hand x as a multiple of the hip / shoulder half width. */
  hindWide: number; foreWide: number;
}
export const GAITS: Record<GaitKind, GaitSpec> = {
  walk: { duty: 0.7, offsets: [0, 0.5, 0.7, 0.2], legFlex: 0.64, armFlex: 0.9, fBase: 0.45, fSlope: 0.6, legFwd: 0.08, armFwd: 0.06, reachFrac: 0.95, bob: 0.03, sway: 0.5, roll: 0.35, spine: 0.04, step: 0.16, hindWide: 1.25, foreWide: 1.1 },
  run: { duty: 0.5, offsets: [0, 0.08, 0.48, 0.4], legFlex: 0.6, armFlex: 0.85, fBase: 1.2, fSlope: 0.55, legFwd: 0.08, armFwd: 0.06, reachFrac: 0.9, bob: 0.09, sway: 0.2, roll: 0.15, spine: 0.34, step: 0.3, hindWide: 1.15, foreWide: 1.05 },
};
/** Walk below this speed (m/s), run above (with a little hysteresis in the animator). */
export const RUN_FROM = 2.3;

export interface Stance {
  /** Hip joint height over the hind ankles, shoulder joint over the wrists (m). */
  vertL: number; vertA: number;
  /** Neutral foot / hand z offset ahead of the hip / shoulder (m). */
  fzL: number; fzA: number;
  /** The largest stance half excursion any limb can afford (m). */
  aMax: number;
  /** Horizontal distance pelvis to shoulders (m) when the torso is pitched to match the heights, and the pitch (rad above horizontal). */
  spineH: number; elev: number;
  hipX: number; shX: number;
}
export function stanceOf(p: Profile, g: GaitSpec): Stance {
  const vertL = g.legFlex * p.legLen, vertA = g.armFlex * p.armLen, fzL = g.legFwd * p.legLen, fzA = g.armFwd * p.armLen;
  const rl = Math.sqrt(Math.max(0, (0.985 * p.legLen) ** 2 - vertL ** 2)) - fzL;
  const ra = Math.sqrt(Math.max(0, (0.985 * p.armLen) ** 2 - vertA ** 2)) - fzA;
  const wristH = p.knuckleR + 0.86 * p.hand;
  // Shoulders sit above the hips by the difference of the stance heights (hip over the ground, shoulder over the ground).
  const hipY = p.ankleH + vertL, shY = wristH + vertA;
  const dy = shY - hipY, len = p.torsoLen;
  const elev = Math.asin(clamp(dy / len, -0.95, 0.95));
  return { vertL, vertA, fzL, fzA, aMax: g.reachFrac * Math.max(0.01, Math.min(rl, ra)), spineH: len * Math.cos(elev), elev, hipX: p.hipHalf * g.hindWide, shX: p.shHalf * g.foreWide };
}

/** Stride frequency (1/s) and the stance half excursion A (m) for a speed. */
export function gaitFreq(p: Profile, kind: GaitKind, speed: number): { f: number; A: number } {
  const g = GAITS[kind], st = stanceOf(p, g), v = Math.max(0, speed);
  const f = Math.max(g.fBase + g.fSlope * v, (v * g.duty) / (2 * st.aMax));
  return { f, A: Math.min(st.aMax, (v * g.duty) / (2 * f)) };
}

export interface LimbSample {
  /** Target in the body frame: x, z, and the lift of the foot above the ground (0 in stance). */
  x: number; z: number; lift: number;
  stance: boolean;
  /** Progress through the stance (0..1) or the swing (0..1). */
  s: number;
  /** Smooth stance weight 0..1 (for weight transfer). */
  weight: number;
}
export interface GaitSample {
  limbs: [LimbSample, LimbSample, LimbSample, LimbSample];
  /** Sway of the body toward the supporting limbs (m, + = left). */
  sway: number;
  /** Pelvis height offset (m), torso pitch added (rad), spine flexion (rad, + = chest down), roll and yaw of the pelvis and the shoulders (rad). */
  bob: number; pitch: number; spine: number;
  pelvisRoll: number; shoulderRoll: number; pelvisYaw: number; shoulderYaw: number;
  /** Head counter-rotation (rad). */
  headYaw: number; headRoll: number; headPitch: number;
  f: number; A: number; stanceInfo: Stance;
}

const makeLimb = (): LimbSample => ({ x: 0, z: 0, lift: 0, stance: true, s: 0, weight: 1 });
/** Foot pitch (rad, toe up +): heel first, flat, heel off. `stance` true: s = stance progress; else s = swing progress. */
export function footPitch(stance: boolean, s: number): number {
  if (stance) return 0.2 * (1 - smoothstep(0, 0.25, s)) - 0.35 * smoothstep(0.72, 1, s);
  return lerp(-0.35, 0.2, smoothstep(0.1, 0.95, s));
}

/** The four contact targets and the body motion for a stride phase (0..1) and a ground speed (m/s). Periodic in phase. */
export function gaitSample(p: Profile, kind: GaitKind, phase: number, speed: number, out?: GaitSample): GaitSample {
  const g = GAITS[kind], st = stanceOf(p, g), { f, A } = gaitFreq(p, kind, speed);
  const o: GaitSample = out ?? {
    limbs: [makeLimb(), makeLimb(), makeLimb(), makeLimb()], sway: 0, bob: 0, pitch: 0, spine: 0, pelvisRoll: 0, shoulderRoll: 0, pelvisYaw: 0, shoulderYaw: 0, headYaw: 0, headRoll: 0, headPitch: 0, f, A, stanceInfo: st,
  };
  o.f = f; o.A = A; o.stanceInfo = st;
  const v = Math.max(0, speed), tsw = (1 - g.duty) / f;
  const stepH = g.step * p.legLen * (0.3 + 0.7 * clamp(A / Math.max(1e-6, st.aMax), 0, 1)) * (v < 0.02 ? 0 : 1);
  let wSum = 0, wx = 0;
  for (let i = 0; i < 4; i++) {
    const L = o.limbs[i]!, hind = isHind(i), left = isLeft(i);
    const nx = (left ? 1 : -1) * (hind ? st.hipX : st.shX), nz = hind ? st.fzL : st.spineH + st.fzA;
    const q = fract(phase - g.offsets[i]!);   // 0 at touchdown
    let dz: number, lift = 0;
    if (q < g.duty) {
      const s = q / g.duty;
      dz = A * (1 - 2 * s); L.stance = true; L.s = s;
    } else {
      const w = (q - g.duty) / (1 - g.duty);
      // Hermite from the liftoff point (-A) to the touchdown point (+A) with the body-frame velocity -v at both ends.
      const m = -v * tsw, w2 = w * w, w3 = w2 * w;
      dz = (2 * w3 - 3 * w2 + 1) * -A + (w3 - 2 * w2 + w) * m + (-2 * w3 + 3 * w2) * A + (w3 - w2) * m;
      lift = stepH * Math.pow(Math.sin(Math.PI * w), 1.3);
      L.stance = false; L.s = w;
    }
    L.x = nx; L.z = nz + dz; L.lift = lift;
    // Soft stance weight: ramps over the first and last 8% of the stance.
    L.weight = L.stance ? smoothstep(0, 0.08, L.s) * (1 - smoothstep(0.92, 1, L.s)) : 0;
    wSum += L.weight; wx += L.weight * nx;
  }
  const shift = wSum > 0.2 ? wx / wSum : 0;
  const sway = g.sway * shift * clamp(v / 0.5, 0, 1);
  o.sway = sway;
  const k = clamp(v / 0.6, 0, 1);
  const L = o.limbs;
  // Bob: two dips per stride in the walk (at the diagonal touchdowns), one in the bound.
  o.bob = kind === 'walk' ? -g.bob * p.legLen * 0.5 * Math.cos(4 * Math.PI * phase) * k : g.bob * p.legLen * 0.5 * Math.cos(2 * Math.PI * (phase - 0.95)) * k;
  o.spine = kind === 'walk' ? g.spine * Math.sin(4 * Math.PI * phase) * k : g.spine * Math.cos(2 * Math.PI * (phase - 0.2)) * k;
  o.pitch = kind === 'run' ? 0.06 * Math.sin(2 * Math.PI * (phase - 0.2)) * k : 0;
  // Pelvis and shoulders yaw with the stride (the leading side's hip / shoulder goes forward), opposite to each other.
  const hipSpan = Math.max(1e-3, 2 * st.hipX), shSpan = Math.max(1e-3, 2 * st.shX);
  o.pelvisYaw = clamp(-0.55 * (L[0].z - L[1].z) / hipSpan, -0.3, 0.3) * k;
  o.shoulderYaw = clamp(-0.55 * (L[2].z - L[3].z) / shSpan, -0.3, 0.3) * k;
  // Roll: the pelvis drops toward the swaying side, the shoulders roll the other way (heavy rolling shoulders).
  const rollBase = p.hipHalf > 0 ? sway / p.hipHalf : 0;
  o.pelvisRoll = -g.roll * 0.35 * rollBase * k;
  o.shoulderRoll = -1.5 * o.pelvisRoll;
  o.headYaw = -(o.pelvisYaw + o.shoulderYaw) * 0.5 - o.shoulderYaw * 0.6; o.headRoll = -o.shoulderRoll * 0.8; o.headPitch = -0.5 * o.bob / Math.max(1e-3, p.legLen);
  return o;
}

// ───────── Idle poses ─────────

export type PoseName = 'stand' | 'look' | 'sit' | 'forage' | 'scratch' | 'biped' | 'beat';
export const POSE_NAMES: readonly PoseName[] = ['stand', 'look', 'sit', 'forage', 'scratch', 'biped', 'beat'];
export type ArmMode = 'plant' | 'hang' | 'forage' | 'scratch' | 'beat';
export interface PoseSpec {
  /** Hip joint height over the ankle as a fraction of the leg length; the neutral foot ahead of the hip (fraction of the leg length). */
  legFlex: number; legFwd: number;
  /** 0: the shoulders ride on the arms' reach; 1: the torso stands on the pelvis at `lean` rad from vertical. */
  upright: number; lean: number;
  arms: ArmMode;
  /** Head pitch carried (rad, + = down) and how far the head scans side to side (rad). */
  headPitch: number; scan: number;
  /** True for poses on two legs (hind feet only). */
  biped: boolean;
}
export const POSES: Record<PoseName, PoseSpec> = {
  stand: { legFlex: 0.86, legFwd: 0.08, upright: 0, lean: 0, arms: 'plant', headPitch: 0.1, scan: 0.12, biped: false },
  look: { legFlex: 0.88, legFwd: 0.08, upright: 0, lean: 0, arms: 'plant', headPitch: 0, scan: 0.9, biped: false },
  sit: { legFlex: 0.3, legFwd: 0.55, upright: 1, lean: 0.35, arms: 'hang', headPitch: 0.1, scan: 0.25, biped: false },
  forage: { legFlex: 0.3, legFwd: 0.55, upright: 1, lean: 0.5, arms: 'forage', headPitch: 0.45, scan: 0.1, biped: false },
  scratch: { legFlex: 0.3, legFwd: 0.55, upright: 1, lean: 0.3, arms: 'scratch', headPitch: 0.0, scan: 0.3, biped: false },
  biped: { legFlex: 0.95, legFwd: 0.04, upright: 1, lean: 0.12, arms: 'hang', headPitch: -0.05, scan: 0.5, biped: true },
  beat: { legFlex: 0.93, legFwd: 0.04, upright: 1, lean: 0.1, arms: 'beat', headPitch: -0.1, scan: 0.2, biped: true },
};
