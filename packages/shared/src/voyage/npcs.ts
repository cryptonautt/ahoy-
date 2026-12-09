// The Tavern Guide ("The Gullet") stands outside the Saltwick tavern on Saltborn Cay, beside (not on) the Contract Board.
import type { NpcDef } from '../quests/index.js';
import { ISLANDS } from '../islands.js';
import { doorOf, islandLayout } from '../settlements.js';
import { saltbornStandable } from '../saltborn/zones.js';
import { VOYAGE_DIALOGUE, VOYAGE_NPC } from './ids.js';

export const GULLET: NpcDef = {
  id: VOYAGE_NPC.guide, name: 'The Gullet', title: 'Tavern Gossip', island: 'saltborn_cay', services: ['dialogue', 'rumors'], range: 3.2,
  look: 'tavern apron, forever mid-story', anchor: { by: 'building', settlement: 'village', building: 'tavern' }, dialogue: VOYAGE_DIALOGUE,
};
export const VOYAGE_NPCS: NpcDef[] = [GULLET];

let memo: { x: number; z: number } | null = null;
/** Fixed post, same on client and server: the tavern door, shifted along the front so she does not overlap the board. */
export function gulletPosition(): { x: number; z: number } {
  if (memo) return memo;
  const def = ISLANDS.find(i => i.id === 'saltborn_cay')!;
  const village = islandLayout(def).settlements[0]!;
  const b = village.buildings.find(x => x.kind === 'tavern');
  if (!b) return (memo = { x: village.x, z: village.z });
  const d = doorOf(b), c = Math.cos(b.yaw), s = Math.sin(b.yaw);
  for (const lat of [3.4, -3.4, 4.6, -4.6, 0]) {
    const p = { x: d.x + c * lat + s * 0.8, z: d.z - s * lat + c * 0.8 };
    if (saltbornStandable(p.x, p.z)) return (memo = p);
  }
  return (memo = { x: d.x, z: d.z });
}
