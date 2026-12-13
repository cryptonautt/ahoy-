import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { allCaves, caveDepth } from '@ahoy/shared';
import { EXIT_CAPS, ExitOpening, buildExitDisc, buildExitLip, drapedStrip, exitLight, exitRim, planExit, skyColors } from './cave-exit';

const finite = (g: THREE.BufferGeometry, a: string): boolean => Array.from(g.getAttribute(a).array).every(Number.isFinite);

describe('exit plan', () => {
  it('faces the exit node\'s outside direction, in open space, fitted to the passage', () => {
    for (const c of allCaves()) {
      const p = planExit(c), n0 = c.nodes[0]!, n1 = c.nodes[1]!;
      expect(Math.hypot(p.out.x, p.out.z)).toBeCloseTo(1, 6);
      // outside is away from the rest of the cave (node 1), and the opening looks back into the cave
      expect((n0.x - n1.x) * p.out.x + (n0.z - n1.z) * p.out.z, c.id).toBeGreaterThan(0);
      expect(Math.sin(p.yaw) * p.out.x + Math.cos(p.yaw) * p.out.z, c.id).toBeCloseTo(-1, 6);
      expect(caveDepth(c, p.x, p.z).d, c.id).toBeGreaterThan(0.3);
      expect(Math.hypot(p.x - n0.x, p.z - n0.z), c.id).toBeLessThanOrEqual(n0.r + 0.1);
      expect(p.halfW).toBeGreaterThanOrEqual(1); expect(p.halfW).toBeLessThanOrEqual(4.2);
      expect(p.height).toBeGreaterThan(2); expect(p.height).toBeLessThanOrEqual(7.5);
      expect(p.falls).toBe(c.template === 'cavern');
      expect(planExit(c)).toEqual(p);
    }
  });
  it('has a ragged, finite rim that starts and ends on the floor and is deterministic by seed', () => {
    const c = allCaves()[0]!, p = planExit(c), a = exitRim(p, c.seed), b = exitRim(p, c.seed), d = exitRim(p, c.seed + 1);
    expect(a).toEqual(b); expect(a).not.toEqual(d);
    expect(a[0]!.y).toBe(0); expect(a[a.length - 1]!.y).toBe(0);
    for (const q of a) { expect(Number.isFinite(q.u) && Number.isFinite(q.y)).toBe(true); expect(Math.abs(q.u)).toBeLessThan(p.halfW * 1.3); expect(q.y).toBeLessThan(p.height * 1.15); }
    expect(new Set(a.map(q => Math.round(q.u * 100))).size).toBeGreaterThan(10);
  });
});

describe('exit geometry and sky', () => {
  it('builds finite disc, lip and floor strips', () => {
    for (const c of allCaves()) {
      const p = planExit(c), disc = buildExitDisc(p, c.seed), lip = buildExitLip(p, c.seed), strip = drapedStrip(c, p.x, p.z, -p.out.x, -p.out.z, 1.5, 0, 8);
      for (const g of [disc, lip, strip]) { expect(finite(g, 'position'), c.id).toBe(true); expect(g.getIndex()!.count).toBeGreaterThan(30); g.dispose(); }
      expect(finite(buildExitLip(p, c.seed), 'color')).toBe(true);
    }
  });
  it('tints the outside by time of day: bright warm by day, dark blue at night', () => {
    const day = skyColors({ daylight: 1, sunY: 0.9, cloud: 0 }), night = skyColors({ daylight: 0, sunY: -0.5, cloud: 0 });
    const lum = (c: number[]): number => c[0]! * 0.3 + c[1]! * 0.6 + c[2]! * 0.1;
    expect(lum(day.hor)).toBeGreaterThan(0.7); expect(lum(night.hor)).toBeLessThan(0.2);
    expect(night.top[2]).toBeGreaterThan(night.top[0]);
    const dusk = skyColors({ daylight: 0.9, sunY: 0.02, cloud: 0 });
    expect(dusk.hor[0]).toBeGreaterThan(dusk.hor[2]);
    expect(exitLight({ daylight: 1, sunY: 1, cloud: 0 }).intensity).toBeGreaterThan(exitLight({ daylight: 0, sunY: -1, cloud: 0 }).intensity * 2);
  });
});

describe('ExitOpening', () => {
  it('builds for every cave at every tier, updates in Node and frees its meshes', () => {
    for (const c of allCaves()) for (const q of ['low', 'medium', 'high'] as const) {
      const ex = new ExitOpening(c, q);
      ex.update(1, null, { daylight: 0.1, sunY: -0.3, cloud: 0.2 }, 1);
      ex.update(2, null, { daylight: 1, sunY: 0.7, cloud: 0 }, 0);
      let meshes = 0; ex.group.traverse(o => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) meshes++; });
      expect(meshes, `${c.id} ${q}`).toBeGreaterThan(6);
      ex.dispose(); expect(ex.group.parent).toBeNull(); ex.update(3, null, { daylight: 1, sunY: 1, cloud: 0 }, 0);
    }
    expect(EXIT_CAPS.low.motes).toBeLessThan(EXIT_CAPS.high.motes);
  });
});
