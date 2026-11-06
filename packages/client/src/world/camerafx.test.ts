import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraFx, type CameraFxContext } from './camerafx';

const ctx: CameraFxContext = { ownShipId: 'me', playerId: 'p1', focus: { x: 0, z: 0 } };
const focus = new THREE.Vector3(0, 0, 0);

function setup(reduced = false) {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced, addEventListener: () => {} }) });
  const fx = new CameraFx();
  const camera = new THREE.PerspectiveCamera(55, 1.6, 0.5, 6000);
  camera.position.set(0, 12, 40);
  camera.lookAt(focus);
  camera.updateMatrixWorld();
  return { fx, camera };
}

/** Advance `seconds` at 60 Hz, applying + restoring each frame; returns the largest offset / fov delta seen. */
function run(fx: CameraFx, camera: THREE.PerspectiveCamera, start: number, seconds: number) {
  const home = camera.position.clone(), fov = camera.fov;
  let maxOffset = 0, maxFov = 0;
  for (let i = 1; i <= seconds * 60; i++) {
    fx.update(start + i * (1000 / 60), 1 / 60);
    fx.apply(camera, focus);
    maxOffset = Math.max(maxOffset, camera.position.distanceTo(home));
    maxFov = Math.max(maxFov, Math.abs(camera.fov - fov));
    fx.restore(camera);
  }
  return { maxOffset, maxFov };
}

describe('CameraFx', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('jolts and kicks the FOV when your ship fires, then restores the camera exactly', () => {
    const { fx, camera } = setup();
    const home = camera.position.clone(), fov = camera.fov;
    fx.push({ e: 'cannon_fired', shipId: 'me', side: 'port', x: 0, z: 0 }, ctx, 0, 100);
    const r = run(fx, camera, 0, 2);
    expect(r.maxOffset).toBeGreaterThan(0.01);
    expect(r.maxFov).toBeGreaterThan(0.2);
    expect(r.maxFov).toBeLessThan(2);
    expect(camera.position.equals(home)).toBe(true);
    expect(camera.fov).toBe(fov);
    expect(fx.level).toBe(0);
  });

  it('shakes harder when your ship is hit than when it fires', () => {
    const a = setup();
    a.fx.push({ e: 'cannon_fired', shipId: 'me', side: 'port', x: 0, z: 0 }, ctx, 0, 0);
    const fire = run(a.fx, a.camera, 0, 1);
    const b = setup();
    b.fx.push({ e: 'hit', shipId: 'me', x: 0, z: 0, damage: 10 }, ctx, 0, 0);
    const hit = run(b.fx, b.camera, 0, 1);
    expect(hit.maxOffset).toBeGreaterThan(fire.maxOffset);
  });

  it('attenuates enemy broadsides by distance', () => {
    const far = setup();
    far.fx.push({ e: 'cannon_fired', shipId: 'enemy', side: 'port', x: 200, z: 0 }, ctx, 0, 0);
    expect(run(far.fx, far.camera, 0, 1).maxOffset).toBe(0);
    const near = setup();
    near.fx.push({ e: 'cannon_fired', shipId: 'enemy', side: 'port', x: 40, z: 0 }, ctx, 0, 0);
    const r = run(near.fx, near.camera, 0, 1);
    expect(r.maxOffset).toBeGreaterThan(0);
    expect(r.maxFov).toBe(0);
  });

  it('caps the shake from a crowded nearby battle', () => {
    const { fx, camera } = setup();
    for (let i = 0; i < 20; i++) fx.push({ e: 'cannon_fired', shipId: `e${i}`, side: 'port', x: 60, z: 0 }, ctx, i * 100, 0);
    let peak = 0;
    for (let i = 1; i <= 150; i++) {
      fx.update(i * (1000 / 60), 1 / 60);
      peak = Math.max(peak, fx.level);
    }
    expect(peak).toBeLessThanOrEqual(0.3 + 1e-9);
    run(fx, camera, 2500, 1);
  });

  it('does nothing with prefers-reduced-motion', () => {
    const { fx, camera } = setup(true);
    const home = camera.position.clone(), fov = camera.fov;
    fx.push({ e: 'hit', shipId: 'me', x: 0, z: 0, damage: 30 }, ctx, 0, 0);
    const r = run(fx, camera, 0, 1);
    expect(r.maxOffset).toBe(0);
    expect(r.maxFov).toBe(0);
    expect(camera.position.equals(home)).toBe(true);
    expect(camera.fov).toBe(fov);
  });
});
