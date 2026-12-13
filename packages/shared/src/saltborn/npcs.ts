// Saltborn NPC roster (spec §9.3). Named NPCs stand at fixed posts beside a building of the generated layout (never
// hard-coded coordinates, and not the wandering routine villagers, so the prompt and the server range check always agree).
// The renderer draws a dedicated figure at npcPosition(n).
import type { NpcDef } from '../quests/types.js';
import { ISLANDS } from '../islands.js';
import { islandLayout } from '../settlements.js';
import { NPC, SALTBORN, ZONE } from './ids.js';
import { saltbornLayout, saltbornStandable } from './zones.js';

export const SALTBORN_NPCS: NpcDef[] = [
  { id: NPC.harborMaster, name: 'Orrin Tidewell', title: 'Harbor Master', island: SALTBORN, services: ['dialogue', 'rumors'], range: 3.2, look: 'oilskin coat, net-keeper, grey beard',
    anchor: { by: 'building', settlement: 'hamlet', hamlet: 'Net Landing', building: 'campfire' }, dialogue: 'dlg_harbor_master' },
  { id: NPC.merchant, name: 'Marsa Quill', title: 'Cay Merchant', island: SALTBORN, services: ['dialogue', 'merchant'], range: 3.2, look: 'apron, scales, bright headscarf',
    anchor: { by: 'building', settlement: 'village', building: 'market_stall' }, dialogue: 'dlg_merchant' },
  { id: NPC.elder, name: 'Old Neru', title: 'Saltfolk Elder', island: SALTBORN, services: ['dialogue', 'rumors'], range: 3.2, look: 'shell necklace, walking staff',
    anchor: { by: 'building', settlement: 'village', building: 'well' }, dialogue: 'dlg_elder' },
  { id: NPC.bladeHand, name: 'Kest Ironhand', title: 'Blade-Hand', island: SALTBORN, services: ['dialogue', 'training'], range: 3.2, look: 'scarred forearms, cutlass at hip',
    anchor: { by: 'building', settlement: 'village', building: 'watchtower' }, dialogue: 'dlg_blade_hand' },
  { id: NPC.castaway, name: 'Pell the Castaway', title: 'Rumor-Monger', island: SALTBORN, services: ['dialogue', 'rumors'], range: 3.2, look: 'tattered sailcloth, sunburnt',
    anchor: { by: 'zone', zone: ZONE.scrub }, dialogue: 'dlg_castaway' },
  { id: NPC.board, name: 'Contract Board', title: 'Tavern Board', island: SALTBORN, services: ['board'], range: 2.8, look: 'nailed notices',
    anchor: { by: 'building', settlement: 'village', building: 'tavern' }, dialogue: 'dlg_board' },
];

function resolve(n: NpcDef, taken: { x: number; z: number }[]): { x: number; z: number } {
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
    const v = s.villagers.filter(v => v.role === a.role)[a.index ?? 0] ?? s.villagers[0];
    return v ? { x: v.x, z: v.z } : { x: s.x, z: s.z };
  }
  const b = s.buildings.find(x => x.kind === a.building);
  if (!b) return { x: s.x, z: s.z };
  const off = b.kind === 'well' || b.kind === 'campfire' ? Math.max(b.w, b.d) / 2 + 1.6 : b.d / 2 + 1.6;
  // Door side first, then step round the building until the spot is free ground and not on another NPC.
  for (let k = 0; k < 10; k++) {
    const yaw = b.yaw + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.9;
    const p = { x: b.x + Math.sin(yaw) * off, z: b.z + Math.cos(yaw) * off };
    if (saltbornStandable(p.x, p.z) && !taken.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 1.5)) return p;
  }
  return { x: s.x, z: s.z };
}

let posMemo: Map<string, { x: number; z: number }> | null = null;
/** Fixed, deterministic post of an NPC (same on client and server). */
export function npcPosition(n: NpcDef): { x: number; z: number } {
  if (!posMemo) {
    posMemo = new Map();
    const taken: { x: number; z: number }[] = [];
    for (const r of SALTBORN_NPCS) { const p = resolve(r, taken); taken.push(p); posMemo.set(r.id, p); }
  }
  return posMemo.get(n.id) ?? resolve(n, []);
}
