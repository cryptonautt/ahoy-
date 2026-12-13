// Ambient marine life behaviour (fish schools, sharks, dolphin pods). Pure logic: no THREE, no Math.random, no server.
//
// Multiplayer consistency without network traffic: the world is cut into CELL-sized cells. What lives in a cell during
// an epoch, the group seeds and each group's virtual leader path all derive from (cell, epoch, wall-clock time) only,
// never from the observer. Leaders are advanced on a fixed step from the epoch start, so two players looking at the
// same cell see the same school/shark/pod in the same place. Individual animals are steered locally around their
// leader (boids, wander, flee, bow-riding), so per-frame motion is local and may drift slightly between clients.
import { SHIP_CLASSES, WORLD_SIZE, type ShipClassId } from '@ahoy/shared';

export type Species = 'fish' | 'shark' | 'dolphin';
export const SPECIES: readonly Species[] = ['fish', 'shark', 'dolphin'];

/** Cell edge (m). Cells whose centre is within SPAWN_R of the focus are populated; groups beyond DESPAWN_R dive away. */
export const CELL = 110;
export const SPAWN_R = 175;
export const DESPAWN_R = 260;
/** Seconds a cell keeps the same population (each cell's epoch is phase-shifted so they never all roll at once). */
export const EPOCH = 240;
/** Fixed leader integration step (s): the same on every client. */
export const LEADER_STEP = 0.25;
export const GRAVITY = 9.81;
/** Unit-scale model heights the renderer's geometry uses (see fishGeometry / dolphinGeometry). */
export const SHARK_FIN_TIP = 1.0;
export const SHARK_BODY_TOP = 0.44;
export const FISH_FIN_TIP = 0.74;
export const DOLPHIN_FIN_TIP = 0.6;
/** Shark cruising "fin up": body just under the surface, dorsal fin cutting it (× scale). */
export const SHARK_SURFACE_DEPTH = -0.56;
/** Max simultaneously simulated animals per species (pooled instance slots in the renderer). */
export const CAPS: Record<Species, number> = { fish: 160, shark: 16, dolphin: 36 };

const HALF_WORLD = WORLD_SIZE / 2;
const TAU = Math.PI * 2;

// ───────── hashing / noise ─────────
export function mix(h: number, v: number): number {
  h = Math.imul(h ^ (v | 0), 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
}
export function hashOf(...v: number[]): number {
  let h = 0x811c9dc5;
  for (const x of v) h = mix(h, x);
  return h;
}
export function u01(h: number): number { return (h >>> 0) / 4294967296; }
export function strHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
/** mulberry32 */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0; }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
}
/** Smooth 1D value noise in [-1, 1] (quintic fade): continuous, non-repeating. */
export function noise1(seed: number, x: number): number {
  const i = Math.floor(x), f = x - i;
  const a = u01(mix(seed, i)) * 2 - 1, b = u01(mix(seed, i + 1)) * 2 - 1;
  return a + (b - a) * (f * f * f * (f * (f * 6 - 15) + 10));
}
export function fbm(seed: number, x: number): number {
  return noise1(seed, x) * 0.65 + noise1(seed ^ 0x5bd1e995, x * 2.13 + 17.3) * 0.35;
}
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const wrapAngle = (a: number) => a - TAU * Math.round(a / TAU);
const smooth01 = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };

// ───────── per-species tuning ─────────
interface SpeciesCfg {
  /** Expected groups per cell at density 1. */
  p: number; min: number; max: number; scale: [number, number];
  /** Leader cruise speed (m/s) and its noise variation, turn noise (rad/s), noise frequency, tether radius. */
  speed: number; speedVar: number; turn: number; freq: number; tether: number;
  /** Formation spread around the leader (m). */
  spread: number;
}
export const SPECIES_CFG: Record<Species, SpeciesCfg> = {
  fish: { p: 0.55, min: 6, max: 12, scale: [1.0, 1.5], speed: 1.7, speedVar: 0.45, turn: 0.4, freq: 0.05, tether: 70, spread: 3.4 },
  shark: { p: 0.17, min: 1, max: 1, scale: [1.3, 1.75], speed: 1.8, speedVar: 0.35, turn: 0.24, freq: 0.035, tether: 95, spread: 0 },
  dolphin: { p: 0.17, min: 2, max: 6, scale: [0.9, 1.15], speed: 3.8, speedVar: 0.4, turn: 0.32, freq: 0.045, tether: 120, spread: 4.6 },
};

// ───────── deterministic cell population ─────────
export interface GroupPlan {
  key: string; species: Species; cx: number; cz: number; epoch: number; seed: number; count: number;
  homeX: number; homeZ: number;
}
const epochOffset = (cx: number, cz: number) => u01(hashOf(cx, cz, 0x77)) * EPOCH;
export function cellEpoch(cx: number, cz: number, wt: number): number { return Math.floor((wt + epochOffset(cx, cz)) / EPOCH); }
export function epochStart(cx: number, cz: number, epoch: number): number { return epoch * EPOCH - epochOffset(cx, cz); }

/**
 * Which groups live in cell (cx, cz) during `epoch`. Depends only on its arguments. A group present at a lower density
 * is also present (with the same identity) at a higher one, so players on different graphics levels still agree.
 */
export function planCell(cx: number, cz: number, epoch: number, density = 1): GroupPlan[] {
  const out: GroupPlan[] = [];
  const c0x = (cx + 0.5) * CELL, c0z = (cz + 0.5) * CELL;
  if (Math.abs(c0x) > HALF_WORLD - CELL * 0.3 || Math.abs(c0z) > HALF_WORLD - CELL * 0.3) return out;
  for (let s = 0; s < SPECIES.length; s++) {
    const species = SPECIES[s], cfg = SPECIES_CFG[species];
    const lambda = cfg.p * density;
    for (let k = 0; k < Math.min(4, Math.ceil(lambda)); k++) {
      if (u01(hashOf(cx, cz, epoch, s, k, 0x5eed)) >= lambda - k) continue;
      const seed = hashOf(cx, cz, epoch, s, k, 0x9a11);
      const r = new Rng(seed);
      const span = cfg.max - cfg.min + 1;
      const count = cfg.min + Math.min(span - 1, Math.floor((species === 'dolphin' ? r.next() ** 1.5 : r.next()) * span));
      out.push({
        key: `${species}:${cx}:${cz}:${epoch}:${k}`, species, cx, cz, epoch, seed, count,
        homeX: (cx + 0.15 + 0.7 * r.next()) * CELL, homeZ: (cz + 0.15 + 0.7 * r.next()) * CELL,
      });
    }
  }
  return out;
}

// ───────── state ─────────
export interface Leader { x: number; z: number; px: number; pz: number; heading: number; speed: number; t: number }
export type PodMode = 'free' | 'ride' | 'peel';
export interface Group {
  key: string; species: Species; seed: number; cx: number; cz: number; epoch: number; forced: boolean;
  homeX: number; homeZ: number; leader: Leader; members: Animal[]; dying: boolean;
  mode: PodMode; rideShip: string | null; rideUntil: number; peelUntil: number; peelSide: number; cooldownUntil: number;
  triedBucket: number;
}
export interface Jump { y: number; vy: number; vh: number; twist: number; t: number; dur: number; out: boolean; entered: boolean }
export interface Animal {
  id: number; species: Species; group: Group; idx: number; seed: number;
  x: number; z: number;
  /** Depth relative to the local water surface (m, negative = below). Absolute height while `jump` is set. */
  y: number; vy: number;
  heading: number; speed: number; yawRate: number; pitch: number; roll: number;
  scale: number; phase: number; amp: number; bend: number;
  /** 0..1 spawn/despawn blend (shallower and full size at 1). */
  fade: number;
  jump: Jump | null; jumpSlot: number; jumps: number; lastJumpAt: number;
  panic: number; rippleAt: number; hidden: boolean;
  slotX: number; slotZ: number; rideFwd: number; rideSide: number;
}
export interface SimShip { id: string; x: number; z: number; heading: number; speed: number; length: number; beam?: number; sinking?: boolean }
export interface Disturbance { x: number; z: number; radius: number }
export interface Island {
  x: number; z: number; r: number;
  /** Metres from (x, z) to the real shoreline, negative on land. Overrides the circle `r` for irregular islands. */
  edge?: (x: number, z: number) => number;
}
/** Metres of water between a point and the island: negative = inside it. */
const islandGap = (i: Island, x: number, z: number): number => i.edge ? i.edge(x, z) : Math.hypot(x - i.x, z - i.z) - i.r;
export interface MarineEnv {
  ships: readonly SimShip[];
  disturbances?: readonly Disturbance[];
  islands?: readonly Island[];
  /** Water surface height at (x, z) for the current frame (renderer passes waveHeight). */
  surface?: (x: number, z: number) => number;
}
export type MarineEventKind = 'jump' | 'exit' | 'entry' | 'ripple' | 'wake';
export interface MarineEvent { kind: MarineEventKind; species: Species; id: number; x: number; z: number; size: number; wt: number }

export function shipLength(shipClass: ShipClassId | string): number {
  return (SHIP_CLASSES as Record<string, { length: number } | undefined>)[shipClass]?.length ?? 14;
}
export function shipBeam(shipClass: ShipClassId | string): number {
  return (SHIP_CLASSES as Record<string, { beam: number } | undefined>)[shipClass]?.beam ?? 4.5;
}

/** Ship-local position of a point (forward along the heading, right to starboard) and its ellipse "radius" (1 = on
 *  the hull's waterline ellipse grown by `pad`). */
export function hullFrame(s: SimShip, x: number, z: number, pad: number): { f: number; r: number; k: number; a: number; b: number } {
  const sin = Math.sin(s.heading), cos = Math.cos(s.heading), dx = x - s.x, dz = z - s.z;
  const f = dx * sin + dz * cos, r = dx * cos - dz * sin;
  const a = s.length / 2 + pad, b = (s.beam ?? s.length * 0.32) / 2 + pad;
  return { f, r, a, b, k: Math.sqrt((f / a) ** 2 + (r / b) ** 2) };
}

const flat = () => 0;

export class MarineSim {
  readonly groups = new Map<string, Group>();
  /** Events emitted during the last update (splashes, ripples, wakes, jump starts). */
  readonly events: MarineEvent[] = [];
  /** Population multiplier (graphics quality × debug density). */
  density = 1;
  /** Chance a pod engages a passing ship in a 40 s window (tests set 1). */
  rideChance = 0.7;
  private readonly pool: Animal[] = [];
  private readonly live: Record<Species, number> = { fish: 0, shark: 0, dolphin: 0 };
  private nextId = 1;
  private forcedSeq = 0;
  /** Cell plans are pure; cache them per (cell, epoch, density) so the per-frame scan does not allocate. */
  private readonly planCache = new Map<string, { epoch: number; density: number; plans: GroupPlan[] }>();

  private plansFor(cx: number, cz: number, epoch: number): GroupPlan[] {
    const key = cx + ',' + cz;
    let c = this.planCache.get(key);
    if (!c || c.epoch !== epoch || c.density !== this.density) {
      if (this.planCache.size > 400) this.planCache.clear();
      c = { epoch, density: this.density, plans: planCell(cx, cz, epoch, this.density) };
      this.planCache.set(key, c);
    }
    return c.plans;
  }

  count(species: Species): number { return this.live[species]; }

  *animals(): IterableIterator<Animal> {
    for (const g of this.groups.values()) yield* g.members;
  }

  /** Spawn a group at an explicit place (tests / debugging). Its leader starts now at (x, z). */
  forceGroup(species: Species, x: number, z: number, count: number, wt: number, heading = 0): Group {
    const seed = hashOf(0xf0, ++this.forcedSeq, Math.round(x), Math.round(z));
    const plan: GroupPlan = { key: `forced:${species}:${this.forcedSeq}`, species, cx: 0, cz: 0, epoch: 0, seed, count, homeX: x, homeZ: z };
    const g = this.spawn(plan, wt, wt, [], true, heading);
    for (const a of g.members) a.fade = 1;
    return g;
  }

  update(dt: number, wt: number, focus: { x: number; z: number }, env: MarineEnv): void {
    dt = clamp(dt, 0, 0.1);
    this.events.length = 0;
    const islands = env.islands ?? [];
    // Spawn: every cell near the focus gets its deterministic population.
    const r = SPAWN_R;
    for (let cx = Math.floor((focus.x - r) / CELL); cx <= Math.floor((focus.x + r) / CELL); cx++) {
      for (let cz = Math.floor((focus.z - r) / CELL); cz <= Math.floor((focus.z + r) / CELL); cz++) {
        if (Math.hypot((cx + 0.5) * CELL - focus.x, (cz + 0.5) * CELL - focus.z) > r) continue;
        const epoch = cellEpoch(cx, cz, wt);
        for (const plan of this.plansFor(cx, cz, epoch)) {
          if (this.groups.has(plan.key) || this.live[plan.species] + plan.count > CAPS[plan.species]) continue;
          this.spawn(plan, wt, epochStart(cx, cz, epoch), islands, false, 0);
        }
      }
    }
    for (const g of this.groups.values()) {
      this.advanceLeader(g, wt, islands);
      if (!g.dying) {
        let mx = 0, mz = 0;
        for (const a of g.members) { mx += a.x; mz += a.z; }
        mx /= Math.max(1, g.members.length); mz /= Math.max(1, g.members.length);
        if (Math.hypot(mx - focus.x, mz - focus.z) > DESPAWN_R || (!g.forced && cellEpoch(g.cx, g.cz, wt) !== g.epoch)) g.dying = true;
      }
      if (g.species === 'dolphin') this.podBrain(g, wt, env);
      for (const a of g.members) {
        a.fade = clamp(a.fade + (g.dying ? -dt / 3.5 : dt / 3), 0, 1);
        if (a.species === 'fish') this.updateFish(a, g, dt, wt, env);
        else if (a.species === 'shark') this.updateShark(a, g, dt, wt, env);
        else this.updateDolphin(a, g, dt, wt, env);
        a.hidden = islands.some(i => islandGap(i, a.x, a.z) < 0);
      }
      if (g.dying && g.members.every(a => a.fade <= 0 && !a.jump)) this.remove(g);
    }
  }

  // ───────── lifecycle ─────────
  private spawn(plan: GroupPlan, wt: number, start: number, islands: readonly Island[], forced: boolean, heading: number): Group {
    const r = new Rng(mix(plan.seed, 0x1ead));
    const leader: Leader = { x: plan.homeX, z: plan.homeZ, px: plan.homeX, pz: plan.homeZ, heading: forced ? heading : r.next() * TAU, speed: SPECIES_CFG[plan.species].speed, t: start };
    const g: Group = {
      key: plan.key, species: plan.species, seed: plan.seed, cx: plan.cx, cz: plan.cz, epoch: plan.epoch, forced,
      homeX: plan.homeX, homeZ: plan.homeZ, leader, members: [], dying: false,
      mode: 'free', rideShip: null, rideUntil: 0, peelUntil: 0, peelSide: 1, cooldownUntil: 0, triedBucket: -1,
    };
    // Deterministic catch-up from the epoch start (bounded; at most EPOCH / LEADER_STEP steps).
    this.advanceLeader(g, wt, islands);
    const cfg = SPECIES_CFG[plan.species];
    for (let i = 0; i < plan.count; i++) {
      const a = this.pool.pop() ?? ({} as Animal);
      const seed = hashOf(plan.seed, i, 0xa1);
      const ar = new Rng(seed);
      const ang = ar.next() * TAU, rad = Math.sqrt(ar.next());
      Object.assign(a, {
        id: this.nextId++, species: plan.species, group: g, idx: i, seed,
        slotX: Math.cos(ang) * rad, slotZ: Math.sin(ang) * rad * 1.3,
        x: 0, z: 0, y: 0, vy: 0, heading: leader.heading + ar.range(-0.3, 0.3), speed: leader.speed * ar.range(0.85, 1.1),
        yawRate: 0, pitch: 0, roll: 0, scale: ar.range(cfg.scale[0], cfg.scale[1]), phase: ar.next() * TAU, amp: 0.6, bend: 0,
        fade: 0, jump: null, jumpSlot: -1, jumps: 0, lastJumpAt: -1e9, panic: 0, rippleAt: wt + ar.next() * 2, hidden: false,
        rideFwd: 1 + Math.floor(i / 2) * 2.3 + ar.next() * 1.2, rideSide: (i % 2 ? 1 : -1) * (1 + Math.floor(i / 2) * 1.1 + ar.next() * 0.6),
      } satisfies Animal);
      const fwd = { x: Math.sin(leader.heading), z: Math.cos(leader.heading) }, right = { x: fwd.z, z: -fwd.x };
      a.x = leader.x + (right.x * a.slotX + fwd.x * a.slotZ) * cfg.spread;
      a.z = leader.z + (right.z * a.slotX + fwd.z * a.slotZ) * cfg.spread;
      a.y = (plan.species === 'shark' ? -3 : -1.6) * a.scale;
      g.members.push(a);
    }
    this.live[plan.species] += plan.count;
    this.groups.set(plan.key, g);
    return g;
  }

  private remove(g: Group): void {
    this.groups.delete(g.key);
    this.live[g.species] -= g.members.length;
    for (const a of g.members) { a.group = undefined as unknown as Group; this.pool.push(a); }
    g.members.length = 0;
  }

  // ───────── deterministic leader path ─────────
  private advanceLeader(g: Group, wt: number, islands: readonly Island[]): void {
    const L = g.leader;
    if (wt < L.t - LEADER_STEP * 8 || wt - L.t > EPOCH * 2) { L.t = wt; L.px = L.x; L.pz = L.z; } // clock jumps
    while (L.t <= wt) this.stepLeader(g, islands);
  }

  private stepLeader(g: Group, islands: readonly Island[]): void {
    const L = g.leader, c = SPECIES_CFG[g.species];
    L.px = L.x; L.pz = L.z;
    let turn = fbm(g.seed, L.t * c.freq) * c.turn * 1.6;
    const steerTo = (want: number, w: number) => { turn += wrapAngle(want - L.heading) * w; };
    const hx = g.homeX - L.x, hz = g.homeZ - L.z, hd = Math.hypot(hx, hz);
    if (hd > c.tether * 0.55) steerTo(Math.atan2(hx, hz), clamp((hd - c.tether * 0.55) / (c.tether * 0.45), 0, 1) * 0.6);
    for (const i of islands) {
      const dx = L.x - i.x, dz = L.z - i.z, gap = islandGap(i, L.x, L.z);
      if (gap < 45) steerTo(Math.atan2(dx, dz), 0.9 * (1 - clamp(gap / 45, 0, 1)));
    }
    const edge = HALF_WORLD - 60;
    if (Math.abs(L.x) > edge || Math.abs(L.z) > edge) steerTo(Math.atan2(-L.x, -L.z), 0.8);
    L.heading = wrapAngle(L.heading + turn * LEADER_STEP);
    L.speed = c.speed * (1 + c.speedVar * fbm(g.seed + 1, L.t * 0.06));
    L.x += Math.sin(L.heading) * L.speed * LEADER_STEP;
    L.z += Math.cos(L.heading) * L.speed * LEADER_STEP;
    L.t += LEADER_STEP;
  }

  /** Leader position interpolated to world time `wt` (between its last two fixed steps). */
  leaderAt(g: Group, wt: number): { x: number; z: number } {
    const L = g.leader, k = clamp((wt - (L.t - LEADER_STEP)) / LEADER_STEP, 0, 1);
    return { x: L.px + (L.x - L.px) * k, z: L.pz + (L.z - L.pz) * k };
  }

  // ───────── shared steering helpers ─────────
  private steer(a: Animal, dx: number, dz: number, wantSpeed: number, maxTurn: number, accel: number, dt: number): void {
    const want = dx * dx + dz * dz > 1e-8 ? Math.atan2(dx, dz) : a.heading;
    const turn = clamp(wrapAngle(want - a.heading) * 1.6, -maxTurn, maxTurn);
    a.yawRate += (turn - a.yawRate) * Math.min(1, dt * 3);
    a.heading = wrapAngle(a.heading + a.yawRate * dt);
    a.speed = Math.max(0, a.speed + clamp(wantSpeed - a.speed, -accel * 1.5 * dt, accel * dt));
    a.x += Math.sin(a.heading) * a.speed * dt;
    a.z += Math.cos(a.heading) * a.speed * dt;
  }

  /** Critically damped spring toward a target depth. */
  private dive(a: Animal, target: number, rate: number, dt: number): void {
    a.vy += (rate * rate * (target - a.y) - 2 * rate * a.vy) * dt;
    a.y += a.vy * dt;
  }

  /** Formation slot + alignment + separation + per-animal wander, written into `out` as a desired direction. */
  private flock(a: Animal, g: Group, wt: number, spread: number, sepR: number, out: { x: number; z: number; d: number }): void {
    const L = this.leaderAt(g, wt), lh = g.leader.heading;
    const fx = Math.sin(lh), fz = Math.cos(lh), rx = fz, rz = -fx;
    const tx = L.x + (rx * a.slotX + fx * a.slotZ) * spread, tz = L.z + (rz * a.slotX + fz * a.slotZ) * spread;
    let dx = tx - a.x, dz = tz - a.z;
    const d = Math.hypot(dx, dz);
    const seek = Math.min(1, d / 5) / Math.max(d, 1e-3);
    dx *= seek; dz *= seek;
    dx += fx * 0.6; dz += fz * 0.6; // alignment with the group heading
    for (const o of g.members) {
      if (o === a) continue;
      const ox = a.x - o.x, oz = a.z - o.z, dd = ox * ox + oz * oz, r = sepR * (a.scale + o.scale) * 0.5;
      if (dd < r * r && dd > 1e-6) { const w = 1.2 * (r * r / dd - 1) / Math.sqrt(dd); dx += ox * Math.min(w, 3); dz += oz * Math.min(w, 3); }
    }
    const n = noise1(a.seed, wt * 0.35) * 0.45; // small individual meander
    dx += Math.cos(a.heading) * n; dz -= Math.sin(a.heading) * n;
    out.x = dx; out.z = dz; out.d = d;
  }

  private avoidIslands(a: Animal, env: MarineEnv, out: { x: number; z: number }): void {
    for (const i of env.islands ?? []) {
      const dx = a.x - i.x, dz = a.z - i.z, d = Math.hypot(dx, dz), gap = islandGap(i, a.x, a.z);
      if (gap < 20 && d > 1e-3) { const w = 3 * (1 - gap / 20); out.x += dx / d * w; out.z += dz / d * w; }
    }
  }

  /** Per-animal randomized jump schedule: one chance per slot at a hashed offset, so intervals vary and never sync. */
  private jumpDue(a: Animal, wt: number, slotLen: number, chance: number, minGap: number): boolean {
    const off = u01(mix(a.seed, 0x5107));
    const slot = Math.floor(wt / slotLen + off);
    if (slot <= a.jumpSlot) return false;
    const h = hashOf(a.seed, slot, 0x1ea9);
    const at = (slot - off + u01(mix(h, 7)) * 0.85) * slotLen;
    if (wt < at) return false;
    a.jumpSlot = slot;
    return u01(h) < chance && wt - a.lastJumpAt > minGap;
  }

  private startJump(a: Animal, vy0: number, vh: number, wt: number, env: MarineEnv): void {
    const s = (env.surface ?? flat)(a.x, a.z);
    const r = new Rng(hashOf(a.seed, a.jumps, 0x7a));
    r.next();
    const twist = r.next() < 0.22 ? (r.next() - 0.5) * 2.6 : (r.next() - 0.5) * 0.35;
    a.jump = { y: s + a.y, vy: vy0, vh, twist, t: 0, dur: 2 * vy0 / GRAVITY, out: false, entered: false };
    a.jumps++; a.lastJumpAt = wt;
    a.pitch += (-Math.atan2(vy0, vh) - a.pitch) * 0.35;
    this.events.push({ kind: 'jump', species: a.species, id: a.id, x: a.x, z: a.z, size: a.scale, wt });
  }

  /** Ballistic arc; pitch follows velocity; splash events where the body crosses the actual wave surface. */
  private stepJump(a: Animal, dt: number, wt: number, env: MarineEnv): void {
    const j = a.jump!;
    j.t += dt; j.vy -= GRAVITY * dt; j.y += j.vy * dt;
    a.speed = j.vh;
    a.x += Math.sin(a.heading) * j.vh * dt;
    a.z += Math.cos(a.heading) * j.vh * dt;
    a.yawRate *= Math.max(0, 1 - dt * 4);
    a.pitch += (-Math.atan2(j.vy, j.vh) - a.pitch) * Math.min(1, dt * 12);
    a.roll = j.twist * Math.sin(Math.PI * clamp(j.t / j.dur, 0, 1));
    const s = (env.surface ?? flat)(a.x, a.z);
    if (!j.out && j.vy > 0 && j.y > s) {
      j.out = true;
      this.events.push({ kind: 'exit', species: a.species, id: a.id, x: a.x, z: a.z, size: a.scale, wt });
    }
    if (j.out && !j.entered && j.vy < 0 && j.y < s) {
      j.entered = true;
      this.events.push({ kind: 'entry', species: a.species, id: a.id, x: a.x, z: a.z, size: a.scale * 1.3, wt });
    }
    if (j.vy < 0 && j.y < s - 0.9 * a.scale) {
      a.y = j.y - s; a.vy = j.vy * 0.3; a.jump = null;
    }
  }

  private animate(a: Animal, dt: number, omega: number, ampTarget: number, bendK: number): void {
    a.phase = (a.phase + omega * dt) % (TAU * 1000);
    a.amp += (ampTarget - a.amp) * Math.min(1, dt * 2.5);
    a.bend += (clamp(a.yawRate * bendK, -0.1, 0.1) - a.bend) * Math.min(1, dt * 4);
    if (!a.jump) {
      a.pitch += (clamp(-Math.atan2(a.vy, Math.max(a.speed, 0.8)) * 0.8, -0.5, 0.5) - a.pitch) * Math.min(1, dt * 5);
      a.roll += (clamp(-a.yawRate * a.speed * 0.07, -0.45, 0.45) - a.roll) * Math.min(1, dt * 3);
    }
  }

  private ripple(a: Animal, kind: 'ripple' | 'wake', wt: number, gap: number, size: number, fwd = 0): void {
    if (wt < a.rippleAt || a.fade < 0.85 || a.hidden) return;
    a.rippleAt = wt + gap * (0.7 + 0.6 * u01(hashOf(a.seed, Math.floor(wt * 10))));
    this.events.push({ kind, species: a.species, id: a.id, x: a.x + Math.sin(a.heading) * fwd, z: a.z + Math.cos(a.heading) * fwd, size, wt });
  }

  // ───────── fish ─────────
  private readonly tmp = { x: 0, z: 0, d: 0 };
  private updateFish(a: Animal, g: Group, dt: number, wt: number, env: MarineEnv): void {
    if (a.jump) { this.stepJump(a, dt, wt, env); this.animate(a, dt, 6, 0.15, 0.1); return; }
    const cfg = SPECIES_CFG.fish;
    // Schools periodically loosen and regroup; panic makes them scatter (flash expansion).
    const spread = cfg.spread * (1 + 1.2 * Math.max(0, fbm(g.seed + 11, wt * 0.03))) * (1 + a.panic * 0.9);
    const f = this.tmp;
    this.flock(a, g, wt, spread, 1.7, f);
    // Flee ships (anticipating their motion) and other disturbances.
    for (const s of env.ships) {
      const px = s.x + Math.sin(s.heading) * s.speed * 0.7, pz = s.z + Math.cos(s.heading) * s.speed * 0.7;
      const dx = a.x - px, dz = a.z - pz, d = Math.hypot(dx, dz), R = 18 + 0.5 * s.length;
      if (d < R && d > 1e-3) {
        const k = 1 - d / R;
        f.x += dx / d * k * 5; f.z += dz / d * k * 5;
        a.panic = Math.max(a.panic, Math.min(1, k * 1.4 + (s.speed > 2 ? 0.2 : 0)));
      }
    }
    for (const s of env.disturbances ?? []) {
      const dx = a.x - s.x, dz = a.z - s.z, d = Math.hypot(dx, dz);
      if (d < s.radius && d > 1e-3) { const k = 1 - d / s.radius; f.x += dx / d * k * 5; f.z += dz / d * k * 5; a.panic = Math.max(a.panic, k * 1.3); }
    }
    this.avoidIslands(a, env, f);
    const ls = g.leader.speed;
    const want = Math.min(9, ls * (1 + 0.25 * noise1(a.seed + 5, wt * 0.2)) + Math.min(2.5, f.d * 0.25) + a.panic * 5.5);
    this.steer(a, f.x, f.z, want, 1.6 + a.panic * 4, 2.5 + a.panic * 9, dt);
    a.panic = Math.max(0, a.panic - dt * 0.22);
    // Depth: skim the surface now and then (dorsal fin + back breaking it), dive when startled.
    const skim = fbm(a.seed + 21, wt * 0.08) + 0.3 * noise1(g.seed + 23, wt * 0.02) > 0.15;
    const target = a.panic > 0.35 ? -2.4 * a.scale : skim ? -0.5 * a.scale : -1.4 * a.scale;
    this.dive(a, target, a.panic > 0.35 ? 2.6 : 1.1, dt);
    if (a.y + FISH_FIN_TIP * a.scale > 0.05) this.ripple(a, 'ripple', wt, 1.3, 0.55 * a.scale);
    // Rare leaps, more likely when startled.
    if (a.fade > 0.9 && a.y > -1.8 * a.scale && this.jumpDue(a, wt, 14, 0.08 + 0.55 * a.panic, 3)) {
      const r = u01(hashOf(a.seed, a.jumps, 0x3f));
      this.startJump(a, 3.8 + 1.8 * r, Math.max(a.speed, 3) + 1, wt, env);
    }
    this.animate(a, dt, 5 + 3.2 * a.speed, clamp(0.45 + 0.18 * a.speed, 0.3, 1.5), 0.12);
  }

  // ───────── sharks: cruise, fin cuts the surface, curious about ships, never leap ─────────
  private updateShark(a: Animal, g: Group, dt: number, wt: number, env: MarineEnv): void {
    const L = this.leaderAt(g, wt), lh = g.leader.heading, ls = g.leader.speed;
    const tx = L.x + Math.sin(lh) * ls * 1.5, tz = L.z + Math.cos(lh) * ls * 1.5;
    let dx = tx - a.x, dz = tz - a.z;
    const d = Math.hypot(dx, dz);
    const w = Math.min(1, d / 8) / Math.max(d, 1e-3);
    dx = dx * w + Math.sin(lh) * 0.5; dz = dz * w + Math.cos(lh) * 0.5;
    const n = noise1(a.seed, wt * 0.18) * 0.3;
    dx += Math.cos(a.heading) * n; dz -= Math.sin(a.heading) * n;
    // Curiosity: some of the time a shark circles a nearby ship at a respectful distance.
    let interest = 0;
    const curious = noise1(a.seed + 31, wt * 0.02) > -0.2;
    const orbit = (a.seed & 1) ? 1 : -1;
    for (const s of env.ships) {
      if (s.sinking) continue;
      const rx = a.x - s.x, rz = a.z - s.z, sd = Math.hypot(rx, rz);
      if (sd < 1e-3) continue;
      const ux = rx / sd, uz = rz / sd;
      if (curious && sd < 55) {
        const k = smooth01((55 - sd) / 25);
        interest = Math.max(interest, k);
        const want = 20 + s.length * 0.4, corr = clamp((want - sd) / want, -1, 1);
        dx += (uz * orbit + ux * corr * 1.5) * k * 1.8; dz += (-ux * orbit + uz * corr * 1.5) * k * 1.8;
      }
      // Hull clearance on the real (long, narrow) footprint: steer away from the waterline ellipse well before it.
      const hf = hullFrame(s, a.x, a.z, 6);
      if (hf.k < 1.4) {
        const w = 3 * Math.min(1, (1.4 - hf.k) / 0.6);
        const nf = hf.f / (hf.a * hf.a), nr = hf.r / (hf.b * hf.b), nl = Math.hypot(nf, nr) || 1;
        const sin = Math.sin(s.heading), cos = Math.cos(s.heading);
        dx += ((nf * sin + nr * cos) / nl) * w; dz += ((nf * cos - nr * sin) / nl) * w;
      }
    }
    // Wary of anything in the water: an ambient shark never brushes a swimmer (the hunt is the server-timed shark).
    let wary = 0;
    for (const d of env.disturbances ?? []) {
      const ddx = a.x - d.x, ddz = a.z - d.z, dd = Math.hypot(ddx, ddz);
      if (dd < 16 && dd > 1e-3) {
        const k = 1 - dd / 16;
        wary = Math.max(wary, k);
        dx += (ddx / dd) * 5 * k; dz += (ddz / dd) * 5 * k;
      }
    }
    // Investigating: a swimmer or a splash in the water draws a curious shark in to circle it at a wary distance
    // (never the hunt itself — that is the server-timed shark of rules/shark.ts).
    if (curious) {
      let best: Disturbance | null = null, bestD = 60;
      for (const d of env.disturbances ?? []) {
        const dd = Math.hypot(d.x - a.x, d.z - a.z);
        if (dd < bestD) { best = d; bestD = dd; }
      }
      if (best && bestD > 1e-3) {
        const ux = (a.x - best.x) / bestD, uz = (a.z - best.z) / bestD;
        const k = smooth01((60 - bestD) / 30);
        interest = Math.max(interest, k);
        const want = 13 + best.radius * 0.4 + 4 * noise1(a.seed + 77, wt * 0.05), corr = clamp((want - bestD) / want, -1, 1);
        dx += (uz * orbit + ux * corr * 1.6) * k * 1.6; dz += (-ux * orbit + uz * corr * 1.6) * k * 1.6;
      }
    }
    const f = { x: dx, z: dz };
    this.avoidIslands(a, env, f);
    const want = Math.min(4.2, ls * (1 + 0.2 * noise1(a.seed + 5, wt * 0.1)) + Math.min(1.2, d * 0.04) + interest * 0.6);
    // Close to a swimmer it eases off and turns harder (sheering away) instead of ploughing on.
    this.steer(a, f.x, f.z, want * (1 - 0.4 * wary), 0.45 + 0.8 * wary, 0.7, dt);
    // Never through a hull: if the turn was not enough (a ship bearing down on it), slide out round the waterline.
    for (const s of env.ships) {
      if (s.sinking) continue;
      const hf = hullFrame(s, a.x, a.z, 1);
      if (hf.k >= 1 || hf.k < 1e-6) continue;
      const sin = Math.sin(s.heading), cos = Math.cos(s.heading), f2 = hf.f / hf.k, r2 = hf.r / hf.k;
      a.x = s.x + f2 * sin + r2 * cos; a.z = s.z + f2 * cos - r2 * sin;
    }
    // Long deep passes alternate with shallow cruising where only the dorsal fin shows.
    const shallow = fbm(a.seed + 3, wt / 26) + interest * 0.35 > 0.12;
    const target = shallow ? SHARK_SURFACE_DEPTH * a.scale : -(2.6 + 1.2 * (0.5 + 0.5 * noise1(a.seed + 9, wt * 0.03))) * a.scale;
    this.dive(a, target, 0.55, dt);
    if (a.y + SHARK_FIN_TIP * a.scale > 0.08 && a.speed > 0.4) this.ripple(a, 'wake', wt, 0.32, 0.4 * a.scale, 0.1 * a.scale);
    this.animate(a, dt, 2.4 + 1.3 * a.speed, clamp(0.55 + 0.25 * a.speed, 0.4, 1.3), 0.035);
  }

  // ───────── dolphins: pods, breathing rolls, leaps, bow-riding ─────────
  private podBrain(g: Group, wt: number, env: MarineEnv): void {
    if (!g.members.length) return;
    let cx = 0, cz = 0, sh = 0, ch = 0;
    for (const a of g.members) { cx += a.x; cz += a.z; sh += Math.sin(a.heading); ch += Math.cos(a.heading); }
    cx /= g.members.length; cz /= g.members.length;
    const ship = g.rideShip ? env.ships.find(s => s.id === g.rideShip) : undefined;
    if (g.mode === 'free' && !g.dying && wt > g.cooldownUntil) {
      let best: SimShip | undefined, bestD = 75;
      for (const s of env.ships) {
        const d = Math.hypot(s.x - cx, s.z - cz);
        if (!s.sinking && s.speed > 3.5 && d < bestD) { best = s; bestD = d; }
      }
      const bucket = Math.floor(wt / 40);
      if (best && g.triedBucket !== bucket) {
        g.triedBucket = bucket;
        const h = hashOf(g.seed, strHash(best.id), bucket);
        if (u01(h) < this.rideChance) {
          g.mode = 'ride'; g.rideShip = best.id; g.rideUntil = wt + 14 + 22 * u01(mix(h, 3));
        }
      }
    } else if (g.mode === 'ride') {
      const lost = !ship || ship.sinking || ship.speed < 2.5 || Math.hypot(ship.x - cx, ship.z - cz) > 120;
      if (lost || wt > g.rideUntil || g.dying) {
        g.mode = 'peel'; g.peelUntil = wt + 7;
        g.peelSide = ship ? (Math.sign((cx - ship.x) * Math.cos(ship.heading) - (cz - ship.z) * Math.sin(ship.heading)) || 1) : 1;
      }
    } else if (g.mode === 'peel' && wt > g.peelUntil) {
      g.mode = 'free'; g.rideShip = null; g.cooldownUntil = wt + 45 + 50 * u01(hashOf(g.seed, Math.floor(wt)));
    }
    if (g.mode !== 'free') {
      // The pod drags its virtual leader along while it is busy with a ship; afterwards it wanders on from there.
      const L = g.leader;
      L.x = L.px = cx; L.z = L.pz = cz; L.heading = Math.atan2(sh, ch);
    }
  }

  private updateDolphin(a: Animal, g: Group, dt: number, wt: number, env: MarineEnv): void {
    const ship = g.rideShip ? env.ships.find(s => s.id === g.rideShip) : undefined;
    if (a.jump) {
      this.stepJump(a, dt, wt, env);
      // Keep pace with a ridden ship while airborne.
      if (a.jump && ship && g.mode === 'ride') a.jump.vh += (ship.speed + 0.5 - a.jump.vh) * Math.min(1, dt);
      this.animate(a, dt, 2, 0.06, 0.06);
      return;
    }
    let maxTurn = 1.1, accel = 2.5, want: number, dx: number, dz: number;
    if (g.mode === 'ride' && ship) {
      // Bow-riding: hold a slot just ahead of and beside the stem, matching the ship's speed, weaving a little.
      const fx = Math.sin(ship.heading), fz = Math.cos(ship.heading), rx = fz, rz = -fx;
      const weave = Math.sin(wt * 0.6 + a.seed % 100) * 0.8;
      const ahead = ship.length / 2 + a.rideFwd + noise1(a.seed + 7, wt * 0.3) * 1.2;
      const side = a.rideSide * (1 + ship.length * 0.04) + weave;
      const tx = ship.x + fx * ahead + rx * side, tz = ship.z + fz * ahead + rz * side;
      dx = fx * ship.speed + (tx - a.x) * 0.9; dz = fz * ship.speed + (tz - a.z) * 0.9;
      want = Math.min(18, Math.hypot(dx, dz));
      maxTurn = 2.6; accel = 6;
    } else if (g.mode === 'peel' && ship) {
      const h = ship.heading + g.peelSide * 0.9 * (a.idx % 2 ? 1 : 0.8);
      dx = Math.sin(h); dz = Math.cos(h);
      want = Math.max(g.leader.speed, a.speed - dt * 1.2);
      maxTurn = 0.9;
    } else {
      const f = this.tmp;
      this.flock(a, g, wt, SPECIES_CFG.dolphin.spread * (1 + 0.6 * Math.max(0, fbm(g.seed + 11, wt * 0.04))), 2.6, f);
      dx = f.x; dz = f.z;
      want = Math.min(9, g.leader.speed * (1 + 0.25 * noise1(a.seed + 5, wt * 0.15)) + Math.min(4, f.d * 0.3));
    }
    const o = { x: dx, z: dz };
    this.avoidIslands(a, env, o);
    this.steer(a, o.x, o.z, want, maxTurn, accel, dt);
    // Breathing: periodic shallow rolls with back and fin out; bow-riders stay shallow.
    const riding = g.mode === 'ride';
    const breathe = fbm(a.seed + 41, wt / 6) > (riding ? 0.0 : 0.25);
    this.dive(a, breathe ? -0.32 * a.scale : (riding ? -0.6 : -1.15) * a.scale, 1.6, dt);
    if (a.y + DOLPHIN_FIN_TIP * a.scale > 0.05) this.ripple(a, 'ripple', wt, riding ? 0.5 : 1.1, 0.5 * a.scale, 0.2);
    if (a.fade > 0.9 && a.y > -1.5 * a.scale && a.speed > 2.5 &&
        this.jumpDue(a, wt, 5, riding ? 0.5 : g.mode === 'peel' ? 0.3 : 0.22, 2.5)) {
      const r = u01(hashOf(a.seed, a.jumps, 0x2b));
      this.startJump(a, 5 + 2.6 * r, Math.max(a.speed, 4.5) + 0.5, wt, env);
    }
    this.animate(a, dt, 3 + 0.9 * a.speed, clamp((0.4 + 0.1 * a.speed) * (riding ? 0.6 : 1), 0.25, 1.1), 0.06);
  }
}

/** Height (m, relative to the water) and wave-follow factor the renderer should use for an animal this frame. */
export function renderDepth(a: Animal): { y: number; follow: number } {
  if (a.jump) return { y: a.jump.y, follow: 0 };
  return { y: a.y - (1 - a.fade) * 3.5, follow: 1 };
}
