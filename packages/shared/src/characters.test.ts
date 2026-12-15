import { describe, expect, it } from 'vitest';
import { APPEARANCE_OPTIONS, MAX_LOOK, encodeAppearance, decodeAppearance, isValidLook, defaultLook,
  npcLook, npcName, hashSeed, outfitPalette, SKIN_TONES, HAIR_COLORS, HAT_STYLES, BEARD_STYLES,
  COAT_STYLES, ACCENT_COLORS, BUILDS } from './characters.js';
import { FACTION_IDS, type Appearance, type CharacterRole } from './types.js';

describe('appearance packing contract', () => {
  it('exhaustively round-trips every representable combination', () => {
    expect(MAX_LOOK).toBe(155519);   // 77760 sea-captain looks, then the same again for the Axe Captain
    for (let look = 0; look <= MAX_LOOK; look++) {
      const a = decodeAppearance(look);
      if (encodeAppearance(a) !== look) throw new Error(`Packing collision at ${look}`);
      for (const key of Object.keys(APPEARANCE_OPTIONS) as (keyof Appearance)[]) {
        const v = a[key] ?? -1;
        if (v < 0 || v >= APPEARANCE_OPTIONS[key]) throw new Error(`Invalid ${key} at ${look}`);
      }
    }
  });
  it('a look saved before the captain switch existed still decodes to the sea captain, unchanged', () => {
    for (const look of [0, 1, 4242, 77759]) { const a = decodeAppearance(look); expect(a.captain).toBe(0); expect(encodeAppearance({ ...a, captain: undefined })).toBe(look); }
    expect(decodeAppearance(77760).captain).toBe(1);
    expect(isValidLook(MAX_LOOK)).toBe(true);
  });
  it('keeps the wire field order and option meanings stable', () => {
    const zero = decodeAppearance(0), weights = [1, 6, 36, 180, 720, 2160, 12960, 25920, 77760];   // the Axe Captain switch is the last, most significant digit
    (Object.keys(APPEARANCE_OPTIONS) as (keyof Appearance)[]).forEach((key, i) => expect(encodeAppearance({ ...zero, [key]: 1 })).toBe(weights[i]));
    expect(HAT_STYLES).toEqual(['tricorn', 'bicorne', 'bandana', 'cap', 'none']);
    expect(BEARD_STYLES).toEqual(['none', 'stubble', 'full', 'braided']);
    expect(COAT_STYLES).toEqual(['longcoat', 'vest', 'shirt']);
    expect(BUILDS).toEqual(['lean', 'average', 'broad']);
    expect([SKIN_TONES.length, HAIR_COLORS.length, ACCENT_COLORS.length]).toEqual([6, 6, 6]);
  });
  it.each([0, 1, MAX_LOOK - 1, MAX_LOOK])('accepts valid look %s', value => expect(isValidLook(value)).toBe(true));
  it.each([-1, -Infinity, Infinity, NaN, 0.1, MAX_LOOK + 1, Number.MAX_SAFE_INTEGER, '1', null, undefined, {}, true])('rejects invalid look %s', value => expect(isValidLook(value)).toBe(false));
  it('normalizes malformed display values without NaNs or invalid indices', () => {
    for (const value of [NaN, Infinity, -10, -Infinity]) expect(decodeAppearance(value)).toEqual(decodeAppearance(0));
    expect(decodeAppearance(12.9)).toEqual(decodeAppearance(12));
    const a = decodeAppearance(0);
    for (const key of Object.keys(a) as (keyof Appearance)[]) {
      expect(decodeAppearance(encodeAppearance({ ...a, [key]: NaN }))[key]).toBe(0);
      expect(decodeAppearance(encodeAppearance({ ...a, [key]: -1 }))[key]).toBe(0);
      expect(decodeAppearance(encodeAppearance({ ...a, [key]: 999 }))[key]).toBe(APPEARANCE_OPTIONS[key] - 1);
    }
  });
});

describe('deterministic characters', () => {
  it('uses a stable unsigned FNV seed', () => { expect(hashSeed('hello')).toBe(0x4f9f2cab); expect(hashSeed('')).toBe(0x811c9dc5); });
  const roles: CharacterRole[] = ['captain', 'crew', 'npc_sailor', 'merchant', 'smuggler'];
  it.each(roles)('%s generation is deterministic, varied and role constrained', role => {
    const looks = new Set<number>(), skins = new Set<number>(), builds = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const id = `ship-${i}:npc:${i % 18}`, look = npcLook(id, role), a = decodeAppearance(look);
      expect(npcLook(id, role)).toBe(look); expect(isValidLook(look)).toBe(true);
      if (role === 'merchant') { expect(HAT_STYLES[a.hat]).toBe('cap'); expect(COAT_STYLES[a.coat]).toBe('vest'); }
      if (role === 'smuggler') expect(HAT_STYLES[a.hat]).toBe('bandana');
      if (role === 'captain') expect(COAT_STYLES[a.coat]).toBe('longcoat');
      looks.add(look); skins.add(a.skin); builds.add(a.build);
    }
    expect(looks.size).toBeGreaterThan(150); expect(skins.size).toBe(6); expect(builds.size).toBe(3);
  });
  it('gives new captains stable tricorns and longcoats without uniform faces', () => {
    const looks = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const id = `player-${i}`, look = defaultLook(id), a = decodeAppearance(look);
      expect(defaultLook(id)).toBe(look); expect(isValidLook(look)).toBe(true);
      expect(a.hat).toBe(0); expect(a.coat).toBe(0); looks.add(look);
    }
    expect(looks.size).toBeGreaterThan(150);
  });
  it('names are deterministic and varied across stable NPC ids', () => {
    const names = new Set<string>();
    for (let i = 0; i < 2000; i++) { const id = `s_${i}:npc:${i % 18}`, name = npcName(id); expect(npcName(id)).toBe(name); expect(name).toMatch(/^[A-Za-z]+ [A-Za-z]+$/); names.add(name); }
    expect(names.size).toBeGreaterThan(150);
  });
  it('covers every allegiance with independent valid palettes', () => {
    for (const owner of [...FACTION_IDS, 'npc', 'merchant'] as const) {
      const palette = outfitPalette(owner);
      expect(Object.keys(palette).sort()).toEqual(['primary', 'secondary', 'trim']);
      for (const color of Object.values(palette)) expect(color).toMatch(/^#[0-9a-f]{6}$/i);
      palette.primary = '#000000'; expect(outfitPalette(owner).primary).not.toBe('#000000');
    }
    expect(outfitPalette('merchant')).toEqual({ primary: '#f4efe2', secondary: '#7a5a2e', trim: '#d4a72c' });
  });
});
