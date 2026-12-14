// In-game HUD (GDD §15.2–15.3): ship, crew, cargo/risk panels, station bar, extract/abandon, controls strip.
import {
  AMMO_RACK, CANNON, CARGO_KINDS, EXTRACTION, MAX_SAIL_LEVEL, FISHING, HUNGER, NPC_STATIONS, SHIP_CLASSES, STATIONS,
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
import { RepairPanel, isCritical } from './repair';
import type { RepairKind } from '@ahoy/shared';
import { autoFireState, canToggleAutoFire, toggleAutoFire } from './autofire';
import { createFullscreenButton } from '../platform/fullscreen';
import { contextActions, onContextActionsChange, visibleContextActions } from './context-actions';
import { createCenterLayer } from './center-layer';
import { keyKbd, keyKbds } from './key-hint';
import { keyHint } from '../state/controls';

type You = NonNullable<Snapshot['you']>;
type ClassStats = (typeof SHIP_CLASSES)[ShipClassId];

export interface HudExtras {
  minimap: HTMLElement;
  trade: HTMLElement;
  chat: HTMLElement;
  boarding: HTMLElement;
  popovers: HTMLElement[];
  tools: { skills: () => void; npc: () => void; settings: () => void };
  /** Quest journal: its toolbar-row button and the one-line quest tracker shown beside it (ui/quest-ui.ts). The row sits
   *  in the right column under the toolbar so the layout keeps it clear of the other HUD controls on every screen. */
  quests?: { tracker: HTMLElement; toggleJournal: () => void };
}

type PanelId = 'ship' | 'repairs' | 'crew' | 'cargo' | 'map';
const PANEL_IDS: readonly PanelId[] = ['ship', 'repairs', 'crew', 'cargo', 'map'];
/** Compact HUD (phones, tablets, small windows): panels start closed and open one at a time from the dock buttons,
 *  as a sheet that never covers a ship control (responsive-hud.css). Touch controls on also means compact. */
const COMPACT_MQ = '(max-width: 1100px), (max-height: 700px), (pointer: coarse)';

/** A HUD panel. Its head collapses / expands it on wide screens; its ✕ (compact mode) closes it. */
function panel(id: PanelId, cls: string, title: string, icon: string, ...body: Node[]): { el: HTMLElement; titleEl: HTMLElement } {
  const titleEl = h('span', 'panel-title-text', null, title);
  const head = h('div', 'panel-head', null, h('span', 'panel-title', null, html(icon), titleEl), h('span', 'panel-caret'));
  const content = h('div', 'panel-body', null, ...body);
  const el = h('section', `panel ui-panel hud-panel interactive ${cls}`, { 'data-panel': id }, head, content);
  return { el, titleEl };
}

function frag(...nodes: (Node | string | null)[]): DocumentFragment {
  const f = document.createDocumentFragment();
  for (const n of nodes) if (n !== null) f.append(n);
  return f;
}

/** Icon + short caption square button (dock / toolbar): theme `.ui-icon-btn` with a caption (`.hud-dock-btn`). */
function dockButton(icon: string | Node, label: string, cls: string, fn: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  return button(frag(h('span', 'ui-ico', null, typeof icon === 'string' ? html(icon) : icon), h('span', 'ui-lbl', null, label)),
    `ui-icon-btn hud-dock-btn ${cls}`, fn, { title: label, 'aria-label': label, ...attrs });
}

function row(label: string, value: HTMLElement, cls = ''): HTMLElement {
  return h('div', `kv ${cls}`, null, h('span', 'kv-label', null, label), value);
}

const svgIcon = (body: string) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const FULLSCREEN_SVG = svgIcon('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>');
const MAP_SVG = svgIcon('<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>');
const JOURNAL_SVG = svgIcon('<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/><path d="M9 8h6"/>');
const REPAIR_SVG = svgIcon('<path d="M14 4l6 6-3 3-6-6z"/><path d="M11 7l-8 8 3 3 8-8"/>');

export class Hud {
  readonly el: HTMLDivElement;
  private journalBtn: HTMLButtonElement | null = null;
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

  // Compact status chip (top-left): ship name + hull / water; tap = Ship panel.
  private statusChip: HTMLButtonElement;
  private statusName = h('span', 'hud-status-name');
  private statusHull = new Bar('bar-hull hud-status-bar');
  private statusWater = new Bar('bar-water hud-status-bar');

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
  /** The CREW toolbar button (opens the crew panel; NPC assignments are its "NPC crew" button / N). */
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
  private actionCol: HTMLElement;
  private abandonBtn: HTMLButtonElement;
  /** v4 Phase C: the on-board proximity prompt (only in on-board view). */
  private prompt = new PromptWidget();
  /** Spec §2: hull repairs with stored materials / kits (ui/repair.ts). */
  private repairs: RepairPanel;
  private repairsDockBtn: HTMLButtonElement;
  private cargoPanel: HTMLElement;
  private cargoFlash: number | null = null;
  /** Keyboard controls: one set per camera view (external sailing / on-board walking), in the "?" card. */
  private controlsExternal: HTMLElement;
  private controlsOnboard: HTMLElement;
  private keysCard: HTMLElement;
  private keysBtn: HTMLButtonElement;
  private onboard: OnboardApi | null = null;

  // Panel manager (compact: one sheet at a time, closed by default; roomy: docked columns whose heads collapse).
  private panelEls = {} as Record<PanelId, HTMLElement>;
  private panelToggles: HTMLButtonElement[] = [];
  private compactMq: MediaQueryList | null = window.matchMedia?.(COMPACT_MQ) ?? null;
  private modeKey = '';
  private compact = false;
  private touchMode = false;
  private voyage = '';

  // Hooks for other features: contextual actions (ui/context-actions.ts) and the centred overlay (ui/center-layer.ts).
  private ctxWrap = h('div', 'hud-context-actions ui-row interactive', { id: 'hud-context-actions' });
  private ctxKey = '';

  private you: You | null = null;
  private me: ShipPublic | null = null;
  private isCaptain = false;
  private lastClass: ShipClassId | null = null;

  constructor(private store: Store, private net: Connection, private modal: Modal, extras: HudExtras) {
    this.waiting = h('div', 'hud-waiting panel', null, h('div', 'conn-compass small', null, h('div', 'conn-needle')), 'Setting sail…');

    // ── Ship panel
    // data-ctl="sail": the sail readout (keyboard W / S; no on-screen sail buttons on desktop) for the layout check.
    const sailWrap = h('span', 'sail-pips', { title: 'Sail level (W / S) — all five pips lit = Speed 5', 'data-ctl': 'sail' });
    for (let i = 0; i < MAX_SAIL_LEVEL; i++) { const p = h('span', 'pip'); this.sailPips.push(p); sailWrap.append(p); }
    this.ammoRow = row('Ammo', this.ammoEl, 'ammo-row');
    const ship = panel('ship', 'ship-panel', 'Ship', ICONS.hull,
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.hull), 'Hull'), this.hullBar.el),
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.water), 'Water'), this.waterBar.el),
      h('div', 'kv-grid', null,
        row('Holes', this.holesEl, 'holes-row'),
        row('Speed', this.speedEl),
        row('Sail', sailWrap),
        row('Sails', this.sailsEl, 'sails-row'),
        this.ammoRow),
      h('div', 'reload-row', { title: `Cannon reload — ${keyHint('ship.port')} port · ${keyHint('ship.bow')} bow · ${keyHint('ship.starboard')} starboard` },
        this.reloadBars.port.el, this.reloadBars.bow.el, this.reloadBars.starboard.el),
      this.sabList);
    this.shipTitle = ship.titleEl;

    const batteryControls = h('div', 'battery-controls interactive', { role: 'toolbar', 'aria-label': 'Fire cannons' });
    for (const [side, label, key] of [['port', 'Port', keyHint('ship.port')], ['bow', 'Bow', keyHint('ship.bow')], ['starboard', 'Starboard', keyHint('ship.starboard')]] as const) {
      const btn = button(label + ' · ' + key, 'ui-btn is-sm btn-fire', () => {
        if (this.you && !this.you.swimmer) this.net.send({ t: 'fire', side });
      }, { 'data-ctl': 'fire', 'data-side': side });
      this.fireBtns[side] = btn;
      batteryControls.append(btn);
    }
    ship.el.querySelector('.panel-body')!.append(batteryControls);

    this.repairs = new RepairPanel(net);
    // ── Auto-fire toggle (spec §4): NPC gunners shoot on their own while ON; manual fire always works.
    this.autoFireBtn = button(frag(h('span', 'ui-lbl hud-autofire-inner', null, 'Auto-fire ', this.autoFireVal), keyKbd('ship.autofire', 'ui-kbd hud-autofire-key')),
      'ui-btn is-sm is-wide hud-autofire on interactive', () => this.toggleAutoFire(), { 'aria-pressed': 'true' });
    batteryControls.append(this.autoFireBtn);
    // Abandon lives at the foot of the Ship panel (rarely used; keeps the bottom of the screen clear).
    this.abandonBtn = button(h('span', 'ui-lbl', null, 'Abandon voyage'), 'ui-btn is-danger is-sm btn-abandon', () => this.confirmAbandon());
    ship.el.querySelector('.panel-body')!.append(this.abandonBtn);

    // ── Crew panel
    this.npcBtn = button(frag(h('span', 'ui-ico', null, html(ICONS.npc)), h('span', 'ui-lbl', null, 'NPC crew', this.npcBtnCount), keyKbd('ship.crew', 'ui-kbd')),
      'ui-btn is-sm btn-npc', () => extras.tools.npc(), { title: `NPC crew assignments (${keyHint('ship.crew')})` });
    const crew = panel('crew', 'crew-panel', 'Crew', ICONS.crew,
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
    const cargo = panel('cargo', 'cargo-panel', 'Cargo', ICONS.cargo,
      h('div', 'bar-row', null, h('span', 'bar-caption', null, html(ICONS.cargo), 'Hold'), this.cargoBar.el),
      cargoRows,
      row('Purse (unbanked)', this.purseEl),
      h('div', 'risk', null,
        h('div', 'risk-col risk-bank', null, h('span', 'risk-label', null, 'Bank now'), this.bankEl, this.bankShareEl),
        h('div', 'risk-col risk-sink', null, h('span', 'risk-label', null, 'If sunk, keep'), this.sinkEl, this.sinkShareEl, this.chestEl)));

    // ── Map: the minimap becomes a panel too (a corner map on keyboard screens, a sheet behind MAP on touch).
    const map = extras.minimap;
    map.classList.add('ui-panel', 'hud-panel', 'map-panel', 'interactive');
    map.dataset.panel = 'map';
    map.prepend(h('div', 'panel-head', null, h('span', 'panel-title', null, html(MAP_SVG), h('span', 'panel-title-text', null, 'Map'))));

    // ── Stations
    const stationBar = h('div', 'station-bar interactive', { role: 'toolbar', 'aria-label': 'Crew stations' });
    for (const st of STATIONS) {
      const info = STATION_INFO[st];
      const count = h('span', 'station-count');
      const btn = button(
        h('span', 'station-inner', null,
          html(ICONS[st]),
          h('span', 'station-label', null, info.label),
          h('kbd', 'ui-kbd station-key', null, info.key),
          count),
        `ui-btn station station-${st}`,
        () => this.setStation(st),
        { title: `${info.label} (${info.key}) — ${info.hint}`, 'aria-label': info.label, 'data-ctl': 'station', 'data-station': st });
      this.stationBtns[st] = { btn, count };
      stationBar.append(btn);
    }

    // ── The one primary action (bottom-right on keyboard screens; above the station bar on touch), in extraction zones.
    this.extractBtn = button(frag(h('span', 'ui-ico', null, html(ICONS.anchor)), h('span', 'ui-lbl', null, 'Extract'), keyKbd('ship.extract', 'ui-kbd')),
      'ui-btn is-primary is-lg btn-extract', () => this.tryExtract());
    this.actionCol = h('div', 'action-col interactive', null, this.extractBtn, this.extractHint);

    // ── Keyboard controls: a "?" card instead of the always-on strip.
    this.controlsExternal = h('div', 'controls-strip', null,
      ...([
        [keyKbds(['move.forward', 'move.back']), 'Sail'], [keyKbds(['move.left', 'move.right']), 'Steer'], [keyKbds(['ship.port', 'ship.starboard']), 'Broadsides'],
        [keyKbds(['ship.bow']), 'Bow gun'], [keyKbds(['ui.camera']), 'Camera'], [['1–5'], 'Stations'], [keyKbds(['ship.extract']), 'Extract'], [keyKbds(['ship.trade']), 'Trade'],
        [keyKbds(['ship.repair']), 'Repair'], [keyKbds(['ship.primary']), 'Jump / climb'], [keyKbds(['ship.crew']), 'NPC crew'], [keyKbds(['ship.autofire']), 'Auto-fire'],
        [keyKbds(['ui.skills']), 'Skills'], [['Enter'], 'Chat'],
      ] as const).map(([k, d]) => h('span', 'ctl', null, ...k.map((n) => (typeof n === 'string' ? h('kbd', null, null, n) : n)), d)));

    this.controlsOnboard = h('div', 'controls-strip', null,
      ...([
        [keyKbds(['move.forward', 'move.left', 'move.back', 'move.right'], ''), 'Walk / steer at helm'], [keyKbds(['onfoot.sprint']), 'Run'], [keyKbds(['ship.primary']), 'Interact'],
        [keyKbds(['ship.view']), 'External view'], [keyKbds(['ship.repair']), 'Repair'], [['1–5'], 'Stations'], [keyKbds(['ship.autofire']), 'Auto-fire'], [['Enter'], 'Chat'],
      ] as const).map(([k, d]) => h('span', 'ctl', null, ...k.map((n) => (typeof n === 'string' ? h('kbd', null, null, n) : n)), d)));
    this.controlsOnboard.hidden = true;
    this.keysCard = h('section', 'hud-keys ui-panel interactive', { role: 'dialog', 'aria-label': 'Keyboard controls' },
      h('div', 'ui-panel-head', null, h('span', 'ui-panel-title', null, 'Controls'),
        button(html(ICONS.close), 'ui-icon-btn is-sm panel-close', () => this.toggleKeys(false), { 'aria-label': 'Close controls', title: 'Close' })),
      h('div', 'ui-panel-body', null, this.controlsExternal, this.controlsOnboard));
    this.keysCard.hidden = true;

    this.sinkBanner = h('div', 'sink-banner', null, 'Your ship is sinking!');
    this.sinkBanner.hidden = true;

    // ── Top-left dock (compact): status chip (Ship) + CARGO + REPAIRS (+ CHAT on touch).
    this.statusChip = button(
      h('span', 'hud-status-inner', null,
        h('span', 'hud-status-top', null, h('span', 'ui-ico', null, html(ICONS.hull)), this.statusName),
        this.statusHull.el, this.statusWater.el),
      'ui-btn hud-status interactive', () => this.togglePanel('ship'),
      { 'data-panel-toggle': 'ship', 'aria-label': 'Ship', title: 'Ship', 'aria-expanded': 'false' });
    const cargoBtn = dockButton(ICONS.cargo, 'Cargo', 'dock-cargo', () => this.togglePanel('cargo'), { 'data-panel-toggle': 'cargo', 'aria-expanded': 'false' });
    this.repairsDockBtn = dockButton(REPAIR_SVG, 'Repairs', 'dock-repairs', () => this.togglePanel('repairs'), { 'data-panel-toggle': 'repairs', 'aria-expanded': 'false' });
    const dock = h('div', 'hud-dock ui-row interactive', { role: 'toolbar', 'aria-label': 'Ship panels' }, this.statusChip, cargoBtn, this.repairsDockBtn);
    // Touch play: the chat's own "Chat" button joins the dock (hidden without touch controls; see chat.ts).
    const chatToggle = extras.chat.querySelector('.chat-toggle');
    if (chatToggle) dock.append(chatToggle);

    // ── Top-right toolbar: MAP, CREW, SKILLS, SETTINGS, "?" (keyboard), FULLSCREEN (phones in landscape).
    const mapBtn = dockButton(MAP_SVG, 'Map', 'tool-map', () => this.togglePanel('map'), { 'data-panel-toggle': 'map', 'aria-expanded': 'false' });
    this.toolNpc = dockButton(ICONS.crew, 'Crew', 'tool-npc', () => this.togglePanel('crew'), { 'data-panel-toggle': 'crew', 'aria-expanded': 'false' });
    this.keysBtn = dockButton(h('span', 'hud-keys-glyph', null, '?'), 'Keys', 'hud-keys-btn kbd-hint', () => this.toggleKeys(), { 'aria-expanded': 'false' });
    const tools = h('div', 'hud-tools ui-row interactive', { role: 'toolbar', 'aria-label': 'Panels' },
      mapBtn,
      this.toolNpc,
      dockButton(ICONS.skills, 'Skills', 'tool-skills', () => extras.tools.skills()),
      dockButton(ICONS.gear, 'Settings', 'tool-settings', () => extras.tools.settings()),
      this.keysBtn);
    // Phones in landscape: fullscreen at the end of the toolbar (platform lane; null when unsupported or installed).
    const fs = createFullscreenButton('Fullscreen');
    if (fs) {
      fs.className = 'ui-icon-btn hud-dock-btn tool-fullscreen';
      fs.title = 'Fullscreen';
      fs.replaceChildren(h('span', 'ui-ico', null, html(FULLSCREEN_SVG)), h('span', 'ui-lbl', null, 'Full'));
      tools.append(fs);
    }
    this.panelToggles = [this.statusChip, cargoBtn, this.repairsDockBtn, mapBtn, this.toolNpc];

    this.body = h('div', 'hud-body', null,
      dock,
      h('div', 'hud-left', null, ship.el, this.repairs.el, crew.el),
      h('div', 'hud-right', null, tools, ...this.questRow(extras), map, cargo.el),
      this.keysCard,
      extras.trade,
      ...extras.popovers,
      h('div', 'hud-bottom', null,
        this.ctxWrap,
        extras.boarding,
        h('div', 'hud-bottom-main', null, h('div', 'station-wrap', null, this.prompt.el, stationBar, this.stationHint), this.actionCol)),
      extras.chat,
      createCenterLayer(),
      this.boarderWarning,
      this.sinkBanner);

    this.cargoPanel = cargo.el;
    this.el = h('div', 'hud', null, this.waiting, this.body);
    this.el.hidden = true;

    // ── Panel manager wiring
    this.panelEls = { ship: ship.el, repairs: this.repairs.el, crew: crew.el, cargo: cargo.el, map };
    this.repairs.el.dataset.panel = 'repairs';
    this.repairs.el.classList.add('ui-panel');
    for (const id of PANEL_IDS) {
      const head = this.panelEls[id].querySelector<HTMLElement>('.panel-head')!;
      head.append(button(html(ICONS.close), 'ui-icon-btn is-sm panel-close', () => this.setPanel(id, false),
        { 'aria-label': `Close ${id}`, title: 'Close', 'data-panel-close': id }));
      head.addEventListener('click', (e) => {
        if ((e.target as Element).closest('.panel-close')) return;
        if (!this.compact) this.togglePanel(id); // wide screens: the head collapses / expands; compact: the ✕ closes
      });
    }
    this.compactMq?.addEventListener?.('change', () => this.syncMode());
    onContextActionsChange(() => { this.ctxKey = ''; this.renderContextActions(); });
    setHidden(this.ctxWrap, true);
    this.syncMode(true);
  }

  // ───────── Panels ─────────

  /** Re-evaluate compact vs roomy (media query, touch controls, device class); resets the panels when it changes. */
  private syncMode(force = false): void {
    const d = document.documentElement.dataset;
    const touch = d.touchControls === 'on';
    const compact = touch || !!this.compactMq?.matches || d.device === 'phone' || d.device === 'tablet';
    const key = `${compact}|${touch}`;
    if (key === this.modeKey && !force) return;
    this.modeKey = key;
    this.compact = compact;
    this.touchMode = touch;
    toggleClass(this.body, 'hud-compact', compact);
    toggleClass(this.body, 'hud-roomy', !compact);
    this.resetPanels();
    this.ctxKey = '';
  }

  /** Defaults: compact = everything closed (the small corner map stays on keyboard screens); roomy = docked open. */
  private resetPanels(): void {
    for (const id of PANEL_IDS) {
      const open = this.compact ? id === 'map' && !this.touchMode : id !== 'crew' || window.innerHeight >= 900;
      this.applyPanel(id, open);
    }
    this.syncToggles();
    this.toggleKeys(false);
  }

  private applyPanel(id: PanelId, open: boolean): void {
    const el = this.panelEls[id];
    toggleClass(el, 'is-open', open);
    toggleClass(el, 'collapsed', !open);
  }

  /** Only one sheet at a time in compact mode (the keyboard-screen corner map is not a sheet). */
  private isSheet(id: PanelId): boolean { return this.compact && !(id === 'map' && !this.touchMode); }

  isPanelOpen(id: PanelId): boolean { return this.panelEls[id].classList.contains('is-open'); }

  setPanel(id: PanelId, open: boolean): void {
    if (open && this.isSheet(id)) {
      for (const o of PANEL_IDS) if (o !== id && this.isSheet(o) && this.isPanelOpen(o)) this.applyPanel(o, false);
    }
    this.applyPanel(id, open);
    this.syncToggles();
  }

  togglePanel(id: PanelId): void { this.setPanel(id, !this.isPanelOpen(id)); }

  private syncToggles(): void {
    for (const b of this.panelToggles) {
      const open = this.isPanelOpen(b.dataset.panelToggle as PanelId);
      toggleClass(b, 'is-active', open);
      b.setAttribute('aria-expanded', String(open));
    }
  }

  private toggleKeys(want?: boolean): void {
    const open = want ?? this.keysCard.hidden !== false;
    setHidden(this.keysCard, !open);
    toggleClass(this.keysBtn, 'is-active', open);
    this.keysBtn.setAttribute('aria-expanded', String(open));
  }

  /** Contextual actions (ui/context-actions.ts) as `.ui-btn`s; with touch controls on, world/touch.ts draws them. */
  private renderContextActions(): void {
    const list = this.touchMode ? [] : visibleContextActions();
    const key = list.map((a) => `${a.id}:${a.label}:${a.icon ?? ''}:${a.cls ?? ''}`).join('|');
    if (key === this.ctxKey) return;
    this.ctxKey = key;
    this.ctxWrap.replaceChildren(...list.map((a) => {
      const icon = a.icon ? h('span', 'ui-ico', null, a.icon.trim().startsWith('<') ? html(a.icon) : a.icon) : null;
      const press = () => contextActions().find((x) => x.id === a.id)?.onPress();
      // Fires on press, not on release: timing actions (the SABOTAGE meter) must not lag by the length of a click.
      // A keyboard "click" (detail 0: Enter / Space on the focused button) still works.
      const btn = button(frag(icon, h('span', 'ui-lbl', null, a.label)), `ui-btn hud-ctx-btn${a.cls ? ' ' + a.cls : ''}`,
        (e) => { if (e.detail === 0) press(); }, { 'data-ctx-action': a.id, title: a.label });
      btn.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); btn.classList.add('pressed'); press(); } });
      // Hold actions (attack, guard) must be released, or an auto-repeating attack would never stop.
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(ev, () => {
        if (btn.classList.contains('pressed')) { btn.classList.remove('pressed'); contextActions().find((x) => x.id === a.id)?.onRelease?.(); }
      });
      return btn;
    }));
    setHidden(this.ctxWrap, list.length === 0);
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
    this.setPanel('cargo', true);
    el.classList.remove('flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('flash');
    if (this.cargoFlash !== null) window.clearTimeout(this.cargoFlash);
    this.cargoFlash = window.setTimeout(() => { el.classList.remove('flash'); this.cargoFlash = null; }, 1400);
    el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  /** Bind the on-board API explicitly (otherwise it is read from the world registry, getOnboardApi()). */
  setOnboard(api: OnboardApi | null): void { this.onboard = api; }

  /** The quest row under the toolbar: tracker line + JOURNAL button (J). Empty without quests. */
  private questRow(extras: HudExtras): HTMLElement[] {
    const q = extras.quests;
    if (!q) return [];
    this.journalBtn = dockButton(JOURNAL_SVG, 'Journal', 'tool-journal', () => q.toggleJournal(),
      { 'aria-expanded': 'false', 'aria-label': `Quest journal (${keyHint('ui.journal')})`, title: `Quest journal (${keyHint('ui.journal')})` });
    return [h('div', 'hud-quest-row ui-row interactive', null, q.tracker, this.journalBtn)];
  }

  /** Mirror the journal's open state on its toolbar button. */
  setJournalOpen(open: boolean): void {
    this.journalBtn?.setAttribute('aria-expanded', String(open));
    this.journalBtn?.classList.toggle('is-active', open);
  }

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
    toggleClass(btn, 'is-active', on);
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
    // Layout mode follows the screen / touch setting; a new voyage starts with the default (compact: all closed) panels.
    this.syncMode();
    if (you.shipId !== this.voyage) { this.voyage = you.shipId; this.resetPanels(); }
    this.renderContextActions();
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
      setText(btn, (side === 'starboard' ? 'Stbd' : side === 'port' ? 'Port' : 'Bow') + ' · ' + (remaining > 0 ? Math.ceil(remaining) + 's' : ship.ammo <= 0 ? 'Empty' : 'Fire'));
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
    // Closed panels must not hide danger: mirror it on the status chip and the REPAIRS dock button.
    const critical = isCritical(me);
    toggleClass(this.statusChip, 'is-critical', critical);
    toggleClass(this.statusChip, 'has-holes', ship.holes.length > 0);
    toggleClass(this.statusChip, 'has-sabotage', (me?.sabotage?.length ?? 0) > 0);
    toggleClass(this.statusChip, 'is-sinking', !!me?.sinking);
    toggleClass(this.repairsDockBtn, 'is-alert', critical || (me?.sabotage?.length ?? 0) > 0);
    toggleClass(this.repairsDockBtn, 'is-busy', !!ship.repairing);
    this.renderAutoFire();
    this.updateCrew(ship, me, npcTotal, npcAt);
    this.updateCargoAndStations(you, me, ship, npcAt);
  }

  private updateShipPublic(me: ShipPublic, ship: You['ship'], cls: ClassStats | undefined): void {
    const s = this.store;
    // Ship
    setText(this.shipTitle, me.name || cls?.displayName || 'Ship');
    setText(this.statusName, me.name || cls?.displayName || 'Ship');
    const hullFrac = me.maxHullHealth > 0 ? me.hullHealth / me.maxHullHealth : 0;
    this.hullBar.set(hullFrac, `${Math.ceil(me.hullHealth)} / ${Math.ceil(me.maxHullHealth)}`);
    this.hullBar.state('low', hullFrac < 0.35);
    this.statusHull.set(hullFrac);
    this.statusHull.state('low', hullFrac < 0.35);
    this.statusWater.set(me.waterLevel);
    this.statusWater.state('danger', me.waterLevel > 0.6);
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
    const pay = extractionPayout(ship.purse, ship.cargo, this.lastClass ?? undefined);
    const split = sinkSplit(ship.purse, ship.cargo);
    const n = Math.max(1, ship.crew.length);
    setText(this.bankEl, `${fmtInt(pay.gold)} gold${pay.materials ? ` + ${pay.materials} mat` : ''}`);
    // Spec §2: bigger ships bank more; say so ("Storm Brig ×1.3: +60").
    const bonus = pay.rewardMult > 1 && this.lastClass ? ` · ${SHIP_CLASSES[this.lastClass].displayName} ×${pay.rewardMult}: +${fmtInt(pay.bonusGold)}` : '';
    setText(this.bankShareEl, (n > 1 ? `your share ≈ ${fmtInt(pay.gold / n)}` : '100% banked') + bonus);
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
      toggleClass(btn, 'is-active', mine && !off && !enRoute);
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
    if (you.station === 'fishing' && me && Math.abs(me.speed) >= FISHING.maxSpeed) hint = `Too fast to fish — lower the sail (${touch ? '−' : keyHint('move.back')})`;
    const deckHint = you.swimmer ? null : deckStatusHint(status ?? (holding ? null : { kind: 'off_station' }), you.station, view);
    let line = deckHint ?? `${STATION_INFO[you.station]?.label ?? you.station}: ${hint}`;
    // The V-view hint, only while the on-board view can be entered (or you are in it).
    // (Touch play has the VIEW button instead.)
    if (api && !touch && (onboard || api.available !== false) && !you.swimmer) line += onboard ? ` · ${keyHint('ship.view')}: ship view` : ` · ${keyHint('ship.view')}: walk the deck`;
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
    // The primary action only shows where it can apply (in an extraction zone, aboard).
    setHidden(this.actionCol, !you.inExtractZone || !!you.swimmer);
  }
}
