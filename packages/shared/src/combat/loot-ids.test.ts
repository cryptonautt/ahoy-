import { describe, expect, it } from 'vitest';
import { LOOT_BY_ID } from '../islands-mod/items.js';
import { ENEMIES } from './enemies.js';

describe('enemy loot table ids', () => {
  it('every archetype default drops from a table that exists', () => {
    for (const e of Object.values(ENEMIES)) expect(LOOT_BY_ID.has(e.lootTable), `${e.id} -> ${e.lootTable}`).toBe(true);
    for (const e of Object.values(ENEMIES)) expect(LOOT_BY_ID.get(e.lootTable)!.source).toBe('enemy');
  });
});
