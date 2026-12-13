// Spec §3 SABOTAGE meter drawing and spec §1 shark banner text (pure helpers of ui/sabotage.ts).
import { describe, expect, it } from 'vitest';
import { SHARK, heistMeter, heistZoneAt } from '@ahoy/shared';
import { lootText, meterBands, sharkBanner } from './sabotage';

describe('sabotage meter bands', () => {
  it('covers the whole bar red-orange-yellow-green-yellow-orange-red and matches the server judging', () => {
    for (const cls of ['light_skiff', 'storm_brig', 'sovereign'] as const) for (const seed of [0, 0.37, 0.99]) {
      const m = heistMeter(cls, 4, 0.8, seed);
      const bands = meterBands(m);
      expect(bands[0].from).toBe(0);
      expect(bands.at(-1)!.to).toBe(1);
      for (let i = 1; i < bands.length; i++) expect(bands[i].from).toBeCloseTo(bands[i - 1].to);
      expect(bands.map(b => b.zone)).toEqual(['red', 'orange', 'yellow', 'green', 'yellow', 'orange', 'red']);
      // Each band's midpoint is judged as that band by the server rule.
      for (const b of bands) expect(heistZoneAt(m, (b.from + b.to) / 2)).toBe(b.zone);
    }
  });
});

describe('shark banner', () => {
  it('is silent at first, counts down, then warns of the circling shark and the attack', () => {
    expect(sharkBanner(0)).toBeNull();
    expect(sharkBanner(SHARK.warnSec - 11)).toBeNull();
    expect(sharkBanner(SHARK.warnSec - 5)).toEqual({ level: 'soon', text: 'Sharks in 5s – get back aboard (R)' });
    expect(sharkBanner(SHARK.warnSec + 1)?.level).toBe('circling');
    expect(sharkBanner(SHARK.warnSec + 1)?.text).toContain(`${Math.ceil(SHARK.attackSec + SHARK.chargeSec - SHARK.warnSec - 1)}s`);
    expect(sharkBanner(SHARK.attackSec + 1)).toEqual({ level: 'attack', text: 'SHARK ATTACK!' });
  });
});

describe('loot text', () => {
  it('lists the most valuable loot first, then gold', () => {
    expect(lootText({ fish: 2, treasure: 2, trade_goods: 1 }, 70)).toBe('2 Treasure, 1 Trade goods, 2 Fish, +70 gold');
    expect(lootText(undefined, 0)).toBe('nothing');
  });
});

describe('perfect-centre mark', () => {
  it('is drawn exactly where the server judges a perfect stop, inside the green band', async () => {
    const { heistIsPerfect } = await import('@ahoy/shared');
    const { perfectBand } = await import('./sabotage');
    for (const cls of ['light_skiff', 'coastal_cutter', 'sovereign'] as const) for (const guards of [0, 6, 12]) {
      const m = heistMeter(cls, guards, 0.9, 0.62);
      const pb = perfectBand(m), green = meterBands(m).find(b => b.zone === 'green')!;
      expect(pb.from).toBeGreaterThan(green.from); expect(pb.to).toBeLessThan(green.to);
      expect(heistIsPerfect(m, (pb.from + pb.to) / 2)).toBe(true);
      expect(heistIsPerfect(m, pb.from + 1e-6)).toBe(true);
      expect(heistIsPerfect(m, pb.from - 1e-3)).toBe(false);
    }
  });
});
