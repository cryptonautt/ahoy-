// The wolf pack of Turtle Cove (island id `crescent_bay`), the pure part (no three.js, no DOM): how many wolves, where they start, and
// the brain that moves them. A purely VISUAL layer like the tigers and the primates: nothing is sent to the server, counted as fauna or
// tied to a quest, and the wolves do not attack for now (they keep their distance: a wolf runs from a player within 6 m). They
// are solid on the client (animal-solids.ts). The brain is the primates' (primate-plan.ts: a leader that walks, trots, halts and rests
// with the pack following, a startle run, play) with wolf speeds; the body is wolf.glb, which plays the Siberian tiger's clips.
// Two kinds live in the pack: the 'alpha' (the scan wolf above, the leader and the other big wolves) and the 'lesser' wolf (wolf-lesser.glb:
// a smaller animated model with its own clips), the weaker of the two when attacks are switched on (WOLF_STATS, unused for now).
import { MOONFANG_CAVE_ID, caveById, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { PrimateBrain, PrimateGroup, type SpeedProfile } from './primate-plan';
import { islandTerrain, rng, seedOf, type Point, type TigerTerrain } from './tiger-plan';

export { LOAD_RANGE } from './tiger-plan';
export const WOLF_ISLAND = 'crescent_bay';
/** The cave whose mouth the pack guards (the boss cave: shared moonfang-lair.ts ids). */
export const WOLF_CAVE_ID = MOONFANG_CAVE_ID;
export const isWolfIsland = (def: Pick<IslandDef, 'id'>): boolean => def.id === WOLF_ISLAND;
/** The two kinds of wolf: the scan wolf (the leader is always one) and the weaker, smaller lesser wolf. */
export type WolfKind = 'alpha' | 'lesser';
export const WOLF_KINDS: readonly WolfKind[] = ['alpha', 'lesser'];
/** A pack of 4 / 3 / 2 alpha (scan) wolves on high / medium / low ... */
export const WOLF_COUNTS: Record<Quality, number> = { high: 4, medium: 3, low: 2 };
/** ... plus 2 / 1 / 1 lesser wolves mixed in (they follow the leader like the others). */
export const WOLF_LESSER_COUNTS: Record<Quality, number> = { high: 2, medium: 1, low: 1 };
/** How many alpha (scan) wolves the island has at this quality. */
export const wolfCount = (def: Pick<IslandDef, 'id'>, q: Quality): number => (isWolfIsland(def) ? WOLF_COUNTS[q] : 0);
/** How many lesser wolves it has on top of those. */
export const lesserWolfCount = (def: Pick<IslandDef, 'id'>, q: Quality): number => (isWolfIsland(def) ? WOLF_LESSER_COUNTS[q] : 0);
export const WOLF_LOD: Record<Quality, { animate: number; hide: number }> = { high: { animate: 90, hide: 200 }, medium: { animate: 60, hide: 200 }, low: { animate: 60, hide: 200 } };
/** Variation between wolves of one kind: the leader first, then slightly smaller. */
export const WOLF_SCALES = [1, 0.94, 0.9, 0.86] as const;
/** The lesser wolves' variation (of their own model, already 82 % of the scan wolf). */
export const WOLF_LESSER_SCALES = [1, 0.94, 0.9] as const;
/**
 * How big each kind is drawn (a multiplier of the model, on top of the variation above): the lesser wolf is already big, the scan wolf bigger
 * and the pack's leader, the BOSS wolf, enormous (about 3.5 x the model: a wolf you could ride).
 */
export const WOLF_SIZE = { lesser: 1.7, alpha: 2.1, boss: 3.5 } as const;
/** The pack's leader (index 0, an alpha) is the boss wolf. */
export const isBossWolf = (s: Pick<WolfSlot, 'index' | 'kind'>): boolean => s.kind === 'alpha' && s.index === 0;
/** Final body scale of a wolf: kind size x variation (the boss has no variation). */
export const wolfScale = (kind: WolfKind, index: number, variation: number): number => (kind === 'alpha' && index === 0 ? WOLF_SIZE.boss : WOLF_SIZE[kind] * variation);
/** Footprint radius (m) of the alpha's body (solid) ... */
export const WOLF_RADIUS = 0.5;
/** ... and of the lesser wolf's (a smaller body). */
export const WOLF_LESSER_RADIUS = 0.42;
export const wolfRadius = (kind: WolfKind): number => (kind === 'lesser' ? WOLF_LESSER_RADIUS : WOLF_RADIUS);

export interface WolfStats {
  /** Hit points. */
  hp: number;
  /** Damage of one bite. */
  damage: number;
  /** Chase speed (m/s) once it attacks. */
  chaseSpeed: number;
  /** Reach (m) of a bite. */
  biteRange: number;
  /** Distance (m) at which it notices the player and starts the attack. */
  aggroRange: number;
  /** Seconds between bites. */
  biteCooldown: number;
}
/**
 * UNUSED PREVIEW DATA. The wolves do not attack for now: nothing reads this table. It is the placeholder for when the owner switches wolf
 * attacks on: the lesser wolf is the weaker one (about 0.55 x the alpha's hit points and damage, a shorter bite and aggro reach, slower).
 * The numbers are guesses to be tuned then.
 */
export const WOLF_STATS: Record<WolfKind, WolfStats> = {
  alpha: { hp: 60, damage: 12, chaseSpeed: 5.2, biteRange: 1.3, aggroRange: 14, biteCooldown: 1.4 },
  lesser: { hp: 33, damage: 6.5, chaseSpeed: 4.4, biteRange: 1.1, aggroRange: 11, biteCooldown: 1.7 },
};
/**
 * Wolf speeds (m/s). Walk and trot are the tiger's walk and trot clips at 0.7 to 1.2 and 1.5 to 2.4 m/s (clip natural speeds 0.87 and
 * 1.7); the leader's pace varies between a slow amble and a trot; a startled or playing wolf gallops (natural 4.3).
 */
export const WOLF_SPEEDS: SpeedProfile = { walk: [0.7, 1.15], run: [3.6, 4.6], pace: [0.4, 2.4] };

/**
 * Where the pack lives: in front of the mouth of Turtle Cove's boss cave (the leader about 20 m out on the approach (the mouth itself is a keep-out), so the pack greets anyone
 * going in), or null when that spot is not legal ground (then the pack falls back to a seeded inland spot).
 */
export function wolfHome(def: IslandDef, terrain: TigerTerrain): Point | null {
  const cave = caveById(WOLF_CAVE_ID);
  if (!cave || cave.islandId !== def.id) return null;
  const ox = Math.sin(cave.yaw), oz = Math.cos(cave.yaw);
  for (const d of [20, 22, 26, 18, 30, 34]) {
    const x = cave.outside.x + ox * d, z = cave.outside.z + oz * d;
    if (terrain.spotOk(x, z, 2)) return { x, z };
  }
  return null;
}
export interface WolfSlot { index: number; x: number; z: number; scale: number; kind: WolfKind }
/**
 * Where the pack starts: the alpha's spot (seeded, inland), the others 3 to 6 m round it, all on legal ground. `count` alpha wolves first
 * (indices 0..), then `lesser` lesser wolves (the indices go on), so adding lesser wolves moves none of the alpha ones.
 */
export function wolfSlots(def: IslandDef, count: number, terrain: TigerTerrain = islandTerrain(def), lesser = 0): WolfSlot[] {
  if (!isWolfIsland(def) || count <= 0) return [];
  const nAlpha = Math.min(count, WOLF_SCALES.length), nLesser = Math.max(0, Math.min(lesser, WOLF_LESSER_SCALES.length));
  const r = rng(seedOf(`${def.id}:wolf-pack:home`));
  let c: Point | null = wolfHome(def, terrain);
  for (let k = 0; k < 400 && !c; k++) {
    const a = r() * Math.PI * 2, d = def.radius * (0.2 + r() * 0.45);
    const x = def.x + Math.cos(a) * d, z = def.z + Math.sin(a) * d;
    if (terrain.spotOk(x, z, 2)) c = { x, z };
  }
  if (!c) return [];
  const out: WolfSlot[] = [];
  for (let i = 0; i < nAlpha + nLesser; i++) {
    let p: Point | null = i === 0 ? c : null;
    for (let k = 0; k < 120 && !p; k++) {
      const a = r() * Math.PI * 2, d = 4 + r() * 3 + k * 0.05;
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      if (out.some(o => Math.hypot(o.x - x, o.z - z) < 3.2)) continue;
      if (terrain.spotOk(x, z, 0) && terrain.routeOk(c.x, c.z, x, z, 0)) p = { x, z };
    }
    if (p) out.push(i < nAlpha ? { index: i, x: p.x, z: p.z, scale: wolfScale('alpha', i, WOLF_SCALES[i]!), kind: 'alpha' } : { index: i, x: p.x, z: p.z, scale: wolfScale('lesser', i, WOLF_LESSER_SCALES[i - nAlpha]!), kind: 'lesser' });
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
