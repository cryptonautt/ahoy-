// v4 Phase C (docs/v4-onboard-design.md §2.1): the pure deck-walking integrator. Clients predict their own body with it
// every frame (ship-body-local, +X port, +Z bow); the server never simulates walking (it only checks deck_pos).
import { DECK } from '../balance.js';
import type { DeckLayout, DeckObstacle, DeckStair } from './layout.js';

export interface WalkerPose { x: number; z: number; /** rotation.y, 0 = facing the bow */ yaw: number }
export interface WalkerMove {
  /** Desired direction in SHIP-LOCAL x/z (the caller rotates camera-relative WASD / stick). Length > 1 is normalised. */
  x: number; z: number;
  run?: boolean;
}
export interface WalkerStep { x: number; z: number; y: number; yaw: number; onStairs: boolean }

/** Walker body radius for the obstacle push-out (smaller than the anchors' BODY_R so you can stand at a gun). */
export const WALKER_R = 0.25;
/** Edge of the castle top a walker keeps from the front wall (m), and the clearance in front of the wall below. */
const TOP_EDGE = 0.2, WALL_FRONT = 0.3;

/** Is (x, z) on a stair flight (corridor |x − st.x| ≤ width/2, between the castle edge and the foot)? */
function stairAt(layout: DeckLayout, x: number, z: number): DeckStair | null {
  const c = layout.castle;
  if (!c) return null;
  for (const st of layout.stairs) {
    if (Math.abs(x - st.x) <= st.width / 2 && z >= c.z1 - 0.05 && z <= st.footZ) return st;
  }
  return null;
}
function inCorridor(layout: DeckLayout, x: number): DeckStair | null {
  for (const st of layout.stairs) if (Math.abs(x - st.x) <= st.width / 2) return st;
  return null;
}
/** The stair-step obstacle circles deck.ts adds so crew paths avoid the flights; walkers climb them instead. */
function isStairObstacle(layout: DeckLayout, o: DeckObstacle): boolean {
  const c = layout.castle;
  return !!c && layout.stairs.some((st) => o.x === st.x && o.z >= c.z1 && o.z <= c.z1 + st.run + 1e-6);
}

/** Walkable height at (x, z) including the stair ramps (same interpolation as crew.ts walking a stair leg). */
export function walkHeight(layout: DeckLayout, x: number, z: number): { y: number; onStairs: boolean } {
  const c = layout.castle;
  const st = stairAt(layout, x, z);
  if (c && st && z >= c.z1) {
    const y0 = layout.surfaceAt(st.x, st.footZ), y1 = c.top;
    const u = Math.max(0, Math.min(1, (st.footZ - z) / (st.footZ - st.edgeZ)));
    return { y: y0 + (y1 - y0) * u, onStairs: true };
  }
  return { y: layout.surfaceAt(x, z), onStairs: false };
}

/** Clamp a ship-local point onto the walkable deck (rails, bow/stern ends, castle wall, obstacles). `from` is where the
 *  walker was: it decides which side of the castle front wall the walker is on (castle top, a stair flight, main deck). */
export function clampToDeck(layout: DeckLayout, from: { x: number; z: number }, x: number, z: number, extra: readonly DeckObstacle[] = []): { x: number; z: number } {
  const L = layout.length;
  const c = layout.castle;
  z = Math.max(-L / 2 + 0.45, Math.min(L / 2 - 0.6, z));
  if (c) {
    const flight = stairAt(layout, from.x, from.z);
    const top = !flight && from.z < c.z1;
    if (top) {
      // Castle top: only the stairs lead down (no jumping off the front edge).
      if (z > c.z1 - TOP_EDGE && !inCorridor(layout, x)) z = c.z1 - TOP_EDGE;
    } else if (flight) {
      // On a flight: stepping off sideways only on its lower third (close to deck height).
      if (!inCorridor(layout, x) && z < c.z1 + flight.run * 0.66) x = flight.x + Math.sign(x - flight.x) * (flight.width / 2 - 1e-3);
    } else {
      // Main deck: the castle front wall blocks, except straight up a flight from its foot (no side entry high up).
      const corr = inCorridor(layout, x);
      if (corr && z < c.z1 + corr.run * 0.66) x = from.x;
      if (!inCorridor(layout, x) && z < c.z1 + WALL_FRONT) z = c.z1 + WALL_FRONT;
    }
  }
  const mx = () => layout.maxX(z);
  if (Math.abs(x) > mx()) x = Math.sign(x) * mx();
  for (let pass = 0; pass < 2; pass++) {
    for (const list of [layout.obstacles, extra]) {
      for (const o of list) {
        if (list === layout.obstacles && isStairObstacle(layout, o)) continue;
        const need = o.r + WALKER_R;
        const dx = x - o.x, dz = z - o.z, d = Math.hypot(dx, dz);
        if (d >= need) continue;
        if (d < 1e-6) { x = o.x + (x >= 0 ? -need : need); continue; }
        x = o.x + (dx / d) * need; z = o.z + (dz / d) * need;
      }
    }
    if (Math.abs(x) > mx()) x = Math.sign(x) * mx();
  }
  return { x, z };
}

/**
 * One walker step: `pose` moved by `move` for `dt` seconds at DECK.walkSpeed (× DECK.runMult when running), clamped to
 * the deck (|x| ≤ maxX(z), castle wall except via the stairs, push-out from masts / wheel / guns and `extra` prop
 * circles). y follows the walkable surface, ramping on the castle stairs. Facing turns toward the movement.
 */
export function stepWalker(layout: DeckLayout, pose: WalkerPose, move: WalkerMove, dt: number, extra: readonly DeckObstacle[] = []): WalkerStep {
  let mx = Number.isFinite(move.x) ? move.x : 0, mz = Number.isFinite(move.z) ? move.z : 0;
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  const speed = DECK.walkSpeed * (move.run ? DECK.runMult : 1);
  const step = Math.max(0, Math.min(0.25, Number.isFinite(dt) ? dt : 0)) * speed;
  const p = clampToDeck(layout, pose, pose.x + mx * step, pose.z + mz * step, extra);
  const moved = len > 1e-3;
  const yaw = moved ? Math.atan2(mx, mz) : pose.yaw;
  const h = walkHeight(layout, p.x, p.z);
  return { x: p.x, z: p.z, y: h.y, yaw, onStairs: h.onStairs };
}
