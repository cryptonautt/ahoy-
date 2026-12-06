// Tiny DOM helpers for the AHOY UI. No framework: build once, update text/width in place.

type Attrs = Record<string, string | number | boolean | undefined | null>;
type Child = Node | string | null | undefined | false;

/** Create an element. `cls` may contain several space-separated classes. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string | null,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** Parse a static SVG/HTML snippet into a node (only for trusted, constant markup). */
export function html(markup: string): Element {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild!;
}

/** Set textContent only when it changed (avoids layout churn at 10 Hz). */
export function setText(el: Element, text: string | number): void {
  const s = String(text);
  if (el.textContent !== s) el.textContent = s;
}

export function toggleClass(el: Element, cls: string, on: boolean): void {
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}

export function setHidden(el: HTMLElement, hidden: boolean): void {
  if (el.hidden !== hidden) el.hidden = hidden;
}

export function setDisabled(el: HTMLButtonElement | HTMLInputElement, disabled: boolean): void {
  if (el.disabled !== disabled) el.disabled = disabled;
}

export function setTitle(el: HTMLElement, title: string): void {
  if (el.title !== title) el.title = title;
}

/** A button that never keeps keyboard focus (so Space/Enter for sailing never re-click it). */
export function button(label: string | Node, cls: string, onClick: (e: MouseEvent) => void, attrs?: Attrs): HTMLButtonElement {
  const b = h('button', cls, { type: 'button', ...(attrs ?? {}) }, label);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', (e) => {
    onClick(e);
    b.blur();
  });
  return b;
}

/** Horizontal meter with a fill and a centred label, updated in place. */
export class Bar {
  readonly el: HTMLDivElement;
  private fill: HTMLDivElement;
  private label: HTMLSpanElement;
  private lastPct = -1;
  constructor(cls: string, labelText = '') {
    this.fill = h('div', 'bar-fill');
    this.label = h('span', 'bar-label', null, labelText);
    this.el = h('div', `bar ${cls}`, { role: 'meter' }, this.fill, this.label);
  }
  /** frac 0..1 */
  set(frac: number, text?: string): void {
    const pct = Math.round(Math.max(0, Math.min(1, frac)) * 1000) / 10;
    if (pct !== this.lastPct) {
      this.fill.style.width = `${pct}%`;
      this.lastPct = pct;
    }
    if (text !== undefined) setText(this.label, text);
  }
  state(cls: string, on: boolean): void { toggleClass(this.el, cls, on); }
}

// ───────── Formatting ─────────
export const MS_TO_KNOTS = 1.94384;

export function fmtInt(n: number): string {
  return Math.floor(n).toLocaleString('en-US');
}

export function fmtDuration(sec: number): string {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  if (m >= 60) {
    const hrs = Math.floor(m / 60);
    return `${hrs}h ${String(m % 60).padStart(2, '0')}m`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtCountdown(ms: number): string {
  if (ms <= 0) return 'ending…';
  const sec = Math.floor(ms / 1000);
  const d = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}d ${hrs}h ${m}m`;
  if (hrs > 0) return `${hrs}h ${m}m ${s}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}
