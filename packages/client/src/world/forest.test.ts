import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, islandLayout, landAt } from '@ahoy/shared';
import { FOREST_KEEP, buildForest, countByKind, forestPlan } from './forest';
import type { Quality } from '../state/store';

const Q: Quality[] = ['low', 'medium', 'high'];

describe('forest plan', () => {
  it.each(ISLANDS.map(i => [i.id, i] as const))('%s: high draws every tree, lower qualities a stable subset', (_id, def) => {
    const all = islandLayout(def).trees;
    const [low, med, high] = Q.map(q => forestPlan(def, q));
    expect(high).toHaveLength(all.length);
    expect(low.length).toBeLessThan(med.length);
    expect(med.length).toBeLessThan(high.length);
    expect(low.length / all.length).toBeGreaterThan(FOREST_KEEP.low - 0.12);
    expect(low.length / all.length).toBeLessThan(FOREST_KEEP.low + 0.12);
    expect(med.length / all.length).toBeGreaterThan(FOREST_KEEP.medium - 0.12);
    expect(med.length / all.length).toBeLessThan(FOREST_KEEP.medium + 0.12);
    const key = (t: { x: number; z: number }) => `${t.x},${t.z}`;
    const medSet = new Set(med.map(key));
    for (const t of low) expect(medSet.has(key(t))).toBe(true); // nothing pops in or out when quality changes upward
    expect(forestPlan(def, 'medium')).toEqual(med); // deterministic
  });
});

describe('forest meshes', () => {
  it.each(ISLANDS.map(i => [i.id, i] as const))('%s: instances match the plan, sit on the ground and are finite', (_id, def) => {
    for (const q of Q) {
      const f = buildForest(def, q);
      const plan = forestPlan(def, q);
      expect(f.instances).toBe(plan.length);
      expect(f.counts).toEqual(countByKind(plan));
      const meshes = f.group.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
      // Two meshes (trunk + crown) per tree kind, one for bushes.
      const kinds = Object.values(f.counts).filter(n => n > 0).length;
      expect(meshes.length).toBe(kinds * 2 - (f.counts.bush > 0 ? 1 : 0));
      const crowns = meshes.reduce((a, m) => a + m.count, 0);
      expect(crowns).toBe(plan.length * 2 - f.counts.bush);
      const m4 = new THREE.Matrix4(), p = new THREE.Vector3();
      for (const im of meshes) for (let i = 0; i < im.count; i += 7) {
        im.getMatrixAt(i, m4); p.setFromMatrixPosition(m4);
        expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
        expect(landAt(p.x + def.x, p.z + def.z)?.id).toBe(def.id);
        expect(p.y).toBeGreaterThan(0.2);
      }
      f.dispose();
    }
  });

  it('draws fewer instances (draw work) on lower quality and keeps draw calls to a handful', () => {
    const def = ISLANDS[0];
    const [lo, me, hi] = Q.map(q => buildForest(def, q));
    expect(lo.instances).toBeLessThan(me.instances);
    expect(me.instances).toBeLessThan(hi.instances);
    for (const f of [lo, me, hi]) expect(f.group.children.length).toBeLessThanOrEqual(7);
    [lo, me, hi].forEach(f => f.dispose());
  });

  it('colours crowns per tree (not one flat green)', () => {
    const f = buildForest(ISLANDS[0], 'high');
    const crown = f.group.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh && !!c.instanceColor);
    expect(crown.length).toBeGreaterThan(0);
    const distinct = new Set<number>();
    const c = new THREE.Color();
    for (const im of crown) for (let i = 0; i < im.count; i++) { im.getColorAt(i, c); distinct.add(c.getHex()); }
    expect(distinct.size).toBeGreaterThan(4);
    f.dispose();
  });
});
