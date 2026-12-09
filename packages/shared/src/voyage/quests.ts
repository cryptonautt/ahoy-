// Voyage-loop quests as data on the existing quest engine: one quest per faction step, then the final destination.
import type { QuestDef } from '../quests/types.js';
import { indexQuests } from '../quests/engine.js';
import { ISLANDS } from '../islands.js';
import { zoneSite } from '../islands-mod/biomes.js';
import { VOYAGE } from './config.js';
import { VOYAGE_CHAIN, FRAGMENTS } from './chain.js';
import { VOYAGE_FLAG, VOYAGE_ITEM, VOYAGE_NPC, VOYAGE_QUEST, VOYAGE_ZONE } from './ids.js';

export const stepFlag = (faction: string): string => `flag_voyage_${faction}_done`;

const stepQuests: QuestDef[] = VOYAGE_CHAIN.map((s, i) => ({
  id: s.quest, name: s.questName, summary: s.summary, giver: VOYAGE_NPC.guide, island: s.island,
  prerequisites: i === 0 ? undefined : { quests: [VOYAGE_CHAIN[i - 1]!.quest] },
  startItems: [{ item: s.fragment, qty: 1 }],
  objectives: [
    { id: 'champion', kind: 'kill', target: s.champion.id, text: `Defeat ${s.champion.name} on ${s.islandName}`, hint: s.guide.waiting },
    { id: 'report', kind: 'return', target: VOYAGE_NPC.guide, after: ['champion'], text: 'Return to the Gullet at the Saltwick tavern' },
  ],
  rewards: { gold: VOYAGE.steps[s.faction].gold, items: [{ item: s.gear, qty: 1 }], flags: [stepFlag(s.faction)] },
}));

/** Where the final destination stands: the Broken Galleon on Sleeper's Isle (dry land; checked by tests). */
export function anchoragePos(): { x: number; z: number; radius: number } {
  const site = zoneSite('sleepers_wreck') ?? (() => { const d = ISLANDS.find(i => i.id === 'sleepers_isle')!; return { x: d.x, z: d.z }; })();
  return { x: site.x, z: site.z, radius: VOYAGE.finalZoneRadius };
}

const finalQuest: QuestDef = {
  id: VOYAGE_QUEST.final, name: 'The Whole Chart', island: 'sleepers_isle', giver: VOYAGE_NPC.guide,
  summary: 'Four torn fragments make one chart. It points at the Sunken Anchorage beside the Broken Galleon on Sleeper\'s Isle.',
  prerequisites: { quests: VOYAGE_CHAIN.map(s => s.quest), items: FRAGMENTS.map(item => ({ item, qty: 1 })) },
  startItems: [{ item: VOYAGE_ITEM.chart, qty: 1 }],
  objectives: [
    { id: 'anchorage', kind: 'visit', target: VOYAGE_ZONE.anchorage, text: 'Reach the Sunken Anchorage on Sleeper\'s Isle' },
    { id: 'report', kind: 'return', target: VOYAGE_NPC.guide, after: ['anchorage'], text: 'Tell the Gullet what you found' },
  ],
  rewards: { gold: VOYAGE.finalGold, flags: [VOYAGE_FLAG.complete] },
};

export const VOYAGE_QUESTS: QuestDef[] = [...stepQuests, finalQuest];
export const VOYAGE_QUEST_DEFS = indexQuests(VOYAGE_QUESTS);
