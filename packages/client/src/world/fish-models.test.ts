import { expect, it } from 'vitest';
import * as THREE from 'three';
import { SPECIES, type Creature, type SpeciesId } from '@ahoy/shared';
import { FISH_SPECS, buildFishGeometry, buildJellyGeometry, buildMantaGeometry, buildOctopusGeometry, buildTurtleGeometry, fishProfile, scutePattern, stationAt } from './fish-models';
import { makeSchool, schoolSpeed, schoolStep } from './fish-school';
import { scalePixels, scaleTexture } from './fish-textures';
import { SeaLife } from './sealife';
import { swimMaterial } from './fish-material';

const builders: Record<string, () => THREE.BufferGeometry> = {
  reef: () => buildFishGeometry('reef'), angel: () => buildFishGeometry('angel'), jelly: () => buildJellyGeometry(),
  turtle: () => buildTurtleGeometry(), manta: () => buildMantaGeometry(), octopus: () => buildOctopusGeometry(),
};

for (const [name, make] of Object.entries(builders)) {
  it(`${name} geometry is finite, fully attributed and modest in size`, () => {
    const g = make();
    for (const a of ['position', 'normal', 'color', 'uv', 'aFlex']) expect(g.getAttribute(a)).toBeDefined();
    const n = g.getAttribute('normal'), p = g.getAttribute('position'), f = g.getAttribute('aFlex');
    for (let i = 0; i < p.count; i++) {
      expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
      expect(new THREE.Vector3().fromBufferAttribute(n, i).length()).toBeCloseTo(1, 3);
      expect(f.getX(i)).toBeGreaterThanOrEqual(0);
    }
    expect(g.index!.count / 3).toBeLessThan(6000);
    g.dispose();
  });
}

it('fish profile closes at the snout, peaks mid-body and tapers to a thin stalk', () => {
  for (const spec of Object.values(FISH_SPECS)) {
    const st = fishProfile(spec, 24);
    expect(st[0].h).toBeCloseTo(0, 6);
    const max = Math.max(...st.map(s => s.h));
    expect(max).toBeCloseTo(spec.depth / 2, 2);
    expect(st[st.length - 1].h).toBeLessThan(max * 0.3);
    for (let i = 1; i < st.length; i++) expect(st[i].z).toBeLessThan(st[i - 1].z);
    expect(stationAt(st, 99)).toBe(st[0]);
  }
});

it('species silhouettes differ: angelfish taller than reef fish, manta wide and flat, jelly bell hangs tentacles', () => {
  const box = (g: THREE.BufferGeometry) => g.boundingBox!;
  const reef = buildFishGeometry('reef'), angel = buildFishGeometry('angel'), manta = buildMantaGeometry(), jelly = buildJellyGeometry();
  const rb = box(reef), ab = box(angel), mb = box(manta), jb = box(jelly);
  expect((ab.max.y - ab.min.y) / (ab.max.z - ab.min.z)).toBeGreaterThan((rb.max.y - rb.min.y) / (rb.max.z - rb.min.z));
  expect(mb.max.x - mb.min.x).toBeGreaterThan(3);
  expect(mb.max.y - mb.min.y).toBeLessThan(0.6);
  expect(jb.min.y).toBeLessThan(-0.5);
});

it('scute pattern is deterministic', () => {
  expect(scutePattern(0.3, -0.2)).toEqual(scutePattern(0.3, -0.2));
  expect(scutePattern(0.3, -0.2).seam).toBeGreaterThanOrEqual(0);
});

it('school steering stays inside its leash, is deterministic and bolts from a predator', () => {
  const run = (pred: boolean) => {
    const fish = makeSchool(7, 0.42, 1.6);
    let flashed = false;
    for (let t = 0; t < 30; t += 1 / 30) {
      schoolStep(fish, 1 / 30, { leash: 1.6, yRange: 0.55, cruise: 0.8, maxSpeed: 2.2, heading: 1, t, predator: pred ? { x: 0.3, z: 0.2, radius: 4 } : null, nibble: true });
      for (const f of fish) {
        expect(Math.hypot(f.x, f.z)).toBeLessThanOrEqual(1.6 + 1e-6);
        expect(Math.abs(f.y)).toBeLessThanOrEqual(0.55 + 1e-6);
        expect(Math.hypot(f.vx, f.vy, f.vz)).toBeLessThanOrEqual(2.2 * 1.8 + 1e-6);
        if (f.flash > 0.9) flashed = true;
      }
    }
    return { fish, flashed };
  };
  const a = run(false), b = run(false), c = run(true);
  expect(a.fish).toEqual(b.fish);
  expect(a.flashed).toBe(false);
  expect(c.flashed).toBe(true);
  expect(schoolSpeed(a.fish)).toBeGreaterThan(0.3);
  const f = makeSchool(3, 1, 1); schoolStep(f, 0, { leash: 1, yRange: 1, cruise: 1, maxSpeed: 1, heading: 0, t: 0 });
  expect(f).toEqual(makeSchool(3, 1, 1));
});

it('texture generators are Node safe', () => {
  expect(scaleTexture()).toBeNull();
  const px = scalePixels(32);
  expect(px.length).toBe(32 * 32 * 4);
  expect(px[3]).toBe(255);
});

it('swim materials respond to fog and sealife draws every species then frees them', () => {
  const m = swimMaterial('jellyfish', { value: 0 });
  expect(m.material.fog).toBe(true);
  expect(m.material.transparent).toBe(true);
  m.material.dispose();
  const scene = new THREE.Scene(), life = new SeaLife(scene);
  const ids = Object.keys(SPECIES) as SpeciesId[];
  const list: Creature[] = ids.map((s, i) => ({ id: `c${i}`, species: s, x: i * 5, z: 3, depth: 4 + i, heading: i }));
  for (let t = 0; t < 3; t += 1 / 30) {
    list.forEach((c, i) => { c.x += 0.05; c.heading += 0.02 * (i + 1); });
    life.update(list, t, { x: 0, z: 0 });
  }
  expect(life.count).toBe(ids.length);
  for (const o of life.group.children) expect(Number.isFinite(o.position.x + o.position.y + o.position.z)).toBe(true);
  life.update([], 4, { x: 0, z: 0 });
  expect(life.count).toBe(0);
  life.update(list, 5, { x: 0, z: 0 });
  life.dispose();
  expect(scene.children).toHaveLength(0);
});
