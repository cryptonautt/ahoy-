// The on-foot virtual joystick: ONE stick, no sprint button, two paces. The thumb inside the stick's circle (and a little way around it)
// WALKS; dragging it a clear distance OUT of the circle starts the RUN. Distances are in stick radii: 1.0 is the rim of the knob's
// travel (0.4 of the stick's width) and the drawn circle's edge is at 1.25 (half the width).
//
//   0.00 - 0.15   dead zone    standing still
//   0.15 - 0.85   walk         slow walk rising to walking pace (full walking pace from 0.85, the knob's rim)
//   0.85 - runStart  walk      still walking: inside the circle and a margin around it, the pace does not change
//   >= runStart   run          the run (LAND.sprintSpeed); it holds down to runStop (a little lower: no flicker at the line)
//   >= lockMagnitude, within ±25° of straight ahead:   the Sprint Lock: let go there and the run carries on by itself
//
// Pure (no DOM, no three.js), unit-tested in stick-drive.test.ts. The result is expressed the way the walker already takes input: a
// direction vector whose LENGTH scales the top speed (stepWalker: target = top * min(1, len)) and the sprint flag that picks the top
// speed (LAND.walkSpeed, or LAND.sprintSpeed), so the server and the local prediction need no new message.
import { LAND } from '@ahoy/shared';

/** Tuning, all in stick radii. */
export interface StickConfig {
  deadzone: number; walkFullAt: number;
  /** Drag out to here (beyond the circle by a clear distance) to start running; fall back under `runStop` to walk again. */ runStart: number; runStop: number;
  /** Drag past this (forward cone only) arms the Sprint Lock. */ lockMagnitude: number;
  /** Half-angle (deg) of the forward cone the lock needs. */ lockConeDeg: number;
  /** Walking speed (m/s) just outside the dead zone. */ walkMinSpeed: number;
}
/** The circle's edge is 1.25 radii out; the run starts 0.75 radii (0.3 of the stick's width) beyond it, the lock another 1 radius further. */
export const STICK: StickConfig = {
  deadzone: 0.15, walkFullAt: 0.85, runStart: 2.0, runStop: 1.7, lockMagnitude: 3.0, lockConeDeg: 25, walkMinSpeed: 0.9,
};

export type StickZone = 'idle' | 'walk' | 'run';
export interface StickDrive {
  zone: StickZone;
  /** Wanted ground speed (m/s) before cargo and slopes. */ speed: number;
  /** Length (0..1) to give the unit direction vector, and whether the sprint flag is set: together they produce `speed`. */ len: number; sprint: boolean;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.max(0, Math.min(1, t));

/** Zone and speed for a drag magnitude (stick radii). `wasRunning` gives the run its hysteresis (it holds a little inside `runStart`). */
export function stickDrive(magnitude: number, wasRunning = false, cfg: StickConfig = STICK): StickDrive {
  const m = Number.isFinite(magnitude) ? Math.max(0, magnitude) : 0;
  if (m < cfg.deadzone) return { zone: 'idle', speed: 0, len: 0, sprint: false };
  if (m >= (wasRunning ? cfg.runStop : cfg.runStart)) return { zone: 'run', speed: LAND.sprintSpeed, len: 1, sprint: true };
  const speed = lerp(cfg.walkMinSpeed, LAND.walkSpeed, (m - cfg.deadzone) / (cfg.walkFullAt - cfg.deadzone));
  return { zone: 'walk', speed, len: speed / LAND.walkSpeed, sprint: false };
}

/**
 * Is the thumb over the Sprint Lock? `x` is right and `y` is up, both in stick radii. It needs a drag past `lockMagnitude`
 * within the forward cone (±lockConeDeg of straight ahead).
 */
export function sprintLockArmed(x: number, y: number, cfg: StickConfig = STICK): boolean {
  const m = Math.hypot(x, y);
  if (!(m > cfg.lockMagnitude) || y <= 0) return false;
  return Math.abs(Math.atan2(x, y)) * 180 / Math.PI <= cfg.lockConeDeg;
}
