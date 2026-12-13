/** Spec §1 (fight mechanics): a shark hunts players who stay overboard too long.
 * Pure and deterministic, shared by the server (authority: timing and bites) and the client (where the shark is drawn).
 * The shark never has a free position of its own: it is a function of the swimmer's overboard time and a per-swim seed,
 * placed relative to the swimmer, so every client draws it in the same place without extra network state.
 *
 * Timeline, counted in seconds spent swimming (paused while climbing a hull or standing on an enemy deck, reset only
 * once the swimmer is back aboard a friendly ship):
 *   0 .. warnSec          free swim (cold water still drains BOARDING.exposureDamagePerSec)
 *   warnSec .. attackSec  the shark comes in from far and deep, surfaces, circles unevenly while closing from
 *                         circleStartRadius to circleEndRadius, makes one close investigating pass and dives once
 *   attackSec ..          the shark charges (chargeSec), then bites every biteEverySec for biteDamage until the swimmer
 *                         is eaten or leaves the water. A kill uses the normal death path: dropped loot, then respawn
 *                         aboard the swimmer's own ship.
 * The drawn path is continuous through every stage and the heading is always the direction of travel (the body never
 * slides sideways); bites land when the snout, SHARK.snout of the body length ahead of the centre, reaches the swimmer. */
export const SHARK = {
  /** Seconds of swimming before a fin shows up. 40 s at 3 m/s is ~120 m: time to swim home, or to try a sabotage. */
  warnSec: 40,
  /** Seconds of swimming before it attacks. */
  attackSec: 55,
  /** Seconds the charge takes from the circling radius to the swimmer. */
  chargeSec: 2.2,
  /** Damage per bite (BOARDING.maxHp is 30), and the time between bites. */
  biteDamage: 15,
  biteEverySec: 1.5,
  /** Where the shark first appears (deep, far off), and the circle it tightens from / to (m). */
  approachRadius: 46,
  circleStartRadius: 20,
  circleEndRadius: 7,
  /** Seconds it takes to come in from approachRadius and rise to the surface. */
  approachSec: 7,
  /** Cruising speed while circling (m/s); each shark varies it a little. */
  cruiseSpeed: 4.2,
  /** Body length (m): a big great white. Drawn at this size; the bite reach follows from it. */
  length: 4.8,
  /** The snout is this fraction of the length ahead of the body centre (the contact point of a bite). */
  snout: 0.46,
} as const;

export type SharkStage = 'circling' | 'attack';

/** Public shark state attached to a swimmer: stage, seconds into that stage, and the per-swim seed (0..1). */
export interface SharkPublic { stage: SharkStage; sec: number; seed: number }

/** Shark state for a swimmer that has spent `overboardSec` seconds swimming, or null while the water is still safe. */
export function sharkFor(overboardSec: number, seed: number): SharkPublic | null {
  if (!(overboardSec >= SHARK.warnSec)) return null;
  if (overboardSec < SHARK.attackSec) return { stage: 'circling', sec: overboardSec - SHARK.warnSec, seed };
  return { stage: 'attack', sec: overboardSec - SHARK.attackSec, seed };
}

/** Number of bites the shark has landed `attackSec` seconds into its attack. */
export function sharkBitesBy(attackSec: number): number {
  if (attackSec < SHARK.chargeSec) return 0;
  return 1 + Math.floor((attackSec - SHARK.chargeSec) / SHARK.biteEverySec + 1e-9);
}

/** Seconds of swimming until the first bite lands (≤ 0 once it has). */
export function secondsToFirstBite(overboardSec: number): number {
  return SHARK.attackSec + SHARK.chargeSec - overboardSec;
}

export interface SharkPose {
  /** Offset of the body centre from the swimmer (world X/Z, metres). */
  dx: number; dz: number;
  /** Swim heading (rotation about Y, same convention as ships: 0 faces +Z) — always the direction of travel. */
  heading: number;
  /** Height of the body centre relative to the water surface (negative = under water; a fin just breaks the surface
   *  around -0.35). Lunges briefly lift the head out of the water at each bite. */
  y: number;
  /** 0..1 how open the jaws are. */
  jaw: number;
  /** Nose-up pitch (rad) from climbing / diving. */
  pitch: number;
  /** Speed through the water (m/s), for the tail beat. */
  speed: number;
}

const TAU = Math.PI * 2;
const clamp01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t);
const smooth = (t: number) => { const k = clamp01(t); return k * k * (3 - 2 * k); };
/** 0 outside [c - w, c + w], 1 at c, smooth in between. */
const bump = (t: number, c: number, w: number) => { const k = 1 - Math.abs(t - c) / w; return k <= 0 ? 0 : smooth(k); };

interface P3 { x: number; z: number; y: number; /** Explicit heading while thrashing (else: direction of travel). */ hd?: number }
type Traits = ReturnType<typeof traits>;

/** Per-shark variation from the seed: circling direction, pace, wobble phase and when it dips in / dives. */
function traits(seed: number) {
  const fr = (k: number) => { const v = Math.sin((seed + 0.123) * 7919.13 * k) * 43758.5453; return v - Math.floor(v); };
  return {
    a0: seed * TAU,
    dir: fr(1) < 0.5 ? 1 : -1,
    cruise: SHARK.cruiseSpeed * (0.85 + 0.3 * fr(2)),
    wob: fr(3) * TAU,
    dipAt: 8.6 + 1.6 * fr(4),
    diveAt: 11.2 + 1.2 * fr(5),
  };
}

const CIRCLE_SEC = SHARK.attackSec - SHARK.warnSec;

/** Distance from the swimmer during the circling stage (t = seconds since the fin appeared): in from far, then an
 *  uneven circle that tightens, with one close investigating pass. */
function radiusAt(t: number, tr: Traits): number {
  const xA = clamp01(t / SHARK.approachSec);
  const app = 1 - (1 - xA) * (1 - xA); // moving from the first moment, easing in
  const late = smooth((t - 6) / (CIRCLE_SEC - 6));
  let rc = SHARK.circleStartRadius + (SHARK.circleEndRadius - SHARK.circleStartRadius) * late;
  rc += 1.6 * Math.sin(1.25 * t + tr.wob) * (1 - late * 0.7); // never a perfect circle
  rc *= 1 - 0.6 * bump(t, tr.dipAt, 2.6);                     // one close pass to look the swimmer over
  rc = Math.max(3.5, rc);
  return rc + (SHARK.approachRadius - rc) * (1 - app);
}

/** Speed along the circle (m/s): slow while it is still coming in, a steady cruise once it circles. */
const cruise = (t: number, tr: Traits) => tr.cruise * (0.35 + 0.65 * smooth(t / SHARK.approachSec));

/** Body centre during the circling stage. The angle advances at cruise speed / radius (integrated with Simpson's rule
 *  on a fixed grid), so the shark swims at a believable pace whatever its distance, slowing in its tight turns. */
function circlingAt(t: number, tr: Traits): P3 {
  const n = 48, hStep = t / n;
  let acc = 0;
  for (let k = 0; k <= n; k++) {
    const tk = k * hStep, w = k === 0 || k === n ? 1 : k % 2 ? 4 : 2;
    acc += w * cruise(tk, tr) / radiusAt(tk, tr);
  }
  const theta = tr.a0 + tr.dir * (acc * hStep) / 3;
  const r = radiusAt(t, tr);
  const surfaced = smooth(t / (SHARK.approachSec - 1));
  const y = -3.2 + (3.2 - 0.35) * surfaced - 1.5 * bump(t, tr.diveAt, 1.2) - 0.25 * smooth((t - (CIRCLE_SEC - 1.2)) / 1.2);
  return { x: Math.sin(theta) * r, z: Math.cos(theta) * r, y };
}

/** Charge: a quadratic curve that leaves the circle along its own direction of travel and arrives with the snout on
 *  the swimmer. `f` is the arrival direction (unit), which the strafing passes then continue. */
function chargeCurve(tr: Traits) {
  const p0 = circlingAt(CIRCLE_SEC, tr), pb = circlingAt(CIRCLE_SEC - 0.05, tr);
  const tx = p0.x - pb.x, tz = p0.z - pb.z, tl = Math.hypot(tx, tz) || 1;
  const reach = Math.hypot(p0.x, p0.z) * 0.6;
  const c = { x: p0.x + (tx / tl) * reach, z: p0.z + (tz / tl) * reach };
  const cl = Math.hypot(c.x, c.z) || 1;
  const f = { x: -c.x / cl, z: -c.z / cl };
  const nose = SHARK.length * SHARK.snout;
  return { p0, c, p2: { x: -f.x * nose, z: -f.z * nose }, f };
}

/** After the charge the shark has hold: the snout stays on the swimmer while the body thrashes round it (yaw swings
 *  about the head, not a sideways slide), and every SHARK.biteEverySec it heaves its head up and bites again.
 *  Returns the body centre and heading. */
function thrashAt(t: number, f: { x: number; z: number }): { x: number; z: number; heading: number } {
  const swing = 0.32 * Math.sin(TAU * 1.4 * t) + 0.12 * Math.sin(TAU * 3.1 * t + 1);
  const heading = Math.atan2(f.x, f.z) + swing * smooth(t / 0.4);
  const nose = SHARK.length * SHARK.snout;
  return { x: -Math.sin(heading) * nose, z: -Math.cos(heading) * nose, heading };
}

function centreAt(stage: SharkStage, sec: number, tr: Traits): P3 {
  if (stage === 'circling') return circlingAt(Math.min(Math.max(0, sec), CIRCLE_SEC), tr);
  if (sec < 0) return circlingAt(CIRCLE_SEC + sec, tr);
  const cc = chargeCurve(tr);
  if (sec < SHARK.chargeSec) {
    const u = Math.pow(clamp01(sec / SHARK.chargeSec), 1.6); // accelerating rush
    const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
    // Rises from its cruising depth and heaves its head up into the first bite (continuous with the passes below).
    const y = cc.p0.y + (-0.65 - cc.p0.y) * u + 0.85 * bump(sec - SHARK.chargeSec, 0, 0.35);
    return { x: a * cc.p0.x + b * cc.c.x + c * cc.p2.x, z: a * cc.p0.z + b * cc.c.z + c * cc.p2.z, y };
  }
  const t = sec - SHARK.chargeSec;
  const p = thrashAt(t, cc.f);
  // Each bite heaves the head up out of the water; between bites it shakes and drags just under the surface.
  const toBite = ((t + SHARK.biteEverySec / 2) % SHARK.biteEverySec) - SHARK.biteEverySec / 2;
  return { x: p.x, z: p.z, y: -0.65 + 0.85 * bump(toBite, 0, 0.35), hd: p.heading };
}

/** Where the shark is relative to its swimmer. Deterministic in (stage, sec, seed). Heading, pitch and speed are taken
 *  from the path itself, so what every client draws swims forward with momentum and never slides. */
export function sharkPose(s: SharkPublic): SharkPose {
  const tr = traits(s.seed);
  const h = 0.04;
  const here = centreAt(s.stage, s.sec, tr);
  const a = centreAt(s.stage, s.sec - h, tr), b = centreAt(s.stage, s.sec + h, tr);
  const vx = (b.x - a.x) / (2 * h), vz = (b.z - a.z) / (2 * h), vy = (b.y - a.y) / (2 * h);
  const speed = Math.hypot(vx, vz);
  const heading = here.hd ?? (speed > 1e-4 ? Math.atan2(vx, vz) : tr.a0 + Math.PI);
  let jaw = 0;
  if (s.stage === 'attack') {
    const t = s.sec - SHARK.chargeSec;
    if (t < 0) jaw = smooth((s.sec - (SHARK.chargeSec - 0.8)) / 0.6); // opens on the final rush
    else {
      const since = t % SHARK.biteEverySec, until = SHARK.biteEverySec - since;
      // Snaps shut on the bite, holds half-closed while shaking, gapes again for the next one.
      jaw = Math.max(1 - 0.7 * smooth(since / 0.18), smooth((0.55 - until) / 0.4));
    }
  }
  return { dx: here.x, dz: here.z, heading, y: here.y, jaw, pitch: Math.atan2(vy, Math.max(speed, 0.5)) * 0.8, speed };
}

/** The snout (bite contact point) of a pose, as an offset from the swimmer. */
export function sharkSnout(p: Pick<SharkPose, 'dx' | 'dz' | 'heading'>): { x: number; z: number } {
  const n = SHARK.length * SHARK.snout;
  return { x: p.dx + Math.sin(p.heading) * n, z: p.dz + Math.cos(p.heading) * n };
}
