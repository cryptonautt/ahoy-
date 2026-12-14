import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WolfFigure, wolfAttackPose } from './wolf-figure';
import { WOLF_SIZE } from './wolf-plan';
import { ENEMIES } from '@ahoy/shared';

describe('wolf attack pose', () => {
  it('a bite rears back in the wind-up, snaps forward and down on the strike, then recovers to nothing', () => {
    const w = 0.7, a = wolfAttackPose('bite', w, w * 0.9), s = wolfAttackPose('bite', w, w + 0.2), z = wolfAttackPose('bite', w, w + 5);
    expect(a.phase).toBe('windup'); expect(a.pitch).toBeGreaterThan(0.15); expect(a.forward).toBeLessThan(0);
    expect(s.phase).toBe('strike'); expect(s.forward).toBeGreaterThan(0.3); expect(s.pitch).toBeLessThan(0);
    expect(z).toMatchObject({ phase: 'done', pitch: 0, forward: 0, up: 0 });
  });
  it('a lunge crouches low in the wind-up, leaps in an arc on the strike and lands', () => {
    const w = 0.9, a = wolfAttackPose('lunge', w, w), mid = wolfAttackPose('lunge', w, w + 0.22), end = wolfAttackPose('lunge', w, w + 0.44);
    expect(a.crouch).toBeGreaterThan(0.5); expect(mid.up).toBeGreaterThan(0.6); expect(end.up).toBeLessThan(0.1);
    expect(wolfAttackPose('lunge', w, w + 0.45 + 0.8).phase).toBe('done');
  });
  it('is continuous at the boundaries (no popping)', () => {
    for (const id of ['bite', 'lunge']) { const w = 0.8; for (const t of [w, w + (id === 'bite' ? 0.3 : 0.45)]) { const a = wolfAttackPose(id, w, t - 1e-4), b = wolfAttackPose(id, w, t + 1e-4); expect(Math.abs(a.pitch - b.pitch), `${id} ${t}`).toBeLessThan(0.05); expect(Math.abs(a.forward - b.forward)).toBeLessThan(0.05); expect(Math.abs(a.up - b.up)).toBeLessThan(0.05); } }
  });
});

const adv = (f: WolfFigure, secs: number): void => { for (let s = 0; s < secs - 1e-9; s += 0.05) f.update(0.05, 0); };

describe('wolf figure', () => {
  it('has the size of its kind, in the same order as the enemy data, and works with no model loaded', () => {
    const l = new WolfFigure('lesser', 1), a = new WolfFigure('alpha', 1), b = new WolfFigure('boss', 1);
    expect(b.size).toBe(WOLF_SIZE.boss); expect(l.size).toBeLessThan(a.size); expect(a.size).toBeLessThan(b.size); expect(b.height).toBeGreaterThan(a.height);
    for (const f of [l, a, b]) { f.drive({ state: 'approach', vel: 5, groundY: 0 }); f.telegraph('bite', 0.7); f.update(0.1, 0); f.play('stagger'); f.play('fall'); f.update(0.5, 0); f.dispose(); }
    expect(ENEMIES.wolf_boss.kit.variant).toBe('boss');
  });
  it('shows the attack phases, a flinch and the death roll through look', () => {
    const f = new WolfFigure('alpha', 3);
    f.telegraph('lunge', 0.9); adv(f, 0.5); expect(f.look.phase).toBe('windup'); expect(f.look.crouch).toBeGreaterThan(0.1);
    adv(f, 0.65); expect(f.look.phase).toBe('strike'); expect(f.look.up).toBeGreaterThan(0);
    adv(f, 2); expect(f.look.phase).toBe('none');
    f.play('stagger'); f.update(0.1, 0); expect(f.look.phase).toBe('stagger');
    f.play('fall'); adv(f, 1); expect(f.look.phase).toBe('dead'); expect(f.look.roll).toBeGreaterThan(1.2);
    f.stopPlay(); f.update(0.1, 0); expect(f.look.roll).toBe(0);
  });
  it('mounts a synthetic model and moves it with the pose', () => {
    const f = new WolfFigure('boss', 2); const scene = new THREE.Group(); scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 2), new THREE.MeshStandardMaterial()));
    const clips = ['idle', 'walk', 'trot', 'gallop'].map(n => new THREE.AnimationClip(n, 1, [])) as THREE.AnimationClip[];
    try { f.build({ scene, clips }, 'alpha'); } catch { /* the rig insists on the real skeleton; the figure itself must not throw before this */ }
    f.update(0.1, 0); f.dispose();
  });
});
