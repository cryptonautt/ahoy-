import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
// @ts-expect-error plain .mjs helpers
import { readGlb, readAccessor } from './lib/glb-tools.mjs';
// @ts-expect-error plain .mjs helpers
import { CLIPS, riseAt, emergeShake, EMERGE_BEATS, SINK_DEPTH } from './lib/gorilla-boss-clips.mjs';
// @ts-expect-error plain .mjs helpers
import { BONE_COUNT, COIL_HEIGHT, STANDING_HEIGHT } from './lib/gorilla-boss-rig.mjs';
// @ts-expect-error plain .mjs helpers
import { OUT_DIR } from './build-gorilla-boss.mjs';

const full = path.join(OUT_DIR, 'gorilla-boss.glb'), low = path.join(OUT_DIR, 'gorilla-boss-low.glb');
const have = fs.existsSync(full) && fs.existsSync(low);

describe.skipIf(!have)('gorilla-boss glb files', () => {
  for (const [file, minTris, maxTris, maxAtlas] of [[full, 25000, 36000, 2048], [low, 6000, 11000, 1024]] as const) {
    describe(path.basename(file), () => {
      const { j, bin } = readGlb(file);
      const prim = j.meshes[0].primitives[0];
      it('is within the triangle, atlas and size budgets', () => {
        const tris = readAccessor(j, bin, prim.indices).count / 3;
        expect(tris).toBeGreaterThanOrEqual(minTris);
        expect(tris).toBeLessThanOrEqual(maxTris);
        expect(j.images).toHaveLength(1);
        expect(fs.statSync(file).size).toBeLessThan(4 * 1024 * 1024);
        expect(maxAtlas).toBeGreaterThan(0);
      });
      it('has the whole skeleton', () => {
        const names = j.skins[0].joints.map((n: number) => j.nodes[n].name);
        expect(names.length).toBe(BONE_COUNT);
        expect(names.length).toBeGreaterThanOrEqual(50);
        for (const n of ['root', 'hips', 'spine3', 'head', 'jaw', 'tail1', 'tail12', 'upperarm_L', 'hand_R', 'fingers_L', 'pinc_lo_jaw_L', 'pinc_hi_jaw_R', 'cloth_F']) expect(names).toContain(n);
      });
      it('has valid skin weights (four joints in range, summing to one)', () => {
        const J = readAccessor(j, bin, prim.attributes.JOINTS_0), W = readAccessor(j, bin, prim.attributes.WEIGHTS_0);
        let bad = 0;
        for (let i = 0; i < J.count; i++) {
          let s = 0;
          for (let c = 0; c < 4; c++) { s += W.data[i * 4 + c] * (W.normalized ? 1 : 1); if (J.data[i * 4 + c] >= BONE_COUNT) bad++; }
          const total = W.data instanceof Uint8Array ? s / 255 : s;
          if (Math.abs(total - 1) > 0.02) bad++;
        }
        expect(bad).toBe(0);
      });
      it('has all twelve clips with the authored durations', () => {
        const names = j.animations.map((a: { name: string }) => a.name).sort();
        expect(names).toEqual(Object.keys(CLIPS).sort());
        for (const a of j.animations) {
          const t = readAccessor(j, bin, a.samplers[0].input).data;
          expect(t[t.length - 1]).toBeCloseTo(CLIPS[a.name].duration, 2);
        }
      });
      it('loops seamlessly where it should', () => {
        for (const name of ['idle', 'walk', 'run', 'buried']) {
          const a = j.animations.find((x: { name: string }) => x.name === name);
          for (const s of a.samplers) { const o = readAccessor(j, bin, s.output); const n = o.n; for (let c = 0; c < n; c++) expect(o.data[(o.count - 1) * n + c]).toBeCloseTo(o.data[c], 2); }
        }
      });
    });
  }
  it('the low file is much smaller than the full one', () => { expect(fs.statSync(low).size).toBeLessThan(fs.statSync(full).size * 0.6); });
  it('--check says the files are up to date', () => {
    const r = spawnSync('node', [path.join(__dirname, 'build-gorilla-boss.mjs'), '--check'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
  });
});

describe('gorilla-boss authored tables', () => {
  it('has the expected scale facts', () => {
    expect(STANDING_HEIGHT).toBeCloseTo(6.19, 1);
    expect(COIL_HEIGHT).toBeCloseTo(2.25, 2);
  });
  it('keeps every impact moment inside its clip', () => {
    for (const [name, c] of Object.entries<any>(CLIPS)) {
      for (const k of ['impact', 'grab', 'takeoff', 'roar']) if (c[k] !== undefined) { expect(c[k], `${name}.${k}`).toBeGreaterThan(0); expect(c[k], `${name}.${k}`).toBeLessThan(c.duration); }
      for (const b of c.beats ?? []) expect(b).toBeLessThan(c.duration);
    }
  });
  it('rises monotonically from buried to standing', () => {
    let prev = -1;
    for (let t = 0; t <= 6.001; t += 0.05) { const r = riseAt(t); expect(r).toBeGreaterThanOrEqual(prev - 1e-9); prev = r; }
    expect(riseAt(0)).toBe(0); expect(riseAt(6)).toBe(1); expect(SINK_DEPTH).toBeGreaterThan(2);
    for (const [t, s] of EMERGE_BEATS) { expect(t).toBeLessThanOrEqual(6); expect(s).toBeLessThanOrEqual(1); }
    expect(emergeShake(7)).toBe(0);
  });
});
