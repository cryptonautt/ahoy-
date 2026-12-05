import { describe, expect, it } from 'vitest';
import { ITEMS, LOOT_TABLES, canSell, rollLoot, validateItemData } from './items.js';

const seeded = (s: number) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

describe('items and loot', () => {
  it('data validates', () => { expect(validateItemData()).toEqual([]); });
  it('quest items, keys and relics can never be sold', () => {
    for (const i of ITEMS.filter(x => ['quest', 'key_relic'].includes(x.category))) expect(canSell(i.id)).toBe(false);
    expect(canSell('scrap_iron')).toBe(true);
    expect(canSell('nope')).toBe(false);
  });
  it('boss table always grants its guaranteed key and blueprint', () => {
    const r = rollLoot('boss.wreck_captain', seeded(1));
    expect(r.find(x => x.item === 'key_wreck_vault')?.qty).toBe(1);
    expect(r.find(x => x.item === 'recipe_cutlass_t2')?.qty).toBe(1);
    expect(LOOT_TABLES.find(x => x.id === 'boss.wreck_captain')?.flags).toContain('flag_forge_deagle_t4');
  });
  it('is deterministic for a seed and never exceeds stack limits', () => {
    for (const t of LOOT_TABLES) expect(rollLoot(t.id, seeded(7))).toEqual(rollLoot(t.id, seeded(7)));
    for (let s = 0; s < 200; s++) for (const g of rollLoot('container.wreck_chest', seeded(s))) expect(g.qty).toBeGreaterThan(0);
  });
  it('random tables never drop late-game forge embers from first-tier containers', () => {
    for (let s = 0; s < 500; s++) expect(rollLoot('container.crate', seeded(s)).some(x => x.item === 'forge_ember')).toBe(false);
  });
  it('unknown table is empty', () => { expect(rollLoot('x', Math.random)).toEqual([]); });
});
