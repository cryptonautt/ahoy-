import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { acquireDetailTexture, detailTextureRefs, oceanDetailData, oceanDetailSize, releaseDetailTexture, seaDetail, shallowness, tileableNoise, waterColorAtDepth } from './ocean-textures';
import { Ocean } from './ocean';

describe('ocean detail texture data', () => {
  it('is deterministic, sized, and has varied slopes', () => {
    const a = oceanDetailData(64, 3), b = oceanDetailData(64, 3);
    expect(a.data.length).toBe(64 * 64 * 4);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    let min = 255, max = 0;
    for (let i = 0; i < a.data.length; i += 4) { min = Math.min(min, a.data[i]!); max = Math.max(max, a.data[i]!); }
    expect(max - min).toBeGreaterThan(20);
  });

  it('tiles: noise wraps, so the left/right neighbours of the edge are continuous', () => {
    const n = tileableNoise(64, 8, 5);
    for (let y = 0; y < 64; y++) expect(Math.abs(n[y * 64]! - n[y * 64 + 63]!)).toBeLessThan(0.2);
    const d = oceanDetailData(64, 5).data;
    // slope at the wrap seam is as smooth as inside the tile
    let seam = 0, inner = 0;
    for (let y = 0; y < 64; y++) { seam += Math.abs(d[(y * 64) * 4]! - d[(y * 64 + 63) * 4]!); inner += Math.abs(d[(y * 64 + 31) * 4]! - d[(y * 64 + 32) * 4]!); }
    expect(seam).toBeLessThan(inner * 2 + 64 * 6);
  });

  it('keeps tiles within the size budget', () => {
    expect(oceanDetailSize('low')).toBeLessThanOrEqual(512);
    expect(oceanDetailSize('high')).toBeLessThanOrEqual(512);
  });
});

describe('sea look helpers', () => {
  it('shallowness is 1 at the shore, 0 in open water, monotonic', () => {
    expect(shallowness(0)).toBe(1);
    expect(shallowness(1)).toBe(0);
    expect(shallowness(0.3)).toBeGreaterThan(shallowness(0.6));
  });
  it('colour goes from turquoise (shallow) to the deep colour offshore', () => {
    const deep: [number, number, number] = [0.05, 0.22, 0.34], shallow: [number, number, number] = [0.12, 0.5, 0.56];
    const near = waterColorAtDepth(0.3, deep, shallow), far = waterColorAtDepth(30, deep, shallow);
    expect(near[1]).toBeGreaterThan(far[1]);
    expect(far[2]).toBeGreaterThan(far[0]);
  });
  it('storms are rougher than calm seas', () => {
    const calm = seaDetail(0.85, 0, 0), storm = seaDetail(1.25, 1, 1);
    expect(storm.normalStrength).toBeGreaterThan(calm.normalStrength);
    expect(storm.glintPower).toBeLessThan(calm.glintPower);
    expect(storm.foam).toBeGreaterThan(calm.foam);
    expect(calm.normalStrength).toBeGreaterThan(0);
  });
});

describe('detail texture ownership', () => {
  it('shares one texture and frees it with the last release', () => {
    const base = detailTextureRefs();
    const a = acquireDetailTexture(), b = acquireDetailTexture();
    expect(a).toBe(b);
    let disposed = 0;
    a.addEventListener('dispose', () => { disposed++; });
    releaseDetailTexture();
    if (base === 0) { expect(disposed).toBe(0); releaseDetailTexture(); expect(disposed).toBe(1); } else { releaseDetailTexture(); }
    expect(detailTextureRefs()).toBe(base);
  });

  it('Ocean hides its private uniforms from the atmosphere and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const base = detailTextureRefs();
    const o = new Ocean(scene);
    expect(o.uniforms.uDetailMap).toBeUndefined();
    expect(o.uniforms.uDeep).toBeDefined();
    o.update(1, 0, 0);
    o.dispose(); o.dispose();
    expect(detailTextureRefs()).toBe(base);
  });
});
