// Server-authoritative per-player land progression + shared island world state.
// Kept beside (not inside) PlayerProfile so old saves load unchanged.
import { emptyLandProgress, withStarterGear, emptyIslandWorldState, type IslandWorldState, type ItemId, type LandProgress, type RewardBundle, type WorldFlagId } from '@ahoy/shared';

export interface LandSnapshot { version: 1; players: Record<string, LandProgress>; world: IslandWorldState }
export type GrantResult = { ok: true } | { ok: false; reason: 'duplicate' | 'invalid' };

const MAX_STACK = 9999;
export class LandStore {
  private players = new Map<string, LandProgress>();
  world: IslandWorldState = emptyIslandWorldState();

  progress(playerId: string): LandProgress {
    let p = this.players.get(playerId);
    if (!p) { p = emptyLandProgress(); this.players.set(playerId, p); }
    // Default gear (Old Rusty Sword, Old Rifle, a few rounds): new players and old saves get it once, on first access.
    const g = withStarterGear(p);
    if (g !== p) { p = g; this.players.set(playerId, p); }
    return p;
  }
  /** Replace a player's progress (used by pure-engine hosts that return a new state). */
  setProgress(playerId: string, p: LandProgress): void { this.players.set(playerId, p); }
  has(playerId: string): boolean { return this.players.has(playerId); }
  itemCount(playerId: string, item: ItemId): number { return this.progress(playerId).items[item] ?? 0; }

  /** Grant a reward at most once per (player, rewardId). Rejects bad quantities; never partially applies. */
  grant(playerId: string, rewardId: string, reward: RewardBundle): GrantResult {
    const p = this.progress(playerId);
    if (p.claimedRewards.includes(rewardId)) return { ok: false, reason: 'duplicate' };
    for (const s of reward.items ?? []) {
      if (!s.item || !Number.isInteger(s.qty) || s.qty <= 0) return { ok: false, reason: 'invalid' };
    }
    for (const s of reward.items ?? []) p.items[s.item] = Math.min(MAX_STACK, (p.items[s.item] ?? 0) + s.qty);
    for (const f of reward.flags ?? []) if (!p.flags.includes(f)) p.flags.push(f);
    p.claimedRewards.push(rewardId);
    return { ok: true };
  }
  /** Atomic spend: all-or-nothing, used by merchants/upgrades. */
  spend(playerId: string, cost: { item: ItemId; qty: number }[]): boolean {
    const p = this.progress(playerId);
    if (cost.some(c => !Number.isInteger(c.qty) || c.qty <= 0 || (p.items[c.item] ?? 0) < c.qty)) return false;
    for (const c of cost) { p.items[c.item] -= c.qty; if (p.items[c.item] === 0) delete p.items[c.item]; }
    return true;
  }
  setWorldFlag(flag: WorldFlagId): boolean {
    if (this.world.flags.includes(flag)) return false;
    this.world.flags.push(flag); return true;
  }
  hasWorldFlag(flag: WorldFlagId): boolean { return this.world.flags.includes(flag); }

  snapshot(): LandSnapshot {
    return { version: 1, players: Object.fromEntries(this.players), world: this.world };
  }
  /** Tolerant restore: missing/old data yields empty state, malformed rows are skipped. */
  restore(data: Partial<LandSnapshot> | undefined | null): void {
    this.players.clear(); this.world = emptyIslandWorldState();
    if (!data || data.version !== 1) return;
    for (const [id, raw] of Object.entries(data.players ?? {})) {
      if (!raw || raw.version !== 1) continue;
      this.players.set(id, { ...emptyLandProgress(), ...raw });
    }
    if (data.world?.version === 1) this.world = { ...emptyIslandWorldState(), ...data.world };
  }
}
