import { emptyCargo, endWar, extractionPayout, splitLoot, WAR, type CargoKind } from '@ahoy/shared';
import type { Game } from './game.js';

/** Scheduled ceasefire: bank every surviving player ship at full extraction
 * value, including loot held by its swimmers. No sinking penalties. Personal
 * payouts convert to shards; faction treasury awards remain in war history.
 * A downtime crossing many wars resolves once, then starts a fresh full war. */
export function settleWarIfDue(game: Game): boolean {
  const now = game.now();
  if (now < game.store.warInfo().endsAt) return false;
  for (const player of game.players.values()) {
    const you = game.world.youState(player.id);
    const ship = game.shipOf(player);
    if (you?.swimmer && ship) {
      for (const kind of Object.keys(you.swimmer.carried) as CargoKind[]) ship.cargo[kind] += you.swimmer.carried[kind];
      const swimmer = game.world.swimmers.get(player.id);
      if (swimmer) { swimmer.state.carried = emptyCargo(); ship.purse += swimmer.carriedGold; swimmer.carriedGold = 0; }
    }
  }
  for (const ship of [...game.world.ships.values()]) {
    if (ship.isNpc || ship.sinking) continue;
    const crew = ship.crew.map(c => game.players.get(c.playerId)).filter(p => p !== undefined);
    const payout = extractionPayout(ship.purse, ship.cargo, ship.shipClass);
    const gold = splitLoot(payout.gold, crew.length), materials = splitLoot(payout.materials, crew.length);
    const bonus = splitLoot(payout.bonusGold, crew.length);
    if (ship.faction !== 'npc') game.store.addScore(ship.faction, payout.gold * WAR.scorePerExtractedGold);
    crew.forEach((player, i) => {
      player.profile.gold += gold[i]; player.profile.materials += materials[i];
      player.profile.stats.voyages++; player.profile.stats.extractions++; player.profile.stats.goldEarned += gold[i];
      game.endVoyage(player, { outcome: 'extracted', goldBanked: gold[i], materialsBanked: materials[i], cargoLostValue: 0, durationSec: Math.max(0, Math.round((now - player.voyageStartedAt) / 1000)), shipClass: ship.shipClass, rewardMult: payout.rewardMult, bonusGold: bonus[i] });
    });
    game.world.removeShip(ship);
  }
  const old = game.store.warInfo();
  const result = endWar(game.store.all(), old.scores, old.prizePool);
  game.store.replaceProfiles(result.profiles);
  game.store.startNextWar({ warNumber: old.warNumber, endedAt: now, ranking: result.ranking, prizes: result.prizeAllocation }, now);
  game.clearVoyageTransients();
  const summaries = new Map(result.summaries.map(s => [s.playerId, s]));
  for (const player of game.players.values()) {
    player.profile = game.store.get(player.id)!;
    player.shipId = null;
    game.sendTo(player, { t: 'war_ended', warNumber: old.warNumber, ranking: result.ranking, prizes: result.prizeAllocation, summary: summaries.get(player.id)!, war: game.store.warInfo(), profile: structuredClone(player.profile) });
    game.sendLobby(player);
  }
  game.saveState();
  game.log(`War ${old.warNumber} settled; war ${game.store.warNumber} started`);
  return true;
}
