import { describe, expect, it } from 'vitest';
import { NpcLoco, STAND_BELOW } from './npc-loco';
import { strideLength } from './locomotion';

const fig = () => { const f = { got: null as unknown, setLocomotion(l: unknown) { f.got = l; } }; return f; };

describe('NpcLoco: the reference walk for figures moved by something else', () => {
  it('advances the gait by distance: one cycle takes exactly one stride of ground, at any speed', () => {
    for (const v of [0.8, 1.4, 2.2, 4.5]) {
      const n = new NpcLoco(), f = fig(); let dist = 0, cycles = 0, prev = 0;
      for (let i = 0; i < 600; i++) {
        n.apply(f, dist, 0, 0, 0, v, 1 / 60); dist += v / 60;
        if (n.gait.phase < prev) cycles++; prev = n.gait.phase;
      }
      // after the speed filter settles, cycles * stride ≈ distance
      const stride = strideLength(v, 'walk', true);     // a figure driven by NpcLoco only ever walks
      expect(cycles * stride).toBeGreaterThan(dist * 0.85);
      expect(cycles * stride).toBeLessThan(dist * 1.1);
    }
  });
  it('stands still (no stepping) below the creeping speed, and resumes when it moves', () => {
    const n = new NpcLoco(), f = fig();
    for (let i = 0; i < 120; i++) n.apply(f, 0, 0, 0, 0, STAND_BELOW * 0.5, 1 / 60);
    expect(n.gait.phase).toBe(0); expect(n.state.speed).toBe(0);
    for (let i = 0; i < 120; i++) n.apply(f, 0, 0, 0, 0, 1.4, 1 / 60);
    expect(n.gait.phase).toBeGreaterThan(0);
  });
  it('hands the figure its record, and does nothing for a figure with no locomotion (an animal)', () => {
    const n = new NpcLoco(), f = fig();
    n.apply(f, 0, 0, 0, 0, 1.4, 1 / 60); expect(f.got).toBe(n.state);
    expect(() => n.apply({}, 0, 0, 0, 0, 1.4, 1 / 60)).not.toThrow();
  });
  it('a smaller figure walks in its own units: same ground speed, shorter legs, faster cadence', () => {
    const big = new NpcLoco(), kid = new NpcLoco(), f = fig();
    for (let i = 0; i < 240; i++) { big.apply(f, 0, 0, 0, 0, 1.4, 1 / 60, 1); kid.apply(f, 0, 0, 0, 0, 1.4, 1 / 60, 0.64); }
    expect(kid.state.speed).toBeCloseTo(1.4 / 0.64, 1); expect(kid.gait.phase).not.toBeCloseTo(big.gait.phase, 1);
  });
  it('turns the ground into foot heights relative to the root, in the root frame (yaw and scale applied)', () => {
    const slope = (x: number) => 0.5 * x;                      // rises along world +x
    const n = new NpcLoco((x) => slope(x)), f = fig();
    n.apply(f, 10, 0, slope(10), Math.PI / 2, 1, 1 / 60);       // facing +x: local +z points up the slope
    expect(n.state.groundAt!(0, 1)).toBeCloseTo(0.5, 5);
    expect(n.state.groundAt!(1, 0)).toBeCloseTo(0, 5);
    n.apply(f, 10, 0, slope(10), Math.PI / 2, 1, 1 / 60, 2);    // scale 2: one local metre is two world metres, in local units
    expect(n.state.groundAt!(0, 1)).toBeCloseTo(0.5, 5);
    expect(new NpcLoco().state.groundAt).toBeNull();
  });
  it('reset starts from a planted left foot', () => {
    const n = new NpcLoco(), f = fig();
    for (let i = 0; i < 60; i++) n.apply(f, 0, 0, 0, 0, 1.4, 1 / 60);
    n.reset(); expect(n.gait.phase).toBe(0);
  });
});

describe('only the player runs', () => {
  it('a figure driven by NpcLoco always shows the walk cycle, however fast it moves', () => {
    const n = new NpcLoco(), f = fig();
    for (let i = 0; i < 120; i++) n.apply(f, 0, 0, 0, 0, 7, 1 / 60);
    expect(n.state.walkOnly).toBe(true);
    expect(n.gait.walkOnly).toBe(true);
    expect(n.gait.stride).toBeCloseTo(strideLength(7, 'walk', true), 5);
    expect(n.gait.stride).toBeLessThan(strideLength(7));     // the run stride is longer: the walk stride must not be it
  });
});
