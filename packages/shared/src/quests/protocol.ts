// Wire messages for NPC dialogue, quests and island interactions (Goal 3). Kept out of protocol.ts: ahoy-2c wires
// `QuestC2S` / `QuestS2C` into the unions and the session parser at integration. Server logic: packages/server/src/quests.ts.
import type { LandProgress } from '../mod/contract.js';
import type { QuestEffect, QuestObjectiveKind } from './types.js';

export type QuestC2S =
  /** Start talking to an NPC (must be within range). Answered with `dialogue`. */
  | { t: 'npc_talk'; npc: string }
  /** Pick a choice in the current dialogue node. */
  | { t: 'npc_choose'; npc: string; node: string; index: number }
  /** Close the conversation (NPC remembers you). */
  | { t: 'npc_end'; npc: string }
  /** Search a container / wreckage (must be within range; loot is granted once per player). */
  | { t: 'search_container'; id: string }
  /** Gather a plant / shell / driftwood (respawns server-side). */
  | { t: 'gather'; id: string }
  /** Repair a structure (e.g. the Net Landing stage); needs the objective open and the player in range. */
  | { t: 'repair_structure'; id: string }
  /** Report arriving somewhere. Server checks the player really is inside the zone. */
  | { t: 'enter_zone'; zone: string }
  | { t: 'abandon_quest'; quest: string };

export const QUEST_C2S_TYPES = ['npc_talk', 'npc_choose', 'npc_end', 'search_container', 'gather', 'repair_structure', 'enter_zone', 'abandon_quest'] as const;

export interface DialogueView {
  npc: string; node: string; text: string;
  /** `accept` = the quest this choice would start, so the client can ask "Accept quest?" before sending it. */
  choices: { index: number; text: string; accept?: string }[];
  /** UI the choice opened ('shop' | 'train' | 'board'), if any. */
  opens?: ('shop' | 'train' | 'board')[];
}

export type QuestS2C =
  | { t: 'dialogue'; view: DialogueView | null }
  /** Full authoritative progress + the effects that just happened (for toasts). */
  | { t: 'quest_state'; progress: LandProgress; effects: QuestEffect[] }
  | { t: 'land_world'; flags: string[]; cleared: string[] }
  | { t: 'quest_result'; ok: boolean; message: string };

const str = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && /^[a-z0-9_:.#-]+$/i.test(v);

/** Parse untrusted JSON into a QuestC2S message, or null. */
export function parseQuestMessage(data: unknown): QuestC2S | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  switch (d.t) {
    case 'npc_talk': return str(d.npc) ? { t: 'npc_talk', npc: d.npc } : null;
    case 'npc_end': return str(d.npc) ? { t: 'npc_end', npc: d.npc } : null;
    case 'npc_choose':
      return str(d.npc) && str(d.node) && Number.isInteger(d.index) && (d.index as number) >= 0 && (d.index as number) < 16
        ? { t: 'npc_choose', npc: d.npc, node: d.node, index: d.index as number } : null;
    case 'search_container': return str(d.id) ? { t: 'search_container', id: d.id } : null;
    case 'gather': return str(d.id) ? { t: 'gather', id: d.id } : null;
    case 'repair_structure': return str(d.id) ? { t: 'repair_structure', id: d.id } : null;
    case 'enter_zone': return str(d.zone) ? { t: 'enter_zone', zone: d.zone } : null;
    case 'abandon_quest': return str(d.quest) ? { t: 'abandon_quest', quest: d.quest } : null;
    default: return null;
  }
}
export type { QuestObjectiveKind };
