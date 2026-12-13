// NPC smuggler AI (GDD §13.3): wander between waypoints (stopping now and then), build awareness of nearby threats
// instead of seeing everything at once, then fight (close in and present a broadside) or flee depending on relative
// strength and temperament; spot swimmers / boarders by chance, raise the alarm, sail away and repel boarders.
// Pure decision maths lives in npc-awareness.ts; tunables in balance.ts NPC_AI.
import {
  CANNON, FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, MERCHANT, NPC_AI, NPC_SHIPS, SHIP_CLASSES, WORLD_SIZE, factionMods,
  wrapAngle, type FireSide, type GameEvent,
} from '@ahoy/shared';
import { SERVER } from '../config.js';
import { clamp, len2, minDistToHarbor, rand, randomOpenWater, type Rng } from '../util.js';
import type { NpcBrain, ServerShip } from './ship.js';
import {
  decideStance, deckAwarenessRate, fleeHeading, lookoutArc, nextPauseGap, pauseLength, rollTemperament, shipNoticeRate,
  swimmerAwarenessRate, swimmerKey, swimmerNoise, swimmerSpotChance, type ThreatMemory,
} from './npc-awareness.js';

export function newWaypoint(rng: Rng): { x: number; z: number } {
  return randomOpenWater(rng, MERCHANT.minDistFromHarbor, 150);
}

/** A fresh brain for a newly spawned NPC: waypoint, temperament and a staggered first stop (all from the world rng). */
export function newNpcBrain(rng: Rng): NpcBrain {
  const brain: NpcBrain = { waypoint: newWaypoint(rng), targetId: null, retargetTimer: 0, escaping: false };
  return ensureBrain(brain, rng);
}

type FullBrain = Required<NpcBrain>;

/** Fill behaviour fields missing from a brain (built by hand in a test or a script). Returns the same object. */
export function ensureBrain(brain: NpcBrain, rng: Rng): FullBrain {
  if (!brain.temperament) brain.temperament = rollTemperament(rng);
  if (brain.pauseIn === undefined) {
    // First stop somewhere inside the first gap, so ships spawned together never stop together.
    const gap = nextPauseGap(brain.temperament, rng);
    brain.pauseIn = Number.isFinite(gap) ? gap * rand(rng, 0.2, 1) : Infinity;
  }
  brain.mode ??= 'wander';
  brain.pauseLeft ??= 0;
  brain.threats ??= {};
  brain.fleeFromId ??= null;
  brain.evadeFromId ??= null;
  brain.evadeLeft ??= 0;
  brain.alarmLeft ??= 0;
  return brain as FullBrain;
}

/** What an NPC can sense of a player overboard (built once per tick by the World). */
export interface NpcSwimmerView {
  playerId: string;
  x: number; z: number;
  phase: 'swimming' | 'climbing' | 'boarding';
  /** Current swim speed (m/s; 0 when climbing / aboard). */
  speed: number;
  targetShipId: string | null;
  /** Working a boarding action right now. */
  acting: boolean;
}

/** World services an NPC needs beyond the ship list. Optional: without it NPCs ignore swimmers. */
export interface NpcContext {
  swimmers: readonly NpcSwimmerView[];
  emit(e: GameEvent): void;
  /** Knock a detected climber / boarder off this ship. */
  repel(playerId: string, ship: ServerShip): void;
}

/** A point well outside the nearest harbor, along harbor -> ship, clamped inside the world. */
function escapeWaypoint(ship: ServerShip): { x: number; z: number } {
  let h = HARBOR_POSITIONS[FACTION_IDS[0]], best = Infinity;
  for (const f of FACTION_IDS) {
    const p = HARBOR_POSITIONS[f];
    const d = (p.x - ship.x) ** 2 + (p.z - ship.z) ** 2;
    if (d < best) { best = d; h = p; }
  }
  let ux = ship.x - h.x, uz = ship.z - h.z;
  const len = len2(ux, uz);
  if (len < 1e-3) { ux = -h.x; uz = -h.z; } // dead center: head toward the world center
  const l2 = len2(ux, uz) || 1;
  const r = HARBOR_RADIUS + SERVER.npcHarborAvoid + 200;
  const half = WORLD_SIZE / 2 - 60;
  return { x: clamp(h.x + (ux / l2) * r, -half, half), z: clamp(h.z + (uz / l2) * r, -half, half) };
}

function steerToward(ship: ServerShip, desired: number): number {
  const e = wrapAngle(desired - ship.heading);
  // steer +1 = heading decreases, so a positive heading error needs negative steer.
  return clamp(-e * 2, -1, 1);
}

// ───────── Awareness ─────────

/** Instantly detect a hostile ship (it fired nearby, or hit us). */
export function npcNoticeShip(ship: ServerShip, threatId: string): void {
  if (!ship.npc || ship.sinking || threatId === ship.id) return;
  const threats = (ship.npc.threats ??= {});
  const m = threats[threatId];
  if (m) { m.level = 1; m.detected = true; }
  else threats[threatId] = { kind: 'ship', level: 1, detected: true };
}

/** Detect a swimmer / boarder now and raise the alarm (the event goes out once per detection). Returns true if news. */
export function npcNoticeSwimmer(ship: ServerShip, playerId: string, cause: 'swimmer' | 'climber' | 'boarder' | 'heist', emit: (e: GameEvent) => void): boolean {
  if (!ship.npc || ship.sinking) return false;
  const brain = ship.npc;
  const threats = (brain.threats ??= {});
  const key = swimmerKey(playerId);
  const m = threats[key] ?? (threats[key] = { kind: 'swimmer', level: 0, detected: false, deckSec: 0, repelIn: null });
  m.level = 1;
  brain.alarmLeft = NPC_AI.alarm.alarmSec;
  if (cause === 'swimmer' || cause === 'heist') { brain.evadeFromId = key; brain.evadeLeft = NPC_AI.alarm.evadeSec; }
  brain.pauseLeft = 0;
  if (m.detected) return false;
  m.detected = true;
  emit({ e: 'npc_alarm', shipId: ship.id, playerId, cause });
  return true;
}

function senseShips(ship: ServerShip, brain: FullBrain, ships: readonly ServerShip[], dt: number): void {
  const S = NPC_AI.ship;
  const seen = new Set<string>();
  const paused = brain.pauseLeft > 0;
  for (const s of ships) {
    if (s.isNpc || s.sinking || s.id === ship.id) continue;
    const d = len2(s.x - ship.x, s.z - ship.z);
    let m = brain.threats[s.id];
    if (!m && d > S.detectRange) continue;
    seen.add(s.id);
    m ??= brain.threats[s.id] = { kind: 'ship', level: 0, detected: false };
    if (m.detected) {
      if (d <= S.trackRange) m.level = 1;
      else {
        m.level -= S.decayPerSec * dt;
        if (m.level < S.forgetLevel) delete brain.threats[s.id];
      }
      continue;
    }
    if (d <= S.detectRange) {
      const rate = shipNoticeRate({
        dist: d, speed: s.speed, length: SHIP_CLASSES[s.shipClass].length, paused, vigilance: brain.temperament.vigilance,
        arc: lookoutArc(ship.heading, ship.x, ship.z, s.x, s.z, S.aheadMult, S.asternMult),
      });
      m.level = Math.min(1, m.level + rate * dt);
      if (m.level >= 1) m.detected = true;
    } else {
      m.level -= S.decayPerSec * dt;
      if (m.level <= 0) delete brain.threats[s.id];
    }
  }
  // Ships that sank or left the world are forgotten.
  for (const id in brain.threats) if (brain.threats[id].kind === 'ship' && !seen.has(id)) delete brain.threats[id];
}

function senseSwimmers(ship: ServerShip, brain: FullBrain, ctx: NpcContext, dt: number, rng: Rng): void {
  const W = NPC_AI.swimmer;
  const seen = new Set<string>();
  const paused = brain.pauseLeft > 0;
  for (const sw of ctx.swimmers) {
    const key = swimmerKey(sw.playerId);
    const onDeck = sw.phase === 'boarding' && sw.targetShipId === ship.id;
    const climbing = sw.phase === 'climbing' && sw.targetShipId === ship.id;
    const elsewhere = sw.phase === 'boarding' && !onDeck; // on another ship's deck: out of sight
    const d = len2(sw.x - ship.x, sw.z - ship.z);
    let m = brain.threats[key];
    if (!m && (elsewhere || (!onDeck && d > W.detectRange))) continue;
    seen.add(key);
    m ??= brain.threats[key] = { kind: 'swimmer', level: 0, detected: false, deckSec: 0, repelIn: null };
    m.deckSec = onDeck ? (m.deckSec ?? 0) + dt : 0;
    if (m.detected) {
      if (onDeck || climbing) {
        // The deck crew goes for a detected climber / boarder and throws them back into the sea.
        m.level = 1;
        m.repelIn = (m.repelIn ?? NPC_AI.alarm.repelDelaySec) - dt;
        if (m.repelIn <= 0) {
          m.repelIn = null;
          ctx.repel(sw.playerId, ship);
          brain.evadeFromId = key; brain.evadeLeft = NPC_AI.alarm.evadeSec; brain.alarmLeft = NPC_AI.alarm.alarmSec;
        }
      } else {
        m.repelIn = null;
        if (d > W.forgetRange || elsewhere) {
          // Out of sight: the lookouts lose track of them once awareness has decayed.
          m.level -= W.decayPerSec * dt;
          if (m.level < W.forgetLevel) delete brain.threats[key];
        } else m.level = 1;
      }
      continue;
    }
    let rate: number;
    if (onDeck) rate = deckAwarenessRate(m.deckSec, sw.acting, brain.temperament.vigilance);
    else if (elsewhere || d > W.detectRange) rate = -W.decayPerSec;
    else rate = swimmerAwarenessRate({
      dist: d, noise: swimmerNoise(climbing ? 'climbing' : 'swimming', sw.speed), paused, vigilance: brain.temperament.vigilance,
      arc: lookoutArc(ship.heading, ship.x, ship.z, sw.x, sw.z, W.aheadMult, W.asternMult),
    });
    m.level = clamp(m.level + rate * dt, 0, 1);
    if (m.level <= 0 && !onDeck) { delete brain.threats[key]; continue; }
    // An undetected boarder always gets the deck grace period before the crew can notice.
    if (onDeck && m.deckSec < W.deckGraceSec) continue;
    if (m.level > 0 && rng() < swimmerSpotChance(m.level, dt)) {
      npcNoticeSwimmer(ship, sw.playerId, onDeck ? 'boarder' : climbing ? 'climber' : 'swimmer', ctx.emit);
    }
  }
  for (const id in brain.threats) if (brain.threats[id].kind === 'swimmer' && !seen.has(id)) delete brain.threats[id];
}

/** Fight-or-flee verdicts for detected ships; returns the ship to flee from and the ship to attack (if any). */
function chooseStance(ship: ServerShip, brain: FullBrain, byId: Map<string, ServerShip>, nearHarbor: boolean, emit?: (e: GameEvent) => void): { flee: ServerShip | null; target: ServerShip | null } {
  let flee: ServerShip | null = null, fleeD = Infinity;
  let target: ServerShip | null = null, targetD = Infinity;
  const hullFrac = ship.maxHull > 0 ? ship.hull / ship.maxHull : 0;
  for (const id in brain.threats) {
    const m: ThreatMemory = brain.threats[id];
    if (m.kind !== 'ship' || !m.detected) continue;
    const s = byId.get(id);
    if (!s || s.sinking) continue;
    const d = len2(s.x - ship.x, s.z - ship.z);
    const before = m.stance;
    if (before !== 'flee') {
      m.stance = decideStance({
        selfClass: ship.shipClass, selfHullFrac: hullFrac, selfAmmo: ship.ammo + ship.rack,
        threatClass: s.shipClass, threatHullFrac: s.maxHull > 0 ? s.hull / s.maxHull : 0,
        dist: d, temperament: brain.temperament, fighting: before === 'fight',
      });
    }
    if (m.stance === 'flee') {
      if (d > NPC_AI.stance.safeRange) { m.stance = undefined; continue; } // got away: re-judged if it comes back
      if (before !== 'flee') emit?.({ e: 'npc_flee', shipId: ship.id, threatShipId: s.id });
      if (d < fleeD) { fleeD = d; flee = s; }
      continue;
    }
    // Fight: engage inside the aggro radius, keep chasing out to the detection range. Never chase into harbors.
    const limit = brain.targetId === s.id ? NPC_AI.ship.detectRange : NPC_SHIPS.aggroRadius;
    if (nearHarbor || d > limit) continue;
    if (minDistToHarbor(s.x, s.z) < HARBOR_RADIUS + SERVER.npcHarborAvoid * 0.5) continue;
    if (d < targetD) { targetD = d; target = s; }
  }
  return { flee, target };
}

// ───────── Gunnery ─────────

/** Lead the target and fire whichever batteries bear. When `steer`, also manoeuvre: close in, then present a broadside. */
function engage(ship: ServerShip, target: ServerShip, rng: Rng, steer: boolean): { side: FireSide; pitch: number }[] {
  const fires: { side: FireSide; pitch: number }[] = [];
  // Lead the target: balls inherit our velocity, so aim at where the target will be relative to us.
  const rvx = Math.sin(target.heading) * target.speed - Math.sin(ship.heading) * ship.speed;
  const rvz = Math.cos(target.heading) * target.speed - Math.cos(ship.heading) * ship.speed;
  const d0 = len2(target.x - ship.x, target.z - ship.z);
  const tFlight = d0 / CANNON.muzzleSpeed;
  const dx = target.x + rvx * tFlight - ship.x, dz = target.z + rvz * tFlight - ship.z;
  const d = len2(dx, dz);
  const bearing = Math.atan2(dx, dz);
  const rel = wrapAngle(bearing - ship.heading); // +π/2 = port side, -π/2 = starboard side
  const range = NPC_SHIPS.fireRange;

  if (steer) {
    if (d > range * 0.85) {
      ship.steer = steerToward(ship, bearing);
      ship.sail = SERVER.npcAttackSail;
    } else {
      const desired = rel > 0 ? bearing - Math.PI / 2 : bearing + Math.PI / 2;
      ship.steer = steerToward(ship, desired);
      ship.sail = 1;
    }
  }

  if (d <= range) {
    const g = CANNON.gravity, v = CANNON.muzzleSpeed;
    const reachMax = (CANNON.maxRange * factionMods(ship.faction).cannonRange);
    if (d <= reachMax) {
      const err = SERVER.npcAimError * NPC_AI.classes[ship.shipClass].aimMult;
      const pitch = clamp(0.5 * Math.asin(clamp((g * d) / (v * v), 0, 1)) + rand(rng, -err, err), 0, CANNON.maxPitch);
      // Fire only when the battery points within roughly a hull-length of the target.
      const cone = Math.max(0.05, Math.atan2(5, d));
      if (Math.abs(rel - Math.PI / 2) < cone && ship.reload.port <= 0) fires.push({ side: 'port', pitch });
      if (Math.abs(rel + Math.PI / 2) < cone && ship.reload.starboard <= 0) fires.push({ side: 'starboard', pitch });
      if (Math.abs(rel) < cone && ship.reload.bow <= 0) fires.push({ side: 'bow', pitch });
    }
  }
  return fires;
}

// ───────── Decision step ─────────

/** Cut a stop short (a threat showed up). The next stop is already scheduled (pauseIn was re-rolled at its start). */
function cancelPause(brain: FullBrain): void { brain.pauseLeft = 0; }

/**
 * Decide NPC steer/sail and which battery (if any) to fire this tick.
 * `ships` = all ships in the world; `ctx` = swimmers + event/repel services (optional).
 * Returns fire requests for the world to execute.
 */
export function stepNpc(ship: ServerShip, ships: Iterable<ServerShip>, dt: number, rng: Rng, ctx?: NpcContext): { side: FireSide; pitch: number }[] {
  if (!ship.npc || ship.sinking) return [];
  const brain = ensureBrain(ship.npc, rng);
  const list = Array.isArray(ships) ? ships as ServerShip[] : [...ships];
  const byId = new Map<string, ServerShip>();
  for (const s of list) byId.set(s.id, s);
  const nearHarbor = minDistToHarbor(ship.x, ship.z) < HARBOR_RADIUS + SERVER.npcHarborAvoid;

  // 1. Senses.
  senseShips(ship, brain, list, dt);
  if (ctx) senseSwimmers(ship, brain, ctx, dt, rng);
  brain.alarmLeft = Math.max(0, brain.alarmLeft - dt);
  brain.evadeLeft = Math.max(0, brain.evadeLeft - dt);

  // 2. Fight or flee.
  const { flee, target } = chooseStance(ship, brain, byId, nearHarbor, ctx?.emit);
  brain.targetId = target?.id ?? null;
  brain.fleeFromId = flee?.id ?? null;

  // Harbor avoidance: drop aggro and head radially out of the harbor once (not re-rolled every tick).
  if (nearHarbor) {
    brain.targetId = null;
    if (!brain.escaping) { brain.waypoint = escapeWaypoint(ship); brain.escaping = true; }
  } else {
    brain.escaping = false;
  }

  const fires: { side: FireSide; pitch: number }[] = [];
  const wasFleeing = brain.mode === 'flee';

  // 3a. Flee (harbor escape still wins the steering: head for the escape waypoint at full sail).
  if (flee) {
    brain.mode = 'flee';
    cancelPause(brain);
    const desired = nearHarbor
      ? Math.atan2(brain.waypoint.x - ship.x, brain.waypoint.z - ship.z)
      : fleeHeading(ship.x, ship.z, flee.x, flee.z);
    ship.steer = steerToward(ship, desired);
    ship.sail = NPC_AI.stance.fleeSail;
    // Shoot back if a battery happens to bear while running.
    if (!nearHarbor) fires.push(...engage(ship, flee, rng, false));
    return fires;
  }
  if (wasFleeing && !nearHarbor) brain.waypoint = newWaypoint(rng); // got away: pick a fresh course

  // 3b. Attack.
  const tgt = brain.targetId ? byId.get(brain.targetId) ?? null : null;
  if (tgt) {
    brain.mode = 'attack';
    cancelPause(brain);
    return engage(ship, tgt, rng, true);
  }

  // 3c. Evade a spotted swimmer: full sail away from it so it can't catch the hull.
  if (brain.evadeLeft > 0 && brain.evadeFromId && !nearHarbor) {
    const sw = ctx?.swimmers.find(s => swimmerKey(s.playerId) === brain.evadeFromId);
    const d = sw ? len2(sw.x - ship.x, sw.z - ship.z) : Infinity;
    if (sw && sw.phase !== 'boarding' && d < NPC_AI.alarm.evadeClearRange) {
      brain.mode = 'evade';
      cancelPause(brain);
      ship.steer = steerToward(ship, fleeHeading(ship.x, ship.z, sw.x, sw.z));
      ship.sail = NPC_AI.stance.fleeSail;
      return fires;
    }
    if (!sw || sw.phase !== 'boarding') { brain.evadeLeft = 0; brain.evadeFromId = null; }
  }

  // 3d. Wander between waypoints, stopping now and then (never near a harbor or with the alarm up).
  if ((brain.waypoint.x - ship.x) ** 2 + (brain.waypoint.z - ship.z) ** 2 < 60 * 60) {
    brain.waypoint = nearHarbor ? escapeWaypoint(ship) : newWaypoint(rng);
  }
  const alarmed = brain.alarmLeft > 0;
  if (nearHarbor || alarmed) cancelPause(brain);
  else if (brain.pauseLeft > 0) {
    brain.pauseLeft = Math.max(0, brain.pauseLeft - dt);
    if (brain.pauseLeft > 0) return holdStill(ship, brain, fires);
    // Stop over: carry on toward the same waypoint (the acceleration ramp brings the speed back up smoothly).
  } else {
    brain.pauseIn -= dt;
    if (brain.pauseIn <= 0) {
      let uneasy = false;
      for (const id in brain.threats) if (brain.threats[id].level >= NPC_AI.pause.maxThreatLevel) { uneasy = true; break; }
      if (uneasy) brain.pauseIn = NPC_AI.pause.durationSec[0]; // try again shortly
      else {
        brain.pauseLeft = pauseLength(brain.temperament, rng);
        brain.pauseIn = nextPauseGap(brain.temperament, rng);
        return holdStill(ship, brain, fires);
      }
    }
  }
  brain.mode = 'wander';
  const desired = Math.atan2(brain.waypoint.x - ship.x, brain.waypoint.z - ship.z);
  ship.steer = steerToward(ship, desired);
  ship.sail = alarmed ? NPC_AI.stance.fleeSail : SERVER.npcWanderSail;
  return fires;
}

function holdStill(ship: ServerShip, brain: FullBrain, fires: { side: FireSide; pitch: number }[]): { side: FireSide; pitch: number }[] {
  brain.mode = 'pause';
  ship.sail = 0;
  ship.steer = 0;
  return fires;
}
