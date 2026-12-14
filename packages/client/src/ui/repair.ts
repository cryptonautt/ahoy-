// Spec §2 — HUD "Repairs" block: repair supplies aboard, each option's cost and "+X hull", a button that says why it
// can't be used, a progress bar while a repair is channelled, and a critical-hull highlight. The server decides
// (world/hull-repair.ts); these checks only mirror it for the UI. Keys: H = Patch, Shift+H = Overhaul.
import { REPAIR, type RepairKind, type ShipPrivate, type ShipPublic } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import { keyHint } from '../state/controls';
import { Bar, button, h, setDisabled, setHidden, setText, setTitle, toggleClass } from './dom';


/** Display order (REPAIR also holds tuning keys, so never Object.keys(REPAIR)). */
export const REPAIR_KINDS: readonly RepairKind[] = ['patch', 'overhaul'];
/** Key hints (the repair key is rebindable: Settings > Controls). */
export const REPAIR_KEYS: Record<RepairKind, string> = { get patch() { return keyHint('ship.repair'); }, get overhaul() { return `Shift+${keyHint('ship.repair')}`; } };

type HullView = Pick<ShipPublic, 'hullHealth' | 'maxHullHealth' | 'sinking'>;

export interface RepairOption {
  kind: RepairKind;
  /** e.g. "3 mat" or "2 mat + 1 kit". */
  cost: string;
  /** Hull the repair adds (before the cap at max). */
  gain: number;
  /** What it would actually restore right now (capped at the missing hull). */
  effective: number;
  /** Why it can't start (null = ready). */
  reason: string | null;
}

export function repairCostText(kind: RepairKind): string {
  const r = REPAIR[kind];
  return [r.materials ? `${r.materials} mat` : '', r.kits ? `${r.kits} kit` : ''].filter(Boolean).join(' + ');
}

/** UI view of one repair option. `overboard` = you are in the water; `hull` null = your ship is out of view. */
export function repairOption(kind: RepairKind, ship: ShipPrivate, hull: HullView | null, overboard: boolean): RepairOption {
  const r = REPAIR[kind];
  const max = hull?.maxHullHealth ?? 0;
  const gain = Math.round(r.hullFrac * max);
  const effective = hull ? Math.max(0, Math.min(gain, Math.round(max - hull.hullHealth))) : 0;
  const mats = ship.cargo.materials, kits = ship.repairKits ?? 0;
  let reason: string | null = null;
  const holes = ship.holes.length;
  if (overboard || !hull) reason = 'You are in the water — climb aboard to repair';
  else if (hull.sinking) reason = 'The ship is sinking';
  else if (ship.repairing) reason = `${REPAIR[ship.repairing.kind].label} under way`;
  else if (hull.hullHealth >= max - 0.05 && !(kind === 'overhaul' && holes > 0)) reason = 'Hull is sound';
  else if (mats < r.materials && kits < r.kits) reason = `Need ${r.materials} materials and ${r.kits} kit (have ${mats} / ${kits})`;
  else if (mats < r.materials) reason = `Need ${r.materials} materials (have ${mats})`;
  else if (kits < r.kits) reason = `Need ${r.kits} repair kit (have ${kits})`;
  return { kind, cost: repairCostText(kind), gain, effective, reason };
}

export function isCritical(hull: HullView | null): boolean {
  return !!hull && hull.maxHullHealth > 0 && !hull.sinking && hull.hullHealth / hull.maxHullHealth < REPAIR.criticalFrac;
}

interface OptionEls { btn: HTMLButtonElement; gain: HTMLElement; cost: HTMLElement; why: HTMLElement }

export class RepairPanel {
  readonly el: HTMLElement;
  private stockEl = h('span', 'repair-stock-value');
  private bar = new Bar('bar-repair repair-progress');
  private barRow: HTMLElement;
  private alertEl = h('div', 'repair-alert', null, 'Hull critical — repair now!');
  private opts = {} as Record<RepairKind, OptionEls>;
  /** Longest endsIn seen for the current repair (bar denominator; crew joining / leaving changes the pace). */
  private maxEnds = 0;
  private ship: ShipPrivate | null = null;
  private hull: HullView | null = null;
  private overboard = false;

  constructor(private net: Connection) {
    const head = h('div', 'panel-head', null, h('span', 'panel-title', null, h('span', 'panel-title-text', null, 'Repairs')), h('span', 'panel-caret'));
    const list = h('div', 'repair-options');
    for (const kind of REPAIR_KINDS) {
      const r = REPAIR[kind];
      const gain = h('span', 'repair-gain');
      const cost = h('span', 'repair-cost', null, repairCostText(kind));
      const why = h('span', 'repair-why');
      const btn = button(h('span', 'repair-btn-inner', null, h('span', 'repair-btn-label', null, r.label), h('kbd', 'ui-kbd repair-key', null, REPAIR_KEYS[kind])),
        `ui-btn is-sm repair-btn repair-btn-${kind}`, () => this.request(kind));
      this.opts[kind] = { btn, gain, cost, why };
      list.append(h('div', `repair-option repair-option-${kind}`, null, btn, h('span', 'repair-meta', null, cost, gain), why));
    }
    this.barRow = h('div', 'repair-progress-row', null, this.bar.el);
    const body = h('div', 'panel-body', null,
      this.alertEl,
      h('div', 'kv repair-stock', null, h('span', 'kv-label', null, 'Aboard'), this.stockEl),
      list,
      this.barRow,
      h('div', 'repair-note muted small', null, 'Paid up front. The ship still takes damage while repairing; hands at the repair station work faster.'));
    // The HUD's panel manager (ui/hud.ts) wires the head (collapse on wide screens) and adds the ✕.
    this.el = h('section', 'panel hud-panel interactive hud-repairs repair-panel', { 'aria-label': 'Hull repairs' }, head, body);
  }

  /** Keyboard / button entry point. Sends only when the UI thinks it can start (the server re-checks). */
  request(kind: RepairKind): void { this.tryKey(kind); }

  /** Why a key press did nothing (for a toast), or null if it was sent. */
  tryKey(kind: RepairKind): string | null {
    if (!this.ship) return 'Not aboard a ship';
    const why = repairOption(kind, this.ship, this.hull, this.overboard).reason;
    if (!why) this.net.send({ t: 'repair_hull', kind });
    return why;
  }

  update(ship: ShipPrivate, hull: HullView | null, overboard: boolean): void {
    this.ship = ship; this.hull = hull; this.overboard = overboard;
    const kits = ship.repairKits ?? 0;
    setText(this.stockEl, `${ship.cargo.materials} materials · ${kits} kit${kits === 1 ? '' : 's'}`);
    for (const kind of REPAIR_KINDS) {
      const o = repairOption(kind, ship, hull, overboard);
      const els = this.opts[kind];
      setText(els.gain, ` → +${o.gain} hull${o.effective < o.gain && !o.reason ? ` (+${o.effective} to full)` : ''}`);
      setText(els.why, o.reason ?? '');
      setHidden(els.why, !o.reason);
      const keyEl = els.btn.querySelector('.repair-key'); if (keyEl) keyEl.textContent = REPAIR_KEYS[kind];
      setDisabled(els.btn, !!o.reason);
      toggleClass(els.btn, 'is-primary', !o.reason);
      const r = REPAIR[kind];
      setTitle(els.btn, `${r.label} (${REPAIR_KEYS[kind]}): ${o.cost} → +${o.gain} hull over ${r.seconds}s${'sealsWorstHole' in r ? ', seals the worst hole' : ''}${o.reason ? ` — ${o.reason}` : ''}`);
    }
    const job = ship.repairing ?? null;
    if (job) {
      this.maxEnds = Math.max(this.maxEnds, job.endsIn);
      const frac = this.maxEnds > 0 ? 1 - job.endsIn / this.maxEnds : 1;
      this.bar.set(frac, `${REPAIR[job.kind].label} · +${job.hull} · ${job.endsIn.toFixed(1)}s`);
    } else this.maxEnds = 0;
    setHidden(this.barRow, !job);
    const critical = isCritical(hull);
    toggleClass(this.el, 'critical', critical);
    setHidden(this.alertEl, !critical);
    toggleClass(this.el, 'repairing', !!job);
  }
}
