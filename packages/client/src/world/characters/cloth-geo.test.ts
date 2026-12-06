import { describe, expect, it } from 'vitest';
import { clothSheet, foldLathe, ellRings, zoneYs, tatter } from './cloth-geo';

const tris = (g: { index: { count: number } | null }) => g.index!.count / 3;

describe('cloth-geo primitives', () => {
  it('builds sheets with only position + normal (mergeable by Sculpt.finish)', () => {
    const g = clothSheet((u, v) => [u - .5, 1 - v, .2], 4, 3, { thick: .01 });
    expect(Object.keys(g.attributes).sort()).toEqual(['normal', 'position']);
    // front + back faces, hem rim (4 quads) and two side rims (3 quads each)
    expect(tris(g)).toBe(4 * 3 * 2 * 2 + (4 + 3 + 3) * 2);
    expect(tris(clothSheet((u, v) => [u, -v, 0], 4, 3))).toBe(4 * 3 * 2);
  });

  it('orients sheet front faces away from the axis', () => {
    const g = clothSheet((u, v) => { const a = -.5 + u; return [Math.sin(a) * .3, 1 - v, Math.cos(a) * .3]; }, 3, 2);
    const n = g.getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(n.getZ(i)).toBeGreaterThan(0);
  });

  it('lathes with caps and thickness at the expected cost', () => {
    const rings = ellRings([{ cy: 1, rx: .1, ry: .2, rz: .1 }], 1.2, .8, 5);
    expect(tris(foldLathe(rings, 8, { capTop: 0, capBot: 0 }))).toBe(4 * 8 * 2 + 2 * 8);
    // open thick tube: outer + inner walls + two end rims
    expect(tris(foldLathe([{ y: 1, r: .1 }, { y: .9, r: .1 }], 8, { thick: .01 }))).toBe(8 * 2 * 4);
  });

  it('adds fold-zone rings only inside the zone, ordered top to bottom', () => {
    const ys = zoneYs(1, 0, 5, [{ c: .5, w: .05, step: .01 }]);
    expect(ys[0]).toBe(1);
    expect(ys[ys.length - 1]).toBe(0);
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeLessThan(ys[i - 1]);
    expect(ys.length).toBeGreaterThan(9);
  });

  it('is deterministic and keeps torn hems within [0,1] with tips reaching 1', () => {
    const a = clothSheet((u, v) => [u, -v * (1 - .2 * (1 - tatter(u, 3, 7))), 0], 6, 2).getAttribute('position').array;
    const b = clothSheet((u, v) => [u, -v * (1 - .2 * (1 - tatter(u, 3, 7))), 0], 6, 2).getAttribute('position').array;
    expect(Array.from(a)).toEqual(Array.from(b));
    for (let i = 0; i <= 60; i++) { const t = tatter(i / 60, 3, 7); expect(t).toBeGreaterThanOrEqual(0); expect(t).toBeLessThanOrEqual(1); }
    expect(tatter(.5 / 3, 3, 7)).toBeCloseTo(1);
  });
});
