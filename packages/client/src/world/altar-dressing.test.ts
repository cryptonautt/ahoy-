import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ALTAR_CAVE_ID, ISLANDS, allCaves, caveById, caveDepth } from '@ahoy/shared';
import { ALTAR_HOVER_ABOVE, AltarDressing, altarAnchors, planAltar } from './altar-dressing';
import { ARENA_CLEAR_FRAC } from './cave-arena';
import { altarSetStats } from './altar-set';
import { SUMMIT_TIERS, buildAltarSummitView } from './altar-summit';
import type { Quality } from '../state/store';

const TIERS: Quality[] = ['low', 'medium', 'high'];
const cave = () => caveById(ALTAR_CAVE_ID)!;

describe('altar anchors', () => {
  it('only the altar cave has them; centre, altar and gate are on open floor, the boss hovers above the altar', () => {
    for (const c of allCaves().filter(x => x.id !== ALTAR_CAVE_ID)) expect(altarAnchors(c)).toBeNull();
    const c = cave(), a = altarAnchors(c)!, ar = c.arena!;
    expect(Math.hypot(a.centre.x - ar.x, a.centre.z - ar.z)).toBeLessThan(0.01);
    for (const p of [a.centre, a.altar, a.gate]) { expect(Number.isFinite(p.x + p.y + p.z)).toBe(true); expect(caveDepth(c, p.x, p.z).d).toBeGreaterThan(1); }
    expect(a.hover.y - a.altarTopY).toBeCloseTo(ALTAR_HOVER_ABOVE, 1);
    expect(Math.hypot(a.gate.x - ar.x, a.gate.z - ar.z)).toBeGreaterThan(ar.r * 0.7);
  });
});

describe('altar plan', () => {
  it('is deterministic, keeps the centre disc clear of solid-sized pieces, and ringed by 8 columns', () => {
    for (const q of TIERS) {
      const a = planAltar(cave(), q)!, b = planAltar(cave(), q)!;
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(a.ring.length).toBe(8);
      const clear = a.r * ARENA_CLEAR_FRAC;
      for (const s of a.ring) expect(Math.hypot(s.x - a.cx, s.z - a.cz)).toBeGreaterThan(clear);
      for (const r of a.rubble.filter(o => o.s > 0.35)) expect(Math.hypot(r.x - a.cx, r.z - a.cz), 'big rubble in the fight disc').toBeGreaterThan(clear);
      for (const f of a.fallen) expect(Math.hypot(f.x - a.cx, f.z - a.cz)).toBeGreaterThan(clear * 0.9);
    }
  });
  it('gets cheaper at lower quality', () => {
    const n = (q: Quality) => { const a = planAltar(cave(), q)!; return a.rubble.length + a.bones.length + a.motes.length + a.webs.length; };
    expect(n('low')).toBeLessThan(n('medium')); expect(n('medium')).toBeLessThanOrEqual(n('high'));
  });
});

describe('altar dressing', () => {
  for (const q of TIERS) it(`builds at ${q} with finite geometry, a bounded budget, and disposes`, () => {
    const d = new AltarDressing(cave(), q, null);
    d.group.updateMatrixWorld(true);
    d.group.traverse(o => { const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (!g) return; const p = g.getAttribute('position'); if (p) for (let i = 0; i < Math.min(p.array.length, 3000); i++) expect(Number.isFinite(p.array[i]!)).toBe(true); });
    expect(d.drawCalls()).toBeLessThan(q === 'low' ? 30 : 45);
    expect(d.triangles()).toBeLessThan(q === 'low' ? 30000 : q === 'medium' ? 45000 : 60000);
    d.update(1, 0.016, { x: cave().arena!.x, y: 3, z: cave().arena!.z + 20 } as never, new THREE.PerspectiveCamera(), 0.5);
    d.dispose();
  });
});

describe('altar kit asset', () => {
  it('decodes synchronously and stays compact', () => {
    const s = altarSetStats();
    expect(s.bytes).toBeLessThan(600 * 1024);
    expect(Object.keys(s.pieces).length).toBeGreaterThanOrEqual(8);
  });
});

describe('summit view', () => {
  const def = ISLANDS.find(i => i.id === 'rumour_rock')!;
  it('exists only on Whisper Steps and fits its tier budgets', () => {
    for (const i of ISLANDS.filter(x => x.id !== 'rumour_rock')) expect(buildAltarSummitView(i, 'high')).toBeNull();
    const tris: number[] = [];
    for (const q of TIERS) {
      const v = buildAltarSummitView(def, q)!;
      expect(v).toBeTruthy(); expect(v.stats.braziers).toBe(SUMMIT_TIERS[q].braziers); tris.push(v.stats.triangles);
      v.update!({ t: 1, dt: 0.016, daylight: 0.1, close: true } as never);
      v.update!({ t: 1, dt: 0.016, daylight: 1, close: false } as never);
      v.dispose();
    }
    expect(tris[0]!).toBeLessThan(tris[2]!);
    expect(tris[2]!).toBeLessThan(120000);
  });
});
