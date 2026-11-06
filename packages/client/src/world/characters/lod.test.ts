import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { REFERENCE_IDS } from './reference-cast';
import { BONE_COUNT, B } from './rig';
import { FigureLod, LOD_FAR_OUT, LOD_NEAR_IN, acquireFarBody, buildFarBody, farBodyRefs, releaseFarBody } from './lod';

const tris = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

describe('far LOD bodies', () => {
  it.each([...REFERENCE_IDS])('%s: 300–700 triangles, rigid 19-bone weights, all attributes', (id) => {
    const g = buildFarBody(id);
    const n = tris(g);
    expect(n).toBeLessThanOrEqual(700);
    expect(n).toBeGreaterThanOrEqual(300);
    for (const a of ['position', 'normal', 'color', 'characterSurface', 'skinIndex', 'skinWeight']) expect(g.getAttribute(a), a).toBeDefined();
    const idx = g.getAttribute('skinIndex'), wt = g.getAttribute('skinWeight');
    const used = new Set<number>();
    for (let i = 0; i < idx.count; i++) {
      const b = idx.getX(i);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(BONE_COUNT);
      used.add(b);
      expect(wt.getX(i) + wt.getY(i) + wt.getZ(i) + wt.getW(i)).toBeCloseTo(1, 5);
    }
    // Every animated limb carries geometry, so poses read at distance.
    for (const b of [B.hips, B.spine, B.chest, B.head, B.uaL, B.faL, B.hdL, B.uaR, B.faR, B.hdR, B.thL, B.shL, B.ftL, B.thR, B.shR, B.ftR]) expect(used.has(b), `bone ${b}`).toBe(true);
    // Feet on the deck, head top near the rig's 2.1 m.
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 2);
    expect(g.boundingBox!.max.y).toBeGreaterThan(1.98);
    expect(g.boundingBox!.max.y).toBeLessThan(2.2);
    g.dispose();
  });

  it('long coats hang their skirts on the skirt bones', () => {
    for (const id of ['player-captain', 'ember-fleet-gunner', 'merchant-captain', 'harbor-quartermaster'] as const) {
      const idx = buildFarBody(id).getAttribute('skinIndex');
      let l = 0, r = 0;
      for (let i = 0; i < idx.count; i++) { if (idx.getX(i) === B.skL) l++; if (idx.getX(i) === B.skR) r++; }
      expect(l, id).toBeGreaterThan(0);
      expect(r, id).toBeGreaterThan(0);
    }
  });

  it('is deterministic', () => {
    for (const id of REFERENCE_IDS) {
      const a = buildFarBody(id), b = buildFarBody(id);
      for (const name of ['position', 'color', 'skinIndex']) expect(Array.from(a.getAttribute(name).array)).toEqual(Array.from(b.getAttribute(name).array));
    }
  });

  it('caches one shared far body per id and ref-counts it', () => {
    const a = acquireFarBody('tavern-guide'), b = acquireFarBody('tavern-guide');
    expect(a).toBe(b);
    expect(farBodyRefs('tavern-guide')).toBe(2);
    releaseFarBody('tavern-guide'); releaseFarBody('tavern-guide');
    expect(farBodyRefs('tavern-guide')).toBe(0);
  });
});

describe('FigureLod', () => {
  const setup = (own = false) => {
    const near = new THREE.BufferGeometry();
    const mesh = new THREE.SkinnedMesh(near, new THREE.MeshBasicMaterial());
    const cam = new THREE.PerspectiveCamera();
    const lod = new FigureLod(mesh, near, 'fisher-deckhand', own);
    const at = (z: number) => {
      cam.position.set(0, 0, z); cam.updateMatrixWorld(); mesh.updateMatrixWorld();
      mesh.onBeforeRender(null as never, null as never, cam, near, mesh.material as THREE.Material, null as never);
      return lod.step();
    };
    return { near, mesh, lod, at };
  };

  it('swaps with hysteresis and back to the shared near geometry', () => {
    const { near, mesh, lod, at } = setup();
    const refs = farBodyRefs('fisher-deckhand');
    expect(at(10)).toBe(false);
    expect(at(LOD_FAR_OUT - 1)).toBe(false);
    expect(at(LOD_FAR_OUT + 1)).toBe(true);
    expect(mesh.geometry).not.toBe(near);
    expect(at((LOD_FAR_OUT + LOD_NEAR_IN) / 2)).toBe(true);
    expect(at(LOD_NEAR_IN - 1)).toBe(false);
    expect(mesh.geometry).toBe(near);
    expect(at(200)).toBe(true);
    expect(farBodyRefs('fisher-deckhand')).toBe(refs + 1); // one ref per figure, however often it swaps
    lod.dispose();
    expect(farBodyRefs('fisher-deckhand')).toBe(refs);
  });

  it('keeps far figures out of the shadow pass and restores shadows when near', () => {
    const { mesh, at } = setup();
    mesh.castShadow = true;
    at(100);
    expect(mesh.castShadow).toBe(false);
    mesh.castShadow = true; // world shadow scan flags it again
    at(100);
    expect(mesh.castShadow).toBe(false);
    at(5);
    expect(mesh.castShadow).toBe(true);
  });

  it('never swaps the own figure', () => {
    const { near, mesh, lod, at } = setup();
    lod.setOwn(true);
    expect(at(500)).toBe(false);
    expect(mesh.geometry).toBe(near);
    lod.setOwn(false);
    expect(at(500)).toBe(true);
    const pinned = setup(true); // created as own / lobby showcase
    pinned.lod.setOwn(false);
    expect(pinned.at(500)).toBe(false);
  });
});
