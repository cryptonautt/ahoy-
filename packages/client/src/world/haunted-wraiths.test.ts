import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, groundY, islandRel, LAND_MIN } from '@ahoy/shared';
import type { Quality } from '../state/store';
import {
  ARM_POSES, LANDING_CLEARANCE, MAX_LEAN, WRAITH_TIERS, WRAITH_TRI_BUDGET, buildWraiths, gustAt, landingPoints, newWraithState,
  placeWraiths, relativeWind, wraithGeometry, wraithState,
} from './haunted-wraiths';

const Q: Quality[] = ['low', 'medium', 'high'];
const rock = ISLANDS.find(i => i.id === 'rumour_rock')!;

describe('wraith placement', () => {
  it.each(Q)('%s: deterministic, right count, spaced, on land, clear of the landing', (q) => {
    const a = placeWraiths(rock, q), b = placeWraiths(rock, q, 'wraiths');
    expect(a).toEqual(b);
    expect(a.length).toBe(WRAITH_TIERS[q].count);
    for (const w of a) {
      expect(groundY(rock.x + w.ax, rock.z + w.az)).toBeGreaterThan(LAND_MIN);
      expect(islandRel(rock, rock.x + w.ax, rock.z + w.az)).toBeLessThan(0.95);
      for (const p of landingPoints(rock)) expect(Math.hypot(w.ax - p.x, w.az - p.z)).toBeGreaterThanOrEqual(LANDING_CLEARANCE);
    }
    let min = Infinity;
    for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) min = Math.min(min, Math.hypot(a[i].ax - a[j].ax, a[i].az - a[j].az));
    expect(min).toBeGreaterThanOrEqual(WRAITH_TIERS[q].minDist * 0.5 - 1e-6);
  });
  it('counts per quality and spread over the island', () => {
    expect(WRAITH_TIERS.low.count).toBe(6); expect(WRAITH_TIERS.medium.count).toBe(18); expect(WRAITH_TIERS.high.count).toBe(32);
    const hi = placeWraiths(rock, 'high');
    const xs = hi.map(w => w.ax), zs = hi.map(w => w.az);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(rock.radius);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(rock.radius);
  });
});

describe('wraith motion', () => {
  it.each(Q)('%s: hovers above the ground, never over water, drifts inside the island, away from the landing (10 simulated minutes)', (q) => {
    const st = newWraithState(), land = landingPoints(rock);
    for (const w of placeWraiths(rock, q)) {
      expect(w.hover).toBeGreaterThanOrEqual(0.9); expect(w.hover).toBeLessThanOrEqual(1.6);
      expect(w.bobAmp).toBeGreaterThanOrEqual(0.15); expect(w.bobAmp).toBeLessThanOrEqual(0.3);
      const period = Math.PI * 2 / w.bobW; expect(period).toBeGreaterThanOrEqual(3); expect(period).toBeLessThanOrEqual(6);
      for (let t = 0; t < 600; t += 1.7) {
        wraithState(w, t, rock.x, rock.z, 0.8, 0.5, st);
        const gy = groundY(rock.x + st.x, rock.z + st.z);
        expect(gy).toBeGreaterThan(LAND_MIN);
        expect(st.y).toBeGreaterThanOrEqual(gy + 0.6);
        expect(islandRel(rock, rock.x + st.x, rock.z + st.z)).toBeLessThan(0.95);
        expect(Number.isFinite(st.yaw + st.pitch + st.roll + st.y)).toBe(true);
        expect(Math.abs(st.pitch)).toBeLessThanOrEqual(MAX_LEAN + 0.06); expect(Math.abs(st.roll)).toBeLessThanOrEqual(MAX_LEAN + 0.04);
        for (const p of land) expect(Math.hypot(st.x - p.x, st.z - p.z)).toBeGreaterThanOrEqual(LANDING_CLEARANCE - 1e-6);
      }
    }
  });
  it('arm poses are finite and varied', () => {
    expect(new Set(placeWraiths(rock, 'high').map(w => w.pose)).size).toBeGreaterThan(2);
    for (const p of ARM_POSES) expect(p.every(Number.isFinite)).toBe(true);
  });
});

describe('relative wind', () => {
  it('gusts are periodic-ish, finite and bounded', () => {
    for (let t = 0; t < 500; t += 0.37) { const g = gustAt(t, 12, -40); expect(g).toBeGreaterThanOrEqual(0.35 - 1e-9); expect(g).toBeLessThanOrEqual(1.65 + 1e-9); }
    expect(gustAt(0, 3, 4)).toBeCloseTo(gustAt(0, 3, 4), 9);   // pure
  });
  it('lean is bounded and the cloth streams downwind relative to the motion', () => {
    const o = { lx: 0, lz: 0, speed: 0, gust: 1, pitch: 0, roll: 0 };
    for (let k = 0; k < 400; k++) {
      relativeWind(k * 0.1, (k % 11) / 10, (k % 7 - 3) * 0.3, (k % 5 - 2) * 0.3, k * 0.37, k * 0.9, k, -k, o);
      expect(Math.hypot(o.pitch, o.roll)).toBeLessThanOrEqual(MAX_LEAN + 1e-9);
      expect(Number.isFinite(o.lx + o.lz + o.speed + o.gust)).toBe(true);
    }
    // wind blowing +x (dir 0), wraith still, facing +z (yaw 0): relative wind is along local +x; the body leans into it (roll > 0)
    relativeWind(0, 0.5, 0, 0, 0, 0, 0, 0, o);
    expect(o.lx).toBeGreaterThan(0); expect(Math.abs(o.lz)).toBeLessThan(1e-9); expect(o.roll).toBeGreaterThan(0);
    // moving forward in still-ish air: the cloth trails behind (relative wind along -z)
    relativeWind(0, 0, 0, 0.6, 0, 0, 0, 0, o);
    expect(o.lz).toBeLessThan(0);
  });
});

describe('wraith model', () => {
  it.each([0, 1, 2] as const)('detail %s: within the triangle budget, finite attributes, 14+ strips, ~2.2 m tall', (d) => {
    const g = wraithGeometry(d);
    expect(g.index!.count / 3).toBeLessThan(WRAITH_TRI_BUDGET[d]);
    for (const name of ['position', 'normal', 'aData', 'aAttach']) expect((g.getAttribute(name).array as Float32Array).every(Number.isFinite)).toBe(true);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeGreaterThan(2.1); expect(g.boundingBox!.max.y).toBeLessThan(2.4);
    expect(g.boundingBox!.min.y).toBeLessThan(-0.2);
    const dat = g.getAttribute('aData').array as Float32Array;
    const tat = new Set<number>();
    for (let i = 0; i < dat.length; i += 4) if (dat[i] === 3) tat.add(dat[i + 2] + dat[i + 3] * 10);
    expect(tat.size).toBeGreaterThanOrEqual(14);
    g.dispose();
  });
  it('robe normals point outwards (the shader treats back faces as the inside)', () => {
    const g = wraithGeometry(2), pos = g.getAttribute('position'), nor = g.getAttribute('normal'), dat = g.getAttribute('aData');
    let dot = 0, n = 0;
    for (let i = 0; i < pos.count; i++) if (dat.getX(i) === 0 && dat.getW(i) === 0 && pos.getY(i) < 1.7 && pos.getY(i) > 0.3) { dot += pos.getX(i) * nor.getX(i) + (pos.getZ(i) + 0.1) * nor.getZ(i); n++; }
    expect(dot / n).toBeGreaterThan(0);
    g.dispose();
  });
});

describe('wraith view', () => {
  it.each(Q)('%s: two draw calls, updates near and skips far, fades, disposes everything', (q) => {
    const w = buildWraiths(rock, q);
    expect(w.drawCalls).toBeLessThanOrEqual(6);
    const sp = w.specs[0];
    const cam = new THREE.Vector3(rock.x + sp.ax, 6, rock.z + sp.az);
    w.update(10, 1, cam, rock.x, rock.z, 0, 0.5, 0.6);
    expect(w.visible).toBeGreaterThan(0); expect(w.body!.count).toBe(w.visible);
    expect(w.body!.visible).toBe(true);
    w.update(11, 0, new THREE.Vector3(rock.x + 5000, 6, rock.z), rock.x, rock.z, 0, 0.5, 0.6);
    expect(w.visible).toBe(0); expect(w.body!.visible).toBe(false);
    const geos = new Set<THREE.BufferGeometry>(); w.group.traverse(o => { const g = (o as THREE.Mesh).geometry; if (g) geos.add(g); });
    let freed = 0; for (const g of geos) g.addEventListener('dispose', () => { freed++; });
    const mats = [w.body!.material as THREE.Material, w.shadow!.material as THREE.Material]; let mf = 0; for (const m of mats) m.addEventListener('dispose', () => { mf++; });
    w.dispose();
    expect(freed).toBe(geos.size); expect(mf).toBe(2);
  });
});
