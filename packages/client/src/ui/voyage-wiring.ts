// Voyage-loop client wiring that is not a shop or a quest: lighthouse bind points ("Set as home port?") and tavern rest. One call from ui/index.ts.
import { BIND_PREFIX, VOYAGE, bindPoints, restPoints } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { QuestWorld } from '../world/quest-world';
import { interactRegistry } from '../world/interact';
import { ICONS } from './content';
import { showConfirmCard } from './confirm-card';
import type { Modal } from './modal';

export function mountVoyage(net: Connection, world: QuestWorld, modal: Modal): void {
  const boundTo = (): string | undefined => world.progress.flags.find(f => f.startsWith(BIND_PREFIX))?.slice(BIND_PREFIX.length);
  for (const p of bindPoints()) {
    interactRegistry.register({
      id: p.id, kind: 'custom', pos: { x: p.x, z: p.z }, range: 2.6, priority: 15,
      prompt: 'Set home port', valid: () => !modal.isOpen,
      activate: () => {
        showConfirmCard(modal, {
          title: 'Set as home port?', itemLabel: p.name, icon: ICONS.anchor,
          info: boundTo() === p.id
            ? ['This lighthouse is already your home port.']
            : ['If you fall ashore on this island, you will wake here.', 'Your next voyage will set out from the waters off this island.'],
          onConfirm: () => net.send({ t: 'isl_bind', point: p.id }),
        });
      },
    });
  }
  // Tavern doors: rest until morning (skips your own voyage clock; the server charges and checks).
  for (const r of restPoints()) {
    interactRegistry.register({
      id: r.id, kind: 'custom', pos: { x: r.x, z: r.z }, range: 2.4, priority: 15,
      prompt: 'Rest at the tavern', valid: () => !modal.isOpen,
      activate: () => showConfirmCard(modal, {
        title: 'Rest at the tavern?', itemLabel: r.name, icon: ICONS.food,
        info: ['Sleep until morning. Work in progress, like the shipwright\'s, will be finished.'],
        price: { amount: VOYAGE.rest.price, kind: 'cost' },
        onConfirm: () => net.send({ t: 'isl_rest', point: r.id }),
      }),
    });
  }
}
