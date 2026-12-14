import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { altarCave } from '@ahoy/shared';
import { WRAITH_HOVER, WraithFigure } from './wraith-figure';
import { EmpressView } from './empress-view';

describe('WraithFigure', () => {
  it('floats, swings its arms during an attack clip, and dissolves on death', () => {
    const f = new WraithFigure('medium', 7);
    const P = f.root.children[0] as THREE.InstancedMesh;
    const pose = () => [...(P.geometry.getAttribute('aPose') as THREE.BufferAttribute).array.slice(0, 4)];
    f.update(0.05, 0.05);
    const idle = pose();
    f.play('slash', 1);
    let widest = 0, crossed = false;
    for (let i = 0; i < 40; i++) { f.update(0.025, 0.1 + i * 0.025); const p = pose(); widest = Math.max(widest, p[1]); if (p[1] < 0) crossed = true; }
    expect(widest).toBeGreaterThan(1); expect(crossed).toBe(true);
    for (let i = 0; i < 20; i++) f.update(0.05, 1.2 + i * 0.05);
    expect(f.playing()).toBeNull();
    expect(pose()[1]).toBeCloseTo(idle[1], 1);
    f.play('fall', 1.1, true);
    expect(f.playing()).toBe('fall');
    for (let i = 0; i < 40; i++) f.update(0.05, 3 + i * 0.05);
    const alpha = (P.geometry.getAttribute('aInstA') as THREE.BufferAttribute).array[2];
    expect(alpha).toBe(0);
    expect(WRAITH_HOVER).toBeGreaterThan(1);
    f.stopPlay(); f.update(0.05, 6); expect((P.geometry.getAttribute('aInstA') as THREE.BufferAttribute).array[2]).toBe(1);
    f.dispose();
  });
});

describe('EmpressView', () => {
  const cave = altarCave();
  it.skipIf(!cave)('mounts at the arena centre under the roof, reacts to events without a model loaded, and disposes', () => {
    const msgs: ((m: unknown) => void)[] = [];
    const v = new EmpressView(cave!, 'medium', (cb) => { msgs.push(cb); return () => { msgs.length = 0; }; });
    expect(v.hover).toBeGreaterThan(0);
    const cam = new THREE.PerspectiveCamera();
    v.update(0, 0.016, { x: 0, z: 0 }, cam);
    msgs[0]({ t: 'isl_boss', boss: 'boss_blackwing_empress', event: { t: 'telegraph', attack: 'light_orbs', seconds: 1.1, radius: 2.2, rMark: 2.2, marks: [{ x: 1, z: 1 }, { x: 4, z: 2 }] }, hp: 1, maxHp: 1, phase: 1, x: 0, z: 0 });
    for (let i = 0; i < 90; i++) v.update(i * 0.016, 0.016, { x: 0, z: 0 }, cam);
    msgs[0]({ t: 'isl_boss', boss: 'boss_blackwing_empress', event: { t: 'strike', attack: 'light_orbs', radius: 2.2, rMark: 2.2, marks: [{ x: 1, z: 1 }, { x: 4, z: 2 }] }, hp: 1, maxHp: 1, phase: 1, x: 0, z: 0 });
    for (let i = 0; i < 60; i++) v.update(2 + i * 0.016, 0.016, null, cam);
    msgs[0]({ t: 'isl_boss', boss: 'boss_blackwing_empress', event: { t: 'defeated', text: '' }, hp: 0, maxHp: 1, phase: 3, x: 0, z: 0 });
    for (let i = 0; i < 400; i++) v.update(3 + i * 0.016, 0.016, null, cam);
    expect(v.group.visible).toBe(false);
    v.dispose();
  });
});
