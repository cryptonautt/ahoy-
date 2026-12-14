import { describe, expect, it } from 'vitest';
import { MOONFANG_CAVE_ID, ISLANDS, caveById, caveDepth } from '@ahoy/shared';
import { CAVE_WOLF_COUNTS, CaveWolfBrain, caveWolfSlots, wolfNodes } from './cave-wolf-plan';
import { WOLF_ISLAND, wolfHome, wolfSlots } from './wolf-plan';
import { islandTerrain } from './tiger-plan';

const cave = caveById(MOONFANG_CAVE_ID)!, cove = ISLANDS.find(i => i.id === WOLF_ISLAND)!;

describe('the pack outside the cave', () => {
  it('lives in front of the boss cave\'s mouth, on legal ground, leader first', () => {
    const t = islandTerrain(cove), home = wolfHome(cove, t);
    expect(home).not.toBeNull();
    expect(Math.hypot(home!.x - cave.outside.x, home!.z - cave.outside.z)).toBeLessThan(40);
    const slots = wolfSlots(cove, 4, t, 2);
    expect(slots.length).toBe(6); expect(slots[0]).toMatchObject({ x: home!.x, z: home!.z, kind: 'alpha', index: 0 });
    for (const s of slots) expect(Math.hypot(s.x - cave.outside.x, s.z - cave.outside.z), `wolf ${s.index}`).toBeLessThan(55);
  });
});

describe('the wolves inside the cave', () => {
  it('use open chambers of the way in, far from the arena, and every wolf stands on open floor', () => {
    const nodes = wolfNodes(cave); expect(nodes.length).toBeGreaterThanOrEqual(2);
    for (const n of nodes) { expect(cave.nodes[n]!.r).toBeGreaterThanOrEqual(6); expect(Math.hypot(cave.nodes[n]!.x - cave.arena!.x, cave.nodes[n]!.z - cave.arena!.z)).toBeGreaterThan(cave.arena!.r + 40); }
    for (const q of ['low', 'medium', 'high'] as const) {
      const slots = caveWolfSlots(cave, q); expect(slots).toHaveLength(CAVE_WOLF_COUNTS[q]);
      for (const s of slots) expect(caveDepth(cave, s.x, s.z).d, `${q} wolf ${s.index}`).toBeGreaterThan(1);
      expect(slots.some(s => s.kind === 'alpha')).toBe(true); expect(slots.some(s => s.kind === 'lesser')).toBe(true);
    }
    expect(caveWolfSlots(cave, 'high')).toEqual(caveWolfSlots(cave, 'high'));
  });
  it('they wander, rest, back away from a player who comes close and never leave open floor', () => {
    const slot = caveWolfSlots(cave, 'high')[1]!, b = new CaveWolfBrain(cave, slot, 77), ok = (x: number, z: number, r: number) => caveDepth(cave, x, z).d >= r;
    let moved = 0, rested = 0, off = 0;
    for (let s = 0; s < 400; s += 0.1) { b.step(0.1, null, ok); if (b.speed > 0.1) moved++; else rested++; if (!ok(b.x, b.z, 0.3)) off++; }
    expect(moved).toBeGreaterThan(100); expect(rested).toBeGreaterThan(100); expect(off).toBe(0);
    const p = { x: b.x + 4, z: b.z }, before = Math.hypot(p.x - b.x, p.z - b.z);
    for (let s = 0; s < 2; s += 0.1) b.step(0.1, p, ok);
    expect(b.mode).toBe('flee'); expect(Math.hypot(p.x - b.x, p.z - b.z)).toBeGreaterThanOrEqual(before - 0.01);
  });
});
