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
