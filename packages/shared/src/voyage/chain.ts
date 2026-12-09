// The four faction steps of the chart-fragment chain, in play order. Every champion has their OWN defeat line and the
// Tavern Guide ("The Gullet") has her OWN rumour / waiting / follow-up line for each: no shared boilerplate.
import type { FactionId } from '../types.js';
import { ISLANDS, groundY } from '../islands.js';
import { pushOutOfStructures, villageOf } from '../settlements.js';
import { VOYAGE_ITEM as I, VOYAGE_QUEST as Q } from './ids.js';

export interface ChainStep {
  faction: FactionId;
  quest: string;
  questName: string;
  summary: string;
  island: string;
  islandName: string;
  fragment: string;
  gear: string;
  champion: { id: string; name: string; title: string; defeatLine: string; /** start angle (rad) of the post search around the island */ angle: number };
  guide: { rumour: string; waiting: string; followUp: string };
}

// Order matters: the Stormcaller's sail (step 1) is what lets you reach Lone Palm's Admiral (step 4), and the Reaver's
// charm (step 2) is what lets you dive at Sleeper's Isle, the final destination.
export const VOYAGE_CHAIN: readonly ChainStep[] = [
  { faction: 'stormcallers', quest: Q.storm, questName: 'Rumour: The Stormcaller of Rumour Rock', island: 'rumour_rock', islandName: 'Rumour Rock',
    summary: 'The first chart fragment points at Rumour Rock, where the Stormcaller keeps the weather.',
    fragment: I.fragStorm, gear: I.gearStorm,
    champion: { id: 'champ_storm', name: 'The Stormcaller', title: 'Stormcaller', angle: 5.4,
      defeatLine: 'The sky answered you, it seems. Take the sail. Let the storm walls learn your name.' },
    guide: {
      rumour: 'Every rumour I have is about the one who lives on Rumour Rock. The Stormcaller. She holds a scrap of chart, and a sail cut from the first thunderhead. Go quickly, the glass is falling.',
      waiting: 'Rumour Rock, up the ash beach. Wait for no weather; she has already made it.',
      followUp: 'You beat the sky itself! That sail will carry you through any storm wall at sea. Now, a smaller rumour with a bigger grin: Rook Harrowgate, holed up in Crescent Bay.' } },
  { faction: 'tide_reavers', quest: Q.tide, questName: 'Rumour: The Reaver of Crescent Bay', island: 'crescent_bay', islandName: 'Crescent Bay',
    summary: 'A second chart fragment points at Crescent Bay, where Captain Rook Harrowgate holds the shallows.',
    fragment: I.fragTide, gear: I.gearTide,
    champion: { id: 'champ_tide', name: 'Captain Rook Harrowgate', title: 'Tide Reaver', angle: 2.4,
      defeatLine: 'Hah! The bay always collects its due. Take the charm off my belt, and tell the Gullet Rook sends his salt.' },
    guide: {
      rumour: 'Rook Harrowgate has turned Crescent Bay into his boarding ground. He wears a charm that makes deep water mind its manners, and I hold the next half of the chart that says so. Go and ask him nicely.',
      waiting: 'Crescent Bay, past the turtle reef. Rook will not be hard to find. He will find you first.',
      followUp: 'Rook down, and still grinning, I bet. That charm will steady a diver in the black water off Sleeper\'s Isle. Next whisper: a woman in sea-green on Saltborn Cay, who asks too many questions.' } },
  { faction: 'saltborn', quest: Q.salt, questName: 'Rumour: Wren of the Salt', island: 'saltborn_cay', islandName: 'Saltborn Cay',
    summary: 'The third fragment points back at Saltborn Cay, where Wren of the Salt waits above the shore.',
    fragment: I.fragSalt, gear: I.gearSalt,
    champion: { id: 'champ_saltborn', name: 'Wren of the Salt', title: 'Saltborn', angle: 4.0,
      defeatLine: 'You walk like someone who reads the tide. Keep my lantern lit; it shows what the salt hides.' },
    guide: {
      rumour: 'The salt folk say Wren has waited on the cay for someone who can read a chart. I never believed them. She trades in favours, and this time the favour is the third scrap. Prove you can be trusted with it.',
      waiting: 'Saltborn Cay again, and not the village. Wren stands where the ground rises. She will ask what you want a crown for.',
      followUp: 'Wren handed over her lantern? Then she thinks you are worth following. Use it on the sea cave on the cay. Last rumour, and the hardest: the Ember Admiral on Lone Palm. A wall of storm rings that island. Your new sail knows the way through.' } },
  { faction: 'ember_fleet', quest: Q.ember, questName: 'Rumour: The Admiral of Lone Palm', island: 'lone_palm', islandName: 'Lone Palm',
    summary: 'The last chart fragment points at Lone Palm, ringed by a storm wall. Admiral Ceda Vance has planted her guns there.',
    fragment: I.fragEmber, gear: I.gearEmber,
    champion: { id: 'champ_ember', name: 'Admiral Ceda Vance', title: 'Ember Fleet', angle: 0.6,
      defeatLine: 'A fair fight, Captain, and I do not say that twice. Powder is cheaper than pride. Take my breaching charge and mind the recoil.' },
    guide: {
      rumour: 'The Ember Fleet has an Admiral on Lone Palm, behind a wall of storm that turns back any hull without a Stormcaller\'s sail. She guards the last scrap of the chart, and a cannon that does not care what stands in its way.',
      waiting: 'Lone Palm, the one tall tree, inside the storm. Vance keeps her guns by the coral shelf. Do not mistake politeness for mercy.',
      followUp: 'The Admiral yielded? I will be telling that one for years. That cannon of hers eats rock for breakfast: try it on the fallen rock at Rumour Rock. And the scrap you carry was the last. Four halves, one whole chart. Sit down, Captain; this is the part I have been saving.' } },
];

export const CHAMPION_IDS: readonly string[] = VOYAGE_CHAIN.map(s => s.champion.id);
export const stepByChampion = (id: string): ChainStep | undefined => VOYAGE_CHAIN.find(s => s.champion.id === id);
export const FRAGMENTS: readonly string[] = VOYAGE_CHAIN.map(s => s.fragment);

const standable = (x: number, z: number): boolean => groundY(x, z) >= 1.2 && !pushOutOfStructures(x, z, 1.2).blocked;

const spotMemo = new Map<string, { x: number; z: number }>();
/** Deterministic dry post for a champion: spiral out from `angle` on the island, well away from the village centre. */
export function championSpot(step: ChainStep): { x: number; z: number } {
  const hit = spotMemo.get(step.champion.id);
  if (hit) return hit;
  const def = ISLANDS.find(i => i.id === step.island)!;
  const vil = villageOf(def.id);
  let found: { x: number; z: number } | null = null;
  for (let ring = 0; ring < 14 && !found; ring++) {
    const r = def.radius * (0.3 + ring * 0.035);
    for (let k = 0; k < 24 && !found; k++) {
      const a = step.champion.angle + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.26;
      const x = def.x + Math.cos(a) * r, z = def.z + Math.sin(a) * r;
      if (!standable(x, z)) continue;
      if (vil && Math.hypot(x - vil.x, z - vil.z) < vil.radius + 12) continue;
      found = { x, z };
    }
  }
  const out = found ?? { x: def.x, z: def.z };
  spotMemo.set(step.champion.id, out);
  return out;
}
