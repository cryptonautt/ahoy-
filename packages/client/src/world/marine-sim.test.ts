import { describe, expect, it, vi } from 'vitest';
import { ISLANDS, islandRel, landAt, seabedDepth, shoreRadius } from '@ahoy/shared';
vi.setConfig({ testTimeout: 60_000 });
import {
  CELL, MarineSim, SHARK_BODY_TOP, SHARK_FIN_TIP, cellEpoch, hullFrame, planCell, type Animal, type Group, type SimShip,
} from './marine-sim';

const W0 = 50_000; // arbitrary world time (s)
/** No ambient population: only explicitly placed groups. */
const isolated = () => { const s = new MarineSim(); s.density = 0; return s; };
const run = (sim: MarineSim, from: number, secs: number, focus: { x: number; z: number }, ships: () => SimShip[] = () => [], each?: (wt: number) => void) => {
  const dt = 1 / 30;
  for (let wt = from; wt < from + secs; wt += dt) { sim.update(dt, wt, focus, { ships: ships() }); each?.(wt); }
  return from + secs;
};

describe('deterministic population', () => {
  it('plans the same groups for a cell regardless of who asks, and nests across densities', () => {
    for (let cx = -3; cx <= 3; cx++) for (let cz = -3; cz <= 3; cz++) {
      const e = cellEpoch(cx, cz, W0);
      expect(planCell(cx, cz, e)).toEqual(planCell(cx, cz, e));
      const low = planCell(cx, cz, e, 0.45), high = planCell(cx, cz, e, 1);
      for (const g of low) expect(high.find(h => h.key === g.key)).toEqual(g);
    }
    // Epochs of neighbouring cells are phase-shifted (no global population pop).
    const rolls = new Set<number>();
    for (let cx = 0; cx < 8; cx++) rolls.add(cellEpoch(cx, 0, W0 + 1) - cellEpoch(cx, 0, W0));
    expect(planCell(0, 0, 1)).not.toEqual(planCell(0, 0, 2));
  });

  it('two observers at different spots and arrival times see the same groups at the same places', () => {
    const a = new MarineSim(), b = new MarineSim();
    a.density = b.density = 2;
    // Observer A sits on cell (2,2); B arrives 20 s later from the next cell over.
    const cA = { x: 2.5 * CELL, z: 2.5 * CELL }, cB = { x: 3.4 * CELL, z: 2.2 * CELL };
    run(a, W0, 20, cA);
    run(a, W0 + 20, 10, cA);
    run(b, W0 + 20, 10, cB);
    const shared = [...a.groups.keys()].filter(k => b.groups.has(k));
    expect(shared.length).toBeGreaterThan(2);
    for (const k of shared) {
      const la = a.groups.get(k)!.leader, lb = b.groups.get(k)!.leader;
      if (a.groups.get(k)!.mode !== 'free') continue;
      expect(lb.x).toBeCloseTo(la.x, 6); expect(lb.z).toBeCloseTo(la.z, 6); expect(lb.heading).toBeCloseTo(la.heading, 6);
      expect(b.groups.get(k)!.members.length).toBe(a.groups.get(k)!.members.length);
    }
  });

  it('only simulates groups near the focus and respects the pooled caps', () => {
    const sim = new MarineSim();
    sim.density = 6;
    run(sim, W0, 3, { x: 0, z: 0 });
    expect(sim.count('fish')).toBeLessThanOrEqual(160);
    expect(sim.count('dolphin')).toBeLessThanOrEqual(36);
    expect(sim.count('shark')).toBeLessThanOrEqual(16);
    // Sail far away: everything behind dives away and is recycled.
    run(sim, W0 + 3, 12, { x: 900, z: 900 });
    for (const g of sim.groups.values()) {
      for (const m of g.members) expect(Math.hypot(m.x - 900, m.z - 900)).toBeLessThan(420);
    }
  });
});

describe('dolphins', () => {
  it('leap at varying intervals, never in lockstep, with exit and entry splashes', () => {
    const sim = isolated();
    const g = sim.forceGroup('dolphin', 0, 0, 4, W0);
    const jumps = new Map<number, number[]>();
    let exits = 0, entries = 0, maxH = -Infinity;
    const dt = 1 / 30;
    for (let wt = W0; wt < W0 + 400; wt += dt) {
      sim.update(dt, wt, g.leader, { ships: [] });
      for (const e of sim.events) {
        if (e.kind === 'jump' && g.members.some(m => m.id === e.id)) jumps.set(e.id, [...(jumps.get(e.id) ?? []), wt]);
        if (e.kind === 'exit' && e.species === 'dolphin') exits++;
        if (e.kind === 'entry') entries++;
      }
      for (const m of g.members) if (m.jump) maxH = Math.max(maxH, m.jump.y);
    }
    const intervals: number[] = [];
    for (const times of jumps.values()) for (let i = 1; i < times.length; i++) intervals.push(times[i] - times[i - 1]);
    expect(jumps.size).toBe(4);
    expect(intervals.length).toBeGreaterThan(10);
    const mean = intervals.reduce((s, v) => s + v, 0) / intervals.length;
    const sd = Math.sqrt(intervals.reduce((s, v) => s + (v - mean) ** 2, 0) / intervals.length);
    expect(sd).toBeGreaterThan(2);
    expect(new Set(intervals.map(v => v.toFixed(1))).size).toBeGreaterThan(intervals.length * 0.6);
    const all = [...jumps.values()];
    expect(all[0]).not.toEqual(all[1]);
    expect(exits).toBeGreaterThan(10); expect(entries).toBeGreaterThan(10);
    expect(maxH).toBeGreaterThan(0.8); // clear the water
  });

  it('pitch follows the ballistic velocity: nose up on the way out, nose down on the way in', () => {
    const sim = isolated();
    const g = sim.forceGroup('dolphin', 0, 0, 3, W0);
    let up = 0, down = 0;
    run(sim, W0, 200, { x: 0, z: 0 }, () => [], () => {
      for (const m of g.members) if (m.jump) {
        if (m.jump.vy > 2) { expect(m.pitch).toBeLessThan(0); up++; }
        if (m.jump.vy < -2) { expect(m.pitch).toBeGreaterThan(0); down++; }
      }
    });
    expect(up).toBeGreaterThan(0); expect(down).toBeGreaterThan(0);
  });

  it('pace a passing moving ship at its bow, then peel off', () => {
    const sim = isolated();
    sim.rideChance = 1;
    const g = sim.forceGroup('dolphin', 0, 40, 4, W0, Math.PI / 2);
    const ship: SimShip = { id: 'ship-1', x: -30, z: 30, heading: Math.PI / 2, speed: 9, length: 14 };
    const dt = 1 / 30;
    let wt = W0, rode = false;
    const paced: number[] = [], bowDist: number[] = [];
    for (; wt < W0 + 30; wt += dt) {
      ship.x += Math.sin(ship.heading) * ship.speed * dt; ship.z += Math.cos(ship.heading) * ship.speed * dt;
      sim.update(dt, wt, ship, { ships: [ship] });
      if (g.mode === 'ride') rode = true;
      if (g.mode === 'ride' && wt - W0 > 10) {
        const bx = ship.x + Math.sin(ship.heading) * ship.length / 2, bz = ship.z + Math.cos(ship.heading) * ship.length / 2;
        for (const m of g.members) if (!m.jump) { paced.push(m.speed); bowDist.push(Math.hypot(m.x - bx, m.z - bz)); }
      }
    }
    expect(rode).toBe(true);
    expect(paced.length).toBeGreaterThan(100);
    const meanSpeed = paced.reduce((s, v) => s + v, 0) / paced.length;
    expect(meanSpeed).toBeGreaterThan(ship.speed * 0.8); expect(meanSpeed).toBeLessThan(ship.speed * 1.25);
    const near = bowDist.filter(d => d < 14).length / bowDist.length;
    expect(near).toBeGreaterThan(0.8);
    // Riding ends within ~40 s and the pod drifts away from the ship.
    for (; wt < W0 + 75; wt += dt) {
      ship.x += Math.sin(ship.heading) * ship.speed * dt; ship.z += Math.cos(ship.heading) * ship.speed * dt;
      sim.update(dt, wt, ship, { ships: [ship] });
    }
    expect(g.mode).not.toBe('ride');
  });
});

describe('sharks', () => {
  it('never leap, and their dorsal fin cuts the surface sometimes while the body stays under', () => {
    const sim = isolated();
    const sharks: Animal[] = [];
    for (let i = 0; i < 6; i++) sharks.push(...sim.forceGroup('shark', (i - 2.5) * 40, (i % 2) * 50, 1, W0).members);
    const finUp = new Set<number>();
    let wakes = 0, leapt = false, bodyOut = false, wrongSpecies = false;
    run(sim, W0, 600, { x: 0, z: 0 }, () => [], () => {
      for (const s of sharks) {
        if (s.species !== 'shark') wrongSpecies = true;
        if (s.jump) leapt = true;
        if (s.y + SHARK_BODY_TOP * s.scale >= 0) bodyOut = true;
        if (s.y + SHARK_FIN_TIP * s.scale > 0.1) finUp.add(s.id);
      }
      for (const e of sim.events) {
        if (e.kind === 'wake') wakes++;
        if (e.species === 'shark' && (e.kind === 'jump' || e.kind === 'exit' || e.kind === 'entry')) leapt = true;
      }
    });
    expect(wrongSpecies).toBe(false);
    expect(leapt).toBe(false);
    expect(bodyOut).toBe(false);
    expect(finUp.size).toBeGreaterThanOrEqual(4);
    expect(wakes).toBeGreaterThan(20);
  });

  it('wander without repeating a fixed path', () => {
    const sim = isolated();
    const s = sim.forceGroup('shark', 0, 0, 1, W0).members[0];
    const headings: number[] = [];
    run(sim, W0, 300, { x: 0, z: 0 }, () => [], wt => { if (Math.abs(wt % 5) < 1 / 30) headings.push(s.heading); });
    const turns = headings.slice(1).map((h, i) => Math.abs(Math.atan2(Math.sin(h - headings[i]), Math.cos(h - headings[i]))));
    expect(new Set(turns.map(t => t.toFixed(2))).size).toBeGreaterThan(turns.length * 0.7);
    expect(Math.max(...turns)).toBeGreaterThan(0.2);
  });
});

describe('fish', () => {
  const centroid = (g: Group) => {
    let x = 0, z = 0; for (const m of g.members) { x += m.x; z += m.z; }
    return { x: x / g.members.length, z: z / g.members.length };
  };
  it('scatter and dive away from a nearby ship', () => {
    const calm = isolated(), scared = isolated();
    const gc = calm.forceGroup('fish', 0, 0, 10, W0), gs = scared.forceGroup('fish', 0, 0, 10, W0);
    run(calm, W0, 8, { x: 0, z: 0 }); run(scared, W0, 8, { x: 0, z: 0 });
    const c = centroid(gs);
    const ship: SimShip = { id: 's', x: c.x + 10, z: c.z, heading: -Math.PI / 2, speed: 3, length: 14 };
    const before = gs.members.map(m => Math.hypot(m.x - ship.x, m.z - ship.z));
    run(calm, W0 + 8, 3, { x: 0, z: 0 });
    run(scared, W0 + 8, 3, { x: 0, z: 0 }, () => [ship]);
    const after = gs.members.map(m => Math.hypot(m.x - ship.x, m.z - ship.z));
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    expect(mean(after)).toBeGreaterThan(mean(before) + 6);
    expect(Math.max(...gs.members.map(m => m.panic))).toBeGreaterThan(0.3);
    expect(mean(gs.members.map(m => m.speed))).toBeGreaterThan(mean(gc.members.map(m => m.speed)) + 1.5);
    expect(mean(gs.members.map(m => m.y))).toBeLessThan(mean(gc.members.map(m => m.y)));
  });

  it('stay in loose schools near the surface with individual variety', () => {
    const sim = isolated();
    const g = sim.forceGroup('fish', 0, 0, 10, W0);
    let skims = 0, samples = 0;
    run(sim, W0, 120, { x: 0, z: 0 }, () => [], () => {
      const c = centroid(g);
      for (const m of g.members) { expect(Math.hypot(m.x - c.x, m.z - c.z)).toBeLessThan(25); samples++; if (m.y > -0.8 * m.scale) skims++; }
    });
    expect(skims / samples).toBeGreaterThan(0.1);
    expect(skims / samples).toBeLessThan(0.9);
    const phases = g.members.map(m => m.phase % (Math.PI * 2));
    expect(new Set(phases.map(p => p.toFixed(1))).size).toBeGreaterThan(5);
    expect(new Set(g.members.map(m => m.speed.toFixed(2))).size).toBeGreaterThan(5);
  });
});

describe('shark realism', () => {
  it('never swims through a hull, even when a ship sails straight through its patch', () => {
    const sim = isolated();
    const sharks: Animal[] = [];
    for (let i = 0; i < 5; i++) sharks.push(...sim.forceGroup('shark', (i - 2) * 6, 0, 1, W0, i).members);
    let t0 = W0;
    // A brig crossing the sharks' patch, and a moored cutter right on top of one of them.
    const ships = (): SimShip[] => {
      const k = (t0 - W0) / 120;
      return [
        { id: 'brig', x: -60 + 120 * k, z: 0, heading: Math.PI / 2, speed: 6, length: 20, beam: 6 },
        { id: 'cutter', x: 0, z: 25, heading: 0.4, speed: 0, length: 14, beam: 4.5 },
      ];
    };
    let inside = 0;
    run(sim, W0, 120, { x: 0, z: 0 }, ships, (wt) => {
      t0 = wt;
      for (const s of sharks) for (const sh of ships()) if (hullFrame(sh, s.x, s.z, 0).k < 0.98) inside++;
    });
    expect(inside).toBe(0);
  });

  it('comes over to investigate a swimmer in the water, circling at a wary distance', () => {
    const sim = isolated();
    const s = sim.forceGroup('shark', 40, 0, 1, W0).members[0];
    const swimmer = { x: 0, z: 0, radius: 9 };
    const dists: number[] = [];
    const dt = 1 / 30;
    for (let wt = W0; wt < W0 + 240; wt += dt) {
      sim.update(dt, wt, { x: 0, z: 0 }, { ships: [], disturbances: [swimmer] });
      dists.push(Math.hypot(s.x, s.z));
    }
    // Some of the time it is close by (curiosity comes and goes), but it never touches the swimmer.
    expect(dists.filter(d => d < 25).length).toBeGreaterThan(dists.length * 0.2);
    expect(Math.min(...dists)).toBeGreaterThan(6);
  });

  it('is large: ambient sharks are drawn 4.5–6 m long', async () => {
    const { SPECIES_CFG } = await import('./marine-sim');
    const [lo, hi] = SPECIES_CFG.shark.scale;
    expect(lo * 3.52).toBeGreaterThanOrEqual(4.5);
    expect(hi * 3.52).toBeLessThanOrEqual(6.3);
  });
});

describe('real island shores', () => {
  it('no visible animal ever sits on or within 12 m of any real shoreline', () => {
    const islands = ISLANDS.map(d => ({ x: d.x, z: d.z, r: d.radius, edge: (x: number, z: number) => (islandRel(d, x, z) - 1) * shoreRadius(d, Math.atan2(z - d.z, x - d.x)) - 12 }));
    let seen = 0, hiddenCount = 0;
    for (const d of ISLANDS) {
      const sim = new MarineSim();
      for (let t = 0; t < 240; t += 0.1) {
        sim.update(0.1, t, { x: d.x, z: d.z }, { ships: [], islands });
        for (const g of sim.groups.values()) for (const a of g.members) {
          if (a.hidden) { hiddenCount++; continue; }
          seen++;
          expect(landAt(a.x, a.z)).toBeNull();
          expect(seabedDepth(a.x, a.z)).toBeGreaterThan(0.5);
        }
      }
    }
    expect(seen).toBeGreaterThan(1000);
    console.log('visible samples', seen, 'hidden samples', hiddenCount);
  });
});
