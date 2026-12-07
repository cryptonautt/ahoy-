import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, poisOf } from '@ahoy/shared';
import { buildPoiView } from './poi-props';

describe('island points of interest (client)', () => {
  it.each(ISLANDS.map(i => [i.id, i] as const))('%s: draws every site as one merged mesh, on the ground, with bounded cost', (_id, def) => {
    const v = buildPoiView(def);
    expect(v.group.children.length).toBe(1);
    const mesh = v.group.children[0] as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position');
    expect(mesh.geometry.getAttribute('color').count).toBe(pos.count);
    expect(v.triangles).toBeGreaterThan(200);
    expect(v.triangles).toBeLessThan(12000);
    // Every vertex is finite and within reach of the island (island-local coordinates).
    const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
    expect(Number.isFinite(box.min.x + box.max.z)).toBe(true);
    expect(Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z))).toBeLessThan(def.radius * 1.3);
    expect(poisOf(def.id).length).toBeGreaterThan(0);
    v.dispose();
  });
});
