// ConfirmCard: the ONE reusable confirm dialog for the voyage loop (buying, selling, accepting quests, resting,
// setting a home port). Built on Modal so Esc/backdrop/touch/blockedKeys behaviour is shared with every other confirm.
import { h } from './dom';
import type { Modal } from './modal';
import './confirm-card.css';

export interface ConfirmCardOpts {
  title: string;
  /** Short info lines under the title (what you get, what it does). */
  info?: string[];
  /** Optional trusted SVG markup from ICONS (never user text). */
  icon?: string;
  /** Item name shown beside the icon, e.g. "Mackerel x3". */
  itemLabel?: string;
  /** Price row. `amount` of 0 or absent hides it. */
  price?: { amount: number; unit?: string; kind?: 'cost' | 'gain' };
  danger?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
}

/** Pure view-model (no DOM) so the wording and price logic is unit-testable. */
export interface ConfirmCardView {
  title: string;
  info: string[];
  itemLabel: string | null;
  priceLabel: string | null;
  priceKind: 'cost' | 'gain' | null;
  confirmLabel: string;
  cancelLabel: string;
}

export function confirmCardView(o: ConfirmCardOpts): ConfirmCardView {
  const amt = o.price && Number.isFinite(o.price.amount) ? Math.max(0, Math.round(o.price.amount)) : 0;
  const kind = o.price?.kind ?? 'cost';
  return {
    title: o.title,
    info: (o.info ?? []).filter((l) => l.trim().length > 0),
    itemLabel: o.itemLabel?.trim() ? o.itemLabel.trim() : null,
    priceLabel: amt > 0 ? `${kind === 'gain' ? '+' : ''}${amt} ${o.price?.unit ?? 'gold'}` : null,
    priceKind: amt > 0 ? kind : null,
    confirmLabel: '✓ Confirm',
    cancelLabel: '✗ Cancel',
  };
}

export function showConfirmCard(modal: Modal, o: ConfirmCardOpts): void {
  const v = confirmCardView(o);
  const body: Node[] = [h('span', 'cc-marker')];
  if (o.icon || v.itemLabel) {
    const iconEl = h('span', 'cc-icon');
    if (o.icon) iconEl.innerHTML = o.icon; // trusted ICONS markup only
    body.push(h('div', 'cc-item', null, iconEl, h('span', 'cc-item-name', null, v.itemLabel ?? '')));
  }
  for (const line of v.info) body.push(h('p', 'cc-info', null, line));
  if (v.priceLabel) body.push(h('div', `cc-price is-${v.priceKind}`, null, v.priceLabel));
  modal.confirm({
    title: v.title,
    body,
    confirmLabel: v.confirmLabel,
    cancelLabel: v.cancelLabel,
    danger: o.danger,
    onConfirm: o.onConfirm,
    onCancel: o.onCancel,
  });
}
