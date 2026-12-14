import { describe, expect, it } from 'vitest';
import { LandStore } from './land-store.js';

describe('LandStore', () => {
  it('grants a reward once only', () => {
    const s = new LandStore();
    const r = { items: [{ item: 'scrap_iron', qty: 3 }], flags: ['f1'] };
    expect(s.grant('p', 'q1', r).ok).toBe(true);
    expect(s.grant('p', 'q1', r)).toEqual({ ok: false, reason: 'duplicate' });
    expect(s.itemCount('p', 'scrap_iron')).toBe(3);
  });
  it('rejects invalid quantities without partial apply', () => {
    const s = new LandStore();
    expect(s.grant('p', 'q', { items: [{ item: 'a', qty: 1 }, { item: 'b', qty: -1 }] }).ok).toBe(false);
    expect(s.itemCount('p', 'a')).toBe(0);
    expect(s.progress('p').claimedRewards).not.toContain('q');   // (the default-gear mark is the only claim)
  });
  it('spend is all-or-nothing', () => {
    const s = new LandStore();
    s.grant('p', 'g', { items: [{ item: 'a', qty: 2 }] });
    expect(s.spend('p', [{ item: 'a', qty: 2 }, { item: 'b', qty: 1 }])).toBe(false);
    expect(s.itemCount('p', 'a')).toBe(2);
    expect(s.spend('p', [{ item: 'a', qty: 2 }])).toBe(true);
  });
  it('round-trips and tolerates missing or old data', () => {
    const s = new LandStore();
    s.grant('p', 'g', { items: [{ item: 'a', qty: 1 }] }); s.setWorldFlag('w');
    const t = new LandStore(); t.restore(JSON.parse(JSON.stringify(s.snapshot())));
    expect(t.itemCount('p', 'a')).toBe(1); expect(t.hasWorldFlag('w')).toBe(true);
    const u = new LandStore(); u.restore(undefined); u.restore({ version: 2 } as never);
    expect(u.world.flags).toEqual([]);
  });
  it('world flags set once', () => {
    const s = new LandStore();
    expect(s.setWorldFlag('x')).toBe(true); expect(s.setWorldFlag('x')).toBe(false);
  });
});
