// In-game HUD (GDD §15.2–15.3): ship, crew, cargo/risk panels, station bar, extract/abandon, controls strip.
import {
  AMMO_RACK, CANNON, CARGO_KINDS, EXTRACTION, FISHING, HUNGER, NPC_STATIONS, SHIP_CLASSES, STATIONS,
  extractionPayout, factionMods, hungerPenalty, sinkSplit,
  type CargoKind, type FireSide, type NpcStation, type SabotagePublic, type ShipClassId, type ShipPublic, type Station,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Snapshot, Store } from '../state/store';
import { Bar, button, fmtInt, h, html, MS_TO_KNOTS, setDisabled, setHidden, setText, setTitle, toggleClass } from './dom';
import { CARGO_LABEL, EXTRACT_MAX_KNOTS, ICONS, NPC_STATION_LABEL, SABOTAGE_LABEL, STATION_INFO } from './content';
import type { Modal } from './modal';
import type { PortraitOwner } from './portrait';
import { RosterList, npcEntries, type RosterEntry } from './roster';
import {
  ammoView, awayCrewIds, deckStatus, deckStatusHint, fullTitle, holdsSpot, holesSummary, isFullFor, noteStationRequest, occupancyLabel,
  sailCondition, stationOccupancy,
} from './stations';
import { getOnboardApi, type OnboardApi } from '../world/onboard-api';
import { DECK_PROP_EVENT, PromptWidget } from './prompt';
import { RepairPanel } from './repair';
import type { RepairKind } from '@ahoy/shared';
import { autoFireState, canToggleAutoFire, toggleAutoFire } from './autofire';
import { createFullscreenButton } from '../platform/fullscreen';

type You = NonNullable<Snapshot['you']>;
type ClassStats = (typeof SHIP_CLASSES)[ShipClassId];

export interface HudExtras {
  minimap: HTMLElement;
  trade: HTMLElement;
  chat: HTMLElement;
  boarding: HTMLElement;
  popovers: HTMLElement[];
  tools: { skills: () => void; npc: () => void; settings: () => void };
}

function panel(cls: string, title: string, icon: string, ...body: Node[]): { el: HTMLElement; titleEl: HTMLElement } {
  const titleEl = h('span', 'panel-title-text', null, title);
  const head = h('div', 'panel-head', null, h('span', 'panel-title', null, html(icon), titleEl), h('span', 'panel-caret'));
  const content = h('div', 'panel-body', null, ...body);
  const el = h('section', `panel hud-panel interactive ${cls}`, null, head, content);
  head.addEventListener('click', () => el.classList.toggle('collapsed'));
  return { el, titleEl };
}

function row(label: string, value: HTMLElement, cls = ''): HTMLElement {
  return h('div', `kv ${cls}`, null, h('span', 'kv-label', null, label), value);
}

export class Hud {
  readonly el: HTMLDivElement;
  private waiting: HTMLDivElement;
  private body: HTMLDivElement;
  private sinkBanner: HTMLDivElement;
  private boarderWarning = h('div', 'boarder-warning interactive');

  // Ship panel
  private shipTitle!: HTMLElement;
  private hullBar = new Bar('bar-hull');
  private waterBar = new Bar('bar-water');
  private holesEl = h('span', 'kv-value');
  private sailsEl = h('span', 'kv-value', { title: 'Torn sails slow the ship. Repair crew mend them once the holes are patched.' });
  private speedEl = h('span', 'kv-value');
  private sailPips: HTMLElement[] = [];
  private ammoEl = h('span', 'kv-value');
  private ammoRow!: HTMLElement;
  private reloadBars: Record<FireSide, Bar> = {
    port: new Bar('bar-reload', 'Port'),
    bow: new Bar('bar-reload', 'Bow'),
    starboard: new Bar('bar-reload', 'Stbd'),
  };
  private reloadMax: Record<FireSide, number> = { port: 0, bow: 0, starboard: 0 };

  private fireBtns = {} as Record<FireSide, HTMLButtonElement>;
  /** Spec §4: NPC auto-fire toggle (root `.hud-autofire.on|.off`; the G hint is its <kbd>). */
  private autoFireBtn: HTMLButtonElement;
  private autoFireVal = h('strong', 'hud-autofire-state', null, 'ON');

  // Crew panel
  private hungerBar = new Bar('bar-hunger');
  private foodBar = new Bar('bar-food');
  private crewCapEl = h('span', 'kv-value');
  /** Humans (ShipPrivate.crew) with portraits; looks come from our ShipPublic.crew entry (or the swimmer list). */
  private humanRoster = new RosterList('crew-list', 30);
  /** NPC sailors listed from ShipPublic.crew (names via npcName). */
  private npcRoster = new RosterList('crew-list crew-npc-list', 26);
  private npcBlock: HTMLElement;
  private npcSumLabel = h('span', 'crew-name');
  private npcChips = h('span', 'npc-chips');
  private npcChipKey = '';
  /** Last known look per crew id, for crewmates who are overboard (not on deck) or when our ship is out of range. */
  private lastLooks = new Map<string, number>();
  private npcBtn: HTMLButtonElement;
  private npcBtnCount = h('span', 'npc-btn-count');
  private toolNpc: HTMLButtonElement;

  // Sabotage on your own ship
  private sabList = h('ul', 'sab-list');
  private sabKey = '';
  private sabTimers = new Map<string, HTMLElement>();

  // Cargo panel
  private cargoBar = new Bar('bar-cargo');
  private cargoEls = {} as Record<CargoKind, HTMLElement>;
  private purseEl = h('span', 'kv-value gold');
  private bankEl = h('strong', 'risk-value');
  private bankShareEl = h('span', 'risk-share');
  private sinkEl = h('strong', 'risk-value');
  private sinkShareEl = h('span', 'risk-share');
  private chestEl = h('span', 'risk-share');

  // Station bar & actions
  private stationBtns = {} as Record<Station, { btn: HTMLButtonElement; count: HTMLElement }>;
  private stationHint = h('div', 'station-hint');
  private extractBtn: HTMLButtonElement;
  private extractHint = h('div', 'extract-hint');
  private abandonBtn: HTMLButtonElement;
  /** v4 Phase C: the on-board proximity prompt (only in on-board view). */
  private prompt = new PromptWidget();
  /** Spec §2: hull repairs with stored materials / kits (ui/repair.ts). */
  private repairs: RepairPanel;
  private cargoPanel: HTMLElement;
  private cargoFlash: number | null = null;
  /** Controls strip: one set per camera view (external sailing / on-board walking). */
  private controlsExternal: HTMLElement;
  private controlsOnboard: HTMLElement;
  private onboard: OnboardApi | null = null;

  private you: You | null = null;
  private me: ShipPublic | null = null;
  private isCaptain = false;
  private lastClass: ShipClassId | null = null;

  constructor(private store: Store, private net: Connection, private modal: Modal, extras: HudExtras) {
    this.waiting = h('div', 'hud-waiting panel', null, h('div', 'conn-compass small', null, h('div', 'conn-needle')), 'Setting sail…');

    // ── Ship panel
    const sailWrap = h('span', 'sail-pips', { title: 'Sail level (W / S)' });
    for (let i = 0; i < 3; i++) { const p = h('span', 'pip'); this.sailPips.push(p); sailWrap.append(p); }
    this.ammoRow = row('Ammo', this.ammoEl, 'ammo-row');
    const ship = panel('ship-panel', 'Ship', ICONS.hull,
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.hull), 'Hull'), this.hullBar.el),
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.water), 'Water'), this.waterBar.el),
      h('div', 'kv-grid', null,
        row('Holes', this.holesEl, 'holes-row'),
        row('Speed', this.speedEl),
        row('Sail', sailWrap),
        row('Sails', this.sailsEl, 'sails-row'),
        this.ammoRow),
      h('div', 'reload-row', { title: 'Cannon reload — Q port · Space bow · E starboard' },
        this.reloadBars.port.el, this.reloadBars.bow.el, this.reloadBars.starboard.el),
      this.sabList);
    this.shipTitle = ship.titleEl;

    const batteryControls = h('div', 'battery-controls interactive', { role: 'toolbar', 'aria-label': 'Fire cannons' });
    for (const [side, label, key] of [['port', 'Port', 'Q'], ['bow', 'Bow', 'Space'], ['starboard', 'Starboard', 'E']] as const) {
      const btn = button(label + ' · ' + key, 'btn btn-small btn-fire', () => {
        if (this.you && !this.you.swimmer) this.net.send({ t: 'fire', side });
      });
      this.fireBtns[side] = btn;
      batteryControls.append(btn);
    }
    ship.el.querySelector('.panel-body')!.append(batteryControls);

    this.repairs = new RepairPanel(net);
    // ── Auto-fire toggle (spec §4): NPC gunners shoot on their own while ON; manual fire always works.
    this.autoFireBtn = button(h('span', 'hud-autofire-inner', null, 'Auto-fire: ', this.autoFireVal, h('kbd', 'hud-autofire-key', null, 'G')),
      'btn btn-small hud-autofire on interactive', () => this.toggleAutoFire(), { 'aria-pressed': 'true' });
    ship.el.querySelector('.panel-body')!.append(this.autoFireBtn);

    // ── Crew panel
    this.npcBtn = button(h('span', null, null, html(ICONS.npc), ' NPC crew', this.npcBtnCount, h('kbd', null, null, 'N')),
      'btn btn-small btn-npc', () => extras.tools.npc(), { title: 'NPC crew assignments (N)' });
    const crew = panel('crew-panel', 'Crew', ICONS.crew,
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.food), 'Hunger'), this.hungerBar.el),
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.fishing), 'Food'), this.foodBar.el),
      row('Aboard', this.crewCapEl),
      this.humanRoster.el,
      this.npcBlock = h('div', 'npc-block', null,
        h('div', 'crew-row npc-row-summary', { title: 'NPC sailors (N to assign)' },
          h('span', 'captain-mark npc-mark', null, html(ICONS.npc)), this.npcSumLabel, this.npcChips),
        this.npcRoster.el),
      this.npcBtn);

    // ── Cargo panel
    const cargoRows = h('div', 'cargo-grid');
    for (const k of CARGO_KINDS) {
      const v = h('span', 'cargo-count', null, '0');
      this.cargoEls[k] = v;
      cargoRows.append(h('div', `cargo-cell cargo-${k}`, null, h('span', 'cargo-dot'), h('span', 'cargo-name', null, CARGO_LABEL[k]), v));
    }
    const cargo = panel('cargo-panel', 'Cargo', ICONS.cargo,
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.cargo), 'Hold'), this.cargoBar.el),
      cargoRows,
      row('Purse (unbanked)', this.purseEl),
      h('div', 'risk', null,
        h('div', 'risk-col risk-bank', null, h('span', 'risk-label', null, 'Bank now'), this.bankEl, this.bankShareEl),
        h('div', 'risk-col risk-sink', null, h('span', 'risk-label', null, 'If sunk, keep'), this.sinkEl, this.sinkShareEl, this.chestEl)));

    // ── Stations
    const stationBar = h('div', 'station-bar interactive', { role: 'toolbar', 'aria-label': 'Crew stations' });
    for (const st of STATIONS) {
      const info = STATION_INFO[st];
      const count = h('span', 'station-count');
      const btn = button(
        h('span', 'station-inner', null,
          html(ICONS[st]),
          h('span', 'station-label', null, info.label),
          h('kbd', 'station-key', null, info.key),
          count),
        `station station-${st}`,
        () => this.setStation(st),
        { title: `${info.label} (${info.key}) — ${info.hint}` });
      this.stationBtns[st] = { btn, count };
      stationBar.append(btn);
    }

    this.extractBtn = button(h('span', null, null, html(ICONS.anchor), ' Extract ', h('kbd', null, null, 'X')), 'btn btn-extract', () => this.tryExtract());
    this.abandonBtn = button('Abandon voyage', 'btn btn-ghost btn-small btn-abandon', () => this.confirmAbandon());
    const actions = h('div', 'action-col interactive', null, this.extractBtn, this.extractHint, this.abandonBtn);

    this.controlsExternal = h('div', 'controls-strip', null,
      ...([['W/S', 'Sail'], ['A/D', 'Steer'], ['Q/E', 'Broadsides'], ['Space', 'Bow gun'], ['C', 'Camera'], ['1–5', 'Stations'], ['X', 'Extract'], ['T', 'Trade'], ['H', 'Repair'], ['F', 'Jump / climb'], ['N', 'NPC crew'], ['G', 'Auto-fire'], ['K', 'Skills'], ['Enter', 'Chat']] as const)
        .map(([k, d]) => h('span', 'ctl', null, h('kbd', null, null, k), d)));

    this.controlsOnboard = h('div', 'controls-strip', null,
      ...([['WASD', 'Walk / steer at helm'], ['Shift', 'Run'], ['F', 'Interact'], ['V', 'External view'], ['H', 'Repair'], ['1–5', 'Stations'], ['G', 'Auto-fire'], ['Enter', 'Chat']] as const)
        .map(([key, label]) => h('span', 'ctl', null, h('kbd', null, null, key), label)));
    this.controlsOnboard.hidden = true;
    const controls = h('div', null, null, this.controlsExternal, this.controlsOnboard);

    this.sinkBanner = h('div', 'sink-banner', null, 'Your ship is sinking!');
    this.sinkBanner.hidden = true;

    // ── Corner tools (also the only way in on touch screens)
    const tool = (icon: string, label: string, key: string | null, fn: () => void, cls: string) =>
      button(h('span', 'tool-inner', null, html(icon), h('span', 'tool-label', null, label), key ? h('kbd', 'tool-key', null, key) : null),
        `tool-btn ${cls}`, fn, { title: key ? `${label} (${key})` : label, 'aria-label': label });
    this.toolNpc = tool(ICONS.npc, 'Crew', 'N', () => extras.tools.npc(), 'tool-npc');
    const tools = h('div', 'hud-tools interactive', { role: 'toolbar', 'aria-label': 'Panels' },
      tool(ICONS.skills, 'Skills', 'K', () => extras.tools.skills(), 'tool-skills'),
      this.toolNpc,
      tool(ICONS.gear, 'Settings', null, () => extras.tools.settings(), 'tool-settings'));
    // Touch play: the chat's own "Chat" button joins the toolbar (hidden without touch controls; see chat.ts).
    const chatToggle = extras.chat.querySelector('.chat-toggle');
    if (chatToggle) tools.prepend(chatToggle);
    // Landscape phones: fullscreen at the end of the toolbar (platform lane; null when unsupported or installed).
    const fs = createFullscreenButton('Fullscreen');
    if (fs) {
      fs.classList.add('tool-btn', 'tool-fullscreen');
      fs.title = 'Fullscreen';
      fs.replaceChildren(h('span', 'tool-inner', null, html('<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'), h('span', 'tool-label', null, 'Fullscreen')));
      tools.append(fs);
    }

    this.body = h('div', 'hud-body', null,
      h('div', 'hud-left', null, ship.el, this.repairs.el, crew.el),
      h('div', 'hud-right', null, tools, extras.minimap, cargo.el),
      extras.trade,
      ...extras.popovers,
      h('div', 'hud-bottom', null,
        extras.boarding,
        h('div', 'hud-bottom-main', null, h('div', 'station-wrap', null, this.prompt.el, stationBar, this.stationHint), actions),
        controls),
      extras.chat,
      this.boarderWarning,
      this.sinkBanner);

    this.cargoPanel = cargo.el;
    this.el = h('div', 'hud', null, this.waiting, this.body);
    this.el.hidden = true;

    // Phone width or a landscape phone's height: start the secondary panels collapsed (tap the header to expand).
    if (window.matchMedia?.('(max-width: 760px), (max-height: 500px)').matches) {
      crew.el.classList.add('collapsed');
      cargo.el.classList.add('collapsed');
      this.repairs.el.classList.add('collapsed'); // collapsed Repairs still shows its buttons (styles.css)
    }
    // Landscape phones: an expanded crew / cargo panel opens as one shared sheet (responsive-hud.css), so opening one
    // closes the other.
    const sheetMq = window.matchMedia?.('(orientation: landscape) and (max-height: 500px)');
    for (const [a, b] of [[crew.el, cargo.el], [cargo.el, crew.el]]) {
      a.querySelector('.panel-head')?.addEventListener('click', () => {
        if (sheetMq?.matches && !a.classList.contains('collapsed')) b.classList.add('collapsed');
      });
    }
  }

  // ───────── Actions ─────────

  /** Spec §2 keyboard shortcut: start a repair; returns why it could not start (toast), or null when sent. */
  tryRepair(kind: RepairKind): string | null { return this.repairs.tryKey(kind); }

  setStation(st: Station): void {
    if (!this.you || this.you.swimmer) return;
    // Already holding a spot there (at post or quick-travelling to it): nothing to do. A walker (atPost false) may
    // re-claim their last station — same rule as the server's setStation.
    if (this.you.station === st && holdsSpot(this.myCrew())) return;
    // A full station (every spot taken by crewmates) still sends: the server refuses it with `station_full`.
    noteStationRequest('set_station', st);
    this.net.send({ t: 'set_station', station: st });
  }

  /** Your ShipPrivate.crew entry (atPost / spot), or a stand-in that holds a spot when the list lacks you. */
  private myCrew(): { atPost?: boolean } {
    return this.you?.ship.crew.find((c) => c.playerId === this.store.playerId) ?? {};
  }

  /** v4 Phase C: the cargo hatch "F: Open hold" — expand the cargo panel (collapsed on small screens) and flash it. */
  openCargo(): void {
    const el = this.cargoPanel;
    el.classList.remove('collapsed');
    el.classList.remove('flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('flash');
    if (this.cargoFlash !== null) window.clearTimeout(this.cargoFlash);
    this.cargoFlash = window.setTimeout(() => { el.classList.remove('flash'); this.cargoFlash = null; }, 1400);
    el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  /** Bind the on-board API explicitly (otherwise it is read from the world registry, getOnboardApi()). */
  setOnboard(api: OnboardApi | null): void { this.onboard = api; }

  private onboardApi(): OnboardApi | null {
    return this.onboard ?? getOnboardApi();
  }

  stationByIndex(i: number): void {
    const st = STATIONS[i];
    if (st) this.setStation(st);
  }

  private extractBlocker(): string | null {
    const you = this.you, me = this.me;
    if (!you || !me) return 'Not aboard a ship';
    if (you.swimmer) return 'You are overboard';
    if (me.sinking) return 'The ship is sinking';
    if (!this.isCaptain) return 'Only the captain can extract';
    if (!you.inExtractZone) return 'Sail to your harbor or an extraction pillar';
    if (Math.abs(me.speed) >= EXTRACTION.maxSpeed) return `Slow down to extract (below ${EXTRACT_MAX_KNOTS} kn)`;
    return null;
  }

  /** Spec §4: G / the HUD button. Shows the requested state at once; the next snapshot confirms it. */
  toggleAutoFire(): void {
    if (toggleAutoFire(this.store, this.net) !== null) this.renderAutoFire();
  }

  private renderAutoFire(): void {
    const on = autoFireState(this.store);
    const btn = this.autoFireBtn;
    setHidden(btn, on === null);
    if (on === null) return;
    toggleClass(btn, 'on', on);
    toggleClass(btn, 'off', !on);
    setText(this.autoFireVal, on ? 'ON' : 'OFF');
    btn.setAttribute('aria-pressed', String(on));
    setDisabled(btn, !canToggleAutoFire(this.store));
    const npcGunners = (this.you?.ship.npcCrew ?? 0) > 0;
    setTitle(btn, (on ? 'NPC gunners fire at enemies in range on their own' : 'NPC gunners hold fire — you can still fire manually')
      + (npcGunners ? '' : ' (no NPC sailors aboard)') + '. Click or press G to toggle.');
  }

  tryExtract(): void {
    if (this.extractBlocker() === null) this.net.send({ t: 'extract' });
  }

  private confirmAbandon(): void {
    const ship = this.you?.ship;
    if (!ship) return;
    const split = sinkSplit(ship.purse, ship.cargo);
    const body = this.isCaptain
      ? [
        'As captain, abandoning counts as sinking for your cargo.',
        `Your crew would keep about ${fmtInt(split.crewKeepsGold)} gold in total; ${fmtInt(split.lostValue)} gold of loot would be lost to the sea.`,
        'Everyone aboard returns to the lobby.',
      ]
      : ['You will leave this crew and return to the lobby without banking anything from this voyage.'];
    this.modal.confirm({
      title: 'Abandon voyage?',
      body,
      confirmLabel: 'Abandon',
      danger: true,
      onConfirm: () => this.net.send({ t: 'abandon' }),
    });
  }

  // ───────── Rendering ─────────

  update(): void {
    const s = this.store;
    const snap = s.snapshot;
    const you = s.mode === 'sea' ? snap?.you ?? null : null;
    const me = you && snap ? snap.ships.find((x) => x.id === you.shipId) ?? null : null;
    this.you = you;
    this.me = me;
    // While overboard your home ship may be outside the interest radius: keep the HUD up anyway.
    const ready = !!you && (!!me || !!you.swimmer);
    setHidden(this.waiting, ready);
    setHidden(this.body, !ready);
    if (!you || !snap || !ready) return;
    toggleClass(this.body, 'is-overboard', !!you.swimmer);
    toggleClass(this.body, 'is-boarding', you.swimmer?.phase === 'boarding');

    const invaders = snap.swimmers.filter(sw => sw.targetShipId === you.shipId && sw.phase === 'boarding' && sw.faction !== me?.faction);
    setHidden(this.boarderWarning, invaders.length === 0);
    setText(this.boarderWarning, 'Enemy boarder aboard! Use the Repair station to clear helm sabotage and stop capture.');
    const ship = you.ship;
    for (const side of ['port', 'bow', 'starboard'] as FireSide[]) {
      const disabled = me?.sabotage?.some(e => e.kind === 'disable_battery' && e.side === side) ?? false;
      const canFire = !you.swimmer && !!me && !me.sinking && (you.station === 'helm' || you.station === 'cannons');
      const remaining = ship.reload[side];
      const btn = this.fireBtns[side];
      setDisabled(btn, !canFire || ship.ammo <= 0 || remaining > 0 || disabled);
      setText(btn, (side === 'starboard' ? 'Starboard' : side === 'port' ? 'Port' : 'Bow') + ' · ' + (remaining > 0 ? Math.ceil(remaining) + 's' : ship.ammo <= 0 ? 'Empty' : 'Fire'));
      setTitle(btn, !canFire ? 'Take the helm or cannon station to fire' : disabled ? 'Battery sabotaged' : 'Fire ' + side + ' cannons');
    }
    if (me) this.lastClass = me.shipClass;
    const cls = this.lastClass ? SHIP_CLASSES[this.lastClass] : undefined;
    const mine = ship.crew.find((c) => c.playerId === s.playerId);
    this.isCaptain = mine ? mine.isCaptain : ship.crew.length <= 1;
    const npcTotal = ship.npcCrew ?? 0;
    const npcAt = { cannons: 0, repair: 0, bail: 0, fishing: 0 } as Record<NpcStation, number>;
    for (const st of NPC_STATIONS) npcAt[st] = ship.npcAssignments?.[st] ?? 0;

    if (me) this.updateShipPublic(me, ship, cls);
    this.repairs.update(ship, me, !!you.swimmer);
    this.renderAutoFire();
    this.updateCrew(ship, me, npcTotal, npcAt);
    this.updateCargoAndStations(you, me, ship, npcAt);
  }

  private updateShipPublic(me: ShipPublic, ship: You['ship'], cls: ClassStats | undefined): void {
    const s = this.store;
    // Ship
    setText(this.shipTitle, me.name || cls?.displayName || 'Ship');
    const hullFrac = me.maxHullHealth > 0 ? me.hullHealth / me.maxHullHealth : 0;
    this.hullBar.set(hullFrac, `${Math.ceil(me.hullHealth)} / ${Math.ceil(me.maxHullHealth)}`);
    this.hullBar.state('low', hullFrac < 0.35);
    const prevMe = s.prevSnapshot?.ships.find((x) => x.id === me.id);
    const rising = ship.holes.length > 0 && (!prevMe || me.waterLevel > prevMe.waterLevel + 1e-5);
    this.waterBar.set(me.waterLevel, `${Math.round(me.waterLevel * 100)}%${rising ? ' ▲' : ''}`);
    this.waterBar.state('rising', rising);
    this.waterBar.state('danger', me.waterLevel > 0.6);
    setText(this.holesEl, holesSummary(ship.holes));
    toggleClass(this.holesEl, 'bad', ship.holes.length > 0);
    const sails = sailCondition(me.sailDamage);
    setText(this.sailsEl, sails.text);
    toggleClass(this.sailsEl, 'bad', sails.bad);
    setText(this.speedEl, `${(Math.abs(me.speed) * MS_TO_KNOTS).toFixed(1)} kn`);
    this.sailPips.forEach((p, i) => toggleClass(p, 'on', i < me.sail));
    // v4 Phase C: with the ready rack (ShipPrivate.rack present) "Ready 6/6 · Magazine 18"; out = ammo + rack = 0.
    const ammo = ammoView(ship, cls?.gunsPerSide ?? 1);
    setText(this.ammoEl, ammo.text);
    toggleClass(this.ammoRow, 'warn', ammo.low);
    toggleClass(this.ammoRow, 'empty', ammo.empty);
    toggleClass(this.ammoRow, 'has-rack', ship.rack !== undefined);
    setTitle(this.ammoEl, ship.rack !== undefined
      ? 'Ready rounds at the guns · rounds in the magazine. The rack refills from the magazine — faster with a loader at the ammo crate.'
      : 'Cannonballs aboard');

    const reloadMod = factionMods(me.faction).reload * hungerPenalty(ship.hunger).reload;
    for (const side of ['port', 'bow', 'starboard'] as FireSide[]) {
      const r = ship.reload[side];
      const total = Math.max(CANNON.reloadSec[side] * reloadMod, this.reloadMax[side], r);
      if (r <= 0) this.reloadMax[side] = 0; else this.reloadMax[side] = Math.max(this.reloadMax[side], r);
      const bar = this.reloadBars[side];
      bar.set(r <= 0 ? 1 : 1 - r / total);
      bar.state('ready', r <= 0);
    }
    this.updateSabotage(me.sabotage ?? []);
    setHidden(this.sinkBanner, !me.sinking);
  }

  private updateSabotage(list: SabotagePublic[]): void {
    const key = list.map((e) => e.id).join('|');
    if (key !== this.sabKey) {
      this.sabKey = key;
      this.sabTimers.clear();
      this.sabList.replaceChildren(...list.map((e) => {
        const t = h('span', 'sab-time');
        this.sabTimers.set(e.id, t);
        const side = e.side ? ` (${e.side === 'starboard' ? 'stbd' : e.side})` : '';
        return h('li', `sab-chip sab-${e.kind}`, { title: 'Sabotage! Crew at the Repair station clear it before patching holes' },
          h('span', 'sab-name', null, `${SABOTAGE_LABEL[e.kind] ?? e.kind}${side}`), t);
      }));
    }
    for (const e of list) {
      const t = this.sabTimers.get(e.id);
      if (t) setText(t, `${Math.ceil(e.remainingSec)}s`);
    }
    setHidden(this.sabList, list.length === 0);
  }

  private updateCrew(ship: You['ship'], me: ShipPublic | null, npcTotal: number, npcAt: Record<NpcStation, number>): void {
    const s = this.store;
    // Crew
    const tier = hungerPenalty(ship.hunger);
    this.hungerBar.set(ship.hunger / HUNGER.max, `${tier.label} · ${Math.round(ship.hunger)}`);
    this.hungerBar.state('hungry', tier.label === 'Hungry');
    this.hungerBar.state('starving', tier.label === 'Starving');
    this.foodBar.set(ship.food / FISHING.foodStoreMax, `${ship.food} ration${ship.food === 1 ? '' : 's'}`);
    this.foodBar.state('low', ship.food <= 1);
    setText(this.crewCapEl, npcTotal > 0 ? `${ship.crew.length} + ${npcTotal} NPC / ${ship.crewCapacity}` : `${ship.crew.length} / ${ship.crewCapacity}`);
    setText(this.npcBtnCount, npcTotal > 0 ? ` ${npcTotal}` : '');
    toggleClass(this.npcBtn, 'has-npc', npcTotal > 0);
    toggleClass(this.toolNpc, 'has-npc', npcTotal > 0);
    const npcIdle = Math.max(0, npcTotal - NPC_STATIONS.reduce((n, st) => n + npcAt[st], 0));

    // Roster: humans first (captain on top), then the NPC sailors standing on deck.
    const owner: PortraitOwner = me?.faction ?? s.profile?.faction ?? 'npc';
    const onDeck = new Map((me?.crew ?? []).map((c) => [c.id, c]));
    if (this.lastLooks.size > 300) this.lastLooks.clear();
    for (const c of onDeck.values()) if (!c.isNpc) this.lastLooks.set(c.id, c.look);
    for (const sw of s.snapshot?.swimmers ?? []) if (typeof sw.look === 'number') this.lastLooks.set(sw.playerId, sw.look);
    const humans: RosterEntry[] = [...ship.crew]
      .sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain))
      .map((c) => {
        const deck = onDeck.get(c.playerId);
        const you = c.playerId === s.playerId;
        const overboard = me ? !deck : you && !!this.you?.swimmer;
        const look = deck?.look ?? this.lastLooks.get(c.playerId) ?? (you ? s.profile?.look ?? null : null);
        return { id: c.playerId, name: c.name, look, owner, status: overboard ? 'overboard' : c.station, captain: c.isCaptain, you };
      });
    this.humanRoster.update(humans);

    const npcs = me ? npcEntries(me.crew, owner) : [];
    this.npcRoster.update(npcs);
    setHidden(this.npcRoster.el, npcs.length === 0);
    setHidden(this.npcBlock, npcTotal <= 0 && npcs.length === 0);
    setText(this.npcSumLabel, `NPC sailors ×${Math.max(npcTotal, npcs.length)}`);
    const chipKey = `${NPC_STATIONS.map((st) => npcAt[st]).join(',')}|${npcIdle}`;
    if (chipKey !== this.npcChipKey) {
      this.npcChipKey = chipKey;
      this.npcChips.replaceChildren(
        ...NPC_STATIONS.filter((st) => npcAt[st] > 0).map((st) => h('span', `crew-station st-${st}`, null, `${NPC_STATION_LABEL[st]} ${npcAt[st]}`)),
        ...(npcIdle > 0 ? [h('span', 'crew-station st-idle', null, `Idle ${npcIdle}`)] : []));
    }
  }

  private updateCargoAndStations(you: You, me: ShipPublic | null, ship: You['ship'], npcAt: Record<NpcStation, number>): void {

    // Cargo & risk
    this.cargoBar.set(ship.cargoCapacity > 0 ? ship.cargoUsed / ship.cargoCapacity : 0, `${ship.cargoUsed} / ${ship.cargoCapacity}`);
    this.cargoBar.state('full', ship.cargoUsed >= ship.cargoCapacity);
    for (const k of CARGO_KINDS) {
      setText(this.cargoEls[k], ship.cargo[k]);
      toggleClass(this.cargoEls[k].parentElement!, 'zero', ship.cargo[k] === 0);
    }
    setText(this.purseEl, `${fmtInt(ship.purse)} gold`);
    const pay = extractionPayout(ship.purse, ship.cargo);
    const split = sinkSplit(ship.purse, ship.cargo);
    const n = Math.max(1, ship.crew.length);
    setText(this.bankEl, `${fmtInt(pay.gold)} gold${pay.materials ? ` + ${pay.materials} mat` : ''}`);
    setText(this.bankShareEl, n > 1 ? `your share ≈ ${fmtInt(pay.gold / n)}` : '100% banked');
    setText(this.sinkEl, `${fmtInt(split.crewKeepsGold)} gold`);
    setText(this.sinkShareEl, n > 1 ? `your share ≈ ${fmtInt(split.crewKeepsGold / n)} · lose ${fmtInt(split.lostValue)}` : `lose ${fmtInt(split.lostValue)}`);
    setText(this.chestEl, split.chestValue > 0 ? `chest of ${fmtInt(split.chestValue)} left for others` : '');

    // Stations (v4): every button shows used/spots — humans first, NPC sailors capped at the spots left over.
    // "Full" = crewmates alone fill every spot (NPCs make room for a human); pressing it still asks the server.
    // Crewmates overboard / swimming / boarding hold no spot.
    // v4 Phase C: walkers / loaders (CrewMember.atPost === false) hold no spot; quick-travellers do.
    const away = awayCrewIds(ship.crew, me?.crew, this.store.snapshot?.swimmers);
    const occ = this.lastClass ? stationOccupancy(this.lastClass, ship.crew, npcAt, away) : null;
    const holding = holdsSpot(this.myCrew());
    const status = deckStatus(you.deck);
    const enRoute = status?.kind === 'en_route';
    const off = status?.kind === 'off_station' || status?.kind === 'loading' || !holding;
    for (const st of STATIONS) {
      const { btn, count } = this.stationBtns[st];
      const info = STATION_INFO[st];
      const mine = you.station === st;
      // active = working it; travel = walking there; last = your last claim while you walk the deck (holds nothing).
      toggleClass(btn, 'active', mine && !off && !enRoute);
      toggleClass(btn, 'travel', mine && !off && enRoute);
      toggleClass(btn, 'last', mine && off);
      const slot = occ?.[st];
      setText(count, slot ? occupancyLabel(slot) : '');
      toggleClass(count, 'with-npc', (slot?.npcs ?? 0) > 0);
      const full = !!slot && isFullFor(slot, holding ? you.station : null);
      toggleClass(btn, 'full', full);
      const spotsNote = slot ? ` (${slot.used}/${slot.spots} spots taken)` : '';
      setTitle(btn, `${info.label} (${info.key}) — ${full && slot ? fullTitle(slot) : `${info.hint}${spotsNote}`}`);
      const working = slot?.used ?? 0;
      if (st === 'repair') toggleClass(btn, 'urgent', (ship.holes.length > 0 || (me?.sabotage?.length ?? 0) > 0) && working === 0);
      if (st === 'bail') toggleClass(btn, 'urgent', (me?.waterLevel ?? 0) > 0.15 && working === 0);
    }
    const api = this.onboardApi();
    const view = api ? api.view : null;
    const onboard = view === 'onboard';
    const touch = document.documentElement.dataset.touchControls === 'on';
    let hint = STATION_INFO[you.station]?.hint ?? '';
    if (you.station === 'fishing' && me && Math.abs(me.speed) >= FISHING.maxSpeed) hint = `Too fast to fish — lower the sail (${touch ? '−' : 'S'})`;
    const deckHint = you.swimmer ? null : deckStatusHint(status ?? (holding ? null : { kind: 'off_station' }), you.station, view);
    let line = deckHint ?? `${STATION_INFO[you.station]?.label ?? you.station}: ${hint}`;
    // The V-view hint, only while the on-board view can be entered (or you are in it).
    // (Touch play has the VIEW button instead.)
    if (api && !touch && (onboard || api.available !== false) && !you.swimmer) line += onboard ? ' · V: ship view' : ' · V: walk the deck';
    setText(this.stationHint, line);
    toggleClass(this.stationHint, 'off-station', !!deckHint && !enRoute);
    toggleClass(this.stationHint, 'en-route', enRoute);
    this.controlsExternal.hidden = onboard;
    this.controlsOnboard.hidden = !onboard;
    toggleClass(this.body, 'is-onboard', onboard);

    // Proximity prompt (on-board view only; hidden overboard / sinking).
    this.prompt.setApi(api);
    this.prompt.update({ food: ship.food, ammo: ship.ammo, rackOn: AMMO_RACK.enabled }, onboard && !you.swimmer && !me?.sinking);

    // Extract
    const blocker = this.extractBlocker();
    setDisabled(this.extractBtn, blocker !== null);
    toggleClass(this.extractBtn, 'ready', blocker === null);
    toggleClass(this.extractBtn, 'in-zone', you.inExtractZone);
    setText(this.extractHint, blocker ?? 'Safe waters — bank your haul!');
    setTitle(this.extractBtn, blocker ?? 'Extract: bank all cargo and end the voyage');
    toggleClass(this.extractHint, 'urgent', you.inExtractZone && blocker !== null);
  }
}
