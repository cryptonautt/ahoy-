// Quest, NPC and dialogue schemas (Goal 3). Pure data types: no logic, no imports from client/server.
// Per-player progress is stored in the contract's LandProgress (shared/src/mod/contract.ts); the engine (engine.ts)
// is a pure reducer over it, so the server and the client run the SAME function.
import type { ItemId, ItemStack, NpcId, QuestId, RewardBundle, WorldFlagId, ZoneId } from '../mod/contract.js';

// ───────── Objectives (spec §14.1) ─────────

export const OBJECTIVE_KINDS = [
  'talk',      // talk to an NPC                    target = NpcId
  'visit',     // reach a location                  target = ZoneId / place id
  'collect',   // pick up an item/material          target = ItemId (progress = count held gained)
  'deliver',   // hand items to an NPC              target = ItemId (consumes from inventory)
  'kill',      // defeat enemies                    target = EnemyArchetypeId or encounter-specific id
  'clear',     // clear an encounter area           target = encounter id
  'search',    // search a container / wreckage     target = container id
  'repair',    // repair a structure                target = structure id
  'activate',  // pull a lever / light a beacon     target = mechanism id
  'find',      // find a key / relic / chart        target = ItemId
  'dive',      // reach depth / retrieve underwater target = object id
  'carry',     // escort / carry cargo to a place   target = cargo id
  'boss',      // defeat a boss / champion          target = boss id
  'return',    // return to an NPC (turn-in)        target = NpcId
  'discover',  // discover landmark / hidden route  target = landmark id
] as const;
export type QuestObjectiveKind = typeof OBJECTIVE_KINDS[number];

export interface ObjectiveDef {
  /** Unique within the quest. */
  id: string;
  kind: QuestObjectiveKind;
  target: string;
  /** How many events are needed (default 1). */
  count?: number;
  /** Optional objectives never block completion. */
  optional?: boolean;
  /** Only open once all of these objective ids are complete. Absent = open immediately (flexible order). */
  after?: string[];
  /** Journal text. */
  text: string;
  /** Soft location hint (a clue, not a waypoint). */
  hint?: string;
  /** Zone to show on the map/journal. */
  zone?: ZoneId;
}

// ───────── Quests (spec §14.2) ─────────

export interface QuestPrereq {
  quests?: QuestId[];   // each must be 'claimed'
  flags?: WorldFlagId[];
  items?: { item: ItemId; qty: number }[];
}

export interface QuestDef {
  id: QuestId;
  name: string;
  summary: string;
  giver?: NpcId;
  /** Island this belongs to (journal grouping). */
  island?: string;
  prerequisites?: QuestPrereq;
  /** Start as soon as prerequisites are met (no NPC needed), e.g. landing at Net Landing. */
  autoStart?: boolean;
  objectives: ObjectiveDef[];
  rewards: RewardBundle;
  /** Items handed to the player when the quest STARTS (e.g. a chart fragment from the giver). Granted once per start. */
  startItems?: ItemStack[];
  /** World-state flags set exactly once when the quest is CLAIMED (visible world changes). */
  worldChanges?: WorldFlagId[];
  /** Abandonable by the player (back to available; progress dropped). Default false for story quests. */
  abandonable?: boolean;
  /** Repeatable bounty-board style quest: may be re-accepted after claim (rewards still claimed once per cycle id). */
  repeatable?: boolean;
}

/** Derived status (unavailable/available are computed from prerequisites; the rest are stored in LandProgress). */
export type QuestStatus = 'unavailable' | 'available' | 'active' | 'completed' | 'claimed' | 'failed';

// ───────── Events & effects ─────────

/** Something that happened in the world to one player. Server validates before feeding it in. */
export interface QuestEvent { kind: QuestObjectiveKind; target: string; qty?: number }

export type QuestEffect =
  | { t: 'quest_started'; quest: QuestId }
  | { t: 'objective_progress'; quest: QuestId; objective: string; have: number; need: number }
  | { t: 'objective_done'; quest: QuestId; objective: string }
  | { t: 'quest_completed'; quest: QuestId }
  | { t: 'quest_claimed'; quest: QuestId }
  | { t: 'quest_abandoned'; quest: QuestId }
  | { t: 'gold'; amount: number }
  | { t: 'item'; item: ItemId; qty: number }
  /** `world` = a quest worldChange (shared, visible to all); otherwise a private per-player flag. */
  | { t: 'flag'; flag: WorldFlagId; world?: boolean }
  | { t: 'unlock'; id: string }
  | { t: 'rejected'; reason: string };

// ───────── NPCs (spec §9.3, §13.3) ─────────

export type NpcService = 'dialogue' | 'merchant' | 'training' | 'board' | 'rumors' | 'workbench';

export interface NpcDef {
  id: NpcId;
  name: string;
  title: string;
  island: string;
  /** Where they stand: bound to the generated layout so nothing is hard-coded. */
  anchor:
    | { by: 'villager_role'; settlement: 'village' | 'hamlet'; hamlet?: string; role: 'merchant' | 'fisher' | 'guard' | 'child' | 'elder' | 'villager'; index?: number }
    | { by: 'building'; settlement: 'village' | 'hamlet'; hamlet?: string; building: string }
    | { by: 'zone'; zone: ZoneId };
  services: NpcService[];
  /** Interaction range (m). */
  range: number;
  /** Silhouette hint for the character renderer (Goal 4 owns models). */
  look: string;
  dialogue: string; // DialogueDef id
}

// ───────── Dialogue (spec §13.4) ─────────

export type DialogueCond =
  | { met: boolean }                                       // has the player talked to this NPC before
  | { quest: QuestId; status: QuestStatus | QuestStatus[] }
  | { flag: WorldFlagId; set?: boolean }                   // default set=true
  | { item: ItemId; qty?: number }                         // player holds at least qty (default 1)
  | { objective: { quest: QuestId; id: string }; done: boolean }
  | { not: DialogueCond };

export type DialogueAction =
  | { t: 'accept'; quest: QuestId }
  | { t: 'claim'; quest: QuestId }
  | { t: 'event'; event: QuestEvent }       // e.g. talk/deliver recorded on choosing the option
  | { t: 'shop' }                           // open the merchant UI (existing trade flow)
  | { t: 'train' }
  | { t: 'board' };                         // open the contract board

export interface DialogueChoice {
  text: string;
  /** Only shown when all conditions hold. */
  when?: DialogueCond[];
  actions?: DialogueAction[];
  /** Next node id; absent = end the conversation. */
  next?: string;
}

export interface DialogueNode {
  id: string;
  /** First matching variant wins (author most-specific first). Keep text to ~2 short lines. */
  variants: { when?: DialogueCond[]; text: string; choices?: DialogueChoice[] }[];
}

export interface DialogueDef { id: string; npc: NpcId; start: string; nodes: DialogueNode[] }
