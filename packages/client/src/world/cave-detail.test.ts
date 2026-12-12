import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { allCaves, caveDepth, caveFloorY, caveRoofY } from '@ahoy/shared';
import { CaveDetail, DETAIL_CAPS, batRoostGeometry, bonePileGeometry, campGeometry, detailScale, planDetail } from './cave-detail';
import { planExit } from './cave-exit';
import type { Quality } from '../state/store';

const Q: Quality[] = ['low', 'medium', 'high'];
const finite = (g: THREE.BufferGeometry): boolean => Array.from(g.getAttribute('position').array).every(Number.isFinite);

describe('detail plan', () => {
  it('is deterministic and capped per quality tier', () => {
    for (const c of allCaves()) for (const q of Q) {
      const a = planDetail(c, q), b = planDetail(c, q), caps = DETAIL_CAPS[q], k = detailScale(c);
      expect(a).toEqual(b);
      expect(a.puddles.length).toBeLessThanOrEqual(Math.round(caps.puddles * k) + 1);
      expect(a.crystals.length).toBeLessThanOrEqual(Math.round(caps.crystals * k) + 1);
      expect(a.bats.length).toBeLessThanOrEqual(Math.round(caps.batClusters * k) + 1);
      expect(a.camps.length).toBeLessThanOrEqual(Math.round(caps.camps * k) + 1);
      expect(a.trickles.length).toBeLessThanOrEqual(Math.round(caps.trickles * k) + 1);
      if (q === 'low') { expect(a.camps.length + a.timbers.length + a.webs.length + a.trickles.length + a.terraces.length).toBe(0); }
    }
  });
  it('gives the big Hushwater cave more detail than the small ones, and more on high than low', () => {
    const caves = allCaves(), big = caves.find(c => c.template === 'cavern')!;
    expect(detailScale(big)).toBeGreaterThan(detailScale(caves.find(c => c.template === 'crevice')!));
    const total = (c: typeof big, q: Quality): number => { const p = planDetail(c, q); return p.puddles.length + p.crystals.length + p.flows.length + p.ferns.length + p.moss.length + p.bonePiles.length + p.roots.length; };
    expect(total(big, 'high')).toBeGreaterThan(total(big, 'low'));
    expect(planDetail(big, 'high').timbers.length + planDetail(big, 'high').camps.length).toBeGreaterThan(0);
  });
  it('keeps solid things off the route: clear of spawn, exit, the arena disc, and out of narrow tunnels', () => {
    for (const c of allCaves()) {
      const p = planDetail(c, 'high'), n0 = c.nodes[0]!, ex = planExit(c);
      const solids = [...p.bonePiles, ...p.camps, ...p.timbers.flatMap(t => [{ x: t.x1, z: t.z1 }, { x: t.x2, z: t.z2 }])];
      for (const s of solids) {
        expect(Math.hypot(s.x - c.spawn.x, s.z - c.spawn.z), c.id).toBeGreaterThan(2);
        expect(Math.hypot(s.x - n0.x, s.z - n0.z), c.id).toBeGreaterThan(2.5);
        expect(Math.hypot(s.x - ex.x, s.z - ex.z), c.id).toBeGreaterThan(3);
        expect(caveDepth(c, s.x, s.z).d, c.id).toBeGreaterThan(0.3);
        if (c.arena) expect(Math.hypot(s.x - c.arena.x, s.z - c.arena.z), c.id).toBeGreaterThan(c.arena.r * 0.7);
      }
      for (const t of p.timbers) {
        // the passage keeps at least 4 m of free width between the posts, and the beam is above head height
        expect(Math.hypot(t.x1 - t.x2, t.z1 - t.z2), c.id).toBeGreaterThanOrEqual(4);
        expect(t.beamY - t.y, c.id).toBeGreaterThanOrEqual(2.7);
        expect(t.beamY, c.id).toBeLessThan(caveRoofY(c, (t.x1 + t.x2) / 2, (t.z1 + t.z2) / 2) + 0.1);
      }
      for (const b of p.bats) expect(Math.abs(b.y - caveRoofY(c, b.x, b.z)), c.id).toBeLessThan(0.01);
      for (const d of p.puddles) { expect(caveDepth(c, d.x, d.z).d).toBeGreaterThan(0.5); expect(Math.abs(d.y - caveFloorY(c, d.x, d.z))).toBeLessThan(0.01); }
      for (const r of p.roots) expect(r.len).toBeGreaterThan(0.4);
      for (const t of p.trickles) for (const q of t.pts) expect(Number.isFinite(q.x + q.y + q.z)).toBe(true);
    }
  });
});

describe('detail geometry and meshes', () => {
  it('merges finite props', () => {
    for (const g of [bonePileGeometry(3), campGeometry(), batRoostGeometry()]) { expect(finite(g)).toBe(true); expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count); g.dispose(); }
  });
  it('builds in Node at every tier, updates and disposes', () => {
    for (const c of allCaves()) for (const q of Q) {
      const d = new CaveDetail(c, q);
      d.update(1.5, null);
      let n = 0; d.group.traverse(o => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) n++; });
      expect(n, `${c.id} ${q}`).toBeGreaterThan(2);
      d.dispose(); expect(d.group.parent).toBeNull(); d.update(2, null);
    }
  });
});
