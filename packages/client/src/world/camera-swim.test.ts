// Swimming camera (docs/CAMERA-STATES.md "Swimming"): the three states at character scale, water / hull clearance,
// jump-free transitions, the shared state across ship ⇄ water, and no yaw spiral with camera-relative swim input.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraRig, insideHull, type CameraObstacle } from './camera';
import { CAMERA_STATES, CAMERA_STATE_ORDER, nextCameraState, shipStateFor, swimBoom, swimStateFor, type CameraState } from './camera-states';
import { swimWorldVector } from './input';
import { setWaveScale, waveHeight } from './waves';

const DT = 1 / 60;

beforeEach(() => { vi.stubGlobal('window', { addEventListener() {} }); setWaveScale(0); });
afterEach(() => { vi.unstubAllGlobals(); setWaveScale(1); });

const newRig = () => {
  const camera = new THREE.PerspectiveCamera();
  return { camera, rig: new CameraRig(camera, {} as HTMLElement, () => true) };
};
const yawOf = (camera: THREE.PerspectiveCamera, focus: THREE.Vector3) => Math.atan2(camera.position.x - focus.x, camera.position.z - focus.z);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe('swim camera states', () => {
  it('uses each state\'s literal-metre offset, FOV and damping behind / above the head pivot', () => {
    for (const s of CAMERA_STATE_ORDER) {
      const { camera, rig } = newRig();
      rig.setSwimState(s);
      const p = { x: 0, y: 0, z: 0 };
      rig.followSwimmer(p, 1, 0, 0);
      for (let i = 0; i < 300; i++) rig.followSwimmer(p, DT, 0);
      const o = CAMERA_STATES[s].offset;
      const rel = camera.position.clone().sub(rig.focus);
      expect(rig.swimState).toBe(s);
      expect(Math.hypot(rel.x, rel.z)).toBeCloseTo(-o.z, 1); // Z behind
      expect(rel.y).toBeCloseTo(o.y, 1);                     // Y above
      expect(rig.fov).toBeCloseTo(CAMERA_STATES[s].fov, 1);
      expect(swimBoom(s).dist).toBeCloseTo(Math.hypot(o.z, o.y), 6);
    }
    expect(CAMERA_STATES.overview.fov).toBeGreaterThanOrEqual(75);
    expect(CAMERA_STATES.overview.fov).toBeLessThanOrEqual(85);
    expect(CAMERA_STATES.gameplay.fov).toBe(60);
    expect(CAMERA_STATES.deck.fov).toBeGreaterThanOrEqual(50);
    expect(CAMERA_STATES.deck.fov).toBeLessThanOrEqual(55);
    expect(CAMERA_STATES.deck.damping).toBe(0.1);
    expect(CAMERA_STATES.deck.swimLabel).toBe('Character');
  });

  it('tracks a swimmer with the state damping: Overview lags most, Character least', () => {
    const lag = (s: CameraState) => {
      const { camera, rig } = newRig();
      rig.setSwimState(s);
      const p = { x: 0, y: 0, z: 0 };
      rig.followSwimmer(p, 1, 0, 0);
      for (let i = 0; i < 300; i++) rig.followSwimmer(p, DT, 0);
      const start = camera.position.clone();
      p.x = 2; // sidestep 2 m
      for (let i = 0; i < 6; i++) rig.followSwimmer(p, DT, 0);
      return 2 - (camera.position.x - start.x); // how far behind the move the camera still is after 0.1 s
    };
    const lo = lag('overview'), lc = lag('gameplay'), ld = lag('deck');
    expect(lo).toBeGreaterThan(lc);
    expect(lc).toBeGreaterThan(ld);
  });

  it('cycles all three states while swimming', () => {
    expect(nextCameraState('overview', true)).toBe('gameplay');
    expect(nextCameraState('gameplay', true)).toBe('deck');
    expect(nextCameraState('deck', true)).toBe('overview');
  });
});

describe('swim camera clearance', () => {
  it('never goes below the wave surface (storm sea, all states, turning and orbiting)', () => {
    setWaveScale(1.8);
    for (const s of CAMERA_STATE_ORDER) {
      const { camera, rig } = newRig();
      rig.setSwimState(s);
      const p = { x: 0, y: 0, z: 0 };
      let t = 0, worst = Infinity;
      for (let i = 0; i < 1200; i++) {
        t += DT;
        const a = t * 0.4; // swim a wide circle while the sea heaves
        p.x += Math.sin(a) * 3 * DT; p.z += Math.cos(a) * 3 * DT; p.y = waveHeight(p.x, p.z, t);
        if (i === 400) rig.orbitBy(0, 400); // drag the view down to the minimum pitch
        rig.followSwimmer(p, i === 0 ? 1 : DT, t, 0, undefined, { steering: true });
        worst = Math.min(worst, camera.position.y - waveHeight(camera.position.x, camera.position.z, t));
      }
      expect(worst).toBeGreaterThan(0.5);
    }
  });

  it('keeps the bobbing swimmer near the centre of the view in a storm swell (every state)', () => {
    setWaveScale(1.8);
    for (const s of CAMERA_STATE_ORDER) {
      const { camera, rig } = newRig();
      rig.setSwimState(s);
      const p = { x: 0, y: 0, z: 0 };
      let t = 0, worst = 0;
      for (let i = 0; i < 1200; i++) {
        t += DT; p.y = waveHeight(0, 0, t);
        rig.followSwimmer(p, i ? DT : 1, t, 0);
        if (i > 300) worst = Math.max(worst, Math.atan(Math.abs(rig.focus.y - (p.y + 0.5)) / camera.position.distanceTo(rig.focus)));
      }
      expect(worst).toBeLessThan(10 * Math.PI / 180);
    }
  });

  it('keeps out of a nearby hull (spring arm, or pushed out when pressed against it)', () => {
    const ship: CameraObstacle = { x: 0, z: 0, heading: 0, length: 20, beam: 6 };
    for (const s of CAMERA_STATE_ORDER) {
      for (const sx of [3.6, 5]) {
        const { camera, rig } = newRig();
        rig.setSwimState(s);
        // Swimmer beside the starboard (+x) hull; camera yaw −π/2 puts the boom straight through the ship.
        const p = { x: sx, y: 0, z: 0 };
        rig.followSwimmer(p, 1, 0, -Math.PI / 2, undefined, { obstacles: [ship] });
        for (let i = 0; i < 240; i++) {
          rig.followSwimmer(p, DT, 0, undefined, undefined, { obstacles: [ship] });
          expect(insideHull(ship, camera.position, 0.45)).toBe(false);
        }
      }
    }
    // Climbing the hull side (pivot against the planks, minPitch as world/index.ts passes it).
    const { camera, rig } = newRig();
    rig.setSwimState('deck');
    const p = { x: 3.3, y: 0.6, z: 2, phase: 'climbing' as const };
    rig.followSwimmer(p, 1, 0, -Math.PI / 2, 0.55, { obstacles: [ship] });
    for (let i = 0; i < 240; i++) {
      p.y = 0.6 + i * 0.005;
      rig.followSwimmer(p, DT, 0, undefined, 0.55, { obstacles: [ship] });
      expect(insideHull(ship, camera.position, 0.45)).toBe(false);
    }
  });
});

describe('swim camera transitions', () => {
  it('switches between every pair of states without jumps', () => {
    for (const a of CAMERA_STATE_ORDER) for (const b of CAMERA_STATE_ORDER) {
      if (a === b) continue;
      const { camera, rig } = newRig();
      rig.setSwimState(a);
      const p = { x: 0, y: 0, z: 0 };
      rig.followSwimmer(p, 1, 0, 0);
      for (let i = 0; i < 300; i++) rig.followSwimmer(p, DT, 0);
      const from = camera.position.clone(), prev = from.clone();
      let maxStep = 0, maxFov = 0, prevFov = rig.fov;
      rig.setSwimState(b);
      for (let i = 0; i < 300; i++) {
        rig.followSwimmer(p, DT, 0);
        maxStep = Math.max(maxStep, camera.position.distanceTo(prev));
        maxFov = Math.max(maxFov, Math.abs(rig.fov - prevFov));
        prev.copy(camera.position); prevFov = rig.fov;
      }
      const span = from.distanceTo(camera.position);
      expect(span).toBeGreaterThan(1);
      expect(maxStep).toBeLessThan(span * 0.06);
      expect(maxFov).toBeLessThan(1.5);
    }
  });

  it('glides from the ship view into the water and back without jumps', () => {
    for (const s of ['overview', 'gameplay'] as const) {
      const { camera, rig } = newRig();
      const ship = { x: 0, z: 0, heading: 0, length: 20 };
      rig.setState(s);
      rig.follow(ship, 1, 0);
      for (let i = 0; i < 480; i++) rig.follow(ship, DT, 0);
      const prev = camera.position.clone();
      const steps: number[] = [];
      rig.setSwimState(swimStateFor(s));
      const p = { x: 6, y: 0, z: -4 };
      for (let i = 0; i < 360; i++) { rig.followSwimmer(p, DT, 0); steps.push(camera.position.distanceTo(prev)); prev.copy(camera.position); }
      expect(rig.fov).toBeCloseTo(CAMERA_STATES[s].fov, 0);
      const inSpan = steps.reduce((a, b) => a + b, 0);
      // No frame covers more than ~6 % of the whole glide (a cut would be one frame of ~100 %).
      expect(Math.max(...steps)).toBeLessThan(inSpan * 0.06);
      steps.length = 0;
      for (let i = 0; i < 480; i++) { rig.follow(ship, DT, 0); steps.push(camera.position.distanceTo(prev)); prev.copy(camera.position); }
      expect(Math.max(...steps)).toBeLessThan(steps.reduce((a, b) => a + b, 0) * 0.06);
      expect(rig.state).toBe(s);
    }
  });

  it('starts at the deck camera when jumping from the on-deck view (seeded, no cut)', () => {
    const { camera, rig } = newRig();
    const ship = { x: 0, z: 0, heading: 0, length: 20 };
    rig.follow(ship, 1, 0);
    for (let i = 0; i < 60; i++) rig.follow(ship, DT, 0);
    const deckCam = new THREE.Vector3(1, 4, -2);
    rig.setSwimState(swimStateFor('deck'));
    rig.seedFrom(deckCam);
    const prev = camera.position.copy(deckCam).clone();
    let maxStep = 0;
    for (let i = 0; i < 120; i++) {
      rig.followSwimmer({ x: 4, y: 0, z: 0 }, DT, 0);
      if (i === 0) expect(camera.position.distanceTo(deckCam)).toBeLessThan(0.3);
      maxStep = Math.max(maxStep, camera.position.distanceTo(prev)); prev.copy(camera.position);
    }
    expect(maxStep).toBeLessThan(0.3);
    expect(rig.swimState).toBe('deck');
  });

  it('carries the shared state ship → swim → ship', () => {
    expect(swimStateFor('deck')).toBe('deck');
    expect(swimStateFor('overview')).toBe('overview');
    expect(swimStateFor('gameplay')).toBe('gameplay');
    expect(shipStateFor('deck', true)).toBe('deck');
    expect(shipStateFor('deck', false)).toBe('gameplay');
    expect(shipStateFor('overview', false)).toBe('overview');
    expect(shipStateFor('gameplay', true)).toBe('gameplay');
    // Changed while swimming → the ship view comes back in that state at its default framing.
    const { rig } = newRig();
    const ship = { x: 0, z: 0, heading: 0, length: 20 };
    rig.follow(ship, 1, 0);
    rig.setSwimState(swimStateFor(rig.state));
    rig.followSwimmer({ x: 6, y: 0, z: 0 }, DT, 0);
    expect(rig.swimState).toBe('overview');
    rig.setSwimState(nextCameraState(rig.swimState, true));
    rig.setState(shipStateFor(rig.swimState, false) as 'gameplay');
    rig.follow(ship, DT, 0);
    expect(rig.state).toBe('gameplay');
  });
});

describe('swim camera yaw alignment', () => {
  /** Swim with constant camera-relative input; velocity responds to the input with a 0.3 s lag (like the server). */
  const simulate = (fwd: number, right: number, frame: (rig: CameraRig) => { x: number; z: number }, sec = 30) => {
    const { camera, rig } = newRig();
    rig.setSwimState('gameplay');
    const p = { x: 0, y: 0, z: 0 }, v = { x: 0, z: 0 };
    rig.followSwimmer(p, 1, 0, 0);
    for (let i = 0; i < 60; i++) rig.followSwimmer(p, DT, 0);
    const dirs: number[] = [], yaws: number[] = [];
    for (let i = 0; i < sec * 60; i++) {
      const w = swimWorldVector(fwd, right, frame(rig));
      v.x += (w.dx * 3 - v.x) * (1 - Math.exp(-DT / 0.3)); v.z += (w.dz * 3 - v.z) * (1 - Math.exp(-DT / 0.3));
      p.x += v.x * DT; p.z += v.z * DT;
      rig.followSwimmer(p, DT, 0, undefined, undefined, { steering: true });
      dirs.push(Math.atan2(v.x, v.z)); yaws.push(yawOf(camera, rig.focus));
    }
    const n = dirs.length;
    return {
      /** Travel direction change over the last 20 s (rad): ~0 = straight line, large = circling. */
      turn: Math.abs(wrap(dirs[n - 1]! - dirs[n - 1 - 20 * 60]!)),
      /** Camera yaw change over the final 5 s. */
      yawDrift: Math.abs(wrap(yaws[n - 1]! - yaws[n - 1 - 5 * 60]!)),
      /** Camera angle off "behind the direction of travel" at the end. */
      behind: Math.abs(wrap(yaws[n - 1]! - (dirs[n - 1]! + Math.PI))),
    };
  };

  it('pure strafe (D) and diagonal (W+D) swim straight; the camera settles behind the travel', () => {
    for (const [f, r] of [[0, 1], [1, 1], [0, -1], [0.7, -0.4]] as const) {
      const res = simulate(f, r, rig => rig.inputForwardXZ());
      expect(res.turn).toBeLessThan(0.02);
      expect(res.yawDrift).toBeLessThan(0.02);
      expect(res.behind).toBeLessThan(0.1);
    }
  });

  it('forward (W) stays put and swimming back toward the camera (S) does not whip it round', () => {
    const w = simulate(1, 0, rig => rig.inputForwardXZ());
    expect(w.turn).toBeLessThan(0.01);
    expect(w.behind).toBeLessThan(0.05);
    const s = simulate(-1, 0, rig => rig.inputForwardXZ());
    expect(s.turn).toBeLessThan(0.01);
    expect(s.yawDrift).toBeLessThan(0.01);
  });

  it('negative control: with the rendered camera as the input frame the same alignment spirals', () => {
    const res = simulate(0, 1, rig => rig.forwardXZ());
    expect(res.turn).toBeGreaterThan(1);
  });
});
