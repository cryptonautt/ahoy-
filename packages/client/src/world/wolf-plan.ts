// The wolf pack of Turtle Cove (island id `crescent_bay`), the pure part (no three.js, no DOM): how many wolves, where they start, and
// the brain that moves them. A purely VISUAL layer like the tigers and the primates: nothing is sent to the server, counted as fauna or
// tied to a quest, and the wolves do not attack for now (they keep their distance: a wolf runs from a player within 6 m). They
// are solid on the client (animal-solids.ts). The brain is the primates' (primate-plan.ts: a leader that walks, trots, halts and rests
// with the pack following, a startle run, play) with wolf speeds; the body is wolf.glb, which plays the Siberian tiger's clips.
import type { IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { PrimateBrain, PrimateGroup, type SpeedProfile } from './primate-plan';
import { islandTerrain, rng, seedOf, type Point, type TigerTerrain } from './tiger-plan';

export { LOAD_RANGE } from './tiger-plan';
export const WOLF_ISLAND = 'crescent_bay';
export const isWolfIsland = (def: Pick<IslandDef, 'id'>): boolean => def.id === WOLF_ISLAND;
/** A pack of 4 / 3 / 2 on high / medium / low. */
export const WOLF_COUNTS: Record<Quality, number> = { high: 4, medium: 3, low: 2 };
export const wolfCount = (def: Pick<IslandDef, 'id'>, q: Quality): number => (isWolfIsland(def) ? WOLF_COUNTS[q] : 0);
export const WOLF_LOD: Record<Quality, { animate: number; hide: number }> = { high: { animate: 90, hide: 200 }, medium: { animate: 60, hide: 200 }, low: { animate: 60, hide: 200 } };
/** Body size multipliers: the alpha first, then smaller. */
export const WOLF_SCALES = [1, 0.94, 0.9, 0.86] as const;
/** Footprint radius (m) of the alpha's body (solid). */
export const WOLF_RADIUS = 0.5;

/**
 * Wolf speeds (m/s). Walk and trot are the tiger's walk and trot clips at 0.7 to 1.2 and 1.5 to 2.4 m/s (clip natural speeds 0.87 and
 * 1.7); the leader's pace varies between a slow amble and a trot; a startled or playing wolf gallops (natural 4.3).
 */
export const WOLF_SPEEDS: SpeedProfile = { walk: [0.7, 1.15], run: [3.6, 4.6], pace: [0.4, 2.4] };

export interface WolfSlot { index: number; x: number; z: number; scale: number }
/** Where the pack starts: the alpha's spot (seeded, inland), the others 3 to 6 m round it, all on legal ground. */
export function wolfSlots(def: IslandDef, count: number, terrain: TigerTerrain = islandTerrain(def)): WolfSlot[] {
  if (!isWolfIsland(def) || count <= 0) return [];
  const r = rng(seedOf(`${def.id}:wolf-pack:home`));
  let c: Point | null = null;
  for (let k = 0; k < 400 && !c; k++) {
    const a = r() * Math.PI * 2, d = def.radius * (0.2 + r() * 0.45);
    const x = def.x + Math.cos(a) * d, z = def.z + Math.sin(a) * d;
    if (terrain.spotOk(x, z, 2)) c = { x, z };
  }
  if (!c) return [];
  const out: WolfSlot[] = [];
  for (let i = 0; i < Math.min(count, WOLF_SCALES.length); i++) {
    let p: Point | null = i === 0 ? c : null;
    for (let k = 0; k < 120 && !p; k++) {
      const a = r() * Math.PI * 2, d = 3 + r() * 3 + k * 0.05;
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      if (out.some(o => Math.hypot(o.x - x, o.z - z) < 2.2)) continue;
      if (terrain.spotOk(x, z, 0) && terrain.routeOk(c.x, c.z, x, z, 0)) p = { x, z };
    }
    if (p) out.push({ index: i, x: p.x, z: p.z, scale: WOLF_SCALES[i]! });
  }
  return out;
}

/** A pack: the first brain leads, the others follow and keep clear of each other. */
export function wolfPack(def: IslandDef, slots: readonly WolfSlot[], terrain: TigerTerrain = islandTerrain(def)): PrimateGroup {
  const brains = slots.map(s => new PrimateBrain(terrain, 'chimpanzee', s.x, s.z, seedOf(`${def.id}:wolf:${s.index}`), false, WOLF_SPEEDS));
  return new PrimateGroup('chimpanzee', brains);
}
/** True while a wolf should howl: the brain's rest pose 'biped' (borrowed from the chimpanzee's pose list) is the howl. */
export const isHowling = (b: Pick<PrimateBrain, 'state' | 'pose' | 'speed'>): boolean => b.state === 'rest' && b.pose === 'biped' && b.speed < 0.05;
