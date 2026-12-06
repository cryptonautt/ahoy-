import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraRig, DeckCameraRig, ONBOARD_FOV, chaseMinDist } from './camera';
import { CAMERA_STATES, deckBoom, nextCameraState, shipBoom, shipUnit } from './camera-states';

const HULLS = [10, 14, 20, 28, 38]; // Light Skiff … Sovereign lengths (m)

describe('camera state spec', () => {
  it('matches the specification table', () => {
    const { overview, gameplay, deck } = CAMERA_STATES;
    expect(overview.fov).toBeGreaterThanOrEqual(75); expect(overview.fov).toBeLessThanOrEqual(85);
    expect(overview.offset).toEqual({ z: -8, y: 4 });
    expect(gameplay.fov).toBe(60);
    expect(gameplay.offset).toEqual({ z: -4, y: 2 });
    expect(deck.fov).toBeGreaterThanOrEqual(50); expect(deck.fov).toBeLessThanOrEqual(55);
    expect(deck.offset).toEqual({ z: -2.5, y: 1.5 });
    expect(deck.damping).toBe(0.1);
    // High > moderate > deck damping.
    expect(overview.damping).toBeGreaterThan(gameplay.damping);
    expect(gameplay.damping).toBeGreaterThan(deck.damping);
    expect(ONBOARD_FOV).toBe(deck.fov);
  });

  it('cycles overview → close → on deck, skipping the deck when it is unavailable', () => {
    expect(nextCameraState('overview', true)).toBe('gameplay');
    expect(nextCameraState('gameplay', true)).toBe('deck');
    expect(nextCameraState('deck', true)).toBe('overview');
    expect(nextCameraState('gameplay', false)).toBe('overview');
    expect(nextCameraState('deck', false)).toBe('overview');
  });

  it('keeps the spec offset ratios and keeps both ship views outside every hull', () => {
    for (const L of HULLS) {
      const o = shipBoom('overview', L), g = shipBoom('gameplay', L);
      // Z −8 / Y +4 and Z −4 / Y +2: same 2:1 back-to-up ratio, the close view at half the distance.
      expect(Math.tan(o.pitch)).toBeCloseTo(0.5, 6);
      expect(Math.tan(g.pitch)).toBeCloseTo(0.5, 6);
      expect(g.dist / o.dist).toBeCloseTo(0.5, 6);
      // Behind the stern by a clear margin and above the minimum chase distance (no clipping into the hull).
      expect(g.dist * Math.cos(g.pitch)).toBeGreaterThan(L / 2 + 4);
      expect(g.dist).toBeGreaterThanOrEqual(chaseMinDist(L));
      expect(shipUnit(L)).toBeGreaterThan(0);
    }
  });
});

describe('CameraRig states', () => {
  beforeEach(() => { vi.stubGlobal('window', { addEventListener() {} }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const settle = (rig: CameraRig, ship: { x: number; z: number; heading: number; length: number }, sec: number) => {
    for (let i = 0; i < sec * 60; i++) rig.follow(ship, 1 / 60, 0);
  };

  it('frames the ship from behind and above at the state offset and FOV', () => {
    const camera = new THREE.PerspectiveCamera();
    const rig = new CameraRig(camera, {} as HTMLElement, () => true);
    const ship = { x: 0, z: 0, heading: 0, length: 20 };
    rig.follow(ship, 1, 0);
    settle(rig, ship, 6);
    expect(rig.state).toBe('overview');
    expect(rig.fov).toBeCloseTo(CAMERA_STATES.overview.fov, 1);
    const o = shipBoom('overview', 20);
    const rel = camera.position.clone().sub(rig.focus);
    // heading 0 faces +Z, so "behind" is −Z.
    expect(rel.z).toBeLessThan(0);
    expect(Math.abs(rel.x)).toBeLessThan(0.01);
    expect(rel.length()).toBeCloseTo(o.dist, 0);
    expect(rel.y / -rel.z).toBeCloseTo(0.5, 2);

    rig.setState('gameplay');
    settle(rig, ship, 4);
    expect(rig.fov).toBeCloseTo(CAMERA_STATES.gameplay.fov, 1);
    expect(camera.position.distanceTo(rig.focus)).toBeCloseTo(shipBoom('gameplay', 20).dist, 0);
  });

  it('glides between states without jumps', () => {
    const camera = new THREE.PerspectiveCamera();
    const rig = new CameraRig(camera, {} as HTMLElement, () => true);
    const ship = { x: 0, z: 0, heading: 0, length: 38 };
    rig.follow(ship, 1, 0);
    settle(rig, ship, 6);
    const prev = camera.position.clone();
    let maxStep = 0, prevFov = rig.fov, maxFovStep = 0;
    rig.setState('gameplay');
    for (let i = 0; i < 240; i++) {
      rig.follow(ship, 1 / 60, 0);
      maxStep = Math.max(maxStep, camera.position.distanceTo(prev));
      maxFovStep = Math.max(maxFovStep, Math.abs(rig.fov - prevFov));
      prev.copy(camera.position); prevFov = rig.fov;
    }
    const span = shipBoom('overview', 38).dist - shipBoom('gameplay', 38).dist;
    // No single frame covers more than a few percent of the move; FOV eases at well under 1.5° per frame.
    expect(maxStep).toBeLessThan(span * 0.05);
    expect(maxFovStep).toBeLessThan(1.5);
  });

  it('follows a moving ship smoothly with heavier damping in the overview than in the close view', () => {
    const lagAfterTurn = (state: 'overview' | 'gameplay') => {
      const camera = new THREE.PerspectiveCamera();
      const rig = new CameraRig(camera, {} as HTMLElement, () => true);
      const ship = { x: 0, z: 0, heading: 0, length: 20 };
      rig.follow(ship, 1, 0);
      rig.setState(state);
      settle(rig, ship, 6);
      ship.heading = Math.PI / 2; // hard turn
      for (let i = 0; i < 15; i++) rig.follow(ship, 1 / 60, 0);
      const rel = camera.position.clone().sub(rig.focus);
      return Math.abs(Math.atan2(rel.x, rel.z) - (ship.heading + Math.PI)); // how far behind the new stern line
    };
    expect(lagAfterTurn('overview')).toBeGreaterThan(lagAfterTurn('gameplay'));
  });
});

describe('on-deck state', () => {
  it('enters 2.5 m behind and 1.5 m above the eye pivot, looking down at the deck', () => {
    const rig = new DeckCameraRig(null as unknown as HTMLElement, () => false);
    rig.enter(0, 20);
    const db = deckBoom();
    expect(rig.pitch).toBeCloseTo(Math.atan2(1.5, 2.5), 6);
    expect(db.boom).toBeCloseTo(Math.hypot(2.5, 1.5), 6);
    expect(rig.armLength).toBeCloseTo(db.boom, 6);
    // Small hulls cap the arm so it stays aboard.
    rig.enter(0, 8);
    expect(rig.armLength).toBeLessThanOrEqual(0.3 * 8 + 1e-9);
  });
});
