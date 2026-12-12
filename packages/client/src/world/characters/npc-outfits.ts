// Wardrobe for the archetype NPCs: a pure, deterministic table from (archetype, slot, who) to a fully resolved outfit
// (garment kinds, colours, headwear, hair, facial hair, props). No three.js and no DOM: unit-tested in Node
// (npc-outfits.test.ts). npc-body.ts / npc-garments.ts / npc-head.ts turn an outfit into geometry.
//
// Each archetype has R "recipes" (the clothes) and V "looks" (headwear, hair, beard, extras) with R * V = 6, and slot s
// wears recipe s % R with look floor(s / R), so the six slots of an archetype are always six different combinations.
// Women get the recipe's `f` overrides (skirts, bonnets...) and a female hair / headwear look. Colours are earthy dyes
// (DYES) or the variant's own coat / accent colours ('main', 'acc'); faction crews never come through here.
// The sea captain's silhouette (frock coat + tricorn + baldric, built by captain-body.ts) is NEVER worn by an NPC.
import { hashSeed } from '@ahoy/shared';

export const DYES = {
  indigo: '#33496b', woad: '#4d6b8c', madder: '#8c3f38', ochre: '#b8924a', linen: '#d6c9a8', undyed: '#c4b796', forest: '#41543b', moss: '#6f7a4a',
  teal: '#3f6a6a', rust: '#8a4a2c', brown: '#5c4733', bark: '#6b5a42', plum: '#59384f', wine: '#6a2f3a', slate: '#4b5560', black: '#262425',
  cream: '#e6dcc3', sand: '#bfa87c', ash: '#8d8a80', oilskin: '#b5902f', leather: '#4a3226', tan: '#7a5a3c', straw: '#c3a160', canvas: '#b8aa86',
} as const;
export type DyeId = keyof typeof DYES;

export type TopKind = 'shirt' | 'blouse' | 'smock' | 'tunic' | 'dress' | 'robe' | 'bare';
export type SleeveKind = 'long' | 'rolled' | 'short' | 'none' | 'wide';
export type LegKind = 'trousers' | 'rolled' | 'breeches' | 'shorts' | 'skirt' | 'robe';
export type FootKind = 'boots' | 'shoes' | 'sandals' | 'bare' | 'wraps';
/** Layer over the shirt. 'frock' is the sea captain's own long grey coat and is never given to an NPC. */
export type CoatKind = 'none' | 'frock' | 'justaucorps' | 'jacket' | 'waistcoat' | 'jerkin';
export type ApronKind = 'none' | 'cook' | 'leather' | 'work' | 'tabard' | 'half';
export type CloakKind = 'none' | 'hooded' | 'blanket' | 'oilskin' | 'shawl' | 'mantle';
export type HatKind = 'none' | 'cap' | 'straw' | 'sou-wester' | 'kerchief' | 'bonnet' | 'turban' | 'flat-hat' | 'kettle' | 'tall-hat' | 'hood' | 'headband'
  | 'beret' | 'watch-cap' | 'felt' | 'bicorne' | 'coif' | 'tricorn';
export type HairKind = 'bald' | 'shaved' | 'cropped' | 'short' | 'long' | 'braid' | 'ponytail' | 'topknot' | 'curly' | 'bun' | 'bob' | 'wispy';
export type BeardKind = 'none' | 'stubble' | 'full' | 'mutton' | 'moustache' | 'goatee' | 'long';
export type ExtraKind = 'satchel' | 'net' | 'towel' | 'keys' | 'pouches' | 'patches' | 'symbol' | 'herbs' | 'ropecoil' | 'goggles' | 'knife' | 'mask' | 'ledger-strap'
  | 'sash' | 'braces' | 'neckerchief' | 'tools' | 'studs' | 'bangles';

export interface NpcOutfit {
  /** Recipe name (debug / tests). */
  kit: string;
  top: TopKind; topColour: string; topLight: string; sleeves: SleeveKind;
  /** Hem height of smocks, tunics, dresses and robes (m above the floor). */
  hem: number; flare: number; ragged: boolean;
  coat: CoatKind; coatColour: string; coatLength: number; coatButtons: number; coatCollar: 'stand' | 'turned' | 'none';
  apron: ApronKind; apronColour: string;
  cloak: CloakKind; cloakColour: string; hooded: boolean;
  legs: LegKind; legColour: string;
  feet: FootKind; footColour: string;
  /** Plain belt, sash colour and the belt's accessories live in `extras`. */
  belt: string | null; beltBuckle: string; sword: boolean;
  hat: HatKind; hatColour: string; hatBand: string;
  hair: HairKind; beard: BeardKind; earring: boolean;
  extras: ExtraKind[]; extraColour: string;
  /** Only the sea captain: baldric over the coat. */
  baldric: boolean;
}

export interface WearerInfo { female: boolean; age: 'young' | 'adult' | 'old'; coat: string; accent: string; hair: string; skin: string; build: number }

type Tok = string;     // '#rrggbb' | DyeId | 'main' | 'acc'
/** A recipe as written in the tables: colours are tokens, everything optional. */
interface Rec extends Partial<Omit<NpcOutfit, 'topColour' | 'topLight' | 'coatColour' | 'apronColour' | 'cloakColour' | 'legColour' | 'footColour' | 'beltBuckle' | 'hatColour' | 'hatBand' | 'extraColour' | 'belt'>> {
  topColour?: Tok; topLight?: Tok; coatColour?: Tok; apronColour?: Tok; cloakColour?: Tok; legColour?: Tok; footColour?: Tok; belt?: Tok | null; hatColour?: Tok; hatBand?: Tok; extraColour?: Tok; beltBuckle?: Tok;
}
interface Spec { recipes: (Rec & { f?: Rec })[]; looks: (Rec & { f?: Rec })[] }

const BASE: Rec = {
  kit: 'plain', top: 'shirt', topColour: 'linen', sleeves: 'long', hem: .6, flare: .1, ragged: false,
  coat: 'none', coatColour: 'brown', coatLength: .8, coatButtons: 6, coatCollar: 'none',
  apron: 'none', apronColour: 'cream', cloak: 'none', cloakColour: 'bark', hooded: false,
  legs: 'trousers', legColour: 'brown', feet: 'shoes', footColour: 'leather', belt: 'leather', beltBuckle: '#a98a43', sword: false,
  hat: 'none', hatColour: 'brown', hatBand: 'leather', hair: 'short', beard: 'none', earring: false, extras: [], extraColour: 'leather', baldric: false,
};

const W = (d: DyeId) => d;
// ───────── the wardrobe ─────────
const SPECS: Partial<Record<string, Spec>> = {
  captain: { // officers of other ships: cut coats in sea-blues, greens and wines with brass buttons, sash and bicorne; never the video captain's frock
    recipes: [
      { kit: 'officer', coat: 'justaucorps', coatColour: 'main', coatLength: .64, coatButtons: 5, coatCollar: 'stand', sleeves: 'long', legs: 'breeches', legColour: W('cream'), feet: 'boots', footColour: 'leather', extras: ['sash'], extraColour: 'acc', sword: true, f: { legs: 'trousers' } },
      { kit: 'shirtsleeve-skipper', coat: 'waistcoat', coatColour: 'acc', coatLength: .86, coatButtons: 8, sleeves: 'rolled', legs: 'trousers', legColour: 'indigo', feet: 'boots', extras: ['pouches', 'neckerchief'], extraColour: 'madder', sword: true },
      { kit: 'long-coat-skipper', coat: 'jacket', coatColour: 'main', coatLength: .5, coatButtons: 6, coatCollar: 'turned', sleeves: 'long', legs: 'trousers', legColour: 'slate', feet: 'boots', extras: ['keys'], sword: true },
    ],
    looks: [
      { hat: 'bicorne', hatColour: W('black'), hair: 'ponytail', beard: 'moustache', f: { beard: 'none', hair: 'bun' } },
      { hat: 'felt', hatColour: 'bark', hair: 'short', beard: 'goatee', earring: true, f: { beard: 'none', hair: 'braid', hat: 'kerchief', hatColour: 'madder' } },
    ],
  },
  deckhand: {
    recipes: [
      { kit: 'slops', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', coat: 'none', legs: 'rolled', legColour: 'canvas', feet: 'bare', belt: 'rope', extras: ['ropecoil', 'knife'] },
      { kit: 'striped-hand', top: 'shirt', topColour: 'linen', sleeves: 'short', coat: 'waistcoat', coatColour: 'indigo', coatLength: .9, coatButtons: 5, legs: 'trousers', legColour: 'ash', feet: 'shoes', extras: ['neckerchief', 'patches'], extraColour: 'madder' },
    ],
    looks: [
      { hat: 'watch-cap', hatColour: 'indigo', hair: 'short', beard: 'stubble', f: { beard: 'none', hair: 'braid' } },
      { hat: 'kerchief', hatColour: 'madder', hair: 'ponytail', beard: 'none' },
      { hat: 'none', hair: 'curly', beard: 'mutton', f: { beard: 'none', hair: 'bun', hat: 'headband', hatColour: 'teal' } },
    ],
  },
  smuggler: {
    recipes: [
      { kit: 'night-runner', top: 'shirt', topColour: 'slate', coat: 'jacket', coatColour: '#26262a', coatLength: .7, coatButtons: 5, coatCollar: 'stand', sleeves: 'long', legs: 'trousers', legColour: 'black', feet: 'boots', extras: ['mask', 'pouches'], sword: false },
      { kit: 'hooded-courier', top: 'shirt', topColour: 'ash', coat: 'jerkin', coatColour: '#2b2a2c', coatLength: .72, sleeves: 'long', legs: 'breeches', legColour: '#222225', feet: 'boots', extras: ['mask', 'satchel'] },
      { kit: 'dock-cutthroat', top: 'shirt', topColour: 'undyed', coat: 'jacket', coatColour: 'forest', coatLength: .66, coatButtons: 4, coatCollar: 'turned', sleeves: 'rolled', legs: 'trousers', legColour: '#2a2a2c', feet: 'shoes', extras: ['mask', 'knife', 'neckerchief'], extraColour: 'madder' },
    ],
    looks: [
      { hat: 'hood', hatColour: '#262629', hair: 'short', beard: 'stubble' },
      { hat: 'felt', hatColour: '#2a2828', hair: 'ponytail', beard: 'none' },
    ],
  },
  merchant: { // rich waistcoats, brocade sashes, gowns, turbans, flat hats; a ledger and keys
    recipes: [
      { kit: 'brocade-waistcoat', top: 'shirt', topColour: 'cream', coat: 'waistcoat', coatColour: 'wine', coatLength: .72, coatButtons: 9, sleeves: 'long', legs: 'breeches', legColour: 'slate', feet: 'shoes', extras: ['sash', 'keys'], extraColour: 'ochre', f: { legs: 'trousers' } },
      { kit: 'velvet-gown', top: 'robe', topColour: 'plum', topLight: 'ochre', sleeves: 'wide', hem: .22, flare: .2, coat: 'none', legs: 'robe', legColour: 'plum', feet: 'shoes', extras: ['sash', 'pouches'], extraColour: 'ochre' },
      { kit: 'silk-vest-trader', top: 'shirt', topColour: 'cream', coat: 'waistcoat', coatColour: 'teal', coatLength: .8, coatButtons: 7, sleeves: 'long', legs: 'trousers', legColour: 'brown', feet: 'boots', extras: ['sash', 'ledger-strap'], extraColour: 'madder' },
    ],
    looks: [
      { hat: 'flat-hat', hatColour: 'black', hatBand: 'acc', hair: 'short', beard: 'full' },
      { hat: 'turban', hatColour: 'ochre', hair: 'bald', beard: 'goatee', earring: true, f: { beard: 'none', hat: 'turban', hatColour: 'madder', hair: 'bun' } },
      { hat: 'tall-hat', hatColour: 'wine', hatBand: 'ochre', hair: 'long', beard: 'moustache', f: { beard: 'none', hat: 'bonnet', hatColour: 'cream', hair: 'braid' } },
    ],
  },
  quartermaster: { // fitted short jackets, wide belt with keys, headscarf
    recipes: [
      { kit: 'fitted-jacket', top: 'shirt', topColour: 'cream', coat: 'jacket', coatColour: 'main', coatLength: .68, coatButtons: 6, coatCollar: 'stand', sleeves: 'long', legs: 'trousers', legColour: 'brown', feet: 'boots', extras: ['keys', 'pouches'] },
      { kit: 'shirt-and-stays', top: 'blouse', topColour: 'cream', coat: 'waistcoat', coatColour: 'acc', coatLength: .9, coatButtons: 7, sleeves: 'rolled', legs: 'trousers', legColour: 'indigo', feet: 'boots', extras: ['keys', 'ledger-strap'], belt: '#5a3a24' },
      { kit: 'storehouse-smock', top: 'smock', topColour: 'canvas', sleeves: 'rolled', hem: .7, coat: 'none', legs: 'trousers', legColour: 'slate', feet: 'shoes', extras: ['keys', 'sash'], extraColour: 'madder' },
    ],
    looks: [
      { hat: 'kerchief', hatColour: 'madder', hair: 'braid', beard: 'none', f: {} },
      { hat: 'cap', hatColour: 'slate', hair: 'short', beard: 'stubble', f: { beard: 'none', hair: 'ponytail', hat: 'kerchief', hatColour: 'teal' } },
    ],
  },
  shipwright: { // leather apron, bare forearms, goggles or headband
    recipes: [
      { kit: 'leather-apron', top: 'shirt', topColour: 'undyed', sleeves: 'none', apron: 'leather', apronColour: 'leather', legs: 'trousers', legColour: 'canvas', feet: 'boots', extras: ['tools', 'goggles'] },
      { kit: 'rolled-sleeve-wright', top: 'shirt', topColour: 'linen', sleeves: 'rolled', apron: 'work', apronColour: 'bark', legs: 'trousers', legColour: 'slate', feet: 'boots', extras: ['tools', 'braces'], extraColour: 'madder' },
    ],
    looks: [
      { hat: 'headband', hatColour: 'madder', hair: 'short', beard: 'full' },
      { hat: 'cap', hatColour: 'canvas', hair: 'bald', beard: 'mutton' },
      { hat: 'none', hair: 'ponytail', beard: 'moustache', f: { beard: 'none', hat: 'kerchief', hatColour: 'ochre', hair: 'braid' } },
    ],
  },
  fisher: { // oilskin sou'wester, rolled trousers, bare feet, net
    recipes: [
      { kit: 'oilskin-fisher', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', cloak: 'oilskin', cloakColour: 'oilskin', legs: 'rolled', legColour: 'canvas', feet: 'bare', belt: 'rope', extras: ['net', 'knife'], f: { legs: 'skirt' } },
      { kit: 'smock-netter', top: 'smock', topColour: 'woad', sleeves: 'long', hem: .66, legs: 'rolled', legColour: 'bark', feet: 'bare', extras: ['net', 'ropecoil'] },
      { kit: 'knit-and-waders', top: 'shirt', topColour: 'undyed', sleeves: 'long', coat: 'waistcoat', coatColour: 'forest', coatLength: .9, coatButtons: 0, legs: 'rolled', legColour: 'rust', feet: 'sandals', extras: ['net', 'patches'] },
    ],
    looks: [
      { hat: 'sou-wester', hatColour: 'oilskin', hair: 'short', beard: 'full', f: { beard: 'none', hair: 'braid' } },
      { hat: 'straw', hatColour: 'straw', hair: 'curly', beard: 'stubble', f: { beard: 'none', hair: 'ponytail' } },
    ],
  },
  informant: { // tavern keeper: shirtsleeves, leather vest, apron, bar towel
    recipes: [
      { kit: 'barkeep-vest', top: 'shirt', topColour: 'linen', sleeves: 'rolled', coat: 'jerkin', coatColour: 'leather', coatLength: .84, coatButtons: 0, apron: 'half', apronColour: 'cream', legs: 'trousers', legColour: 'brown', feet: 'shoes', extras: ['towel', 'keys'] },
      { kit: 'cellarman', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', coat: 'waistcoat', coatColour: 'main', coatLength: .86, coatButtons: 6, apron: 'cook', apronColour: 'cream', legs: 'trousers', legColour: 'slate', feet: 'boots', extras: ['towel', 'pouches'] },
    ],
    looks: [
      { hat: 'none', hair: 'bald', beard: 'mutton' },
      { hat: 'cap', hatColour: 'canvas', hair: 'short', beard: 'moustache' },
      { hat: 'headband', hatColour: 'wine', hair: 'curly', beard: 'full', f: { beard: 'none', hat: 'kerchief', hatColour: 'madder', hair: 'bun' } },
    ],
  },
  villager_man: {
    recipes: [
      { kit: 'linen-and-vest', top: 'shirt', topColour: 'main', sleeves: 'long', coat: 'waistcoat', coatColour: 'acc', coatLength: .88, coatButtons: 5, legs: 'trousers', legColour: 'brown', feet: 'shoes', extras: ['patches'] },
      { kit: 'smock-and-breeches', top: 'smock', topColour: 'main', sleeves: 'long', hem: .64, legs: 'breeches', legColour: 'bark', feet: 'boots', extras: ['neckerchief', 'pouches'], extraColour: 'acc' },
      { kit: 'braces-and-sleeves', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', legs: 'rolled', legColour: 'main', feet: 'bare', extras: ['braces', 'patches'], extraColour: 'bark' },
    ],
    looks: [
      { hat: 'straw', hatColour: 'straw', hair: 'short', beard: 'stubble' },
      { hat: 'cap', hatColour: 'bark', hair: 'curly', beard: 'moustache' },
    ],
  },
  villager_woman: {
    recipes: [
      { kit: 'bodice-skirt-apron', top: 'blouse', topColour: 'cream', sleeves: 'rolled', coat: 'waistcoat', coatColour: 'main', coatLength: .98, coatButtons: 0, apron: 'work', apronColour: 'cream', legs: 'skirt', legColour: 'acc', hem: .34, feet: 'shoes', extras: ['pouches'] },
      { kit: 'long-dress-shawl', top: 'dress', topColour: 'main', sleeves: 'long', hem: .2, flare: .16, legs: 'robe', legColour: 'main', cloak: 'shawl', cloakColour: 'acc', feet: 'shoes', extras: [] },
      { kit: 'smock-dress', top: 'smock', topColour: 'main', sleeves: 'short', hem: .3, flare: .14, legs: 'skirt', legColour: 'main', apron: 'half', apronColour: 'undyed', feet: 'bare', extras: ['neckerchief'], extraColour: 'acc' },
    ],
    looks: [
      { hat: 'bonnet', hatColour: 'cream', hair: 'braid', beard: 'none' },
      { hat: 'kerchief', hatColour: 'acc', hair: 'bun', beard: 'none' },
    ],
  },
  elder: { // long robe + shawl, cap, beard; one recipe is the plain dark preacher's robe with a wooden symbol
    recipes: [
      { kit: 'long-robe-shawl', top: 'robe', topColour: 'main', sleeves: 'wide', hem: .12, flare: .13, legs: 'robe', legColour: 'main', cloak: 'shawl', cloakColour: 'acc', feet: 'sandals', extras: ['symbol'], belt: 'rope', f: {} },
      { kit: 'preacher', top: 'robe', topColour: '#2c2a2b', sleeves: 'long', hem: .1, flare: .1, legs: 'robe', legColour: '#2c2a2b', feet: 'shoes', extras: ['symbol'], belt: 'rope', cloak: 'none' },
      { kit: 'old-coat-elder', top: 'shirt', topColour: 'undyed', coat: 'jacket', coatColour: 'main', coatLength: .5, coatCollar: 'turned', coatButtons: 6, sleeves: 'long', legs: 'trousers', legColour: 'bark', feet: 'shoes', cloak: 'shawl', cloakColour: 'ash', extras: ['pouches'] },
    ],
    looks: [
      { hat: 'cap', hatColour: 'ash', hair: 'wispy', beard: 'long', f: { beard: 'none', hat: 'coif', hatColour: 'cream', hair: 'bun' } },
      { hat: 'none', hair: 'bald', beard: 'full', f: { beard: 'none', hat: 'kerchief', hatColour: 'ash', hair: 'wispy' } },
    ],
  },
  child: {
    recipes: [
      { kit: 'tunic-kid', top: 'tunic', topColour: 'main', sleeves: 'short', hem: .62, flare: .06, legs: 'shorts', legColour: 'bark', feet: 'bare', extras: ['patches'] },
      { kit: 'smock-kid', top: 'smock', topColour: 'main', sleeves: 'long', hem: .5, legs: 'trousers', legColour: 'acc', feet: 'shoes', extras: ['neckerchief'], extraColour: 'madder', f: { top: 'dress', legs: 'skirt', hem: .42 } },
    ],
    looks: [
      { hat: 'cap', hatColour: 'bark', hair: 'cropped' },
      { hat: 'none', hair: 'curly', f: { hair: 'braid' } },
      { hat: 'straw', hatColour: 'straw', hair: 'short', f: { hat: 'kerchief', hatColour: 'madder', hair: 'ponytail' } },
    ],
  },
  guard: { // studded leather jerkin, kettle helmet or tall hat, tabard, sword
    recipes: [
      { kit: 'studded-jerkin', top: 'shirt', topColour: 'undyed', sleeves: 'long', coat: 'jerkin', coatColour: 'leather', coatLength: .76, coatButtons: 8, legs: 'trousers', legColour: 'main', feet: 'boots', extras: ['studs', 'pouches'], sword: true },
      { kit: 'tabard-watchman', top: 'shirt', topColour: 'cream', sleeves: 'long', apron: 'tabard', apronColour: 'main', legs: 'trousers', legColour: 'slate', feet: 'boots', extras: ['pouches'], sword: true },
      { kit: 'long-watch-coat', top: 'shirt', topColour: 'undyed', coat: 'jacket', coatColour: 'main', coatLength: .56, coatButtons: 7, coatCollar: 'turned', sleeves: 'long', legs: 'trousers', legColour: 'black', feet: 'boots', extras: ['keys'], sword: true },
    ],
    looks: [
      { hat: 'kettle', hatColour: '#7c7f84', hair: 'short', beard: 'stubble', f: { beard: 'none', hair: 'braid' } },
      { hat: 'tall-hat', hatColour: '#2d2a2c', hair: 'cropped', beard: 'mutton', f: { beard: 'none', hair: 'ponytail' } },
    ],
  },
  blacksmith: { // leather apron, bare muscular forearms, headband, soot
    recipes: [
      { kit: 'smith-apron', top: 'shirt', topColour: 'undyed', sleeves: 'none', apron: 'leather', apronColour: '#3a2a20', legs: 'trousers', legColour: '#3b3834', feet: 'boots', extras: ['tools', 'patches'] },
      { kit: 'smith-vest', top: 'shirt', topColour: 'ash', sleeves: 'rolled', coat: 'jerkin', coatColour: '#3a2a20', coatLength: .86, coatButtons: 0, apron: 'half', apronColour: '#4a3a2c', legs: 'trousers', legColour: 'slate', feet: 'boots', extras: ['tools', 'braces'], extraColour: 'madder' },
    ],
    looks: [
      { hat: 'headband', hatColour: 'ash', hair: 'bald', beard: 'full' },
      { hat: 'none', hair: 'shaved', beard: 'moustache', f: { beard: 'none', hat: 'kerchief', hatColour: 'ash', hair: 'bun' } },
      { hat: 'cap', hatColour: '#3a3430', hair: 'short', beard: 'mutton' },
    ],
  },
  farmer: {
    recipes: [
      { kit: 'smock-farmer', top: 'smock', topColour: 'main', sleeves: 'rolled', hem: .6, legs: 'trousers', legColour: 'bark', feet: 'boots', extras: ['neckerchief', 'pouches'], extraColour: 'madder' },
      { kit: 'shirt-and-braces', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', legs: 'rolled', legColour: 'main', feet: 'bare', extras: ['braces', 'patches'], extraColour: 'bark', f: { top: 'blouse', legs: 'skirt', hem: .4, extras: ['patches'] } },
      { kit: 'hay-waistcoat', top: 'shirt', topColour: 'cream', sleeves: 'long', coat: 'waistcoat', coatColour: 'moss', coatLength: .9, coatButtons: 5, legs: 'breeches', legColour: 'sand', feet: 'shoes', extras: ['patches'] },
    ],
    looks: [
      { hat: 'straw', hatColour: 'straw', hair: 'short', beard: 'stubble', f: { beard: 'none', hair: 'braid' } },
      { hat: 'kerchief', hatColour: 'acc', hair: 'curly', beard: 'none' },
    ],
  },
  healer: { // hooded cloak, satchel and herbs
    recipes: [
      { kit: 'herbalist-cloak', top: 'dress', topColour: 'undyed', sleeves: 'long', hem: .24, flare: .12, legs: 'robe', legColour: 'undyed', cloak: 'hooded', cloakColour: 'forest', hooded: true, feet: 'shoes', extras: ['satchel', 'herbs'] },
      { kit: 'apothecary', top: 'shirt', topColour: 'cream', sleeves: 'long', coat: 'jacket', coatColour: 'teal', coatLength: .44, coatButtons: 7, coatCollar: 'stand', legs: 'trousers', legColour: 'slate', feet: 'boots', extras: ['satchel', 'keys', 'herbs'] },
      { kit: 'wise-woman-shawl', top: 'blouse', topColour: 'cream', sleeves: 'rolled', hem: .3, legs: 'skirt', legColour: 'rust', cloak: 'shawl', cloakColour: 'moss', feet: 'sandals', extras: ['herbs', 'bangles'], apron: 'half', apronColour: 'undyed' },
    ],
    looks: [
      { hat: 'hood', hatColour: 'forest', hair: 'braid', beard: 'none' },
      { hat: 'none', hair: 'long', beard: 'goatee', f: { beard: 'none', hair: 'long' } },
    ],
  },
  castaway: { // torn shirt, ragged trousers, tied rags, bare feet, rope belt
    recipes: [
      { kit: 'torn-shirt', top: 'shirt', topColour: 'undyed', sleeves: 'short', ragged: true, legs: 'shorts', legColour: 'bark', feet: 'bare', belt: 'rope', extras: ['patches', 'ropecoil'] },
      { kit: 'rag-wrapped', top: 'tunic', topColour: 'sand', sleeves: 'none', hem: .66, ragged: true, legs: 'rolled', legColour: 'ash', feet: 'wraps', belt: 'rope', extras: ['patches'] },
      { kit: 'sail-cloth-cloak', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', ragged: true, cloak: 'mantle', cloakColour: 'canvas', legs: 'rolled', legColour: 'bark', feet: 'bare', belt: 'rope', extras: ['patches'] },
    ],
    looks: [
      { hat: 'kerchief', hatColour: 'ash', hair: 'long', beard: 'full' },
      { hat: 'none', hair: 'wispy', beard: 'stubble', f: { beard: 'none', hair: 'braid' } },
    ],
  },
  hermit: { // patched blanket cloak, long beard, rag-wrapped feet
    recipes: [
      { kit: 'blanket-cloak', top: 'robe', topColour: 'bark', sleeves: 'long', hem: .2, flare: .1, ragged: true, legs: 'robe', legColour: 'bark', cloak: 'blanket', cloakColour: 'rust', feet: 'wraps', belt: 'rope', extras: ['patches', 'symbol'] },
      { kit: 'patched-hooded', top: 'shirt', topColour: 'undyed', sleeves: 'long', ragged: true, coat: 'jacket', coatColour: 'moss', coatLength: .5, coatButtons: 0, cloak: 'blanket', cloakColour: 'ash', hooded: true, legs: 'rolled', legColour: 'bark', feet: 'bare', belt: 'rope', extras: ['patches', 'herbs'] },
    ],
    looks: [
      { hat: 'none', hair: 'wispy', beard: 'long' },
      { hat: 'hood', hatColour: 'ash', hair: 'long', beard: 'long' },
      { hat: 'cap', hatColour: 'bark', hair: 'bald', beard: 'long' },
    ],
  },
  assistant: { // merchant's clerk: waistcoat, shirt, cap, satchel and ledger
    recipes: [
      { kit: 'clerk-vest', top: 'shirt', topColour: 'cream', sleeves: 'long', coat: 'waistcoat', coatColour: 'main', coatLength: .86, coatButtons: 6, legs: 'trousers', legColour: 'slate', feet: 'shoes', extras: ['satchel', 'ledger-strap'] },
      { kit: 'errand-runner', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', coat: 'none', legs: 'breeches', legColour: 'acc', feet: 'boots', extras: ['satchel', 'braces'], extraColour: 'bark' },
      { kit: 'scribe-smock', top: 'smock', topColour: 'main', sleeves: 'long', hem: .62, legs: 'trousers', legColour: 'brown', feet: 'shoes', extras: ['ledger-strap', 'pouches'], f: { top: 'dress', legs: 'skirt', hem: .36 } },
    ],
    looks: [
      { hat: 'beret', hatColour: 'wine', hair: 'short', beard: 'none' },
      { hat: 'cap', hatColour: 'slate', hair: 'topknot', beard: 'stubble', f: { hat: 'none', hair: 'bob', beard: 'none' } },
    ],
  },
  tavern_keeper: { // ruddy, stout, shirtsleeves, leather vest or apron, a bar towel over the shoulder; the mug is in hand (figure.ts 'mug')
    recipes: [
      { kit: 'barkeep-vest', top: 'shirt', topColour: 'linen', sleeves: 'rolled', coat: 'jerkin', coatColour: 'leather', coatLength: .84, coatButtons: 0, apron: 'half', apronColour: 'cream', legs: 'trousers', legColour: 'brown', feet: 'shoes', extras: ['towel', 'keys'], f: { legs: 'skirt', hem: .4 } },
      { kit: 'cellarman', top: 'shirt', topColour: 'undyed', sleeves: 'rolled', coat: 'waistcoat', coatColour: 'main', coatLength: .86, coatButtons: 6, apron: 'cook', apronColour: 'cream', legs: 'trousers', legColour: 'slate', feet: 'boots', extras: ['towel', 'pouches'] },
      { kit: 'innkeeper-sleeves', top: 'shirt', topColour: 'cream', sleeves: 'long', apron: 'work', apronColour: 'bark', legs: 'breeches', legColour: 'sand', feet: 'shoes', extras: ['towel', 'braces'], extraColour: 'wine', f: { legs: 'skirt', hem: .36 } },
    ],
    looks: [
      { hat: 'none', hair: 'bald', beard: 'mutton', f: { beard: 'none', hair: 'bun' } },
      { hat: 'cap', hatColour: 'canvas', hair: 'curly', beard: 'full', f: { beard: 'none', hat: 'kerchief', hatColour: 'madder', hair: 'braid' } },
    ],
  },
  priest: { // plain dark robe, rope belt, a wooden symbol on a cord, tonsured or grey hair; hands clasped (figure.ts 'clasp')
    recipes: [
      { kit: 'plain-dark-robe', top: 'robe', topColour: '#2c2a2b', sleeves: 'long', hem: .1, flare: .1, legs: 'robe', legColour: '#2c2a2b', feet: 'shoes', footColour: 'black', belt: 'rope', extras: ['symbol'] },
      { kit: 'brown-habit-mantle', top: 'robe', topColour: 'brown', sleeves: 'long', hem: .12, flare: .08, legs: 'robe', legColour: 'brown', feet: 'sandals', belt: 'rope', cloak: 'mantle', cloakColour: '#3a3532', extras: ['symbol'] },
      { kit: 'cassock-surplice', top: 'robe', topColour: '#242326', sleeves: 'long', hem: .08, flare: .06, legs: 'robe', legColour: '#242326', feet: 'shoes', footColour: 'black', belt: '#1f1d1e', apron: 'tabard', apronColour: 'cream', extras: ['symbol'] },
    ],
    looks: [
      { hat: 'none', hair: 'bald', beard: 'none', f: { hat: 'coif', hatColour: 'cream', hair: 'bun' } },
      { hat: 'none', hair: 'wispy', beard: 'moustache', f: { beard: 'none', hat: 'kerchief', hatColour: 'ash', hair: 'bun' } },
    ],
  },
};

export const OUTFIT_ARCHETYPES: readonly string[] = Object.keys(SPECS);
/** True for archetypes that wear outfits from this table (the four faction crews keep their own models). */
export const hasOutfits = (archetype: string) => archetype in SPECS;

function resolveColour(tok: string | undefined, who: WearerInfo, fallback: string): string {
  if (!tok) return fallback;
  if (tok[0] === '#') return tok;
  if (tok === 'main') return who.coat;
  if (tok === 'acc') return who.accent;
  return (DYES as Record<string, string>)[tok] ?? fallback;
}
const darker = (hex: string, k: number) => { const n = parseInt(hex.slice(1), 16); const c = (v: number) => Math.round(Math.max(0, Math.min(255, v * k))).toString(16).padStart(2, '0'); return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`; };

/** The outfit worn by (archetype, slot). Pure and stable: the same inputs always give the same outfit. */
export function outfitFor(archetype: string, slot: number, who: WearerInfo): NpcOutfit | undefined {
  const sp = SPECS[archetype];
  if (!sp) return undefined;
  const R = sp.recipes.length, V = sp.looks.length, s = ((Math.floor(slot) % (R * V)) + R * V) % (R * V);
  // Slot s wears recipe s % R; its look steps along a rotated diagonal ((s / R) + recipe) so that, even when there are more looks
  // than the six slots can pair with one recipe each (merchants: 3 x 3), every look shows up and no two slots share a pair.
  const rec = sp.recipes[s % R], look = sp.looks[(Math.floor(s / R) + (s % R)) % V];
  const pick = (r: Rec & { f?: Rec }): Rec => (who.female && r.f ? { ...r, ...r.f } : r);
  const m: Rec = { ...BASE, ...pick(rec), ...pick(look) };
  // A woman keeps the recipe's clothes but a feminine look (so a look's hat / hair / beard come from its own f overrides).
  if (who.female && !look.f) m.beard = 'none';
  if (who.age === 'old' && archetype !== 'merchant' && m.hair !== 'bald' && m.hair !== 'shaved') m.hair = m.hair === 'long' || m.hair === 'braid' || m.hair === 'bun' ? m.hair : 'wispy';
  const top = resolveColour(m.topColour, who, DYES.linen);
  const hat = (m.hat ?? 'none') as HatKind;
  const rnd = hashSeed(`outfit:${archetype}:${s}`);
  return {
    kit: m.kit!, top: m.top!, topColour: top, topLight: resolveColour(m.topLight, who, darker(top, 1.12)), sleeves: m.sleeves!,
    hem: m.hem!, flare: m.flare!, ragged: !!m.ragged,
    coat: m.coat!, coatColour: resolveColour(m.coatColour, who, DYES.brown), coatLength: m.coatLength!, coatButtons: m.coatButtons!, coatCollar: m.coatCollar!,
    apron: m.apron!, apronColour: resolveColour(m.apronColour, who, DYES.cream),
    cloak: m.cloak!, cloakColour: resolveColour(m.cloakColour, who, DYES.bark), hooded: !!m.hooded,
    legs: m.legs!, legColour: resolveColour(m.legColour, who, DYES.brown),
    feet: m.feet!, footColour: resolveColour(m.footColour, who, DYES.leather),
    belt: m.belt === null ? null : m.belt === 'rope' ? DYES.sand : resolveColour(m.belt, who, DYES.leather), beltBuckle: m.beltBuckle ?? '#a98a43', sword: !!m.sword,
    hat, hatColour: resolveColour(m.hatColour, who, DYES.brown), hatBand: resolveColour(m.hatBand, who, DYES.leather),
    hair: m.hair! as HairKind, beard: m.beard! as BeardKind, earring: !!m.earring || (rnd % 7 === 0 && archetype !== 'child'),
    extras: [...(m.extras ?? [])], extraColour: resolveColour(m.extraColour, who, DYES.leather), baldric: false,
  };
}

/** Stable string over every garment parameter that changes the silhouette or look (not the skin / hair colour). */
export function outfitSignature(o: NpcOutfit): string {
  return [o.top, o.topColour, o.sleeves, o.hem.toFixed(2), o.coat, o.coatColour, o.coatLength.toFixed(2), o.apron, o.cloak, o.hooded, o.legs, o.legColour, o.feet, o.hat, o.hatColour,
    o.hair, o.beard, o.extras.join('+'), o.belt ?? '-'].join('|');
}
/** Coarser silhouette key: garment shapes only, ignoring colours (what a viewer sees at distance). */
export function silhouetteKey(o: NpcOutfit): string {
  return [o.top, o.sleeves, o.hem.toFixed(1), o.coat, o.coatLength.toFixed(1), o.apron, o.cloak, o.legs, o.feet, o.hat, o.hair, o.beard].join('|');
}
/** The sea captain's combination: frock coat + tricorn + baldric. Exclusive to 'player-captain'. */
export const isCaptainCombo = (o: NpcOutfit) => o.coat === 'frock' && o.hat === 'tricorn' && o.baldric;
