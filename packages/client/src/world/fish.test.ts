import { expect, it } from 'vitest';
import * as THREE from 'three';
import { Fish, fishLeap } from './fish';
it('fish rise fully out of the sea and return fully underwater with entry and exit splashes', () => {
  for(let i=0;i<10;i++) {
    const offset = 8.5 - (i*1.71)%8.5;
    expect(fishLeap(offset, i).height).toBeLessThan(-1.5);
    const rising = fishLeap(offset+0.8, i), falling = fishLeap(offset+1.8, i);
    expect(rising.height).toBeGreaterThan(3); expect(rising.pitch).toBeLessThan(0);
    expect(falling.height).toBeGreaterThan(3); expect(falling.pitch).toBeGreaterThan(0);
    expect(fishLeap(offset+3, i).height).toBeLessThan(-1.5);
    let splashes=0;
    for(let t=0;t<3;t+=0.05) if(fishLeap(offset+t,i).splashAge>=0) splashes++;
    expect(splashes).toBeGreaterThan(0);
  }
});
it('keeps the nearby fish and splash instance transforms finite at all graphics budgets', () => {
  const scene = new THREE.Scene(), fish = new Fish(scene);
  for(const budget of [24,48,80]) {
    fish.setCount(budget);
    for(let t=0;t<10;t+=0.25) {
      fish.update(t,{x:0,z:0},[]);
      expect(fish.mesh.count).toBe(budget);
      expect(Array.from(fish.mesh.instanceMatrix.array).every(Number.isFinite)).toBe(true);
      expect(Array.from(fish.splashes.instanceMatrix.array).every(Number.isFinite)).toBe(true);
    }
  }
  fish.dispose(); expect(scene.children).toHaveLength(0);
});
