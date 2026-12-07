// Saltborn Cay introductory chain (spec §15) as data. Flexible order: only real dependencies use prerequisites/after.
import type { QuestDef } from '../quests/types.js';
import { indexQuests } from '../quests/engine.js';
import { FLAG, ITEM, NPC, QUEST, SALTBORN, ZONE } from './ids.js';
import { WEAPON_ECONOMY } from '../balance.js';

const island = SALTBORN;
export const DEPART = 'saltborn_departed';   // `visit` event the client/server emits when the player's ship leaves the cay

export const SALTBORN_QUESTS: QuestDef[] = [
  { id: QUEST.landing, name: 'Land at Net Landing', island, giver: NPC.harborMaster, autoStart: true,
    summary: 'The Harbor Master keeps the landing. Introduce yourself.',
    objectives: [
      { id: 'arrive', kind: 'visit', target: ZONE.netLanding, text: 'Come ashore at Net Landing' },
      { id: 'greet', kind: 'talk', target: NPC.harborMaster, after: ['arrive'], text: 'Speak to the Harbor Master' },
    ], rewards: { gold: 10 } },
  { id: QUEST.wreck, name: 'The Broken Hull', island, giver: NPC.harborMaster, prerequisites: { quests: [QUEST.landing] },
    summary: 'A hull broke up in the cove after the storm. Search it for anything worth keeping.',
    objectives: [
      { id: 'find_cove', kind: 'discover', target: ZONE.wreck, text: "Find the wreck in Smuggler's Cove", hint: 'Follow the shoreline east of the landing; gulls circle the hull.', zone: ZONE.cove },
      { id: 'barrel', kind: 'search', target: 'cont_wreck_barrel', text: 'Search the tar barrel', zone: ZONE.wreck },
      { id: 'locker', kind: 'search', target: 'cont_wreck_locker', text: "Search the mate's locker", zone: ZONE.wreck },
      { id: 'strongbox', kind: 'search', target: 'cont_wreck_captain', text: "Open the captain's strongbox", zone: ZONE.wreck },
      { id: 'crate', kind: 'search', target: 'cont_wreck_crate_a', optional: true, text: 'Search the split crate' },
      { id: 'stern', kind: 'search', target: 'cont_wreck_wreckage', optional: true, text: 'Pry open the stern timbers' },
    ], rewards: { gold: 20, items: [{ item: ITEM.salvage, qty: 2 }] }, worldChanges: [FLAG.weaponsFound] },
  { id: QUEST.survive, name: 'Unwelcome Salvagers', island, giver: NPC.bladeHand, prerequisites: { quests: [QUEST.wreck] },
    summary: 'Scavengers are stripping the cove. Drive them off.',
    objectives: [
      { id: 'kill', kind: 'kill', target: 'scavenger', count: 3, text: 'Defeat the scavengers', zone: ZONE.cove },
      { id: 'clear', kind: 'clear', target: 'enc_cove_scavengers', text: 'Clear the cove', zone: ZONE.cove },
      { id: 'report', kind: 'return', target: NPC.bladeHand, after: ['clear'], text: 'Report to the Blade-Hand' },
    ], rewards: { gold: 30, items: [{ item: ITEM.ammoPistol, qty: 6 }] }, worldChanges: [FLAG.coveCleared] },
  // Weapon mission: a small, honest job for the Blade-Hand. The dirk is granted by the engine's one-shot quest claim
  // (claimedRewards), only once both objectives are genuinely done, and it joins LandProgress.items like any found weapon.
  { id: QUEST.blade, name: "The Blade-Hand's Errand", island, giver: NPC.bladeHand, prerequisites: { quests: [QUEST.landing] },
    summary: 'Kest Ironhand will hand over a spare dirk to anyone who thins out the scavengers in the cove.',
    objectives: [
      { id: 'kill', kind: 'kill', target: 'scavenger', count: 2, text: 'Drive off two scavengers in the cove', zone: ZONE.cove },
      { id: 'report', kind: 'return', target: NPC.bladeHand, after: ['kill'], text: 'Report back to Kest Ironhand' },
    ], rewards: { gold: WEAPON_ECONOMY.missionGold, items: [{ item: ITEM.dagger, qty: 1 }] } },
  { id: QUEST.village, name: 'Saltwick Market', island, giver: NPC.merchant, autoStart: true, prerequisites: { quests: [QUEST.wreck] },
    summary: 'Sell what you salvaged and learn who is who in Saltwick.',
    objectives: [
      { id: 'arrive', kind: 'visit', target: ZONE.village, text: 'Walk into Saltwick' },
      { id: 'merchant', kind: 'talk', target: NPC.merchant, after: ['arrive'], text: 'Speak to the Cay Merchant' },
      { id: 'sell', kind: 'deliver', target: ITEM.salvage, count: 2, after: ['merchant'], text: 'Sell two salvage to the Merchant' },
      { id: 'elder', kind: 'talk', target: NPC.elder, optional: true, text: 'Meet the Saltfolk Elder' },
    ], rewards: { gold: 40 } },
  { id: QUEST.supplies, name: 'Tide and Herb', island, giver: NPC.merchant, prerequisites: { quests: [QUEST.village] },
    summary: 'The Merchant needs coastal goods from the palm scrub.',
    objectives: [
      { id: 'sage', kind: 'collect', target: ITEM.seaSage, count: 3, text: 'Gather sea sage', zone: ZONE.scrub },
      { id: 'claws', kind: 'collect', target: ITEM.crabClaw, count: 3, text: 'Collect crab claws', zone: ZONE.scrub },
      { id: 'hand_in', kind: 'deliver', target: ITEM.seaSage, count: 3, after: ['sage'], text: 'Deliver the sea sage' },
    ], rewards: { gold: 45, items: [{ item: ITEM.driftwood, qty: 2 }] } },
  { id: QUEST.dock, name: 'Mend the Landing', island, giver: NPC.harborMaster, prerequisites: { quests: [QUEST.landing] },
    summary: 'The landing stage is split. Bring driftwood and fix it so ships can tie up.',
    objectives: [
      { id: 'wood', kind: 'collect', target: ITEM.driftwood, count: 4, text: 'Collect driftwood along the shore', zone: ZONE.netLanding },
      { id: 'repair', kind: 'repair', target: 'struct_net_landing_dock', after: ['wood'], text: 'Repair the landing stage' },
    ], rewards: { gold: 35 }, worldChanges: [FLAG.dockRepaired] },
  { id: QUEST.ridge, name: 'The Watchtower Key', island, giver: NPC.elder, prerequisites: { quests: [QUEST.survive] },
    summary: 'The old lookout holds a key and a chart to the next island.',
    objectives: [
      { id: 'climb', kind: 'visit', target: ZONE.ridge, text: 'Climb to the ruined watchtower', zone: ZONE.ridge },
      { id: 'kill', kind: 'kill', target: 'raider', count: 2, text: 'Defeat the raiders holding the ridge', zone: ZONE.ridge },
      { id: 'key', kind: 'find', target: ITEM.keyWatchtower, text: 'Find the watchtower key' },
      { id: 'chart', kind: 'find', target: ITEM.chartNext, optional: true, text: "Find the surveyor's chart" },
      { id: 'return', kind: 'return', target: NPC.elder, after: ['key'], text: 'Return to the Elder' },
    ], rewards: { gold: 80, unlocks: ['unlock_saltborn_next_island'] }, worldChanges: [FLAG.ridgeCleared] },
  { id: QUEST.sail, name: 'Sail Onward', island, giver: NPC.elder, prerequisites: { quests: [QUEST.ridge] },
    summary: 'Spend your earnings and put to sea.',
    objectives: [{ id: 'depart', kind: 'visit', target: DEPART, text: 'Sail out from Saltborn Cay' }],
    rewards: { gold: 100 }, worldChanges: [FLAG.introDone] },
];

export const SALTBORN_QUEST_DEFS = indexQuests(SALTBORN_QUESTS);
