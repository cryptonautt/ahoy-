import { describe, expect, it } from 'vitest';
import { emptyLandProgress } from '../mod/contract.js';
import { MERCHANTS, UPGRADE_COSTS, buyItem, merchantById, sellItem, sellPrice, upgradeWeapon, validateMerchantData, visibleStock, type BuyerCtx } from './merchants.js';
import { ISLANDS } from '../islands.js';

const ctx = (o: Partial<BuyerCtx> = {}, land = emptyLandProgress()): BuyerCtx => ({ gold: 1000, materials: 100, level: 1, reputation: 0, land, ...o });
const first = merchantById('merch_saltborn')!;

describe('merchants', () => {
  it('data validates, one merchant per existing island', () => {
    expect(validateMerchantData()).toEqual([]);
    for (const i of ISLANDS) expect(MERCHANTS.some(m => m.islandId === i.id)).toBe(true);
  });
  it('first merchant never shows late-game gear', () => {
    const shown = visibleStock(first, ctx()).map(l => l.item);
    for (const late of ['recipe_cutlass_t3', 'recipe_deagle_t4', 'forge_ember', 'obsidian_shard', 'tempered_steel']) expect(shown).not.toContain(late);
    expect(shown).toContain('ration');
  });
  it('stock scales with progression flags and items', () => {
    const sleepers = merchantById('merch_sleepers')!;
    expect(visibleStock(sleepers, ctx()).map(l => l.item)).not.toContain('tempered_steel');
    const land = { ...emptyLandProgress(), flags: ['flag_wreck_captain_down'] };
    expect(visibleStock(sleepers, ctx({}, land)).map(l => l.item)).toContain('tempered_steel');
  });
  it('buying checks gold, stock, quantity and locks', () => {
    expect(buyItem(first, 'ration', 2, 20, ctx()).ok).toBe(true);
    expect(buyItem(first, 'ration', 2, 1, ctx())).toMatchObject({ ok: false, reason: 'out of stock' });
    expect(buyItem(first, 'ration', 2, 20, ctx({ gold: 1 }))).toMatchObject({ ok: false, reason: 'not enough gold' });
    expect(buyItem(first, 'ration', -1, 20, ctx())).toMatchObject({ ok: false });
    expect(buyItem(first, 'recipe_cutlass_t4', 1, 1, ctx())).toMatchObject({ ok: false, reason: 'not for sale' });
    const r = buyItem(first, 'ration', 3, 20, ctx());
    if (r.ok) { expect(r.value.gold).toBe(1000 - 15); expect(r.value.land.items.ration).toBe(3); expect(r.value.remaining).toBe(17); }
  });
  it('never sells quest items and never lets you sell what you lack', () => {
    const land = { ...emptyLandProgress(), items: { ship_rudder_pin: 1, crab_shell: 2 } };
    expect(sellItem(first, 'ship_rudder_pin', 1, ctx({}, land))).toMatchObject({ ok: false, reason: 'protected item' });
    expect(sellItem(first, 'crab_shell', 3, ctx({}, land))).toMatchObject({ ok: false, reason: 'not enough items' });
    const r = sellItem(first, 'crab_shell', 2, ctx({}, land));
    expect(r.ok && r.value.gold).toBe(1000 + 2 * sellPrice(first, 'crab_shell'));
    expect(r.ok && r.value.land.items.crab_shell).toBeUndefined();
  });
  it('first merchant offers Tier II recipes early (spec 13.2) and recipes are never rationed', () => {
    const early = visibleStock(first, ctx({ level: 3 })).map(l => l.item);
    expect(early).toContain('recipe_cutlass_t2');
    expect(visibleStock(first, ctx({ level: 1 })).map(l => l.item)).not.toContain('recipe_cutlass_t2');
    // remaining 0 (someone else bought the "last" one) still lets this player buy it
    expect(buyItem(first, 'recipe_cutlass_t2', 1, 0, ctx({ level: 3 })).ok).toBe(true);
    const owned = { ...emptyLandProgress(), items: { recipe_cutlass_t2: 1 } };
    expect(buyItem(first, 'recipe_cutlass_t2', 1, 0, ctx({ level: 3 }, owned))).toMatchObject({ reason: 'already owned' });
  });
  it('merchants only buy what they list', () => { expect(sellPrice(merchantById('merch_lonepalm')!, 'crab_shell')).toBe(0); });
  it('upgrades step one tier, consume cost, require blueprint, and respect the smith ceiling', () => {
    const base = { ...emptyLandProgress(), weaponTiers: { cutlass: 1 as const }, equipped: 'cutlass_t1', items: { recipe_cutlass_t2: 1, scrap_iron: 4 } };
    const r = upgradeWeapon(first, 'cutlass', ctx({}, base));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.weapon).toBe('cutlass_t2');
      expect(r.value.land.equipped).toBe('cutlass_t2');
      expect(r.value.gold).toBe(1000 - UPGRADE_COSTS[2].gold);
      expect(r.value.land.items.scrap_iron).toBeUndefined();
      expect(r.value.land.items.recipe_cutlass_t2).toBe(1); // recipes are permanent, not consumed
      const again = upgradeWeapon(first, 'cutlass', ctx({}, r.value.land));
      expect(again).toMatchObject({ ok: false }); // tier III needs a better smith / blueprint
    }
    expect(upgradeWeapon(first, 'cutlass', ctx({}, { ...base, items: { scrap_iron: 4 } }))).toMatchObject({ reason: 'missing recipe' });
    expect(upgradeWeapon(first, 'dagger', ctx({}, base))).toMatchObject({ reason: 'you do not own that weapon' });
  });
  it('tier IV is only reachable at the forge', () => {
    const land = { ...emptyLandProgress(), weaponTiers: { deagle: 3 as const }, flags: ['flag_forge_deagle_t4'], items: { recipe_deagle_t4: 1, tempered_steel: 4, forge_ember: 2 } };
    expect(upgradeWeapon(merchantById('merch_sleepers')!, 'deagle', ctx({}, land))).toMatchObject({ reason: 'this smith cannot work that tier' });
    expect(upgradeWeapon(merchantById('merch_rumour')!, 'deagle', ctx({}, land)).ok).toBe(true);
    expect(upgradeWeapon(merchantById('merch_rumour')!, 'deagle', ctx({}, { ...land, flags: [] }))).toMatchObject({ reason: 'the forge is not lit' });
  });
});
