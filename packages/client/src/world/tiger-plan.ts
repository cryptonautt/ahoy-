// Roaming tigers, the pure part (no three.js, no DOM): the model's measured gaits, where a tiger may stand, how many live on an
// island, and the behaviour state machine. Client-side VISUAL layer only: nothing here is sent to the server, counted as an
// animal, damages anyone or collides. Everything is deterministic from the island id, the tiger's index and the clock (no
// Math.random), so a page session shows the same tigers on the same routes.
//
// Model: public/models/animals/siberian_tiger.glb (see CREDITS.md, scripts/optimize-tiger.mjs), five clips: 01_Idle (10 s),
// 02_Walk (1.0 s), 03_Trot (0.667 s), 04_Gallop (0.467 s), 05_Roar (4.467 s). The model is metric, faces +Z, stands on y = 0.
// The stride was measured offline (scripts/measure-tiger-stride.mjs: paw bones sampled over each loop; stance-phase backward
// paw speed): walk 1.10 m/s and trot 2.38 m/s at timeScale 1 (all four paws agree); gallop about 6.0 m/s (hind paws 5.5 to 6.6;
// the front paws' contact phase is not a clean plant in a bounding gait, so that one is the least certain).
import { HAUNTED_ISLAND, ISLANDS, animalAt, cavesOf, groundY, inFallsBasin, islandHomes, islandLayout, walkGrade, type AnimalHome, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';

// ───────── The model, measured ─────────

export type TigerClip = 'idle' | 'walk' | 'trot' | 'gallop' | 'roar';
export const TIGER_CLIP_NAMES: Record<TigerClip, string> = { idle: '01_Idle', walk: '02_Walk', trot: '03_Trot', gallop: '04_Gallop', roar: '05_Roar' };

export const TIGER_MODEL = {
  /** The file is in metres already (shoulder about 1.0 m, nose to rump about 1.9 m). */
  SCALE: 1,
  /** Clip lengths (s). */
  CLIP_SECONDS: { idle: 10, walk: 1, trot: 0.667, gallop: 0.467, roar: 4.467 } as Record<TigerClip, number>,
  /** Ground speed (m/s) at which each locomotion clip, played at timeScale 1, plants its feet without sliding. */
  NATURAL_SPEED: { walk: 1.1, trot: 2.38, gallop: 6.0 } as Record<'walk' | 'trot' | 'gallop', number>,
} as const;
/** Speeds (m/s) where the clip changes: walk below, trot between, gallop above (each side keeps the time scale within about 0.65 to 1.8). */
export const GAIT_SPEEDS = { walkToTrot: 1.7, trotToGallop: 4.0, idleBelow: 0.05, hysteresis: 0.15 } as const;
export const TIME_SCALE_RANGE = { min: 0.6, max: 1.8 } as const;
/** Cross-fade length between clips (s). */
export const CROSS_FADE = 0.25;

export type Gait = 'idle' | 'walk' | 'trot' | 'gallop';
/** The locomotion clip for a ground speed; `current` adds a little hysteresis so a speed hovering at a threshold does not flap. */
export function clipForSpeed(speed: number, current?: Gait): Gait {
  const G = GAIT_SPEEDS, back = G.hysteresis;
  if (speed < G.idleBelow) return 'idle';
  const w2t = G.walkToTrot - (current === 'trot' || current === 'gallop' ? back : 0);
  const t2g = G.trotToGallop - (current === 'gallop' ? back : 0);
  if (speed < w2t) return 'walk';
  if (speed < t2g) return 'trot';
  return 'gallop';
}
/** The mixer time scale for a gait at a ground speed: speed over the clip's natural speed, kept in a sane range. */
export function timeScaleFor(gait: Gait, speed: number): number {
  if (gait === 'idle') return 1;
  return Math.min(TIME_SCALE_RANGE.max, Math.max(TIME_SCALE_RANGE.min, Math.max(0, speed) / TIGER_MODEL.NATURAL_SPEED[gait]));
}
/** True for the two gaits that count as running. */
export const isRunGait = (g: Gait): boolean => g === 'trot' || g === 'gallop';

/** Fur cards (high quality only): shown on tigers at most this far from the camera (m), with a little hysteresis. */
export const FUR = { showWithin: 25, hideBeyond: 28 } as const;
export function furVisible(quality: Quality, distance: number, wasVisible: boolean): boolean {
  return quality === 'high' && distance <= (wasVisible ? FUR.hideBeyond : FUR.showWithin);
}

// ───────── Tuning ─────────

export const TIGER_TUNING = {
  /** Speeds (m/s): roaming walk, stalking creep, chase gallop, fleeing (limping) trot. */
  walkSpeed: [0.95, 1.3], stalkSpeed: [0.7, 0.9], chaseSpeed: [6.2, 7.4], fleeSpeed: [3, 3.5],
  /** Seconds: a rest between roams, the rest after a chase or flight, a stalk, the longest chase, the longest flight, a roar. */
  restSeconds: [4, 12], restAfter: [6, 14], stalkSeconds: [2, 4], chaseSeconds: 12, fleeSeconds: 10, roarSeconds: 4.4,
  /** Chance a roaming or resting tiger notices prey in range, per second (seeded by the tiger and the whole second). */
  noticeRange: 28, noticePerSecond: 0.08,
  /** A chase ends within `chaseDone` m of its target or when it is lost beyond `chaseLost` m. */
  chaseDone: 1.6, chaseLost: 40,
  /** An engaged enemy within `enemyRange` m is chased; below `fleeHealth` (fraction) it is fled until `fleeDone` m away. */
  enemyRange: 25, fleeHealth: 0.3, fleeDone: 30,
  /** Probability that reaching a waypoint turns into a rest. */
  pRest: 0.22,
  yawRate: { walk: 1.8, run: 3 },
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
/** The tigers' assets are fetched only once the camera is within this many metres of an island's rim. */
export const LOAD_RANGE = 600;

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


// ───────── Terrain the machine walks on ─────────

/** The three spatial questions the machine asks. An island answers them with the real rules; the preview with an open field. */
export interface TigerTerrain {
  stepOk(x: number, z: number): boolean;
  spotOk(x: number, z: number, extra?: number): boolean;
  routeOk(ax: number, az: number, bx: number, bz: number, extra?: number): boolean;
}
export const islandTerrain = (def: IslandDef): TigerTerrain => ({
  stepOk: (x, z) => tigerStepOk(def, x, z),
  spotOk: (x, z, e = 0) => tigerSpotOk(def, x, z, e),
  routeOk: (ax, az, bx, bz, e = 0) => tigerRouteOk(def, ax, az, bx, bz, e),
});
/** Flat open ground: a disc. */
export const openTerrain = (cx: number, cz: number, radius: number): TigerTerrain => {
  const inside = (x: number, z: number): boolean => Math.hypot(x - cx, z - cz) <= radius;
  return { stepOk: inside, spotOk: (x, z) => inside(x, z), routeOk: (_ax, _az, bx, bz) => inside(bx, bz) };
};

// ───────── What a tiger hunts ─────────

export interface Point { x: number; z: number }
/** Positions of the animals a tiger could prey on (called at most a few times a second). */
export type PreyProvider = () => readonly Point[];
/** Position of the enemy (the player) a tiger is fighting, or null when there is none. */
export type EnemyProvider = () => Point | null;

/** Island fauna a tiger would hunt: not other predators and not birds. They are purely visual and never flee or get hurt. */
export const PREY_SPECIES: readonly string[] = ['boar', 'goat', 'pig', 'monkey', 'iguana'];
const preyHomes = new Map<string, AnimalHome[]>();
/** The island's decorative prey (shared fauna, deterministic from the world time t, in seconds). */
export function defaultPrey(def: IslandDef, t: number): Point[] {
  let homes = preyHomes.get(def.id);
  if (!homes) preyHomes.set(def.id, homes = islandHomes(def).filter(h => PREY_SPECIES.includes(h.species)));
  const out: Point[] = [];
  for (const h of homes) { const a = animalAt(h, t); if (!a.hidden) out.push({ x: a.x, z: a.z }); }
  return out;
}

// ───────── The behaviour machine ─────────

/**
 * roam   walk between waypoints.          rest  stand (idle).                  stalk  creep toward prey, low, 2 to 4 s.
 * chase  trot/gallop at prey or enemy.    flee  limp away (trot, head low).    roar   brake to a stop, then (if not silent) roar once.
 * Only chase and flee ever exceed a walk. chase and flee always end in `roar` (silent unless the chase was won or timed out),
 * which brakes the tiger to a halt before it rests; so no other state is entered above walking speed.
 */
export type TigerState = 'roam' | 'rest' | 'stalk' | 'chase' | 'flee' | 'roar';
export type TigerDebug = 'stalk-prey' | 'chase-prey' | 'chase-enemy' | 'flee' | 'roar' | 'rest' | 'roam';

export interface TigerPose {
  x: number; z: number; yaw: number; speed: number; state: TigerState;
  /** Signed yaw rate (rad/s); positive turns left. */
  turn: number;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrap = (a: number): number => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
/** Integer hash to [0, 1). */
export function hash01(a: number, b: number): number {
  let h = Math.imul((a ^ 0x9e3779b9) >>> 0, 0x85ebca6b) ^ Math.imul((b + 0x7f4a7c15) | 0, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export class TigerBrain implements TigerPose {
  x: number; z: number; yaw: number; speed = 0; state: TigerState = 'rest'; turn = 0;
  /** 0..1 how low the head and body are carried (stalking, limping). */
  crouch = 0;
  /** True while the roar clip should play (the tiger has stopped and is roaring); `roarTime` counts from the start. */
  roaring = false; roarTime = 0;
  /** Health fraction 0..1 (set by the owner). */
  health = 1;
  /** Inputs (owner-set): prey positions and the enemy being fought. */
  prey: PreyProvider | null = null;
  enemy: EnemyProvider | null = null;
  /** The world is the island's rules or any terrain. */
  readonly terrain: TigerTerrain;
  tx = 0; tz = 0; hasTarget = false;
  /** Seconds left in the current state (rest, stalk, chase, flee). */
  timer: number;
  cruise = 0;
  replans = 0;
  /** Seconds since the brain was made; drives the noticing rolls. */
  clock = 0;
  private next: () => number;
  private seed: number;
  private bucket = -1;
  private restLock = false;
  private kind: 'prey' | 'enemy' | 'point' = 'prey';
  private target: Point = { x: 0, z: 0 };
  private threat: Point = { x: 0, z: 0 };
  private silent = true;
  private fleeBlockedUntil = 0;
  private preyCache: Point[] = [];
  private preyAt = -1;
  stats = { plans: 0, failedPlans: 0, rests: 0, blockedSteps: 0, restLog: [] as number[], stalks: 0, chases: 0, flees: 0, roars: 0, boundaryStops: 0, chaseEnds: { arrived: 0, timeout: 0, lost: 0, blocked: 0 } };

  constructor(world: IslandDef | TigerTerrain, x: number, z: number, seed: number) {
    this.terrain = 'stepOk' in world ? world : islandTerrain(world);
    this.seed = seed >>> 0;
    this.next = rng(seed);
    this.x = x; this.z = z;
    this.yaw = this.next() * Math.PI * 2;
    // Start with a short rest (staggered), so a whole island does not set off in step.
    this.timer = 0.5 + this.next() * 6;
  }

  private range(r: readonly [number, number]): number { return lerp(r[0], r[1], this.next()); }
  get running(): boolean { return this.state === 'chase' || this.state === 'flee'; }

  // ── inputs ──
  private preyList(): readonly Point[] {
    if (this.clock - this.preyAt >= 0.25 || this.preyAt < 0) { this.preyAt = this.clock; this.preyCache = this.prey ? this.prey().map(p => ({ x: p.x, z: p.z })) : []; }
    return this.preyCache;
  }
  private nearest(list: readonly Point[], x: number, z: number, within: number): Point | null {
    let best: Point | null = null, bd = within;
    for (const p of list) { const d = Math.hypot(p.x - x, p.z - z); if (d <= bd) { bd = d; best = p; } }
    return best;
  }
  private enemyPos(): Point | null { const e = this.enemy?.() ?? null; return e && Number.isFinite(e.x) && Number.isFinite(e.z) ? e : null; }

  // ── state changes ──
  private pickTarget(d0: number, d1: number, extra: number): boolean {
    const T = TIGER_TUNING;
    for (let i = 0; i < T.planTries; i++) {
      const a = this.next() * Math.PI * 2, d = lerp(d0, d1, this.next());
      const x = this.x + Math.cos(a) * d, z = this.z + Math.sin(a) * d;
      if (!this.terrain.spotOk(x, z, extra)) continue;
      if (!this.terrain.routeOk(this.x, this.z, x, z, extra)) continue;
      this.tx = x; this.tz = z; this.hasTarget = true; this.stats.plans++; return true;
    }
    this.stats.failedPlans++;
    return false;
  }
  private startRest(post: boolean): void {
    this.state = 'rest'; this.hasTarget = false; this.cruise = 0; this.restLock = post; this.roaring = false;
    this.timer = this.range(post ? TIGER_TUNING.restAfter : TIGER_TUNING.restSeconds); this.stats.rests++; this.stats.restLog.push(this.timer);
  }
  /** Choose the next waypoint (or, sometimes, a rest). */
  private decideRoam(): void {
    const T = TIGER_TUNING;
    if (this.state !== 'rest' && this.next() < T.pRest) { this.replans = 0; this.startRest(false); return; }
    if (this.replans >= T.maxReplans) { this.replans = 0; this.startRest(false); return; }
    if (this.pickTarget(14, 60, 0)) { this.state = 'roam'; this.cruise = this.range(T.walkSpeed); this.replans = 0; this.restLock = false; return; }
    this.replans++;
    this.state = 'rest'; this.hasTarget = false; this.cruise = 0; this.timer = 0.05;   // try again next frame
  }
  private startStalk(p: Point): void {
    this.state = 'stalk'; this.target = { x: p.x, z: p.z }; this.kind = 'prey'; this.tx = p.x; this.tz = p.z; this.hasTarget = true;
    this.timer = this.range(TIGER_TUNING.stalkSeconds); this.cruise = this.range(TIGER_TUNING.stalkSpeed); this.restLock = false; this.stats.stalks++;
  }
  private startChase(kind: 'prey' | 'enemy' | 'point', p: Point): void {
    this.state = 'chase'; this.kind = kind; this.target = { x: p.x, z: p.z }; this.tx = p.x; this.tz = p.z; this.hasTarget = true;
    this.timer = TIGER_TUNING.chaseSeconds; this.cruise = this.range(TIGER_TUNING.chaseSpeed); this.restLock = false; this.stats.chases++;
  }
  /** End of a chase or flight: brake to a halt (roaring if `roar`), then rest. */
  private startSettle(roar: boolean): void {
    this.state = 'roar'; this.silent = !roar; this.hasTarget = false; this.cruise = 0; this.roarTime = 0; this.roaring = false;
  }
  private pickFleeTarget(): boolean {
    const T = TIGER_TUNING, away = Math.atan2(this.x - this.threat.x, this.z - this.threat.z);
    let best = -1, bx = 0, bz = 0;
    for (let i = 0; i < T.planTries; i++) {
      const a = away + (this.next() - 0.5) * 1.5, d = lerp(18, 40, this.next());
      const x = this.x + Math.sin(a) * d, z = this.z + Math.cos(a) * d;
      if (!this.terrain.spotOk(x, z, 0) || !this.terrain.routeOk(this.x, this.z, x, z, 0)) continue;
      const far = Math.hypot(x - this.threat.x, z - this.threat.z);
      if (far > best) { best = far; bx = x; bz = z; }
    }
    if (best < 0) return false;
    this.tx = bx; this.tz = bz; this.hasTarget = true; return true;
  }
  private startFlee(threat: Point): boolean {
    this.threat = { x: threat.x, z: threat.z };
    if (!this.pickFleeTarget()) { this.fleeBlockedUntil = this.clock + 2; return false; }
    this.state = 'flee'; this.timer = TIGER_TUNING.fleeSeconds; this.cruise = this.range(TIGER_TUNING.fleeSpeed); this.restLock = false; this.roaring = false; this.stats.flees++;
    return true;
  }

  /** Owner/preview trigger of one behaviour; returns false when it cannot start (no prey, no enemy, no way to flee). */
  debug(cmd: TigerDebug): boolean {
    const prey = this.nearest(this.preyList(), this.x, this.z, 1e9), enemy = this.enemyPos();
    switch (cmd) {
      case 'stalk-prey': if (!prey) return false; this.startStalk(prey); return true;
      case 'chase-prey': if (!prey) return false; this.startChase('prey', prey); return true;
      case 'chase-enemy': if (!enemy) return false; this.startChase('enemy', enemy); return true;
      case 'flee': if (!enemy) return false; return this.startFlee(enemy);
      case 'roar': this.startSettle(true); return true;
      case 'rest': this.startRest(false); return true;
      case 'roam': this.replans = 0; this.state = 'rest'; this.timer = 0; this.hasTarget = false; this.restLock = false; return true;
    }
  }

  /** A chase target position this frame (prey: the nearest animal to where it was; enemy: the provider), or null when lost. */
  private track(): Point | null {
    if (this.kind === 'point') return this.target;
    if (this.kind === 'enemy') return this.enemyPos();
    const p = this.nearest(this.preyList(), this.target.x, this.target.z, 8);
    if (p) this.target = { x: p.x, z: p.z };
    return p;
  }

  private onBlocked(): void {
    switch (this.state) {
      case 'chase': this.stats.boundaryStops++; this.stats.chaseEnds.blocked++; this.startSettle(false); break;
      case 'flee': if (!this.pickFleeTarget()) this.startSettle(false); break;
      case 'stalk': this.hasTarget = false; this.replans++; this.decideRoam(); break;
      case 'roam': this.hasTarget = false; this.replans++; this.decideRoam(); break;
      default: break;
    }
  }

  /** Advance by dt seconds (clamped to 0.1 s). */
  step(dtRaw: number): void {
    const T = TIGER_TUNING, dt = Math.min(0.1, Math.max(0, dtRaw));
    if (dt === 0) return;
    this.clock += dt;
    const enemy = this.enemyPos();
    const enemyD = enemy ? Math.hypot(enemy.x - this.x, enemy.z - this.z) : Infinity;
    if (enemy) this.threat = { x: enemy.x, z: enemy.z };

    // Wounded and fighting: run (limp) away, whatever else it was doing.
    if (this.state !== 'flee' && enemy && enemyD <= T.enemyRange && this.health < T.fleeHealth && this.clock >= this.fleeBlockedUntil) this.startFlee(enemy);

    // State logic.
    switch (this.state) {
      case 'rest': {
        if (this.speed < 0.05) { this.timer -= dt; if (this.timer <= 0) { this.restLock = false; this.decideRoam(); } }
        this.watch(enemy, enemyD);
        break;
      }
      case 'roam': {
        if (!this.hasTarget || Math.hypot(this.tx - this.x, this.tz - this.z) < 2.2) this.decideRoam();
        this.watch(enemy, enemyD);
        break;
      }
      case 'stalk': {
        const p = this.nearest(this.preyList(), this.target.x, this.target.z, 8);
        if (p) { this.target = { x: p.x, z: p.z }; this.tx = p.x; this.tz = p.z; }
        this.timer -= dt;
        if (!p || Math.hypot(this.target.x - this.x, this.target.z - this.z) > T.chaseLost) { this.hasTarget = false; this.replans = 0; this.decideRoam(); }
        else if (this.timer <= 0) this.startChase('prey', this.target);
        else this.watch(enemy, enemyD, true);
        break;
      }
      case 'chase': {
        this.timer -= dt;
        const p = this.track();
        if (!p) { this.stats.chaseEnds.lost++; this.startSettle(false); break; }
        this.tx = p.x; this.tz = p.z;
        const d = Math.hypot(p.x - this.x, p.z - this.z);
        if (d > T.chaseLost) { this.stats.chaseEnds.lost++; this.startSettle(false); }
        else if (d < T.chaseDone) { this.stats.chaseEnds.arrived++; this.startSettle(true); }
        else if (this.timer <= 0) { this.stats.chaseEnds.timeout++; this.startSettle(true); }
        break;
      }
      case 'flee': {
        this.timer -= dt;
        if (Math.hypot(this.threat.x - this.x, this.threat.z - this.z) > T.fleeDone || this.timer <= 0) { this.startSettle(false); break; }
        if (!this.hasTarget || Math.hypot(this.tx - this.x, this.tz - this.z) < 3) { if (!this.pickFleeTarget()) this.startSettle(false); }
        break;
      }
      case 'roar': {
        if (this.speed < 0.05) {
          if (this.silent) this.startRest(true);
          else {
            if (!this.roaring) { this.roaring = true; this.stats.roars++; }
            this.roarTime += dt;
            if (this.roarTime >= T.roarSeconds) { this.roaring = false; this.startRest(true); }
          }
        }
        break;
      }
    }

    // Steering.
    const moving = this.hasTarget && this.state !== 'rest' && this.state !== 'roar';
    const run = this.running;
    const rate = run ? T.yawRate.run : T.yawRate.walk;
    let target = 0, dyaw = 0, err = 0;
    if (moving) {
      err = wrap(Math.atan2(this.tx - this.x, this.tz - this.z) - this.yaw);
      dyaw = Math.max(-rate * dt, Math.min(rate * dt, err));
      let cruise = this.cruise;
      if (this.state === 'chase') {
        // Brake early enough to arrive slowly: v^2 = 2 a (d - margin), a little under the real braking.
        const d = Math.hypot(this.tx - this.x, this.tz - this.z);
        cruise = Math.min(cruise, 1.2 + Math.sqrt(2 * 0.8 * T.decel.run * Math.max(0, d - 1.2)));
      }
      // Slow down for a sharp turn, so the legs and the heading agree.
      const sharp = Math.min(1, Math.max(0, (Math.abs(err) - 0.35) / 0.9));
      target = Math.abs(err) > 1.0 ? 0 : cruise * (1 - 0.8 * sharp);   // pivot on the spot when facing well away
    }
    this.yaw = wrap(this.yaw + dyaw);
    this.turn = lerp(this.turn, dyaw / dt, Math.min(1, dt * 6));
    // Look ahead along the heading: if the ground a braking distance on is not walkable, stop before it.
    if (this.speed > 1 && Math.abs(err) < 0.5) {
      const dec = this.speed > 3.5 ? T.decel.run : T.decel.walk, ahead = this.speed * this.speed / (2 * dec) + 1.5;
      if (!this.terrain.stepOk(this.x + Math.sin(this.yaw) * ahead, this.z + Math.cos(this.yaw) * ahead)) { this.onBlocked(); target = 0; }
    }
    // Accelerate / brake.
    const fast = run || this.speed > 3.5;
    const acc = this.speed < target ? (fast ? T.accel.run : T.accel.walk) : (fast ? T.decel.run : T.decel.walk);
    this.speed = this.speed < target ? Math.min(target, this.speed + acc * dt) : Math.max(target, this.speed - acc * dt);
    if (this.speed < 0.02 && target === 0) this.speed = 0;
    // Move; a step that would leave dry, clear ground stops dead.
    if (this.speed > 0) {
      const nx = this.x + Math.sin(this.yaw) * this.speed * dt, nz = this.z + Math.cos(this.yaw) * this.speed * dt;
      if (this.terrain.stepOk(nx, nz)) { this.x = nx; this.z = nz; }
      else {
        const hard = this.speed > 0.3;
        this.stats.blockedSteps++; this.speed = Math.max(0, this.speed - T.blockDecel * dt);
        if (hard) { this.hasTarget = false; this.onBlocked(); }
      }
    }
    // Posture: low when stalking, lower still when limping.
    const want = this.state === 'stalk' ? 1 : this.state === 'flee' ? 0.6 : 0;
    this.crouch += (want - this.crouch) * Math.min(1, dt * 3);
  }

  /** While roaming, resting or stalking: an engaged enemy in range is chased at once; prey is noticed now and then. */
  private watch(enemy: Point | null, enemyD: number, stalking = false): void {
    const T = TIGER_TUNING;
    if (this.restLock) return;
    if (enemy && enemyD <= T.enemyRange && this.health >= T.fleeHealth) { this.startChase('enemy', enemy); return; }
    if (stalking) return;
    const bucket = Math.floor(this.clock);
    if (bucket === this.bucket) return;
    this.bucket = bucket;
    if (hash01(this.seed, bucket) >= T.noticePerSecond) return;
    const p = this.nearest(this.preyList(), this.x, this.z, T.noticeRange);
    if (p && this.terrain.routeOk(this.x, this.z, p.x, p.z, 0)) this.startStalk(p);
  }
}
