/** Spec §1 (fight mechanics): a shark hunts players who stay overboard too long.
 * Pure and deterministic, shared by the server (authority: timing and bites) and the client (where the shark is drawn).
 * The shark never has a free position of its own: it is a function of the swimmer's overboard time and a per-swim seed,
 * placed relative to the swimmer, so every client draws it in the same place without extra network state.
 *
 * Timeline, counted in seconds spent swimming (paused while climbing a hull or standing on an enemy deck, reset only
 * once the swimmer is back aboard a friendly ship):
 *   0 .. warnSec          free swim (cold water still drains BOARDING.exposureDamagePerSec)
 *   warnSec .. attackSec  a fin circles, closing from circleStartRadius to circleEndRadius ("get out of the water")
 *   attackSec ..          the shark charges (chargeSec), then bites every biteEverySec for biteDamage until the swimmer
 *                         is eaten or leaves the water. A kill uses the normal death path: dropped loot, then respawn
 *                         aboard the swimmer's own ship. */
export const SHARK = {
  /** Seconds of swimming before a fin shows up. 40 s at 3 m/s is ~120 m: time to swim home, or to try a sabotage. */
  warnSec: 40,
  /** Seconds of swimming before it attacks. */
  attackSec: 55,
  /** Seconds the charge takes from the circling radius to the swimmer. */
  chargeSec: 2.2,
  /** Damage per bite (BOARDING.maxHp is 30), and the time between bites. */
  biteDamage: 15,
  biteEverySec: 1.5,
  circleStartRadius: 22,
  circleEndRadius: 7,
  /** Circling speed (rad/s). */
  circleAngularSpeed: 0.55,
  /** Body length used to draw it (m). */
  length: 3.6,
} as const;

export type SharkStage = 'circling' | 'attack';

/** Public shark state attached to a swimmer: stage, seconds into that stage, and the per-swim seed (0..1). */
export interface SharkPublic { stage: SharkStage; sec: number; seed: number }

/** Shark state for a swimmer that has spent `overboardSec` seconds swimming, or null while the water is still safe. */
export function sharkFor(overboardSec: number, seed: number): SharkPublic | null {
  if (!(overboardSec >= SHARK.warnSec)) return null;
  if (overboardSec < SHARK.attackSec) return { stage: 'circling', sec: overboardSec - SHARK.warnSec, seed };
  return { stage: 'attack', sec: overboardSec - SHARK.attackSec, seed };
}

/** Number of bites the shark has landed `attackSec` seconds into its attack. */
export function sharkBitesBy(attackSec: number): number {
  if (attackSec < SHARK.chargeSec) return 0;
  return 1 + Math.floor((attackSec - SHARK.chargeSec) / SHARK.biteEverySec + 1e-9);
}

/** Seconds of swimming until the first bite lands (≤ 0 once it has). */
export function secondsToFirstBite(overboardSec: number): number {
  return SHARK.attackSec + SHARK.chargeSec - overboardSec;
}

export interface SharkPose {
  /** Offset from the swimmer (world X/Z, metres). */
  dx: number; dz: number;
  /** Swim heading (rotation about Y, same convention as ships: 0 faces +Z). */
  heading: number;
  /** Height of the body centre relative to the water surface (negative = under water; a fin just breaks the surface
   *  around -0.35). Lunges briefly lift it out of the water at each bite. */
  y: number;
  /** 0..1 how open the jaws are. */
  jaw: number;
}

const TAU = Math.PI * 2;
const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

/** Where the shark is relative to its swimmer. Deterministic in (stage, sec, seed). */
export function sharkPose(s: SharkPublic): SharkPose {
  const a0 = s.seed * TAU;
  const circleSec = SHARK.attackSec - SHARK.warnSec;
  if (s.stage === 'circling') {
    const k = smooth(Math.min(1, s.sec / circleSec));
    const r = SHARK.circleStartRadius + (SHARK.circleEndRadius - SHARK.circleStartRadius) * k;
    const a = a0 + s.sec * SHARK.circleAngularSpeed;
    // Counter-clockwise circling: the tangent heading is the radial angle + 90°.
    return { dx: Math.sin(a) * r, dz: Math.cos(a) * r, heading: a + Math.PI / 2, y: -0.35, jaw: 0 };
  }
  const aEnd = a0 + circleSec * SHARK.circleAngularSpeed;
  if (s.sec < SHARK.chargeSec) {
    const k = smooth(s.sec / SHARK.chargeSec);
    const r = SHARK.circleEndRadius * (1 - k) + 1.1 * k;
    // Head straight at the swimmer: heading points from the shark back to the origin.
    return { dx: Math.sin(aEnd) * r, dz: Math.cos(aEnd) * r, heading: aEnd + Math.PI, y: -0.35 - 0.25 * k, jaw: k };
  }
  // Thrashing on the swimmer: small orbit, a lunge at every bite.
  const t = s.sec - SHARK.chargeSec;
  const phase = (t % SHARK.biteEverySec) / SHARK.biteEverySec;
  const lunge = Math.max(0, 1 - phase * 3); // sharp at the bite, settles within a third of the interval
  const a = aEnd + t * 2.6;
  return { dx: Math.sin(a) * 1.1, dz: Math.cos(a) * 1.1, heading: a + Math.PI, y: -0.6 + 0.9 * lunge, jaw: lunge };
}
