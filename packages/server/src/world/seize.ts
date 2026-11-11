// Perfect-centre SABOTAGE: seize the enemy ship (rules/seize.ts holds the timings and the pure maths).
// heist.ts calls startSeize when a stop lands on the exact centre of the green zone. From then on the server owns the
// whole sequence and its outcome; clients only draw ShipPublic.seize.
//
// Exactly-once rules:
//   - The swimmer's carried loot is banked into their own ship at the START, and the swimmer record is removed then,
//     so no later path (disconnect, death chest, return) can pay it again.
//   - The record is deleted before any reward is applied; the prize's cargo and purse are zeroed before the hull is
//     removed, and the hull leaves the world in the same step (it can never be robbed, sunk or seized again).
//   - Both ships are pinned (no motion, no NPC AI, no gunnery, cannonballs splash harmlessly) and the target is not
//     boardable, so nobody can sink it mid-sequence for a wreck chest on top of the capture.
// Completion is purely time-based (it cannot wait on a client or on the player still being connected), and the
// sequence is called off if the prize is lost, so nobody is ever left stuck. Only NPC hulls can be seized: taking a player-crewed ship would end other players' voyages, and the
// take-control boarding action already covers those.
import {
  CARGO_KINDS, CARGO_VALUE, SEIZE, emptyCargo, prizeOffer, seizeApproachSec, seizeBerth, seizeGlide, seizeParty,
  seizeTimeline, type CargoKind, type PrizeShip, type SeizePublic,
} from '@ahoy/shared';
import { randId, round } from '../util.js';
import { createChest } from './entities.js';
import { collisionRadius, type ServerShip } from './ship.js';
import { deposit, dropOffHull, type Swimmer } from './swimmers.js';
import type { World } from './world.js';

interface Pose { x: number; z: number; heading: number }
interface Seize {
  playerId: string; homeShipId: string; targetShipId: string;
  startedAt: number; approachSec: number; seed: number; side: 1 | -1;
  allies: number; defenders: number; look: number;
  /** Home ship pose when the sequence began, its berth, and the pinned target pose. */
  from: Pose; berth: Pose; target: Pose;
  /** Merchant offer, rolled once now (re-opening a menu can never re-roll it). */
  offer: number;
}

interface Book { byTarget: Map<string, Seize>; players: Set<string> }
const books = new WeakMap<World, Book>();
function book(world: World): Book {
  let b = books.get(world);
  if (!b) { b = { byTarget: new Map(), players: new Set() }; books.set(world, b); }
  return b;
}

/** True while this player's boarding party is out on an enemy deck (they are off their post, not overboard). */
export function isSeizing(world: World, playerId: string): boolean { return books.get(world)?.players.has(playerId) ?? false; }

/** Why a perfect stop by `sw` on `target` cannot seize it (it becomes an ordinary theft), or null if it can. */
export function seizeBlocked(world: World, sw: Swimmer, target: ServerShip): string | null {
  if (!target.isNpc) return 'Crewed by players – too many hands to seize her, so you raided the hold instead';
  if (target.sinking || target.seizeLock) return 'That ship is already being taken';
  const home = world.ships.get(sw.state.homeShipId);
  if (!home || home.sinking) return 'Your ship cannot come alongside';
  if (home.seizeLock) return 'Your ship is already alongside another prize';
  if (!home.crew.some(c => c.playerId === sw.state.playerId)) return 'Your ship cannot come alongside';
  return null;
}

/** Put cargo into a ship's hold; what does not fit is paid into its purse at harbor value. Returns the gold added. */
function stow(ship: ServerShip, cargo: Record<CargoKind, number>): number {
  const left = deposit(ship, cargo);
  let gold = 0;
  for (const k of CARGO_KINDS) gold += (left[k] ?? 0) * CARGO_VALUE[k];
  ship.purse += gold;
  return gold;
}

/** Begin the sequence (call only after seizeBlocked returned null). */
export function startSeize(world: World, sw: Swimmer, target: ServerShip): void {
  const pid = sw.state.playerId;
  const home = world.ships.get(sw.state.homeShipId)!;
  const b = book(world);
  // Bank the swimmer's own loot now and take them out of the water: one owner for it from here on.
  stow(home, sw.state.carried);
  home.purse += sw.carriedGold;
  sw.carriedGold = 0; sw.state.carried = emptyCargo();
  world.swimmers.delete(pid);
  b.players.add(pid);
  // Anyone else climbing or standing on the prize drops back into the water.
  for (const other of world.swimmers.values()) if (other.state.targetShipId === target.id) dropOffHull(world, other, target);

  const dist = Math.hypot(home.x - target.x, home.z - target.z);
  const berth = seizeBerth(target, home, collisionRadius(home) + collisionRadius(target) + SEIZE.berthGap);
  const party = seizeParty(home.npcCrew + Math.max(0, home.crew.length - 1), target.shipClass, target.npcCrew + target.crew.length);
  const s: Seize = {
    playerId: pid, homeShipId: home.id, targetShipId: target.id, startedAt: world.lastNow,
    approachSec: round(seizeApproachSec(dist), 3), seed: round(world.rng(), 4), side: berth.side,
    allies: party.allies, defenders: party.defenders, look: world.gameplay?.look(pid) ?? 0,
    from: { x: home.x, z: home.z, heading: home.heading }, berth: { x: berth.x, z: berth.z, heading: berth.heading },
    target: { x: target.x, z: target.z, heading: target.heading },
    offer: prizeOffer(target.shipClass, world.rng()),
  };
  b.byTarget.set(target.id, s);
  target.seizeLock = target.id; home.seizeLock = target.id;
  for (const ship of [home, target]) { ship.speed = 0; ship.steer = 0; }
  target.sail = 0;
  if (target.npc) target.npc.targetId = null;
  world.emit({ e: 'seize_start', playerId: pid, shipId: target.id, homeShipId: home.id });
}

/** Per tick, after motion and separation: pin both ships, then finish (or call off) sequences.
 *  Returns true if a ship left the world this tick. */
export function stepSeizes(world: World): boolean {
  const b = books.get(world);
  if (!b || b.byTarget.size === 0) return false;
  let retired = false;
  for (const s of [...b.byTarget.values()]) {
    const target = world.ships.get(s.targetShipId), home = world.ships.get(s.homeShipId);
    if (!target || target.sinking) { callOff(world, s); continue; }
    const sec = (world.lastNow - s.startedAt) / 1000;
    const t = seizeTimeline(s.approachSec);
    Object.assign(target, s.target); target.speed = 0;
    if (home && !home.sinking) {
      Object.assign(home, sec < s.approachSec ? seizeGlide(s.from, s.berth, sec / s.approachSec) : s.berth);
      home.speed = 0;
    }
    if (sec >= t.total) { finish(world, s); retired = true; }
  }
  return retired;
}

function release(world: World, s: Seize): void {
  const b = book(world);
  b.byTarget.delete(s.targetShipId);
  b.players.delete(s.playerId);
  for (const id of [s.targetShipId, s.homeShipId]) {
    const ship = world.ships.get(id);
    if (ship && ship.seizeLock === s.targetShipId) ship.seizeLock = null;
  }
}

function callOff(world: World, s: Seize): void {
  release(world, s);
  const target = world.ships.get(s.targetShipId);
  world.emit({
    e: 'seize_done', playerId: s.playerId, shipId: s.targetShipId, homeShipId: s.homeShipId, ok: false,
    shipClass: target?.shipClass ?? 'light_skiff', name: target?.name ?? 'the prize',
  });
  if (world.ships.get(s.homeShipId)?.crew.some(c => c.playerId === s.playerId)) world.emit({ e: 'returned_aboard', playerId: s.playerId, shipId: s.homeShipId });
}

function finish(world: World, s: Seize): void {
  release(world, s); // first: this sequence can never pay out twice
  const target = world.ships.get(s.targetShipId)!;
  const cargo = { ...target.cargo }, gold = Math.max(0, Math.floor(target.purse));
  target.cargo = emptyCargo(); target.purse = 0;
  world.retireShip(target);

  const home = world.ships.get(s.homeShipId);
  const won: Partial<Record<CargoKind, number>> = {};
  for (const k of CARGO_KINDS) if (cargo[k] > 0) won[k] = cargo[k];
  if (home && !home.sinking) {
    stow(home, cargo);
    home.purse += gold;
  } else {
    // The boarder's ship is gone: the haul floats where the prize was (one chest, claimable once).
    let value = gold;
    for (const k of CARGO_KINDS) value += cargo[k] * CARGO_VALUE[k];
    if (value > 0) {
      const chest = createChest(randId('c_', 4), s.target.x, s.target.z, value);
      world.chests.push(chest);
      world.emit({ e: 'chest_spawned', chestId: chest.id, x: round(chest.x), z: round(chest.z), value: chest.value });
    }
  }
  const prize: PrizeShip = { id: randId('prize_', 6), shipClass: target.shipClass, name: target.name, capturedAt: world.lastNow, offer: s.offer };
  world.prizeTaken(s.playerId, prize);
  world.emit({
    e: 'seize_done', playerId: s.playerId, shipId: target.id, homeShipId: s.homeShipId, ok: true,
    shipClass: target.shipClass, name: target.name, cargo: won, gold, prize,
  });
  if (home?.crew.some(c => c.playerId === s.playerId)) world.emit({ e: 'returned_aboard', playerId: s.playerId, shipId: home.id });
}

/** ShipPublic.seize for a ship being taken, else undefined. */
export function seizePublic(world: World, ship: ServerShip): SeizePublic | undefined {
  const s = ship.seizeLock === ship.id ? books.get(world)?.byTarget.get(ship.id) : undefined;
  if (!s) return undefined;
  return {
    sec: round(Math.max(0, (world.lastNow - s.startedAt) / 1000), 2), approachSec: s.approachSec, seed: s.seed,
    byPlayerId: s.playerId, homeShipId: s.homeShipId, side: s.side, allies: s.allies, defenders: s.defenders, look: s.look,
  };
}

/** Tests / admin. */
export function seizeOf(world: World, targetShipId: string): Readonly<Seize> | undefined { return books.get(world)?.byTarget.get(targetShipId); }
