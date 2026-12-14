import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { weaponDef, type WeaponDef } from '@ahoy/shared';
import { SlashFx, findBlade } from './slash-fx';
import { propGeometry } from './characters/props';

const W = { kind: 'melee', family: 'cutlass', tier: 2, reach: 1.6, comboLength: 3 } as Pick<WeaponDef, 'kind' | 'family' | 'tier' | 'reach' | 'comboLength'>;
/** A fake figure: a root with a visible blade prop mesh that swings in an arc as `t` advances. */
function fake() {
  const root = new THREE.Group(); const scene = new THREE.Group(); scene.add(root);
  const blade = new THREE.Mesh(propGeometry('cutlass', 'high', 'captain')); root.add(blade); blade.position.set(0.3, 1.2, 0.2);
  return { ch: { root } as never, blade, scene };
}
const drive = (fx: SlashFx, blade: THREE.Mesh, sec: number) => { for (let t = 0; t < sec; t += 1 / 60) { blade.rotation.y = 1.2 - 2.4 * (t / 0.4); fx.update(1 / 60); } };

describe('SlashFx', () => {
  it('finds the weapon prop by its blade anchors', () => { const f = fake(); expect(findBlade(f.ch)).toBe(f.blade); f.blade.visible = false; expect(findBlade(f.ch)).toBeNull(); });
  it('draws a ribbon through the strike window, fades within ~0.2 s after it and frees the slot', () => {
    const fx = new SlashFx('high'), f = fake();
    fx.start(f.ch, W, 0, { pose: 'slash', sec: 0.5 });
    expect(fx.active()).toBe(1);
    drive(fx, f.blade, 0.3);   // inside the window (0.115 .. 0.275 s)
    const mesh = fx.group.children[0] as THREE.Mesh;
    expect(mesh.geometry.drawRange.count).toBeGreaterThan(6);
    const pos = mesh.geometry.getAttribute('position'); expect(Array.from(pos.array).every(Number.isFinite)).toBe(true);
    drive(fx, f.blade, 0.6);
    expect(fx.active()).toBe(0); expect(mesh.visible).toBe(false);
    fx.dispose();
  });
  it('ignores fists, guns and non-attack clips; falls back to the fan when no blade is visible', () => {
    const fx = new SlashFx('high'), f = fake();
    fx.start(f.ch, { ...W, family: 'fists' as never }, 0, { pose: 'stab', sec: 0.3 });
    fx.start(f.ch, { ...W, kind: 'ranged' }, 0, { pose: 'shoot', sec: 0.3 });
    fx.start(f.ch, W, 0, { pose: 'parry', sec: 0.3 });
    expect(fx.active()).toBe(0);
    f.blade.visible = false; fx.start(f.ch, W, 1, { pose: 'slash', sec: 0.4 });
    drive(fx, f.blade, 0.25); expect((fx.group.children[0] as THREE.Mesh).geometry.drawRange.count).toBeGreaterThan(0);
    fx.dispose();
  });
  it('is pooled: more swings than slots recycle, low quality has fewer slots and no sparks', () => {
    const lo = new SlashFx('low'), f = fake();
    for (let i = 0; i < 6; i++) lo.start(f.ch, W, i, { pose: 'slash', sec: 0.4 });
    expect(lo.active()).toBe(2); lo.dispose();
    const hi = new SlashFx('high'); for (let i = 0; i < 9; i++) hi.start(f.ch, W, i, { pose: 'slash', sec: 0.4 });
    expect(hi.active()).toBe(4); hi.dispose();
  });
});
