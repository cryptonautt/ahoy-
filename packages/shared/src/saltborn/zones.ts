// Saltborn Cay's added zones (spec §9.1). Nothing is hard-coded: sites are searched deterministically on the generated
// ground + settlement layout (settlements.ts is NOT modified), so Net Landing, Saltwick and the pier stay where they are.
import type { ItemStack, ZoneId } from '../mod/contract.js';
import { ISLANDS, groundY, hash, shoreRadius } from '../islands.js';
import { pierOf } from '../docking.js';
import { islandLayout, pushOutOfStructures, type Settlement } from '../settlements.js';
import { FLAG, ITEM, SALTBORN, ZONE } from './ids.js';

export interface Pt { x: number; z: number }
export interface Zone { id: ZoneId; name: string; x: number; z: number; radius: number; blurb: string }

export type ContainerKind = 'crate' | 'barrel' | 'locker' | 'chest' | 'wreckage';
export interface Container {
  id: string; kind: ContainerKind; zone: ZoneId; x: number; z: number; label: string;
  /** Fixed loot, granted once per player on first search. */
  loot: ItemStack[]; gold?: number;
  /** Hidden until the player has this flag (optional cache for thorough explorers). */
  hiddenUntil?: string;
}
export interface Gatherable { id: string; item: string; zone: ZoneId; x: number; z: number; qty: number; label: string }
export interface Structure { id: string; kind: 'dock' | 'beacon' | 'gate'; zone: ZoneId; x: number; z: number; flag: string; label: string }
export interface EncounterSpawn { archetype: string; x: number; z: number }
export interface Encounter { id: string; zone: ZoneId; x: number; z: number; radius: number; spawns: EncounterSpawn[]; flag: string }

export interface SaltbornLayout {
  netLanding: Settlement; village: Settlement;
  zones: Zone[]; containers: Container[]; gatherables: Gatherable[]; structures: Structure[]; encounters: Encounter[];
}

const def = ISLANDS.find(i => i.id === SALTBORN)!;
const TAU = Math.PI * 2;
const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Walkable, dry and not inside a building or tree at the given body radius. */
export function saltbornStandable(x: number, z: number, r = 0.8): boolean {
  if (groundY(x, z) < 1.2) return false;
  const p = pushOutOfStructures(x, z, r);
  return !p.blocked;
}

function clearDisc(c: Pt, r: number): boolean {
  if (!saltbornStandable(c.x, c.z, 1)) return false;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU;
    if (!saltbornStandable(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r, 0.8)) return false;
  }
  return true;
}

interface SiteOpts { relMin: number; relMax: number; clear: number; away: Pt[]; awayMin: number; salt: number; score: (p: Pt) => number }
function findSite(o: SiteOpts): Pt {
  let best: { p: Pt; s: number } | null = null;
  for (let k = 0; k < 700; k++) {
    const a = hash(k, o.salt, def.seed) * TAU, rel = o.relMin + hash(k, o.salt + 1, def.seed) * (o.relMax - o.relMin);
    const r = shoreRadius(def, a) * rel;
    const p = { x: def.x + Math.cos(a) * r, z: def.z + Math.sin(a) * r };
    if (o.away.some(q => dist(p, q) < o.awayMin)) continue;
    if (!clearDisc(p, o.clear)) continue;
    const s = o.score(p);
    if (!best || s > best.s) best = { p, s };
  }
  if (!best) throw new Error('saltborn: no site found for salt ' + o.salt);
  return best.p;
}

/** A saltbornStandable spot near `c`, ring r0..r1, preferring angle `a`; deterministic spiral search. */
function nearby(c: Pt, a: number, r0: number, r1: number, taken: Pt[]): Pt {
  for (let k = 0; k < 120; k++) {
    const aa = a + (k % 12) * 0.5 * (k % 2 ? 1 : -1) * (1 + Math.floor(k / 12) * 0.2);
    const r = r0 + (r1 - r0) * Math.min(1, (k / 120) + 0.1 * Math.floor(k / 12));
    const p = { x: c.x + Math.cos(aa) * r, z: c.z + Math.sin(aa) * r };
    if (saltbornStandable(p.x, p.z) && taken.every(q => dist(p, q) > 1.6)) return p;
  }
  throw new Error('saltborn: no spot near ' + c.x.toFixed(0) + ',' + c.z.toFixed(0));
}

let cached: SaltbornLayout | null = null;
export function saltbornLayout(): SaltbornLayout {
  if (cached) return cached;
  const lay = islandLayout(def);
  const village = lay.settlements[0]!;
  const netLanding = lay.settlements.find(s => s.name === 'Net Landing');
  if (!netLanding) throw new Error('saltborn: Net Landing hamlet missing from the generated layout');
  const pier = pierOf(def);
  const keep: Pt[] = [village, ...lay.settlements.filter(s => s !== village), ...(pier ? [pier] : []), ...lay.pois];

  // Cove: far from the village on the shoreward side; ridge: high ground inland.
  const cove = findSite({ relMin: 0.62, relMax: 0.9, clear: 7, away: keep, awayMin: 55, salt: 301,
    score: p => Math.min(...lay.settlements.map(s => dist(p, s))) });
  const ridge = findSite({ relMin: 0.2, relMax: 0.6, clear: 5, away: [...keep, cove], awayMin: 45, salt: 401, score: p => groundY(p.x, p.z) });
  const scrub = findSite({ relMin: 0.4, relMax: 0.8, clear: 4, away: [...keep, cove, ridge], awayMin: 25, salt: 501,
    // between the village and the cove: closest to the midpoint
    score: p => -dist(p, { x: (village.x + cove.x) / 2, z: (village.z + cove.z) / 2 }) });

  const zones: Zone[] = [
    { id: ZONE.netLanding, name: 'Net Landing', x: netLanding.x, z: netLanding.z, radius: netLanding.radius, blurb: 'Nets, skiffs and a harbor master with opinions.' },
    { id: ZONE.village, name: 'Saltwick', x: village.x, z: village.z, radius: village.radius, blurb: 'Market square, tavern and the safest ground on the cay.' },
    { id: ZONE.scrub, name: 'Palm Scrub', x: scrub.x, z: scrub.z, radius: 16, blurb: 'Tide pools, herbs and old tracks toward the wreck.' },
    { id: ZONE.cove, name: "Smuggler's Cove", x: cove.x, z: cove.z, radius: 18, blurb: 'A cove the locals avoid.' },
    { id: ZONE.wreck, name: 'Broken Hull', x: cove.x, z: cove.z, radius: 12, blurb: 'The storm-broken hull and its cargo.' },
    { id: ZONE.ridge, name: 'Watchtower Ridge', x: ridge.x, z: ridge.z, radius: 14, blurb: 'A ruined lookout over the cay.' },
  ];

  const taken: Pt[] = [];
  const put = (c: Pt, a: number, r0: number, r1: number): Pt => { const p = nearby(c, a, r0, r1, taken); taken.push(p); return p; };
  const containers: Container[] = [];
  const addC = (id: string, kind: ContainerKind, zone: ZoneId, c: Pt, a: number, r0: number, r1: number, label: string, loot: ItemStack[], extra: Partial<Container> = {}) => {
    const p = put(c, a, r0, r1); containers.push({ id, kind, zone, x: p.x, z: p.z, label, loot, ...extra });
  };
  const W = ZONE.wreck;
  addC('cont_wreck_crate_a', 'crate', W, cove, 0.3, 3, 6, 'Split crate', [{ item: ITEM.salvage, qty: 2 }]);
  addC('cont_wreck_barrel', 'barrel', W, cove, 1.6, 3, 7, 'Tar barrel', [{ item: ITEM.dagger, qty: 1 }]);
  addC('cont_wreck_locker', 'locker', W, cove, 2.9, 4, 7, "Mate's locker", [{ item: ITEM.cutlass, qty: 1 }]);
  addC('cont_wreck_captain', 'chest', W, cove, 4.2, 4, 8, "Captain's strongbox", [{ item: ITEM.deagle, qty: 1 }, { item: ITEM.ammoPistol, qty: 12 }], { gold: 25 });
  addC('cont_wreck_wreckage', 'wreckage', W, cove, 5.3, 5, 9, 'Broken stern timbers', [{ item: ITEM.salvage, qty: 3 }]);
  addC('cont_cove_cache', 'chest', ZONE.cove, cove, 3.6, 10, 16, 'Hidden smuggler cache', [{ item: ITEM.salvage, qty: 4 }, { item: ITEM.ammoPistol, qty: 6 }], { gold: 60, hiddenUntil: FLAG.weaponsFound });
  addC('cont_ridge_chest', 'chest', ZONE.ridge, ridge, 0.5, 3, 7, 'Lookout lockbox', [{ item: ITEM.keyWatchtower, qty: 1 }]);
  addC('cont_ridge_chart', 'locker', ZONE.ridge, ridge, 3.6, 4, 8, "Surveyor's tube", [{ item: ITEM.chartNext, qty: 1 }]);

  const gatherables: Gatherable[] = [];
  const addG = (id: string, item: string, zone: ZoneId, c: Pt, a: number, r0: number, r1: number, label: string, qty = 1) => {
    const p = put(c, a, r0, r1); gatherables.push({ id, item, zone, x: p.x, z: p.z, qty, label });
  };
  const nl = netLanding as Pt;
  for (let i = 0; i < 3; i++) addG(`gath_driftwood_${i}`, ITEM.driftwood, ZONE.netLanding, nl, i * 2.1, 8, 20, 'Driftwood');
  for (let i = 0; i < 3; i++) addG(`gath_sage_${i}`, ITEM.seaSage, ZONE.scrub, scrub, i * 2.1 + 0.4, 3, 12, 'Sea sage');
  for (let i = 0; i < 3; i++) addG(`gath_crab_${i}`, ITEM.crabClaw, ZONE.scrub, scrub, i * 2.1 + 1, 4, 14, 'Tide-pool crab');

  const dockSpot = put(nl, 1.2, 6, 14);
  const structures: Structure[] = [{ id: 'struct_net_landing_dock', kind: 'dock', zone: ZONE.netLanding, x: dockSpot.x, z: dockSpot.z, flag: FLAG.dockRepaired, label: 'Broken landing stage' }];

  const e1 = [0, 1, 2].map(i => put(cove, 0.7 + i * 1.3, 9, 14));
  const e2 = [0, 1].map(i => put(ridge, 2 + i * 2, 6, 11));
  const encounters: Encounter[] = [
    { id: 'enc_cove_scavengers', zone: ZONE.cove, x: cove.x, z: cove.z, radius: 20, flag: FLAG.coveCleared, spawns: e1.map(p => ({ archetype: 'scavenger', x: p.x, z: p.z })) },
    { id: 'enc_ridge_raiders', zone: ZONE.ridge, x: ridge.x, z: ridge.z, radius: 16, flag: FLAG.ridgeCleared, spawns: [...e2.map(p => ({ archetype: 'raider', x: p.x, z: p.z }))] },
  ];

  cached = { netLanding, village, zones, containers, gatherables, structures, encounters };
  return cached;
}
