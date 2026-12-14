// Swimming & boarding (GDD §6.2) on top of the pure state machine in rules/boarding.ts.
// A swimmer stays a crew member of their home ship (ship.crew unchanged, player.shipId unchanged); while overboard
// their station does no work. Swimmers live in World.swimmers (plain data, keyed by playerId).
import {
  BOARDING, NPC_AI, PROGRESSION, REPUTATION, SHARK, SHIP_CLASSES, WORLD_SIZE, sharkBitesBy, sharkFor,
  addCargo, applyBoardingAction, cargoValue, createBoarder, emptyCargo, portVec, stepBoarder, withinBoardingReach,
  type BoarderCommand, type BoarderState, type BoardingAction, type CargoKind, type CrewMember, type FactionId,
  type SwimmerPublic, type Vec2, CARGO_KINDS, defaultLook, DIVE, inIslandShallows, landAt, seabedDepth, walksAt, islandNear, pushOutOfStructures, onPier, berthFor, ISLANDS, LAND, limitClimb, STAMINA, newWalker, stepRunner, walkGrade, type WalkerState, canReboard, findLanding, stepCaveWalker, caveAt,
} from '@ahoy/shared';
import { SERVER } from '../config.js';
import { clamp, randId, round } from '../util.js';
import { createChest } from './entities.js';
import { rawPublic, type ServerShip } from './ship.js';
import { GAMEPLAY } from './tuning.js';
import type { World } from './world.js';

export interface Swimmer {
  /** rules/boarding.ts state (position, phase, hp, carried cargo, target, action progress). */
  state: BoarderState;
  name: string;
  /** Desired swim direction from the client (world X/Z, length ≤ 1). */
  dir: Vec2;
  /** Held boarding action (applied every tick while boarding). */
  action: BoardingAction | null;
  /** Heading back: auto-swim toward home while `dir` is zero, and board the first allied ship in reach. */
  returning: boolean;
  /** Cannonball damage received this tick, applied in the next swimmer step. */
  pendingDamage: number;
  /** While dead: seconds until respawn aboard the home ship. */
  respawnIn: number;
  /** Spec §1: seconds spent in the 'swimming' phase this trip overboard (paused while climbing or on an enemy deck;
   *  the record is deleted once back aboard, which resets it). Drives the shark (rules/shark.ts). */
  overboardSec: number;
  /** Per-swim shark seed (0..1): where the fin starts circling. */
  sharkSeed: number;
  /** Bites the shark has already landed in its current attack. */
  sharkBites: number;
  /** What hurt the swimmer last (death cause reporting). */
  lastHit: 'shark' | 'other' | null;
  /** Spec §3: gold stolen with SABOTAGE, carried home (into the purse) like carried cargo; dropped in a chest on death. */
  carriedGold: number;
  /** While climbing: where the swimmer grabbed the target hull, in that ship's local frame (forward, right).
   *  The climber is carried with the hull so a moving ship cannot shake them off. */
  grip?: { f: number; r: number } | null;
  /** Islands/diving. All optional so older swimmers (tests, saves) still work. */
  wantDive?: boolean;
  /** Metres below the surface (0 = on the surface). */
  depth?: number;
  /** Seconds of air left. */
  breath?: number;
  /** Standing on an island's dry land this tick. */
  ashore?: boolean;
  /** Sea-to-land: sprint key held (only honoured while ashore on dry land / pier). */
  sprint?: boolean;
  /** Sea-to-land: stamina and momentum while walking ashore (shared stamina.ts); dropped when back in the water. */
  walker?: WalkerState;
}

/** Underwater (below the surface by more than a hand's breadth): invisible to cannon fire and to NPC lookouts. */
export function isDiving(sw: Swimmer): boolean { return (sw.depth ?? 0) > 0.4; }

export type SwimmerView = SwimmerPublic & { carried: Record<CargoKind, number>; actionKey: string | null; actionProgressSec: number; canClimb: boolean; overboardSec: number; breath: number; islandId: string | null };

const isAllied = (ship: ServerShip, faction: FactionId) => !ship.isNpc && ship.faction === faction && !ship.sinking;
const isEnemy = (ship: ServerShip, s: BoarderState) => ship.id !== s.homeShipId && ship.faction !== s.faction && !ship.sinking;
/** An enemy hull a swimmer may climb or SABOTAGE: not one that a boarding party is already seizing (world/seize.ts). */
const isBoardable = (ship: ServerShip, s: BoarderState) => isEnemy(ship, s) && !ship.seizeLock;

export function inWater(sw: Swimmer): boolean { return sw.state.phase === 'swimming' || sw.state.phase === 'climbing'; }

/** Place a point just outside the port side of a hull (out of boarding reach). */
function besideHull(ship: ServerShip): Vec2 {
  const p = portVec(ship.heading);
  const off = SHIP_CLASSES[ship.shipClass].beam / 2 + BOARDING.reach + GAMEPLAY.jumpClearance;
  return { x: ship.x + p.x * off, z: ship.z + p.z * off };
}

function clampToWorld(s: BoarderState): void {
  const half = WORLD_SIZE / 2 - SERVER.worldEdgeMargin;
  s.x = clamp(s.x, -half, half); s.z = clamp(s.z, -half, half);
}

/** Nearest ship (by center distance) within boarding reach of a point, matching a filter. */
function nearestInReach(world: World, pos: Vec2, filter: (s: ServerShip) => boolean): ServerShip | null {
  let best: ServerShip | null = null, bestD = Infinity;
  for (const s of world.ships.values()) {
    if (s.sinking || !filter(s)) continue;
    const cls = SHIP_CLASSES[s.shipClass];
    const lim = cls.length / 2 + BOARDING.reach + 1;
    if (Math.abs(s.x - pos.x) > lim || Math.abs(s.z - pos.z) > lim) continue;
    if (!withinBoardingReach(pos, rawPublic(s))) continue;
    const d = (s.x - pos.x) ** 2 + (s.z - pos.z) ** 2;
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

/** The enemy hull within climbing reach of a swimmer, if any (used by climb and the spec §3 heist). */
export function enemyInReach(world: World, sw: Swimmer): ServerShip | null {
  return nearestInReach(world, sw.state, s => isBoardable(s, sw.state));
}

/** Top-speed multiplier for a ship this tick: a hostile swimmer in the water close alongside slows it a little,
 *  so boarders can actually catch a moving hull. Allies (and the swimmer's own ship) are never slowed. */
export function swimmerDrag(world: World, ship: ServerShip): number {
  if (ship.sinking || world.swimmers.size === 0) return 1;
  const r2 = GAMEPLAY.swimmerSlowRadius ** 2;
  for (const sw of world.swimmers.values()) {
    if (!inWater(sw) || !isEnemy(ship, sw.state)) continue;
    if ((ship.x - sw.state.x) ** 2 + (ship.z - sw.state.z) ** 2 <= r2) return GAMEPLAY.swimmerSlowMult;
  }
  return 1;
}

/** Swim-speed multiplier: swimming toward an enemy hull that is close enough to chase gives a burst of speed. */
function chaseMult(world: World, sw: Swimmer, dir: Vec2): number {
  const len = Math.hypot(dir.x, dir.z);
  if (len < 1e-6) return 1;
  const r2 = GAMEPLAY.swimmerChaseRadius ** 2;
  for (const s of world.ships.values()) {
    if (!isEnemy(s, sw.state)) continue;
    const dx = s.x - sw.state.x, dz = s.z - sw.state.z, d2 = dx * dx + dz * dz;
    if (d2 > r2) continue;
    const d = Math.sqrt(d2);
    // Within ~60° of the ship's center (or already alongside it).
    if (d < 1e-6 || (dx * dir.x + dz * dir.z) / (d * len) >= 0.5) return GAMEPLAY.swimmerChaseMult;
  }
  return 1;
}

/** Current swim speed (m/s) of a swimmer in the water — what NPC lookouts hear (0 when climbing / aboard a deck). */
export function swimSpeedOf(world: World, sw: Swimmer): number {
  if (sw.state.phase !== 'swimming') return 0;
  let dir = sw.dir;
  if (sw.returning && dir.x === 0 && dir.z === 0) {
    const home = world.ships.get(sw.state.homeShipId);
    if (home) dir = { x: home.x - sw.state.x, z: home.z - sw.state.z };
  }
  const len = Math.min(1, Math.hypot(dir.x, dir.z));
  if (len < 1e-6) return 0;
  return BOARDING.swimSpeed * len * (sw.returning ? 1 : chaseMult(world, sw, dir));
}

/** NPC behaviour: a smuggler crew that spotted this climber / boarder throws them back into the sea (with a beating).
 *  Returns true if the player was knocked off `ship`. */
export function repelBoarder(world: World, playerId: string, ship: ServerShip): boolean {
  const sw = world.swimmers.get(playerId);
  if (!sw || (sw.state.phase !== 'climbing' && sw.state.phase !== 'boarding') || sw.state.targetShipId !== ship.id) return false;
  sw.state = stepBoarder(sw.state, 0, { kind: 'jump' }).state;
  const p = besideHull(ship);
  sw.state.x = p.x; sw.state.z = p.z;
  clampToWorld(sw.state);
  sw.action = null; sw.grip = null; sw.returning = false;
  sw.pendingDamage += NPC_AI.alarm.repelDamage;
  sw.lastHit = 'other';
  world.emit({ e: 'swimmer_hit', playerId, x: round(sw.state.x), z: round(sw.state.z), damage: NPC_AI.alarm.repelDamage });
  return true;
}

/** Ship-local (forward, right) offset of a point relative to a hull; forward = (sin h, cos h), right = (cos h, -sin h). */
function toLocal(ship: ServerShip, p: Vec2): { f: number; r: number } {
  const dx = p.x - ship.x, dz = p.z - ship.z, sin = Math.sin(ship.heading), cos = Math.cos(ship.heading);
  return { f: dx * sin + dz * cos, r: dx * cos - dz * sin };
}
function fromLocal(ship: ServerShip, g: { f: number; r: number }): Vec2 {
  const sin = Math.sin(ship.heading), cos = Math.cos(ship.heading);
  return { x: ship.x + g.f * sin + g.r * cos, z: ship.z + g.f * cos - g.r * sin };
}

export function canClimb(world: World, sw: Swimmer): boolean {
  return sw.state.phase === 'swimming' && !!nearestInReach(world, sw.state, s => isBoardable(s, sw.state));
}

// ───────── Commands (validated intent from voyage.ts) — return an error string or null ─────────

export function jumpOverboard(world: World, ship: ServerShip, me: CrewMember, landing?: Vec2): string | null {
  if (ship.sinking) return 'Your ship is sinking';
  if (ship.isNpc || ship.faction === 'npc') return 'Cannot jump from this ship';
  if (world.swimmers.has(me.playerId)) return 'You are already overboard';
  // Moored at a pier: step ashore onto the planking instead of into the sea.
  let pos = landing ?? besideHull(ship);
  if (!landing && ship.dock?.phase === 'moored') {
    const isl = ISLANDS.find(i => i.id === ship.dock!.islandId);
    const berth = isl ? berthFor(isl, ship.shipClass, ship.dock.side) : null;
    if (berth) pos = { x: berth.landing.x, z: berth.landing.z };
  }
  const b = createBoarder(me.playerId, ship.faction, ship.id, pos);
  const state = stepBoarder(b, 0, { kind: 'jump' }).state;
  clampToWorld(state);
  world.swimmers.set(me.playerId, { state, name: me.name, dir: { x: 0, z: 0 }, action: null, returning: false, pendingDamage: 0, respawnIn: 0, carriedGold: 0, depth: 0, breath: DIVE.maxBreath, ...freshShark(world) });
  // Station is irrelevant while overboard; if they held the helm it is now empty (rudder centers, sail stays).
  if (me.station === 'helm') { me.station = 'cannons'; ship.steer = 0; }
  // No splash when stepping onto dry land (a landing, not a jump).
  if (!(landing && landAt(state.x, state.z))) world.emit({ e: 'jumped', playerId: me.playerId, shipId: ship.id, x: round(state.x), z: round(state.z) });
  return null;
}

/** Sea-to-land (spec §6): step off the ship onto a VALIDATED landing: the pier berth when moored, else the closest safe
 *  shore / shallows spot on a clear path (shared findLanding). Answers with a reason string when it refuses. */
export function disembark(world: World, ship: ServerShip, me: CrewMember): string | null {
  if (ship.dock?.phase === 'moored') return jumpOverboard(world, ship, me);
  if (ship.dock) return 'Wait until the ship is tied up';
  if (world.swimmers.has(me.playerId)) return 'You are already ashore or overboard';
  const res = findLanding({ x: ship.x, z: ship.z, heading: ship.heading, speed: ship.speed, shipClass: ship.shipClass, sinking: ship.sinking });
  if (!res.ok) return res.reason;
  const err = jumpOverboard(world, ship, me, { x: res.x, z: res.z });
  if (err) return err;
  // Ship continuity (spec §6.4): a ship left at the shore with no human aboard must not sail off or run aground.
  const humansAboard = ship.crew.some(c => c.playerId !== me.playerId && !world.swimmers.has(c.playerId));
  if (!humansAboard) { ship.sail = 0; ship.steer = 0; }
  return null;
}

/** Climb back aboard your OWN (or allied) ship from the shore or pier. Requires being on foot (not mid-water) and within
 *  LAND.reboardReach of the hull; the walker is placed against the hull, then the normal return-aboard rules run. */
export function reboard(world: World, playerId: string): string | null {
  const sw = world.swimmers.get(playerId);
  if (!sw || sw.state.phase === 'dead') return 'You are not ashore';
  if (sw.state.phase !== 'swimming') return 'Finish what you are doing first';
  if (isDiving(sw)) return 'Surface first';
  // Only from the shore, the pier or the shallows: swimmers in deep water still have to swim back (existing rules, shark timeline).
  if (!landAt(sw.state.x, sw.state.z) && !onPier(sw.state.x, sw.state.z) && !inIslandShallows(sw.state.x, sw.state.z)) return 'Get to the shore first, or swim back to your ship';
  const home = world.ships.get(sw.state.homeShipId);
  if (!home) return 'Your ship is gone';
  const ok = canReboard({ x: home.x, z: home.z, heading: home.heading, speed: home.speed, shipClass: home.shipClass, sinking: home.sinking }, sw.state.x, sw.state.z);
  if (!ok.ok) return ok.reason;
  // Step to the hull itself (the ship's centre is inside every boarding ellipse), then the normal return rules run.
  const p = { x: home.x, z: home.z };
  const before = { state: sw.state, returning: sw.returning, dir: sw.dir };
  sw.state = { ...sw.state, x: p.x, z: p.z };
  sw.returning = true; sw.dir = { x: 0, z: 0 };
  if (tryReturnAboard(world, sw, home)) return null;
  sw.state = before.state; sw.returning = before.returning; sw.dir = before.dir; // failed: stay where you were
  return 'You cannot climb aboard yet';
}

export function setSprint(world: World, playerId: string, on: boolean): void {
  const sw = world.swimmers.get(playerId);
  if (sw) sw.sprint = on;
}

export function setSwim(world: World, playerId: string, dx: number, dz: number): string | null {
  const sw = world.swimmers.get(playerId);
  if (!sw || sw.state.phase === 'dead') return 'You are not swimming';
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return 'Invalid direction';
  const len = Math.hypot(dx, dz);
  sw.dir = len > 1 ? { x: dx / len, z: dz / len } : { x: dx, z: dz };
  return null;
}

/** Dive under the surface (on) or come back up (off). The depth itself is stepped each tick (stepDive). */
export function setDive(world: World, playerId: string, on: boolean): string | null {
  const sw = world.swimmers.get(playerId);
  if (!sw || sw.state.phase === 'dead') return 'You are not swimming';
  if (!on) { sw.wantDive = false; return null; }
  if (sw.state.phase !== 'swimming') return 'You cannot dive from a ship\'s deck';
  if (landAt(sw.state.x, sw.state.z) || onPier(sw.state.x, sw.state.z)) return 'You cannot dive from dry land or the pier: step off the edge into the water';
  if (seabedDepth(sw.state.x, sw.state.z) < DIVE.minWater) return 'The water is too shallow to dive';
  const blocked = world.diveHooks?.gate?.(playerId, sw.state.x, sw.state.z);
  if (blocked) return blocked;
  if ((sw.breath ?? DIVE.maxBreath) < 5) return 'Catch your breath at the surface first';
  sw.wantDive = true; sw.returning = false;
  return null;
}

/** One tick of diving: sink toward the seabed (or rise), spend or regain breath, drown when the air is gone. */
function stepDive(sw: Swimmer, dt: number, breathMult = 1): void {
  const s = sw.state;
  let depth = sw.depth ?? 0, breath = sw.breath ?? DIVE.maxBreath;
  const bed = seabedDepth(s.x, s.z);
  // Walking vs swimming: dry land, the pier, or wading in water shallower than SHORE.wadeEnter (hysteresis up to wadeExit).
  const ashore = walksAt(s.x, s.z, !!sw.ashore) || !!onPier(s.x, s.z) || !!caveAt(s.x, s.z);
  sw.ashore = ashore;
  if (ashore || s.phase !== 'swimming' || bed < DIVE.minWater) sw.wantDive = false;
  if (breath <= 0) sw.wantDive = false;
  if (sw.wantDive) {
    const target = Math.max(0.8, bed - DIVE.hoverAboveBed);
    depth = depth < target ? Math.min(target, depth + DIVE.descendRate * dt) : Math.max(target, depth - DIVE.ascendRate * dt);
  } else {
    depth = Math.max(0, depth - DIVE.ascendRate * dt);
  }
  if (depth > 0.4) {
    breath = Math.max(0, breath - dt / Math.max(1, breathMult));
    if (breath <= 0) { sw.wantDive = false; sw.pendingDamage += DIVE.drownDps * dt; sw.lastHit = 'other'; }
  } else {
    breath = Math.min(DIVE.maxBreath, breath + DIVE.regenPerSec * dt);
  }
  sw.depth = Math.round(depth * 100) / 100;
  sw.breath = Math.round(breath * 100) / 100;
}

export function climb(world: World, playerId: string): string | null {
  const sw = world.swimmers.get(playerId);
  if (!sw || sw.state.phase === 'dead') return 'You are not swimming';
  if (sw.state.phase !== 'swimming') return 'You are already climbing or aboard';
  // F prioritizes the enemy advertised by canClimb. R explicitly returns to allies.
  const target = nearestInReach(world, sw.state, s => isBoardable(s, sw.state));
  if (!target) {
    const ally = nearestInReach(world, sw.state, s => isAllied(s, sw.state.faction));
    if (ally && tryReturnAboard(world, sw, ally)) return null;
    return 'No enemy hull within reach';
  }
  const res = stepBoarder(sw.state, 0, { kind: 'climb' }, { target: rawPublic(target) });
  if (res.state.phase !== 'climbing') return 'Cannot climb that ship';
  sw.state = res.state; sw.returning = false; sw.action = null;
  sw.grip = toLocal(target, sw.state);
  return null;
}

export function setBoardAction(world: World, playerId: string, action: BoardingAction | null): string | null {
  const sw = world.swimmers.get(playerId);
  if (!sw || sw.state.phase !== 'boarding') return action ? 'You are not aboard an enemy ship' : null;
  sw.action = action;
  if (!action) { sw.state = { ...sw.state, actionKey: null, actionProgressSec: 0 }; }
  return null;
}

export function returnToShip(world: World, playerId: string): string | null {
  const sw = world.swimmers.get(playerId);
  if (!sw || sw.state.phase === 'dead') return 'You are not swimming';
  if (sw.state.phase === 'climbing' || sw.state.phase === 'boarding') {
    const target = sw.state.targetShipId ? world.ships.get(sw.state.targetShipId) : undefined;
    sw.state = stepBoarder(sw.state, 0, { kind: 'jump' }).state;
    if (target) { const p = besideHull(target); sw.state.x = p.x; sw.state.z = p.z; clampToWorld(sw.state); }
  }
  sw.action = null;
  sw.returning = true;
  sw.dir = { x: 0, z: 0 }; // auto-swim home until the player steers
  const ally = nearestInReach(world, sw.state, s => isAllied(s, sw.state.faction));
  if (ally) tryReturnAboard(world, sw, ally);
  return null;
}

/** Cancel the automatic walk/swim home (the Back to Ship button pressed again): you stop where you are, still in control. */
export function cancelReturn(world: World, playerId: string): void {
  const sw = world.swimmers.get(playerId);
  if (!sw || !sw.returning) return;
  sw.returning = false; sw.dir = { x: 0, z: 0 };
}

/** Knock a climber / boarder off a hull back into the water beside it (they keep what they carry). */
export function dropOffHull(world: World, sw: Swimmer, ship: ServerShip): void {
  if (sw.state.phase !== 'climbing' && sw.state.phase !== 'boarding') return;
  sw.state = stepBoarder(sw.state, 0, { kind: 'jump' }).state;
  const p = besideHull(ship); sw.state.x = p.x; sw.state.z = p.z; clampToWorld(sw.state);
  sw.action = null; sw.grip = null;
}

/** Remove a swimmer record (abandon / disconnect / ship gone). Carried loot drops as a chest if `dropLoot`. */
export function removeSwimmer(world: World, playerId: string, dropLoot: boolean): void {
  const sw = world.swimmers.get(playerId);
  if (!sw) return;
  world.swimmers.delete(playerId);
  if (dropLoot && sw.state.phase !== 'dead') dropChest(world, sw.state.x, sw.state.z, sw.state.carried, sw.carriedGold);
}

function dropChest(world: World, x: number, z: number, cargo: Record<CargoKind, number>, gold = 0): void {
  const value = cargoValue(cargo) + Math.max(0, Math.floor(gold));
  if (value <= 0) return;
  const chest = createChest(randId('c_', 4), x, z, value);
  world.chests.push(chest);
  world.emit({ e: 'chest_spawned', chestId: chest.id, x: round(chest.x), z: round(chest.z), value: chest.value });
}

/** Swimmer within reach of an allied ship: deposit carried cargo; climb aboard home, or transfer to an ally with a
 *  free slot (non-captains only). Returns true if the swimmer is back aboard (record removed). */
function tryReturnAboard(world: World, sw: Swimmer, ship: ServerShip): boolean {
  const s = sw.state;
  const home = world.ships.get(s.homeShipId);
  if (ship.id === s.homeShipId) {
    const res = stepBoarder(s, 0, { kind: 'return' }, { home: rawPublic(ship) });
    if (res.state.phase !== 'returned') return false;
    deposit(ship, res.returnedCargo); // overflow beyond hold capacity is lost
    ship.purse += sw.carriedGold; sw.carriedGold = 0;
    world.swimmers.delete(s.playerId);
    world.emit({ e: 'returned_aboard', playerId: s.playerId, shipId: ship.id });
    return true;
  }
  // Allied (non-home) ship: deposit what fits, keep the rest carried.
  const left = deposit(ship, s.carried);
  sw.state = { ...s, carried: left };
  ship.purse += sw.carriedGold; sw.carriedGold = 0;
  const isCaptain = home?.captainId === s.playerId;
  const free = ship.crew.length + ship.npcCrew < ship.crewCapacity;
  if (!home || isCaptain || !free || ship.captainDisconnectedAt !== null || !world.gameplay) return false;
  const idx = home.crew.findIndex(c => c.playerId === s.playerId);
  if (idx < 0) return false;
  const [member] = home.crew.splice(idx, 1);
  ship.crew.push({ playerId: member.playerId, name: member.name, station: 'cannons', isCaptain: false });
  world.swimmers.delete(s.playerId);
  world.gameplay.transferCrew(s.playerId, ship.id);
  world.emit({ e: 'returned_aboard', playerId: s.playerId, shipId: ship.id });
  return true;
}

/** Add cargo into a ship's hold up to capacity. Returns what did not fit. */
export function deposit(ship: ServerShip, cargo: Record<CargoKind, number>): Record<CargoKind, number> {
  const cap = SHIP_CLASSES[ship.shipClass].cargoCapacity;
  const left = emptyCargo();
  for (const k of CARGO_KINDS) {
    const n = cargo[k] ?? 0;
    if (n <= 0) continue;
    left[k] = n - addCargo(ship.cargo, k, n, cap);
  }
  return left;
}

/** Shark fields for a new trip overboard. */
export function freshShark(world: World): Pick<Swimmer, 'overboardSec' | 'sharkSeed' | 'sharkBites' | 'lastHit'> {
  return { overboardSec: 0, sharkSeed: round(world.rng(), 4), sharkBites: 0, lastHit: null };
}

/** Spec §1: advance a swimming swimmer's overboard clock; warn, then queue shark bites (applied as damage next tick). */
function stepShark(world: World, sw: Swimmer, dt: number): void {
  const before = sw.overboardSec;
  sw.overboardSec = before + dt;
  const s = sw.state;
  if (before < SHARK.warnSec && sw.overboardSec >= SHARK.warnSec) {
    world.emit({ e: 'shark_warning', playerId: s.playerId, x: round(s.x), z: round(s.z) });
  }
  if (sw.overboardSec < SHARK.attackSec) return;
  const due = sharkBitesBy(sw.overboardSec - SHARK.attackSec);
  while (sw.sharkBites < due) {
    sw.sharkBites++;
    sw.pendingDamage += SHARK.biteDamage;
    sw.lastHit = 'shark';
    world.emit({ e: 'shark_bite', playerId: s.playerId, x: round(s.x), z: round(s.z), damage: SHARK.biteDamage });
  }
}

// ───────── Simulation ─────────

/** Cannonball targets: swimmers in the water. */
export function swimmerTargets(world: World): { playerId: string; x: number; z: number; faction: FactionId }[] {
  const out: { playerId: string; x: number; z: number; faction: FactionId }[] = [];
  for (const sw of world.swimmers.values()) if (inWater(sw) && !isDiving(sw)) out.push({ playerId: sw.state.playerId, x: sw.state.x, z: sw.state.z, faction: sw.state.faction });
  return out;
}

export function stepSwimmers(world: World, dt: number): void {
  for (const sw of [...world.swimmers.values()]) {
    const pid = sw.state.playerId;
    if (world.swimmers.get(pid) !== sw) continue;
    const home = world.ships.get(sw.state.homeShipId);
    // Orphan sweep: home ship gone / sinking / player left its crew (abandon, disconnect, extraction, sinking —
    // those flows already ended the voyage through the crew list).
    if (!home || home.sinking || !home.crew.some(c => c.playerId === pid)) { removeSwimmer(world, pid, true); continue; }

    if (sw.state.phase === 'dead') {
      sw.respawnIn -= dt;
      if (sw.respawnIn <= 0) {
        // Home port: dying ashore on the island you bound to wakes you at its lighthouse, on foot, instead of back aboard.
        const wake = sw.ashore ? world.respawnHook?.(pid, sw.state.x, sw.state.z) : null;
        if (wake) {
          sw.state = { ...sw.state, x: wake.x, z: wake.z, phase: 'swimming', hp: BOARDING.maxHp, carried: emptyCargo(), targetShipId: null, climbRemainingSec: 0, actionKey: null, actionProgressSec: 0 };
          sw.respawnIn = 0; sw.pendingDamage = 0; sw.carriedGold = 0; sw.depth = 0; sw.breath = DIVE.maxBreath; sw.lastHit = null; sw.ashore = true;
          sw.dir = { x: 0, z: 0 }; sw.action = null; sw.returning = false;
          continue;
        }
        world.swimmers.delete(pid);
        world.emit({ e: 'returned_aboard', playerId: pid, shipId: home.id });
      }
      continue;
    }

    const prevPhase = sw.state.phase;
    const target = sw.state.targetShipId ? world.ships.get(sw.state.targetShipId) : undefined;
    let command: BoarderCommand = { kind: 'wait' };
    if (sw.state.phase === 'swimming') {
      let dir = sw.dir;
      if (sw.returning && dir.x === 0 && dir.z === 0) {
        const dx = home.x - sw.state.x, dz = home.z - sw.state.z, len = Math.hypot(dx, dz);
        dir = len > 1e-6 ? { x: dx / len, z: dz / len } : dir;
      }
      if (dir.x !== 0 || dir.z !== 0) {
        // Walking ashore is stepped below by the shared runner (stamina, acceleration, momentum); everything else swims at a constant speed.
        if (!(sw.ashore && !sw.returning)) command = { kind: 'swim', direction: dir, ...(sw.returning ? {} : (() => { const m = chaseMult(world, sw, dir); return m === 1 ? {} : { speedMult: m }; })()) };
      }
    }
    // Hanging on to a hull: ride along with it while climbing, so a moving ship cannot shake the climber off.
    if (sw.state.phase === 'climbing' && target && sw.grip) {
      const p = fromLocal(target, sw.grip);
      sw.state = { ...sw.state, x: p.x, z: p.z };
    }
    const damage = sw.pendingDamage;
    sw.pendingDamage = 0;
    if (sw.state.phase === 'swimming') { stepDive(sw, dt, world.diveHooks?.breathMult(pid) ?? 1); world.diveHooks?.onDiver(pid, sw.state.x, sw.state.z, sw.depth ?? 0); } else { sw.depth = 0; sw.wantDive = false; sw.ashore = false; }
    const prevX = sw.state.x, prevZ = sw.state.z;
    const res = stepBoarder(sw.state, dt, command, { target: target ? rawPublic(target) : undefined, incomingDamage: damage, ashore: !!sw.ashore || inIslandShallows(sw.state.x, sw.state.z) });
    sw.state = res.state;
    // Walking ashore: stamina, acceleration and momentum (the same pure runner the client predicts with).
    if (sw.ashore && sw.state.phase === 'swimming' && !sw.returning) {
      const w = sw.walker ?? (sw.walker = newWalker());
      const d = sw.dir, moving = d.x !== 0 || d.z !== 0;
      const cargo = CARGO_KINDS.reduce((n, k) => n + (sw.state.carried[k] ?? 0), 0);
      const r = stepRunner(w, dt, { dx: d.x, dz: d.z, wantSprint: !!sw.sprint, grade: moving ? walkGrade(sw.state.x, sw.state.z, d.x, d.z) : 0, cargo, hunger: home.hunger, speedMult: moving ? chaseMult(world, sw, d) : 1 });
      sw.walker = r.state;
      sw.state.x += r.dx; sw.state.z += r.dz;
    } else if (sw.walker) sw.walker = undefined;
    // Walking ashore: a face too steep to climb turns you aside, and hills slow you (same rule as the client's prediction).
    if (sw.ashore && sw.state.phase === 'swimming') { const lim = limitClimb(prevX, prevZ, sw.state.x, sw.state.z); sw.state.x = lim.x; sw.state.z = lim.z; }
    clampToWorld(sw.state);
    // Walking ashore: houses, huts and tree trunks are solid.
    if (sw.ashore && sw.state.phase === 'swimming') {
      const q = pushOutOfStructures(sw.state.x, sw.state.z, 0.5); sw.state.x = q.x; sw.state.z = q.z;
      // Caves: entrance rock is solid, the recess leads in, the interior walls hold you, its mouth leads out (cave.ts in shared).
      const cv = stepCaveWalker(sw.state.x, sw.state.z, 0.5);
      sw.state.x = cv.x; sw.state.z = cv.z;
      if (cv.moved) { sw.dir = { x: 0, z: 0 }; if (sw.walker) sw.walker.speed = 0; world.emit({ e: 'cave_pass', playerId: pid, cave: cv.cave, inside: cv.inside }); }
      const b = world.walkBlock?.(sw.state.x, sw.state.z); if (b) { sw.state.x = b.x; sw.state.z = b.z; }
    }
    if (sw.state.phase !== 'climbing') sw.grip = null;

    if (sw.state.phase === 'dead') {
      { const inCv = caveAt(sw.state.x, sw.state.z); const dp = inCv ? inCv.outside : sw.state; dropChest(world, dp.x, dp.z, res.droppedCargo, sw.carriedGold); }
      sw.carriedGold = 0;
      world.emit({ e: 'swimmer_died', playerId: pid, x: round(sw.state.x), z: round(sw.state.z), ...(sw.lastHit === 'shark' ? { cause: 'shark' as const } : {}) });
      sw.respawnIn = GAMEPLAY.swimmerRespawnSec;
      sw.action = null; sw.returning = false; sw.dir = { x: 0, z: 0 };
      continue;
    }
    if (prevPhase === 'climbing' && sw.state.phase === 'boarding' && target) {
      world.emit({ e: 'boarded', playerId: pid, shipId: target.id });
    }
    if (sw.state.phase === 'swimming') {
      sw.action = null;
      if (!sw.ashore && !inIslandShallows(sw.state.x, sw.state.z) && !isDiving(sw)) stepShark(world, sw, dt);
      if (sw.returning) {
        const ally = nearestInReach(world, sw.state, s => isAllied(s, sw.state.faction));
        if (ally && tryReturnAboard(world, sw, ally)) continue;
      }
    }
    if (sw.state.phase === 'boarding' && target && sw.action) stepAction(world, sw, target, dt);
  }
}

function stepAction(world: World, sw: Swimmer, target: ServerShip, dt: number): void {
  const pid = sw.state.playerId;
  const action = sw.action!;
  const bonus = world.skillBonusOf(pid, 'boarding');
  const res = applyBoardingAction(sw.state, { ship: rawPublic(target), cargo: target.cargo, hunger: target.hunger }, action, dt * bonus, target.sabotage);
  sw.state = res.state;
  // Cargo theft.
  for (const k of CARGO_KINDS) {
    const taken = target.cargo[k] - res.cargo[k];
    if (taken > 0) {
      world.emit({ e: 'cargo_stolen', fromShipId: target.id, byPlayerId: pid, kind: k, amount: taken });
      world.ledger.addRep(pid, REPUTATION.perCargoStolen * taken);
    }
  }
  target.cargo = res.cargo;
  target.sabotage = res.effects;
  if (!res.completed) return;
  world.ledger.addXp(pid, 'boarding', PROGRESSION.xp.boardingPerAction);
  if (action.kind === 'capture') { captureShip(world, sw, target); return; }
  if (action.kind === 'damage' || action.kind === 'plant') {
    const kind = action.kind === 'damage' ? action.component : action.effect;
    world.emit({ e: 'sabotage_planted', shipId: target.id, kind, byPlayerId: pid });
  }
  if (res.inspection) {
    world.inspections.set(pid, {
      shipId: target.id, hunger: round(target.hunger, 1), hullHealth: round(target.hull, 1), maxHullHealth: target.maxHull,
      waterLevel: round(target.waterLevel, 3), cargo: { ...target.cargo }, at: world.lastNow,
    });
  }
}

// ───────── Views ─────────

export function swimmerPublic(sw: Swimmer, name = sw.name, look = defaultLook(sw.state.playerId)): SwimmerPublic {
  const s = sw.state;
  return {
    playerId: s.playerId, name, look, faction: s.faction, x: round(s.x), z: round(s.z),
    phase: s.phase === 'climbing' || s.phase === 'boarding' ? s.phase : 'swimming',
    hp: round(Math.max(0, s.hp), 1), maxHp: BOARDING.maxHp, targetShipId: s.targetShipId, homeShipId: s.homeShipId,
    climbRemainingSec: s.phase === 'climbing' ? round(Math.max(0, s.climbRemainingSec), 2) : 0,
    ...(sw.ashore ? { ashore: true } : {}),
    ...(sw.ashore && sw.walker ? { stamina: round(sw.walker.stamina / STAMINA.max, 3), ...(sw.walker.winded ? { winded: true } : {}) } : {}),
    ...(isDiving(sw) ? { diving: true, depth: round(sw.depth ?? 0, 1) } : {}),
    ...sharkField(sw),
  };
}

function sharkField(sw: Swimmer): { shark?: SwimmerPublic['shark'] } {
  const shark = sw.state.phase === 'boarding' ? null : sharkFor(sw.overboardSec, sw.sharkSeed);
  return shark ? { shark: { stage: shark.stage, sec: round(shark.sec, 2), seed: shark.seed } } : {};
}

/** Private swimmer view for YouState. A dead swimmer awaiting respawn is reported as phase 'swimming' with hp 0. */
export function swimmerView(world: World, sw: Swimmer): SwimmerView {
  return {
    ...swimmerPublic(sw, sw.name, world.gameplay?.look(sw.state.playerId)),
    carried: { ...sw.state.carried },
    actionKey: sw.state.actionKey,
    actionProgressSec: round(sw.state.actionProgressSec, 2),
    canClimb: canClimb(world, sw),
    overboardSec: round(sw.overboardSec, 2),
    breath: round(sw.breath ?? DIVE.maxBreath, 1),
    islandId: islandNear(sw.state.x, sw.state.z, 1.2)?.id ?? null,
  };
}

/** Complete one authoritative capture; neither cargo nor ships are duplicated. */
function captureShip(world: World, sw: Swimmer, target: ServerShip): void {
  const s = sw.state, home = world.ships.get(s.homeShipId);
  if (!world.gameplay || !home || home.sinking || target.sinking || !isEnemy(target, s)) return;
  const member = home.crew.find(c => c.playerId === s.playerId);
  if (!member) return;
  world.shipCaptured(target, s.playerId);
  // Remove old crew swimmers even when the simulation is used without game hooks.
  for (const former of target.crew) removeSwimmer(world, former.playerId, true);
  home.crew = home.crew.filter(c => c.playerId !== s.playerId);
  if (home.captainId === s.playerId) {
    const next = home.crew[0];
    home.captainId = next?.playerId ?? null;
    home.captainDisconnectedAt = null;
    if (next) { next.isCaptain = true; }
  }
  target.faction = s.faction; target.isNpc = false; target.npc = null;
  target.captainId = s.playerId; target.captainDisconnectedAt = null;
  target.crew = [{ ...member, isCaptain: true, station: 'helm' }];
  target.npcCrew = 0; target.npcAssignments = { cannons:0, repair:0, bail:0, fishing:0 };
  target.steer = 0; target.sail = 0; target.sabotage = [];
  target.lastAttackerId = null; target.lastAttackerPlayerId = null; target.lastAttackedAt = 0;
  deposit(target, s.carried);
  target.purse += sw.carriedGold; sw.carriedGold = 0;
  world.swimmers.delete(s.playerId);
  world.gameplay.transferCrew(s.playerId, target.id);
  world.emit({ e:'returned_aboard', playerId:s.playerId, shipId:target.id });
  // An unattended old hull is scuttled through the normal loot/sinking lifecycle.
  if (home.crew.length === 0) world.sinkShip(home, world.lastNow);
}
