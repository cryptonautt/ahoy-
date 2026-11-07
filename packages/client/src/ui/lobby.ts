import { SHIP_DESIGNS, SHIP_DESIGN_IDS } from '@ahoy/shared';
// Lobby screen (GDD §15.1): profile, faction pick, shipyard, ammo packs, crew joining, war, last voyage.
import {
  FACTIONS, FACTION_IDS, LOBBY, MAX_PLAYER_NAME, NPC_CREW, SAIL_SPEED_FACTOR, SHIP_CLASSES, SHIP_CLASS_ORDER, WAR,
  canCraft, type FactionId, type PlayerProfile, type ShipClassId, type VoyageResult, type WarInfo,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { LobbyInfo, Store } from '../state/store';
import { button, fmtCountdown, fmtDuration, fmtInt, h, html, MS_TO_KNOTS, setDisabled, setText, toggleClass } from './dom';
import { FACTION_STRENGTHS, ICONS } from './content';
import type { Modal } from './modal';
import type { ConnectionOverlay } from './connection';
import { AccountPanel } from './account';
import { ProgressView } from './progression';
import { warHistory } from './war';
import { portrait } from './portrait';
import { WARDROBE_BUTTON_ICON, type Wardrobe } from './wardrobe';
import { createFullscreenButton } from '../platform/fullscreen';

export interface LobbyOpts {
  openSettings: () => void;
  /** Captain's wardrobe (X3): mounted inside the lobby; opened from the profile card. */
  wardrobe: Wardrobe;
}

/**
 * Compact lobby (< 1280 px: phones, tablets, small windows — see responsive-lobby.css): the panels are grouped into
 * tabs, with a sticky action bar for the key action. On wide screens every pane shows at once and the tab bar and action
 * bar are hidden. A section belongs to a tab through its `data-pane` attribute; `.lobby[data-tab]` picks the visible one.
 */
export type LobbyTab = 'sail' | 'ships' | 'captain' | 'war' | 'guide';
const TABS: readonly [LobbyTab, string][] = [['sail', 'Set sail'], ['ships', 'Ships'], ['captain', 'Captain'], ['war', 'War'], ['guide', 'Guide']];
/** Must match the compact breakpoint in responsive-lobby.css. */
const COMPACT_MQ = '(max-width: 1279.98px)';

const FULLSCREEN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>';

function pane<T extends HTMLElement>(el: T, tab: LobbyTab): T {
  el.dataset.pane = tab;
  return el;
}

/** A block of DOM that is rebuilt only when its key changes. */
class Section {
  readonly el: HTMLElement;
  private key: string | null = null;
  constructor(cls: string, tag: 'section' | 'div' = 'section') {
    this.el = h(tag, cls);
  }
  render(key: string, build: () => (Node | string)[]): void {
    if (key === this.key) return;
    this.key = key;
    this.el.replaceChildren(...build());
  }
  invalidate(): void { this.key = null; }
}

function stat(label: string, value: string | number, cls = ''): HTMLElement {
  return h('div', `stat ${cls}`, null, h('span', 'stat-value', null, String(value)), h('span', 'stat-label', null, label));
}

function factionSwatch(f: FactionId): HTMLElement {
  const s = h('span', 'swatch');
  s.style.setProperty('--fc', FACTIONS[f].color);
  return s;
}

export class Lobby {
  readonly el: HTMLDivElement;
  private nameInput: HTMLInputElement;
  private renameBtn: HTMLButtonElement;
  private lastProfileName = '';

  private factionSec = new Section('card faction-section');
  private profileSec = new Section('card profile-section');
  private voyageSec = new Section('card voyage-section');
  private shipyardSec = new Section('card shipyard-section');
  private designSec = new Section('card ship-design-section');
  private ammoSec = new Section('card ammo-section');
  private joinSec = new Section('card join-section');
  private warSec = new Section('card war-section');

  private ammoQty = 1;
  private countdownEl: HTMLElement | null = null;
  private warEndsAt = 0;
  private historyOpen = false;
  /** NPC sailors to hire per owned ship class (launch flow). */
  private npcHire = new Map<ShipClassId, number>();

  private account: AccountPanel;
  private progress = new ProgressView('card');
  private harborBtn: HTMLButtonElement;
  private harborLabel = h('span', 'tool-label', null, 'View harbor');
  private harborView = false;
  private wardrobe: Wardrobe;

  private tab: LobbyTab = 'sail';
  private tabBtns = new Map<LobbyTab, HTMLButtonElement>();
  private scrollEl: HTMLElement;
  private actionBar = new Section('lobby-actionbar interactive', 'div');
  /** Platform "go fullscreen" button (phones only, via CSS); null where fullscreen is unsupported or already standalone. */
  private fsBtn = createFullscreenButton('Fullscreen');
  private nameField: HTMLElement;
  private nameCard: HTMLElement;
  private headerSide: HTMLElement;
  private tools: HTMLElement;

  constructor(private store: Store, private net: Connection, private modal: Modal, private overlay: ConnectionOverlay, opts: LobbyOpts) {
    this.nameInput = h('input', 'name-input', {
      type: 'text', maxlength: MAX_PLAYER_NAME, placeholder: 'Your pirate name', 'aria-label': 'Pirate name', spellcheck: 'false',
    });
    this.renameBtn = button('Rename', 'btn btn-small', () => this.rename());
    this.nameInput.addEventListener('input', () => this.syncRename());
    this.nameInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.rename(); }
      else if (e.key === 'Escape') { this.nameInput.value = this.lastProfileName; this.nameInput.blur(); this.syncRename(); }
    });

    this.harborBtn = button(h('span', 'tool-inner', null, html(ICONS.eye), this.harborLabel),
      'tool-btn lobby-harbor-btn', () => this.setHarborView(!this.harborView), { title: 'Hide the panels and look at the harbor', 'aria-pressed': 'false' });
    const gear = button(h('span', 'tool-inner', null, html(ICONS.gear), h('span', 'tool-label', null, 'Settings')),
      'tool-btn lobby-gear', () => opts.openSettings(), { title: 'Settings', 'aria-label': 'Settings' });

    this.nameField = h('div', 'name-field', null,
      h('label', 'name-label', null, 'Captain’s name'),
      h('div', 'name-row', null, this.nameInput, this.renameBtn));
    this.tools = h('div', 'lobby-tools', null, this.harborBtn, gear);
    this.headerSide = h('div', 'lobby-header-side', null, this.nameField, this.tools);
    const header = h(
      'header',
      'lobby-header',
      null,
      h('div', 'brand', null,
        h('h1', 'logo', null, 'AHOY'),
        h('p', 'tagline', null, 'Set sail. Take risks. Claim your treasure.')),
      this.headerSide,
    );
    this.account = new AccountPanel(store, net, modal, overlay);
    const progressCard = h('section', 'card progress-section', null, h('h3', 'card-title', null, 'Captain’s log'), this.progress.el);
    // Compact lobby: the name field moves out of the header into the Captain tab (see syncCompact).
    this.nameCard = h('section', 'card name-card');

    const tip = h('div', 'card tip', null,
      h('strong', null, null, 'Beginner tip: '),
      'Extract early until you’re comfortable. Cargo is only yours once it’s banked in a harbor or extraction zone.');

    pane(this.factionSec.el, 'sail'); pane(this.voyageSec.el, 'sail'); pane(this.joinSec.el, 'sail'); pane(this.ammoSec.el, 'sail'); pane(tip, 'sail');
    pane(this.shipyardSec.el, 'ships'); pane(this.designSec.el, 'ships');
    pane(this.nameCard, 'captain'); pane(this.profileSec.el, 'captain'); pane(progressCard, 'captain'); pane(this.account.el, 'captain');
    pane(this.warSec.el, 'war');

    const left = h('div', 'lobby-col lobby-col-left', null,
      this.factionSec.el, this.nameCard, this.profileSec.el, progressCard, this.voyageSec.el, this.warSec.el, this.account.el);
    const right = h('div', 'lobby-col lobby-col-right', null,
      tip, this.designSec.el, this.shipyardSec.el, h('div', 'lobby-row', null, this.ammoSec.el, this.joinSec.el), pane(this.howToPlay(), 'guide'));
    this.scrollEl = h('div', 'lobby-scroll', null, left, right);

    const tabbar = h('nav', 'lobby-tabbar interactive', { role: 'tablist', 'aria-label': 'Lobby sections' },
      ...TABS.map(([id, label]) => {
        const b = button(h('span', 'lobby-tab-label', null, label), 'lobby-tab', () => this.setTab(id, true),
          { role: 'tab', 'data-tab': id, 'aria-selected': 'false' });
        this.tabBtns.set(id, b);
        return b;
      }));

    // The window cell stays empty: on wide screens the middle column, on compact screens the showcase band (portrait:
    // top; landscape: left side) — a window onto the 3D captain behind the lobby.
    // The wardrobe replaces the panels while open so the live preview of your captain stays in view.
    this.wardrobe = opts.wardrobe;
    this.el = h('div', 'lobby interactive', null,
      h('div', 'lobby-inner', null, header, tabbar,
        h('div', 'lobby-grid', null, this.scrollEl, h('div', 'lobby-window', { 'aria-hidden': 'true' })),
        this.wardrobe.el, this.actionBar.el));
    this.el.hidden = true;
    this.setTab('sail');
    if (this.fsBtn) { this.fsBtn.replaceChildren(html(FULLSCREEN_ICON)); this.fsBtn.title = 'Fullscreen'; }

    const mq = typeof window.matchMedia === 'function' ? window.matchMedia(COMPACT_MQ) : null;
    const sync = () => this.syncCompact(!!mq?.matches);
    mq?.addEventListener?.('change', sync);
    sync();
  }

  /** Compact layout: the name field lives in the Captain tab; wide: in the header next to the tools. */
  private syncCompact(compact: boolean): void {
    const parent = compact ? this.nameCard : this.headerSide;
    if (this.nameField.parentElement === parent) return;
    if (compact) this.nameCard.append(this.nameField);
    else this.headerSide.insertBefore(this.nameField, this.tools);
  }

  /** Show one tab of the compact lobby (no visible effect on wide screens, where every pane shows). */
  setTab(tab: LobbyTab, userPicked = false): void {
    const changed = tab !== this.tab;
    this.tab = tab;
    this.el.dataset.tab = tab;
    for (const [id, b] of this.tabBtns) {
      toggleClass(b, 'active', id === tab);
      b.setAttribute('aria-selected', String(id === tab));
    }
    if (changed || userPicked) this.scrollEl.scrollTop = 0;
  }

  get activeTab(): LobbyTab { return this.tab; }

  /** Switch to a tab and bring one of its sections into view. */
  private reveal(tab: LobbyTab, el: HTMLElement): void {
    if (this.harborView) this.setHarborView(false);
    this.setTab(tab);
    requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  /** Hide the panels to show off the harbor (header stays). */
  setHarborView(on: boolean): void {
    this.harborView = on;
    toggleClass(this.el, 'harbor-view', on);
    setText(this.harborLabel, on ? 'Show panels' : 'View harbor');
    this.harborBtn.setAttribute('aria-pressed', String(on));
  }

  get isHarborView(): boolean { return this.harborView; }

  /** The wardrobe is open: hide the panels (not the header on wide screens) so the 3D captain shows. */
  setWardrobeOpen(on: boolean): void {
    if (on && this.harborView) this.setHarborView(false);
    toggleClass(this.el, 'wardrobe-open', on);
  }

  /** After a war ends: bring the faction picker into view. */
  focusFaction(): void {
    this.setHarborView(false);
    this.setTab('sail');
    this.update();
    this.factionSec.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.factionSec.el.classList.remove('flash');
    void this.factionSec.el.offsetWidth;
    this.factionSec.el.classList.add('flash');
  }

  private syncRename(): void {
    const v = this.nameInput.value.trim();
    setDisabled(this.renameBtn, v.length === 0 || v === this.lastProfileName);
  }

  private rename(): void {
    const v = this.nameInput.value.trim().slice(0, MAX_PLAYER_NAME);
    if (!v || v === this.lastProfileName) return;
    this.nameInput.blur();
    this.overlay.softUntil('rename', 4000);
    this.net.setName(v);
  }

  /** Called once per second for countdowns. */
  tick(): void {
    if (this.countdownEl && this.warEndsAt) setText(this.countdownEl, fmtCountdown(this.warEndsAt - Date.now()));
    this.account.update();
  }

  update(): void {
    const s = this.store;
    const p = s.profile;
    if (p && p.name !== this.lastProfileName) {
      this.lastProfileName = p.name;
      if (document.activeElement !== this.nameInput) this.nameInput.value = p.name;
      this.syncRename();
    }
    this.account.update();
    toggleClass(this.tabBtns.get('captain')!, 'has-dot', !!p && !p.account);
    toggleClass(this.tabBtns.get('sail')!, 'has-dot', !!p && !p.faction);
    if (!p) {
      this.profileSec.render('none', () => [h('p', 'muted', null, 'Waiting for your profile…')]);
      this.actionBar.render('none', () => []);
      return;
    }
    this.designSec.render(this.store.selectedShipDesign + '|' + this.store.previewShipClass, () => [
      h('h3', 'card-title', null, 'Choose your ship design'),
      h('p', 'muted small', null, 'Eight free designs inspired by classic wooden sailing ships. Your design applies to the ship you launch; class stats stay the same.'),
      h('div', 'ship-design-grid', null, ...SHIP_DESIGN_IDS.map(id => {
        const d = SHIP_DESIGNS[id];
        const selected = id === this.store.selectedShipDesign;
        const image = html('<svg viewBox="0 0 140 86" aria-hidden="true"><path d="M12 59L125 59L109 77L30 77Z" fill="'+d.hull+'"/><path d="M16 61H122" stroke="'+d.trim+'" stroke-width="5"/><path d="M48 13V61M91 8V61" stroke="#745338" stroke-width="3"/><path d="M51 16H80L76 48H51ZM94 11H118L114 47H94Z" fill="'+d.sail+'"/><path d="M27 54H43V59H27Z" fill="'+d.trim+'"/></svg>');
        return button(h('span', 'ship-design-body', null, image, h('strong', null, null, d.name), h('span', 'small muted', null, d.description)), 'ship-design-card' + (selected ? ' selected' : ''), () => {
          if (!this.store.previewShipClass) this.store.previewShip(p.ownedShips[p.ownedShips.length - 1] ?? 'light_skiff');
          this.store.setShipDesign(id);
        }, { 'aria-pressed': String(selected), title: 'Preview ' + d.name });
      })),
      h('p', 'small', null, 'Selected: ' + SHIP_DESIGNS[this.store.selectedShipDesign].name + ' · Use “View harbor” to inspect the full ship.'),
    ]);
    this.progress.update(p);
    this.factionSec.render(`f:${p.faction}`, () => this.buildFaction(p));
    this.profileSec.render(`p:${JSON.stringify(p)}`, () => this.buildProfile(p));
    this.voyageSec.render(`v:${JSON.stringify(s.lastVoyage)}`, () => this.buildVoyage(s.lastVoyage));
    this.shipyardSec.render(`s:${p.faction}|${p.gold}|${p.materials}|${p.ownedShips.join(',')}|${p.ammoPacks}|${[...this.npcHire].join(',')}`, () => this.buildShipyard(p));
    this.ammoSec.render(`a:${p.gold}|${p.ammoPacks}|${this.ammoQty}`, () => this.buildAmmo(p));
    this.joinSec.render(`j:${p.faction}|${JSON.stringify(s.lobby?.joinableShips ?? null)}`, () => this.buildJoin(p, s.lobby));
    this.warSec.render(`w:${p.faction}|${JSON.stringify(s.war)}`, () => this.buildWar(s.war, p.faction));
    const ship = this.launchClass(p);
    const joinable = (s.lobby?.joinableShips ?? []).filter((sh) => sh.crew < sh.crewCapacity).length;
    this.actionBar.render(`${p.faction}|${ship}|${ship ? this.npcHire.get(ship) ?? 0 : 0}|${p.gold}|${joinable}`, () => this.buildActionBar(p, ship, joinable));
  }

  // ───────── Launch (shared by the shipyard cards and the compact action bar) ─────────

  /** Ship the action bar launches: the previewed class if you own it, otherwise your newest ship. */
  private launchClass(p: PlayerProfile): ShipClassId | null {
    const prev = this.store.previewShipClass;
    if (prev && p.ownedShips.includes(prev)) return prev;
    return p.ownedShips[p.ownedShips.length - 1] ?? null;
  }

  /** NPC sailors you may hire for a class: crew room (`max`) and what your banked gold covers (`limit`). */
  private hireLimits(p: PlayerProfile, id: ShipClassId): { max: number; limit: number } {
    const max = Math.max(0, SHIP_CLASSES[id].crewCapacity - 1);
    return { max, limit: Math.min(max, Math.floor(p.gold / NPC_CREW.hireCost)) };
  }

  private hireCount(p: PlayerProfile, id: ShipClassId): number {
    return Math.max(0, Math.min(this.npcHire.get(id) ?? 0, this.hireLimits(p, id).limit));
  }

  private launch(id: ShipClassId): void {
    const p = this.store.profile;
    if (!p || !p.faction || !p.ownedShips.includes(id)) return;
    this.net.send({ t: 'launch', shipClass: id, shipDesign: this.store.selectedShipDesign, npcCrew: this.hireCount(p, id) });
  }

  /** Compact lobby: the key action, always in reach at the bottom (portrait) or under the panels (landscape). */
  private buildActionBar(p: PlayerProfile, ship: ShipClassId | null, joinable: number): Node[] {
    const fs = this.fsBtn ? [this.fsBtn] : [];
    if (!p.faction) {
      // Not "Pledge…": pledging needs a choice, so this only brings the faction cards into view.
      return [
        h('div', 'ab-info', null, h('span', 'ab-title', null, 'Choose your colours'), h('span', 'ab-sub', null, 'Pledge to a faction to set sail')),
        button('Choose faction', 'btn btn-primary ab-main', () => this.reveal('sail', this.factionSec.el)),
      ];
    }
    const items: Node[] = [];
    if (ship) {
      const s = SHIP_CLASSES[ship];
      const n = this.hireCount(p, ship);
      items.push(button(h('span', 'ab-info', null,
        h('span', 'ab-title', null, s.displayName),
        h('span', 'ab-sub', null, n > 0 ? `+${n} NPC sailor${n === 1 ? '' : 's'} · ${fmtInt(n * NPC_CREW.hireCost)}g` : 'Change ship or crew ›')),
        'ab-ship', () => this.reveal('ships', this.shipyardSec.el), { title: 'Choose a ship and hire NPC sailors' }));
    } else {
      items.push(h('div', 'ab-info', null, h('span', 'ab-title', null, 'No ship yet'), h('span', 'ab-sub', null, 'Craft one in the shipyard')));
    }
    if (joinable > 0) {
      items.push(button(`Join crew · ${joinable}`, 'btn ab-join', () => this.reveal('sail', this.joinSec.el),
        { title: 'Allied ships at sea with free crew slots' }));
    }
    items.push(...fs);
    if (ship) items.push(button(`Launch ${SHIP_CLASSES[ship].displayName}`, 'btn btn-primary ab-main', () => this.launch(ship)));
    return items;
  }

  // ───────── Sections ─────────

  private buildFaction(p: PlayerProfile): Node[] {
    if (p.faction) {
      const f = FACTIONS[p.faction];
      const badge = h('div', 'faction-badge', null, factionSwatch(p.faction),
        h('div', null, null,
          h('div', 'faction-badge-name', null, f.displayName),
          h('div', 'muted small', null, f.identity)));
      badge.style.setProperty('--fc', f.color);
      return [h('h3', 'card-title', null, 'Your faction'), badge,
        h('p', 'muted small', null, 'Pledged for this war. You can choose again when the next war begins.')];
    }
    const cards = FACTION_IDS.map((id) => {
      const f = FACTIONS[id];
      const card = h('div', 'faction-card', null,
        h('div', 'faction-card-head', null, factionSwatch(id), h('span', 'faction-card-name', null, f.displayName)),
        h('p', 'faction-identity', null, f.identity),
        h('ul', 'faction-strengths', null, ...FACTION_STRENGTHS[id].map((t) => h('li', null, null, t))),
        button('Pledge', 'btn btn-small btn-faction', () => this.confirmFaction(id)));
      card.style.setProperty('--fc', f.color);
      return card;
    });
    return [
      h('h3', 'card-title', null, 'Choose your faction'),
      h('p', 'muted small', null, 'Your faction is locked for the whole war. Choose the way you like to sail.'),
      h('div', 'faction-grid', null, ...cards),
    ];
  }

  private confirmFaction(id: FactionId): void {
    const f = FACTIONS[id];
    this.modal.confirm({
      title: `Pledge to the ${f.displayName}?`,
      body: [
        f.identity,
        `Strengths: ${FACTION_STRENGTHS[id].join(', ')}.`,
        'This choice is locked until the current war ends.',
      ],
      confirmLabel: `Join ${f.displayName}`,
      onConfirm: () => this.net.send({ t: 'choose_faction', faction: id }),
    });
  }

  private buildProfile(p: PlayerProfile): Node[] {
    const open = () => this.wardrobe.setOpen(true);
    const face = button(portrait(p.look, p.faction ?? 'npc', 84, 'profile-portrait-img'), 'profile-portrait', open,
      { title: 'Open the wardrobe', 'aria-label': 'Change your captain’s look' });
    const fac = p.faction ? FACTIONS[p.faction] : null;
    const facLine = h('div', `profile-faction small ${fac ? '' : 'muted'}`, null, fac ? factionSwatch(p.faction!) : null, fac ? fac.displayName : 'No faction yet');
    return [
      h('div', 'profile-head', null,
        face,
        h('div', 'profile-head-main', null,
          h('h3', 'card-title', null, p.name),
          facLine,
          button(h('span', 'wd-btn-inner', null, html(WARDROBE_BUTTON_ICON), 'Wardrobe'), 'btn btn-small btn-wardrobe', open,
            { title: 'Change your captain’s look' }))),
      h('div', 'stat-grid', null,
        stat('Gold', fmtInt(p.gold), 'gold'),
        stat('Materials', fmtInt(p.materials)),
        stat('Sea Shards', fmtInt(p.seaShards), 'shards'),
        stat('Reputation', fmtInt(p.reputation))),
      h('div', 'stat-grid stat-grid-small', null,
        stat('Voyages', p.stats.voyages),
        stat('Extractions', p.stats.extractions),
        stat('Times sunk', p.stats.sinks),
        stat('Ships sunk', p.stats.shipsSunk),
        stat('Gold earned', fmtInt(p.stats.goldEarned))),
      h('p', 'muted small', null,
        `Gold is war currency. At war end, every ${WAR.goldToShardRate} leftover gold becomes 1 Sea Shard.`),
    ];
  }

  private buildVoyage(v: VoyageResult | null): Node[] {
    if (!v) return [h('h3', 'card-title', null, 'Last voyage'), h('p', 'muted small', null, 'No voyages yet. The sea awaits.')];
    const label = v.outcome === 'extracted' ? 'Extracted safely' : v.outcome === 'sunk' ? 'Sunk at sea' : v.outcome === 'captured' ? 'Ship captured by boarders' : 'Voyage abandoned';
    return [
      h('h3', 'card-title', null, 'Last voyage'),
      h('div', `voyage-outcome outcome-${v.outcome}`, null, label),
      h('div', 'stat-grid', null,
        stat('Gold banked', `+${fmtInt(v.goldBanked)}`, 'gold'),
        stat('Materials banked', `+${fmtInt(v.materialsBanked)}`),
        stat('Cargo lost', fmtInt(v.cargoLostValue), v.cargoLostValue > 0 ? 'bad' : ''),
        stat('Time at sea', fmtDuration(v.durationSec))),
    ];
  }

  private buildShipyard(p: PlayerProfile): Node[] {
    const fm = p.faction ? FACTIONS[p.faction] : null;
    const cards = SHIP_CLASS_ORDER.map((id, i) => this.shipCard(p, id, i, fm?.speed ?? 1, fm?.hull ?? 1));
    return [
      h('h3', 'card-title', null, 'Shipyard'),
      h('p', 'muted small', null,
        'Craft ships in order with banked gold and materials. Launch any ship you own as captain.' +
        (p.ammoPacks > 0 ? ` Your ${p.ammoPacks} ammo pack${p.ammoPacks === 1 ? '' : 's'} will be loaded on launch.` : '')),
      h('div', 'ship-list', null, ...cards),
    ];
  }

  private shipCard(p: PlayerProfile, id: ShipClassId, idx: number, speedMod: number, hullMod: number): HTMLElement {
    const s = SHIP_CLASSES[id];
    const owned = p.ownedShips.includes(id);
    const reason = owned ? null : canCraft(p, id);
    const kn = (s.maxSpeed * speedMod * SAIL_SPEED_FACTOR[3] * MS_TO_KNOTS).toFixed(1);
    const actions: HTMLElement[] = [];
    let hire: HTMLElement | null = null;
    if (owned) {
      const { max: maxNpc, limit } = this.hireLimits(p, id);
      const n = this.hireCount(p, id);
      if (n !== (this.npcHire.get(id) ?? 0)) this.npcHire.set(id, n);
      const cost = n * NPC_CREW.hireCost;
      const launch = button(n > 0 ? `Launch · ${fmtInt(cost)}g` : 'Launch', 'btn btn-primary btn-small', () => this.launch(id));
      if (!p.faction) { launch.disabled = true; launch.title = 'Choose a faction first'; }
      actions.push(launch);
      if (!p.faction) actions.push(h('span', 'reason', null, 'Choose a faction first'));
      if (maxNpc > 0) {
        const minus = button('−', 'btn btn-step', () => { this.npcHire.set(id, Math.max(0, n - 1)); this.update(); }, { 'aria-label': 'Fewer NPC sailors' });
        const plus = button('+', 'btn btn-step', () => { this.npcHire.set(id, Math.min(limit, n + 1)); this.update(); }, { 'aria-label': 'More NPC sailors' });
        minus.disabled = n <= 0;
        plus.disabled = n >= limit;
        if (n >= limit && limit < maxNpc) plus.title = `Need ${fmtInt((n + 1) * NPC_CREW.hireCost)} banked gold`;
        hire = h('div', 'npc-hire', { title: `NPC sailors work stations at ${Math.round(NPC_CREW.efficiency * 100)}% of a player and eat too` },
          h('span', 'npc-hire-label', null, html(ICONS.npc), ' NPC sailors'),
          h('div', 'stepper', null, minus, h('span', 'stepper-value', null, String(n)), plus),
          h('span', `npc-hire-cost ${n > 0 ? 'on' : ''}`, null,
            n > 0 ? `${n} × ${NPC_CREW.hireCost} = ${fmtInt(cost)} of ${fmtInt(p.gold)} gold` : `${NPC_CREW.hireCost} gold each · up to ${maxNpc}`),
          limit < maxNpc && n >= limit ? h('span', 'reason', null, 'Not enough banked gold for more') : null);
      }
    } else {
      const craft = button('Craft', 'btn btn-small', () => this.confirmCraft(id));
      if (reason) { craft.disabled = true; craft.title = reason; }
      actions.push(craft);
      if (reason) actions.push(h('span', 'reason', null, reason));
    }
    const cost = owned
      ? h('span', 'cost', null, s.craftCostGold === 0 && s.craftCostMaterials === 0 ? 'Starter ship' : 'In your fleet')
      : s.craftCostGold === 0 && s.craftCostMaterials === 0
      ? h('span', 'cost', null, 'Starter ship')
      : h('span', 'cost', null,
        h('span', `cost-gold ${p.gold >= s.craftCostGold ? '' : 'short'}`, null, `${fmtInt(s.craftCostGold)} gold`),
        ' + ',
        h('span', `cost-mat ${p.materials >= s.craftCostMaterials ? '' : 'short'}`, null, `${fmtInt(s.craftCostMaterials)} materials`));
    return h('div', `ship-card ${owned ? 'owned' : reason ? 'locked' : 'craftable'}`, null,
      h('div', 'ship-card-head', null,
        h('span', 'ship-tier', null, `${['I', 'II', 'III', 'IV', 'V'][idx]}`),
        h('div', null, null,
          h('div', 'ship-name', null, s.displayName),
          h('div', 'ship-role', null, s.role)),
        h('span', `ship-state ${owned ? 'is-owned' : ''}`, null, owned ? 'Owned' : reason ? 'Locked' : 'Ready to craft')),
      h('dl', 'ship-stats', null,
        h('dt', null, null, 'Crew'), h('dd', null, null, `${s.crewMin}–${s.crewCapacity}`),
        h('dt', null, null, 'Hull'), h('dd', null, null, String(Math.round(s.maxHull * hullMod))),
        h('dt', null, null, 'Speed'), h('dd', null, null, `${kn} kn`),
        h('dt', null, null, 'Cargo'), h('dd', null, null, String(s.cargoCapacity)),
        h('dt', null, null, 'Guns'), h('dd', null, null, `${s.gunsPerSide}×2 + ${s.bowGuns} bow`),
        h('dt', null, null, 'Ammo'), h('dd', null, null, String(s.maxAmmo))),
      button('Preview this class', 'btn btn-small', () => { this.store.previewShip(id); this.setHarborView(true); }),
      hire,
      h('div', 'ship-card-foot', null, cost, h('div', 'ship-actions', null, ...actions)));
  }

  private confirmCraft(id: ShipClassId): void {
    const s = SHIP_CLASSES[id];
    this.modal.confirm({
      title: `Craft a ${s.displayName}?`,
      body: [`${s.role}. Costs ${fmtInt(s.craftCostGold)} banked gold and ${fmtInt(s.craftCostMaterials)} materials.`],
      confirmLabel: 'Craft ship',
      onConfirm: () => this.net.send({ t: 'craft_ship', shipClass: id }),
    });
  }

  private buildAmmo(p: PlayerProfile): Node[] {
    const room = Math.max(0, LOBBY.maxAmmoPacksPerLaunch - p.ammoPacks);
    const affordable = Math.floor(p.gold / LOBBY.ammoPackPrice);
    const maxBuy = Math.max(0, Math.min(room, affordable));
    this.ammoQty = Math.max(1, Math.min(this.ammoQty, Math.max(1, maxBuy)));
    const qty = this.ammoQty;
    const total = qty * LOBBY.ammoPackPrice;
    let reason = '';
    if (room === 0) reason = `Hold is full (max ${LOBBY.maxAmmoPacksPerLaunch} packs per launch)`;
    else if (affordable < qty) reason = `Need ${total} gold`;
    const buy = button(`Buy for ${total} gold`, 'btn btn-primary btn-small', () => {
      this.net.send({ t: 'buy_ammo_pack', count: this.ammoQty });
    });
    if (reason) { buy.disabled = true; buy.title = reason; }
    const minus = button('−', 'btn btn-step', () => { this.ammoQty = Math.max(1, this.ammoQty - 1); this.update(); }, { 'aria-label': 'Fewer packs' });
    const plus = button('+', 'btn btn-step', () => { this.ammoQty = Math.min(Math.max(1, maxBuy), this.ammoQty + 1); this.update(); }, { 'aria-label': 'More packs' });
    minus.disabled = qty <= 1;
    plus.disabled = qty >= maxBuy;
    return [
      h('h3', 'card-title', null, 'Ammo packs'),
      h('p', 'muted small', null,
        `${LOBBY.ammoPackRounds} extra cannonballs per pack, ${LOBBY.ammoPackPrice} gold each. Loaded on your next launch (max ${LOBBY.maxAmmoPacksPerLaunch}).`),
      h('div', 'ammo-owned', null, html(ICONS.ammo), ` Packs ready: `, h('strong', null, null, `${p.ammoPacks} / ${LOBBY.maxAmmoPacksPerLaunch}`)),
      h('div', 'stepper-row', null,
        h('div', 'stepper', null, minus, h('span', 'stepper-value', null, String(qty)), plus),
        buy),
      ...(reason ? [h('span', 'reason', null, reason)] : []),
    ];
  }

  private buildJoin(p: PlayerProfile, lobby: LobbyInfo | null): Node[] {
    const ships = lobby?.joinableShips ?? [];
    const head = [h('h3', 'card-title', null, 'Join a crew'),
      h('p', 'muted small', null, 'Allied ships at sea with free crew slots. Loot is split evenly among the crew.')];
    if (!p.faction) return [...head, h('p', 'muted small', null, 'Pledge to a faction to see allied ships.')];
    if (ships.length === 0) return [...head, h('p', 'empty', null, 'No allied ships are looking for crew right now.')];
    return [...head, h('ul', 'join-list', null, ...ships.map((sh) => {
      const full = sh.crew >= sh.crewCapacity;
      const b = button('Join', 'btn btn-small', () => this.net.send({ t: 'join_crew', shipId: sh.shipId }));
      b.disabled = full;
      return h('li', 'join-item', null,
        h('div', null, null,
          h('div', 'join-name', null, sh.name),
          h('div', 'muted small', null, `${SHIP_CLASSES[sh.shipClass]?.displayName ?? sh.shipClass} · crew ${sh.crew}/${sh.crewCapacity}`)),
        b);
    }))];
  }

  private buildWar(war: WarInfo | null, mine: FactionId | null): Node[] {
    this.countdownEl = null;
    if (!war) return [h('h3', 'card-title', null, 'The war'), h('p', 'muted small', null, 'Awaiting news from the front…')];
    this.warEndsAt = war.endsAt;
    this.countdownEl = h('span', 'countdown', null, fmtCountdown(war.endsAt - Date.now()));
    const sorted = [...war.scores].sort((a, b) => b.score - a.score);
    const top = Math.max(1, ...sorted.map((s) => s.score));
    return [
      h('h3', 'card-title', null, `War ${war.warNumber}`),
      h('div', 'war-meta', null,
        h('div', 'war-ends', null, 'Ends in ', this.countdownEl),
        h('div', 'prize-pool', { title: 'Shared prize pool, split between factions by final score (the winner takes a bonus)' },
          html(ICONS.trophy), h('span', null, null, 'Prize pool '), h('strong', null, null, `${fmtInt(war.prizePool ?? 0)} gold`))),
      h('ul', 'score-list', null, ...sorted.map((sc, i) => {
        const f = FACTIONS[sc.faction];
        const fill = h('div', 'score-fill');
        fill.style.width = `${(sc.score / top) * 100}%`;
        const li = h('li', `score-row ${sc.faction === mine ? 'mine' : ''}`, null,
          h('div', 'score-head', null,
            h('span', 'score-rank', null, `${i + 1}`),
            factionSwatch(sc.faction),
            h('span', 'score-name', null, f?.displayName ?? sc.faction),
            h('span', 'score-players muted small', null, `${sc.players} sailor${sc.players === 1 ? '' : 's'}`),
            h('span', 'score-value', null, fmtInt(sc.score))),
          h('div', 'score-bar', null, fill));
        li.style.setProperty('--fc', f?.color ?? '#888');
        return li;
      })),
      h('p', 'muted small', null, 'Faction score grows with every gold coin extracted and every enemy ship sunk.'),
      warHistory(war.history, mine, this.historyOpen, (o) => { this.historyOpen = o; }),
    ];
  }

  private howToPlay(): HTMLElement {
    const row = (k: string, d: string) => h('li', null, null, h('kbd', null, null, k), h('span', null, null, d));
    return h('section', 'card how-to', null,
      h('h3', 'card-title', null, 'How to play'),
      h('ol', 'how-steps', null,
        h('li', null, null, 'Launch a ship (or join an ally’s crew).'),
        h('li', null, null, 'Fish, salvage wrecks, trade with merchants and fight for loot.'),
        h('li', null, null, 'Keep the crew fed, patch holes and bail water to stay afloat.'),
        h('li', null, null, 'Return to your harbor or an extraction pillar, slow down, and press X to bank it all.')),
      h('p', 'muted small', null, 'Sink and you keep only a small share — the rest floats away in a chest for others to claim.'),
      h('p', 'how-touch small', null, 'On a touch screen: steer with the stick on the left; sail and cannon buttons are on the right. The keys below are for keyboards.'),
      h('a', 'btn btn-small how-cast', { href: '/?cast=1' }, 'Meet the 10 characters'),
      h('ul', 'keys', null,
        row('W / S', 'Raise / lower sail'),
        row('A / D', 'Steer port / starboard'),
        row('Q / E', 'Fire port / starboard broadside'),
        row('Space', 'Fire bow gun'),
        row('1–5', 'Helm · Cannons · Repair · Bail · Fishing'),
        row('F', 'Jump overboard / climb an enemy hull'),
        row('R', 'Swim back to your ship'),
        row('1–5 aboard', 'Boarding actions on an enemy deck'),
        row('N', 'NPC crew (captain)'),
        row('K', 'Skills & level'),
        row('X', 'Extract (in a safe zone)'),
        row('T', 'Trade (near a merchant)'),
        row('Enter', 'Chat'),
        row('Drag / wheel', 'Orbit / zoom camera')));
  }
}
