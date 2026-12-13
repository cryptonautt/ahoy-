/** Perfect-centre SABOTAGE: seizing an enemy ship (and selling it to a merchant afterwards).
 *
 * A green-zone SABOTAGE steals cargo (rules/heist.ts). A stop at the exact centre of the green zone instead starts a
 * short seize sequence, run by the server and drawn the same way by every client from ShipPublic.seize:
 *   approach  the boarder's own ship glides alongside the target (the server moves it; length depends on distance)
 *   board     the boarder and up to SEIZE.maxAllies of their crew leap across onto the enemy deck
 *   fight     a short boarding fight against the enemy crew
 *   victory   "Enemy ship has been taken!"
 *   return    the party crosses back to its own ship
 * When it ends, the server moves the prize's cargo and purse into the boarder's ship, registers the prize in the
 * boarder's profile (sellable to a merchant for a class-based offer) and removes the hull from the world.
 * Pure and deterministic. Named "seize" / "prize" so it is not confused with the take-control boarding action. */
import type { ShipClassId, Vec2 } from '../types.js';

export const SEIZE = {
  /** Home-ship glide speed during the approach (m/s), and the clamp on the approach length (s). */
  approachSpeed: 14,
  minApproachSec: 1.6,
  maxApproachSec: 5,
  boardSec: 1.8,
  fightSec: 6.4,
  victorySec: 2.2,
  returnSec: 1.8,
  /** Gap left between the two hulls' collision circles at the berth (m). */
  berthGap: 0.6,
  maxAllies: 3,
  minDefenders: 2,
  maxDefenders: 4,
} as const;

export type SeizeStage = 'approach' | 'board' | 'fight' | 'victory' | 'return' | 'done';

export interface SeizeTimeline { approachEnd: number; boardEnd: number; fightEnd: number; victoryEnd: number; total: number }

export function seizeApproachSec(distance: number): number {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  return Math.max(SEIZE.minApproachSec, Math.min(SEIZE.maxApproachSec, d / SEIZE.approachSpeed));
}

export function seizeTimeline(approachSec: number): SeizeTimeline {
  const approachEnd = approachSec;
  const boardEnd = approachEnd + SEIZE.boardSec;
  const fightEnd = boardEnd + SEIZE.fightSec;
  const victoryEnd = fightEnd + SEIZE.victorySec;
  return { approachEnd, boardEnd, fightEnd, victoryEnd, total: victoryEnd + SEIZE.returnSec };
}

export function seizeStage(sec: number, approachSec: number): SeizeStage {
  const t = seizeTimeline(approachSec);
  if (sec < t.approachEnd) return 'approach';
  if (sec < t.boardEnd) return 'board';
  if (sec < t.fightEnd) return 'fight';
  if (sec < t.victoryEnd) return 'victory';
  if (sec < t.total) return 'return';
  return 'done';
}

/** Merchant offer range per class (gold). Every range sits inside 250..600; bigger hulls are worth more. */
export const PRIZE_VALUE: Record<ShipClassId, readonly [number, number]> = {
  light_skiff: [250, 340],
  coastal_cutter: [300, 420],
  storm_brig: [370, 490],
  iron_frigate: [440, 550],
  sovereign: [500, 600],
};

/** A merchant's offer for a prize of this class from a uniform roll r01 in [0, 1). Integer, inside the class range. */
export function prizeOffer(shipClass: ShipClassId, r01: number): number {
  const [lo, hi] = PRIZE_VALUE[shipClass] ?? PRIZE_VALUE.light_skiff;
  const r = Number.isFinite(r01) ? Math.min(Math.max(r01, 0), 0.999999) : 0;
  return lo + Math.floor(r * (hi - lo + 1));
}

/** Where the home ship berths beside the target: same heading, on the side it is already closer to, with the two
 *  collision circles just apart (`distance` = centre-to-centre). */
export function seizeBerth(target: Vec2 & { heading: number }, home: Vec2, distance: number): Vec2 & { heading: number; side: 1 | -1 } {
  const sin = Math.sin(target.heading), cos = Math.cos(target.heading);
  // Ship-local right (+x) is (cos h, -sin h) in world X/Z (forward is (sin h, cos h)).
  const right = (home.x - target.x) * cos - (home.z - target.z) * sin;
  const side: 1 | -1 = right >= 0 ? 1 : -1;
  return { x: target.x + side * cos * distance, z: target.z - side * sin * distance, heading: target.heading, side };
}

const ease = (k: number) => { const t = Math.min(1, Math.max(0, k)); return t * t * (3 - 2 * t); };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Home-ship pose `k` (0..1) of the way through the approach: eased slide from `from` to the berth, turning onto the
 *  target's heading on the way (no snapping). */
export function seizeGlide(from: Vec2 & { heading: number }, berth: Vec2 & { heading: number }, k: number): Vec2 & { heading: number } {
  const e = ease(k);
  return {
    x: from.x + (berth.x - from.x) * e,
    z: from.z + (berth.z - from.z) * e,
    heading: wrap(from.heading + wrap(berth.heading - from.heading) * ease(k * 1.25)),
  };
}

/** Size of the boarding party and of the enemy crew for a sequence. */
export function seizeParty(homeCrew: number, targetClass: ShipClassId, targetCrew: number): { allies: number; defenders: number } {
  const allies = Math.max(0, Math.min(SEIZE.maxAllies, Math.floor(homeCrew)));
  const base = targetCrew > 0 ? targetCrew : targetClass === 'light_skiff' ? 2 : targetClass === 'coastal_cutter' ? 3 : 4;
  return { allies, defenders: Math.max(SEIZE.minDefenders, Math.min(SEIZE.maxDefenders, Math.floor(base))) };
}
