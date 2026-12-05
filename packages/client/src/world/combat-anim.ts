// Pure mapping from combat data/events to animation, look and feedback. No THREE, no DOM: unit-testable.
import { APPEARANCE_OPTIONS, BEARD_STYLES, COAT_STYLES, HAT_STYLES, encodeAppearance, hashSeed, type EnemyAttack, type EnemyDef, type EnemyView, type HitEvent, type WeaponDef } from '@ahoy/shared';
import type { CombatProp, Pose } from './characters';

export interface Clip { pose: Pose; sec: number; hold?: boolean }

/** Hand prop for a weapon family. */
export const propFor = (w: Pick<WeaponDef, 'family'>): CombatProp => (w.family === 'deagle' ? 'pistol' : w.family === 'dagger' ? 'dagger' : 'cutlass');

/** Clip for a swing/shot. Dagger finishers lunge; speed scales with the weapon's attack interval so animation == hitbox timing. */
export function attackClip(w: WeaponDef, comboIndex: number): Clip {
  if (w.kind === 'ranged') return { pose: 'shoot', sec: Math.max(0.35, w.attackInterval + w.recoverySec * 0.5) };
  const finisher = w.comboLength > 1 && comboIndex >= w.comboLength - 1;
  if (w.family === 'dagger') return { pose: finisher ? 'lunge' : 'stab', sec: Math.max(0.22, w.attackInterval * (finisher ? 1.6 : 1.1)) };
  return { pose: 'slash', sec: Math.max(0.3, w.attackInterval * (finisher ? 1.25 : 1)) };
}
export const reloadClip = (w: WeaponDef): Clip => ({ pose: 'reload', sec: Math.max(0.6, w.reloadSec) });
/** Held pose while guard/aim is up (loops). */
export const stancePose = (w: WeaponDef, guarding: boolean): 'guard' | null => (guarding && w.blockStaminaCost > 0 ? 'guard' : null);

/** Enemy telegraph clip: the whole clip spans windup + active so the cut lands exactly when the server strikes. */
export function enemyAttackClip(a: Pick<EnemyAttack, 'kind' | 'windupSec' | 'activeSec' | 'recoverSec' | 'damage'>): Clip {
  const sec = Math.max(0.3, a.windupSec + a.activeSec + a.recoverSec * 0.5);
  if (a.kind === 'ranged') return { pose: 'shoot', sec };
  if (a.kind === 'pounce' || a.kind === 'charge') return { pose: 'lunge', sec };
  return { pose: a.damage >= 20 ? 'slash' : 'stab', sec };
}

/** What a hit does to the *target's* animation. Parry beats stagger beats nothing. */
export function reactionClip(e: Pick<HitEvent, 'parried' | 'blocked' | 'staggered' | 'guardBroken' | 'killed'>): Clip | null {
  if (e.killed) return { pose: 'fall', sec: 1.1, hold: true };
  if (e.parried) return { pose: 'parry', sec: 0.4 };
  if (e.guardBroken || e.staggered) return { pose: 'stagger', sec: 0.6 };
  if (e.blocked) return { pose: 'parry', sec: 0.3 };
  return null;
}

// ───────── look kits ─────────
const idx = (list: readonly string[], v: string, fallback: string) => Math.max(0, list.indexOf(list.includes(v) ? v : fallback));
const HAT_ALIAS: Record<string, string> = { hood: 'bandana', helm: 'cap' };
const COAT_ALIAS: Record<string, string> = { patched: 'shirt', light: 'vest', armor: 'longcoat', hide: 'shirt' };
/** Deterministic packed Appearance for an enemy id + archetype kit (outside Appearance's own persisted fields). */
export function enemyLook(id: string, kit: EnemyDef['kit']): number {
  const h = hashSeed(id);
  return encodeAppearance({
    skin: h % APPEARANCE_OPTIONS.skin, hair: (h >>> 3) % APPEARANCE_OPTIONS.hair,
    hat: idx(HAT_STYLES, HAT_ALIAS[kit.hat] ?? kit.hat, 'none'), beard: (h >>> 7) % BEARD_STYLES.length,
    coat: idx(COAT_STYLES, COAT_ALIAS[kit.coat] ?? kit.coat, 'shirt'), accent: (h >>> 11) % APPEARANCE_OPTIONS.accent,
    eyepatch: kit.mask ? 1 : 0, build: kit.build,
  });
}
export const kitProp = (kit: EnemyDef['kit']): CombatProp => (kit.prop === 'pistol' ? 'pistol' : kit.prop === 'dagger' ? 'dagger' : 'cutlass');

// ───────── hit feedback ─────────
export interface FloatText { id: number; x: number; z: number; text: string; kind: 'dmg' | 'crit' | 'block' | 'parry' | 'hurt'; age: number; ttl: number }
export interface FxState { texts: FloatText[]; shake: number; hitStop: number; flash: Map<string, number> }
export const newFx = (): FxState => ({ texts: [], shake: 0, hitStop: 0, flash: new Map() });
let nextText = 1;
/** Registers feedback for one hit. `pos` is the victim's world position; `mine` = the local player is involved. */
export function addHitFeedback(fx: FxState, e: HitEvent, pos: { x: number; z: number }, mineHit: boolean, mineVictim: boolean): void {
  const push = (text: string, kind: FloatText['kind'], ttl = 0.9) => fx.texts.push({ id: nextText++, x: pos.x, z: pos.z, text, kind, age: 0, ttl });
  if (e.parried) { push('PARRY', 'parry'); fx.hitStop = Math.max(fx.hitStop, 0.09); fx.shake = Math.max(fx.shake, 0.25); }
  else if (e.blocked) { push('BLOCK', 'block'); fx.shake = Math.max(fx.shake, 0.1); }
  else if (e.damage > 0) {
    push(String(Math.round(e.damage)), mineVictim ? 'hurt' : e.crit ? 'crit' : 'dmg');
    fx.flash.set(e.targetId, 0.12);
    if (mineVictim) fx.shake = Math.max(fx.shake, Math.min(0.6, 0.15 + e.damage / 30));
    else if (mineHit) { fx.shake = Math.max(fx.shake, e.crit ? 0.3 : 0.12); fx.hitStop = Math.max(fx.hitStop, e.crit || e.killed ? 0.08 : 0.04); }
  }
  if (fx.texts.length > 24) fx.texts.splice(0, fx.texts.length - 24);
}
export function stepFx(fx: FxState, dt: number): void {
  for (const t of fx.texts) t.age += dt;
  fx.texts = fx.texts.filter((t) => t.age < t.ttl);
  fx.shake = Math.max(0, fx.shake - dt * 2.5); fx.hitStop = Math.max(0, fx.hitStop - dt);
  for (const [k, v] of fx.flash) { if (v - dt <= 0) fx.flash.delete(k); else fx.flash.set(k, v - dt); }
}
/** Time scale to apply to animation during hit-stop (brief freeze that sells impact). */
export const timeScale = (fx: FxState): number => (fx.hitStop > 0 ? 0.08 : 1);

/** Health bar visibility: only damaged or alerted enemies, never corpses. */
export const showHealthBar = (v: EnemyView): boolean => v.state !== 'dead' && v.state !== 'idle' ? true : v.state === 'idle' && v.hp < v.maxHp;
