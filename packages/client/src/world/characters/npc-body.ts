// Body of an archetype NPC with a wardrobe outfit (npc-outfits.ts): the same layering as the captain's builder (legs, feet,
// belt, trunk, coat, sleeves, apron / drape, accessories, hands, head, hair, headwear) but every piece comes from the outfit,
// built with garments.ts / npc-garments.ts. Only the 19 original bones are used. Called by reference-body.ts.
import * as T from 'three';
import { B, LEN, Y } from './rig';
import type { RefCtx, Sculpt } from './sculpt';
import { buildHead } from './reference-head';
import { buildHand } from './reference-hands';
import { buildHair, buildHeadwear } from './reference-hair';
import { PAL, belt, boots, breeches, coat, shade, shirt, sleeves, type CoatStyle } from './garments';
import { DYES, type NpcOutfit } from './npc-outfits';
import {
  arms, bangles, bareLegs, bodice, braces, drape, feet, keys, knife, neckerchief, panel, patches, plainBelt, pouches, ropeCoil, sash, satchel, skirtHalves,
  studs, symbol, toolBelt, towel, trousers,
} from './npc-garments';
import { foldLathe } from './cloth-geo';

const PI = Math.PI;
const mix = (a: string, b: string, t: number) => new T.Color(a).lerp(new T.Color(b), t).getStyle();

/** Coat style of an outfit's coat layer (jacket / justaucorps / waistcoat / jerkin). */
export function coatStyleOf(o: NpcOutfit): CoatStyle {
  const long = o.coat === 'justaucorps' || o.coat === 'jacket', leatherish = o.coat === 'jerkin';
  return {
    colour: o.coatColour, light: leatherish ? shade(o.coatColour, 1.25) : shade(o.coatColour, o.coat === 'waistcoat' ? 1.1 : 1.16), dark: shade(o.coatColour, .8),
    length: o.coatLength, flare: o.coat === 'justaucorps' ? .12 : o.coat === 'jacket' ? .05 : .0, buttons: o.coatButtons, collar: o.coat === 'waistcoat' || leatherish ? 'none' : o.coatCollar === 'none' ? 'stand' : o.coatCollar,
    lapel: o.coat === 'justaucorps' || (o.coat === 'jacket' && o.coatCollar === 'turned'), vent: long, pockets: o.coat !== 'jerkin' && o.coat !== 'justaucorps',
    button: o.coat === 'justaucorps' ? PAL.brass : leatherish ? '#8a8378' : shade(o.coatColour, .7), cuff: 'plain', rolled: false,
  };
}

export function sculptNpc(r: RefCtx): Sculpt {
  const { s, d, c } = r, o = c.outfit!;
  s.tidy = !o.ragged && !o.extras.includes('patches');
  const skin = c.skin, rope = o.belt === DYES.sand;
  const seed = [...c.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 997, 7);
  const wrist = Y.shoulder - LEN.upperArm - LEN.foreArm;
  const shift = (hex: string, k: number) => shade(hex, k);
  const hasSkirt = o.top === 'smock' || o.top === 'tunic' || o.top === 'dress' || o.top === 'robe';

  // Legs and feet.
  if (o.legs === 'breeches') breeches(s, d, { colour: o.legColour, band: PAL.leather, baggy: 1.3 });
  else if (o.legs === 'skirt' || o.legs === 'robe') bareLegs(s, d, { skin });
  else trousers(s, d, { kind: o.legs, colour: o.legColour, skin, tuck: o.feet === 'boots', ragged: o.ragged, light: shift(o.legColour, 1.22), seed });
  if (o.feet === 'boots') boots(s, d, { leather: o.footColour, cuff: shift(o.footColour, 1.3), strap: shift(o.footColour, 1.6), buckle: PAL.iron, sole: '#17110f', slim: .94 });
  else feet(s, d, { kind: o.feet, colour: o.feet === 'wraps' ? mix(o.legColour, '#b8aa86', .5) : o.footColour, skin });

  // Belt.
  if (o.belt && !hasSkirt) { if (o.sword) belt(s, d, { leather: o.belt, buckle: o.beltBuckle }); else plainBelt(s, d, { colour: o.belt, buckle: o.beltBuckle, rope }); }

  // Trunk: shirt or closed bodice (+ skirt on the skirt bones).
  const coated = o.coat === 'jacket' || o.coat === 'justaucorps';
  if (hasSkirt) {
    bodice(s, d, { colour: o.topColour, light: o.topLight, cinch: o.top === 'dress' ? .06 : 0, ragged: o.ragged });
    skirtHalves(s, d, { colour: o.topColour, trim: o.top === 'robe' || o.top === 'dress' ? o.topLight : undefined, hem: o.hem, flare: o.flare, ragged: o.ragged, seed, gap: o.hem < .3 && o.legs === 'robe' ? .035 : undefined });
    if (o.belt) plainBelt(s, d, { colour: o.belt, buckle: o.beltBuckle, rope });
  } else {
    shirt(s, d, { colour: o.topColour, skin, open: o.top === 'blouse' ? .24 : coated || o.coat === 'waistcoat' ? .5 : .36 });
  }
  if (o.coat !== 'none') coat(s, d, coatStyleOf(o));
  if (coated) sleeves(s, d, { ...coatStyleOf(o), skin, bulk: 1.14, cuffR: 1.55 });
  else arms(s, d, { kind: o.sleeves, colour: o.topColour, light: o.topLight, skin, ragged: o.ragged });

  // Apron / tabard / drapes.
  const tw = d.tw;
  if (o.apron === 'cook' || o.apron === 'leather') {
    panel(s, d, { face: 1, y0: 1.42, y1: o.apron === 'cook' ? .46 : .5, w0: tw * .52, w1: tw * .98, colour: o.apronColour, trim: o.apron === 'leather' ? shade(o.apronColour, 1.5) : undefined, seed });
    for (const side of [-1, 1]) s.paint(shade(o.apronColour, .9), B.chest, o.apron === 'leather' ? 'leather' : 'cloth').line([[side * tw * .5, 1.42, tw * .4], [side * .07, 1.57, .09], [0, 1.62, -.03]], .007);
    s.paint(shade(o.apronColour, .9), B.spine, 'cloth').line([[-tw * .9, 1.03, 0.05], [0, 1.03, -d.wd * 1.2], [tw * .9, 1.03, 0.05]], .006);
  } else if (o.apron === 'work' || o.apron === 'half') {
    panel(s, d, { face: 1, y0: 1.03, y1: o.apron === 'half' ? .66 : .54, w0: d.ww * 1.05, w1: d.ww * 1.18, colour: o.apronColour, trim: o.apron === 'half' ? shade(o.apronColour, .8) : undefined, seed });
    s.paint(shade(o.apronColour, .85), B.spine, 'cloth').line([[-d.ww * 1.1, 1.02, .02], [0, 1.02, -d.wd * 1.2], [d.ww * 1.1, 1.02, .02]], .006);
  } else if (o.apron === 'tabard') {
    for (const face of [1, -1] as const) panel(s, d, { face, y0: 1.58, y1: .52, w0: tw * .5, w1: tw * .56, colour: o.apronColour, trim: c.accent, seed });
    s.paint(c.accent, B.chest, 'cloth').add(new T.BoxGeometry(.034, .34, .006), 0, 1.3, d.td * 1.12 + .03);
    s.paint(c.accent, B.chest, 'cloth').add(new T.BoxGeometry(.15, .034, .006), 0, 1.38, d.td * 1.12 + .031);
  }
  if (o.cloak !== 'none') {
    const col = o.cloakColour, trim = shade(col, .8);
    if (o.cloak === 'shawl') drape(s, d, { colour: col, trim, hemFront: 1.22, hemBack: 1.0, open: .48, spread: .035, seed });
    else if (o.cloak === 'mantle') drape(s, d, { colour: col, trim, hemFront: 1.12, hemBack: .78, open: .5, spread: .06, ragged: o.ragged, seed });
    else if (o.cloak === 'blanket') drape(s, d, { colour: col, trim: mix(col, '#c9b88a', .5), hemFront: .98, hemBack: .6, open: .5, spread: .08, ragged: true, seed, thick: true });
    else if (o.cloak === 'oilskin') drape(s, d, { colour: col, trim, hemFront: .92, hemBack: .55, open: .55, spread: .07, seed, thick: true });
    else drape(s, d, { colour: col, trim, hemFront: .86, hemBack: .5, open: .52, spread: .07, seed });
  }

  // Accessories.
  const ex = new Set(o.extras), ec = o.extraColour;
  if (ex.has('braces')) braces(s, d, { colour: ec });
  if (ex.has('sash')) sash(s, d, { colour: ec, trim: PAL.brass });
  if (ex.has('neckerchief')) neckerchief(s, d, { colour: ec });
  if (ex.has('mask')) s.paint(mix(o.hatColour, '#1c1b1c', .6), B.chest, 'cloth').add(foldLathe([{ y: 1.685, r: .1, rz: .108 }, { y: 1.645, r: .112, rz: .115 }, { y: 1.585, r: .122, rz: .108 }], s.low ? 7 : s.seg, { thick: .005 }), 0, 0, 0);
  if (ex.has('pouches')) pouches(s, d, { colour: shade(PAL.leatherWorn, 1.1) });
  if (ex.has('keys')) keys(s, d);
  if (ex.has('satchel')) satchel(s, d, { strap: shade(o.extraColour === DYES.leather ? DYES.tan : ec, 1), bag: shade(DYES.tan, .9), herbs: ex.has('herbs') });
  else if (ex.has('herbs')) satchel(s, d, { strap: DYES.tan, bag: shade(DYES.bark, 1), herbs: true, right: true });
  if (ex.has('tools')) toolBelt(s, d);
  if (ex.has('towel')) towel(s, d, { colour: DYES.cream, stripe: DYES.indigo });
  if (ex.has('symbol')) symbol(s, d, { wood: '#8a6a44', cord: '#2a2018' });
  if (ex.has('bangles')) bangles(s, d, { colour: PAL.brass });
  if (ex.has('ropecoil')) ropeCoil(s, d, { colour: DYES.sand });
  if (ex.has('knife')) knife(s, d);
  if (ex.has('studs')) studs(s, d, { length: o.coatLength, colour: '#b0aca0' });
  if (ex.has('ledger-strap')) s.paint('#3a2a20', B.hips, 'leather').add(new T.BoxGeometry(.04, .13, .1), d.ww * 1.1 + .045, .86, .02, 1, 1, 1, 0, 0, 0);
  if (ex.has('patches')) patches(s, d, { colour: mix(o.legColour, DYES.ochre, .5), seed, legs: o.legs !== 'skirt' && o.legs !== 'robe', sleeves: o.sleeves !== 'none' });

  // Hands, head, hair, headwear (shared region builders).
  for (const side of [-1, 1]) {
    s.region = 'hands';
    buildHand(r, side, side * d.sh, wrist, side > 0 ? B.hdL : B.hdR);
    s.region = 'body';
  }
  s.region = 'head'; buildHead(r);
  s.region = 'hair'; buildHair(r);
  s.region = 'headwear'; buildHeadwear(r);
  s.region = 'body';
  return s;
}
