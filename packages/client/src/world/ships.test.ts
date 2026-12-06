import { expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { SHIP_CLASSES, type ShipClassId } from '@ahoy/shared';
vi.mock('./textures', async () => {
  const T = await import('three');
  return { surfaceUVs: (g: unknown) => g, surfaceMaps: () => ({}), woodMaterial: (color: string) => new T.MeshStandardMaterial({color}), glowTexture: () => new T.Texture(), additiveSprite: () => new T.Sprite() };
});
import { ShipVisual } from './ships';
for (const id of Object.keys(SHIP_CLASSES) as ShipClassId[]) it(id + ' has finite hull geometry and aligned deck stations', () => {
  const ship = ShipVisual.forClass(id, {kind:'faction', faction:'tide_reavers'});
  let count = 0;
  ship.body.traverse(o => {if(o instanceof THREE.Mesh) { count++; const p=o.geometry.getAttribute('position'); expect(Array.from(p.array).every(Number.isFinite)).toBe(true); }});
  expect(count).toBeGreaterThan(6);
  // A camera behind the boat must see the outside of the transom (front-face culling).
  ship.root.updateMatrixWorld(true);
  const hull = ship.body.children[0];
  const ray = new THREE.Raycaster(new THREE.Vector3(0, ship.freeboard * 0.5, -ship.length), new THREE.Vector3(0, 0, 1));
  const hits = ray.intersectObject(hull);
  expect(hits.length).toBeGreaterThan(0);
  expect(hits[0].point.z).toBeCloseTo(-ship.length / 2, 4);
  for (const station of ['helm','cannons','repair','bail','idle'] as const) for(const p of ship.layout[station]) {
    expect(p.y).toBeCloseTo(ship.layout.surfaceAt(p.x,p.z),5);
    expect(Math.abs(p.x)).toBeLessThanOrEqual(ship.layout.maxX(p.z)+0.01);
  }
  ship.dispose();
});

import { SHIP_DESIGN_IDS } from '@ahoy/shared';
for (const design of SHIP_DESIGN_IDS) for (const shipClass of ['light_skiff', 'iron_frigate'] as const) it(design + ' renders on ' + shipClass + ' with matching stations', () => {
  const ship = ShipVisual.forClass(shipClass, { kind: 'faction', faction: 'tide_reavers' }, design);
  ship.body.traverse(o => { if (o instanceof THREE.Mesh) expect(Array.from(o.geometry.getAttribute('position').array).every(Number.isFinite)).toBe(true); });
  for (const station of ['helm','cannons','repair','bail','idle'] as const) for (const p of ship.layout[station]) expect(p.y).toBeCloseTo(ship.layout.surfaceAt(p.x,p.z),5);
  expect(ship.length).toBe(SHIP_CLASSES[shipClass].length);
  expect(ship.beam).toBe(SHIP_CLASSES[shipClass].beam);
  ship.dispose();
});
