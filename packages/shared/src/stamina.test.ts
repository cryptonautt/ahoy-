import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LAND } from './land.js';
import { STAMINA, canSprint, cargoSpeedFactor, hungerRegenMult, newWalker, stepStamina, stepWalker, type WalkerState } from './stamina.js';

const run = (w: WalkerState, secs: number, input: Parameters<typeof stepStamina>[2], dt = 0.05) => { for (let t = 0; t < secs - 1e-9; t += dt) w = stepStamina(w, dt, input); return w; };

describe('running is free', () => {
  it('sprinting never tires you: stamina stays full, nobody is winded, uphill or not', () => {
    expect(STAMINA.drainPerSec).toBe(0);
    let w = newWalker();
    for (let i = 0; i < 400; i++) w = stepWalker(w, 0.05, { dx: 0, dz: 1, wantSprint: true, grade: 0.5 }).state;
    expect(w.stamina).toBe(STAMINA.max); expect(w.winded).toBe(false);
    expect(w.speed).toBeCloseTo(LAND.sprintSpeed, 1);        // and it is still a real sprint after 20 s
  });
});

// The drain machinery stays in place (a cost can be put back by setting the two numbers); these tests run it with a cost set.
describe('stamina (with a drain set)', () => {
  const saved = { drainPerSec: STAMINA.drainPerSec, uphillDrain: STAMINA.uphillDrain };
  beforeEach(() => { Object.assign(STAMINA, { drainPerSec: 18, uphillDrain: 1.5 }); });
  afterEach(() => { Object.assign(STAMINA, saved); });
  it('drains about 18/s while sprinting and regenerates after the 0.8 s delay', () => {
    let w = run(newWalker(), 1, { sprinting: true, moving: true });
    expect(w.stamina).toBeCloseTo(100 - 18, 0);
    w = run(w, 0.8, { sprinting: false, moving: false });
    expect(w.stamina).toBeLessThan(84); // still waiting (at most one step of regen)
    w = run(w, 1, { sprinting: false, moving: false });
    expect(w.stamina).toBeGreaterThan(82 + 17); // standing: 20/s
    const v = run({ ...w, stamina: 50, delay: 0 }, 1, { sprinting: false, moving: true });
    expect(v.stamina).toBeCloseTo(60, 0); // walking: 10/s
  });
  it('uphill drains faster', () => {
    const flat = run(newWalker(), 1, { sprinting: true, moving: true, grade: 0 });
    const hill = run(newWalker(), 1, { sprinting: true, moving: true, grade: 0.7 });
    expect(hill.stamina).toBeLessThan(flat.stamina - 10);
  });
  it('winds at 0 and only recovers above 25 (hysteresis); no sprint while winded', () => {
    let w = run(newWalker(), 5.6, { sprinting: true, moving: true });
    expect(w.winded).toBe(true); expect(w.stamina).toBeLessThan(2); expect(canSprint(w)).toBe(false);
    w = run(w, 1.5, { sprinting: false, moving: true }); // ~15 stamina: still winded
    expect(w.winded).toBe(true);
    w = run(w, 1.2, { sprinting: false, moving: true });
    expect(w.stamina).toBeGreaterThan(25); expect(w.winded).toBe(false); expect(canSprint(w)).toBe(true);
  });
  it('hunger slows regeneration and cargo slows top speed a few percent', () => {
    expect(hungerRegenMult(10)).toBe(1); expect(hungerRegenMult(70)).toBeLessThan(1); expect(hungerRegenMult(90)).toBeLessThan(hungerRegenMult(70));
    expect(cargoSpeedFactor(0)).toBe(1); expect(cargoSpeedFactor(100)).toBeCloseTo(1 - STAMINA.cargoSlowMax, 5);
  });
});

describe('momentum', () => {
  const sim = (secs: number, dt: number, inputs: (t: number) => { dx: number; dz: number; sprint: boolean }, start = newWalker()) => {
    let w = start, x = 0, z = 0; const trace: { t: number; speed: number }[] = [];
    for (let i = 0; i < Math.round(secs / dt); i++) {
      const t = i * dt, c = inputs(t);
      const r = stepWalker(w, dt, { dx: c.dx, dz: c.dz, wantSprint: c.sprint });
      w = r.state; x += r.dx; z += r.dz; trace.push({ t: t + dt, speed: w.speed });
    }
    return { w, x, z, trace };
  };
  it('reaches walk speed in ~0.15 s, sprint ~0.45 s later, and stops in ~0.12 s', () => {
    const a = sim(0.15, 0.01, () => ({ dx: 0, dz: 1, sprint: false }));
    expect(a.w.speed).toBeCloseTo(LAND.walkSpeed, 1);
    const b = sim(0.6, 0.01, () => ({ dx: 0, dz: 1, sprint: true }));
    expect(b.w.speed).toBeCloseTo(LAND.sprintSpeed, 1);
    expect(sim(0.4, 0.01, () => ({ dx: 0, dz: 1, sprint: true })).w.speed).toBeLessThan(LAND.sprintSpeed);
    const c = sim(0.13, 0.01, () => ({ dx: 0, dz: 0, sprint: false }), { ...newWalker(), speed: LAND.walkSpeed, hz: 1 });
    expect(c.w.speed).toBe(0);
  });
  it('a full-sprint reversal turns around in about a quarter second', () => {
    const w0: WalkerState = { ...newWalker(), speed: LAND.sprintSpeed, hx: 0, hz: 1 };
    let w = w0, t = 0;
    while (t < 1 && w.hz > 0.9 * -1) { w = stepWalker(w, 0.01, { dx: 0, dz: -1, wantSprint: true }).state; t += 0.01; if (w.hz < -0.99) break; }
    expect(t).toBeGreaterThan(0.2); expect(t).toBeLessThan(0.32);
  });
  it('server (20 Hz) and client (60 Hz / uneven) agree within 5 cm after 8 s with a stop and a winded stretch', () => {
    const script = (t: number) => (t < 0.5 ? { dx: 0, dz: 0, sprint: false } : t < 6.5 ? { dx: 0, dz: 1, sprint: true } : t < 7 ? { dx: 0, dz: 0, sprint: true } : { dx: 0.6, dz: 0.8, sprint: true });
    const server = sim(8, 0.05, script), client = sim(8, 1 / 60, script);
    expect(server.w.winded).toBe(client.w.winded);
    expect(Math.hypot(server.x - client.x, server.z - client.z)).toBeLessThan(0.05);
    expect(server.w.stamina).toBeCloseTo(client.w.stamina, 0);
  });
});
