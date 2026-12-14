// Equipment panel DOM: one card per weapon slot (dagger, cutlass, pistol), shown even when empty. Opened from the on-foot
// "Gear" button or the I key; while it is open the on-foot overlay holds a modal so combat and movement input are
// held (onfoot.ts combatLive). Equipping goes through the combat controller (combat_switch: server-validated, persisted
// in LandProgress.equipped), which also updates the held weapon, sheath and HUD status.
import type { WeaponId } from '@ahoy/shared';
import { playerLevel } from '@ahoy/shared';
import type { Store } from '../state/store';
import { getOnFoot } from './onfoot';
import { getQuestWorld } from './quest-world';
import { slotCards, type SlotCard } from './equipment-model';
import type { CombatController } from './combat-input';
import { keyMatches } from '../state/controls';

const MODAL = 'equipment';
const ICON: Record<string, string> = {
  dagger: '<svg viewBox="0 0 24 24"><path d="M5 19l9-9M14 10l5-5-1-1-5 5M4 20l2-2" /></svg>',
  cutlass: '<svg viewBox="0 0 24 24"><path d="M6 20c8-1 12-8 13-15M6 20l-2-2M8 18l-3 1" /></svg>',
  sword: '<svg viewBox="0 0 24 24"><path d="M20 4l-9.5 9.5M20 4h-4M20 4v4M8 11l5 5M6 18l-2 2M9 15l-3 3" /></svg>',
  rifle: '<svg viewBox="0 0 24 24"><path d="M2 14l4-1 12-5h4v2l-9 3-3 5-2-1 1-3-4 1z" /></svg>',
  deagle: '<svg viewBox="0 0 24 24"><path d="M3 9h14l3 2v2h-6l-1 5H9l1-5H3z" /></svg>',
};

const CSS = `.eq-panel{position:absolute;inset:0;margin:auto;width:min(520px,94vw);height:fit-content;max-height:min(84vh,640px);overflow-y:auto;padding:14px 16px;z-index:41;background:var(--surf-hi,#12283cec);border:1px solid var(--surf-line,#ecc96e8c);border-radius:12px;color:var(--label,#f6edd6);font-family:var(--ui-font,system-ui);box-shadow:0 6px 24px rgba(0,0,0,.45);pointer-events:auto}
.eq-panel[hidden]{display:none}
.eq-head{display:flex;justify-content:space-between;align-items:center;color:var(--accent,#ecc96e);margin-bottom:6px}.eq-head h3{margin:0;font-size:1rem;letter-spacing:.08em;text-transform:uppercase}
.eq-note{margin:0 0 10px;font-size:.78rem;color:var(--label-dim,#b9b09a)}
.eq-slot{display:grid;grid-template-columns:44px 1fr auto;gap:2px 10px;align-items:center;width:100%;margin:0 0 8px;padding:8px 10px;text-align:left;color:inherit;font:inherit;background:#0b1b2a99;border:1px solid rgba(255,255,255,.14);border-radius:10px;min-height:56px;cursor:pointer}
.eq-slot:focus-visible{outline:2px solid var(--accent,#ecc96e)}
.eq-slot svg{width:36px;height:36px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;grid-row:1 / span 2}
.eq-slot .eq-name{font-size:.95rem}.eq-slot .eq-detail{font-size:.74rem;color:var(--label-dim,#b9b09a)}
.eq-badge{grid-row:1 / span 2;font-size:.66rem;letter-spacing:.1em;text-transform:uppercase;padding:3px 8px;border-radius:99px;border:1px solid currentColor}
.eq-slot.is-equipped{border-color:var(--accent,#ecc96e);background:#ecc96e22}.eq-slot.is-equipped .eq-badge{color:var(--accent,#ecc96e)}
.eq-slot.is-owned .eq-badge{color:#9ad1ff}
.eq-slot.is-empty{border-style:dashed}.eq-slot.is-empty svg,.eq-slot.is-empty .eq-name{opacity:.55}.eq-slot.is-empty .eq-badge{color:var(--label-dim,#b9b09a)}
.eq-slot.is-locked{border-style:dotted;opacity:.6;cursor:default}
.eq-slot.is-sel{box-shadow:0 0 0 2px #fff4}
.eq-info{margin:-2px 0 10px;padding:8px 10px;font-size:.8rem;line-height:1.4;border-left:3px solid var(--accent,#ecc96e);background:#0b1b2a99;border-radius:0 8px 8px 0}
.eq-info ul{margin:4px 0 0;padding-left:18px}
.eq-close{min-width:44px;min-height:44px}
@media (orientation:landscape) and (pointer:coarse){.eq-panel{max-height:92vh}}`;
let cssDone = false;

export interface EquipmentPanel { readonly el: HTMLElement; isOpen(): boolean; open(): void; close(): void; toggle(): void; refresh(): void; dispose(): void }

export function mountEquipment(o: { host: HTMLElement; store: Store; controller: CombatController; canOpen(): boolean }): EquipmentPanel {
  if (!cssDone && typeof document !== 'undefined') { const st = document.createElement('style'); st.textContent = CSS; document.head.append(st); cssDone = true; }
  const el = document.createElement('div');
  el.className = 'eq-panel'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Equipment');
  o.host.append(el);
  let selected: string | null = null;

  let closedAt = -1e9;   // the I key closes in a capture listener; a second listener must not reopen it in the same press
  const close = () => { if (el.hidden) return; closedAt = performance.now(); el.hidden = true; selected = null; getOnFoot()?.overlay.closeModal(MODAL); };
  const open = () => {
    if (!el.hidden || performance.now() - closedAt < 200 || !o.canOpen()) return;
    o.controller.sheathe();   // hands free while browsing; the weapon is drawn again by the next attack
    el.hidden = false; getOnFoot()?.overlay.openModal(MODAL); render();
  };
  const equip = (id: WeaponId, label: string) => {
    o.controller.switchTo(id);
    // switchTo refuses while reloading or when already out; report which it was.
    if (o.controller.weapon !== id) o.store.toast('Cannot switch while reloading', 'info');
    else o.store.toast(`${label} equipped`, 'good');
    render();
  };
  const card = (c: SlotCard): HTMLElement => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `eq-slot is-${c.state}${selected === c.family ? ' is-sel' : ''}`; b.dataset.slot = c.family; b.dataset.state = c.state;
    b.setAttribute('aria-label', `${c.label}: ${c.badge}. ${c.title}`);
    b.innerHTML = ICON[c.family] ?? '';
    const name = document.createElement('div'); name.className = 'eq-name'; name.textContent = `${c.label} · ${c.title}`;
    const det = document.createElement('div'); det.className = 'eq-detail'; det.textContent = c.detail || (c.state === 'owned' ? '' : 'Slot available');
    const badge = document.createElement('span'); badge.className = 'eq-badge'; badge.textContent = c.badge;
    b.append(name, badge, det);
    b.onclick = () => {
      if (c.equip) { equip(c.equip, c.title); return; }
      selected = selected === c.family ? null : c.family;   // empty / locked / already equipped: explain on select
      render();
    };
    return b;
  };
  function render(): void {
    const p = getQuestWorld()?.progress;
    if (!p) { el.textContent = 'Equipment is not available yet.'; return; }
    const lvl = o.store.profile ? playerLevel(o.store.profile.xp) : 1;
    const cards = slotCards(p, lvl, o.controller.weapon);
    const head = document.createElement('div'); head.className = 'eq-head';
    const title = document.createElement('h3'); title.textContent = 'Equipment';
    const x = document.createElement('button'); x.type = 'button'; x.className = 'eq-close'; x.textContent = '✕'; x.setAttribute('aria-label', 'Close equipment'); x.onclick = close;
    head.append(title, x);
    const note = document.createElement('p'); note.className = 'eq-note'; note.textContent = 'Select an owned weapon to equip it. Empty slots are filled by missions or merchants.';
    const kids: HTMLElement[] = [head, note];
    for (const c of cards) {
      kids.push(card(c));
      if (selected === c.family && (c.state === 'empty' || c.state === 'locked')) {
        const info = document.createElement('div'); info.className = 'eq-info'; info.textContent = c.hint;
        if (c.sources.length) { const ul = document.createElement('ul'); for (const s of c.sources) { const li = document.createElement('li'); li.textContent = s; ul.append(li); } info.append(ul); }
        kids.push(info);
      }
    }
    el.replaceChildren(...kids);
  }
  const onKey = (e: KeyboardEvent) => {
    if (el.hidden || e.repeat) return;
    if (e.code === 'Escape' || keyMatches('onfoot.equipment', e.code)) { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  };
  window.addEventListener('keydown', onKey, true);
  return {
    el, isOpen: () => !el.hidden, open, close, toggle: () => (el.hidden ? open() : close()), refresh: () => { if (!el.hidden) render(); },
    dispose() { window.removeEventListener('keydown', onKey, true); close(); el.remove(); },
  };
}
