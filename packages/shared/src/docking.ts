// AHOY docking. Every island's village has a pier (settlements.ts, kind 'dock'). A slow ship near it can moor alongside:
// the captain asks to dock, the ship eases into a berth on one side of the pier and stops, crew who step off land ON the
// pier (not in the water), and the ship may trade with the village market. Pure and deterministic: the server judges it, the
// client draws the same berths.

import { ISLANDS, type IslandDef } from './islands.js';
import { islandLayout, type Building } from './settlements.js';
import { SHIP_CLASSES } from './balance.js';
import type { ShipClassId } from './types.js';

export const DOCK = {
  /** A ship can ask to dock when its centre is within this distance (m) of its berth. */
  range: 60,
  /** ...and is moving slower than this (m/s). */
  maxSpeed: 4,
  /** Seconds the ship takes to ease into the berth. */
  tieUpSec: 4,
  /** Gap between hull and pier (m). */
  fender: 0.9,
  /** The tiller is shown a dock prompt from this far (m). */
  promptRange: 150,
  /** Seconds between village-market restocks. */
  marketRestockSec: 150,
  /** Fraction of the full stock the market has when it opens. */
  marketStockFrac: 1,
} as const;

export type DockSide = -1 | 1;

export interface Berth {
  islandId: string;
  side: DockSide;
  /** Where the ship's centre rests, and the heading it takes (bow seaward, parallel to the pier). */
  x: number;
  z: number;
  heading: number;
  /** Where crew step onto the pier (the middle of the ship's side). */
  landing: { x: number; z: number };
}

/** The pier of an island's village. */
export function pierOf(def: IslandDef): Building | null {
  return islandLayout(def).settlements[0].buildings.find(b => b.kind === 'dock') ?? null;
}

/** The berth for a ship of this class on one side of the pier. */
export function berthFor(def: IslandDef, shipClass: ShipClassId, side: DockSide): Berth | null {
  const pier = pierOf(def);
  if (!pier) return null;
  const stats = SHIP_CLASSES[shipClass];
  const half = stats.length / 2;
  const fx = Math.sin(pier.yaw), fz = Math.cos(pier.yaw); // seaward along the pier
  const rx = Math.cos(pier.yaw), rz = -Math.sin(pier.yaw); // the pier's right-hand side
  const lat = pier.w / 2 + stats.beam / 2 + DOCK.fender;
  // Long ships overhang the seaward end of the pier so the stern stays against the planking.
  const along = Math.max(pier.d * 0.1, half - pier.d * 0.35);
  const x = pier.x + fx * along + rx * side * lat, z = pier.z + fz * along + rz * side * lat;
  const landing = { x: pier.x + fx * Math.min(pier.d * 0.3, along), z: pier.z + fz * Math.min(pier.d * 0.3, along) };
  return { islandId: def.id, side, x, z, heading: pier.yaw, landing };
}

/** The island whose pier deck contains the point (with `margin` metres to spare), if any. */
export function onPier(x: number, z: number, margin = 0.2): IslandDef | null {
  for (const def of ISLANDS) {
    if (Math.abs(x - def.x) > def.radius * 1.4 || Math.abs(z - def.z) > def.radius * 1.4) continue;
    const pier = pierOf(def);
    if (!pier) continue;
    const dx = x - pier.x, dz = z - pier.z, sin = Math.sin(pier.yaw), cos = Math.cos(pier.yaw);
    const u = dx * cos - dz * sin, v = dx * sin + dz * cos;
    if (Math.abs(u) <= pier.w / 2 + margin && Math.abs(v) <= pier.d / 2 + margin) return def;
  }
  return null;
}

/** Solid footing: dry land (the shared landAt) or a pier deck. Import landAt separately to avoid a cycle in callers. */
export function pierIsland(x: number, z: number): IslandDef | null { return onPier(x, z); }

/** The island pier nearest to a point and how far its middle is (m), within `maxDist`. */
export function nearestPier(x: number, z: number, maxDist: number): { def: IslandDef; pier: Building; dist: number } | null {
  let best: { def: IslandDef; pier: Building; dist: number } | null = null;
  for (const def of ISLANDS) {
    if (Math.abs(x - def.x) > def.radius * 2 + maxDist || Math.abs(z - def.z) > def.radius * 2 + maxDist) continue;
    const pier = pierOf(def);
    if (!pier) continue;
    const dist = Math.hypot(x - pier.x, z - pier.z);
    if (dist <= maxDist && (!best || dist < best.dist)) best = { def, pier, dist };
  }
  return best;
}

/** The market name a docked ship trades with. */
export function marketId(islandId: string): string { return `dock_${islandId}`; }
export function islandOfMarket(id: string): string | null { return id.startsWith('dock_') ? id.slice(5) : null; }

/** What a ship near a pier is told (YouState.dock). */
export interface DockInfo {
  islandId: string;
  /** The village the pier belongs to. */
  village: string;
  /** Distance to the berth (m). */
  dist: number;
  state: 'far' | 'near' | 'mooring' | 'docked';
  /** When state is 'far' or 'near' but docking is not possible right now: why. */
  reason?: string;
}
