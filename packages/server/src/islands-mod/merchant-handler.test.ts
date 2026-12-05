import { describe, expect, it } from 'vitest';
import { emptyLandProgress } from '@ahoy/shared';
import { handleMerchantMsg, type PlayerFacts, type StockState } from './merchant-handler.js';

const facts = (o: Partial<PlayerFacts> = {}): PlayerFacts => ({ gold: 100, materials: 0, level: 1, reputation: 0, land: emptyLandProgress(), nearIsland: 'saltborn_cay', ...o });

describe('merchant handler', () => {
  it('refuses when away from the island or merchant unknown', () => {
    const s: StockState = new Map();
    expect(handleMerchantMsg({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'ration', qty: 1 }, facts({ nearIsland: null }), s).reply).toMatchObject({ ok: false });
    expect(handleMerchantMsg({ t: 'isl_buy', merchantId: 'x', item: 'ration', qty: 1 }, facts(), s).reply).toMatchObject({ ok: false });
  });
  it('shared stock depletes and a player cannot double-spend', () => {
    const s: StockState = new Map();
    let p = facts({ gold: 1000 });
    const r = handleMerchantMsg({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'healing_tonic', qty: 6 }, p, s);
    expect(r.reply).toMatchObject({ ok: true }); p = r.facts;
    expect(handleMerchantMsg({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'healing_tonic', qty: 1 }, p, s).reply).toMatchObject({ ok: false, reason: 'out of stock' });
    expect(p.gold).toBe(1000 - 6 * 14);
  });
  it('shop view hides locked lines', () => {
    const r = handleMerchantMsg({ t: 'isl_shop_open', merchantId: 'merch_saltborn' }, facts(), new Map());
    expect(r.reply.t === 'isl_shop' && r.reply.lines.map(l => l.item)).not.toContain('scrap_iron');
  });
  it('recipes do not deplete shared stock', () => {
    const s: StockState = new Map();
    const r = handleMerchantMsg({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'recipe_dagger_t2', qty: 1 }, facts({ gold: 1000, level: 3 }), s);
    expect(r.reply).toMatchObject({ ok: true });
    expect(s.get('merch_saltborn')?.has('recipe_dagger_t2') ?? false).toBe(false);
    expect(handleMerchantMsg({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'recipe_dagger_t2', qty: 1 }, facts({ gold: 1000, level: 3 }), s).reply).toMatchObject({ ok: true });
  });
});
