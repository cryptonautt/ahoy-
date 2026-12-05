// Goal 5 quests, expressed in Goal 3's QuestDef schema (quests/types.ts) and run by its engine.
import type { QuestDef } from '../quests/types.js';
import { WEAPON_FAMILIES } from '../mod/contract.js';
import { FETCH_QUEST } from './biomes.js';
import { BOSS_WRECK_CAPTAIN } from './boss.js';

export const ISLAND_QUESTS: readonly QuestDef[] = [
  { id: FETCH_QUEST.id, name: 'The Lost Rudder Pin', island: FETCH_QUEST.islandId, giver: FETCH_QUEST.giver,
    summary: 'Brannock lost a rudder pin in the still water off the bearers\' graves. Dive for it and bring it back.',
    objectives: [
      { id: 'dive', kind: 'dive', target: FETCH_QUEST.seabedChestId, text: 'Dive to the keepsake on the seabed south of Sleeper\'s Isle.', hint: FETCH_QUEST.clue, zone: 'sleepers_tidepools' },
      { id: 'return', kind: 'return', target: FETCH_QUEST.giver, after: ['dive'], text: 'Return the rudder pin to Brannock.' },
    ],
    rewards: { gold: FETCH_QUEST.reward.gold, items: [{ item: 'wreck_manifest', qty: 1 }, { item: 'healing_tonic', qty: 2 }] },
    worldChanges: [FETCH_QUEST.flagOnComplete] },
  { id: 'q_wreck_captain', name: 'The Captain Below Decks', island: 'sleepers_isle', giver: FETCH_QUEST.giver,
    summary: 'The manifest names the captain\'s vault. The wreck captain will not give it up.',
    prerequisites: { quests: [FETCH_QUEST.id] },
    objectives: [
      { id: 'find', kind: 'find', target: 'wreck_manifest', text: 'Keep the wreck manifest safe.' },
      { id: 'boss', kind: 'boss', target: BOSS_WRECK_CAPTAIN.id, after: ['find'], text: 'Defeat the wreck captain on his deck.', zone: 'sleepers_captains_deck' },
    ],
    rewards: { gold: 200, items: [{ item: 'key_wreck_vault', qty: 1 }, { item: 'key_forge_gate', qty: 1 }, ...WEAPON_FAMILIES.map(f => ({ item: `recipe_${f}_t2`, qty: 1 }))],
      flags: [...BOSS_WRECK_CAPTAIN.reward.playerFlags] },
    worldChanges: [...BOSS_WRECK_CAPTAIN.reward.worldFlags] },
];
