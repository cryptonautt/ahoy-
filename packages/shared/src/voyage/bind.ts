// Bind points ("home port"): the lighthouse of each island's village. The choice lives in the player's LandProgress.flags as
// `bind:<pointId>` (exactly one at a time), so it rides the existing save and needs no new profile fields.
import { ISLANDS, clearOfIslands, groundY, landAt } from '../islands.js';
import { doorOf, islandLayout } from '../settlements.js';
import { VOYAGE } from './config.js';

export interface BindPoint {
  id: string; islandId: string; name: string;
  /** Where you stand to set it, and where you wake after a defeat on this island (dry, outside the lighthouse). */
  x: number; z: number;
  /** Open-sea launch point for a bound player's next voyage (clear of every island). */
  seaX: number; seaZ: number;
}

export const BIND_PREFIX = 'bind:';
export const bindOf = (flags: readonly string[]): string | undefined => flags.find(f => f.startsWith(BIND_PREFIX))?.slice(BIND_PREFIX.length);
/** New flag list with exactly one bind flag (replacing any earlier one). */
export const withBind = (flags: readonly string[], pointId: string): string[] => [...flags.filter(f => !f.startsWith(BIND_PREFIX)), BIND_PREFIX + pointId];

let memo: BindPoint[] | null = null;
export function bindPoints(): BindPoint[] {
  if (memo) return memo;
  const out: BindPoint[] = [];
  for (const def of ISLANDS) {
    const village = islandLayout(def).settlements[0];
    const b = village?.buildings.find(x => x.kind === 'lighthouse');
    if (!village || !b) continue;
    const door = doorOf(b);
    // Open sea beyond the island, on the door's side first, then sweeping round until the point is clear water.
    const base = Math.atan2(door.z - def.z, door.x - def.x);
    let sea = { x: def.x + Math.cos(base) * (def.radius + VOYAGE.bind.launchOutM), z: def.z + Math.sin(base) * (def.radius + VOYAGE.bind.launchOutM) };
    for (let k = 0; k < 24; k++) {
      const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.3;
      const p = { x: def.x + Math.cos(a) * (def.radius + VOYAGE.bind.launchOutM), z: def.z + Math.sin(a) * (def.radius + VOYAGE.bind.launchOutM) };
      if (clearOfIslands(p.x, p.z, 40) && groundY(p.x, p.z) < -6) { sea = p; break; }
    }
    out.push({ id: `bind_${def.id}`, islandId: def.id, name: `${village.name} Lighthouse`, x: door.x, z: door.z, seaX: sea.x, seaZ: sea.z });
  }
  return (memo = out);
}
export const bindPointById = (id: string | undefined): BindPoint | undefined => (id ? bindPoints().find(b => b.id === id) : undefined);
/** The bind point whose island a position stands on (for "died here" checks). */
export const bindIslandAt = (x: number, z: number): string | undefined => landAt(x, z)?.id;
