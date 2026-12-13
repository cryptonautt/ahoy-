// Authoritative world simulation: ships, projectiles, merchants, chests, wrecks, extraction zones, NPCs,
// swimmers/boarders (v2), sabotage (v2), NPC crew work (v2), and XP/reputation accrual (v2).
// Knows nothing about sockets or profiles — the Game reacts to sinkings through `hooks`, and progression flows
// through an attachable GameplayBridge (world/progress.ts, installed by voyage.ts bindGameplay).
import {
  BOARDING, CANNON, ENEMY_HARBOR_DPS, EXTRACTION, FACTION_IDS, FISHING, FLOOD, HARBOR_POSITIONS, HARBOR_RADIUS, MERCHANT,
  NPC_AI, NPC_CREW, NPC_SHIPS, PROGRESSION, SAIL_DAMAGE, SHIP_CLASSES, SINK, STATIONS, WRECKS,
  addCargo, cargoUsed, dist2, effectiveModifiersFromSabotage, factionMods, hungerPenalty, sinkSplit, skillBonus,
  stepFlooding, stepHunger, stepSabotage, defaultLook, holeFromImpact, hullFreeboard, stationSpots,
  type ChestPublic, type ExtractionPublic, type FireSide, type GameEvent, type InspectResult, type MerchantPublic,
  type ProjectilePublic, type ShipPublic, type SinkSplit, type CargoKind, type SkillId, type SwimmerPublic,
  type WreckPublic, type YouState, type ShipClassId, WORLD_SIZE, type PrizeShip, pushOffIslands, DOCK, ISLANDS, berthFor, marketId, nearestPier, pierOf, villageOf, wrapAngle, type DockInfo, type DockSide, atmosphereAt, mooringWeatherBlock,
} from '@ahoy/shared';
import { SERVER } from '../config.js';
import { minDistToHarbor, pick, rand, randId, randomOpenWater, round, type Rng } from '../util.js';
import { fireBattery, projectilePublic, stepProjectile, type FireResult, type Projectile } from './combat.js';
import {
  chestPublic, createChest, createMerchant, createWreck, createZone, fullStock, merchantPublic, placeMerchant, placeWreck,
  placeZone, wreckPublic, zonePublic,
  type Chest, type ExtractionZone, type Merchant, type Wreck,
} from './entities.js';
import { newNpcBrain, npcNoticeShip, stepNpc, type NpcContext, type NpcSwimmerView } from './npc.js';
import { npcClassWeights, pickWeighted } from './npc-awareness.js';
import { crewShots } from './crew-gunnery.js';
import { ProgressLedger, type GameplayBridge } from './progress.js';
import {
  capNpcAssignments, collisionRadius, createShip, crewAt, freeStation, stepMotion, toPrivate, toPublic, type ServerShip,
} from './ship.js';
import {
  inWater, isDiving, removeSwimmer, repelBoarder, stepSwimmers, swimSpeedOf, swimmerDrag, swimmerPublic, swimmerTargets, swimmerView, type Swimmer,
} from './swimmers.js';
import { heistView, stepHeists } from './heist.js';
import { isSeizing, seizePublic, stepSeizes } from './seize.js';
import { isWorking, loaderOf, privateDeck, prunePresences, publicDeck, reconcileDeck, youDeck, type DeckPresence } from './deck.js';
import { stepRack } from './rack.js';
import { stepHullRepair, type RepairDone } from './hull-repair.js';
import { GAMEPLAY } from './tuning.js';

export interface WorldHooks {
  onShipCaptured?(ship: ServerShip, byPlayerId: string): void;
  /** A ship just sank (flooded, or scuttled by its captain). Called before its crew list is cleared. */
  onShipSunk(ship: ServerShip, by: ServerShip | null, split: SinkSplit): void;
  /** A ship's purse changed due to world events (chest pickup, bounty). Optional. */
  onShipRemoved?(ship: ServerShip): void;
  /** v2: progression port (profiles). May also be attached later with `world.attachGameplay`. */
  gameplay?: GameplayBridge;
  /** Spec §2: a hull repair finished on this ship (announce it to the crew). Optional. */
  onHullRepaired?(ship: ServerShip, done: RepairDone): void;
  /** Perfect-centre SABOTAGE: a seize sequence ended with the ship taken — register the prize for the player. */
  onPrizeTaken?(playerId: string, prize: PrizeShip): void;
}

/** Campaign seam (server/src/campaign.ts): the director watches every event and salvage tick. Optional. */
export interface StoryTap {
  onEvent(e: GameEvent): void;
  /** `units` of wreck loot just came aboard `ship`. */
  onSalvage(ship: ServerShip, units: number): void;
}

export interface WorldPublicView {
  ships: ShipPublic[]; projectiles: ProjectilePublic[]; merchants: MerchantPublic[]; chests: ChestPublic[];
  wrecks: WreckPublic[]; extractions: ExtractionPublic[]; swimmers: SwimmerPublic[];
}

/** Running aground: how hard an island scrapes a hull. */
const ISLAND_SCRAPE = { minSpeed: 4, damagePerMps: 3, speedKeep: 0.25 } as const;
const NPC_NAMES = ['Black Gull', 'Rusty Eel', 'Quiet Moray', 'Salt Wraith', 'Grey Widow', 'Lucky Bilge', 'Night Heron', 'Crooked Mast'];

/** Per-tick work force of a ship (humans weighted by skill bonus, NPCs by NPC_CREW.efficiency). */
interface Workforce {
  repair: number; bail: number; fishing: number;
  /** Human contributions (playerId, weight) for XP attribution. */
  repairShares: [string, number][]; bailShares: [string, number][]; fishShares: [string, number][];
  helm: string | null;
}

export class World {
  ships = new Map<string, ServerShip>();
  projectiles: Projectile[] = [];
  merchants: Merchant[] = [];
  chests: Chest[] = [];
  wrecks: Wreck[] = [];
  /** Village markets at the island piers (docking.ts): static merchants a moored ship can trade with. */
  dockMarkets = new Map<string, Merchant>();
  private dockRestockIn = DOCK.marketRestockSec;
  zones: ExtractionZone[] = [];
  /** v2: players overboard (swimming / climbing / boarding / dead awaiting respawn), keyed by playerId. Plain data. */
  swimmers = new Map<string, Swimmer>();
  /** v4 Phase C: where each human aboard stands and which spot they hold (world/deck.ts). In memory only. */
  deck = new Map<string, DeckPresence>();
  /** v4 Phase C: players holding NO station spot — overboard, or walking the deck / loading at the crate. Pass this
   *  (not `swimmers`) to the spot counters humanRoom / freeStation / capNpcAssignments / crewAt. Quick-travellers
   *  still hold their reserved spot. */
  readonly offPost = { has: (playerId: string): boolean => this.swimmers.has(playerId) || this.deck.get(playerId)?.atPost === false || isSeizing(this, playerId) };
  /** v2: latest inspection per player (YouState.inspected). */
  inspections = new Map<string, InspectResult>();
  /** v2: buffered XP / reputation (flushed through `gameplay`). */
  ledger = new ProgressLedger();
  gameplay: GameplayBridge | null;
  /** Campaign director tap (null = no campaign). */
  story: StoryTap | null = null;
  /** Island-upgrade hooks (set by IslandMod): relic breath multiplier and the dive-quest pickup. */
  diveHooks: { breathMult(pid: string): number; onDiver(pid: string, x: number, z: number, depth: number): void; /** In-world reason a player may NOT dive here (gear gates), else null. */ gate?(pid: string, x: number, z: number): string | null } | null = null;
  /** Extra solid ground for walkers (set by IslandMod): returns the pushed-out position when (x,z) is inside a gear barrier, else null. */
  walkBlock: ((x: number, z: number) => { x: number; z: number } | null) | null = null;
  /** Home-port respawn (set by IslandMod): where a player who died ASHORE at (x,z) wakes instead of going back aboard, or null. */
  respawnHook: ((pid: string, x: number, z: number) => { x: number; z: number } | null) | null = null;
  /** Events accumulated since the last snapshot broadcast. */
  events: GameEvent[] = [];
  tick = 0;
  /** `now` (ms epoch) of the last step. */
  lastNow: number;
  private nextProjectileId = 1;
  private npcRespawnTimers: number[] = [];
  private crewIndex = new Map<string, string>();
  private crewIndexTick = -1;
  /** v4: humans on deck (aboard, not overboard) at the previous / current station-spot check — arrivals are displaced first. */
  private onDeckPrev = new Set<string>();
  private onDeckNow = new Set<string>();

  constructor(public rng: Rng, private hooks: WorldHooks, now: number) {
    this.lastNow = now;
    this.gameplay = hooks.gameplay ?? null;
    for (let i = 0; i < MERCHANT.count; i++) this.merchants.push(createMerchant(`m${i + 1}`, rng, this.avoidList(), (i + 1) / MERCHANT.count));
    for (let i = 0; i < EXTRACTION.temporaryCount; i++) this.zones.push(createZone(`x${i + 1}`, rng, this.avoidList(), (i + 1) / EXTRACTION.temporaryCount));
    for (let i = 0; i < WRECKS.count; i++) this.wrecks.push(createWreck(`w${i + 1}`, rng, this.avoidList()));
    for (let i = 0; i < NPC_SHIPS.count; i++) this.spawnNpc(now);
    for (const isl of ISLANDS) {
      const pier = pierOf(isl);
      if (pier) this.dockMarkets.set(marketId(isl.id), { id: marketId(isl.id), x: pier.x, z: pier.z, heading: pier.yaw, relocatesIn: 999999, stock: fullStock() });
    }
  }

  /** Install the progression bridge (idempotent: keeps the first one unless `force`). */
  attachGameplay(bridge: GameplayBridge, force = false): void {
    if (!this.gameplay || force) this.gameplay = bridge;
  }

  private avoidList(): { x: number; z: number; r: number }[] {
    return [
      ...this.merchants.map(m => ({ x: m.x, z: m.z, r: 120 })),
      ...this.zones.map(zn => ({ x: zn.x, z: zn.z, r: 150 })),
      ...this.wrecks.map(w => ({ x: w.x, z: w.z, r: 80 })),
    ];
  }

  /**
   * Spawn (or respawn) an NPC smuggler. Spec C: the class is weighted by the player ships at sea — bigger player ships
   * meet bigger smugglers more often, while small prey stays common and at most NPC_AI.maxLargeFrac of the NPC fleet is
   * large. Some spawns are placed near (and scaled for) one random player ship; the rest anywhere, scaled for everyone.
   * `shipClass` forces the class (tests / admin).
   */
  spawnNpc(now: number, shipClass?: ShipClassId): ServerShip {
    const players: ServerShip[] = [];
    const liveNpc: ShipClassId[] = [];
    for (const s of this.ships.values()) {
      if (s.sinking) continue;
      if (s.isNpc) liveNpc.push(s.shipClass); else players.push(s);
    }
    const anchor = players.length > 0 && this.rng() < NPC_AI.spawnNearChance ? pick(this.rng, players) : null;
    const p = (anchor && this.spotNear(anchor)) || randomOpenWater(this.rng, MERCHANT.minDistFromHarbor, 150);
    const cls = shipClass ?? pickWeighted(this.rng, npcClassWeights(anchor ? [anchor.shipClass] : players.map(s => s.shipClass), liveNpc, NPC_SHIPS.count));
    const ship = createShip({
      id: randId('npc_', 4), name: `Smuggler ${pick(this.rng, NPC_NAMES)}`, faction: 'npc', shipClass: cls,
      x: p.x, z: p.z, heading: rand(this.rng, -Math.PI, Math.PI),
      ammo: SHIP_CLASSES[cls].maxAmmo, maxAmmo: SHIP_CLASSES[cls].maxAmmo, now,
      npc: newNpcBrain(this.rng),
    });
    ship.sail = SERVER.npcWanderSail;
    // Bigger smugglers carry richer holds (NPC_AI.classes; the skiff keeps the old NPC_SHIPS.startingCargoUnits).
    const cargo = NPC_AI.classes[cls].cargo;
    for (const k of Object.keys(cargo) as CargoKind[]) addCargo(ship.cargo, k, cargo[k] ?? 0, SHIP_CLASSES[cls].cargoCapacity);
    this.ships.set(ship.id, ship);
    return ship;
  }

  /**
   * Campaign: spawn a named, relentless NPC ship at (x, z) that hunts `targetId` (never flees, never respawns).
   * `story` marks it for the director; its cargo is a normal smuggler's so sinking it pays out like any other.
   */
  spawnStoryShip(opts: { name: string; shipClass: ShipClassId; x: number; z: number; playerId: string; stage: number; targetId: string; now: number }): ServerShip {
    const cls = opts.shipClass;
    const half = WORLD_SIZE / 2 - 80;
    const x = Math.max(-half, Math.min(half, opts.x)), z = Math.max(-half, Math.min(half, opts.z));
    const brain = newNpcBrain(this.rng);
    brain.temperament = { ...brain.temperament!, courage: 99, fleeHullFrac: 0, pauses: false, pauseGapSec: Infinity, vigilance: 3 };
    brain.pauseIn = Infinity;
    const ship = createShip({
      id: randId('npc_', 4), name: opts.name, faction: 'npc', shipClass: cls, x, z,
      heading: Math.atan2(-x, -z), ammo: SHIP_CLASSES[cls].maxAmmo, maxAmmo: SHIP_CLASSES[cls].maxAmmo, now: opts.now, npc: brain,
    });
    ship.story = { playerId: opts.playerId, stage: opts.stage };
    ship.sail = SERVER.npcAttackSail;
    const cargo = NPC_AI.classes[cls].cargo;
    for (const k of Object.keys(cargo) as CargoKind[]) addCargo(ship.cargo, k, cargo[k] ?? 0, SHIP_CLASSES[cls].cargoCapacity);
    npcNoticeShip(ship, opts.targetId);
    this.ships.set(ship.id, ship);
    return ship;
  }

  // ───────── Docking (docking.ts) ─────────

  /** The side of an island's pier a ship can use right now: the nearer free berth, or null if both are taken. */
  freeBerthSide(ship: ServerShip, islandId: string): DockSide | null {
    const isl = ISLANDS.find(i => i.id === islandId);
    if (!isl) return null;
    const taken = new Set<number>();
    for (const o of this.ships.values()) if (o !== ship && !o.sinking && o.dock?.islandId === islandId) taken.add(o.dock.side);
    let best: DockSide | null = null, bd = Infinity;
    for (const side of [-1, 1] as DockSide[]) {
      if (taken.has(side)) continue;
      const b = berthFor(isl, ship.shipClass, side);
      if (!b) continue;
      const d = Math.hypot(ship.x - b.x, ship.z - b.z);
      if (d < bd) { bd = d; best = side; }
    }
    return best;
  }

  /** Why this ship cannot moor right now (null = it can), and the pier it would use. */
  dockCheck(ship: ServerShip): { islandId: string | null; side: DockSide | null; reason: string | null; dist: number } {
    const near = nearestPier(ship.x, ship.z, DOCK.promptRange);
    if (!near) return { islandId: null, side: null, reason: 'No pier nearby', dist: Infinity };
    const side = this.freeBerthSide(ship, near.def.id);
    const berth = side ? berthFor(near.def, ship.shipClass, side) : null;
    const dist = berth ? Math.hypot(ship.x - berth.x, ship.z - berth.z) : near.dist;
    if (ship.dock) return { islandId: near.def.id, side, reason: 'Already moored', dist };
    if (!side || !berth) return { islandId: near.def.id, side: null, reason: 'The pier is full', dist };
    const weather = mooringWeatherBlock(atmosphereAt(this.lastNow));
    if (weather) return { islandId: near.def.id, side, reason: weather, dist };
    if (dist > DOCK.range) return { islandId: near.def.id, side, reason: `Sail closer to the pier (${Math.round(dist)} m, need ${DOCK.range})`, dist };
    if (Math.abs(ship.speed) > DOCK.maxSpeed) return { islandId: near.def.id, side, reason: `Slow down to ${DOCK.maxSpeed} m/s or less to moor`, dist };
    return { islandId: near.def.id, side, reason: null, dist };
  }

  /** Start easing the ship into its berth. Returns an error message or null. */
  moor(ship: ServerShip): string | null {
    if (ship.sinking) return 'Your ship is sinking';
    if (ship.dock) return 'You are already moored';
    const c = this.dockCheck(ship);
    if (c.reason || !c.islandId || !c.side) return c.reason ?? 'Cannot moor here';
    ship.dock = { islandId: c.islandId, side: c.side, phase: 'mooring', t: 0, from: { x: ship.x, z: ship.z, heading: ship.heading } };
    ship.sail = 0; ship.steer = 0;
    return null;
  }

  /** Cast off: the ship drifts out, bow seaward. */
  castOff(ship: ServerShip): string | null {
    if (!ship.dock) return 'You are not moored';
    ship.dock = null;
    ship.speed = 1.5; ship.sail = 1; ship.steer = 0;
    return null;
  }

  private stepDock(s: ServerShip, dt: number): void {
    const d = s.dock!;
    const isl = ISLANDS.find(i => i.id === d.islandId);
    const berth = isl ? berthFor(isl, s.shipClass, d.side) : null;
    s.sail = 0; s.steer = 0; s.speed = 0;
    if (!berth) { s.dock = null; return; }
    if (d.phase === 'mooring') {
      d.t = Math.min(1, d.t + dt / DOCK.tieUpSec);
      const e = d.t * d.t * (3 - 2 * d.t);
      s.x = d.from.x + (berth.x - d.from.x) * e; s.z = d.from.z + (berth.z - d.from.z) * e;
      s.heading = wrapAngle(d.from.heading + wrapAngle(berth.heading - d.from.heading) * e);
      if (d.t >= 1) d.phase = 'moored';
    } else { s.x = berth.x; s.z = berth.z; s.heading = berth.heading; }
  }

  /** The village market a moored ship can trade with (null unless it is moored). */
  marketOf(ship: ServerShip): Merchant | null {
    return ship.dock && ship.dock.phase === 'moored' ? this.dockMarkets.get(marketId(ship.dock.islandId)) ?? null : null;
  }

  /** Dock info for a ship's captain/crew HUD. */
  dockInfoFor(ship: ServerShip): DockInfo | null {
    if (ship.dock) {
      return { islandId: ship.dock.islandId, village: villageOf(ship.dock.islandId)?.name ?? ship.dock.islandId, dist: 0, state: ship.dock.phase === 'moored' ? 'docked' : 'mooring' };
    }
    const c = this.dockCheck(ship);
    if (!c.islandId) return null;
    return { islandId: c.islandId, village: villageOf(c.islandId)?.name ?? c.islandId, dist: Math.round(c.dist), state: c.reason ? 'far' : 'near', ...(c.reason ? { reason: c.reason } : {}) };
  }

  /** Ships cannot sail onto an island: push the hull back to the shoreline, kill most of its way and scrape the keel. */
  private collideWithIslands(s: ServerShip): void {
    if (s.sinking) return;
    const half = SHIP_CLASSES[s.shipClass].length / 2;
    const p = pushOffIslands(s.x, s.z, half);
    if (p.overlap <= 0) return;
    s.x = p.x; s.z = p.z;
    const impact = Math.abs(s.speed);
    if (impact > ISLAND_SCRAPE.minSpeed) {
      s.hull = Math.max(0, s.hull - (impact - ISLAND_SCRAPE.minSpeed) * ISLAND_SCRAPE.damagePerMps);
      this.emit({ e: 'hit', shipId: s.id, x: round(s.x), z: round(s.z), damage: (impact - ISLAND_SCRAPE.minSpeed) * ISLAND_SCRAPE.damagePerMps });
    }
    s.speed *= ISLAND_SCRAPE.speedKeep;
  }

  /** Open water NPC_AI.spawnNearMin..spawnNearMax from a player ship (inside the world, clear of harbors), or null. */
  private spotNear(anchor: ServerShip): { x: number; z: number } | null {
    const half = WORLD_SIZE / 2 - 150;
    for (let i = 0; i < 20; i++) {
      const a = rand(this.rng, -Math.PI, Math.PI), r = rand(this.rng, NPC_AI.spawnNearMin, NPC_AI.spawnNearMax);
      const x = anchor.x + Math.sin(a) * r, z = anchor.z + Math.cos(a) * r;
      if (Math.abs(x) > half || Math.abs(z) > half) continue;
      if (minDistToHarbor(x, z) < MERCHANT.minDistFromHarbor) continue;
      return { x, z };
    }
    return null;
  }

  addShip(ship: ServerShip): void { this.ships.set(ship.id, ship); }

  emit(e: GameEvent): void { this.events.push(e); this.story?.onEvent(e); }

  // ───────── v2 helpers ─────────

  /** True while the player is overboard (swimming, climbing, boarding an enemy, or dead awaiting respawn). */
  isOverboard(playerId: string): boolean { return this.swimmers.has(playerId); }

  /** v4 Phase C: aboard, holding a spot and arrived (quick-travel done) — works their station, steers, fires. */
  isWorking(playerId: string, now = this.lastNow): boolean { return isWorking(this, playerId, now); }

  /** skillBonus for a player (1 if no bridge / unknown player). */
  skillBonusOf(playerId: string | null | undefined, skill: SkillId): number {
    if (!playerId || !this.gameplay) return 1;
    const skills = this.gameplay.skills(playerId);
    return skills ? skillBonus(skills, skill) : 1;
  }

  /** Flush buffered XP/reputation now (all players or one) — call before voyage_end so the profile is current. */
  flushProgress(playerId?: string): void {
    if (this.gameplay) this.ledger.flush(this.gameplay, e => this.emit(e), playerId);
  }

  /** Reload multiplier for a ship's next volley: sabotage × NPC gunners ÷ gunnery skill of the firing player. */
  reloadMultiplier(ship: ServerShip, byPlayerId?: string | null): number {
    const sab = effectiveModifiersFromSabotage(ship.sabotage, ship.id);
    const gunners = ship.npcAssignments.cannons * NPC_CREW.efficiency;
    const npcMult = Math.max(GAMEPLAY.npcGunnerMinReloadMult, 1 - GAMEPLAY.npcGunnerReloadCut * gunners);
    return (sab.reload * npcMult) / this.skillBonusOf(byPlayerId, 'gunnery');
  }

  /** Try to fire a battery; emits cannon_fired / out_of_ammo events. `byPlayerId` = the human who fired (XP). */
  fire(ship: ServerShip, side: FireSide, aimPitch: number | undefined, byPlayerId?: string | null, aimYaw?: number): FireResult {
    const disabled = effectiveModifiersFromSabotage(ship.sabotage, ship.id).disabledBatteries.includes(side);
    const { result } = fireBattery(ship, side, aimPitch, this.rng, () => this.nextProjectileId++, this.projectiles, {
      byPlayerId: byPlayerId ?? null, disabled, aimYaw, reloadMult: this.reloadMultiplier(ship, byPlayerId),
    });
    if (result === 'fired') {
      this.emit({ e: 'cannon_fired', shipId: ship.id, side, x: ship.x, z: ship.z });
      // NPC behaviour: smugglers within earshot spot whoever fired (instant detection).
      if (!ship.isNpc) {
        const r2 = NPC_AI.ship.hearGunfireRange ** 2;
        for (const n of this.ships.values()) if (n.npc && dist2(n.x, n.z, ship.x, ship.z) <= r2) npcNoticeShip(n, ship.id);
      }
    }
    else if (result === 'out_of_ammo' && ship.outOfAmmoTimer <= 0) {
      ship.outOfAmmoTimer = SERVER.outOfAmmoEventSec;
      this.emit({ e: 'out_of_ammo', shipId: ship.id });
    }
    return result;
  }

  /** Mark a ship as sunk: event, loot split, chest, bounty, then the hook (payouts), then clear crew. Idempotent. */
  sinkShip(ship: ServerShip, now: number): void {
    if (ship.sinking) return;
    ship.sinking = true;
    ship.sinkTimer = FLOOD.sinkRemoveDelay;
    ship.waterLevel = 1;
    ship.sail = 0;
    ship.steer = 0;
    let by: ServerShip | null = null;
    if (ship.lastAttackerId && now - ship.lastAttackedAt <= SERVER.attackerCreditSec * 1000) {
      const a = this.ships.get(ship.lastAttackerId);
      if (a && !a.sinking && a.id !== ship.id) by = a;
    }
    this.emit({ e: 'ship_sunk', shipId: ship.id, x: ship.x, z: ship.z, byShipId: by?.id });
    const split = sinkSplit(ship.purse, ship.cargo);
    if (split.chestValue > 0) {
      const chest = createChest(randId('c_', 4), ship.x, ship.z, split.chestValue);
      this.chests.push(chest);
      this.emit({ e: 'chest_spawned', chestId: chest.id, x: chest.x, z: chest.z, value: chest.value });
    }
    if (by && (by.faction !== ship.faction || ship.isNpc)) {
      // Bigger smugglers pay a bigger bounty (NPC_AI.classes[cls].bountyMult; x1 for the skiff).
      by.purse += ship.isNpc ? Math.round(SINK.bountyNpcShip * NPC_AI.classes[ship.shipClass].bountyMult) : SINK.bountyPlayerShip;
    }
    this.hooks.onShipSunk(ship, by, split);
    this.dropSwimmersOf(ship);
    ship.crew = [];
    ship.captainId = null;
    ship.purse = 0;
    ship.sabotage = [];
    ship.repairing = null; // spec §2: a repair under way is lost with the ship (its cost stays spent)
    for (const k of Object.keys(ship.cargo) as CargoKind[]) ship.cargo[k] = 0;
  }

  /** Notify defeated crew before ownership changes. */
  shipCaptured(ship: ServerShip, byPlayerId: string): void { this.hooks.onShipCaptured?.(ship, byPlayerId); }

  /** Take a seized prize out of the world now (world/seize.ts). An NPC hull is replaced later like a sunk one. */
  retireShip(ship: ServerShip): void {
    this.dropSwimmersOf(ship);
    this.ships.delete(ship.id);
    if (ship.isNpc && !ship.story) this.npcRespawnTimers.push(SERVER.npcRespawnSec);
    this.hooks.onShipRemoved?.(ship);
  }

  /** A seize sequence took a ship for `playerId` (forwarded to the profile layer). */
  prizeTaken(playerId: string, prize: PrizeShip): void { this.hooks.onPrizeTaken?.(playerId, prize); }

  /** Remove a ship immediately (extraction). Its crew's swimmers are removed too (carried loot drops as a chest). */
  removeShip(ship: ServerShip): void {
    this.dropSwimmersOf(ship);
    this.ships.delete(ship.id);
    this.hooks.onShipRemoved?.(ship);
  }

  private dropSwimmersOf(ship: ServerShip): void {
    for (const sw of [...this.swimmers.values()]) if (sw.state.homeShipId === ship.id) removeSwimmer(this, sw.state.playerId, true);
  }

  /** Inside own faction harbor or any temporary extraction zone. */
  inExtractZone(ship: ServerShip): boolean {
    if (ship.isNpc || ship.faction === 'npc') return false;
    const h = HARBOR_POSITIONS[ship.faction];
    if (dist2(ship.x, ship.z, h.x, h.z) <= HARBOR_RADIUS * HARBOR_RADIUS) return true;
    return this.zones.some(zn => dist2(ship.x, ship.z, zn.x, zn.z) <= zn.radius * zn.radius);
  }

  nearestMerchantWithin(ship: ServerShip, radius: number): Merchant | null {
    let best: Merchant | null = null, bestD = radius * radius;
    for (const m of this.merchants) {
      const d = dist2(ship.x, ship.z, m.x, m.z);
      if (d <= bestD) { bestD = d; best = m; }
    }
    return best;
  }

  // ───────── Snapshot seam (TASKS seam 1) ─────────

  /** Everything public, un-filtered (the Game applies interest management). */
  publicView(): WorldPublicView {
    const swimmers: SwimmerPublic[] = [];
    for (const sw of this.swimmers.values()) if (sw.state.phase !== 'dead') swimmers.push(swimmerPublic(sw, sw.name, this.gameplay?.look(sw.state.playerId)));
    return {
      ships: [...this.ships.values()].map(s => {
        const pub = toPublic(s, {
          look: id => this.gameplay?.look(id) ?? defaultLook(id), overboard: id => this.swimmers.has(id) || isSeizing(this, id), deck: id => publicDeck(this, id, this.lastNow),
        });
        const seize = s.seizeLock ? seizePublic(this, s) : undefined;
        if (seize) pub.seize = seize;
        return pub;
      }),
      projectiles: this.projectiles.map(projectilePublic),
      merchants: this.merchants.map(merchantPublic),
      chests: this.chests.map(chestPublic),
      wrecks: this.wrecks.map(wreckPublic),
      extractions: this.zones.map(zonePublic),
      swimmers,
    };
  }

  /** The ship (not sinking) whose crew list contains this player. */
  shipOfPlayer(playerId: string): ServerShip | null {
    if (this.crewIndexTick !== this.tick) {
      this.crewIndex.clear();
      for (const s of this.ships.values()) if (!s.sinking) for (const c of s.crew) this.crewIndex.set(c.playerId, s.id);
      this.crewIndexTick = this.tick;
    }
    const id = this.crewIndex.get(playerId);
    const s = id ? this.ships.get(id) : undefined;
    if (s && !s.sinking && s.crew.some(c => c.playerId === playerId)) return s;
    // Crew changed since the index was built (join / launch / transfer mid-tick): fall back to a scan.
    for (const x of this.ships.values()) if (!x.sinking && x.crew.some(c => c.playerId === playerId)) { this.crewIndex.set(playerId, x.id); return x; }
    return null;
  }

  /** Full private state for a crew member (null if not part of any ship's crew). */
  youState(playerId: string): YouState | null {
    const ship = this.shipOfPlayer(playerId);
    const me = ship?.crew.find(c => c.playerId === playerId);
    if (!ship || !me) return null;
    const sw = this.swimmers.get(playerId);
    let inspected = this.inspections.get(playerId) ?? null;
    if (inspected && this.lastNow - inspected.at > GAMEPLAY.inspectionTtlSec * 1000) { this.inspections.delete(playerId); inspected = null; }
    return {
      shipId: ship.id,
      station: me.station,
      ship: toPrivate(ship, { deck: id => privateDeck(this, id) }),
      nearMerchantId: this.marketOf(ship)?.id ?? this.nearestMerchantWithin(ship, MERCHANT.tradeRadius)?.id ?? null,
      dock: this.dockInfoFor(ship),
      dockMarket: (() => { const m = this.marketOf(ship); return m ? merchantPublic(m) : null; })(),
      inExtractZone: this.inExtractZone(ship),
      swimmer: sw ? { ...swimmerView(this, sw), ...heistView(this, sw) } : null,
      inspected,
      deck: youDeck(this, ship, playerId, this.lastNow),
    };
  }

  // ───────── Simulation ─────────

  step(dt: number, now: number): void {
    this.tick++;
    this.lastNow = now;
    let ships = [...this.ships.values()];

    // 1. NPC decisions (they sense ships and players overboard; see npc.ts).
    let npcCtx: NpcContext | null = null;
    for (const s of ships) {
      if (!s.npc || s.seizeLock) continue; // a ship being seized is frozen (world/seize.ts)
      npcCtx ??= this.npcContext();
      for (const f of stepNpc(s, ships, dt, this.rng, npcCtx)) this.fire(s, f.side, f.pitch);
    }

    // 2. Timers & motion (helm sailing skill scales acceleration/turn; sailing XP for distance at the helm).
    for (const s of ships) {
      for (const side of ['port', 'starboard', 'bow'] as const) s.reload[side] = Math.max(0, s.reload[side] - dt);
      s.outOfAmmoTimer = Math.max(0, s.outOfAmmoTimer - dt);
      const helm = s.isNpc || s.sinking ? null : this.helmsman(s);
      if (s.dock) this.stepDock(s, dt);
      else {
        stepMotion(s, dt, this.skillBonusOf(helm, 'sailing'), swimmerDrag(this, s));
        this.collideWithIslands(s);
      }
      if (helm) this.ledger.addXp(helm, 'sailing', (Math.abs(s.speed) * dt / 1000) * PROGRESSION.xp.sailingPerKm);
    }

    // 3. Ship-ship and ship-merchant separation; then ships in a seize sequence are pinned where it puts them.
    this.separate(ships);
    if (stepSeizes(this)) ships = ships.filter(s => this.ships.get(s.id) === s); // a finished seize retired its prize

    // Hired gunners scan after motion so their firing solution uses current positions.
    for (const s of ships) if (!s.seizeLock) for (const shot of crewShots(s, ships, this.offPost)) this.fire(s, shot.side, shot.pitch, null, shot.yaw);

    // 4. Projectiles (ships, then swimmers in the water).
    const targets = swimmerTargets(this);
    const live: Projectile[] = [];
    for (const p of this.projectiles) {
      const out = stepProjectile(p, dt, ships, targets);
      if (!out) { live.push(p); continue; }
      if (out.kind === 'hit') this.applyHit(out.ship, p, out.x, out.z, now);
      else if (out.kind === 'swimmer') this.applySwimmerHit(out.playerId, p, out.x, out.z);
      else if (out.kind === 'splash') this.emit({ e: 'splash', x: out.x, z: out.z });
    }
    this.projectiles = live;

    // 5. Swimmers & boarders.
    stepSwimmers(this, dt);
    stepHeists(this);

    // 6. Per-ship survival systems.
    this.onDeckPrev = this.onDeckNow;
    this.onDeckNow = new Set();
    for (const s of ships) {
      if (s.sinking) {
        s.sinkTimer -= dt;
        if (s.sinkTimer <= 0) {
          this.ships.delete(s.id);
          if (s.isNpc && !s.story) this.npcRespawnTimers.push(SERVER.npcRespawnSec);
          this.hooks.onShipRemoved?.(s);
        }
        continue;
      }
      this.stepShipSystems(s, dt, now);
    }

    // 6b. v4 Phase C: drop deck presences of players who left their ship.
    prunePresences(this, this.ships);

    // 7. World content timers.
    this.stepContent(dt, now);

    // 8. Progression flush.
    this.ledger.timer += dt;
    if (this.ledger.timer >= GAMEPLAY.xpFlushSec) { this.ledger.timer = 0; this.flushProgress(); }
  }

  /** What NPC lookouts can sense of the players overboard this tick, plus the services they act through. */
  private npcContext(): NpcContext {
    const swimmers: NpcSwimmerView[] = [];
    for (const sw of this.swimmers.values()) {
      const ph = sw.state.phase;
      if (ph !== 'swimming' && ph !== 'climbing' && ph !== 'boarding') continue;
      if (isDiving(sw)) continue; // a diver is out of sight
      swimmers.push({
        playerId: sw.state.playerId, x: sw.state.x, z: sw.state.z, phase: ph, speed: swimSpeedOf(this, sw),
        targetShipId: sw.state.targetShipId, acting: ph === 'boarding' && !!sw.action,
      });
    }
    return { swimmers, emit: e => this.emit(e), repel: (playerId, ship) => { repelBoarder(this, playerId, ship); } };
  }

  /** Human at the helm who is actually aboard and at post (v4: not walking / still travelling), else null. */
  private helmsman(s: ServerShip): string | null {
    for (const c of s.crew) if (c.station === 'helm' && this.isWorking(c.playerId)) return c.playerId;
    return null;
  }

  private workforce(s: ServerShip): Workforce {
    const w: Workforce = { repair: 0, bail: 0, fishing: 0, repairShares: [], bailShares: [], fishShares: [], helm: null };
    if (s.isNpc) { const c = NPC_AI.classes[s.shipClass]; w.repair = c.repairers; w.bail = c.bailers; return w; }
    let humanFishers = 0;
    for (const c of s.crew) {
      if (!this.isWorking(c.playerId)) continue; // overboard, walking, or still quick-travelling (v4 Phase C)
      switch (c.station) {
        case 'repair': { const b = this.skillBonusOf(c.playerId, 'repair'); w.repair += b; w.repairShares.push([c.playerId, b]); break; }
        case 'bail': { const b = this.skillBonusOf(c.playerId, 'repair'); w.bail += b; w.bailShares.push([c.playerId, b]); break; }
        case 'fishing': { const b = this.skillBonusOf(c.playerId, 'fishing'); w.fishing += b; w.fishShares.push([c.playerId, b]); humanFishers++; break; }
        case 'helm': w.helm = c.playerId; break;
        default: break;
      }
    }
    const eff = NPC_CREW.efficiency;
    w.repair += s.npcAssignments.repair * eff;
    w.bail += s.npcAssignments.bail * eff;
    // Fishing spots (STATION_SPOTS.fishing = fishersAllowed) are shared by humans and NPCs; humans get them first.
    // v4: enforceStationSpots runs before this, so humans never exceed the spots (the old over-cap scaling is gone).
    const npcFishers = Math.max(0, Math.min(s.npcAssignments.fishing, stationSpots(s.shipClass, 'fishing') - humanFishers));
    w.fishing += npcFishers * eff;
    return w;
  }

  /** Split an XP amount among human contributors by weight (NPC share of `total` earns nothing). */
  private shareXp(shares: [string, number][], total: number, skill: SkillId, amount: number): void {
    if (!(amount > 0) || !(total > 0)) return;
    for (const [pid, wgt] of shares) this.ledger.addXp(pid, skill, amount * (wgt / total));
  }

  private applyHit(ship: ServerShip, p: Projectile, x: number, z: number, now: number): void {
    // Ships locked in a seize sequence take no hits (nobody can sink a prize mid-boarding for a wreck chest too).
    if (ship.seizeLock) { this.emit({ e: 'splash', x, z }); return; }
    const dmg = Math.round(p.damage * 10) / 10;
    ship.hull = Math.max(0, ship.hull - dmg);
    ship.lastAttackerId = p.ownerId;
    ship.lastAttackerPlayerId = p.firedBy;
    ship.lastAttackedAt = now;
    // NPC behaviour: being hit by a player ship = instant detection of the shooter.
    if (ship.npc) { const by = this.ships.get(p.ownerId); if (by && !by.isNpc) npcNoticeShip(ship, by.id); }
    let holeId: number | undefined;
    if (this.rng() < CANNON.holeChance) {
      const cls = SHIP_CLASSES[ship.shipClass];
      const place = holeFromImpact(x, z, Math.max(0, p.y), { x: ship.x, z: ship.z, heading: ship.heading, length: cls.length }, hullFreeboard(cls.length), this.rng());
      holeId = ship.nextHoleId++;
      ship.holes.push({ id: holeId, severity: rand(this.rng, CANNON.holeSeverityMin, CANNON.holeSeverityMax), ...place });
    }
    // v4 (spec §6.1): a hit may also tear the sails (rolled after the hole so hole placement keeps its rng order).
    let sailTorn = false;
    if (this.rng() < SAIL_DAMAGE.tearChance) {
      ship.sailDamage = Math.min(1, ship.sailDamage + SAIL_DAMAGE.perTear);
      sailTorn = true;
    }
    if (p.firedBy && (ship.isNpc || ship.faction !== p.ownerFaction)) this.ledger.addXp(p.firedBy, 'gunnery', PROGRESSION.xp.gunneryPerHit);
    this.emit({ e: 'hit', shipId: ship.id, x, z, damage: dmg, ...(holeId !== undefined ? { holeId } : {}), ...(sailTorn ? { sailTorn: true } : {}) });
    // A destroyed hull cannot be saved by patching holes or bailing.
    if (ship.hull <= 0) this.sinkShip(ship, now);
  }

  private applySwimmerHit(playerId: string, p: Projectile, x: number, z: number): void {
    const sw = this.swimmers.get(playerId);
    if (!sw || !inWater(sw) || isDiving(sw)) return;
    const dmg = Math.round(p.damage * GAMEPLAY.swimmerDamageMult * 10) / 10;
    sw.pendingDamage += dmg;
    sw.lastHit = 'other';
    if (p.firedBy) this.ledger.addXp(p.firedBy, 'gunnery', PROGRESSION.xp.gunneryPerHit);
    this.emit({ e: 'swimmer_hit', playerId, x, z, damage: dmg });
  }

  /**
   * v4 (spec §5.1): one body per station spot. Safety net run every tick before the workforce: humans over a station's
   * spots (e.g. back aboard from the sea, transferred to an allied ship, restored from an older save) are moved to the
   * first default station with room — newest arrivals on deck first, then the latest-joined non-captain; then NPC
   * assignments are capped at spots − humans (excess sailors idle). set_station / assign_npc / join enforce it up front.
   */
  enforceStationSpots(s: ServerShip): void {
    const ob = this.offPost;
    for (const st of STATIONS) {
      let over = crewAt(s, st, ob) - stationSpots(s.shipClass, st);
      if (over <= 0) continue;
      const here = s.crew.map((c, i) => ({ c, i })).filter(({ c }) => c.station === st && !ob.has(c.playerId));
      const rank = ({ c, i }: { c: ServerShip['crew'][number]; i: number }) =>
        (this.onDeckPrev.has(c.playerId) ? 0 : 2) + (c.isCaptain ? 0 : 1) + i / (s.crew.length + 1);
      here.sort((a, b) => rank(b) - rank(a));
      for (const { c } of here) {
        if (over <= 0) break;
        const next = freeStation(s, ob, c.playerId);
        if (next === st) break; // nowhere better (unreachable with the current STATION_SPOTS tables)
        if (st === 'helm') s.steer = 0;
        c.station = next;
        over--;
      }
    }
    capNpcAssignments(s, ob);
    for (const c of s.crew) if (!ob.has(c.playerId)) this.onDeckNow.add(c.playerId);
    // v4 Phase C: every spot-holder gets a valid, unique spot index for their (possibly just changed) station.
    reconcileDeck(this, s, this.lastNow);
  }

  private stepShipSystems(s: ServerShip, dt: number, now: number): void {
    const cls = SHIP_CLASSES[s.shipClass];
    const mods = factionMods(s.faction);
    if (!s.isNpc) this.enforceStationSpots(s);
    const work = this.workforce(s);
    // v4 Phase C ready rack (AMMO_RACK, off by default): refill from the magazine.
    if (!s.isNpc) { const ld = loaderOf(this, s); stepRack(s, dt, ld ? this.skillBonusOf(ld, 'gunnery') : null); }

    // Hunger (players only). NPC sailors eat too (GDD §12).
    if (!s.isNpc) {
      const rate = mods.hungerRate * (1 + NPC_CREW.hungerPerNpc * s.npcCrew);
      const h = stepHunger({ hunger: s.hunger, food: s.food, eatTimer: s.eatTimer }, dt, rate);
      s.hunger = h.hunger; s.food = h.food; s.eatTimer = h.eatTimer;
    }

    // Enemy harbor protection.
    for (const f of FACTION_IDS) {
      if (f === s.faction) continue;
      const hp = HARBOR_POSITIONS[f];
      if (dist2(s.x, s.z, hp.x, hp.z) > HARBOR_RADIUS * HARBOR_RADIUS) continue;
      s.hull = Math.max(0, s.hull - ENEMY_HARBOR_DPS * dt);
      s.harborHitTimer -= dt;
      if (s.harborHitTimer <= 0) {
        s.harborHitTimer = SERVER.harborHitEventSec;
        this.emit({ e: 'hit', shipId: s.id, x: s.x, z: s.z, damage: ENEMY_HARBOR_DPS * SERVER.harborHitEventSec });
      }
    }

    // Hull destruction (including harbor damage or a restored destroyed ship) is terminal.
    // Keep the existing sinking event, loot split, crew cleanup and removal animation.
    if (s.hull <= 0) { this.sinkShip(s, now); return; }

    // v4: sail mending waits for BOTH of these, as they stood at the start of this tick (no labour is spent twice).
    const sabotagedAtStart = s.sabotage.length > 0, holedAtStart = s.holes.length > 0;

    // Sabotage (GDD §6.2): the repair station clears sabotage (oldest effect first) BEFORE patching holes.
    let holeRepairers = work.repair;
    if (s.sabotage.length) {
      const first = s.sabotage[0];
      const before = s.sabotage;
      // NPC behaviour: a raised alarm puts the whole smuggler deck crew on clearing sabotage.
      const clearing = work.repair * (s.npc && (s.npc.alarmLeft ?? 0) > 0 ? NPC_AI.alarm.repairMult : 1);
      const res = stepSabotage(before, dt, clearing > 0 ? { [first.id]: clearing } : {});
      s.sabotage = res.effects;
      s.waterLevel = Math.min(1, s.waterLevel + (res.floodByShip[s.id] ?? 0));
      for (const e of before) if (!s.sabotage.some(x => x.id === e.id)) this.emit({ e: 'sabotage_cleared', shipId: s.id, effectId: e.id });
      const cleared = Math.min(first.clearRemainingSec, work.repair * dt);
      this.shareXp(work.repairShares, work.repair, 'repair', (cleared / BOARDING.clearSec) * GAMEPLAY.repairXpPerSabotageCleared);
      holeRepairers = 0;
    }

    // Flooding (humans × repair skill + NPCs × efficiency). XP only for real work done.
    const sevBefore = s.holes.reduce((a, h) => a + h.severity, 0);
    const waterBefore = s.waterLevel;
    const bailRate = cls.bailRate;
    const fl = stepFlooding({ waterLevel: s.waterLevel, holes: s.holes }, dt, {
      repairers: holeRepairers, bailers: work.bail, repairRate: cls.repairRate * mods.repair, bailRate,
    });
    const sevAfter = fl.holes.reduce((a, h) => a + h.severity, 0);
    const inflow = sevAfter * FLOOD.inflowPerSeverity * dt;
    const bailed = Math.max(0, Math.min(work.bail * bailRate * dt, waterBefore + inflow));
    s.waterLevel = fl.waterLevel;
    s.holes = fl.holes;
    if (!s.isNpc) {
      this.shareXp(work.repairShares, holeRepairers, 'repair', (sevBefore - sevAfter) * PROGRESSION.xp.repairPerSeverity);
      this.shareXp(work.bailShares, work.bail, 'repair', bailed * PROGRESSION.xp.repairPerWater);
    }
    if (fl.sunk) { this.sinkShip(s, now); return; }

    // Spec §2: a channelled hull repair (after every sink check above, so a sinking ship never completes one).
    const repaired = stepHullRepair(this, s, dt);
    if (repaired) this.hooks.onHullRepaired?.(s, repaired);

    // v4 sail mending (spec §6.1): sabotage → holes → sails. Same workforce and faction repair mod as hole patching;
    // XP reuses repairPerSeverity (1.0 sailDamage counts as 1.0 hole severity).
    if (s.sailDamage > 0 && !sabotagedAtStart && !holedAtStart && work.repair > 0) {
      const mended = Math.min(s.sailDamage, work.repair * SAIL_DAMAGE.repairRate * mods.repair * dt);
      s.sailDamage = s.sailDamage - mended > 1e-9 ? s.sailDamage - mended : 0;
      if (!s.isNpc) this.shareXp(work.repairShares, work.repair, 'repair', mended * PROGRESSION.xp.repairPerSeverity);
    }

    if (s.isNpc) return;

    // Fishing (humans × fishing skill + NPCs × efficiency; spots capped by fishersAllowed).
    if (work.fishing > 0 && Math.abs(s.speed) < FISHING.maxSpeed) {
      s.fishTimer += dt * work.fishing * mods.fishing * hungerPenalty(s.hunger).fishing;
      while (s.fishTimer >= FISHING.attemptSec) {
        s.fishTimer -= FISHING.attemptSec;
        if (this.rollFish(s)) this.shareXp(work.fishShares, work.fishing, 'fishing', PROGRESSION.xp.fishingPerCatch);
      }
    }

    // Wreck salvage.
    if (Math.abs(s.speed) < WRECKS.maxSpeed && cargoUsed(s.cargo) < cls.cargoCapacity) {
      for (const w of this.wrecks) {
        if (w.remaining <= 0) continue;
        if (dist2(s.x, s.z, w.x, w.z) > WRECKS.salvageRadius * WRECKS.salvageRadius) continue;
        const take = Math.min(w.remaining, WRECKS.salvagePerSec * dt);
        w.remaining -= take;
        s.salvageAccum += take * WRECKS.lootValueUnits;
        this.story?.onSalvage(s, take * WRECKS.lootValueUnits);
        while (s.salvageAccum >= 1) {
          s.salvageAccum -= 1;
          const kind: CargoKind = this.rng() < SERVER.salvageMaterialsFraction ? 'materials' : 'trade_goods';
          addCargo(s.cargo, kind, 1, cls.cargoCapacity);
        }
        if (w.remaining <= 1e-6) { w.remaining = 0; w.respawnIn = SERVER.wreckRespawnSec; }
        break;
      }
    }

    // Chest pickup.
    for (let i = this.chests.length - 1; i >= 0; i--) {
      const c = this.chests[i];
      const r = SINK.chestPickupRadius + cls.length / 2;
      if (dist2(s.x, s.z, c.x, c.z) > r * r) continue;
      s.purse += c.value;
      this.chests.splice(i, 1);
      this.emit({ e: 'chest_collected', chestId: c.id, shipId: s.id });
    }
  }

  /** Roll the catch table; returns true if something was caught. */
  private rollFish(s: ServerShip): boolean {
    const cls = SHIP_CLASSES[s.shipClass];
    const total = FISHING.table.reduce((a, r) => a + r.weight, 0);
    let roll = this.rng() * total;
    let row = FISHING.table[FISHING.table.length - 1];
    for (const r of FISHING.table) { if (roll < r.weight) { row = r; break; } roll -= r.weight; }
    if (!row.kind || row.amount <= 0) return false;
    let got = 0;
    if (row.kind === 'fish') {
      const toFood = Math.min(row.amount, Math.max(0, FISHING.foodStoreMax - s.food));
      s.food += toFood;
      got = toFood + addCargo(s.cargo, 'fish', row.amount - toFood, cls.cargoCapacity);
    } else {
      got = addCargo(s.cargo, row.kind, row.amount, cls.cargoCapacity);
    }
    if (got > 0) this.emit({ e: 'fish_caught', shipId: s.id, kind: row.kind, amount: got });
    return got > 0;
  }

  private separate(ships: ServerShip[]): void {
    for (let i = 0; i < ships.length; i++) {
      const a = ships[i];
      if (a.sinking) continue;
      const ra = collisionRadius(a);
      for (let j = i + 1; j < ships.length; j++) {
        const b = ships[j];
        if (b.sinking) continue;
        const rb = collisionRadius(b);
        const dx = b.x - a.x, dz = b.z - a.z;
        const d2 = dx * dx + dz * dz, min = ra + rb;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.001;
        const push = (min - d) / 2;
        const nx = d2 > 0 ? dx / d : 1, nz = d2 > 0 ? dz / d : 0;
        a.x -= nx * push; a.z -= nz * push;
        b.x += nx * push; b.z += nz * push;
      }
      for (const m of this.merchants) {
        const dx = a.x - m.x, dz = a.z - m.z;
        const min = ra + SERVER.merchantRadius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.001;
        a.x = m.x + (d2 > 0 ? dx / d : 1) * min;
        a.z = m.z + (d2 > 0 ? dz / d : 0) * min;
      }
    }
  }

  private stepContent(dt: number, now: number): void {
    for (const m of this.merchants) {
      m.relocatesIn -= dt;
      if (m.relocatesIn <= 0) {
        placeMerchant(m, this.rng, this.avoidList().filter(a => a.x !== m.x || a.z !== m.z));
        if (MERCHANT.restockOnRelocate) m.stock = fullStock();
        this.emit({ e: 'merchant_relocated', merchantId: m.id, x: m.x, z: m.z });
      }
    }
    for (let i = this.chests.length - 1; i >= 0; i--) {
      const c = this.chests[i];
      c.despawnIn -= dt;
      if (c.despawnIn <= 0) this.chests.splice(i, 1);
    }
    for (const w of this.wrecks) {
      if (w.remaining > 0) continue;
      w.respawnIn -= dt;
      if (w.respawnIn <= 0) placeWreck(w, this.rng, this.avoidList().filter(a => a.x !== w.x || a.z !== w.z));
    }
    for (const zn of this.zones) {
      zn.expiresIn -= dt;
      if (zn.expiresIn <= 0) placeZone(zn, this.rng, this.avoidList().filter(a => a.x !== zn.x || a.z !== zn.z));
    }
    this.dockRestockIn -= dt;
    if (this.dockRestockIn <= 0) {
      this.dockRestockIn = DOCK.marketRestockSec;
      for (const m of this.dockMarkets.values()) { const full = fullStock(); for (const k of Object.keys(full) as (keyof typeof full)[]) m.stock[k] = Math.min(full[k], m.stock[k] + Math.ceil(full[k] / 3)); }
    }
    for (let i = this.npcRespawnTimers.length - 1; i >= 0; i--) {
      this.npcRespawnTimers[i] -= dt;
      if (this.npcRespawnTimers[i] <= 0) { this.npcRespawnTimers.splice(i, 1); this.spawnNpc(now); }
    }
  }
}
