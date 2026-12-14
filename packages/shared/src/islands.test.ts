import { describe, expect, it } from 'vitest';
import {
  DIVE, HARBOR_POSITIONS, ISLANDS, LAND_MIN, OPEN_DEPTH, SEABED_CHESTS, SPECIES, WORLD_SIZE, clearOfIslands, creaturesNear, groundY,
  islandRel, landAt, observableSpecies, palmSpots, pushOffIslands, seabedDepth, shoreRadius,
} from './index.js';

describe('islands', () => {
  it('sit inside the world, clear of every harbor and of each other', () => {
    for (const i of ISLANDS) {
      expect(Math.abs(i.x) + i.radius).toBeLessThan(WORLD_SIZE / 2 - 100);
      expect(Math.abs(i.z) + i.radius).toBeLessThan(WORLD_SIZE / 2 - 100);
      for (const h of Object.values(HARBOR_POSITIONS)) expect(Math.hypot(i.x - h.x, i.z - h.z)).toBeGreaterThan(i.radius + 300);
      for (const j of ISLANDS) if (j !== i) expect(Math.hypot(i.x - j.x, i.z - j.z)).toBeGreaterThan(i.radius + j.radius + 150);
    }
  });
  it('have dry land in the middle, a shoreline, and a falling seabed beyond it', () => {
    for (const i of ISLANDS) {
      expect(groundY(i.x, i.z)).toBeGreaterThan(LAND_MIN);
      expect(landAt(i.x, i.z)?.id).toBe(i.id);
      const sr = shoreRadius(i, 0.7);
      const x = (r: number) => i.x + Math.cos(0.7) * sr * r, z = (r: number) => i.z + Math.sin(0.7) * sr * r;
      expect(landAt(x(1.2), z(1.2))).toBeNull();
      const near = ISLANDS.some(j => j !== i && islandRel(j, x(2.8), z(2.8)) < 1.4);
      if (!near) expect(seabedDepth(x(1.1), z(1.1))).toBeLessThan(seabedDepth(x(2.8), z(2.8)));
      // Past the shelf the sea is deep, unless another island's shallows are in the way.
      const crowded = ISLANDS.some(j => j !== i && islandRel(j, x(2.9), z(2.9)) < 3.2);
      if (!crowded) expect(seabedDepth(x(2.9), z(2.9))).toBeGreaterThan(OPEN_DEPTH - 10);
      expect(islandRel(i, i.x, i.z)).toBe(0);
    }
  });
  it('are deterministic', () => {
    expect(groundY(-380, -100)).toBe(groundY(-380, -100));
    expect(creaturesNear(560, 420, 12.5, 80)).toEqual(creaturesNear(560, 420, 12.5, 80));
  });
  it('push a ship out of the shoreline and leave open water alone', () => {
    const i = ISLANDS[0];
    const p = pushOffIslands(i.x, i.z, 10);
    expect(p.overlap).toBeGreaterThan(0);
    expect(Math.hypot(p.x - i.x, p.z - i.z)).toBeGreaterThan(i.radius * 0.7);
    expect(landAt(p.x, p.z)).toBeNull();
    expect(pushOffIslands(0, 0, 10)).toEqual({ x: 0, z: 0, overlap: 0 });
    expect(clearOfIslands(0, 0)).toBe(true);
    expect(clearOfIslands(i.x, i.z)).toBe(false);
  });
  it('place palms on dry land', () => {
    for (const i of ISLANDS) {
      const palms = palmSpots(i);
      expect(palms.length).toBeGreaterThan(3);
      for (const p of palms) expect(landAt(p.x, p.z)?.id).toBe(i.id);
    }
  });
  it('keep seabed chests in diveable water near an island', () => {
    for (const c of SEABED_CHESTS) {
      expect(seabedDepth(c.x, c.z)).toBeGreaterThan(DIVE.minWater);
      expect(seabedDepth(c.x, c.z)).toBeLessThan(DIVE.maxBreath);
      expect(landAt(c.x, c.z)).toBeNull();
    }
  });
});

describe('sea life', () => {
  it('never swims on land and stays within the water column', () => {
    for (const i of ISLANDS) for (const c of creaturesNear(i.x, i.z, 40, 160)) {
      expect(SPECIES[c.species]).toBeTruthy();
      expect(landAt(c.x, c.z)).toBeNull();
      expect(c.depth).toBeGreaterThan(0);
      expect(c.depth).toBeLessThanOrEqual(seabedDepth(c.x, c.z));
    }
  });
  it('crowds the reefs and is sparse in the open sea', () => {
    const lone = ISLANDS.find(i => i.id === 'lone_palm')!;
    // 80 m off the shore (the reef keeps its width in metres since the overhaul); open sea = the deepest water nearby.
    const sr = shoreRadius(lone, 0.5) + 80;
    const rx = lone.x + sr * Math.cos(0.5), rz = lone.z + sr * Math.sin(0.5);
    const reef = creaturesNear(rx, rz, 0, 120).length;
    let ox = 0, oz = 0, deepest = -1;
    for (let x = -1000; x <= 1000; x += 100) for (let z = -1000; z <= 1000; z += 100) { const d = seabedDepth(x, z); if (d > deepest) { deepest = d; ox = x; oz = z; } }
    const open = creaturesNear(ox, oz, 0, 120).length;
    expect(reef).toBeGreaterThan(open);
    expect(reef).toBeGreaterThan(4);
  });
  it('moves over time and shows divers the species in range', () => {
    const lone = ISLANDS.find(i => i.id === 'lone_palm')!;
    const rx = lone.x + shoreRadius(lone, 0.5) * 1.6 * Math.cos(0.5), rz = lone.z + shoreRadius(lone, 0.5) * 1.6 * Math.sin(0.5);
    const a = creaturesNear(rx, rz, 0, 120), b = creaturesNear(rx, rz, 60, 120);
    expect(a.some((c, k) => b[k] && (c.x !== b[k].x || c.z !== b[k].z))).toBe(true);
    const c = a[0];
    expect(observableSpecies(c.x, c.z, c.depth, 0)).toContain(c.species);
    expect(observableSpecies(0, 0, 0, 0)).toEqual(observableSpecies(0, 0, 0, 0));
  });
});

describe('wildlife seen from the surface', () => {
  it('shows only reef dwellers, riding just under the waves, deterministically', async () => {
    const { surfaceCreatures, surfaceSpecies, SURFACE_SPECIES, SURFACE_SIGHT, inIslandShallows, landAt } = await import('./index.js');
    let found = 0;
    for (const i of ISLANDS) {
      const a = surfaceCreatures(i.x + i.radius * 1.1, i.z, 40, 120), b = surfaceCreatures(i.x + i.radius * 1.1, i.z, 40, 120);
      expect(a).toEqual(b);
      for (const c of a) { expect(SURFACE_SPECIES).toContain(c.species); expect(c.depth).toBeLessThanOrEqual(0.2); expect(landAt(c.x, c.z)).toBeNull(); }
      found += a.length;
    }
    expect(found).toBeGreaterThan(5);
    for (const i of ISLANDS) for (const s of surfaceSpecies(i.x + i.radius * 1.1, i.z, 40)) expect(SURFACE_SPECIES).toContain(s);
    expect(SURFACE_SIGHT).toBeGreaterThan(5);
    const center = ISLANDS[0];
    expect(inIslandShallows(center.x, center.z)).toBe(false); // dry land
  });
  it('treats open sea as deep water, not shallows', async () => {
    const { inIslandShallows } = await import('./index.js');
    expect(inIslandShallows(-2000, -2000)).toBe(false);
  });
});
