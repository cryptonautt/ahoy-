// Merchant trade window (GDD §8.3, §15.4). Buy supplies with purse gold; sell cargo at merchant rates.
import {
  CARGO_KINDS, MERCHANT_PRICES, MERCHANT_SELL_MULT, merchantSellValue,
  type CargoKind, type MerchantItem, type ShipPrivate,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { button, fmtDuration, fmtInt, h, html, setDisabled, setText, toggleClass } from './dom';
import { CARGO_LABEL, ICONS, MERCHANT_ITEM_LABEL } from './content';

const BUY_ITEMS = Object.keys(MERCHANT_PRICES) as MerchantItem[];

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
  private tab: 'buy' | 'sell' = 'buy';
  private merchantId: string | null = null;
  private purseEl: HTMLElement;
  private relocEl: HTMLElement;
  private tabBuy: HTMLButtonElement;
  private tabSell: HTMLButtonElement;
  private buyPane: HTMLElement;
  private sellPane: HTMLElement;
  private buyRows = new Map<MerchantItem, Row>();
  private sellRows = new Map<CargoKind, Row>();
  private ship: ShipPrivate | null = null;

  constructor(private store: Store, private net: Connection) {
    this.purseEl = h('strong', 'trade-purse-value', null, '0');
    this.relocEl = h('span', 'muted small');
    this.tabBuy = button('Buy', 'tab', () => this.setTab('buy'));
    this.tabSell = button('Sell', 'tab', () => this.setTab('sell'));

    this.buyPane = h('div', 'trade-pane');
    for (const item of BUY_ITEMS) {
      const p = MERCHANT_PRICES[item];
      const row = this.makeRow(() => this.buy(item), 'Buy');
      row.el.dataset.item = item;
      row.el.prepend(h('div', 'trade-item', null,
        h('span', 'trade-item-name', null, MERCHANT_ITEM_LABEL[item]?.label ?? item),
        h('span', 'trade-price', null, `${p.price}g each`)));
      row.el.append(h('div', 'trade-desc muted small', null, MERCHANT_ITEM_LABEL[item]?.desc ?? ''));
      // Spec §2: how many repair supplies are already aboard.
      if (item === 'repair_kit' || item === 'materials') { row.info.className = 'trade-desc muted small trade-aboard'; row.el.append(row.info); }
      this.buyRows.set(item, row);
      this.buyPane.append(row.el);
    }
    this.sellPane = h('div', 'trade-pane');
    for (const kind of CARGO_KINDS) {
      const row = this.makeRow(() => this.sell(kind), 'Sell');
      row.el.prepend(h('div', 'trade-item', null,
        h('span', 'trade-item-name', null, CARGO_LABEL[kind]),
        h('span', 'trade-price', null, `${merchantSellValue(kind, 1)}g each`)));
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
        h('span', 'panel-title', null, html(ICONS.coin), ' Merchant'),
        this.relocEl,
        closeBtn),
      h('div', 'trade-purse', null, 'Ship’s purse: ', this.purseEl, ' gold'),
      h('div', 'tabs', null, this.tabBuy, this.tabSell),
      this.buyPane, this.sellPane,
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

  private setTab(t: 'buy' | 'sell'): void {
    this.tab = t;
    toggleClass(this.tabBuy, 'active', t === 'buy');
    toggleClass(this.tabSell, 'active', t === 'sell');
    this.buyPane.hidden = t !== 'buy';
    this.sellPane.hidden = t !== 'sell';
    this.refresh();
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
    setText(this.relocEl, m ? `moves in ${fmtDuration(m.relocatesIn)}` : '');

    if (this.tab === 'buy') {
      for (const item of BUY_ITEMS) {
        const row = this.buyRows.get(item)!;
        const price = MERCHANT_PRICES[item].price;
        const max = Math.max(1, Math.min(MERCHANT_PRICES[item].stock, Math.floor(purse / price)));
        row.qty = Math.max(1, Math.min(row.qty, max));
        setText(row.qtyEl, row.qty);
        const cost = row.qty * price;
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
        setText(row.action, have > 0 ? `Sell · ${fmtInt(merchantSellValue(kind, Math.min(row.qty, have)))}g` : 'Sell');
        setDisabled(row.action, have <= 0);
        setDisabled(row.minus, row.qty <= 1);
        setDisabled(row.plus, row.qty >= have);
        toggleClass(row.el, 'empty-row', have <= 0);
      }
    }
  }
}
