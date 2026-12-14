import { describe, expect, it } from 'vitest';
import { MERCHANT_PRICES, composeAtmosphere, marketRates, merchantSellValue } from '@ahoy/shared';
import { displayBuyCost, displaySellValue, maxAffordable, ratesFor, ratesNote } from './trade';

const day = composeAtmosphere(0.5, 0, 0), night = composeAtmosphere(0, 0, 0), storm = composeAtmosphere(0.5, 3, 0);

describe('village market rates in the trade window', () => {
  it('leaves merchant ships on the plain rates and gives the village market the sky\'s rates', () => {
    expect(ratesFor('m1', night)).toEqual({ buy: 1, sell: 1, label: '' });
    expect(ratesFor(null, night)).toEqual({ buy: 1, sell: 1, label: '' });
    expect(ratesFor('dock_saltborn_cay', day)).toEqual(marketRates(day));
    expect(ratesFor('dock_saltborn_cay', night).buy).toBe(1.25);
    expect(ratesFor('dock_saltborn_cay', storm).sell).toBe(0.7);
  });
  it('shows exactly what the server charges and pays: ceil(qty*price*buy) and floor(value*sell)', () => {
    for (const item of Object.keys(MERCHANT_PRICES) as (keyof typeof MERCHANT_PRICES)[]) for (const rates of [marketRates(day), marketRates(night), marketRates(storm)]) for (const qty of [1, 2, 7]) {
      const price = MERCHANT_PRICES[item].price;
      expect(displayBuyCost(price, qty, rates)).toBe(Math.ceil(qty * price * rates.buy - 1e-9));
    }
    expect(displayBuyCost(10, 2, { buy: 1.25 })).toBe(25);
    expect(displayBuyCost(10, 3, { buy: 1.1 })).toBe(33);
    expect(displayBuyCost(10, 1, { buy: 1.01 })).toBe(11);
    expect(displaySellValue(100, { sell: 0.8 })).toBe(80);
    expect(displaySellValue(99, { sell: 0.7 })).toBe(69);
    expect(displaySellValue(merchantSellValue('fish', 4), { sell: 1 })).toBe(merchantSellValue('fish', 4));
  });
  it('caps how many you can buy by the purse at the night price, within stock', () => {
    const r = marketRates(night);
    const n = maxAffordable(10, r, 100, 50);
    expect(displayBuyCost(10, n, r)).toBeLessThanOrEqual(100);
    expect(displayBuyCost(10, n + 1, r)).toBeGreaterThan(100);
    expect(maxAffordable(10, { buy: 1 }, 100, 5)).toBe(5);
    expect(maxAffordable(10, { buy: 1 }, 0, 5)).toBe(1);
  });
  it('describes the rates and says nothing when they are plain', () => {
    expect(ratesNote(marketRates(night))).toBe('buy +25% · sell −20%');
    expect(ratesNote(marketRates(storm))).toBe('buy +35% · sell −30%');
    expect(ratesNote(marketRates(day))).toBe('');
  });
});
