// In-game HUD (GDD §15.2–15.3): ship, crew, cargo/risk panels, station bar, extract/abandon, controls strip.
import {
  CANNON, CARGO_KINDS, EXTRACTION, FISHING, HUNGER, NPC_STATIONS, SHIP_CLASSES, STATIONS,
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
        this.ammoRow),
      h('div', 'reload-row', { title: 'Cannon reload — Q port · Space bow · E starboard' },
        this.reloadBars.port.el, this.reloadBars.bow.el, this.reloadBars.starboard.el),
      this.sabList);
    this.shipTitle = ship.titleEl;

    const batteryControls = h('div', 'battery-controls interactive', { role: 'toolbar', 'aria-label': 'Fire cannons' });
    for (const [side, label, key] of [['port', 'Port', 'Q'], ['bow', 'Bow', 'Space'], ['starboard', 'Starboard', 'E']] as const) {
      const btn = button(label + ' · ' + key, 'btn btn-small', () => {
        if (this.you && !this.you.swimmer) this.net.send({ t: 'fire', side });
      });
      this.fireBtns[side] = btn;
      batteryControls.append(btn);
    }
    ship.el.querySelector('.panel-body')!.append(batteryControls);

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

    const controls = h('div', 'controls-strip', null,
      ...([['W/S', 'Sail'], ['A/D', 'Steer'], ['Q/E', 'Broadsides'], ['Space', 'Bow gun'], ['C', 'Camera'], ['1–5', 'Stations'], ['X', 'Extract'], ['T', 'Trade'], ['F', 'Jump / climb'], ['N', 'NPC crew'], ['K', 'Skills'], ['Enter', 'Chat']] as const)
        .map(([k, d]) => h('span', 'ctl', null, h('kbd', null, null, k), d)));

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

    this.body = h('div', 'hud-body', null,
      h('div', 'hud-left', null, ship.el, crew.el),
      h('div', 'hud-right', null, tools, extras.minimap, cargo.el),
      extras.trade,
      ...extras.popovers,
      h('div', 'hud-bottom', null,
        extras.boarding,
        h('div', 'hud-bottom-main', null, h('div', 'station-wrap', null, stationBar, this.stationHint), actions),
        controls),
      extras.chat,
      this.boarderWarning,
      this.sinkBanner);

    this.el = h('div', 'hud', null, this.waiting, this.body);
    this.el.hidden = true;

    // Phone width: start the secondary panels collapsed (tap the header to expand).
    if (window.matchMedia?.('(max-width: 760px)').matches) {
      crew.el.classList.add('collapsed');
      cargo.el.classList.add('collapsed');
    }
  }

  // ───────── Actions ─────────

  setStation(st: Station): void {
    if (!this.you || this.you.swimmer) return;
    if (this.you.station === st) return;
    this.net.send({ t: 'set_station', station: st });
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
    this.updateCrew(ship, me, npcTotal, npcAt);
    this.updateCargoAndStations(you, me, ship, cls, npcAt);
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
    const sev = ship.holes.reduce((a, hl) => a + hl.severity, 0);
    setText(this.holesEl, ship.holes.length === 0 ? 'None' : `${ship.holes.length} · ${sev > 1 ? 'gushing' : sev > 0.4 ? 'leaking' : 'seeping'}`);
    toggleClass(this.holesEl, 'bad', ship.holes.length > 0);
    setText(this.speedEl, `${(Math.abs(me.speed) * MS_TO_KNOTS).toFixed(1)} kn`);
    this.sailPips.forEach((p, i) => toggleClass(p, 'on', i < me.sail));
    setText(this.ammoEl, ship.ammo <= 0 ? 'EMPTY' : `${ship.ammo} / ${ship.maxAmmo}`);
    const lowAmmo = ship.ammo > 0 && (ship.ammo < (cls?.gunsPerSide ?? 1) * 2 || ship.ammo < ship.maxAmmo * 0.2);
    toggleClass(this.ammoRow, 'warn', lowAmmo);
    toggleClass(this.ammoRow, 'empty', ship.ammo <= 0);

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

  private updateCargoAndStations(you: You, me: ShipPublic | null, ship: You['ship'], cls: ClassStats | undefined, npcAt: Record<NpcStation, number>): void {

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

    // Stations
    const counts: Record<Station, number> = { helm: 0, cannons: 0, repair: 0, bail: 0, fishing: 0 };
    for (const c of ship.crew) counts[c.station] = (counts[c.station] ?? 0) + 1;
    for (const st of STATIONS) {
      const { btn, count } = this.stationBtns[st];
      toggleClass(btn, 'active', you.station === st);
      const npc = st === 'helm' ? 0 : npcAt[st];
      const cap = st === 'fishing' ? `${counts.fishing + npc}/${cls?.fishersAllowed ?? 1}`
        : npc > 0 ? (counts[st] > 0 ? `${counts[st]}+${npc}` : `+${npc}`) : counts[st] > 0 ? String(counts[st]) : '';
      setText(count, cap);
      toggleClass(count, 'with-npc', npc > 0);
      if (st === 'fishing') {
        const full = counts.fishing + npc >= (cls?.fishersAllowed ?? 1) && you.station !== 'fishing';
        toggleClass(btn, 'full', full);
      }
      if (st === 'repair') toggleClass(btn, 'urgent', (ship.holes.length > 0 || (me?.sabotage?.length ?? 0) > 0) && counts.repair + npc === 0);
      if (st === 'bail') toggleClass(btn, 'urgent', (me?.waterLevel ?? 0) > 0.15 && counts.bail + npc === 0);
    }
    let hint = STATION_INFO[you.station]?.hint ?? '';
    if (you.station === 'fishing' && me && Math.abs(me.speed) >= FISHING.maxSpeed) hint = 'Too fast to fish — lower the sail (S)';
    setText(this.stationHint, `${STATION_INFO[you.station]?.label ?? you.station}: ${hint}`);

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
