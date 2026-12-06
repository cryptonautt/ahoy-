// Spec §2 — hull repairs with merchant materials (REPAIR in balance.ts).
// Any crew member aboard starts a repair; its cost (cargo materials, stored repair kits) is paid up front. The repair is
// channelled for REPAIR[kind].seconds — faster with hands at the repair station — and then restores a fixed share of max
// hull (capped). The ship stays fully vulnerable meanwhile: hits, flooding and harbor damage all still apply, and if
// she sinks the repair (and what was paid for it) is lost. One repair at a time per ship.
import { REPAIR, type RepairKind } from '@ahoy/shared';
import type { ServerShip } from './ship.js';

/** The repair options, in display order (do not derive from Object.keys(REPAIR): it also holds tuning keys). */
export const REPAIR_KINDS: readonly RepairKind[] = ['patch', 'overhaul'];

/** The bits of World the repair logic needs (keeps this file testable without a full World). */
export interface RepairWorld { isWorking(playerId: string): boolean }

/** Hull a repair of this kind adds on a ship (before the cap at max hull). */
export function repairAmount(ship: Pick<ServerShip, 'maxHull'>, kind: RepairKind): number {
  return Math.round(REPAIR[kind].hullFrac * ship.maxHull);
}

/** Bodies at the repair station: humans at post there + NPC sailors assigned to it (1 each, per the "0.15 each" rule). */
export function repairCrewCount(world: RepairWorld, ship: ServerShip): number {
  let n = 0;
  for (const c of ship.crew) if (c.station === 'repair' && world.isWorking(c.playerId)) n++;
  return n + Math.max(0, Math.floor(ship.npcAssignments.repair || 0));
}

/** Fraction of the channel time cut by the repair crew (0..REPAIR.maxSpeedup). */
export function repairSpeedup(world: RepairWorld, ship: ServerShip): number {
  return Math.min(REPAIR.maxSpeedup, REPAIR.crewSpeedup * repairCrewCount(world, ship));
}

/** Hull within this of max counts as full (the wire value is rounded to 0.1). */
const FULL_EPS = 0.05;

/** Why this repair cannot start right now (friendly text), or null. Does not check aboard / overboard (the caller does). */
export function repairBlocker(ship: ServerShip, kind: RepairKind): string | null {
  const r = REPAIR[kind];
  if (ship.sinking) return 'The ship is sinking — too late for repairs';
  if (ship.repairing) return `A ${REPAIR[ship.repairing.kind].label.toLowerCase()} is already under way`;
  const full = ship.hull >= ship.maxHull - FULL_EPS;
  // An overhaul also seals the worst hole, so it is still useful on a sound hull that is taking water.
  if (full && !(kind === 'overhaul' && ship.holes.length > 0)) return 'The hull is already sound';
  const mats = ship.cargo.materials, kits = ship.repairKits ?? 0;
  const short: string[] = [];
  if (mats < r.materials) short.push(`${r.materials} materials (have ${mats})`);
  if (kits < r.kits) short.push(`${r.kits} repair kit${r.kits === 1 ? '' : 's'} (have ${kits})`);
  if (short.length) return `${r.label} needs ${short.join(' and ')} — buy them from a merchant`;
  return null;
}

/** Start a repair: validate, pay the cost, begin the channel. Returns an error string, or null on success. */
export function startHullRepair(world: RepairWorld, ship: ServerShip, kind: RepairKind, byPlayerId: string | null): string | null {
  const why = repairBlocker(ship, kind);
  if (why) return why;
  const r = REPAIR[kind];
  ship.cargo.materials -= r.materials;
  ship.repairKits -= r.kits;
  ship.repairing = { kind, left: r.seconds, speedup: repairSpeedup(world, ship), hull: repairAmount(ship, kind), by: byPlayerId };
  return null;
}

export interface RepairDone { kind: RepairKind; restored: number; sealedHole: boolean; by: string | null }

/** Advance the channel by dt seconds. Returns what happened when it completes this tick, else null. */
export function stepHullRepair(world: RepairWorld, ship: ServerShip, dt: number): RepairDone | null {
  const job = ship.repairing;
  if (!job) return null;
  if (ship.sinking) { ship.repairing = null; return null; }
  job.speedup = repairSpeedup(world, ship);
  job.left -= dt / (1 - job.speedup);
  if (job.left > 1e-9) return null;
  ship.repairing = null;
  const before = ship.hull;
  ship.hull = Math.min(ship.maxHull, ship.hull + job.hull);
  let sealedHole = false;
  if ((REPAIR[job.kind] as { sealsWorstHole?: boolean }).sealsWorstHole && ship.holes.length) {
    let worst = 0;
    for (let j = 1; j < ship.holes.length; j++) if (ship.holes[j].severity > ship.holes[worst].severity) worst = j;
    ship.holes.splice(worst, 1);
    sealedHole = true;
  }
  return { kind: job.kind, restored: Math.round((ship.hull - before) * 10) / 10, sealedHole, by: job.by };
}
