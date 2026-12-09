// Second route through a chain step: instead of fighting the champion ashore, the player may break the faction's fleet at sea.
// NPC hulls carry no faction, so the rule is faction-agnostic: every NPC ship seized while a chain step is active counts toward
// that step, and the VOYAGE.boarding.prizesNeeded-th counts as the champion yielding. The counter rides LandProgress.flags.
import type { LandProgress } from '../mod/contract.js';
import { VOYAGE } from './config.js';
import { VOYAGE_CHAIN, type ChainStep } from './chain.js';

export const BOARD_PREFIX = 'board:';
const keyOf = (quest: string): string => `${BOARD_PREFIX}${quest}:`;

/** Prizes counted so far for this step's quest. */
export function boardCount(flags: readonly string[], quest: string): number {
  const f = flags.find(x => x.startsWith(keyOf(quest)));
  return f ? Math.max(0, Number(f.slice(keyOf(quest).length)) || 0) : 0;
}
export const withBoardCount = (flags: readonly string[], quest: string, n: number): string[] =>
  [...flags.filter(x => !x.startsWith(keyOf(quest))), `${keyOf(quest)}${n}`];

/** The chain step the player is working on whose champion is still standing (quest active, champion objective open). */
export function activeChampionStep(p: Pick<LandProgress, 'quests' | 'objectives'>): ChainStep | undefined {
  return VOYAGE_CHAIN.find(s => p.quests[s.quest] === 'active' && (p.objectives[s.quest]?.[0] ?? 0) < 1);
}

/** Counts one seized prize. `defeated` is true on the seizure that reaches the target. */
export function countPrize(flags: readonly string[], step: ChainStep): { flags: string[]; n: number; defeated: boolean } {
  const n = boardCount(flags, step.quest) + 1;
  return { flags: withBoardCount(flags, step.quest, n), n, defeated: n >= VOYAGE.boarding.prizesNeeded };
}
