import { afterEach, describe, expect, it } from 'vitest';
import { PLAYER_RADIUS, clearSolids, publishPlayer, publishSolid, pushOutOfAnimals, separateAnimal, setSolidClock, sidestep, solidCount, STALE_MS } from './animal-solids';

let t = 0;
const reset = (): void => { t = 0; setSolidClock(() => t); clearSolids(); };
afterEach(() => { setSolidClock(null); clearSolids(); });

describe('solid animals', () => {
  it('the player cannot enter an animal', () => {
    reset(); publishSolid('a', 10, 10, 0.8);
    const q = pushOutOfAnimals(10.3, 10, PLAYER_RADIUS);
    expect(Math.hypot(q.x - 10, q.z - 10)).toBeGreaterThanOrEqual(1.3 - 1e-6); expect(q.hit).toBe(true);
    expect(pushOutOfAnimals(20, 20, PLAYER_RADIUS).hit).toBe(false);
  });
  it('an animal is pushed out of the player, only onto legal ground', () => {
    reset(); publishPlayer(0, 0);
    const q = separateAnimal('b', 0.4, 0, 0.5, () => true);
    expect(q.pushed).toBe(true); expect(Math.hypot(q.x, q.z)).toBeGreaterThanOrEqual(1 - 1e-6);
    const stuck = separateAnimal('b', 0.4, 0, 0.5, () => false);
    expect(stuck.pushed).toBe(false); expect(stuck.x).toBe(0.4);
  });
  it('animals keep apart, and do not push themselves', () => {
    reset(); publishSolid('a', 0, 0, 0.5); publishSolid('b', 0.2, 0, 0.5);
    const q = separateAnimal('b', 0.2, 0, 0.5);
    expect(Math.hypot(q.x, q.z)).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(separateAnimal('a', 5, 5, 0.5).pushed).toBe(false);
    expect(sidestep('a', 0.9, 0, 0.5).x).toBeGreaterThanOrEqual(0.9);
  });
  it('a stale or hidden animal no longer blocks', () => {
    reset(); publishSolid('a', 0, 0, 1); expect(solidCount()).toBe(1);
    t += STALE_MS + 1; expect(solidCount()).toBe(0); expect(pushOutOfAnimals(0, 0, 0.5).hit).toBe(false);
  });
  it('dead centre does not divide by zero', () => {
    reset(); publishSolid('a', 3, 3, 1);
    const q = pushOutOfAnimals(3, 3, 0.5); expect(Number.isFinite(q.x) && Number.isFinite(q.z)).toBe(true);
  });
});
