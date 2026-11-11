// Chat box: Enter focuses, Enter sends, Esc blurs, Tab cycles channel. Old lines fade out.
// Touch controls on (html[data-touch-controls="on"]): the box is hidden behind a "Chat" toolbar button (.chat-toggle,
// placed in the HUD toolbar by hud.ts) with an unread count; tapping it opens a sheet (.chat.sheet) whose input sits
// above the on-screen keyboard (responsive-hud.css, --kb-inset). The sheet stays open after sending and closes on
// the toggle, the ✕ button, Esc, or when the input loses focus to the game.
// Keyboard screens: closed, the box is one small chat button plus the latest line (.chat-mini); Enter or the button
// opens the log and the input (.chat.open).
import { MAX_CHAT_LEN } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { ChatLine, Store } from '../state/store';
import { ICONS } from './content';
import { button, h, html, setText, toggleClass } from './dom';

type Channel = 'crew' | 'faction' | 'all';
const CHANNELS: Channel[] = ['crew', 'faction', 'all'];
const FADE_MS = 12000;
const MAX_LINES = 8;

const touchOn = (): boolean => document.documentElement.dataset.touchControls === 'on';

export class Chat {
  readonly el: HTMLDivElement;
  readonly input: HTMLInputElement;
  /** Toolbar button for touch play (hud.ts moves it into the HUD toolbar; hidden without touch controls). */
  readonly toggleBtn: HTMLButtonElement;
  private log: HTMLDivElement;
  private chanBtn: HTMLButtonElement;
  private channel: Channel = 'crew';
  private rendered = new WeakSet<ChatLine>();
  private lines: { el: HTMLElement; at: number }[] = [];
  private sheet = false;
  private unread = 0;
  private unreadEl = h('span', 'chat-unread');
  private touch: boolean | null = null;
  /** Keyboard screens: the latest line next to the small chat button while the box is closed. */
  private lastLine = h('span', 'chat-last');
  private lastAt = 0;

  constructor(private store: Store, private net: Connection) {
    for (const l of store.chat) this.rendered.add(l);
    this.log = h('div', 'chat-log');
    this.chanBtn = button('Crew', 'chat-chan chan-crew', () => this.cycle(), { title: 'Channel (Tab to change)' });
    this.input = h('input', 'chat-input', {
      type: 'text', maxlength: MAX_CHAT_LEN, placeholder: 'Press Enter to chat', 'aria-label': 'Chat message', spellcheck: 'false',
      enterkeyhint: 'send', autocomplete: 'off',
    });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const text = this.input.value.trim();
        if (text) this.net.send({ t: 'chat', channel: this.channel, text: text.slice(0, MAX_CHAT_LEN) });
        this.input.value = '';
        // Keyboard play: back to the game. Touch sheet: stay open for the next message.
        if (!this.sheet) this.input.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.setSheet(false);
        this.input.blur();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        this.cycle();
      }
    });
    this.input.addEventListener('focus', () => {
      toggleClass(this.el, 'open', true);
      if (touchOn()) this.setSheet(true);
    });
    this.input.addEventListener('blur', (e) => {
      toggleClass(this.el, 'open', false);
      // Focus moved to the game (or the keyboard was dismissed): close the sheet so it never covers the controls.
      const to = e.relatedTarget as Node | null;
      if (this.sheet && !(to && this.el.contains(to))) this.setSheet(false);
    });
    // Taps on the sheet's own buttons keep the input focused (and the keyboard up).
    const keepFocus = (b: HTMLElement) => b.addEventListener('pointerdown', (e) => { if (this.sheet) e.preventDefault(); });
    keepFocus(this.chanBtn);
    const closeBtn = button(html(ICONS.close), 'ui-icon-btn is-sm chat-close', () => { this.setSheet(false); this.input.blur(); },
      { 'aria-label': 'Close chat', title: 'Close chat' });
    keepFocus(closeBtn);

    this.toggleBtn = button(h('span', 'ui-ico', null, html(ICONS.chat)),
      'ui-icon-btn hud-dock-btn tool-chat chat-toggle', () => this.toggleSheet(), { title: 'Chat', 'aria-label': 'Chat', 'aria-expanded': 'false' });
    this.toggleBtn.append(h('span', 'ui-lbl', null, 'Chat'), this.unreadEl);
    // pointerdown would blur the input before the click toggles the sheet: keep focus, let the click decide.
    this.toggleBtn.addEventListener('pointerdown', (e) => e.preventDefault());

    const miniBtn = button(h('span', 'ui-ico', null, html(ICONS.chat)), 'ui-icon-btn chat-mini-btn', () => this.focus(),
      { 'aria-label': 'Chat (Enter)', title: 'Chat (Enter)' });
    const mini = h('div', 'chat-mini interactive', null, miniBtn, this.lastLine);
    this.el = h('div', 'chat', null, this.log, h('div', 'chat-bar interactive', null, this.chanBtn, this.input, closeBtn), mini, this.toggleBtn);
  }

  /** Keyboard screens hide the input (display: none) until the box is `.open`, and a hidden input cannot take focus:
   *  open first, then focus (the blur handler closes it again). */
  focus(): void {
    toggleClass(this.el, 'open', true);
    this.input.focus();
    if (document.activeElement !== this.input) toggleClass(this.el, 'open', false);
  }
  get focused(): boolean { return document.activeElement === this.input; }

  /** Touch: open / close the chat sheet. Focus happens inside the tap so mobile browsers raise the keyboard. */
  private toggleSheet(): void {
    if (this.sheet) {
      this.setSheet(false);
      this.input.blur();
    } else {
      this.setSheet(true);
      this.input.focus();
    }
  }

  private setSheet(open: boolean): void {
    if (open === this.sheet) return;
    this.sheet = open;
    toggleClass(this.el, 'sheet', open);
    toggleClass(this.toggleBtn, 'active', open);
    this.toggleBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      this.unread = 0;
      setText(this.unreadEl, '');
      this.log.scrollTop = this.log.scrollHeight;
    }
  }

  private cycle(): void {
    this.channel = CHANNELS[(CHANNELS.indexOf(this.channel) + 1) % CHANNELS.length];
    setText(this.chanBtn, this.channel[0].toUpperCase() + this.channel.slice(1));
    this.chanBtn.className = `chat-chan chan-${this.channel}`;
  }

  update(): void {
    const touch = touchOn();
    if (touch !== this.touch) {
      this.touch = touch;
      this.input.placeholder = touch ? 'Chat' : 'Press Enter to chat';
      if (!touch) this.setSheet(false);
    }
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
      this.lastLine.replaceChildren(
        h('span', `chat-tag chan-${l.channel}`, null, `[${l.channel}]`), h('span', 'chat-from', null, `${l.from}:`), h('span', 'chat-text', null, ` ${l.text}`));
      this.lastAt = l.at;
      toggleClass(this.lastLine, 'stale', false);
      if (this.sheet) this.log.scrollTop = this.log.scrollHeight;
      else if (touch) setText(this.unreadEl, String(Math.min(99, ++this.unread)));
    }
  }

  /** Periodic: fade lines older than FADE_MS (all lines are visible while typing via CSS). */
  tick(): void {
    const now = Date.now();
    for (const l of this.lines) toggleClass(l.el, 'stale', now - l.at > FADE_MS);
    toggleClass(this.lastLine, 'stale', !this.lastAt || now - this.lastAt > FADE_MS);
  }
}
