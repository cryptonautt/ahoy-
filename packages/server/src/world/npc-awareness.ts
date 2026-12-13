// NPC behaviour — pure decision logic (no World access): temperaments, stop timing, awareness / detection of ships and
// swimmers, fight-or-flee, flee steering, class-scaled spawn weights and the public alert state. Every tunable lives in
// balance.ts NPC_AI; every random choice takes the world rng so a seeded world replays exactly.
import {
  BOARDING, FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, NPC_AI, SERVER_TUNING, SHIP_CLASSES, WORLD_SIZE, wrapAngle,
  type ShipClassId,
} from '@ahoy/shared';
import { clamp, len2, rand, type Rng } from '../util.js';

export type TemperamentKind = keyof typeof NPC_AI.temperaments;

/** Rolled once per NPC at spawn (plain JSON). */
export interface NpcTemperament {
  kind: TemperamentKind;
  /** Largest threat/self strength ratio it still fights. */
  courage: number;
  /** Below this hull fraction it always runs. */
  fleeHullFrac: number;
  /** Multiplies every awareness gain. */
  vigilance: number;
  /** Whether this ship ever stops, its mean gap between stops (s) and its base stop length (s). */
  pauses: boolean;
  pauseGapSec: number;
  pauseSec: number;
}

/** What one NPC knows about one threat (a ship id, or `sw:<playerId>` for a swimmer). */
export interface ThreatMemory {
  kind: 'ship' | 'swimmer';
  /** 0..1 awareness. */
  level: number;
  detected: boolean;
  /** Ships: the fight-or-flee verdict once detected. */
  stance?: 'fight' | 'flee';
  /** Swimmers: seconds on this NPC's deck this visit, and the countdown until the crew repels them (null = idle). */
  deckSec?: number;
  repelIn?: number | null;
}

export type NpcMode = 'wander' | 'pause' | 'attack' | 'flee' | 'evade';

export const swimmerKey = (playerId: string) => `sw:${playerId}`;

// ───────── Temperament & stops ─────────

export function rollTemperament(rng: Rng): NpcTemperament {
  const kinds = Object.keys(NPC_AI.temperaments) as TemperamentKind[];
  const total = kinds.reduce((a, k) => a + NPC_AI.temperaments[k].weight, 0);
  let r = rng() * total, kind = kinds[kinds.length - 1];
  for (const k of kinds) { if (r < NPC_AI.temperaments[k].weight) { kind = k; break; } r -= NPC_AI.temperaments[k].weight; }
  const t = NPC_AI.temperaments[kind], j = NPC_AI.temperamentJitter, P = NPC_AI.pause;
  return {
    kind,
    courage: t.courage * rand(rng, 1 - j, 1 + j),
    fleeHullFrac: t.fleeHullFrac,
    vigilance: t.vigilance * rand(rng, 1 - j, 1 + j),
    pauses: rng() >= P.neverChance,
    pauseGapSec: rand(rng, P.gapSec[0], P.gapSec[1]) * t.pauseMult,
    pauseSec: rand(rng, P.durationSec[0], P.durationSec[1]),
  };
}

/** Seconds until the next stop (Infinity for ships that never stop). */
export function nextPauseGap(t: NpcTemperament, rng: Rng): number {
  if (!t.pauses) return Infinity;
  const j = NPC_AI.pause.gapJitter;
  return t.pauseGapSec * rand(rng, 1 - j, 1 + j);
}

/** Length of one stop (s). */
export function pauseLength(t: NpcTemperament, rng: Rng): number {
  const j = NPC_AI.pause.durationJitter;
  return t.pauseSec * rand(rng, 1 - j, 1 + j);
}

// ───────── Awareness ─────────

/** Lookout factor for a point seen from a hull: `ahead` dead ahead, `astern` dead astern, cosine blend between. */
export function lookoutArc(heading: number, fromX: number, fromZ: number, toX: number, toZ: number, ahead: number, astern: number): number {
  const rel = wrapAngle(Math.atan2(toX - fromX, toZ - fromZ) - heading);
  return astern + (ahead - astern) * (1 + Math.cos(rel)) / 2;
}

/** Awareness gained per second of a hostile ship (Infinity = detected at once). */
export function shipNoticeRate(o: { dist: number; speed: number; length: number; arc: number; vigilance: number; paused: boolean }): number {
  const S = NPC_AI.ship;
  if (o.dist <= S.instantRange) return Infinity;
  if (o.dist > S.detectRange) return 0;
  const c = clamp((S.detectRange - o.dist) / (S.detectRange - S.instantRange), 0, 1);
  const prox = S.proxFloor + (S.proxMax - S.proxFloor) * c * c;
  const speed = S.speedMin + (S.speedMax - S.speedMin) * clamp(Math.abs(o.speed) / S.fastSpeed, 0, 1);
  const size = Math.pow(o.length / S.sizeRefLength, S.sizeExp);
  return (prox * speed * size * o.arc * o.vigilance * (o.paused ? NPC_AI.pause.vigilanceMult : 1)) / S.noticeSec;
}

/** How loud a swimmer is: treading water / a slow (half-stick) swim is quiet, full speed is normal, climbing a hull is
 *  loud. The automatic chase burst near enemy hulls (GAMEPLAY.swimmerChaseMult) is an assist, not the player's choice,
 *  so it adds no noise: speed is capped at BOARDING.swimSpeed — swimming slowly stays the way to sneak up. */
export function swimmerNoise(phase: 'swimming' | 'climbing' | 'boarding', speed: number): number {
  const W = NPC_AI.swimmer;
  if (phase === 'climbing') return W.climbNoise;
  const v = Math.min(1, Math.max(0, speed) / BOARDING.swimSpeed);
  return W.noiseStill + (1 - W.noiseStill) * v * v;
}

/** Net awareness change per second for a swimmer in the water (gain − decay; may be negative). */
export function swimmerAwarenessRate(o: { dist: number; noise: number; arc: number; vigilance: number; paused: boolean }): number {
  const W = NPC_AI.swimmer;
  const prox = clamp(1 - o.dist / W.detectRange, 0, 1);
  const gain = W.gainPerSec * prox * prox * o.noise * o.arc * o.vigilance * (o.paused ? NPC_AI.pause.vigilanceMult : 1);
  return gain - W.decayPerSec;
}

/** Net awareness change per second for a boarder on this NPC's deck (nothing during the grace period). */
export function deckAwarenessRate(deckSec: number, acting: boolean, vigilance: number): number {
  const W = NPC_AI.swimmer;
  if (deckSec < W.deckGraceSec) return 0;
  return W.deckGainPerSec * (acting ? W.deckActionMult : 1) * vigilance;
}

/** Chance a swimmer at awareness `level` is spotted during `dt` seconds (certain at level 1). */
export function swimmerSpotChance(level: number, dt: number): number {
  if (level >= 1) return 1;
  if (level <= 0) return 0;
  return 1 - Math.exp(-NPC_AI.swimmer.hazardPerSec * level * level * dt);
}

// ───────── Fight or flee ─────────

/** Rough fighting strength of a hull: hull points × guns per volley cycle, scaled by remaining hull. */
export function combatPower(shipClass: ShipClassId, hullFrac: number): number {
  const c = SHIP_CLASSES[shipClass];
  return c.maxHull * clamp(hullFrac, 0.05, 1) * (2 * c.gunsPerSide + c.bowGuns);
}

/** √(threat power / own power): 1 = evenly matched, 2 = the threat is about twice as dangerous. */
export function strengthRatio(selfClass: ShipClassId, selfHullFrac: number, threatClass: ShipClassId, threatHullFrac: number): number {
  return Math.sqrt(combatPower(threatClass, threatHullFrac) / combatPower(selfClass, selfHullFrac));
}

export interface StanceInput {
  selfClass: ShipClassId; selfHullFrac: number; selfAmmo: number;
  threatClass: ShipClassId; threatHullFrac: number;
  /** Distance to the threat (m). */
  dist: number;
  temperament: Pick<NpcTemperament, 'courage' | 'fleeHullFrac'>;
  /** Already fighting this threat (hysteresis: harder to change its mind). */
  fighting?: boolean;
}

/** Fight or flee a detected hostile ship. Out of ammo or badly damaged → flee. Otherwise flee when the threat is
 *  stronger than this NPC's courage allows — except when cornered (the threat is too close to run from). */
export function decideStance(i: StanceInput): 'fight' | 'flee' {
  if (i.selfAmmo <= 0) return 'flee';
  if (i.selfHullFrac < i.temperament.fleeHullFrac) return 'flee';
  const S = NPC_AI.stance;
  let threshold = i.temperament.courage;
  if (i.dist < S.cornerRange) threshold *= S.cornerMult;
  if (i.fighting) threshold *= S.fightHysteresis;
  return strengthRatio(i.selfClass, i.selfHullFrac, i.threatClass, i.threatHullFrac) > threshold ? 'flee' : 'fight';
}

const FLEE_CANDIDATES = 24;
const FLEE_LOOKAHEAD = [80, 160] as const;

/** Heading that runs away from a threat while steering clear of harbors, the world edge and the threat itself: scores
 *  24 candidate headings (straight away scores best in open water) by where they lead 80 m and 160 m ahead. */
export function fleeHeading(x: number, z: number, threatX: number, threatZ: number): number {
  const S = NPC_AI.stance;
  const away = len2(x - threatX, z - threatZ) > 1e-6 ? Math.atan2(x - threatX, z - threatZ) : Math.atan2(-x, -z);
  const harborR = HARBOR_RADIUS + SERVER_TUNING.npcHarborAvoid + S.harborMargin;
  const inner = WORLD_SIZE / 2 - S.edgeMargin;
  const threatR = S.cornerRange * 2;
  let best = away, bestScore = -Infinity;
  for (let i = 0; i < FLEE_CANDIDATES; i++) {
    const h = away + (i / FLEE_CANDIDATES) * Math.PI * 2;
    let score = Math.cos(h - away);
    for (const look of FLEE_LOOKAHEAD) {
      const px = x + Math.sin(h) * look, pz = z + Math.cos(h) * look;
      for (const f of FACTION_IDS) {
        const hp = HARBOR_POSITIONS[f];
        const d = len2(px - hp.x, pz - hp.z);
        if (d < harborR) score -= 2 * (harborR - d) / harborR;
      }
      const over = Math.max(0, Math.abs(px) - inner) + Math.max(0, Math.abs(pz) - inner);
      score -= 2 * over / S.edgeMargin;
      const dt = len2(px - threatX, pz - threatZ);
      if (dt < threatR) score -= 1.5 * (threatR - dt) / threatR;
    }
    if (score > bestScore + 1e-9) { bestScore = score; best = h; }
  }
  return wrapAngle(best);
}

// ───────── Class scaling ─────────

const CLASS_IDS = Object.keys(SHIP_CLASSES) as ShipClassId[];

/** Spawn weights for the next NPC: the mean of the weight rows for the player classes it is spawned for (or the old
 *  mix with nobody at sea), with every "large" class zeroed once the large share of the NPC fleet is used up. */
export function npcClassWeights(playerClasses: readonly ShipClassId[], liveNpcClasses: readonly ShipClassId[], fleetSize: number): Record<ShipClassId, number> {
  const w = {} as Record<ShipClassId, number>;
  for (const c of CLASS_IDS) {
    w[c] = playerClasses.length === 0
      ? NPC_AI.spawnWeightsEmpty[c]
      : playerClasses.reduce((a, p) => a + NPC_AI.spawnWeights[p][c], 0) / playerClasses.length;
  }
  const isLarge = (c: ShipClassId) => NPC_AI.classes[c].tier >= NPC_AI.largeTier;
  const large = liveNpcClasses.filter(isLarge).length;
  if (large + 1 > Math.floor(NPC_AI.maxLargeFrac * fleetSize)) for (const c of CLASS_IDS) if (isLarge(c)) w[c] = 0;
  if (CLASS_IDS.every(c => !(w[c] > 0))) w.light_skiff = 1;
  return w;
}

/** Weighted pick (one rng draw). */
export function pickWeighted<K extends string>(rng: Rng, weights: Record<K, number>): K {
  const keys = Object.keys(weights) as K[];
  const total = keys.reduce((a, k) => a + Math.max(0, weights[k]), 0);
  let r = rng() * total;
  let last = keys[0];
  for (const k of keys) {
    const w = Math.max(0, weights[k]);
    if (w <= 0) continue;
    last = k;
    if (r < w) return k;
    r -= w;
  }
  return last;
}

// ───────── Public state ─────────

/** The minimal public signal for clients (ShipPublic.alert). */
export function alertState(brain: { mode?: NpcMode; fleeFromId?: string | null; targetId: string | null; alarmLeft?: number; evadeLeft?: number; threats?: Record<string, ThreatMemory> }): 'calm' | 'alert' | 'fleeing' {
  if (brain.mode === 'flee' && brain.fleeFromId) return 'fleeing';
  if (brain.targetId || (brain.alarmLeft ?? 0) > 0 || (brain.evadeLeft ?? 0) > 0) return 'alert';
  for (const id in brain.threats ?? {}) {
    const m = brain.threats![id];
    if (m.detected || m.level >= NPC_AI.pause.maxThreatLevel) return 'alert';
  }
  return 'calm';
}
