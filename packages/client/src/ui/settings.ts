// Settings dialog (gear button in the lobby header and the in-game corner): quality, volume/mute, touch controls and
// their button layout (Customize opens world/touch.ts's drag editor through store.setTouchEditing).
// Writes go through store.updateSettings; world/ and audio/ read store.settings.
import type { Quality, Settings, Store } from '../state/store';
import { button, h, html, setDisabled, setText, toggleClass } from './dom';
import { ICONS } from './content';
import { isDefaultTouch } from '../world/touch-layout';
import { isDefaultHud } from '../world/hud-layout';
import { DEFAULT_SABOTAGE_KEY, bindableKey, keyLabel } from './keybind';

/** Same rule as world/touch.ts: touch controls show when 'on', or 'auto' on a coarse-pointer screen. */
function touchActive(mode: Settings['touchControls']): boolean {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  try { return window.matchMedia('(pointer: coarse)').matches; } catch { return false; }
}

type Seg<T extends string> = { el: HTMLElement; btns: Map<T, HTMLButtonElement> };

function segmented<T extends string>(label: string, options: [T, string][], onPick: (v: T) => void): Seg<T> {
  const btns = new Map<T, HTMLButtonElement>();
  const el = h('div', 'seg', { role: 'radiogroup', 'aria-label': label });
  for (const [v, text] of options) {
    const b = button(text, 'seg-btn', () => onPick(v), { role: 'radio' });
    btns.set(v, b);
    el.append(b);
  }
  return { el, btns };
}

function syncSeg<T extends string>(seg: Seg<T>, value: T): void {
  for (const [v, b] of seg.btns) {
    toggleClass(b, 'active', v === value);
    const checked = String(v === value);
    if (b.getAttribute('aria-checked') !== checked) b.setAttribute('aria-checked', checked);
  }
}

export class SettingsPanel {
  readonly el: HTMLDivElement;
  private open = false;
  private quality: Seg<Quality>;
  private touch: Seg<Settings['touchControls']>;
  private volume: HTMLInputElement;
  private volumeVal = h('span', 'set-vol-val');
  private muteBtn: HTMLButtonElement;
  private muteIcon = h('span', 'set-mute-icon');
  private muteLabel = h('span', null, null, 'Mute');
  private lastMuted: boolean | null = null;
  private layoutBtn: HTMLButtonElement;
  private layoutReset: HTMLButtonElement;
  private layoutHint = h('span', 'set-hint');
  private sabKey = h('kbd', 'set-key');
  private sabBind: HTMLButtonElement;
  private sabReset: HTMLButtonElement;
  private sabHint = h('span', 'set-hint');
  /** Waiting for the next key press to bind SABOTAGE. */
  private listening = false;
  private sabMsg = '';
  /** Called when the dialog opens/closes (index.ts uses it to block hotkeys). */
  onToggle: (open: boolean) => void = () => {};

  constructor(private store: Store) {
    this.quality = segmented<Quality>('Graphics quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']],
      (v) => store.updateSettings({ quality: v }));
    this.touch = segmented<Settings['touchControls']>('Touch controls', [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']],
      (v) => store.updateSettings({ touchControls: v }));

    this.volume = h('input', 'set-volume', { type: 'range', min: 0, max: 100, step: 5, 'aria-label': 'Master volume' });
    this.volume.addEventListener('input', () => {
      const v = Number(this.volume.value) / 100;
      store.updateSettings(v > 0 && store.settings.muted ? { volume: v, muted: false } : { volume: v });
    });
    // Never keep focus on the slider: world keys (W/A/S/D) must keep working after a drag.
    this.volume.addEventListener('change', () => this.volume.blur());
    this.volume.addEventListener('pointerup', () => this.volume.blur());
    this.volume.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.volume.blur(); });
    this.muteBtn = button(h('span', 'set-mute-inner', null, this.muteIcon, this.muteLabel), 'ui-btn is-sm set-mute',
      () => store.updateSettings({ muted: !store.settings.muted }), { 'aria-pressed': 'false' });

    // Customize: touch controls and / or the HUD's panel buttons (MAP, CREW, SKILLS, CARGO, REPAIRS, CHAT; at sea).
    this.layoutBtn = button('Customize', 'btn btn-small set-layout', () => {
      if (!this.canCustomize()) return;
      this.setOpen(false);
      store.setTouchEditing(true);
    });
    this.layoutReset = button('Reset', 'btn btn-small set-layout-reset', () =>
      store.updateSettings({ touchLayout: {}, touchScale: 1, touchOpacity: 1, hudLayout: {} }));

    this.sabBind = button('Change', 'btn btn-small set-key-change', () => this.listen(!this.listening));
    this.sabReset = button('Default', 'btn btn-small', () => { this.listen(false); this.sabMsg = ''; store.updateSettings({ sabotageKey: DEFAULT_SABOTAGE_KEY }); });

    const close = button(h('span', 'ui-ico', null, html(ICONS.close)), 'ui-icon-btn set-close', () => this.setOpen(false), { 'aria-label': 'Close settings', title: 'Close (Esc)' });
    const row = (label: string, hint: string, ...ctl: Node[]) =>
      h('div', 'set-row', null,
        h('div', 'set-label', null, h('span', null, null, label), h('span', 'set-hint', null, hint)),
        h('div', 'set-ctl', null, ...ctl));

    const card = h('div', 'settings-card ui-panel', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Settings' },
      h('div', 'ui-panel-head', null, h('span', 'ui-ico', null, html(ICONS.gear)), h('span', 'ui-panel-title', null, 'Settings'), close),
      h('div', 'set-body ui-panel-body', null,
        row('Graphics quality', 'Lower it if the sea feels choppy on this device', this.quality.el),
        row('Volume', 'Master volume for sea, wind and cannons', h('div', 'set-vol', null, this.volume, this.volumeVal), this.muteBtn),
        row('Touch controls', 'Auto shows them on touch screens', this.touch.el),
        h('div', 'set-row', null,
          h('div', 'set-label', null, h('span', null, null, 'Button layout'), this.layoutHint),
          h('div', 'set-ctl', null, this.layoutBtn, this.layoutReset)),
        h('div', 'set-row', null,
          h('div', 'set-label', null, h('span', null, null, 'Sabotage key'), this.sabHint),
          h('div', 'set-ctl', null, this.sabKey, this.sabBind, this.sabReset))),
      h('div', 'set-foot muted small', null, 'Saved on this device. ', h('kbd', null, null, 'Esc'), ' close'));

    this.el = h('div', 'settings-backdrop interactive', null, card);
    this.el.hidden = true;
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el) this.setOpen(false); });
  }

  get isOpen(): boolean { return this.open; }

  /** Something to arrange: touch controls (anywhere), or the HUD buttons (at sea, on any device). */
  private canCustomize(): boolean { return touchActive(this.store.settings.touchControls) || this.store.mode === 'sea'; }

  /** Start / stop waiting for a key to bind to SABOTAGE (capture phase, so the key does nothing else). */
  private listen(on: boolean): void {
    if (on === this.listening) return;
    this.listening = on;
    if (on) { this.sabMsg = ''; window.addEventListener('keydown', this.onBindKey, true); }
    else window.removeEventListener('keydown', this.onBindKey, true);
    this.update();
  }

  private onBindKey = (e: KeyboardEvent): void => {
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.code === 'Escape') { this.listen(false); return; }
    if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return;
    const ok = bindableKey(e.code);
    if (!ok.ok) { this.sabMsg = ok.why; this.update(); return; }
    this.sabMsg = '';
    this.listen(false);
    this.store.updateSettings({ sabotageKey: e.code });
  };

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    if (!open) this.listen(false);
    this.el.hidden = !open;
    if (open) this.update();
    this.onToggle(open);
  }

  toggle(): void { this.setOpen(!this.open); }

  update(): void {
    if (!this.open) return;
    const st = this.store.settings;
    syncSeg(this.quality, st.quality);
    syncSeg(this.touch, st.touchControls);
    const active = touchActive(st.touchControls);
    const custom = !isDefaultTouch(st.touchLayout, st.touchScale, st.touchOpacity) || !isDefaultHud(st.hudLayout);
    setDisabled(this.layoutBtn, !this.canCustomize());
    setDisabled(this.layoutReset, !custom);
    setText(this.layoutHint, active
      ? (custom ? 'Your own layout is in use — move, resize or fade the buttons' : 'Move, resize or fade the on-screen buttons, Map, Crew, Cargo and more')
      : this.store.mode === 'sea'
        ? (custom ? 'Your own layout is in use — move the Crew, Skills, Chat… buttons' : 'Move the Crew, Skills, Chat… buttons where you like')
        : 'Set sail to move the HUD buttons (or turn touch controls on)');
    setText(this.sabKey, this.listening ? '…' : keyLabel(st.sabotageKey));
    setText(this.sabBind, this.listening ? 'Cancel' : 'Change');
    setDisabled(this.sabReset, st.sabotageKey === DEFAULT_SABOTAGE_KEY && !this.listening);
    toggleClass(this.sabKey, 'listening', this.listening);
    setText(this.sabHint, this.sabMsg || (this.listening ? 'Press the key you want (Esc cancels)'
      : 'Press it near an enemy hull while swimming, then again with the needle in the green'));
    const pct = Math.round(Math.max(0, Math.min(1, st.volume)) * 100);
    if (document.activeElement !== this.volume && this.volume.value !== String(pct)) this.volume.value = String(pct);
    setText(this.volumeVal, st.muted ? 'muted' : `${pct}%`);
    toggleClass(this.volume, 'is-muted', st.muted);
    if (this.lastMuted !== st.muted) {
      this.lastMuted = st.muted;
      this.muteIcon.replaceChildren(html(st.muted ? ICONS.mute : ICONS.sound));
      setText(this.muteLabel, st.muted ? 'Unmute' : 'Mute');
      this.muteBtn.setAttribute('aria-pressed', String(st.muted));
      toggleClass(this.muteBtn, 'active', st.muted);
    }
  }
}
