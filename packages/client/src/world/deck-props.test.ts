// deck-props.ts (lane C3): props exist per tier, sit on the deck at deckPropsFor, patch markers follow holes on board.
// Runs in node (no WebGL): only geometry and Object3D bookkeeping.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SHIP_CLASS_ORDER, deckLayoutFor, deckPropsFor, patchPoint, type Hole, type ShipPublic } from '@ahoy/shared';
import { DeckProps, propGeometry } from './deck-props';

function ship(over: Partial<ShipPublic> = {}): ShipPublic {
  return {
    id: 's1', name: 'Test', faction: 'tide_reavers', shipClass: 'storm_brig', x: 0, z: 0, heading: 0, speed: 0,
    hullHealth: 100, maxHullHealth: 100, waterLevel: 0, sail: 3, sinking: false, crewCount: 1, isNpc: false,
    sabotage: [], crew: [], holes: [], sailDamage: 0, ...over,
  };
}
const hole = (id: number, side: Hole['side'], along: number): Hole => ({ id, side, along, height: 0.3, severity: 0.4 } as Hole);

describe('DeckProps', () => {
  it('builds merged prop geometry for every class (crate always, hatch + store from the cutter up)', () => {
    for (const cls of SHIP_CLASS_ORDER) {
      const g = propGeometry(cls);
      expect(g.wood, cls).not.toBeNull();
      expect(g.iron, cls).not.toBeNull();
      const props = deckPropsFor(cls);
      expect(!!props.cargoHatch, cls).toBe(SHIP_CLASS_ORDER.indexOf(cls) >= 1);
      // The crate's footprint sits inside the merged bounds, feet on the deck surface.
      g.wood!.computeBoundingBox();
      const bb = g.wood!.boundingBox!;
      expect(bb.containsPoint(new THREE.Vector3(props.ammoCrate.x, props.ammoCrate.y + 0.1, props.ammoCrate.z)), cls).toBe(true);
      const layout = deckLayoutFor(cls);
      expect(props.ammoCrate.y).toBeCloseTo(layout.surfaceAt(props.ammoCrate.x, props.ammoCrate.z), 6);
    }
    expect(propGeometry('storm_brig')).toBe(propGeometry('storm_brig')); // cached, shared
  });

  it('patch markers only on board, one per hole, at patchPoint', () => {
    const parent = new THREE.Group();
    const p = new DeckProps('storm_brig', parent);
    expect(parent.children).toContain(p.group);
    const s = ship({ holes: [hole(1, 'port', 0.2), hole(2, 'starboard', -0.3)] });
    const markers = () => p.group.getObjectByName('patch-markers')!;
    p.update(s, false);
    expect(markers().visible).toBe(false);
    p.update(s, true);
    expect(markers().visible).toBe(true);
    expect(markers().children.length).toBe(4); // ring + arrow per hole
    const pp = patchPoint(deckLayoutFor('storm_brig'), s.holes[0]);
    const ring = markers().children[0];
    expect(ring.position.x).toBeCloseTo(pp.x, 6);
    expect(ring.position.z).toBeCloseTo(pp.z, 6);
    expect(pp.x).toBeGreaterThan(0); // port = +X
    p.update(ship({ holes: [s.holes[1]] }), true);
    expect(markers().children.length).toBe(2);
    p.update(ship({ holes: [s.holes[1]], sinking: true }), true);
    expect(markers().visible).toBe(false);
    p.dispose();
    expect(parent.children).not.toContain(p.group);
    p.update(s, true); // no-op after dispose
  });

  it('fades with the ship and restores the shared materials', () => {
    const p = new DeckProps('light_skiff', new THREE.Group());
    const mesh = p.group.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh;
    const shared = mesh.material;
    p.setFade(0.5);
    expect(mesh.material).not.toBe(shared);
    p.setFade(1);
    expect(mesh.material).toBe(shared);
    p.dispose();
  });
});
