// Movement profiles: pure, three.js-free helpers that turn "what a character is" into extra body motion on top of the
// existing gait / idle poses (poses.ts, locomotion.ts). Nothing here replaces a pose: figure.ts adds the overlay to
// the solved PoseState (walk sway, posture, arm swing scale, idle occupation gestures, head tracking) and every value
// is clamped by MOVE_LIMITS so no profile can break a skeleton or a foot plant. Unit-tested in Node (no DOM).

export type MoveStyle = 'default' | 'captain' | 'sailor' | 'soldier' | 'elder' | 'laborer' | 'merchant' | 'child' | 'castaway' | 'tipsy' | 'brisk' | 'furtive' | 'barkeep' | 'priest';
export type IdleKind = 'none' | 'scan' | 'gesture' | 'wipe' | 'hammer' | 'hoe' | 'lean' | 'fidget' | 'sway' | 'mend' | 'count';

export interface MovementProfile {
  /** Multiplier on the gait's stride length (leg sweep). */ stride: number;
  /** Multiplier on the walk / run clock when the caller does not drive the phase. */ cadence: number;
  /** Pelvis roll amplitude (rad) at the walk cadence. */ hipSway: number;
  /** Chest twist against the hips (rad). */ shoulderTwist: number;
  /** Multiplier on the FK arm swing. */ armSwing: number;
  /** Head pitch bob amplitude (rad). */ headBob: number;
  /** Constant forward posture (rad; negative = chest out, shoulders back). */ lean: number;
  /** 0..1 asymmetric gait: one leg short, pelvis drops on that side. */ limp: number;
  /** Slow side-to-side roll (rad), the wide-stance sailor's rolling gait. */ roll: number;
  /** 0..1 how much the swinging foot stays low (dragging feet). */ drag: number;
  /** Idle occupation gesture. */ idle: IdleKind;
  /** Idle weight shift amplitude (rad of pelvis roll). */ weightShift: number;
  /** 0..1 random-looking stagger (tavern regular). */ tipsy: number;
}

/** Hard ceilings for every profile value (clampProfile enforces them; the tests assert the table respects them). */
export const MOVE_LIMITS = {
  stride: [0.78, 1.15], cadence: [0.75, 1.3], hipSway: [0, 0.12], shoulderTwist: [0, 0.2], armSwing: [0.3, 1.35],
  headBob: [0, 0.05], lean: [-0.06, 0.3], limp: [0, 0.6], roll: [0, 0.09], drag: [0, 1], weightShift: [0, 0.09], tipsy: [0, 1],
} as const satisfies Record<string, readonly [number, number]>;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, Number.isFinite(x) ? x : (a + b) / 2));

export function clampProfile(p: MovementProfile): MovementProfile {
  const L = MOVE_LIMITS;
  return {
    stride: clamp(p.stride, ...L.stride), cadence: clamp(p.cadence, ...L.cadence), hipSway: clamp(p.hipSway, ...L.hipSway),
    shoulderTwist: clamp(p.shoulderTwist, ...L.shoulderTwist), armSwing: clamp(p.armSwing, ...L.armSwing), headBob: clamp(p.headBob, ...L.headBob),
    lean: clamp(p.lean, ...L.lean), limp: clamp(p.limp, ...L.limp), roll: clamp(p.roll, ...L.roll), drag: clamp(p.drag, ...L.drag),
    idle: p.idle, weightShift: clamp(p.weightShift, ...L.weightShift), tipsy: clamp(p.tipsy, ...L.tipsy),
  };
}

const P = (o: Partial<MovementProfile>): MovementProfile => clampProfile({
  stride: 1, cadence: 1, hipSway: 0.03, shoulderTwist: 0.06, armSwing: 1, headBob: 0.012, lean: 0, limp: 0, roll: 0, drag: 0,
  idle: 'none', weightShift: 0.02, tipsy: 0, ...o,
});

export const MOVE_STYLES: Readonly<Record<MoveStyle, MovementProfile>> = {
  default: P({}),
  captain: P({ stride: 1.04, hipSway: 0.025, shoulderTwist: 0.07, lean: -0.03, idle: 'none' }),
  // Wide stance, heavy roll with the deck, long relaxed arms.
  sailor: P({ stride: 1.04, cadence: 0.96, hipSway: 0.06, shoulderTwist: 0.09, armSwing: 1.1, roll: 0.045, weightShift: 0.04, headBob: 0.014 }),
  // Upright, shoulders back, measured stride, little sway; scans while standing.
  soldier: P({ stride: 1.06, cadence: 0.94, hipSway: 0.015, shoulderTwist: 0.04, armSwing: 0.8, lean: -0.05, headBob: 0.006, idle: 'scan', weightShift: 0.03 }),
  // Stooped, short slow steps, a slight limp; leans on a stick when standing.
  elder: P({ stride: 0.8, cadence: 0.82, hipSway: 0.04, shoulderTwist: 0.03, armSwing: 0.5, lean: 0.2, limp: 0.35, headBob: 0.02, idle: 'lean', weightShift: 0.05, drag: 0.35 }),
  // Heavy-footed, shoulders dropped, arms hang.
  laborer: P({ stride: 0.96, cadence: 0.9, hipSway: 0.05, shoulderTwist: 0.07, armSwing: 0.85, lean: 0.07, headBob: 0.018, drag: 0.15, idle: 'hoe', weightShift: 0.04 }),
  merchant: P({ stride: 1.0, cadence: 1.14, hipSway: 0.02, shoulderTwist: 0.05, armSwing: 0.7, lean: 0.03, idle: 'count', weightShift: 0.03 }),
  // Bouncy, quick, big head bob.
  child: P({ stride: 0.85, cadence: 1.25, hipSway: 0.04, shoulderTwist: 0.08, armSwing: 1.3, headBob: 0.04, idle: 'fidget', weightShift: 0.06 }),
  // Weary and hunched, dragging feet, arms barely moving.
  castaway: P({ stride: 0.88, cadence: 0.85, hipSway: 0.035, shoulderTwist: 0.03, armSwing: 0.45, lean: 0.17, drag: 0.55, headBob: 0.022, idle: 'lean', weightShift: 0.05, limp: 0.12 }),
  tipsy: P({ stride: 0.92, cadence: 0.9, hipSway: 0.09, shoulderTwist: 0.14, armSwing: 1.15, roll: 0.07, tipsy: 0.8, headBob: 0.03, idle: 'sway', weightShift: 0.08 }),
  brisk: P({ stride: 1.02, cadence: 1.12, hipSway: 0.025, shoulderTwist: 0.05, armSwing: 1.0, lean: 0.02, idle: 'gesture' }),
  // Tavern keeper: quick, busy steps with a little belly roll; polishes a mug while standing.
  barkeep: P({ stride: 0.98, cadence: 1.1, hipSway: 0.045, shoulderTwist: 0.07, armSwing: 0.85, lean: 0.03, roll: 0.02, headBob: 0.016, idle: 'wipe', weightShift: 0.04 }),
  // Priest: slow, measured steps, upright, hands kept in front (small arm swing), still head.
  priest: P({ stride: 0.9, cadence: 0.82, hipSway: 0.015, shoulderTwist: 0.025, armSwing: 0.35, lean: 0.02, headBob: 0.006, idle: 'none', weightShift: 0.02 }),
  furtive: P({ stride: 0.94, cadence: 1.05, hipSway: 0.02, shoulderTwist: 0.04, armSwing: 0.6, lean: 0.1, headBob: 0.008, idle: 'scan', weightShift: 0.03 }),
};

/** Additive body offsets, written into a reusable struct (never allocate per frame). Angles in radians, offsets in metres. */
export interface Overlay {
  hipsRx: number; hipsRz: number; hipsRy: number; hipsX: number; hipsY: number;
  chestRx: number; chestRy: number; chestRz: number;
  headRx: number; headRy: number; headRz: number;
  /** Per arm [right, left]: IK target offsets (m) / FK upper-arm x (rad) and elbow (rad). */
  armDx: [number, number]; armDy: [number, number]; armDz: [number, number]; armUpperX: [number, number]; armElbow: [number, number];
  /** Multiplier on FK arm swing and per-leg drag (0 = normal, 1 = foot stays on the ground). */
  armScale: number; dragL: number; dragR: number;
}
export function makeOverlay(): Overlay {
  return { hipsRx: 0, hipsRz: 0, hipsRy: 0, hipsX: 0, hipsY: 0, chestRx: 0, chestRy: 0, chestRz: 0, headRx: 0, headRy: 0, headRz: 0,
    armDx: [0, 0], armDy: [0, 0], armDz: [0, 0], armUpperX: [0, 0], armElbow: [0, 0], armScale: 1, dragL: 0, dragR: 0 };
}
export function resetOverlay(o: Overlay): Overlay {
  o.hipsRx = o.hipsRz = o.hipsRy = o.hipsX = o.hipsY = 0; o.chestRx = o.chestRy = o.chestRz = 0; o.headRx = o.headRy = o.headRz = 0;
  o.armDx[0] = o.armDx[1] = o.armDy[0] = o.armDy[1] = o.armDz[0] = o.armDz[1] = 0; o.armUpperX[0] = o.armUpperX[1] = 0; o.armElbow[0] = o.armElbow[1] = 0;
  o.armScale = 1; o.dragL = o.dragR = 0;
  return o;
}

const TAU = Math.PI * 2;
const fract = (x: number) => x - Math.floor(x);
/** Deterministic 0..1 from an integer seed + salt (no Math.random: looks are reproducible). */
export function seedUnit(seed: number, salt = 0): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * Walk / run overlay. `phase` = gait cycles (left foot strikes at 0), `speed` m/s, `run` 0..1 (run damps the character
 * quirks: everyone runs more alike), `moving` 0..1 weights it in over the first steps.
 */
export function walkOverlay(p: MovementProfile, phase: number, moving: number, run: number, seed: number, t: number, o: Overlay): Overlay {
  resetOverlay(o);
  const m = clamp(moving, 0, 1), q = 1 - 0.5 * clamp(run, 0, 1), w = TAU * phase;
  const step = Math.sin(w), twoStep = Math.sin(2 * w);
  // Pelvis roll over the planted leg, chest counter-twists, head bobs twice per cycle (once per step).
  o.hipsRz = m * q * p.hipSway * step;
  o.hipsRy = m * q * 0.5 * p.shoulderTwist * step;
  o.chestRy = -m * q * p.shoulderTwist * step;
  o.headRx = m * p.headBob * twoStep;
  o.headRy = -o.chestRy * 0.6 - o.hipsRy * 0.4;
  // Posture.
  o.hipsRx = p.lean * 0.5 * (0.4 + 0.6 * m);
  o.chestRx = p.lean * 0.5 * (0.4 + 0.6 * m);
  o.headRx -= p.lean * 0.3;
  // Rolling gait: a slow sway on the walk's own cadence, plus a lateral pelvis shift.
  o.hipsX = m * p.roll * 0.35 * Math.sin(w + 0.6);
  o.hipsRz += m * p.roll * 0.6 * Math.sin(w * 0.5 + seed % 7);
  // Limp: pelvis drops each time the short leg takes weight, and that foot drags a little.
  if (p.limp > 0) {
    const lp = 0.5 + 0.5 * Math.sin(w);                                   // 1 when left is the loaded leg
    o.hipsRz += m * p.limp * 0.07 * (lp - 0.5);
    o.hipsY = -m * p.limp * 0.012 * lp;
    o.dragL = clamp(p.limp * 0.8, 0, 1);
  }
  if (p.drag > 0) { o.dragL = Math.max(o.dragL, p.drag); o.dragR = p.drag; }
  // Tipsy: slow incommensurate wobble on top.
  if (p.tipsy > 0) {
    const a = p.tipsy;
    o.hipsRz += m * a * 0.05 * Math.sin(t * 1.3 + seed);
    o.chestRz += m * a * 0.06 * Math.sin(t * 0.9 + 2 * seed);
    o.hipsRy += m * a * 0.1 * Math.sin(t * 0.55 + 1.7 * seed);
  }
  o.armScale = p.armSwing;
  return o;
}

/** Standing overlay: posture, weight shift and the occupation gesture. `t` seconds. */
export function idleOverlay(p: MovementProfile, t: number, seed: number, o: Overlay): Overlay {
  resetOverlay(o);
  const u = seedUnit(seed, 3), ph = u * TAU;
  // Posture holds, weight shifts every ~7 s with a smooth tanh plateau.
  const shift = Math.tanh(2.2 * Math.sin(t * 0.9 + ph));
  o.hipsRx = p.lean * 0.55; o.chestRx = p.lean * 0.45; o.headRx = -p.lean * 0.3;
  o.hipsRz = p.weightShift * shift; o.chestRz = -0.5 * p.weightShift * shift; o.hipsX = 0.012 * p.weightShift / 0.04 * shift;
  switch (p.idle) {
    case 'scan': {          // looks left, holds, looks right, with the odd glance down
      const s = Math.sin(t * 0.55 + ph);
      o.headRy = 0.55 * Math.tanh(1.8 * s); o.chestRy = 0.12 * o.headRy / 0.55 * 0.5;
      break;
    }
    case 'gesture': case 'count': {
      // Right hand talks (open palm up/out), left counts / holds; slow bursts of ~2 s.
      const burst = Math.max(0, Math.sin(t * 0.8 + ph)) ** 0.7;
      const k = p.idle === 'count' ? 0.6 : 1;
      o.armDy[0] = 0.08 * burst * Math.sin(t * 5.2 + ph) * k + 0.05 * burst; o.armDz[0] = 0.06 * burst; o.armDx[0] = -0.03 * burst;
      o.armUpperX[0] = -0.35 * burst; o.armElbow[0] = 0.35 * burst * Math.sin(t * 4.1 + ph);
      if (p.idle === 'count') { o.armDy[1] = 0.025 * Math.sin(t * 7.3 + ph); o.armElbow[1] = 0.12 * Math.sin(t * 7.3 + ph); o.headRx += 0.12; }
      else o.headRy = 0.1 * Math.sin(t * 0.8 + ph);
      break;
    }
    case 'wipe': {          // rubs a mug: small circles in front of the belly
      o.armDx[0] = 0.025 * Math.cos(t * 3.4); o.armDy[0] = 0.02 * Math.sin(t * 3.4); o.armElbow[0] = 0.1 * Math.sin(t * 3.4);
      o.armDy[1] = 0.01 * Math.sin(t * 1.7); o.headRx = 0.08;
      break;
    }
    case 'hammer': {        // right arm lifts and strikes, then rests (sharp downstroke)
      const c = fract(t / 1.3 + u), s = c < 0.6 ? Math.sin((c / 0.6) * Math.PI * 0.5) : 1 - Math.pow((c - 0.6) / 0.4, 0.4);
      o.armUpperX[0] = -0.9 * s; o.armElbow[0] = 0.6 * s; o.armDy[0] = 0.28 * s; o.chestRx = 0.08 * (1 - s);
      break;
    }
    case 'hoe': {           // leans to the work and rocks
      const s = Math.sin(t * 1.1 + ph);
      o.chestRx += 0.12 + 0.07 * s; o.hipsRx += 0.04; o.armUpperX[0] = -0.2 * s; o.armUpperX[1] = -0.2 * s;
      break;
    }
    case 'lean': {          // leans on a stick: weight onto one side, slight head tremor
      o.hipsRz += 0.05; o.chestRz -= 0.04; o.headRz = 0.012 * Math.sin(t * 6.1 + ph); o.headRx += 0.03 * Math.sin(t * 0.4 + ph);
      o.armDy[0] = -0.03; o.armDz[0] = 0.05;
      break;
    }
    case 'fidget': {        // never quite still
      o.hipsY = 0.012 * Math.abs(Math.sin(t * 3.1 + ph)); o.headRy = 0.3 * Math.sin(t * 0.9 + ph) * Math.sin(t * 0.37);
      o.armUpperX[0] = -0.1 * Math.sin(t * 2.3 + ph); o.armUpperX[1] = -0.1 * Math.sin(t * 2.7);
      break;
    }
    case 'sway': {          // tipsy regular rocks on the spot
      o.hipsRz += 0.05 * Math.sin(t * 1.1 + ph); o.chestRz += 0.07 * Math.sin(t * 0.8 + ph); o.headRx += 0.05 * Math.sin(t * 0.6 + ph); o.hipsRy = 0.1 * Math.sin(t * 0.5 + ph);
      break;
    }
    case 'mend': {          // both hands working a net low in front
      o.armDy[0] = 0.025 * Math.sin(t * 4.3); o.armDy[1] = 0.025 * Math.sin(t * 4.3 + 2); o.headRx += 0.22; o.chestRx += 0.08;
      break;
    }
    default: break;
  }
  return o;
}

/** Hands-and-head talking gesture overlay (while a dialogue is open). Cheap burst gestures keyed to `t`. */
export function talkOverlay(t: number, seed: number, o: Overlay): Overlay {
  resetOverlay(o);
  const ph = seedUnit(seed, 9) * TAU, burst = Math.max(0, Math.sin(t * 1.3 + ph)) ** 0.6;
  o.armDy[0] = 0.07 * burst * Math.sin(t * 6 + ph) + 0.04 * burst; o.armDz[0] = 0.05 * burst; o.armUpperX[0] = -0.3 * burst; o.armElbow[0] = 0.3 * burst;
  o.armDy[1] = 0.03 * burst * Math.sin(t * 5 + ph * 2); o.headRx = 0.04 * Math.sin(t * 3 + ph) * burst; o.chestRx = 0.02 * burst;
  return o;
}

/** Limits for head tracking: the neck turns at most 60 deg and nods 25 deg / 20 deg; the chest takes none of it. */
export const HEAD_TRACK = { yaw: 1.05, up: 0.35, down: 0.45, range: 7 } as const;

/**
 * Head tracking toward a point: `relYaw` (rad, + = target to the character's left) and `relPitch` (+ = above). Returns
 * clamped head yaw / pitch. Beyond `HEAD_TRACK.range` metres or behind the shoulder (|yaw| > 2.1) the head returns to neutral.
 */
export function headTrack(relYaw: number, relPitch: number, distance: number, out: { yaw: number; pitch: number }): { yaw: number; pitch: number } {
  if (!(distance < HEAD_TRACK.range) || Math.abs(relYaw) > 2.1) { out.yaw = 0; out.pitch = 0; return out; }
  const fall = clamp((HEAD_TRACK.range - distance) / 2, 0, 1);       // eases off near the edge of range
  out.yaw = clamp(relYaw, -HEAD_TRACK.yaw, HEAD_TRACK.yaw) * fall;
  out.pitch = clamp(-relPitch, -HEAD_TRACK.up, HEAD_TRACK.down) * fall;   // positive x = look down
  return out;
}

/** Blink amount 0..1 (1 = closed): a ~0.14 s blink every 2.5-6 s per character (the eyes are static meshes today; a
 *  caller with eyelid geometry can drive it). */
export function blinkAmount(t: number, seed: number): number {
  const period = 2.5 + 3.5 * seedUnit(seed, 5), c = fract((t + seedUnit(seed, 6) * period) / period) * period;
  return c < 0.14 ? Math.sin((c / 0.14) * Math.PI) : 0;
}

/** Chest breathing (rad of chest pitch), slower and deeper when tired (castaways, elders). */
export function breathing(t: number, seed: number, tired = 0): number {
  const rate = 1.5 - 0.5 * clamp(tired, 0, 1);
  return (0.012 + 0.01 * tired) * Math.sin(t * rate + seedUnit(seed, 7) * TAU);
}
