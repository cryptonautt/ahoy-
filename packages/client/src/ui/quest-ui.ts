// DOM for quests: HUD tracker, journal (J / button), NPC dialogue box and reward toasts. Logic lives in journal-model.ts
// and QuestWorld; this file only renders, so it stays small. The host calls `refresh()` when QuestWorld.progress changes.
import type { QuestEffect } from '@ahoy/shared';
import type { QuestWorld, QuestWorldHooks } from '../world/quest-world';
import { button, h, setText } from './dom';
import type { ConfirmCardOpts } from './confirm-card';
import { journalView, trackerLine, type QuestCard } from './journal-model';
import { NOTIFICATIONS } from './notifications';

type DialogueView = NonNullable<Parameters<NonNullable<QuestWorldHooks['onDialogue']>>[0]>;

export class QuestUI {
  readonly el: HTMLElement;
  /** One-line tracker; the HUD hosts it in its quest row beside the JOURNAL button (ui/hud.ts questRow). */
  readonly tracker = h('div', 'quest-tracker');
  private journal = h('div', 'quest-journal', { role: 'dialog', 'aria-label': 'Quest journal' });
  private box = h('div', 'npc-dialogue', { role: 'dialog', 'aria-live': 'polite' });
  private toast = h('div', 'quest-toast');
  private toastTimer = 0;
  private npc: string | null = null;
  /** Host hook: the conversation closed (resume movement). */
  onClose: () => void = () => {};
  /** Host hook: ask "Accept quest?" through the shared ConfirmCard before an accepting choice is sent (none = send straight away). */
  confirm: ((o: ConfirmCardOpts) => void) | null = null;
  /** Host hook: journal opened/closed (pause on-foot movement while it is up). */
  onJournal: (open: boolean) => void = () => {};
  get dialogueOpen(): boolean { return !this.box.hidden; }
  get journalOpen(): boolean { return !this.journal.hidden; }

  constructor(private readonly world: QuestWorld, private readonly names: { item(id: string): string; npc(id: string): string }) {
    this.journal.hidden = this.box.hidden = this.toast.hidden = this.tracker.hidden = true;
    // The JOURNAL button lives in the HUD toolbar row (ui/hud.ts), not here: a free-floating top-right button sat on
    // top of the HUD's own toolbar (Map / Crew / Skills / Settings) and covered it.
    this.el = h('div', 'quest-root', null, this.journal, this.box, this.toast);
  }

  toggleJournal(): void { this.journal.hidden = !this.journal.hidden; if (!this.journal.hidden) this.renderJournal(); this.onJournal(!this.journal.hidden); }

  refresh(): void {
    const v = journalView(this.world.defs, this.world.progress, this.names.item, this.names.npc);
    const line = trackerLine(v);
    this.tracker.hidden = !line;
    if (line) { const [q, ...rest] = line.split(': '); this.tracker.replaceChildren(h('strong', null, null, q + ': '), rest.join(': ')); }
    if (!this.journal.hidden) this.renderJournal();
  }

  showDialogue(view: DialogueView | null): void {
    if (!view || (!view.text && !view.choices.length)) { this.box.hidden = true; this.npc = null; this.onClose(); return; }
    this.npc = view.npc;
    const choices = view.choices.map(c => button(c.text, 'npc-choice', () => {
      const send = () => this.world.choose(view.npc, view.node, c.index);
      const q = c.accept ? this.world.defs.get(c.accept) : undefined;
      if (q && this.confirm) this.confirm({ title: 'Accept this quest?', itemLabel: q.name, info: [q.summary], onConfirm: send });
      else send();
    }));
    if (!choices.length) choices.push(button('Goodbye', 'npc-choice', () => this.close()));
    this.box.replaceChildren(h('div', 'npc-name', null, this.names.npc(view.npc)), h('div', 'npc-text', null, view.text), h('div', 'npc-choices', null, ...choices));
    this.box.hidden = false;
  }
  close(): void { if (this.npc) this.world.endTalk(this.npc); this.box.hidden = true; this.npc = null; this.onClose(); }

  /** Short toasts for the effects the server just reported. */
  announce(effects: QuestEffect[]): void {
    const lines: string[] = [];
    for (const e of effects) {
      if (e.t === 'quest_started') lines.push('New quest: ' + (this.world.defs.get(e.quest)?.name ?? e.quest));
      else if (e.t === 'objective_done') lines.push('Objective complete');
      else if (e.t === 'quest_completed') lines.push('Quest complete: ' + (this.world.defs.get(e.quest)?.name ?? e.quest));
      else if (e.t === 'gold') lines.push(`+${e.amount} gold`);
      else if (e.t === 'item' && e.qty > 0) lines.push(`+${e.qty} ${this.names.item(e.item)}`);
    }
    if (!lines.length) return;
    if (!NOTIFICATIONS.enabled) return;
    setText(this.toast, lines.slice(0, 3).join(' · '));
    this.toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toast.hidden = true; }, 3200);
  }

  private renderJournal(): void {
    const v = journalView(this.world.defs, this.world.progress, this.names.item, this.names.npc);
    const card = (c: QuestCard) => h('div', 'quest-card', null,
      h('h4', null, null, c.name), h('p', null, null, c.summary),
      h('ul', null, null, ...c.objectives.map(o => h('li', `${o.done ? 'is-done' : ''} ${!o.open && !o.done ? 'is-locked' : ''} ${o.optional ? 'is-optional' : ''}`.trim(), null,
        `${o.text}${o.need > 1 ? ` (${o.have}/${o.need})` : ''}`, o.open && !o.done && o.hint ? h('small', null, null, o.hint) : null))),
      c.turnIn ? h('div', 'quest-reward', null, `Return to ${c.turnIn} to claim`) : null,
      c.reward ? h('div', 'quest-reward', null, `Reward: ${c.reward}`) : null);
    const section = (title: string, cs: QuestCard[]) => cs.length ? [h('div', 'quest-section', null, title), ...cs.map(card)] : [];
    this.journal.replaceChildren(
      h('div', 'quest-head', null, h('strong', null, null, 'Journal'), button('Close', 'quest-close', () => { this.journal.hidden = true; this.onJournal(false); })),
      ...section('Ready to turn in', v.ready), ...section('Active', v.active),
      ...(v.available.length ? [h('div', 'quest-section', null, 'Heard about'), ...v.available.map(a => h('p', null, null, `${a.name}${a.giver ? ' — ask ' + a.giver : ''}`))] : []),
      ...section('Completed', v.history));
    if (!v.ready.length && !v.active.length && !v.history.length) this.journal.append(h('p', null, null, 'No quests yet. Step ashore and talk to the locals.'));
  }
}
