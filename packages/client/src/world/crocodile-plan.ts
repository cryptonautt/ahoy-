// The shore crocodile, the pure part (no three.js, no DOM): where a beach visit can happen, and the state machine of one visit.
// A purely VISUAL layer like the tigers, primates and wolves: nothing is sent to the server, counted as fauna or tied to a quest, and the
// crocodile NEVER attacks or hurts the player (there is no attack state: CROC_ATTACKS is false for now and nothing reads it). It comes
// out of the sea onto a beach once in a while, lies on the sand, now and then hisses or crawls a few metres, and when you come within
// 9 m (or you look at it within 14 m) it turns and runs back into the sea, sinks out of sight, and stays away for 60 to 180 s.
// One crocodile per island, only on an island with a usable beach, and never on Whisper Steps (the haunted island). Deterministic:
// seeded by the island id and the visit number (no Math.random).
import { HAUNTED_ISLAND, HUSHWATER_ID, groundY, shoreRadius, type IslandDef } from '@ahoy/shared';
import { blockedByStructure, rng, seedOf, type Point } from './tiger-plan';

export { LOAD_RANGE } from './tiger-plan';
/** Attacks exist in the preview only; the game's crocodile never bites (nothing in this file or the view can hurt the player). */
export const CROC_ATTACKS = false;
export const CROC_TUNING = {
  /** Flee when the player is this close (m), or looks at the crocodile from this close. */
  fleeRange: 9, watchRange: 14,
  /** Cone (rad, half angle) of the camera heading inside which the crocodile counts as looked at. */
  watchCone: 0.7,
  /** Seconds away from the island between visits, and before the first visit after the player arrives. */
  awaySeconds: [60, 180] as const, firstSeconds: [12, 40] as const,
  /** Seconds spent on the beach (rest, look, crawl) before it leaves by itself. */
  stayerSeconds: [45, 110] as const,
  /** Seconds of one rest, one hiss, one crawl. */
  restSeconds: [7, 18] as const, lookSeconds: 3.2, crawlSeconds: [2.5, 6] as const,
  /** Speeds (m/s): swimming ashore and strolling back, a crawl on the sand, the run to the sea. */
  walkSpeed: 0.8, crawlSpeed: 0.55, runSpeed: 3.2,
  /** Yaw rate (rad/s): calm and startled. */
  yawCalm: 1.2, yawFlee: 4.5,
  /** Depth of the water (m) at which it is fully under, and the dive: how far below the surface it sinks. */
  hideDepth: 1.1, sinkMetres: 0.9,
  /** Do not come ashore while the player is closer to the beach than this (m). */
  clearBeach: 22,
  /** Give up a flight after this long (s): it just sinks where it is. */
  maxFlee: 25,
  /** Footprint (m): the body circle, and a head and a tail circle at +/- `end` m along the body. */
  bodyRadius: 0.6, endRadius: 0.4, end: 1.35,
} as const;

/** Not Whisper Steps (haunted) and not Hushwater: its crocodiles are real enemies now (croc-figure.ts), so the decorative one would be a duplicate. */
export const isCrocIsland = (def: Pick<IslandDef, 'id'>): boolean => def.id !== HAUNTED_ISLAND && def.id !== HUSHWATER_ID;

// ───────── Beaches ─────────

/** One beach visit: the crocodile swims in along the line `sea` -> `shore` and hauls out on the sand at `rest`. */
export interface CrocSpot {
  /** Angle (rad) of the ray from the island centre. */
  angle: number;
  /** Where it submerges / appears: water deeper than CROC_TUNING.hideDepth, seaward of the beach. */
  sea: Point;
  /** The waterline (ground y = 0) on that ray. */
  shore: Point;
  /** Where it lies on the sand, 6 to 9 m inland of the waterline. */
  rest: Point;
  /** Heading (yaw, rad: forward = (sin, cos)) from the sea to the rest spot. */
  yaw: number;
}

const BAND = 2.6;          // half width (m) of the strip it may crawl in
const SAMPLE = 1;          // m
const spotCache = new Map<string, readonly CrocSpot[]>();
/** Forget the cached beaches (tests). */
export function resetCrocSpots(): void { spotCache.clear(); }

/** True when a point of a lane is fine to be on: not in a keep-out (village, pier, trees, rocks), and not a cliff or a deep hole. */
function laneOk(def: IslandDef, x: number, z: number, inland: boolean): boolean {
  if (blockedByStructure(def, x, z, inland ? 3 : 0.5)) return false;
  return groundY(x, z) > -4;
}

/** The beach candidates of an island, up to `max`, at least `minGap` rad apart, in a seeded order (best first is not implied). Empty for the haunted island. */
export function crocSpots(def: IslandDef, max = 8): readonly CrocSpot[] {
  if (!isCrocIsland(def)) return [];
  const cached = spotCache.get(def.id);
  if (cached) return cached;
  const r = rng(seedOf(`${def.id}:croc-beach`)), start = r() * Math.PI * 2, N = 120, found: CrocSpot[] = [];
  for (let i = 0; i < N; i++) {
    const a = start + (i / N) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
    const R = shoreRadius(def, a), at = (t: number): Point => ({ x: def.x + dx * (R + t), z: def.z + dz * (R + t) });
    // walk the ray from 20 m inland to 40 m out: the waterline is where the ground first drops below 0, the sea where the water is deep enough to hide in
    let tw: number | null = null, ts: number | null = null;
    for (let t = -20; t <= 44 && ts === null; t += SAMPLE) {
      const p = at(t), g = groundY(p.x, p.z);
      if (tw === null && g < 0) tw = t;
      if (tw !== null && g <= -CROC_TUNING.hideDepth - 0.1) ts = t;
    }
    if (tw === null || ts === null || ts - tw > 36 || ts - tw < 4) continue;
    // the sand: dry (0.35 to 1.6 m up), gentle, with room for 3.5 m of body
    const rt = tw - 7.5, rest = at(rt);
    const gr = groundY(rest.x, rest.z);
    if (gr < 0.35 || gr > 1.8) continue;
    let ok = true;
    for (let k = 0; k < 6 && ok; k++) {
      for (const lat of [0, BAND, -BAND]) {
        // the strip from the rest spot (and a few metres inland of it) out to the sea
        const t = rt - 3 + (ts - rt + 3) * k / 5, px = def.x + dx * (R + t) - dz * lat, pz = def.z + dz * (R + t) + dx * lat;
        if (!laneOk(def, px, pz, t < tw)) ok = false;
      }
    }
    if (!ok) continue;
    let py = groundY(at(rt - 3).x, at(rt - 3).z);
    for (let t = rt - 3 + 1; t <= ts && ok; t += SAMPLE) { const p = at(t), y = groundY(p.x, p.z); if (Math.abs(y - py) / SAMPLE > 0.32) ok = false; py = y; }
    if (!ok) continue;
    // a room for the body round the rest spot (sand all round, no keep-out)
    for (const [ox, oz] of [[1.8, 0], [-1.8, 0], [0, 1.2], [0, -1.2]] as const) {
      const px = rest.x + dx * ox - dz * oz, pz = rest.z + dz * ox + dx * oz;
      if (groundY(px, pz) < 0.2 || blockedByStructure(def, px, pz, 2)) ok = false;
    }
    if (!ok || blockedByStructure(def, rest.x, rest.z, 8)) continue;
    // keep the candidates apart
    if (found.some(f => Math.abs(Math.atan2(Math.sin(f.angle - a), Math.cos(f.angle - a))) < 0.22)) continue;
    found.push({ angle: a, sea: at(ts), shore: at(tw), rest, yaw: Math.atan2(-dx, -dz) });
    if (found.length >= max) break;
  }
  spotCache.set(def.id, found);
  return found;
}
export const hasCrocBeach = (def: IslandDef): boolean => crocSpots(def).length > 0;
/** The islands a crocodile visits: every island with a usable beach but the haunted one. */
export const crocIslands = (defs: readonly IslandDef[]): IslandDef[] => defs.filter(d => isCrocIsland(d) && hasCrocBeach(d));

/** The spot for the next visit: a random one 25 to 170 m from the player if there is one (so it can be seen), else the nearest to the player. */
export function chooseSpot(spots: readonly CrocSpot[], player: Point | null, r: () => number): CrocSpot | null {
  if (!spots.length) return null;
  if (!player) return spots[Math.floor(r() * spots.length)]!;
  const d = (s: CrocSpot): number => Math.hypot(s.rest.x - player.x, s.rest.z - player.z);
  const seen = spots.filter(s => d(s) >= 25 && d(s) <= 170);
  if (seen.length) return seen[Math.floor(r() * seen.length)]!;
  return [...spots].sort((a, b) => d(b) - d(a)).find(s => d(s) >= 25) ?? [...spots].sort((a, b) => d(a) - d(b))[0]!;
}

/** True when the player, looking along the camera, has the crocodile in view within the watch range (horizontal cone). */
export function isWatched(cam: Point, focus: Point, croc: Point): boolean {
  const hx = focus.x - cam.x, hz = focus.z - cam.z, hl = Math.hypot(hx, hz);
  const cx = croc.x - cam.x, cz = croc.z - cam.z, cl = Math.hypot(cx, cz);
  if (Math.hypot(croc.x - focus.x, croc.z - focus.z) > CROC_TUNING.watchRange) return false;
  if (hl < 1e-3 || cl < 1e-3) return false;
  return (hx * cx + hz * cz) / (hl * cl) >= Math.cos(CROC_TUNING.watchCone);
}

// ───────── The machine ─────────

/**
 * away    not here (hidden), counting down to the next visit.   emerge  swimming and wading ashore, then walking up the sand.
 * rest    lying still.   look  head up, mouth open (hiss).   crawl  a few slow steps along the beach.
 * leave   walking calmly back to the sea (its time is up).   flee  startled: turns and runs into the sea.   sink  under the surface, gone.
 */
export type CrocState = 'away' | 'emerge' | 'rest' | 'look' | 'crawl' | 'leave' | 'flee' | 'sink';
export const CROC_STATES: readonly CrocState[] = ['away', 'emerge', 'rest', 'look', 'crawl', 'leave', 'flee', 'sink'];

const wrap = (a: number): number => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const smooth01 = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const between = (r: () => number, [a, b]: readonly [number, number]): number => a + (b - a) * r();

export class CrocBrain {
  x = 0; z = 0; yaw = 0; speed = 0; state: CrocState = 'away';
  /** The beach of the current visit (null while away). */
  spot: CrocSpot | null = null;
  /** Seconds left in the current state (away: until the next visit). */
  timer: number;
  /** Seconds since the crocodile came ashore this visit; and seconds the flight has lasted. */
  stay = 0; fleeing = 0;
  /** Visit counter (seeds each visit). */
  visits = 0;
  /** Seconds the crocodile has existed on screen this visit. */
  private r: () => number;
  private target: Point | null = null;
  /** Under-water factor 0..1 (1 = fully under), eased by depth. */
  sink = 0;
  constructor(readonly def: IslandDef, readonly spots: readonly CrocSpot[], seed: number = seedOf(`${def.id}:croc`)) {
    this.r = rng(seed);
    this.timer = between(this.r, CROC_TUNING.firstSeconds);
  }
  get visible(): boolean { return this.state !== 'away'; }
  /** True while the mouth should be open. */
  get gaping(): boolean { return this.state === 'look'; }
  /** Depth of water (m) under the body. */
  get depth(): number { return Math.max(0, -groundY(this.x, this.z)); }
  /** Body y (m, sea surface = 0): on the ground, floating in water deeper than 0.1 m, and sunk by the dive. */
  bodyY(): number { return Math.max(groundY(this.x, this.z), -0.1) - this.sink * CROC_TUNING.sinkMetres; }

  private turnTo(tx: number, tz: number, rate: number, dt: number): number {
    const want = Math.atan2(tx - this.x, tz - this.z), err = wrap(want - this.yaw);
    this.yaw = wrap(this.yaw + Math.max(-rate * dt, Math.min(rate * dt, err)));
    return Math.abs(err);
  }
  private goTo(tx: number, tz: number, speed: number, rate: number, dt: number): number {
    const err = this.turnTo(tx, tz, rate, dt);
    const want = err < 0.9 ? speed * (1 - 0.6 * Math.min(1, err / 0.9)) : 0;
    this.speed += Math.max(-8 * dt, Math.min(4 * dt, want - this.speed));
    this.x += Math.sin(this.yaw) * this.speed * dt; this.z += Math.cos(this.yaw) * this.speed * dt;
    return Math.hypot(tx - this.x, tz - this.z);
  }
  private halt(dt: number): void { this.speed = Math.max(0, this.speed - 4 * dt); if (this.speed > 0) { this.x += Math.sin(this.yaw) * this.speed * dt; this.z += Math.cos(this.yaw) * this.speed * dt; } }

  private begin(player: Point | null): void {
    this.visits++;
    const spot = chooseSpot(this.spots, player, this.r);
    if (!spot) { this.timer = between(this.r, CROC_TUNING.awaySeconds); return; }
    this.spot = spot; this.x = spot.sea.x; this.z = spot.sea.z; this.yaw = spot.yaw; this.speed = 0; this.sink = 1;
    this.stay = 0; this.fleeing = 0; this.state = 'emerge'; this.target = spot.rest;
  }
  private startFlee(): void { this.state = 'flee'; this.fleeing = 0; this.target = this.spot ? this.spot.sea : null; }
  private rest(): void { this.state = 'rest'; this.target = null; this.timer = between(this.r, CROC_TUNING.restSeconds); }

  /** One step. `player`: where the player is, or null when the player is not on this island (the crocodile is then never out). `watched`: the player looks at it. */
  step(dt: number, player: Point | null, watched = false): void {
    const T = CROC_TUNING;
    if (this.state === 'away') {
      this.speed = 0;
      if (!player || !this.spots.length) return;
      this.timer -= dt;
      if (this.timer > 0) return;
      // never pop up in the player's face: wait until they are away from every beach it could use
      const near = this.spots.some(s => Math.hypot(s.rest.x - player.x, s.rest.z - player.z) < T.clearBeach);
      if (near) { this.timer = 4; return; }
      this.begin(player);
      return;
    }
    const d = player ? Math.hypot(this.x - player.x, this.z - player.z) : Infinity;
    const spooked = !!player && (d < T.fleeRange || (watched && d < T.watchRange));
    // the visible depth effect: under the water at depth, up on the sand
    const dep = this.depth;
    if (this.state !== 'sink') this.sink += (smooth01(0.35, T.hideDepth, dep) - this.sink) * Math.min(1, dt * 3);
    const sea = this.spot!.sea;

    switch (this.state) {
      case 'emerge': {
        // a startle in the water is a retreat: a crocodile that has only just arrived leaves at once if you are close
        if (spooked) { this.startFlee(); break; }
        const left = this.goTo(this.target!.x, this.target!.z, T.walkSpeed, T.yawCalm, dt);
        if (left < 0.5) { this.stay = 0; this.rest(); }
        break;
      }
      case 'rest': case 'look': case 'crawl': {
        this.stay += dt;
        if (spooked) { this.startFlee(); break; }
        if (!player || this.stay > this.stayLimit()) { this.state = 'leave'; this.target = sea; break; }
        this.timer -= dt;
        if (this.state === 'crawl') {
          const left = this.target ? this.goTo(this.target.x, this.target.z, T.crawlSpeed, T.yawCalm, dt) : 0;
          if (left < 0.35 || this.timer <= 0) { this.target = null; this.rest(); }
        } else {
          this.halt(dt);
          if (this.timer <= 0) this.afterRest();
        }
        break;
      }
      case 'leave': {
        if (spooked) { this.startFlee(); break; }
        if (this.goTo(sea.x, sea.z, T.walkSpeed, T.yawCalm, dt) < 1.2 || this.depth >= T.hideDepth) this.state = 'sink';
        break;
      }
      case 'flee': {
        this.fleeing += dt;
        // straight for the sea, but round the player if they stand in the way (never through them)
        let tx = sea.x, tz = sea.z;
        if (player && d < 7) {
          const vx = sea.x - this.x, vz = sea.z - this.z, vl = Math.hypot(vx, vz) || 1, away = Math.max(d, 0.1), k = 1.8 * (1 - d / 7);
          tx = this.x + (vx / vl + ((this.x - player.x) / away) * k) * 6; tz = this.z + (vz / vl + ((this.z - player.z) / away) * k) * 6;
        }
        this.goTo(tx, tz, T.runSpeed, T.yawFlee, dt);
        const left = Math.hypot(sea.x - this.x, sea.z - this.z);
        if (left < 1.2 || this.depth >= T.hideDepth || this.fleeing > T.maxFlee) this.state = 'sink';
        break;
      }
      case 'sink': {
        // carry on gliding forward while sinking, then it is gone
        this.speed = Math.max(0, this.speed - 1.5 * dt);
        this.x += Math.sin(this.yaw) * this.speed * dt; this.z += Math.cos(this.yaw) * this.speed * dt;
        this.sink = Math.min(1, this.sink + dt * 1.2);
        if (this.sink >= 0.97) this.vanish();
        break;
      }
    }
  }
  private stayLimit(): number { return this.stayTotal ||= between(this.r, CROC_TUNING.stayerSeconds); }
  private stayTotal = 0;
  private vanish(): void {
    this.state = 'away'; this.spot = null; this.speed = 0; this.sink = 0; this.target = null; this.stayTotal = 0;
    this.timer = between(this.r, CROC_TUNING.awaySeconds);
  }
  /** After a rest: mostly rest again, sometimes a hiss, sometimes a few slow steps along the beach (inside the lane the beach was checked for). */
  private afterRest(): void {
    const roll = this.r(), s = this.spot!;
    if (roll < 0.3) { this.state = 'look'; this.timer = CROC_TUNING.lookSeconds; return; }
    if (roll < 0.62) {
      // a short crawl to a point of the lane: along it, a little inland or seaward of the rest spot, and across by up to the band
      const dx = Math.cos(s.angle), dz = Math.sin(s.angle), along = (this.r() - 0.5) * 3.2, lat = (this.r() - 0.5) * 2 * 1.8;
      const px = s.rest.x + dx * along - dz * lat, pz = s.rest.z + dz * along + dx * lat;
      if (Math.hypot(px - this.x, pz - this.z) > 1.2) { this.state = 'crawl'; this.target = { x: px, z: pz }; this.timer = between(this.r, CROC_TUNING.crawlSeconds); return; }
    }
    this.rest();
  }
  /** Debug / tests: end the wait and come ashore at once (needs the player's position to choose the beach). */
  summon(player: Point | null): void { if (this.state === 'away') this.begin(player); }
}
