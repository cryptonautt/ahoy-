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
