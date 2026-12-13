// Player-placed HUD buttons (Settings → Button layout): applies ./hud-layout to the real HUD buttons in #ui.
// A button with a saved spot (store.settings.hudLayout[compact orientation | 'roomy']) gets `.hud-moved`
// (position: fixed) and is placed at that spot, pushed clear of the touch controls, the station band, the docked
// panel columns (roomy), the buttons left in their toolbars and the other moved buttons. Without a saved spot it
// stays in its toolbar exactly as before. The element itself moves, so its click handler, aria state, unread badge
// and the HUD's one-sheet-at-a-time logic are unchanged. world/touch.ts calls update() on every refresh and draws
// the editor's draggable stand-ins from the returned state.
//   Roomy HUD (wide keyboard screens): Map, Cargo and Repairs are docked panels (no button, collapse from their
//   heads), so only CREW, SKILLS and the chat button are movable there; the panel columns stay reserved.
import type { Store } from '../state/store';
import {
  HUD_ITEM_IDS, HUD_ITEM_LABEL, hudLayoutKey, keyboardZones, placeHudItems, posToBox, touchZones,
  type HudItemId, type HudLayoutKey, type HudZone,
} from './hud-layout';
import type { Box, TouchPos, TouchViewport } from './touch-layout';

const CSS = `
.ahoy-ui .hud .hud-moved { position: fixed !important; right: auto !important; bottom: auto !important; margin: 0 !important; z-index: 7; }
`;

/** The real button per item; the chat button is the dock toggle on touch and the small corner button otherwise. */
function selectorFor(id: HudItemId, touch: boolean): string {
  switch (id) {
    case 'map': return '.tool-map';
    case 'crew': return '.tool-npc';
    case 'skills': return '.tool-skills';
    case 'cargo': return '.dock-cargo';
    case 'repairs': return '.dock-repairs';
    case 'chat': return touch ? '.tool-chat' : '.chat-mini-btn';
  }
}
const CANDIDATES = '.tool-map, .tool-npc, .tool-skills, .dock-cargo, .dock-repairs, .tool-chat, .chat-mini-btn';

export interface HudItem { id: HudItemId; box: Box; custom: boolean; label: string; icon: string }
export interface HudState { key: HudLayoutKey; roomy: boolean; touch: boolean; items: HudItem[]; zones: HudZone[] }

const rendered = (el: Element | null): el is HTMLElement => !!el && el.getClientRects().length > 0;
const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, w: r.width, h: r.height });

export class HudButtons {
  private sizes: Partial<Record<HudItemId, { w: number; h: number }>> = {};
  private state: HudState | null = null;
  private key = '';
  private dirty = true;
  private ro: ResizeObserver | null = null;
  private watched = new Set<Element>();

  constructor(private store: Store, private onDirty: () => void) {
    if (!document.getElementById('ahoy-hud-moved-css')) {
      const st = document.createElement('style');
      st.id = 'ahoy-hud-moved-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    if (typeof ResizeObserver !== 'undefined') this.ro = new ResizeObserver(() => { this.dirty = true; this.onDirty(); });
  }

  private watch(els: (Element | null)[]): void {
    for (const el of els) if (el && !this.watched.has(el)) { this.watched.add(el); this.ro?.observe(el); }
  }

  /** Place the HUD buttons. `touchBoxes`: the touch controls (null when they are off); `touchSig` changes with them.
   *  Returns the movable buttons and keep-clear zones of the current HUD layout (null while the HUD is hidden). */
  update(vp: TouchViewport, touchBoxes: Box[] | null, touchSig: string, drag: { id: HudItemId; pos: TouchPos } | null): HudState | null {
    const body = document.querySelector<HTMLElement>('.ahoy-ui .hud-body');
    if (!body) return (this.state = null);
    const hud = body.parentElement;
    this.watch([body, body.querySelector('.hud-dock'), body.querySelector('.hud-tools'), body.querySelector('.chat')]);
    const roomy = body.classList.contains('hud-roomy');
    const touch = document.documentElement.dataset.touchControls === 'on';
    const layout = hudLayoutKey(vp, roomy);
    const custom: Partial<Record<HudItemId, TouchPos>> = { ...this.store.settings.hudLayout[layout] };
    if (drag) custom[drag.id] = drag.pos;
    const key = [vp.w, vp.h, vp.safe.t, vp.safe.r, vp.safe.b, vp.safe.l, body.hidden, hud?.hidden, body.className, touch, touchSig,
      JSON.stringify(custom), drag?.id ?? ''].join('|');
    if (!this.dirty && key === this.key) return this.state;
    this.key = key;
    this.dirty = false;

    // 1. Moved buttons leave their toolbars (so the rest close up); every other candidate goes home.
    const els = {} as Record<HudItemId, HTMLElement | null>;
    for (const id of HUD_ITEM_IDS) els[id] = body.querySelector<HTMLElement>(selectorFor(id, touch));
    const keep = new Set<HTMLElement>();
    for (const id of HUD_ITEM_IDS) {
      const el = els[id];
      if (el && custom[id]) { keep.add(el); el.classList.add('hud-moved'); }
    }
    for (const el of Array.from(body.querySelectorAll<HTMLElement>(CANDIDATES))) {
      if (keep.has(el) || !el.classList.contains('hud-moved')) continue;
      el.classList.remove('hud-moved');
      el.style.left = el.style.top = '';
    }
    if (body.hidden || hud?.hidden) return (this.state = null);
    // Not laid out (an ancestor is hidden): those attributes are not in the key, so look again next time.
    if (!rendered(body)) { this.dirty = true; return (this.state = null); }

    // 2. Obstacles: touch controls, the toolbar buttons that stay, the corner map / docked columns; and the zones.
    const obstacles: Box[] = touchBoxes ? [...touchBoxes] : [];
    for (const el of Array.from(body.querySelectorAll<HTMLElement>('.hud-dock > *, .hud-tools > *'))) {
      if (!el.classList.contains('hud-moved') && rendered(el)) obstacles.push(toBox(el.getBoundingClientRect()));
    }
    const zones: HudZone[] = touch ? touchZones(vp) : keyboardZones(vp);
    if (roomy) {
      // Docked panel columns (their heads collapse / expand them, so reserve the full column): left from its top,
      // right below the toolbar (the toolbar row itself stays available).
      const colBottom = vp.h - vp.safe.b - 64;
      const left = body.querySelector('.hud-left'), right = body.querySelector('.hud-right'), tools = body.querySelector('.hud-tools');
      if (rendered(left)) {
        const r = left.getBoundingClientRect();
        zones.push({ box: { left: r.left, top: r.top, w: r.width, h: Math.max(0, colBottom - r.top) }, label: 'DOCKED PANELS' });
      }
      if (rendered(right)) {
        const r = right.getBoundingClientRect();
        const top = rendered(tools) ? tools.getBoundingClientRect().bottom + 4 : r.top;
        zones.push({ box: { left: r.left, top, w: r.width, h: Math.max(0, colBottom - top) }, label: 'DOCKED PANELS' });
      }
    } else if (!touch) {
      const map = body.querySelector('.hud-right > .map-panel');
      if (rendered(map)) obstacles.push(toBox(map.getBoundingClientRect()));
    }

    // 3. Place the moved buttons (the dragged one last, so the others keep their spots).
    const want: Partial<Record<HudItemId, Box>> = {};
    const order = HUD_ITEM_IDS.filter((id) => custom[id] && els[id] && id !== drag?.id);
    if (drag && els[drag.id]) order.push(drag.id);
    for (const id of order) {
      const el = els[id]!;
      if (rendered(el)) { const r = el.getBoundingClientRect(); this.sizes[id] = { w: r.width, h: r.height }; }
      const size = this.sizes[id];
      if (size) want[id] = posToBox(custom[id]!, size.w, size.h, vp);
    }
    const placed = placeHudItems(order, want, vp, obstacles, zones);
    for (const id of order) {
      const el = els[id]!, b = placed[id];
      // Not measurable yet (hidden right now, e.g. the chat button while chat is open): try again on the next update.
      if (!b) { this.dirty = true; continue; }
      // A zoomed ancestor (very wide desktops) scales fixed offsets too.
      const z = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;
      el.style.left = `${Math.round(b.left / z)}px`;
      el.style.top = `${Math.round(b.top / z)}px`;
    }

    // 4. The movable buttons of this layout (rendered ones only: e.g. no MAP / CARGO / REPAIRS on the roomy HUD).
    const items: HudItem[] = [];
    for (const id of HUD_ITEM_IDS) {
      const el = els[id];
      if (!rendered(el)) continue;
      const box = placed[id] ?? toBox(el.getBoundingClientRect());
      items.push({ id, box, custom: !!custom[id], label: HUD_ITEM_LABEL[id], icon: el.querySelector('.ui-ico')?.innerHTML ?? '' });
    }
    return (this.state = { key: layout, roomy, touch, items, zones });
  }
}
