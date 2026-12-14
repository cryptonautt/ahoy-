import { describe, expect, it } from 'vitest';
import * as T from 'three';
import { sculptReferenceBody } from './reference-body';
import { scanHeadParts } from './captain-scan';
import { HEAD_SCALE } from './captain-body';
import { CHARACTER_SURFACES, characterMaterial, ownCharacterMaterial } from './materials';
import { FABRIC_SIZE, acquireFabricTexture, fabricPixels, fabricTexture, fabricTextureAlive, releaseFabricTexture } from './fabric-texture';

describe('player captain proportions', () => {
  it('has a realistic head (1/8.5 .. 1/7 of the crown height) and an adult height', () => {
    const head = scanHeadParts('high').find((p) => p.name === 'head')!.geo.getAttribute('position');
    let crown = -9, chin = 9;
    for (let i = 0; i < head.count; i++) {
      const y = 1.6 + (head.getY(i) - 1.6) * HEAD_SCALE;
      crown = Math.max(crown, y);
      if (head.getZ(i) * HEAD_SCALE > 0.1 && head.getY(i) > 1.69 && y < chin) chin = y; // front of the face, above the neck
    }
    expect(crown).toBeGreaterThan(1.8); expect(crown).toBeLessThan(2.0);
    const ratio = (crown - chin) / crown;
    expect(ratio).toBeGreaterThan(1 / 8.5); expect(ratio).toBeLessThan(1 / 7);
  });
  it('is no taller than the shared 2.1 m character height with the hat on', () => {
    const s = sculptReferenceBody('player-captain', 'low');
    const box = new T.Box3();
    for (const g of s.parts) { g.computeBoundingBox(); box.union(g.boundingBox!); }
    expect(box.max.y).toBeLessThan(2.1); expect(box.max.y).toBeGreaterThan(1.85);
  });
});

describe('matte natural look', () => {
  it('has no glow: no emissive, rim or self-lighting on the shared materials, matte dielectrics', () => {
    for (const m of [characterMaterial(), ownCharacterMaterial()]) {
      expect(m.emissive.getHex()).toBe(0);
      expect(m.rim.getHex()).toBe(0);
      expect(m.selfLit.value).toBe(0);
      expect(m.metalness).toBe(0);
    }
    for (const k of ['cloth', 'leather', 'skin', 'hair', 'wood'] as const) {
      expect(CHARACTER_SURFACES[k][0]).toBeGreaterThanOrEqual(0.7); expect(CHARACTER_SURFACES[k][1]).toBe(0);
    }
  });
  it('colours of cloth are muted (low saturation)', () => {
    const s = sculptReferenceBody('player-captain', 'low');
    const col = new T.Color();
    for (const g of s.parts) {
      const c = g.getAttribute('color'); const hsl = { h: 0, s: 0, l: 0 };
      for (let i = 0; i < c.count; i += 97) { col.setRGB(c.getX(i), c.getY(i), c.getZ(i)); col.getHSL(hsl); expect(hsl.s).toBeLessThan(0.85); }
    }
  });
});

describe('fabric texture', () => {
  it('is generated without a DOM, tileable-sized, varied and cached/disposed by refcount', () => {
    const px = fabricPixels();
    expect(px.length).toBe(FABRIC_SIZE * FABRIC_SIZE * 4);
    for (let ch = 0; ch < 4; ch++) { let lo = 255, hi = 0; for (let i = ch; i < px.length; i += 4) { lo = Math.min(lo, px[i]); hi = Math.max(hi, px[i]); } expect(hi - lo, `channel ${ch}`).toBeGreaterThan(60); }
    expect(fabricTextureAlive()).toBe(false);
    acquireFabricTexture(); acquireFabricTexture();
    expect(fabricTexture()).toBe(fabricTexture());
    releaseFabricTexture(); expect(fabricTextureAlive()).toBe(true);
    releaseFabricTexture(); expect(fabricTextureAlive()).toBe(false);
  });
});
