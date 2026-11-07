// Account panel (lobby): guest warning, register / log in forms, signed-in state with log out.
// Built once and updated in place so typed input survives profile updates. Results arrive as auth_result toasts.
import { ACCOUNTS } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { button, h, html, setDisabled, setHidden, setText, toggleClass } from './dom';
import { ICONS } from './content';
import type { Modal } from './modal';
import type { ConnectionOverlay } from './connection';

const USER_RE = new RegExp(`^[A-Za-z0-9_]{${ACCOUNTS.usernameMin},${ACCOUNTS.usernameMax}}$`);
const PENDING_MS = 8000;

function field(label: string, input: HTMLInputElement): HTMLElement {
  return h('label', 'acct-field', null, h('span', 'acct-label', null, label), input);
}

function textInput(attrs: Record<string, string | number>): HTMLInputElement {
  const i = h('input', 'acct-input', { spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', ...attrs });
  // Keep lobby/UI hotkeys out of the fields; Esc just leaves the field.
  i.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') i.blur();
  });
  i.addEventListener('focus', () => keepInView(i));
  return i;
}

/**
 * Touch screens: once the on-screen keyboard has slid up (and the platform layer has shrunk the lobby to --vvh), bring
 * the field back to the middle of its scrolling panel so it is not hidden under the keyboard.
 */
function keepInView(el: HTMLElement): void {
  if (typeof window.matchMedia !== 'function' || !window.matchMedia('(pointer: coarse)').matches) return;
  for (const ms of [120, 450]) {
    window.setTimeout(() => { if (document.activeElement === el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, ms);
  }
}

export function validateUsername(u: string): string | null {
  if (u.length < ACCOUNTS.usernameMin || u.length > ACCOUNTS.usernameMax) return `Username must be ${ACCOUNTS.usernameMin}–${ACCOUNTS.usernameMax} characters`;
  if (!USER_RE.test(u)) return 'Use only letters, digits and _';
  return null;
}

export function validatePassword(p: string): string | null {
  if (p.length < ACCOUNTS.passwordMin) return `Password must be at least ${ACCOUNTS.passwordMin} characters`;
  if (p.length > ACCOUNTS.passwordMax) return `Password must be at most ${ACCOUNTS.passwordMax} characters`;
  return null;
}

export class AccountPanel {
  readonly el: HTMLElement;
  private guestView: HTMLElement;
  private userView: HTMLElement;
  private accountName = h('strong', 'acct-name');
  private tab: 'register' | 'login' = 'register';
  private tabReg: HTMLButtonElement;
  private tabLogin: HTMLButtonElement;
  private regForm: HTMLFormElement;
  private loginForm: HTMLFormElement;
  private regUser = textInput({ type: 'text', maxlength: ACCOUNTS.usernameMax, autocomplete: 'username', placeholder: 'e.g. Rook_42' });
  private regPass = textInput({ type: 'password', maxlength: ACCOUNTS.passwordMax, autocomplete: 'new-password' });
  private regConfirm = textInput({ type: 'password', maxlength: ACCOUNTS.passwordMax, autocomplete: 'new-password', enterkeyhint: 'go' });
  private loginUser = textInput({ type: 'text', maxlength: ACCOUNTS.usernameMax, autocomplete: 'username' });
  private loginPass = textInput({ type: 'password', maxlength: ACCOUNTS.passwordMax, autocomplete: 'current-password', enterkeyhint: 'go' });
  private regError = h('div', 'acct-error', { role: 'alert' });
  private loginError = h('div', 'acct-error', { role: 'alert' });
  private regSubmit: HTMLButtonElement;
  private loginSubmit: HTMLButtonElement;
  private pendingSince = 0;
  private lastAccount: string | null | undefined = undefined;

  constructor(private store: Store, private net: Connection, private modal: Modal, private overlay: ConnectionOverlay) {
    this.tabReg = button('Register', 'tab', () => this.setTab('register'));
    this.tabLogin = button('Log in', 'tab', () => this.setTab('login'));

    this.regSubmit = button('Create account', 'btn btn-primary btn-small', () => {}, { type: 'submit' });
    this.regForm = h('form', 'acct-form', { novalidate: true },
      field('Username', this.regUser),
      field('Password', this.regPass),
      field('Confirm password', this.regConfirm),
      h('p', 'acct-rules muted small', null,
        `${ACCOUNTS.usernameMin}–${ACCOUNTS.usernameMax} letters, digits or _ · password ${ACCOUNTS.passwordMin}+ characters. Your current progress moves into the new account.`),
      this.regError,
      h('div', 'acct-actions', null, this.regSubmit));
    this.regForm.addEventListener('submit', (e) => { e.preventDefault(); this.register(); });

    this.loginSubmit = button('Log in', 'btn btn-primary btn-small', () => {}, { type: 'submit' });
    this.loginForm = h('form', 'acct-form', { novalidate: true },
      field('Username', this.loginUser),
      field('Password', this.loginPass),
      h('p', 'acct-rules acct-warn-small small', null,
        'Logging in switches this device to that account. Unregistered progress on this browser will be left behind — register it first if you want to keep it.'),
      this.loginError,
      h('div', 'acct-actions', null, this.loginSubmit));
    this.loginForm.addEventListener('submit', (e) => { e.preventDefault(); this.login(); });

    for (const i of [this.regUser, this.regPass, this.regConfirm]) i.addEventListener('input', () => setText(this.regError, ''));
    for (const i of [this.loginUser, this.loginPass]) i.addEventListener('input', () => setText(this.loginError, ''));

    this.guestView = h('div', 'acct-guest', null,
      h('div', 'acct-warn', null, h('strong', null, null, 'Guest captain. '),
        'Your progress is tied to this browser — register to keep it and play from any device.'),
      h('div', 'tabs acct-tabs', null, this.tabReg, this.tabLogin),
      this.regForm, this.loginForm);

    this.userView = h('div', 'acct-user', null,
      h('div', 'acct-signed', null, html(ICONS.user), h('span', null, null, 'Signed in as '), this.accountName),
      h('p', 'muted small', null, 'Your progress is saved to your account. Log in with it on any device.'),
      h('div', 'acct-actions', null, button('Log out', 'btn btn-small btn-ghost acct-logout', () => this.confirmLogout())));

    this.el = h('section', 'card account-section', null,
      h('h3', 'card-title', null, 'Account'),
      this.guestView, this.userView);
    this.setTab('register');
  }

  private setTab(t: 'register' | 'login'): void {
    this.tab = t;
    toggleClass(this.tabReg, 'active', t === 'register');
    toggleClass(this.tabLogin, 'active', t === 'login');
    setHidden(this.regForm, t !== 'register');
    setHidden(this.loginForm, t !== 'login');
  }

  private get pending(): boolean {
    return this.pendingSince > 0 && performance.now() - this.pendingSince < PENDING_MS;
  }

  private register(): void {
    if (this.pending) return;
    const u = this.regUser.value.trim(), p = this.regPass.value;
    const err = validateUsername(u) ?? validatePassword(p) ?? (p !== this.regConfirm.value ? 'Passwords do not match' : null);
    setText(this.regError, err ?? '');
    if (err) return;
    this.pendingSince = performance.now();
    this.net.send({ t: 'register', username: u, password: p });
    this.update();
  }

  private login(): void {
    if (this.pending) return;
    const u = this.loginUser.value.trim(), p = this.loginPass.value;
    const err = (u.length === 0 ? 'Enter your username' : null) ?? (p.length === 0 ? 'Enter your password' : null);
    setText(this.loginError, err ?? '');
    if (err) return;
    this.pendingSince = performance.now();
    this.net.send({ t: 'login', username: u, password: p });
    this.update();
  }

  private confirmLogout(): void {
    this.modal.confirm({
      title: 'Log out?',
      body: [
        'This device will start fresh as a new guest captain.',
        'Your account and its progress stay safe — log in again any time, on any device.',
      ],
      confirmLabel: 'Log out',
      danger: true,
      onConfirm: () => {
        this.overlay.softUntil('logout', 5000);
        this.net.logout();
      },
    });
  }

  update(): void {
    const p = this.store.profile;
    const account = p?.account ?? null;
    if (account !== this.lastAccount) {
      const first = this.lastAccount === undefined;
      this.lastAccount = account;
      setText(this.accountName, account ?? '');
      setHidden(this.guestView, !!account);
      setHidden(this.userView, !account);
      if (!first) {
        // Account changed (registered / logged in / logged out): clear the forms.
        this.pendingSince = 0;
        for (const i of [this.regPass, this.regConfirm, this.loginPass]) i.value = '';
        if (account) { this.regUser.value = ''; this.loginUser.value = ''; }
        setText(this.regError, ''); setText(this.loginError, '');
      }
    }
    // An auth_result toast newer than the request ends the pending state (failures keep the typed username).
    if (this.pendingSince > 0) {
      const last = this.store.toasts[this.store.toasts.length - 1];
      if ((last && last.at >= this.pendingSince) || !this.pending) {
        if (last && last.at >= this.pendingSince && last.kind === 'error') { this.regPass.value = this.regConfirm.value = this.loginPass.value = ''; }
        this.pendingSince = 0;
      }
    }
    const busy = this.pending;
    setDisabled(this.regSubmit, busy);
    setDisabled(this.loginSubmit, busy);
    setText(this.regSubmit, busy && this.tab === 'register' ? 'Signing…' : 'Create account');
    setText(this.loginSubmit, busy && this.tab === 'login' ? 'Logging in…' : 'Log in');
    toggleClass(this.el, 'is-guest', !account);
  }
}
