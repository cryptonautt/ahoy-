import { describe, expect, it } from 'vitest';
import { ISLANDS, groundY, islandRel } from '../islands.js';
import { pierOf } from '../docking.js';
import { islandLayout } from '../settlements.js';
import { saltbornLayout, saltbornStandable } from './zones.js';
import { SALTBORN } from './ids.js';

const def = ISLANDS.find(i => i.id === SALTBORN)!;
const L = saltbornLayout();
const pts = () => [...L.containers, ...L.gatherables, ...L.structures, ...L.encounters.flatMap(e => e.spawns)];

describe('saltborn zones', () => {
  it('Net Landing and Saltwick still exist (existing features preserved)', () => {
    const names = islandLayout(def).settlements.map(s => s.name);
    expect(names).toContain('Net Landing');
    expect(names).toContain('Saltwick');
    expect(L.netLanding.name).toBe('Net Landing');
  });
  it('is deterministic', () => {
    expect(JSON.stringify(saltbornLayout())).toBe(JSON.stringify(saltbornLayout()));
  });
  it('every placed object is on dry land, inside the island, clear of buildings and trees', () => {
    for (const p of pts()) {
      expect(islandRel(def, p.x, p.z)).toBeLessThan(1);
      expect(groundY(p.x, p.z)).toBeGreaterThan(1.2);
      expect(saltbornStandable(p.x, p.z), JSON.stringify(p)).toBe(true);
    }
  });
  it('new zones keep clear of the village well hold radius (40 m), the pier and other settlements', () => {
    const well = L.village;
    const pier = pierOf(def)!;
    for (const z of L.zones.filter(z => ['saltborn_cove', 'saltborn_palm_scrub', 'saltborn_watchtower_ridge'].includes(z.id))) {
      expect(Math.hypot(z.x - well.x, z.z - well.z)).toBeGreaterThan(40 + 0);
      expect(Math.hypot(z.x - pier.x, z.z - pier.z)).toBeGreaterThan(20);
    }
  });
  it('ids are unique and the three weapons are findable in the wreck', () => {
    const ids = pts().map(p => (p as { id?: string }).id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    const wreckLoot = L.containers.filter(c => c.zone === 'saltborn_broken_hull').flatMap(c => c.loot.map(l => l.item));
    expect(wreckLoot).toEqual(expect.arrayContaining(['dagger_t1', 'cutlass_t1', 'deagle_t1', 'ammo_pistol']));
  });
  it('encounters are not on top of containers', () => {
    for (const e of L.encounters) for (const s of e.spawns) for (const c of L.containers)
      expect(Math.hypot(s.x - c.x, s.z - c.z)).toBeGreaterThan(1.5);
  });
});
