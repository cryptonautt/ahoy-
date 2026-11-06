// Cannons & ballistic projectiles (GDD §6.1, §9).
import {
  CANNON, SHIP_CLASSES, factionMods, forwardVec, hungerPenalty, pointInHull, portVec, starboardVec,
  type FireSide, type ProjectilePublic,
} from '@ahoy/shared';
import { SERVER } from '../config.js';
import { clamp, rand, round, type Rng } from '../util.js';
import type { ServerShip } from './ship.js';
import { GAMEPLAY } from './tuning.js';
import { rackActive } from './rack.js';

export interface Projectile {
  id: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  ownerId: string;
  traveled: number;
  maxRange: number;
  damage: number;
  /** v2: faction of the firing ship (friendly swimmers are not hit) and the player who fired (gunnery XP), if any. */
  ownerFaction: ServerShip['faction'];
  firedBy: string | null;
}

/** v4 Phase C: 'rack_empty' = AMMO_RACK on and the ready rack can't fill this volley while the magazine still has
 *  rounds (server-internal; surfaced to the player as a rate-limited error, never an out_of_ammo event). */
export type FireResult = 'fired' | 'reloading' | 'out_of_ammo' | 'sinking' | 'disabled' | 'rack_empty';

/** NPC-served swivel mounts cover their side and the stern without turning the ship. */
export const NPC_GUN_TRAVERSE = 110 * Math.PI / 180;

export interface FireOptions {
  /** Player who fired (gunnery XP). */
  byPlayerId?: string | null;
  /** Multiplier on the reload time (sabotage × NPC gunners ÷ gunnery skill). Default 1. */
  reloadMult?: number;
  /** Battery disabled by sabotage. */
  disabled?: boolean;
  /** Server-controlled traverse relative to the battery heading; manual fire defaults to straight ahead. */
  aimYaw?: number;
}

/** Fire one battery. Spawns projectiles into `out`. Caller emits events based on the result. */
export function fireBattery(ship: ServerShip, side: FireSide, aimPitch: number | undefined, rng: Rng, nextId: () => number, out: Projectile[], opts: FireOptions = {}): { result: FireResult; balls: number } {
  if (ship.sinking) return { result: 'sinking', balls: 0 };
  if (opts.disabled) return { result: 'disabled', balls: 0 };
  if (ship.reload[side] > 0) return { result: 'reloading', balls: 0 };
  const cls = SHIP_CLASSES[ship.shipClass];
  const guns = side === 'bow' ? cls.bowGuns : cls.gunsPerSide;
  const rack = rackActive(ship);
  const balls = ship.isNpc ? guns : Math.min(guns, ship.ammo + (rack ? ship.rack : 0));
  if (balls <= 0) return { result: 'out_of_ammo', balls: 0 };
  if (rack) {
    if (ship.rack < balls) return { result: 'rack_empty', balls: 0 };
    ship.rack -= balls;
  } else if (!ship.isNpc) ship.ammo -= balls;

  const mods = factionMods(ship.faction);
  const hunger = ship.isNpc ? hungerPenalty(0) : hungerPenalty(ship.hunger);
  ship.reload[side] = CANNON.reloadSec[side] * mods.reload * hunger.reload * (opts.reloadMult ?? 1);

  const pitch = clamp(aimPitch ?? CANNON.defaultPitch, 0, CANNON.maxPitch);
  const fwd = forwardVec(ship.heading);
  const dirBase = side === 'port' ? portVec(ship.heading) : side === 'starboard' ? starboardVec(ship.heading) : fwd;
  const lateral = side === 'bow' ? starboardVec(ship.heading) : fwd; // axis along which guns are spread
  const baseOffset = side === 'bow' ? cls.length / 2 : cls.beam / 2;
  const spreadLen = side === 'bow' ? cls.beam * 0.5 : cls.length * SERVER.broadsideSpread;
  const damage = CANNON.damage * mods.cannonDamage * hunger.damage;
  const maxRange = CANNON.maxRange * mods.cannonRange;
  const hSpeed = CANNON.muzzleSpeed * Math.cos(pitch), vSpeed = CANNON.muzzleSpeed * Math.sin(pitch);

  for (let i = 0; i < balls; i++) {
    const t = balls === 1 ? 0 : i / (balls - 1) - 0.5; // -0.5..0.5
    const yaw = rand(rng, -CANNON.spreadRad, CANNON.spreadRad) - clamp(opts.aimYaw ?? 0, -NPC_GUN_TRAVERSE, NPC_GUN_TRAVERSE);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const dx = dirBase.x * c - dirBase.z * s, dz = dirBase.x * s + dirBase.z * c;
    out.push({
      id: nextId(),
      x: ship.x + dirBase.x * baseOffset + lateral.x * t * spreadLen,
      y: SERVER.muzzleHeight,
      z: ship.z + dirBase.z * baseOffset + lateral.z * t * spreadLen,
      vx: dx * hSpeed + fwd.x * ship.speed,
      vy: vSpeed,
      vz: dz * hSpeed + fwd.z * ship.speed,
      ownerId: ship.id,
      traveled: 0,
      maxRange,
      damage,
      ownerFaction: ship.faction,
      firedBy: opts.byPlayerId ?? null,
    });
  }
  return { result: 'fired', balls };
}

/** A swimmer in the water that cannonballs can hit (phase swimming / climbing). */
export interface SwimmerTarget { playerId: string; x: number; z: number; faction: ServerShip['faction'] }

export type ProjectileOutcome =
  | { kind: 'hit'; ship: ServerShip; x: number; z: number }
  | { kind: 'swimmer'; playerId: string; x: number; z: number }
  | { kind: 'splash'; x: number; z: number }
  | { kind: 'expired' }
  | null;

/** Integrate one projectile for dt with substeps; returns an outcome if it ended this tick. */
export function stepProjectile(p: Projectile, dt: number, ships: Iterable<ServerShip>, swimmers: readonly SwimmerTarget[] = []): ProjectileOutcome {
  const speed = Math.hypot(p.vx, p.vy, p.vz);
  const n = Math.max(1, Math.ceil((speed * dt) / SERVER.projectileSubstep));
  const h = dt / n;
  const shipList = [...ships];
  const r2 = GAMEPLAY.swimmerHitRadius ** 2;
  for (let i = 0; i < n; i++) {
    p.vy -= CANNON.gravity * h;
    p.x += p.vx * h; p.y += p.vy * h; p.z += p.vz * h;
    p.traveled += Math.hypot(p.vx, p.vz) * h;
    if (p.y < CANNON.hitHeight) {
      for (const s of shipList) {
        if (s.id === p.ownerId || s.sinking) continue;
        const cls = SHIP_CLASSES[s.shipClass];
        if (Math.abs(p.x - s.x) > cls.length || Math.abs(p.z - s.z) > cls.length) continue;
        if (pointInHull(p.x, p.z, s.x, s.z, s.heading, cls.length, cls.beam)) return { kind: 'hit', ship: s, x: p.x, z: p.z };
      }
    }
    if (p.y < GAMEPLAY.swimmerHitHeight) {
      for (const sw of swimmers) {
        if (sw.faction === p.ownerFaction) continue; // no friendly fire on your own side's swimmers
        if ((p.x - sw.x) ** 2 + (p.z - sw.z) ** 2 <= r2) return { kind: 'swimmer', playerId: sw.playerId, x: p.x, z: p.z };
      }
    }
    if (p.y < 0) return { kind: 'splash', x: p.x, z: p.z };
    if (p.traveled > p.maxRange) return { kind: 'expired' };
  }
  return null;
}


export function projectilePublic(p: Projectile): ProjectilePublic {
  return { id: p.id, x: round(p.x), y: round(p.y), z: round(p.z), vx: round(p.vx), vy: round(p.vy), vz: round(p.vz) };
}
