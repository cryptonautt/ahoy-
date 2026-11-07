import { expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from './camera';
it('switches to a closer sailing view and restores tactical framing', () => {
  vi.stubGlobal('window', { addEventListener: () => {} });
  try {
    const camera = new THREE.PerspectiveCamera();
    const rig = new CameraRig(camera, {} as HTMLElement, () => true);
    const target = { x: 0, z: 0, heading: 0, length: 20 };
    rig.follow(target, 1, 0);
    const wide = camera.position.distanceTo(rig.focus);
    rig.toggleView();
    for (let i = 0; i < 120; i++) rig.follow(target, 1 / 60, 0);
    expect(camera.position.distanceTo(rig.focus)).toBeLessThan(wide * 0.6);
    rig.toggleView();
    // The overview is heavily damped (0.6 s boom + position): give it 8 s to settle back.
    for (let i = 0; i < 480; i++) rig.follow(target, 1 / 60, 0);
    expect(camera.position.distanceTo(rig.focus)).toBeCloseTo(wide, 1);
  } finally { vi.unstubAllGlobals(); }
});

it('swims in the shared camera state and restores the saved ship zoom on return', () => {
  vi.stubGlobal('window', { addEventListener() {} });
  try {
    const camera = new THREE.PerspectiveCamera();
    const rig = new CameraRig(camera, {} as HTMLElement, () => true);
    const ship = {x:0,z:0,heading:0,length:20};
    rig.follow(ship, 1, 0); rig.toggleView();
    for(let i=0;i<120;i++) rig.follow(ship, 1/60, 0);
    const before = camera.position.distanceTo(rig.focus);
    // Close on the ship → Close while swimming: 4.5 m from the head pivot (character scale, not the ship's).
    rig.setSwimState(rig.state);
    for(let i=0;i<300;i++) rig.followSwimmer({x:8,y:0,z:0}, 1/60, 0);
    expect(rig.swimming).toBe(true);
    expect(camera.position.distanceTo(rig.focus)).toBeLessThan(6);
    for(let i=0;i<300;i++) rig.follow(ship, 1/60, 0);
    expect(rig.swimming).toBe(false);
    expect(camera.position.distanceTo(rig.focus)).toBeCloseTo(before, 0);
  } finally { vi.unstubAllGlobals(); }
});
