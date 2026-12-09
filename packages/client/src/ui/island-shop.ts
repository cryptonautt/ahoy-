// Island merchant panel (spec §13.1-2, §20.2). Renders the server's `isl_shop` / `isl_tx` replies; every action is a request the
// server validates. Rules for what to enable come from shared/islands-mod/shop-model.ts (same functions the server runs).
// ONE entry point for other goals: `openIslandShop(merchantId)` (ahoy-fd's dialogue `shop` action calls it).
import { BRANNOCK, MERCHANTS, SALTBORN_NPCS, VOYAGE_MERCHANT, VOYAGE_NPC, fishingSpots, playerLevel, villageOf, merchantById, type IslandsServerMsg, type UpgradeRow } from '@ahoy/shared';
import { buyRows, sellRows, upgradeRows, type ShopSnapshot } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import type { QuestWorld } from '../world/quest-world';
import { interactRegistry } from '../world/interact';
import { getOnFoot } from '../world/onfoot';
import { button, h } from './dom';
import { ICONS } from './content';
import type { Modal } from './modal';
import { showConfirmCard } from './confirm-card';
import './island-shop.css';

type Tab = 'buy' | 'sell' | 'upgrade';
const FAMILY_LABEL = { dagger: 'Dagger', cutlass: 'Cutlass', deagle: 'Desert Eagle' } as const;

/** The merchant that trades for a given NPC (by island). Used to route dialogue `shop` actions. */
export function merchantForNpc(npcId: string): string | null {
  if (npcId === VOYAGE_NPC.fisher) return VOYAGE_MERCHANT.fisher;
  if (npcId === VOYAGE_NPC.quartermaster) return VOYAGE_MERCHANT.quartermaster;
  const npc = [...SALTBORN_NPCS, BRANNOCK].find(n => n.id === npcId);
  return npc ? MERCHANTS.find(m => m.islandId === npc.island)?.id ?? null : null;
}

export class IslandShop {
  readonly el: HTMLElement;
  private card = h('div', 'ishop-card panel parchment', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Merchant' });
  private snap: ShopSnapshot | null = null;
  private merchantId: string | null = null;
  private tab: Tab = 'buy';
  private note = '';
  private noteBad = false;
  /** Set by mountIslandShop: buying and selling go through the shared ConfirmCard. */
  confirmCard: Modal | null = null;

  constructor(private readonly store: Store, private readonly net: Connection, private readonly world: QuestWorld) {
    this.el = h('div', 'ishop-root', null, h('div', 'ishop-backdrop interactive', null), this.card);
    this.el.hidden = true;
    this.el.querySelector('.ishop-backdrop')!.addEventListener('mousedown', () => this.close());
    window.addEventListener('keydown', e => { if (!this.el.hidden && e.key === 'Escape') { this.close(); e.preventDefault(); } });
  }

  get isOpen(): boolean { return !this.el.hidden; }

  open(merchantId: string): void {
    if (!merchantById(merchantId)) return;
    this.merchantId = merchantId; this.snap = null; this.tab = 'buy'; this.note = ''; this.noteBad = false;
    this.el.hidden = false;
    getOnFoot()?.overlay.openModal('shop');   // movement/interaction pause while shopping
    this.net.send({ t: 'isl_shop_open', merchantId });
    this.render();
  }

  close(): void {
    if (this.el.hidden) return;
    this.el.hidden = true; this.snap = null; this.merchantId = null;
    getOnFoot()?.overlay.closeModal('shop');
  }

  onMessage(m: IslandsServerMsg): void {
    if (this.el.hidden) return;
    if (m.t === 'isl_shop') {
      if (m.merchantId !== this.merchantId) return;
      this.snap = m;
    } else if (m.t === 'isl_tx') {
      this.noteBad = !m.ok;
      this.note = m.ok ? 'Done.' : (m.reason ?? 'Refused.');
      if (m.ok && this.snap && m.items && m.weaponTiers && m.gold !== undefined && m.materials !== undefined) {
        this.snap = { ...this.snap, gold: m.gold, materials: m.materials, items: m.items, weaponTiers: m.weaponTiers };
        this.net.send({ t: 'isl_shop_open', merchantId: this.merchantId! });   // refresh remaining stock
      }
      if (!m.ok && this.merchantId && /far|merchant/.test(m.reason ?? '')) this.close();   // walked away / not ashore
    }
    this.render();
  }

  private facts() {
    const p = this.store.profile;
    return { level: p ? playerLevel(p.xp) : 1, reputation: p?.reputation ?? 0, flags: this.world.progress.flags };
  }

  private render(): void {
    const m = this.merchantId ? merchantById(this.merchantId) : undefined;
    if (!m) { this.card.replaceChildren(); return; }
    const s = this.snap;
    const head = h('div', 'ishop-head', null,
      h('div', null, null, h('div', 'ishop-name', null, m.name), h('div', 'ishop-sub', null, s ? `${s.gold} gold · ${s.materials} materials` : 'Opening the stall…')),
      button('Close', 'ui-btn ishop-close', () => this.close(), { 'aria-label': 'Close shop' }));
    const tabs = h('div', 'ishop-tabs', { role: 'tablist' },
      ...(['buy', 'sell', 'upgrade'] as Tab[]).map(t => button(t === 'buy' ? 'Buy' : t === 'sell' ? 'Sell' : 'Upgrade weapons', 'ishop-tab' + (this.tab === t ? ' is-on' : ''),
        () => { this.tab = t; this.note = ''; this.render(); }, { role: 'tab', 'aria-selected': this.tab === t })));
    const body = h('div', 'ishop-body');
    if (!s) body.append(h('p', 'ishop-empty', null, 'One moment…'));
    else if (this.tab === 'buy') this.renderBuy(body, s);
    else if (this.tab === 'sell') this.renderSell(body, s);
    else this.renderUpgrade(body, s);
    const note = h('div', 'ishop-note' + (this.noteBad ? ' is-bad' : ''), { 'aria-live': 'polite' }, this.note);
    this.card.replaceChildren(head, tabs, body, note);
  }

  private renderBuy(body: HTMLElement, s: ShopSnapshot): void {
    const rows = buyRows(s);
    if (!rows.length) body.append(h('p', 'ishop-empty', null, 'Nothing for sale yet. Come back after you have proved yourself.'));
    for (const r of rows) {
      body.append(h('div', 'ishop-row', null,
        h('div', 'ishop-info', null, h('strong', null, null, r.name), h('small', null, null, r.desc + (r.owned ? ` · you have ${r.owned}` : '') + (r.remaining !== null ? ` · ${r.remaining} left` : ''))),
        h('div', 'ishop-act', null, h('span', 'ishop-price', null, `${r.price}g`),
          button('Buy', 'ui-btn is-primary', () => this.buy(r.item, 1, r.name, r.price), { disabled: !r.canBuy, title: r.why ?? '' }),
          ...(r.canBuy && (r.remaining === null || r.remaining >= 5) && r.owned < 90 && !this.isUnique(r.item) ? [button('×5', 'ui-btn', () => this.buy(r.item, 5, r.name, r.price), { disabled: s.gold < r.price * 5 })] : []))));
      if (!r.canBuy && r.why) body.lastElementChild!.querySelector('.ishop-info')!.append(h('small', 'ishop-why', null, r.why));
    }
  }

  private isUnique(item: string): boolean { return /^(recipe_|key_|relic_)/.test(item); }

  private renderSell(body: HTMLElement, s: ShopSnapshot): void {
    const rows = sellRows(s);
    if (!rows.length) body.append(h('p', 'ishop-empty', null, 'You carry nothing to sell.'));
    for (const r of rows) {
      const act = h('div', 'ishop-act');
      if (r.state === 'sellable') {
        act.append(h('span', 'ishop-price', null, `${r.unit}g each`), button('Sell 1', 'ui-btn', () => this.sell(r.item, 1, r.name, r.unit)), ...(r.qty > 1 ? [button(`All (${r.qty})`, 'ui-btn is-primary', () => this.sell(r.item, r.qty, r.name, r.unit))] : []));
      }
      body.append(h('div', 'ishop-row' + (r.state === 'protected' ? ' is-protected' : ''), null,
        h('div', 'ishop-info', null, h('strong', null, null, `${r.name} ×${r.qty}`), r.note ? h('small', r.state === 'protected' ? 'ishop-warn' : 'ishop-why', null, (r.state === 'protected' ? '🔒 ' : '') + r.note) : ''), act));
    }
  }

  private renderUpgrade(body: HTMLElement, s: ShopSnapshot): void {
    const rows = upgradeRows(s, this.facts());
    if (!rows.length) body.append(h('p', 'ishop-empty', null, 'You have no weapon to upgrade. Find one first.'));
    for (const r of rows) body.append(this.upgradeRow(r));
  }

  private upgradeRow(r: UpgradeRow): HTMLElement {
    const costs = r.cost ? [`${r.cost.gold}g`, `${r.cost.materials} materials`, ...r.cost.items.map(i => `${i.name} ${i.have}/${i.qty}`)].join(' · ') : '';
    return h('div', 'ishop-row', null,
      h('div', 'ishop-info', null, h('strong', null, null, `${FAMILY_LABEL[r.family]}: Tier ${r.from.slice(-1)}${r.to ? ' → ' + r.to.slice(-1) : ''}`),
        costs ? h('small', null, null, costs) : '', !r.canUpgrade && r.why ? h('small', 'ishop-why', null, r.why) : ''),
      h('div', 'ishop-act', null, r.to ? button('Upgrade', 'ui-btn is-primary', () => this.upgrade(r.family), { disabled: !r.canUpgrade, title: r.why ?? '' }) : ''));
  }

  private buy(item: string, qty: number, name = item, unit = 0): void {
    const go = () => { if (this.merchantId) { this.note = ''; this.net.send({ t: 'isl_buy', merchantId: this.merchantId, item, qty }); } };
    if (!this.confirmCard) return go();
    showConfirmCard(this.confirmCard, { title: `Buy ${name}?`, itemLabel: qty > 1 ? `${name} ×${qty}` : name, icon: ICONS.coin, price: { amount: unit * qty, kind: 'cost' }, onConfirm: go });
  }
  private sell(item: string, qty: number, name = item, unit = 0): void {
    const go = () => { if (this.merchantId) { this.note = ''; this.net.send({ t: 'isl_sell', merchantId: this.merchantId, item, qty }); } };
    if (!this.confirmCard) return go();
    showConfirmCard(this.confirmCard, { title: `Sell ${name}?`, itemLabel: qty > 1 ? `${name} ×${qty}` : name, icon: ICONS.coin, price: { amount: unit * qty, kind: 'gain' }, onConfirm: go });
  }
  private upgrade(family: UpgradeRow['family']): void { if (this.merchantId) { this.note = ''; this.net.send({ t: 'isl_upgrade', merchantId: this.merchantId, family }); } }
}

let current: IslandShop | null = null;
/** The single call other goals use to open a merchant (dialogue `shop` action, interactables). No-op until mounted. */
export function openIslandShop(merchantId: string): void { current?.open(merchantId); }

/** Mount once from ui/index.ts after mountQuests. Also registers the merchant interactables (Saltborn's merchant is Marsa Quill's dialogue). */
export function mountIslandShop(root: HTMLElement, store: Store, net: Connection, world: QuestWorld, modal?: Modal): IslandShop {
  const shop = new IslandShop(store, net, world);
  shop.confirmCard = modal ?? null;
  current = shop;
  root.append(shop.el);
  store.onMessage(m => {
    if (m.t === 'isl_shop' || m.t === 'isl_tx') shop.onMessage(m);
    else if (m.t === 'dialogue' && m.view?.opens?.includes('shop')) { const id = merchantForNpc(m.view.npc); if (id) shop.open(id); }
  });
  for (const m of MERCHANTS) {
    if (m.islandId === 'saltborn_cay') continue;   // covered by the quest NPC's dialogue (merchantForNpc)
    const v = villageOf(m.islandId)?.villagers.find(x => x.role === 'merchant');
    if (!v) continue;
    interactRegistry.register({
      id: m.id, kind: 'merchant', pos: { x: v.x, z: v.z }, range: 3.4, priority: 20,
      prompt: `Trade with ${m.name}`, valid: () => !shop.isOpen, activate: () => shop.open(m.id),
    });
  }
  // Fishing racks: cast a line. The server checks rod, bait and distance and says what is missing, so the prompt is always offered.
  for (const f of fishingSpots()) {
    interactRegistry.register({
      id: f.id, kind: 'custom', pos: { x: f.x, z: f.z }, range: 2.4, priority: 10,
      prompt: 'Cast your line', valid: () => !shop.isOpen, activate: () => net.send({ t: 'isl_fish', spot: f.id }),
    });
  }
  return shop;
}
