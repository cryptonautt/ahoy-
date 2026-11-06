// Hired NPC gunners operate existing batteries without changing the captain's course.
import { CANNON, FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, SHIP_CLASSES, factionMods, wrapAngle, type FireSide } from '@ahoy/shared';
import type { ServerShip } from './ship.js';

export interface CrewShot { side: FireSide; pitch: number }

/** Do not shoot through another hull (including allies), or the lighthouse islands. */
function clearShot(ship: ServerShip, target: ServerShip, x: number, z: number, ships: readonly ServerShip[]): boolean {
  const dx = x - ship.x, dz = z - ship.z, length2 = dx * dx + dz * dz;
  for (const other of ships) {
    if (other.id === ship.id || other.id === target.id || other.sinking) continue;
    const t = ((other.x - ship.x) * dx + (other.z - ship.z) * dz) / length2;
    if (t <= 0 || t >= 1) continue;
    const hull = SHIP_CLASSES[other.shipClass];
    const radius = Math.hypot(hull.length, hull.beam) / 2 + 2;
    if (Math.hypot(other.x - ship.x - dx * t, other.z - ship.z - dz * t) < radius) return false;
  }
  for (const faction of FACTION_IDS) {
    const harbor = HARBOR_POSITIONS[faction];
    const length = Math.hypot(harbor.x, harbor.z) || 1;
    const ix = harbor.x + harbor.x / length * (HARBOR_RADIUS + 30);
    const iz = harbor.z + harbor.z / length * (HARBOR_RADIUS + 30);
    const t = ((ix - ship.x) * dx + (iz - ship.z) * dz) / length2;
    if (t > 0 && t < 1 && Math.hypot(ix - ship.x - dx * t, iz - ship.z - dz * t) < 30) return false;
  }
  return true;
}

/** One nearest visible enemy per loaded battery. Normal ammo, reload and sabotage rules apply in World.fire. */
export function crewShots(ship: ServerShip, ships: readonly ServerShip[]): CrewShot[] {
  if (ship.isNpc || ship.sinking || ship.npcCrew <= 0 || ship.npcAssignments.cannons <= 0 || ship.ammo <= 0) return [];
  const range = CANNON.maxRange * factionMods(ship.faction).cannonRange;
  const selected = new Map<FireSide, { distance: number; pitch: number }>();
  for (const target of ships) {
    if (target.id === ship.id || target.sinking || target.faction === ship.faction) continue;
    const distance = Math.hypot(target.x - ship.x, target.z - ship.z);
    if (distance < 1 || distance > range) continue;
    // Lead relative motion; cannonballs inherit the firing ship's forward velocity.
    const flight = distance / CANNON.muzzleSpeed;
    const x = target.x + (Math.sin(target.heading) * target.speed - Math.sin(ship.heading) * ship.speed) * flight;
    const z = target.z + (Math.cos(target.heading) * target.speed - Math.cos(ship.heading) * ship.speed) * flight;
    const d = Math.hypot(x - ship.x, z - ship.z);
    if (d > range || !clearShot(ship, target, x, z, ships)) continue;
    const rel = wrapAngle(Math.atan2(x - ship.x, z - ship.z) - ship.heading);
    const targetHull = SHIP_CLASSES[target.shipClass];
    // Batteries have fixed headings: fire when the predicted hull crosses their line of fire.
    const cone = Math.min(0.22, Math.atan2(targetHull.beam / 2 + 1, d));
    const cls = SHIP_CLASSES[ship.shipClass];
    for (const [side, angle] of [['bow', 0], ['port', Math.PI / 2], ['starboard', -Math.PI / 2]] as const) {
      if (ship.reload[side] > 0 || (side === 'bow' ? cls.bowGuns : cls.gunsPerSide) <= 0) continue;
      if (Math.abs(wrapAngle(rel - angle)) > cone) continue;
      const travel = Math.max(1, d - (side === 'bow' ? cls.length : cls.beam) / 2);
      const sinPitch = CANNON.gravity * travel / (CANNON.muzzleSpeed ** 2);
      if (sinPitch > 1) continue;
      const pitch = 0.5 * Math.asin(sinPitch);
      if (pitch > CANNON.maxPitch) continue;
      if (!selected.has(side) || distance < selected.get(side)!.distance) selected.set(side, { distance, pitch });
    }
  }
  return [...selected].map(([side, shot]) => ({ side, pitch: shot.pitch }));
}
