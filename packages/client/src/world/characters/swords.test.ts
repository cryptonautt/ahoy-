import { describe, expect, it } from 'vitest';
import { propGeometry, type PropId } from './props';
import { bladeAnchors } from './swords';

const bounds = (id: PropId, q: 'low' | 'high', style: 'default' | 'captain' = 'default') => { const g = propGeometry(id, q, style); g.computeBoundingBox(); return { g, b: g.boundingBox! }; };

describe('blade props', () => {
  it.each([['cutlass', 'default', 0.85, 1.05], ['cutlass', 'captain', 0.95, 1.2], ['rustySword', 'default', 0.9, 1.1], ['dagger', 'default', 0.42, 0.55]] as const)(
    '%s (%s): longer than before, grip at the origin, steel with no emissive-like surface', (id, style, lo, hi) => {
      for (const q of ['low', 'high'] as const) {
        const { g, b } = bounds(id, q, style);
        expect(b.max.z, `${id} ${style} ${q} tip`).toBeGreaterThan(lo); expect(b.max.z).toBeLessThan(hi);
        expect(b.min.z).toBeGreaterThan(-0.14); expect(b.min.z).toBeLessThan(-0.05);       // pommel just behind the hand
        expect(Math.abs((b.min.x + b.max.x) / 2)).toBeLessThan(0.02);                       // centred on the grip
        const tris = g.getAttribute('position').count / 3;
        expect(tris, `${id} ${q} triangles`).toBeLessThan(q === 'low' ? 200 : 600);
        const a = bladeAnchors(g)!; expect(a).not.toBeNull();
        expect(a.tip[2]).toBeGreaterThan(a.base[2] + 0.3);
        const pos = g.getAttribute('position'), col = g.getAttribute('color'), surf = g.getAttribute('characterSurface');
        expect(surf.count).toBe(pos.count); expect(col.count).toBe(pos.count);
        expect(Array.from(pos.array).every(Number.isFinite)).toBe(true);
      }
    });
  it('the blade surface is polished steel (metal ~0.9, rough ~0.35) except the rusty sword', () => {
    const metals = (id: PropId) => { const s = propGeometry(id, 'high').getAttribute('characterSurface'); let n = 0; for (let i = 0; i < s.count; i++) if (Math.abs(s.getY(i) - 0.9) < 1e-6 && Math.abs(s.getX(i) - 0.34) < 1e-6) n++; return n; };
    expect(metals('cutlass')).toBeGreaterThan(150); expect(metals('dagger')).toBeGreaterThan(100); expect(metals('rustySword')).toBe(0);
  });
  it('high quality has a fuller (more triangles, a darker groove) and the blade tapers to a point', () => {
    const lo = propGeometry('cutlass', 'low'), hi = propGeometry('cutlass', 'high');
    expect(hi.getAttribute('position').count).toBeGreaterThan(lo.getAttribute('position').count);
    const p = hi.getAttribute('position'), c = hi.getAttribute('color'); let minB = 9, maxB = 0;
    const a = bladeAnchors(hi)!, span = (z0: number, z1: number) => { let lo = 9, up = -9; for (let i = 0; i < p.count; i++) if (p.getZ(i) >= z0 && p.getZ(i) <= z1) { lo = Math.min(lo, p.getY(i)); up = Math.max(up, p.getY(i)); } return up - lo; };
    for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0.2) { minB = Math.min(minB, c.getX(i)); maxB = Math.max(maxB, c.getX(i)); }
    const nearTip = span(a.tip[2] - 0.05, a.tip[2]), mid = span(0.45, 0.5);
    expect(maxB / minB).toBeGreaterThan(1.3);            // edge / groove / tip gradient in the vertex colours
    expect(nearTip).toBeLessThan(mid);
  });
  it('is cached and shared per quality and style', () => { expect(propGeometry('cutlass', 'high')).toBe(propGeometry('cutlass', 'high')); expect(propGeometry('cutlass', 'high', 'captain')).not.toBe(propGeometry('cutlass', 'high')); });
});
