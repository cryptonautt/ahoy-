import { describe, expect, it } from 'vitest';
import { CutsceneDirector, ease, toWorld, HOLD_TO_SKIP_SEC, type Cutscene } from './cutscene';

const v = (x: number, y: number, z: number) => ({ x, y, z });
const cs = (shards: boolean[] = [false, true, false]): Cutscene => ({
  id: 't',
  shots: shards.map((shard, i) => ({ durationSec: 2, from: v(0, 1, i), to: v(0, 1, i + 10), shard, ease: 'linear' as const })),
});
function run(d: CutsceneDirector, sec: number, dt = 1 / 60) { for (let t = 0; t < sec; t += dt) d.update(dt); }

describe('cutscene director', () => {
  it('eases within 0..1', () => {
    for (const k of ['linear', 'in', 'out', 'inOut'] as const) { expect(ease(k, -1)).toBe(0); expect(ease(k, 2)).toBe(1); }
  });

  it('interpolates the camera across a shot and advances through shots', () => {
    const d = new CutsceneDirector();
    d.play(cs());
    expect(d.pose.position.z).toBeCloseTo(0);
    run(d, 1);
    expect(d.pose.position.z).toBeCloseTo(5, 0);
    run(d, 1.5);
    expect(d.shotIndex).toBe(1);
  });

  it('finishes once, reports not skipped, and goes inactive', () => {
    const d = new CutsceneDirector();
    const done: boolean[] = [];
    d.onDone((_id, skipped) => done.push(skipped));
    d.play(cs());
    run(d, 7);
    expect(d.active).toBe(false);
    expect(done).toEqual([false]);
  });

  it('skip() ends immediately and reports skipped', () => {
    const d = new CutsceneDirector();
    const done: boolean[] = [];
    d.onDone((_id, skipped) => done.push(skipped));
    d.play(cs());
    d.skip();
    expect(d.active).toBe(false);
    expect(done).toEqual([true]);
  });

  it('holding the skip key for long enough skips; releasing early resets', () => {
    const d = new CutsceneDirector();
    d.play(cs());
    d.holdSkip(HOLD_TO_SKIP_SEC * 0.6, true);
    expect(d.state().skipProgress).toBeGreaterThan(0.5);
    d.holdSkip(0.1, false);
    expect(d.state().skipProgress).toBe(0);
    expect(d.active).toBe(true);
    d.holdSkip(HOLD_TO_SKIP_SEC + 0.01, true);
    expect(d.active).toBe(false);
  });

  it('shard look fades in and out around shard shots and fires a ripple at each boundary', () => {
    const d = new CutsceneDirector();
    d.play(cs());
    expect(d.state().shard).toBe(0);
    run(d, 2.05);                       // just into the shard shot: ripple running, look still fading in
    expect(d.state().ripple).toBeGreaterThanOrEqual(0);
    expect(d.state().shard).toBeGreaterThan(0);
    expect(d.state().shard).toBeLessThan(1);
    run(d, 1);
    expect(d.state().shard).toBe(1);
    expect(d.state().ripple).toBe(-1);
    run(d, 1.5);                        // back to the present
    expect(d.state().shard).toBeLessThan(1);
    run(d, 0.6);
    expect(d.state().shard).toBe(0);
  });

  it('starts at full shard when the first shot is a vision', () => {
    const d = new CutsceneDirector();
    d.play(cs([true, false]));
    expect(d.state().shard).toBe(1);
  });

  it('letterbox bars slide in at the start and out before the end', () => {
    const d = new CutsceneDirector();
    d.play(cs([false, false]));
    expect(d.state().letterbox).toBe(0);
    run(d, 0.5);
    expect(d.state().letterbox).toBe(1);
    run(d, 3.4);
    expect(d.state().letterbox).toBeLessThan(1);
  });

  it('anchors local shots to a heading: forward is +z at heading 0, +x at heading 90°', () => {
    expect(toWorld(v(0, 3, 10), { x: 100, z: 50, heading: 0 })).toEqual({ x: 100, y: 3, z: 60 });
    const r = toWorld(v(0, 0, 10), { x: 0, z: 0, heading: Math.PI / 2 });
    expect(r.x).toBeCloseTo(10); expect(r.z).toBeCloseTo(0);
    const side = toWorld(v(5, 0, 0), { x: 0, z: 0, heading: Math.PI / 2 });   // starboard of a ship heading +x is -z
    expect(side.x).toBeCloseTo(0); expect(side.z).toBeCloseTo(-5);
  });

  it('lifts camera heights with the anchor deck (relative to the 1 m reference deck)', () => {
    expect(toWorld(v(0, 2, 0), { x: 0, z: 0, heading: 0, y: 2.5 }).y).toBeCloseTo(3.5);
    expect(toWorld(v(0, 2, 0), { x: 0, z: 0, heading: 0, y: 1 }).y).toBeCloseTo(2);
  });

  it('handheld sway is deterministic and switched off for reduced motion', () => {
    const mk = () => { const d = new CutsceneDirector(); d.play({ id: 'h', shots: [{ durationSec: 5, from: v(0, 1, 0), to: v(0, 1, 0), handheld: 0.3 }] }); run(d, 1); return d; };
    const a = mk(), b = mk();
    expect(a.pose.position).toEqual(b.pose.position);
    expect(a.pose.position.x).not.toBe(0);
    const r = new CutsceneDirector(); r.setReducedMotion(true);
    r.play({ id: 'h', shots: [{ durationSec: 5, from: v(0, 1, 0), to: v(0, 1, 0), handheld: 0.3 }] }); run(r, 1);
    expect(r.pose.position).toEqual(v(0, 1, 0));
  });

  it('a new play() replaces the current one (counted as skipped)', () => {
    const d = new CutsceneDirector();
    const done: boolean[] = [];
    d.onDone((_i, s) => done.push(s));
    d.play(cs()); d.play(cs());
    expect(done).toEqual([true]);
    expect(d.active).toBe(true);
  });
});

describe('seek', () => {
  it('jumps into a shard shot with the look fully on and bars up, and clamps past the end', () => {
    const d = new CutsceneDirector();
    d.play(cs());
    d.seek(2.5);
    expect(d.shotIndex).toBe(1);
    expect(d.state().shard).toBe(1);
    expect(d.state().letterbox).toBe(1);
    expect(d.pose.position.z).toBeCloseTo(1 + 0.25 * 10, 1);
    d.seek(999);
    expect(d.shotIndex).toBe(2);
    expect(d.active).toBe(true);
  });
});
