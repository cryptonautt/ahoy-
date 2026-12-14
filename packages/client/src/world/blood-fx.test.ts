import { describe, expect, it } from 'vitest';
import { BloodFx } from './blood-fx';

describe('BloodFx', () => {
  it('sprays away from the hit, falls under gravity, expires in ~0.6 s and leaves nothing behind', () => {
    const b = new BloodFx(32, () => 0); b.splash(0, 1.2, 0, 1, 0, 'blood', 12, 3);
    expect(b.active()).toBe(12);
    b.update(0.1);
    const pos = (b.group.children[0] as import('three').Points).geometry.getAttribute('position');
    for (let i = 0; i < 12; i++) expect(pos.getX(i)).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) b.update(1 / 60);
    expect(b.active()).toBe(0); expect((b.group.children[0] as import('three').Points).visible).toBe(false);
    b.dispose();
  });
  it('recycles a full pool and kills droplets that hit the ground early', () => {
    const b = new BloodFx(16, () => 5); b.splash(0, 1, 0, 0, 1, 'ecto', 14, 1); b.splash(0, 1, 0, 0, 1, 'sap', 14, 2);
    expect(b.active()).toBeLessThanOrEqual(16); b.update(0.016); expect(b.active()).toBe(0);   // already below the ground (y 5)
    b.dispose();
  });
});
