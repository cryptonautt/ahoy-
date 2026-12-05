// View model for the merchant panel: pure, so it is unit-tested without a DOM. It reuses the SAME rules the server runs
// (sellPrice / upgradeWeapon), so what the panel enables is what the server will accept; the server still has the last word.
import { emptyLandProgress, WEAPON_FAMILIES, weaponId, type ItemId, type WeaponFamily, type WeaponTier } from '../mod/contract.js';
import { ITEM_BY_ID } from './items.js';
import { UPGRADE_COSTS, merchantById, sellPrice, upgradeWeapon, type MerchantDef } from './merchants.js';
import type { ShopLineView } from './protocol.js';

export interface ShopSnapshot {
  merchantId: string; lines: ShopLineView[]; upgradeCeiling: number;
  gold: number; materials: number; items: Record<ItemId, number>; weaponTiers: Partial<Record<WeaponFamily, WeaponTier>>;
}
export interface PlayerFacts { level: number; reputation: number; flags: readonly string[] }

export interface BuyRow { item: ItemId; name: string; desc: string; price: number; remaining: number | null; owned: number; canBuy: boolean; why?: string }
export interface SellRow { item: ItemId; name: string; qty: number; unit: number; state: 'sellable' | 'protected' | 'not_bought'; note?: string }
export interface UpgradeRow {
  family: WeaponFamily; from: WeaponId; to: WeaponId | null; cost: { gold: number; materials: number; items: { item: ItemId; name: string; qty: number; have: number }[] } | null;
  canUpgrade: boolean; why?: string;
}
type WeaponId = string;

export function buyRows(s: ShopSnapshot): BuyRow[] {
  return s.lines.map(l => {
    const d = ITEM_BY_ID.get(l.item);
    const owned = s.items[l.item] ?? 0;
    const unique = !!d && d.stack === 1;
    let why: string | undefined;
    if (!d) why = 'Unknown item';
    else if (unique && owned >= 1) why = 'Already owned';
    else if (l.remaining === 0) why = 'Sold out';
    else if (s.gold < l.price) why = 'Not enough gold';
    else if (owned >= d.stack) why = 'Stack full';
    return { item: l.item, name: d?.name ?? l.item, desc: d?.desc ?? '', price: l.price, remaining: l.remaining < 0 ? null : l.remaining, owned, canBuy: !why, why };
  });
}

/** Everything the player carries that has a shop meaning; quest items are listed but locked with a clear reason (spec §20.2). */
export function sellRows(s: ShopSnapshot): SellRow[] {
  const m = merchantById(s.merchantId);
  const rows: SellRow[] = [];
  for (const [item, qty] of Object.entries(s.items)) {
    if (qty <= 0) continue;
    const d = ITEM_BY_ID.get(item);
    if (!d || d.category === 'weapon') continue;
    if (d.protected) { rows.push({ item, name: d.name, qty, unit: 0, state: 'protected', note: 'Quest item: cannot be sold' }); continue; }
    const unit = m ? sellPrice(m, item) : 0;
    if (d.category === 'blueprint') continue; // permanent unlocks are not goods
    rows.push(unit > 0 ? { item, name: d.name, qty, unit, state: 'sellable' } : { item, name: d.name, qty, unit: 0, state: 'not_bought', note: 'This merchant does not buy it' });
  }
  const rank = { sellable: 0, not_bought: 1, protected: 2 } as const;
  return rows.sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name));
}

export function upgradeRows(s: ShopSnapshot, f: PlayerFacts): UpgradeRow[] {
  const m: MerchantDef | undefined = merchantById(s.merchantId);
  const out: UpgradeRow[] = [];
  for (const family of WEAPON_FAMILIES) {
    const tier = s.weaponTiers[family];
    if (!tier) continue;
    const from = weaponId(family, tier);
    if (tier >= 4) { out.push({ family, from, to: null, cost: null, canUpgrade: false, why: 'Fully upgraded' }); continue; }
    const to = (tier + 1) as 2 | 3 | 4;
    const c = UPGRADE_COSTS[to];
    const cost = { gold: c.gold, materials: c.materials, items: c.items.map(i => ({ item: i.item, name: ITEM_BY_ID.get(i.item)?.name ?? i.item, qty: i.qty, have: s.items[i.item] ?? 0 })) };
    const land = { ...emptyLandProgress(), items: s.items, weaponTiers: s.weaponTiers, flags: [...f.flags] };
    const r = m ? upgradeWeapon(m, family, { gold: s.gold, materials: s.materials, level: f.level, reputation: f.reputation, land }) : { ok: false as const, reason: 'no merchant' };
    out.push({ family, from, to: weaponId(family, to), cost, canUpgrade: r.ok, why: r.ok ? undefined : r.reason });
  }
  return out;
}
