// Boarding-fight choreography for a perfect-centre SABOTAGE seize (rules/seize.ts). Pure and DOM/THREE-free: every
// client turns the same ShipPublic.seize (seconds, seed, party sizes, berth side) into the same actors, poses and
// positions, so all players watch the same fight without per-figure network traffic. world/seize-layer.ts draws it.
//
// Coordinates: deck-local metres of the TARGET ship (x = starboard, z = forward), yaw about +Y with 0 facing +Z.
// Leaps carry a figure between the boarder's own ship (berthed on `side`) and the target; the layer maps both ends to
// world space with each ship's live transform.
import { SEIZE, seizeTimeline, type SeizePublic } from '@ahoy/shared';
import type { Pose } from './characters';

export type ActorMode = 'home' | 'leap' | 'deck' | 'down' | 'gone';
export interface ActorState {
  id: string;
  team: 'att' | 'def';
  leader: boolean;
  mode: ActorMode;
  pose: Pose;
  /** Target-deck position (mode deck / down) or the deck-side end of a leap. */
  x: number; z: number;
  /** Facing (target-local yaw). */
  yaw: number;
  /** Leap progress 0..1 and direction ('in' = home → target, 'out' = back home). */
  leap?: { k: number; dir: 'in' | 'out'; homeX: number; homeZ: number };
  /** 0..1 how far a defeated defender has fallen flat. */
  fall: number;
  /** 0..1 visibility (fades on the home deck at the very start and after the return). */
  alpha: number;
  /** Duel partner (for facing and clash sparks), if fighting. */
  foe: string | null;
}

export interface DeckDims { length: number; halfBeam: number; homeLength: number; homeHalfBeam: number }

const LEAP_SEC = 0.85;
const LEAP_GAP = 0.25;
const MOVE_SEC = 0.7;
const HURT_SEC = 0.7;
const FALL_SEC = 0.45;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
/** Deterministic 0..1 from the seize seed and an index. */
function rnd(seed: number, i: number): number {
  const x = Math.sin((seed * 9301 + i * 49297 + 233.17) * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** When each defender falls (absolute sequence seconds), in falling order (index = defender number). */
export function fallTimes(s: Pick<SeizePublic, 'approachSec' | 'defenders' | 'seed'>): number[] {
  const t = seizeTimeline(s.approachSec);
  const n = Math.max(1, s.defenders);
  const first = t.boardEnd + 1.3, last = t.fightEnd - 0.7;
  const out: number[] = [];
  for (let j = 0; j < n; j++) {
    const base = n === 1 ? (first + last) / 2 : first + ((last - first) * j) / (n - 1);
    out.push(base + (j === 0 || j === n - 1 ? 0 : (rnd(s.seed, j) - 0.5) * 0.5));
  }
  return out;
}

function spread(i: number, n: number, span: number): number { return n <= 1 ? 0 : -span / 2 + (span * i) / (n - 1); }

/** Every actor of the sequence at `sec` seconds. */
export function seizeActors(s: Pick<SeizePublic, 'approachSec' | 'defenders' | 'allies' | 'seed' | 'side'>, sec: number, d: DeckDims): ActorState[] {
  const t = seizeTimeline(s.approachSec);
  const side = s.side;
  const nA = 1 + Math.max(0, Math.min(SEIZE.maxAllies, s.allies));
  const nD = Math.max(1, Math.min(SEIZE.maxDefenders, s.defenders));
  const span = d.length * 0.5;
  const falls = fallTimes(s);
  const lastFall = falls[falls.length - 1];
  const out: ActorState[] = [];

  // Defenders: posted across the far half of the deck, step forward when the alarm goes up.
  const defSpot = (j: number) => ({ x: -side * d.halfBeam * 0.3, z: spread(j, nD, span * 0.9) + (rnd(s.seed, 40 + j) - 0.5) * 0.6 });
  const defenders = Array.from({ length: nD }, (_, j) => ({ id: `d${j}`, spot: defSpot(j), fall: falls[j] }));

  // Attackers: landing spots on the near rail.
  const landing = (i: number) => ({ x: side * d.halfBeam * 0.45, z: spread(i, nA, span * 0.75) });
  const homeSpot = (i: number) => ({ x: -side * d.homeHalfBeam * 0.45, z: Math.max(-d.homeLength * 0.3, Math.min(d.homeLength * 0.3, landing(i).z)) });

  /** Living defender an attacker engages at time `at` (null when none are left). */
  const foeAt = (i: number, at: number) => {
    const alive = defenders.filter(df => df.fall > at);
    return alive.length ? alive[i % alive.length] : null;
  };
  /** Where attacker i stands to fight `df` (between the two, a blade's length from the defender). */
  const duelSpot = (i: number, df: { spot: { x: number; z: number } }) => {
    const k = (i % 2 === 0 ? 1 : -1) * (i >= 2 ? 0.8 : 0);
    return { x: df.spot.x + side * 1.25, z: df.spot.z + k };
  };
  /** Attacker i's deck position at time `at` (piecewise eased moves; segments change when a defender falls). */
  const attackerPos = (i: number, at: number) => {
    let pos = landing(i);
    const cuts = [t.boardEnd, ...falls.filter(f => f > t.boardEnd)];
    let moving = false;
    for (let c = 0; c < cuts.length; c++) {
      const start = cuts[c];
      if (at < start) break;
      const df = foeAt(i, start + 1e-6);
      const goal = df ? duelSpot(i, df) : { x: side * d.halfBeam * 0.15, z: landing(i).z * 0.6 };
      const end = c + 1 < cuts.length ? cuts[c + 1] : Infinity;
      const k = (Math.min(at, end) - start) / MOVE_SEC;
      moving = at < end && k < 1;
      pos = { x: pos.x + (goal.x - pos.x) * ease(k), z: pos.z + (goal.z - pos.z) * ease(k) };
    }
    return { ...pos, moving };
  };

  for (let i = 0; i < nA; i++) {
    const id = i === 0 ? 'lead' : `a${i}`;
    const inStart = t.approachEnd + 0.15 + i * LEAP_GAP, inEnd = inStart + LEAP_SEC;
    const outStart = t.victoryEnd + 0.1 + i * LEAP_GAP, outEnd = outStart + LEAP_SEC;
    const home = homeSpot(i), land = landing(i);
    const faceTarget = side > 0 ? -Math.PI / 2 : Math.PI / 2; // from the home ship toward the target: local -side·x
    const base = { id, team: 'att' as const, leader: i === 0, fall: 0, foe: null as string | null };
    if (sec < inStart) {
      // Gathering at the home ship's rail (fades in during the last part of the approach).
      out.push({ ...base, mode: 'home', pose: 'board', x: land.x, z: land.z, yaw: faceTarget, alpha: ease((sec - (t.approachEnd - 1.6)) / 0.5),
        leap: { k: 0, dir: 'in', homeX: home.x, homeZ: home.z } });
    } else if (sec < inEnd) {
      out.push({ ...base, mode: 'leap', pose: 'run', x: land.x, z: land.z, yaw: faceTarget, alpha: 1,
        leap: { k: (sec - inStart) / LEAP_SEC, dir: 'in', homeX: home.x, homeZ: home.z } });
    } else if (sec < outStart) {
      const p = attackerPos(i, sec);
      const df = sec >= t.boardEnd && sec < lastFall ? foeAt(i, sec) : null;
      let pose: Pose = 'board';
      if (sec >= lastFall) pose = sec < t.victoryEnd ? 'cheer' : 'board';
      else if (p.moving) pose = 'run';
      else if (df) pose = 'attack';
      const yaw = df ? Math.atan2(df.spot.x - p.x, df.spot.z - p.z) : faceTarget;
      out.push({ ...base, mode: 'deck', pose, x: p.x, z: p.z, yaw, alpha: 1, foe: df && !p.moving ? df.id : null });
    } else if (sec < outEnd) {
      const p = attackerPos(i, outStart);
      out.push({ ...base, mode: 'leap', pose: 'run', x: p.x, z: p.z, yaw: faceTarget + Math.PI, alpha: 1,
        leap: { k: (sec - outStart) / LEAP_SEC, dir: 'out', homeX: home.x, homeZ: home.z } });
    } else {
      const p = attackerPos(i, outStart);
      out.push({ ...base, mode: 'gone', pose: 'board', x: p.x, z: p.z, yaw: faceTarget + Math.PI, alpha: 1 - ease((sec - outEnd) / 0.4),
        leap: { k: 1, dir: 'out', homeX: home.x, homeZ: home.z } });
    }
  }

  const alarm = t.approachEnd - 1.0;
  for (const df of defenders) {
    const toward = Math.atan2(side, 0); // facing the berth side
    const base = { id: df.id, team: 'def' as const, leader: false, alpha: 1, x: df.spot.x, z: df.spot.z, foe: null as string | null };
    if (sec >= df.fall) {
      out.push({ ...base, mode: 'down', pose: 'defeated', yaw: toward, fall: ease((sec - df.fall) / FALL_SEC) });
      continue;
    }
    // Who is on me? Face them (the first attacker engaging this defender).
    let foe: ActorState | undefined;
    for (const a of out) if (a.team === 'att' && a.mode === 'deck' && a.foe === df.id) { foe = a; break; }
    const yaw = foe ? Math.atan2(foe.x - df.spot.x, foe.z - df.spot.z) : toward;
    let pose: Pose = sec < alarm ? 'idle' : 'board';
    if (sec >= df.fall - HURT_SEC && sec >= t.boardEnd) pose = 'hurt';
    else if (foe) pose = 'attack';
    out.push({ ...base, mode: 'deck', pose, yaw, fall: 0, foe: foe?.id ?? null });
  }
  return out;
}
