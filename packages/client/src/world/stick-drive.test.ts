import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAND, MOTION, newWalker, stepRunner } from '@ahoy/shared';
import { STICK, sprintLockArmed, stickDrive } from './stick-drive';
import { SailingInput } from './input';
import { runWeight } from './characters/gait-retarget';

describe('stickDrive: walk inside the circle, run when dragged out of it', () => {
  const EDGE = 1.25;      // the drawn circle's edge, in stick radii (half the stick's width over 0.4 of it)
  it('dead zone below 0.15: standing still', () => {
    for (const m of [0, 0.05, 0.149]) expect(stickDrive(m)).toMatchObject({ zone: 'idle', speed: 0, len: 0, sprint: false });
  });
  it('anywhere inside the circle, and a margin around it, is a walk (never the run)', () => {
    for (let m = 0.16; m < STICK.runStart - 0.01; m += 0.02) { const d = stickDrive(m); expect(d.zone).toBe('walk'); expect(d.sprint).toBe(false); expect(d.len).toBeLessThanOrEqual(1); }
    expect(stickDrive(EDGE).zone).toBe('walk');                         // right on the circle's edge
    expect(stickDrive(EDGE + 0.3).zone).toBe('walk');                   // a little outside it: still walking
    expect(STICK.runStart).toBeGreaterThan(EDGE + 0.5);                 // the run needs some real distance from the circle
  });
  it('the walk rises from a slow step to walking pace by the knob rim, then holds', () => {
    expect(stickDrive(0.16).speed).toBeGreaterThan(0); expect(stickDrive(0.16).speed).toBeLessThan(1.1);
    expect(stickDrive(STICK.walkFullAt).speed).toBeCloseTo(LAND.walkSpeed, 2);
    expect(stickDrive(1.6).speed).toBeCloseTo(LAND.walkSpeed, 2);
  });
  it('dragging out past runStart starts the run: the run speed, sprint flag, full length', () => {
    for (const m of [STICK.runStart, 2.5, 4]) expect(stickDrive(m)).toMatchObject({ zone: 'run', speed: LAND.sprintSpeed, len: 1, sprint: true });
    expect(stickDrive(STICK.runStart - 0.001).zone).toBe('walk');
  });
  it('the run holds a little inside the start line (hysteresis) and stops when the thumb is back near the circle', () => {
    expect(stickDrive(STICK.runStart - 0.1, true).zone).toBe('run');
    expect(stickDrive(STICK.runStop - 0.01, true).zone).toBe('walk');
    expect(STICK.runStop).toBeGreaterThan(EDGE);                        // back at the circle's edge always walks
  });
  it('len and the sprint flag really produce the speed through the walker', () => {
    for (const m of [0.3, 0.6, 1, 1.5, 2.2, 3]) {
      const d = stickDrive(m); let w = newWalker();
      for (let i = 0; i < 300; i++) w = stepRunner(w, 0.02, { dx: 0, dz: d.len, wantSprint: d.sprint }).state;
      expect(w.speed).toBeCloseTo(d.speed, 1);
    }
    expect(runWeight(LAND.walkSpeed)).toBe(0);                          // the walk cycle at walking pace
    expect(runWeight(LAND.sprintSpeed)).toBe(1);                        // the run cycle at the run
  });
  it('NaN and negative drags are idle', () => { expect(stickDrive(NaN).zone).toBe('idle'); expect(stickDrive(-1).zone).toBe('idle'); });
});

describe('sprintLockArmed: further out than the run, in the forward cone', () => {
  it('needs more than lockMagnitude straight ahead (±25°), which is beyond the run start', () => {
    expect(STICK.lockMagnitude).toBeGreaterThan(STICK.runStart);
    expect(sprintLockArmed(0, STICK.runStart)).toBe(false);
    expect(sprintLockArmed(0, STICK.lockMagnitude)).toBe(false);
    expect(sprintLockArmed(0, STICK.lockMagnitude + 0.1)).toBe(true);
    const r = STICK.lockMagnitude + 0.3;
    expect(sprintLockArmed(r * Math.sin(24 * Math.PI / 180), r * Math.cos(24 * Math.PI / 180))).toBe(true);
    expect(sprintLockArmed(r * Math.sin(-24 * Math.PI / 180), r * Math.cos(24 * Math.PI / 180))).toBe(true);
    expect(sprintLockArmed(r * Math.sin(27 * Math.PI / 180), r * Math.cos(27 * Math.PI / 180))).toBe(false);
  });
  it('never backwards or sideways', () => { expect(sprintLockArmed(0, -5)).toBe(false); expect(sprintLockArmed(5, 0)).toBe(false); });
});

describe('speed easing', () => {
  it('slowing from a sprint to a walk is gradual (not the hard stop brake)', () => {
    let w = newWalker(); w = { ...w, speed: LAND.sprintSpeed, hx: 0, hz: 1 };
    const w1 = stepRunner(w, 0.1, { dx: 0, dz: 0.32, wantSprint: false }).state;
    expect(w.speed - w1.speed).toBeLessThan(1.3);            // about 11 m/s^2, not 20
    const stop = stepRunner(w, 0.1, { dx: 0, dz: 0, wantSprint: false }).state;
    expect(w.speed - stop.speed).toBeGreaterThan(1.9);       // a real stop still brakes hard
    expect(MOTION.stopSec).toBeGreaterThan(0);
  });
});

describe('SailingInput: stick ashore, and the Sprint Lock', () => {
  const sent: any[] = [];
  const calls: string[] = [];
  let input: SailingInput, foot: any;
  beforeEach(() => {
    sent.length = 0; calls.length = 0;
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval: () => 0 }));
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false, activeElement: null }));
    const store: any = { mode: 'sea', snapshot: { ships: [], you: { shipId: 's', swimmer: { phase: 'swimming', hp: 30, ashore: true, x: 0, z: 0 } } }, subscribe: () => () => {} };
    input = new SailingInput(store, { send: (m: any) => sent.push(m) } as any, () => ({ x: 0, z: 1 }));
    foot = { state: 'on_foot', inputBlocked: () => false, interact: () => false, setStickRun: (on: boolean) => calls.push(`run:${on}`), setStickFull: (on: boolean) => calls.push(`full:${on}`) };
    input.onFoot = foot;
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const lastSwim = () => [...sent].reverse().find(m => m.t === 'swim');

  it('walks inside the circle (and a margin around it), runs when dragged well out, and walks again when the thumb comes back', () => {
    input.setTouchStick(0, 0.3);
    expect(Math.hypot(lastSwim().dx, lastSwim().dz)).toBeCloseTo(stickDrive(0.3).len, 1);
    expect(calls.slice(-2)).toEqual(['run:false', 'full:false']);
    input.setTouchStick(0, 1.5);                                  // outside the drawn circle, but not far: still a walk
    expect(Math.hypot(lastSwim().dx, lastSwim().dz)).toBeCloseTo(1, 2);   // full walking pace (len 1 at the walk top speed)
    expect(calls.slice(-2)).toEqual(['run:false', 'full:false']);
    input.setTouchStick(0, 2.3);                                  // dragged out of the circle: run
    expect(Math.hypot(lastSwim().dx, lastSwim().dz)).toBeCloseTo(1, 2);
    expect(calls.slice(-2)).toEqual(['run:true', 'full:true']);
    input.setTouchStick(0, 1.8);                                  // eased back a little: holds the run (hysteresis)
    expect(calls.slice(-2)).toEqual(['run:true', 'full:true']);
    input.setTouchStick(0, 1.3);                                  // back at the circle: walk
    expect(calls.slice(-2)).toEqual(['run:false', 'full:false']);
    input.setTouchStick(0, 0);
    expect(lastSwim()).toMatchObject({ dx: 0, dz: 0 });
  });
  it('the lock keeps sprinting forward after the thumb lifts, until the stick is touched again', () => {
    input.setTouchStick(0, 3.3);
    input.engageSprintLock();
    expect(input.sprintLocked).toBe(true);
    expect(lastSwim()).toMatchObject({ dx: 0, dz: 1 });
    expect(calls.slice(-2)).toEqual(['run:true', 'full:true']);
    input.setTouchStick(0, 0.4);                      // touching the stick again takes over (walk zone)
    expect(input.sprintLocked).toBe(false);
    expect(Math.hypot(lastSwim().dx, lastSwim().dz)).toBeCloseTo(stickDrive(0.4).len, 1);
  });
  it('attacking or aiming (cancelSprintLock) ends the lock and stops', () => {
    input.engageSprintLock();
    input.cancelSprintLock();
    expect(input.sprintLocked).toBe(false);
    expect(lastSwim()).toMatchObject({ dx: 0, dz: 0 });
    expect(calls.slice(-2)).toEqual(['run:false', 'full:false']);
    input.cancelSprintLock();                          // idempotent
  });
  it('the lock never engages off foot (swimming in the sea keeps the plain proportional stick)', () => {
    foot.state = 'swimming';
    input.setTouchStick(0, 0.3);
    expect(calls).toEqual([]);                         // no run / sprint requests
    input.engageSprintLock();
    expect(input.sprintLocked).toBe(false);
  });
});
