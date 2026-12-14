// Goal 5 HUD: Wreck Captain bar + telegraph banner, hazard and gate toasts, and the gate interactables.
import { GATES, gatePos, type IslandsRuntimeS2C } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import type { QuestWorld } from '../world/quest-world';
import { interactRegistry } from '../world/interact';
import { h, setText } from './dom';
import { bossHud, gateToast, hazardToast, type BossHud } from './island-hud-model';
import './island-hud.css';
import { NOTIFICATIONS } from './notifications';

const BOSS_IDLE_HIDE_MS = 8000;

export function mountIslandHud(root: HTMLElement, store: Store, net: Connection, world: QuestWorld): HTMLElement {
  const name = h('div', 'ihud-boss-name');
  const fill = h('div', 'ihud-boss-fill');
  const hp = h('div', 'ihud-boss-hp');
  const phase = h('div', 'ihud-boss-phase');
  const banner = h('div', 'ihud-boss-banner', { 'aria-live': 'assertive' });
  const bar = h('div', 'ihud-boss', { role: 'progressbar', 'aria-label': 'Boss health' }, name, h('div', 'ihud-boss-track', null, fill), h('div', 'ihud-boss-row', null, phase, hp), banner);
  bar.hidden = true;
  const toast = h('div', 'ihud-toast', { role: 'status' });
  toast.hidden = true;
  const el = h('div', 'ihud-root', null, bar, toast);
  root.append(el);

  let state: BossHud | null = null;
  let hideTimer = 0, toastTimer = 0;
  const say = (text: string, ms = 3200) => { if (!NOTIFICATIONS.enabled) return; setText(toast, text); toast.hidden = false; clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { toast.hidden = true; }, ms); };

  store.onMessage(m => {
    const r = m as IslandsRuntimeS2C;
    if (r.t === 'isl_boss') {
      state = bossHud(r, state);
      setText(name, state.name); setText(hp, state.hpText); setText(phase, state.phase); setText(banner, state.banner);
      fill.style.width = `${state.pct}%`;
      bar.dataset.tone = state.tone;
      bar.setAttribute('aria-valuenow', String(state.pct));
      bar.hidden = false;
      clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => { bar.hidden = true; state = null; }, state.tone === 'dead' ? 6000 : BOSS_IDLE_HIDE_MS);
    } else if (r.t === 'isl_hazard') say(hazardToast(r), 2600);
    else if (r.t === 'isl_gate') { const g = gateToast(r); store.toast(g.text, g.kind); }
  });

  // One interactable per gate (positions differ, priority 10: world objects). Hidden once the island-wide flag is set (cache gates stay until you have collected yours).
  for (const g of GATES) {
    const pos = gatePos(g);
    if (!pos) continue;
    interactRegistry.register({
      id: g.id, kind: 'door', pos, range: 3.2, priority: 10, prompt: g.prompt,
      valid: () => !world.isFlag(g.opens) || (!!g.reward && !world.progress.claimedRewards.includes(`gate:${g.id}`)), activate: () => net.send({ t: 'isl_gate', gateId: g.id }),
    });
  }
  return el;
}
