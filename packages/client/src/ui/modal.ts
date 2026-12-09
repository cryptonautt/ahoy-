// Confirm dialog (in-game styled, replaces window.confirm).
import { button, h } from './dom';

export interface ConfirmOpts {
  title: string;
  body: (string | Node)[];
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  /** Called when dismissed without confirming (Cancel, backdrop, Esc via close()). */
  onCancel?: () => void;
}

export class Modal {
  readonly el: HTMLDivElement;
  private card: HTMLDivElement;
  private current: ConfirmOpts | null = null;

  constructor() {
    this.card = h('div', 'modal-card panel parchment', { role: 'dialog', 'aria-modal': 'true' });
    this.el = h('div', 'modal-backdrop interactive', null, this.card);
    this.el.hidden = true;
    this.el.addEventListener('mousedown', (e) => {
      if (e.target === this.el) this.close();
    });
  }

  get isOpen(): boolean { return this.current !== null; }

  confirm(opts: ConfirmOpts): void {
    this.current = opts;
    this.card.replaceChildren(
      h('h2', 'modal-title', null, opts.title),
      ...opts.body.map((b) => (typeof b === 'string' ? h('p', null, null, b) : b)),
      h(
        'div',
        'modal-actions',
        null,
        button(opts.cancelLabel ?? 'Cancel', 'ui-btn', () => this.close()),
        button(opts.confirmLabel, opts.danger ? 'ui-btn is-danger' : 'ui-btn is-primary', () => {
          const fn = this.current?.onConfirm;
          if (this.current) this.current = { ...this.current, onCancel: undefined };
          this.close();
          fn?.();
        }),
      ),
    );
    this.el.hidden = false;
  }

  close(): void {
    const cancel = this.current?.onCancel;
    this.current = null;
    this.el.hidden = true;
    cancel?.();
  }
}
