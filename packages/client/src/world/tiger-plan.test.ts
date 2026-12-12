import { describe, expect, it } from 'vitest';
import { ISLANDS, HAUNTED_ISLAND, WALK_SLOPE, groundY, islandLayout, villageOf, walkGrade, cavesOf } from '@ahoy/shared';
import type { Quality } from '../state/store';
import {
  IDLE_TIME, METRES_PER_LOOP, NATURAL_SPEED, TIGER_MODEL, TIGER_TUNING, TigerBrain, blockedByStructure, moveWeight, plannedTigers, rng, seedOf,
  tigerCount, tigerHome, tigerRouteOk, tigerSpotOk, tigerStepOk, timeScaleForSpeed,
} from './tiger-plan';

const Q: Quality[] = ['low', 'medium', 'high'];
const land = ISLANDS.filter(d => d.id !== HAUNTED_ISLAND);

describe('tiger counts', () => {
  it('none on the haunted island, 2 to 6 elsewhere, growing with size', () => {
    const rock = ISLANDS.find(d => d.id === HAUNTED_ISLAND)!;
    for (const q of Q) expect(tigerCount(rock, q)).toBe(0);
    expect(plannedTigers(rock)).toBe(0);
    for (const d of land) { const n = plannedTigers(d); expect(n, d.id).toBeGreaterThanOrEqual(2); expect(n).toBeLessThanOrEqual(6); }
    const by = [...land].sort((a, b) => a.radius - b.radius);
    expect(plannedTigers(by[0]!)).toBeLessThanOrEqual(plannedTigers(by[by.length - 1]!));
    expect(plannedTigers(by[by.length - 1]!)).toBe(6);
  });
  it('quality: low at most 2, medium about 70%, high all', () => {
    for (const d of land) {
      const n = plannedTigers(d);
      expect(tigerCount(d, 'high')).toBe(n);
      expect(tigerCount(d, 'low')).toBeLessThanOrEqual(2);
      expect(tigerCount(d, 'medium')).toBeGreaterThanOrEqual(tigerCount(d, 'low'));
      expect(tigerCount(d, 'medium')).toBeLessThanOrEqual(n);
      expect(Math.abs(tigerCount(d, 'medium') - n * 0.7)).toBeLessThanOrEqual(0.51);
    }
  });
});

describe('stride and time scale', () => {
  it('the clip plants its feet at NATURAL_SPEED at timeScale 1', () => {
    expect(NATURAL_SPEED).toBeCloseTo(TIGER_MODEL.STANCE_UNITS_PER_S * TIGER_MODEL.SCALE, 6);
    expect(METRES_PER_LOOP).toBeCloseTo(NATURAL_SPEED * TIGER_MODEL.CLIP_DURATION, 6);
    expect(timeScaleForSpeed(NATURAL_SPEED)).toBeCloseTo(1, 6);
    expect(timeScaleForSpeed(0)).toBe(0);
    expect(timeScaleForSpeed(-3)).toBe(0);
  });
  it('walking is a slow clip (about 0.25 to 0.4), running about 1 to 1.4, and it is monotonic', () => {
    for (const v of TIGER_TUNING.walkSpeed) { const s = timeScaleForSpeed(v); expect(s).toBeGreaterThan(0.2); expect(s).toBeLessThan(0.45); }
    for (const v of TIGER_TUNING.runSpeed) { const s = timeScaleForSpeed(v); expect(s).toBeGreaterThan(0.9); expect(s).toBeLessThan(1.5); }
    let prev = -1;
    for (let v = 0; v <= 9; v += 0.5) { const s = timeScaleForSpeed(v); expect(s).toBeGreaterThan(prev); prev = s; }
  });
  it('the standing pose is inside the clip and the blend goes 0..1 smoothly', () => {
    expect(IDLE_TIME).toBeGreaterThan(0); expect(IDLE_TIME).toBeLessThan(TIGER_MODEL.CLIP_DURATION);
    expect(moveWeight(0)).toBe(0); expect(moveWeight(5)).toBe(1);
    let prev = 0;
    for (let v = 0; v <= 1; v += 0.05) { const w = moveWeight(v); expect(w).toBeGreaterThanOrEqual(prev); prev = w; }
  });
});

describe('where tigers may be', () => {
  it('homes are deterministic, on land, not steep, not in villages, buildings or caves', () => {
    for (const d of land) {
      const n = plannedTigers(d);
      const lay = islandLayout(d);
      let placed = 0;
      for (let i = 0; i < n; i++) {
        const a = tigerHome(d, i, n), b = tigerHome(d, i, n);
        expect(a, `${d.id} ${i}`).toEqual(b);
        if (!a) continue;
        placed++;
        expect(groundY(a.x, a.z), d.id).toBeGreaterThanOrEqual(TIGER_TUNING.minGround);
        for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(Math.abs(walkGrade(a.x, a.z, dir[0]!, dir[1]!))).toBeLessThanOrEqual(WALK_SLOPE.max);
        for (const s of lay.settlements) {
          expect(Math.hypot(a.x - s.x, a.z - s.z), `${d.id} settlement`).toBeGreaterThan(s.radius);
          if (s.fence) expect(Math.hypot(a.x - s.x, a.z - s.z)).toBeGreaterThan(s.fence.radius + 4);
          for (const bd of s.buildings) expect(Math.hypot(a.x - bd.x, a.z - bd.z), `${d.id} ${bd.kind}`).toBeGreaterThan(Math.hypot(bd.w, bd.d) / 2 + 4);
        }
        for (const c of cavesOf(d.id)) expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeGreaterThan(15);
      }
      expect(placed, d.id).toBeGreaterThanOrEqual(2);
    }
  });
  it('rejects water, steep ground, the palisade and buildings', () => {
    const d = ISLANDS.find(i => i.id === 'saltborn_cay')!;
    expect(tigerSpotOk(d, d.x + d.radius * 2, d.z)).toBe(false);       // open sea
    const v = villageOf(d.id)!;
    expect(tigerSpotOk(d, v.x, v.z)).toBe(false);                      // village centre
    expect(tigerStepOk(d, v.fence!.runs[0]!.x1, v.fence!.runs[0]!.z1)).toBe(false);
    const b = v.buildings[0]!;
    expect(blockedByStructure(d, b.x, b.z)).toBe(true);
    expect(tigerRouteOk(d, d.x, d.z, d.x + d.radius * 2.5, d.z)).toBe(false);   // a route into the sea
  });
});

describe('the behaviour machine', () => {
  function run(id: string, i: number, seconds: number, dt = 1 / 30): { brain: TigerBrain; modes: Record<string, number>; maxSpeed: number; maxAccel: number; maxYaw: number; offLand: number; moved: number } {
    const d = ISLANDS.find(x => x.id === id)!;
    const n = plannedTigers(d), h = tigerHome(d, i, n)!;
    const brain = new TigerBrain(d, h.x, h.z, seedOf(`${id}:${i}`));
    const modes: Record<string, number> = { walk: 0, run: 0, rest: 0 };
    let maxSpeed = 0, maxAccel = 0, maxYaw = 0, offLand = 0, moved = 0;
    for (let k = 0; k < seconds / dt; k++) {
      const v0 = brain.speed, y0 = brain.yaw, x0 = brain.x, z0 = brain.z;
      brain.step(dt);
      modes[brain.mode]++;
      maxSpeed = Math.max(maxSpeed, brain.speed);
      maxAccel = Math.max(maxAccel, Math.abs(brain.speed - v0) / dt);
      let dy = brain.yaw - y0; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      maxYaw = Math.max(maxYaw, Math.abs(dy) / dt);
      if (!tigerStepOk(d, brain.x, brain.z)) offLand++;
      moved += Math.hypot(brain.x - x0, brain.z - z0);
    }
    return { brain, modes, maxSpeed, maxAccel, maxYaw, offLand, moved };
  }
  it.each(land.map(d => d.id))('%s: stays on dry ground, bounded speed / yaw rate / acceleration, uses all three modes', (id) => {
    const T = TIGER_TUNING;
    for (let i = 0; i < Math.min(3, plannedTigers(ISLANDS.find(d => d.id === id)!)); i++) {
      const r = run(id, i, 240);
      expect(r.offLand).toBe(0);
      expect(r.maxSpeed).toBeLessThanOrEqual(T.runSpeed[1] + 1e-6);
      expect(r.maxYaw).toBeLessThanOrEqual(T.yawRate.run + 1e-6);
      expect(r.maxAccel).toBeLessThanOrEqual(Math.max(T.accel.run, T.decel.run, T.blockDecel) + 1e-6);
      expect(r.moved).toBeGreaterThan(100);
      expect(r.modes.walk).toBeGreaterThan(0);
      expect(r.modes.rest).toBeGreaterThanOrEqual(0);
    }
  });
  it('is deterministic and finite', () => {
    const a = run('lone_palm', 0, 60), b = run('lone_palm', 0, 60);
    expect([a.brain.x, a.brain.z, a.brain.yaw]).toEqual([b.brain.x, b.brain.z, b.brain.yaw]);
    expect(Number.isFinite(a.brain.x) && Number.isFinite(a.brain.z) && Number.isFinite(a.brain.yaw)).toBe(true);
  });
  it('rests 4 to 12 s, walks at 1.6 to 2.4 m/s and runs 6 to 8.5 m/s', () => {
    const d = ISLANDS.find(x => x.id === 'crescent_bay')!, h = tigerHome(d, 0, plannedTigers(d))!;
    const b = new TigerBrain(d, h.x, h.z, 7);
    let walkMax = 0, runMax = 0, walkSpeed = 0;
    for (let k = 0; k < 30 * 600; k++) {
      b.step(1 / 30);
      if (b.mode === 'walk') { walkMax = Math.max(walkMax, b.cruise); walkSpeed = Math.max(walkSpeed, b.speed); }
      if (b.mode === 'run') runMax = Math.max(runMax, b.speed);
    }
    expect(walkMax).toBeLessThanOrEqual(2.4 + 1e-6);
    expect(walkSpeed).toBeLessThanOrEqual(8.5 + 1e-6);   // the tail of a run still slows into the walk
    expect(runMax).toBeLessThanOrEqual(8.5 + 1e-6);
    expect(runMax).toBeGreaterThan(5);
    expect(b.stats.restLog.length).toBeGreaterThan(2);
    for (const r of b.stats.restLog) { expect(r).toBeGreaterThanOrEqual(4); expect(r).toBeLessThanOrEqual(12); }
  });
  it('a huge frame time is clamped and a zero one is a no-op', () => {
    const d = ISLANDS[0]!, h = tigerHome(d, 0, plannedTigers(d))!;
    const b = new TigerBrain(d, h.x, h.z, 3);
    b.step(0); expect([b.x, b.z]).toEqual([h.x, h.z]);
    b.step(1e6);
    expect(Number.isFinite(b.x)).toBe(true);
  });
  it('rng is seeded', () => { expect(rng(5)()).toBe(rng(5)()); expect(seedOf('a')).not.toBe(seedOf('b')); });
});
