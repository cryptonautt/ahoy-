import { describe, expect, it } from 'vitest';
import { DEFAULT_SABOTAGE_KEY, RESERVED_KEYS, bindableKey, keyLabel, sanitizeKey } from './keybind';

describe('bindable keys', () => {
  it('the default sabotage key is bindable and unreserved', () => {
    expect(DEFAULT_SABOTAGE_KEY).toBe('KeyB');
    expect(RESERVED_KEYS[DEFAULT_SABOTAGE_KEY]).toBeUndefined();
    expect(bindableKey(DEFAULT_SABOTAGE_KEY)).toEqual({ ok: true });
  });
  it('only truly fixed keys are reserved now (action clashes are handled by the key map)', () => {
    for (const k of ['KeyE', 'KeyR', 'Space', 'KeyF', 'KeyQ', 'KeyZ', 'KeyJ', 'BracketLeft', 'Semicolon', 'Numpad8']) expect(bindableKey(k)).toEqual({ ok: true });
    expect(bindableKey('Digit3')).toMatchObject({ ok: false });
    expect(bindableKey('ArrowUp')).toEqual({ ok: false, why: 'Up is reserved for Move' });
    for (const k of ['Escape', 'Enter', 'Tab', 'F5', 'F12', 'MetaLeft', 'AltLeft', 'CapsLock', 'ShiftLeft', '']) expect(bindableKey(k)).toMatchObject({ ok: false });
  });
  it('weapon slots may take number keys and Sprint may take Shift', () => {
    expect(bindableKey('Digit3', { digits: true })).toEqual({ ok: true });
    expect(bindableKey('Digit7', { digits: true })).toEqual({ ok: true });
    expect(bindableKey('ShiftLeft', { modifier: true })).toEqual({ ok: true });
    expect(bindableKey('ShiftLeft', { digits: true })).toMatchObject({ ok: false });
    expect(bindableKey('F5', { digits: true, modifier: true })).toMatchObject({ ok: false });
  });
  it('sanitizeKey falls back to the default for anything unusable', () => {
    expect(sanitizeKey('KeyZ')).toBe('KeyZ');
    expect(sanitizeKey('Escape')).toBe(DEFAULT_SABOTAGE_KEY);
    expect(sanitizeKey(42)).toBe(DEFAULT_SABOTAGE_KEY);
    expect(sanitizeKey(undefined)).toBe(DEFAULT_SABOTAGE_KEY);
  });
  it('labels', () => {
    expect(keyLabel('KeyB')).toBe('B');
    expect(keyLabel('Digit7')).toBe('7');
    expect(keyLabel('Numpad7')).toBe('Num 7');
    expect(keyLabel('Semicolon')).toBe(';');
    expect(keyLabel('BracketRight')).toBe(']');
    expect(keyLabel('Space')).toBe('Space');
    expect(keyLabel('ShiftLeft')).toBe('Shift');
  });
});
