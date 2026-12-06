// Spec §4: NPC auto-shooting toggle, shared by the HUD button, the G hotkey (ui/index.ts) and the touch button
// (world/touch.ts). DOM-free. The server state (ShipPublic.autoFire of your ship, absent = ON) wins; a click shows the
// requested value at once until the snapshot agrees or PENDING_MS passes.
import type { ShipPublic } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';

const PENDING_MS = 1500;
let pending: { shipId: string; on: boolean; at: number } | null = null;

function myShip(store: Store): ShipPublic | null {
  const you = store.mode === 'sea' ? store.snapshot?.you : null;
  return you ? store.snapshot?.ships.find((s) => s.id === you.shipId) ?? null : null;
}

/** Pure display rule: the optimistic value while pending and the server still disagrees, else the server's value. */
export function autoFireView(server: boolean | undefined, p: { on: boolean; at: number } | null, now: number): boolean {
  const on = server !== false;
  return p && now - p.at < PENDING_MS && p.on !== on ? p.on : on;
}

/** What to show for your ship right now (null = not aboard a ship we can see). */
export function autoFireState(store: Store, now = performance.now()): boolean | null {
  const ship = myShip(store);
  if (!ship) return null;
  const p = pending && pending.shipId === ship.id ? pending : null;
  if (p && (now - p.at >= PENDING_MS || (ship.autoFire !== false) === p.on)) pending = null;
  return autoFireView(ship.autoFire, p, now);
}

/** True when you could toggle it (aboard, not in the water). */
export function canToggleAutoFire(store: Store): boolean {
  return !!myShip(store) && !store.snapshot?.you?.swimmer;
}

/** Flip auto-fire for your ship. Returns the requested state, or null if you can't toggle right now. */
export function toggleAutoFire(store: Store, net: Connection): boolean | null {
  const ship = myShip(store);
  if (!ship || !canToggleAutoFire(store)) return null;
  const on = !autoFireState(store);
  pending = { shipId: ship.id, on, at: performance.now() };
  net.send({ t: 'set_auto_fire', on });
  return on;
}
