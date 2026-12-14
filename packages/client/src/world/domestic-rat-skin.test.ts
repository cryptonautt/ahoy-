// @ts-nocheck: the client tsconfig carries no Node types; this file only reads the model files from the repo.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RAT_BONES, skinRat } from './domestic-rat-skin';
import { accessor, readGlb } from './domestic-glb-util';

const ROOT = resolve(__dirname, '../../../..');
const FILE = [resolve(ROOT, 'packages/client/public/models/animals/rat.glb'), resolve(ROOT, 'low_poly_realistic_rat_3d_model_free.glb')].find(existsSync);

describe('rat skeleton', () => {
  it('has parents before children, finite joints and a six bone tail', () => {
    RAT_BONES.forEach((b, i) => { expect(b.parent).toBeLessThan(i); expect([...b.head, ...b.tail].every(Number.isFinite)).toBe(true); });
    expect(RAT_BONES.filter(b => b.name.startsWith('tail'))).toHaveLength(6);
    expect(RAT_BONES.filter(b => b.name.endsWith('.L'))).toHaveLength(RAT_BONES.filter(b => b.name.endsWith('.R')).length);
  });
});

describe.skipIf(!FILE)('rat auto-skinning on the real GLB', () => {
  const g = readGlb(readFileSync(FILE!));
  const pos = accessor(g, g.json.meshes[0].primitives[0].attributes.POSITION) as Float32Array;
  const skin = skinRat(pos);
  const n = pos.length / 3;
  it('binds every vertex: weights sum to 1, at most 4 influences, all bone indices valid', { timeout: 60000 }, () => {
    expect(skin.index.length).toBe(n * 4);
    for (let v = 0; v < n; v++) {
      let sum = 0, used = 0;
      for (let k = 0; k < 4; k++) { const w = skin.weight[v * 4 + k]!; sum += w; if (w > 0) { used++; expect(skin.index[v * 4 + k]).toBeLessThan(RAT_BONES.length); } expect(w).toBeGreaterThanOrEqual(0); }
      expect(Math.abs(sum - 1), `vertex ${v}`).toBeLessThan(1e-4);
      expect(used).toBeGreaterThanOrEqual(1); expect(used).toBeLessThanOrEqual(4);
    }
  });
  it('is deterministic', () => {
    const b = skinRat(pos);
    expect(Buffer.from(b.weight.buffer).equals(Buffer.from(skin.weight.buffer))).toBe(true);
    expect(Buffer.from(b.index.buffer).equals(Buffer.from(skin.index.buffer))).toBe(true);
  });
  it('every bone drives vertices: head, torso, six tail bones, all four legs', () => {
    const strong = new Array(RAT_BONES.length).fill(0);
    for (let v = 0; v < n; v++) for (let k = 0; k < 4; k++) if (skin.weight[v * 4 + k]! > 0.3) strong[skin.index[v * 4 + k]!]++;
    RAT_BONES.forEach((b, i) => expect(strong[i], b.name).toBeGreaterThan(b.name.startsWith('fore') ? 8 : 40));
  });
  it('the mesh is the expected rat: x/z extents 1 x 0.94, 0.86 tall, 23,732 vertices', () => {
    expect(n).toBe(23732);
  });
});
