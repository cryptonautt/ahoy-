// Server-authoritative merchant transactions (spec §21.1). Pure: takes the player's facts, returns the new facts or a refusal.
// Integration (ahoy-2c) loads the profile, calls this, persists the result and sends the reply.
import type { LandProgress } from '@ahoy/shared';
import { buyItem, isUnlimitedLine, merchantById, sellItem, upgradeWeapon, visibleStock, type BuyerCtx } from '@ahoy/shared';
import type { IslandsClientMsg, IslandsServerMsg } from '@ahoy/shared';

export interface PlayerFacts { gold: number; materials: number; level: number; reputation: number; land: LandProgress; /** Player's island (must match merchant). */ nearIsland: string | null }
/** merchant id -> item -> units left (shared, restocked by the caller). */
export type StockState = Map<string, Map<string, number>>;

export function handleMerchantMsg(msg: IslandsClientMsg, p: PlayerFacts, stock: StockState): { reply: IslandsServerMsg; facts: PlayerFacts } {
  const refuse = (reason: string) => ({ reply: { t: 'isl_tx', ok: false, reason } as IslandsServerMsg, facts: p });
  const m = merchantById(msg.merchantId);
  if (!m) return refuse('unknown merchant');
  if (p.nearIsland !== m.islandId) return refuse('too far from the merchant');
  const ctx: BuyerCtx = { gold: p.gold, materials: p.materials, level: p.level, reputation: p.reputation, land: p.land };
  const left = (item: string) => isUnlimitedLine(item) ? Infinity : stock.get(m.id)?.get(item) ?? m.stock.find(l => l.item === item)?.stock ?? 0;
  const wallet = (gold: number, materials: number, land: LandProgress) => ({ gold, materials, items: { ...land.items }, weaponTiers: { ...land.weaponTiers } });
  const done = (gold: number, land: LandProgress, materials = p.materials) =>
    ({ reply: { t: 'isl_tx', ok: true, ...wallet(gold, materials, land) } as IslandsServerMsg, facts: { ...p, gold, materials, land } });
  switch (msg.t) {
    case 'isl_shop_open':
      return { reply: { t: 'isl_shop', merchantId: m.id, upgradeCeiling: m.upgradeCeiling, ...wallet(p.gold, p.materials, p.land), lines: visibleStock(m, ctx).map(l => ({ item: l.item, price: l.price, remaining: isUnlimitedLine(l.item) ? -1 : left(l.item) })) }, facts: p };
    case 'isl_buy': {
      const r = buyItem(m, msg.item, msg.qty, left(msg.item), ctx);
      if (!r.ok) return refuse(r.reason);
      if (!isUnlimitedLine(msg.item)) {
        if (!stock.has(m.id)) stock.set(m.id, new Map());
        stock.get(m.id)!.set(msg.item, r.value.remaining);
      }
      return done(r.value.gold, r.value.land);
    }
    case 'isl_sell': { const r = sellItem(m, msg.item, msg.qty, ctx); return r.ok ? done(r.value.gold, r.value.land) : refuse(r.reason); }
    case 'isl_upgrade': { const r = upgradeWeapon(m, msg.family, ctx); return r.ok ? done(r.value.gold, r.value.land, r.value.materials) : refuse(r.reason); }
  }
}
