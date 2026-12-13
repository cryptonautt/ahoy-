import { describe, expect, it } from 'vitest';
import { ISLANDS, islandLayout, villageOf } from '@ahoy/shared';
import { arrivalText, nextArrival } from './settlements';

describe('settlement arrival', () => {
  it('announces a village once on entering, stays quiet while inside, and announces again after leaving', () => {
    const v = villageOf('saltborn_cay')!;
    let r = nextArrival(null, v.x, v.z);
    expect(r.announce?.id).toBe(v.id);
    expect(r.id).toBe(v.id);
    r = nextArrival(r.id, v.x + 3, v.z + 2);
    expect(r.announce).toBeNull();
    expect(r.id).toBe(v.id);
    r = nextArrival(r.id, 0, 0);
    expect(r).toEqual({ id: null, announce: null });
    expect(nextArrival(r.id, v.x, v.z).announce?.id).toBe(v.id);
  });
  it('announces a hamlet by name, and moving from one settlement to another announces the new one', () => {
    const lay = islandLayout(ISLANDS[0]);
    const [village, hamlet] = lay.settlements;
    const r = nextArrival(village.id, hamlet.x, hamlet.z);
    expect(r.announce?.id).toBe(hamlet.id);
    expect(arrivalText(hamlet)).toContain(hamlet.name);
    expect(arrivalText(hamlet)).toMatch(/small settlement/);
    expect(arrivalText(village)).toContain(village.name);
    expect(arrivalText(village)).toMatch(/village/);
  });
  it('says nothing on open ground', () => {
    expect(nextArrival(null, 0, 0)).toEqual({ id: null, announce: null });
  });
});
