// @ts-nocheck: the client tsconfig carries no Node types; this file only reads the model files from the repo.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HORSE, HorseMotion, STAND_PHASES, analyzeHorseClip, horseGait, horseSpeedRange, type HorseClipData } from './domestic-horse';
import { accessor, readGlb } from './domestic-glb-util';

const ROOT = resolve(__dirname, '../../../..');
const FILE = [resolve(ROOT, 'packages/client/public/models/animals/horse.glb'), resolve(ROOT, 'horse_walk.glb')].find(existsSync);

function load(): HorseClipData {
  const g = readGlb(readFileSync(FILE!));
  const prim = g.json.meshes[0].primitives[0];
  const anim = g.json.animations[0];
  return {
    base: accessor(g, prim.attributes.POSITION), targets: prim.targets.map((t: any) => accessor(g, t.POSITION)),
    times: accessor(g, anim.samplers[0].input), weights: accessor(g, anim.samplers[0].output), indices: accessor(g, prim.indices),
  };
}

describe.skipIf(!FILE)('horse clip analysis (the real file, unmodified)', () => {
  const info = analyzeHorseClip(load());
  it('is a 32 frame loop of 1.333 s that drives morph weights only', () => {
    const g = readGlb(readFileSync(FILE!));
    expect(g.json.animations).toHaveLength(1);
    expect(g.json.animations[0].channels).toHaveLength(1);
    expect(g.json.animations[0].channels[0].target.path).toBe('weights');
    expect(g.json.skins).toBeUndefined();
    expect(info.frames).toBe(HORSE.FRAMES);
    expect(info.period).toBeCloseTo(HORSE.PERIOD, 2);
    expect(info.t0).toBeCloseTo(HORSE.T0, 3);
  });
  it('scaled by HORSE.SCALE it is a real horse: ~1.6 m at the withers, ~2.3 m long', () => {
    expect(info.withers * HORSE.SCALE).toBeGreaterThan(1.4);
    expect(info.withers * HORSE.SCALE).toBeLessThan(1.8);
    expect((info.zMax - info.zMin) * HORSE.SCALE).toBeGreaterThan(2.1);
    expect((info.zMax - info.zMin) * HORSE.SCALE).toBeLessThan(2.6);
  });
  it('the planted hoof speed (the walk\'s own ground speed) matches HORSE.NATURAL_SPEED', () => {
    expect(info.naturalSpeed * HORSE.SCALE).toBeGreaterThan(HORSE.NATURAL_SPEED * 0.9);
    expect(info.naturalSpeed * HORSE.SCALE).toBeLessThan(HORSE.NATURAL_SPEED * 1.1);
  });
  it('the standing frame has the least hoof lift of the whole clip, and its mirror is as good', () => {
    expect(info.standFrame).toBe(HORSE.STAND_FRAME);
    expect(info.standTime).toBeCloseTo(HORSE.STAND_TIME, 3);
    const tot = (k: number): number => info.lift.reduce((a, l) => a + l[k]!, 0);
    for (let k = 0; k < info.frames; k++) expect(tot(info.standFrame)).toBeLessThanOrEqual(tot(k) + 1e-9);
    expect(tot((info.standFrame + 16) % 32)).toBeLessThan(tot(info.standFrame) * 1.1 + 1e-6);
    // lowest hoof of every leg within 8 cm of the ground at the held frame
    for (const l of info.lift) expect(l[info.standFrame]! * HORSE.SCALE).toBeLessThan(0.08);
  });
});

describe('horse motion (clip playback)', () => {
  const run = (m: HorseMotion, secs: number, dt = 1 / 60): void => { for (let t = 0; t < secs; t += dt) m.step(dt); };
  it('starts standing on the held frame', () => {
    const m = new HorseMotion();
    expect(m.standing).toBe(true);
    expect(m.time).toBeCloseTo(HORSE.STAND_TIME, 3);
  });
  it('rate follows ground speed (no sliding) and never changes in a jump', () => {
    const m = new HorseMotion();
    m.setTarget(1.216);
    let last = 0;
    for (let t = 0; t < 5; t += 1 / 60) { m.step(1 / 60); expect(Math.abs(m.speed - last)).toBeLessThan(0.7 / 60 + 1e-9); last = m.speed; expect(m.rate).toBeCloseTo(m.speed / HORSE.NATURAL_SPEED, 9); }
    expect(m.speed).toBeCloseTo(1.216, 5);
    expect(m.rate).toBeCloseTo(1, 2);
  });
  it('trot is the same clip played faster, within sane limits', () => {
    const m = new HorseMotion();
    m.setTarget(99);
    run(m, 6);
    expect(m.rate).toBeLessThanOrEqual(HORSE.MAX_RATE + 1e-9);
    expect(m.rate).toBeGreaterThan(1.8);
    expect(horseGait(m.speed)).toBe('trot');
    expect(horseSpeedRange().max).toBeCloseTo(HORSE.NATURAL_SPEED * HORSE.MAX_RATE, 6);
  });
  it('stopping lands exactly on a standing frame (or its mirror), from walk and trot, at any phase', () => {
    for (const v of [0.7, 1.216, 1.7, 2.4]) for (const stopAfter of [3.0, 3.1, 3.27, 3.45, 3.7]) {
      const m = new HorseMotion();
      m.setTarget(v); run(m, stopAfter);
      m.setTarget(0);
      let n = 0;
      while (!m.standing && n++ < 60 * 20) m.step(1 / 60);
      expect(m.standing, `v=${v} t=${stopAfter}`).toBe(true);
      expect(STAND_PHASES.some(p => Math.abs(m.phase - p) < 1e-9), `phase ${m.phase}`).toBe(true);
      expect(m.speed).toBe(0);
      expect(n).toBeLessThan(60 * 8);
    }
  });
  it('a deceleration never exceeds the planned limit and the speed falls monotonically', () => {
    const m = new HorseMotion();
    m.setTarget(2); run(m, 6);
    m.setTarget(0);
    let prev = m.speed;
    for (let k = 0; k < 600 && !m.standing; k++) { m.step(1 / 60); expect(m.speed).toBeLessThanOrEqual(prev + 1e-12); if (!m.standing) expect(prev - m.speed).toBeLessThan(1.7 / 60); prev = m.speed; }
    expect(m.standing).toBe(true);
  });
});
