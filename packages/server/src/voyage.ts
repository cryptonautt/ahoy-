// At-sea actions: helm input, firing, stations, NPC crew orders, swimming & boarding, trading, extraction,
// abandoning, sink payouts, and v2 progression (XP / reputation) via the World's GameplayBridge.
import {
  AMMO_RACK, EXTRACTION, FISHING, MERCHANT, MERCHANT_PRICES, NPC_STATIONS, PROGRESSION, REPAIR, REPUTATION, SHIP_CLASSES, WAR,
  addCargo, atmosphereAt, marketRates, awardXp, cargoUsed, cargoValue, emptySkills, extractionPayout, merchantSellValue, splitLoot, defaultLook, stationSpots,
  type BoardingAction, type CargoKind, type ClientMessage, type MerchantItem, type NpcStation, type PlayerProfile,
  type PrizeShip, type RepairKind, type SinkSplit, type SkillId, type Station, type VoyageResult,
} from '@ahoy/shared';
import type { Game, Player } from './game.js';
import type { GameplayBridge } from './world/progress.js';
import { capNpcAssignments, freeStation, humanRoom, npcAssigned, type ServerShip } from './world/ship.js';
import {
  acceptDeckPos, applyClaim, checkClaim, ensurePresence, holderOf, holdsSpot, leavePost, quickTravel, startLoading, stopLoading,
} from './world/deck.js';
import { climb, disembark, jumpOverboard, reboard, setSprint, removeSwimmer, returnToShip, cancelReturn, setBoardAction, setDive, setSwim } from './world/swimmers.js';
import { startHeist, stopHeist } from './world/heist.js';
import { isSeizing } from './world/seize.js';
import { GAMEPLAY } from './world/tuning.js';
import { startHullRepair, type RepairDone } from './world/hull-repair.js';
import { forgetBorrowed } from './world/crew-gunnery.js';

const SEA_MESSAGES = new Set([
  'input', 'fire', 'set_station', 'trade', 'extract', 'abandon',
  'assign_npc', 'jump_overboard', 'swim', 'dive', 'dock', 'climb', 'board_action', 'return_to_ship', 'cancel_return', 'heist_start', 'heist_stop',
  'deck_pos', 'leave_station', 'interact', 'set_auto_fire',
  'repair_hull', 'sell_prize', 'disembark', 'reboard', 'sprint',
]);
/** Messages that need you aboard your ship (not overboard). deck_pos is not listed: it is a stream, ignored silently. */
const ABOARD_ONLY = new Set(['dock', 'fire', 'set_station', 'trade', 'extract', 'jump_overboard', 'leave_station', 'interact', 'set_auto_fire']);
ABOARD_ONLY.add('repair_hull'); // spec §2: repairs are worked from aboard
ABOARD_ONLY.add('sell_prize');
ABOARD_ONLY.add('disembark'); // reboard / sprint are for the overboard (ashore) player; checked in their handlers
/** While your boarding party is taking a ship (world/seize.ts) you are on the enemy deck: only chat-like streams and
 *  orders that don't need your body work. */
const WHILE_SEIZING = new Set(['assign_npc', 'set_auto_fire', 'abandon']);
/** Streams / late messages that never earn a "You are not at sea" error. */
const SILENT_WHEN_ASHORE = new Set(['input', 'fire', 'swim', 'deck_pos', 'sprint']);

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
      game.sendTo(player, { t: 'voyage_start', shipId: toShipId, station: ship?.crew.find(c => c.playerId === id)?.station ?? 'cannons' });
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
    if (!SILENT_WHEN_ASHORE.has(msg.t)) game.error(player, 'You are not at sea');
    return true;
  }
  const w = game.world;
  const overboard = w.isOverboard(player.id);
  if (isSeizing(w, player.id) && !WHILE_SEIZING.has(msg.t)) {
    if (!SILENT_WHEN_ASHORE.has(msg.t)) game.error(player, 'Your boarding party is still taking the enemy ship');
    return true;
  }
  if (overboard && ABOARD_ONLY.has(msg.t)) {
    if (msg.t !== 'fire') game.error(player, msg.t === 'jump_overboard' ? 'You are already overboard' : 'You are in the water — return to your ship first');
    return true;
  }
  const fail = (err: string | null) => { if (err) game.error(player, err); };
  switch (msg.t) {
    case 'input':
      player.ackSeq = msg.seq;
      // v4 Phase C: only a helmsman at post steers (not while walking or still travelling to the wheel).
      if (!overboard && !ship.dock && me.station === 'helm' && w.isWorking(player.id, game.now())) { ship.steer = msg.steer; ship.sail = msg.sail; }
      return true;
    case 'fire': {
      if (me.station !== 'helm' && me.station !== 'cannons') { game.error(player, 'Man the helm or the cannons to fire'); return true; }
      if (!w.isWorking(player.id, game.now())) { game.error(player, 'Man a gun or the helm'); return true; }
      if (!player.fireLimiter.take(game.now())) return true;
      const r = w.fire(ship, msg.side, msg.aimPitch, player.id);
      if (r === 'disabled') game.error(player, `The ${msg.side} battery is sabotaged — clear it at the repair station`);
      else if (r === 'rack_empty' && game.now() - player.rackWarnAt >= AMMO_RACK.emptyErrorSec * 1000) {
        player.rackWarnAt = game.now();
        game.error(player, 'Guns not loaded — rack refilling');
      }
      return true;
    }
    case 'set_station': setStation(game, player, ship, msg.station, msg.spot, msg.holeId); return true;
    case 'deck_pos':
      if (overboard || !player.deckLimiter.take(game.now())) return true; // a stream: never an error
      acceptDeckPos(w, ship, player.id, msg.x, msg.z, msg.yaw, game.now());
      return true;
    case 'leave_station': {
      const now = game.now();
      ensurePresence(w, ship, player.id, now);
      if (!holdsSpot(w, player.id)) { game.error(player, 'You are not at a station'); return true; }
      if (me.station === 'helm') ship.steer = 0; // leaving the helm: rudder centers, sail stays
      leavePost(w, ship, player.id, msg.x, msg.z, now);
      return true;
    }
    case 'interact': {
      if (!AMMO_RACK.enabled) { game.error(player, 'The ammo crate is not in use yet'); return true; }
      if (!msg.on) { stopLoading(w, player.id); return true; }
      const wasHelm = me.station === 'helm' && holdsSpot(w, player.id);
      const err = startLoading(w, ship, player.id, game.now());
      if (err) game.error(player, err === 'far' ? 'Walk to the ammo crate first' : 'Someone is already loading the guns');
      else if (wasHelm) ship.steer = 0;
      return true;
    }
    case 'assign_npc': assignNpc(game, player, ship, msg.station, msg.count); return true;
    case 'set_auto_fire': setAutoFire(game, player, ship, msg.on); return true;
    case 'jump_overboard': fail(jumpOverboard(w, ship, me)); return true;
    case 'swim': setSwim(w, player.id, msg.dx, msg.dz); return true; // silently ignore when not swimming (10 Hz stream)
    case 'dive': fail(setDive(w, player.id, msg.on)); return true;
    case 'disembark': fail(disembark(w, ship, me)); return true;
    case 'reboard': fail(reboard(w, player.id)); return true;
    case 'sprint': setSprint(w, player.id, msg.on); return true; // a held key: silently ignored when not on foot
    case 'dock':
      if (ship.captainId !== player.id) { game.error(player, 'Only the captain can moor or cast off'); return true; }
      fail(msg.on ? w.moor(ship) : w.castOff(ship));
      if (!msg.on) crewNotice(game, ship, 'Cast off from the pier'); else if (ship.dock) crewNotice(game, ship, 'Mooring alongside the pier');
      return true;
    case 'climb': fail(climb(w, player.id)); return true;
    case 'board_action': fail(setBoardAction(w, player.id, (msg.action ?? null) as BoardingAction | null)); return true;
    case 'return_to_ship': fail(returnToShip(w, player.id)); return true;
    case 'cancel_return': cancelReturn(w, player.id); return true;
    case 'heist_start': fail(startHeist(w, player.id)); return true;
    case 'heist_stop': fail(stopHeist(w, player.id, msg.elapsedMs)); return true;
    case 'trade':
      if (msg.op === 'buy') buy(game, player, ship, msg.merchantId, msg.item, msg.qty);
      else sell(game, player, ship, msg.merchantId, msg.item, msg.qty);
      return true;
    case 'sell_prize': sellPrize(game, player, ship, msg.merchantId, msg.prizeId); return true;
    case 'extract': extract(game, player, ship); return true;
    case 'repair_hull': repairHull(game, player, ship, msg.kind); return true;
    case 'abandon': abandon(game, player, ship); return true;
  }
  return true;
}

/** Humans holding a spot at a station (aboard and not walking; v4 Phase C quick-travellers count). */
function humansAt(game: Game, ship: ServerShip, station: Station, exceptId?: string): number {
  let n = 0;
  for (const c of ship.crew) if (c.station === station && c.playerId !== exceptId && !game.world.offPost.has(c.playerId)) n++;
  return n;
}

/** v4 (spec §5.1): a station whose spots are all held by humans refuses set_station — the player keeps their old
 *  station and gets a `station_full` event (toasted by the client).
 *  The captain is the exception at the helm: they take the wheel back and the helmsman moves to a free station.
 *  NPC sailors never block a human: NPCs over the remaining spots become idle (capNpcAssignments).
 *  v4 Phase C (design §5.3): without `spot`/`holeId` it is a QUICK-TRAVEL — the nearest free spot is reserved and work
 *  starts after the walk (DECK.walkSpeed, capped at DECK.travelCapSec). With `spot` or `holeId` it is a PHYSICAL CLAIM:
 *  the spot must exist and be free and your deck position within claimTolFor(class) of it; you are at post at once. */
function setStation(game: Game, player: Player, ship: ServerShip, station: Station, spot?: number, holeId?: number): void {
  const me = ship.crew.find(c => c.playerId === player.id)!;
  const w = game.world, ob = w.offPost, now = game.now();
  const p = ensurePresence(w, ship, player.id, now);
  const physical = spot !== undefined || holeId !== undefined;
  // Already there (and holding it): nothing to do. A walker may re-claim their last station.
  if (me.station === station && p.atPost && (!physical || (holeId !== undefined ? p.holeId === holeId : p.spot === spot))) return;
  const claim = { spot, holeId };
  if (physical) {
    const chk = checkClaim(w, ship, player.id, station, claim, now);
    if (!chk.ok && chk.why !== 'taken') {
      game.error(player, chk.why === 'far' ? 'Too far from that spot — walk closer' : chk.why === 'no_hole' ? 'No such hole to patch' : 'No such spot');
      return;
    }
  }
  let displaced: typeof me | undefined;
  const spotHolder = physical ? holderOf(w, ship, station, claim, player.id) : null;
  if (humanRoom(ship, station, ob, player.id) <= 0 || spotHolder) {
    const helmsman = station === 'helm' && me.isCaptain ? ship.crew.find(c => c.station === 'helm' && c.playerId !== player.id && !ob.has(c.playerId)) : undefined;
    if (!helmsman) {
      // The client toasts station_full (ui/feed.ts) — no duplicate `error`.
      game.world.emit({ e: 'station_full', shipId: ship.id, playerId: player.id, station });
      return;
    }
    displaced = helmsman; // captain takes the wheel back
  }
  if (me.station === 'helm' && holdsSpot(w, player.id)) ship.steer = 0; // leaving the helm: rudder centers, sail stays
  // Release your old spot first (as before v4, the bumped helmsman may take the station you just left).
  me.station = station;
  Object.assign(p, { station, spot: null, holeId: null });
  if (displaced) {
    // The bumped helmsman walks to a free station (quick-travel from the wheel); their spot is free for the captain.
    displaced.station = freeStation(ship, ob, displaced.playerId);
    quickTravel(w, ship, displaced.playerId, displaced.station, now);
  }
  if (physical) {
    const chk = checkClaim(w, ship, player.id, station, claim, now);
    if (chk.ok) applyClaim(w, ship, player.id, station, claim, chk.at, now);
    else quickTravel(w, ship, player.id, station, now); // unreachable: the bumped helmsman freed the spot
  } else {
    quickTravel(w, ship, player.id, station, now);
  }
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
  forgetBorrowed(ship, station); // the captain's order is final: auto-fire never "returns" a sailor they placed
  if (n < want) {
    // Spot caps are toasted from station_full (ui/feed.ts); only the free-sailor limit needs the text error.
    if (spotCapped) game.world.emit({ e: 'station_full', shipId: ship.id, playerId: player.id, station });
    else game.error(player, `Assigned ${n} to ${station}: ${why}`);
  }
}

// ───────── Hull repair (spec §2) ─────────

/** Tell everyone aboard (crew chat from 'Ship', like joins and climb-backs). */
function crewNotice(game: Game, ship: ServerShip, text: string): void {
  for (const c of ship.crew) game.send(c.playerId, { t: 'chat', channel: 'crew', from: 'Ship', text });
}

function repairHull(game: Game, player: Player, ship: ServerShip, kind: RepairKind): void {
  const err = startHullRepair(game.world, ship, kind, player.id);
  if (err) { game.error(player, err); return; }
  const r = REPAIR[kind], job = ship.repairing!;
  const cost = [r.materials ? `${r.materials} materials` : '', r.kits ? `${r.kits} repair kit${r.kits === 1 ? '' : 's'}` : ''].filter(Boolean).join(' + ');
  const secs = Math.max(0.1, job.left * (1 - job.speedup));
  crewNotice(game, ship, `${player.profile.name} started a ${r.label.toLowerCase()} (${cost}): +${job.hull} hull in ${secs.toFixed(1)}s — hands at the repair station speed it up`);
}

/** World hook: a hull repair finished. */
export function onHullRepaired(game: Game, ship: ServerShip, done: RepairDone): void {
  const label = REPAIR[done.kind].label;
  crewNotice(game, ship, `${label} complete: hull +${Math.round(done.restored)}${done.sealedHole ? ', worst hole sealed' : ''}`);
}

/** Spec §4: NPC auto-shooting ON/OFF. Any crew member aboard (not overboard — ABOARD_ONLY) may flip it: it is a
 *  standing order to the gun crews, like manning a station, not a change of the NPC spread (assign_npc stays
 *  captain-only). Takes effect on the next tick (crewShots); every crewmate sees ShipPublic.autoFire and a notice. */
function setAutoFire(game: Game, player: Player, ship: ServerShip, on: boolean): void {
  if (ship.autoFire === on) return;
  ship.autoFire = on;
  const text = `Auto-fire ${on ? 'ON' : 'OFF'} (by ${player.profile.name})`;
  for (const c of ship.crew) game.send(c.playerId, { t: 'chat', channel: 'crew', from: 'Ship', text });
}

// ───────── Trading (GDD §8.3) ─────────

function merchantInRange(game: Game, player: Player, ship: ServerShip, merchantId: string) {
  // The village market at a pier: only a ship moored there can trade with it.
  if (merchantId.startsWith('dock_')) {
    const dm = game.world.marketOf(ship);
    if (!dm || dm.id !== merchantId) { game.sendTo(player, { t: 'trade_result', ok: false, message: 'Moor at the pier to trade with the village market' }); return null; }
    return dm;
  }
  const m = game.world.merchants.find(x => x.id === merchantId);
  if (!m) { game.sendTo(player, { t: 'trade_result', ok: false, message: 'No such merchant' }); return null; }
  const d2 = (m.x - ship.x) ** 2 + (m.z - ship.z) ** 2;
  if (d2 > MERCHANT.tradeRadius ** 2) { game.sendTo(player, { t: 'trade_result', ok: false, message: 'Sail closer to the merchant to trade' }); return null; }
  return m;
}

const ITEM_LABEL: Record<MerchantItem, string> = { ammo: 'ammo', food: 'food', materials: 'materials', repair_kit: 'repair kit' };

/** The village market's rates for the current sky; merchant ships keep the plain rates. */
function ratesFor(game: Game, merchantId: string): { buy: number; sell: number; label: string } {
  return merchantId.startsWith('dock_') ? marketRates(atmosphereAt(game.now())) : { buy: 1, sell: 1, label: '' };
}

function buy(game: Game, player: Player, ship: ServerShip, merchantId: string, item: MerchantItem, qty: number): void {
  const m = merchantInRange(game, player, ship, merchantId);
  if (!m) return;
  const rates = ratesFor(game, merchantId);
  const fail = (message: string) => game.sendTo(player, { t: 'trade_result', ok: false, message });
  const price = MERCHANT_PRICES[item];
  const cls = SHIP_CLASSES[ship.shipClass];
  let n = Math.min(qty, m.stock[item]);
  if (n <= 0) return fail(`The merchant is out of ${ITEM_LABEL[item]}`);
  switch (item) {
    // v4 Phase C: the ready rack is part of the same pool (rack is 0 while AMMO_RACK is off).
    case 'ammo': n = Math.min(n, Math.floor((ship.maxAmmo - (ship.ammo + ship.rack)) / price.amount)); if (n <= 0) return fail('Your magazine is full'); break;
    case 'food': n = Math.min(n, Math.floor((FISHING.foodStoreMax - ship.food) / price.amount)); if (n <= 0) return fail('Your food stores are full'); break;
    case 'materials': n = Math.min(n, Math.floor((cls.cargoCapacity - cargoUsed(ship.cargo)) / price.amount)); if (n <= 0) return fail('Your hold is full'); break;
    case 'repair_kit': break; // spec §2: kits are stored aboard (no hold space) and spent by an Overhaul
  }
  const cost = Math.ceil(n * price.price * rates.buy);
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
    case 'ammo': ship.ammo = Math.min(ship.maxAmmo - ship.rack, ship.ammo + units); break;
    case 'food': ship.food = Math.min(FISHING.foodStoreMax, ship.food + units); break;
    case 'materials': addCargo(ship.cargo, 'materials', units, cls.cargoCapacity); break;
    case 'repair_kit': ship.repairKits = (ship.repairKits ?? 0) + units; break;
  }
  const paid = fromBank > 0 ? (fromPurse > 0 ? ` (${fromPurse} from purse, ${fromBank} from your bank)` : ' (from your bank)') : '';
  const clamped = n < qty ? ` — only ${n} of ${qty} available/needed` : '';
  const stored = item === 'repair_kit' ? ` — stored aboard (${ship.repairKits} kit${ship.repairKits === 1 ? '' : 's'}; an Overhaul uses one)` : '';
  game.campaign.onTrade(ship, 'buy');
  game.sendTo(player, { t: 'trade_result', ok: true, message: `Bought ${units} ${ITEM_LABEL[item]} for ${cost} gold${paid}${clamped}${stored}${rates.label ? ` — ${rates.label}` : ''}` });
}

function sell(game: Game, player: Player, ship: ServerShip, merchantId: string, item: CargoKind, qty: number): void {
  if (!merchantInRange(game, player, ship, merchantId)) return;
  const rates = ratesFor(game, merchantId);
  const n = Math.min(qty, ship.cargo[item]);
  if (n <= 0) { game.sendTo(player, { t: 'trade_result', ok: false, message: `You have no ${item.replace('_', ' ')} to sell` }); return; }
  const value = Math.floor(merchantSellValue(item, n) * rates.sell);
  ship.cargo[item] -= n;
  ship.purse += value;
  game.campaign.onTrade(ship, 'sell');
  game.sendTo(player, { t: 'trade_result', ok: true, message: `Sold ${n} ${item.replace('_', ' ')} for ${value} gold (added to the ship's purse)${rates.label ? ` — ${rates.label}` : ''}` });
}

/** Perfect-centre SABOTAGE prizes: sell one for the offer rolled when it was taken. The prize leaves the list BEFORE
 *  the gold is paid, so a repeated / raced message finds nothing to sell. Gold goes to the ship's purse (like every
 *  merchant sale). */
function sellPrize(game: Game, player: Player, ship: ServerShip, merchantId: string, prizeId: string): void {
  if (!merchantInRange(game, player, ship, merchantId)) return;
  const list = player.profile.prizeShips ?? [];
  const i = list.findIndex(p => p.id === prizeId);
  if (i < 0) { game.sendTo(player, { t: 'trade_result', ok: false, message: 'That ship has already been sold' }); return; }
  const [prize] = list.splice(i, 1);
  player.profile.prizeShips = list;
  const prizeRates = ratesFor(game, merchantId);
  const prizeOffer = Math.floor(prize.offer * prizeRates.sell);
  ship.purse += prizeOffer;
  game.profileChanged(player);
  game.sendTo(player, { t: 'trade_result', ok: true, message: `Sold the captured ${SHIP_CLASSES[prize.shipClass].displayName} "${prize.name}" for ${prizeOffer} gold (added to the ship's purse)` });
}

/** world/seize.ts finished taking a ship: register it in the player's profile (online or not). */
export function onPrizeTaken(game: Game, playerId: string, prize: PrizeShip): void {
  const player = game.players.get(playerId);
  const profile = player?.profile ?? game.store.get(playerId);
  if (!profile) return;
  if (!Array.isArray(profile.prizeShips)) profile.prizeShips = [];
  if (profile.prizeShips.some(p => p.id === prize.id)) return;
  profile.prizeShips.push({ ...prize });
  if (player) game.profileChanged(player); else game.store.markDirty();
}

// ───────── Extraction (GDD §7) ─────────

function extract(game: Game, player: Player, ship: ServerShip): void {
  if (ship.captainId !== player.id) { game.error(player, 'Only the captain can extract'); return; }
  if (ship.seizeLock) { game.error(player, 'Wait for your boarding party to come back aboard'); return; }
  if (!game.world.inExtractZone(ship)) { game.error(player, 'You must be inside your harbor or an extraction zone'); return; }
  if (Math.abs(ship.speed) >= EXTRACTION.maxSpeed) { game.error(player, `Slow down below ${EXTRACTION.maxSpeed} m/s to extract`); return; }

  const now = game.now();
  // Campaign: judge the stage (and pay its reward) BEFORE the crew leave, so their profiles already hold it.
  const stageResult = game.campaign.onExtract(ship);
  const payout = extractionPayout(ship.purse, ship.cargo, ship.shipClass);
  const crew = [...ship.crew];
  const goldShares = splitLoot(payout.gold, crew.length);
  const bonusShares = splitLoot(payout.bonusGold, crew.length);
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
      shipClass: ship.shipClass, rewardMult: payout.rewardMult, bonusGold: bonusShares[i],
      ...(stageResult && c.playerId === ship.captainId ? { stage: stageResult } : {}),
    });
  });
  game.log(`${ship.id} extracted: ${payout.gold} gold (×${payout.rewardMult} ${ship.shipClass}), ${payout.materials} materials across ${crew.length} crew`);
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

/** Defeated crew lose their voyage cargo; the captured ship retains it for extraction by its new captain. */
export function onShipCaptured(game: Game, ship: ServerShip, byPlayerId: string): void {
  for (const c of [...ship.crew]) {
    removeSwimmer(game.world, c.playerId, true);
    const player = game.players.get(c.playerId);
    if (!player) continue;
    game.world.flushProgress(c.playerId);
    player.profile.stats.voyages++;
    game.endVoyage(player, { outcome: 'captured', goldBanked: 0, materialsBanked: 0,
      cargoLostValue: cargoValue(ship.cargo) + ship.purse,
      durationSec: Math.round((game.now() - player.voyageStartedAt) / 1000) });
  }
  game.send(byPlayerId, {t:'chat',channel:'crew',from:'Ship',text:'Ship captured! You are now captain. Use the helm to sail and fire.'});
}
