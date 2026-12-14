import { describe, expect, it } from 'vitest';
import { ISLANDS, groundY, islandRel, LAND_MIN } from './islands.js';
import { islandLayout, pushOutOfStructures } from './settlements.js';
import { GORILLA_KING_ID, GORILLA_KING_NAME, PIT_ARENA_R, PIT_FLAT_R, PIT_RING_R, SALTWICK_ISLAND_ID, SALTWICK_LANDING_HINT, pitRing, pitSolids, saltwickPit } from './saltwick-pit.js';
import { allCaves } from './caves.js';

const def = ISLANDS.find(i => i.id === SALTWICK_ISLAND_ID)!;
const pit = saltwickPit();

describe('saltwick pit site', () => {
  it('has the contract ids and is deterministic', () => {
    expect(SALTWICK_ISLAND_ID).toBe('saltborn_cay');
    expect(GORILLA_KING_ID).toBe('boss_gorilla_king');
    expect(GORILLA_KING_NAME).toBe('Gorrak, the Mound King');
    expect(saltwickPit()).toEqual(pit);
    expect(pitRing().stones.length).toBe(pitRing().stones.length);
  });
  it('is inland, high and level', () => {
    const rel = islandRel(def, pit.x, pit.z);
    expect(rel).toBeGreaterThan(0.2); expect(rel).toBeLessThan(0.72);
    expect(pit.mound).toEqual({ x: pit.x, z: pit.z });
    for (let a = 0; a < 360; a += 15) for (const r of [0, 8, 16, PIT_ARENA_R, PIT_RING_R, PIT_FLAT_R - 1]) {
      const x = pit.x + Math.cos(a * Math.PI / 180) * r, z = pit.z + Math.sin(a * Math.PI / 180) * r;
      expect(groundY(x, z)).toBeCloseTo(pit.floorY, 6);
      expect(groundY(x, z)).toBeGreaterThan(LAND_MIN + 5);
    }
  });
  it('blends into the hill without cliffs', () => {
    let steepest = 0;
    for (let a = 0; a < 360; a += 10) for (let r = PIT_FLAT_R; r < PIT_FLAT_R + 30; r += 2) {
      const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
      steepest = Math.max(steepest, Math.abs(groundY(pit.x + c * (r + 2), pit.z + s * (r + 2)) - groundY(pit.x + c * r, pit.z + s * r)) / 2);
    }
    expect(steepest).toBeLessThan(0.75);
  });
  it('keeps clear of the village, camps, points of interest and cave mouths, and the village did not move', () => {
    const lay = islandLayout(def);
    expect(Math.hypot(lay.settlements[0]!.x - SALTWICK_LANDING_HINT.x, lay.settlements[0]!.z - SALTWICK_LANDING_HINT.z)).toBeLessThan(25);
    for (const s of lay.settlements) expect(Math.hypot(s.x - pit.x, s.z - pit.z)).toBeGreaterThan(s.radius + PIT_RING_R + 40);
    for (const p of lay.pois) expect(Math.hypot(p.x - pit.x, p.z - pit.z)).toBeGreaterThan(p.radius + PIT_RING_R + 8);
    for (const c of allCaves().filter(c => c.id.startsWith(SALTWICK_ISLAND_ID))) expect(Math.hypot(c.x - pit.x, c.z - pit.z)).toBeGreaterThan(PIT_RING_R + 40);
    for (const t of lay.trees) expect(Math.hypot(t.x - pit.x, t.z - pit.z)).toBeGreaterThan(PIT_RING_R + 5);
    for (const k of lay.rocks) expect(Math.hypot(k.x - pit.x, k.z - pit.z)).toBeGreaterThan(PIT_RING_R + 5);
  });
  it('gate faces the landing', () => {
    const toL = Math.atan2(SALTWICK_LANDING_HINT.x - pit.x, SALTWICK_LANDING_HINT.z - pit.z);
    expect(Math.abs(Math.atan2(Math.sin(toL - pit.yaw), Math.cos(toL - pit.yaw)))).toBeLessThan(0.1);
    expect(Math.hypot(pit.gate.x - pit.x, pit.gate.z - pit.z)).toBeCloseTo(PIT_RING_R, 6);
  });
});

describe('pit ring', () => {
  const ring = pitRing();
  const blockedAt = (x: number, z: number): boolean => pushOutOfStructures(x, z, 0.5).blocked;
  it('has megaliths of 3-6 m, shorter stones and fallen slabs', () => {
    const k = (n: string) => ring.stones.filter(s => s.kind === n);
    expect(k('megalith').length).toBeGreaterThan(10);
    for (const m of k('megalith')) { expect(m.h).toBeGreaterThanOrEqual(3); expect(m.h).toBeLessThanOrEqual(6); }
    expect(k('stub').length).toBeGreaterThan(3);
    expect(k('slab').length).toBeGreaterThan(2);
    expect(k('gatepost').length).toBe(2);
    for (const s of ring.stones) expect(s.r).toBeGreaterThan(0.9);
  });
  it('is closed all the way round except the gate and two gaps', () => {
    const open: number[] = [];
    const N = 1440;
    let prev = false;
    for (let i = 0; i < N; i++) {
      const a = 1 + (i / N) * Math.PI * 2, x = pit.x + Math.sin(pit.yaw + a) * PIT_RING_R, z = pit.z + Math.cos(pit.yaw + a) * PIT_RING_R;
      const free = !blockedAt(x, z);
      if (free && !prev) open.push(a);
      prev = free;
    }
    expect(open.length).toBe(3);
    expect(ring.openings.map(o => o.kind).sort()).toEqual(['gap', 'gap', 'gate']);
  });
  it('the gate is wide and the gaps narrow but walkable; the stones do not overlap', () => {
    const wide = (a: number): number => { let w = 0; for (let d = 0; d < 14; d += 0.1) { if (!blockedAt(pit.x + Math.sin(pit.yaw + a) * PIT_RING_R + Math.cos(pit.yaw + a) * d, pit.z + Math.cos(pit.yaw + a) * PIT_RING_R - Math.sin(pit.yaw + a) * d)) w += 0.1; else break; } return w; };
    expect(wide(0)).toBeGreaterThan(2.5);
    for (const o of ring.openings) expect(blockedAt(o.x, o.z)).toBe(false);
    const g = ring.openings.find(o => o.kind === 'gate')!;
    expect(g.width).toBeGreaterThanOrEqual(6.5);
    const s = ring.stones;
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) expect(Math.hypot(s[i]!.x - s[j]!.x, s[i]!.z - s[j]!.z)).toBeGreaterThan((s[i]!.r + s[j]!.r) * 0.97);
  });
  it('collides with the stones and the mound; the centre ring of the arena is walkable', () => {
    expect(pitSolids().length).toBe(ring.stones.length + 1);
    expect(blockedAt(pit.mound.x, pit.mound.z)).toBe(true);
    for (const s of ring.stones) expect(blockedAt(s.x, s.z)).toBe(true);
    for (let a = 0; a < 360; a += 10) expect(blockedAt(pit.x + Math.cos(a * Math.PI / 180) * 12, pit.z + Math.sin(a * Math.PI / 180) * 12)).toBe(false);
  });
  it('the gate is reachable on foot from the village through the gate, not through the ring', () => {
    // Flood fill on a 1.5 m grid with a 0.5 m body from the village to the mound's rim.
    const step = 3, key = (i: number, j: number): string => `${i},${j}`;
    const sx = Math.round(SALTWICK_LANDING_HINT.x / step), sz = Math.round(SALTWICK_LANDING_HINT.z / step);
    const seen = new Set<string>([key(sx, sz)]), q: [number, number][] = [[sx, sz]];
    const goalI = Math.round((pit.x + 10) / step), goalJ = Math.round((pit.z + 10) / step);
    let reached = false;
    while (q.length && !reached) {
      const [i, j] = q.pop()!;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di, nj = j + dj, k = key(ni, nj);
        if (seen.has(k)) continue;
        const x = ni * step, z = nj * step;
        if (x < Math.min(SALTWICK_LANDING_HINT.x, pit.x) - 70 || x > Math.max(SALTWICK_LANDING_HINT.x, pit.x) + 70 || z < Math.min(SALTWICK_LANDING_HINT.z, pit.z) - 70 || z > Math.max(SALTWICK_LANDING_HINT.z, pit.z) + 70 || groundY(x, z) < 0.5 || blockedAt(x, z)) continue;
        seen.add(k); q.push([ni, nj]);
        if (ni === goalI && nj === goalJ) reached = true;
      }
    }
    expect(reached).toBe(true);
  }, 120000);
});
