// v4 Phase C (design §1.3): the on-board spring arm stays inside the hull outline when there is room, falls back to a
// raised eye outside the outline when the in-hull arm would collapse into the head (skiff helm), never dips below the
// deck, and hides the own figure only when the arm is really short. Runs in node (no WebGL / DOM listeners).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { deckLayoutFor, hullInfo, type ShipClassId } from '@ahoy/shared';
import { DeckCameraRig, type DeckFrame } from './camera';

function frame(cls: ShipClassId, feet: { x: number; z: number }, deck = new THREE.Object3D()): DeckFrame {
  const layout = deckLayoutFor(cls);
  const h = hullInfo(cls);
  deck.updateMatrixWorld(true);
  return {
    deck, heading: 0, length: layout.length, feet: { ...feet, y: layout.surfaceAt(feet.x, feet.z) }, layout,
    halfBeamAt: h.halfBeamAt, motion: { pitch: 0, roll: 0, heel: 0, list: 0, floodPitch: 0, floodRoll: 0 }, sway: 'reduced',
  };
}

function settle(rig: DeckCameraRig, f: DeckFrame): void { for (let i = 0; i < 120; i++) rig.update(f, 1 / 30); }

describe('DeckCameraRig', () => {
  it('keeps the eye inside the hull amidships on a brig (design clamp)', () => {
    const rig = new DeckCameraRig(null as unknown as HTMLElement, () => false);
    const f = frame('storm_brig', { x: 0, z: 1.5 });
    rig.enter(0, f.length);
    settle(rig, f);
    const p = rig.position;
    expect(Math.abs(p.x)).toBeLessThanOrEqual(f.halfBeamAt(p.z) - 0.1 + 1e-6);
    expect(p.y).toBeGreaterThan(f.layout.surfaceAt(p.x, p.z) + 0.45);
    expect(rig.armLength).toBeGreaterThan(2);
    expect(rig.firstPerson).toBe(false);
  });

  it('at the skiff helm (stern right behind) uses the raised fallback instead of collapsing into the head', () => {
    const lay = deckLayoutFor('light_skiff');
    const helm = lay.helm[0];
    const rig = new DeckCameraRig(null as unknown as HTMLElement, () => false);
    const f = frame('light_skiff', { x: helm.x, z: helm.z });
    rig.enter(0, f.length);
    settle(rig, f);
    expect(rig.armLength).toBeGreaterThan(1.5);
    expect(rig.firstPerson).toBe(false);
    // Outside the stern, but well clear of the deck / bulwark.
    expect(rig.position.y).toBeGreaterThan(f.feet.y + 1.0);
  });

  it('looking straight up shortens the arm (never below the deck)', () => {
    const rig = new DeckCameraRig(null as unknown as HTMLElement, () => false);
    const f = frame('storm_brig', { x: 0, z: 1.5 });
    rig.enter(0, f.length);
    rig.pitch = -1.1;
    settle(rig, f);
    expect(rig.position.y).toBeGreaterThanOrEqual(f.layout.surfaceAt(rig.position.x, rig.position.z) + 0.45 - 1e-6);
    expect(rig.armLength).toBeLessThan(2);
  });

  it('wheel / pinch to boom 0 is first person at eye height', () => {
    const rig = new DeckCameraRig(null as unknown as HTMLElement, () => false);
    const f = frame('sovereign', { x: 0, z: 0 });
    rig.enter(0, f.length);
    rig.setBoom(0.1);
    settle(rig, f);
    expect(rig.firstPerson).toBe(true);
    expect(rig.position.x).toBeCloseTo(0, 3);
    expect(rig.position.y).toBeGreaterThan(f.feet.y + 1.7);
  });

  it('orientation is stabilised: wave roll is attenuated, list mostly kept', () => {
    const rig = new DeckCameraRig(null as unknown as HTMLElement, () => false);
    const f = frame('storm_brig', { x: 0, z: 1.5 });
    f.motion = { pitch: 0, roll: 0.2, heel: 0, list: 0.2, floodPitch: 0, floodRoll: 0 };
    rig.enter(0, f.length);
    rig.pitch = 0;
    settle(rig, f);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.quaternion);
    const roll = Math.atan2(-up.x, up.y); // looking at the bow: tilt of the camera up vector (magnitude checked)
    expect(Math.abs(Math.abs(roll) - (0.2 * 0.3 + 0.2 * 0.7))).toBeLessThan(0.02);
  });
});
