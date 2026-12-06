import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS, TOUCH_DEFAULT_QUALITY, presetFor } from '../world/quality';
import { classifyDevice } from './device';
import { keyboardInset } from './viewport';

describe('classifyDevice', () => {
  it('fine pointer is desktop at any size', () => {
    expect(classifyDevice(false, 390)).toBe('desktop');
    expect(classifyDevice(false, 1080)).toBe('desktop');
  });
  it('coarse pointer splits phone / tablet at a 500px short side', () => {
    expect(classifyDevice(true, 360)).toBe('phone');
    expect(classifyDevice(true, 430)).toBe('phone');
    expect(classifyDevice(true, 499)).toBe('phone');
    expect(classifyDevice(true, 500)).toBe('tablet');
    expect(classifyDevice(true, 768)).toBe('tablet');
  });
});

describe('keyboardInset', () => {
  it('is the layout viewport minus the visual viewport and its offset, never negative', () => {
    expect(keyboardInset(844, 844, 0)).toBe(0);
    expect(keyboardInset(844, 508, 0)).toBe(336);
    expect(keyboardInset(844, 508, 40)).toBe(296);
    expect(keyboardInset(800, 820, 0)).toBe(0);
  });
});

describe('presetFor', () => {
  it('leaves desktop presets untouched', () => {
    for (const q of ['low', 'medium', 'high'] as const) expect(presetFor(q, 'desktop')).toBe(QUALITY_PRESETS[q]);
  });
  it('applies the touch pixel-ratio table and keeps every other field', () => {
    expect(presetFor('low', 'phone').pixelRatio).toBe(1.25);
    expect(presetFor('medium', 'phone').pixelRatio).toBe(1.5);
    expect(presetFor('medium', 'tablet').pixelRatio).toBe(1.75);
    expect(presetFor('medium', 'tablet').shadowSize).toBe(QUALITY_PRESETS.medium.shadowSize);
    expect(QUALITY_PRESETS.low.pixelRatio).toBe(1); // the shared table is not mutated
  });
});

describe('TOUCH_DEFAULT_QUALITY', () => {
  it('starts phones on low and tablets on medium', () => {
    expect(TOUCH_DEFAULT_QUALITY).toEqual({ phone: 'low', tablet: 'medium' });
  });
});
