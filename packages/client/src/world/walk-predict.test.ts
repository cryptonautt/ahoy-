import { describe, expect, it } from 'vitest';
import { OwnWalkPredictor, WALK_PREDICT } from './walk-predict';

const free = (x: number, z: number) => ({ x, z });
const DT = 1 / 60;

describe('OwnWalkPredictor', () => {
  it('starts on the server position and moves the same frame a key is held (no round-trip wait)', () => {
    const p = new OwnWalkPredictor();
    p.step({ x: 0, z: 0 }, 0, { dx: 0, dz: 0, speed: 5 }, DT, free);
    const q = p.step({ x: 0, z: 0 }, 0, { dx: 0, dz: 1, speed: 5 }, DT, free);
    expect(q.z).toBeGreaterThan(0);
  });

  it('never outruns the server speed: steady walking tracks server + velocity x lead', () => {
    const p = new OwnWalkPredictor();
    const lead = 0.1;
    let sz = 0;
    for (let i = 0; i < 600; i++) { sz += 5 * DT; p.step({ x: 0, z: sz }, lead, { dx: 0, dz: 1, speed: 5 }, DT, free); }
    expect(p.z - sz).toBeCloseTo(5 * lead, 1);
  });

  it('settles onto the server position after stopping (no drift, no snap)', () => {
    const p = new OwnWalkPredictor();
    p.step({ x: 0, z: 0 }, 0, { dx: 0, dz: 0, speed: 5 }, DT, free);
    for (let i = 0; i < 6; i++) p.step({ x: 0, z: 0 }, 0.1, { dx: 0, dz: 1, speed: 5 }, DT, free);
    const moved = p.z;
    expect(moved).toBeGreaterThan(0);
    let prev = moved;
    for (let i = 0; i < 120; i++) { const q = p.step({ x: 0, z: 0.6 }, 0.1, { dx: 0, dz: 0, speed: 5 }, DT, free); expect(Math.abs(q.z - prev)).toBeLessThan(0.2); prev = q.z; }
    expect(p.z).toBeCloseTo(0.6, 2);
  });

  it('snaps when the server is far away (teleport / respawn / knock-back)', () => {
    const p = new OwnWalkPredictor();
    p.step({ x: 0, z: 0 }, 0, { dx: 0, dz: 0, speed: 5 }, DT, free);
    const q = p.step({ x: WALK_PREDICT.snapDist + 5, z: 0 }, 0, { dx: 0, dz: 0, speed: 5 }, DT, free);
    expect(q.x).toBe(WALK_PREDICT.snapDist + 5);
  });

  it('stays close to a server that holds the player still (blocker the client does not model)', () => {
    const p = new OwnWalkPredictor();
    p.step({ x: 0, z: 0 }, 0, { dx: 0, dz: 0, speed: 5 }, DT, free);
    for (let i = 0; i < 300; i++) p.step({ x: 0, z: 0 }, 0.1, { dx: 0, dz: 1, speed: 5 }, DT, free);
    expect(p.z).toBeLessThanOrEqual(5 * 0.1 + WALK_PREDICT.slack + 1e-9);
  });

  it('goes through the same solid push-out as the server', () => {
    const p = new OwnWalkPredictor();
    const wall = (x: number, z: number) => ({ x, z: Math.min(z, 1) });
    for (let i = 0; i < 120; i++) p.step({ x: 0, z: 1 }, 0.1, { dx: 0, dz: 1, speed: 5 }, DT, wall);
    expect(p.z).toBeLessThanOrEqual(1);
  });

  it('caps the lead so a stalled connection cannot fling the figure ahead', () => {
    const p = new OwnWalkPredictor();
    p.step({ x: 0, z: 0 }, 0, { dx: 0, dz: 0, speed: 5 }, DT, free);
    for (let i = 0; i < 300; i++) p.step({ x: 0, z: 0 }, 10, { dx: 0, dz: 1, speed: 5 }, DT, free);
    expect(p.z).toBeLessThanOrEqual(5 * WALK_PREDICT.maxLeadSec + WALK_PREDICT.slack + 1e-9);
  });
});
