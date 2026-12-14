// The player's captain (reference-cast id 'player-captain'). Outfit (screen recording of a 3D viewer, Recording 2026-12-14), in natural weathered fabrics:
// a charcoal wool long coat, an undyed linen shirt, brown wool breeches, tall brown leather boots with turned knee cuffs, leather
// belts, straps and bracers with iron buckles. Every garment comes from the parametrised pieces in garments.ts; the head (a face scan), the hands and
// the tricorn + bandana (Jack Sparrow's) are baked offline by scripts/bake-captain-scan.mjs and decoded by captain-scan.ts.
//
// Region tallies (reference-budget.test.ts): body here, 'hands' / 'head' / 'headwear' from the scan parts (no separate hair: the scan is bald).
import type { BufferGeometry } from 'three';
import { B, LEN, Y } from './rig';
import type { RefCtx, Sculpt } from './sculpt';
import { addScanParts, scanHandParts, scanHeadParts } from './captain-scan';
import { COAT_FROCK, baldric, belt, boots, bracers, breeches, coat, shirt, sleeves } from './garments';

/** The captain's outfit in weathered, muted natural dyes: charcoal wool coat, undyed linen shirt, brown wool breeches, vegetable-tanned leather. */
export const OUTFIT = {
  coat: '#35353a', coatLight: '#4a4a4d', coatDark: '#242427', shirt: '#b3a88f', breeches: '#40382e',
  band: '#4d3626', boot: '#4a3324', bootCuff: '#3b281c', strap: '#5c4130', strapLight: '#725341', pouch: '#3b2b1f', iron: '#4b4c4f', sole: '#1f1914',
} as const;

/** The captain's coat: heavy wool with worn lighter edges, plain front (no buttons), turned cuffs, back vent, long skirt. */
export const CAPTAIN_COAT = { ...COAT_FROCK, colour: OUTFIT.coat, light: OUTFIT.coatLight, dark: OUTFIT.coatDark, buttons: 0, length: .5, flare: .17, button: OUTFIT.iron, surface: 'cloth' as const };

export function sculptCaptain(r: RefCtx): Sculpt {
  const { s, d, c } = r;
  s.tidy = true;                                  // tailored wool, linen and hat felt: no random sewn patches or salt streaks
  for (const c of [OUTFIT.band, OUTFIT.boot, OUTFIT.bootCuff, OUTFIT.strap, OUTFIT.strapLight, OUTFIT.pouch]) s.surfaces.set(c, 'leather');
  const elbow = Y.shoulder - LEN.upperArm, wrist = elbow - LEN.foreArm;
  // Lower body first (legs, boots, belt), then the trunk layers outward: shirt, coat, baldric, necklaces.
  breeches(s, d, { colour: OUTFIT.breeches, band: OUTFIT.band, baggy: 1.15 });
  boots(s, d, { leather: OUTFIT.boot, cuff: OUTFIT.bootCuff, strap: OUTFIT.strap, buckle: OUTFIT.iron, sole: OUTFIT.sole, slim: 1.05 });
  belt(s, d, { leather: OUTFIT.band, buckle: OUTFIT.iron });
  shirt(s, d, { colour: OUTFIT.shirt, skin: c.skin, open: .55 });
  coat(s, d, CAPTAIN_COAT);
  sleeves(s, d, { ...CAPTAIN_COAT, skin: c.skin, bulk: 1.18, cuffR: 1.62 });
  bracers(s, d, { leather: OUTFIT.strap, lace: OUTFIT.strapLight, beads: OUTFIT.strap, bangle: OUTFIT.iron });
  baldric(s, d, { leather: OUTFIT.strap, light: OUTFIT.strapLight, iron: OUTFIT.iron, brass: OUTFIT.iron, pouch: OUTFIT.pouch });
  // Hands, head, hat and bandana come from the offline scan bake (captain-scan.ts / scripts/bake-captain-scan.mjs): Sparrow's hands at the
  // rig's wrist points (before `headFrom`, so they keep their size), then the face-scan head with Sparrow's tricorn and bandana (inside
  // the `headFrom` slice, so they receive HEAD_SCALE like the procedural head did). No separate hair: the scan is bald under the hat.
  addScanParts(s, scanHandParts(r.quality, d.sh, wrist));
  const headFrom = s.parts.length;
  addScanParts(s, scanHeadParts(r.quality));
  s.region = 'body';
  scaleAbout(s.parts.slice(headFrom), HEAD_SCALE, 0, 1.6, 0);
  return s;
}

/** Marker so tests can tell the captain from archetype captains (npc:captain:*), which keep the generic captain builder. */
export const isHeroCaptain = (id: string) => id === 'player-captain';

/**
 * The face scan is 0.35 m from chin to crown (a real adult head is ~0.23-0.25 m): scaled by .72 about (0, 1.6, 0) the head is 0.25 m,
 * the crown sits at 1.92 m and the head is ~1/7.7 of the body height, with the chin ~10 cm above the shoulder line. The neck cut
 * (y 1.575) stays inside the shirt collar (it moves to 1.582).
 */
export const HEAD_SCALE = .72;
function scaleAbout(parts: BufferGeometry[], k: number, cx: number, cy: number, cz: number): void {
  for (const g of parts) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setXYZ(i, cx + (p.getX(i) - cx) * k, cy + (p.getY(i) - cy) * k, cz + (p.getZ(i) - cz) * k);
    p.needsUpdate = true;
  }
}
