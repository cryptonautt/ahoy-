// The sea captain's movement refinements (three.js-free, deterministic, unit-tested in captain-motion.test.ts):
//   1. ClothMotion: secondary motion for the coat skirts, hat feather, bandana tails, necklaces and the baldric pouch.
//      Each piece is a damped spring (critically damped at the stiff end, under-damped where it should overshoot) driven by
//      the root's forward speed / acceleration / turn rate and a shared wind. The springs run on the rig's skirt bones and
//      the secondary bones (rig.ts B.feather / tailL / tailR / beads / pouch); figure.ts writes their angles into the pose.
//   2. captainGait / captainIdle: additive body overlays (movement-profile.ts Overlay) on top of the walk / idle overlays:
//      a rolling sailor's stride with weight transfer and hip / shoulder counter-rotation, bent-elbow arm swing, a head that
//      stays level, a forward lean when running, breathing, slow weight shifts and an occasional glance when standing, and
//      an alert stance while a weapon is drawn.
// Every output is clamped (CLOTH_LIMITS, CAPTAIN_LIMITS), dt is clamped and sub-stepped, so nothing can explode.
import { breathing, seedUnit, type Overlay } from './movement-profile';

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, Number.isFinite(x) ? x : 0));
const TAU = Math.PI * 2;

/** One damped spring: position x (rad) and velocity v. */
export interface Spring { x: number; v: number }
export const MAX_DT = 0.1;
const SUB = 1 / 120;

/**
 * Advance a spring toward `target` (x'' = -w^2 (x - target) - 2 zeta w x'), sub-stepped at 120 Hz with semi-implicit Euler
 * (stable for w * SUB < 1), clamped to |x| <= limit (velocity zeroed against the clamp). `dt` is clamped to MAX_DT.
 */
export function stepSpring(sp: Spring, target: number, omega: number, zeta: number, dt: number, limit: number): Spring {
  const h = clamp(dt, 0, MAX_DT), n = Math.max(1, Math.ceil(h / SUB)), step = h / n;
  const tg = clamp(target, -limit, limit);
  if (!Number.isFinite(sp.x) || !Number.isFinite(sp.v)) { sp.x = 0; sp.v = 0; }
  for (let i = 0; i < n; i++) {
    sp.v += (-omega * omega * (sp.x - tg) - 2 * zeta * omega * sp.v) * step;
    sp.x += sp.v * step;
    if (sp.x > limit) { sp.x = limit; if (sp.v > 0) sp.v = 0; } else if (sp.x < -limit) { sp.x = -limit; if (sp.v < 0) sp.v = 0; }
  }
  return sp;
}

/** What drives the cloth, in the character's frame (+Z forward, +X left). */
export interface ClothInput {
  /** Forward speed (m/s) and its rate of change (m/s^2). */
  fwd: number; accFwd: number;
  /** Lateral acceleration (m/s^2, + = left; includes the centripetal v * yawRate) and yaw rate (rad/s, + = turning left). */
  accLat: number; yawRate: number;
  /** Wind (m/s) toward which the air moves, in the character's frame. */
  windX: number; windZ: number;
  /** Absolute time (s) for deterministic gusts and flutter, and the gait phase (cycles, 0..1) while walking. */
  t: number; phase?: number;
}
export function makeClothInput(): ClothInput { return { fwd: 0, accFwd: 0, accLat: 0, yawRate: 0, windX: 0, windZ: 0, t: 0, phase: 0 }; }

/** Pieces that move, in the order of ClothMotion.angles. */
export const CLOTH_PIECES = ['skirtL', 'skirtR', 'feather', 'tailL', 'tailR', 'beads', 'pouch'] as const;
export type ClothPiece = typeof CLOTH_PIECES[number];
/** Hard angle ceilings (rad) per piece, about the bone's X (pitch: + swings a hanging piece backward) and Z (roll: + swings it to +X). */
export const CLOTH_LIMITS: Readonly<Record<ClothPiece, { x: number; z: number }>> = {
  skirtL: { x: 0.55, z: 0.45 }, skirtR: { x: 0.55, z: 0.45 }, feather: { x: 0.8, z: 0.7 }, tailL: { x: 0.9, z: 0.7 }, tailR: { x: 0.9, z: 0.7 },
  beads: { x: 0.35, z: 0.3 }, pouch: { x: 0.4, z: 0.4 },
};
/** Spring character per piece: natural frequency (rad/s) and damping ratio (< 1 overshoots a little before settling). */
const SPRING: Record<ClothPiece, { w: number; z: number }> = {
  skirtL: { w: 8.5, z: 0.42 }, skirtR: { w: 8.5, z: 0.42 }, feather: { w: 15, z: 0.22 }, tailL: { w: 10.5, z: 0.3 }, tailR: { w: 11.5, z: 0.3 },
  beads: { w: 12, z: 0.32 }, pouch: { w: 10, z: 0.36 },
};

/** Shared wind: where the air is going (world heading, rad from +Z toward +X) and its speed (m/s). */
export const characterWind = { dir: 0.9, speed: 2.2 };
export function setCharacterWind(dir: number, speed: number): void {
  if (Number.isFinite(dir)) characterWind.dir = dir;
  if (Number.isFinite(speed)) characterWind.speed = clamp(speed, 0, 25);
}
/** Gust factor (~0.55..1.45), deterministic in t. */
export function gust(t: number, seed = 0): number {
  return 1 + 0.28 * Math.sin(t * 1.3 + seed) + 0.17 * Math.sin(t * 2.9 + seed * 1.7) ;
}

export class ClothMotion {
  private readonly px: Spring[] = CLOTH_PIECES.map(() => ({ x: 0, v: 0 }));
  private readonly pz: Spring[] = CLOTH_PIECES.map(() => ({ x: 0, v: 0 }));
  /** Current angles [pitch, roll] per piece, rad (read by the figure). */
  readonly angles: number[][] = CLOTH_PIECES.map(() => [0, 0]);

  reset(): void { for (let i = 0; i < CLOTH_PIECES.length; i++) { this.px[i].x = this.px[i].v = this.pz[i].x = this.pz[i].v = 0; this.angles[i][0] = this.angles[i][1] = 0; } }

  step(dt: number, inp: ClothInput): void {
    const fwd = clamp(inp.fwd, -12, 12), aF = clamp(inp.accFwd, -25, 25), aL = clamp(inp.accLat, -25, 25), yaw = clamp(inp.yawRate, -8, 8);
    const g = gust(inp.t), wx = clamp(inp.windX, -25, 25) * g, wz = clamp(inp.windZ, -25, 25) * g;
    const open = clamp(Math.abs(fwd) / 6, 0, 1);
    const ph = (inp.phase ?? 0) * TAU;
    for (let i = 0; i < CLOTH_PIECES.length; i++) {
      const piece = CLOTH_PIECES[i], lim = CLOTH_LIMITS[piece], sp = SPRING[piece];
      let tx = 0, tz = 0;
      switch (piece) {
        case 'skirtL': case 'skirtR': {
          const side = piece === 'skirtL' ? 1 : -1;
          // Hem trails behind the walk and lags the acceleration; the flaps part a little at speed and kick with the stride.
          tx = 0.034 * fwd + 0.024 * aF - 0.011 * wz + 0.05 * open * Math.sin(ph + (side > 0 ? 0 : Math.PI) + 0.6);
          tz = side * 0.12 * open - 0.016 * aL - 0.03 * yaw * open + 0.011 * wx;
          break;
        }
        case 'feather': tx = 0.07 * fwd + 0.035 * aF - 0.03 * wz + 0.05 * Math.sin(inp.t * 7.3) * (0.3 + open) ; tz = -0.03 * aL + 0.03 * wx + 0.06 * Math.sin(inp.t * 5.1 + 1) * (0.3 + open); break;
        case 'tailL': case 'tailR': {
          const side = piece === 'tailL' ? 1 : -1;
          tx = 0.06 * fwd + 0.03 * aF - 0.025 * wz + 0.06 * Math.sin(inp.t * 4.1 + side) * (0.3 + open);
          tz = -0.03 * aL + 0.025 * wx + side * 0.05 * open + 0.07 * Math.sin(inp.t * 3.3 + side * 2) * (0.3 + open);
          break;
        }
        case 'beads': tx = 0.012 * fwd + 0.016 * aF; tz = -0.012 * aL + 0.1 * Math.sin(ph) * open * 0.4; break;
        case 'pouch': tx = 0.016 * fwd + 0.014 * aF; tz = -0.014 * aL + 0.05 * open - 0.02 * yaw; break;
      }
      stepSpring(this.px[i], tx, sp.w, sp.z, dt, lim.x);
      stepSpring(this.pz[i], tz, sp.w, sp.z, dt, lim.z);
      this.angles[i][0] = this.px[i].x; this.angles[i][1] = this.pz[i].x;
    }
  }
}

// ───────── body overlays ─────────

/** Ceilings for the captain's added overlay values (rad / m); captain-motion.test.ts asserts every output stays inside. */
export const CAPTAIN_LIMITS = { hipsRx: 0.18, hipsRz: 0.1, hipsRy: 0.14, hipsX: 0.04, hipsY: 0.03, chestRx: 0.16, chestRy: 0.2, chestRz: 0.1, headRx: 0.15, headRy: 0.7, headRz: 0.1, elbow: 0.7 } as const;

const ss = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Walking / running extras on top of walkOverlay (call after it). `m` 0..1 how fast he moves, `run` 0..1, `phase` gait cycles
 * (left foot strikes at 0), `speed` m/s. Adds: a lateral weight shift over the planted foot, a slow sailor's roll, hip /
 * shoulder counter-rotation, elbows that flex on the forward swing, a level head, and a forward lean when running.
 */
export function captainGait(o: Overlay, phase: number, m: number, run: number, speed: number, t: number): Overlay {
  const w = TAU * phase, mm = clamp(m, 0, 1), rr = clamp(run, 0, 1);
  const step = Math.sin(w);
  // Weight transfer: pelvis shifts and drops toward the loaded leg; the chest leans the other way a touch.
  o.hipsX += mm * 0.012 * step * (1 - 0.4 * rr);
  o.hipsRz += mm * 0.018 * Math.sin(w * 0.5 + 0.8) * (1 - rr * 0.5);          // the long, slow roll
  o.chestRz -= mm * 0.014 * step;
  // Counter-rotation: hips twist one way, shoulders the other (a little more than the profile's).
  o.hipsRy += mm * 0.03 * step;
  o.chestRy -= mm * 0.045 * step;
  // Arm swing with an elbow bend that deepens on the forward swing and when running (negative = flexed).
  const bend = 0.16 + 0.42 * rr;
  for (let i = 0; i < 2; i++) {
    const ph = w + (i === 1 ? Math.PI / 2 : -Math.PI / 2);
    o.armElbow[i] -= mm * (bend * (0.55 + 0.45 * Math.sin(ph)));
  }
  // Forward lean into a run (eyes stay on the horizon), slightly chest-out when strolling.
  o.hipsRx += mm * (0.12 * rr - 0.015 * (1 - rr));
  o.chestRx += mm * (0.07 * rr);
  // Head stabilisation: cancel most of the roll / pitch / yaw the body adds, so the gaze stays level.
  o.headRz = -0.85 * (o.hipsRz + o.chestRz);
  o.headRx = -0.5 * (o.hipsRx + o.chestRx) + o.headRx * 0.4;
  o.headRy = -0.7 * (o.hipsRy + o.chestRy);
  void speed; void t;
  return clampOverlay(o);
}

/**
 * Standing extras on top of idleOverlay: a slow breath (chest rise, shoulders lift), a weight shift every ~7 s, a glance
 * to one side every ~10 s, a slightly stooped, confident posture, and `alert` (weapon drawn): squared up, weight forward.
 */
export function captainIdle(o: Overlay, t: number, seed: number, alert: boolean): Overlay {
  const u = seedUnit(seed, 11), ph = u * TAU;
  const br = breathing(t, seed, 0.2);
  o.chestRx += br * 1.4 + 0.03;                                  // breathing on a slightly stooped chest
  o.hipsRx += 0.015;
  o.headRx -= 0.03 + br * 0.5;
  o.armUpperX[0] += br * 0.4; o.armUpperX[1] += br * 0.4;
  // Weight shift: plateau-smoothed, period ~7 s.
  const shift = Math.tanh(2.0 * Math.sin(t * 0.9 + ph));
  o.hipsRz += 0.02 * shift; o.hipsX += 0.006 * shift; o.chestRz -= 0.012 * shift;
  // Glance: every ~10.5 s look sideways for ~1.6 s (alternating sides), eased in and out.
  const period = 10.5, cyc = Math.floor((t + ph) / period), c = ((t + ph) / period - cyc) * period;
  const env = ss(0, 0.35, c) * (1 - ss(1.2, 1.6, c));
  const dir = seedUnit(cyc + Math.floor(u * 1000), 2) > 0.5 ? 1 : -1;
  o.headRy += dir * 0.5 * env; o.chestRy += dir * 0.06 * env; o.headRx -= 0.03 * env;
  if (alert) {
    o.hipsRx += 0.05; o.chestRx += 0.04; o.hipsY -= 0.014; o.headRx -= 0.05;
    o.armElbow[0] -= 0.1;
  }
  return clampOverlay(o);
}

/** Clamp the overlay's rotation / offset fields into CAPTAIN_LIMITS (the existing fields are only ever added to). */
export function clampOverlay(o: Overlay): Overlay {
  const L = CAPTAIN_LIMITS;
  o.hipsRx = clamp(o.hipsRx, -L.hipsRx, L.hipsRx); o.hipsRz = clamp(o.hipsRz, -L.hipsRz, L.hipsRz); o.hipsRy = clamp(o.hipsRy, -L.hipsRy, L.hipsRy);
  o.hipsX = clamp(o.hipsX, -L.hipsX, L.hipsX); o.hipsY = clamp(o.hipsY, -L.hipsY, L.hipsY);
  o.chestRx = clamp(o.chestRx, -L.chestRx, L.chestRx); o.chestRy = clamp(o.chestRy, -L.chestRy, L.chestRy); o.chestRz = clamp(o.chestRz, -L.chestRz, L.chestRz);
  o.headRx = clamp(o.headRx, -L.headRx, L.headRx); o.headRy = clamp(o.headRy, -L.headRy, L.headRy); o.headRz = clamp(o.headRz, -L.headRz, L.headRz);
  for (let i = 0; i < 2; i++) o.armElbow[i] = clamp(o.armElbow[i], -L.elbow, L.elbow);
  return o;
}
