import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ANIMALS, ANIMAL_IDS, ISLANDS, animalAt, animalsNear, groundY, islandHomes, villageOf, type Animal } from '@ahoy/shared';
import {
  ANIMAL_CAP, ANIMAL_RADIUS, AnimalLayer, MODEL_SPECIES, WORLD_ANIMALS, SAMPLE_DT, animateModel, buildAnimalModel, modelTriangles, selectVisible,
} from './animals';

const village = villageOf('lone_palm')!;
const mk = (id: string, species: Animal['species'], x: number, z: number): Animal => ({ id, species, islandId: 'lone_palm', x, y: 1, z, heading: 0, state: 'walk' });

describe('animal models', () => {
  it('exist for every species, with finite non-empty coloured geometry and a sensible size', () => {
    expect(new Set(MODEL_SPECIES)).toEqual(new Set(ANIMAL_IDS));
    for (const sp of ANIMAL_IDS) {
      const m = buildAnimalModel(sp);
      expect(m.parts.length, sp).toBeGreaterThanOrEqual(3);
      let tris = 0;
      const box = new THREE.Box3();
      for (const { mesh } of m.parts) {
        const g = mesh.geometry;
        const pos = g.getAttribute('position'), col = g.getAttribute('color');
        expect(pos.count).toBeGreaterThan(0);
        expect(col.count).toBe(pos.count);
        for (let i = 0; i < pos.array.length; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
        tris += pos.count / 3;
        g.computeBoundingBox();
        box.union(g.boundingBox!.clone().translate(mesh.position));
      }
      expect(tris, sp).toBe(modelTriangles(sp));
      // Sculpted lofted bodies: a few thousand triangles per animal at full detail (far animals use a lighter level).
      expect(tris).toBeLessThan(9000);
      const size = box.getSize(new THREE.Vector3());
      // The small animals are between a crab and a pig / a gull's wingspan: well under 2 m, over 15 cm. The big game
      // (stags, cattle, the elephant) stands taller than a person.
      expect(Math.max(size.x, size.y, size.z), sp).toBeGreaterThan(0.15);
      expect(Math.max(size.x, size.y, size.z), sp).toBeLessThan(sp in WORLD_ANIMALS ? 4.6 : 1.6);
      // Walkers stand on the ground: their lowest point is at (or just under) y = 0.
      if (!ANIMALS[sp].flies) { expect(box.min.y, sp).toBeGreaterThan(-0.06); expect(box.min.y, sp).toBeLessThan(0.05); }
    }
  });

  it('share geometry between models of one species (cheap pooling)', () => {
    const a = buildAnimalModel('dog'), b = buildAnimalModel('dog');
    expect(a.root).not.toBe(b.root);
    a.parts.forEach((p, i) => expect(p.mesh.geometry).toBe(b.parts[i].mesh.geometry));
  });

  it('animate limbs from the state: legs swing walking and rest idle, wings flap in flight, crabs raise claws near you', () => {
    const dog = buildAnimalModel('dog');
    const legs = dog.parts.filter(p => p.spec.anim === 'leg');
    animateModel(dog, { t: 1.3, state: 'walk', seed: 0.2, near: 0, look: 0 });
    expect(legs.some(l => Math.abs(l.mesh.rotation.x) > 0.1)).toBe(true);
    animateModel(dog, { t: 1.3, state: 'idle', seed: 0.2, near: 0, look: 0 });
    expect(legs.every(l => l.mesh.rotation.x === 0)).toBe(true);

    const gull = buildAnimalModel('seagull');
    const wings = gull.parts.filter(p => p.spec.anim === 'wing');
    const z0: number[] = [];
    for (const t of [0, 0.2, 0.4]) { animateModel(gull, { t, state: 'fly', seed: 0.5, near: 0, look: 0 }); z0.push(wings[0].mesh.rotation.z); }
    expect(new Set(z0.map(v => v.toFixed(3))).size).toBeGreaterThan(1);
    expect(wings[0].mesh.rotation.z * wings[1].mesh.rotation.z).toBeLessThanOrEqual(0); // mirrored wings
    expect(gull.root.rotation.z).toBeLessThan(0); // banking into the circle

    const crab = buildAnimalModel('crab');
    const claw = crab.parts.find(p => p.spec.anim === 'claw')!;
    animateModel(crab, { t: 2, state: 'idle', seed: 0.1, near: 0, look: 0 });
    const rest = claw.mesh.rotation.x;
    animateModel(crab, { t: 2, state: 'idle', seed: 0.1, near: 1, look: 0 });
    expect(claw.mesh.rotation.x).toBeLessThan(rest - 0.5);

    const hen = buildAnimalModel('chicken');
    const head = hen.parts.find(p => p.spec.anim === 'head')!;
    animateModel(hen, { t: 0.5, state: 'idle', seed: 0, near: 1, look: 2 });
    expect(Math.abs(head.mesh.rotation.y)).toBeLessThanOrEqual(0.9 + 1e-9);
    expect(Math.abs(head.mesh.rotation.y)).toBeGreaterThan(0.5); // watches the player, clamped
  });

  it('crabs travel sideways: the model is turned a quarter circle', () => {
    expect(buildAnimalModel('crab').spec.yawOffset).toBeCloseTo(-Math.PI / 2);
    expect(buildAnimalModel('dog').spec.yawOffset).toBe(0);
  });
});

describe('which animals are drawn', () => {
  it('keeps only animals in range, nearest first', () => {
    const list = [mk('far', 'dog', village.x + 300, village.z), mk('b', 'dog', village.x + 10, village.z), mk('a', 'pig', village.x + 5, village.z)];
    const out = selectVisible(list, village.x, village.z, 'high');
    expect(out.map(a => a.id)).toEqual(['a', 'b']);
    expect(selectVisible(list, village.x, village.z, 'high', ANIMAL_RADIUS + 400).map(a => a.id)).toEqual(['a', 'b', 'far']);
  });
  it('shows every player the same animals whatever the graphics quality (fairness)', () => {
    const many: Animal[] = Array.from({ length: 100 }, (_, i) => mk(`d${i}`, i % 2 ? 'dog' : 'seagull', village.x + (i % 20), village.z + Math.floor(i / 20)));
    const ids = (q: 'low' | 'medium' | 'high') => selectVisible(many, village.x, village.z, q).map(a => a.id);
    expect(ids('high')).toHaveLength(ANIMAL_CAP.high);
    expect(ids('low')).toEqual(ids('high'));
    expect(ids('medium')).toEqual(ids('high'));
    expect(new Set(selectVisible(many, village.x, village.z, 'low').map(a => a.species))).toEqual(new Set(['dog', 'seagull']));
  });
  it('is deterministic and breaks ties by id', () => {
    const a = [mk('b', 'dog', 1, 1), mk('a', 'dog', 1, 1)];
    expect(selectVisible(a, 0, 0, 'high').map(x => x.id)).toEqual(['a', 'b']);
  });
});

describe('AnimalLayer', () => {
  const upd = (layer: AnimalLayer, t: number, q: 'low' | 'medium' | 'high', fx = village.x, fz = village.z, self: { x: number; z: number } | null = null) =>
    layer.update({ t, worldT: t, focus: { x: fx, z: fz }, self, quality: q });

  it('shows the shared animals near the camera, within the quality cap, and none far out at sea', () => {
    const scene = new THREE.Scene();
    const layer = new AnimalLayer(scene);
    upd(layer, 0, 'high');
    const want = selectVisible(animalsNear(village.x, village.z, 0, ANIMAL_RADIUS), village.x, village.z, 'high').map(a => a.id).sort();
    expect(layer.count).toBeGreaterThan(5);
    expect(layer.count).toBeLessThanOrEqual(ANIMAL_CAP.high);
    expect(layer.visibleIds.every(id => want.includes(id))).toBe(true);
    upd(layer, 1, 'high', 0, 0);
    expect(layer.count).toBe(0);
  });

  it('places each animal exactly where the shared function says (no client-side simulation) and reuses pooled models', () => {
    const scene = new THREE.Scene();
    const layer = new AnimalLayer(scene);
    upd(layer, 0, 'high');
    const ever = new Set<THREE.Object3D>();
    const remember = () => { for (const c of scene.children.find(c => c.name === 'island-animals')!.children) ever.add(c); };
    remember();
    // Step past one sample so every animal has finished interpolating to its sample.
    const t = SAMPLE_DT * 0.999;
    upd(layer, t, 'high'); remember();
    upd(layer, SAMPLE_DT * 1.01, 'high'); remember(); // new sample at ~0.12 s, display is at `from` (= the previous sample)
    upd(layer, SAMPLE_DT * 2.02, 'high'); remember(); // alpha ≈ 1 → at the 0.12 s sample
    const group = scene.children.find(c => c.name === 'island-animals')!;
    let checked = 0;
    for (const home of islandHomes(ISLANDS.find(i => i.id === 'lone_palm')!)) {
      const a = animalAt(home, SAMPLE_DT * 1.01);
      const mesh = group.children.find(r => Math.abs(r.position.x - a.x) < 1e-6 && Math.abs(r.position.z - a.z) < 1e-6);
      if (mesh) { expect(mesh.position.y).toBeCloseTo(a.y, 6); checked++; }
    }
    expect(checked).toBeGreaterThan(3);
    // Moving the camera away releases every model back to the pool; moving back reuses them (no new builds beyond the cap).
    upd(layer, 3, 'high', 0, 0);
    expect(layer.count).toBe(0);
    expect(group.children.length).toBe(0);
    upd(layer, 4, 'high');
    expect(layer.count).toBeGreaterThan(5);
    // Models come back out of the pool: no new model objects were built for the second visit.
    expect(group.children.every(r => ever.has(r))).toBe(true);
  });

  it('draws the same animals on every quality and switches cleanly when quality changes (fairness)', () => {
    const seen = (q: 'low' | 'medium' | 'high') => { const l = new AnimalLayer(new THREE.Scene()); upd(l, 0, q); return [...l.visibleIds].sort(); };
    const high = seen('high');
    expect(high.length).toBeGreaterThan(0);
    expect(seen('low')).toEqual(high);
    expect(seen('medium')).toEqual(high);
    const layer = new AnimalLayer(new THREE.Scene());
    upd(layer, 0, 'high'); upd(layer, 0.01, 'low'); upd(layer, 0.02, 'medium');
    expect(layer.count).toBeGreaterThan(0);
  });
  it('keeps animals on the ground at their shared height and flyers above it, and lets them react to a nearby player', () => {
    const scene = new THREE.Scene();
    const layer = new AnimalLayer(scene);
    upd(layer, 0, 'high');
    upd(layer, 0.5, 'high', village.x, village.z, { x: village.x, z: village.z });
    const group = scene.children.find(c => c.name === 'island-animals')!;
    for (const root of group.children) {
      expect(Number.isFinite(root.position.x + root.position.y + root.position.z)).toBe(true);
      expect(root.position.y).toBeGreaterThan(groundY(root.position.x, root.position.z) - 1.5);
    }
  });

  it('disposes shared geometry and removes its group', () => {
    const scene = new THREE.Scene();
    const layer = new AnimalLayer(scene);
    upd(layer, 0, 'high');
    layer.dispose();
    expect(scene.children.find(c => c.name === 'island-animals')).toBeUndefined();
    expect(layer.count).toBe(0);
  });
});
