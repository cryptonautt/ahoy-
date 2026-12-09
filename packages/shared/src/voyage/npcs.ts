// Voyage-loop NPCs on Saltborn Cay: the Tavern Guide ("The Gullet") by the Saltwick tavern, and the harbor pair at Net Landing:
// Old Marrow (fisher: rod and bait) and Quartermaster Vess (buys fish). Posts are bound to the generated layout, never hard-coded.
import type { NpcDef } from '../quests/index.js';
import { ISLANDS } from '../islands.js';
import { doorOf, islandLayout, type Building } from '../settlements.js';
import { saltbornLayout, saltbornStandable } from '../saltborn/zones.js';
import { SALTBORN_NPCS, npcPosition } from '../saltborn/npcs.js';
import { VOYAGE_DIALOGUE, VOYAGE_NPC } from './ids.js';
import { restPoints } from './rest.js';

export const GULLET: NpcDef = {
  id: VOYAGE_NPC.guide, name: 'The Gullet', title: 'Tavern Gossip', island: 'saltborn_cay', services: ['dialogue', 'rumors'], range: 3.2,
  look: 'tavern apron, forever mid-story', anchor: { by: 'building', settlement: 'village', building: 'tavern' }, dialogue: VOYAGE_DIALOGUE,
};
export const MARROW: NpcDef = {
  id: VOYAGE_NPC.fisher, name: 'Old Marrow', title: 'Fisher', island: 'saltborn_cay', services: ['dialogue', 'merchant'], range: 3.2,
  look: 'patched oilskin, rod over one shoulder', anchor: { by: 'building', settlement: 'hamlet', hamlet: 'Net Landing', building: 'fishing_rack' }, dialogue: 'dlg_marrow',
};
export const VESS: NpcDef = {
  id: VOYAGE_NPC.quartermaster, name: 'Quartermaster Vess', title: 'Harbor Quartermaster', island: 'saltborn_cay', services: ['dialogue', 'merchant'], range: 3.2,
  look: 'tally-slate, brass buttons', anchor: { by: 'building', settlement: 'hamlet', hamlet: 'Net Landing', building: 'campfire' }, dialogue: 'dlg_vess',
};
export const TOLLIVER: NpcDef = {
  id: VOYAGE_NPC.wright, name: 'Wright Tolliver', title: 'Shipwright', island: 'saltborn_cay', services: ['dialogue', 'workbench'], range: 3.2,
  look: 'sawdust apron, tarred hands', anchor: { by: 'building', settlement: 'village', building: 'boat_shed' }, dialogue: 'dlg_tolliver',
};
export const VOYAGE_NPCS: NpcDef[] = [GULLET, MARROW, VESS, TOLLIVER];

/** The cast-viewer reference model each NPC wears, and the pose they hold. */
export const VOYAGE_NPC_STYLE: Record<string, { model: 'tavern-guide' | 'fisher-deckhand' | 'harbor-quartermaster' | 'shipwright-repair-master'; pose: 'wave' | 'fishing' | 'idle' | 'repair' }> = {
  [VOYAGE_NPC.guide]: { model: 'tavern-guide', pose: 'wave' },
  [VOYAGE_NPC.fisher]: { model: 'fisher-deckhand', pose: 'fishing' },
  [VOYAGE_NPC.quartermaster]: { model: 'harbor-quartermaster', pose: 'idle' },
  [VOYAGE_NPC.wright]: { model: 'shipwright-repair-master', pose: 'repair' },
};

const memo = new Map<string, { x: number; z: number }>();
/** Minimum gap (m) between a voyage NPC and any existing Saltborn interactable, so their prompts never hide one another. */
export const NPC_CLEARANCE = 4.5;
/** Every existing interactable post on Saltborn Cay (structures, containers, gatherables, named NPCs). */
export function saltbornInteractables(): { x: number; z: number }[] {
  const L = saltbornLayout();
  return [...L.structures, ...L.containers, ...L.gatherables, ...SALTBORN_NPCS.map(n => npcPosition(n)), ...restPoints()].map(o => ({ x: o.x, z: o.z }));
}
function standBy(b: Building | undefined, fallback: { x: number; z: number }, laterals: number[], taken: { x: number; z: number }[]): { x: number; z: number } {
  if (!b) return fallback;
  const d = doorOf(b), c = Math.cos(b.yaw), s = Math.sin(b.yaw);
  const others = saltbornInteractables();
  for (const lat of laterals) {
    const p = { x: d.x + c * lat + s * 0.8, z: d.z - s * lat + c * 0.8 };
    if (saltbornStandable(p.x, p.z) && ![...others, ...taken].some(o => Math.hypot(o.x - p.x, o.z - p.z) < NPC_CLEARANCE)) return p;
  }
  // Crowded spot: spiral out from the door until a standable, clear spot is found (deterministic).
  for (let r = 3; r <= 14; r += 1.5) for (let k = 0; k < 16; k++) {
    const a = b.yaw + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.4;
    const p = { x: d.x + Math.sin(a) * r, z: d.z + Math.cos(a) * r };
    if (saltbornStandable(p.x, p.z) && ![...others, ...taken].some(o => Math.hypot(o.x - p.x, o.z - p.z) < NPC_CLEARANCE)) return p;
  }
  return { x: d.x, z: d.z };
}

/** Fixed post of a voyage NPC (same on client and server). */
export function voyageNpcPosition(id: string): { x: number; z: number } {
  const hit = memo.get(id);
  if (hit) return hit;
  const sets = islandLayout(ISLANDS.find(i => i.id === 'saltborn_cay')!).settlements;
  const village = sets[0]!, landing = sets.find(s => s.name === 'Net Landing') ?? sets[1]!;
  const wide = [3.4, -3.4, 4.6, -4.6, 6, -6, 7.5, -7.5, 9, -9];
  const taken = [...memo.values()];
  let p: { x: number; z: number };
  if (id === VOYAGE_NPC.guide) p = standBy(village.buildings.find(b => b.kind === 'tavern'), village, wide, taken);
  else if (id === VOYAGE_NPC.fisher) p = standBy(landing.buildings.find(b => b.kind === 'fishing_rack'), landing, [1.8, -1.8, ...wide], taken);
  else if (id === VOYAGE_NPC.quartermaster) p = standBy(landing.buildings.find(b => b.kind === 'campfire'), landing, wide, taken);
  else if (id === VOYAGE_NPC.wright) p = standBy(village.buildings.find(b => b.kind === 'boat_shed'), village, wide, taken);
  else p = { x: village.x, z: village.z };
  memo.set(id, p);
  return p;
}
export const gulletPosition = (): { x: number; z: number } => voyageNpcPosition(VOYAGE_NPC.guide);
