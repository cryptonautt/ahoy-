// Solid animals (client side, DOM-free): every animal on screen publishes a circle (its body on the ground) here every frame, and
//   * your own walker is pushed out of those circles (swimmers.ts collide), so you cannot walk through an animal;
//   * every animal that moves by its own rules (tigers, chimpanzees, gorillas, dogs, horses, rats) calls `separateAnimal` after it
//     steps: it is pushed out of the player and out of the other animals, but only onto ground that is legal for it (the same
//     terrain rules it walks by), so nothing is ever pushed into a wall, the sea or a tree;
//   * the island wildlife that follows a fixed route (animals.ts) steps sideways out of the way, visually.
// The animals are drawn by the client only (the server does not know their positions), so this collision is on your own screen:
// other players do not see your detour. An entry that has not been refreshed for STALE_MS (an animal far away or hidden) no
// longer counts, so nothing invisible blocks you.
export interface Circle { x: number; z: number; r: number }
interface Entry extends Circle { at: number }
export const STALE_MS = 400;
/** Half the width of a walker (shared LAND.bodyRadius). */
export const PLAYER_RADIUS = 0.5;

const solids = new Map<string, Entry>();
let player: Entry | null = null;
const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let clock: () => number = nowMs;
/** Tests drive the clock by hand. */
export function setSolidClock(f: (() => number) | null): void { clock = f ?? nowMs; }

export function publishSolid(key: string, x: number, z: number, r: number): void {
  const e = solids.get(key);
  if (e) { e.x = x; e.z = z; e.r = r; e.at = clock(); } else solids.set(key, { x, z, r, at: clock() });
}
export function removeSolid(key: string): void { solids.delete(key); }
export function publishPlayer(x: number, z: number, r = PLAYER_RADIUS): void { player = { x, z, r, at: clock() }; }
export function clearPlayer(): void { player = null; }
export function clearSolids(): void { solids.clear(); player = null; }
export function solidCount(): number { const t = clock(); let n = 0; for (const e of solids.values()) if (t - e.at <= STALE_MS) n++; return n; }

/** Push (x, z), a body of radius `r`, out of every fresh animal circle except `skip`. Two passes so two neighbours do not fight. */
export function pushOutOfAnimals(x: number, z: number, r: number, skip?: string): { x: number; z: number; hit: boolean } {
  const t = clock();
  let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    let moved = false;
    for (const [k, e] of solids) {
      if (k === skip) continue;
      if (t - e.at > STALE_MS) { if (t - e.at > 5000) solids.delete(k); continue; }
      const dx = x - e.x, dz = z - e.z, min = r + e.r, d2 = dx * dx + dz * dz;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2);
      if (d > 1e-4) { const k2 = (min - d) / d; x += dx * k2; z += dz * k2; } else x += min;
      moved = hit = true;
    }
    if (!moved) break;
  }
  return { x, z, hit };
}

/**
 * An animal at (x, z) of radius `r` after its own step: pushed out of the player and out of the other animals, onto ground `ok`
 * accepts. If the way out is not legal the animal stays where it is (and the player, who is pushed out of every animal too, is the
 * one who gives way). Returns the position to use.
 */
export function separateAnimal(key: string, x: number, z: number, r: number, ok?: (x: number, z: number) => boolean): { x: number; z: number; pushed: boolean } {
  let px = x, pz = z, pushed = false;
  const t = clock();
  if (player && t - player.at <= STALE_MS) {
    const dx = px - player.x, dz = pz - player.z, min = r + player.r, d = Math.hypot(dx, dz);
    if (d < min) {
      const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0;
      const nx = player.x + ux * min, nz = player.z + uz * min;
      if (!ok || ok(nx, nz)) { px = nx; pz = nz; pushed = true; }
    }
  }
  const q = pushOutOfAnimals(px, pz, r, key);
  if (q.hit && (!ok || ok(q.x, q.z))) { px = q.x; pz = q.z; pushed = true; }
  return { x: px, z: pz, pushed };
}
/** For the route-following wildlife: where to DRAW an animal so it is not inside the player or another animal (no legality check: it is only an offset). */
export function sidestep(key: string, x: number, z: number, r: number): { x: number; z: number } {
  let px = x, pz = z;
  const t = clock();
  if (player && t - player.at <= STALE_MS) {
    const dx = px - player.x, dz = pz - player.z, min = r + player.r, d = Math.hypot(dx, dz);
    if (d < min) { const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0; px = player.x + ux * min; pz = player.z + uz * min; }
  }
  const q = pushOutOfAnimals(px, pz, r, key);
  return { x: q.x, z: q.z };
}
