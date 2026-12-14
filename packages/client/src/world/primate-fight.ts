// The chimpanzee and gorilla fight poses (pure maths, no three.js): the GRAB and the gorilla's POUND as timed overlays on the primate
// animator (primate-anim.ts AnimInput.fx), plus the death slump. The server tells the client when a swing starts (combat_telegraph
// attackId + windupSec) and how long the strike and recovery last (the archetype's attack numbers); everything here is a function of the
// time since the telegraph, so it is deterministic and testable.
//
//   windup   the nearest arm (both for a gorilla) lifts off the ground, rears back and opens, the body leans back
//            (the chimp shrieks: head thrown up and shaking);
//   strike   the arm lunges forward, the hand opens wide and then CLOSES into a grip while the head thrusts;
//   recover  chimp: the grip is pulled in toward the chest, then released; gorilla: a heavy shove, then the arms come back.
//   pound    (gorilla) rears onto its hind legs with both fists overhead (windup) and slams them down (strike): dust on impact.
//   leap     (chimp) crouches low with the arms drawn back (windup), springs (strike: the body flies in an arc, see leapHop), arms thrown
//            wide to clutch, then lands and clings (recover);
//   charge   (gorilla) rears up and drums its chest with alternating fists (windup), drops onto its knuckles head-down and bulldozes
//            forward (strike), then heaves, winded (recover): the long recovery is the player's opening.
//
// Arm targets are wrist offsets from the shoulder in arm lengths in the body frame (+x left, +y up, +z forward).
export type PrimateAttack = 'grab' | 'pound' | 'leap' | 'charge';
export type PrimateKind = 'chimp' | 'gorilla';
export interface AttackTimes { windup: number; active: number; recover: number }
export interface ArmFx { w: number; x: number; y: number; z: number; curl: number }
export interface PrimateFx {
  arms: [ArmFx, ArmFx];
  /** Torso pitch added (rad, + forward). */
  lean: number;
  /** Head pitch added (rad, + down) and yaw (rad). */
  head: number; headYaw: number;
  /** The animal is up on its hind legs (the pound). */
  biped: boolean;
}
export const newFx = (): PrimateFx => ({ arms: [{ w: 0, x: 0, y: 0, z: 0, curl: 0.9 }, { w: 0, x: 0, y: 0, z: 0, curl: 0.9 }], lean: 0, head: 0, headYaw: 0, biped: false });

/** Finger curl: an open hand and a closed grip/fist (rad). */
export const CURL = { open: 0.1, relaxed: 0.9, grip: 1.75 } as const;
/** The threat display when an animal first notices you (the chest beat), s. */
export const DISPLAY_SEC = 1;
/** Death: the slump takes this long, is held, then the body fades over FADE_SEC. */
export const DEATH = { slump: 1.1, hold: 3, fade: 1.5 } as const;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number): number => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const attackDuration = (T: AttackTimes): number => T.windup + T.active + T.recover;
export type AttackPhase = 'windup' | 'strike' | 'recover' | 'done';
export function attackPhase(t: number, T: AttackTimes): AttackPhase {
  return t < T.windup ? 'windup' : t < T.windup + T.active ? 'strike' : t < attackDuration(T) ? 'recover' : 'done';
}

interface Key { t: number; x: number; y: number; z: number; curl: number; w: number; lean: number; head: number }
function sample(keys: readonly Key[], t: number, out: Key): Key {
  const f = keys[0]!, l = keys[keys.length - 1]!;
  if (t <= f.t) return Object.assign(out, f);
  if (t >= l.t) return Object.assign(out, l);
  let i = 1;
  while (keys[i]!.t < t) i++;
  const a = keys[i - 1]!, b = keys[i]!, u = smooth((t - a.t) / Math.max(1e-6, b.t - a.t));
  out.t = t;
  for (const k of ['x', 'y', 'z', 'curl', 'w', 'lean', 'head'] as const) out[k] = lerp(a[k], b[k], u);
  return out;
}
const key = (t: number, x: number, y: number, z: number, curl: number, w: number, lean: number, head: number): Key => ({ t, x, y, z, curl, w, lean, head });
const REST_Y = -0.84;

/** The wrist keyframes of one arm (sg = +1 left, -1 right) for an attack. Exported for tests. */
export function armKeys(kind: PrimateAttack, species: PrimateKind, T: AttackTimes, sg: number): Key[] {
  const W = T.windup, S = W + T.active, E = S + T.recover, R = T.recover, g = species === 'gorilla';
  if (kind === 'leap') {
    return [
      key(0, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
      key(W * 0.5, sg * 0.28, -0.45, -0.5, CURL.grip, 1, 0.38, 0.1),    // down into a crouch, arms coiled back, shoulders over the hips
      key(W, sg * 0.3, -0.3, -0.7, CURL.grip, 1, 0.5, 0.25),            // the spring is wound
      key(W + T.active * 0.35, sg * 0.18, 0.55, 1.2, CURL.open, 1, -0.25, -0.2),   // launched: arms thrown out, chest up
      key(S, sg * 0.06, 0.15, 1.6, CURL.grip, 1, 0.2, 0.25),            // the clutch as it lands
      key(S + R * 0.35, sg * -0.05, -0.2, 0.35, CURL.grip, 1, 0.3, 0.2), // clinging on
      key(E, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
    ];
  }
  if (kind === 'charge') {
    // Alternating chest drumming: the left fist lands at .25/.55/.85 of the windup, the right at .4/.7/1.0 (up between beats).
    const beat = sg > 0 ? [0.25, 0.55, 0.85] : [0.4, 0.7, 0.98];
    const ks: Key[] = [key(0, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0)];
    ks.push(key(W * 0.1, sg * 0.45, 0.35, 0.1, CURL.grip, 1, -0.2, -0.1));          // both arms up, rearing back
    for (const b of beat) {
      ks.push(key(W * (b - 0.07), sg * 0.5, 0.45, 0.05, CURL.grip, 1, -0.24, -0.25)); // fist raised
      ks.push(key(W * b, sg * 0.12, 0.05, 0.28, CURL.grip, 1, -0.1, -0.05));        // thump on the chest
    }
    ks.push(key(W, sg * 0.15, -0.1, 0.1, CURL.grip, 1, 0.1, 0.1));
    ks.push(key(W + T.active * 0.25, sg * 0.18, -0.95, 0.7, CURL.grip, 1, 0.6, 0.55)); // down onto the knuckles, head lowered
    ks.push(key(S, sg * 0.2, -0.95, 0.9, CURL.grip, 1, 0.62, 0.6));
    ks.push(key(S + R * 0.25, sg * 0.2, -0.95, 0.5, CURL.relaxed, 1, 0.4, 0.45));    // pulling up, heaving
    ks.push(key(S + R * 0.7, sg * 0.15, -0.9, 0.2, CURL.relaxed, 0.8, 0.25, 0.3));
    ks.push(key(E, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0));
    return ks.sort((a, b) => a.t - b.t);
  }
  if (kind === 'pound') {
    return [
      key(0, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
      key(W * 0.3, sg * 0.15, -0.2, 0.1, CURL.grip, 1, -0.05, -0.05),
      key(W, sg * 0.3, 1.0, 0.1, CURL.grip, 1, -0.16, -0.2),     // both fists overhead, body rearing back
      key(S, sg * 0.2, -0.95, 0.65, CURL.grip, 1, 0.36, 0.3),    // slam
      key(S + R * 0.35, sg * 0.2, -0.95, 0.65, CURL.grip, 1, 0.2, 0.2),
      key(E, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
    ];
  }
  if (g) {
    return [
      key(0, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
      key(W * 0.3, sg * 0.2, -0.1, -0.1, CURL.open, 1, -0.08, -0.05),
      key(W, sg * 0.38, 0.6, -0.45, CURL.open, 1, -0.3, -0.15),   // both arms drawn back and up, leaning back
      key(W + T.active * 0.55, sg * 0.15, -0.05, 0.9, CURL.open, 1, 0.1, 0.1),
      key(S, sg * 0.08, -0.1, 1.5, CURL.grip, 1, 0.36, 0.3),      // a heavy two-handed clutch
      key(S + R * 0.3, sg * 0.05, 0.05, 1.8, CURL.grip, 1, 0.46, 0.34), // the shove
      key(S + R * 0.7, sg * 0.1, -0.3, 0.5, CURL.relaxed, 1, 0.12, 0.1),
      key(E, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
    ];
  }
  return [
    key(0, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
    key(W * 0.3, sg * 0.2, -0.1, -0.1, CURL.open, 1, -0.08, -0.15),
    key(W, sg * 0.3, 0.45, -0.5, CURL.open, 1, -0.22, -0.35),    // the arm rears back, hand open, head thrown up shrieking
    key(W + T.active * 0.55, sg * 0.1, 0.1, 0.9, CURL.open, 1, 0.08, 0.15),
    key(S, sg * 0.05, -0.05, 1.45, CURL.grip, 1, 0.28, 0.35),    // the hand snaps shut
    key(S + R * 0.4, sg * -0.05, -0.2, 0.3, CURL.grip, 1, 0.12, 0.2), // pulled in toward the chest
    key(S + R * 0.6, sg * -0.05, -0.2, 0.3, CURL.grip, 1, 0.08, 0.1),
    key(E - R * 0.15, sg * 0.1, -0.7, 0.15, CURL.relaxed, 0.4, 0, 0),
    key(E, sg * 0.12, REST_Y, 0.1, CURL.relaxed, 0, 0, 0),
  ];
}

const _k: Key = key(0, 0, 0, 0, 0, 0, 0, 0), _k2: Key = key(0, 0, 0, 0, 0, 0, 0, 0);
/**
 * The overlay `t` seconds after a telegraph. `arm` is the side (0 left, 1 right) of the chimp's grabbing arm (the one nearest the
 * target); a gorilla uses both. Returns null once the attack is over.
 */
export function attackFx(kind: PrimateAttack, species: PrimateKind, t: number, T: AttackTimes, arm: 0 | 1, out: PrimateFx = newFx()): PrimateFx | null {
  if (t >= attackDuration(T)) return null;
  const both = species === 'gorilla' || kind === 'pound' || kind === 'leap' || kind === 'charge';
  const winding = clamp01(t / T.windup);
  for (const sd of [0, 1] as const) {
    const a = out.arms[sd];
    if (!both && sd !== arm) { a.w = 0; continue; }
    const k = sample(armKeys(kind, species, T, sd === 0 ? 1 : -1), t, sd === arm ? _k : _k2);
    a.w = k.w; a.x = k.x; a.y = k.y; a.z = k.z; a.curl = k.curl;
    if (sd === arm) { out.lean = k.lean; out.head = k.head; }
  }
  if (!both) { const k = sample(armKeys(kind, species, T, arm === 0 ? 1 : -1), t, _k); out.lean = k.lean; out.head = k.head; }
  // The chimp's shriek: the head shakes while the arm is drawn back.
  out.headYaw = species === 'chimp' && t < T.windup + T.active ? Math.sin(t * 38) * 0.14 * smooth(winding * 2) : 0;
  out.biped = (kind === 'pound' && t < T.windup + T.active + T.recover * 0.5) || (kind === 'charge' && t < T.windup * 0.97);
  return out;
}

/** The leap's flight: height above the ground (m) `t` s after the telegraph, a parabola over the strike; 0 before and after. */
export function leapHop(t: number, T: AttackTimes, peak = 1.3): number {
  const u = (t - T.windup) / Math.max(1e-6, T.active);
  return u <= 0 || u >= 1 ? 0 : 4 * peak * u * (1 - u);
}
/** The charge's drum roll is ON while the windup runs; and its stampede (dust and a rumble) while the strike runs. */
export const chargeRunning = (t: number, T: AttackTimes): boolean => t >= T.windup && t < T.windup + T.active;
/** The moment a charge ends (it slams to a halt: dust and a shake). */
export const chargeEndAt = (T: AttackTimes): number => T.windup + T.active;
/** 0..1: how closed the hand (first finger set) is at time t; used by tests and nothing else. */
export const gripAt = (kind: PrimateAttack, species: PrimateKind, t: number, T: AttackTimes): number => {
  const o = attackFx(kind, species, t, T, 1); return o ? clamp01((o.arms[1].curl - CURL.open) / (CURL.grip - CURL.open)) : 0;
};

/** Dust and a camera shake belong to the instant the fists land. */
export const poundImpactAt = (T: AttackTimes): number => T.windup + T.active;

/** The death slump 0..1 (the body folds forward) `t` s after dying, and the fade (opacity 1..0) after the hold. */
export const slumpAmount = (t: number): number => smooth(t / DEATH.slump);
export const deathOpacity = (t: number): number => 1 - smooth((t - DEATH.slump - DEATH.hold) / DEATH.fade);
export function slumpFx(t: number, out: PrimateFx = newFx()): PrimateFx {
  const u = slumpAmount(t);
  for (const sd of [0, 1] as const) {
    const a = out.arms[sd], sg = sd === 0 ? 1 : -1;
    a.w = u; a.x = sg * 0.2; a.y = -1.0; a.z = lerp(0.1, -0.35, u); a.curl = lerp(CURL.relaxed, 0.5, u);   // the arms trail behind
  }
  out.lean = 0.5 * u; out.head = 0.75 * u; out.headYaw = 0; out.biped = false;
  return out;
}
