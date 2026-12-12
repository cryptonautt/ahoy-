import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, type Building, type BuildingKind } from '@ahoy/shared';
import { buildBuilding, buildIslandBuildings, buildSettlementView, newBuildOut } from './settlements';
import { ADDON_REACH, buildingVariant, variantChimney } from './building-variants';
import { applyBuildingDetail, buildingAtlas, disposeBuildingAtlas } from './building-textures';
import { Mesher } from './mesher';
import { freeSpans } from './building-walls';
import { ruinedBuilding } from './ruined-landing';
import type { Quality } from '../state/store';

const def = ISLANDS[0];
const mk = (kind: BuildingKind, id: string, w = 6, d = 5, h = 2.8, roof: Building['roof'] = 'thatch'): Building =>
  ({ id, kind, x: def.x + 30, z: def.z + 5, y: 3, yaw: 0, w, d, h, roof });

describe('building variants', () => {
  it('are deterministic and ids differ', () => {
    const a = buildingVariant(mk('house', 'x.house1')), b = buildingVariant(mk('house', 'x.house1'));
    expect(a).toEqual(b);
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) { const v = buildingVariant(mk('house', `y.house${i}`)); seen.add(`${v.wall}|${v.shutter}|${v.pitch.toFixed(2)}|${Object.values(v.addons).join(',')}`); }
    expect(seen.size).toBeGreaterThan(10);
  });
  it('keeps the old chimney rule and sane ranges', () => {
    for (let i = 0; i < 40; i++) {
      const b = mk('house', `z.h${i}`), v = buildingVariant(b);
      expect(v.chimney).toBe(variantChimney(b));
      expect(Math.abs(v.doorU)).toBeLessThanOrEqual(0.28);
      expect(v.pitch).toBeGreaterThan(0.85); expect(v.pitch).toBeLessThan(1.2);
    }
    expect(buildingVariant(mk('tavern', 't', 10, 7.5, 3.4, 'tile')).chimney).toBe(true);
    expect(buildingVariant(mk('storehouse', 's', 6, 5, 3, 'plank')).chimney).toBe(false);
  });
});

describe('detailed buildings', () => {
  const KINDS: [BuildingKind, number, number, number, Building['roof']][] = [
    ['house', 6, 5, 2.8, 'thatch'], ['house', 6.5, 5, 2.8, 'tile'], ['house', 6, 5, 2.8, 'plank'], ['tavern', 10, 7.5, 3.4, 'tile'], ['longhouse', 15, 7, 3.2, 'thatch'],
    ['storehouse', 6, 5, 3, 'plank'], ['boat_shed', 7, 5, 2.6, 'plank'], ['hut', 3.6, 3.4, 2.2, 'thatch'], ['well', 2.2, 2.2, 1.1, 'none'], ['market_stall', 3, 2, 2.4, 'none'], ['dock', 3, 18, 1, 'none'],
  ];
  it.each(KINDS)('%s (%s roof) is finite and stays near its footprint', (kind, w, d, h, roof) => {
    const b = mk(kind, `t.${kind}.${roof}`, w, d, h, roof);
    const o = newBuildOut(); buildBuilding(b, def, 2, o);
    for (const v of [...o.solid.pos, ...o.solid.col, ...o.windows.pos]) expect(Number.isFinite(v)).toBe(true);
    expect(o.solid.mat.length).toBe(o.solid.pos.length / 3);
    if (kind === 'dock') return;
    const g = o.solid.toGeometry(), bb = g.boundingBox!;
    // Footprint plus roof overhang, porch, steps, pad and add-ons (the widest reaches ~2 m).
    const tol = 5.2;
    expect(bb.max.x - bb.min.x).toBeLessThan(w + tol); expect(bb.max.z - bb.min.z).toBeLessThan(d + tol + 1);
    expect(bb.max.x - bb.min.x).toBeGreaterThan(w * 0.9);
  });

  it('add-on reach table covers every add-on and stays within 2 m', () => {
    for (const r of Object.values(ADDON_REACH)) { expect(r).toBeGreaterThan(0); expect(r).toBeLessThanOrEqual(2); }
  });

  it('detail levels grow monotonically and level 0 has no windows', () => {
    for (const [kind, w, d, h, roof] of KINDS) {
      const b = mk(kind, `m.${kind}`, w, d, h, roof), t: number[] = [];
      for (const lv of [0, 1, 2] as const) { const o = newBuildOut(); buildBuilding(b, def, lv, o); t.push(o.solid.triangles + o.windows.triangles); if (lv === 0 && kind === 'house') expect(o.windows.triangles).toBe(0); }
      expect(t[1], kind).toBeGreaterThanOrEqual(t[0]); expect(t[2], kind).toBeGreaterThanOrEqual(t[1]);
    }
  });

  it('is deterministic', () => {
    const b = mk('tavern', 'det.tavern', 10, 7.5, 3.4, 'tile');
    const a = newBuildOut(), c = newBuildOut(); buildBuilding(b, def, 2, a); buildBuilding(b, def, 2, c);
    expect(a.solid.pos).toEqual(c.solid.pos); expect(a.solid.col).toEqual(c.solid.col);
  });

  it('keeps the chimney smoke, lit windows and the ruined variant', () => {
    let smokes = 0;
    for (let i = 0; i < 20; i++) { const o = newBuildOut(); buildBuilding(mk('house', `s.h${i}`), def, 2, o); smokes += o.smokes.length; expect(o.windows.triangles).toBeGreaterThan(0); }
    expect(smokes).toBeGreaterThan(3);
    const o = newBuildOut(); o.solid.base(0, 0, 0, 0);
    expect(ruinedBuilding(mk('storehouse', 'r.s', 6, 5, 3, 'plank'), 2, o)).toBe(true);
    expect(o.solid.triangles).toBeGreaterThan(0);
  });

  it('island triangle budgets hold on every quality', () => {
    for (const q of ['low', 'medium', 'high'] as Quality[]) for (const d of ISLANDS) expect(buildIslandBuildings(d, q).triangles).toBeLessThan(90_000);
  });
});

describe('wall openings', () => {
  it('freeSpans cuts a column around an opening', () => {
    expect(freeSpans([{ u0: 0, u1: 1, y0: 1, y1: 2 }], 0.2, 0.4, 0, 3)).toEqual([[0, 1], [2, 3]]);
    expect(freeSpans([{ u0: 5, u1: 6, y0: 1, y1: 2 }], 0.2, 0.4, 0, 3)).toEqual([[0, 3]]);
  });
});

describe('textures (no canvas in Node)', () => {
  it('generators return null and the material patch does nothing', () => {
    expect(buildingAtlas(128)).toBeNull();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    expect(applyBuildingDetail(mat, 'high')).toBe(false);
    expect(mat.onBeforeCompile).toBe(THREE.Material.prototype.onBeforeCompile);
    disposeBuildingAtlas(); mat.dispose();
  });
  it('the Mesher tags a surface kind on every vertex', () => {
    const m = new Mesher(); m.setMat(2).box(0, 0, 0, 1, 1, 1, '#fff'); m.setMat(0).box(0, 0, 0, 1, 1, 1, '#fff');
    expect(m.mat.length).toBe(m.pos.length / 3);
    expect(m.toGeometry().getAttribute('aMat').count).toBe(m.pos.length / 3);
  });
  it('a settlement view disposes cleanly', () => {
    const v = buildSettlementView(ISLANDS[0], 'medium');
    expect(v.wetMaterials).toHaveLength(2);
    v.dispose();
  });
});
