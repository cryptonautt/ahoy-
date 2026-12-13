import { describe, expect, it } from 'vitest';
import { LAND, MOTION, newWalker, stepRunner } from '@ahoy/shared';
import { RUN_ENTER, RUN_EXIT } from './characters/locomotion';
import { runWeight } from './characters/gait-retarget';
import { STICK_RUN_BEYOND, stickRunning } from './input';

describe('walking is a walk, running is a run', () => {
  it('the default ashore walking speed stays in the walk cycle, sprint is in the run cycle', () => {
    expect(LAND.walkSpeed).toBeLessThanOrEqual(RUN_EXIT);
    expect(LAND.sprintSpeed).toBeGreaterThan(RUN_ENTER);
    expect(runWeight(LAND.walkSpeed)).toBe(0);
    expect(runWeight(LAND.sprintSpeed)).toBe(1);
  });
  it('a walker who is not sprinting never exceeds walking speed', () => {
    let w = newWalker();
    for (let i = 0; i < 200; i++) w = stepRunner(w, 0.01, { dx: 0, dz: 1, wantSprint: false }).state;
    expect(w.speed).toBeLessThanOrEqual(LAND.walkSpeed + 1e-6);
    expect(MOTION.sprintAccelSec).toBeGreaterThan(0);
  });
  it('the stick circle walks; only dragging well past its edge runs, with slack to hold it', () => {
    const W = 120;                                   // stick width in px: the circle's radius is 60
    expect(stickRunning(0, W, false)).toBe(false);
    expect(stickRunning(0.4 * W, W, false)).toBe(false);   // the knob's own limit: still walking
    expect(stickRunning(0.5 * W, W, false)).toBe(false);   // right on the circle's edge: walking
    expect(stickRunning(0.5 * W + 0.1 * W, W, false)).toBe(false);   // a little past: still walking
    expect(stickRunning((0.5 + STICK_RUN_BEYOND.enter) * W, W, false)).toBe(true);   // well past: run
    expect(stickRunning((0.5 + STICK_RUN_BEYOND.enter - 0.05) * W, W, true)).toBe(true);   // holds the run a little inside the start line
    expect(stickRunning((0.5 + STICK_RUN_BEYOND.exit - 0.02) * W, W, true)).toBe(false);   // back near the circle: walking again
    expect(STICK_RUN_BEYOND.enter).toBeGreaterThan(STICK_RUN_BEYOND.exit);
    expect(stickRunning(500, 0, false)).toBe(false);
  });
});
