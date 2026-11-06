import { expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 60_000 });
import * as THREE from 'three';
import { Fish, fishGeometry } from './fish';
import { dolphinGeometry } from './marine-geometry';
const W0 = 80_000;
const run = (fish: Fish, secs: number, focus = { x: 0, z: 0 }, snap?: Parameters<Fish['update']>[3]) => {
  let wt = W0; fish.clock = () => wt;
  for (let t = 0; t < secs; t += 1 / 30) { wt = W0 + t; fish.update(t, focus, [], snap); }
};
const meshes = (scene: THREE.Scene) => scene.children.filter(c => c instanceof THREE.InstancedMesh) as THREE.InstancedMesh[];

it('renders all marine life in at most 6 draw calls with finite instance data', () => {
  const scene = new THREE.Scene(), fish = new Fish(scene);
  fish.sim.density = 3;
  const ships = [{ id: 'a', x: 20, z: 0, heading: 1, speed: 8, shipClass: 'light_skiff' }];
  run(fish, 12, { x: 0, z: 0 }, { ships, swimmers: [{ x: -10, z: 5 }], projectiles: [{ x: 4, y: 1, z: 4 }] });
  expect(meshes(scene).length).toBeLessThanOrEqual(6);
  expect(fish.stats().drawCalls).toBe(meshes(scene).length);
  expect(fish.mesh.count).toBeGreaterThan(0); expect(fish.sharks.count + fish.dolphins.count).toBeGreaterThan(0);
  for (const m of meshes(scene)) {
    expect(m.userData.skipAutoShadow).toBe(true);
    expect(Array.from(m.instanceMatrix.array.subarray(0, m.count * 16)).every(Number.isFinite)).toBe(true);
    const swim = m.geometry.getAttribute('iSwim') ?? m.geometry.getAttribute('iSplash');
    expect(Array.from((swim.array as Float32Array).subarray(0, m.count * swim.itemSize)).every(Number.isFinite)).toBe(true);
  }
  expect(fish.splashes.count).toBeGreaterThan(0);
  fish.dispose(); expect(scene.children).toHaveLength(0);
});

it('degrades population with the graphics budget', () => {
  const total = (budget: number) => {
    const scene = new THREE.Scene(), fish = new Fish(scene);
    fish.setCount(budget);
    let sum = 0;
    for (const x of [0, 1000, -1000, 2000]) { const f = new Fish(new THREE.Scene()); f.setCount(budget); run(f, 1, { x, z: x / 2 }); sum += f.sim.count('fish') + f.sim.count('shark') + f.sim.count('dolphin'); f.dispose(); }
    fish.dispose();
    return sum;
  };
  const low = total(24), high = total(80);
  expect(high).toBeGreaterThan(low);
});

it('dolphins are grey, longer than wide, with a beak, dorsal fin and horizontal flukes', () => {
  const g = dolphinGeometry();
  g.computeBoundingBox();
  const b = g.boundingBox!;
  expect(b.max.z - b.min.z).toBeGreaterThan(2.4);
  expect(b.max.y).toBeGreaterThan(0.55); // dorsal fin
  expect(b.max.x - b.min.x).toBeGreaterThan(0.8); // flukes / flippers span
  const pos = g.getAttribute('position'), col = g.getAttribute('color'), normals = g.getAttribute('normal');
  let tailSpan = 0, noseHalfWidth = 0, warm = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    if (z < -1.2) tailSpan = Math.max(tailSpan, Math.abs(x));
    if (z > 1.1) noseHalfWidth = Math.max(noseHalfWidth, Math.abs(x));
    if (col.getX(i) > col.getZ(i) + 0.1) warm++;
    expect(new THREE.Vector3().fromBufferAttribute(normals, i).length()).toBeCloseTo(1, 3);
  }
  expect(tailSpan).toBeGreaterThan(0.35); // flukes spread sideways, not vertically
  expect(noseHalfWidth).toBeLessThan(0.07); // narrow rostrum
  expect(warm).toBe(0);
  expect(pos.count / 3).toBeLessThan(4000);
  g.dispose();
});

for(const kind of ['orange','shark'] as const) it(kind + ' has solid volumetric anatomy and complete normals', () => {
  const geometry = fishGeometry(kind);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  expect(bounds.max.x-bounds.min.x).toBeGreaterThan(0.8);
  expect(bounds.max.y-bounds.min.y).toBeGreaterThan(1);
  expect(bounds.max.z-bounds.min.z).toBeGreaterThan(2);
  const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal'), skin = geometry.getAttribute('aSkin');
  const bodyNormals = new Set<string>();
  for(let i=0;i<positions.count;i++) {
    const normal = new THREE.Vector3().fromBufferAttribute(normals,i);
    expect(Number.isFinite(normal.lengthSq())).toBe(true);
    expect(normal.length()).toBeCloseTo(1,3);
    if(skin.getX(i)>0.5) bodyNormals.add(normal.toArray().map(n=>n.toFixed(2)).join(','));
  }
  expect(bodyNormals.size).toBeGreaterThan(100);
  expect(positions.count/3).toBeLessThan(4000);
  geometry.dispose();
});

it('uses clearly distinct orange-fish and shark shapes and materials', () => {
  const scene = new THREE.Scene(), fish = new Fish(scene);
  const orange = fish.mesh.material as THREE.MeshStandardMaterial, shark = fish.sharks.material as THREE.MeshStandardMaterial;
  expect(orange.flatShading).toBe(true); expect(shark.flatShading).toBe(false);
  fish.mesh.geometry.computeBoundingBox(); fish.sharks.geometry.computeBoundingBox();
  const ob=fish.mesh.geometry.boundingBox!, sb=fish.sharks.geometry.boundingBox!;
  expect(sb.max.x-sb.min.x).toBeGreaterThan((ob.max.x-ob.min.x)*1.5);
  const colors=fish.mesh.geometry.getAttribute('color');
  let red=0,blue=0;
  for(let i=0;i<colors.count;i++){red+=colors.getX(i);blue+=colors.getZ(i);}
  expect(red).toBeGreaterThan(blue*2);
  fish.dispose();
});
