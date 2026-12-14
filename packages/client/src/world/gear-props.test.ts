import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GATES, VOYAGE_GATE, VOYAGE_GATE_FLAG, VOYAGE_ITEM, emptyLandProgress, gatePos, stormWall, VOYAGE } from '@ahoy/shared';
import { QuestWorld } from './quest-world';
import { GearPropsLayer } from './gear-props';

const mk = () => {
  const world = new QuestWorld(() => {});
  const layer = new GearPropsLayer(new THREE.Scene(), () => world);
  return { world, layer };
};

describe('GearPropsLayer', () => {
  it.skipIf(!VOYAGE.stormWall.enabled)('draws the storm wall near Lone Palm only for ships without the sail', () => {
    const { world, layer } = mk();
    const w = stormWall();
    layer.update(0.016, { x: w.x + w.radius + 100, z: w.z }, 'medium');
    expect(layer.wallVisible).toBe(true);
    world.progress = { ...emptyLandProgress(), items: { [VOYAGE_ITEM.gearStorm]: 1 } };
    layer.update(0.016, { x: w.x + w.radius + 100, z: w.z }, 'medium');
    expect(layer.wallVisible).toBe(false);
  });
  it('draws no storm wall while it is switched off', () => {
    const { layer } = mk();
    const w = stormWall();
    layer.update(0.016, { x: w.x + w.radius + 100, z: w.z }, 'medium');
    expect(layer.wallVisible).toBe(false);
  });
  it('builds nothing while far away (open sea pays nothing)', () => {
    const { layer } = mk();
    layer.update(0.016, { x: -900, z: -900 }, 'high');
    expect(layer.group.children.length).toBe(0);
  });
  it('shows the Rumour Rock barrier until the cannon has broken it', () => {
    const { world, layer } = mk();
    const p = gatePos(GATES.find(g => g.id === VOYAGE_GATE.rumourBarrier)!)!;
    layer.update(0.016, p, 'low');
    expect(layer.barrierVisible).toBe(true);
    world.onMessage({ t: 'land_world', flags: [VOYAGE_GATE_FLAG.rumourBarrier], cleared: [] });
    layer.update(0.016, p, 'low');
    expect(layer.barrierVisible).toBe(false);
  });
});
