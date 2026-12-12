import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, groundY, waterfallOf } from '@ahoy/shared';
import { buildHushwaterView } from './hushwater-view';
import { curtainRows } from './waterfall';
import { makeFlowTexture, flowNoiseData } from './waterfall-textures';
import { outflowPath, OUTFLOW_MAX } from './waterfall-stream';
import {
  GRAVITY, RING_COUNT, RING_LIFE, RING_PERIOD, SEC_MAX, curtainLayerOffsets, dropletAt, dropletCap, makeDroplets, mistCap, ringAges, ringRadius, secondaryRings,
} from './waterfall-spray';

const def = ISLANDS.find(i => i.id === 'sleepers_isle')!;
const f = waterfallOf(def);

describe('droplet emitter', () => {
  it('is deterministic and capped per quality', () => {
    expect(makeDroplets('impact', 50, 8, 2.5)).toEqual(makeDroplets('impact', 50, 8, 2.5));
    expect(dropletCap('low', 'impact')).toBe(0);
    expect(dropletCap('medium', 'impact') * 2).toBe(dropletCap('high', 'impact'));
    expect(dropletCap('medium', 'brow')).toBeLessThan(dropletCap('high', 'brow'));
    expect(mistCap('low')).toBe(0);
    expect(mistCap('medium')).toBeLessThan(mistCap('high'));
  });
  it('arcs up and out under gravity and lands back at its launch height', () => {
    for (const d of makeDroplets('impact', 80, 8, 2.5)) {
      expect(d.life).toBeCloseTo((2 * d.vy) / GRAVITY, 8);
      let peak = 0;
      for (let k = 0; k <= 20; k++) {
        const p = dropletAt(d, (k / 20) * d.life - d.off * d.life + 100 * d.life);
        expect(p.y).toBeGreaterThanOrEqual(-1e-6);
        peak = Math.max(peak, p.y);
        expect(p.w).toBeGreaterThanOrEqual(d.w - 1e-6);
      }
      expect(peak).toBeGreaterThan(0.3);
    }
  });
});

describe('ripple rings', () => {
  it('spawn on a fixed period and spread outward until they wrap', () => {
    const a = ringAges(10), b = ringAges(10 + 0.1);
    expect(a.length).toBe(RING_COUNT);
    for (const x of a) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(RING_LIFE); }
    const sorted = [...a].sort((p, q) => p - q);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeCloseTo(RING_PERIOD, 6);
    a.forEach((x, i) => { if (x + 0.1 < RING_LIFE) expect(b[i]).toBeCloseTo(x + 0.1, 6); expect(ringRadius(x)).toBeGreaterThanOrEqual(0); });
    expect(ringAges(-3).every(x => x >= 0 && x < RING_LIFE)).toBe(true);
  });
  it('secondary rings come from big drops that just landed, capped', () => {
    const ds = makeDroplets('impact', 320, 8, 2.5);
    let seen = 0;
    for (let t = 0; t < 20; t += 0.37) {
      const r = secondaryRings(ds, t);
      expect(r.length).toBeLessThanOrEqual(SEC_MAX);
      for (const x of r) expect(x.age).toBeLessThan(1.2);
      seen += r.length;
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('layered sheets', () => {
  it('stack offset layers per quality, all spanning shelf to pool', () => {
    expect(curtainLayerOffsets('low')).toEqual([0]);
    expect(curtainLayerOffsets('medium').length).toBe(2);
    expect(curtainLayerOffsets('high').length).toBe(3);
    const base = curtainRows(def, f, 'high');
    curtainLayerOffsets('high').forEach((off, l) => {
      const rows = curtainRows(def, f, 'high', l, off);
      expect(rows.at(-1)!.y).toBeCloseTo(f.pool.y, 6);
      expect(rows[0]!.y).toBeLessThanOrEqual(f.shelfY + 1e-6);
      if (l) {
        const d = Math.hypot(rows[5]!.x - base[5]!.x, rows[5]!.z - base[5]!.z);
        expect(d).toBeGreaterThan(off * 0.9);
      }
    });
  });
  it('builds the layers per quality in the view', () => {
    const count = (q: 'low' | 'medium' | 'high'): number => { const ex = buildHushwaterView(def, q)!; let n = 0; ex.group.traverse(o => { if (o.name.startsWith('falls-curtain')) n++; }); ex.dispose(); return n; };
    expect(count('low')).toBe(1); expect(count('medium')).toBe(2); expect(count('high')).toBe(3);
  });
});

describe('outflow stream', () => {
  it('stays on dry, falling ground within 40 m', () => {
    const p = outflowPath(f);
    expect(outflowPath(f)).toEqual(p);
    let len = 0;
    for (let i = 0; i < p.length; i++) {
      expect(groundY(p[i]!.x, p[i]!.z)).toBeGreaterThan(0.3);
      if (i) { expect(p[i]!.y).toBeLessThanOrEqual(p[i - 1]!.y + 0.02 + 1e-6); len += Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.z - p[i - 1]!.z); }
    }
    expect(len).toBeLessThanOrEqual(OUTFLOW_MAX + 1e-6);
  });
});

describe('textures and disposal', () => {
  it('returns no texture without a document, but the data is tileable and deterministic', () => {
    expect(makeFlowTexture()).toBeNull();
    const a = flowNoiseData(32), b = flowNoiseData(32);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(a.length).toBe(32 * 32 * 4);
    expect(a.some(v => v !== a[0])).toBe(true);
  });
  it('disposes every material and geometry of the view', () => {
    const ex = buildHushwaterView(def, 'high')!;
    const mats = new Set<THREE.Material>(), geos = new Set<THREE.BufferGeometry>();
    ex.group.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) geos.add(m.geometry); if (m.material) [m.material].flat().forEach(x => mats.add(x)); });
    const done = new Set<unknown>();
    geos.forEach(g => g.addEventListener('dispose', () => done.add(g)));
    mats.forEach(m => m.addEventListener('dispose', () => done.add(m)));
    ex.dispose();
    expect(done.size).toBe(geos.size + mats.size);
  });
  it('culls when far and updates without throwing', () => {
    const ex = buildHushwaterView(def, 'high')!;
    const c = { t: 5, dt: 0.016, focus: new THREE.Vector3(), cam: new THREE.Vector3(), daylight: 0.5, rain: 0.8, wind: 2, close: false };
    ex.update!(c);
    expect(ex.group.children[0]!.visible).toBe(false);
    ex.update!({ ...c, close: true });
    expect(ex.group.children[0]!.visible).toBe(true);
    ex.dispose();
  });
});
