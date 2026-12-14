// Boarding panel (GDD §6.2, §15.5): shown while you are overboard — swimming, climbing or aboard an enemy ship.
// Built once; every snapshot only updates text, widths and classes in place.
import {
  BOARDING, CARGO_KINDS, HUNGER, cargoUsed, npcName,
  type BoardingAction, type CargoKind, type FactionId, type InspectResult,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Snapshot, Store } from '../state/store';
import { Bar, button, fmtInt, h, html, setDisabled, setHidden, setText, setTitle, toggleClass } from './dom';
import { CARGO_LABEL, ICONS } from './content';
import { portrait, type PortraitOwner } from './portrait';
import { keyHint } from '../state/controls';

/** Mini portraits shown on the inspect card. */
const INSPECT_FACES = 5;

type You = NonNullable<Snapshot['you']>;
type Swimmer = NonNullable<You['swimmer']>;
type Group = 'steal' | 'damage' | 'plant' | 'scout';

interface ActionDef {
  action: BoardingAction;
  label: string;
  hint: string;
  group: Group;
  key: string | null;
  btn: HTMLButtonElement;
  fill: HTMLElement;
  dur: HTMLElement;
}

const SHORT_CARGO: Record<CargoKind, string> = { fish: 'Fish', materials: 'Mats', trade_goods: 'Goods', treasure: 'Treas.' };
const GROUP_LABEL: Record<Group, string> = { steal: 'Steal', damage: 'Damage', plant: 'Plant', scout: 'Scout' };

/** Action list in display order. The first five carry the 1–5 hotkeys while boarding. */
const ACTIONS: { action: BoardingAction; label: string; hint: string; group: Group; key?: string }[] = [
  { action: { kind: 'steal', cargo: 'treasure' }, label: 'Treasure', hint: 'Carry off treasure from their hold', group: 'steal', key: '1' },
  { action: { kind: 'steal', cargo: 'trade_goods' }, label: 'Trade goods', hint: 'Carry off trade goods', group: 'steal', key: '2' },
  { action: { kind: 'steal', cargo: 'materials' }, label: 'Materials', hint: 'Carry off materials', group: 'steal' },
  { action: { kind: 'steal', cargo: 'fish' }, label: 'Fish', hint: 'Carry off fish', group: 'steal' },
  { action: { kind: 'damage', component: 'mast' }, label: 'Mast', hint: 'Damage the mast: the ship sails slower', group: 'damage', key: '3' },
  { action: { kind: 'damage', component: 'helm' }, label: 'Helm', hint: 'Jam the helm: the ship turns slower', group: 'damage' },
  { action: { kind: 'damage', component: 'cannons' }, label: 'Cannons', hint: 'Foul the cannons: slower reloads', group: 'damage' },
  { action: { kind: 'plant', effect: 'flood' }, label: 'Leak', hint: 'Plant a leak: water seeps into the hold', group: 'plant', key: '4' },
  { action: { kind: 'plant', effect: 'slow' }, label: 'Drag anchor', hint: 'Plant a drag: the ship is slowed', group: 'plant' },
  { action: { kind: 'plant', effect: 'disable_battery', side: 'port' }, label: 'Spike port', hint: 'Spike the port battery: it cannot fire', group: 'plant' },
  { action: { kind: 'plant', effect: 'disable_battery', side: 'bow' }, label: 'Spike bow', hint: 'Spike the bow gun: it cannot fire', group: 'plant' },
  { action: { kind: 'plant', effect: 'disable_battery', side: 'starboard' }, label: 'Spike stbd', hint: 'Spike the starboard battery: it cannot fire', group: 'plant' },
  { action: { kind: 'capture' }, label: 'Take control', hint: 'Sabotage the helm, then hold for 12 seconds. Repairing defenders can interrupt capture.', group: 'scout' },
  { action: { kind: 'inspect' }, label: 'Inspect', hint: 'Learn their hull, flooding, hunger and cargo', group: 'scout', key: '5' },
];

/** Semantic equality (the server may re-serialise the action with a different key order). */
function sameAction(a: BoardingAction, b: unknown): boolean {
  if (!b || typeof b !== 'object') return false;
  const o = b as Record<string, unknown>;
  if (o.kind !== a.kind) return false;
  switch (a.kind) {
    case 'steal': return o.cargo === a.cargo;
    case 'damage': return o.component === a.component;
    case 'capture': return true;
    case 'inspect': return true;
    case 'plant': return o.effect === a.effect && (a.effect !== 'disable_battery' || o.side === a.side);
  }
}

function parseKey(key: string | null): unknown {
  if (!key) return null;
  try { return JSON.parse(key); } catch { return null; }
}

function stealRate(faction: FactionId): number {
  return BOARDING.stealPerSec * (faction === 'tide_reavers' ? BOARDING.reaverRate : 1);
}

/** Seconds one completion of `a` takes (for steal: one cargo unit). */
export function actionSeconds(a: BoardingAction, faction: FactionId): number {
  switch (a.kind) {
    case 'steal': return 1 / stealRate(faction);
    case 'capture': return BOARDING.captureSec;
    case 'inspect': return BOARDING.inspectSec;
    case 'damage': return BOARDING.damageSec;
    case 'plant': return BOARDING.plantSec;
  }
}

function fmtSec(s: number): string {
  return `${Math.round(s * 10) / 10}s`;
}

export class BoardingPanel {
  readonly el: HTMLElement;
  private phaseEl = h('span', 'board-phase');
  private targetEl = h('span', 'board-target');
  private hpBar = new Bar('bar-hp');
  private carryBar = new Bar('bar-carry');
  private carryChips = {} as Record<CargoKind, HTMLElement>;
  private climbHint: HTMLElement;
  private climbingHint: HTMLElement;
  private returnHint: HTMLElement;
  private returnLabel = h('span', null, null, 'Return to your ship');
  private exposureHint = h('span', 'board-exposure');
  private actionsWrap: HTMLElement;
  private stopBtn: HTMLButtonElement;
  private statusEl = h('div', 'board-status');
  private defs: ActionDef[] = [];

  // Inspect card
  private inspectCard: HTMLElement;
  private inspTitle = h('span', 'insp-title');
  private inspAge = h('span', 'insp-age');
  private inspHull = new Bar('bar-hull');
  private inspWater = new Bar('bar-water');
  private inspHunger = new Bar('bar-hunger');
  private inspCargo = {} as Record<CargoKind, HTMLElement>;
  private inspCrewRow: HTMLElement;
  private inspCrewCount = h('strong', 'insp-crew-n');
  private inspFaces = h('span', 'insp-faces');
  private inspFacesKey = '';

  private swimmer: Swimmer | null = null;
  private lastSent: { action: BoardingAction | null; at: number } | null = null;

  constructor(private store: Store, private net: Connection) {
    const kbdHint = (k: string, label: Node | string, cls: string) =>
      h('span', `board-hint ${cls}`, null, h('kbd', null, null, k), label);
    this.climbHint = button(h('span', null, null, h('kbd', null, null, 'F'), 'Climb enemy ship'), 'ui-btn is-sm board-hint hint-climb', () => this.net.send({ t: 'climb' }), { title: 'Climb onto the enemy deck within reach' });
    this.climbingHint = h('span', 'board-hint hint-climbing', null, h('span', 'climb-spinner'), 'Climbing the hull…');
    this.returnHint = kbdHint('R', this.returnLabel, 'hint-return');

    for (const k of CARGO_KINDS) {
      this.carryChips[k] = h('span', `carry-chip cargo-${k}`, null, h('span', 'cargo-dot'), h('span', 'carry-n', null, '0'));
    }

    // ── Action groups
    const groups: Record<Group, HTMLElement> = {
      steal: h('div', 'board-group-list'),
      damage: h('div', 'board-group-list'),
      plant: h('div', 'board-group-list'),
      scout: h('div', 'board-group-list'),
    };
    for (const a of ACTIONS) {
      const fill = h('span', 'board-act-fill');
      const dur = h('span', 'board-act-dur');
      const btn = button(
        h('span', 'board-act-inner', null,
          a.key ? h('kbd', 'board-act-key', null, a.key) : null,
          h('span', 'board-act-label', null, a.label),
          dur),
        `board-act act-${a.group}`,
        () => this.trigger(def),
        { title: a.hint });
      btn.prepend(fill);
      const def: ActionDef = { action: a.action, label: a.label, hint: a.hint, group: a.group, key: a.key ?? null, btn, fill, dur };
      this.defs.push(def);
      groups[a.group].append(btn);
    }

    // ── Inspect card
    const inspCargoGrid = h('div', 'insp-cargo');
    for (const k of CARGO_KINDS) {
      const v = h('span', 'cargo-count', null, '–');
      this.inspCargo[k] = v;
      inspCargoGrid.append(h('span', `cargo-cell cargo-${k}`, { title: CARGO_LABEL[k] }, h('span', 'cargo-dot'), h('span', 'cargo-name', null, SHORT_CARGO[k]), v));
    }
    this.inspCrewRow = h('div', 'insp-crew', { title: 'Figures on their deck right now' },
      html(ICONS.crew), h('span', 'insp-crew-label', null, 'Deck crew'), this.inspCrewCount, this.inspFaces);
    this.inspectCard = h('div', 'insp-card', null,
      h('div', 'insp-head', null, html(ICONS.eye), this.inspTitle, this.inspAge),
      this.inspCrewRow,
      h('div', 'bar-row', null, h('span', 'bar-caption', null, 'Hull'), this.inspHull.el),
      h('div', 'bar-row', null, h('span', 'bar-caption', null, 'Water'), this.inspWater.el),
      h('div', 'bar-row', null, h('span', 'bar-caption', null, 'Hunger'), this.inspHunger.el),
      inspCargoGrid);
    this.inspectCard.hidden = true;

    this.stopBtn = button(h('span', null, null, 'Stop'), 'ui-btn is-sm board-stop', () => this.send(null), { title: 'Stop the current action' });

    this.actionsWrap = h('div', 'board-actions', null,
      ...(['steal', 'damage', 'plant', 'scout'] as Group[]).map((g) =>
        h('div', `board-group group-${g}`, null,
          h('div', 'board-group-title', null, GROUP_LABEL[g]),
          groups[g],
          g === 'scout' ? this.inspectCard : null)));

    this.el = h('section', 'boarding panel interactive', { role: 'region', 'aria-label': 'Boarding' },
      h('div', 'panel-head', null,
        h('span', 'panel-title', null, html(ICONS.swim), this.phaseEl),
        this.targetEl),
      h('div', 'board-body', null,
        h('div', 'board-vitals', null,
          h('div', 'bar-row', null, h('span', 'bar-caption', null, 'Health'), this.hpBar.el),
          h('div', 'bar-row', null, h('span', 'bar-caption', null, 'Carried'), this.carryBar.el),
          h('div', 'carry-chips', null, ...CARGO_KINDS.map((k) => this.carryChips[k]))),
        h('div', 'board-hints', null, this.climbHint, this.climbingHint, this.returnHint, this.exposureHint),
        this.actionsWrap,
        h('div', 'board-foot', null, this.statusEl, this.stopBtn)));
    this.el.hidden = true;
  }

  get active(): boolean { return this.swimmer !== null; }
  get boarding(): boolean { return this.swimmer?.phase === 'boarding' && this.swimmer.hp > 0; }

  /** 1–5 while boarding. Pressing the key of the running action stops it. */
  hotkey(index: number): void {
    if (!this.boarding) return;
    const def = this.defs.find((d) => d.key === String(index + 1));
    if (def) this.trigger(def);
  }

  private trigger(def: ActionDef): void {
    if (!this.boarding || def.btn.disabled) return;
    const running = this.currentAction();
    this.send(running && sameAction(def.action, running) ? null : def.action);
  }

  private currentAction(): unknown {
    const s = this.swimmer;
    if (!s) return null;
    const fromServer = parseKey(s.actionKey);
    if (fromServer) return fromServer;
    // Between pressing and the next snapshot, treat our own request as running.
    if (this.lastSent && performance.now() - this.lastSent.at < 400) return this.lastSent.action;
    return null;
  }

  private send(action: BoardingAction | null): void {
    this.lastSent = { action, at: performance.now() };
    this.net.send({ t: 'board_action', action });
  }

  update(): void {
    const snap = this.store.snapshot;
    const you = this.store.mode === 'sea' ? snap?.you ?? null : null;
    const sw = you?.swimmer ?? null;
    this.swimmer = sw;
    setHidden(this.el, !sw);
    if (!sw || !snap || !you) return;

    // A dead swimmer lingers as phase 'swimming' with hp 0 until the server puts them back aboard.
    const dead = !(sw.hp > 0);
    const phase = sw.phase;
    const target = sw.targetShipId ? snap.ships.find((x) => x.id === sw.targetShipId) ?? null : null;
    toggleClass(this.el, 'phase-dead', dead);
    toggleClass(this.el, 'phase-swimming', !dead && phase === 'swimming');
    toggleClass(this.el, 'phase-climbing', !dead && phase === 'climbing');
    toggleClass(this.el, 'phase-boarding', !dead && phase === 'boarding');
    setText(this.phaseEl, dead ? 'Drowned — respawning aboard…' : phase === 'swimming' ? 'In the water' : phase === 'climbing' ? 'Climbing aboard' : 'Boarding');
    setText(this.targetEl, dead ? '' : target ? target.name : phase === 'swimming' ? 'Swim to an enemy hull' : '');

    // Vitals
    const hpFrac = sw.maxHp > 0 ? sw.hp / sw.maxHp : 0;
    this.hpBar.set(hpFrac, `${Math.ceil(sw.hp)} / ${sw.maxHp}`);
    this.hpBar.state('low', hpFrac < 0.35);
    const carried = sw.carried ?? { fish: 0, materials: 0, trade_goods: 0, treasure: 0 };
    const used = cargoUsed(carried);
    const full = used >= BOARDING.carryCapacity;
    this.carryBar.set(used / BOARDING.carryCapacity, `${used} / ${BOARDING.carryCapacity}`);
    this.carryBar.state('full', full);
    for (const k of CARGO_KINDS) {
      const chip = this.carryChips[k];
      setText(chip.lastElementChild!, `${carried[k] ?? 0} ${CARGO_LABEL[k].toLowerCase()}`);
      setHidden(chip, !(carried[k] > 0));
    }

    // Hints (F / R are world-owned keys; the UI only labels them)
    setHidden(this.climbHint, dead || !(phase === 'swimming' && sw.canClimb));
    setHidden(this.climbingHint, dead || phase !== 'climbing');
    setHidden(this.returnHint, dead || phase === 'climbing');
    setText(this.returnLabel, phase === 'boarding' ? 'Dive off & swim home' : used > 0 ? 'Return to bank your loot' : 'Return to your ship');
    setText(this.exposureHint, phase === 'boarding' ? '' : `Cold water: −${BOARDING.exposureDamagePerSec} HP/s`);
    setHidden(this.exposureHint, dead || phase === 'boarding');

    // Actions
    const boarding = !dead && phase === 'boarding';
    setHidden(this.actionsWrap, !boarding);
    const running = boarding ? this.currentAction() : null;
    const rate = stealRate(sw.faction);
    const insp = you.inspected ?? null;
    const inspFresh = insp && insp.shipId === sw.targetShipId ? insp : null;
    let runningDef: ActionDef | null = null;
    for (const d of this.defs) {
      const isRunning = !!running && sameAction(d.action, running);
      if (isRunning) runningDef = d;
      toggleClass(d.btn, 'running', isRunning);
      const secs = actionSeconds(d.action, sw.faction);
      setText(d.dur, d.action.kind === 'steal' ? `${fmtSec(secs)}/u` : fmtSec(secs));
      let frac = 0;
      if (isRunning && sw.actionKey) {
        frac = d.action.kind === 'steal' ? (sw.actionProgressSec * rate) % 1 : sw.actionProgressSec / secs;
      }
      const pct = `${Math.round(Math.max(0, Math.min(1, frac)) * 1000) / 10}%`;
      if (d.fill.style.width !== pct) d.fill.style.width = pct;
      if (d.action.kind === 'capture') {
        const jammed = target?.sabotage?.some(e => e.kind === 'helm' && e.remainingSec > 0) ?? false;
        setDisabled(d.btn, !jammed);
        setTitle(d.btn, jammed ? d.hint : 'Sabotage their helm first. Defenders at Repair can interrupt capture.');
      }
      if (d.action.kind === 'steal') {
        setDisabled(d.btn, full);
        const known = inspFresh ? inspFresh.cargo[d.action.cargo] ?? 0 : null;
        toggleClass(d.btn, 'scarce', known === 0);
        setTitle(d.btn, full ? 'Your hands are full — return to your ship to bank it'
          : known === null ? d.hint : `${d.hint} (last inspected: ${known} aboard)`);
      }
    }
    setDisabled(this.stopBtn, !runningDef);
    if (dead) setText(this.statusEl, 'Anything you carried sank with you. You’ll be back aboard your ship shortly.');
    else if (!boarding) setText(this.statusEl, phase === 'climbing' ? 'Hold on — you’ll be aboard in a moment.' : sw.canClimb ? 'Within reach of the hull.' : '');
    else if (runningDef?.action.kind === 'capture') setText(this.statusEl, 'Taking control — stay aboard. Defenders can stop you by repairing the helm.');
    else if (runningDef) setText(this.statusEl, `${runningDef.group === 'steal' ? 'Stealing' : runningDef.group === 'scout' ? 'Inspecting' : runningDef.group === 'damage' ? 'Damaging' : 'Planting'}: ${runningDef.label}`);
    else if (full) setText(this.statusEl, `Hands full — dive off (${keyHint('water.return')}) and swim home to bank your loot.`);
    else setText(this.statusEl, 'Choose an action (1–5 or click). Defenders can clear sabotage at their repair station.');

    this.updateInspect(inspFresh ?? insp, snap);
  }

  private updateInspect(insp: InspectResult | null, snap: Snapshot): void {
    setHidden(this.inspectCard, !insp);
    if (!insp) return;
    const ship = snap.ships.find((x) => x.id === insp.shipId);
    setText(this.inspTitle, ship?.name ?? 'Inspected ship');
    // `at` is a server timestamp in ms (contract does not say; tolerate seconds too).
    const atMs = insp.at > 1e11 ? insp.at : insp.at * 1000;
    const age = Math.max(0, Math.round((snap.serverTime - atMs) / 1000));
    setText(this.inspAge, Number.isFinite(age) && age < 36000 ? (age < 2 ? 'just now' : `${age}s ago`) : '');
    const hullFrac = insp.maxHullHealth > 0 ? insp.hullHealth / insp.maxHullHealth : 0;
    this.inspHull.set(hullFrac, `${fmtInt(insp.hullHealth)} / ${fmtInt(insp.maxHullHealth)}`);
    this.inspHull.state('low', hullFrac < 0.35);
    this.inspWater.set(insp.waterLevel, `${Math.round(insp.waterLevel * 100)}%`);
    this.inspWater.state('danger', insp.waterLevel > 0.6);
    this.inspHunger.set(insp.hunger / HUNGER.max, `${Math.round(insp.hunger)}`);
    for (const k of CARGO_KINDS) setText(this.inspCargo[k], insp.cargo?.[k] ?? 0);

    // Deck crew: live from the ship's public figure list (NPC smugglers/merchants list none — fall back to crewCount).
    setHidden(this.inspCrewRow, !ship);
    if (!ship) return;
    const crew = ship.crew ?? [];
    const n = crew.length > 0 ? crew.length : ship.isNpc ? ship.crewCount : 0;
    setText(this.inspCrewCount, n);
    const owner: PortraitOwner = ship.faction;
    const shown = [...crew].sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain) || Number(a.isNpc) - Number(b.isNpc)).slice(0, INSPECT_FACES);
    const key = `${owner}|${n}|${shown.map((c) => `${c.id}:${c.look}`).join(',')}`;
    if (key !== this.inspFacesKey) {
      this.inspFacesKey = key;
      const faces: Node[] = shown.map((c) => {
        const img = portrait(c.look, owner, 24, 'insp-face');
        img.title = c.name ?? npcName(c.id);
        return img;
      });
      if (n > shown.length && shown.length > 0) faces.push(h('span', 'insp-more', null, `+${n - shown.length}`));
      this.inspFaces.replaceChildren(...faces);
    }
  }
}
