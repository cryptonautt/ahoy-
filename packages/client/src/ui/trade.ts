// Merchant trade window (GDD §8.3, §15.4). Buy supplies with purse gold; sell cargo at merchant rates.
import {
  CARGO_KINDS, MERCHANT_PRICES, MERCHANT_SELL_MULT, PRIZE_VALUE, SHIP_CLASSES, marketRates, merchantSellValue,
  type CargoKind, type MarketRates, type MerchantItem, type PrizeShip, type ShipPrivate,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { button, fmtDuration, fmtInt, h, html, setDisabled, setText, toggleClass } from './dom';
import { CARGO_LABEL, ICONS, MERCHANT_ITEM_LABEL } from './content';
import { currentSky } from '../world/islandlife';

const BUY_ITEMS = Object.keys(MERCHANT_PRICES) as MerchantItem[];

/** Window title for the market you are trading with. A village market's id starts with `dock_` (shared docking.ts). Pure. */
export function marketLabel(merchantId: string | null, village: string | undefined): { title: string; village: boolean } {
  if (merchantId && merchantId.startsWith('dock_')) return { title: `${village ?? 'Village'} Market`, village: true };
  return { title: 'Merchant', village: false };
}

/** Rates of a merchant ship (plain) or of the village market for the current sky (night and storm rates). */
export function ratesFor(merchantId: string | null, sky = currentSky()): MarketRates {
  return merchantId && merchantId.startsWith('dock_') ? marketRates(sky) : { buy: 1, sell: 1, label: '' };
}
/** What the server charges: ceil(qty * price * buy). */
export function displayBuyCost(price: number, qty: number, rates: Pick<MarketRates, 'buy'>): number { return Math.ceil(qty * price * rates.buy - 1e-9); }
/** What the server pays: floor(value * sell). */
export function displaySellValue(value: number, rates: Pick<MarketRates, 'sell'>): number { return Math.floor(value * rates.sell + 1e-9); }
/** The most units of an item the purse can afford at these rates, within the market's stock (at least 1). */
export function maxAffordable(price: number, rates: Pick<MarketRates, 'buy'>, purse: number, stock: number): number {
  let n = Math.min(stock, Math.floor(purse / Math.max(0.01, price * rates.buy)));
  while (n > 0 && displayBuyCost(price, n, rates) > purse) n--;
  return Math.max(1, n);
}
/** "buy +25% · sell −20%" for a rates multiplier pair; empty when plain. */
export function ratesNote(rates: Pick<MarketRates, 'buy' | 'sell'>): string {
  const b = Math.round((rates.buy - 1) * 100), s = Math.round((rates.sell - 1) * 100);
  if (b === 0 && s === 0) return '';
  return `buy ${b >= 0 ? '+' : '−'}${Math.abs(b)}% · sell ${s >= 0 ? '+' : '−'}${Math.abs(s)}%`;
}

interface Row {
  qty: number;
  qtyEl: HTMLElement;
  minus: HTMLButtonElement;
  plus: HTMLButtonElement;
  action: HTMLButtonElement;
  info: HTMLElement;
  el: HTMLElement;
}

export class TradeWindow {
  readonly el: HTMLDivElement;
  private open = false;
  private tab: 'buy' | 'sell' | 'prizes' = 'buy';
  private merchantId: string | null = null;
  private purseEl: HTMLElement;
  private relocEl: HTMLElement;
  private titleName: HTMLElement;
  private tabBuy: HTMLButtonElement;
  private tabSell: HTMLButtonElement;
  private tabPrizes: HTMLButtonElement;
  private prizePane: HTMLElement;
  private prizeList = h('div', 'trade-prizes');
  /** Prize the player is about to sell (inline confirmation), and the list signature last drawn. */
  private confirming: string | null = null;
  private prizeKey = '';
  private buyPane: HTMLElement;
  private sellPane: HTMLElement;
  private ratesEl = h('div', 'trade-rates muted small');
  private buyPrice = new Map<MerchantItem, HTMLElement>();
  private sellPrice = new Map<CargoKind, HTMLElement>();
  private buyRows = new Map<MerchantItem, Row>();
  private sellRows = new Map<CargoKind, Row>();
  private ship: ShipPrivate | null = null;

  constructor(private store: Store, private net: Connection) {
    this.purseEl = h('strong', 'trade-purse-value', null, '0');
    this.relocEl = h('span', 'muted small');
    this.titleName = h('span', null, null, 'Merchant');
    this.tabBuy = button('Buy', 'tab', () => this.setTab('buy'));
    this.tabSell = button('Sell', 'tab', () => this.setTab('sell'));
    this.tabPrizes = button('Captured ships', 'tab', () => this.setTab('prizes'));
    this.prizePane = h('div', 'trade-pane', null, this.prizeList,
      h('p', 'muted small trade-note', null,
        'Ships you seized with a perfect SABOTAGE. The offer depends on the ship type; the gold goes to the ship’s purse. Whatever was in her hold is already yours.'));

    this.buyPane = h('div', 'trade-pane');
    for (const item of BUY_ITEMS) {
      const p = MERCHANT_PRICES[item];
      const row = this.makeRow(() => this.buy(item), 'Buy');
      row.el.dataset.item = item;
      const priceEl = h('span', 'trade-price', null, `${p.price}g each`);
      this.buyPrice.set(item, priceEl);
      row.el.prepend(h('div', 'trade-item', null,
        h('span', 'trade-item-name', null, MERCHANT_ITEM_LABEL[item]?.label ?? item), priceEl));
      row.el.append(h('div', 'trade-desc muted small', null, MERCHANT_ITEM_LABEL[item]?.desc ?? ''));
      // Spec §2: how many repair supplies are already aboard.
      if (item === 'repair_kit' || item === 'materials') { row.info.className = 'trade-desc muted small trade-aboard'; row.el.append(row.info); }
      this.buyRows.set(item, row);
      this.buyPane.append(row.el);
    }
    this.sellPane = h('div', 'trade-pane');
    for (const kind of CARGO_KINDS) {
      const row = this.makeRow(() => this.sell(kind), 'Sell');
      const sellEl = h('span', 'trade-price', null, `${merchantSellValue(kind, 1)}g each`);
      this.sellPrice.set(kind, sellEl);
      row.el.prepend(h('div', 'trade-item', null,
        h('span', 'trade-item-name', null, CARGO_LABEL[kind]), sellEl));
      row.info.className = 'trade-desc muted small';
      row.el.append(row.info);
      this.sellRows.set(kind, row);
      this.sellPane.append(row.el);
    }
    this.sellPane.append(h('p', 'muted small trade-note', null,
      `Merchants pay ${Math.round((MERCHANT_SELL_MULT - 1) * 100)}% above harbor price. Gold goes to the ship’s purse — bank it by extracting.`));

    const closeBtn = button(html(ICONS.close), 'ui-icon-btn is-sm', () => this.setOpen(false), { 'aria-label': 'Close trade window', title: 'Close (T / Esc)' });
    this.el = h('div', 'trade panel interactive', { role: 'dialog', 'aria-label': 'Merchant trade' },
      h('div', 'panel-head', null,
        h('span', 'panel-title', null, html(ICONS.coin), ' ', this.titleName),
        this.relocEl,
        closeBtn),
      h('div', 'trade-purse', null, 'Ship’s purse: ', this.purseEl, ' gold'),
      this.ratesEl,
      h('div', 'tabs', null, this.tabBuy, this.tabSell, this.tabPrizes),
      this.buyPane, this.sellPane, this.prizePane,
      h('div', 'trade-foot muted small', null, h('kbd', null, null, 'T'), ' toggle · ', h('kbd', null, null, 'Esc'), ' close'));
    this.el.hidden = true;
    this.setTab('buy');
  }

  get isOpen(): boolean { return this.open; }

  private makeRow(onAct: () => void, label: string): Row {
    const row = {} as Row;
    row.qty = 1;
    row.qtyEl = h('span', 'stepper-value', null, '1');
    row.info = h('div', 'muted small');
    // Shift-click steps by 5.
    row.minus = button('−', 'ui-btn is-sm btn-step', (e) => { row.qty = Math.max(1, row.qty - (e.shiftKey ? 5 : 1)); this.refresh(); }, { 'aria-label': 'Less', title: 'Shift-click: −5' });
    row.plus = button('+', 'ui-btn is-sm btn-step', (e) => { row.qty += e.shiftKey ? 5 : 1; this.refresh(); }, { 'aria-label': 'More', title: 'Shift-click: +5' });
    row.action = button(label, 'ui-btn is-sm is-primary trade-act', onAct);
    row.el = h('div', 'trade-row', null,
      h('div', 'stepper', null, row.minus, row.qtyEl, row.plus),
      row.action);
    return row;
  }

  private setTab(t: 'buy' | 'sell' | 'prizes'): void {
    this.tab = t;
    toggleClass(this.tabBuy, 'active', t === 'buy');
    toggleClass(this.tabSell, 'active', t === 'sell');
    toggleClass(this.tabPrizes, 'active', t === 'prizes');
    this.buyPane.hidden = t !== 'buy';
    this.sellPane.hidden = t !== 'sell';
    this.prizePane.hidden = t !== 'prizes';
    this.confirming = null; this.prizeKey = '';
    this.refresh();
  }

  private prizes(): PrizeShip[] { return this.store.profile?.prizeShips ?? []; }

  private sellPrize(p: PrizeShip): void {
    if (!this.merchantId) return;
    this.net.send({ t: 'sell_prize', merchantId: this.merchantId, prizeId: p.id });
    this.confirming = null; this.prizeKey = '';
  }

  /** Captured ships: type, name and the merchant's offer; Sell asks once more before anything is sent. */
  private renderPrizes(): void {
    const list = this.prizes();
    if (this.confirming && !list.some(p => p.id === this.confirming)) this.confirming = null;
    const key = list.map(p => p.id).join('|') + '#' + (this.confirming ?? '');
    if (key === this.prizeKey) return;
    this.prizeKey = key;
    if (!list.length) {
      this.prizeList.replaceChildren(h('p', 'muted small', null, 'No captured ships. Stop the SABOTAGE needle dead centre (the gold mark) to seize an enemy ship.'));
      return;
    }
    this.prizeList.replaceChildren(...list.map(p => {
      const cls = SHIP_CLASSES[p.shipClass];
      const [lo, hi] = PRIZE_VALUE[p.shipClass];
      const info = h('div', 'trade-item', null,
        h('span', 'trade-item-name', null, `${cls?.displayName ?? p.shipClass} “${p.name}”`),
        h('span', 'trade-price', null, `Offer: ${fmtInt(p.offer)}g`));
      const desc = h('div', 'trade-desc muted small', null, `${cls?.role ?? 'Ship'} · ${cls?.length ?? '?'} m · merchants pay ${lo}–${hi}g for this type`);
      const actions = this.confirming === p.id
        ? h('div', 'trade-row', null,
          h('span', 'small', null, `Sell the ${cls?.displayName ?? 'ship'} for ${fmtInt(p.offer)} gold?`),
          button('Cancel', 'ui-btn is-sm', () => { this.confirming = null; this.prizeKey = ''; this.refresh(); }),
          button(`Confirm · ${fmtInt(p.offer)}g`, 'ui-btn is-sm is-primary trade-act', () => this.sellPrize(p)))
        : h('div', 'trade-row', null,
          button(`Sell · ${fmtInt(p.offer)}g`, 'ui-btn is-sm is-primary trade-act', () => { this.confirming = p.id; this.prizeKey = ''; this.refresh(); }));
      return h('div', 'trade-prize', { 'data-prize': p.id }, info, desc, actions);
    }));
  }

  setOpen(open: boolean): void {
    if (open && !this.merchantId) return;
    this.open = open;
    this.el.hidden = !open;
    if (open) this.refresh();
  }

  toggle(): void { this.setOpen(!this.open); }

  private buy(item: MerchantItem): void {
    const row = this.buyRows.get(item)!;
    if (!this.merchantId) return;
    this.net.send({ t: 'trade', merchantId: this.merchantId, op: 'buy', item, qty: row.qty });
  }

  private sell(kind: CargoKind): void {
    const row = this.sellRows.get(kind)!;
    if (!this.merchantId || !this.ship) return;
    const qty = Math.min(row.qty, this.ship.cargo[kind]);
    if (qty <= 0) return;
    this.net.send({ t: 'trade', merchantId: this.merchantId, op: 'sell', item: kind, qty });
  }

  /** Called on every store update while at sea. Handles auto open/close on merchant proximity. */
  update(): void {
    const you = this.store.mode === 'sea' ? this.store.snapshot?.you ?? null : null;
    const near = you?.nearMerchantId ?? null;
    if (near !== this.merchantId) {
      const wasNear = this.merchantId !== null;
      this.merchantId = near;
      if (near && !wasNear) this.setOpen(true);       // came into range → open automatically
      else if (!near) this.setOpen(false);            // left range → close
    }
    this.ship = you?.ship ?? null;
    if (this.open) this.refresh();
  }

  private refresh(): void {
    const ship = this.ship;
    if (!ship) return;
    const purse = Math.floor(ship.purse);
    setText(this.purseEl, fmtInt(purse));
    const m = this.store.snapshot?.merchants.find((x) => x.id === this.merchantId);
    const label = marketLabel(this.merchantId, this.store.snapshot?.you?.dock?.village);
    setText(this.titleName, label.title);
    this.el.setAttribute('aria-label', label.title);
    setText(this.relocEl, label.village ? 'moored at the pier' : m && Number.isFinite(m.relocatesIn) ? `moves in ${fmtDuration(m.relocatesIn)}` : '');
    const nPrizes = this.prizes().length;
    setText(this.tabPrizes, nPrizes ? `Captured ships (${nPrizes})` : 'Captured ships');
    // The village market keeps day, twilight, night and storm rates (shared marketRates); a merchant ship never changes.
    const rates = ratesFor(this.merchantId);
    this.ratesEl.hidden = !label.village;
    if (label.village) setText(this.ratesEl, [rates.label, ratesNote(rates)].filter(Boolean).join(' · '));
    if (this.tab === 'prizes') { this.renderPrizes(); return; }

    if (this.tab === 'buy') {
      for (const item of BUY_ITEMS) {
        const row = this.buyRows.get(item)!;
        const price = MERCHANT_PRICES[item].price;
        const max = maxAffordable(price, rates, purse, MERCHANT_PRICES[item].stock);
        row.qty = Math.max(1, Math.min(row.qty, max));
        setText(row.qtyEl, row.qty);
        const cost = displayBuyCost(price, row.qty, rates);
        const unit = this.buyPrice.get(item);
        if (unit) setText(unit, `${displayBuyCost(price, 1, rates)}g each`);
        setText(row.action, `Buy · ${fmtInt(cost)}g`);
        setDisabled(row.action, cost > purse);
        row.action.title = cost > purse ? 'Not enough gold in the purse' : '';
        setDisabled(row.minus, row.qty <= 1);
        setDisabled(row.plus, row.qty >= max);
        if (item === 'repair_kit') setText(row.info, `Aboard: ${ship.repairKits ?? 0} kit${ship.repairKits === 1 ? '' : 's'}`);
        else if (item === 'materials') setText(row.info, `In hold: ${ship.cargo.materials}`);
      }
    } else {
      for (const kind of CARGO_KINDS) {
        const row = this.sellRows.get(kind)!;
        const have = ship.cargo[kind];
        row.qty = Math.max(1, Math.min(row.qty, Math.max(1, have)));
        setText(row.qtyEl, row.qty);
        setText(row.info, have > 0 ? `In hold: ${have}` : 'None in the hold');
        setText(row.action, have > 0 ? `Sell · ${fmtInt(displaySellValue(merchantSellValue(kind, Math.min(row.qty, have)), rates))}g` : 'Sell');
        const unit = this.sellPrice.get(kind);
        if (unit) setText(unit, `${displaySellValue(merchantSellValue(kind, 1), rates)}g each`);
        setDisabled(row.action, have <= 0);
        setDisabled(row.minus, row.qty <= 1);
        setDisabled(row.plus, row.qty >= have);
        toggleClass(row.el, 'empty-row', have <= 0);
      }
    }
  }
}
