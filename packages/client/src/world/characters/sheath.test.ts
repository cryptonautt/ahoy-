import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createCharacter, type Character, type Pose } from './index';

/** The visible prop meshes (weapons/tools) hanging off a character root. */
const visibleProps = (c: Character): THREE.Mesh[] => c.root.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh && o.visible);
const mk = (ref: 'tide-reaver-boarder' | 'stormcaller-saboteur' | 'player-captain' = 'tide-reaver-boarder') =>
  createCharacter({ look: 1234, role: 'crew', owner: ref === 'stormcaller-saboteur' ? 'stormcallers' : 'tide_reavers', quality: 'low', referenceId: ref } as never);
function run(c: Character, pose: Pose, sec = 0.8) { c.setPose(pose); let t = 0; for (let i = 0; i < sec * 60; i++) { t += 1 / 60; c.update(1 / 60, t); } }
const near = (a: THREE.Vector3, b: THREE.Vector3) => a.distanceTo(b);

describe('weapon sheathing (root cause: faction idle stances hold twin blades, gaits hold nothing)', () => {
  it('without a carried weapon the legacy behaviour is what the bug report describes', () => {
    const c = mk('tide-reaver-boarder');
    run(c, 'idle'); expect(visibleProps(c)).toHaveLength(2);   // twin cutlasses in both hands at idle
    run(c, 'run'); expect(visibleProps(c)).toHaveLength(0);    // ...and nothing at all while running
    c.dispose?.();
  });
  it.each([['tide-reaver-boarder', 'cutlass'], ['stormcaller-saboteur', 'dagger'], ['player-captain', 'pistol']] as const)('%s with a carried %s: exactly one weapon, visible through idle / walk / run', (ref, w) => {
    const c = mk(ref); c.setCarry(w);
    for (const pose of ['idle', 'walk', 'run', 'idle'] as Pose[]) { run(c, pose); expect(visibleProps(c), `${ref} ${pose}`).toHaveLength(1); }
    c.dispose?.();
  });
  it('idle: sheathed at the hip, away from the hands; drawing moves it into the hand and sheathing returns it', () => {
    const c = mk(); c.setCarry('cutlass'); run(c, 'idle', 1);
    const sheathed = visibleProps(c)[0].position.clone();
    expect(Math.abs(sheathed.x)).toBeGreaterThan(0.12);                 // at the side, not on the centre line
    expect(sheathed.y).toBeGreaterThan(0.5); expect(sheathed.y).toBeLessThan(1.15);   // belt height
    expect(c.isDrawn()).toBe(false);
    c.setDrawn(true); run(c, 'idle', 0.6);
    expect(c.isDrawn()).toBe(true);
    const drawn = visibleProps(c)[0].position.clone();
    expect(near(drawn, sheathed)).toBeGreaterThan(0.15);                // it travelled to the hand
    c.setDrawn(false); run(c, 'idle', 0.6);
    expect(c.isDrawn()).toBe(false);
    expect(near(visibleProps(c)[0].position, sheathed)).toBeLessThan(0.05);   // back in the sheath
    c.dispose?.();
  });
  it('mid draw it is between sheath and hand, never hidden', () => {
    const c = mk(); c.setCarry('dagger'); run(c, 'idle', 0.5);
    const a = visibleProps(c)[0].position.clone();
    c.setDrawn(true); c.update(0.08, 9);
    expect(visibleProps(c)).toHaveLength(1);
    c.update(0.08, 9.1); expect(visibleProps(c)).toHaveLength(1);
    expect(near(visibleProps(c)[0].position, a)).toBeGreaterThan(0.001);
    c.dispose?.();
  });
  it('a combat clip puts the carried weapon in the hand without a manual draw, and it is sheathed afterwards', () => {
    const c = mk(); c.setCarry('cutlass'); run(c, 'idle', 0.5);
    const sheathed = visibleProps(c)[0].position.clone();
    c.play('slash', 0.5); let t = 20; for (let i = 0; i < 20; i++) { t += 1 / 60; c.update(1 / 60, t); }
    expect(near(visibleProps(c)[0].position, sheathed)).toBeGreaterThan(0.15);
    for (let i = 0; i < 150; i++) { t += 1 / 60; c.update(1 / 60, t); }
    expect(c.playing()).toBeNull(); expect(visibleProps(c)).toHaveLength(1);
    expect(near(visibleProps(c)[0].position, sheathed)).toBeLessThan(0.05);
    c.dispose?.();
  });
  it('clearing the carried weapon removes it (unarmed), and each weapon type has its own sheath slot', () => {
    const c = mk(); const slots = new Map<string, THREE.Vector3>();
    for (const w of ['cutlass', 'dagger', 'pistol'] as const) { c.setCarry(w); run(c, 'idle', 0.3); slots.set(w, visibleProps(c)[0].position.clone()); }
    expect(near(slots.get('cutlass')!, slots.get('dagger')!)).toBeGreaterThan(0.1);
    expect(near(slots.get('dagger')!, slots.get('pistol')!)).toBeGreaterThan(0.03);
    c.setCarry(null); run(c, 'idle', 0.3);
    expect(visibleProps(c).filter((m) => m.visible).length).toBeLessThanOrEqual(2);   // back to the pose's own props
    c.dispose?.();
  });
});
