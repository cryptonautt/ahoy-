// Running ashore: stamina and momentum. Pure and deterministic. The server steps it authoritatively
// (server/world/swimmers.ts) and the client runs the very same functions to predict your own figure
// (client/world/walk-predict.ts), so the two never disagree about how fast you are going.
import { HUNGER } from './balance.js';
import { LAND, WALK_SLOPE } from './land.js';
import { groundY } from './islands.js';
import { caveEntrancePadY } from './caves.js';

/** Every tuning number for running, in one place. */
export const STAMINA = {
  /** Size of the pool. */
  max: 100,
  /**
   * Running does NOT tire you: you are either walking or running. Drain is 0, so stamina stays full, nobody is ever winded
   * and no bar is shown. (The machinery stays so a cost can be put back by setting these two numbers.)
   */
  drainPerSec: 0,
  uphillDrain: 0,
  /** Regeneration while walking / standing (per second), once `regenDelaySec` has passed since you last sprinted. */
  walkRegen: 10,
  idleRegen: 20,
  regenDelaySec: 0.8,
  /** At 0 you are winded: no sprint until stamina climbs back above this. */
  windedRecover: 25,
  /** Carried cargo slows top speed by this fraction per unit, capped. */
  cargoSlowPerUnit: 0.004,
  cargoSlowMax: 0.06,
} as const;

/** Acceleration and momentum. */
export const MOTION = {
  /** Seconds from rest to walk speed. */
  walkAccelSec: 0.15,
  /** Seconds from walk speed to sprint speed. */
  sprintAccelSec: 0.45,
  /** Seconds from walk speed to a stop. */
  stopSec: 0.12,
  /** Heading turn rate (rad/s) while walking / at full sprint (a 180 degree reversal at full sprint = 0.25 s). */
  turnWalk: 22,
  turnSprint: Math.PI / 0.25,
  /** Below this speed (m/s) you can face any way at once. */
  snapSpeed: 0.4,
  /** Heading error (rad) above which speed is shed to at most walking pace while turning. */
  sharpTurn: 1.2,
  /** Above this speed (m/s) you turn at the slow sprint rate; a hairpin sheds speed down to `hairpinSpeed`. */
  sprintTurnFrom: 5.5,
  hairpinSpeed: 6,
} as const;

export interface WalkerState {
  /** 0..STAMINA.max. */
  stamina: number;
  winded: boolean;
  /** Seconds until stamina regeneration starts. */
  delay: number;
  /** Current ground speed (m/s) and unit heading. */
  speed: number;
  hx: number;
  hz: number;
}

export function newWalker(stamina: number = STAMINA.max): WalkerState {
  return { stamina, winded: false, delay: 0, speed: 0, hx: 0, hz: 1 };
}

/** May the sprint key take effect right now? */
export function canSprint(s: Pick<WalkerState, 'stamina' | 'winded'>): boolean {
  return !s.winded && s.stamina > 0;
}

/** Hunger -> stamina regeneration multiplier (1 fed, lower when Hungry / Starving). */
export function hungerRegenMult(hunger: number | undefined): number {
  if (hunger === undefined || !(hunger >= 0)) return 1;
  if (hunger >= HUNGER.tiers[0].threshold) return 0.5;
  if (hunger >= HUNGER.tiers[1].threshold) return 0.75;
  return 1;
}

/** Top-speed multiplier from carried cargo (1 empty-handed). */
export function cargoSpeedFactor(cargo: number): number {
  return 1 - Math.min(STAMINA.cargoSlowMax, Math.max(0, cargo) * STAMINA.cargoSlowPerUnit);
}

export interface StaminaInput {
  /** Sprint key is held AND the walker really is running this step. */
  sprinting: boolean;
  /** Moving under their own steam (a direction is held). */
  moving: boolean;
  /** Slope in the direction of travel (rise/run, negative = downhill). */
  grade?: number;
  /** Units of cargo carried (lowers top speed, see cargoSpeedFactor). */
  cargo?: number;
  /** Hunger 0..100 (slows regeneration). */
  hunger?: number;
}

/** Advance stamina and the winded flag. Returns a new state (motion fields are copied untouched). */
export function stepStamina(state: WalkerState, dt: number, input: StaminaInput): WalkerState {
  const s = { ...state };
  if (input.sprinting && input.moving && !s.winded) {
    const g = Math.max(0, Math.min(1, (input.grade ?? 0) / WALK_SLOPE.max));
    s.stamina -= STAMINA.drainPerSec * (1 + STAMINA.uphillDrain * g) * dt;
    s.delay = STAMINA.regenDelaySec;
    if (s.stamina <= 0) { s.stamina = 0; s.winded = true; }
  } else {
    if (s.delay > 0) s.delay = Math.max(0, s.delay - dt);
    // A winded walker recovers right away (no delay): they are already being punished by the forced walk.
    if (s.delay <= 0 || s.winded) {
      const rate = (input.moving ? STAMINA.walkRegen : STAMINA.idleRegen) * hungerRegenMult(input.hunger);
      s.stamina = Math.min(STAMINA.max, s.stamina + rate * dt);
    }
    if (s.winded && s.stamina >= STAMINA.windedRecover) s.winded = false;
  }
  return s;
}

export interface WalkInput extends Omit<StaminaInput, 'sprinting' | 'moving'> {
  /** Wanted direction (length <= 1 scales speed, like the stick). */
  dx: number;
  dz: number;
  /** Sprint key held (ignored while winded or out of stamina). */
  wantSprint: boolean;
  /** Extra top-speed multiplier (e.g. the server's chase burst). */
  speedMult?: number;
}

const wrapPi = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/**
 * One step of on-foot movement: stamina, then speed ramp and heading turn. Returns the new state and the displacement
 * to apply this step (trapezoid-integrated, so the distance covered is the same whatever the frame rate).
 * Slope limits (limitClimb) are applied by the caller on the displacement.
 */
export function stepWalker(state: WalkerState, dt: number, input: WalkInput): { state: WalkerState; dx: number; dz: number; sprinting: boolean } {
  // Sub-step at <= 1/60 s so a 20 Hz server tick and a 60+ Hz client frame make the same decisions (winded moment, turns).
  const n = Math.max(1, Math.ceil(dt * 60 - 1e-6)), h = dt / n;
  let s = state, dx = 0, dz = 0, sprinting = false;
  for (let i = 0; i < n; i++) { const r = stepOnce(s, h, input); s = r.state; dx += r.dx; dz += r.dz; sprinting = sprinting || r.sprinting; }
  return { state: s, dx, dz, sprinting };
}

function stepOnce(state: WalkerState, dt: number, input: WalkInput): { state: WalkerState; dx: number; dz: number; sprinting: boolean } {
  const len = Math.hypot(input.dx, input.dz);
  const moving = len > 1e-6;
  const sprinting = moving && input.wantSprint && canSprint(state);
  const top = (sprinting ? LAND.sprintSpeed : LAND.walkSpeed) * cargoSpeedFactor(input.cargo ?? 0) * (input.speedMult ?? 1);
  let target = moving ? top * Math.min(1, len) : 0;
  const s = stepStamina(state, dt, { ...input, sprinting, moving });
  s.speed = state.speed; s.hx = state.hx; s.hz = state.hz;

  // Heading: turn toward the wanted direction at a limited rate (faster when slow, slower at full sprint).
  const v0 = s.speed;
  if (moving) {
    const wx = input.dx / len, wz = input.dz / len;
    if (v0 < MOTION.snapSpeed) { s.hx = wx; s.hz = wz; }
    else {
      const err = wrapPi(Math.atan2(wx, wz) - Math.atan2(s.hx, s.hz));
      const f = v0 > MOTION.sprintTurnFrom ? 1 : 0;
      const maxTurn = (f > 0 ? MOTION.turnSprint : MOTION.turnWalk) * dt;
      const step = Math.max(-maxTurn, Math.min(maxTurn, err));
      const a = Math.atan2(s.hx, s.hz) + step;
      s.hx = Math.sin(a); s.hz = Math.cos(a);
      // A sharp turn sheds speed: you cannot keep a sprint through a hairpin.
      if (Math.abs(err) > MOTION.sharpTurn) target = Math.min(target, MOTION.hairpinSpeed);
    }
  }

  // Speed: linear ramps (rest -> walk 0.15 s, walk -> sprint 0.45 s, stop 0.12 s).
  const accelLow = LAND.walkSpeed / MOTION.walkAccelSec;
  const accelHigh = (LAND.sprintSpeed - LAND.walkSpeed) / MOTION.sprintAccelSec;
  const brake = LAND.walkSpeed / MOTION.stopSec;
  let v = v0;
  if (target > v) {
    // Below walk speed the stronger acceleration applies; the rest of the climb to a sprint is gradual.
    let t = dt;
    if (v < LAND.walkSpeed) {
      const need = Math.min(target, LAND.walkSpeed) - v;
      const used = Math.min(t, need / accelLow);
      v += accelLow * used; t -= used;
    }
    if (t > 0 && target > v) v = Math.min(target, v + accelHigh * t);
  } else if (target < v) {
    // Easing down to a slower pace (sprint -> run -> walk) is gradual; only coming to a stop brakes hard.
    const ease = accelHigh;
    v = Math.max(target, v - (target > 0 ? ease : brake) * dt);
  }
  s.speed = v;
  const d = (v0 + v) / 2 * dt;
  return { state: s, dx: s.hx * d, dz: s.hz * d, sprinting };
}

/** Slope (rise/run) of the ground just ahead in direction (dx, dz); 0 on flat ground, water or when not moving. */
export function walkGrade(x: number, z: number, dx: number, dz: number): number {
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return 0;
  const P = WALK_SLOPE.probe;
  // On the level floor of a cave entrance's recess there is no slope, whatever the hill outside does.
  if (caveEntrancePadY(x, z) !== null && caveEntrancePadY(x + dx / len * P, z + dz / len * P) !== null) return 0;
  return (groundY(x + dx / len * P, z + dz / len * P) - groundY(x, z)) / P;
}
