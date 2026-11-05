// NPC smuggler AI (GDD §13.3): wander between waypoints, aggro onto nearby player ships, present a broadside, fire.
import { CANNON, FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, MERCHANT, NPC_SHIPS, WORLD_SIZE, factionMods, wrapAngle, type FireSide } from '@ahoy/shared';
import { SERVER } from '../config.js';
import { clamp, minDistToHarbor, rand, randomOpenWater, type Rng } from '../util.js';
import type { ServerShip } from './ship.js';

export function newWaypoint(rng: Rng): { x: number; z: number } {
  return randomOpenWater(rng, MERCHANT.minDistFromHarbor, 150);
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
  const len = Math.hypot(ux, uz);
  if (len < 1e-3) { ux = -h.x; uz = -h.z; } // dead center: head toward the world center
  const l2 = Math.hypot(ux, uz) || 1;
  const r = HARBOR_RADIUS + SERVER.npcHarborAvoid + 200;
  const half = WORLD_SIZE / 2 - 60;
  return { x: clamp(h.x + (ux / l2) * r, -half, half), z: clamp(h.z + (uz / l2) * r, -half, half) };
}

function steerToward(ship: ServerShip, desired: number): number {
  const e = wrapAngle(desired - ship.heading);
  // steer +1 = heading decreases, so a positive heading error needs negative steer.
  return clamp(-e * 2, -1, 1);
}

/**
 * Decide NPC steer/sail and which battery (if any) to fire this tick.
 * `ships` = all ships in the world. Returns fire requests for the world to execute.
 */
export function stepNpc(ship: ServerShip, ships: Iterable<ServerShip>, dt: number, rng: Rng): { side: FireSide; pitch: number }[] {
  const brain = ship.npc;
  if (!brain || ship.sinking) return [];
  const nearHarbor = minDistToHarbor(ship.x, ship.z) < HARBOR_RADIUS + SERVER.npcHarborAvoid;

  // Retarget periodically (cheap enough every 0.5 s).
  brain.retargetTimer -= dt;
  if (brain.retargetTimer <= 0) {
    brain.retargetTimer = 0.5;
    let best: ServerShip | null = null, bestD = NPC_SHIPS.aggroRadius ** 2;
    if (!nearHarbor) {
      for (const s of ships) {
        if (s.isNpc || s.sinking || s.id === ship.id) continue;
        if (minDistToHarbor(s.x, s.z) < HARBOR_RADIUS + SERVER.npcHarborAvoid * 0.5) continue;
        const d = (s.x - ship.x) ** 2 + (s.z - ship.z) ** 2;
        if (d < bestD) { bestD = d; best = s; }
      }
    }
    brain.targetId = best?.id ?? null;
  }

  // Harbor avoidance: drop aggro and head radially out of the harbor once (not re-rolled every tick).
  if (nearHarbor) {
    brain.targetId = null;
    if (!brain.escaping) { brain.waypoint = escapeWaypoint(ship); brain.escaping = true; }
  } else {
    brain.escaping = false;
  }

  let target: ServerShip | null = null;
  if (brain.targetId) for (const s of ships) if (s.id === brain.targetId) { target = s; break; }
  if (target && target.sinking) { target = null; brain.targetId = null; }

  const fires: { side: FireSide; pitch: number }[] = [];
  if (!target) {
    if ((brain.waypoint.x - ship.x) ** 2 + (brain.waypoint.z - ship.z) ** 2 < 60 * 60) {
      brain.waypoint = nearHarbor ? escapeWaypoint(ship) : newWaypoint(rng);
    }
    const desired = Math.atan2(brain.waypoint.x - ship.x, brain.waypoint.z - ship.z);
    ship.steer = steerToward(ship, desired);
    ship.sail = SERVER.npcWanderSail;
    return fires;
  }

  // Lead the target: balls inherit our velocity, so aim at where the target will be relative to us.
  const rvx = Math.sin(target.heading) * target.speed - Math.sin(ship.heading) * ship.speed;
  const rvz = Math.cos(target.heading) * target.speed - Math.cos(ship.heading) * ship.speed;
  const d0 = Math.hypot(target.x - ship.x, target.z - ship.z);
  const tFlight = d0 / CANNON.muzzleSpeed;
  const dx = target.x + rvx * tFlight - ship.x, dz = target.z + rvz * tFlight - ship.z;
  const d = Math.hypot(dx, dz);
  const bearing = Math.atan2(dx, dz);
  const rel = wrapAngle(bearing - ship.heading); // +π/2 = port side, -π/2 = starboard side
  const range = NPC_SHIPS.fireRange;

  if (d > range * 0.85) {
    ship.steer = steerToward(ship, bearing);
    ship.sail = SERVER.npcAttackSail;
  } else {
    const desired = rel > 0 ? bearing - Math.PI / 2 : bearing + Math.PI / 2;
    ship.steer = steerToward(ship, desired);
    ship.sail = 1;
  }

  if (d <= range) {
    const g = CANNON.gravity, v = CANNON.muzzleSpeed;
    const reachMax = (CANNON.maxRange * factionMods(ship.faction).cannonRange);
    if (d <= reachMax) {
      const pitch = clamp(0.5 * Math.asin(clamp((g * d) / (v * v), 0, 1)) + rand(rng, -SERVER.npcAimError, SERVER.npcAimError), 0, CANNON.maxPitch);
      // Fire only when the battery points within roughly a hull-length of the target.
      const cone = Math.max(0.05, Math.atan2(5, d));
      if (Math.abs(rel - Math.PI / 2) < cone && ship.reload.port <= 0) fires.push({ side: 'port', pitch });
      if (Math.abs(rel + Math.PI / 2) < cone && ship.reload.starboard <= 0) fires.push({ side: 'starboard', pitch });
      if (Math.abs(rel) < cone && ship.reload.bow <= 0) fires.push({ side: 'bow', pitch });
    }
  }
  return fires;
}
