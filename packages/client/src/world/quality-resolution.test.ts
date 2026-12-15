import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAX_PIXEL_RATIO, QualityManager, pixelRatioFor } from './quality';

describe('pixel ratio', () => {
  it('caps a 2x screen at the ceiling, leaves 1x screens alone and keeps the High preset at 2', () => {
    expect(pixelRatioFor(2, 2, 1)).toBe(DEFAULT_MAX_PIXEL_RATIO);
    expect(pixelRatioFor(2, 3, 1)).toBe(DEFAULT_MAX_PIXEL_RATIO);
    expect(pixelRatioFor(2, 1, 1)).toBe(1);
    expect(pixelRatioFor(2, 2, 1, 2)).toBe(2);              // `?pr=2` restores the full ratio
    expect(new QualityManager().preset.pixelRatio).toBe(2);   // the High preset itself is untouched
  });
  it('lets the adaptive scale trim every screen (it used to do nothing below a 2x ratio)', () => {
    expect(pixelRatioFor(2, 1, 0.75)).toBeCloseTo(0.75);
    expect(pixelRatioFor(2, 1.25, 0.75)).toBeCloseTo(0.9375);
    expect(pixelRatioFor(2, 2, 0.75)).toBeCloseTo(1.125);
  });
});

describe('adaptive quality', () => {
  afterEach(() => vi.unstubAllGlobals());
  const feed = (q: QualityManager, fps: number, secs: number) => { for (let i = 0; i < fps * secs; i++) q.sample(1 / fps); };
  it('trims resolution first, then the shadow map, and restores in the reverse order', () => {
    vi.stubGlobal('document', { hidden: false });
    const q = new QualityManager(); const tiers: number[] = []; q.onShadowTier(t => tiers.push(t));
    feed(q, 20, 6);   // warm-up
    for (let i = 0; i < 12 && q.resolutionScale > 0.75; i++) feed(q, 20, 8);
    expect(q.resolutionScale).toBe(0.75); expect(q.shadowTier).toBe(0);
    feed(q, 20, 8);
    expect(q.shadowTier).toBe(1); expect(tiers).toEqual([1]);
    feed(q, 60, 8); feed(q, 60, 8);
    expect(q.shadowTier).toBe(0); expect(tiers).toEqual([1, 0]);
    for (let i = 0; i < 12; i++) feed(q, 60, 8);
    expect(q.resolutionScale).toBe(1);
  });
});
