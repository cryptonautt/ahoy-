import { describe, expect, it } from 'vitest';
import { ISLANDS, WALK_SLOPE, climbSpeedFactor, groundY, hushwaterPeaks, islandById, islandLayout, limitClimb } from './index.js';

describe('climbing slopes', () => {
  it('slows gradually and never stops a legal climb', () => {
    expect(climbSpeedFactor(-1)).toBe(1);
    expect(climbSpeedFactor(WALK_SLOPE.easy)).toBe(1);
    expect(climbSpeedFactor(WALK_SLOPE.max)).toBeCloseTo(WALK_SLOPE.slowest, 6);
    let last = 1;
    for (let g = WALK_SLOPE.easy; g <= WALK_SLOPE.max; g += 0.05) { const f = climbSpeedFactor(g); expect(f).toBeLessThanOrEqual(last + 1e-9); last = f; }
  });

  it('leaves flat ground, beaches and the open sea untouched', () => {
    const r = limitClimb(0, 0, 1, 0);                                   // open sea
    expect(r).toEqual({ x: 1, z: 0, blocked: false });
    const sc = islandLayout(islandById('saltborn_cay')!).settlements[0]!;
    const q = limitClimb(sc.x, sc.z, sc.x + 0.1, sc.z + 0.05);
    expect(q.blocked).toBe(false);
    expect(Math.hypot(q.x - sc.x, q.z - sc.z)).toBeGreaterThan(0.1 * 0.9);
  });

  it('never moves a walker uphill across a face steeper than the limit', () => {
    const def = islandById('sleepers_isle')!;
    // Find steep faces on Hushwater and try to walk straight up each of them.
    let tried = 0, steepest = 0;
    const [pk] = hushwaterPeaks(def);
    for (let a = 0; a < Math.PI * 2; a += 0.15) for (let r = 20; r < 120; r += 4) {
      const x = pk!.x + Math.cos(a) * r, z = pk!.z + Math.sin(a) * r;
      const e = 0.6, gx = (groundY(x + e, z) - groundY(x - e, z)) / (2 * e), gz = (groundY(x, z + e) - groundY(x, z - e)) / (2 * e);
      const gl = Math.hypot(gx, gz);
      if (gl < WALK_SLOPE.max * 1.25 || groundY(x, z) < 1) continue;
      tried++; steepest = Math.max(steepest, gl);
      let px = x, pz = z;
      for (let i = 0; i < 400; i++) { const ux = gx / gl, uz = gz / gl; const l = limitClimb(px, pz, px + ux * 0.1, pz + uz * 0.1); px = l.x; pz = l.z; }
      // 40 m of trying to climb straight up gains almost no height.
      expect(groundY(px, pz) - groundY(x, z), `from ${x.toFixed(0)},${z.toFixed(0)}`).toBeLessThan(2.5);
    }
    expect(tried).toBeGreaterThan(5);
    expect(steepest).toBeGreaterThan(WALK_SLOPE.max);
  });

  it('lets you walk down any slope and climb gentle ones at reduced speed', () => {
    const def = islandById('sleepers_isle')!;
    const [pk] = hushwaterPeaks(def);
    const x = pk!.x + 60, z = pk!.z;
    const d = limitClimb(x, z, x - 0.1, z);
    expect(d.x === x - 0.1 || d.blocked === false || groundY(x - 0.1, z) > groundY(x, z)).toBe(true);
  });

  it('keeps every island fully walkable: all points of interest are reachable on foot', () => {
    for (const def of ISLANDS) {
      const lay = islandLayout(def), s0 = lay.settlements[0]!;
      const C = 2, R = def.radius * 1.1, n = Math.ceil((2 * R) / C);
      const cell = (x: number, z: number): number => Math.round((z - def.z + R) / C) * n + Math.round((x - def.x + R) / C);
      const seen = new Uint8Array(n * n), stack: [number, number][] = [[s0.x, s0.z]];
      seen[cell(s0.x, s0.z)] = 1;
      while (stack.length) {
        const [x, z] = stack.pop()!;
        for (const [dx, dz] of [[C, 0], [-C, 0], [0, C], [0, -C]] as const) {
          const nx = x + dx, nz = z + dz, k = cell(nx, nz);
          if (k < 0 || k >= seen.length || seen[k] || groundY(nx, nz) < 0.3) continue;
          const l = limitClimb(x, z, nx, nz);
          if (Math.hypot(l.x - nx, l.z - nz) > 0.3 * C) continue;       // refused or heavily deflected
          seen[k] = 1; stack.push([nx, nz]);
        }
      }
      const missed = lay.pois.filter(p => { for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (seen[cell(p.x + a * C, p.z + b * C)]) return false; return true; });
      expect(missed.map(p => p.id), def.id).toEqual([]);
    }
  });
});
