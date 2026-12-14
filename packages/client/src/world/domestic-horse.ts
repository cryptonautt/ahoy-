// Domestic animals: the horse. 'Horse Walk' (Amitesh Nandan, CC-BY-ND-4.0) is ONE clip, 1.38 s, that drives the 32 MORPH TARGETS
// of its single mesh (the horse has no skeleton). The licence forbids derivatives, so the file is used exactly as published:
// this code only PLACES the model (uniform scale, position, heading), PLAYS its own clip at a chosen time and speed, and holds one
// of its own frames for standing. No geometry, texture or weight is edited or baked.
//
// Pure analysis (Node-safe, tested on the real GLB): the clip loops over 32 frames at 24 fps (1.333 s; the 33rd key repeats the
// first). `analyzeHorseClip` finds, from the morph data alone, the horse's size, the ground speed the hooves travel at (the
// stance hoof moves back relative to the body at exactly the speed the animal covers the ground), and the frame with the least
// hoof lift to hold as "standing". The numbers it found are frozen in HORSE and a test re-derives them from the file.
export interface HorseClipData {
  /** Base positions (x y z, mesh space: y up, +z forward), morph position deltas (32 x same), key times, key weights (keys x 32), triangle indices. */
  base: Float32Array; targets: Float32Array[]; times: Float32Array; weights: Float32Array; indices: ArrayLike<number>;
}
export interface HorseClipInfo {
  /** Seconds of one loop and the clip time of its first key. */
  period: number; t0: number; frames: number;
  /** Mesh-space top of the head and a withers estimate (units). */
  headTop: number; withers: number; zMin: number; zMax: number;
  /** Mean ground speed of a planted hoof (mesh units per second) at playback rate 1. */
  naturalSpeed: number;
  /** Frame to hold for standing: the one with the least hoof lift; its lift (units) and clip-time. */
  standFrame: number; standLift: number; standTime: number;
  /** Lift (units) of each hoof for every frame (4 x frames). */
  lift: number[][];
}

export function frameCount(times: ArrayLike<number>): number {
  // the last key repeats the first: a loop of (keys - 1) frames
  return times.length - 1;
}

export function analyzeHorseClip(d: HorseClipData): HorseClipInfo {
  const N = d.base.length / 3, keys = d.times.length, nT = d.targets.length, frames = frameCount(d.times);
  const pose = (k: number): Float32Array => {
    const p = new Float32Array(d.base);
    for (let t = 0; t < nT; t++) { const w = d.weights[k * nT + t]!; if (!w) continue; const tg = d.targets[t]!; for (let i = 0; i < p.length; i++) p[i]! += w * tg[i]!; }
    return p;
  };
  const poses: Float32Array[] = [];
  for (let k = 0; k < frames; k++) poses.push(pose(k));
  // legs: connected components of the vertices that start below y < 6 in frame 0 (four legs; the small ones are hooves/tail)
  const par = new Int32Array(N).map((_, i) => i);
  const find = (a: number): number => { while (par[a] !== a) { par[a] = par[par[a]!]!; a = par[a]!; } return a; };
  const low = (i: number): boolean => poses[0]![i * 3 + 1]! < 6;
  for (let t = 0; t + 2 < d.indices.length; t += 3) {
    const a = d.indices[t]!, b = d.indices[t + 1]!, c = d.indices[t + 2]!;
    if (low(a) && low(b)) par[find(a)] = find(b);
    if (low(b) && low(c)) par[find(b)] = find(c);
    if (low(a) && low(c)) par[find(a)] = find(c);
  }
  const sizes = new Map<number, number[]>();
  for (let i = 0; i < N; i++) if (low(i)) { const r = find(i); (sizes.get(r) ?? sizes.set(r, []).get(r)!).push(i); }
  const legs = [...sizes.values()].sort((a, b) => b.length - a.length).slice(0, 4);
  const foot = legs.map(s => poses.map(p => {
    const v = s.map(i => [p[i * 3 + 1]!, p[i * 3 + 2]!]).sort((a, b) => a[0]! - b[0]!).slice(0, 12);
    return { y: v[0]![0]!, z: v.reduce((q, x) => q + x[1]!, 0) / v.length };
  }));
  const floor = Math.min(...foot.flat().map(f => f.y));
  const lift = foot.map(fr => fr.map(f => f.y - floor));
  // ground speed: for every contiguous run of frames where a hoof is down, (z at start - z at end) / time
  const dt = (d.times[keys - 1]! - d.times[0]!) / frames;
  const speeds: number[] = [];
  for (let l = 0; l < foot.length; l++) {
    const down = lift[l]!.map(v => v < 0.22);   // (the fore hooves rock a little: 0.05..0.2 while planted)
    for (let k0 = 0; k0 < frames; k0++) {
      if (!down[k0] || down[(k0 + frames - 1) % frames]) continue;   // start of a run
      let n = 0;
      while (down[(k0 + n + 1) % frames] && n < frames - 1) n++;
      if (n < 8) continue;
      // the middle of the stance (the hoof is still settling / starting to roll at the ends)
      const a = (k0 + 2) % frames, b = (k0 + n - 2) % frames;
      speeds.push((foot[l]![a]!.z - foot[l]![b]!.z) / ((n - 4) * dt));
    }
  }
  const natural = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 11;
  // standing frame: least hoof lift (sum), then the narrowest spread of the front pair and the hind pair
  let best = 0, bestScore = Infinity;
  for (let k = 0; k < frames; k++) {
    const sum = lift.reduce((a, l) => a + l[k]!, 0), mx = Math.max(...lift.map(l => l[k]!));
    const score = sum + mx * 0.5;
    if (score < bestScore) { bestScore = score; best = k; }
  }
  let zMin = Infinity, zMax = -Infinity, headTop = -Infinity;
  const p0 = poses[0]!;
  for (let i = 0; i < N; i++) { zMin = Math.min(zMin, p0[i * 3 + 2]!); zMax = Math.max(zMax, p0[i * 3 + 2]!); headTop = Math.max(headTop, p0[i * 3 + 1]!); }
  // withers: the tallest back point of the trunk, found over the z range of the body (before the neck rises)
  let withers = 0;
  for (let i = 0; i < N; i++) { const z = p0[i * 3 + 2]!; if (z > zMin + (zMax - zMin) * 0.55 && z < zMin + (zMax - zMin) * 0.7) withers = Math.max(withers, p0[i * 3 + 1]!); }
  return {
    period: dt * frames, t0: d.times[0]!, frames, headTop, withers, zMin, zMax, naturalSpeed: natural,
    standFrame: best, standLift: Math.max(...lift.map(l => l[best]!)), standTime: d.times[0]! + best * dt, lift,
  };
}

/** What the analysis found on the shipped file (re-derived by the test), and how the horse is placed in the game. */
export const HORSE = {
  /** Uniform scale: mesh units to metres (a 1.6 m horse at the withers, 2.3 m nose to tail). */
  SCALE: 0.095,
  PERIOD: 1.3333, T0: 0.0417, FRAMES: 32,
  /** Planted hoof speed at rate 1, m/s (measured from the clip x SCALE: 12.8 mesh units per second). */
  NATURAL_SPEED: 1.216,
  /** Frame held for standing (the least hoof lift) and its clip time. */
  STAND_FRAME: 6, STAND_TIME: 0.2917,
  /** Walk rate range and the playback ceiling used for the trot (the clip is a walk: faster playback is the only 'trot' it can do within the licence). */
  MIN_RATE: 0.55, MAX_RATE: 2.0,
} as const;

export const horseSpeedRange = (): { min: number; walkMax: number; max: number } =>
  ({ min: HORSE.NATURAL_SPEED * HORSE.MIN_RATE, walkMax: HORSE.NATURAL_SPEED * 1.45, max: HORSE.NATURAL_SPEED * HORSE.MAX_RATE });

/** Clip time (s) for a phase 0..1 of the loop. */
export const horseClipTime = (phase: number): number => HORSE.T0 + (phase - Math.floor(phase)) * HORSE.PERIOD;
/** The loop phase at the standing frame, and its mirror half a cycle later (the legs swap sides). */
export const STAND_PHASES: readonly number[] = [HORSE.STAND_FRAME / HORSE.FRAMES, (HORSE.STAND_FRAME + HORSE.FRAMES / 2) / HORSE.FRAMES];

export type HorseGait = 'stand' | 'walk' | 'trot';
export function horseGait(speed: number): HorseGait {
  return speed < 0.04 ? 'stand' : speed <= HORSE.NATURAL_SPEED * 1.45 ? 'walk' : 'trot';
}

/**
 * The clip controller: owns the horse's ground speed and the loop phase. Speed changes by a constant acceleration (never a jump);
 * playback rate = speed / NATURAL_SPEED, so a planted hoof never slides. A stop is planned so the deceleration ends exactly on the
 * standing frame (or its mirror): the horse slows, the legs ease into the held pose and stop. No stride is frozen half way.
 */
export class HorseMotion {
  speed = 0;
  phase = STAND_PHASES[0]!;
  /** 0 = standing held, else the gait. */
  get gait(): HorseGait { return this.speed > 0 || this.target > 0 ? horseGait(Math.max(this.speed, 0.05)) : 'stand'; }
  private target = 0;
  private decel = 0;     // planned deceleration while stopping (0 = not planned)
  constructor(readonly accel = 0.7, readonly maxDecel = 1.6) {}

  /** Ask for a ground speed (m/s). 0 plans a stop on the standing frame. */
  setTarget(v: number): void {
    const t = Math.max(0, Math.min(HORSE.NATURAL_SPEED * HORSE.MAX_RATE, v));
    if (t > 0 && t < HORSE.NATURAL_SPEED * HORSE.MIN_RATE) { this.target = HORSE.NATURAL_SPEED * HORSE.MIN_RATE; this.decel = 0; return; }
    if (t === 0 && this.target !== 0 && this.speed > 0) this.planStop();
    else if (t === 0 && this.speed > 0 && this.decel === 0) this.planStop();
    if (t > 0) this.decel = 0;
    this.target = t;
  }
  /** Metres of ground per loop at rate 1. */
  static get cycleLength(): number { return HORSE.NATURAL_SPEED * HORSE.PERIOD; }
  private planStop(): void {
    const Lc = HorseMotion.cycleLength, v = this.speed;
    // distance (in loop phase) to the next standing frame
    let rem = Infinity;
    for (const sp of STAND_PHASES) { const r = ((sp - this.phase) % 1 + 1) % 1; if (r < rem) rem = r; }
    let D = rem * Lc;
    const minD = (v * v) / (2 * this.maxDecel);
    while (D < minD) D += 0.5 * Lc;
    this.decel = (v * v) / (2 * Math.max(D, 1e-3));
  }

  step(dt: number): void {
    if (dt <= 0) return;
    if (this.target > 0) {
      const d = this.target - this.speed, a = (d > 0 ? this.accel : this.maxDecel) * dt;
      this.speed = Math.abs(d) <= a ? this.target : this.speed + Math.sign(d) * a;
    } else if (this.speed > 0) {
      if (this.decel === 0) this.planStop();
      this.speed = Math.max(0, this.speed - this.decel * dt);
      if (this.speed < 0.02) {
        // land exactly on the nearest standing frame
        this.speed = 0; this.decel = 0;
        let bestSp = STAND_PHASES[0]!, bd = 2;
        for (const sp of STAND_PHASES) { const r = Math.abs(((this.phase - sp + 1.5) % 1) - 0.5); if (r < bd) { bd = r; bestSp = sp; } }
        this.phase = bestSp;
        return;
      }
    }
    this.phase = (this.phase + (this.speed * dt) / HorseMotion.cycleLength) % 1;
  }
  /** Playback rate for the clip (1 = natural). */
  get rate(): number { return this.speed / HORSE.NATURAL_SPEED; }
  get time(): number { return horseClipTime(this.phase); }
  get standing(): boolean { return this.speed === 0 && this.target === 0; }
}
