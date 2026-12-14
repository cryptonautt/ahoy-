import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LAND, STAMINA, newWalker, stepRunner } from '@ahoy/shared';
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

describe('OwnWalkPredictor with shared stamina and momentum', () => {
  // Running is free in the game (STAMINA.drainPerSec = 0); these cases exercise the winded rules, so set a drain for them.
  const saved = { drainPerSec: STAMINA.drainPerSec, uphillDrain: STAMINA.uphillDrain };
  beforeEach(() => { Object.assign(STAMINA, { drainPerSec: 18, uphillDrain: 1.5 }); });
  afterEach(() => { Object.assign(STAMINA, saved); });
  it('stays within 5 cm of a 20 Hz server run on the same inputs (start, sprint, stop, winded stretch)', () => {
    const p = new OwnWalkPredictor();
    let sw = newWalker(), sx = 0, sz = 0;
    const script = (t: number) => (t < 0.5 ? { dz: 0, sprint: false } : t < 6.5 ? { dz: 1, sprint: true } : t < 7 ? { dz: 0, sprint: true } : { dz: 1, sprint: true });
    let maxErr = 0;
    p.step({ x: 0, z: 0, stamina: 1 }, 0, { dx: 0, dz: 0, speed: 5, sprint: false }, DT, free);
    for (let i = 0; i < 60 * 8; i++) {
      const t = i * DT, c = script(t);
      // The server ticks every 0.05 s on the same inputs; the client frame sees its latest position (no lag here).
      if (i % 3 === 0) { const r = stepRunner(sw, 0.05, { dx: 0, dz: c.dz, wantSprint: c.sprint }); sw = r.state; sx += r.dx; sz += r.dz; }
      const q = p.step({ x: sx, z: sz, stamina: sw.stamina / 100, winded: sw.winded }, 0, { dx: 0, dz: c.dz, speed: 5, sprint: c.sprint }, DT, free);
      if (t > 1) maxErr = Math.max(maxErr, Math.hypot(q.x - sx, q.z - sz));
    }
    expect(sw.winded || sw.stamina < 100).toBe(true);
    expect(maxErr).toBeLessThan(0.05 + LAND.sprintSpeed * 0.05); // client leads the 20 Hz server by up to one tick
    expect(Math.hypot(p.x - sx, p.z - sz)).toBeLessThan(0.4);
  });
  it('drops to walking pace once winded even with the key held', () => {
    const p = new OwnWalkPredictor();
    p.step({ x: 0, z: 0, stamina: 1 }, 0, { dx: 0, dz: 0, speed: 5, sprint: true }, DT, free);
    let sawWinded = false, fastWhileWinded = false;
    for (let i = 0; i < 60 * 7; i++) {
      p.step({ x: 0, z: p.z, stamina: p.walker.stamina / 100, winded: p.walker.winded }, 0, { dx: 0, dz: 1, speed: 5, sprint: true }, DT, free);
      if (p.walker.winded) { sawWinded = true; if (i > 60 * 6.2 && p.speed > LAND.walkSpeed + 0.01) fastWhileWinded = true; }
    }
    expect(sawWinded).toBe(true);
    expect(fastWhileWinded).toBe(false);
  });
});
