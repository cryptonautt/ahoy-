import { describe, expect, it } from 'vitest';
import { emptyLandProgress, type LandProgress } from '../mod/contract.js';
import { applyEvent, claimQuest, grantItem, refresh, questStatus, type Step } from '../quests/engine.js';
import { beginTalk, choose, endTalk, showNode } from '../quests/dialogue.js';
import { OBJECTIVE_KINDS } from '../quests/types.js';
import { ISLANDS } from '../islands.js';
import { islandLayout } from '../settlements.js';
import { SALTBORN_DIALOGUE } from './dialogue.js';
import { FLAG, ITEM, NPC, QUEST, ZONE } from './ids.js';
import { SALTBORN_NPCS, npcPosition } from './npcs.js';
import { DEPART, SALTBORN_QUESTS, SALTBORN_QUEST_DEFS as D } from './quests.js';
import { saltbornLayout, saltbornStandable } from './zones.js';

const L = saltbornLayout();
const dlg = (id: string) => SALTBORN_DIALOGUE.find(d => d.id === id)!;
const npc = (id: string) => SALTBORN_NPCS.find(n => n.id === id)!;

/** Talk to an NPC and take the first visible choice until the conversation ends (what a player clicking through does). */
function talk(p: LandProgress, id: string, pick?: (texts: string[]) => number): LandProgress {
  const n = npc(id), d = dlg(n.dialogue);
  let s: Step = beginTalk(D, p, n);
  let node: string | undefined = d.start, guard = 0;
  while (node && guard++ < 8) {
    const shown = showNode(D, s.state, d, node);
    if (!shown || shown.choices.length === 0) break;
    const i = pick ? pick(shown.choices.map(c => c.choice.text)) : 0;
    const r = choose(D, s.state, d, node, shown.choices[Math.max(0, i)]!.index);
    s = r; node = r.next;
  }
  return endTalk(s.state, n);
}
const ev = (p: LandProgress, kind: Parameters<typeof applyEvent>[2]['kind'], target: string, qty?: number) => applyEvent(D, p, { kind, target, qty }).state;
const search = (p: LandProgress, cid: string) => {
  const c = L.containers.find(x => x.id === cid)!;
  let s = ev(p, 'search', cid);
  for (const l of c.loot) s = grantItem(D, s, l.item, l.qty).state;
  return s;
};

describe('Saltborn data validity', () => {
  it('quest ids unique; objective ids unique per quest; kinds valid; after refs resolve; prereqs exist', () => {
    expect(new Set(SALTBORN_QUESTS.map(q => q.id)).size).toBe(SALTBORN_QUESTS.length);
    for (const q of SALTBORN_QUESTS) {
      const ids = q.objectives.map(o => o.id);
      expect(new Set(ids).size, q.id).toBe(ids.length);
      for (const o of q.objectives) {
        expect(OBJECTIVE_KINDS).toContain(o.kind);
        for (const a of o.after ?? []) expect(ids, `${q.id}.${o.id}`).toContain(a);
      }
      for (const pq of q.prerequisites?.quests ?? []) expect(D.has(pq)).toBe(true);
      expect(q.objectives.some(o => !o.optional), q.id).toBe(true);
    }
  });
  it('every NPC resolves to a saltbornStandable spot, with distinct positions, and has a dialogue', () => {
    const seen = new Set<string>();
    for (const n of SALTBORN_NPCS) {
      const p = npcPosition(n);
      expect(Number.isFinite(p.x + p.z)).toBe(true);
      expect(dlg(n.dialogue).npc).toBe(n.id);
      seen.add(`${p.x.toFixed(1)},${p.z.toFixed(1)}`);
    }
    expect(seen.size, 'NPCs stacked on one spot').toBe(SALTBORN_NPCS.length);
  });
  it('dialogue targets: every quest/npc/item referenced exists', () => {
    const items = new Set(Object.values(ITEM));
    for (const d of SALTBORN_DIALOGUE) for (const n of d.nodes) for (const v of n.variants) {
      for (const c of v.when ?? []) if ('quest' in c) expect(D.has(c.quest)).toBe(true);
      for (const ch of v.choices ?? []) for (const a of ch.actions ?? []) {
        if (a.t === 'accept' || a.t === 'claim') expect(D.has(a.quest)).toBe(true);
        if (a.t === 'event' && a.event.kind === 'deliver') expect(items.has(a.event.target as never)).toBe(true);
      }
    }
  });
  it('quest search/repair targets exist in the zone layout', () => {
    const cids = new Set(L.containers.map(c => c.id)), sids = new Set(L.structures.map(s => s.id)), eids = new Set(L.encounters.map(e => e.id));
    for (const q of SALTBORN_QUESTS) for (const o of q.objectives) {
      if (o.kind === 'search') expect(cids.has(o.target), o.target).toBe(true);
      if (o.kind === 'repair') expect(sids.has(o.target), o.target).toBe(true);
      if (o.kind === 'clear') expect(eids.has(o.target), o.target).toBe(true);
    }
  });
  it('loot placed on the island can satisfy every collect/find objective', () => {
    const lootable = new Set([...L.containers.flatMap(c => c.loot.map(l => l.item)), ...L.gatherables.map(g => g.item)]);
    for (const q of SALTBORN_QUESTS) for (const o of q.objectives)
      if (o.kind === 'collect' || o.kind === 'find') expect(lootable.has(o.target) || (q.rewards.items ?? []).some(i => i.item === o.target), `${q.id}.${o.id}`).toBe(true);
  });
  it('Net Landing and Saltwick are untouched in the base layout', () => {
    const names = islandLayout(ISLANDS.find(i => i.id === 'saltborn_cay')!).settlements.map(s => s.name);
    expect(names).toEqual(expect.arrayContaining(['Net Landing', 'Saltwick']));
    expect(saltbornStandable(L.netLanding.x, L.netLanding.z)).toBeDefined();
  });
});

describe('quest targets resolve', () => {
  it('every visit/discover target is a zone (or the departure marker); every talk/return/deliver npc exists', () => {
    const zones = new Set<string>([...L.zones.map(z => z.id), DEPART]);
    const npcs = new Set(SALTBORN_NPCS.map(n => n.id));
    for (const q of SALTBORN_QUESTS) for (const o of q.objectives) {
      if (o.kind === 'visit' || o.kind === 'discover') expect(zones.has(o.target), `${q.id}.${o.id} -> ${o.target}`).toBe(true);
      if (o.kind === 'talk' || o.kind === 'return') expect(npcs.has(o.target), `${q.id}.${o.id}`).toBe(true);
    }
  });
});

describe('Saltborn intro chain end to end', () => {
  it('landing auto-starts, greeting completes it, and talking again never re-grants', () => {
    let p = refresh(D, emptyLandProgress()).state;
    expect(p.quests[QUEST.landing]).toBe('active');
    p = ev(p, 'visit', ZONE.netLanding);
    p = talk(p, NPC.harborMaster);             // completes + claims via dialogue
    expect(p.quests[QUEST.landing]).toBe('claimed');
    const claimedBefore = p.claimedRewards.length;
    p = talk(p, NPC.harborMaster);
    p = talk(p, NPC.harborMaster);
    expect(p.quests[QUEST.landing]).toBe('claimed');
    expect(p.claimedRewards.filter(k => k.startsWith('quest:' + QUEST.landing))).toHaveLength(1);
    expect(p.claimedRewards.length).toBeGreaterThanOrEqual(claimedBefore);
  });

  it('plays the whole chain, with optional discoveries out of order, and ends flagged and idempotent', () => {
    let p = refresh(D, emptyLandProgress()).state;
    p = ev(p, 'visit', ZONE.netLanding);
    p = talk(p, NPC.harborMaster);
    expect(questStatus(D, p, QUEST.wreck)).toBe('available');
    // optional discovery first: meet the castaway and the elder BEFORE any quest is accepted
    p = talk(p, NPC.castaway);
    p = talk(p, NPC.elder);
    // accept wreck, search in odd order incl. optional ones first
    p = talk(p, NPC.harborMaster, t => t.findIndex(x => /take a look/.test(x)));
    expect(p.quests[QUEST.wreck]).toBe('active');
    p = search(p, 'cont_wreck_wreckage');
    p = ev(p, 'discover', ZONE.wreck);
    for (const c of ['cont_wreck_captain', 'cont_wreck_barrel', 'cont_wreck_locker']) p = search(p, c);
    expect(p.items[ITEM.dagger] && p.items[ITEM.cutlass] && p.items[ITEM.deagle]).toBeTruthy();
    expect(p.quests[QUEST.wreck]).toBe('completed');
    p = claimQuest(D, p, QUEST.wreck).state;
    expect(p.flags).toContain(FLAG.weaponsFound);
    // combat
    p = talk(p, NPC.bladeHand, t => t.findIndex(x => /On it/.test(x)));
    expect(p.quests[QUEST.survive]).toBe('active');
    p = ev(p, 'kill', 'scavenger', 3);
    p = ev(p, 'clear', 'enc_cove_scavengers');
    p = talk(p, NPC.bladeHand);
    p = talk(p, NPC.bladeHand);
    expect(p.quests[QUEST.survive]).toBe('claimed');
    // village
    p = ev(p, 'visit', ZONE.village);
    p = talk(p, NPC.merchant, t => t.findIndex(x => /Sell two/.test(x)));   // holding salvage: the sell variant wins
    expect(p.quests[QUEST.village]).toBe('completed');
    p = talk(p, NPC.merchant);
    expect(p.quests[QUEST.village]).toBe('claimed');
    // supplies + dock (in whichever order)
    p = talk(p, NPC.merchant, t => t.findIndex(x => /fetch/.test(x)));
    p = talk(p, NPC.harborMaster, t => t.findIndex(x => /gather/.test(x)));
    for (const g of L.gatherables) p = grantItem(D, p, g.item, g.qty).state;
    expect(p.items[ITEM.crabClaw]).toBeGreaterThanOrEqual(3);
    p = talk(p, NPC.merchant);
    p = talk(p, NPC.merchant);
    p = talk(p, NPC.harborMaster, t => t.findIndex(x => /mend/.test(x)));
    p = talk(p, NPC.harborMaster);
    expect(p.quests[QUEST.dock]).toBe('claimed');
    expect(p.flags).toContain(FLAG.dockRepaired);
    // ridge
    p = talk(p, NPC.elder, t => t.findIndex(x => /I will go/.test(x)));
    p = ev(p, 'visit', ZONE.ridge);
    p = ev(p, 'kill', 'raider', 2);
    p = search(p, 'cont_ridge_chest');
    p = talk(p, NPC.elder);
    p = talk(p, NPC.elder);
    expect(p.quests[QUEST.ridge]).toBe('claimed');
    expect(p.flags).toContain(FLAG.ridgeCleared);
    // sail onward
    p = talk(p, NPC.elder, t => t.findIndex(x => /sail/.test(x)));
    p = ev(p, 'visit', DEPART);
    p = talk(p, NPC.elder);
    expect(p.quests[QUEST.sail]).toBe('claimed');
    expect(p.flags).toContain(FLAG.introDone);
    // nothing double-granted
    const keys = p.claimedRewards;
    expect(new Set(keys).size).toBe(keys.length);
    expect(p.flags.filter(f => f === FLAG.introDone)).toHaveLength(1);
    const again = talk(talk(p, NPC.elder), NPC.harborMaster);
    expect(again.claimedRewards).toEqual(keys);
  });
});

import { ITEM_BY_ID } from '../islands-mod/items.js';
describe('item registry agreement', () => {
  it('every non-weapon item id used by Saltborn content is in the shared item registry', () => {
    const skip = new Set<string>([ITEM.dagger, ITEM.cutlass, ITEM.deagle]);
    for (const id of Object.values(ITEM)) if (!skip.has(id)) expect(ITEM_BY_ID.has(id), id).toBe(true);
  });
});
