// The Killer Croc model (scripts/build-killer-croc.mjs -> packages/client/public/models/animals/killer-croc.glb): budgets, rig, clips, and that the
// shipped file is exactly what the builder makes from the git-excluded source (the --check part skips without the source or ffmpeg).
// Rebuild with:  node scripts/build-killer-croc.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const OUT = resolve(ROOT, 'packages/client/public/models/animals/killer-croc.glb');
const SRC = resolve(ROOT, 'killer_croc_-_textured_and_rigged.glb');
const hasFfmpeg = !spawnSync('ffmpeg', ['-version']).error || !!process.env.FFMPEG || existsSync(resolve(process.env.HOME ?? '', '.local/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-v9.0.2'));

function load(): { j: any; bin: Buffer; bytes: number } {
  const b = readFileSync(OUT), jl = b.readUInt32LE(12);
  const j = JSON.parse(b.toString('utf8', 20, 20 + jl));
  const bl = b.readUInt32LE(20 + jl);
  return { j, bin: b.subarray(28 + jl, 28 + jl + bl), bytes: b.length };
}
const acc = (j: any, bin: Buffer, i: number): { count: number; data: ArrayLike<number>; comps: number } => {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView], comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type as 'SCALAR'] as number;
  const off = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), n = a.count * comps;
  const T = a.componentType === 5126 ? Float32Array : a.componentType === 5123 ? Uint16Array : a.componentType === 5125 ? Uint32Array : Uint8Array;
  const copy = bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + n * T.BYTES_PER_ELEMENT);
  return { count: a.count, comps, data: new T(copy) };
};

describe('killer-croc.glb', () => {
  const { j, bin, bytes } = load();
  it('fits the budget: under 4 MB, one image, two LODs of about 28 k and 8 k triangles', () => {
    expect(bytes).toBeLessThan(4_000_000);
    expect(j.images).toHaveLength(1);
    const tris = (name: string): number => { const m = j.meshes[j.nodes.find((n: any) => n.name === name).mesh]; return m.primitives.reduce((s: number, p: any) => s + j.accessors[p.indices].count / 3, 0); };
    expect(tris('killer_croc')).toBeLessThanOrEqual(30000); expect(tris('killer_croc')).toBeGreaterThan(20000);
    expect(tris('killer_croc_lod1')).toBeLessThanOrEqual(9000); expect(tris('killer_croc_lod1')).toBeGreaterThan(5000);
  });
  it('has one clean skeleton of 45 to 60 bones with the expected names', () => {
    expect(j.skins).toHaveLength(1);
    const n = j.skins[0].joints.length; expect(n).toBeGreaterThanOrEqual(45); expect(n).toBeLessThanOrEqual(60);
    const names = new Set(j.skins[0].joints.map((i: number) => j.nodes[i].name));
    for (const b of ['root', 'hips', 'spine1', 'spine3', 'neck', 'head', 'jaw', 'upperarm_L', 'forearm_R', 'hand_L', 'thigh_R', 'shin_L', 'foot_R', 'toe_L', 'tail1', 'tail8', 'cloth_F']) expect(names.has(b), b).toBe(true);
  });
  it('is 2.4 m tall, feet on y = 0, facing +Z, in metres', () => {
    const p = j.meshes[j.nodes.find((n: any) => n.name === 'killer_croc').mesh].primitives[0];
    const a = j.accessors[p.attributes.POSITION], mn = a.min as number[], mx = a.max as number[];
    expect(Math.max(...j.meshes.flatMap((m: any) => m.primitives).map((q: any) => j.accessors[q.attributes.POSITION].max[1]))).toBeCloseTo(2.4, 1);
    expect(mn[1]).toBeGreaterThan(-0.2); expect(mn[1]).toBeLessThan(0.2);
    expect(mx[0] - mn[0]).toBeLessThan(2.6); expect(mx[0] - mn[0]).toBeGreaterThan(1);
    const world = (name: string): number[] => { const idx = (j.nodes as any[]).findIndex(x => x.name === name); const par = new Map<number, number>(); (j.nodes as any[]).forEach((x, k) => (x.children ?? []).forEach((c: number) => par.set(c, k))); let s = [0, 0, 0]; for (let k: number | undefined = idx; k !== undefined; k = par.get(k)) { const t = (j.nodes[k].translation ?? [0, 0, 0]) as number[]; s = s.map((v, c) => v + t[c]!); } return s; };
    expect(world('head')[2]!).toBeGreaterThan(world('hips')[2]!);
    expect(world('tail8')[2]!).toBeLessThan(world('hips')[2]! - 0.5);
    expect(world('head')[1]!).toBeGreaterThan(1.5);
  });
  it('has valid weights on every vertex of both meshes (four joints, normalised, in range)', () => {
    const nj = j.skins[0].joints.length;
    for (const m of j.meshes) for (const p of m.primitives) {
      const J = acc(j, bin, p.attributes.JOINTS_0), W = acc(j, bin, p.attributes.WEIGHTS_0);
      expect(J.count).toBe(j.accessors[p.attributes.POSITION].count);
      for (let v = 0; v < J.count; v++) {
        let s = 0; for (let k = 0; k < 4; k++) { s += W.data[v * 4 + k]!; if (W.data[v * 4 + k]! > 0) expect(J.data[v * 4 + k]!).toBeLessThan(nj); }
        expect(s).toBe(255);
      }
    }
  });
  it('carries the nine clips with the authored durations, aimed at skeleton joints, and the same table in the scene extras', () => {
    const want: Record<string, number> = { idle: 4, walk: 1.2, run: 0.7, swing_overhead: 1.5, swing_sweep: 1.4, swing_backhand: 0.9, roar: 2, hurt: 0.5, death: 2.5 };
    expect(j.animations.map((a: any) => a.name).sort()).toEqual(Object.keys(want).sort());
    const joints = new Set<number>(j.skins[0].joints);
    for (const a of j.animations) {
      const end = Math.max(...a.samplers.map((s: any) => j.accessors[s.input].max[0] as number));
      expect(end, a.name).toBeCloseTo(want[a.name]!, 1);
      expect(a.channels.length).toBeGreaterThan(20);
      for (const c of a.channels) expect(joints.has(c.target.node)).toBe(true);
    }
    const ex = j.nodes.find((n: any) => n.extras?.clips)?.extras;
    expect(ex.clips.swing_overhead.impact).toBeCloseTo(1.1, 3); expect(ex.clips.swing_sweep.impact).toBeCloseTo(0.7, 3); expect(ex.clips.swing_backhand.impact).toBeCloseTo(0.3333, 3);
    expect(ex.clips.walk.naturalSpeed).toBeCloseTo(0.875, 3); expect(ex.clips.run.naturalSpeed).toBeCloseTo(3, 3);
  });
  it('loops are seamless: the last key of idle, walk and run equals the first', () => {
    for (const name of ['idle', 'walk', 'run']) {
      const a = j.animations.find((x: any) => x.name === name);
      for (const c of a.channels) {
        if (c.target.path !== 'rotation') continue;
        const s = a.samplers[c.sampler], o = acc(j, bin, s.output).data, n = o.length / 4;
        const d = [0, 1, 2, 3].reduce((t, k) => t + Math.abs(o[k]! - o[(n - 1) * 4 + k]!), 0);
        expect(d, `${name} ${j.nodes[c.target.node].name}`).toBeLessThan(0.02);
      }
    }
  });
  it.skipIf(!existsSync(SRC) || !hasFfmpeg)('is exactly what the builder makes from the source (--check)', () => {
    const r = spawnSync('node', [resolve(ROOT, 'scripts/build-killer-croc.mjs'), '--check'], { cwd: ROOT, maxBuffer: 1 << 28 });
    expect(r.status, String(r.stdout) + String(r.stderr)).toBe(0);
  }, 300000);
});
