// At-sea actions: helm input, firing, stations, NPC crew orders, swimming & boarding, trading, extraction,
// abandoning, sink payouts, and v2 progression (XP / reputation) via the World's GameplayBridge.
import {
  EXTRACTION, FISHING, MERCHANT, MERCHANT_PRICES, NPC_STATIONS, PROGRESSION, REPUTATION, SHIP_CLASSES, WAR,
  addCargo, awardXp, cargoUsed, cargoValue, emptySkills, extractionPayout, merchantSellValue, splitLoot, defaultLook, stationSpots,
  type BoardingAction, type CargoKind, type ClientMessage, type MerchantItem, type NpcStation, type PlayerProfile,
  type SinkSplit, type SkillId, type Station, type VoyageResult,
} from '@ahoy/shared';
import type { Game, Player } from './game.js';
import type { GameplayBridge } from './world/progress.js';
import { capNpcAssignments, freeStation, humanRoom, npcAssigned, type ServerShip } from './world/ship.js';
import { climb, jumpOverboard, removeSwimmer, returnToShip, setBoardAction, setSwim } from './world/swimmers.js';
import { GAMEPLAY } from './world/tuning.js';

const SEA_MESSAGES = new Set([
  'input', 'fire', 'set_station', 'trade', 'extract', 'abandon',
  'assign_npc', 'jump_overboard', 'swim', 'climb', 'board_action', 'return_to_ship',
]);
/** Messages that need you aboard your ship (not overboard). */
const ABOARD_ONLY = new Set(['fire', 'set_station', 'trade', 'extract', 'jump_overboard']);

// ───────── Progression bridge (TASKS seam 4) ─────────

/** Make sure a profile has the v2 progression fields (older/in-flight profiles may lack them). */
function progressFields(p: PlayerProfile): PlayerProfile {
  if (!p.skills || typeof p.skills !== 'object') p.skills = emptySkills();
  for (const k of Object.keys(emptySkills()) as SkillId[]) if (typeof p.skills[k] !== 'number') p.skills[k] = 0;
  if (typeof p.xp !== 'number' || !Number.isFinite(p.xp)) p.xp = 0;
  if (typeof p.reputation !== 'number' || !Number.isFinite(p.reputation)) p.reputation = 0;
  return p;
}

function profileOf(game: Game, playerId: string): PlayerProfile | undefined {
  const p = game.players.get(playerId)?.profile ?? game.store.get(playerId);
  return p ? progressFields(p) : undefined;
}

function notifyProfile(game: Game, playerId: string): void {
  const player = game.players.get(playerId);
  if (player) game.profileChanged(player); else game.store.markDirty();
}

function addReputation(game: Game, playerId: string, delta: number): void {
  const p = profileOf(game, playerId);
  if (p) p.reputation = Math.max(0, Math.round(p.reputation + delta));
}

/** Award XP immediately (outside the World ledger), emitting level_up events. Does not notify. */
function grantXp(game: Game, playerId: string, skill: SkillId, amount: number): void {
  const p = profileOf(game, playerId);
  if (!p || !(amount > 0)) return;
  const lv = awardXp(p, skill, Math.round(amount));
  if (lv.skillLevel) game.world.emit({ e: 'level_up', playerId, skill, level: lv.skillLevel });
  if (lv.playerLevel) game.world.emit({ e: 'level_up', playerId, skill: null, level: lv.playerLevel });
}

export function gameplayBridge(game: Game): GameplayBridge {
  return {
    look: id => (game.players.get(id)?.profile ?? game.store.get(id))?.look ?? defaultLook(id),
    // Hot path (every crew member, every tick): no normalization/allocation here; skillBonus tolerates missing keys.
    skills: id => (game.players.get(id)?.profile ?? game.store.get(id))?.skills ?? null,
    awardXp: (id, skill, amount) => { const p = profileOf(game, id); return p ? awardXp(p, skill, amount) : {}; },
    addReputation: (id, delta) => addReputation(game, id, delta),
    profileChanged: id => notifyProfile(game, id),
    transferCrew: (id, toShipId) => {
      const player = game.players.get(id);
      if (!player) return;
      const ship = game.world.ships.get(toShipId);
      player.shipId = toShipId;
      player.ackSeq = 0;
      // v4: the transferred crew member lands on a station with a free spot (swimmers.ts pushes them at 'cannons').
      const member = ship?.crew.find(c => c.playerId === id);
      if (ship && member) { member.station = freeStation(ship, game.world.swimmers, id); capNpcAssignments(ship, game.world.swimmers); }
      game.sendTo(player, { t: 'voyage_start', shipId: toShipId, station: member?.station ?? 'cannons' });
      if (ship) for (const c of ship.crew) if (c.playerId !== id) game.send(c.playerId, { t: 'chat', channel: 'crew', from: 'Ship', text: `${player.profile.name} climbed aboard from the sea` });
    },
  };
}

/** Install the progression bridge on the world. Idempotent; Game's constructor should call this once
 *  (it is also called lazily from handleSeaMessage / onShipSunk as a fallback). */
export function bindGameplay(game: Game): void {
  if (!game.world.gameplay) game.world.attachGameplay(gameplayBridge(game));
}

// ───────── Message routing ─────────

/** Returns true if the message was an at-sea message (handled, possibly with an error reply). */
export function handleSeaMessage(game: Game, player: Player, msg: ClientMessage): boolean {
  if (!SEA_MESSAGES.has(msg.t)) return false;
  bindGameplay(game);
  const ship = game.shipOf(player);
  const me = ship?.crew.find(c => c.playerId === player.id);
  if (!ship || !me) {
    // Late inputs after a voyage ends are normal; don't spam errors for them.
    if (msg.t !== 'input' && msg.t !== 'fire' && msg.t !== 'swim') game.error(player, 'You are not at sea');
    return true;
  }
  const w = game.world;
  const overboard = w.isOverboard(player.id);
  if (overboard && ABOARD_ONLY.has(msg.t)) {
    if (msg.t !== 'fire') game.error(player, msg.t === 'jump_overboard' ? 'You are already overboard' : 'You are in the water — return to your ship first');
    return true;
  }
  const fail = (err: string | null) => { if (err) game.error(player, err); };
  switch (msg.t) {
    case 'input':
      player.ackSeq = msg.seq;
      if (!overboard && me.station === 'helm') { ship.steer = msg.steer; ship.sail = msg.sail; }
      return true;
    case 'fire': {
      if (me.station !== 'helm' && me.station !== 'cannons') { game.error(player, 'Man the helm or the cannons to fire'); return true; }
      if (!player.fireLimiter.take(game.now())) return true;
      const r = w.fire(ship, msg.side, msg.aimPitch, player.id);
      if (r === 'disabled') game.error(player, `The ${msg.side} battery is sabotaged — clear it at the repair station`);
      return true;
    }
    case 'set_station': setStation(game, player, ship, msg.station); return true;
    case 'assign_npc': assignNpc(game, player, ship, msg.station, msg.count); return true;
    case 'jump_overboard': fail(jumpOverboard(w, ship, me)); return true;
    case 'swim': setSwim(w, player.id, msg.dx, msg.dz); return true; // silently ignore when not swimming (10 Hz stream)
    case 'climb': fail(climb(w, player.id)); return true;
    case 'board_action': fail(setBoardAction(w, player.id, (msg.action ?? null) as BoardingAction | null)); return true;
    case 'return_to_ship': fail(returnToShip(w, player.id)); return true;
    case 'trade':
      if (msg.op === 'buy') buy(game, player, ship, msg.merchantId, msg.item, msg.qty);
      else sell(game, player, ship, msg.merchantId, msg.item, msg.qty);
      return true;
    case 'extract': extract(game, player, ship); return true;
    case 'abandon': abandon(game, player, ship); return true;
  }
  return true;
}

/** Humans aboard (not overboard) at a station. */
function humansAt(game: Game, ship: ServerShip, station: Station, exceptId?: string): number {
  let n = 0;
  for (const c of ship.crew) if (c.station === station && c.playerId !== exceptId && !game.world.isOverboard(c.playerId)) n++;
  return n;
}

/** v4 (spec §5.1): a station whose spots are all held by humans refuses set_station — the player keeps their old
 *  station and gets a `station_full` event (toasted by the client).
 *  The captain is the exception at the helm: they take the wheel back and the helmsman moves to a free station.
 *  NPC sailors never block a human: NPCs over the remaining spots become idle (capNpcAssignments). */
function setStation(game: Game, player: Player, ship: ServerShip, station: Station): void {
  const me = ship.crew.find(c => c.playerId === player.id)!;
  if (me.station === station) return;
  const ob = game.world.swimmers;
  let displaced: typeof me | undefined;
  if (humanRoom(ship, station, ob, player.id) <= 0) {
    const helmsman = station === 'helm' && me.isCaptain ? ship.crew.find(c => c.station === 'helm' && c.playerId !== player.id && !ob.has(c.playerId)) : undefined;
    if (!helmsman) {
      // The client toasts station_full (ui/feed.ts) — no duplicate `error`.
      game.world.emit({ e: 'station_full', shipId: ship.id, playerId: player.id, station });
      return;
    }
    displaced = helmsman; // captain takes the wheel back
  }
  if (me.station === 'helm') ship.steer = 0; // leaving the helm: rudder centers, sail stays
  me.station = station;
  if (displaced) displaced.station = freeStation(ship, ob, displaced.playerId);
  capNpcAssignments(ship, ob);
}

// ───────── NPC crew (GDD §12) ─────────

function assignNpc(game: Game, player: Player, ship: ServerShip, station: NpcStation, count: number): void {
  if (ship.captainId !== player.id) { game.error(player, 'Only the captain can command the NPC crew'); return; }
  if (!NPC_STATIONS.includes(station) || !Number.isFinite(count)) { game.error(player, 'Invalid NPC assignment'); return; }
  if (ship.npcCrew <= 0) { game.error(player, 'You have no NPC crew aboard'); return; }
  const want = Math.max(0, Math.floor(count));
  const others = npcAssigned(ship) - ship.npcAssignments[station];
  let max = ship.npcCrew - others;
  let why = `only ${max} NPC sailor${max === 1 ? ' is' : 's are'} free`;
  // v4 (spec §5.1): NPCs fill only the spots humans leave free; capping by spots emits station_full to the captain.
  const spots = Math.max(0, stationSpots(ship.shipClass, station) - humansAt(game, ship, station));
  let spotCapped = false;
  if (spots < max) { max = spots; spotCapped = true; why = `only ${spots} ${station} spot${spots === 1 ? ' is' : 's are'} free`; }
  const n = Math.min(want, Math.max(0, max));
  ship.npcAssignments[station] = n;
  if (n < want) {
    // Spot caps are toasted from station_full (ui/feed.ts); only the free-sailor limit needs the text error.
    if (spotCapped) game.world.emit({ e: 'station_full', shipId: ship.id, playerId: player.id, station });
    else game.error(player, `Assigned ${n} to ${station}: ${why}`);
  }
}

// ───────── Trading (GDD §8.3) ─────────

function merchantInRange(game: Game, player: Player, ship: ServerShip, merchantId: string) {
  const m = game.world.merchants.find(x => x.id === merchantId);
  if (!m) { game.sendTo(player, { t: 'trade_result', ok: false, message: 'No such merchant' }); return null; }
  const d2 = (m.x - ship.x) ** 2 + (m.z - ship.z) ** 2;
  if (d2 > MERCHANT.tradeRadius ** 2) { game.sendTo(player, { t: 'trade_result', ok: false, message: 'Sail closer to the merchant to trade' }); return null; }
  return m;
}

const ITEM_LABEL: Record<MerchantItem, string> = { ammo: 'ammo', food: 'food', materials: 'materials', repair_kit: 'repair kit' };

function buy(game: Game, player: Player, ship: ServerShip, merchantId: string, item: MerchantItem, qty: number): void {
  const m = merchantInRange(game, player, ship, merchantId);
  if (!m) return;
  const fail = (message: string) => game.sendTo(player, { t: 'trade_result', ok: false, message });
  const price = MERCHANT_PRICES[item];
  const cls = SHIP_CLASSES[ship.shipClass];
  let n = Math.min(qty, m.stock[item]);
  if (n <= 0) return fail(`The merchant is out of ${ITEM_LABEL[item]}`);
  switch (item) {
    case 'ammo': n = Math.min(n, Math.floor((ship.maxAmmo - ship.ammo) / price.amount)); if (n <= 0) return fail('Your magazine is full'); break;
    case 'food': n = Math.min(n, Math.floor((FISHING.foodStoreMax - ship.food) / price.amount)); if (n <= 0) return fail('Your food stores are full'); break;
    case 'materials': n = Math.min(n, Math.floor((cls.cargoCapacity - cargoUsed(ship.cargo)) / price.amount)); if (n <= 0) return fail('Your hold is full'); break;
    case 'repair_kit': {
      // Each kit patches one hole; allow one extra kit for bailing if water remains.
      const useful = ship.holes.length + (ship.waterLevel > 0 ? 1 : 0);
      n = Math.min(n, useful);
      if (n <= 0) return fail('Your ship needs no repairs');
      break;
    }
  }
  const cost = n * price.price;
  const bank = player.profile.gold;
  const purse = Math.floor(ship.purse);
  if (purse + bank < cost) return fail(`Not enough gold: ${n} ${ITEM_LABEL[item]} costs ${cost} (purse ${purse}, bank ${bank})`);

  // Payment rule: ship purse first, then the trading player's banked gold for the remainder.
  const fromPurse = Math.min(purse, cost);
  const fromBank = cost - fromPurse;
  ship.purse -= fromPurse;
  if (fromBank > 0) { player.profile.gold -= fromBank; game.profileChanged(player); }
  m.stock[item] -= n;

  const units = n * price.amount;
  switch (item) {
    case 'ammo': ship.ammo = Math.min(ship.maxAmmo, ship.ammo + units); break;
    case 'food': ship.food = Math.min(FISHING.foodStoreMax, ship.food + units); break;
    case 'materials': addCargo(ship.cargo, 'materials', units, cls.cargoCapacity); break;
    case 'repair_kit':
      for (let i = 0; i < units; i++) {
        if (ship.holes.length) {
          let worst = 0;
          for (let j = 1; j < ship.holes.length; j++) if (ship.holes[j].severity > ship.holes[worst].severity) worst = j;
          ship.holes.splice(worst, 1);
        }
        ship.waterLevel = Math.max(0, ship.waterLevel - 0.25);
      }
      break;
  }
  const paid = fromBank > 0 ? (fromPurse > 0 ? ` (${fromPurse} from purse, ${fromBank} from your bank)` : ' (from your bank)') : '';
  const clamped = n < qty ? ` — only ${n} of ${qty} available/needed` : '';
  game.sendTo(player, { t: 'trade_result', ok: true, message: `Bought ${units} ${ITEM_LABEL[item]} for ${cost} gold${paid}${clamped}` });
}

function sell(game: Game, player: Player, ship: ServerShip, merchantId: string, item: CargoKind, qty: number): void {
  if (!merchantInRange(game, player, ship, merchantId)) return;
  const n = Math.min(qty, ship.cargo[item]);
  if (n <= 0) { game.sendTo(player, { t: 'trade_result', ok: false, message: `You have no ${item.replace('_', ' ')} to sell` }); return; }
  const value = merchantSellValue(item, n);
  ship.cargo[item] -= n;
  ship.purse += value;
  game.sendTo(player, { t: 'trade_result', ok: true, message: `Sold ${n} ${item.replace('_', ' ')} for ${value} gold (added to the ship's purse)` });
}

// ───────── Extraction (GDD §7) ─────────

function extract(game: Game, player: Player, ship: ServerShip): void {
  if (ship.captainId !== player.id) { game.error(player, 'Only the captain can extract'); return; }
  if (!game.world.inExtractZone(ship)) { game.error(player, 'You must be inside your harbor or an extraction zone'); return; }
  if (Math.abs(ship.speed) >= EXTRACTION.maxSpeed) { game.error(player, `Slow down below ${EXTRACTION.maxSpeed} m/s to extract`); return; }

  const now = game.now();
  const payout = extractionPayout(ship.purse, ship.cargo);
  const crew = [...ship.crew];
  const goldShares = splitLoot(payout.gold, crew.length);
  const matShares = splitLoot(payout.materials, crew.length);
  if (ship.faction !== 'npc') game.store.addScore(ship.faction, payout.gold * WAR.scorePerExtractedGold);
  game.world.emit({ e: 'extracted', shipId: ship.id });
  // Crew still overboard are extracted with the ship (they share the payout); loot they carry drops as a chest.
  game.world.removeShip(ship);
  ship.crew = [];
  crew.forEach((c, i) => {
    const p = game.players.get(c.playerId);
    if (!p) return;
    const prof = progressFields(p.profile);
    prof.gold += goldShares[i];
    prof.materials += matShares[i];
    prof.stats.voyages++;
    prof.stats.extractions++;
    prof.stats.goldEarned += goldShares[i];
    // v2: progression & reputation.
    grantXp(game, c.playerId, GAMEPLAY.extractionSkill, PROGRESSION.xp.extraction);
    addReputation(game, c.playerId, REPUTATION.perExtraction + goldShares[i] * REPUTATION.perExtractedGold);
    game.world.flushProgress(c.playerId);
    game.endVoyage(p, {
      outcome: 'extracted', goldBanked: goldShares[i], materialsBanked: matShares[i], cargoLostValue: 0,
      durationSec: Math.round((now - p.voyageStartedAt) / 1000),
    });
  });
  game.log(`${ship.id} extracted: ${payout.gold} gold, ${payout.materials} materials across ${crew.length} crew`);
}

// ───────── Abandon & sinking (GDD §6.4) ─────────

function abandon(game: Game, player: Player, ship: ServerShip): void {
  if (ship.captainId === player.id) { captainAbandon(game, ship); return; }
  removeSwimmer(game.world, player.id, true);
  ship.crew = ship.crew.filter(c => c.playerId !== player.id);
  player.profile.stats.voyages++;
  game.world.flushProgress(player.id);
  game.endVoyage(player, { outcome: 'abandoned', goldBanked: 0, materialsBanked: 0, cargoLostValue: 0, durationSec: Math.round((game.now() - player.voyageStartedAt) / 1000) });
}

/** Captain leaves (or disconnect grace expired): the ship is scuttled — sink outcome for everyone aboard. */
export function captainAbandon(game: Game, ship: ServerShip): void {
  game.scuttlingPlayerId = ship.captainId;
  try { game.world.sinkShip(ship, game.now()); } finally { game.scuttlingPlayerId = null; }
}

/** World hook: a ship sank. Bank the crew's retained share, update stats, send voyage_end. */
export function onShipSunk(game: Game, ship: ServerShip, by: ServerShip | null, split: SinkSplit): void {
  bindGameplay(game);
  const now = game.now();
  const crew = [...ship.crew];
  const shares = splitLoot(split.crewKeepsGold, crew.length);
  const enemyKill = !!by && !by.isNpc && (ship.isNpc || by.faction !== ship.faction);

  // Credit the attacker first (enemies only — no reward for sinking allies) so a shooter on the sunk list is consistent.
  if (by && enemyKill) {
    const rep = ship.isNpc ? REPUTATION.perNpcShipSunk : REPUTATION.perEnemyShipSunk;
    const gunner = ship.lastAttackerPlayerId && by.crew.some(c => c.playerId === ship.lastAttackerPlayerId) ? ship.lastAttackerPlayerId : null;
    if (gunner) game.world.ledger.addXp(gunner, 'gunnery', PROGRESSION.xp.gunneryPerSink);
    for (const c of by.crew) {
      game.world.ledger.addRep(c.playerId, rep);
      const p = game.players.get(c.playerId);
      if (!p) continue;
      p.profile.stats.shipsSunk++;
    }
    for (const c of by.crew) { const p = game.players.get(c.playerId); if (p) game.profileChanged(p); }
    if (!ship.isNpc && by.faction !== 'npc') game.store.addScore(by.faction, WAR.scorePerShipSunk);
  }

  crew.forEach((c, i) => {
    const p = game.players.get(c.playerId);
    if (!p) return;
    const prof = progressFields(p.profile);
    prof.gold += shares[i];
    prof.stats.voyages++;
    prof.stats.sinks++;
    prof.stats.goldEarned += shares[i];
    addReputation(game, c.playerId, -REPUTATION.lossOnSink);
    game.world.flushProgress(c.playerId);
    const outcome: VoyageResult['outcome'] = game.scuttlingPlayerId === c.playerId ? 'abandoned' : 'sunk';
    game.endVoyage(p, {
      outcome, goldBanked: shares[i], materialsBanked: 0, cargoLostValue: split.lostValue,
      durationSec: Math.round((now - p.voyageStartedAt) / 1000),
    });
  });
  game.log(`${ship.id} sank${by ? ` (by ${by.id})` : ''}; crew kept ${split.crewKeepsGold}, chest ${split.chestValue}, cargo was worth ${cargoValue(ship.cargo)}`);
}
