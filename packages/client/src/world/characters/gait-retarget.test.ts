import { describe, expect, it } from 'vitest';
import { RUN_TABLE, WALK_TABLE } from './gait-data';
import {
  FOOT, TABLES, channelCount, footFloor, gaitPoseOut, maxStride, naturalSpeed, naturalStride, runWeight, sampleGait, solveGait, strideFor,
  type GaitDims, type GaitName,
} from './gait-retarget';
import { GaitState, REF_LEG, RUN_ENTER, RUN_EXIT, strideLength } from './locomotion';
import { BUILD_DIMS, BUILD_COUNT, Y } from './rig';
import { POSES, PoseState, type PoseCtx } from './poses';

const KINDS: GaitName[] = ['walk', 'run'];
const dimsFor = (b: number): GaitDims => ({ leg: Y.hipJoint - Y.ankle, hw: BUILD_DIMS[b].hw, ankle: Y.ankle, hipsAboveJoint: Y.hips - Y.hipJoint });

describe('gait-data tables', () => {
  it.each(KINDS)('%s: finite, closed loop (last = first), keys + 1 samples per channel', (k) => {
    const t = TABLES[k];
    expect(t.keys).toBe(k === 'walk' ? 32 : 24);
    for (const [name, a] of Object.entries(t.ch)) {
      expect(a.length, name).toBe(t.keys + 1);
      expect(a.every(Number.isFinite), name).toBe(true);
      expect(a[a.length - 1], name).toBe(a[0]);
    }
    expect(Object.keys(t.ch).length).toBe(channelCount);
  });

  it('uses the source cycle times', () => {
    expect(WALK_TABLE.duration).toBeCloseTo(1.033, 2);
    expect(RUN_TABLE.duration).toBeCloseTo(0.533, 2);
  });

  it.each(KINDS)('%s: left / right symmetric (right = left shifted half a cycle, lateral axes mirrored)', (k) => {
    const t = TABLES[k], h = t.keys / 2;
    const odd = ['px', 'pyaw', 'proll', 'cyaw', 'croll', 'hyaw', 'hroll'] as const;      // change sign with the mirror
    const even = ['py', 'pz', 'ppitch', 'cpitch', 'hpitch'] as const;
    for (const c of odd) for (let i = 0; i < t.keys; i++) expect(t.ch[c][(i + h) % t.keys] + t.ch[c][i], `${c}[${i}]`).toBeCloseTo(0, 4);
    for (const c of even) for (let i = 0; i < t.keys; i++) expect(t.ch[c][(i + h) % t.keys] - t.ch[c][i], `${c}[${i}]`).toBeCloseTo(0, 4);
  });

  it.each(KINDS)('%s: left foot strikes at phase 0 and the planted foot moves backward relative to the pelvis', (k) => {
    const t = TABLES[k], n = t.keys, fz = t.ch.fz, fc = t.ch.fc;
    // The left foot is forward-most within a key of phase 0 (heel strike), the right foot half a cycle later.
    let imax = 0; for (let i = 0; i < n; i++) if (fz[i] > fz[imax]) imax = i;
    expect(Math.min(imax, n - imax)).toBeLessThanOrEqual(1);
    // Flat contact begins right after the strike, and while planted the foot only moves back.
    let planted = 0;
    for (let i = 0; i < n; i++) if (fc[i] > 0.99) { planted++; expect(fz[(i + 1) % n] - fz[i], `${k} ${i}`).toBeLessThan(1e-6); }
    expect(planted).toBeGreaterThanOrEqual(k === 'walk' ? 10 : 3);
    expect(Math.abs(fz[0] - Math.max(...fz))).toBeLessThan(0.1);
    // Pelvis turns toward the swinging (right) leg at left strike: the left hip is forward so yaw < 0 (about +Y), the chest counter-rotates.
    // (A sprint keeps the pelvis nearly square and does all the counter-twist in the chest, so only the walk pins the pelvis.)
    if (k === 'walk') expect(t.ch.pyaw[0]).toBeLessThan(-0.03);
    expect(t.ch.cyaw[0]).toBeGreaterThan(0.03);
  });

  it('stride ratios are plausible and the run covers more ground per cycle than the walk', () => {
    // Per step (half a cycle) a walk covers ~0.5 .. 1.0 leg lengths and a run ~1.2 .. 2.5; derived from the clips:
    // walk 1.79 L per cycle (0.9 per step, 1.45 m/s at our leg), run 3.92 L per cycle (1.96 per step, 5.1 m/s).
    expect(WALK_TABLE.strideLL / 2).toBeGreaterThan(0.5); expect(WALK_TABLE.strideLL / 2).toBeLessThan(1.1);
    expect(RUN_TABLE.strideLL / 2).toBeGreaterThan(1.2); expect(RUN_TABLE.strideLL / 2).toBeLessThan(2.5);
    expect(RUN_TABLE.strideLL).toBeGreaterThan(WALK_TABLE.strideLL * 1.5);
    expect(naturalSpeed('walk', REF_LEG)).toBeGreaterThan(1.0); expect(naturalSpeed('walk', REF_LEG)).toBeLessThan(2.0);
    expect(naturalSpeed('run', REF_LEG)).toBeGreaterThan(3.5); expect(naturalSpeed('run', REF_LEG)).toBeLessThan(7);
  });

  it('arm swing is opposite the legs (left arm back when the left foot is forward), elbows bend more in the run', () => {
    for (const k of KINDS) {
      const t = TABLES[k], n = t.keys;
      const xs = Array.from({ length: n }, (_, i) => t.ch.fz[i]), ys = Array.from({ length: n }, (_, i) => t.ch.aswing[i]);
      const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
      let sxy = 0, sxx = 0, syy = 0;
      for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
      // aswing > 0 = arm back, fz > 0 = foot forward: same-side arm and leg move in anti-phase, so the correlation is positive.
      expect(sxy / Math.sqrt(sxx * syy), k).toBeGreaterThan(0.6);
    }
    const mean = (a: number[]) => a.slice(0, -1).reduce((x, y) => x + y) / (a.length - 1);
    expect(mean(RUN_TABLE.ch.aflex)).toBeGreaterThan(mean(WALK_TABLE.ch.aflex) + 0.5);
  });
});

describe('retargeted gait', () => {
  it('REF_LEG and the rig dims match rig.ts', () => {
    expect(REF_LEG).toBeCloseTo(Y.hipJoint - Y.ankle, 9);
    expect(footFloor(0)).toBeCloseTo(Y.ankle, 6);
    expect(FOOT.sole).toBeGreaterThan(0);
  });

  it('stride follows speed within the limits and is continuous in speed (no jump when the gait kind flips)', () => {
    for (const k of KINDS) {
      expect(strideFor(k, naturalSpeed(k, REF_LEG), REF_LEG)).toBeCloseTo(naturalStride(k, REF_LEG), 9);
      expect(strideFor(k, 99, REF_LEG)).toBeCloseTo(maxStride(k, REF_LEG), 9);
    }
    let prev = strideLength(0.3, 'walk');
    for (let v = 0.31; v <= 9; v += 0.01) { const d = strideLength(v, 'walk'); expect(Math.abs(d - prev), `v=${v}`).toBeLessThan(0.04); prev = d; }
    expect(runWeight(RUN_EXIT)).toBe(0); expect(runWeight(RUN_ENTER + 0.4)).toBe(1);
  });

  it('all builds, speeds and phases give finite targets, never below the ground, never beyond the leg reach', () => {
    const out = gaitPoseOut();
    for (let b = 0; b < BUILD_COUNT; b++) {
      const dims = dimsFor(b);
      for (let speed = 0.3; speed <= 9; speed += 0.6) {
        const D = strideLength(speed, 'walk'), w = runWeight(speed, RUN_EXIT, RUN_ENTER);
        for (let i = 0; i < 64; i++) {
          solveGait(out, i / 64, D, speed, w, dims);
          const hip = out.hipsY - dims.hipsAboveJoint;
          for (const v of [out.hipsX, out.hipsY, out.hipsZ, ...out.hips, ...out.spine, ...out.chest, ...out.head]) expect(Number.isFinite(v)).toBe(true);
          out.foot.forEach((f, j) => {
            const s = j === 0 ? 1 : -1;
            for (const v of [f.x, f.y, f.z, f.pitch, f.poleX, f.poleY, f.poleZ]) expect(Number.isFinite(v)).toBe(true);
            // Both sole contact points stay on or above the ground.
            const cp = Math.cos(f.pitch), sp = Math.sin(f.pitch);
            expect(f.y + FOOT.heelY * cp - FOOT.heelZ * sp, `heel b${b} v${speed} u${i}`).toBeGreaterThanOrEqual(FOOT.sole - 1e-9);
            expect(f.y + FOOT.toeY * cp - FOOT.toeZ * sp, `toe b${b} v${speed} u${i}`).toBeGreaterThanOrEqual(FOOT.sole - 1e-9);
            const reach = Math.hypot(f.x - (s * dims.hw + out.hipsX), f.y - hip, f.z - out.hipsZ);
            expect(reach, `reach b${b} v${speed} u${i}`).toBeLessThanOrEqual(dims.leg + 1e-9);
          });
        }
      }
    }
  });

  it('a planted foot does not slide: at every speed its world velocity is ~0 while flat on the ground', () => {
    const out = gaitPoseOut(), dims = dimsFor(1);
    for (const speed of [0.9, 1.45, 2.2, 3.0, 4.0, 5.1, 7.5]) {
      const g = new GaitState(), dt = 1 / 120;
      for (let i = 0; i < 400; i++) g.update(speed, dt);       // warm up to a steady phase
      const w = runWeight(speed, RUN_EXIT, RUN_ENTER);
      const prev: (number | null)[] = [null, null]; let flatFrames = 0;
      for (let i = 0; i < 480; i++) {
        g.update(speed, dt);
        solveGait(out, g.phase, g.stride, speed, w, dims);
        out.foot.forEach((f, j) => {
          const world = f.z + speed * i * dt;
          // Flat = ankle at the sole floor and the foot level: the part of the stance the tables hold still.
          const flat = f.contact > 0.995 && Math.abs(f.pitch) < 0.05;
          if (flat && prev[j] !== null) { expect(Math.abs(world - prev[j]!) / (speed * dt), `v=${speed}`).toBeLessThan(0.05); flatFrames++; }
          prev[j] = flat ? world : null;
        });
      }
      expect(flatFrames, `v=${speed}`).toBeGreaterThan(speed < 3 ? 60 : 10);
    }
  });

  it('stance foot moves back at the travel speed (no sliding) in the natural walk and run', () => {
    const out = gaitPoseOut(), dims = dimsFor(1);
    for (const k of KINDS) {
      const v = naturalSpeed(k, dims.leg), D = naturalStride(k, dims.leg), w = k === 'run' ? 1 : 0;
      const dphase = 1 / 600; let z0: number | null = null, n = 0, err = 0;
      for (let i = 0; i < 600; i++) {
        solveGait(out, i * dphase, D, v, w, dims);
        const f = out.foot[0];
        if (f.contact > 0.995) { if (z0 !== null) { err = Math.max(err, Math.abs((f.z - z0) + D * dphase)); n++; } z0 = f.z; } else z0 = null;
      }
      expect(n).toBeGreaterThan(30);
      expect(err, k).toBeLessThan(0.002 * D);       // per step the foot moves back by exactly the distance the root advanced
    }
  });

  it('walk <-> run cross-fade is continuous: bounded pose change per frame while the speed sweeps through the band', () => {
    const out = gaitPoseOut(), dims = dimsFor(1), prev = gaitPoseOut();
    const pack = (o: typeof out) => [o.hipsX, o.hipsY, o.hipsZ, ...o.hips, ...o.spine, ...o.chest, ...o.head, ...o.foot.flatMap((f) => [f.x, f.y, f.z, f.pitch]), ...o.arm.flatMap((a) => [a.swing, a.abd, a.flex])];
    const maxDelta = (from: number, to: number) => {
      const g = new GaitState(); let speed = from, worst = 0, last: number[] | null = null;
      for (let i = 0; i < 300; i++) {
        speed += Math.sign(to - from) * Math.min(Math.abs(to - speed), 4 * (1 / 60));          // ~4 m/s^2 acceleration
        g.update(speed, 1 / 60);
        solveGait(out, g.phase, g.stride, speed, runWeight(speed, RUN_EXIT, RUN_ENTER), dims);
        const cur = pack(out);
        if (last) for (let j = 0; j < cur.length; j++) worst = Math.max(worst, Math.abs(cur[j] - last[j]));
        last = cur;
      }
      void prev;
      return worst;
    };
    const steadyWalk = maxDelta(1.45, 1.45), steadyRun = maxDelta(5.1, 5.1);
    const up = maxDelta(1.45, 5.1), down = maxDelta(5.1, 1.45);
    const bound = 1.5 * Math.max(steadyWalk, steadyRun);
    expect(up).toBeLessThan(bound); expect(down).toBeLessThan(bound);
  });

  it('poses use it: walk and run produce the same output at the same speed (switching the pose never pops)', () => {
    const A = new PoseState(), B = new PoseState();
    for (const speed of [1.2, 2.9, 3.4, 5]) {
      const g = { phase: 0.37, stride: strideLength(speed, 'walk'), speed };
      const ctx: PoseCtx = { d: BUILD_DIMS[1], variant: 0, role: 'crew', T: 0, gait: g };
      POSES.walk(A, ctx); POSES.run(B, ctx);
      expect(A.legL.target.distanceTo(B.legL.target)).toBeLessThan(1e-12);
      expect(A.armR.elbow).toBeCloseTo(B.armR.elbow, 12);
      expect(A.hipsPos.distanceTo(B.hipsPos)).toBeLessThan(1e-12);
    }
  });
});

describe('sampling', () => {
  it('no sampling anomalies: sampleGait is periodic', () => {
    const L = new Float64Array(channelCount), R = new Float64Array(channelCount), L2 = new Float64Array(channelCount), R2 = new Float64Array(channelCount);
    for (const k of KINDS) { sampleGait(k, 0.3, L, R); sampleGait(k, 1.3, L2, R2); const r9 = (a: Float64Array) => Array.from(a).map((v) => +v.toFixed(9));
      expect(r9(L)).toEqual(r9(L2)); sampleGait(k, 0.8, L2, R2); expect(r9(R)).toEqual(r9(L2)); }
  });
});
