// Connection-state overlay: shown whenever the socket is not connected.
import type { Store } from '../state/store';
import { h, setText, toggleClass } from './dom';

export class ConnectionOverlay {
  readonly el: HTMLDivElement;
  private title: HTMLHeadingElement;
  private sub: HTMLParagraphElement;
  private everConnected = false;
  /** performance.now() until which a disconnect is an intentional rename (softer copy). */
  renamingUntil = 0;
  private softReason: 'rename' | 'logout' = 'rename';

  /** Mark the next disconnect as intentional (rename, logout) so it shows soft copy instead of "lost the wind". */
  softUntil(reason: 'rename' | 'logout', ms: number): void {
    this.softReason = reason;
    this.renamingUntil = performance.now() + ms;
  }

  constructor() {
    this.title = h('h2', 'conn-title');
    this.sub = h('p', 'conn-sub');
    this.el = h(
      'div',
      'conn-overlay interactive',
      { role: 'status', 'aria-live': 'polite' },
      h('div', 'conn-card', null, h('div', 'conn-compass', null, h('div', 'conn-needle')), this.title, this.sub),
    );
    this.el.hidden = true;
  }

  update(store: Store): void {
    if (store.status === 'connected') {
      this.everConnected = true;
      this.el.hidden = true;
      return;
    }
    this.el.hidden = false;
    const renaming = performance.now() < this.renamingUntil;
    toggleClass(this.el, 'soft', renaming);
    if (renaming && this.softReason === 'logout') {
      setText(this.title, 'Casting off…');
      setText(this.sub, 'Logging out — you’ll be back in port as a new guest.');
    } else if (renaming) {
      setText(this.title, 'Signing the ship’s log…');
      setText(this.sub, 'Updating your name with the harbor master.');
    } else if (store.status === 'connecting' && !this.everConnected) {
      setText(this.title, 'Connecting…');
      setText(this.sub, 'Hailing the harbor master.');
    } else {
      setText(this.title, 'Reconnecting…');
      setText(this.sub, 'Lost the wind for a moment — trying to reach the server again.');
    }
  }
}
