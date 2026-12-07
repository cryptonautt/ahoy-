// AHOY island settlements and forests. Pure and deterministic, like islands.ts: the server uses it to keep walkers out of
// buildings and tree trunks, the client uses the SAME layout to build the village, the huts and the forest.
//
// Every island has: one medium VILLAGE (a plaza with a well, a tavern, a hall, ten-ish houses, market stalls, storehouses,
// a watchtower, a pier with a boat shed and a lighthouse on the shore), two or three small HAMLETS (a campfire ringed by
// huts, tents and fishing racks), dirt PATHS joining them, and a FOREST on every part of the land they do not occupy.

import { placePois, type Poi } from './island-pois.js';
import { ISLANDS, ISLAND_SCALE, groundY, hash, islandRel, keepShoreDistance, noise2, shoreRadius, type IslandDef } from './islands.js';

export type BuildingKind =
  | 'house' | 'longhouse' | 'tavern' | 'storehouse' | 'market_stall' | 'watchtower' | 'lighthouse' | 'dock' | 'boat_shed'
  | 'well' | 'hut' | 'tent' | 'fishing_rack' | 'campfire';

export interface Building {
  id: string;
  kind: BuildingKind;
  x: number;
  z: number;
  /** Ground height at the centre (m above the sea): the client levels the building here. */
  y: number;
  /** Rotation about Y (radians; the front door faces (sin yaw, cos yaw)). */
  yaw: number;
  /** Footprint: width across the front (m) and depth front-to-back (m). */
  w: number;
  d: number;
  /** Wall height (m); lighthouses and towers are tall. */
  h: number;
  roof: 'thatch' | 'tile' | 'plank' | 'none';
}

export type SettlementKind = 'village' | 'hamlet';
export type VillagerRole = 'villager' | 'merchant' | 'fisher' | 'guard' | 'child' | 'elder';

export interface Villager {
  x: number; z: number; role: VillagerRole; yaw: number;
  /** The doorstep of the house or hut they live in: they sleep behind it, set out from it and come home to it. */
  home?: { x: number; z: number };
}

/** The front doorstep of a building (1.2 m out from the door), where residents come and go. */
export function doorOf(b: Building): { x: number; z: number } {
  return { x: b.x + Math.sin(b.yaw) * (b.d / 2 + 1.2), z: b.z + Math.cos(b.yaw) * (b.d / 2 + 1.2) };
}

/** Beside a building's door (`lateral` m along the front), a little further out: a spot to stand and work. */
function beside(b: Building, lateral: number): { x: number; z: number } {
  const d = doorOf(b), c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
  return { x: d.x + c * lateral + sn * 0.8, z: d.z - sn * lateral + c * 0.8 };
}
export interface Path { points: { x: number; z: number }[]; width: number }

export interface Settlement {
  id: string;
  islandId: string;
  name: string;
  kind: SettlementKind;
  x: number;
  z: number;
  /** Radius (m) of the cleared ground around the centre. */
  radius: number;
  buildings: Building[];
  villagers: Villager[];
}

export type TreeKind = 'palm' | 'broadleaf' | 'pine' | 'bush';
export interface Tree { x: number; z: number; y: number; kind: TreeKind; h: number; /** Trunk radius (m): walkers cannot pass through it. */ r: number }

export interface IslandLayout {
  islandId: string;
  settlements: Settlement[];
  paths: Path[];
  trees: Tree[];
  /** Points of interest (coves, ruins, wreckage, camps, lookouts, caves...): see island-pois.ts. */
  pois: Poi[];
}

// ───────── Names ─────────

const VILLAGE_NAMES: Record<string, string> = {
  saltborn_cay: 'Saltwick', sleepers_isle: 'Hushwater', lone_palm: 'Palmrest', rumour_rock: 'Whisper Steps', crescent_bay: 'Turtle Cove',
};
const HAMLET_NAMES: Record<string, string[]> = {
  saltborn_cay: ['Driftwood Camp', 'Net Landing', 'Brine Hollow'],
  sleepers_isle: ['Mourner\'s Rest', 'Still Landing', 'Lantern Camp'],
  lone_palm: ['Coral Camp', 'Shellers\' Rest', 'Tidepool Landing'],
  rumour_rock: ['Listener\'s Perch', 'Goat Steps', 'Windbreak'],
  crescent_bay: ['Ray Landing', 'Shellback Camp', 'Pearl Divers\' Rest'],
};

// ───────── Layout ─────────

const VILLAGE_RADIUS_FRAC = 0.36;
const cache = new Map<string, IslandLayout>();

const TAU = Math.PI * 2;
function polar(def: IslandDef, angle: number, rel: number): { x: number; z: number } {
  const r = shoreRadius(def, angle) * rel;
  return { x: def.x + Math.cos(angle) * r, z: def.z + Math.sin(angle) * r };
}

/** How badly the ground in a disc of radius `r` departs from flat (m), and whether all of it is dry land. */
function roughness(x: number, z: number, r: number): { dev: number; dry: boolean; y: number } {
  const y0 = groundY(x, z);
  let dev = 0, dry = y0 > 1.2;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    const g = groundY(x + Math.cos(a) * r, z + Math.sin(a) * r);
    dev = Math.max(dev, Math.abs(g - y0));
    if (g < 1.0) dry = false;
  }
  return { dev, dry, y: y0 };
}

/** Find the flattest dry site of radius `r` away from `avoid` circles; prefers rel in [relMin, relMax] of the shoreline. */
function findSite(def: IslandDef, salt: number, r: number, relMin: number, relMax: number, avoid: { x: number; z: number; r: number }[]): { x: number; z: number } | null {
  let best: { x: number; z: number; score: number } | null = null;
  for (let k = 0; k < 160; k++) {
    const a = hash(k, salt, def.seed) * TAU, rel = relMin + hash(k, salt + 1, def.seed) * (relMax - relMin);
    const p = polar(def, a, rel);
    if (avoid.some(c => Math.hypot(p.x - c.x, p.z - c.z) < c.r + r + 6)) continue;
    const g = roughness(p.x, p.z, r);
    if (!g.dry) continue;
    const score = g.dev + 0.02 * Math.abs(g.y - def.peak * 0.18);
    if (!best || score < best.score) best = { x: p.x, z: p.z, score };
  }
  return best;
}

function mk(def: IslandDef, set: string, i: number, kind: BuildingKind, x: number, z: number, yaw: number, w: number, d: number, h: number, roof: Building['roof']): Building {
  return { id: `${def.id}.${set}.${kind}${i}`, kind, x, z, y: groundY(x, z), yaw, w, d, h, roof };
}

/** Face the centre (the door side points at (cx, cz)). */
const faceTo = (x: number, z: number, cx: number, cz: number): number => Math.atan2(cx - x, cz - z);

function buildVillage(def: IslandDef, site: { x: number; z: number }, R: number, shoreAngle: number): Settlement {
  const set = 'v';
  const b: Building[] = [];
  const { x: cx, z: cz } = site;
  let n = 0;
  const add = (kind: BuildingKind, x: number, z: number, yaw: number, w: number, d: number, h: number, roof: Building['roof']) => {
    // Never build in the water or on top of another building.
    if (groundY(x, z) < 0.9) return;
    if (b.some(o => Math.hypot(x - o.x, z - o.z) < (Math.max(w, d) + Math.max(o.w, o.d)) * 0.5)) return;
    b.push(mk(def, set, n++, kind, x, z, yaw, w, d, h, roof));
  };
  add('well', cx, cz, 0, 2.2, 2.2, 1.1, 'none');
  // The tavern faces the plaza from the harbor side, the hall from the far side.
  const ta = shoreAngle, ha = shoreAngle + Math.PI;
  const tp = { x: cx + Math.cos(ta) * R * 0.5, z: cz + Math.sin(ta) * R * 0.5 };
  add('tavern', tp.x, tp.z, faceTo(tp.x, tp.z, cx, cz), 10, 7.5, 3.4, 'tile');
  const hp = { x: cx + Math.cos(ha) * R * 0.55, z: cz + Math.sin(ha) * R * 0.55 };
  add('longhouse', hp.x, hp.z, faceTo(hp.x, hp.z, cx, cz), 15, 7, 3.2, 'thatch');
  // Houses around the plaza, skipping the tavern / hall wedges.
  const houses = 10;
  for (let i = 0; i < houses; i++) {
    const a = ((i + 0.5) / houses) * TAU + (hash(i, 1, def.seed) - 0.5) * 0.25;
    if (Math.abs(Math.atan2(Math.sin(a - ta), Math.cos(a - ta))) < 0.4 || Math.abs(Math.atan2(Math.sin(a - ha), Math.cos(a - ha))) < 0.4) continue;
    const r = R * (0.62 + 0.3 * hash(i, 2, def.seed));
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    const w = 5 + hash(i, 3, def.seed) * 2.5, d = 4.2 + hash(i, 4, def.seed) * 2;
    add('house', x, z, faceTo(x, z, cx, cz) + (hash(i, 5, def.seed) - 0.5) * 0.3, w, d, 2.5 + hash(i, 6, def.seed) * 0.5, hash(i, 7, def.seed) < 0.5 ? 'thatch' : 'tile');
  }
  // Market stalls in a small ring around the well.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4, r = R * 0.22;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    add('market_stall', x, z, a + Math.PI / 2, 3.2, 2.2, 2.2, 'plank');
  }
  // Two storehouses and a watchtower at the edge.
  for (let i = 0; i < 2; i++) {
    const a = shoreAngle + 1.1 + i * 3.4, r = R * 0.95;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    add('storehouse', x, z, faceTo(x, z, cx, cz), 6.5, 5, 3, 'plank');
  }
  const wa = shoreAngle - 1.3;
  const wp = { x: cx + Math.cos(wa) * R * 1.05, z: cz + Math.sin(wa) * R * 1.05 };
  add('watchtower', wp.x, wp.z, faceTo(wp.x, wp.z, cx, cz), 3.4, 3.4, 9, 'plank');

  // Villagers: stall keepers, a guard at the tower, an elder at the well, residents about the square.
  const villagers: Villager[] = [{ x: cx + 1.8, z: cz + 0.6, role: 'elder', yaw: 1 }, { x: wp.x + 2.5, z: wp.z, role: 'guard', yaw: wp.x }];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4, r = R * 0.22 + 2.4;
    villagers.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r, role: 'merchant', yaw: a + Math.PI });
  }
  for (let i = 0; i < 6; i++) {
    const a = hash(i, 11, def.seed) * TAU, r = R * (0.3 + 0.45 * hash(i, 12, def.seed));
    villagers.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r, role: i % 3 === 2 ? 'child' : 'villager', yaw: hash(i, 13, def.seed) * TAU });
  }
  // More residents: staff at the tavern, hall and storehouses, and a second household member in most houses.
  const work: { b: Building; lat: number; role: VillagerRole }[] = [];
  for (const k of b) {
    if (k.kind === 'tavern') work.push({ b: k, lat: -2.2, role: 'villager' }, { b: k, lat: 2.4, role: 'villager' });
    if (k.kind === 'longhouse') work.push({ b: k, lat: 1.5, role: 'villager' });
    if (k.kind === 'storehouse') work.push({ b: k, lat: 1.8, role: 'villager' }, { b: k, lat: -1.8, role: 'villager' });
  }
  for (const w of work) { const q = beside(w.b, w.lat); villagers.push({ x: q.x, z: q.z, role: w.role, yaw: w.b.yaw }); }
  const homes = b.filter(k => k.kind === 'house');
  homes.forEach((h, i) => {
    if (hash(i, 14, def.seed) < 0.7) { const q = doorOf(h); villagers.push({ x: q.x + 2, z: q.z + 1, role: i % 2 ? 'child' : 'villager', yaw: h.yaw + Math.PI }); }
  });
  // Everyone lives somewhere: the households are dealt out across the houses (the elder and the guard get one too).
  if (homes.length) villagers.forEach((v, i) => { v.home = doorOf(homes[i % homes.length]); });
  return { id: `${def.id}.village`, islandId: def.id, name: VILLAGE_NAMES[def.id] ?? `${def.name} Village`, kind: 'village', x: cx, z: cz, radius: R, buildings: b, villagers };
}

function buildHamlet(def: IslandDef, index: number, site: { x: number; z: number }, R: number): Settlement {
  const set = `h${index}`;
  const b: Building[] = [];
  const { x: cx, z: cz } = site;
  let n = 0;
  const add = (kind: BuildingKind, x: number, z: number, yaw: number, w: number, d: number, h: number, roof: Building['roof']) => { b.push(mk(def, set, n++, kind, x, z, yaw, w, d, h, roof)); };
  add('campfire', cx, cz, 0, 1.6, 1.6, 0.4, 'none');
  const huts = 3 + Math.floor(hash(index, 21, def.seed) * 3);
  for (let i = 0; i < huts; i++) {
    const a = (i / huts) * TAU + hash(i, index + 22, def.seed) * 0.6, r = R * (0.55 + 0.3 * hash(i, index + 23, def.seed));
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    const tent = hash(i, index + 24, def.seed) < 0.3;
    add(tent ? 'tent' : 'hut', x, z, faceTo(x, z, cx, cz), tent ? 3.2 : 3.6, tent ? 3.6 : 3.4, tent ? 1.8 : 2.2, tent ? 'none' : 'thatch');
  }
  const ra = hash(index, 25, def.seed) * TAU;
  add('fishing_rack', cx + Math.cos(ra) * R * 1.05, cz + Math.sin(ra) * R * 1.05, ra, 4, 1.4, 2, 'none');
  const names = HAMLET_NAMES[def.id] ?? [];
  const villagers: Villager[] = [{ x: cx + 1.6, z: cz - 0.8, role: 'fisher', yaw: 2 }];
  if (huts > 3) villagers.push({ x: cx - 1.8, z: cz + 1.2, role: 'villager', yaw: 4 });
  // A resident or two for each hut, who tend the fire and mend nets by the rack, and sleep in their hut.
  const dwellings = b.filter(k => k.kind === 'hut' || k.kind === 'tent');
  const rack = b.find(k => k.kind === 'fishing_rack');
  dwellings.forEach((h, i) => {
    if (i === 0) return; // the fisher above lives in the first hut
    const q = doorOf(h);
    villagers.push(i % 3 === 2 ? { x: q.x + 1.2, z: q.z + 0.6, role: 'child', yaw: h.yaw + Math.PI } : rack && i % 2 ? { x: rack.x + 1.6, z: rack.z + 1.2, role: 'fisher', yaw: rack.yaw } : { x: cx + Math.cos(i * 2.1) * 2.4, z: cz + Math.sin(i * 2.1) * 2.4, role: 'villager', yaw: i });
  });
  villagers.forEach((v, i) => { if (dwellings.length) v.home = doorOf(dwellings[i % dwellings.length]); });
  return { id: `${def.id}.hamlet${index}`, islandId: def.id, name: names[index] ?? `${def.name} Camp ${index + 1}`, kind: 'hamlet', x: cx, z: cz, radius: R, buildings: b, villagers };
}

function dockAndLighthouse(def: IslandDef, village: Settlement, shoreAngle: number): Building[] {
  const out: Building[] = [];
  // Pier: from the dry shore straight out to sea.
  const sa = shoreAngle + 0.18;
  const shore = polar(def, sa, 1);
  const inland = polar(def, sa, 0.93);
  const yaw = Math.atan2(shore.x - inland.x, shore.z - inland.z); // pointing out to sea
  const len = 18;
  const mid = { x: inland.x + Math.sin(yaw) * (len / 2 + 1), z: inland.z + Math.cos(yaw) * (len / 2 + 1) };
  out.push({ id: `${def.id}.dock`, kind: 'dock', x: mid.x, z: mid.z, y: 0.7, yaw, w: 3.2, d: len, h: 0.4, roof: 'none' });
  // The boat shed stands on dry ground a little way up the beach from the pier, to either side.
  let shed: { x: number; z: number } | null = null;
  for (const side of [-1, 1]) for (const rel of [0.86, 0.8, 0.74]) {
    const p = polar(def, sa + side * 0.1, rel);
    if (!shed && groundY(p.x, p.z) > 1.2) shed = p;
  }
  if (shed) out.push(mk(def, 'v', 90, 'boat_shed', shed.x, shed.z, yaw + Math.PI / 2, 7.5, 4.2, 2.6, 'plank'));
  // Lighthouse on the shore a little way round the coast, on the highest nearby ground that is still dry.
  let best = polar(def, shoreAngle - 0.55, 0.9), by = -Infinity;
  for (let k = 0; k < 12; k++) {
    const p = polar(def, shoreAngle - 0.4 - k * 0.07, 0.86 + 0.06 * (k % 3));
    const g = groundY(p.x, p.z);
    if (g > 1 && g > by) { by = g; best = p; }
  }
  out.push(mk(def, 'v', 91, 'lighthouse', best.x, best.z, 0, 4.4, 4.4, 15, 'tile'));
  void village;
  return out;
}

/** The compass angle (from the island centre) of the coast nearest the village, where the pier goes. */
function coastAngle(def: IslandDef, site: { x: number; z: number }): number {
  return Math.atan2(site.z - def.z, site.x - def.x);
}

/** Build (and cache) the full layout of one island. */
export function islandLayout(def: IslandDef): IslandLayout {
  const hit = cache.get(def.id);
  if (hit) return hit;
  const R = Math.max(24, Math.min(46, def.radius * VILLAGE_RADIUS_FRAC));
  const site = findSite(def, 100, R, keepShoreDistance(0.38), keepShoreDistance(0.62), []) ?? polar(def, 0, 0.4);
  const shoreAngle = coastAngle(def, site);
  const village = buildVillage(def, site, R, shoreAngle);
  village.buildings.push(...dockAndLighthouse(def, village, shoreAngle));
  // Two fishers work the beach by the pier: they set out from their houses at dawn.
  const pier = village.buildings.find(b => b.kind === 'dock');
  if (pier) {
    const start = { x: pier.x - Math.sin(pier.yaw) * (pier.d / 2 + 0.5), z: pier.z - Math.cos(pier.yaw) * (pier.d / 2 + 0.5) };
    const houses = village.buildings.filter(b => b.kind === 'house').sort((a, c) => Math.hypot(a.x - pier.x, a.z - pier.z) - Math.hypot(c.x - pier.x, c.z - pier.z));
    [-1, 1].forEach((side, i) => {
      const x = start.x + Math.cos(pier.yaw) * side * 3.2, z = start.z - Math.sin(pier.yaw) * side * 3.2;
      if (groundY(x, z) > 1.0) village.villagers.push({ x, z, role: 'fisher', yaw: pier.yaw, home: houses.length ? doorOf(houses[i % houses.length]) : undefined });
    });
  }
  const settlements: Settlement[] = [village];
  const avoid = [{ x: site.x, z: site.z, r: R * 1.2 }];
  const hamlets = def.radius / ISLAND_SCALE >= 110 ? 3 : 2;
  const HR = 13;
  for (let i = 0; i < hamlets; i++) {
    const hs = findSite(def, 200 + i * 10, HR, keepShoreDistance(0.4), keepShoreDistance(0.8), avoid);
    if (!hs) continue;
    settlements.push(buildHamlet(def, i, hs, HR));
    avoid.push({ x: hs.x, z: hs.z, r: HR * 1.2 });
  }
  // Dirt paths: plaza to pier, plaza to every hamlet (bent slightly so they wander).
  const paths: Path[] = [];
  const dock = village.buildings.find(b => b.kind === 'dock')!;
  const link = (a: { x: number; z: number }, c: { x: number; z: number }, salt: number, width: number) => {
    const mx = (a.x + c.x) / 2 + (hash(salt, 1, def.seed) - 0.5) * 14, mz = (a.z + c.z) / 2 + (hash(salt, 2, def.seed) - 0.5) * 14;
    paths.push({ points: [{ x: a.x, z: a.z }, { x: mx, z: mz }, { x: c.x, z: c.z }], width });
  };
  link(village, { x: dock.x - Math.sin(dock.yaw) * dock.d * 0.4, z: dock.z - Math.cos(dock.yaw) * dock.d * 0.4 }, 1, 2.6);
  settlements.slice(1).forEach((h, i) => link(village, h, 10 + i, 1.8));
  // Points of interest in the expanded interior and along the coast, each joined to the village by a trail.
  const pois = placePois(def, settlements);
  pois.forEach((p, i) => {
    const nearest = settlements.reduce((b, s) => (Math.hypot(s.x - p.x, s.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? s : b), settlements[0]);
    paths.push(trailTo(def, nearest, p, 40 + i));
  });
  // Forest everywhere else.
  const trees = growForest(def, settlements, paths, pois);
  const layout: IslandLayout = { islandId: def.id, settlements, paths, trees, pois };
  cache.set(def.id, layout);
  return layout;
}

/** A trail from a settlement to a point of interest: a wandering polyline every ~22 m, pulled inland wherever it would touch the water. */
function trailTo(def: IslandDef, from: { x: number; z: number }, to: { x: number; z: number }, salt: number): Path {
  const len = Math.hypot(to.x - from.x, to.z - from.z), n = Math.max(2, Math.ceil(len / 22));
  const nx = -(to.z - from.z) / (len || 1), nz = (to.x - from.x) / (len || 1);
  const points: { x: number; z: number }[] = [{ x: from.x, z: from.z }];
  for (let i = 1; i < n; i++) {
    const t = i / n, wob = (hash(i, salt, def.seed) - 0.5) * 14 * Math.sin(Math.PI * t);
    let x = from.x + (to.x - from.x) * t + nx * wob, z = from.z + (to.z - from.z) * t + nz * wob;
    for (let k = 0; k < 6 && groundY(x, z) < 1.0; k++) { x += (def.x - x) * 0.2; z += (def.z - z) * 0.2; }
    points.push({ x, z });
  }
  points.push({ x: to.x, z: to.z });
  return { points, width: 1.5 };
}

function distToPath(x: number, z: number, path: Path): number {
  let best = Infinity;
  for (let i = 0; i + 1 < path.points.length; i++) {
    const a = path.points[i], c = path.points[i + 1];
    const dx = c.x - a.x, dz = c.z - a.z, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2));
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
  }
  return best;
}

function growForest(def: IslandDef, settlements: Settlement[], paths: Path[], pois: Poi[]): Tree[] {
  const trees: Tree[] = [];
  const target = Math.round(def.radius * def.radius * 0.022);
  const clear = [...settlements.map(s => ({ x: s.x, z: s.z, r: s.radius + 5 })), ...pois.map(p => ({ x: p.x, z: p.z, r: p.radius + 3 }))];
  for (let k = 0; k < target * 10 && trees.length < target; k++) {
    const a = hash(k, 301, def.seed) * TAU, rel = 0.12 + 0.88 * Math.sqrt(hash(k, 302, def.seed));
    const p = polar(def, a, rel);
    const y = groundY(p.x, p.z);
    if (y < 0.55) continue;
    // Forest patches: clumps of noise, thinner toward the beach and on the bare summit.
    const patch = noise2(p.x / 38, p.z / 38, def.seed + 5);
    if (patch < 0.38 && y > 2.5) continue;
    if (y > def.peak * 0.82 && hash(k, 303, def.seed) < 0.85) continue;
    if (clear.some(c => Math.hypot(p.x - c.x, p.z - c.z) < c.r)) continue;
    if (paths.some(pa => distToPath(p.x, p.z, pa) < pa.width + 1.8)) continue;
    // Keep clear of every building and the pier.
    let blocked = false;
    for (const s of settlements) for (const b of s.buildings) if (Math.hypot(p.x - b.x, p.z - b.z) < Math.max(b.w, b.d) * 0.7 + 2.5) { blocked = true; break; }
    if (blocked) continue;
    const roll = hash(k, 304, def.seed);
    let kind: TreeKind, h: number, r: number;
    if (y < 2.8) { kind = roll < 0.75 ? 'palm' : 'bush'; h = kind === 'palm' ? 5.5 + hash(k, 305, def.seed) * 3.5 : 1.1 + roll; r = kind === 'palm' ? 0.28 : 0.4; }
    else if (y < def.peak * 0.5) { kind = roll < 0.65 ? 'broadleaf' : roll < 0.8 ? 'palm' : 'bush'; h = kind === 'broadleaf' ? 6 + hash(k, 305, def.seed) * 4 : kind === 'palm' ? 6 + hash(k, 305, def.seed) * 3 : 1.2; r = kind === 'bush' ? 0.4 : 0.4; }
    else { kind = roll < 0.7 ? 'pine' : 'bush'; h = kind === 'pine' ? 7 + hash(k, 305, def.seed) * 5 : 1.2; r = kind === 'pine' ? 0.35 : 0.4; }
    trees.push({ x: p.x, z: p.z, y, kind, h, r });
  }
  return trees;
}

/** Layouts of every island. */
export function allLayouts(): IslandLayout[] { return ISLANDS.map(islandLayout); }

/** Every point of interest of every island. */
export function allPois(): Poi[] { return ISLANDS.flatMap(i => islandLayout(i).pois); }
/** One point of interest by id (e.g. 'rumour_rock.whisper_cave'): missions use its x / z / radius. */
export function poiById(id: string): Poi | undefined { return allPois().find(p => p.id === id); }
/** The points of interest of one island. */
export function poisOf(islandId: string): Poi[] { const d = ISLANDS.find(i => i.id === islandId); return d ? islandLayout(d).pois : []; }

/** The village of an island. */
export function villageOf(islandId: string): Settlement | undefined {
  const def = ISLANDS.find(i => i.id === islandId);
  return def ? islandLayout(def).settlements[0] : undefined;
}

/** The settlement (village or hamlet) whose cleared ground contains the point, if any. */
export function settlementAt(x: number, z: number): Settlement | null {
  for (const def of ISLANDS) {
    if (islandRel(def, x, z) > 1.05) continue;
    for (const s of islandLayout(def).settlements) if (Math.hypot(x - s.x, z - s.z) <= s.radius + 2) return s;
  }
  return null;
}

/** Buildings walkers cannot enter (the pier is walkable; wells, fires and fishing racks are low and ignored). */
const SOLID: ReadonlySet<BuildingKind> = new Set(['house', 'longhouse', 'tavern', 'storehouse', 'market_stall', 'watchtower', 'lighthouse', 'boat_shed', 'hut']);

/**
 * Push a walker of the given body radius out of any building footprint or tree trunk. Returns the corrected position and
 * whether anything was in the way. Buildings are oriented rectangles; trees are circles.
 */
export function pushOutOfStructures(x: number, z: number, radius = 0.5): { x: number; z: number; blocked: boolean } {
  let blocked = false;
  for (let pass = 0; pass < 2; pass++) {
    for (const def of ISLANDS) {
      if (Math.abs(x - def.x) > def.radius * 1.3 || Math.abs(z - def.z) > def.radius * 1.3) continue;
      const lay = islandLayout(def);
      for (const s of lay.settlements) {
        if (Math.hypot(x - s.x, z - s.z) > s.radius + 14) continue;
        for (const b of s.buildings) {
          if (!SOLID.has(b.kind)) continue;
          const dx = x - b.x, dz = z - b.z;
          if (Math.abs(dx) > Math.max(b.w, b.d) + radius || Math.abs(dz) > Math.max(b.w, b.d) + radius) continue;
          // Into the building's frame: u across the front, v front-to-back.
          const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw);
          const u = dx * cos - dz * sin, v = dx * sin + dz * cos;
          const hw = b.w / 2 + radius, hd = b.d / 2 + radius;
          if (Math.abs(u) < hw && Math.abs(v) < hd) {
            blocked = true;
            // Leave through the nearest side.
            const pu = hw - Math.abs(u), pv = hd - Math.abs(v);
            let nu = u, nv = v;
            if (pu < pv) nu = Math.sign(u || 1) * hw; else nv = Math.sign(v || 1) * hd;
            x = b.x + nu * cos + nv * sin; z = b.z - nu * sin + nv * cos;
          }
        }
      }
      for (const poi of lay.pois) {
        if (Math.hypot(x - poi.x, z - poi.z) > poi.radius + 6) continue;
        for (const o of poi.solids) {
          const dx = x - o.x, dz = z - o.z, r = o.r + radius, d = Math.hypot(dx, dz);
          if (d < r) { blocked = true; const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0; x = o.x + ux * r; z = o.z + uz * r; }
        }
      }
      for (const t of lay.trees) {
        const dx = x - t.x, dz = z - t.z;
        if (Math.abs(dx) > 2 || Math.abs(dz) > 2) continue;
        const r = t.r + radius, d = Math.hypot(dx, dz);
        if (d < r) {
          blocked = true;
          const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0;
          x = t.x + ux * r; z = t.z + uz * r;
        }
      }
    }
  }
  return { x, z, blocked };
}
