// Spec §3 (fight mechanics): SABOTAGE from the water — a timing mini-game that steals cargo and gold from an enemy hull.
// Internally "heist" (the climb-aboard sabotage in swimmers.ts / rules/boarding.ts is a different mechanic).
// Authority: the server picks the meter, keeps the clock and judges the stop (rules/heist.ts). Locks and cooldowns
// stop two swimmers robbing the same hull at once, repeated attempts, and stealing the same cargo twice.
import {
  BOARDING, CARGO_VALUE, CARGO_KINDS, HEIST, HEIST_DIFFICULTY, REPUTATION, SHIP_CLASSES,
  cargoUsed, heistIsPerfect, heistMeter, heistPointer, heistZoneAt, judgedElapsedMs,
  type CargoKind, type HeistMeter,
} from '@ahoy/shared';
import { round } from '../util.js';
import { npcNoticeSwimmer } from './npc.js';
import type { ServerShip } from './ship.js';
import { enemyInReach, type Swimmer } from './swimmers.js';
import { seizeBlocked, startSeize } from './seize.js';
import type { World } from './world.js';

interface Attempt { playerId: string; shipId: string; startedAt: number; meter: HeistMeter; difficulty: string }
interface Book {
  attempts: Map<string, Attempt>;
  /** shipId -> playerId with a running attempt on it. */
  locks: Map<string, string>;
  /** `${playerId}:${shipId}` -> time (ms) the swimmer may try that ship again. */
  retry: Map<string, number>;
  /** shipId -> time (ms) the ship stops being on guard after a successful theft. */
  secured: Map<string, number>;
}
const books = new WeakMap<World, Book>();
function book(world: World): Book {
  let b = books.get(world);
  if (!b) { b = { attempts: new Map(), locks: new Map(), retry: new Map(), secured: new Map() }; books.set(world, b); }
  return b;
}

/** Cargo kinds, most valuable first (what a thief grabs first). */
const BY_VALUE: CargoKind[] = [...CARGO_KINDS].sort((a, b) => CARGO_VALUE[b] - CARGO_VALUE[a]);

const guardsOf = (ship: ServerShip) => ship.crew.length + ship.npcCrew;
const freeHands = (sw: Swimmer) => Math.max(0, BOARDING.carryCapacity - cargoUsed(sw.state.carried));
const purseTake = (ship: ServerShip) => Math.max(0, Math.min(HEIST.purseCap, Math.floor(ship.purse * HEIST.purseShare)));

/** Why `sw` cannot rob `ship` right now, or null if it can. */
function blockedReason(world: World, sw: Swimmer, ship: ServerShip): string | null {
  const b = book(world), now = world.lastNow, pid = sw.state.playerId;
  const secured = b.secured.get(ship.id) ?? 0;
  if (secured > now) return `Their crew is on guard (${Math.ceil((secured - now) / 1000)}s)`;
  const lock = b.locks.get(ship.id);
  if (lock && lock !== pid) return 'Someone is already sabotaging that ship';
  const retry = b.retry.get(`${pid}:${ship.id}`) ?? 0;
  if (retry > now) return `Try again in ${Math.ceil((retry - now) / 1000)}s`;
  const hasCargo = cargoUsed(ship.cargo) > 0, hasGold = purseTake(ship) > 0;
  if (!hasCargo && !hasGold) return 'Nothing worth stealing aboard';
  if (!hasGold && freeHands(sw) === 0) return 'Your hands are full: take your loot home first';
  return null;
}

/** The enemy hull this swimmer could rob now, or why the nearest one can't be (for the button). */
export function heistCandidate(world: World, sw: Swimmer): { ship: ServerShip; blocked: string | null } | null {
  if (sw.state.phase !== 'swimming') return null;
  const ship = enemyInReach(world, sw);
  return ship ? { ship, blocked: blockedReason(world, sw, ship) } : null;
}

export function startHeist(world: World, playerId: string): string | null {
  const sw = world.swimmers.get(playerId);
  if (!sw || sw.state.phase !== 'swimming') return 'You must be in the water to sabotage a ship';
  const b = book(world);
  if (b.attempts.has(playerId)) return 'You are already sabotaging a ship';
  const c = heistCandidate(world, sw);
  if (!c) return 'Swim right up to an enemy hull first';
  if (c.blocked) return c.blocked;
  const ship = c.ship;
  const m = heistMeter(ship.shipClass, guardsOf(ship), ship.hull / Math.max(1, ship.maxHull), world.rng());
  // Rounded once so the client animates exactly the meter the server judges.
  const meter: HeistMeter = { periodSec: round(m.periodSec, 4), zoneCenter: round(m.zoneCenter, 4), zoneWidth: round(m.zoneWidth, 4), phase0: round(m.phase0, 4) };
  b.attempts.set(playerId, { playerId, shipId: ship.id, startedAt: world.lastNow, meter, difficulty: HEIST_DIFFICULTY[ship.shipClass].label });
  b.locks.set(ship.id, playerId);
  return null;
}

function finish(world: World, a: Attempt): void {
  const b = book(world);
  b.attempts.delete(a.playerId);
  if (b.locks.get(a.shipId) === a.playerId) b.locks.delete(a.shipId);
  b.retry.set(`${a.playerId}:${a.shipId}`, world.lastNow + HEIST.retrySec * 1000);
}

/** Judge the stop. Returns an error string, or null once judged (the outcome goes out as a heist_result event). */
export function stopHeist(world: World, playerId: string, clientElapsedMs: number | null): string | null {
  const b = book(world);
  const a = b.attempts.get(playerId);
  if (!a) return 'No sabotage attempt running';
  const sw = world.swimmers.get(playerId), ship = world.ships.get(a.shipId);
  if (!sw || !ship) { cancel(world, a, 'cancelled'); return null; }
  const elapsedMs = judgedElapsedMs(world.lastNow - a.startedAt, clientElapsedMs);
  const pointer = heistPointer(a.meter, elapsedMs / 1000);
  const zone = heistZoneAt(a.meter, pointer);
  finish(world, a);
  if (zone !== 'green') { fail(world, sw, ship, zone, pointer); return null; }
  // The exact centre of the green zone seizes the whole ship instead of raiding its hold.
  if (heistIsPerfect(a.meter, pointer)) {
    const note = seizeBlocked(world, sw, ship);
    if (!note) {
      world.emit({ e: 'heist_result', playerId: playerId, shipId: ship.id, ok: true, zone: 'green', pointer: round(pointer, 3), perfect: true, seize: true });
      startSeize(world, sw, ship);
      return null;
    }
    succeed(world, sw, ship, pointer, note);
    return null;
  }
  succeed(world, sw, ship, pointer);
  return null;
}

function succeed(world: World, sw: Swimmer, ship: ServerShip, pointer: number, perfectNote?: string): void {
  const pid = sw.state.playerId;
  const stolen: Partial<Record<CargoKind, number>> = {};
  let hands = freeHands(sw), value = 0;
  for (const k of BY_VALUE) {
    if (hands <= 0) break;
    const n = Math.min(hands, ship.cargo[k]);
    if (n <= 0) continue;
    ship.cargo[k] -= n; sw.state.carried[k] += n; hands -= n;
    stolen[k] = n; value += n * CARGO_VALUE[k];
    world.emit({ e: 'cargo_stolen', fromShipId: ship.id, byPlayerId: pid, kind: k, amount: n });
    world.ledger.addRep(pid, REPUTATION.perCargoStolen * n);
  }
  const gold = purseTake(ship);
  ship.purse -= gold; sw.carriedGold += gold; value += gold;
  book(world).secured.set(ship.id, world.lastNow + HEIST.securedSec * 1000);
  world.emit({ e: 'heist_result', playerId: pid, shipId: ship.id, ok: true, zone: 'green', pointer: round(pointer, 3), stolen, gold, value,
    ...(perfectNote ? { perfect: true, note: perfectNote } : {}) });
}

function fail(world: World, sw: Swimmer, ship: ServerShip, zone: 'yellow' | 'orange' | 'red', pointer: number): void {
  world.emit({ e: 'heist_result', playerId: sw.state.playerId, shipId: ship.id, ok: false, zone, pointer: round(pointer, 3) });
  alert(world, sw, ship);
}

/** The target's crew notices: players get an alert; an NPC deck crew opens fire on the swimmer. */
function alert(world: World, sw: Swimmer, ship: ServerShip): void {
  const s = sw.state;
  world.emit({ e: 'heist_alert', shipId: ship.id, byPlayerId: s.playerId, x: round(s.x), z: round(s.z) });
  // NPC behaviour: the smugglers now know exactly where the thief is (alarm, then they sail away from them).
  if (ship.npc) npcNoticeSwimmer(ship, s.playerId, 'heist', e => world.emit(e));
  if (ship.isNpc) {
    sw.pendingDamage += HEIST.npcVolleyDamage;
    sw.lastHit = 'other';
    world.emit({ e: 'swimmer_hit', playerId: s.playerId, x: round(s.x), z: round(s.z), damage: HEIST.npcVolleyDamage });
  }
}

function cancel(world: World, a: Attempt, reason: 'timeout' | 'cancelled'): void {
  finish(world, a);
  const sw = world.swimmers.get(a.playerId), ship = world.ships.get(a.shipId);
  world.emit({ e: 'heist_result', playerId: a.playerId, shipId: a.shipId, ok: false, zone: 'red', pointer: 0, reason });
  // Running out the clock still tips off the crew (otherwise stalling would be free).
  if (reason === 'timeout' && sw && ship && !ship.sinking) alert(world, sw, ship);
}

/** Per tick: time out stalled attempts; drop attempts whose swimmer left the water, died or drifted off, or whose
 *  target sank or left. Also forget expired cooldowns. */
export function stepHeists(world: World): void {
  const b = books.get(world);
  if (!b) return;
  const now = world.lastNow;
  for (const a of [...b.attempts.values()]) {
    const sw = world.swimmers.get(a.playerId), ship = world.ships.get(a.shipId);
    if (!sw || !ship || ship.sinking || sw.state.phase !== 'swimming') { cancel(world, a, 'cancelled'); continue; }
    const cls = SHIP_CLASSES[ship.shipClass];
    const lim = cls.length / 2 + BOARDING.reach + HEIST.reachSlack;
    if (Math.hypot(ship.x - sw.state.x, ship.z - sw.state.z) > lim) { cancel(world, a, 'cancelled'); continue; }
    if (now - a.startedAt > HEIST.timeoutSec * 1000) cancel(world, a, 'timeout');
  }
  if (world.tick % 100 === 0) {
    for (const [k, t] of b.retry) if (t <= now) b.retry.delete(k);
    for (const [k, t] of b.secured) if (t <= now) b.secured.delete(k);
  }
}

/** Private fields for YouState.swimmer. */
export function heistView(world: World, sw: Swimmer): {
  carriedGold: number;
  heistTarget: { shipId: string; shipClass: ServerShip['shipClass']; difficulty: string } | null;
  heistBlocked: string | null;
  heist: { shipId: string; periodSec: number; zoneCenter: number; zoneWidth: number; phase0: number; elapsedMs: number; difficulty: string } | null;
} {
  const a = books.get(world)?.attempts.get(sw.state.playerId);
  const c = a ? null : heistCandidate(world, sw);
  return {
    carriedGold: sw.carriedGold,
    heistTarget: c && !c.blocked ? { shipId: c.ship.id, shipClass: c.ship.shipClass, difficulty: HEIST_DIFFICULTY[c.ship.shipClass].label } : null,
    heistBlocked: c?.blocked ?? null,
    heist: a ? {
      shipId: a.shipId, ...a.meter, elapsedMs: Math.max(0, world.lastNow - a.startedAt), difficulty: a.difficulty,
    } : null,
  };
}

/** Tests / admin: the running attempt for a player. */
export function heistAttempt(world: World, playerId: string): Readonly<Attempt> | undefined { return books.get(world)?.attempts.get(playerId); }
