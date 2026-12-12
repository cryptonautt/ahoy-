import { describe, expect, it } from 'vitest';
import { allCaves, caveDepth, caveFloorY, caveRoofY } from '@ahoy/shared';
import { TORCH_CAPS, TORCH_OFF, TORCH_ON, TorchSet, planEntranceTorches, planInteriorTorches, torchKitGeometry, torchLit } from './cave-torches';
import { planExit } from './cave-exit';
import type { Quality } from '../state/store';

const Q: Quality[] = ['low', 'medium', 'high'];

describe('interior torch plan', () => {
  it('plants torches on open rock beside the way, never in rock or the route', () => {
    for (const c of allCaves()) {
      const sites = planInteriorTorches(c, 'high');
      expect(sites.length, c.id).toBeGreaterThanOrEqual(3);
      for (const s of sites) {
        const d = caveDepth(c, s.x, s.z).d;
        expect(d, `${c.id} ${s.kind} depth`).toBeGreaterThan(-1.3);
        expect(d, `${c.id} ${s.kind} depth`).toBeLessThan(1.3);
        expect(caveRoofY(c, s.x, s.z) - s.y, `${c.id} roof gap`).toBeGreaterThan(1.2);
        expect(Math.abs(s.y - caveFloorY(c, s.x, s.z)), c.id).toBeLessThan(0.3);
        expect(Math.hypot(s.nx, s.nz)).toBeCloseTo(1, 3);
        // open floor in front of it, and its spot is not the walking route's middle
        expect(caveDepth(c, s.x + s.nx * 1.4, s.z + s.nz * 1.4).d, `${c.id} in front`).toBeGreaterThan(0.2);
        expect(Math.hypot(s.x - c.spawn.x, s.z - c.spawn.z)).toBeGreaterThan(0.5);
      }
    }
  });
  it('flanks the exit opening with a pair', () => {
    for (const c of allCaves()) {
      const ex = planExit(c), pair = planInteriorTorches(c, 'low').filter(s => s.kind === 'exit');
      expect(pair.length, c.id).toBeGreaterThanOrEqual(1);
      for (const s of pair) expect(Math.hypot(s.x - ex.x, s.z - ex.z), c.id).toBeLessThan(9);
    }
  });
  it('spaces tunnel torches, keeps the arena centre disc clear and adds a pair at the gate', () => {
    for (const c of allCaves()) {
      const sites = planInteriorTorches(c, 'high'), tun = sites.filter(s => s.kind === 'tunnel' || s.kind === 'hall');
      for (let i = 0; i < tun.length; i++) for (let j = i + 1; j < tun.length; j++) expect(Math.hypot(tun[i]!.x - tun[j]!.x, tun[i]!.z - tun[j]!.z), c.id).toBeGreaterThanOrEqual(5);
      if (c.arena) {
        for (const s of sites) expect(Math.hypot(s.x - c.arena.x, s.z - c.arena.z), 'arena disc').toBeGreaterThan(c.arena.r * 0.7);
        expect(sites.filter(s => s.kind === 'gate').length).toBeGreaterThanOrEqual(1);
      }
    }
  });
  it('is deterministic and capped per quality tier', () => {
    for (const c of allCaves()) {
      for (const q of Q) {
        const a = planInteriorTorches(c, q), b = planInteriorTorches(c, q);
        expect(a).toEqual(b);
        expect(a.length).toBeLessThanOrEqual(TORCH_CAPS[q].inside);
      }
      expect(planInteriorTorches(c, 'low').length).toBeLessThanOrEqual(planInteriorTorches(c, 'high').length);
    }
  });
});

describe('entrance torches', () => {
  it('has two posts clear of the face rocks and one on the recess wall', () => {
    for (const c of allCaves()) {
      const t = planEntranceTorches(c);
      expect(t.map(s => s.mount).sort()).toEqual(['post', 'post', 'wall']);
      expect(t.every(s => !s.inside)).toBe(true);
      const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
      for (const s of t.filter(x => x.mount === 'post')) {
        const dx = s.x - c.x, dz = s.z - c.z, u = dx * cy - dz * sy;
        expect(Math.abs(u), c.id).toBeGreaterThan(c.mouth.halfW);   // beside the opening, not in the doorway
      }
      expect(planEntranceTorches(c)).toEqual(t);
    }
  });
});

describe('lit state', () => {
  it('inside torches always burn; outside ones follow daylight', () => {
    for (const d of [0, 0.2, 0.5, 1]) expect(torchLit(true, d)).toBe(1);
    expect(torchLit(false, 1)).toBe(0);
    expect(torchLit(false, TORCH_ON)).toBe(0);
    expect(torchLit(false, TORCH_OFF)).toBe(1);
    expect(torchLit(false, 0)).toBe(1);
    let prev = 1; for (let d = 0; d <= 1.0001; d += 0.05) { const l = torchLit(false, d); expect(l).toBeLessThanOrEqual(prev + 1e-9); prev = l; }
  });
});

describe('TorchSet', () => {
  it('builds a finite kit, one flame per torch, and frees what it made', () => {
    const g = torchKitGeometry();
    expect(Array.from(g.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count);
    const c = allCaves()[0]!, sites = planInteriorTorches(c, 'medium');
    const set = new TorchSet(sites, 'medium', (x, z) => caveFloorY(c, x, z));
    expect(set.flames.length).toBe(sites.length);
    set.update(1, null, 0); expect(set.group.children.some(o => !o.visible)).toBe(true);
    set.update(1, null, 1); expect(set.group.children.every(o => o.visible)).toBe(true);
    set.dispose(); expect(set.group.parent).toBeNull();
    set.update(2, null, 1);   // harmless after dispose
  });
});
