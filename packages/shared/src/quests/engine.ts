// Pure quest reducer. Every function takes the player's LandProgress and returns a NEW one plus effects
// (gold, items to add elsewhere, flags, toasts). Nothing here touches the clock, random or the DOM, so the
// server can run exactly the same call to validate what a client reports.
import type { ItemId, LandProgress, QuestId, WorldFlagId } from '../mod/contract.js';
import type { ObjectiveDef, QuestDef, QuestEffect, QuestEvent, QuestStatus } from './types.js';

export type QuestDefs = ReadonlyMap<QuestId, QuestDef>;
export interface Step { state: LandProgress; effects: QuestEffect[] }

export function indexQuests(list: readonly QuestDef[]): QuestDefs {
  return new Map(list.map(q => [q.id, q]));
}

const clone = (p: LandProgress): LandProgress => ({
  ...p, quests: { ...p.quests }, objectives: { ...p.objectives }, items: { ...p.items },
  weaponTiers: { ...p.weaponTiers }, flags: [...p.flags], claimedRewards: [...p.claimedRewards],
});
const reject = (state: LandProgress, reason: string): Step => ({ state, effects: [{ t: 'rejected', reason }] });
const need = (o: ObjectiveDef): number => Math.max(1, o.count ?? 1);

export const hasFlag = (p: LandProgress, f: WorldFlagId): boolean => p.flags.includes(f);
export const metFlag = (npc: string): WorldFlagId => `met:${npc}`;
export const hasMet = (p: LandProgress, npc: string): boolean => hasFlag(p, metFlag(npc));
export const itemCount = (p: LandProgress, i: ItemId): number => p.items[i] ?? 0;

/** Reward-claim key: unique per quest and per repeat cycle, so a reward is granted once per cycle. */
function cycleOf(p: LandProgress, id: QuestId): number {
  const pre = `quest:${id}#`;
  return p.claimedRewards.filter(k => k.startsWith(pre)).length;
}
const rewardKey = (p: LandProgress, id: QuestId): string => `quest:${id}#${cycleOf(p, id)}`;

// ───────── Status ─────────

export function prerequisitesMet(defs: QuestDefs, p: LandProgress, q: QuestDef): boolean {
  const pre = q.prerequisites;
  if (!pre) return true;
  if (pre.quests?.some(id => defs.get(id) === undefined || p.quests[id] !== 'claimed' && !isRepeatClaimed(p, id))) return false;
  if (pre.flags?.some(f => !hasFlag(p, f))) return false;
  if (pre.items?.some(i => itemCount(p, i.item) < i.qty)) return false;
  return true;
}
/** A repeatable quest that has been claimed and reset still counts as claimed once for prerequisites. */
const isRepeatClaimed = (p: LandProgress, id: QuestId): boolean => cycleOf(p, id) > 0;

export function questStatus(defs: QuestDefs, p: LandProgress, id: QuestId): QuestStatus {
  const q = defs.get(id);
  if (!q) return 'unavailable';
  const s = p.quests[id];
  if (s) return s;
  return prerequisitesMet(defs, p, q) ? 'available' : 'unavailable';
}

export function objectiveProgress(p: LandProgress, q: QuestDef, idx: number): number {
  return p.objectives[q.id]?.[idx] ?? 0;
}
export const objectiveDone = (p: LandProgress, q: QuestDef, idx: number): boolean =>
  objectiveProgress(p, q, idx) >= need(q.objectives[idx]!);

/** Objectives currently open to progress: not done, and every `after` dependency done. */
export function openObjectives(p: LandProgress, q: QuestDef): ObjectiveDef[] {
  return q.objectives.filter((o, i) => {
    if (objectiveDone(p, q, i)) return false;
    return (o.after ?? []).every(aid => {
      const j = q.objectives.findIndex(x => x.id === aid);
      return j >= 0 && objectiveDone(p, q, j);
    });
  });
}

export const questComplete = (p: LandProgress, q: QuestDef): boolean =>
  q.objectives.every((o, i) => o.optional || objectiveDone(p, q, i));

// ───────── Transitions ─────────

/** Auto-start every quest whose prerequisites are met and that is `autoStart`. Call after any state change. */
export function refresh(defs: QuestDefs, p0: LandProgress): Step {
  let state = p0;
  const effects: QuestEffect[] = [];
  for (let pass = 0; pass < 8; pass++) {          // chains of autoStart quests settle in a few passes
    let changed = false;
    for (const q of defs.values()) {
      if (!q.autoStart || state.quests[q.id] || (cycleOf(state, q.id) > 0)) continue;
      if (!prerequisitesMet(defs, state, q)) continue;
      const r = start(defs, state, q.id);
      state = r.state; effects.push(...r.effects); changed = true;
    }
    if (!changed) break;
  }
  return { state, effects };
}

function start(defs: QuestDefs, p: LandProgress, id: QuestId): Step {
  const q = defs.get(id)!;
  const s = clone(p);
  s.quests[id] = 'active';
  s.objectives[id] = q.objectives.map(() => 0);
  const effects: QuestEffect[] = [{ t: 'quest_started', quest: id }];
  for (const it of q.startItems ?? []) {
    s.items[it.item] = itemCount(s, it.item) + it.qty;
    effects.push({ t: 'item', item: it.item, qty: it.qty });
  }
  // Things the player already did before accepting count (spec §15: optional discoveries in any order): items held,
  // containers searched, zones reached, encounters cleared. Repeat passes so `after` chains seed in order.
  for (let pass = 0; pass < q.objectives.length; pass++) {
    let changed = false;
    q.objectives.forEach((o, i) => {
      if (objectiveDone(s, q, i)) return;
      if (!(o.after ?? []).every(aid => { const j = q.objectives.findIndex(x => x.id === aid); return j >= 0 && objectiveDone(s, q, j); })) return;
      let have = 0;
      if (o.kind === 'collect' || o.kind === 'find') have = Math.min(need(o), itemCount(s, o.target));
      else if (o.kind === 'search') have = s.claimedRewards.includes(`container:${o.target}`) ? 1 : 0;
      else if (o.kind === 'visit' || o.kind === 'discover') have = s.flags.includes(`visited:${o.target}`) ? 1 : 0;
      else if (o.kind === 'clear') have = s.flags.includes(`cleared:${o.target}`) ? 1 : 0;
      if (have > 0) { s.objectives[id]![i] = have; changed = true; }
    });
    if (!changed) break;
  }
  const done = settle(defs, s, id);
  return { state: done.state, effects: [...effects, ...done.effects] };
}

/** Accept an available quest (NPC offer). Re-accepting an active/claimed quest is rejected, never restarted. */
export function acceptQuest(defs: QuestDefs, p: LandProgress, id: QuestId): Step {
  const q = defs.get(id);
  if (!q) return reject(p, 'unknown quest');
  const st = questStatus(defs, p, id);
  if (st === 'claimed' && q.repeatable) {
    const s = clone(p);
    delete s.quests[id]; delete s.objectives[id];
    return start(defs, s, id);
  }
  if (st !== 'available') return reject(p, `quest is ${st}`);
  return start(defs, p, id);
}

export function abandonQuest(defs: QuestDefs, p: LandProgress, id: QuestId): Step {
  const q = defs.get(id);
  if (!q || p.quests[id] !== 'active') return reject(p, 'not active');
  if (!q.abandonable) return reject(p, 'cannot abandon this quest');
  const s = clone(p);
  delete s.quests[id]; delete s.objectives[id];
  return { state: s, effects: [{ t: 'quest_abandoned', quest: id }] };
}

/** Mark completed if all required objectives are done. Mutates `s` (already a clone). */
function settle(defs: QuestDefs, s: LandProgress, id: QuestId): Step {
  const q = defs.get(id)!;
  if (s.quests[id] === 'active' && questComplete(s, q)) {
    s.quests[id] = 'completed';
    return { state: s, effects: [{ t: 'quest_completed', quest: id }] };
  }
  return { state: s, effects: [] };
}

/** Feed one world event to every active quest. Out-of-order events simply don't match closed objectives. */
export function applyEvent(defs: QuestDefs, p: LandProgress, ev: QuestEvent): Step {
  let state = clone(p);
  const effects: QuestEffect[] = [];
  const qty = Math.max(1, Math.floor(ev.qty ?? 1));
  // Remember one-off facts even when no quest is listening yet, so a quest accepted later can credit them.
  const mark = ev.kind === 'search' ? `container:${ev.target}` : null;
  if (mark && !state.claimedRewards.includes(mark)) state.claimedRewards.push(mark);
  const fl = ev.kind === 'visit' || ev.kind === 'discover' ? `visited:${ev.target}` : ev.kind === 'clear' ? `cleared:${ev.target}` : null;
  if (fl && !state.flags.includes(fl)) state.flags.push(fl);
  for (const q of defs.values()) {
    if (state.quests[q.id] !== 'active') continue;
    for (const o of openObjectives(state, q)) {
      if (o.kind !== ev.kind || o.target !== ev.target) continue;
      const i = q.objectives.indexOf(o);
      const arr = (state.objectives[q.id] ??= q.objectives.map(() => 0));
      let add = qty;
      if (o.kind === 'deliver') {                       // hand-ins consume what they use
        add = Math.min(qty, need(o) - (arr[i] ?? 0), itemCount(state, o.target));
        if (add <= 0) continue;
        state.items[o.target] = itemCount(state, o.target) - add;
        effects.push({ t: 'item', item: o.target, qty: -add });
      }
      const before = arr[i] ?? 0;
      arr[i] = Math.min(need(o), before + add);
      effects.push({ t: 'objective_progress', quest: q.id, objective: o.id, have: arr[i]!, need: need(o) });
      if (before < need(o) && arr[i]! >= need(o)) effects.push({ t: 'objective_done', quest: q.id, objective: o.id });
    }
    const r = settle(defs, state, q.id);
    effects.push(...r.effects);
  }
  const r = refresh(defs, state);
  return { state: r.state, effects: [...effects, ...r.effects] };
}

/** Put items in the player's bag and feed `collect`/`find` objectives. Loot, gathering and search rewards go through here. */
export function grantItem(defs: QuestDefs, p: LandProgress, item: ItemId, qty: number): Step {
  if (qty <= 0) return reject(p, 'bad quantity');
  const s = clone(p);
  s.items[item] = itemCount(s, item) + qty;
  const effects: QuestEffect[] = [{ t: 'item', item, qty }];
  let r = applyEvent(defs, s, { kind: 'collect', target: item, qty });
  effects.push(...r.effects);
  r = applyEvent(defs, r.state, { kind: 'find', target: item, qty });
  return { state: r.state, effects: [...effects, ...r.effects] };
}

/**
 * Claim a completed quest's rewards. Idempotent: a second call (double click, replayed packet, talking to the giver
 * again) is rejected and grants nothing. World changes are flagged exactly once.
 */
export function claimQuest(defs: QuestDefs, p: LandProgress, id: QuestId): Step {
  const q = defs.get(id);
  if (!q) return reject(p, 'unknown quest');
  if (p.quests[id] !== 'completed') return reject(p, p.quests[id] === 'claimed' ? 'already claimed' : 'not completed');
  const key = rewardKey(p, id);
  if (p.claimedRewards.includes(key)) return reject(p, 'already claimed');
  let state = clone(p);
  state.quests[id] = 'claimed';
  state.claimedRewards.push(key);
  const effects: QuestEffect[] = [{ t: 'quest_claimed', quest: id }];
  const addFlag = (f: WorldFlagId, world: boolean) => {
    if (state.flags.includes(f)) return;
    state.flags.push(f);
    effects.push({ t: 'flag', flag: f, world });
  };
  if (q.rewards.gold) effects.push({ t: 'gold', amount: q.rewards.gold });
  for (const f of q.rewards.flags ?? []) addFlag(f, false);
  for (const f of q.worldChanges ?? []) addFlag(f, true);
  for (const u of q.rewards.unlocks ?? []) effects.push({ t: 'unlock', id: u });
  for (const it of q.rewards.items ?? []) {
    const r = grantItem(defs, state, it.item, it.qty);   // items may satisfy other quests' collect objectives
    state = r.state; effects.push(...r.effects);
  }
  const r = refresh(defs, state);   // a claimed quest may unlock autoStart followers
  return { state: r.state, effects: [...effects, ...r.effects] };
}

/** Record that the player has spoken with an NPC (drives "met" dialogue variants). Idempotent. */
export function markMet(p: LandProgress, npc: string): LandProgress {
  if (hasMet(p, npc)) return p;
  const s = clone(p);
  s.flags.push(metFlag(npc));
  return s;
}
