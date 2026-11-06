// v4 Phase C (docs/v4-onboard-design.md §3.6): the ready rack at the guns, behind AMMO_RACK.enabled (default OFF).
// The rack is carved out of the ship's single shared pool and refilled from the magazine — never minted:
// ammo + rack ≤ maxAmmo at all times. NPC ships are exempt (they fire for free).
import { AMMO_RACK, CANNON, SHIP_CLASSES, type ShipClassId } from '@ahoy/shared';
import type { ServerShip } from './ship.js';

/** True when this ship uses the ready rack right now. */
export function rackActive(ship: Pick<ServerShip, 'isNpc'>): boolean { return AMMO_RACK.enabled && !ship.isNpc; }

/** rackMax = volleys × (2·gunsPerSide + bowGuns): skiff 6, cutter 10, brig 20, frigate 28, sovereign 42. */
export function rackMax(shipClass: ShipClassId): number {
  const c = SHIP_CLASSES[shipClass];
  return AMMO_RACK.volleys * (2 * c.gunsPerSide + c.bowGuns);
}

/** Sustained fire demand D (rounds/s): both broadsides and the bow chasers on base reload. Skiff 0.9. */
export function rackDemand(shipClass: ShipClassId): number {
  const c = SHIP_CLASSES[shipClass];
  return (2 * c.gunsPerSide) / CANNON.reloadSec.port + c.bowGuns / CANNON.reloadSec.bow;
}

/** Rounds per second moved magazine → rack: trickle + NPC gunners + one loader at the crate (× gunnery bonus). */
export function rackRefillRate(ship: ServerShip, loaderBonus: number | null): number {
  const d = rackDemand(ship.shipClass);
  return d * (AMMO_RACK.trickle + AMMO_RACK.npcGunner * ship.npcAssignments.cannons + (loaderBonus !== null ? AMMO_RACK.loader * loaderBonus : 0));
}

/** Refill step (whole rounds only; the fraction carries over in `rackFill`). */
export function stepRack(ship: ServerShip, dt: number, loaderBonus: number | null): void {
  if (!rackActive(ship)) return;
  const max = rackMax(ship.shipClass);
  if (ship.rack >= max || ship.ammo <= 0) { ship.rackFill = 0; return; }
  ship.rackFill += rackRefillRate(ship, loaderBonus) * dt;
  const n = Math.min(Math.floor(ship.rackFill), max - ship.rack, ship.ammo);
  if (n > 0) { ship.rack += n; ship.ammo -= n; ship.rackFill -= n; }
}
