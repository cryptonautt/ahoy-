import { describe, expect, it } from 'vitest';
import { ISLANDS, seabedDepth } from '@ahoy/shared';
import { decorFor, hash01, underwaterFog } from './underwater';
import { CREATURE_CAP } from './sealife';

type Cfg = Parameters<typeof decorFor>[3];
const cfg: Cfg = { rocks: 60, coral: 90, grass: 180, kelp: 26, shafts: 5, bubbles: 56 };
const lone = ISLANDS.find(i => i.id === 'lone_palm')!;

describe('underwater helpers', () => {
  it('hash01 is deterministic and in [0, 1)', () => {
    for (let i = -20; i < 20; i++) { const v = hash01(i, i * 3, 7); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); expect(hash01(i, i * 3, 7)).toBe(v); }
    expect(hash01(1, 2, 3)).not.toBe(hash01(2, 1, 3));
  });

  it('gets darker and shorter-sighted with depth', () => {
    const a = underwaterFog(1), b = underwaterFog(30);
    expect(b.far).toBeLessThan(a.far);
    expect(b.color.r + b.color.g + b.color.b).toBeLessThan(a.color.r + a.color.g + a.color.b);
    expect(underwaterFog(0).far).toBeGreaterThan(60);
  });

  it('scatters the same plants every time, only on seabed, within the caps', () => {
    const x = lone.x + lone.radius * 1.5, z = lone.z;
    const a = decorFor(x, z, 88, cfg), b = decorFor(x, z, 88, cfg);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(10);
    for (const d of a) { expect(d.y).toBeLessThan(-1); expect(seabedDepth(d.x, d.z)).toBeGreaterThan(1.1); }
    const count = (k: string) => a.filter(d => d.kind === k).length;
    expect(count('rock')).toBeLessThanOrEqual(cfg.rocks);
    expect(count('grass')).toBeLessThanOrEqual(cfg.grass);
    expect(count('coral') + count('grass')).toBeGreaterThan(0); // a reef has plants
  });

  it('puts nothing on dry land', () => {
    const land = decorFor(lone.x, lone.z, 14, cfg); // the middle of the island
    for (const d of land) expect(seabedDepth(d.x, d.z)).toBeGreaterThan(1.1);
  });

  it('draws fewer creatures at lower quality', () => {
    expect(CREATURE_CAP.low).toBeLessThan(CREATURE_CAP.medium);
    expect(CREATURE_CAP.medium).toBeLessThan(CREATURE_CAP.high);
  });
});

describe('shallows wildlife', () => {
  it('is off on low quality and capped on the others', async () => {
    const { SHALLOWS_CAP } = await import('./underwater');
    expect(SHALLOWS_CAP.low).toBe(0);
    expect(SHALLOWS_CAP.medium).toBeGreaterThan(0);
    expect(SHALLOWS_CAP.medium).toBeLessThanOrEqual(SHALLOWS_CAP.high);
  });
});
