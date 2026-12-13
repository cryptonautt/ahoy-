// Combat wire messages (intents in, results/events out). Intents carry only what the player *wants*; the server
// decides outcomes. ahoy-2c wires these into the protocol unions; nothing here edits protocol.ts.
import type { AiState } from './rules.js';
import { isFoundWeapon, type EnemyArchetypeId, type WeaponId } from '../mod/contract.js';
import { AMMO_KINDS } from './weapons.js';
import type { AmmoKind } from './weapons.js';

export type CombatIntent =
  | { t: 'combat_attack'; seq: number; weapon: WeaponId; /** aim heading, rad (0 = +Z, + toward +X) */ aim: number; ammo?: AmmoKind }
  | { t: 'combat_guard'; seq: number; on: boolean; aim: number }
  | { t: 'combat_reload'; seq: number; ammo?: AmmoKind }
  | { t: 'combat_switch'; seq: number; weapon: WeaponId };

export type DenyReason = 'not_ashore' | 'dead' | 'unknown_weapon' | 'locked' | 'cooldown' | 'stamina' | 'reloading' | 'empty' | 'recovering' | 'staggered' | 'no_ammo' | 'bad_ammo' | 'cannot_guard' | 'busy' | 'full'
  /** Steering the ship (the helm), swimming/diving, or working a station: on-foot weapons are unavailable. */
  | 'helm' | 'swimming' | 'at_post';

export type CombatResult = { t: 'combat_result'; seq: number; ok: true; weapon: WeaponId } | { t: 'combat_result'; seq: number; ok: false; reason: DenyReason };

export interface HitEvent {
  t: 'combat_hit'; attackerId: string; targetId: string; targetKind: 'player' | 'enemy';
  damage: number; crit: boolean; blocked: boolean; parried: boolean; guardBroken: boolean;
  staggered: boolean; knockback: number; killed: boolean; weapon?: WeaponId; attackId?: string;
}
export interface TelegraphEvent { t: 'combat_telegraph'; enemyId: string; attackId: string; kind: string; windupSec: number; reach: number; halfArc: number }
export interface EnemyDiedEvent { t: 'combat_enemy_died'; enemyId: string; archetype: EnemyArchetypeId; lootTable: string; x: number; z: number; killerId: string | null }
export interface StatusEvent { t: 'combat_state'; playerId: string; hp: number; stamina: number; mag: number; reserve: number; weapon: WeaponId; guarding: boolean }
/** A player's accepted swing/shot, broadcast to everyone nearby so remote clients can play the attack animation.
 *  Emitted by the server only after validation (ownership, cooldown, state), never relayed from the attacker's client. */
export interface SwingEvent { t: 'combat_swing'; playerId: string; weapon: WeaponId; comboIndex: number; aim: number; x: number; z: number }
export type CombatEvent = HitEvent | TelegraphEvent | EnemyDiedEvent | SwingEvent;

export interface EnemyView { id: string; archetype: EnemyArchetypeId; x: number; z: number; heading: number; hp: number; maxHp: number; state: AiState; attackId?: string; windup?: number }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const seq = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2 ** 31;
const wid = (v: unknown): v is string => typeof v === 'string' && (/^[a-z]+_t[1-9]$/.test(v) || isFoundWeapon(v) || v === 'fists');
const ammoOk = (v: unknown): v is AmmoKind | undefined => v === undefined || (typeof v === 'string' && (AMMO_KINDS as readonly string[]).includes(v));

/** Strict parse of untrusted client input; returns null on anything malformed. */
export function parseCombatIntent(raw: unknown): CombatIntent | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (!seq(m.seq)) return null;
  switch (m.t) {
    case 'combat_attack': return wid(m.weapon) && num(m.aim) && ammoOk(m.ammo) ? { t: m.t, seq: m.seq, weapon: m.weapon, aim: m.aim, ...(m.ammo ? { ammo: m.ammo as AmmoKind } : {}) } : null;
    case 'combat_guard': return typeof m.on === 'boolean' && num(m.aim) ? { t: m.t, seq: m.seq, on: m.on, aim: m.aim } : null;
    case 'combat_reload': return ammoOk(m.ammo) ? { t: m.t, seq: m.seq, ...(m.ammo ? { ammo: m.ammo as AmmoKind } : {}) } : null;
    case 'combat_switch': return wid(m.weapon) ? { t: m.t, seq: m.seq, weapon: m.weapon } : null;
    default: return null;
  }
}
