// Hired NPC gunners operate existing batteries without changing the captain's course.
// Spec §4 audit: a shot is only taken with auto-fire ON (ServerShip.autoFire), at a live enemy (other faction, not
// sinking) within cannon range and the ballistic envelope (sinPitch / maxPitch), with a battery that bears (traverse),
// is off cooldown (reload), not sabotaged, and has the rounds for the volley (magazine, or the ready rack when
// AMMO_RACK is on), along a clear line (clearShot: no hull or harbor island in the way).
import {
  CANNON, FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, SHIP_CLASSES, effectiveModifiersFromSabotage, factionMods, wrapAngle,
  stationSpots, type NpcStation, type FireSide,
} from '@ahoy/shared';
import { crewAt, npcAssigned, type ServerShip } from './ship.js';
import { NPC_GUN_TRAVERSE } from './combat.js';
import { rackActive } from './rack.js';

export interface CrewShot { side: FireSide; pitch: number; yaw: number }
// Temporarily move one sailor onto the guns during combat, then return them to their old duty.
const borrowed = new WeakMap<ServerShip, NpcStation | null>();
/** The captain re-assigned `station`: if that touches the borrow (the guns, or the station the sailor came from),
 *  the new spread is theirs and nothing is handed back. Orders to unrelated stations keep the borrow pending. */
export function forgetBorrowed(ship: ServerShip, station: NpcStation): void {
  if (!borrowed.has(ship)) return;
  if (station === 'cannons' || borrowed.get(ship) === station) borrowed.delete(ship);
}
function manGuns(ship: ServerShip, enemyVisible: boolean, offPost?: { has(id: string): boolean }): boolean {
  if (!enemyVisible) {
    if (borrowed.has(ship)) {
      const source = borrowed.get(ship);
      if (ship.npcAssignments.cannons > 0) {
        ship.npcAssignments.cannons--;
        if (source) ship.npcAssignments[source]++;
      }
      borrowed.delete(ship);
    }
    return false;
  }
  if (ship.npcAssignments.cannons > 0) return true;
  if (stationSpots(ship.shipClass, 'cannons') <= crewAt(ship, 'cannons', offPost)) return false;
  if (npcAssigned(ship) < ship.npcCrew) { ship.npcAssignments.cannons++; borrowed.set(ship, null); return true; }
  for (const source of ['fishing', 'bail', 'repair'] as const) {
    if (ship.npcAssignments[source] <= 0) continue;
    ship.npcAssignments[source]--; ship.npcAssignments.cannons++;
    borrowed.set(ship, source);
    return true;
  }
  return false;
}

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
export function crewShots(ship: ServerShip, ships: readonly ServerShip[], offPost?: { has(id: string): boolean }): CrewShot[] {
  if (ship.isNpc || ship.sinking || ship.npcCrew <= 0) return [];
  // Auto-fire OFF: hand any borrowed sailor back; gunners the captain assigned stay (they still speed the reload).
  if (ship.autoFire === false) { manGuns(ship, false, offPost); return []; }
  const rack = rackActive(ship);
  const rounds = ship.ammo + (rack ? ship.rack : 0);
  if (rounds <= 0) { manGuns(ship, false, offPost); return []; }
  const disabled = effectiveModifiersFromSabotage(ship.sabotage, ship.id).disabledBatteries;
  const range = CANNON.maxRange * factionMods(ship.faction).cannonRange;
  const selected = new Map<FireSide, { distance: number; pitch: number; yaw: number }>();
  let enemyVisible = false;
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
    enemyVisible = true;
    const cls = SHIP_CLASSES[ship.shipClass];
    const batteries = ([['bow', 0], ['port', Math.PI / 2], ['starboard', -Math.PI / 2]] as const)
      .map(([side, angle]) => ({ side, yaw: wrapAngle(rel - angle) }))
      .sort((a, b) => Math.abs(a.yaw) - Math.abs(b.yaw));
    for (const { side } of batteries) {
      const baseAngle = side === 'bow' ? 0 : side === 'port' ? Math.PI / 2 : -Math.PI / 2;
      const muzzleOffset = (side === 'bow' ? cls.length : cls.beam) / 2;
      const mx = ship.x + Math.sin(ship.heading + baseAngle) * muzzleOffset;
      const mz = ship.z + Math.cos(ship.heading + baseAngle) * muzzleOffset;
      const yaw = wrapAngle(Math.atan2(x - mx, z - mz) - ship.heading - baseAngle);
      const guns = side === 'bow' ? cls.bowGuns : cls.gunsPerSide;
      if (ship.reload[side] > 0 || guns <= 0 || disabled.includes(side)) continue;
      // Same volley size as fireBattery: with the ready rack on, the rack must hold the whole volley.
      if (rack && ship.rack < Math.min(guns, rounds)) continue;
      if (Math.abs(yaw) > NPC_GUN_TRAVERSE) continue;
      const travel = Math.max(1, Math.hypot(x - mx, z - mz));
      const sinPitch = CANNON.gravity * travel / (CANNON.muzzleSpeed ** 2);
      if (sinPitch > 1) continue;
      const pitch = 0.5 * Math.asin(sinPitch);
      if (pitch > CANNON.maxPitch) continue;
      if (!selected.has(side) || distance < selected.get(side)!.distance) selected.set(side, { distance, pitch, yaw });
      break;
    }
  }
  if (!manGuns(ship, enemyVisible, offPost)) return [];
  return [...selected].map(([side, shot]) => ({ side, pitch: shot.pitch, yaw: shot.yaw }));
}
