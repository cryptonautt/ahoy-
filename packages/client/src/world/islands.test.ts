import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, groundY } from '@ahoy/shared';
import { buildTerrain, ownedBy, terrainColor, TERRAIN_STEP } from './islands';

describe('island terrain', () => {
  it('colours by height and slope: seabed, wet sand, sand, grass, rock', () => {
    const c = (y: number, slope = 0.05) => terrainColor(y, 14, slope, 0.5).getHexString();
    expect(c(-3)).not.toBe(c(0.2));
    expect(c(0.1)).not.toBe(c(1.0));       // wet sand vs dry sand
    expect(c(4)).not.toBe(c(1.0));         // grass vs sand
    const grass = terrainColor(4, 14, 0.05, 0.5), rock = terrainColor(4, 14, 0.9, 0.5);
    expect(rock.g).toBeLessThan(grass.g);  // steep ground is rock, not green
    expect(terrainColor(13, 14, 0.1, 0.5).getHexString()).toBe(terrainColor(13, 14, 0.1, 0.5).getHexString()); // pure
  });

  it.each(ISLANDS.map(i => [i.id, i] as const))('%s: the mesh height IS the shared ground height', (_id, def) => {
    const g = buildTerrain(def, TERRAIN_STEP.low);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const col = g.getAttribute('color') as THREE.BufferAttribute;
    expect(col.count).toBe(pos.count);
    let land = 0;
    for (let i = 0; i < pos.count; i += 37) {
      // Ground nearer to a neighbouring island is that island's to draw: sunk to the floor here.
      if (!ownedBy(def, def.x + pos.getX(i), def.z + pos.getZ(i))) { expect(pos.getY(i)).toBe(-3.5); continue; }
      const y = Math.max(-3.5, groundY(def.x + pos.getX(i), def.z + pos.getZ(i)));
      expect(pos.getY(i)).toBeCloseTo(y, 4);
    }
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.3) land++;
    expect(land).toBeGreaterThan(20);
    // The summit is where the shared function says (the grid may sample it a little short of the true peak).
    let top = -Infinity;
    for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getY(i));
    expect(top).toBeGreaterThan(def.peak * 0.6);
    expect(top).toBeLessThanOrEqual(def.peak * 1.5); // rolling hills (landHills) add up to ~20 % on the dome
  });

  it('drops triangles that are wholly deep underwater, and every index is valid', () => {
    const def = ISLANDS[0];
    const g = buildTerrain(def, TERRAIN_STEP.low);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const idx = g.getIndex()!;
    expect(idx.count % 3).toBe(0);
    expect(idx.count).toBeGreaterThan(0);
    for (let i = 0; i < idx.count; i++) expect(idx.getX(i)).toBeLessThan(pos.count);
    const half = def.radius * 1.22 * 2.1, n = Math.ceil((half * 2) / TERRAIN_STEP.low);
    expect(idx.count / 6).toBeLessThan(n * n); // fewer quads than the full grid: the deep corners are gone
  });

  it('builds the same terrain shape on every quality (fairness: cliffs, coves and paths are content)', () => {
    expect(TERRAIN_STEP.low).toBe(TERRAIN_STEP.high);
    expect(TERRAIN_STEP.medium).toBe(TERRAIN_STEP.high);
    const def = ISLANDS[2];
    expect(buildTerrain(def, TERRAIN_STEP.low).getAttribute('position').count).toBe(buildTerrain(def, TERRAIN_STEP.high).getAttribute('position').count);
  });
});
