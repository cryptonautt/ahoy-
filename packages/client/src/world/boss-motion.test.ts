import { describe, expect, it } from 'vitest';
import { BossFollower, HitFlash, SNAP_DIST, ahead, arcPoint, tookHit, walkBlend, walkRate } from './boss-motion';

const run = (f: BossFollower, secs: number, dt = 1 / 60): void => { for (let t = 0; t < secs; t += dt) f.update(dt); };

describe('BossFollower', () => {
  it('snaps on the first message and on a jump over 12 m, glides otherwise', () => {
    const f = new BossFollower();
    expect(f.feed({ x: 10, z: 5 })).toBe(true); expect([f.x, f.z]).toEqual([10, 5]);
    expect(f.feed({ x: 12, z: 5 })).toBe(false); f.update(1 / 60); expect(f.x).toBeGreaterThan(10); expect(f.x).toBeLessThan(12);
    expect(f.feed({ x: 10 + SNAP_DIST + 5, z: 5 })).toBe(true); expect(f.x).toBe(27);
  });
  it('a steady walk at 5 Hz updates tracks smoothly with no teleport and no lag', () => {
    const f = new BossFollower(); f.feed({ x: 0, z: 0, event: { t: 'pos', yaw: Math.PI / 2, speed: 4 } });
    let prev = f.x, maxStep = 0, x = 0;
    for (let i = 1; i <= 300; i++) {
      const t = i / 60;
      if (i % 12 === 0) { x = 4 * t; f.feed({ x, z: 0, event: { t: 'pos', yaw: Math.PI / 2, speed: 4 } }); }
      f.update(1 / 60); maxStep = Math.max(maxStep, Math.abs(f.x - prev)); prev = f.x;
    }
    expect(maxStep).toBeLessThan(4 / 60 * 1.6); expect(Math.abs(f.x - 4 * 5)).toBeLessThan(0.8); expect(f.speed).toBeGreaterThan(3); expect(f.yaw).toBeCloseTo(Math.PI / 2, 2);
  });
  it('stops when updates stop (stale speed), speed decays to 0', () => {
    const f = new BossFollower(); f.feed({ x: 0, z: 0, event: { t: 'pos', yaw: 0, speed: 3 } }); run(f, 0.3); f.feed({ x: 1, z: 1, event: null }); run(f, 3);
    expect(f.speed).toBe(0); expect(Math.hypot(f.x - 1, f.z - 1)).toBeLessThan(0.05);
  });
  it('turns the short way and never faster than the rate; ignores non-finite input', () => {
    const f = new BossFollower(); f.feed({ x: 0, z: 0 }); f.feed({ x: 0, z: 0, event: { t: 'pos', yaw: -3, speed: 0 } }); f.yaw = 3;
    f.update(0.05, 2); expect(f.yaw).toBeGreaterThan(3); // wraps through pi
    f.feed({ x: NaN, z: 1 }); expect(Number.isFinite(f.x)).toBe(true);
  });
  it('telegraph yaw is taken as the heading', () => {
    const f = new BossFollower(); f.feed({ x: 0, z: 0 }); f.feed({ x: 0, z: 0, event: { t: 'telegraph', yaw: 1.2 } }); run(f, 2); expect(f.yaw).toBeCloseTo(1.2, 2);
  });
});
describe('helpers', () => {
  it('HitFlash is a short 0.12 s pulse', () => {
    const h = new HitFlash(); expect(h.update(0.05)).toBe(0); h.trigger(); const a = h.update(0.03); expect(a).toBeGreaterThan(0.9); expect(h.update(0.05)).toBeGreaterThan(0); expect(h.update(0.1)).toBe(0); expect(h.active).toBe(false);
  });
  it('tookHit only on a drop while alive', () => { expect(tookHit(100, 90, 100)).toBe(true); expect(tookHit(100, 100, 100)).toBe(false); expect(tookHit(10, 0, 100)).toBe(false); });
  it('walk blend and rate are bounded', () => { expect(walkBlend(0)).toBe(0); expect(walkBlend(10)).toBe(1); expect(walkRate(0, 2)).toBe(0.5); expect(walkRate(99, 2)).toBe(1.8); });
  it('ahead follows yaw (0 = +Z) and arcPoint peaks mid-way', () => {
    expect(ahead(0, 0, 0, 2).z).toBeCloseTo(2); expect(ahead(0, 0, Math.PI / 2, 2).x).toBeCloseTo(2);
    expect(arcPoint([0, 0, 0], [0, 0, 10], 0.5, 6)[1]).toBeCloseTo(6); expect(arcPoint([0, 1, 0], [0, 0, 10], 1, 6)[1]).toBeCloseTo(0);
  });
});
