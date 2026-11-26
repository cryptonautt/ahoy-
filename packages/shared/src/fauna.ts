// AHOY island animals. Pure and deterministic, like sea life in islands.ts: every animal's home is derived from the island
// layout and its position at time `t` from a lazy loop around that home, so the server (which counts which animals a walker
// has spotted) and the client (which draws them) always agree.
//
// Land: chickens, pigs, dogs and goats live in the villages; boars, monkeys and parrots in the forest; crabs and tortoises on
// the beaches; goats on the high ground. Gulls wheel over the coast and the villages.

import { ISLANDS, groundY, hash, islandRel, shoreRadius, type IslandDef } from './islands.js';
import { islandLayout, pushOutOfStructures } from './settlements.js';

export type AnimalId = 'chicken' | 'pig' | 'dog' | 'goat' | 'boar' | 'monkey' | 'parrot' | 'crab' | 'tortoise' | 'seagull';

export interface AnimalSpecies {
  id: AnimalId;
  name: string;
  /** Shown in the field guide. */
  blurb: string;
  color: string;
  /** Where it lives. */
  habitat: 'village' | 'forest' | 'beach' | 'highland' | 'coast_air';
  /** Flies (its height above the ground is well above 1 m). */
  flies: boolean;
  /** Typical wander speed (m/s) and how far from home it roams (m). */
  speed: number;
  roam: number;
}

export const ANIMALS: Record<AnimalId, AnimalSpecies> = {
  chicken: { id: 'chicken', name: 'Chicken', color: '#c8553d', habitat: 'village', flies: false, speed: 0.5, roam: 5, blurb: 'Scratching about the village squares as if they owned them.' },
  pig: { id: 'pig', name: 'Village Pig', color: '#e8a8a0', habitat: 'village', flies: false, speed: 0.6, roam: 6, blurb: 'Rooting in the mud behind the storehouses. Always hungry.' },
  dog: { id: 'dog', name: 'Harbor Dog', color: '#a9794a', habitat: 'village', flies: false, speed: 1.6, roam: 12, blurb: 'Meets every boat at the pier and every stranger at the gate.' },
  goat: { id: 'goat', name: 'Hill Goat', color: '#e6dccb', habitat: 'highland', flies: false, speed: 0.9, roam: 14, blurb: 'Sure-footed on the steepest slope, and unimpressed by you.' },
  boar: { id: 'boar', name: 'Wild Boar', color: '#4b3a30', habitat: 'forest', flies: false, speed: 0.9, roam: 10, blurb: 'Shy of people, but not to be cornered in the undergrowth.' },
  monkey: { id: 'monkey', name: 'Island Monkey', color: '#8a6a45', habitat: 'forest', flies: false, speed: 1.2, roam: 8, blurb: 'Chattering from the palms, and stealing anything shiny.' },
  parrot: { id: 'parrot', name: 'Scarlet Parrot', color: '#e03a3a', habitat: 'forest', flies: true, speed: 2.2, roam: 16, blurb: 'Flashes of red between the trees. They repeat what they overhear.' },
  crab: { id: 'crab', name: 'Sand Crab', color: '#e07a4a', habitat: 'beach', flies: false, speed: 0.8, roam: 6, blurb: 'Scuttles sideways into its burrow when you get close.' },
  tortoise: { id: 'tortoise', name: 'Giant Tortoise', color: '#6a7a4a', habitat: 'beach', flies: false, speed: 0.15, roam: 4, blurb: 'Older than the war. It will outlive it too.' },
  seagull: { id: 'seagull', name: 'Seagull', color: '#f2f2ee', habitat: 'coast_air', flies: true, speed: 4, roam: 30, blurb: 'Wheeling over the shore, the first sign of land from the sea.' },
};
export const ANIMAL_IDS = Object.keys(ANIMALS) as AnimalId[];

/** The fixed home of one animal. */
export interface AnimalHome { id: string; species: AnimalId; islandId: string; x: number; z: number; radius: number; speed: number; phase: number }

export interface Animal {
  id: string;
  species: AnimalId;
  islandId: string;
  x: number;
  /** Height above the sea (m): ground height for walkers, well above it for flyers. */
  y: number;
  z: number;
  heading: number;
  /** What it is doing right now (for the client's animation). */
  state: 'idle' | 'walk' | 'fly';
}

const TAU = Math.PI * 2;
const homesCache = new Map<string, AnimalHome[]>();

function polar(def: IslandDef, angle: number, rel: number): { x: number; z: number } {
  const r = shoreRadius(def, angle) * rel;
  return { x: def.x + Math.cos(angle) * r, z: def.z + Math.sin(angle) * r };
}

/** All animal homes on one island (cached). */
export function islandHomes(def: IslandDef): AnimalHome[] {
  const hit = homesCache.get(def.id);
  if (hit) return hit;
  const lay = islandLayout(def);
  const village = lay.settlements[0];
  const out: AnimalHome[] = [];
  let n = 0;
  const put = (species: AnimalId, x: number, z: number, roam = ANIMALS[species].roam) => {
    const sp = ANIMALS[species];
    const h = hash(n, 7, def.seed);
    out.push({ id: `${def.id}.${species}${n++}`, species, islandId: def.id, x, z, radius: Math.min(roam, sp.roam) * (0.6 + 0.4 * h), speed: sp.speed * (0.7 + 0.6 * hash(n, 8, def.seed)), phase: hash(n, 9, def.seed) * TAU });
  };
  // Village: farm animals about the houses, the square and the pier.
  const spot = (settle: { x: number; z: number; radius: number }, k: number, rr: number) => {
    const a = hash(k, 11, def.seed) * TAU, r = settle.radius * rr * (0.4 + 0.6 * hash(k, 12, def.seed));
    return { x: settle.x + Math.cos(a) * r, z: settle.z + Math.sin(a) * r };
  };
  for (let i = 0; i < 6; i++) { const p = spot(village, i, 0.9); put('chicken', p.x, p.z); }
  for (let i = 0; i < 3; i++) { const p = spot(village, 20 + i, 1.0); put('pig', p.x, p.z); }
  for (let i = 0; i < 2; i++) { const p = spot(village, 30 + i, 0.8); put('dog', p.x, p.z, 16); }
  for (let i = 0; i < 2; i++) { const p = spot(village, 40 + i, 1.1); put('goat', p.x, p.z, 8); }
  // Hamlets: a chicken or two and a dog.
  lay.settlements.slice(1).forEach((h, j) => { const p = spot(h, 50 + j, 0.8); put('chicken', p.x, p.z, 4); put('dog', h.x, h.z, 8); });
  // Beaches: crabs and tortoises on the sand just above the waterline.
  for (let k = 0, placed = 0; k < 120 && placed < 12; k++) {
    const p = polar(def, hash(k, 61, def.seed) * TAU, 0.9 + 0.08 * hash(k, 62, def.seed));
    const g = groundY(p.x, p.z);
    if (g < 0.5 || g > 2.2) continue;
    put(placed < 9 ? 'crab' : 'tortoise', p.x, p.z); placed++;
  }
  // Forest: boars, monkeys and parrots among the trees (homes on tree positions).
  const trees = lay.trees;
  if (trees.length) {
    // Stand a couple of metres off the trunk so a home is never inside a tree.
    const beside = (t: { x: number; z: number }, k: number) => { const a = hash(k, 74, def.seed) * TAU; return { x: t.x + Math.cos(a) * 2.2, z: t.z + Math.sin(a) * 2.2 }; };
    for (let i = 0; i < 4; i++) { const p = beside(trees[Math.floor(hash(i, 71, def.seed) * trees.length)], i); put('boar', p.x, p.z); }
    for (let i = 0; i < 3; i++) { const p = beside(trees[Math.floor(hash(i, 72, def.seed) * trees.length)], 10 + i); put('monkey', p.x, p.z); }
    for (let i = 0; i < 5; i++) { const p = beside(trees[Math.floor(hash(i, 73, def.seed) * trees.length)], 20 + i); put('parrot', p.x, p.z); }
  }
  // Highland: goats on the steep ground.
  for (let k = 0, placed = 0; k < 160 && placed < 4; k++) {
    const p = polar(def, hash(k, 81, def.seed) * TAU, 0.2 + 0.4 * hash(k, 82, def.seed));
    const g = groundY(p.x, p.z);
    if (g < def.peak * 0.4) continue;
    put('goat', p.x, p.z); placed++;
  }
  // Gulls circle the coast and the village.
  for (let i = 0; i < 7; i++) {
    const p = i < 2 ? { x: village.x, z: village.z } : polar(def, hash(i, 91, def.seed) * TAU, 0.95);
    put('seagull', p.x, p.z);
  }
  homesCache.set(def.id, out);
  return out;
}

/** Where one animal is at time `t` (seconds). */
export function animalAt(home: AnimalHome, t: number): Animal {
  const sp = ANIMALS[home.species];
  const def = ISLANDS.find(i => i.id === home.islandId)!;
  const a = home.phase + t * (home.speed / Math.max(2, home.radius));
  if (sp.flies) {
    // Wheel in a wide circle (gulls) or flit between trees (parrots), well above the ground.
    const rad = home.species === 'seagull' ? home.radius * 1.4 + 20 : home.radius;
    const x = home.x + Math.cos(a) * rad, z = home.z + Math.sin(a * (home.species === 'seagull' ? 1 : 0.7)) * rad * (home.species === 'seagull' ? 1 : 0.6);
    const base = home.species === 'seagull' ? 14 : 5;
    const y = Math.max(groundY(x, z), 0) + base + 3 * Math.sin(a * 3 + home.phase);
    const vx = -Math.sin(a), vz = Math.cos(a * (home.species === 'seagull' ? 1 : 0.7)) * (home.species === 'seagull' ? 1 : 0.42);
    return { id: home.id, species: home.species, islandId: home.islandId, x, y, z, heading: Math.atan2(vx, vz), state: 'fly' };
  }
  // Walkers: a lazy figure-eight, stopping now and then (idle ~ a third of the time).
  const cycle = 18 + 10 * hash(1, 3, def.seed + Math.floor(home.phase * 100));
  const tt = ((t + home.phase * 7) % cycle) / cycle;
  const idle = tt < 0.33;
  const k = idle ? Math.floor((t + home.phase * 7) / cycle) * 0.9 : a;
  let x = home.x + Math.cos(k) * home.radius * 0.8, z = home.z + Math.sin(k * 1.3) * home.radius * 0.6;
  // Never in the water, never on a building or tree: fall back to the home point.
  const clear = (px: number, pz: number) => groundY(px, pz) >= 0.35 && !pushOutOfStructures(px, pz, 0.4).blocked;
  if (!clear(x, z)) {
    // Stay near home instead; if even that is hemmed in (a tree, a wall), step out of it.
    x = home.x; z = home.z;
    if (!clear(x, z)) { const q = pushOutOfStructures(x, z, 0.6); x = q.x; z = q.z; }
  }
  const vx = -Math.sin(k) * home.radius * 0.8, vz = Math.cos(k * 1.3) * 1.3 * home.radius * 0.6;
  const monkeyUp = home.species === 'monkey' ? 0 : 0;
  return { id: home.id, species: home.species, islandId: home.islandId, x, y: groundY(x, z) + monkeyUp, z, heading: Math.atan2(vx, vz), state: idle ? 'idle' : 'walk' };
}

/** Animals within `radius` metres of (x, z) at time `t` (seconds). */
export function animalsNear(x: number, z: number, t: number, radius = 80): Animal[] {
  const out: Animal[] = [];
  for (const def of ISLANDS) {
    if (islandRel(def, x, z) > 2.8) continue;
    for (const home of islandHomes(def)) {
      if (Math.abs(home.x - x) > radius + home.radius * 2 + 40 || Math.abs(home.z - z) > radius + home.radius * 2 + 40) continue;
      const a = animalAt(home, t);
      if (Math.hypot(a.x - x, a.z - z) <= radius) out.push(a);
    }
  }
  return out;
}

/** How close a walker must be to count an animal as spotted (m), flat distance. */
export const SPOT_RANGE = 14;

/** Species a walker at (x, z) can currently see within SPOT_RANGE. */
export function spottableAnimals(x: number, z: number, t: number): AnimalId[] {
  const seen = new Set<AnimalId>();
  for (const a of animalsNear(x, z, t, SPOT_RANGE)) seen.add(a.species);
  return [...seen];
}
