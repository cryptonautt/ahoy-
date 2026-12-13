// The drawn shark path (rules/shark.ts sharkPose): approach, uneven circling, charge and strafing bites.
import { describe, expect, it } from 'vitest';
import { SHARK, sharkBitesBy, sharkPose, sharkSnout, type SharkPublic } from './shark.js';

const CIRCLE = SHARK.attackSec - SHARK.warnSec;
/** One pose per frame across the whole encounter (circling → attack), 60 fps. */
function frames(seed: number, attackFor = 6): { t: number; s: SharkPublic }[] {
  const out: { t: number; s: SharkPublic }[] = [];
  for (let t = 0; t < CIRCLE + attackFor; t += 1 / 60) {
    out.push({ t, s: t < CIRCLE ? { stage: 'circling', sec: t, seed } : { stage: 'attack', sec: t - CIRCLE, seed } });
  }
  return out;
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe('shark movement', () => {
  for (const seed of [0.05, 0.31, 0.62, 0.97]) {
    it(`moves continuously and never slides sideways (seed ${seed})`, () => {
      let prev: ReturnType<typeof sharkPose> | null = null;
      for (const { s } of frames(seed)) {
        const p = sharkPose(s);
        if (prev) {
          const step = Math.hypot(p.dx - prev.dx, p.dz - prev.dz);
          expect(step).toBeLessThan(13 / 60); // under 13 m/s even at the strike (a great white bursts at ~11-15)
          expect(Math.abs(p.y - prev.y)).toBeLessThan(0.12);
          // Swimming (not once it has hold of the swimmer and thrashes round its head).
          const holding = s.stage === 'attack' && s.sec > SHARK.chargeSec;
          if (step > 0.02 && !holding) {
            // Travel direction matches the body's heading (no crab-walking).
            const travel = Math.atan2(p.dx - prev.dx, p.dz - prev.dz);
            expect(Math.abs(wrap(travel - p.heading))).toBeLessThan(0.35);
          }
          // Turns are rates, not snaps.
          expect(Math.abs(wrap(p.heading - prev.heading))).toBeLessThan(0.45);
        }
        prev = p;
      }
    });
  }

  it('approaches from far and deep instead of appearing beside the swimmer, and is not a fixed circle', () => {
    const seed = 0.44;
    const d = (sec: number) => { const p = sharkPose({ stage: 'circling', sec, seed }); return Math.hypot(p.dx, p.dz); };
    expect(d(0)).toBeGreaterThan(40);
    expect(sharkPose({ stage: 'circling', sec: 0, seed }).y).toBeLessThan(-2.5);
    expect(sharkPose({ stage: 'circling', sec: SHARK.approachSec, seed }).y).toBeGreaterThan(-0.6); // fin up
    const radii: number[] = [];
    for (let t = SHARK.approachSec; t < CIRCLE; t += 0.25) radii.push(d(t));
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(8);
    expect(Math.min(...radii)).toBeLessThan(6); // the close investigating pass
    // Different sharks swim different paths.
    const other = sharkPose({ stage: 'circling', sec: 10, seed: 0.9 }), mine = sharkPose({ stage: 'circling', sec: 10, seed });
    expect(Math.hypot(other.dx - mine.dx, other.dz - mine.dz)).toBeGreaterThan(1);
  });

  it('strikes with the snout on the swimmer exactly when the server lands each bite', () => {
    for (const seed of [0.12, 0.5, 0.88]) {
      for (let k = 0; k < 4; k++) {
        const sec = SHARK.chargeSec + k * SHARK.biteEverySec;
        expect(sharkBitesBy(sec)).toBe(k + 1);
        const p = sharkPose({ stage: 'attack', sec, seed });
        const n = sharkSnout(p);
        expect(Math.hypot(n.x, n.z)).toBeLessThan(0.4);
        expect(p.jaw).toBeGreaterThan(0.9);
        expect(p.y).toBeGreaterThan(-0.3); // head heaves out of the water
        // Between bites it keeps hold and shakes: snout still on the swimmer, jaws clamped, head back under.
        const mid = sharkPose({ stage: 'attack', sec: sec + SHARK.biteEverySec / 2, seed });
        expect(Math.hypot(sharkSnout(mid).x, sharkSnout(mid).z)).toBeLessThan(0.4);
        expect(mid.jaw).toBeLessThan(0.5);
        expect(mid.y).toBeLessThan(-0.5);
      }
    }
  });

  it('is big: a great white of believable size', () => {
    expect(SHARK.length).toBeGreaterThanOrEqual(4.5);
    expect(SHARK.length).toBeLessThanOrEqual(6);
  });
});
