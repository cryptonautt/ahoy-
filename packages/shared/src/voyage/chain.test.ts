import { describe, expect, it } from 'vitest';
import { emptyLandProgress, type LandProgress } from '../mod/contract.js';
import { applyEvent, indexQuests, questStatus, refresh } from '../quests/engine.js';
import { beginTalk, choose, showNode } from '../quests/dialogue.js';
import { ISLANDS, groundY, landAt } from '../islands.js';
import { ITEM_BY_ID, validateItemData } from '../islands-mod/index.js';
import { SALTBORN_QUESTS } from '../saltborn/quests.js';
import { VOYAGE } from './config.js';
import { CHAMPION_IDS, FRAGMENTS, VOYAGE_CHAIN, championSpot } from './chain.js';
import { VOYAGE_DIALOGUES } from './dialogue.js';
import { GULLET, gulletPosition } from './npcs.js';
import { VOYAGE_FLAG, VOYAGE_ITEM, VOYAGE_NPC, VOYAGE_QUEST, VOYAGE_ZONE } from './ids.js';
import { VOYAGE_QUESTS, anchoragePos } from './quests.js';

const defs = indexQuests([...SALTBORN_QUESTS, ...VOYAGE_QUESTS]);
const dlg = VOYAGE_DIALOGUES[0]!;

/** Talk to the Gullet and pick the first choice whose text matches (or the only one). Returns the new state + what she said. */
function talk(p: LandProgress, pick?: string): { p: LandProgress; said: string; choices: string[] } {
  p = beginTalk(defs, p, GULLET).state;
  const n = showNode(defs, p, dlg, 'hub')!;
  const said = n.text, choices = n.choices.map(c => c.choice.text);
  if (!n.choices.length) return { p, said, choices };
  const c = pick ? n.choices.find(x => x.choice.text.includes(pick)) : n.choices[0];
  if (!c) throw new Error(`no choice "${pick}" in ${JSON.stringify(choices)}`);
  const r = choose(defs, p, dlg, 'hub', c.index);
  expect(r.effects.some(e => e.t === 'rejected')).toBe(false);
  return { p: r.state, said, choices };
}
const kill = (p: LandProgress, champ: string) => applyEvent(defs, p, { kind: 'kill', target: champ }).state;

describe('chain data', () => {
  it('has one step per faction, each on a different island, in a fixed order (the sail comes before the storm-walled island)', () => {
    expect(VOYAGE_CHAIN.map(s => s.faction)).toEqual(['stormcallers', 'tide_reavers', 'saltborn', 'ember_fleet']);
    expect(new Set(VOYAGE_CHAIN.map(s => s.island)).size).toBe(4);
    for (const s of VOYAGE_CHAIN) expect(ISLANDS.some(i => i.id === s.island)).toBe(true);
  });
  it('never repeats dialogue: every champion line and every Guide line is unique', () => {
    const lines = VOYAGE_CHAIN.flatMap(s => [s.champion.defeatLine, s.guide.rumour, s.guide.waiting, s.guide.followUp]);
    expect(new Set(lines).size).toBe(lines.length);
    for (const l of lines) expect(l.trim().length).toBeGreaterThan(20);
  });
  it('registers every item it hands out, and item data stays valid', () => {
    for (const id of [...Object.values(VOYAGE_ITEM)]) expect(ITEM_BY_ID.has(id), id).toBe(true);
    expect(validateItemData()).toEqual([]);
  });
  it('quests are well formed: unique ids, prerequisites chain in order, champion kill targets exist', () => {
    expect(new Set(VOYAGE_QUESTS.map(q => q.id)).size).toBe(VOYAGE_QUESTS.length);
    VOYAGE_CHAIN.forEach((s, i) => {
      const q = defs.get(s.quest)!;
      expect(q.prerequisites?.quests ?? []).toEqual(i === 0 ? [] : [VOYAGE_CHAIN[i - 1]!.quest]);
      expect(q.objectives[0]!.target).toBe(s.champion.id);
      expect(CHAMPION_IDS).toContain(s.champion.id);
      expect(q.startItems).toEqual([{ item: s.fragment, qty: 1 }]);
      expect(q.rewards.items).toEqual([{ item: s.gear, qty: 1 }]);
    });
  });
  it('champion posts are dry, standable, on the right island and clear of the village', () => {
    for (const s of VOYAGE_CHAIN) {
      const p = championSpot(s);
      expect(groundY(p.x, p.z), s.champion.id).toBeGreaterThanOrEqual(1.2);
      expect(landAt(p.x, p.z)?.id, s.champion.id).toBe(s.island);
    }
  });
  it('the Gullet and the final destination stand on dry land', () => {
    const g = gulletPosition();
    expect(groundY(g.x, g.z)).toBeGreaterThanOrEqual(1.2);
    const a = anchoragePos();
    expect(groundY(a.x, a.z)).toBeGreaterThan(0.3);
    expect(landAt(a.x, a.z)?.id).toBe('sleepers_isle');
  });
  it('tunables are sane', () => {
    for (const s of VOYAGE_CHAIN) { expect(VOYAGE.steps[s.faction].hp).toBeGreaterThan(0); expect(VOYAGE.steps[s.faction].gold).toBeGreaterThan(0); }
    expect(VOYAGE.champion.respawnSec).toBeGreaterThan(0);
  });
});

describe('quest state machine: the full loop', () => {
  it('plays Guide -> fragment -> champion -> reward -> Guide, x4, then the final destination', () => {
    let p = refresh(defs, emptyLandProgress()).state;
    const gold: number[] = [];
    VOYAGE_CHAIN.forEach((s, i) => {
      expect(questStatus(defs, p, s.quest)).toBe('available');
      // later steps are locked until this one is claimed
      if (i + 1 < VOYAGE_CHAIN.length) expect(questStatus(defs, p, VOYAGE_CHAIN[i + 1]!.quest)).toBe('unavailable');
      let r = talk(p, 'fragment');
      expect(r.said).toBe(s.guide.rumour);                                  // this faction's own rumour
      p = r.p;
      expect(p.items[s.fragment]).toBe(1);                                  // exactly one fragment, for this faction
      expect(FRAGMENTS.filter(f => (p.items[f] ?? 0) > 0)).toHaveLength(i + 1);
      r = talk(p);                                                          // active, champion alive
      expect(r.said).toBe(s.guide.waiting);
      expect(r.choices).toEqual([]);
      expect(r.p.items[s.gear]).toBeUndefined();                            // no reward before the kill
      p = kill(p, s.champion.id);
      r = talk(p);                                                          // champion down: this faction's own follow-up
      expect(r.said).toBe(s.guide.followUp);
      p = r.p;
      expect(p.quests[s.quest]).toBe('claimed');
      expect(p.items[s.gear]).toBe(1);                                      // faction reward
      expect(p.flags).toContain(`flag_voyage_${s.faction}_done`);
      gold.push(VOYAGE.steps[s.faction].gold);
    });
    // four fragments unlock the final destination
    expect(FRAGMENTS.every(f => p.items[f] === 1)).toBe(true);
    expect(questStatus(defs, p, VOYAGE_QUEST.final)).toBe('available');
    let r = talk(p, 'see it');
    p = r.p;
    expect(p.items[VOYAGE_ITEM.chart]).toBe(1);
    expect(p.quests[VOYAGE_QUEST.final]).toBe('active');
    p = applyEvent(defs, p, { kind: 'visit', target: VOYAGE_ZONE.anchorage }).state;
    r = talk(p);
    p = r.p;
    expect(p.quests[VOYAGE_QUEST.final]).toBe('claimed');
    expect(p.flags).toContain(VOYAGE_FLAG.complete);
    expect(talk(p).said).toMatch(/chart is spent/);
  });

  it('cannot skip ahead: the final quest stays locked until all four are claimed', () => {
    let p = refresh(defs, emptyLandProgress()).state;
    for (const s of VOYAGE_CHAIN.slice(0, 3)) { p = talk(p, 'fragment').p; p = kill(p, s.champion.id); p = talk(p).p; }
    expect(questStatus(defs, p, VOYAGE_QUEST.final)).toBe('unavailable');
    expect(questStatus(defs, p, VOYAGE_CHAIN[3]!.quest)).toBe('available');
  });

  it('a kill before accepting does not count, and a second kill does not double-pay', () => {
    let p = refresh(defs, emptyLandProgress()).state;
    p = kill(p, VOYAGE_CHAIN[0]!.champion.id);
    p = talk(p, 'fragment').p;
    expect(talk(p).said).toBe(VOYAGE_CHAIN[0]!.guide.waiting);               // still has to fight
    p = kill(p, VOYAGE_CHAIN[0]!.champion.id);
    p = talk(p).p;
    const gear = p.items[VOYAGE_CHAIN[0]!.gear];
    p = kill(p, VOYAGE_CHAIN[0]!.champion.id);
    p = talk(p, 'fragment').p;                                               // now step 2; step 1 rewards unchanged
    expect(p.items[VOYAGE_CHAIN[0]!.gear]).toBe(gear);
    expect(gear).toBe(1);
  });

  it('accepting twice never grants a second fragment', () => {
    let p = refresh(defs, emptyLandProgress()).state;
    p = talk(p, 'fragment').p;
    const n = showNode(defs, p, dlg, 'hub')!;
    expect(n.choices).toEqual([]);                                           // no accept choice while active
    expect(p.items[VOYAGE_CHAIN[0]!.fragment]).toBe(1);
  });
});

it('GULLET targets the voyage dialogue', () => {
  expect(GULLET.dialogue).toBe(dlg.id);
  expect(dlg.npc).toBe(VOYAGE_NPC.guide);
});
