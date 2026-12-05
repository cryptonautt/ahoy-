import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VoyageResult } from '@ahoy/shared';
import type { Game } from './game.js';
import type { PersistShape } from './profiles.js';
import type { Swimmer } from './world/swimmers.js';
import type { LandSnapshot } from './land-store.js';
import { normalizeShip, type ServerShip } from './world/ship.js';

interface Checkpoint {
  version: 1; profiles: PersistShape; ships: ServerShip[];
  players: { id: string; shipId: string | null; voyageStartedAt: number; pendingVoyageEnd: VoyageResult | null }[];
  swimmers: [string, Swimmer][];
  /** Optional: absent in checkpoints written before the island upgrade. */
  land?: LandSnapshot;
}
/** A single atomic checkpoint couples bank balances/tokens/war state with voyage
 * cargo, avoiding replay of an old hold against newer bank balances after crash.
 * profiles.json is a legacy/export copy; checkpoint.json wins on restart.
 * Contract assumption: ServerShip and optional world.swimmers values are plain
 * JSON data. NPC world content/projectiles regenerate; no offline simulation.
 * Restored captains get a fresh disconnect grace period and stopped ships. */
export class VoyagePersistence {
  private file: string | null;
  constructor(dataDir: string | null) { this.file = dataDir ? join(dataDir, 'checkpoint.json') : null; }
  save(game: Game): void {
    if (!this.file) return;
    const world = game.world;
    const data: Checkpoint = { version: 1, profiles: game.store.snapshot(),
      ships: [...game.world.ships.values()].filter(s => !s.isNpc && !s.sinking),
      players: [...game.players.values()].map(p => ({ id: p.id, shipId: p.shipId, voyageStartedAt: p.voyageStartedAt, pendingVoyageEnd: p.pendingVoyageEnd })),
      swimmers: [...world.swimmers.entries()],
      land: game.land.snapshot(),
    };
    mkdirSync(join(this.file, '..'), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(data), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
  restore(game: Game): void {
    if (!this.file || !existsSync(this.file)) return;
    // Fail startup on corrupt checkpoints: silently falling back can duplicate loot.
    const data = JSON.parse(readFileSync(this.file, 'utf8')) as Checkpoint;
    if (data.version !== 1 || !Array.isArray(data.ships) || !Array.isArray(data.players) || !data.profiles) throw new Error('Invalid voyage checkpoint');
    game.store.restoreSnapshot(data.profiles);
    game.land.restore(data.land);
    for (const ship of data.ships) {
      if (!ship.id || !Array.isArray(ship.crew) || !Number.isFinite(ship.x) || !Number.isFinite(ship.z)) throw new Error('Invalid persisted ship');
      ship.crew = ship.crew.filter(c => !!game.store.get(c.playerId));
      if (!ship.crew.length) continue;
      ship.sail = 0; ship.steer = 0; ship.speed = 0; ship.captainDisconnectedAt = game.now();
      // Older checkpoints may predate v2 ship fields (npcCrew, sabotage, …).
      game.world.addShip(normalizeShip(ship));
      for (const crew of ship.crew) {
        const row = data.players.find(p => p.id === crew.playerId);
        game.restorePlayer(game.store.get(crew.playerId)!, ship.id, row?.voyageStartedAt ?? ship.launchedAt);
      }
    }
    for (const row of data.players) {
      const profile = game.store.get(row.id);
      if (profile && row.pendingVoyageEnd && !game.players.has(row.id)) game.restorePlayer(profile, null, row.voyageStartedAt, row.pendingVoyageEnd);
    }
    const world = game.world;
    for (const [id, swimmer] of data.swimmers ?? []) if (game.players.get(id)?.shipId) {
      // Resume positions and loot, but never resume a held action or movement intent.
      swimmer.dir = { x: 0, z: 0 }; swimmer.action = null; swimmer.returning = false;
      // Saves from before the shark (spec §1) lack these fields.
      swimmer.overboardSec ??= 0; swimmer.sharkSeed ??= 0.5; swimmer.sharkBites ??= 0; swimmer.lastHit ??= null; swimmer.carriedGold ??= 0;
      swimmer.state.actionKey = null; swimmer.state.actionProgressSec = 0;
      world.swimmers.set(id, swimmer);
    }
  }
}
