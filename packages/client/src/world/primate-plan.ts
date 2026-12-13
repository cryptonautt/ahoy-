// Chimpanzee troop and gorilla family of Saltwick (island id `saltborn_cay`), the pure part (no three.js, no DOM): how many live there,
// where they start, and the behaviour machine of a troop. A purely VISUAL layer, like the roaming tigers: nothing here is sent to the
// server, counted as fauna, spotted, or tied to a quest; the primates never attack, chase, damage or collide with the player (they
// run AWAY when the player comes within 6 m, and look at the player within 12 m). Deterministic: everything is seeded by the island
// id, the animal's index and the clock (no Math.random), so a page session shows the same troops on the same routes.
// The land rules are the tigers' (tiger-plan.ts): dry ground at least 0.6 m up and away from the beach, slope <= 0.5, outside the
// palisade ring + 6 m, buildings + 6 m, piers, caves, trees and rocks.
import type { IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { islandTerrain, rng, seedOf, hash01, type Point, type TigerTerrain } from './tiger-plan';
import type { PoseName } from './primate-gait';
import type { Species } from './primate-rig';

export { LOAD_RANGE } from './tiger-plan';
export const PRIMATE_ISLAND = 'saltborn_cay';
/** Every island with primates: Saltwick and Lone Palm (village Palmrest). */
export const PRIMATE_ISLANDS: readonly string[] = ['saltborn_cay', 'lone_palm'];
export const isPrimateIsland = (def: Pick<IslandDef, 'id'>): boolean => PRIMATE_ISLANDS.includes(def.id);

// ───────── Counts ─────────

export interface GroupSpec { id: string; species: Species; counts: Record<Quality, number> }
/** The two groups: 4 / 3 / 2 chimpanzees and a gorilla family of 3 / 2 / 1 (a silverback and the rest) on high / medium / low. */
export const GROUPS: readonly GroupSpec[] = [
  { id: 'chimp-troop', species: 'chimpanzee', counts: { high: 4, medium: 3, low: 2 } },
  { id: 'gorilla-family', species: 'gorilla', counts: { high: 3, medium: 2, low: 1 } },
];
export function groupCount(def: Pick<IslandDef, 'id'>, g: GroupSpec, quality: Quality): number { return isPrimateIsland(def) ? g.counts[quality] : 0; }
/** Total animals planned (high quality). */
export function plannedPrimates(def: Pick<IslandDef, 'id'>): number { return GROUPS.reduce((n, g) => n + groupCount(def, g, 'high'), 0); }
export function primateCount(def: Pick<IslandDef, 'id'>, quality: Quality): number { return GROUPS.reduce((n, g) => n + groupCount(def, g, quality), 0); }
/** Distances (m): the skeleton is updated within `animate`, the animals are hidden beyond `hide`, frozen in between. */
export const PRIMATE_LOD: Record<Quality, { animate: number; hide: number }> = { high: { animate: 90, hide: 200 }, medium: { animate: 60, hide: 200 }, low: { animate: 60, hide: 200 } };

// ───────── Tuning ─────────

export const PRIMATE_TUNING = {
  /** Speeds (m/s): walk and run (bound), per species. */
  walk: { chimpanzee: [0.9, 1.25], gorilla: [0.7, 0.95] } as Record<Species, [number, number]>,
  run: { chimpanzee: [3.4, 4.4], gorilla: [3.0, 3.8] } as Record<Species, [number, number]>,
  accel: { walk: 1.0, run: 2.4 }, decel: { walk: 1.6, run: 3.0 }, yawRate: { walk: 1.5, run: 2.6 },
  /** The player within `startle` m sends an animal running away (for 3 to 5 s); within `look` m it is looked at. */
  startle: 6, look: 12,
  /** A follower keeps this far behind its leader (m). */
  followMin: 3, followMax: 8,
  /** Pace changes while walking: the leader re-picks its speed every few seconds, from a slow amble to a brisk trot (m/s), and sometimes halts for a moment. */
  pace: { chimpanzee: [0.35, 2.0], gorilla: [0.3, 1.7] } as Record<Species, [number, number]>,
  paceSeconds: [3, 8], pHalt: 0.18, haltSeconds: [2, 5],
  restSeconds: [10, 24], poseSeconds: [3, 7], pRest: 0.7,
  /** Play: chance per second that a resting follower runs to a mate, and its longest run (s). */
  playPerSecond: 0.012, playSeconds: 4,
  separation: 2.2, blockDecel: 6, planTries: 14,
} as const;

// ───────── Where they start ─────────

export interface PrimateSlot { species: Species; group: string; index: number; x: number; z: number; /** Body size multiplier. */ scale: number; silverback: boolean }

/**
 * Where group `g` starts: the leader's spot spread round the island by a seeded angle (the two groups at least 60 m apart),
 * the others 3 to 7 m around it. Every spot passes the tigers' land rules; null entries are skipped by the caller.
 */
export function groupSlots(def: IslandDef, g: GroupSpec, count: number, terrain: TigerTerrain = islandTerrain(def), avoid?: Point): PrimateSlot[] {
  if (!isPrimateIsland(def) || count <= 0) return [];
  const r = rng(seedOf(`${def.id}:${g.id}:home`));
  let c: Point | null = null;
  for (let k = 0; k < 400 && !c; k++) {
    const a = r() * Math.PI * 2, d = def.radius * (0.2 + r() * 0.45);
    const x = def.x + Math.cos(a) * d, z = def.z + Math.sin(a) * d;
    if (avoid && Math.hypot(x - avoid.x, z - avoid.z) < 60) continue;
    if (terrain.spotOk(x, z, 2)) c = { x, z };
  }
  if (!c) return [];
  const out: PrimateSlot[] = [];
  for (let i = 0; i < count; i++) {
    let p: Point | null = i === 0 ? c : null;
    for (let k = 0; k < 120 && !p; k++) {
      const a = r() * Math.PI * 2, d = 3 + r() * 4 + k * 0.05;
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      if (out.some(o => Math.hypot(o.x - x, o.z - z) < 2.2)) continue;
      if (terrain.spotOk(x, z, 0) && terrain.routeOk(c.x, c.z, x, z, 0)) p = { x, z };
    }
    if (!p) continue;
    const silverback = g.species === 'gorilla' && i === 0;
    const scale = g.species === 'gorilla' ? (i === 0 ? 1.15 : i === 1 ? 0.92 : 0.74) : 0.86 + r() * 0.14;
    out.push({ species: g.species, group: g.id, index: i, x: p.x, z: p.z, scale: i === 0 && g.species === 'chimpanzee' ? 1 : scale, silverback });
  }
  return out;
}
/** All the animals of an island at a quality, in group order (chimpanzees first). */
export function primateSlots(def: IslandDef, quality: Quality, terrain?: TigerTerrain): PrimateSlot[] {
  const out: PrimateSlot[] = [];
  let avoid: Point | undefined;
  for (const g of GROUPS) {
    // Compute at full count so the leader's spot does not depend on the quality, then keep the first n.
    const all = groupSlots(def, g, g.counts.high, terrain, avoid);
    if (all.length) avoid = { x: all[0]!.x, z: all[0]!.z };
    for (const s of all.slice(0, groupCount(def, g, quality))) out.push(s);
  }
  return out;
}

// ───────── The behaviour machine ─────────

/** Speed ranges (m/s). The wolves of Crescent Bay borrow this brain (walk, halt, startle, play, follow-the-leader) with their own. */
export interface SpeedProfile { walk: [number, number]; run: [number, number]; pace: [number, number] }
export type PrimateState = 'walk' | 'rest' | 'run' | 'play';
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrap = (a: number): number => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export class PrimateBrain {
  x: number; z: number; yaw: number; speed = 0; turn = 0;
  state: PrimateState = 'rest';
  pose: PoseName = 'stand';
  /** Where it looks (the player within `look` m), or null. */
  lookAt: Point | null = null;
  clock = 0;
  /** Stand-ins for a group: the leader (null for the leader itself) and the mates to keep clear of. */
  leader: PrimateBrain | null = null;
  mates: PrimateBrain[] = [];
  readonly species: Species;
  readonly silverback: boolean;
  /** Distance behind the leader (m) and sideways offset (m, signed) of this follower's place. */
  readonly slotBack: number; readonly slotSide: number;
  readonly terrain: TigerTerrain;
  private next: () => number;
  private seed: number;
  private timer: number;
  private poseTimer = 0;
  private tx = 0; private tz = 0; private hasTarget = false;
  private cruise = 0;
  private paceTimer = 0; private halt = 0;
  private replans = 0;
  private playMate: PrimateBrain | null = null;
  stats = { plans: 0, failedPlans: 0, startles: 0, plays: 0, blocked: 0, rests: 0, halts: 0, runSeconds: 0, walkSeconds: 0, restSeconds: 0 };

  /** The speed ranges this animal moves at (m/s): its walk, its run (a startle or play) and the pace the leader varies between. */
  readonly speeds: SpeedProfile;

  constructor(terrain: TigerTerrain | IslandDef, species: Species, x: number, z: number, seed: number, silverback = false, speeds?: SpeedProfile) {
    this.speeds = speeds ?? { walk: PRIMATE_TUNING.walk[species], run: PRIMATE_TUNING.run[species], pace: PRIMATE_TUNING.pace[species] };
    this.terrain = 'stepOk' in terrain ? terrain : islandTerrain(terrain);
    this.species = species; this.silverback = silverback;
    this.seed = seed >>> 0; this.next = rng(seed);
    this.x = x; this.z = z; this.yaw = this.next() * Math.PI * 2;
    this.slotBack = PRIMATE_TUNING.followMin + this.next() * (PRIMATE_TUNING.followMax - PRIMATE_TUNING.followMin);
    this.slotSide = (this.next() - 0.5) * 5;
    this.timer = 0.5 + this.next() * 5;
    this.pose = this.pickPose();
  }
  private range(r: readonly [number, number]): number { return lerp(r[0], r[1], this.next()); }
  get running(): boolean { return this.state === 'run' || this.state === 'play'; }

  private pickPose(): PoseName {
    const r = this.next();
    if (this.species === 'chimpanzee') return r < 0.22 ? 'sit' : r < 0.44 ? 'forage' : r < 0.56 ? 'scratch' : r < 0.7 ? 'biped' : r < 0.85 ? 'look' : 'stand';
    return r < 0.22 ? 'sit' : r < 0.42 ? 'forage' : r < 0.52 ? 'scratch' : r < 0.6 && this.silverback ? 'beat' : r < 0.8 ? 'look' : 'stand';
  }
  private startRest(): void {
    this.state = 'rest'; this.hasTarget = false; this.cruise = 0; this.playMate = null;
    this.timer = this.range(PRIMATE_TUNING.restSeconds); this.poseTimer = 0; this.stats.rests++;
  }
  private pickTarget(d0: number, d1: number): boolean {
    for (let i = 0; i < PRIMATE_TUNING.planTries; i++) {
      const a = this.next() * Math.PI * 2, d = lerp(d0, d1, this.next());
      const x = this.x + Math.cos(a) * d, z = this.z + Math.sin(a) * d;
      if (!this.terrain.spotOk(x, z, 0) || !this.terrain.routeOk(this.x, this.z, x, z, 0)) continue;
      this.tx = x; this.tz = z; this.hasTarget = true; this.stats.plans++; return true;
    }
    this.stats.failedPlans++; return false;
  }
  private decideLeader(): void {
    if (this.state === 'walk' && this.next() < PRIMATE_TUNING.pRest) { this.replans = 0; this.startRest(); return; }
    if (this.replans >= 6) { this.replans = 0; this.startRest(); return; }
    if (this.pickTarget(8, 28)) { this.state = 'walk'; this.cruise = this.range(this.speeds.walk); this.replans = 0; return; }
    this.replans++; this.state = 'rest'; this.hasTarget = false; this.timer = 0.05;
  }
  private startRun(player: Point): boolean {
    const away = Math.atan2(this.x - player.x, this.z - player.z);
    let best = -1, bx = 0, bz = 0;
    for (let i = 0; i < PRIMATE_TUNING.planTries; i++) {
      const a = away + (this.next() - 0.5) * 1.6, d = lerp(14, 28, this.next());
      const x = this.x + Math.sin(a) * d, z = this.z + Math.cos(a) * d;
      if (!this.terrain.spotOk(x, z, 0) || !this.terrain.routeOk(this.x, this.z, x, z, 0)) continue;
      const far = Math.hypot(x - player.x, z - player.z);
      if (far > best) { best = far; bx = x; bz = z; }
    }
    if (best < 0) return false;
    this.state = 'run'; this.tx = bx; this.tz = bz; this.hasTarget = true; this.timer = 3 + this.next() * 2;
    this.cruise = this.range(this.speeds.run); this.playMate = null; this.stats.startles++;
    return true;
  }

  /** The place a follower aims for: behind its leader along the leader's heading, a little to one side, pushed off its mates. */
  private slot(): Point {
    const L = this.leader!;
    let x = L.x - Math.sin(L.yaw) * this.slotBack + Math.cos(L.yaw) * this.slotSide;
    let z = L.z - Math.cos(L.yaw) * this.slotBack - Math.sin(L.yaw) * this.slotSide;
    for (const m of this.mates) {
      if (m === this) continue;
      const dx = x - m.x, dz = z - m.z, d = Math.hypot(dx, dz);
      if (d < PRIMATE_TUNING.separation && d > 1e-3) { const k = (PRIMATE_TUNING.separation - d) / d; x += dx * k; z += dz * k; }
    }
    return { x, z };
  }

  /** Advance by dt seconds (clamped to 0.1 s). `player` is the camera/player position or null. */
  step(dtRaw: number, player: Point | null = null): void {
    const T = PRIMATE_TUNING, dt = Math.min(0.1, Math.max(0, dtRaw));
    if (dt === 0) return;
    this.clock += dt;
    const pd = player ? Math.hypot(player.x - this.x, player.z - this.z) : Infinity;
    this.lookAt = player && pd <= T.look ? player : null;
    if (this.state !== 'run' && this.state !== 'play' && player && pd <= T.startle) this.startRun(player);

    switch (this.state) {
      case 'rest': {
        if (this.speed < 0.05) {
          this.timer -= dt; this.poseTimer -= dt;
          if (this.poseTimer <= 0) { this.pose = this.pickPose(); this.poseTimer = this.range(T.poseSeconds) * (this.pose === 'biped' || this.pose === 'beat' ? 0.7 : 1); }
          this.stats.restSeconds += dt;
          if (this.timer <= 0) { this.pose = 'stand'; this.decide(); }
          else if (this.leader && this.slotDist() > T.followMax + 3) this.decide();
          else if (this.leader && this.next() < T.playPerSecond * dt && this.pickMate()) this.startPlay();
        }
        break;
      }
      case 'walk': {
        this.stats.walkSeconds += dt;
        if (this.leader) {
          const s = this.slot();
          this.tx = s.x; this.tz = s.z; this.hasTarget = true;
          const d = Math.hypot(s.x - this.x, s.z - this.z);
          if (d < 1.2 && this.leader.state === 'rest' && this.leader.speed < 0.1) this.startRest();
        } else if (!this.hasTarget || Math.hypot(this.tx - this.x, this.tz - this.z) < 1.8) this.decideLeader();
        else this.varyPace(dt);
        break;
      }
      case 'run': {
        this.stats.runSeconds += dt; this.timer -= dt;
        if (this.timer <= 0 || Math.hypot(this.tx - this.x, this.tz - this.z) < 2.5) { this.hasTarget = false; this.cruise = 0; this.state = 'rest'; this.timer = this.range([3, 6]); this.poseTimer = 0; this.pose = 'look'; }
        break;
      }
      case 'play': {
        this.stats.runSeconds += dt; this.timer -= dt;
        const m = this.playMate;
        if (!m || this.timer <= 0 || Math.hypot(m.x - this.x, m.z - this.z) < 2.2) { this.hasTarget = false; this.cruise = 0; this.state = 'rest'; this.timer = this.range([3, 8]); this.poseTimer = 0; this.playMate = null; }
        else { this.tx = m.x; this.tz = m.z; }
        break;
      }
    }
    // A follower that is resting but whose troop has moved off goes after it; far behind it hurries.
    if (this.leader && this.state === 'rest' && this.leader.state === 'walk' && this.slotDist() > T.followMin + 1.5) this.decide();
    this.steer(dt);
  }
  /** The leader changes its pace every few seconds (amble, walk, trot) and now and then halts to look around, then sets off again. */
  private varyPace(dt: number): void {
    const T = PRIMATE_TUNING;
    if (this.halt > 0) {
      this.halt -= dt; this.cruise = 0;
      if (this.halt <= 0) { this.halt = 0; this.pose = 'stand'; this.cruise = this.range(this.speeds.pace); this.paceTimer = this.range(T.paceSeconds); }
      return;
    }
    this.paceTimer -= dt;
    if (this.paceTimer > 0) return;
    this.paceTimer = this.range(T.paceSeconds);
    if (this.next() < T.pHalt) { this.halt = this.range(T.haltSeconds); this.cruise = 0; this.pose = this.next() < 0.5 ? 'look' : 'stand'; this.stats.halts++; }
    else this.cruise = this.range(this.speeds.pace);
  }
  private slotDist(): number { const s = this.slot(); return Math.hypot(s.x - this.x, s.z - this.z); }
  private decide(): void {
    if (this.leader) { this.state = 'walk'; this.hasTarget = true; this.cruise = this.range(this.speeds.walk); this.replans = 0; }
    else this.decideLeader();
  }
  private pickMate(): boolean {
    const L = [this.leader!, ...this.mates].filter(m => m !== this && Math.hypot(m.x - this.x, m.z - this.z) < 18);
    if (!L.length) return false;
    this.playMate = L[Math.floor(this.next() * L.length)]!; return true;
  }
  private startPlay(): void {
    this.state = 'play'; this.hasTarget = true; this.timer = PRIMATE_TUNING.playSeconds; this.cruise = this.range(this.speeds.run) * 0.85; this.stats.plays++;
    this.tx = this.playMate!.x; this.tz = this.playMate!.z;
  }

  private steer(dt: number): void {
    const T = PRIMATE_TUNING, run = this.running;
    const moving = this.hasTarget && this.state !== 'rest';
    let target = 0, dyaw = 0, err = 0;
    if (moving) {
      const rate = run ? T.yawRate.run : T.yawRate.walk;
      err = wrap(Math.atan2(this.tx - this.x, this.tz - this.z) - this.yaw);
      dyaw = Math.max(-rate * dt, Math.min(rate * dt, err));
      let cruise = this.cruise;
      if (this.leader && this.state === 'walk') {
        // A follower slows to the pace it needs: hurries when far behind, strolls when close.
        const d = Math.hypot(this.tx - this.x, this.tz - this.z);
        const pace = Math.max(0.5, this.leader.speed * 1.1);
        cruise = d > 16 ? this.speeds.run[0] : d > 6 ? Math.max(pace * 1.5, 1.2) : Math.min(pace * 1.2, 0.3 + 0.5 * d);
        if (d < 0.6) cruise = 0;
      } else if (this.state === 'run') {
        const d = Math.hypot(this.tx - this.x, this.tz - this.z);
        cruise = Math.min(cruise, 1.2 + Math.sqrt(2 * 0.8 * T.decel.run * Math.max(0, d - 1.5)));
      }
      const sharp = Math.min(1, Math.max(0, (Math.abs(err) - 0.35) / 0.9));
      target = Math.abs(err) > 1.1 ? 0 : cruise * (1 - 0.7 * sharp);
    }
    this.yaw = wrap(this.yaw + dyaw);
    this.turn = lerp(this.turn, dt > 0 ? dyaw / dt : 0, Math.min(1, dt * 6));
    // look ahead: stop before ground that is not walkable
    if (this.speed > 0.8 && Math.abs(err) < 0.5) {
      const dec = this.speed > 2.4 ? T.decel.run : T.decel.walk, ahead = this.speed * this.speed / (2 * dec) + 1.2;
      if (!this.terrain.stepOk(this.x + Math.sin(this.yaw) * ahead, this.z + Math.cos(this.yaw) * ahead)) { this.blocked(); target = 0; }
    }
    const fast = run || this.speed > 2.4;
    const acc = this.speed < target ? (fast ? T.accel.run : T.accel.walk) : (fast ? T.decel.run : T.decel.walk);
    this.speed = this.speed < target ? Math.min(target, this.speed + acc * dt) : Math.max(target, this.speed - acc * dt);
    if (this.speed < 0.02 && target === 0) this.speed = 0;
    if (this.speed > 0) {
      const nx = this.x + Math.sin(this.yaw) * this.speed * dt, nz = this.z + Math.cos(this.yaw) * this.speed * dt;
      if (this.terrain.stepOk(nx, nz)) { this.x = nx; this.z = nz; }
      else { this.stats.blocked++; this.speed = Math.max(0, this.speed - T.blockDecel * dt); if (this.speed > 0.3) { this.hasTarget = false; this.blocked(); } }
    }
  }
  private blocked(): void {
    if (this.state === 'run' || this.state === 'play') { this.hasTarget = false; this.state = 'rest'; this.timer = 3; this.pose = 'look'; this.poseTimer = 0; return; }
    if (this.leader) { this.startRest(); return; }
    this.hasTarget = false; this.replans++; this.decideLeader();
  }
  /** Seed accessor for tests. */
  get id(): number { return this.seed; }
  /** A deterministic noise value for a whole second (used by owners for small variations). */
  noise(sec: number): number { return hash01(this.seed, sec); }
}

/** A troop: the first brain leads, the others follow and keep clear of each other. */
export class PrimateGroup {
  readonly brains: PrimateBrain[] = [];
  constructor(readonly species: Species, brains: PrimateBrain[]) {
    this.brains = brains;
    for (let i = 0; i < brains.length; i++) { brains[i]!.mates = brains; brains[i]!.leader = i === 0 ? null : brains[0]!; }
  }
  step(dt: number, player: Point | null): void {
    for (const b of this.brains) b.step(dt, player);
    // Bodies do not pass through each other: pairs closer than the body width are pushed apart (on legal ground only).
    for (let i = 0; i < this.brains.length; i++) for (let j = i + 1; j < this.brains.length; j++) {
      const a = this.brains[i]!, b = this.brains[j]!, dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), min = 1.1;
      if (d >= min) continue;
      const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0, k = (min - d) / 2;
      if (a.terrain.stepOk(a.x - ux * k, a.z - uz * k)) { a.x -= ux * k; a.z -= uz * k; }
      if (b.terrain.stepOk(b.x + ux * k, b.z + uz * k)) { b.x += ux * k; b.z += uz * k; }
    }
  }
  /** Largest distance of a follower from its leader (m). */
  spread(): number { let m = 0; for (const b of this.brains) if (b.leader) m = Math.max(m, Math.hypot(b.x - b.leader.x, b.z - b.leader.z)); return m; }
}
