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

  it.skipIf(!cave)('roams to the server position (glides, never teleports), leans in, flashes white on a hit, flies black feathers to the marks at the strike', () => {
    const msgs: ((m: unknown) => void)[] = [];
    const v = new EmpressView(cave!, 'high', (cb) => { msgs.push(cb); return () => { msgs.length = 0; }; });
    const cam = new THREE.PerspectiveCamera(), ax = v.anchor.x, az = v.anchor.z;
    const send = (event: unknown, o: Record<string, unknown> = {}) => msgs[0]({ t: 'isl_boss', boss: 'boss_blackwing_empress', event, hp: 360, maxHp: 360, phase: 1, x: ax, z: az, ...o });
    send({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0, cue: '' }); v.update(0, 0.016, null, cam);
    let last = v.group.position.x, maxStep = 0;
    for (let i = 0; i < 300; i++) {
      const t = i * 0.016; if (i % 12 === 0) send({ t: 'pos', yaw: Math.PI / 2, speed: 3.5 }, { x: ax + 3.5 * t, z: az });
      v.update(t, 0.016, null, cam); maxStep = Math.max(maxStep, Math.abs(v.group.position.x - last)); last = v.group.position.x;
    }
    expect(last - ax).toBeGreaterThan(12); expect(maxStep).toBeLessThan(0.2);
    const priv = v as unknown as { moveW: number; hitFlash: { active: boolean }; feathers: { on: boolean; mesh: THREE.Mesh }[]; spikes: { on: boolean }[]; sigils: { on: boolean }[]; orbs: { stage: string }[] };
    expect(priv.moveW).toBeGreaterThan(0.5);
    send(null, { hp: 340, x: ax + 3.5 * 4.8 }); expect(priv.hitFlash.active).toBe(true);
    const marks = [1, 2, 3, 4, 5].map(i => ({ x: ax + 18 + 3 * i, z: az + 4 }));
    send({ t: 'telegraph', attack: 'feather_volley', seconds: 1.4, radius: 1.6, rMark: 1.6, marks, cue: '' }, { x: ax + 3.5 * 4.8 });
    for (let i = 0; i < 20; i++) v.update(5 + i * 0.016, 0.016, null, cam);
    expect(priv.sigils.filter(s => s.on)).toHaveLength(5); expect(priv.orbs.every(o => o.stage === 'off')).toBe(true);   // sigils, but no light orbs
    send({ t: 'strike', attack: 'feather_volley', radius: 1.6, damage: 9, rMark: 1.6, marks }, { x: ax + 3.5 * 4.8 });
    for (let i = 0; i < 8; i++) v.update(6 + i * 0.016, 0.016, null, cam);
    expect(priv.feathers.filter(f => f.on).length).toBe(5);
    for (let i = 0; i < 40; i++) v.update(7 + i * 0.016, 0.016, null, cam);
    expect(priv.spikes.some(s => s.on)).toBe(true); expect(priv.feathers.some(f => f.on)).toBe(false);
    v.dispose();
  });
});
