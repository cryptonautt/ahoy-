// Saltborn NPC roster (spec §9.3). Positions are resolved against the generated layout, never hard-coded.
import type { NpcDef } from '../quests/types.js';
import { ISLANDS } from '../islands.js';
import { islandLayout } from '../settlements.js';
import { NPC, SALTBORN, ZONE } from './ids.js';
import { saltbornLayout } from './zones.js';

export const SALTBORN_NPCS: NpcDef[] = [
  { id: NPC.harborMaster, name: 'Orrin Tidewell', title: 'Harbor Master', island: SALTBORN, services: ['dialogue', 'rumors'], range: 3.2, look: 'oilskin coat, net-keeper, grey beard',
    anchor: { by: 'villager_role', settlement: 'hamlet', hamlet: 'Net Landing', role: 'fisher' }, dialogue: 'dlg_harbor_master' },
  { id: NPC.merchant, name: 'Marsa Quill', title: 'Cay Merchant', island: SALTBORN, services: ['dialogue', 'merchant'], range: 3.2, look: 'apron, scales, bright headscarf',
    anchor: { by: 'villager_role', settlement: 'village', role: 'merchant' }, dialogue: 'dlg_merchant' },
  { id: NPC.elder, name: 'Old Neru', title: 'Saltfolk Elder', island: SALTBORN, services: ['dialogue', 'rumors'], range: 3.2, look: 'shell necklace, walking staff',
    anchor: { by: 'villager_role', settlement: 'village', role: 'elder' }, dialogue: 'dlg_elder' },
  { id: NPC.bladeHand, name: 'Kest Ironhand', title: 'Blade-Hand', island: SALTBORN, services: ['dialogue', 'training'], range: 3.2, look: 'scarred forearms, cutlass at hip',
    anchor: { by: 'villager_role', settlement: 'village', role: 'guard' }, dialogue: 'dlg_blade_hand' },
  { id: NPC.castaway, name: 'Pell the Castaway', title: 'Rumor-Monger', island: SALTBORN, services: ['dialogue', 'rumors'], range: 3.2, look: 'tattered sailcloth, sunburnt',
    anchor: { by: 'zone', zone: ZONE.scrub }, dialogue: 'dlg_castaway' },
  { id: NPC.board, name: 'Contract Board', title: 'Tavern Board', island: SALTBORN, services: ['board'], range: 2.8, look: 'nailed notices',
    anchor: { by: 'building', settlement: 'village', building: 'tavern' }, dialogue: 'dlg_board' },
];

/** Where an NPC stands (and a fallback if the layout has no villager of that role). */
export function npcPosition(n: NpcDef): { x: number; z: number } {
  const L = saltbornLayout();
  const def = ISLANDS.find(i => i.id === n.island)!;
  const sets = islandLayout(def).settlements;
  const a = n.anchor;
  if (a.by === 'zone') {
    const z = L.zones.find(z => z.id === a.zone)!;
    return { x: z.x + 2.5, z: z.z + 2.5 };
  }
  const s = a.settlement === 'village' ? sets[0]! : sets.find(x => x.name === (a.hamlet ?? 'Net Landing')) ?? sets[1]!;
  if (a.by === 'villager_role') {
    const vs = s.villagers.filter(v => v.role === a.role);
    const v = vs[a.index ?? 0] ?? s.villagers[0];
    return v ? { x: v.x, z: v.z } : { x: s.x, z: s.z };
  }
  const b = s.buildings.find(x => x.kind === a.building);
  return b ? { x: b.x + Math.sin(b.yaw) * (b.d / 2 + 1.6), z: b.z + Math.cos(b.yaw) * (b.d / 2 + 1.6) } : { x: s.x, z: s.z };
}
