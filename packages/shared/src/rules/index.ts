// AHOY pure game rules. Deterministic (except where an `rng` is passed in), no I/O.
// Used by the authoritative server simulation; may also be used by the client for prediction/UI.
// Owner: lead. Codex writes tests for these in rules/*.test.ts.

import {
  CARGO_VALUE, FACTIONS, FLOOD, HUNGER, MERCHANT_SELL_MULT, HARBOR_SELL_MULT, NPC_MODS, SAIL_SPEED_FACTOR, SHIP_SPEED_CAP, SHIP_SPEED5_CAP, SPEED5_SAIL_LEVEL,
  SHIP_CLASSES, SHIP_REWARD_MULT, SINK, SAIL_DAMAGE, LIST, HOLE_PLACEMENT, STATION_SPOTS, type FactionMods,
} from '../balance.js';
import {
  CARGO_KINDS, SHIP_CLASS_ORDER, type Cargo, type CargoKind, type FactionId, type Hole, type HullSide, type PlayerProfile,
  type SailLevel, type ShipClassId,
} from '../types.js';

// ───────── Geometry ─────────
export function forwardVec(heading: number) { return { x: Math.sin(heading), z: Math.cos(heading) }; }
/** Starboard = right side when facing forward (Y up). */
export function starboardVec(heading: number) { return { x: -Math.cos(heading), z: Math.sin(heading) }; }
export function portVec(heading: number) { return { x: Math.cos(heading), z: -Math.sin(heading) }; }
export function dist2(ax: number, az: number, bx: number, bz: number) { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }
export function wrapAngle(a: number) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
/** Heading change per second for a steer input. steer +1 = turn to starboard (right) = heading decreases. */
export function headingRate(steer: number, turnRate: number) { return -Math.max(-1, Math.min(1, steer)) * turnRate; }

/**
 * Point-in-hull test: hull approximated as an ellipse of the ship's length × beam, centered at (sx,sz), rotated by heading.
 */
export function pointInHull(px: number, pz: number, sx: number, sz: number, heading: number, length: number, beam: number): boolean {
  const dx = px - sx, dz = pz - sz;
  const f = forwardVec(heading), r = starboardVec(heading);
  const along = dx * f.x + dz * f.z;
  const across = dx * r.x + dz * r.z;
  const a = length / 2, b = beam / 2;
  return (along * along) / (a * a) + (across * across) / (b * b) <= 1;
}

/** v4: a world point in ship-local metres: `along` (+ toward the bow) and `port` (+ toward port, − starboard). */
export function shipLocal(px: number, pz: number, sx: number, sz: number, heading: number): { along: number; port: number } {
  const dx = px - sx, dz = pz - sz;
  const f = forwardVec(heading), p = portVec(heading);
  return { along: dx * f.x + dz * f.z, port: dx * p.x + dz * p.z };
}

/**
 * v4: where a cannonball hit opens a hole. `impactX/Z` = world hit point, `ballY` = ball height at impact (m),
 * `freeboard` ≈ hull side height above water (m); `rand01` = a 0..1 random number used when the ball is level with
 * the keel line (exactly amidships across). Returns hole placement fields (id/severity are the caller's).
 */
export function holeFromImpact(
  impactX: number, impactZ: number, ballY: number,
  ship: { x: number; z: number; heading: number; length: number }, freeboard: number, rand01: number,
): Pick<Hole, 'side' | 'along' | 'height'> {
  const loc = shipLocal(impactX, impactZ, ship.x, ship.z, ship.heading);
  const side: HullSide = loc.port > 1e-6 ? 'port' : loc.port < -1e-6 ? 'starboard' : rand01 < 0.5 ? 'port' : 'starboard';
  const lim = 0.5 - HOLE_PLACEMENT.endMargin;
  const along = Math.max(-lim, Math.min(lim, loc.along / ship.length));
  const h = freeboard > 0 ? ballY / freeboard : 0.5;
  const height = Math.max(HOLE_PLACEMENT.heightMin, Math.min(HOLE_PLACEMENT.heightMax, h));
  return { side, along, height };
}

/**
 * v4: roll angle (radians) the hull lists to. Positive = heeled DOWN TO PORT (matches client body.rotation.z sign:
 * the renderer negates if its convention differs — documented in TASKS-v4-ships.md). Leans toward the side with more
 * hole severity, scaled by how much water is aboard. 0 with no water.
 */
export function listAngle(holes: readonly Pick<Hole, 'side' | 'severity'>[], waterLevel: number): number {
  let port = 0, stbd = 0;
  for (const h of holes) { if (h.side === 'port') port += h.severity; else stbd += h.severity; }
  const total = port + stbd;
  const w = clamp01(waterLevel);
  if (total <= 1e-6) return 0;
  return ((port - stbd) / total) * LIST.maxRad * w;
}

/** v4: hull side height above the waterline (m) at midships — SAME formula as client ships.ts buildShipGeometry. */
export function hullFreeboard(length: number): number { return 0.75 + length * 0.045; }

/** v4: number of physical spots for a station on a ship class (spec §5.1). */
export function stationSpots(shipClass: ShipClassId, station: 'helm' | 'cannons' | 'repair' | 'bail' | 'fishing'): number {
  return STATION_SPOTS[shipClass][station];
}

// ───────── Modifiers ─────────
export function factionMods(faction: FactionId | 'npc'): FactionMods {
  return faction === 'npc' ? NPC_MODS : FACTIONS[faction];
}

export interface HungerTier { speed: number; fishing: number; reload: number; damage: number; label: string }
const NO_PENALTY: HungerTier = { speed: 1, fishing: 1, reload: 1, damage: 1, label: 'Fed' };
/** GDD §5.1: high hunger slows movement, fishing, and combat. */
export function hungerPenalty(hunger: number): HungerTier {
  for (const t of HUNGER.tiers) if (hunger >= t.threshold) return t;
  return NO_PENALTY;
}

/** Effective max speed after sail, flooding, hull damage and hunger. */
export function effectiveMaxSpeed(opts: {
  shipClass: ShipClassId; faction: FactionId | 'npc'; sail: SailLevel; waterLevel: number; hullFrac: number; hunger: number;
  /** v4: torn sails 0..1 (default 0). */
  sailDamage?: number;
}): number {
  const s = SHIP_CLASSES[opts.shipClass];
  let v = s.maxSpeed * factionMods(opts.faction).speed * SAIL_SPEED_FACTOR[opts.sail];
  v *= 1 - (1 - FLOOD.speedAtFull) * clamp01(opts.waterLevel);
  v *= 1 - (1 - SAIL_DAMAGE.speedAtFull) * clamp01(opts.sailDamage ?? 0);
  if (opts.hullFrac < FLOOD.lowHullThreshold) v *= FLOOD.lowHullSpeedFactor;
  v *= hungerPenalty(opts.hunger).speed;
  return Math.min(v, opts.sail >= SPEED5_SAIL_LEVEL ? SHIP_SPEED5_CAP : SHIP_SPEED_CAP);
}

// ───────── Hunger ─────────
export interface HungerState { hunger: number; food: number; eatTimer: number }
/** Advance hunger by dt seconds; auto-eats from food stores (GDD §5.2). Returns a new state. */
export function stepHunger(s: HungerState, dt: number, hungerRateMod: number): HungerState {
  let hunger = Math.min(HUNGER.max, s.hunger + HUNGER.ratePerSec * hungerRateMod * dt);
  let food = s.food;
  let eatTimer = Math.max(0, s.eatTimer - dt);
  if (hunger > HUNGER.autoEatThreshold && food > 0 && eatTimer <= 0) {
    food -= 1;
    hunger = Math.max(0, hunger - HUNGER.foodRestores);
    eatTimer = HUNGER.eatIntervalSec;
  }
  return { hunger, food, eatTimer };
}

// ───────── Flooding ─────────
export interface FloodState { waterLevel: number; holes: Hole[] }
/**
 * Advance flooding by dt (GDD §6.3). `repairers`/`bailers` = crew count at those stations.
 * Repair patches the most severe hole first. Returns new state and whether the ship sank.
 */
export function stepFlooding(s: FloodState, dt: number, opts: { repairers: number; bailers: number; repairRate: number; bailRate: number }): FloodState & { sunk: boolean } {
  const holes = s.holes.map(h => ({ ...h }));
  // Repair: distribute patch work to the worst hole first.
  let patch = opts.repairers * opts.repairRate * dt;
  holes.sort((a, b) => b.severity - a.severity);
  for (const h of holes) {
    if (patch <= 0) break;
    const used = Math.min(h.severity, patch);
    h.severity -= used;
    patch -= used;
  }
  const remaining = holes.filter(h => h.severity > 1e-6);
  const totalSeverity = remaining.reduce((a, h) => a + h.severity, 0);
  let waterLevel = s.waterLevel + totalSeverity * FLOOD.inflowPerSeverity * dt - opts.bailers * opts.bailRate * dt;
  waterLevel = Math.max(0, waterLevel);
  const sunk = waterLevel >= 1;
  return { waterLevel: Math.min(1, waterLevel), holes: remaining, sunk };
}

// ───────── Cargo ─────────
export function cargoUsed(c: Cargo): number { return CARGO_KINDS.reduce((a, k) => a + c[k], 0); }
export function cargoValue(c: Cargo, mult = 1): number {
  return Math.floor(CARGO_KINDS.reduce((a, k) => a + c[k] * CARGO_VALUE[k], 0) * mult);
}
/** Add up to `amount` of `kind`, respecting capacity. Returns how much was actually added. */
export function addCargo(c: Cargo, kind: CargoKind, amount: number, capacity: number): number {
  const free = Math.max(0, capacity - cargoUsed(c));
  const add = Math.max(0, Math.min(free, Math.floor(amount)));
  c[kind] += add;
  return add;
}

/** Value a merchant pays for `qty` of `kind` (GDD §8.3 — better than harbor). */
export function merchantSellValue(kind: CargoKind, qty: number): number {
  return Math.floor(CARGO_VALUE[kind] * qty * MERCHANT_SELL_MULT);
}

// ───────── Extraction & sinking (GDD §6.4, §7) ─────────
export interface ExtractionPayout {
  /** Gold banked, ship-size bonus included. */
  gold: number;
  materials: number;
  /** Gold before the ship-size bonus. */
  baseGold: number;
  /** SHIP_REWARD_MULT of the ship class (1 without a class). */
  rewardMult: number;
  /** gold - baseGold. */
  bonusGold: number;
}
/**
 * Successful extraction banks 100% of carried cargo: purse + non-material cargo sold at harbor price;
 * materials are banked as crafting materials. Larger ship classes multiply the gold (SHIP_REWARD_MULT).
 */
export function extractionPayout(purse: number, cargo: Cargo, shipClass?: ShipClassId): ExtractionPayout {
  const sellable: Cargo = { ...cargo, materials: 0 };
  const baseGold = Math.floor(purse) + cargoValue(sellable, HARBOR_SELL_MULT);
  const rewardMult = shipClass ? SHIP_REWARD_MULT[shipClass] : 1;
  const gold = Math.floor(baseGold * rewardMult + 1e-9);
  return { gold, materials: cargo.materials, baseGold, rewardMult, bonusGold: gold - baseGold };
}

export interface SinkSplit { crewKeepsGold: number; chestValue: number; lostValue: number }
/** On sinking the crew keeps a small portion; most drops in a floating chest (GDD §6.4). */
export function sinkSplit(purse: number, cargo: Cargo): SinkSplit {
  const total = Math.floor(purse) + cargoValue(cargo);
  const crewKeepsGold = Math.floor(total * SINK.crewRetainFraction);
  const chestValue = Math.floor((total - crewKeepsGold) * SINK.chestFraction);
  return { crewKeepsGold, chestValue, lostValue: total - crewKeepsGold };
}

/** Split an amount evenly among n crew; remainder goes to the first (captain). */
export function splitLoot(amount: number, n: number): number[] {
  if (n <= 0) return [];
  const each = Math.floor(amount / n);
  const out = new Array(n).fill(each);
  out[0] += amount - each * n;
  return out;
}

// ───────── Crafting (GDD §4.2, §4.4) ─────────
/** Returns null if the player may craft this ship, otherwise the reason they cannot. */
export function canCraft(profile: Pick<PlayerProfile, 'gold' | 'materials' | 'ownedShips'>, shipClass: ShipClassId): string | null {
  if (profile.ownedShips.includes(shipClass)) return 'Already owned';
  const idx = SHIP_CLASS_ORDER.indexOf(shipClass);
  if (idx <= 0) return 'Cannot craft this ship';
  const prev = SHIP_CLASS_ORDER[idx - 1];
  if (!profile.ownedShips.includes(prev)) return `Craft the ${SHIP_CLASSES[prev].displayName} first`;
  const s = SHIP_CLASSES[shipClass];
  if (profile.gold < s.craftCostGold) return `Need ${s.craftCostGold} gold`;
  if (profile.materials < s.craftCostMaterials) return `Need ${s.craftCostMaterials} materials`;
  return null;
}

export function shardsFromGold(gold: number, rate: number): number { return Math.floor(gold / rate); }

export function clamp01(v: number) { return Math.max(0, Math.min(1, v)); }
