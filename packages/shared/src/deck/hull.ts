// v4 Phase C (docs/v4-onboard-design.md §2.3): HullInfo for a player ship class WITHOUT three.js. Re-states the formulas
// client/src/world/ships.ts uses to build the hull (classConfig, CLASS_RIG, MAST_LAYOUT, halfWidth, deckSurface,
// castleBox, the gun / bow-chaser loops, mast radius and wheel z). deck-parity.test.ts checks the resulting anchors
// against ShipVisual.forClass(...).layout, so a drift in either copy fails the build.
import { SHIP_CLASSES } from '../balance.js';
import { hullFreeboard } from '../rules/index.js';
import type { ShipClassId } from '../types.js';
import type { CastleBox, HullInfo } from './layout.js';

/** ships.ts MAST_LAYOUT (z as a fraction of length). */
const MAST_Z: Record<number, number[]> = { 1: [0.05], 2: [0.2, -0.16], 3: [0.29, 0.02, -0.26], 4: [0.34, 0.12, -0.1, -0.31] };

/** ships.ts CLASS_RIG (only the parts that shape the deck). */
export const DECK_RIG: Record<ShipClassId, { masts: number; castle: boolean }> = {
  light_skiff: { masts: 1, castle: false },
  coastal_cutter: { masts: 2, castle: false },
  storm_brig: { masts: 3, castle: true },
  iron_frigate: { masts: 3, castle: true },
  sovereign: { masts: 4, castle: true },
};

/** Hull half-width profile, t = 0 at the stern .. 1 at the bow, as a fraction of beam/2 (= ships.ts halfWidth). */
export function halfWidth(t: number): number {
  if (t <= 0.42) return 0.8 + 0.2 * Math.sin((t / 0.42) * Math.PI * 0.5);
  const u = (t - 0.42) / 0.58;
  return Math.pow(Math.max(0, 1 - u * u), 0.62);
}

/** ships.ts HULL_SHAPE.gunwaleAboveDeck: the walkable deck sits this far below the gunwale curve. */
const GUNWALE_ABOVE_DECK = 0.18;

/** Walkable main-deck height (body-local y) at body-local z (= ships.ts deckSurface). */
export function deckSurface(length: number, fb: number, localZ: number): number {
  const t = Math.max(0, Math.min(1, localZ / length + 0.5));
  return fb + 0.35 * fb * Math.pow(1 - t, 3) + 0.5 * fb * Math.pow(t, 3) - GUNWALE_ABOVE_DECK;
}

/** HullInfo for a player ship class (input of buildDeckLayout). */
export function hullInfo(shipClass: ShipClassId): HullInfo {
  const s = SHIP_CLASSES[shipClass];
  const rig = DECK_RIG[shipClass];
  const L = s.length, B = s.beam;
  const freeboard = hullFreeboard(L);
  const deckY = (t: number) => freeboard + 0.35 * freeboard * Math.pow(1 - t, 3) + 0.5 * freeboard * Math.pow(t, 3);
  const mastR = 0.12 + L * 0.006;
  const masts = MAST_Z[rig.masts].map((zf) => ({ z: zf * L, r: mastR }));

  const guns: HullInfo['guns'] = [];
  const bowGuns: HullInfo['bowGuns'] = [];
  if (s.gunsPerSide > 0 || s.bowGuns > 0) {
    const gr = 0.13 + B * 0.015;
    const gl = 0.9 + B * 0.06;
    for (let i = 0; i < s.gunsPerSide; i++) {
      const t = s.gunsPerSide === 1 ? 0.45 : 0.22 + (i / (s.gunsPerSide - 1)) * 0.5;
      const z = -L / 2 + t * L;
      const w = (B / 2) * halfWidth(t);
      guns.push({ z, inboard: w - 0.3, r: gr });
    }
    for (let i = 0; i < s.bowGuns; i++) {
      const x = s.bowGuns === 1 ? 0 : (i / (s.bowGuns - 1) - 0.5) * B * 0.35;
      const z = L * 0.36;
      bowGuns.push({ x, z0: z - gl * 0.5, z1: z + gl * 0.6, r: gr });
    }
  }

  let castle: CastleBox | null = null;
  if (rig.castle) {
    const cl = L * 0.2, ch = Math.max(1, freeboard * 0.6);
    castle = { z0: -L / 2 + 0.2, z1: -L / 2 + 0.2 + cl, halfW: (B * 0.74) / 2, top: deckY(0.1) + ch - 0.2 };
  }
  const hz = -L * 0.36;
  const wr = 0.45 + L * 0.005;
  return {
    length: L, beam: B,
    deckAt: (z) => deckSurface(L, freeboard, z),
    halfBeamAt: (z) => (B / 2) * halfWidth(Math.max(0, Math.min(1, z / L + 0.5))),
    masts, guns, bowGuns, castle,
    wheel: { z: hz, r: wr },
    fishers: s.fishersAllowed, capacity: s.crewCapacity,
  };
}
