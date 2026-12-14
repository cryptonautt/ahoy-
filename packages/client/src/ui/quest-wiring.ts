// Hooks the quest feature into the running client: server messages -> QuestWorld, interactables -> the shared registry,
// J / Esc keys, movement pause while talking, and zone-entry reports. One call from ui/index.ts; nothing else is touched.
import { BRANNOCK, ITEM_BY_ID, SALTBORN_NPCS, VOYAGE_CHAIN, VOYAGE_NPCS, VOYAGE_ZONE, anchoragePos, saltbornLayout, type QuestS2C } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { QuestWorld, setQuestWorld } from '../world/quest-world';
import { interactRegistry } from '../world/interact';
import { getOnFoot } from '../world/onfoot';
import { QuestUI } from './quest-ui';
import { showConfirmCard } from './confirm-card';
import type { Modal } from './modal';
import { opensNotice } from './journal-model';
import './quest.css';
import { keyMatches } from '../state/controls';

const QUEST_MSGS = new Set(['dialogue', 'quest_state', 'land_world', 'quest_result']);
const NPC_NAMES = new Map<string, string>([...SALTBORN_NPCS, ...VOYAGE_NPCS, BRANNOCK].map(n => [n.id, n.name]));
// Faction champions speak their defeat line through the dialogue box under their own name.
for (const s of VOYAGE_CHAIN) NPC_NAMES.set(s.champion.id, s.champion.name);

export function mountQuests(root: HTMLElement, store: Store, net: Connection, modal?: Modal): { el: HTMLElement; world: QuestWorld; ui: QuestUI } {
  let ui!: QuestUI;
  let talking = false;
  const setTalking = (on: boolean) => {
    if (on === talking) return;
    talking = on;
    const o = getOnFoot()?.overlay;
    if (on) o?.openModal('dialogue'); else o?.closeModal('dialogue');
  };
  const world = new QuestWorld(m => net.send(m), {
    onDialogue: v => { ui.showDialogue(v); setTalking(!!v && (!!v.text || v.choices.length > 0)); },
    onEffects: fx => ui.announce(fx),
    onProgress: () => ui.refresh(),
  });
  ui = new QuestUI(world, {
    item: id => ITEM_BY_ID.get(id)?.name ?? id,
    npc: id => NPC_NAMES.get(id) ?? id,
  });
  if (modal) ui.confirm = o => showConfirmCard(modal, o);
  ui.onClose = () => setTalking(false);
  ui.onJournal = open => { const o = getOnFoot()?.overlay; if (open) o?.openModal('journal'); else o?.closeModal('journal'); };
  world.register(interactRegistry);
  setQuestWorld(world);   // the 3D layer (world/quest-props.ts) reads it
  root.append(ui.el);

  store.onMessage(m => {
    if (!QUEST_MSGS.has(m.t)) return;
    const q = m as QuestS2C;
    world.onMessage(q);
    if (q.t === 'dialogue') { const n = opensNotice(q.view?.opens); if (n) store.toast(n, 'info'); }
    if (q.t === 'quest_result') store.toast(q.message, q.ok ? 'good' : 'error');
  });

  // Report zone arrival once per entry (the server re-checks the position).
  const anchorage = anchoragePos();
  const zones = [...saltbornLayout().zones, { id: VOYAGE_ZONE.anchorage, x: anchorage.x, z: anchorage.z, radius: anchorage.radius }];
  const inside = new Set<string>();
  store.subscribe(() => {
    const w = getOnFoot()?.walker();
    if (!w) { inside.clear(); return; }
    for (const z of zones) {
      const near = Math.hypot(w.x - z.x, w.z - z.z) <= z.radius;
      if (near && !inside.has(z.id)) { inside.add(z.id); world.enterZone(z.id); }
      else if (!near && Math.hypot(w.x - z.x, w.z - z.z) > z.radius + 6) inside.delete(z.id);
    }
  });

  window.addEventListener('keydown', e => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (keyMatches('ui.journal', e.code)) { ui.toggleJournal(); e.preventDefault(); }
    else if (e.key === 'Escape' && ui.dialogueOpen) { ui.close(); e.preventDefault(); }
    else if (e.key === 'Escape' && ui.journalOpen) { ui.toggleJournal(); e.preventDefault(); }
  });
  return { el: ui.el, world, ui };
}
