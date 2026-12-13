import { describe, expect, it } from 'vitest';
import { ISLANDS, ISLAND_SCALE, allPois, islandLayout, landAt, groundY, poiById, poisOf, pushOutOfStructures, shoreRadius, standable } from './index.js';

describe('island expansion', () => {
  it('made every island ISLAND_SCALE (2x) its original mean radius', () => {
    const original: Record<string, number> = { saltborn_cay: 130, sleepers_isle: 115, lone_palm: 90, rumour_rock: 105, crescent_bay: 120 };
    for (const i of ISLANDS) expect(i.radius).toBeCloseTo(original[i.id] * ISLAND_SCALE, 0);
  });
  it('gives every island its own points of interest, with unique ids', () => {
    const ids = new Set<string>();
    for (const i of ISLANDS) {
      const pois = poisOf(i.id);
      expect(pois.length, i.id).toBeGreaterThanOrEqual(4);
      for (const p of pois) { expect(ids.has(p.id)).toBe(false); ids.add(p.id); }
    }
    expect(poiById('rumour_rock.whisper_cave')?.kind).toBe('cave');
  });
  it('does not repeat the same set of site kinds on every island', () => {
    const sets = ISLANDS.map(i => [...new Set(poisOf(i.id).map(p => p.kind))].sort().join(','));
    expect(new Set(sets).size).toBeGreaterThanOrEqual(4);
  });
  it('puts every site on dry land of its own island, standable, clear of buildings and of each other', () => {
    for (const p of allPois()) {
      expect(landAt(p.x, p.z)?.id, p.id).toBe(p.islandId);
      expect(standable(p.x, p.z).ok, `${p.id} standable`).toBe(true);
      for (const q of allPois()) if (q !== p) expect(Math.hypot(p.x - q.x, p.z - q.z), `${p.id}/${q.id}`).toBeGreaterThan(p.radius + q.radius);
      const lay = islandLayout(ISLANDS.find(i => i.id === p.islandId)!);
      for (const s of lay.settlements) expect(Math.hypot(p.x - s.x, p.z - s.z), `${p.id} vs ${s.name}`).toBeGreaterThan(s.radius);
      for (const t of lay.trees) expect(Math.hypot(p.x - t.x, p.z - t.z), `${p.id} tree`).toBeGreaterThan(p.radius);
    }
  });
  it('keeps solid scenery solid and leaves a way in to every site', () => {
    for (const p of allPois()) {
      expect(pushOutOfStructures(p.x, p.z, 0.5).blocked, `${p.id} centre is open`).toBe(false);
      for (const o of p.solids) {
        const q = pushOutOfStructures(o.x, o.z, 0.5);
        expect(q.blocked, p.id).toBe(true);
      }
      for (const part of p.parts) expect(landAt(part.x, part.z)?.id ?? p.islandId, `${p.id} part on land`).toBe(p.islandId);
    }
  });
  it('joins every site to a settlement by a trail that stays on land', () => {
    for (const i of ISLANDS) {
      const lay = islandLayout(i);
      for (const p of lay.pois) {
        const trail = lay.paths.find(pa => { const e = pa.points[pa.points.length - 1]; return e.x === p.x && e.z === p.z; });
        expect(trail, `${p.id} trail`).toBeTruthy();
        for (const pt of trail!.points) expect(groundY(pt.x, pt.z), `${p.id} trail point`).toBeGreaterThan(0.3);
      }
    }
  });
  it('keeps the village, pier and hamlets as close to the beach as before (the new ground is interior)', () => {
    for (const i of ISLANDS) {
      const v = islandLayout(i).settlements[0];
      const a = Math.atan2(v.z - i.z, v.x - i.x), toShore = shoreRadius(i, a) - Math.hypot(v.x - i.x, v.z - i.z);
      expect(toShore, i.id).toBeLessThan(i.radius * 1.22 * 0.62 / ISLAND_SCALE * 1.6);
    }
  });
});
