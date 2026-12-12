import { describe, expect, it } from 'vitest';
import { ISLANDS, HAUNTED_ISLAND, WALK_SLOPE, groundY, islandLayout, villageOf, walkGrade, cavesOf } from '@ahoy/shared';
import type { Quality } from '../state/store';
import {
  FUR, GAIT_SPEEDS, PREY_SPECIES, TIGER_CLIP_NAMES, TIGER_MODEL, TIGER_TUNING, TigerBrain, blockedByStructure, clipForSpeed, defaultPrey, furVisible,
  hash01, isRunGait, openTerrain, plannedTigers, rng, seedOf, tigerCount, tigerHome, tigerRouteOk, tigerSpotOk, tigerStepOk, timeScaleFor,
  type Gait, type Point, type TigerState,
} from './tiger-plan';

const Q: Quality[] = ['low', 'medium', 'high'];
const land = ISLANDS.filter(d => d.id !== HAUNTED_ISLAND);
const T = TIGER_TUNING;
/** The most a state may move at without being a chase or a flight (the walk cap plus a hair). */
const WALK_CAP = T.walkSpeed[1] + 1e-6;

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

describe('clips and time scale', () => {
  it('names the five clips of the Sketchfab file', () => {
    expect(Object.values(TIGER_CLIP_NAMES)).toEqual(['01_Idle', '02_Walk', '03_Trot', '04_Gallop', '05_Roar']);
  });
  it('picks the clip from the ground speed: idle at rest, walk, trot, gallop', () => {
    expect(clipForSpeed(0)).toBe('idle');
    expect(clipForSpeed(GAIT_SPEEDS.idleBelow - 0.01)).toBe('idle');
    expect(clipForSpeed(1.1)).toBe('walk');
    expect(clipForSpeed(GAIT_SPEEDS.walkToTrot - 0.01)).toBe('walk');
    expect(clipForSpeed(GAIT_SPEEDS.walkToTrot + 0.01)).toBe('trot');
    expect(clipForSpeed(3)).toBe('trot');
    expect(clipForSpeed(GAIT_SPEEDS.trotToGallop - 0.01)).toBe('trot');
    expect(clipForSpeed(GAIT_SPEEDS.trotToGallop + 0.01)).toBe('gallop');
    expect(clipForSpeed(7.5)).toBe('gallop');
  });
  it('has a little hysteresis going down, none going up', () => {
    expect(clipForSpeed(GAIT_SPEEDS.walkToTrot - 0.05, 'trot')).toBe('trot');
    expect(clipForSpeed(GAIT_SPEEDS.walkToTrot - 0.05, 'walk')).toBe('walk');
    expect(clipForSpeed(GAIT_SPEEDS.trotToGallop - 0.05, 'gallop')).toBe('gallop');
    expect(clipForSpeed(GAIT_SPEEDS.trotToGallop - 0.05, 'trot')).toBe('trot');
    expect(clipForSpeed(1.0, 'trot')).toBe('walk');
  });
  it('time scale is speed over the measured natural speed, clamped, and 1 for the natural speed', () => {
    for (const g of ['walk', 'trot', 'gallop'] as const) {
      expect(timeScaleFor(g, TIGER_MODEL.NATURAL_SPEED[g])).toBeCloseTo(1, 9);
      expect(timeScaleFor(g, 0)).toBe(0.6);
      expect(timeScaleFor(g, 1000)).toBe(1.8);
      expect(timeScaleFor(g, TIGER_MODEL.NATURAL_SPEED[g] * 1.2)).toBeGreaterThan(timeScaleFor(g, TIGER_MODEL.NATURAL_SPEED[g]));
    }
    expect(timeScaleFor('idle', 0)).toBe(1);
  });
  it('every gait covers its speed band with a time scale between 0.6 and 1.8', () => {
    for (let v = GAIT_SPEEDS.idleBelow; v < 9; v += 0.05) {
      const g = clipForSpeed(v) as Exclude<Gait, 'idle'>;
      const ts = timeScaleFor(g, v);
      expect(ts, `${v}`).toBeGreaterThanOrEqual(0.6); expect(ts, `${v}`).toBeLessThanOrEqual(1.8);
      if (v > GAIT_SPEEDS.walkToTrot + 0.3 && v < GAIT_SPEEDS.trotToGallop - 0.3) expect(ts).toBeGreaterThan(0.69);
    }
  });
  it('fur shows only on high quality and only on tigers within 25 m (28 m to hide again)', () => {
    expect(furVisible('high', 10, false)).toBe(true);
    expect(furVisible('high', FUR.showWithin, false)).toBe(true);
    expect(furVisible('high', FUR.showWithin + 1, false)).toBe(false);
    expect(furVisible('high', FUR.showWithin + 1, true)).toBe(true);
    expect(furVisible('high', FUR.hideBeyond + 0.1, true)).toBe(false);
    for (const q of ['low', 'medium'] as Quality[]) for (const d of [0, 5, 20]) expect(furVisible(q, d, true)).toBe(false);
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
  interface Log { brain: TigerBrain; seen: Record<TigerState, number>; maxSpeed: number; maxAccel: number; maxYaw: number; offLand: number; moved: number; walkStateMax: number; runWhere: Set<TigerState>; walkYawMax: number }
  /** Run a brain, calling `each` before every step; records what it did. */
  function sim(b: TigerBrain, seconds: number, each?: (b: TigerBrain, t: number) => void, dt = 1 / 30): Log {
    const seen = { roam: 0, rest: 0, stalk: 0, chase: 0, flee: 0, roar: 0 };
    let maxSpeed = 0, maxAccel = 0, maxYaw = 0, offLand = 0, moved = 0, walkStateMax = 0, walkYawMax = 0;
    const runWhere = new Set<TigerState>();
    for (let k = 0; k < seconds / dt; k++) {
      each?.(b, k * dt);
      const v0 = b.speed, y0 = b.yaw, x0 = b.x, z0 = b.z;
      b.step(dt);
      seen[b.state]++;
      maxSpeed = Math.max(maxSpeed, b.speed);
      maxAccel = Math.max(maxAccel, Math.abs(b.speed - v0) / dt);
      let dy = b.yaw - y0; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      maxYaw = Math.max(maxYaw, Math.abs(dy) / dt);
      if (b.state === 'roam' || b.state === 'rest' || b.state === 'stalk') { walkStateMax = Math.max(walkStateMax, b.speed); walkYawMax = Math.max(walkYawMax, Math.abs(dy) / dt); }
      if (isRunGait(clipForSpeed(b.speed))) runWhere.add(b.state);
      if (!b.terrain.stepOk(b.x, b.z)) offLand++;
      moved += Math.hypot(b.x - x0, b.z - z0);
    }
    return { brain: b, seen, maxSpeed, maxAccel, maxYaw, offLand, moved, walkStateMax, runWhere, walkYawMax };
  }
  const island = (id: string, i: number) => {
    const d = ISLANDS.find(x => x.id === id)!, h = tigerHome(d, i, plannedTigers(d))!;
    return { d, b: new TigerBrain(d, h.x, h.z, seedOf(`${id}:${i}`)) };
  };
  const field = (seed = 5, r = 400, at = { x: 0, z: 0 }) => new TigerBrain(openTerrain(at.x, at.z, r), at.x, at.z, seed);
  const prey = (x: number, z: number): (() => Point[]) => () => [{ x, z }];

  it.each(land.map(d => d.id))('%s: roaming on its own it only walks and rests, stays on dry ground, bounded speed / yaw / acceleration', (id) => {
    for (let i = 0; i < Math.min(3, plannedTigers(ISLANDS.find(d => d.id === id)!)); i++) {
      const { b } = island(id, i);
      const r = sim(b, 240);
      expect(r.offLand).toBe(0);
      expect(r.maxSpeed).toBeLessThanOrEqual(WALK_CAP);
      expect(r.runWhere.size).toBe(0);
      expect(r.seen.chase + r.seen.flee + r.seen.stalk).toBe(0);
      expect(r.maxYaw).toBeLessThanOrEqual(T.yawRate.walk + 1e-6);
      expect(r.maxAccel).toBeLessThanOrEqual(Math.max(T.accel.walk, T.decel.walk, T.blockDecel) + 1e-6);
      expect(r.moved).toBeGreaterThan(60);
      expect(r.seen.roam).toBeGreaterThan(0);
    }
  });
  it.each(land.map(d => d.id))('%s: with the island fauna as prey it may chase, but runs only in chase / flee (and the stop that ends them), on dry ground', (id) => {
    const { d, b } = island(id, 0);
    let t0 = 0;
    b.prey = () => defaultPrey(d, t0);
    const r = sim(b, 900, (_b, t) => { t0 = t; });
    expect(r.offLand).toBe(0);
    for (const s of r.runWhere) expect(['chase', 'flee', 'roar']).toContain(s);
    expect(r.walkStateMax).toBeLessThanOrEqual(T.stalkSpeed[1] > T.walkSpeed[1] ? T.stalkSpeed[1] : WALK_CAP);
    expect(r.maxSpeed).toBeLessThanOrEqual(T.chaseSpeed[1] + 1e-6);
  });
  it('is deterministic and finite', () => {
    const run = () => { const b = field(9, 60); b.prey = prey(30, 20); sim(b, 120); return [b.x, b.z, b.yaw, b.state, b.stats.chases]; };
    const a = run(), c = run();
    expect(a).toEqual(c);
    expect(a.slice(0, 3).every(Number.isFinite)).toBe(true);
    expect(hash01(1, 2)).toBe(hash01(1, 2)); expect(hash01(1, 2)).not.toBe(hash01(1, 3));
  });
  it('rests 4 to 12 s between roams and walks at 0.95 to 1.3 m/s', () => {
    const { b } = island('crescent_bay', 0);
    const r = sim(b, 600);
    expect(r.maxSpeed).toBeLessThanOrEqual(1.3 + 1e-6);
    expect(b.stats.restLog.length).toBeGreaterThan(2);
    for (const x of b.stats.restLog) { expect(x).toBeGreaterThanOrEqual(4); expect(x).toBeLessThanOrEqual(12); }
  });

  describe('prey', () => {
    it('is noticed within 28 m now and then (seeded), stalked low and slow for 2 to 4 s, then chased and roared at on arrival, then 6 to 14 s of rest', () => {
      const b = field(11, 200);
      const p = { x: 0, z: 20 };
      b.prey = () => [p];
      let stalkMax = 0, stalkCrouch = 0, stalkTime = 0;
      const r = sim(b, 600, bb => { if (bb.state === 'stalk') { stalkMax = Math.max(stalkMax, bb.speed); stalkCrouch = Math.max(stalkCrouch, bb.crouch); stalkTime += 1 / 30; } });
      expect(b.stats.stalks).toBeGreaterThan(0);
      expect(b.stats.chases).toBeGreaterThan(0);
      expect(b.stats.chaseEnds.arrived).toBeGreaterThan(0);
      expect(b.stats.roars).toBeGreaterThan(0);
      expect(stalkMax).toBeLessThanOrEqual(WALK_CAP);   // it creeps at 0.7 to 0.9 once it has slowed from its walk
      expect(stalkCrouch).toBeGreaterThan(0.5);
      expect(stalkTime / b.stats.stalks).toBeGreaterThan(1.9); expect(stalkTime / b.stats.stalks).toBeLessThan(4.2);
      expect(r.maxSpeed).toBeLessThanOrEqual(T.chaseSpeed[1] + 1e-6);
      expect(r.seen.chase).toBeGreaterThan(0);
      // The pacing rest after a chase: the rests longer than the roaming ones are 6 to 14 s.
      const after = b.stats.restLog.filter(x => x > 12);
      expect(b.stats.restLog.every(x => x >= 4 && x <= 14)).toBe(true);
      expect(after.length === 0 || after.every(x => x >= 6)).toBe(true);
    });
    it('is not noticed beyond 28 m', () => {
      const b = field(11, 400);
      b.prey = prey(0, 60);
      sim(b, 300, bb => { if (Math.hypot(bb.x, bb.z - 60) < 40) { bb.x = 0; bb.z = 0; } });   // keep it far away
      expect(b.stats.stalks).toBe(0);
    });
    it('a chase ends within 1.6 m of the target (then roars once and rests), never earlier by itself', () => {
      const b = field(2, 200);
      b.prey = prey(0, 25);
      expect(b.debug('chase-prey')).toBe(true);
      let minD = 1e9, ended = -1;
      for (let k = 0; k < 30 * 30; k++) {
        b.step(1 / 30);
        minD = Math.min(minD, Math.hypot(b.x, b.z - 25));
        if (ended < 0 && b.state !== 'chase') ended = Math.hypot(b.x, b.z - 25);
      }
      expect(ended).toBeLessThan(T.chaseDone);
      expect(minD).toBeLessThan(T.chaseDone + 0.5);
      expect(b.stats.chaseEnds.arrived).toBe(1);
      expect(b.stats.roars).toBe(1);
      expect(b.state === 'rest' || b.state === 'roam').toBe(true);
    });
    it('a chase gives up after 12 s (roar, rest) when the prey keeps ahead', () => {
      const b = field(3, 600);
      let t = 0;
      b.prey = () => [{ x: 0, z: 14 + t * 7.2 }];   // runs away at almost the tiger's speed
      expect(b.debug('chase-prey')).toBe(true);
      let chaseSeconds = 0;
      for (let k = 0; k < 30 * 40; k++) { t = k / 30; if (b.state === 'chase') chaseSeconds += 1 / 30; b.step(1 / 30); }
      expect(b.stats.chaseEnds.timeout + b.stats.chaseEnds.lost).toBe(1);
      expect(chaseSeconds).toBeLessThanOrEqual(12.1);
      if (b.stats.chaseEnds.timeout) { expect(chaseSeconds).toBeGreaterThan(11.8); expect(b.stats.roars).toBe(1); }
    });
    it('a target lost beyond 40 m ends the chase quietly (no roar)', () => {
      const b = field(3, 600);
      b.prey = prey(0, 30);
      b.debug('chase-prey');
      for (let k = 0; k < 15; k++) b.step(1 / 30);
      b.prey = () => [];   // gone
      for (let k = 0; k < 30 * 6; k++) b.step(1 / 30);
      expect(b.stats.chaseEnds.lost).toBe(1);
      expect(b.stats.roars).toBe(0);
      expect(b.running).toBe(false);
      expect(b.speed).toBe(0);
    });
    it('prey where the tiger may not go: it stops at the boundary and rests', () => {
      const b = field(4, 30);   // a small field
      b.prey = prey(0, 38);     // outside it, in sight
      expect(b.debug('chase-prey')).toBe(true);
      const r = sim(b, 40);
      expect(r.offLand).toBe(0);
      expect(b.stats.boundaryStops).toBeGreaterThanOrEqual(1);
      expect(b.stats.chaseEnds.blocked).toBeGreaterThanOrEqual(1);
      expect(b.running).toBe(false);
      expect(Math.hypot(b.x, b.z)).toBeLessThanOrEqual(30);
    });
    it('only notices prey it can walk to', () => {
      const b = field(11, 400);
      const blocked = new TigerBrain({ stepOk: () => true, spotOk: () => true, routeOk: () => false }, 0, 0, 11);
      blocked.prey = prey(0, 10);
      sim(blocked, 300);
      expect(blocked.stats.stalks).toBe(0);
    });
    it('debug triggers fail without prey or enemy', () => {
      const b = field();
      expect(b.debug('stalk-prey')).toBe(false); expect(b.debug('chase-prey')).toBe(false);
      expect(b.debug('chase-enemy')).toBe(false); expect(b.debug('flee')).toBe(false);
      expect(b.debug('roar')).toBe(true);
    });
  });

  describe('enemy and health', () => {
    it('an engaged enemy within 25 m is chased at once, to within 1.6 m, then roar and rest', () => {
      const b = field(6, 200);
      b.enemy = () => ({ x: 18, z: 0 });
      b.step(1 / 30);
      expect(b.state).toBe('chase');
      const r = sim(b, 20);
      expect(b.stats.chaseEnds.arrived).toBeGreaterThanOrEqual(1);
      expect(r.seen.roar).toBeGreaterThan(0);
      expect(b.stats.roars).toBeGreaterThanOrEqual(1);
      expect(r.maxSpeed).toBeLessThanOrEqual(T.chaseSpeed[1] + 1e-6);
    });
    it('an enemy beyond 25 m is ignored', () => {
      const b = field(6, 400);
      b.enemy = () => ({ x: 60, z: 0 });
      const r = sim(b, 120, bb => { if (Math.hypot(bb.x - 60, bb.z) < 40) { bb.x = 0; bb.z = 0; } });
      expect(r.seen.chase + r.seen.flee).toBe(0);
    });
    it('below 0.3 health and engaged it flees: trot, head low, away, ends past 30 m or after 10 s, then rests', () => {
      const b = field(6, 400);
      const enemy = { x: 10, z: 0 };
      b.enemy = () => enemy;
      b.health = 0.2;
      let maxFlee = 0, maxCrouch = 0, fleeSeconds = 0, d0 = -1, gaits = new Set<Gait>();
      const r = sim(b, 40, bb => {
        if (bb.state === 'flee') { maxFlee = Math.max(maxFlee, bb.speed); maxCrouch = Math.max(maxCrouch, bb.crouch); fleeSeconds += 1 / 30; gaits.add(clipForSpeed(bb.speed)); if (d0 < 0) d0 = Math.hypot(bb.x - enemy.x, bb.z - enemy.z); }
      });
      expect(b.stats.flees).toBeGreaterThanOrEqual(1);
      expect(b.stats.chases).toBe(0);
      expect(maxFlee).toBeLessThanOrEqual(T.fleeSpeed[1] + 1e-6);
      expect(maxFlee).toBeGreaterThan(GAIT_SPEEDS.walkToTrot);
      expect(gaits.has('gallop')).toBe(false);
      expect(maxCrouch).toBeGreaterThan(0.3);
      expect(fleeSeconds).toBeLessThanOrEqual(10.5 * b.stats.flees);
      expect(Math.hypot(b.x - enemy.x, b.z - enemy.z)).toBeGreaterThan(d0);
      expect(r.seen.flee).toBeGreaterThan(0);
      expect(b.stats.roars).toBe(0);   // the flight ends silently
    });
    it('flees from any state, including mid-chase, the moment health drops below 0.3 (and not at exactly 0.3)', () => {
      const b = field(6, 400);
      b.enemy = () => ({ x: 20, z: 0 });
      b.health = 0.3;
      b.step(1 / 30);
      expect(b.state).toBe('chase');
      for (let k = 0; k < 20; k++) b.step(1 / 30);
      b.health = 0.29;
      b.step(1 / 30);
      expect(b.state).toBe('flee');
    });
    it('low health but not engaged (no enemy, or out of range) never makes it run', () => {
      const a = field(7, 400); a.health = 0.05;
      expect(sim(a, 200).seen.flee).toBe(0);
      const c = field(7, 400); c.health = 0.05; c.enemy = () => ({ x: 90, z: 0 });
      expect(sim(c, 200, bb => { if (Math.hypot(bb.x - 90, bb.z) < 40) { bb.x = 0; bb.z = 0; } }).seen.flee).toBe(0);
      const d = field(7, 400); d.enemy = () => ({ x: 5, z: 0 }); d.health = 1;
      expect(sim(d, 30).seen.flee).toBe(0);
    });
    it('a cornered tiger (no way to flee) does not thrash: it stays and tries again later', () => {
      const b = new TigerBrain({ stepOk: () => true, spotOk: () => false, routeOk: () => false }, 0, 0, 1);
      b.enemy = () => ({ x: 3, z: 0 }); b.health = 0.1;
      sim(b, 20);
      expect(b.stats.flees).toBe(0);
      expect(b.running).toBe(false);
    });
  });

  it('on islands the run states never leave dry ground even with an engaged enemy in the way', () => {
    const { d, b } = island('crescent_bay', 0);
    const home = { x: b.x, z: b.z };
    b.enemy = () => ({ x: home.x + 15, z: home.z + 5 });
    const r = sim(b, 200);
    expect(r.offLand).toBe(0);
    expect(r.maxSpeed).toBeLessThanOrEqual(T.chaseSpeed[1] + 1e-6);
    expect(tigerStepOk(d, b.x, b.z)).toBe(true);
  });
  it('bounds: yaw rate at most 1.8 rad/s walking and 3.0 running, acceleration bounded, in a long chase / flight sequence', () => {
    const b = field(12, 300);
    const enemy = { x: 25, z: 0 };
    b.enemy = () => enemy; b.prey = prey(-20, 20);
    const r = sim(b, 300, (bb, t) => { enemy.x = 25 * Math.cos(t / 9); enemy.z = 25 * Math.sin(t / 9); bb.health = t % 80 > 40 ? 0.1 : 1; });
    expect(r.maxYaw).toBeLessThanOrEqual(T.yawRate.run + 1e-6);
    expect(r.walkYawMax).toBeLessThanOrEqual(T.yawRate.walk + 1e-6);
    expect(r.maxAccel).toBeLessThanOrEqual(Math.max(T.accel.run, T.decel.run, T.blockDecel) + 1e-6);
    expect(r.runWhere.size).toBeGreaterThan(0);
    for (const s of r.runWhere) expect(['chase', 'flee', 'roar']).toContain(s);
    expect(r.walkStateMax).toBeLessThanOrEqual(Math.max(T.walkSpeed[1], T.stalkSpeed[1]) + 1e-6);
  });
  it('a huge frame time is clamped and a zero one is a no-op', () => {
    const d = ISLANDS[0]!, h = tigerHome(d, 0, plannedTigers(d))!;
    const b = new TigerBrain(d, h.x, h.z, 3);
    b.step(0); expect([b.x, b.z]).toEqual([h.x, h.z]);
    b.step(1e6);
    expect(Number.isFinite(b.x)).toBe(true);
  });
  it('default prey: decorative island fauna of hunted species only, finite, deterministic', () => {
    let some = 0;
    for (const d of land) {
      const a = defaultPrey(d, 100), c = defaultPrey(d, 100);
      expect(a).toEqual(c);
      for (const p of a) expect(Number.isFinite(p.x) && Number.isFinite(p.z)).toBe(true);
      some += a.length;
    }
    expect(some).toBeGreaterThan(0);
    expect(PREY_SPECIES).not.toContain('seagull'); expect(PREY_SPECIES).not.toContain('parrot');
    expect(PREY_SPECIES).not.toContain('dog');
  });
  it('rng is seeded', () => { expect(rng(5)()).toBe(rng(5)()); expect(seedOf('a')).not.toBe(seedOf('b')); });
});
