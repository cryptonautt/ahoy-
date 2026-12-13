import { describe, expect, it } from 'vitest';
import { buyRows, sellRows, upgradeRows, type ShopSnapshot } from './shop-model.js';

const snap = (o: Partial<ShopSnapshot> = {}): ShopSnapshot => ({ merchantId: 'merch_saltborn', lines: [], upgradeCeiling: 2, gold: 500, materials: 50, items: {}, weaponTiers: {}, ...o });
const facts = { level: 3, reputation: 0, flags: [] as string[] };

describe('shop view model', () => {
  it('buy rows explain why a line is disabled', () => {
    const r = buyRows(snap({ gold: 5, lines: [{ item: 'healing_tonic', price: 14, remaining: 3 }, { item: 'ration', price: 5, remaining: 0 }, { item: 'recipe_cutlass_t2', price: 150, remaining: -1 }], items: { recipe_cutlass_t2: 1 } }));
    expect(r[0]).toMatchObject({ canBuy: false, why: 'Not enough gold' });
    expect(r[1]).toMatchObject({ canBuy: false, why: 'Sold out' });
    expect(r[2]).toMatchObject({ canBuy: false, why: 'Already owned', remaining: null });
    expect(buyRows(snap({ lines: [{ item: 'ration', price: 5, remaining: 9 }] }))[0].canBuy).toBe(true);
  });
  it('quest items are listed but locked with a warning; unwanted goods are marked', () => {
    const r = sellRows(snap({ items: { ship_rudder_pin: 1, crab_shell: 2, obsidian_shard: 1, recipe_cutlass_t2: 1 } }));
    expect(r.find(x => x.item === 'ship_rudder_pin')).toMatchObject({ state: 'protected', note: 'Quest item: cannot be sold' });
    expect(r.find(x => x.item === 'crab_shell')).toMatchObject({ state: 'sellable' });
    expect(r.find(x => x.item === 'recipe_cutlass_t2')).toBeUndefined();
    expect(r[r.length - 1].state).toBe('protected');
  });
  it('upgrade rows follow the server rules: recipe, materials, smith ceiling', () => {
    const base = snap({ weaponTiers: { cutlass: 1, deagle: 4 }, items: { scrap_iron: 4 } });
    const [cut, dea] = upgradeRows(base, facts);
    expect(cut).toMatchObject({ to: 'cutlass_t2', canUpgrade: false, why: 'missing recipe' });
    expect(dea).toMatchObject({ to: null, why: 'Fully upgraded' });
    const ready = upgradeRows(snap({ weaponTiers: { cutlass: 1 }, items: { scrap_iron: 4, recipe_cutlass_t2: 1 } }), facts)[0];
    expect(ready.canUpgrade).toBe(true);
    expect(ready.cost?.items[0]).toMatchObject({ item: 'scrap_iron', qty: 4, have: 4 });
    expect(upgradeRows(snap({ weaponTiers: { cutlass: 2 }, items: { recipe_cutlass_t3: 1, tempered_steel: 3 } }), facts)[0].why).toBe('this smith cannot work that tier');
  });
});
