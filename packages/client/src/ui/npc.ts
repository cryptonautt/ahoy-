// NPC crew panel (GDD §12, hotkey N): hired NPC sailors and their station assignments.
// Captain edits with steppers (sends absolute `assign_npc` counts); everyone else sees it read-only.
import { NPC_CREW, NPC_STATIONS, type NpcStation, type ShipClassId } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { button, h, html, setDisabled, setHidden, setText, setTitle, toggleClass } from './dom';
import { ICONS, NPC_STATION_LABEL } from './content';
import { RosterList, npcEntries } from './roster';
import { awayCrewIds, noteStationRequest, npcCapTitle, npcSpotsNote, stationOccupancy, type Occupancy } from './stations';
import { keyKbd } from './key-hint';

/** How long an optimistic (not yet echoed) assignment is shown before falling back to the server value. */
const PENDING_MS = 1500;

interface Row { el: HTMLElement; count: HTMLElement; minus: HTMLButtonElement; plus: HTMLButtonElement; note: HTMLElement }

export interface NpcView {
  total: number;
  assigned: Record<NpcStation, number>;
  idle: number;
  /** v4: max NPCs per station = its spots (STATION_SPOTS) minus the human crew standing there. Infinity = unknown class. */
  cap: Record<NpcStation, number>;
}

/** Pure helper: current NPC numbers + per-station limits from the private ship state (`occ` null = class unknown). */
export function npcView(total: number, assigned: Partial<Record<NpcStation, number>> | undefined, occ: Occupancy | null): NpcView {
  const a = { cannons: 0, repair: 0, bail: 0, fishing: 0 } as Record<NpcStation, number>;
  const cap = { cannons: 0, repair: 0, bail: 0, fishing: 0 } as Record<NpcStation, number>;
  for (const st of NPC_STATIONS) {
    a[st] = Math.max(0, Math.floor(assigned?.[st] ?? 0));
    cap[st] = occ ? occ[st].npcCap : Infinity;
  }
  const used = NPC_STATIONS.reduce((n, st) => n + a[st], 0);
  return { total, assigned: a, idle: Math.max(0, total - used), cap };
}

export class NpcPanel {
  readonly el: HTMLElement;
  private open = false;
  private rows = {} as Record<NpcStation, Row>;
  private totalEl = h('strong', 'npc-total');
  private idleEl = h('span', 'npc-idle');
  private roleEl = h('div', 'npc-role small');
  private emptyEl: HTMLElement;
  private bodyEl: HTMLElement;
  private pending: Partial<Record<NpcStation, { count: number; at: number }>> = {};
  private view: NpcView | null = null;
  private isCaptain = false;
  /** Last known class of our ship (ShipPrivate has none; our ShipPublic is missing while we swim out of range). */
  private shipClass: ShipClassId | null = null;
  private occ: Occupancy | null = null;
  /** Every NPC sailor on deck with portrait, name (npcName) and station — from our ShipPublic.crew. */
  private roster = new RosterList('npc-roster', 28);
  private rosterWrap: HTMLElement;
  private rosterCount = h('span', 'npc-roster-count');
  onToggle: (open: boolean) => void = () => {};

  constructor(private store: Store, private net: Connection) {
    const list = h('div', 'npc-rows');
    for (const st of NPC_STATIONS) {
      const count = h('span', 'stepper-value', null, '0');
      const minus = button('−', 'ui-btn is-sm btn-step', () => this.bump(st, -1), { 'aria-label': `Fewer NPCs at ${NPC_STATION_LABEL[st]}` });
      const plus = button('+', 'ui-btn is-sm btn-step', () => this.bump(st, 1), { 'aria-label': `More NPCs at ${NPC_STATION_LABEL[st]}` });
      const note = h('span', 'npc-note');
      const el = h('div', `npc-row st-${st}`, null,
        h('span', 'npc-st', null, html(ICONS[st]), h('span', null, null, NPC_STATION_LABEL[st])),
        note,
        h('div', 'stepper', null, minus, count, plus));
      this.rows[st] = { el, count, minus, plus, note };
      list.append(el);
    }
    this.emptyEl = h('p', 'npc-empty muted small', null,
      `No NPC sailors aboard. Captains hire them in the shipyard before launch (${NPC_CREW.hireCost} gold each).`);
    this.rosterWrap = h('div', 'npc-roster-wrap', null,
      h('div', 'npc-roster-head', null, h('span', null, null, 'Sailors on deck'), this.rosterCount),
      this.roster.el);
    this.bodyEl = h('div', 'npc-body', null,
      h('div', 'npc-summary', null, html(ICONS.npc), h('span', null, null, 'Hired: '), this.totalEl, this.idleEl),
      list,
      this.roleEl,
      this.rosterWrap,
      h('p', 'muted small npc-foot', null,
        `NPCs work at ${Math.round(NPC_CREW.efficiency * 100)}% of a sailor and add ${Math.round(NPC_CREW.hungerPerNpc * 100)}% hunger each. They never take the helm.`));

    const close = button(html(ICONS.close), 'ui-icon-btn is-sm', () => this.setOpen(false), { 'aria-label': 'Close NPC crew', title: 'Close (N / Esc)' });
    this.el = h('section', 'popover npc-pop panel interactive', { role: 'dialog', 'aria-label': 'NPC crew' },
      h('div', 'panel-head', null, h('span', 'panel-title', null, html(ICONS.npc), ' NPC crew'), close),
      h('div', 'popover-body', null, this.emptyEl, this.bodyEl,
        // tutorial/index.ts: the NPC crew guide (highlights each button to press).
        button('How does NPC crew work?', 'ui-btn is-sm npc-guide-btn',
          () => window.dispatchEvent(new CustomEvent('ahoy:guide-start', { detail: { guide: 'crew' } })))),
      h('div', 'popover-foot muted small', null, keyKbd('ship.crew'), ' toggle · ', h('kbd', null, null, 'Esc'), ' close'));
    this.el.hidden = true;
  }

  get isOpen(): boolean { return this.open; }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    setHidden(this.el, !open);
    if (open) this.update();
    this.onToggle(open);
  }

  toggle(): void { this.setOpen(!this.open); }

  /** Displayed count: an unconfirmed local change wins for a short while. */
  private shown(st: NpcStation): number {
    const server = this.view?.assigned[st] ?? 0;
    const p = this.pending[st];
    if (!p) return server;
    if (p.count === server || performance.now() - p.at > PENDING_MS) { delete this.pending[st]; return server; }
    return p.count;
  }

  private shownIdle(): number {
    const v = this.view;
    if (!v) return 0;
    return Math.max(0, v.total - NPC_STATIONS.reduce((n, st) => n + this.shown(st), 0));
  }

  private bump(st: NpcStation, d: number): void {
    const v = this.view;
    if (!v || !this.isCaptain) return;
    const cur = this.shown(st);
    let next = cur + d;
    if (d > 0) {
      if (this.shownIdle() <= 0) return;
      if (next > v.cap[st]) return;
    }
    next = Math.max(0, next);
    if (next === cur) return;
    if (d > 0) noteStationRequest('assign_npc', st, cur);
    this.pending[st] = { count: next, at: performance.now() };
    this.net.send({ t: 'assign_npc', station: st, count: next });
    this.render();
  }

  update(): void {
    if (!this.open) return;
    const s = this.store;
    const you = s.mode === 'sea' ? s.snapshot?.you ?? null : null;
    if (!you) { if (s.mode !== 'sea') this.setOpen(false); return; }
    const ship = you.ship;
    const me = s.snapshot?.ships.find((x) => x.id === you.shipId);
    if (me) this.shipClass = me.shipClass;
    const mine = ship.crew.find((c) => c.playerId === s.playerId);
    this.isCaptain = mine ? mine.isCaptain : ship.crew.length <= 1;
    const away = awayCrewIds(ship.crew, me?.crew, s.snapshot?.swimmers);
    this.occ = this.shipClass ? stationOccupancy(this.shipClass, ship.crew, ship.npcAssignments, away) : null;
    this.view = npcView(ship.npcCrew ?? 0, ship.npcAssignments, this.occ);
    // Our own ship may be out of the interest radius while we swim: keep the last roster then.
    if (me) {
      const npcs = npcEntries(me.crew, me.faction);
      this.roster.update(npcs);
      setText(this.rosterCount, String(npcs.length));
    }
    setHidden(this.rosterWrap, this.roster.count === 0);
    this.render();
  }

  private render(): void {
    const v = this.view;
    if (!v) return;
    setHidden(this.emptyEl, v.total > 0);
    setHidden(this.bodyEl, v.total <= 0);
    if (v.total <= 0) return;
    const idle = this.shownIdle();
    setText(this.totalEl, v.total);
    setText(this.idleEl, idle > 0 ? ` · ${idle} idle` : ' · all at work');
    toggleClass(this.idleEl, 'has-idle', idle > 0);
    toggleClass(this.el, 'read-only', !this.isCaptain);
    setText(this.roleEl, this.isCaptain ? 'Use − / + to move sailors between stations. Idle sailors do nothing.' : 'Only the captain can assign NPC crew.');
    for (const st of NPC_STATIONS) {
      const r = this.rows[st];
      const n = this.shown(st);
      setText(r.count, n);
      toggleClass(r.el, 'zero', n === 0);
      // v4: one body per spot — crewmates there first, so + stops at the spots they leave free. − stays usable even
      // above the cap (a crewmate just took a spot and the server has not re-capped yet).
      const slot = this.occ?.[st];
      const capped = n >= v.cap[st];
      setText(r.note, slot ? npcSpotsNote(slot) : '');
      toggleClass(r.el, 'capped', capped && !!slot);
      setDisabled(r.minus, !this.isCaptain || n <= 0);
      setDisabled(r.plus, !this.isCaptain || idle <= 0 || capped);
      setTitle(r.plus, !this.isCaptain ? 'Only the captain can assign NPC crew'
        : capped && slot ? npcCapTitle(slot)
          : idle <= 0 ? 'No idle NPC sailors — take one from another station first' : '');
    }
  }
}
