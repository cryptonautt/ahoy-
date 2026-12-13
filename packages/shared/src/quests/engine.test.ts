import { describe, expect, it } from 'vitest';
import { emptyLandProgress } from '../mod/contract.js';
import { acceptQuest, abandonQuest, applyEvent, claimQuest, grantItem, indexQuests, markMet, questStatus, refresh, hasMet } from './engine.js';
import type { QuestDef } from './types.js';

const A: QuestDef = {
  id: 'q_a', name: 'A', summary: '', giver: 'npc_x', objectives: [
    { id: 'o1', kind: 'search', target: 'crate1', text: '' },
    { id: 'o2', kind: 'collect', target: 'scrap', count: 2, text: '' },
    { id: 'o3', kind: 'visit', target: 'z', optional: true, text: '' },
    { id: 'o4', kind: 'return', target: 'npc_x', after: ['o1', 'o2'], text: '' },
  ], rewards: { gold: 50, items: [{ item: 'pearl', qty: 1 }], flags: ['flag_r'] }, worldChanges: ['flag_world'],
};
const B: QuestDef = { id: 'q_b', name: 'B', summary: '', prerequisites: { quests: ['q_a'] }, objectives: [{ id: 'x', kind: 'talk', target: 'npc_y', text: '' }], rewards: { gold: 5 } };
const AUTO: QuestDef = { id: 'q_auto', name: 'Auto', summary: '', autoStart: true, objectives: [{ id: 'v', kind: 'visit', target: 'landing', text: '' }], rewards: {} };
const defs = indexQuests([A, B, AUTO]);

function finishA() {
  let s = acceptQuest(defs, emptyLandProgress(), 'q_a').state;
  s = applyEvent(defs, s, { kind: 'search', target: 'crate1' }).state;
  s = grantItem(defs, s, 'scrap', 2).state;
  return applyEvent(defs, s, { kind: 'return', target: 'npc_x' }).state;
}

describe('quest engine', () => {
  it('unmet prerequisites stay unavailable and cannot be accepted', () => {
    const p = emptyLandProgress();
    expect(questStatus(defs, p, 'q_b')).toBe('unavailable');
    const r = acceptQuest(defs, p, 'q_b');
    expect(r.state).toBe(p);
    expect(r.effects[0]).toMatchObject({ t: 'rejected' });
  });
  it('objectives with `after` ignore events until open, in any order for the rest', () => {
    let s = acceptQuest(defs, emptyLandProgress(), 'q_a').state;
    s = applyEvent(defs, s, { kind: 'return', target: 'npc_x' }).state;       // too early: ignored
    expect(s.objectives.q_a![3]).toBe(0);
    s = grantItem(defs, s, 'scrap', 1).state;                                 // out of order is fine
    s = applyEvent(defs, s, { kind: 'search', target: 'crate1' }).state;
    s = grantItem(defs, s, 'scrap', 1).state;
    s = applyEvent(defs, s, { kind: 'return', target: 'npc_x' }).state;
    expect(s.quests.q_a).toBe('completed');
  });
  it('optional objectives do not block and may be skipped or done early', () => {
    expect(finishA().quests.q_a).toBe('completed');
    let s = acceptQuest(defs, emptyLandProgress(), 'q_a').state;
    s = applyEvent(defs, s, { kind: 'visit', target: 'z' }).state;
    expect(s.objectives.q_a![2]).toBe(1);
    expect(s.quests.q_a).toBe('active');
  });
  it('items held before accepting count toward collect objectives', () => {
    let s = grantItem(defs, emptyLandProgress(), 'scrap', 5).state;
    s = acceptQuest(defs, s, 'q_a').state;
    expect(s.objectives.q_a![1]).toBe(2);
  });
  it('claiming twice grants one reward; flags set exactly once', () => {
    const done = finishA();
    const c1 = claimQuest(defs, done, 'q_a');
    expect(c1.effects.filter(e => e.t === 'gold')).toEqual([{ t: 'gold', amount: 50 }]);
    expect(c1.effects.filter(e => e.t === 'flag').map(e => (e as { flag: string }).flag).sort()).toEqual(['flag_r', 'flag_world']);
    expect(c1.state.items.pearl).toBe(1);
    const c2 = claimQuest(defs, c1.state, 'q_a');
    expect(c2.effects).toEqual([{ t: 'rejected', reason: 'already claimed' }]);
    expect(c2.state).toBe(c1.state);
    expect(c1.state.flags.filter(f => f === 'flag_world')).toHaveLength(1);
  });
  it('talking to the giver / re-accepting after claim does not restart the quest', () => {
    const c = claimQuest(defs, finishA(), 'q_a').state;
    expect(acceptQuest(defs, c, 'q_a').effects[0]).toMatchObject({ t: 'rejected' });
    const t = applyEvent(defs, c, { kind: 'talk', target: 'npc_x' }).state;
    expect(t.quests.q_a).toBe('claimed');
    expect(claimQuest(defs, t, 'q_a').effects[0]).toMatchObject({ t: 'rejected' });
  });
  it('claiming an unfinished quest is rejected', () => {
    const s = acceptQuest(defs, emptyLandProgress(), 'q_a').state;
    expect(claimQuest(defs, s, 'q_a').effects[0]).toMatchObject({ t: 'rejected' });
  });
  it('claimed prerequisite makes the follow-up available', () => {
    const c = claimQuest(defs, finishA(), 'q_a').state;
    expect(questStatus(defs, c, 'q_b')).toBe('available');
  });
  it('autoStart quests begin on refresh, once', () => {
    const r = refresh(defs, emptyLandProgress());
    expect(r.state.quests.q_auto).toBe('active');
    expect(refresh(defs, r.state).effects).toEqual([]);
  });
  it('deliver consumes items and is capped at the needed count', () => {
    const d = indexQuests([{ id: 'q_d', name: 'D', summary: '', objectives: [{ id: 'd', kind: 'deliver', target: 'plank', count: 3, text: '' }], rewards: {} }]);
    let s = acceptQuest(d, emptyLandProgress(), 'q_d').state;
    s = applyEvent(d, s, { kind: 'deliver', target: 'plank', qty: 3 }).state;   // holds none
    expect(s.quests.q_d).toBe('active');
    s = grantItem(d, s, 'plank', 5).state;
    s = applyEvent(d, s, { kind: 'deliver', target: 'plank', qty: 5 }).state;
    expect(s.items.plank).toBe(2);
    expect(s.quests.q_d).toBe('completed');
  });
  it('abandon only when allowed; engine never mutates its input', () => {
    const p = emptyLandProgress();
    const s = acceptQuest(defs, p, 'q_a').state;
    expect(p.quests.q_a).toBeUndefined();
    expect(abandonQuest(defs, s, 'q_a').effects[0]).toMatchObject({ t: 'rejected' });
  });
  it('met flag is idempotent', () => {
    const p = markMet(markMet(emptyLandProgress(), 'npc_x'), 'npc_x');
    expect(hasMet(p, 'npc_x')).toBe(true);
    expect(p.flags).toHaveLength(1);
  });
  it('searching, visiting and clearing BEFORE accepting still count once accepted', () => {
    const d = indexQuests([{ id: 'q_e', name: 'E', summary: '', objectives: [
      { id: 's', kind: 'search', target: 'c1', text: '' }, { id: 'v', kind: 'visit', target: 'z1', text: '' },
      { id: 'k', kind: 'clear', target: 'enc1', text: '' }, { id: 'r', kind: 'return', target: 'npc', after: ['s', 'v', 'k'], text: '' }], rewards: {} }]);
    let s = applyEvent(d, emptyLandProgress(), { kind: 'search', target: 'c1' }).state;
    s = applyEvent(d, s, { kind: 'visit', target: 'z1' }).state;
    s = applyEvent(d, s, { kind: 'clear', target: 'enc1' }).state;
    s = acceptQuest(d, s, 'q_e').state;
    expect(s.objectives.q_e).toEqual([1, 1, 1, 0]);
    s = applyEvent(d, s, { kind: 'return', target: 'npc' }).state;
    expect(s.quests.q_e).toBe('completed');
  });
  it('only worldChanges flags are marked world-visible', () => {
    const fx = claimQuest(defs, finishA(), 'q_a').effects.filter(e => e.t === 'flag') as { flag: string; world?: boolean }[];
    expect(fx.find(f => f.flag === 'flag_r')!.world).toBe(false);
    expect(fx.find(f => f.flag === 'flag_world')!.world).toBe(true);
  });
});
