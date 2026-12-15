// AHOY characters: appearance options, packing, deterministic NPC looks & names, outfit palettes.
// CONTRACT (lead-owned API; Codex owns the implementation details & tests — keep every exported signature stable).
// Visual direction: original stylized low-poly pirates for a warm-sunset ocean (GDD §3 faction identities,
// §2.3 captain/crew roles, §12 NPC sailors, §8.1 merchants in white & gold, §17.1 cosmetics).

import type { Appearance, CharacterRole, FactionId } from './types.js';

// ───────── Option lists (index = value stored in Appearance) ─────────
export const SKIN_TONES = ['#f1c9a5', '#e0ac7e', '#c68a5a', '#a26a42', '#7a4b2c', '#4e2f1c'] as const;
export const HAIR_COLORS = ['#1d1612', '#3b2618', '#6b4226', '#a8692f', '#c9c2b6', '#7a2a1d'] as const;
export const HAT_STYLES = ['tricorn', 'bicorne', 'bandana', 'cap', 'none'] as const;
export const BEARD_STYLES = ['none', 'stubble', 'full', 'braided'] as const;
export const COAT_STYLES = ['longcoat', 'vest', 'shirt'] as const;
/** Sash / trim accents (faction color is applied to the main garment separately). */
export const ACCENT_COLORS = ['#d4a72c', '#8e2b2b', '#2f5d7c', '#3f6b3a', '#5b3a6e', '#e8e0cf'] as const;
export const BUILDS = ['lean', 'average', 'broad'] as const;
/** The playable captain models: the customisable sea captain, and the Axe Captain (a finished character who wields his battle axe; the other options do not apply to him). */
export const CAPTAIN_MODELS = ['sea', 'axe'] as const;

export type HatStyle = typeof HAT_STYLES[number];
export type BeardStyle = typeof BEARD_STYLES[number];
export type CoatStyle = typeof COAT_STYLES[number];
export type Build = typeof BUILDS[number];
export type CaptainModel = typeof CAPTAIN_MODELS[number];

/** Number of options per Appearance field (used for packing & validation). */
export const APPEARANCE_OPTIONS: Required<Record<keyof Appearance, number>> = {
  skin: SKIN_TONES.length,
  hair: HAIR_COLORS.length,
  hat: HAT_STYLES.length,
  beard: BEARD_STYLES.length,
  coat: COAT_STYLES.length,
  accent: ACCENT_COLORS.length,
  eyepatch: 2,
  build: BUILDS.length,
  captain: CAPTAIN_MODELS.length,
};
// `captain` is last (the most significant digit) so every look saved before it existed decodes to the same sea captain.
const FIELDS: (keyof Appearance)[] = ['skin', 'hair', 'hat', 'beard', 'coat', 'accent', 'eyepatch', 'build', 'captain'];

// ───────── Packing (mixed-radix integer, < 2^31) ─────────
export function encodeAppearance(a: Appearance): number {
  let n = 0;
  for (let i = FIELDS.length - 1; i >= 0; i--) {
    const f = FIELDS[i], base = APPEARANCE_OPTIONS[f];
    n = n * base + clampIndex(a[f] ?? 0, base);
  }
  return n;
}
export function decodeAppearance(look: number): Appearance {
  let n = Math.max(0, Math.floor(Number.isFinite(look) ? look : 0));
  const out = {} as Appearance;
  for (const f of FIELDS) { const base = APPEARANCE_OPTIONS[f]; out[f] = n % base; n = Math.floor(n / base); }
  return out;
}
export const MAX_LOOK = FIELDS.reduce((m, f) => m * APPEARANCE_OPTIONS[f], 1) - 1;
export function isValidLook(look: unknown): look is number {
  return typeof look === 'number' && Number.isInteger(look) && look >= 0 && look <= MAX_LOOK;
}

// ───────── Deterministic generation ─────────
/** FNV-1a 32-bit hash → deterministic seed for ids. */
export function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function rngFrom(seed: number) {
  let x = seed || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}
const pick = (r: () => number, n: number) => Math.floor(r() * n) % n;

/** Default look for a brand-new player (deterministic from their player id). Captains get a tricorn by default. */
export function defaultLook(playerId: string): number {
  const r = rngFrom(hashSeed(playerId));
  return encodeAppearance({ skin: pick(r, 6), hair: pick(r, 6), hat: 0, beard: pick(r, 4), coat: 0, accent: pick(r, 6), eyepatch: r() < 0.15 ? 1 : 0, build: pick(r, 3) });
}

/** Deterministic look for an NPC figure (NPC sailors, smuggler crews, merchant crews) from a stable id. */
export function npcLook(id: string, role: CharacterRole): number {
  const r = rngFrom(hashSeed(id + ':' + role));
  const hat = role === 'merchant' ? 3 /* cap */ : role === 'smuggler' ? 2 /* bandana */ : [2, 3, 4][pick(r, 3)];
  const coat = role === 'merchant' ? 1 /* vest */ : role === 'captain' ? 0 : [1, 2][pick(r, 2)];
  return encodeAppearance({ skin: pick(r, 6), hair: pick(r, 6), hat, beard: pick(r, 4), coat, accent: pick(r, 6), eyepatch: role === 'smuggler' && r() < 0.35 ? 1 : 0, build: pick(r, 3) });
}

const FIRST = ['Bess', 'Tobin', 'Mara', 'Silas', 'Wren', 'Jory', 'Nell', 'Abe', 'Coral', 'Fenn', 'Hollis', 'Ivy', 'Rook', 'Tamsin', 'Gideon', 'Pell'];
const LAST = ['Saltwick', 'Barrow', 'Gale', 'Marlin', 'Tarr', 'Holloway', 'Quill', 'Reed', 'Fathom', 'Crane', 'Moss', 'Keel'];
/** Deterministic NPC display name from a stable id (e.g. CrewPublic.id). */
export function npcName(id: string): string {
  const r = rngFrom(hashSeed(id));
  return `${FIRST[pick(r, FIRST.length)]} ${LAST[pick(r, LAST.length)]}`;
}

// ───────── Outfit palettes ─────────
export interface OutfitPalette { primary: string; secondary: string; trim: string }
/** Main garment colors per allegiance. Faction primaries match FACTIONS[f].color in spirit (§3). */
export function outfitPalette(owner: FactionId | 'npc' | 'merchant'): OutfitPalette {
  switch (owner) {
    case 'tide_reavers': return { primary: '#a8322a', secondary: '#3a2a22', trim: '#d4a72c' };
    // Ember Fleet & Stormcallers follow the character sheets in docs/character-references (charcoal/brass/red; slate).
    case 'ember_fleet':  return { primary: '#34302d', secondary: '#8f3230', trim: '#b9914d' };
    case 'saltborn':     return { primary: '#2f7d4c', secondary: '#e9dfc8', trim: '#b98a3b' };
    case 'stormcallers': return { primary: '#3d4e69', secondary: '#1f2733', trim: '#5e6480' };
    case 'merchant':     return { primary: '#f4efe2', secondary: '#7a5a2e', trim: '#d4a72c' };
    case 'npc':          return { primary: '#3d3d3d', secondary: '#1c1c1c', trim: '#7a2a1d' };
  }
}

function clampIndex(v: number, base: number) { return Math.max(0, Math.min(base - 1, Math.floor(Number.isFinite(v) ? v : 0))); }

/** True when this look plays the Axe Captain model. */
export const isAxeCaptainLook = (look: number): boolean => decodeAppearance(look).captain === 1;
