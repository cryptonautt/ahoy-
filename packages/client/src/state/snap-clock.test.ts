import { describe, expect, it } from 'vitest';
import { bracket, SNAP_CLOCK, SnapshotClock } from './snap-clock';

/** Deterministic pseudo-random jitter in [0, 1). */
function rng(seed: number) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }

describe('SnapshotClock', () => {
  it('render time advances smoothly at ~real-time speed despite jittered arrivals', () => {
    const clock = new SnapshotClock(100);
    const r = rng(7);
    const latency = 80, jitter = 60;
    const arrivals: { at: number; st: number }[] = [];
    for (let i = 0; i < 200; i++) arrivals.push({ st: 1_000_000 + i * 100, at: 5000 + i * 100 + latency + r() * jitter });
    arrivals.sort((a, b) => a.at - b.at);
    let k = 0, prevR = -Infinity, prevNow = 0;
    const history: { serverTime: number }[] = [];
    let missing = 0;
    for (let now = 5000; now < 5000 + 199 * 100; now += 16) {
      while (k < arrivals.length && arrivals[k].at <= now) {
        const a = arrivals[k++];
        if (!history.length || a.st > history[history.length - 1].serverTime) { history.push({ serverTime: a.st }); clock.observe(a.st, a.at); }
      }
      if (!clock.synced) continue;
      const rt = clock.renderTime(now);
      if (prevR > -Infinity && now > 8000) {
        const speed = (rt - prevR) / (now - prevNow);
        // Never steps or runs backwards: within the slew band of real time.
        expect(speed).toBeGreaterThanOrEqual(1 - SNAP_CLOCK.slew - 1e-9);
        expect(speed).toBeLessThanOrEqual(1 + SNAP_CLOCK.slew + 1e-9);
        // The snapshot after the render point has nearly always arrived (no extrapolation).
        if (rt > history[history.length - 1].serverTime) missing++;
      }
      prevR = rt; prevNow = now;
    }
    expect(missing).toBeLessThan(20); // < ~2 % of ~740 frames
  });

  it('serverNow tracks the newest snapshot time without stepping', () => {
    const clock = new SnapshotClock(100);
    clock.observe(10_000, 500);
    expect(clock.serverNow(500)).toBe(10_000);
    expect(clock.serverNow(550)).toBe(10_050);
    clock.observe(10_100, 640); // 40 ms early: converge at ≤ 6 %
    const a = clock.serverNow(640);
    expect(a).toBeGreaterThanOrEqual(10_140 - 1e-9);
    expect(a).toBeLessThanOrEqual(10_140 + 0.06 * 90 + 1e-9);
  });

  it('resyncs instead of crawling after a huge jump', () => {
    const clock = new SnapshotClock(100);
    clock.observe(10_000, 500);
    clock.renderTime(500);
    clock.reset();
    clock.observe(90_000, 700);
    expect(clock.serverNow(700)).toBe(90_000);
  });
});

describe('bracket', () => {
  const h = [{ serverTime: 0 }, { serverTime: 100 }, { serverTime: 200 }, { serverTime: 300 }];
  it('picks the pair around the render time', () => {
    const b = bracket(h, 150)!;
    expect(b.prev!.serverTime).toBe(100); expect(b.cur.serverTime).toBe(200); expect(b.alpha).toBeCloseTo(0.5);
  });
  it('extrapolates a little past the newest, then holds', () => {
    expect(bracket(h, 350)!.alpha).toBeCloseTo(1.5);
    expect(bracket(h, 900)!.alpha).toBeCloseTo(1 + SNAP_CLOCK.maxExtrapolateMs / 100);
  });
  it('clamps before the oldest and handles one snapshot', () => {
    expect(bracket(h, -50)!.alpha).toBe(0);
    expect(bracket([{ serverTime: 5 }], 0)).toMatchObject({ prev: null, alpha: 1 });
    expect(bracket([], 0)).toBeNull();
  });
});
