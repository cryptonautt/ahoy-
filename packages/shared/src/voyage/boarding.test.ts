import { describe, expect, it } from 'vitest';
import { emptyLandProgress } from '../mod/contract.js';
import { VOYAGE } from './config.js';
import { VOYAGE_CHAIN } from './chain.js';
import { activeChampionStep, boardCount, countPrize } from './boarding.js';

describe('boarding route past a champion', () => {
  const step = VOYAGE_CHAIN[0]!;
  it('only applies while a step is active with its champion still standing', () => {
    const p = emptyLandProgress();
    expect(activeChampionStep(p)).toBeUndefined();
    p.quests[step.quest] = 'active'; p.objectives[step.quest] = [0, 0];
    expect(activeChampionStep(p)).toBe(step);
    p.objectives[step.quest] = [1, 0];
    expect(activeChampionStep(p)).toBeUndefined();
  });
  it('counts seized prizes and defeats the fleet on the last one needed', () => {
    let flags: string[] = [];
    for (let i = 1; i < VOYAGE.boarding.prizesNeeded; i++) {
      const r = countPrize(flags, step); flags = r.flags;
      expect(r.n).toBe(i); expect(r.defeated).toBe(false);
    }
    const last = countPrize(flags, step);
    expect(last.defeated).toBe(true);
    expect(boardCount(last.flags, step.quest)).toBe(VOYAGE.boarding.prizesNeeded);
    expect(last.flags.filter(f => f.startsWith('board:')).length).toBe(1);   // one flag per quest, replaced not appended
  });
});
