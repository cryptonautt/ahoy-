import { describe, expect, it } from 'vitest';
import { LOBBY, WAR } from '../balance.js';
import { FACTION_IDS, type PlayerProfile } from '../types.js';
import { endWar, endWarForProfile, rankFactions, resolvePrizePool } from './war.js';
const scores = FACTION_IDS.map((faction, i) => ({ faction, score: (4 - i) * 100, players: i + 1 }));
const profile: PlayerProfile = { id: 'p', name: 'Captain', faction: 'tide_reavers', gold: 1234, seaShards: 50, materials: 30, ammoPacks: 3, ownedShips: ['light_skiff', 'coastal_cutter'], reputation: 99, xp: 500, skills: { sailing: 100, gunnery: 100, boarding: 100, fishing: 100, repair: 100 }, account: 'captain', tutorialDone: true, look: 12345, stats: { voyages: 8, extractions: 3, sinks: 2, shipsSunk: 1, goldEarned: 999 } };
describe('war settlement', () => {
  it('ranks descending with canonical tie breaks without mutating', () => {
    const input = scores.map(s => ({ ...s, score: 10 })).reverse(), original = structuredClone(input);
    expect(rankFactions(input).map(s => s.faction)).toEqual(FACTION_IDS);
    expect(input).toEqual(original); expect(rankFactions([...scores].reverse())).toEqual(scores);
  });
  it('allocates default bonus plus score share to all factions', () => {
    expect(resolvePrizePool(1000, scores)).toEqual({ tide_reavers: 520, ember_fleet: 240, saltborn: 160, stormcallers: 80 });
    expect(resolvePrizePool(100, scores, { topBonusShare: 1 }).tide_reavers).toBe(100);
    expect(resolvePrizePool(100, scores, { topBonusShare: 0 }).tide_reavers).toBe(40);
  });
  it('resolves rounding ties by rank and handles no scores', () => {
    const zero = scores.map(s => ({ ...s, score: 0 }));
    expect(Object.values(resolvePrizePool(7, zero))).toEqual([3, 2, 1, 1]);
    expect(Object.values(resolvePrizePool(0, []))).toEqual([0, 0, 0, 0]);
    expect(() => resolvePrizePool(1, [])).toThrow();
    expect(resolvePrizePool(17, scores.slice(2, 3)).saltborn).toBe(17);
  });
  it('conserves coins across pools, weights and share settings, including safe integer limit', () => {
    for (const pool of [0, 1, 2, 7, 99, 1000, Number.MAX_SAFE_INTEGER]) for (const share of [0, 0.2, 0.3333, 1]) for (const weight of [0, 1, 999999]) {
      const a = resolvePrizePool(pool, scores.map((s, i) => ({ ...s, score: i * weight })), { topBonusShare: share });
      expect(Object.values(a).reduce((n, v) => n + BigInt(v), 0n)).toBe(BigInt(pool));
      expect(Object.values(a).every(v => Number.isSafeInteger(v) && v >= 0)).toBe(true);
    }
  });
  it.each([-1, 0.5, Infinity, NaN])('rejects invalid integer data %s', value => {
    expect(() => resolvePrizePool(value, scores)).toThrow();
    expect(() => rankFactions([{ ...scores[0]!, score: value }])).toThrow();
  });
  it('rejects duplicate factions, invalid shares and conversion rates', () => {
    expect(() => rankFactions([scores[0]!, scores[0]!])).toThrow();
    for (const topBonusShare of [-1, 2, NaN, 0.123456]) expect(() => resolvePrizePool(10, scores, { topBonusShare })).toThrow();
    for (const rate of [0, -1, Infinity, 1.5]) expect(() => endWarForProfile(profile, rate)).toThrow();
  });
  it('preserves identity and permanent shards, resets every seasonal field and returns independent copies', () => {
    const before = structuredClone(profile), result = endWarForProfile(profile);
    expect(result.profile).toEqual({ id: profile.id, name: profile.name, seaShards: 50 + Math.floor(1234 / WAR.goldToShardRate), gold: LOBBY.startingGold, xp: 0, skills: { sailing: 0, gunnery: 0, boarding: 0, fishing: 0, repair: 0 }, account: 'captain', tutorialDone: true, look: 12345, faction: null, materials: 0, ammoPacks: 0, reputation: 0, ownedShips: ['light_skiff'], stats: { voyages: 0, extractions: 0, sinks: 0, shipsSunk: 0, goldEarned: 0 }, prizeShips: [] });
    expect(result.summary.goldConverted + result.summary.goldRemainderDiscarded).toBe(profile.gold);
    expect(result.summary.previousStats).toEqual(profile.stats);
    result.profile.ownedShips.push('sovereign'); result.summary.previousStats.voyages = 100;
    expect(profile).toEqual(before);
  });
  it('supports custom conversion, zero gold and already unaligned players', () => {
    expect(endWarForProfile(profile, 10).summary.shardsGained).toBe(123);
    const result = endWarForProfile({ ...profile, gold: 0, faction: null });
    expect(result.profile.seaShards).toBe(50); expect(result.summary.shardsGained).toBe(0);
    expect(() => endWarForProfile({ ...profile, seaShards: Number.MAX_SAFE_INTEGER })).toThrow();
  });
  it('settles multiple players without duplicating faction prizes as personal awards', () => {
    const result = endWar([profile, { ...profile, id: 'p2', faction: 'saltborn' }], [...scores].reverse(), 1000);
    expect(result.ranking).toEqual(scores); expect(result.summaries.map(s => s.playerId)).toEqual(['p', 'p2']);
    expect(result.profiles.every(p => p.gold === LOBBY.startingGold && p.seaShards === 62)).toBe(true);
    expect(Object.values(result.prizeAllocation).reduce((a, b) => a + b, 0)).toBe(1000);
    expect(() => endWar([profile, profile], scores, 0)).toThrow();
    expect(endWar([], [], 0).profiles).toEqual([]);
  });
});
