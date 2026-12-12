// Roaming tigers, the pure part (no three.js, no DOM): where a tiger may stand, how many live on an island, and the small
// behaviour machine that walks, runs and rests between waypoints. Client-side VISUAL layer only: nothing here is sent to
// the server, counted as an animal, or reacts to the player. Everything is deterministic from the island id and the tiger's
// index, so a page session shows the same tigers on the same routes.
//
// The model (public/models/animals/tiger.glb) has ONE clip, 'Run', a 0.533 s in-place gallop. Measured offline on the
// skinned mesh (stance-phase paw travel over the loop, median of the four paws, about 620 file units/s) and normalised to
// SCALE below, the clip moves the ground under its feet at NATURAL_SPEED m/s when played at timeScale 1. So the clip's
// time scale for any ground speed is speed / NATURAL_SPEED (walking is the same clip, slower); see timeScaleForSpeed.
import { HAUNTED_ISLAND, ISLANDS, cavesOf, groundY, inFallsBasin, islandLayout, walkGrade, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';

// ───────── The model, measured ─────────

export const TIGER_MODEL = {
  /** File units -> metres: shoulder about 1.1 m, nose to rump about 1.9 m (the model's proportions are long-legged and short-bodied). */
  SCALE: 0.01,
  /** Length of the 'Run' clip (s). */
  CLIP_DURATION: 0.533,
  /** The 96-sample frame where all four paw tips are lowest and closest to the ground (the standing pose). */
  IDLE_FRAME: 5,
  IDLE_FRAMES: 96,
  /** Stance-phase foot speed of the clip at timeScale 1 (file units per second, median of the four paws). */
  STANCE_UNITS_PER_S: 620,
  /** File units: the model's paws centre on z = 55 (the pivot) and its soles sit about 2.5 below y = 0. */
  PIVOT_Z: 55,
  SOLE_Y: -2.5,
} as const;

/** Ground speed (m/s) at which the clip at timeScale 1 plants its feet without sliding. */
export const NATURAL_SPEED = TIGER_MODEL.STANCE_UNITS_PER_S * TIGER_MODEL.SCALE;
/** Metres travelled per loop of the clip at timeScale 1. */
export const METRES_PER_LOOP = NATURAL_SPEED * TIGER_MODEL.CLIP_DURATION;
/** Clip time at the standing pose (s). */
export const IDLE_TIME = TIGER_MODEL.CLIP_DURATION * TIGER_MODEL.IDLE_FRAME / TIGER_MODEL.IDLE_FRAMES;

/** The mixer time scale that makes the feet match a ground speed (m/s). */
export function timeScaleForSpeed(speed: number): number { return Math.max(0, speed) / NATURAL_SPEED; }
/** Weight (0..1) of the moving clip against the standing pose: 0 at a standstill, 1 once clearly walking. */
export function moveWeight(speed: number): number { const t = Math.min(1, Math.max(0, speed / 0.9)); return t * t * (3 - 2 * t); }

// ───────── Tuning ─────────

export const TIGER_TUNING = {
  walkSpeed: [1.6, 2.4], runSpeed: [6, 8.5], runSeconds: [4, 10], restSeconds: [4, 12],
  /** Probability of the next activity: walk, then run, the rest is a pause. */
  pWalk: 0.6, pRun: 0.25,
  yawRate: { walk: 1.8, run: 2.6 },
  accel: { walk: 1.1, run: 2.6 }, decel: { walk: 1.8, run: 3.4 },
  /** Emergency braking when the way ahead is suddenly not walkable (rare: routes are checked before they are taken). */
  blockDecel: 6,
  /** Keep clear of buildings / palisade / caves (m). */
  buildingMargin: 6, fenceMargin: 6, caveMargin: 24, treeMargin: 1.4, rockMargin: 1.2,
  /** Land rules. */
  minGround: 0.6, ringMinGround: 0.45, ring: 3, maxGrade: 0.5,
  /** How often a failed plan may repeat before the tiger rests instead. */
  maxReplans: 6, planTries: 14,
} as const;

// ───────── Counts ─────────

/** Tigers planned for an island at full quality: 2 on the smallest islands up to 6 on the largest. */
export function plannedTigers(def: Pick<IslandDef, 'id' | 'radius'>): number {
  if (def.id === HAUNTED_ISLAND) return 0;
  return Math.min(6, Math.max(2, Math.floor(def.radius / 43)));
}
/** Tigers drawn at a quality: low at most 2, medium about 70%, high all of them. */
export function tigerCount(def: Pick<IslandDef, 'id' | 'radius'>, quality: Quality): number {
  const n = plannedTigers(def);
  if (n === 0) return 0;
  if (quality === 'low') return Math.min(n, 2);
  if (quality === 'medium') return Math.max(2, Math.min(n, Math.round(n * 0.7)));
  return n;
}
/** LOD distances (m): mixer updates, and hiding altogether. */
export const TIGER_LOD: Record<Quality, { animate: number; hide: number }> = {
  high: { animate: 90, hide: 220 }, medium: { animate: 60, hide: 220 }, low: { animate: 60, hide: 220 },
};

// ───────── Deterministic random ─────────

export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** mulberry32. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ───────── Where a tiger may be ─────────

interface Circle { x: number; z: number; r: number }
interface Keepout {
  circles: Circle[];
  /** Spatial hash of the circles (cell = CELL m). */
  cells: Map<number, Circle[]>;
  def: IslandDef;
}
const CELL = 16;
const cellKey = (cx: number, cz: number): number => (cx + 4096) * 8192 + (cz + 4096);
const keepouts = new Map<string, Keepout>();

function buildKeepout(def: IslandDef): Keepout {
  const lay = islandLayout(def);
  const T = TIGER_TUNING, circles: Circle[] = [];
  for (const s of lay.settlements) {
    circles.push({ x: s.x, z: s.z, r: s.radius + 4 });
    if (s.fence) circles.push({ x: s.x, z: s.z, r: s.fence.radius + T.fenceMargin });
    for (const b of s.buildings) circles.push({ x: b.x, z: b.z, r: Math.hypot(b.w, b.d) / 2 + T.buildingMargin });
  }
  for (const c of cavesOf(def.id)) {
    circles.push({ x: c.x, z: c.z, r: T.caveMargin }, { x: c.outside.x, z: c.outside.z, r: 8 }, { x: c.enter.x, z: c.enter.z, r: T.caveMargin * 0.6 });
  }
  for (const t of lay.trees) if (t.r > 0.05) circles.push({ x: t.x, z: t.z, r: t.r + T.treeMargin });
  for (const r of lay.rocks) if (r.solid || r.h > 0.7) circles.push({ x: r.x, z: r.z, r: r.r + T.rockMargin });
  const cells = new Map<number, Circle[]>();
  for (const c of circles) {
    const x0 = Math.floor((c.x - c.r) / CELL), x1 = Math.floor((c.x + c.r) / CELL), z0 = Math.floor((c.z - c.r) / CELL), z1 = Math.floor((c.z + c.r) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const k = cellKey(cx, cz); let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(c);
    }
  }
  return { circles, cells, def };
}
function keepoutOf(def: IslandDef): Keepout {
  let k = keepouts.get(def.id);
  if (!k) keepouts.set(def.id, k = buildKeepout(def));
  return k;
}
/** Forget the cached keep-out maps (tests). */
export function resetTigerPlans(): void { keepouts.clear(); }

/** True when a point is inside any keep-out circle (buildings, palisade, settlements, caves, trees, rocks), widened by `extra` m. */
export function blockedByStructure(def: IslandDef, x: number, z: number, extra = 0): boolean {
  const k = keepoutOf(def);
  const list = k.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!list) return false;
  for (const c of list) { const r = c.r + extra; if ((x - c.x) ** 2 + (z - c.z) ** 2 < r * r) return true; }
  return false;
}

/** The cheap per-step test: dry ground well above the waterline and clear of every keep-out. */
export function tigerStepOk(def: IslandDef, x: number, z: number): boolean {
  if (groundY(x, z) < TIGER_TUNING.minGround) return false;
  if (def.id === 'sleepers_isle' && inFallsBasin(def, x, z, 6)) return false;
  return !blockedByStructure(def, x, z);
}

/** The full test for a waypoint: on this island, dry with dry neighbours (no beach or shallows), not steep, clear of every keep-out. */
export function tigerSpotOk(def: IslandDef, x: number, z: number, extra = 0): boolean {
  const T = TIGER_TUNING;
  if (Math.hypot(x - def.x, z - def.z) > def.radius * 1.15) return false;
  if (!tigerStepOk(def, x, z) || blockedByStructure(def, x, z, extra)) return false;
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + 0.4, dx = Math.cos(a), dz = Math.sin(a);
    if (groundY(x + dx * T.ring, z + dz * T.ring) < T.ringMinGround) return false;
    if (Math.abs(walkGrade(x, z, dx, dz)) > T.maxGrade) return false;
  }
  return true;
}

/** True when the straight line a->b can be walked: every sample (every 2 m) passes the step test and the grade stays tame. */
export function tigerRouteOk(def: IslandDef, ax: number, az: number, bx: number, bz: number, extra = 0): boolean {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 2));
  let py = groundY(ax, az);
  for (let i = 1; i <= n; i++) {
    const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n;
    if (!tigerStepOk(def, x, z) || blockedByStructure(def, x, z, extra)) return false;
    const y = groundY(x, z);
    if (Math.abs(y - py) / (L / n) > TIGER_TUNING.maxGrade * 1.4) return false;
    py = y;
  }
  return true;
}

/** Where tiger `index` of `count` starts: spread round the island by angle, deterministic. Null if no good spot was found. */
export function tigerHome(def: IslandDef, index: number, count: number): { x: number; z: number } | null {
  const r = rng(seedOf(`${def.id}:tiger-home:${index}`));
  for (let k = 0; k < 160; k++) {
    const a = (index / count) * Math.PI * 2 + (r() - 0.5) * (0.9 + k * 0.03);
    const d = def.radius * (0.18 + r() * 0.5);
    const x = def.x + Math.cos(a) * d, z = def.z + Math.sin(a) * d;
    if (tigerSpotOk(def, x, z)) return { x, z };
  }
  return null;
}

// ───────── The behaviour machine ─────────

export type TigerMode = 'walk' | 'run' | 'rest';

export interface TigerPose {
  x: number; z: number; yaw: number; speed: number; mode: TigerMode;
  /** Signed yaw rate (rad/s); positive turns left. */
  turn: number;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrap = (a: number): number => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export class TigerBrain implements TigerPose {
  x: number; z: number; yaw: number; speed = 0; mode: TigerMode = 'rest'; turn = 0;
  tx = 0; tz = 0; hasTarget = false;
  /** Seconds left in the current run burst / rest. */
  timer: number;
  /** Speed the current activity cruises at. */
  cruise = 0;
  replans = 0;
  private next: () => number;
  /** Counters for tests. */
  stats = { plans: 0, failedPlans: 0, rests: 0, blockedSteps: 0, restLog: [] as number[] };

  constructor(readonly def: IslandDef, x: number, z: number, seed: number) {
    this.next = rng(seed);
    this.x = x; this.z = z;
    this.yaw = this.next() * Math.PI * 2;
    // Start with a short rest (staggered), so a whole island does not set off in step.
    this.timer = 0.5 + this.next() * 6;
  }

  private range(r: readonly [number, number]): number { return lerp(r[0], r[1], this.next()); }

  /** Choose a waypoint at distance [d0, d1] with a walkable route. Returns false if none found in the allowed tries. */
  private pickTarget(d0: number, d1: number, extra: number): boolean {
    const T = TIGER_TUNING;
    for (let i = 0; i < T.planTries; i++) {
      const a = this.next() * Math.PI * 2, d = lerp(d0, d1, this.next());
      const x = this.x + Math.cos(a) * d, z = this.z + Math.sin(a) * d;
      if (!tigerSpotOk(this.def, x, z, extra)) continue;
      if (!tigerRouteOk(this.def, this.x, this.z, x, z, extra)) continue;
      this.tx = x; this.tz = z; this.hasTarget = true; this.stats.plans++; return true;
    }
    this.stats.failedPlans++;
    return false;
  }

  private startRest(): void {
    this.mode = 'rest'; this.hasTarget = false; this.timer = this.range(TIGER_TUNING.restSeconds); this.cruise = 0; this.stats.rests++; this.stats.restLog.push(this.timer);
  }

  /** Decide what to do next: walk 60%, run 25%, rest 15% (never two rests in a row). */
  private decide(): void {
    const T = TIGER_TUNING, was = this.mode, roll = this.next();
    let want: TigerMode = roll < T.pWalk ? 'walk' : roll < T.pWalk + T.pRun ? 'run' : 'rest';
    if (want === 'rest' && was === 'rest') want = 'walk';
    if (this.replans >= T.maxReplans) { this.replans = 0; this.startRest(); return; }
    if (want === 'rest') { this.replans = 0; this.startRest(); return; }
    if (want === 'run') {
      const secs = this.range(T.runSeconds), v = this.range(T.runSpeed);
      // Open ground: a wider margin, and far enough to cover the burst.
      if (this.pickTarget(Math.min(70, v * secs * 0.6), Math.min(90, v * secs * 0.95), 1.5)) { this.mode = 'run'; this.cruise = v; this.timer = secs; this.replans = 0; return; }
      want = 'walk';
    }
    if (this.pickTarget(14, 70, 0)) { this.mode = 'walk'; this.cruise = this.range(T.walkSpeed); this.timer = 0; this.replans = 0; return; }
    this.replans++;
    if (this.replans >= T.maxReplans) { this.replans = 0; this.startRest(); } else this.timer = 0.05;   // try again next frame
    this.mode = 'rest'; this.hasTarget = false; this.cruise = 0;
  }

  /** Advance by dt seconds (clamped to 0.1 s). */
  step(dtRaw: number): void {
    const T = TIGER_TUNING, dt = Math.min(0.1, Math.max(0, dtRaw));
    if (dt === 0) return;
    // Mode logic.
    if (this.mode === 'rest') {
      if (this.speed < 0.05) { this.timer -= dt; if (this.timer <= 0) this.decide(); }
    } else if (this.mode === 'run') {
      this.timer -= dt;
      if (this.timer <= 0 || !this.hasTarget) this.decide();
      else if (Math.hypot(this.tx - this.x, this.tz - this.z) < 3) { if (!this.pickTarget(20, 60, 1.5)) this.decide(); }
    } else if (this.mode === 'walk') {
      if (!this.hasTarget || Math.hypot(this.tx - this.x, this.tz - this.z) < 2.2) this.decide();
    }
    // Steering.
    const moving = this.hasTarget && this.mode !== 'rest';
    const rate = this.mode === 'run' ? T.yawRate.run : T.yawRate.walk;
    let target = 0;
    let dyaw = 0;
    if (moving) {
      const err = wrap(Math.atan2(this.tx - this.x, this.tz - this.z) - this.yaw);
      dyaw = Math.max(-rate * dt, Math.min(rate * dt, err));
      // Slow down for a sharp turn, so the legs and the heading agree.
      const sharp = Math.min(1, Math.max(0, (Math.abs(err) - 0.35) / 0.9));
      target = Math.abs(err) > 1.0 ? 0 : this.cruise * (1 - 0.8 * sharp);   // pivot on the spot when facing well away
    }
    this.yaw = wrap(this.yaw + dyaw);
    this.turn = lerp(this.turn, dyaw / dt, Math.min(1, dt * 6));
    // Look ahead along the heading: if the ground a braking distance on is not walkable, stop and re-plan before reaching it.
    if (this.speed > 1 && Math.abs(moving ? wrap(Math.atan2(this.tx - this.x, this.tz - this.z) - this.yaw) : 0) < 0.5) {
      const dec = this.speed > 3.5 ? T.decel.run : T.decel.walk, ahead = this.speed * this.speed / (2 * dec) + 1.5;
      if (!tigerStepOk(this.def, this.x + Math.sin(this.yaw) * ahead, this.z + Math.cos(this.yaw) * ahead)) {
        this.replans++; this.hasTarget = false; this.decide(); target = 0;
      }
    }
    // Accelerate / brake.
    const fast = this.mode === 'run' || this.speed > 3.5;
    const acc = this.speed < target ? (fast ? T.accel.run : T.accel.walk) : (fast ? T.decel.run : T.decel.walk);
    this.speed = this.speed < target ? Math.min(target, this.speed + acc * dt) : Math.max(target, this.speed - acc * dt);
    if (this.speed < 0.02 && target === 0) this.speed = 0;
    // Move; a step that would leave dry, clear ground re-plans.
    if (this.speed > 0) {
      const nx = this.x + Math.sin(this.yaw) * this.speed * dt, nz = this.z + Math.cos(this.yaw) * this.speed * dt;
      if (tigerStepOk(this.def, nx, nz)) { this.x = nx; this.z = nz; }
      else {
        // Something is in the way (a curve of the turn clipped a keep-out): stop dead and re-plan, unless this was only a creep.
        const hard = this.speed > 0.3;
        this.stats.blockedSteps++; this.speed = Math.max(0, this.speed - T.blockDecel * dt);
        if (hard) { this.hasTarget = false; this.replans++; this.decide(); }
      }
    }
  }
}
