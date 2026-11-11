/** War settlement is pure: faction prizes are treasury allocations, not automatic
 * player awards. Callers decide how to distribute them; this avoids duplicating
 * a prize per member or silently converting the prize into personal Sea Shards. */
import { emptySkills } from './progression.js';
import { LOBBY, WAR } from '../balance.js';
import { FACTION_IDS, type FactionId, type FactionScore, type PlayerProfile } from '../types.js';

export const PRIZE_POOL_CONFIG = { topBonusShare: 0.2 } as const;
export interface PrizePoolOptions { topBonusShare?: number }
export type PrizeAllocation = Record<FactionId, number>;
function integer(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a nonnegative safe integer`);
}
/** Descending score, then canonical FACTION_IDS order (independent of input order).
 * Duplicate factions are rejected. Missing factions are not invented. */
export function rankFactions(scores: readonly FactionScore[]): FactionScore[] {
  const seen = new Set<FactionId>();
  for (const row of scores) {
    integer(row.score, 'score'); integer(row.players, 'players');
    if (!FACTION_IDS.includes(row.faction) || seen.has(row.faction)) throw new Error('Invalid or duplicate faction');
    seen.add(row.faction);
  }
  return scores.map(s => ({ ...s })).sort((a, b) => b.score - a.score || FACTION_IDS.indexOf(a.faction) - FACTION_IDS.indexOf(b.faction));
}
/** Floor 20% to the winner by default; allocate the remainder among ALL ranked
 * factions by score. All-zero scores use equal weights. Largest remainders win
 * leftover coins, ties follow ranking. Share precision is one basis point.
 * BigInt arithmetic conserves even MAX_SAFE_INTEGER pools exactly. */
export function resolvePrizePool(totalPool: number, ranking: readonly FactionScore[], opts: PrizePoolOptions = {}): PrizeAllocation {
  integer(totalPool, 'totalPool');
  rankFactions(ranking); // validate without reordering the caller's ranking
  const share = opts.topBonusShare ?? PRIZE_POOL_CONFIG.topBonusShare;
  const bps = Math.round(share * 10000);
  if (!Number.isFinite(share) || share < 0 || share > 1 || Math.abs(share * 10000 - bps) > 1e-8) throw new RangeError('Bonus share must be 0..1 in basis-point increments');
  const allocation: PrizeAllocation = { tide_reavers: 0, ember_fleet: 0, saltborn: 0, stormcallers: 0 };
  if (!ranking.length) {
    if (totalPool) throw new Error('Cannot allocate a positive pool without factions');
    return allocation;
  }
  const bonus = BigInt(totalPool) * BigInt(bps) / 10000n;
  const rest = BigInt(totalPool) - bonus;
  const sum = ranking.reduce((n, row) => n + BigInt(row.score), 0n);
  const denominator = sum || BigInt(ranking.length);
  const portions = ranking.map((row, index) => {
    const numerator = rest * (sum ? BigInt(row.score) : 1n);
    return { faction: row.faction, index, coins: numerator / denominator, remainder: numerator % denominator };
  });
  let leftover = rest - portions.reduce((n, row) => n + row.coins, 0n);
  for (const row of [...portions].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1)) {
    if (leftover <= 0n) break;
    row.coins++; leftover--;
  }
  for (const row of portions) allocation[row.faction] = Number(row.coins);
  allocation[ranking[0]!.faction] += Number(bonus);
  return allocation;
}
export interface WarSummary {
  playerId: string; previousFaction: FactionId | null; goldConverted: number;
  shardsGained: number; goldRemainderDiscarded: number; seaShardsTotal: number;
  newWarGold: number; materialsReset: number; previousStats: PlayerProfile['stats'];
}
export function endWarForProfile(profile: PlayerProfile, conversionRate = WAR.goldToShardRate): { profile: PlayerProfile; summary: WarSummary } {
  integer(profile.gold, 'gold'); integer(profile.seaShards, 'seaShards'); integer(conversionRate, 'conversionRate');
  if (!conversionRate) throw new RangeError('conversionRate must be positive');
  const shardsGained = Math.floor(profile.gold / conversionRate);
  integer(profile.seaShards + shardsGained, 'resulting seaShards');
  const next: PlayerProfile = {
    ...profile, seaShards: profile.seaShards + shardsGained, gold: LOBBY.startingGold,
    xp: 0, skills: emptySkills(), faction: null, ownedShips: ['light_skiff'], materials: 0, ammoPacks: 0, reputation: 0,
    stats: { voyages: 0, extractions: 0, sinks: 0, shipsSunk: 0, goldEarned: 0 },
    // Unsold prize ships are war-time gold value: they reset with the gold.
    prizeShips: [],
  };
  return { profile: next, summary: {
    playerId: profile.id, previousFaction: profile.faction, goldConverted: shardsGained * conversionRate,
    shardsGained, goldRemainderDiscarded: profile.gold % conversionRate, seaShardsTotal: next.seaShards,
    newWarGold: next.gold, materialsReset: profile.materials, previousStats: { ...profile.stats },
  } };
}
/** Apply once per war transaction; persistence/idempotency belongs to the caller. */
export function endWar(profiles: readonly PlayerProfile[], scores: readonly FactionScore[], totalPool: number) {
  if (new Set(profiles.map(p => p.id)).size !== profiles.length) throw new Error('Duplicate player identity');
  const ranking = rankFactions(scores);
  const prizeAllocation = resolvePrizePool(totalPool, ranking);
  const settlements = profiles.map(p => endWarForProfile(p));
  return { profiles: settlements.map(s => s.profile), ranking, prizeAllocation, summaries: settlements.map(s => s.summary) };
}
