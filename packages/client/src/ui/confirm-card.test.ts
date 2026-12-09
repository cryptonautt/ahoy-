import { describe, expect, it } from 'vitest';
import { confirmCardView } from './confirm-card';

describe('confirmCardView', () => {
  const base = { title: 'Buy bait?', onConfirm: () => {} };
  it('uses ✓/✗ labels', () => {
    const v = confirmCardView(base);
    expect(v.confirmLabel).toContain('✓');
    expect(v.cancelLabel).toContain('✗');
  });
  it('formats a cost and a gain price', () => {
    expect(confirmCardView({ ...base, price: { amount: 12 } }).priceLabel).toBe('12 gold');
    expect(confirmCardView({ ...base, price: { amount: 30, kind: 'gain' } })).toMatchObject({ priceLabel: '+30 gold', priceKind: 'gain' });
    expect(confirmCardView({ ...base, price: { amount: 3, unit: 'shards' } }).priceLabel).toBe('3 shards');
  });
  it('hides the price for zero, negative or non-finite amounts', () => {
    for (const amount of [0, -5, NaN, Infinity]) expect(confirmCardView({ ...base, price: { amount } }).priceLabel).toBeNull();
    expect(confirmCardView(base).priceLabel).toBeNull();
  });
  it('drops blank info lines and trims the item label', () => {
    const v = confirmCardView({ ...base, info: ['Rest until morning.', '  ', ''], itemLabel: '  Fish x3 ' });
    expect(v.info).toEqual(['Rest until morning.']);
    expect(v.itemLabel).toBe('Fish x3');
    expect(confirmCardView({ ...base, itemLabel: ' ' }).itemLabel).toBeNull();
  });
});
