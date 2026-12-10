// Where a figure standing ashore puts its feet: on the ground, or on the planking when the spot is a pier.
// Pure: the shared terrain (groundY) and the shared pier geometry (docking.ts) decide, so the picture matches the rules.
import { caveEntrancePadY, onPier, pierOf, walkY } from '@ahoy/shared';

/** Height (m above the sea) of the surface a walker at (x, z) stands on. */
export function standY(x: number, z: number): number {
  const isl = onPier(x, z);
  const g = walkY(x, z);
  if (!isl) return caveEntrancePadY(x, z) ?? g;
  // The planking lies over the shore and the water: stand on whichever is higher (the deck rises over the beach, too).
  const deck = pierOf(isl)?.y ?? 0.7;
  return Math.max(g, deck);
}
