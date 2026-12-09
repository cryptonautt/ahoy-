// Pure rules for gear that opens places (voyage loop). Server enforces them; the client only reads them to draw the storm wall
// and to word its own toasts. Gate objects (Saltborn cave, Rumour Rock barrier) live in islands-mod/biomes.ts GATES.
import { ISLANDS, islandNear } from '../islands.js';
import { FETCH_QUEST } from '../islands-mod/biomes.js';
import { VOYAGE } from './config.js';
import { VOYAGE_ITEM } from './ids.js';

const held = (items: Record<string, number>, id: string): boolean => (items[id] ?? 0) > 0;

/** Tide charm: diving at Sleeper's Isle. Returns the in-world reason when blocked, else null. The boss relic charm also works. */
export function diveGateReason(items: Record<string, number>, x: number, z: number): string | null {
  const isle = islandNear(x, z, 2.5);
  if (!isle || isle.id !== 'sleepers_isle') return null;
  if (Math.hypot(x - FETCH_QUEST.x, z - FETCH_QUEST.z) <= VOYAGE.starterDiveFreeRadiusM) return null;   // the starter rudder-pin pool stays open
  if (held(items, VOYAGE_ITEM.gearTide) || held(items, 'relic_tide_charm')) return null;
  return 'The water around Sleeper\'s Isle runs too cold and dark to dive. A Tide Reaver\'s charm would keep you steady.';
}

export const STORM_WALL_ISLAND = 'lone_palm';
export const STORM_WALL_NOTICE = 'A wall of storm stands across the way and turns your ship back. Only a Stormcaller\'s sail will pass.';
export function stormWall(): { x: number; z: number; radius: number } {
  const d = ISLANDS.find(i => i.id === STORM_WALL_ISLAND)!;
  return { x: d.x, z: d.z, radius: d.radius + VOYAGE.stormWall.padM };
}
/** Sail aboard? Then the storm lets you through. */
export const canPassStormWall = (items: Record<string, number>): boolean => held(items, VOYAGE_ITEM.gearStorm);
/** Where a ship at (x,z) ends up if the wall stops it: pushed back out to the rim. Null = not inside the wall. */
export function stormWallPush(x: number, z: number): { x: number; z: number } | null {
  const w = stormWall();
  const dx = x - w.x, dz = z - w.z, d = Math.hypot(dx, dz);
  if (d >= w.radius) return null;
  const k = d > 1e-6 ? (w.radius + 0.5) / d : 0;
  return d > 1e-6 ? { x: w.x + dx * k, z: w.z + dz * k } : { x: w.x + w.radius + 0.5, z: w.z };
}
