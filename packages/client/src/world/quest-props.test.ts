import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FLAG, ISLANDS, emptyLandProgress } from '@ahoy/shared';
import { QuestWorld } from './quest-world';
import { QuestPropsLayer } from './quest-props';

const cay = ISLANDS.find(i => i.id === 'saltborn_cay')!;
function setup() {
  const scene = new THREE.Scene();
  const world = new QuestWorld(() => {});
  const layer = new QuestPropsLayer(scene, () => world);
  return { scene, world, layer };
}
describe('QuestPropsLayer', () => {
  it('builds nothing while far from Saltborn, then builds once when near', () => {
    const { layer } = setup();
    layer.update(0.016, 0, { x: 5000, z: 5000 }, 'medium');
    expect(layer.isBuilt).toBe(false);
    layer.update(0.016, 0, { x: cay.x, z: cay.z }, 'medium');
    expect(layer.isBuilt).toBe(true);
    expect(layer.group.visible).toBe(true);
    layer.update(0.016, 0, { x: 5000, z: 5000 }, 'medium');
    expect(layer.group.visible).toBe(false);
  });
  it('keeps draw calls small: only a few meshes besides the six NPC figures', () => {
    const { layer } = setup();
    layer.update(0.016, 0, { x: cay.x, z: cay.z }, 'low');
    let meshes = 0, inst = 0;
    layer.group.traverse(o => { if ((o as THREE.InstancedMesh).isInstancedMesh) inst++; else if ((o as THREE.Mesh).isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh) meshes++; });
    expect(inst).toBe(2);
    expect(meshes).toBeLessThan(40);
  });
  it('broken landing stage becomes repaired on the world flag, camp vanishes when the cove is cleared', () => {
    const { layer, world } = setup();
    layer.update(0.016, 0, { x: cay.x, z: cay.z }, 'medium');
    expect(layer.stageRepaired).toBe(false);
    expect(layer.campVisible).toBe(true);
    world.onMessage({ t: 'land_world', flags: [FLAG.dockRepaired, FLAG.coveCleared], cleared: [] });
    layer.update(0.016, 0.1, { x: cay.x, z: cay.z }, 'medium');
    expect(layer.stageRepaired).toBe(true);
    expect(layer.campVisible).toBe(false);
  });
  it('dispose removes the group', () => {
    const { scene, layer } = setup();
    layer.update(0.016, 0, { x: cay.x, z: cay.z }, 'medium');
    layer.dispose();
    expect(scene.children).not.toContain(layer.group);
    void emptyLandProgress;
  });
});
