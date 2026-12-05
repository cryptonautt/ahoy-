// Generic, pure dialogue evaluation: pick the first variant whose conditions hold, filter choices, run actions
// through the quest engine. Used identically by the client (to render) and the server (to validate a chosen action).
import type { LandProgress } from '../mod/contract.js';
import { acceptQuest, applyEvent, claimQuest, hasFlag, hasMet, itemCount, markMet, objectiveDone, questStatus, type QuestDefs, type Step } from './engine.js';
import type { DialogueAction, DialogueChoice, DialogueCond, DialogueDef, NpcDef } from './types.js';

export function evalCond(defs: QuestDefs, p: LandProgress, npc: string, c: DialogueCond): boolean {
  if ('not' in c) return !evalCond(defs, p, npc, c.not);
  if ('met' in c) return hasMet(p, npc) === c.met;
  if ('quest' in c) {
    const st = questStatus(defs, p, c.quest);
    return Array.isArray(c.status) ? c.status.includes(st) : st === c.status;
  }
  if ('flag' in c) return hasFlag(p, c.flag) === (c.set ?? true);
  if ('item' in c) return itemCount(p, c.item) >= (c.qty ?? 1);
  if ('objective' in c) {
    const q = defs.get(c.objective.quest);
    const i = q ? q.objectives.findIndex(o => o.id === c.objective.id) : -1;
    return !!q && i >= 0 && p.quests[q.id] !== undefined && (objectiveDone(p, q, i) || p.quests[q.id] === 'claimed') === c.done;
  }
  return false;
}
const all = (defs: QuestDefs, p: LandProgress, npc: string, cs?: DialogueCond[]): boolean => (cs ?? []).every(c => evalCond(defs, p, npc, c));

export interface ShownNode { id: string; text: string; choices: { index: number; choice: DialogueChoice }[] }

/** What the NPC says now. Undefined when the node id is unknown. */
export function showNode(defs: QuestDefs, p: LandProgress, d: DialogueDef, nodeId: string | undefined): ShownNode | undefined {
  const node = d.nodes.find(n => n.id === (nodeId ?? d.start));
  if (!node) return undefined;
  const v = node.variants.find(x => all(defs, p, d.npc, x.when));
  if (!v) return undefined;
  const choices = (v.choices ?? []).map((choice, index) => ({ index, choice })).filter(c => all(defs, p, d.npc, c.choice.when));
  return { id: node.id, text: v.text, choices };
}

export interface ChoiceResult extends Step { next: string | undefined; opens: ('shop' | 'train' | 'board')[] }

/**
 * Apply a chosen option. Re-checks that the choice is currently visible (so a stale/forged choice index does nothing),
 * then runs each action; quest actions are idempotent in the engine, so repeated talking never duplicates rewards.
 */
export function choose(defs: QuestDefs, p0: LandProgress, d: DialogueDef, nodeId: string, index: number): ChoiceResult {
  const shown = showNode(defs, p0, d, nodeId);
  const pick = shown?.choices.find(c => c.index === index);
  if (!shown || !pick) return { state: p0, effects: [{ t: 'rejected', reason: 'choice not available' }], next: undefined, opens: [] };
  let state = p0;
  const effects: Step['effects'] = [];
  const opens: ChoiceResult['opens'] = [];
  for (const a of pick.choice.actions ?? []) {
    const r = runAction(defs, state, a);
    state = r.state; effects.push(...r.effects);
    if (a.t === 'shop' || a.t === 'train' || a.t === 'board') opens.push(a.t);
  }
  return { state: markMet(state, d.npc), effects, next: pick.choice.next, opens };
}

function runAction(defs: QuestDefs, p: LandProgress, a: DialogueAction): Step {
  switch (a.t) {
    case 'accept': return acceptQuest(defs, p, a.quest);
    case 'claim': return claimQuest(defs, p, a.quest);
    case 'event': return applyEvent(defs, p, a.event);
    default: return { state: p, effects: [] };
  }
}

/** Begin talking to an NPC: feeds a `talk` event so "talk to X" objectives advance. "Met" is recorded by endTalk/choose. */
export function beginTalk(defs: QuestDefs, p: LandProgress, npc: NpcDef): Step {
  return applyEvent(defs, p, { kind: 'talk', target: npc.id });
}
/** Conversation closed: the NPC remembers the player (first-meeting lines stop showing). */
export const endTalk = (p: LandProgress, npc: NpcDef): LandProgress => markMet(p, npc.id);
