import { describe, expect, it } from 'vitest';
import { DEFAULT_SABOTAGE_KEY, RESERVED_KEYS, bindableKey, keyLabel, sanitizeKey } from './keybind';

describe('sabotage key binding', () => {
  it('defaults to a key no other action uses', () => {
    expect(DEFAULT_SABOTAGE_KEY).toBe('KeyB');
    expect(RESERVED_KEYS[DEFAULT_SABOTAGE_KEY]).toBeUndefined();
    expect(bindableKey(DEFAULT_SABOTAGE_KEY)).toEqual({ ok: true });
  });

  it('refuses keys already used by fixed actions and browser keys, and says which action', () => {
    expect(bindableKey('KeyE')).toEqual({ ok: false, why: 'E is already used for Starboard broadside' });
    expect(bindableKey('KeyR')).toMatchObject({ ok: false });
    expect(bindableKey('Space')).toMatchObject({ ok: false });
    expect(bindableKey('Digit3')).toMatchObject({ ok: false });
    expect(bindableKey('F5')).toMatchObject({ ok: false });
    expect(bindableKey('')).toMatchObject({ ok: false });
    for (const k of ['KeyZ', 'KeyJ', 'Digit7', 'Semicolon', 'Numpad8']) expect(bindableKey(k)).toEqual({ ok: true });
  });

  it('sanitizes saved values and labels keys', () => {
    expect(sanitizeKey('KeyZ')).toBe('KeyZ');
    expect(sanitizeKey('KeyE')).toBe(DEFAULT_SABOTAGE_KEY);
    expect(sanitizeKey(42)).toBe(DEFAULT_SABOTAGE_KEY);
    expect(sanitizeKey(undefined)).toBe(DEFAULT_SABOTAGE_KEY);
    expect(keyLabel('KeyB')).toBe('B');
    expect(keyLabel('Digit7')).toBe('7');
    expect(keyLabel('Numpad7')).toBe('Num 7');
    expect(keyLabel('Semicolon')).toBe(';');
  });
});
