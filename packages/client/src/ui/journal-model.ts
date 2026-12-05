// Pure view-model for the quest journal (spec §14.4): what to show, never how. Tested without a DOM.
import { questStatus, objectiveDone, objectiveProgress, openObjectives, type LandProgress, type QuestDef, type QuestDefs } from '@ahoy/shared';

export interface ObjectiveRow { text: string; hint?: string; zone?: string; have: number; need: number; done: boolean; optional: boolean; open: boolean }
export interface QuestCard {
  id: string; name: string; summary: string; island?: string; status: 'active' | 'completed' | 'claimed';
  objectives: ObjectiveRow[];
  /** Short reward line, e.g. "40 gold, 2 Salvage Scrap". */
  reward: string;
  /** Completed quests: where to turn it in. */
  turnIn?: string;
}
export interface JournalView { active: QuestCard[]; ready: QuestCard[]; history: QuestCard[]; available: { id: string; name: string; giver?: string }[] }

const need = (n: number | undefined): number => Math.max(1, n ?? 1);

export function rewardLine(q: QuestDef, nameOf: (item: string) => string = i => i): string {
  const r = q.rewards, parts: string[] = [];
  if (r.gold) parts.push(`${r.gold} gold`);
  for (const i of r.items ?? []) parts.push(`${i.qty > 1 ? i.qty + ' ' : ''}${nameOf(i.item)}`);
  return parts.join(', ');
}

function card(defs: QuestDefs, p: LandProgress, q: QuestDef, status: QuestCard['status'], nameOf?: (i: string) => string, npcName?: (id: string) => string): QuestCard {
  const open = new Set(openObjectives(p, q).map(o => o.id));
  return {
    id: q.id, name: q.name, summary: q.summary, island: q.island, status,
    objectives: q.objectives.map((o, i) => ({
      text: o.text, hint: o.hint, zone: o.zone, have: Math.min(need(o.count), objectiveProgress(p, q, i)), need: need(o.count),
      done: objectiveDone(p, q, i), optional: !!o.optional, open: open.has(o.id),
    })),
    reward: rewardLine(q, nameOf),
    turnIn: status === 'completed' && q.giver ? (npcName?.(q.giver) ?? q.giver) : undefined,
  };
}

export function journalView(defs: QuestDefs, p: LandProgress, nameOf?: (i: string) => string, npcName?: (id: string) => string): JournalView {
  const v: JournalView = { active: [], ready: [], history: [], available: [] };
  for (const q of defs.values()) {
    const st = questStatus(defs, p, q.id);
    if (st === 'active') v.active.push(card(defs, p, q, 'active', nameOf, npcName));
    else if (st === 'completed') v.ready.push(card(defs, p, q, 'completed', nameOf, npcName));
    else if (st === 'claimed') v.history.push(card(defs, p, q, 'claimed', nameOf, npcName));
    else if (st === 'available' && !q.autoStart) v.available.push({ id: q.id, name: q.name, giver: q.giver ? npcName?.(q.giver) ?? q.giver : undefined });
  }
  return v;
}

/** The single line for the always-on HUD tracker: the first open required objective of the newest active quest. */
export function trackerLine(v: JournalView): string | null {
  const q = v.ready[0] ?? v.active[0];
  if (!q) return null;
  if (q.status === 'completed') return `${q.name}: return to ${q.turnIn ?? 'the quest giver'}`;
  const o = q.objectives.find(x => x.open && !x.done && !x.optional) ?? q.objectives.find(x => x.open && !x.done);
  if (!o) return q.name;
  return `${q.name}: ${o.text}${o.need > 1 ? ` (${o.have}/${o.need})` : ''}`;
}

/** Dialogue choices that open a screen nobody has built yet must not dead-end: say so. 'shop' is handled by ui/island-shop.ts. */
export function opensNotice(opens: readonly string[] | undefined): string | null {
  if (!opens?.length) return null;
  if (opens.includes('train')) return 'The Blade-Hand talks you through it. Formal training is not open yet.';
  if (opens.includes('board') && !opens.includes('shop')) return 'No contracts are posted on the board yet.';
  return null;
}
