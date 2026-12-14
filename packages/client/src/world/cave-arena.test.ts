import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { allCaves, caveDepth, type CaveDef } from '@ahoy/shared';
import {
  ARENA_CAPS, ARENA_CLEAR_FRAC, ArenaDressing, arenaAnchors, arenaFogMix, brokenPillarGeometry, daisHeight, distToSegment, makeCrackTexture, makeRuneTexture, planArena,
} from './cave-arena';
import type { Quality } from '../state/store';

const TIERS: Quality[] = ['low', 'medium', 'high'];
const lair = (): CaveDef => allCaves().find(c => c.arena)!;

describe('arena anchors', () => {
  it('finds the arena cave, and only caves with an arena have anchors', () => {
    expect(lair().id).toBe('sleepers_isle.echo_hollow');
    for (const c of allCaves().filter(x => !x.arena)) expect(arenaAnchors(c)).toBeNull();
  });
  it('puts centre, gate and throne inside the open space, gate and throne on opposite sides', () => {
    const c = lair(), a = arenaAnchors(c)!, ar = c.arena!;
    expect(Math.hypot(a.centre.x - ar.x, a.centre.z - ar.z)).toBeLessThan(0.01);
    for (const p of [a.centre, a.gate, a.throne]) {
      expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      expect(caveDepth(c, p.x, p.z).d, 'open floor').toBeGreaterThan(1);
    }
    expect(Math.hypot(a.throne.x - ar.x, a.throne.z - ar.z)).toBeLessThan(ar.r);
    expect(Math.hypot(a.gate.x - ar.x, a.gate.z - ar.z)).toBeGreaterThan(ar.r * 0.7);
    const g = Math.atan2(a.gate.z - ar.z, a.gate.x - ar.x), t = Math.atan2(a.throne.z - ar.z, a.throne.x - ar.x);
    expect(Math.abs(Math.cos(g - t) + 1)).toBeLessThan(0.05);
  });
});

describe('arena plan', () => {
  it('is deterministic', () => {
    const c = lair();
    for (const q of TIERS) expect(JSON.stringify(planArena(c, q))).toBe(JSON.stringify(planArena(c, q)));
  });
  it('depends on the cave seed', () => {
    const c = lair(), b = { ...c, seed: c.seed + 1 };
    expect(JSON.stringify(planArena(c, 'high')!.pillars)).not.toBe(JSON.stringify(planArena(b, 'high')!.pillars));
  });
  it('keeps every solid prop out of the centre disc, in open space, and off the way in', () => {
    const c = lair(), ar = c.arena!;
    for (const q of TIERS) {
      const p = planArena(c, q)!, g = p.anchors.gate;
      expect(p.solids.length).toBeGreaterThan(3);
      for (const s of p.solids) {
        expect(Math.hypot(s.x - ar.x, s.z - ar.z), `${q} ${s.tag} in centre disc`).toBeGreaterThanOrEqual(ar.r * ARENA_CLEAR_FRAC);
        // the route: gate to the middle, with room to walk
        const d = distToSegment(s.x, s.z, g.x, g.z, ar.x, ar.z);
        if (s.tag === 'rim') expect(d, `${q} rim prop blocks the route`).toBeGreaterThan(s.r + 4);
        else expect(d, `${q} ${s.tag}`).toBeGreaterThan(s.r + 1.5);
      }
      for (const s of p.solids) if (s.tag === 'rim') expect(caveDepth(c, s.x, s.z).d, 'not inside rock').toBeGreaterThan(0);
      // low-lying scatter stays off the dais and moat
      for (const b of p.bones) expect(Math.hypot(b.x - ar.x, b.z - ar.z)).toBeGreaterThan(13);
      for (const m of p.gold) expect(Math.hypot(m.x - ar.x, m.z - ar.z)).toBeGreaterThan(13);
    }
  });
  it('keeps stalactite tips well above heads and gate jambs either side of a walkable gap', () => {
    const p = planArena(lair(), 'high')!, c = lair();
    for (const d of p.drips) expect(d.floorY - d.y).toBeLessThan(0);
    for (const d of p.drips) expect(d.y - d.floorY).toBeGreaterThanOrEqual(6);
    expect(p.gate.half).toBeGreaterThan(3);
    expect(caveDepth(c, p.gate.x, p.gate.z).d).toBeGreaterThan(1);
  });
  it('respects the quality caps and scales up with tier', () => {
    const c = lair(), plans = TIERS.map(q => planArena(c, q)!);
    plans.forEach((p, i) => {
      const k = ARENA_CAPS[TIERS[i]!];
      expect(p.pillars.length + p.fallen.length).toBeLessThanOrEqual(k.pillars);
      expect(p.tites.length).toBeLessThanOrEqual(k.tites); expect(p.mites.length).toBeLessThanOrEqual(k.mites);
      expect(p.braziers.length).toBeLessThanOrEqual(k.braziers); expect(p.clusters.length).toBeLessThanOrEqual(k.crystals);
      expect(p.statues.length).toBeLessThanOrEqual(k.statues); expect(p.gold.length).toBeLessThanOrEqual(k.hoard);
      expect(p.bones.length).toBeLessThanOrEqual(k.bones * 5); expect(p.ribs.length).toBeLessThanOrEqual(k.ribs);
      expect(p.drips.length).toBeLessThanOrEqual(k.drips); expect(p.fallen.length).toBeLessThanOrEqual(k.fallen);
    });
    const [lo, mid, hi] = plans as [typeof plans[0], typeof plans[0], typeof plans[0]];
    expect([lo.tites.length, lo.clusters.length, lo.statues.length, lo.gold.length, lo.drips.length]).toEqual([0, 0, 0, 0, 0]);
    expect(lo.pillars.length).toBeGreaterThan(2); expect(lo.braziers.length).toBeGreaterThanOrEqual(3);
    expect(mid.clusters.length).toBeGreaterThan(0); expect(mid.drips.length).toBe(0);
    expect(hi.gold.length).toBeGreaterThan(mid.gold.length); expect(hi.drips.length).toBeGreaterThan(0);
  });
  it('fog gathers toward the middle of the arena and not outside it', () => {
    const c = lair(), a = c.arena!;
    expect(arenaFogMix(c, a.x, a.z)).toBe(1);
    expect(arenaFogMix(c, a.x + a.r * 2, a.z)).toBe(0);
    expect(arenaFogMix(allCaves().find(x => !x.arena)!, 0, 0)).toBe(0);
  });
  it('has low steps on the dais', () => {
    expect(daisHeight(0)).toBeCloseTo(0.42, 2); expect(daisHeight(7)).toBeGreaterThan(0.1); expect(daisHeight(9)).toBe(0);
    expect(daisHeight(0)).toBeLessThan(1);
  });
});

describe('arena textures and geometry in Node', () => {
  it('canvas texture generators return null without a DOM', () => {
    expect(typeof document).toBe('undefined');
    expect(makeRuneTexture(1)).toBeNull(); expect(makeCrackTexture(1)).toBeNull();
  });
  it('builds a finite pillar', () => {
    const g = brokenPillarGeometry(3);
    expect(Array.from(g.getAttribute('position').array).every(Number.isFinite)).toBe(true);
  });
});

describe('arena dressing', () => {
  const build = (q: Quality): ArenaDressing => new ArenaDressing(lair(), q, null);
  it('builds at every tier with finite geometry, and costs more draws at higher tiers but stays low', () => {
    const calls = TIERS.map(q => { const d = build(q); d.group.traverse(o => { const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (g) for (const a of Object.values(g.attributes)) expect(Array.from(a.array).every(Number.isFinite)).toBe(true); }); const n = d.drawCalls(); d.dispose(); return n; });
    expect(calls[0]!).toBeLessThanOrEqual(calls[1]!); expect(calls[1]!).toBeLessThanOrEqual(calls[2]!);
    expect(calls[2]!).toBeLessThan(80);
    expect(calls[0]!).toBeLessThan(20);
  });
  it('offers its braziers as pooled lights', () => {
    const d = build('medium'); expect(d.lights.length).toBe(d.plan.braziers.length); d.dispose();
  });
  it('hides when the player is far and animates when near', () => {
    const d = build('high'), a = lair().arena!;
    expect(d.update(1, 0.016, { x: a.x, z: a.z })).toBe(true); expect(d.group.visible).toBe(true);
    expect(d.update(1.1, 0.016, { x: a.x + 500, z: a.z })).toBe(false); expect(d.group.visible).toBe(false);
    expect(d.update(1.2, 0.016, null)).toBe(false);
    d.dispose();
  });
  it('disposes every geometry and material it made', () => {
    const d = build('high'), geos = new Set<THREE.BufferGeometry>(), mats = new Set<THREE.Material>();
    d.group.traverse(o => { const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (g) geos.add(g); const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (m) (Array.isArray(m) ? m : [m]).forEach(x => mats.add(x)); });
    expect(geos.size).toBeGreaterThan(10);
    const gd = new Set<unknown>(), md = new Set<unknown>(); geos.forEach(g => g.addEventListener('dispose', () => gd.add(g))); mats.forEach(m => m.addEventListener('dispose', () => md.add(m)));
    d.dispose();
    expect(gd.size).toBe(geos.size); expect(md.size).toBe(mats.size); expect(d.group.children.length).toBe(0);
    d.dispose();   // idempotent
  });
  it('is deterministic by seed', () => {
    const a = build('medium'), b = build('medium'), sig = (d: ArenaDressing): string => { const out: string[] = []; d.group.traverse(o => { const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (g) out.push(`${o.position.toArray().join(',')}|${g.getAttribute('position')?.count}`); }); return out.join(';'); };
    expect(sig(a)).toBe(sig(b)); a.dispose(); b.dispose();
  });
});
