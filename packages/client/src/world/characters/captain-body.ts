// The weathered sea captain (reference-cast id 'player-captain'): a man of about fifty in a charcoal wool frock coat,
// black tricorn, diagonal baldric with an iron buckle, layered bead necklaces, baggy black breeches and knee boots,
// modelled on the turntable video IMG_0256.MOV. Every garment comes from the parametrised pieces in garments.ts; the head,
// hands, hair and hat reuse the shared region builders (reference-head / -hands / -hair) with the 'sea-captain' face.
//
// Region tallies (reference-budget.test.ts): body here, 'hands' / 'head' / 'hair' / 'headwear' set around their builders.
import type { BufferGeometry } from 'three';
import { B, LEN, Y } from './rig';
import type { RefCtx, Sculpt } from './sculpt';
import { buildHead } from './reference-head';
import { buildHand } from './reference-hands';
import { buildHair, buildHeadwear } from './reference-hair';
import { PAL, COAT_FROCK, baldric, belt, boots, bracers, breeches, coat, necklaces, shirt, sleeves } from './garments';

/** The captain's coat: charcoal wool with lighter worn edges, nine round buttons a side, turned cuffs, back vent. */
export const CAPTAIN_COAT = { ...COAT_FROCK, colour: PAL.coat, light: PAL.coatLight, dark: PAL.coatDark, buttons: 9, length: .52, flare: .15 };

export function sculptCaptain(r: RefCtx): Sculpt {
  const { s, d, c } = r;
  s.tidy = true;                                  // tailored wool, linen and hat felt: no random sewn patches or salt streaks
  const elbow = Y.shoulder - LEN.upperArm, wrist = elbow - LEN.foreArm;
  // Lower body first (legs, boots, belt), then the trunk layers outward: shirt, coat, baldric, necklaces.
  breeches(s, d, { colour: PAL.breeches, band: PAL.leather, baggy: 1.3 });
  boots(s, d, { leather: PAL.leather, cuff: PAL.leatherWorn, strap: PAL.leatherLight, buckle: PAL.iron, sole: '#17110f', slim: .86 });
  belt(s, d, { leather: PAL.leather, buckle: PAL.brass });
  shirt(s, d, { colour: PAL.shirt, skin: c.skin, open: .5 });
  coat(s, d, CAPTAIN_COAT);
  sleeves(s, d, { ...CAPTAIN_COAT, skin: c.skin, bulk: 1.18, cuffR: 1.62 });
  bracers(s, d, { leather: PAL.leather, lace: PAL.leatherLight, beads: '#3a6fb3', bangle: PAL.brass });
  baldric(s, d, { leather: '#2d231f', light: PAL.leatherLight, iron: PAL.iron, brass: PAL.brass, pouch: '#33271f' });
  necklaces(s, d, [
    { kind: 'beads', low: 1.40, neck: .082, size: .0095, colour: PAL.turquoise, colour2: '#1f6f68', count: r.quality === 'high' ? 18 : r.quality === 'medium' ? 12 : 6 },
    { kind: 'beads', low: 1.48, neck: .078, size: .0085, colour: PAL.coral, colour2: '#a63f2c', count: r.quality === 'high' ? 15 : r.quality === 'medium' ? 10 : 5 },
    { kind: 'cross', low: 1.34, neck: .07, colour: '#c7c9c8' },
    { kind: 'charm', low: 1.37, neck: .06, colour: PAL.bone },
  ]);
  for (const side of [-1, 1]) {
    s.region = 'hands';
    buildHand(r, side, side * d.sh, wrist, side > 0 ? B.hdL : B.hdR);
    s.region = 'body';
  }
  const headFrom = s.parts.length;
  s.region = 'head'; buildHead(r);
  s.region = 'hair'; buildHair(r);
  s.region = 'headwear'; buildHeadwear(r);
  s.region = 'body';
  scaleAbout(s.parts.slice(headFrom), HEAD_SCALE, 0, 1.6, 0);
  return s;
}

/** Marker so tests can tell the captain from archetype captains (npc:captain:*), which keep the generic captain builder. */
export const isHeroCaptain = (id: string) => id === 'player-captain';

/** The captain's head, hair and hat are drawn a little smaller than the shared head envelope (a lean man of fifty, not a chunky caricature). */
export const HEAD_SCALE = .92;
function scaleAbout(parts: BufferGeometry[], k: number, cx: number, cy: number, cz: number): void {
  for (const g of parts) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setXYZ(i, cx + (p.getX(i) - cx) * k, cy + (p.getY(i) - cy) * k, cz + (p.getZ(i) - cz) * k);
    p.needsUpdate = true;
  }
}
