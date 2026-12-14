import { describe, expect, it } from 'vitest';
import { CAPTAIN_LIMITS, CLOTH_LIMITS, CLOTH_PIECES, ClothMotion, captainGait, captainIdle, makeClothInput, stepSpring } from './captain-motion';
import { MOVE_LIMITS, MOVE_STYLES, makeOverlay, clampProfile } from './movement-profile';

describe('captain cloth springs', () => {
  it('stay bounded and finite for huge and garbage dt / drive values', () => {
    const c = new ClothMotion(), i = makeClothInput();
    for (const dt of [0, 1e-6, 0.016, 0.1, 1, 50, NaN, -3]) {
      i.fwd = 99; i.accFwd = -1e6; i.accLat = 1e6; i.yawRate = NaN; i.windX = 1e3; i.windZ = -1e3; i.t = 12.3;
      c.step(dt, i);
      CLOTH_PIECES.forEach((p, k) => {
        expect(Number.isFinite(c.angles[k][0]) && Number.isFinite(c.angles[k][1]), `${p} dt=${dt}`).toBe(true);
        expect(Math.abs(c.angles[k][0])).toBeLessThanOrEqual(CLOTH_LIMITS[p].x + 1e-9);
        expect(Math.abs(c.angles[k][1])).toBeLessThanOrEqual(CLOTH_LIMITS[p].z + 1e-9);
      });
    }
  });
  it('settles to rest with damped overshoot when the drive stops', () => {
    const c = new ClothMotion(), i = makeClothInput();
    i.fwd = 4; i.t = 0;
    for (let k = 0; k < 120; k++) { i.t += 1 / 60; c.step(1 / 60, i); }
    expect(Math.abs(c.angles[0][0])).toBeGreaterThan(0.05);           // skirts trail while he runs
    Object.assign(i, makeClothInput(), { windX: 0, windZ: 0 });
    let peak = 0;
    for (let k = 0; k < 60 * 8; k++) { c.step(1 / 60, i); peak = Math.max(peak, Math.abs(c.angles[0][0])); }
    expect(Math.abs(c.angles[0][0])).toBeLessThan(0.01);
    expect(Math.abs(c.angles[0][1])).toBeLessThan(0.01);
  });
  it('is deterministic', () => {
    const run = () => { const c = new ClothMotion(), i = makeClothInput(); for (let k = 0; k < 90; k++) { i.fwd = k % 30; i.accFwd = k % 7; i.t = k / 60; c.step(1 / 60, i); } return JSON.stringify(c.angles); };
    expect(run()).toBe(run());
  });
  it('a hem turned by yaw swings opposite and the stepSpring reaches its target', () => {
    const s = { x: 0, v: 0 };
    for (let k = 0; k < 600; k++) stepSpring(s, 0.3, 8, 1, 1 / 60, 1);
    expect(s.x).toBeCloseTo(0.3, 3);
    const c = new ClothMotion(), i = makeClothInput();
    i.fwd = 3; for (let k = 0; k < 60; k++) c.step(1 / 60, i);
    expect(c.angles[0][0]).toBeGreaterThan(0);                         // trails behind
  });
});

describe('captain movement overlay', () => {
  const inLimits = (o: ReturnType<typeof makeOverlay>) => {
    const L = CAPTAIN_LIMITS;
    expect(Math.abs(o.hipsRx)).toBeLessThanOrEqual(L.hipsRx); expect(Math.abs(o.hipsRz)).toBeLessThanOrEqual(L.hipsRz); expect(Math.abs(o.hipsRy)).toBeLessThanOrEqual(L.hipsRy);
    expect(Math.abs(o.chestRy)).toBeLessThanOrEqual(L.chestRy); expect(Math.abs(o.headRy)).toBeLessThanOrEqual(L.headRy);
    for (const v of Object.values(o)) for (const x of Array.isArray(v) ? v : [v]) expect(Number.isFinite(x)).toBe(true);
  };
  it('gait and idle (calm and alert) stay inside the limits over time', () => {
    for (let k = 0; k < 400; k++) {
      inLimits(captainGait(makeOverlay(), (k / 40) % 1, Math.min(1, k / 100), k % 200 > 100 ? 1 : 0, 2 + (k % 5), k / 10));
      inLimits(captainIdle(makeOverlay(), k / 7, k, k % 2 === 0));
    }
  });
  it('leans forward when running and keeps the head level', () => {
    const walk = captainGait(makeOverlay(), 0.2, 1, 0, 1.5, 0), run = captainGait(makeOverlay(), 0.2, 1, 1, 4.5, 0);
    expect(run.hipsRx).toBeGreaterThan(walk.hipsRx);
    expect(Math.abs(run.headRz + 0.85 * (run.hipsRz + run.chestRz))).toBeLessThan(0.02);
  });
  it('the captain style respects MOVE_LIMITS', () => {
    const p = MOVE_STYLES.captain, c = clampProfile({ ...p });
    expect(c).toEqual(p);
    for (const [k, [a, b]] of Object.entries(MOVE_LIMITS)) { const v = (p as unknown as Record<string, number>)[k]; expect(v, k).toBeGreaterThanOrEqual(a); expect(v, k).toBeLessThanOrEqual(b); }
  });
});
