// Chat box: Enter focuses, Enter sends, Esc blurs, Tab cycles channel. Old lines fade out.
import { MAX_CHAT_LEN } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { ChatLine, Store } from '../state/store';
import { button, h, setText, toggleClass } from './dom';

type Channel = 'crew' | 'faction' | 'all';
const CHANNELS: Channel[] = ['crew', 'faction', 'all'];
const FADE_MS = 12000;
const MAX_LINES = 8;

export class Chat {
  readonly el: HTMLDivElement;
  readonly input: HTMLInputElement;
  private log: HTMLDivElement;
  private chanBtn: HTMLButtonElement;
  private channel: Channel = 'crew';
  private rendered = new WeakSet<ChatLine>();
  private lines: { el: HTMLElement; at: number }[] = [];

  constructor(private store: Store, private net: Connection) {
    for (const l of store.chat) this.rendered.add(l);
    this.log = h('div', 'chat-log');
    this.chanBtn = button('Crew', 'chat-chan chan-crew', () => this.cycle(), { title: 'Channel (Tab to change)' });
    this.input = h('input', 'chat-input', {
      type: 'text', maxlength: MAX_CHAT_LEN, placeholder: 'Press Enter to chat', 'aria-label': 'Chat message', spellcheck: 'false',
    });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const text = this.input.value.trim();
        if (text) this.net.send({ t: 'chat', channel: this.channel, text: text.slice(0, MAX_CHAT_LEN) });
        this.input.value = '';
        this.input.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.input.blur();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        this.cycle();
      }
    });
    this.input.addEventListener('focus', () => toggleClass(this.el, 'open', true));
    this.input.addEventListener('blur', () => toggleClass(this.el, 'open', false));
    this.el = h('div', 'chat', null, this.log, h('div', 'chat-bar interactive', null, this.chanBtn, this.input));
  }

  focus(): void { this.input.focus(); }
  get focused(): boolean { return document.activeElement === this.input; }

  private cycle(): void {
    this.channel = CHANNELS[(CHANNELS.indexOf(this.channel) + 1) % CHANNELS.length];
    setText(this.chanBtn, this.channel[0].toUpperCase() + this.channel.slice(1));
    this.chanBtn.className = `chat-chan chan-${this.channel}`;
  }

  update(): void {
    for (const l of this.store.chat) {
      if (this.rendered.has(l)) continue;
      this.rendered.add(l);
      const el = h('div', `chat-line chan-${l.channel}`, null,
        h('span', 'chat-tag', null, `[${l.channel}]`),
        h('span', 'chat-from', null, `${l.from}:`),
        h('span', 'chat-text', null, ` ${l.text}`));
      this.log.append(el);
      this.lines.push({ el, at: l.at });
      while (this.lines.length > MAX_LINES) this.lines.shift()!.el.remove();
    }
  }

  /** Periodic: fade lines older than FADE_MS (all lines are visible while typing via CSS). */
  tick(): void {
    const now = Date.now();
    for (const l of this.lines) toggleClass(l.el, 'stale', now - l.at > FADE_MS);
  }
}
