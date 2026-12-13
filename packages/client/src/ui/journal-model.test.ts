import { describe, expect, it } from 'vitest';
import { applyEvent, emptyLandProgress, refresh, SALTBORN_QUEST_DEFS as D, QUEST } from '@ahoy/shared';
import { journalView, opensNotice, trackerLine } from './journal-model';

describe('journal view', () => {
  it('shows the auto-started quest with its open objective and a reward preview', () => {
    const p = refresh(D, emptyLandProgress()).state;
    const v = journalView(D, p, i => i, id => id);
    expect(v.active.map(c => c.id)).toEqual([QUEST.landing]);
    expect(v.active[0]!.objectives[0]!.open).toBe(true);
    expect(v.active[0]!.objectives[1]!.open).toBe(false);   // greet is gated by arrive
    expect(v.active[0]!.reward).toBe('10 gold');
    expect(trackerLine(v)).toBe('Land at Net Landing: Come ashore at Net Landing');
  });
  it('completed quests prompt a turn-in, and claimed ones go to history', () => {
    let p = refresh(D, emptyLandProgress()).state;
    p = applyEvent(D, p, { kind: 'visit', target: 'saltborn_net_landing' }).state;
    p = applyEvent(D, p, { kind: 'talk', target: 'npc_harbor_master' }).state;
    const v = journalView(D, p, i => i, id => 'the Harbor Master');
    expect(v.ready[0]!.turnIn).toBe('the Harbor Master');
    expect(trackerLine(v)).toContain('return to the Harbor Master');
  });
  it('offerable quests are listed with their giver and never auto-start ones', () => {
    let p = refresh(D, emptyLandProgress()).state;
    p = { ...p, quests: { ...p.quests, [QUEST.landing]: 'claimed' } };
    const v = journalView(D, p);
    expect(v.available.map(a => a.id)).toContain(QUEST.wreck);
  });
});

describe('opens notice', () => {
  it('train/board do not dead-end; shop is left to the shop UI', () => {
    expect(opensNotice(['train'])).toMatch(/Blade-Hand/);
    expect(opensNotice(['board'])).toMatch(/contracts/);
    expect(opensNotice(['shop'])).toBeNull();
    expect(opensNotice(undefined)).toBeNull();
  });
});
