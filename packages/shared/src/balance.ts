// AHOY balance numbers. CONTRACT FILE — single source of truth for every tunable value
// (GDD Appendix A items that are "to be decided"). Never hardcode these elsewhere.
// All values are first-pass placeholders for the vertical slice.

import type { CargoKind, FactionId, MerchantItem, ShipClassId } from './types.js';

// ───────── World ─────────
export const WORLD_SIZE = 2400;              // square ocean, coordinates in [-WORLD_SIZE/2, WORLD_SIZE/2]
export const HARBOR_RADIUS = 70;
/** Faction harbors sit near the four corners of the ocean (GDD §3.5: each faction has a starting port). */
export const HARBOR_POSITIONS: Record<FactionId, { x: number; z: number }> = {
  tide_reavers: { x: -950, z: -950 },
  ember_fleet: { x: 950, z: -950 },
  saltborn: { x: -950, z: 950 },
  stormcallers: { x: 950, z: 950 },
};
/** Ships of other factions take damage per second while inside an enemy harbor (keeps spawn safe). */
export const ENEMY_HARBOR_DPS = 25;

// ───────── Ships (GDD §4) ─────────
export interface ShipClassStats {
  displayName: string;
  role: string;
  crewMin: number;
  crewCapacity: number;
  maxHull: number;
  maxSpeed: number;          // m/s at full sail
  acceleration: number;      // m/s²
  turnRate: number;          // rad/s at full steer
  cargoCapacity: number;     // cargo units
  maxAmmo: number;           // default onboard rounds
  repairRate: number;        // hole severity patched per second per repairing crew member
  bailRate: number;          // waterLevel removed per second per bailing crew member
  gunsPerSide: number;       // cannonballs per broadside volley
  bowGuns: number;
  fishersAllowed: number;    // max crew fishing at once (GDD §5.2)
  length: number;            // hull length (m), used for hit tests & rendering
  beam: number;              // hull width (m)
  craftCostGold: number;
  craftCostMaterials: number;
}

export const SHIP_CLASSES: Record<ShipClassId, ShipClassStats> = {
  light_skiff:    { displayName: 'Light Skiff',    role: 'Starter / Raider', crewMin: 1,  crewCapacity: 3,  maxHull: 100, maxSpeed: 14,  acceleration: 3.0, turnRate: 0.75, cargoCapacity: 20,  maxAmmo: 24,  repairRate: 0.30, bailRate: 0.10, gunsPerSide: 1, bowGuns: 1, fishersAllowed: 1, length: 10, beam: 3.5, craftCostGold: 0,     craftCostMaterials: 0 },
  coastal_cutter: { displayName: 'Coastal Cutter', role: 'Fast Trader',      crewMin: 3,  crewCapacity: 5,  maxHull: 160, maxSpeed: 15,  acceleration: 2.6, turnRate: 0.62, cargoCapacity: 45,  maxAmmo: 40,  repairRate: 0.30, bailRate: 0.09, gunsPerSide: 2, bowGuns: 1, fishersAllowed: 2, length: 14, beam: 4.5, craftCostGold: 400,   craftCostMaterials: 30 },
  storm_brig:     { displayName: 'Storm Brig',     role: 'Balanced Combat',  crewMin: 5,  crewCapacity: 8,  maxHull: 260, maxSpeed: 12.5,acceleration: 2.0, turnRate: 0.48, cargoCapacity: 70,  maxAmmo: 80,  repairRate: 0.28, bailRate: 0.07, gunsPerSide: 4, bowGuns: 2, fishersAllowed: 3, length: 20, beam: 6,   craftCostGold: 1200,  craftCostMaterials: 90 },
  iron_frigate:   { displayName: 'Iron Frigate',   role: 'Heavy Fighter',    crewMin: 8,  crewCapacity: 12, maxHull: 420, maxSpeed: 11,  acceleration: 1.6, turnRate: 0.38, cargoCapacity: 110, maxAmmo: 140, repairRate: 0.25, bailRate: 0.05, gunsPerSide: 6, bowGuns: 2, fishersAllowed: 4, length: 28, beam: 8,   craftCostGold: 3000,  craftCostMaterials: 220 },
  sovereign:      { displayName: 'Sovereign',      role: 'Flagship',         crewMin: 12, crewCapacity: 18, maxHull: 650, maxSpeed: 10,  acceleration: 1.2, turnRate: 0.30, cargoCapacity: 170, maxAmmo: 220, repairRate: 0.22, bailRate: 0.04, gunsPerSide: 9, bowGuns: 3, fishersAllowed: 6, length: 38, beam: 10,  craftCostGold: 7000,  craftCostMaterials: 500 },
};

/** Speed multiplier per sail level. */
export const SAIL_SPEED_FACTOR = [0, 0.4, 0.7, 1.0] as const;

// ───────── Factions (GDD §3, §3.6) — multipliers applied on top of ship stats ─────────
export interface FactionMods {
  displayName: string;
  color: string;             // hex for flags/UI
  speed: number;
  turn: number;
  hull: number;
  cannonDamage: number;
  cannonRange: number;
  repair: number;
  fishing: number;
  hungerRate: number;
  reload: number;            // <1 = faster reload
  identity: string;
}
export const FACTIONS: Record<FactionId, FactionMods> = {
  tide_reavers: { displayName: 'Tide Reavers', color: '#c0392b', speed: 1.08, turn: 1.05, hull: 0.95, cannonDamage: 1.0,  cannonRange: 0.95, repair: 1.0,  fishing: 1.0,  hungerRate: 1.0,  reload: 0.95, identity: 'Aggressive raiders and boarding specialists.' },
  ember_fleet:  { displayName: 'Ember Fleet',  color: '#e67e22', speed: 0.94, turn: 0.95, hull: 1.12, cannonDamage: 1.15, cannonRange: 1.12, repair: 1.0,  fishing: 1.0,  hungerRate: 1.0,  reload: 1.05, identity: 'Heavy naval combat specialists.' },
  saltborn:     { displayName: 'Saltborn',     color: '#27ae60', speed: 1.0,  turn: 1.0,  hull: 1.0,  cannonDamage: 0.95, cannonRange: 1.0,  repair: 1.3,  fishing: 1.35, hungerRate: 0.85, reload: 1.0,  identity: 'Balanced sailors and survival specialists.' },
  stormcallers: { displayName: 'Stormcallers', color: '#2980b9', speed: 1.12, turn: 1.12, hull: 0.92, cannonDamage: 0.95, cannonRange: 1.0,  repair: 1.0,  fishing: 1.0,  hungerRate: 1.05, reload: 0.9,  identity: 'Mobile raiders and sabotage specialists.' },
};
/** Neutral modifiers for NPC ships. */
export const NPC_MODS: FactionMods = { displayName: 'Smugglers', color: '#555555', speed: 0.85, turn: 0.9, hull: 0.9, cannonDamage: 0.7, cannonRange: 0.9, repair: 1, fishing: 1, hungerRate: 0, reload: 1.3, identity: 'NPC vessels' };

// ───────── Cannons (GDD §6.1) ─────────
export const CANNON = {
  muzzleSpeed: 55,           // m/s
  gravity: 9.81,
  defaultPitch: 0.12,        // radians elevation if client sends none
  maxPitch: 0.35,
  spreadRad: 0.04,           // random yaw spread per ball
  damage: 14,                // per ball hit before faction multiplier
  holeChance: 0.6,           // chance a hit opens a new hole
  holeSeverityMin: 0.25,
  holeSeverityMax: 0.6,
  reloadSec: { port: 4.0, starboard: 4.0, bow: 2.5 },
  maxRange: 260,             // projectiles removed after traveling this far
  hitHeight: 4,              // y below which a ball can hit a hull
};

// ───────── Flooding & sinking (GDD §5.3, §5.4, §6.3) ─────────
export const FLOOD = {
  /** waterLevel gained per second per 1.0 of total hole severity. */
  inflowPerSeverity: 0.018,
  /** Ship speed multiplier at waterLevel=1 (linearly interpolated from 1 at 0). */
  speedAtFull: 0.35,
  /** Hull health fraction below which speed is also reduced. */
  lowHullThreshold: 0.35,
  lowHullSpeedFactor: 0.8,
  /** When hull health hits 0, a catastrophic hole of this severity is added. */
  breachSeverity: 1.5,
  /** Seconds a sunk ship remains visible (sinking animation) before removal. */
  sinkRemoveDelay: 6,
};

// ───────── v4: Ship mechanic spec (docs/TASKS-v4-ships.md) ─────────
/** Torn sails (spec §6.1). */
export const SAIL_DAMAGE = {
  /** Chance a cannonball hit also tears the sails. */
  tearChance: 0.35,
  /** sailDamage added per tearing hit. */
  perTear: 0.12,
  /** Speed multiplier at sailDamage = 1 (linear from 1 at 0). */
  speedAtFull: 0.55,
  /** sailDamage mended per second per repairing crew member — only once there are no holes and no sabotage. */
  repairRate: 0.05,
};

/** Listing (spec §6.1): the ship leans toward the side whose holes let in more water. */
export const LIST = {
  /** Max roll (radians) at waterLevel = 1 with every hole on one side. */
  maxRad: 0.26,
  /** Roll per unit waterLevel that is always present when flooded (squat, not side-specific). Kept small. */
  floodPitchRad: 0.04,
};

/** Hole placement (spec §6): heights at which cannonball hits open holes. */
export const HOLE_PLACEMENT = {
  /** Hits land between these fractions of the hull side (0 = waterline, 1 = gunwale). */
  heightMin: 0.05,
  heightMax: 0.75,
  /** Hull-ends margin: `along` is clamped to ±(0.5 − this). */
  endMargin: 0.06,
};

/**
 * Physical station spots per tier (spec §5, §5.1, builder priority 5): ONE body per spot. Humans and NPC sailors both
 * occupy spots; humans take precedence (an NPC assignment is capped at spots − humans there). Fishing = fishersAllowed.
 * The client's deck anchors (client/src/world/deck.ts) must provide at least this many spots per station.
 */
export const STATION_SPOTS: Record<ShipClassId, Record<'helm' | 'cannons' | 'repair' | 'bail' | 'fishing', number>> = {
  light_skiff:    { helm: 1, cannons: 2, repair: 1, bail: 1, fishing: 1 },
  coastal_cutter: { helm: 1, cannons: 2, repair: 2, bail: 1, fishing: 2 },
  storm_brig:     { helm: 1, cannons: 4, repair: 2, bail: 2, fishing: 3 },
  iron_frigate:   { helm: 1, cannons: 6, repair: 3, bail: 3, fishing: 4 },
  sovereign:      { helm: 1, cannons: 8, repair: 4, bail: 4, fishing: 6 },
};

/**
 * v4 Phase C: walking on deck and station claims (docs/v4-onboard-design.md §2, §5.3). Positions are ship-body-local
 * (+X port, +Z bow). The server never simulates walking; it validates `deck_pos` and checks claims against the anchors.
 */
export const DECK = {
  /** Walk speed on deck (m/s), same as the client crew figures (crew.ts WALK_SPEED). */
  walkSpeed: 2.1,
  /** Run multiplier (Shift). */
  runMult: 1.5,
  /** Max distance (m) from a spot / patch point / the ammo crate when claiming it. */
  claimTol: 2.0,
  /** claimTol on the light skiff (anchors are only ~0.85 m apart there). */
  claimTolSkiff: 1.5,
  /** Quick-travel (set_station without a spot, keys 1–5) costs distance ÷ walkSpeed, capped at this (s). */
  travelCapSec: 5,
  /** Client: proximity prompt radius (m). */
  promptR: 1.1,
  /** Client: deck_pos send rate while moving (Hz). */
  posHz: 5,
  /** Server deck_pos rate limit: token bucket burst and refill per second (excess dropped silently). */
  posBurst: 8,
  posPerSec: 6,
  /** Speed check: hypot(Δ) ≤ walkSpeed × runMult × max(Δt, posMinDt) × posSlack + posPad. */
  posMinDt: 0.2,
  posSlack: 1.3,
  posPad: 0.3,
  /** Coarse deck box: |z| ≤ L/2 − boundsZ, |x| ≤ (beam/2)·halfWidth(z/L + 0.5) − boundsX. */
  boundsZ: 0.5,
  boundsX: 0.3,
  /** Five rejected deck_pos within rejectWindowSec stop broadcasting your `pos` for muteSec. */
  rejectMax: 5,
  rejectWindowSec: 10,
  muteSec: 5,
  /** Walking farther than this (m) from the ammo crate stops loading. */
  crateStopDist: 1,
};

/**
 * v4 Phase C: ready rack at the guns (design §3.6). Firing draws from a per-ship rack carved out of the magazine and
 * refilled from it (rack + ammo ≤ maxAmmo, never minted). NPC ships are exempt. OFF until balanced (open question Q4):
 * with `enabled: false` firing, buying and the wire are exactly as before.
 */
export const AMMO_RACK = {
  enabled: false as boolean,
  /** rackMax = volleys × (2·gunsPerSide + bowGuns). */
  volleys: 2,
  /** Refill rates as fractions of the class's sustained demand D = 2·gunsPerSide/reloadSec.port + bowGuns/reloadSec.bow. */
  trickle: 0.6,
  /** Per NPC sailor assigned to cannons. */
  npcGunner: 0.15,
  /** One human holding F at the crate (× their gunnery skill bonus). */
  loader: 0.6,
  /** Min seconds between "Guns not loaded" errors to one player. */
  emptyErrorSec: 1.5,
};

// ───────── Hunger (GDD §5.1, §5.2) ─────────
export const HUNGER = {
  ratePerSec: 0.35,          // hunger points gained per second at sea (×faction mod)
  max: 100,
  autoEatThreshold: 40,      // crew eats from food stores when hunger above this
  foodRestores: 12,          // hunger removed per food unit eaten
  eatIntervalSec: 2,         // at most one food unit eaten per interval
  /** Penalty tiers: hunger >= threshold → multipliers. */
  tiers: [
    { threshold: 85, speed: 0.75, fishing: 0.5, reload: 1.5, damage: 0.75, label: 'Starving' },
    { threshold: 60, speed: 0.9,  fishing: 0.75, reload: 1.2, damage: 0.9,  label: 'Hungry' },
  ],
  startingFood: 5,
};

// ───────── Fishing (GDD §5.2) ─────────
export const FISHING = {
  /** Seconds per catch attempt per fisher (before hunger/faction mods). */
  attemptSec: 5,
  /** Fishing only works when ship speed below this (m/s). */
  maxSpeed: 4,
  /** Catch table — weights. Fish go to the food store first (and cargo 'fish' if store is full). */
  table: [
    { kind: 'fish' as CargoKind, amount: 1, weight: 70 },
    { kind: 'materials' as CargoKind, amount: 1, weight: 20 },
    { kind: 'treasure' as CargoKind, amount: 1, weight: 3 },
    { kind: null, amount: 0, weight: 7 },   // nothing
  ],
  foodStoreMax: 20,
};

// ───────── Economy (GDD §8, §10, §18.2) ─────────
/** Base value in Gold Coins of one cargo unit. */
export const CARGO_VALUE: Record<CargoKind, number> = { fish: 4, materials: 10, trade_goods: 25, treasure: 120 };
/** Merchants pay better than harbors (GDD §8.3). Harbor sale multiplier applied on extraction. */
export const MERCHANT_SELL_MULT = 1.25;
export const HARBOR_SELL_MULT = 1.0;
/** Spec §2 (fight mechanics): bigger ships bank more gold. Multiplies the extraction payout's gold (purse + cargo sold),
 *  never materials. Applied once, at banking time, so purse sources (sales, chests, bounties) never compound.
 *  The Light Skiff stays at exactly 1. */
export const SHIP_REWARD_MULT: Record<ShipClassId, number> = { light_skiff: 1, coastal_cutter: 1.15, storm_brig: 1.3, iron_frigate: 1.5, sovereign: 1.75 };
/** Materials are banked as materials on extraction (for crafting), not sold. */
export const MERCHANT_PRICES: Record<MerchantItem, { price: number; amount: number; stock: number }> = {
  ammo:       { price: 3,  amount: 1, stock: 60 },   // price per round
  food:       { price: 6,  amount: 1, stock: 30 },
  materials:  { price: 14, amount: 1, stock: 25 },
  repair_kit: { price: 40, amount: 1, stock: 5 },    // stored aboard (ShipPrivate.repairKits); an Overhaul (REPAIR) spends one
};
export const MERCHANT = {
  count: 4,
  tradeRadius: 45,
  lifetimeSec: 180,          // stays in place this long, then relocates (GDD §8.2)
  restockOnRelocate: true,
  minDistFromHarbor: 300,
};
export const LOBBY = {
  ammoPackPrice: 30,
  ammoPackRounds: 10,
  maxAmmoPacksPerLaunch: 5,
  startingGold: 200,
};

// ───────── Sinking & extraction (GDD §6.4, §7) ─────────
export const SINK = {
  /** Fraction of purse + cargo value the sunk crew keeps (credited as banked gold). */
  crewRetainFraction: 0.15,
  /** Rest drops in a floating chest worth this fraction (some value is destroyed). */
  chestFraction: 0.85,
  chestDespawnSec: 120,
  chestPickupRadius: 12,
  /** Gold reward for sinking an enemy player ship / NPC ship, added to the shooter's purse. */
  bountyPlayerShip: 60,
  bountyNpcShip: 30,
};
export const EXTRACTION = {
  temporaryCount: 3,
  radius: 50,
  lifetimeSec: 240,
  /** Ship must be slower than this (m/s) to extract. */
  maxSpeed: 3,
};

// ───────── World content ─────────
export const WRECKS = { count: 6, salvageRadius: 30, salvagePerSec: 0.05, maxSpeed: 4, lootValueUnits: 12 };
export const NPC_SHIPS = { count: 5, aggroRadius: 160, fireRange: 140, startingCargoUnits: 8 };

// ───────── War (GDD §11) ─────────
export const WAR = {
  durationDays: 21,
  goldToShardRate: 100,      // 100 leftover gold → 1 Sea Shard
  scorePerExtractedGold: 1,
  scorePerShipSunk: 50,
};

export const MAX_PLAYER_NAME = 20;
export const MAX_CHAT_LEN = 200;

// ───────── v2: NPC crew (GDD §12) ─────────
/**
 * Spec §2 — hull repairs with merchant materials. A repair is channelled for `seconds` (the ship keeps taking damage
 * meanwhile, so it is never invincible), then restores `hullFrac` × max hull, capped at max. Costs are paid up front;
 * without enough materials / kits the repair does not start. Repair crew (players + NPCs at the repair station) speed
 * the channel. One repair at a time.
 */
export const REPAIR = {
  patch:    { label: 'Patch',    materials: 3, kits: 0, hullFrac: 0.12, seconds: 4 },
  overhaul: { label: 'Overhaul', materials: 2, kits: 1, hullFrac: 0.35, seconds: 7, sealsWorstHole: true },
  /** Hull fraction below which the HUD flags the ship as critical (repairs stay allowed at any health). */
  criticalFrac: 0.3,
  /** Each repair-station crew member cuts the channel time by this fraction (capped). */
  crewSpeedup: 0.15,
  maxSpeedup: 0.5,
} as const;

export const NPC_CREW = {
  hireCost: 15,              // banked gold per NPC sailor per voyage
  /** Work rate of one NPC relative to a human at the same station. */
  efficiency: 0.6,
  /** NPCs eat too: extra hunger rate per NPC aboard (fraction of base rate). */
  hungerPerNpc: 0.08,
};

// ───────── v2: Progression (GDD §10.3, §10.4) ─────────
export const PROGRESSION = {
  /** XP needed for level n (n≥2) = xpBase * (n-1)^2. Level 1 at 0 XP. */
  xpBase: 60,
  maxSkillLevel: 10,
  maxPlayerLevel: 30,
  /** Each skill level above 1 gives this fractional bonus to that skill's activity (e.g. +3% repair speed). */
  bonusPerLevel: 0.03,
  /** XP awards. */
  xp: {
    sailingPerKm: 6,         // sailing: distance travelled at the helm
    gunneryPerHit: 4,
    gunneryPerSink: 25,
    boardingPerAction: 5,    // completed steal/damage/plant/inspect
    fishingPerCatch: 3,
    repairPerSeverity: 8,    // per 1.0 hole severity patched
    repairPerWater: 6,       // per 1.0 water bailed
    extraction: 20,          // to every crew member on successful extraction
  },
};
export const REPUTATION = {
  perExtraction: 5,
  perExtractedGold: 0.02,    // +1 rep per 50 gold banked
  perEnemyShipSunk: 10,
  perNpcShipSunk: 3,
  perCargoStolen: 1,
  lossOnSink: 2,
};

// ───────── v2: War economy (GDD §11.4) ─────────
export const PRIZE_POOL = {
  /** Base pool seeded at the start of each war. */
  seed: 5000,
  /** Fraction of every extraction payout added to the pool (not taken from the player — minted). */
  extractionContribution: 0.05,
  historyKept: 10,
};

// ───────── v2: Network / platform ─────────
export const NETWORK = {
  /** Ships, projectiles, chests, swimmers farther than this from your ship are not sent. */
  interestRadius: 650,
  /** Static-ish lists (merchants, wrecks, extractions) are re-sent at least this often even if unchanged. */
  staticResendSec: 2,
  maxPlayers: 200,
  maxConnectionsPerIp: 8,
};
export const ACCOUNTS = { usernameMin: 3, usernameMax: 20, passwordMin: 8, passwordMax: 128 };

// SERVER_TUNING: authoritative simulation and platform settings (C8).
export const SERVER_TUNING = {
  /** Ship deceleration = acceleration × this when target speed is below current speed (sail lowered / damage). */
  decelFactor: 1.5,
  /** Seconds a disconnected captain's ship stays at sea before being treated as abandoned (GDD §18.4). */
  disconnectGraceSec: 60,
  /** Seconds before a sunk NPC smuggler respawns elsewhere. */
  npcRespawnSec: 30,
  /** NPC crew auto-repair / auto-bail: equivalent number of crew at each station. */
  npcRepairers: 0.6,
  npcBailers: 0.6,
  /** NPC classes picked at random for smugglers. */
  npcClasses: ['light_skiff', 'light_skiff', 'coastal_cutter'] as const,
  /** NPC wander sail level and attack sail level. */
  npcWanderSail: 2 as const,
  npcAttackSail: 2 as const,
  /** NPC aim error (radians of pitch / yaw noise). */
  npcAimError: 0.03,
  /** NPCs drop aggro and steer away when this close to any harbor edge (m). */
  npcHarborAvoid: 120,
  /** Seconds after the last hit during which the attacker gets the sink credit / bounty. */
  attackerCreditSec: 60,
  /** Fraction of salvage units that come out as materials (the rest trade_goods). */
  salvageMaterialsFraction: 0.7,
  /** Seconds an emptied wreck lingers before respawning elsewhere. */
  wreckRespawnSec: 20,
  /** Simple ship-ship separation: collision radius = (length + beam) / 4 × this. */
  collisionRadiusMult: 1.0,
  /** Merchant collision radius (m). */
  merchantRadius: 7,
  /** Cannon muzzle height above water (m). */
  muzzleHeight: 1.5,
  /** Fraction of hull length over which broadside guns are spread. */
  broadsideSpread: 0.6,
  /** Seconds between harbor-damage 'hit' events per ship. */
  harborHitEventSec: 1,
  /** Min seconds between out_of_ammo events per ship. */
  outOfAmmoEventSec: 1,
  /** Max cannon-ball substep length for hit testing (m). */
  projectileSubstep: 1.0,
  /** Margin from the world edge where ships are clamped (m). */
  worldEdgeMargin: 5,
  /** Rate limits. */
  chatPerWindow: 5,
  chatWindowSec: 5,
  firePerSec: 30,
  messagesPerSec: 120,
  /** Max WebSocket frame size (bytes). */
  maxPayload: 16 * 1024,
  /** Max qty in one trade / ammo-pack request. */
  maxTradeQty: 500,
  /** Lobby broadcast interval (s). */
  lobbyIntervalSec: 1,
  /** Profile persistence flush interval (s). */
  saveIntervalSec: 10,
};
