// Hand props for station poses. Each prop is one shared vertex-colored geometry (drawn with the shared character
// material). Local frame: origin at the hand grip, +Z = the tool's working direction, +Y = the tool's "up".
import * as THREE from 'three';
import type { Quality } from '../../state/store';
import { PALETTE } from '../palette';
import { MeshBuilder, col } from './builder';
import { surfaceColor } from './materials';

export type PropId = 'hammer' | 'bucket' | 'rod' | 'rammer' | 'ball' | 'ledger' | 'cutlass' | 'dagger' | 'harpoon' | 'tankard' | 'line' | 'rope' | 'pistol';
export const PROP_IDS: readonly PropId[] = ['hammer', 'bucket', 'rod', 'rammer', 'ball', 'ledger', 'cutlass', 'dagger', 'harpoon', 'tankard', 'line', 'rope', 'pistol'];

/** Fishing rod length (grip → tip) and other prop dimensions the animator needs. */
export const ROD_TIP = 2.2;
export const RAMMER_HEAD = 1.15;

/**
 * How a hand holds each prop, in the prop's local frame. figure.ts turns the holding hand so its grip channel
 * (reference-hands.ts GRIP.axis) runs along `axis`. `sign` 1: the channel's +end (thumb / index side) must point along
 * +axis (blades and tools come out of the top of the fist); 0: either end (shafts, rope). `body`, when set: the
 * direction from the handle to the prop's bulk, which must lie beyond the curled fingers (the hand's palm normal N),
 * so the hand also rolls about the handle (mug beside the fingers, bucket below the bail, book past the edge).
 * Props without an entry (ball, line) aren't gripped.
 */
export interface PropGrip { readonly axis: THREE.Vector3; readonly sign: 0 | 1; readonly body?: THREE.Vector3 }
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1), NEG_Y = new THREE.Vector3(0, -1, 0);
export const PROP_GRIP: Readonly<Partial<Record<PropId, PropGrip>>> = {
  cutlass: { axis: AZ, sign: 1 }, dagger: { axis: AZ, sign: 1 }, hammer: { axis: AZ, sign: 1 }, rod: { axis: AZ, sign: 1 },
  rammer: { axis: AZ, sign: 0 }, harpoon: { axis: AZ, sign: 0 }, rope: { axis: AZ, sign: 0 },
  tankard: { axis: AY, sign: 0, body: AZ },
  // Heavy sidearm: the handle runs along Y, the slide and barrel are the bulk beyond the curled fingers (+Z).
  pistol: { axis: AY, sign: 0, body: AZ },
  bucket: { axis: AX, sign: 0, body: NEG_Y },
  ledger: { axis: AX, sign: 0, body: AZ },
};
/** Tankard: handle bar (grip) to mug centre. The handle is a real loop standing off the mug so fingers fit through. */
export const TANKARD_OFFSET = 0.13;
/** Ledger: grip on its near edge; the book extends this far beyond it (+Z). */
export const LEDGER_EDGE = 0.05;

const cache = new Map<string, THREE.BufferGeometry>();

export function propGeometry(id: PropId, quality: Quality): THREE.BufferGeometry {
  const lo = quality === 'low';
  const key = `${id}|${lo ? 'lo' : 'hi'}`;
  let g = cache.get(key);
  if (g) return g;
  const m = new MeshBuilder();
  const wood = col(PALETTE.woodLight), woodDark = col(PALETTE.woodDark), metal = col('#4a4d54'), steel = col('#c9cdd4');
  // Brass fittings, as on the reference sheets' blades, tankards and tools.
  const brass = col('#c39a3e'), leather = col('#4a2f1e'), rope = col('#c2a26a');
  for (const c of [metal, steel, brass]) surfaceColor(c, 'metal');
  for (const c of [wood, woodDark]) surfaceColor(c, 'wood');
  surfaceColor(leather, 'leather');
  switch (id) {
    case 'hammer':
      m.paint(wood).between(0, 0, -0.05, 0, 0, 0.33, 0.035, 0.035);
      if (!lo) m.paint(leather).between(0, 0, -0.05, 0, 0, 0.08, 0.042, 0.042);
      m.paint(metal).box(0.075, 0.17, 0.075, 0, 0.03, 0.34);
      if (!lo) m.paint(brass).box(0.082, 0.025, 0.082, 0, -0.035, 0.34);
      break;
    case 'bucket':
      m.paint(wood).cyl(0.165, 0.13, 0.25, lo ? 6 : 8, 0, -0.21, 0, { flatFront: false });
      if (!lo) for (const y of [-0.12, -0.29]) m.paint(woodDark).cyl(0.17 - (y + 0.12) * -0.2, 0.17 - (y + 0.12) * -0.2, 0.025, 8, 0, y, 0, { open: true, flatFront: false });
      m.paint(col('#3c8fa0')).cyl(0.15, 0.15, 0.012, lo ? 6 : 8, 0, -0.1, 0, { flatFront: false });
      m.paint(metal).between(-0.16, -0.09, 0, -0.02, 0.0, 0, 0.018, 0.018);
      m.paint(metal).between(0.16, -0.09, 0, 0.02, 0.0, 0, 0.018, 0.018);
      m.paint(metal).box(0.06, 0.02, 0.02, 0, 0.0, 0);
      break;
    case 'rod':
      m.paint(col('#b8925a')).between(0, 0, -0.28, 0, 0, 0.25, 0.04, 0.04);
      m.paint(col('#6b4a2a')).between(0, 0, 0.25, 0, 0, 1.2, 0.028, 0.028);
      m.paint(col('#6b4a2a')).between(0, 0, 1.2, 0, 0, ROD_TIP, 0.015, 0.015);
      m.paint(metal).cyl(0.045, 0.045, 0.035, 6, 0, -0.055, 0.1, { rz: Math.PI / 2, flatFront: false });
      if (!lo) m.paint(metal).box(0.012, 0.012, 0.012, 0, 0.01, ROD_TIP);
      break;
    case 'rammer':
      m.paint(wood).between(0, 0, -0.55, 0, 0, RAMMER_HEAD - 0.06, 0.04, 0.04);
      m.paint(col('#cdb88f')).cyl(0.075, 0.075, 0.18, lo ? 6 : 8, 0, 0, RAMMER_HEAD, { rx: Math.PI / 2, flatFront: false });
      break;
    case 'ball':
      m.paint(col('#26272c')).ball(0.11, lo ? 0 : 1, 0, 0, 0);
      break;
    case 'ledger': {
      // Held by its near (bottom) edge: the book starts LEDGER_EDGE past the grip and extends 0.22 along +Z.
      const z = LEDGER_EDGE + 0.11;
      m.paint(col('#5a2f1e')).box(0.3, 0.025, 0.22, 0, -0.012, z);
      m.paint(col('#f3ead2')).box(0.135, 0.02, 0.2, -0.07, 0.008, z, 0, 0, -0.12);
      m.paint(col('#f3ead2')).box(0.135, 0.02, 0.2, 0.07, 0.008, z, 0, 0, 0.12);
      if (!lo) m.paint(col(PALETTE.gold)).box(0.012, 0.03, 0.22, 0, 0.0, z);
      break;
    }
    case 'cutlass':
      m.paint(leather).between(0, 0, -0.07, 0, 0, 0.06, 0.035, 0.035);
      m.paint(brass).box(0.12, 0.03, 0.03, 0, 0, 0.07);
      if (!lo) m.paint(brass).between(0, 0.05, -0.06, 0, 0.05, 0.07, 0.015, 0.015);
      m.paint(steel).between(0, 0, 0.08, 0, 0.012, 0.48, 0.012, 0.055);
      m.paint(steel).between(0, 0.012, 0.48, 0, 0.06, 0.78, 0.01, 0.045);
      break;
    case 'dagger':
      m.paint(leather).between(0, 0, -0.06, 0, 0, 0.05, 0.03, 0.03);
      m.paint(brass).box(0.09, 0.025, 0.025, 0, 0, 0.06);
      m.paint(steel).between(0, 0, 0.07, 0, 0, 0.24, 0.01, 0.045);
      m.paint(steel).between(0, 0, 0.24, 0, 0, 0.34, 0.008, 0.02);
      break;
    case 'pistol':
      // Desert Eagle silhouette: raked grip, heavy slide, brass band, short barrel. Origin at the grip, barrel toward +Z.
      m.paint(leather).box(0.045, 0.14, 0.055, 0, -0.005, -0.005, -0.12, 0, 0);
      m.paint(metal).box(0.05, 0.05, 0.2, 0, 0.085, 0.07);
      m.paint(steel).box(0.056, 0.05, 0.27, 0, 0.125, 0.12);
      m.paint(metal).between(0, 0.125, 0.25, 0, 0.125, 0.36, 0.02, 0.02);
      m.paint(metal).box(0.022, 0.014, 0.075, 0, 0.045, 0.085);
      if (!lo) {
        m.paint(brass).box(0.06, 0.02, 0.07, 0, 0.125, 0.04);
        m.paint(metal).box(0.014, 0.02, 0.016, 0, 0.16, 0.26);
        m.paint(metal).box(0.03, 0.03, 0.03, 0, 0.14, -0.02);
      }
      break;
    case 'harpoon':
      m.paint(col('#6b4a2a')).between(0, 0, -0.95, 0, 0, 1.25, 0.04, 0.04);
      if (!lo) m.paint(rope).between(0, 0, 0.95, 0, 0, 1.15, 0.055, 0.055);
      m.paint(steel).between(0, 0, 1.25, 0, 0, 1.55, 0.015, 0.05);
      m.paint(steel).between(0, 0.0, 1.3, 0, 0.09, 1.2, 0.012, 0.02);
      m.paint(steel).between(0, 0.0, 1.3, 0, -0.09, 1.2, 0.012, 0.02);
      break;
    case 'tankard': {
      // Mug TANKARD_OFFSET beyond the grip; the handle is a D loop (grip bar + two arms) the fingers pass through.
      const z = TANKARD_OFFSET;
      m.paint(col('#8a6a3a')).cyl(0.075, 0.08, 0.17, lo ? 6 : 8, 0, 0.02, z, { flatFront: false });
      if (!lo) for (const y of [-0.04, 0.08]) m.paint(brass).cyl(0.083, 0.083, 0.02, 8, 0, y, z, { open: true, flatFront: false });
      m.paint(col('#f2ead8')).cyl(0.07, 0.07, 0.02, lo ? 6 : 8, 0, 0.11, z, { flatFront: false });
      m.paint(brass).box(0.022, 0.15, 0.022, 0, 0.015, -0.005);
      for (const y of [-0.055, 0.085]) m.paint(brass).box(0.022, 0.022, z - 0.07, 0, y, (z - 0.07) / 2 - 0.005);
      break;
    }
    case 'line':
      m.paint(col('#efe9d8')).box(0.012, 1, 0.012, 0, -0.5, 0);
      break;
    case 'rope':
      // Hauling line through the grip (+Z = up toward the yard): long enough that sliding it along its axis
      // (the pose hands it from hand to hand) never shows an end.
      m.paint(rope).between(0, 0, -1.6, 0, 0, 2.6, 0.032, 0.032);
      break;
  }
  g = m.build(false);
  cache.set(key, g);
  return g;
}
