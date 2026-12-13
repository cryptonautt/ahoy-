// Server-side ship model, construction, public/private views, and motion physics.
// ServerShip is plain JSON-serializable data (voyage persistence relies on it — TASKS seam 5).
import {
  SHIP_CLASSES, WORLD_SIZE, HUNGER, NPC_STATIONS, SPEED5_SAIL_LEVEL, SPEED5_TURN_FACTOR, emptyCargo, cargoUsed, effectiveMaxSpeed, effectiveModifiersFromSabotage,
  factionMods, headingRate, wrapAngle, defaultLook, npcLook, npcShipDesign, stationSpots, type CrewPublic,
  type Cargo, type CrewMember, type FactionId, type FireSide, type Hole, type NpcStation, type SabotageEffect, type SailLevel,
  type ShipClassId, type ShipPrivate, type ShipPublic, type Station, type DeckPos, type RepairKind,
} from '@ahoy/shared';
import { SERVER } from '../config.js';
import { clamp, round } from '../util.js';
import { GAMEPLAY } from './tuning.js';
import { rackActive, rackMax } from './rack.js';
import { alertState, type NpcMode, type NpcTemperament, type ThreatMemory } from './npc-awareness.js';

export interface NpcBrain {
  waypoint: { x: number; z: number };
  targetId: string | null;
  retargetTimer: number;
  /** True while steering out of a harbor-avoid band toward an escape waypoint. */
  escaping: boolean;
  // ── NPC behaviour (npc.ts / npc-awareness.ts). Optional so older literal brains still work; npc.ts fills them in.
  /** Personality rolled at spawn (courage, lookouts, how often it stops). */
  temperament?: NpcTemperament;
  /** What it is doing this tick. */
  mode?: NpcMode;
  /** Seconds until the next stop / seconds left in the current stop. */
  pauseIn?: number;
  pauseLeft?: number;
  /** Awareness per threat (ship id or `sw:<playerId>`). */
  threats?: Record<string, ThreatMemory>;
  /** Ship it is running from (mode 'flee'). */
  fleeFromId?: string | null;
  /** Swimmer key it is sailing away from, and for how much longer (s). */
  evadeFromId?: string | null;
  evadeLeft?: number;
  /** Seconds left on a raised alarm (faster sabotage clearing). */
  alarmLeft?: number;
}

export interface ServerShip {
  shipDesign?: import('@ahoy/shared').ShipDesignId;
  id: string;
  name: string;
  faction: FactionId | 'npc';
  shipClass: ShipClassId;
  isNpc: boolean;
  x: number; z: number; heading: number; speed: number;
  hull: number; maxHull: number;
  waterLevel: number;
  holes: Hole[];
  nextHoleId: number;
  /** v4: torn sails 0..1 (SAIL_DAMAGE). */
  sailDamage: number;
  breached: boolean;
  sail: SailLevel;
  steer: number;
  sinking: boolean;
  sinkTimer: number;
  ammo: number; maxAmmo: number;
  /** v4 Phase C (AMMO_RACK): ready rounds at the guns, carved out of the pool (ammo + rack ≤ maxAmmo); 0 when off. */
  rack: number;
  /** Fractional rounds of rack refill carried between ticks. */
  rackFill: number;
  food: number; hunger: number; eatTimer: number;
  cargo: Cargo;
  purse: number;
  /** Human crew. Captain (if any) is always index 0. Crew who are overboard (World.swimmers) stay listed here. */
  crew: CrewMember[];
  /** Total crew slots (humans + NPC sailors share them — lobby join checks crew.length + npcCrew). */
  crewCapacity: number;
  reload: Record<FireSide, number>;
  captainId: string | null;
  /** ms epoch when the captain disconnected (disconnect protection), else null. */
  captainDisconnectedAt: number | null;
  lastAttackerId: string | null;
  /** Player who fired the last ball that hit this ship (gunnery sink XP), if any. */
  lastAttackerPlayerId: string | null;
  lastAttackedAt: number;
  fishTimer: number;
  salvageAccum: number;
  /** Campaign story ship (server/src/campaign.ts): which stage run owns it. Never respawns when sunk. */
  story?: { playerId: string; stage: number };
  /** Moored (or easing into a berth) at an island pier (docking.ts). */
  dock?: { islandId: string; side: 1 | -1; phase: 'mooring' | 'moored'; t: number; from: { x: number; z: number; heading: number } } | null;
  harborHitTimer: number;
  outOfAmmoTimer: number;
  launchedAt: number;
  npc: NpcBrain | null;
  /** v2: hired NPC sailors (GDD §12) and how many work each station (the rest are idle). */
  npcCrew: number;
  npcAssignments: Record<NpcStation, number>;
  /** v2: active sabotage on this ship (rules/boarding.ts). */
  sabotage: SabotageEffect[];
  /** Spec §4: hired NPC gunners fire automatically (crew-gunnery.ts). Default on; any crew aboard toggles it. */
  autoFire: boolean;
  /** Spec §2: repair kits stored aboard (bought from merchants). Materials for repairs are cargo.materials. */
  repairKits: number;
  /** Spec §2: hull repair being channelled (world/hull-repair.ts), else null. Costs were paid at start. */
  repairing: HullRepairState | null;
  /** Perfect-centre SABOTAGE (world/seize.ts): id (= target ship id) of the seize sequence this ship is part of — the
   *  target being taken, or the boarder's ship berthed beside it. Both are pinned, frozen and take no hits meanwhile.
   *  In-memory only: cleared on restore. */
  seizeLock?: string | null;
}

/** Spec §2: an in-progress hull repair. Plain JSON (persisted with the ship). */
export interface HullRepairState {
  kind: RepairKind;
  /** Base channel seconds still to do (REPAIR[kind].seconds at start); crew speedup burns it faster. */
  left: number;
  /** Speedup (0..REPAIR.maxSpeedup) as of the last tick, for the wall-clock endsIn. */
  speedup: number;
  /** Hull this repair adds on completion (capped at max hull then). */
  hull: number;
  /** Who started it (announcements). */
  by: string | null;
}

export function emptyNpcAssignments(): Record<NpcStation, number> {
  return { cannons: 0, repair: 0, bail: 0, fishing: 0 };
}

/** Default launch spread: cycle repair → bail → cannons so a solo captain of a big ship keeps her afloat.
 *  v4: never exceeds a station's spots (STATION_SPOTS; the captain starts at the helm) — the rest stay idle. */
export function defaultNpcAssignments(n: number, shipClass?: ShipClassId): Record<NpcStation, number> {
  const a = emptyNpcAssignments();
  const order = GAMEPLAY.npcDefaultOrder;
  const room = (st: NpcStation) => (shipClass ? stationSpots(shipClass, st) : Infinity) - a[st];
  for (let i = 0, k = 0; i < n; i++) {
    let placed = false;
    for (let tries = 0; tries < order.length && !placed; tries++, k++) {
      const st = order[k % order.length];
      if (room(st) > 0) { a[st]++; placed = true; }
    }
    if (!placed) break; // every default station is full: the remaining sailors are idle
  }
  return a;
}

export function npcAssigned(ship: ServerShip): number {
  let n = 0;
  for (const s of NPC_STATIONS) n += ship.npcAssignments[s];
  return n;
}

export function createShip(opts: {
  id: string; name: string; faction: FactionId | 'npc'; shipClass: ShipClassId; x: number; z: number; heading: number;
  ammo: number; maxAmmo: number; now: number; npc?: NpcBrain | null;
  /** v2: NPC sailors hired at launch (clamped to 0..crewCapacity-1). Defaults to 0. */
  shipDesign?: import('@ahoy/shared').ShipDesignId;
  npcCrew?: number;
}): ServerShip {
  const cls = SHIP_CLASSES[opts.shipClass];
  const maxHull = Math.round(cls.maxHull * factionMods(opts.faction).hull);
  const npcCrew = opts.faction === 'npc' ? 0 : clamp(Math.floor(opts.npcCrew ?? 0) || 0, 0, cls.crewCapacity - 1);
  // v4 (AMMO_RACK, off by default): the rack starts full, carved out of the launch magazine.
  const rack = rackActive({ isNpc: opts.faction === 'npc' }) ? Math.max(0, Math.min(rackMax(opts.shipClass), opts.ammo)) : 0;
  return {
    // NPC captains sail the downloaded hulls (shared ship-designs.ts); a player without a pick gets the classic.
    shipDesign: opts.shipDesign ?? (opts.faction === 'npc' ? npcShipDesign(opts.id) : 'classic'),
    id: opts.id, name: opts.name, faction: opts.faction, shipClass: opts.shipClass, isNpc: opts.faction === 'npc',
    x: opts.x, z: opts.z, heading: wrapAngle(opts.heading), speed: 0,
    hull: maxHull, maxHull, waterLevel: 0, holes: [], nextHoleId: 1, sailDamage: 0, breached: false,
    sail: 0, steer: 0, sinking: false, sinkTimer: 0,
    ammo: opts.ammo - rack, maxAmmo: opts.maxAmmo, rack, rackFill: 0,
    food: HUNGER.startingFood, hunger: 0, eatTimer: 0,
    cargo: emptyCargo(), purse: 0,
    crew: [], crewCapacity: cls.crewCapacity,
    reload: { port: 0, starboard: 0, bow: 0 },
    captainId: null, captainDisconnectedAt: null,
    lastAttackerId: null, lastAttackerPlayerId: null, lastAttackedAt: 0,
    fishTimer: 0, salvageAccum: 0, harborHitTimer: 0, outOfAmmoTimer: 0,
    launchedAt: opts.now,
    npc: opts.npc ?? null,
    npcCrew,
    npcAssignments: defaultNpcAssignments(npcCrew, opts.shipClass),
    sabotage: [],
    repairKits: 0,
    repairing: null,
    autoFire: true,
  };
}

/** Fill v2 fields missing from a ship restored from older saved data (persistence). Returns the same object. */
export function normalizeShip(ship: ServerShip): ServerShip {
  const s = ship as ServerShip & Partial<Pick<ServerShip, 'npcCrew' | 'npcAssignments' | 'sabotage' | 'lastAttackerPlayerId'>>;
  if (!Number.isFinite(s.npcCrew)) s.npcCrew = 0;
  if (!s.npcAssignments || typeof s.npcAssignments !== 'object') s.npcAssignments = defaultNpcAssignments(s.npcCrew ?? 0, s.shipClass);
  for (const st of NPC_STATIONS) if (!Number.isFinite(s.npcAssignments[st])) s.npcAssignments[st] = 0;
  if (!Array.isArray(s.sabotage)) s.sabotage = [];
  if (s.lastAttackerPlayerId === undefined) s.lastAttackerPlayerId = null;
  // v4: holes gained side/along/height; ships gained sailDamage.
  if (!Number.isFinite(s.sailDamage)) s.sailDamage = 0;
  // v4 Phase C: a missing rack is 0 (never minted; the trickle refills it).
  if (!Number.isFinite(s.rack) || s.rack < 0) s.rack = 0;
  if (!Number.isFinite(s.rackFill)) s.rackFill = 0;
  // Spec §4: ships saved before the auto-fire toggle keep today's behaviour (on).
  if (typeof s.autoFire !== 'boolean') s.autoFire = true;
  // A seize sequence never survives a restart (its target was an NPC, regenerated): unpin the ship.
  s.seizeLock = null;
  s.holes = (Array.isArray(s.holes) ? s.holes : []).map(h => ({ ...h, side: h.side === 'starboard' ? 'starboard' : 'port', along: Number.isFinite(h.along) ? h.along : 0, height: Number.isFinite(h.height) ? h.height : 0.3 }));
  // Spec §2: stored repair kits and an in-progress hull repair (older saves have neither).
  s.repairKits = Number.isFinite(s.repairKits) && s.repairKits > 0 ? Math.floor(s.repairKits) : 0;
  const r = s.repairing as Partial<HullRepairState> | null | undefined;
  s.repairing = r && typeof r === 'object' && (r.kind === 'patch' || r.kind === 'overhaul')
    && Number.isFinite(r.left) && Number.isFinite(r.hull) && (r.hull as number) >= 0
    ? { kind: r.kind, left: Math.max(0, r.left as number), speedup: Number.isFinite(r.speedup) ? clamp(r.speedup as number, 0, 1) : 0, hull: r.hull as number, by: typeof r.by === 'string' ? r.by : null }
    : null;
  return ship;
}

/** Human crew at a station. `overboard` excludes players holding no spot: in the water / boarding, or (v4 Phase C)
 *  walking the deck — pass World.offPost. */
export function crewAt(ship: ServerShip, station: Station, overboard?: { has(playerId: string): boolean }): number {
  let n = 0;
  for (const c of ship.crew) if (c.station === station && !overboard?.has(c.playerId)) n++;
  return n;
}

// ───────── v4: station spots (spec §5.1, STATION_SPOTS) ─────────
// One body per spot. Humans aboard (not overboard) hold spots first; NPC sailors fill what is left (the rest idle).
// Overboard humans hold no spot — when they come back to a full station the World moves them (World.enforceStationSpots).

/** Stations a human is placed at by default (join, displaced from a full station), in preference order. Never the helm. */
export const DEFAULT_HUMAN_STATIONS: readonly Station[] = ['cannons', 'repair', 'bail', 'fishing'];

/** Free spots for humans at a station: spots − humans holding a spot there (excluding `exceptId`). NPCs do not block
 *  humans. `overboard` = players holding no spot (World.offPost: overboard or walking; quick-travellers DO hold one). */
export function humanRoom(ship: ServerShip, station: Station, overboard: { has(playerId: string): boolean }, exceptId?: string): number {
  let n = 0;
  for (const c of ship.crew) if (c.station === station && c.playerId !== exceptId && !overboard.has(c.playerId)) n++;
  return stationSpots(ship.shipClass, station) - n;
}

/** First default station with a free human spot (ignoring `exceptId` itself). Falls back to 'cannons' if every
 *  station is full — unreachable with the current tables (non-helm spots ≥ crewCapacity for every class). */
export function freeStation(ship: ServerShip, overboard: { has(playerId: string): boolean }, exceptId?: string): Station {
  for (const st of DEFAULT_HUMAN_STATIONS) if (humanRoom(ship, st, overboard, exceptId) > 0) return st;
  return 'cannons';
}

/** Cap every NPC assignment at spots − humans on deck there; the excess sailors become idle. Returns true if changed. */
export function capNpcAssignments(ship: ServerShip, overboard: { has(playerId: string): boolean }): boolean {
  let changed = false;
  for (const st of NPC_STATIONS) {
    const max = Math.max(0, humanRoom(ship, st, overboard));
    if (ship.npcAssignments[st] > max) { ship.npcAssignments[st] = max; changed = true; }
  }
  return changed;
}

export function shipMaxSpeed(ship: ServerShip): number {
  const base = effectiveMaxSpeed({
    shipClass: ship.shipClass, faction: ship.faction, sail: ship.sail, waterLevel: ship.waterLevel,
    hullFrac: ship.maxHull > 0 ? ship.hull / ship.maxHull : 0, hunger: ship.isNpc ? 0 : ship.hunger,
    sailDamage: ship.sailDamage,
  });
  return base * effectiveModifiersFromSabotage(ship.sabotage, ship.id).speed;
}

export function collisionRadius(ship: ServerShip): number {
  const c = SHIP_CLASSES[ship.shipClass];
  return ((c.length + c.beam) / 4) * SERVER.collisionRadiusMult;
}

/** Integrate speed, heading and position for dt seconds. `helmBonus` = sailing skillBonus of the human at the helm
 *  (scales acceleration and turn rate, not top speed). Sabotage speed/turn impairment is applied here.
 *  `speedMult` scales top speed for this step (hostile swimmers alongside slow the ship, see swimmerDrag). */
export function stepMotion(ship: ServerShip, dt: number, helmBonus = 1, speedMult = 1): void {
  const cls = SHIP_CLASSES[ship.shipClass];
  const mods = factionMods(ship.faction);
  const sab = effectiveModifiersFromSabotage(ship.sabotage, ship.id);
  const target = ship.sinking ? 0 : shipMaxSpeed(ship) * speedMult;
  const accel = cls.acceleration * helmBonus;
  if (ship.speed < target) ship.speed = Math.min(target, ship.speed + accel * dt);
  else ship.speed = Math.max(target, ship.speed - cls.acceleration * SERVER.decelFactor * dt);
  if (!ship.sinking) ship.heading = wrapAngle(ship.heading + headingRate(ship.steer, cls.turnRate * mods.turn * sab.turn * helmBonus * (ship.sail >= SPEED5_SAIL_LEVEL ? SPEED5_TURN_FACTOR : ship.sail === SPEED5_SAIL_LEVEL - 1 ? 0.9 : 1)) * dt);
  ship.x += Math.sin(ship.heading) * ship.speed * dt;
  ship.z += Math.cos(ship.heading) * ship.speed * dt;
  const half = WORLD_SIZE / 2 - SERVER.worldEdgeMargin;
  ship.x = clamp(ship.x, -half, half);
  ship.z = clamp(ship.z, -half, half);
}

/** v4 Phase C: per-human deck fields for toPublic (see world/deck.ts publicDeck). */
export type PublicDeckFields = { spot?: number; pos?: DeckPos; idle?: true };

export function toPublic(ship: ServerShip, context?: { look(id: string): number; overboard(id: string): boolean; deck?(id: string): PublicDeckFields }): ShipPublic {
  const crew: CrewPublic[] = ship.isNpc ? [] : ship.crew
    .filter(c => !context?.overboard(c.playerId))
    .map(c => {
      const pub: CrewPublic = { id: c.playerId, name: c.name, station: c.station, isCaptain: c.isCaptain, isNpc: false, look: context?.look(c.playerId) ?? defaultLook(c.playerId) };
      const d = context?.deck?.(c.playerId);
      if (d?.idle) pub.station = 'idle';
      if (d?.spot !== undefined) pub.spot = d.spot;
      if (d?.pos) pub.pos = d.pos;
      return pub;
    });
  if (!ship.isNpc) {
    // Stable station order and serial IDs; never transmit derived NPC names.
    const stations: CrewPublic['station'][] = [];
    for (const station of NPC_STATIONS) {
      const count = Math.min(ship.npcCrew - stations.length, Math.max(0, Math.floor(ship.npcAssignments[station] || 0)));
      for (let n = 0; n < count; n++) stations.push(station);
    }
    for (let i = 0; i < ship.npcCrew; i++) {
      const id = `${ship.id}:npc:${i}`;
      crew.push({ id, station: stations[i] ?? 'idle', isCaptain: false, isNpc: true, look: npcLook(id, 'npc_sailor') });
    }
  }
  return {
    crew,
    shipDesign: ship.shipDesign ?? 'classic',
    id: ship.id, name: ship.name, faction: ship.faction, shipClass: ship.shipClass,
    x: round(ship.x), z: round(ship.z), heading: round(ship.heading, 4), speed: round(ship.speed),
    hullHealth: round(ship.hull, 1), maxHullHealth: ship.maxHull,
    waterLevel: round(ship.waterLevel, 3), sail: ship.sail, sinking: ship.sinking,
    crewCount: ship.crew.length, isNpc: ship.isNpc,
    ...(ship.isNpc ? {} : { autoFire: ship.autoFire !== false }),
    ...(ship.dock ? { docked: { islandId: ship.dock.islandId, side: ship.dock.side, moored: ship.dock.phase === 'moored' } } : {}),
    ...(ship.isNpc && ship.npc ? { alert: alertState(ship.npc) } : {}),
    holes: ship.holes.map(holePublic), sailDamage: round(ship.sailDamage, 3),
    sabotage: ship.sabotage
      .filter(e => e.remainingSec > 0 && e.clearRemainingSec > 0)
      .map(e => (e.side ? { id: e.id, kind: e.kind, side: e.side, remainingSec: round(e.remainingSec, 1) } : { id: e.id, kind: e.kind, remainingSec: round(e.remainingSec, 1) })),
  };
}

/** Unrounded public view for rules functions (withinBoardingReach etc.). */
export function rawPublic(ship: ServerShip): ShipPublic {
  return {
    id: ship.id, name: ship.name, faction: ship.faction, shipClass: ship.shipClass,
    x: ship.x, z: ship.z, heading: ship.heading, speed: ship.speed,
    hullHealth: ship.hull, maxHullHealth: ship.maxHull, waterLevel: ship.waterLevel, sail: ship.sail, sinking: ship.sinking,
    crewCount: ship.crew.length, isNpc: ship.isNpc, sabotage: [], crew: [], holes: [], sailDamage: 0,
  };
}

/** v4: wire form of a hole (rounded). Used by both toPublic and toPrivate. */
export function holePublic(h: Hole): Hole {
  return { id: h.id, severity: round(h.severity, 3), side: h.side, along: round(h.along, 3), height: round(h.height, 2) };
}

export function toPrivate(ship: ServerShip, context?: { deck?(id: string): { atPost?: false; spot?: number } }): ShipPrivate {
  const cls = SHIP_CLASSES[ship.shipClass];
  const out: ShipPrivate = {
    id: ship.id,
    ammo: ship.ammo, maxAmmo: ship.maxAmmo,
    food: ship.food, hunger: round(ship.hunger, 1),
    holes: ship.holes.map(holePublic),
    cargo: { ...ship.cargo }, cargoUsed: cargoUsed(ship.cargo), cargoCapacity: cls.cargoCapacity,
    purse: Math.floor(ship.purse),
    crew: ship.crew.map(c => ({ ...c, ...context?.deck?.(c.playerId) })),
    crewCapacity: ship.crewCapacity,
    reload: { port: round(ship.reload.port, 2), starboard: round(ship.reload.starboard, 2), bow: round(ship.reload.bow, 2) },
    npcCrew: ship.npcCrew,
    npcAssignments: { ...ship.npcAssignments },
  };
  if (rackActive(ship)) { out.rack = ship.rack; out.rackMax = rackMax(ship.shipClass); }
  // Spec §2: always present for a crewed ship (0 / null when there is nothing to show).
  out.repairKits = ship.repairKits ?? 0;
  const r = ship.repairing;
  out.repairing = r ? { kind: r.kind, endsIn: round(Math.max(0, r.left * (1 - r.speedup)), 2), hull: Math.round(r.hull) } : null;
  return out;
}
