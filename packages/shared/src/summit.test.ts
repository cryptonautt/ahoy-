import { describe, expect, it } from 'vitest';
import { allCaves, caveById, validateCaves } from './caves.js';
import { ISLANDS, groundY } from './islands.js';
import { ALTAR_CAVE_ID } from './whisper-lair.js';
import { SUMMIT_PLAZA, inSummitPlaza, summitColonnade, summitOf } from './summit.js';
import { ALTAR_RING_KINDS } from './cave-features.js';

const def = ISLANDS.find(i => i.id === 'rumour_rock')!;

describe('the Hollow Altar (boss cave at the summit of Whisper Steps)', () => {
  const cave = caveById(ALTAR_CAVE_ID)!;
  it('exists, is always shown, is named, and passes validation', () => {
    expect(cave).toBeTruthy();
    expect(cave.name).toBe('The Hollow Altar');
    expect(cave.hidden).toBe(false);
    expect(validateCaves()).toEqual([]);
  });
  it('has its entrance at the summit, on a level plaza', () => {
    const s = summitOf(def)!;
    expect(Math.hypot(cave.x - s.x, cave.z - s.z)).toBeLessThan(2);
    expect(Math.hypot(s.x - def.x, s.z - def.z)).toBeLessThan(def.radius * 0.2);
    const y0 = groundY(cave.x, cave.z);
    for (let a = 0; a < 6.28; a += 0.5) for (const r of [4, 9, SUMMIT_PLAZA.r - 2]) {
      const x = cave.x + Math.cos(a) * r, z = cave.z + Math.sin(a) * r;
      if (inSummitPlaza(def, x, z, 0)) expect(Math.abs(groundY(x, z) - y0)).toBeLessThan(0.6);
    }
  });
  it('has the biggest mouth of any cave', () => {
    for (const o of allCaves()) if (o.id !== cave.id) { expect(cave.mouth.halfW).toBeGreaterThan(o.mouth.halfW); expect(cave.mouth.height).toBeGreaterThan(o.mouth.height); }
  });
  it('has an altar-style arena chamber with the whole ring of pillars', () => {
    expect(cave.arena?.style).toBe('altar');
    const a = cave.arena!;
    expect(a.r).toBeGreaterThanOrEqual(30);
    // the ring: 8 solid columns near ring radius 27, and nothing solid in the centre disc
    const ring = cave.colliders.filter(o => Math.abs(Math.hypot(o.x - a.x, o.z - a.z) - 27) < 1.5 && o.r > 1.2);
    expect(ring.length).toBeGreaterThanOrEqual(8);
    expect(cave.colliders.some(o => o.r > 0.3 && Math.hypot(o.x - a.x, o.z - a.z) < a.r * 0.3)).toBe(false);
    expect(ALTAR_RING_KINDS.length).toBe(8);
  });
  it('has columns along the way up and none elsewhere', () => {
    expect(summitColonnade(def).length).toBeGreaterThanOrEqual(8);
    expect(summitColonnade(ISLANDS.find(i => i.id !== 'rumour_rock')!)).toEqual([]);
  });
});
