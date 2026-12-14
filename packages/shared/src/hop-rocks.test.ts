import { describe, expect, it } from 'vitest';
import { ISLANDS } from './islands.js';
import { islandLayout, pushOutOfStructures, lowRockAhead, HOP_MAX_H } from './settlements.js';
import { rockSolidR } from './island-scatter.js';

describe('low rocks are hopped, not walls', () => {
  const rocks = ISLANDS.flatMap(d => islandLayout(d).rocks).filter(k => k.solid);
  const low = rocks.find(k => k.h <= HOP_MAX_H), tall = rocks.find(k => k.h > HOP_MAX_H + 0.2);
  it('the world has both kinds', () => { expect(low).toBeDefined(); expect(tall).toBeDefined(); });
  it('a walker is not pushed out of a low rock but is out of a tall one', () => {
    const l = low!, t = tall!;
    expect(pushOutOfStructures(l.x, l.z, 0.3).blocked && pushOutOfStructures(l.x, l.z, 0.3).x === l.x).toBe(false);
    expect(pushOutOfStructures(t.x, t.z, 0.3).blocked).toBe(true);
  });
  it('lowRockAhead sees a low rock in front, not behind or off to the side', () => {
    const l = low!, r = rockSolidR(l);
    expect(lowRockAhead(l.x - r - 0.8, l.z, 1, 0, 1.5)).not.toBeNull();
    expect(lowRockAhead(l.x - r - 0.8, l.z, -1, 0, 1.5)).toBeNull();
    expect(lowRockAhead(l.x - r - 0.8, l.z + r + 3, 1, 0, 1.5)?.h ?? 0).toBeLessThanOrEqual(HOP_MAX_H);
  });
});
