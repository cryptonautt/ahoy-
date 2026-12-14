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

/** How far a planted foot presses into the surface at (x, z) (m): a little in sand and shallows, none on piers/rock. */
export function footSink(x: number, z: number, y: number): number {
  if (onPier(x, z)) return 0;
  if (y > 1.5 || y < -0.9) return 0;
  const edge = y < 0 ? Math.min(1, (y + 0.9) / 0.4) : Math.min(1, (1.5 - y) / 0.5);
  return 0.028 * Math.max(0, edge);
}

/** Unit ground normal at (x, z) from height differences of the walking surface (`step` m apart). Writes into `out`. */
export function standNormal(x: number, z: number, out: { x: number; y: number; z: number }, step = 0.5): void {
  const dx = standY(x + step, z) - standY(x - step, z), dz = standY(x, z + step) - standY(x, z - step);
  const k = 1 / Math.hypot(dx / (2 * step), 1, dz / (2 * step));
  out.x = -dx / (2 * step) * k; out.y = k; out.z = -dz / (2 * step) * k;
}
