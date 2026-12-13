/** Spec §3 (fight mechanics): ship sabotage & cargo theft from the water — a lever/accuracy timing mini-game.
 * Called "heist" internally so it is not confused with the climb-aboard sabotage (SabotageEffect, board_action);
 * the player-facing name is "SABOTAGE".
 *
 * A swimmer within reach of an eligible enemy hull starts an attempt; the server fixes the meter (sweep period, green
 * zone) from the target's size and strength and judges the stop itself: the pointer is a pure function of elapsed time,
 * and the client's reported elapsed time is only accepted inside a narrow window below the server's own clock.
 * Success steals the most valuable cargo the swimmer can carry plus part of the target's purse (carried until the
 * swimmer is back aboard; dropped as a chest if they die). Failure alerts the target's crew. Pure and deterministic. */
import type { ShipClassId } from '../types.js';

export const HEIST = {
  /** Seconds after any attempt before the same swimmer may try the same ship again. */
  retrySec: 20,
  /** Seconds a ship is "secured" after a successful theft (nobody can steal from it again). */
  securedSec: 45,
  /** An attempt not stopped within this many seconds fails (frees the lock). */
  timeoutSec: 10,
  /** Client-reported elapsed time is accepted only this far (ms) behind the server's clock (latency allowance),
   *  and never ahead of it. */
  maxLagMs: 250,
  /** Share of the target's purse stolen on success, capped. */
  purseShare: 0.35,
  purseCap: 150,
  /** Damage dealt to the swimmer by an alerted NPC deck crew (muskets) on a failed attempt. */
  npcVolleyDamage: 8,
  /** Extra metres beyond the climb reach at which a running attempt survives drifting. */
  reachSlack: 1.5,
} as const;

/** Base meter per hull: sweep period (s, one full left→right→left pass) and green-zone width (fraction of the bar).
 *  Small ships are slow and wide; big ones fast and narrow. */
export const HEIST_DIFFICULTY: Record<ShipClassId, { periodSec: number; zone: number; label: string }> = {
  light_skiff:    { periodSec: 2.4, zone: 0.24, label: 'Easy' },
  coastal_cutter: { periodSec: 2.1, zone: 0.2,  label: 'Fair' },
  storm_brig:     { periodSec: 1.8, zone: 0.16, label: 'Hard' },
  iron_frigate:   { periodSec: 1.5, zone: 0.13, label: 'Very hard' },
  sovereign:      { periodSec: 1.3, zone: 0.1,  label: 'Brutal' },
};

export interface HeistMeter {
  /** Full sweep period (s). */
  periodSec: number;
  /** Green zone centre and width on the 0..1 bar. */
  zoneCenter: number;
  zoneWidth: number;
  /** Pointer phase at elapsed 0 (0..1 of a sweep). */
  phase0: number;
}

/** Guards aboard (human crew + NPC crew) and hull health make a ship harder: each guard speeds the pointer ~4% and
 *  narrows the zone ~3% (up to 12 guards); a ship in full health is a little more alert than a battered one. */
export function heistMeter(shipClass: ShipClassId, guards: number, hullFrac: number, seed: number): HeistMeter {
  const base = HEIST_DIFFICULTY[shipClass];
  const g = Math.max(0, Math.min(12, Math.floor(guards)));
  const health = Math.max(0, Math.min(1, hullFrac));
  const periodSec = Math.max(0.9, base.periodSec / (1 + 0.04 * g) / (0.92 + 0.08 * health));
  const zoneWidth = Math.max(0.07, base.zone * (1 - 0.03 * g) * (1.06 - 0.06 * health));
  const s = ((seed % 1) + 1) % 1;
  // Zone wanders a little around the centre; the pointer starts somewhere in the left half.
  const zoneCenter = 0.5 + (s - 0.5) * 0.3;
  const phase0 = (s * 7.31) % 0.5;
  return { periodSec, zoneCenter, zoneWidth, phase0 };
}

/** Pointer position on the 0..1 bar after `elapsedSec` (triangle sweep). */
export function heistPointer(m: HeistMeter, elapsedSec: number): number {
  const p = ((elapsedSec / m.periodSec + m.phase0) % 1 + 1) % 1;
  return p < 0.5 ? p * 2 : 2 - p * 2;
}

export type HeistZone = 'green' | 'yellow' | 'orange' | 'red';

/** Width of the yellow and of the orange transition band on each side of the green zone (fraction of the bar). */
export const HEIST_BAND = 0.09;

/** Colour band at a bar position: green in the zone, then a yellow and an orange band, red out to the edges. */
export function heistZoneAt(m: HeistMeter, pos: number): HeistZone {
  const d = Math.abs(pos - m.zoneCenter), half = m.zoneWidth / 2;
  if (d <= half) return 'green';
  if (d <= half + HEIST_BAND) return 'yellow';
  if (d <= half + 2 * HEIST_BAND) return 'orange';
  return 'red';
}

/** Perfect-centre band. Defined in TIME, not bar width: the needle spends `windowMs` inside it on every pass at the
 *  centre, so at 30 fps (33 ms frames) at least one drawn frame shows the needle in it whatever the hull. On the
 *  fastest, narrowest meters the band is capped to `maxZoneFrac` of the green zone (it stays a real "centre"); there
 *  the window shrinks to ~17 ms, still at least one frame at 60 fps. */
export const HEIST_PERFECT = { windowMs: 50, maxZoneFrac: 0.55 } as const;

/** Half-width (bar fraction) of the perfect-centre band of a meter. */
export function heistPerfectHalf(m: Pick<HeistMeter, 'periodSec' | 'zoneWidth'>): number {
  const barPerSec = 2 / m.periodSec; // a full period sweeps the bar there and back
  return Math.min((barPerSec * HEIST_PERFECT.windowMs) / 1000, m.zoneWidth * HEIST_PERFECT.maxZoneFrac) / 2;
}

/** True when a stop at bar position `pos` hit the exact centre of the green zone (the ship-capture target). */
export function heistIsPerfect(m: HeistMeter, pos: number): boolean {
  return Math.abs(pos - m.zoneCenter) <= heistPerfectHalf(m) + 1e-9;
}

/** The elapsed time the server judges: the client's report clamped to [serverElapsed - maxLag, serverElapsed]. */
export function judgedElapsedMs(serverElapsedMs: number, clientElapsedMs: number | null | undefined): number {
  if (clientElapsedMs == null || !Number.isFinite(clientElapsedMs)) return serverElapsedMs;
  return Math.min(serverElapsedMs, Math.max(serverElapsedMs - HEIST.maxLagMs, clientElapsedMs));
}
