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
    for (let i = 0; i < 120; i++) rig.follow(target, 1 / 60, 0);
    expect(camera.position.distanceTo(rig.focus)).toBeCloseTo(wide, 1);
  } finally { vi.unstubAllGlobals(); }
});
