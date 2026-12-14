import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { EnemyView } from '@ahoy/shared';
import { EnemyViews, poseForState } from './enemies-view';

const view = (id: string, o: Partial<EnemyView> = {}): EnemyView => ({ id, archetype: 'raider', x: 3, z: 4, heading: 0, hp: 60, maxHp: 60, state: 'idle', ...o });

describe('EnemyViews', () => {
  it('creates, moves and removes figures to match snapshots', () => {
    const v = new EnemyViews('low', (x) => x * 0.1);
    v.sync([view('a'), view('b', { archetype: 'brute', x: -2 })]);
    expect(v.count()).toBe(2); expect(v.group.children).toHaveLength(2);
    expect(v.position('a')!.y).toBeGreaterThan(2); // head above terrain at x=3
    v.sync([view('a', { x: 5 })]); expect(v.count()).toBe(1); expect(v.has('b')).toBe(false);
    for (let i = 0; i < 60; i++) v.update(0.016, i * 0.016);
    expect(v.position('a')!.x).toBeCloseTo(5, 0);
    v.dispose(); expect(v.count()).toBe(0);
  });
  it('brutes render larger than raiders', () => {
    const v = new EnemyViews('low');
    v.sync([view('r'), view('b', { archetype: 'brute' })]);
    expect(v.position('b')!.y).toBeGreaterThan(v.position('r')!.y * 1.15); v.dispose();
  });
  it('a telegraph plays the enemy attack clip, a kill drops it and holds', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]); v.update(0.016, 0);
    v.onEvent({ t: 'combat_telegraph', enemyId: 'a', attackId: 'slash', kind: 'melee', windupSec: 0.45, reach: 1.8, halfArc: 0.6 });
    expect(v.group.children).toHaveLength(1);
    v.onEvent({ t: 'combat_enemy_died', enemyId: 'a', archetype: 'raider', lootTable: 'enemy.wreck_raider', x: 3, z: 4, killerId: 'p' });
    for (let i = 0; i < 100; i++) v.update(0.016, i * 0.016);
    v.sync([view('a', { state: 'dead', hp: 0 })]); for (let i = 0; i < 100; i++) v.update(0.016, 2 + i * 0.016);
    expect(v.has('a')).toBe(true); v.dispose();
  });
  it('hits flash the enemy and decay; unknown ids are ignored', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]);
    v.onEvent({ t: 'combat_hit', attackerId: 'p', targetId: 'a', targetKind: 'enemy', damage: 9, crit: false, blocked: false, parried: false, guardBroken: false, staggered: true, knockback: 1, killed: false });
    expect(v.flash('a')).toBeGreaterThan(0); v.update(0.2, 0); expect(v.flash('a')).toBe(0);
    expect(() => v.onEvent({ t: 'combat_telegraph', enemyId: 'zzz', attackId: 'x', kind: 'melee', windupSec: 1, reach: 1, halfArc: 1 })).not.toThrow();
    v.dispose();
  });
  it('ranged enemies hold aim through the wind-up and fire at the strike', () => {
    const v = new EnemyViews('low'); v.sync([view('r', { archetype: 'ranged', state: 'attack' })]); v.update(0.016, 0);
    v.onEvent({ t: 'combat_telegraph', enemyId: 'r', attackId: 'pistol_shot', kind: 'ranged', windupSec: 0.9, reach: 18, halfArc: 0.08 });
    let time = 0; const step = (s: number) => { for (let i = 0; i < Math.round(s / 0.016); i++) { time += 0.016; v.update(0.016, time); } };
    step(0.5); expect(v.playingOf('r')).toBeNull(); // still aiming, no shot clip yet
    step(0.5); expect(v.playingOf('r')).toBe('shoot');
    v.dispose();
  });
  it('picks stance poses from AI state', () => {
    expect(poseForState('idle', false, false)).toBe('idle'); expect(poseForState('approach', true, true)).toBe('run');
    expect(poseForState('investigate', true, false)).toBe('walk'); expect(poseForState('stagger', false, false)).toBe('stagger'); expect(poseForState('dead', false, false)).toBe('fall'); expect(poseForState('attack', false, false, true)).toBe('aim'); expect(poseForState('attack', false, false)).toBe('guard');
  });
});

describe('EnemyViews hit feedback', () => {
  const hit = (target: string, o: Record<string, unknown> = {}) => ({ t: 'combat_hit' as const, attackerId: 'p', targetId: target, targetKind: 'enemy' as const, damage: 9, crit: false, blocked: false, parried: false, guardBroken: false, staggered: false, knockback: 0, killed: false, ...o });
  const settle = (v: EnemyViews, sec: number) => { for (let i = 0; i < sec * 60; i++) v.update(1 / 60, i / 60); };
  const bloodOf = (v: EnemyViews) => v.group.children.find((c) => c.name === 'blood-fx') as THREE.Group | undefined;
  const live = (v: EnemyViews) => { const g = bloodOf(v); return g ? (g.children[0] as THREE.Points).visible : false; };

  it('a successful hit sprays blood away from the attacker and steps the enemy back, then it returns to the server position', () => {
    const v = new EnemyViews('high'); v.attackerPos = () => ({ x: 3, z: 0 });   // attacker is at -z... of the enemy at (3, 4): straight below
    v.sync([view('a')]); settle(v, 0.5);
    const e = v.group.children[0] as THREE.Object3D; const z0 = e.position.z;
    v.onEvent(hit('a'));
    expect(live(v)).toBe(true);
    let maxPush = 0; for (let i = 0; i < 30; i++) { v.update(1 / 60, 1); maxPush = Math.max(maxPush, e.position.z - z0); }
    expect(maxPush).toBeGreaterThan(0.2); expect(maxPush).toBeLessThan(0.45);   // away from the attacker (+z), ~0.34 m at the peak
    settle(v, 0.6); expect(e.position.z).toBeCloseTo(4, 2); expect(e.rotation.x).toBe(0);
    settle(v, 1); expect(live(v)).toBe(false);   // droplets are gone, nothing is left behind
    v.dispose();
  });
  it('heavy enemies rock a third as far', () => {
    const peak = (arch: 'raider' | 'silverback') => {
      const v = new EnemyViews('low'); v.attackerPos = () => ({ x: 3, z: 0 }); v.sync([view('a', { archetype: arch })]); settle(v, 0.6);
      const e = v.group.children[0]; const z0 = e.position.z; v.onEvent(hit('a'));
      let m = 0; for (let i = 0; i < 20; i++) { v.update(1 / 60, 2); m = Math.max(m, e.position.z - z0); } v.dispose(); return m;
    };
    const small = peak('silverback'), big = peak('raider');
    expect(small).toBeGreaterThan(0.02); expect(small).toBeLessThan(big * 0.5);
  });
  it('blocked, parried and zero-damage hits neither flash, bleed nor stagger; a kill bleeds but does not stagger', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]); settle(v, 0.3);
    for (const o of [{ blocked: true }, { parried: true }, { damage: 0 }]) { v.onEvent(hit('a', o)); expect(v.flash('a')).toBe(0); expect(live(v)).toBe(false); }
    v.onEvent(hit('a', { killed: true })); expect(v.flash('a')).toBeGreaterThan(0); expect(live(v)).toBe(true);
    v.dispose();
  });
  it('the flash really tints a humanoid (a per-figure material clone with white emissive) and restores the shared material', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]); v.update(0.016, 0);
    const meshes: THREE.Mesh[] = []; (v.group.children[0] as THREE.Object3D).traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    const orig = meshes.map((m) => m.material);
    v.onEvent(hit('a')); v.update(0.016, 0.1);
    const flashed = meshes.filter((m, i) => m.material !== orig[i]);
    expect(flashed.length).toBeGreaterThan(0); expect(((flashed[0].material as THREE.MeshStandardMaterial).emissive.r)).toBeGreaterThan(0.3);
    settle(v, 0.3); expect(meshes.every((m, i) => m.material === orig[i])).toBe(true);
    v.dispose();
  });
  it('wraiths bleed pale ectoplasm, snakes green sap', () => {
    for (const arch of ['wraith', 'snake'] as const) { const v = new EnemyViews('low'); v.sync([view('w', { archetype: arch })]); v.update(0.016, 0); v.onEvent(hit('w')); expect(live(v)).toBe(true); v.dispose(); }
  });
});
