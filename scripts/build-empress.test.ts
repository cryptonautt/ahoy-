import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
// @ts-expect-error plain .mjs helpers
import { readGlb, readAccessor } from './lib/glb-tools.mjs';
// @ts-expect-error plain .mjs helpers
import { CLIPS, JOINTS, beat, clipPose } from './lib/empress-rig.mjs';
// @ts-expect-error plain .mjs helpers
import { EMPRESS_SCALE, HEIGHT_M, OUT_DIR, SRC } from './build-empress.mjs';

const full = path.join(OUT_DIR, 'empress.glb'), low = path.join(OUT_DIR, 'empress-low.glb');
const have = fs.existsSync(full);

describe.skipIf(!have)('empress.glb', () => {
  const { j, bin } = readGlb(full);
  const prim = j.meshes[0].primitives[0];
  it('is within the triangle and size budgets', () => {
    expect(readAccessor(j, bin, prim.indices).count / 3).toBeLessThanOrEqual(40000);
    expect(readAccessor(j, bin, prim.indices).count / 3).toBeGreaterThanOrEqual(25000);
    expect(fs.statSync(full).size).toBeLessThanOrEqual(3 * 1024 * 1024);
    expect(fs.statSync(low).size).toBeLessThan(fs.statSync(full).size);
    expect(j.images).toHaveLength(1);
  });
  it('has the skeleton: spine, head, two arms, two wings with feather chains, skirt chains', () => {
    const names = j.skins[0].joints.map((n: number) => j.nodes[n].name);
    expect(names.length).toBe(JOINTS.length);
    expect(names.length).toBeGreaterThanOrEqual(50);
    for (const n of ['root', 'hips', 'spine', 'chest', 'neck', 'head', 'hand_L', 'hand_R', 'wing_wrist_L', 'wing_wrist_R', 'primary_out3_L', 'primary_mid2_R', 'secondary1_L', 'skirt_B2']) expect(names).toContain(n);
  });
  it('has the three clips, each looping back to its first key', () => {
    expect(j.animations.map((a: { name: string }) => a.name).sort()).toEqual(['cast', 'flap', 'hover']);
    for (const a of j.animations) {
      const dur = CLIPS[a.name].duration;
      const t = readAccessor(j, bin, a.samplers[0].input).data;
      expect(t[t.length - 1]).toBeCloseTo(dur, 3);
      for (const s of a.samplers) { const o = readAccessor(j, bin, s.output); const n = o.n; for (let c = 0; c < n; c++) expect(o.data[(o.count - 1) * n + c]).toBeCloseTo(o.data[c], 3); }
    }
    expect(CLIPS.flap.duration).toBeGreaterThanOrEqual(2.8);   // heavier, slower beat for the larger body
  });
  it('is metres, hem on y = 0, as tall as EMPRESS_SCALE says, facing +Z', () => {
    const p = readAccessor(j, bin, prim.attributes.POSITION).data;
    let minY = 1e9, maxY = -1e9, nose = 0, nn = 0;
    for (let i = 0; i < p.length; i += 3) { minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]); if (p[i + 1] > 0.78 * HEIGHT_M && p[i + 1] < 0.9 * HEIGHT_M) { nose += p[i + 2]; nn++; } }
    expect(minY).toBeCloseTo(0, 1);
    expect(maxY).toBeGreaterThanOrEqual(HEIGHT_M - 0.05); expect(maxY).toBeLessThan(HEIGHT_M + 0.3);   // the lengthened wings may top the crown a little
    expect(HEIGHT_M).toBeCloseTo(2.6 * EMPRESS_SCALE, 5);
    expect(nose / nn).toBeGreaterThan(0);      // her face is on +Z side of the head's centre line
  });
  it('weights the wings to the wing bones, the arms and the skirt to theirs, and every vertex sums to 1', () => {
    const jt = readAccessor(j, bin, prim.attributes.JOINTS_0).data, wt = readAccessor(j, bin, prim.attributes.WEIGHTS_0).data, p = readAccessor(j, bin, prim.attributes.POSITION).data;
    const names = j.skins[0].joints.map((n: number) => j.nodes[n].name);
    const wingW = (v: number) => { let s = 0; for (let k = 0; k < 4; k++) if (/^(wing_|primary|secondary|inner)/.test(names[jt[v * 4 + k]])) s += wt[v * 4 + k] / 255; return s; };
    let far = 0, farWing = 0, low = 0, lowWing = 0;
    for (let v = 0; v < p.length / 3; v++) {
      let sum = 0; for (let k = 0; k < 4; k++) sum += wt[v * 4 + k]; expect(sum).toBe(255);
      if (Math.abs(p[v * 3]) > 0.17 * HEIGHT_M * 1.6 && p[v * 3 + 1] > 0.45 * HEIGHT_M) { far++; if (wingW(v) > 0.5) farWing++; }
      if (p[v * 3 + 1] < 0.05 * HEIGHT_M) { low++; if (wingW(v) > 0.01) lowWing++; }
    }
    expect(far).toBeGreaterThan(500);
    expect(farWing / far).toBeGreaterThan(0.9);   // the far, high geometry is the wings
    expect(lowWing / low).toBeLessThan(0.02);     // the hem is not
  });
  it('the flap beat is periodic, bounded, slower going down than up, and never jumps', () => {
    let prev = beat(0), maxStep = 0, down = 0;
    for (let i = 1; i <= 1000; i++) { const b = beat(i / 1000); expect(Math.abs(b)).toBeLessThanOrEqual(1 + 1e-9); maxStep = Math.max(maxStep, Math.abs(b - prev)); if (b < prev) down++; prev = b; }
    expect(beat(0)).toBeCloseTo(beat(1), 9);
    expect(maxStep).toBeLessThan(0.02);
    expect(down / 1000).toBeGreaterThan(0.5);
    const a = clipPose('flap', 0), b = clipPose('flap', CLIPS.flap.duration);
    for (const k of Object.keys(a.euler)) for (let c = 0; c < 3; c++) expect(b.euler[k][c]).toBeCloseTo(a.euler[k][c], 6);
  });
});

describe('build-empress --check', () => {
  it('rebuilds byte for byte what is on disk (or says the scan is absent)', () => {
    const r = spawnSync('node', [path.join(__dirname, 'build-empress.mjs'), '--check'], { encoding: 'utf8', timeout: 120000 });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    if (!fs.existsSync(SRC)) expect(r.stdout).toContain('not present');
  }, 130000);
});
