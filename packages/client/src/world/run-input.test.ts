import { describe, expect, it } from 'vitest';
import { LAND, MOTION, newWalker, stepRunner } from '@ahoy/shared';
import { RUN_ENTER, RUN_EXIT } from './characters/locomotion';
import { runWeight } from './characters/gait-retarget';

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
});
