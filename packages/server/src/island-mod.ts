// Integration host for the island upgrade (lead). Owns the QuestService, CombatSystem and merchant stock, and is the ONLY
// place that connects them to Game (players, swimmers, profiles, LandStore). Game calls: onJoin / onLeave / handle / step.
import {
  COMBAT_C2S_TYPES, ISLANDS_C2S_TYPES, QUEST_C2S_TYPES, islandNear, playerLevel, rollLoot, saltbornLayout, makeRng,
  type ClientMessage, type ServerMessage,
} from '@ahoy/shared';
import type { Game, Player } from './game.js';
import { CombatSystem, worldCombatHost } from './combat.js';
import { QuestService } from './quests.js';
import { handleMerchantMsg, type StockState } from './islands-mod/merchant-handler.js';

const has = (list: readonly string[], t: string) => list.includes(t);

export class IslandMod {
  readonly quests: QuestService;
  readonly combat: CombatSystem;
  private readonly stock: StockState = new Map();
  private readonly lootRng = makeRng(0x1510);
  /** encounter id -> enemy ids still alive (not persisted: encounters re-arm on restart unless cleared). */
  private readonly alive = new Map<string, Set<string>>();
  private readonly encounterOf = new Map<string, string>();

  constructor(private readonly game: Game) {
    this.quests = new QuestService({
      progress: pid => game.land.progress(pid),
      setProgress: (pid, p) => game.land.setProgress(pid, p),
      pos: pid => { const sw = game.world.swimmers.get(pid); return sw && sw.ashore && sw.state.phase !== 'dead' ? { x: sw.state.x, z: sw.state.z } : null; },
      addGold: (pid, n) => { const pl = game.players.get(pid); if (pl && n > 0) { pl.profile.gold += Math.floor(n); game.profileChanged(pl); } },
      world: game.land.world,
      now: () => game.now(),
      send: (pid, msg) => game.send(pid, msg),
      broadcast: msg => { for (const pl of game.players.values()) game.sendTo(pl, msg); },
    });
    this.combat = new CombatSystem(worldCombatHost(game.world, game.land));
    this.armEncounters();
  }

  /** Spawn each Saltborn encounter's enemies unless that encounter was already cleared. */
  private armEncounters(): void {
    for (const enc of saltbornLayout().encounters) {
      if (this.game.land.world.clearedEncounters.includes(enc.id)) continue;
      const ids = new Set<string>();
      enc.spawns.forEach((s, i) => {
        const id = `${enc.id}:${i}`;
        this.combat.spawn({ id, archetype: s.archetype, x: s.x, z: s.z });
        ids.add(id); this.encounterOf.set(id, enc.id);
      });
      this.alive.set(enc.id, ids);
    }
  }

  onJoin(player: Player): void { this.quests.onJoin(player.id); }
  onLeave(player: Player): void { this.combat.forget(player.id); }

  /** Returns true when the message belonged to the island upgrade (handled or refused). */
  handle(player: Player, msg: ClientMessage): boolean {
    const t = msg.t as string;
    if (has(QUEST_C2S_TYPES, t)) { this.quests.handle(player.id, msg as never); return true; }
    if (has(COMBAT_C2S_TYPES, t)) {
      const res = this.combat.handle(player.id, msg as never);
      this.game.sendTo(player, res);
      const st = this.combat.status(player.id);
      if (st) this.game.sendTo(player, st);
      return true;
    }
    if (has(ISLANDS_C2S_TYPES, t)) { this.merchant(player, msg as never); return true; }
    return false;
  }

  private merchant(player: Player, msg: Parameters<typeof handleMerchantMsg>[0]): void {
    const sw = this.game.world.swimmers.get(player.id);
    // Merchants are on islands: you must be standing ashore (not aboard, swimming or dead).
    const here = sw && sw.ashore && sw.state.phase !== 'dead' ? islandNear(sw.state.x, sw.state.z, 1.2) : null;
    const prof = player.profile;
    const { reply, facts } = handleMerchantMsg(msg, {
      gold: prof.gold, materials: prof.materials, level: playerLevel(prof.xp), reputation: prof.reputation,
      land: this.game.land.progress(player.id), nearIsland: here?.id ?? null,
    }, this.stock);
    if (reply.t === 'isl_tx' && reply.ok) {
      prof.gold = facts.gold; prof.materials = facts.materials;
      this.game.land.setProgress(player.id, facts.land);
      this.game.profileChanged(player);
    }
    this.game.sendTo(player, reply);
  }

  /** Run after stepSwimmers each tick. */
  step(dt: number): void {
    const events = this.combat.step(dt);
    if (!events.length && !this.combat.enemyCount()) return;
    for (const e of events) {
      if (e.t === 'combat_enemy_died') this.onEnemyDied(e);
      for (const pl of this.game.players.values()) if (pl.conn && this.nearEvent(pl.id, e)) this.game.sendTo(pl, e);
    }
  }

  private nearEvent(pid: string, e: object): boolean {
    const sw = this.game.world.swimmers.get(pid); if (!sw) return false;
    const { x, z } = e as { x?: number; z?: number };
    return x === undefined || z === undefined || Math.hypot(sw.state.x - x, sw.state.z - z) < 90;
  }

  private onEnemyDied(e: { enemyId: string; lootTable: string; killerId: string | null }): void {
    const killer = e.killerId;
    if (killer && this.game.players.has(killer)) {
      // Loot is rolled server-side and granted through the quest engine, which updates LandProgress.items and any
      // 'collect' objective. A dead enemy emits one died event, so a drop cannot be granted twice.
      for (const d of rollLoot(e.lootTable, () => this.lootRng())) if (d.qty > 0) this.quests.grant(killer, d.item, d.qty);
      this.quests.report(killer, { kind: 'kill', target: e.enemyId.split(':')[0] });
    }
    const enc = this.encounterOf.get(e.enemyId);
    const left = enc ? this.alive.get(enc) : undefined;
    if (enc && left) {
      left.delete(e.enemyId);
      if (left.size === 0) {
        const def = saltbornLayout().encounters.find(x => x.id === enc);
        this.alive.delete(enc);
        if (killer) this.quests.encounterCleared(killer, enc, def?.flag);
      }
    }
  }

  /** Per-snapshot interest view for an ashore player. */
  enemiesFor(pid: string): ServerMessage | null {
    const sw = this.game.world.swimmers.get(pid);
    if (!sw || !sw.ashore) return null;
    const enemies = this.combat.views({ x: sw.state.x, z: sw.state.z });
    return enemies.length ? { t: 'combat_enemies', enemies } : null;
  }
}
