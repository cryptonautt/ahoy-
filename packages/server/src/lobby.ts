// Lobby actions (GDD §15.1): faction choice, ammo packs, crafting, launch, join crew.
import {
  FACTIONS, HARBOR_POSITIONS, HARBOR_RADIUS, LOBBY, SHIP_CLASSES, NPC_CREW, canCraft, bindOf, bindPointById, islandById, VOYAGE,
  type ClientMessage,
} from '@ahoy/shared';
import type { Game, Player } from './game.js';
import { rand, randId } from './util.js';
import { capNpcAssignments, createShip, freeStation } from './world/ship.js';

/** Returns true if the message was a lobby message (handled, possibly with an error reply). */
export function handleLobbyMessage(game: Game, player: Player, msg: ClientMessage): boolean {
  switch (msg.t) {
    case 'choose_faction': chooseFaction(game, player, msg.faction); return true;
    case 'buy_ammo_pack': buyAmmoPacks(game, player, msg.count); return true;
    case 'craft_ship': craftShip(game, player, msg.shipClass); return true;
    case 'launch': launch(game, player, msg.shipClass, msg.npcCrew ?? 0, msg.shipDesign, msg.stage); return true;
    case 'campaign_ending': game.campaign.chooseEnding(player, msg.choice); return true;
    case 'join_crew': joinCrew(game, player, msg.shipId); return true;
    default: return false;
  }
}

function inLobby(game: Game, player: Player): boolean {
  if (game.shipOf(player)) { game.error(player, 'You are at sea'); return false; }
  return true;
}

function chooseFaction(game: Game, player: Player, faction: NonNullable<Player['profile']['faction']>): void {
  if (!inLobby(game, player)) return;
  if (player.profile.faction) { game.error(player, 'Faction already chosen for this war'); return; }
  player.profile.faction = faction;
  game.profileChanged(player);
  game.sendLobby(player);
  game.log(`${player.profile.name} joined ${FACTIONS[faction].displayName}`);
}

function buyAmmoPacks(game: Game, player: Player, count: number): void {
  if (!inLobby(game, player)) return;
  const p = player.profile;
  const room = LOBBY.maxAmmoPacksPerLaunch - p.ammoPacks;
  if (room <= 0) { game.error(player, `You can hold at most ${LOBBY.maxAmmoPacksPerLaunch} ammo packs`); return; }
  const n = Math.min(count, room);
  const cost = n * LOBBY.ammoPackPrice;
  if (p.gold < cost) { game.error(player, `Need ${cost} gold for ${n} ammo pack${n === 1 ? '' : 's'}`); return; }
  p.gold -= cost;
  p.ammoPacks += n;
  game.profileChanged(player);
}

function craftShip(game: Game, player: Player, shipClass: Parameters<typeof canCraft>[1]): void {
  if (!inLobby(game, player)) return;
  const p = player.profile;
  const why = canCraft(p, shipClass);
  if (why) { game.error(player, why); return; }
  const s = SHIP_CLASSES[shipClass];
  p.gold -= s.craftCostGold;
  p.materials -= s.craftCostMaterials;
  p.ownedShips.push(shipClass);
  game.profileChanged(player);
  game.log(`${p.name} crafted a ${s.displayName}`);
}

function launch(game: Game, player: Player, shipClass: Parameters<typeof canCraft>[1], npcCrew: number, shipDesign: import('@ahoy/shared').ShipDesignId = 'classic', stage?: number): void {
  if (!inLobby(game, player)) return;
  const p = player.profile;
  if (!p.faction) { game.error(player, 'Choose a faction first'); return; }
  if (stage !== undefined) { const why = game.campaign.canStart(player, stage); if (why) { game.error(player, why); return; } }
  if (!p.ownedShips.includes(shipClass)) { game.error(player, `You do not own a ${SHIP_CLASSES[shipClass].displayName}`); return; }
  const cls = SHIP_CLASSES[shipClass];
  if (!Number.isInteger(npcCrew) || npcCrew < 0 || npcCrew >= cls.crewCapacity) { game.error(player, 'Invalid NPC crew count'); return; }
  const hireCost = npcCrew * NPC_CREW.hireCost;
  if (p.gold < hireCost) { game.error(player, `Need ${hireCost} gold to hire NPC crew`); return; }
  const now = game.now();

  // Ammo: default magazine + lobby packs (up to maxAmmoPacksPerLaunch). Voyage magazine size grows with packs.
  const packs = Math.min(p.ammoPacks, LOBBY.maxAmmoPacksPerLaunch);
  p.ammoPacks -= packs;
  const maxAmmo = cls.maxAmmo + packs * LOBBY.ammoPackRounds;

  // Spawn just outside the harbor, facing open water (toward the world center).
  const h = HARBOR_POSITIONS[p.faction];
  const len = Math.hypot(h.x, h.z) || 1;
  const dx = -h.x / len, dz = -h.z / len;
  const out = HARBOR_RADIUS + 15 + rand(game.rng, 0, 15);
  const lat = rand(game.rng, -35, 35);
  // Campaign stages may start you out at sea (stage 1: pulled from the water), heading for your harbor.
  const stageStart = stage !== undefined ? game.campaign.startPoint(stage, p.faction) : null;
  // Home port (voyage loop): a player bound to an island lighthouse starts their voyage in the open sea off that island.
  const bind = stageStart ? undefined : bindPointById(bindOf(game.land.progress(player.id).flags));
  const bindIsle = bind ? islandById(bind.islandId) : undefined;
  const sx = stageStart ? stageStart.x : bind ? bind.seaX : h.x + dx * out + -dz * lat, sz = stageStart ? stageStart.z : bind ? bind.seaZ : h.z + dz * out + dx * lat;
  const ship = createShip({
    id: randId('s_', 4), name: `${p.name}'s ${cls.displayName}`, faction: p.faction, shipClass,
    x: sx, z: sz,
    heading: stageStart ? Math.atan2(h.x - sx, h.z - sz) : bind && bindIsle ? Math.atan2(sx - bindIsle.x, sz - bindIsle.z) : Math.atan2(dx, dz) + rand(game.rng, -0.15, 0.15),
    ammo: maxAmmo, maxAmmo, now, npcCrew, shipDesign,
  });
  p.gold -= hireCost;
  // Wright Tolliver's hull plating (voyage loop side quest): a permanent bonus on every ship this player launches.
  if (game.land.itemCount(player.id, 'hull_plating') > 0) { ship.maxHull = Math.round(ship.maxHull * (1 + VOYAGE.shipwright.hullBonusFrac)); ship.hull = ship.maxHull; }
  ship.captainId = player.id;
  ship.crew.push({ playerId: player.id, name: p.name, station: 'helm', isCaptain: true });
  game.world.addShip(ship);

  player.shipId = ship.id;
  player.voyageStartedAt = now;
  player.ackSeq = 0;
  game.profileChanged(player);
  game.sendTo(player, { t: 'voyage_start', shipId: ship.id, station: 'helm' });
  if (stage !== undefined) game.campaign.start(player, ship, stage);
  game.log(`${p.name} launched ${ship.id} (${cls.displayName}, ammo ${maxAmmo})`);
}

function joinCrew(game: Game, player: Player, shipId: string): void {
  if (!inLobby(game, player)) return;
  const p = player.profile;
  if (!p.faction) { game.error(player, 'Choose a faction first'); return; }
  const ship = game.world.ships.get(shipId);
  if (!ship || ship.sinking || ship.isNpc) { game.error(player, 'That ship is no longer at sea'); return; }
  if (ship.faction !== p.faction) { game.error(player, 'You can only crew ships of your own faction'); return; }
  if (ship.crew.length + ship.npcCrew >= ship.crewCapacity) { game.error(player, 'That ship has no free crew slots'); return; }
  if (ship.captainDisconnectedAt !== null) { game.error(player, 'That ship\'s captain is away'); return; }
  // v4 (spec §5.1): land on the first station with a free human spot (cannons → repair → bail → fishing); NPCs there make room.
  const station = freeStation(ship, game.world.offPost);
  ship.crew.push({ playerId: player.id, name: p.name, station, isCaptain: false });
  capNpcAssignments(ship, game.world.offPost);
  player.shipId = ship.id;
  player.voyageStartedAt = game.now();
  player.ackSeq = 0;
  game.sendTo(player, { t: 'voyage_start', shipId: ship.id, station });
  for (const c of ship.crew) if (c.playerId !== player.id) game.send(c.playerId, { t: 'chat', channel: 'crew', from: 'Ship', text: `${p.name} joined the crew` });
}
