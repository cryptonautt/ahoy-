// Settings dialog (gear button in the lobby header and the in-game corner): quality, volume/mute, touch controls.
// Writes go through store.updateSettings; world/ and audio/ read store.settings.
import type { Quality, Settings, Store } from '../state/store';
import { button, h, html, setText, toggleClass } from './dom';
import { ICONS } from './content';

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
        row('Touch controls', 'Auto shows them on touch screens', this.touch.el)),
      h('div', 'set-foot muted small', null, 'Saved on this device. ', h('kbd', null, null, 'Esc'), ' close'));

    this.el = h('div', 'settings-backdrop interactive', null, card);
    this.el.hidden = true;
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el) this.setOpen(false); });
  }

  get isOpen(): boolean { return this.open; }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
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
