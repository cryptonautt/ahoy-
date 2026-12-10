// Data-driven enemy archetypes (spec §12.1). Per-island variation = a `variant` that overrides numbers; the AI in
// rules.ts reads only this data. Ranges are configurable so nothing detects through walls or attacks off-screen.
import { ENEMY_ARCHETYPES, type EnemyArchetypeId, type ItemId } from '../mod/contract.js';

export type AttackKind = 'melee' | 'ranged' | 'charge' | 'pounce';
export interface EnemyAttack {
  id: string; kind: AttackKind;
  /** Telegraph (wind-up) seconds: the readable warning. Heavier hits must have longer wind-ups. */
  windupSec: number; activeSec: number; recoverSec: number;
  /** Reach (melee/pounce/charge distance) or range (ranged), metres, and half-angle of the hit cone (rad). */
  reach: number; halfArc: number;
  damage: number; staggerPower: number; knockback: number;
  parryable: boolean;
  /** Minimum/maximum distance to the target at which the AI may pick this attack. */
  minDist: number; maxDist: number;
}
export interface Perception {
  sightRange: number; /** full field of view, rad */ fov: number; hearRange: number;
  /** Seconds of lost contact before giving up the chase. */ loseSec: number;
  /** Seconds in `alert` before the first attack (reaction time). */ reactSec: number;
}
export interface EnemyDef {
  id: EnemyArchetypeId; name: string;
  hp: number; /** 0..0.9 fraction of damage removed */ armor: number; /** stagger power needed to stagger */ poise: number;
  moveSpeed: number; chaseSpeed: number;
  perception: Perception;
  attacks: readonly EnemyAttack[];
  /** Chance per decision to raise a guard / dodge instead of standing (0 = never). */
  blockChance: number; evadeChance: number;
  /** Prefers to hold at this distance and strafe (ranged). 0 = closes in. */
  preferredDist: number;
  /** Flanks: circles to the target's side/back before attacking. */
  flanks: boolean;
  /** Alerts allies within this radius when it spots a target (0 = never). */
  callRadius: number;
  /** Retreats below this hp fraction (0 = fights to death). */
  retreatHpFrac: number;
  /** Only damaged from the front by melee / piercing (sentinel shield). */
  shielded: boolean;
  /** Default drop table id (owned by islands-mod/items.ts LOOT_TABLES); zones override it per island via enemyVariant. */
  lootTable: string;
  /** Look kit for the procedural character (mapped outside Appearance packing). */
  kit: { build: 0 | 1 | 2; scale: number; hat: string; coat: string; prop: string; mask: boolean; /** Wildlife: drawn as this animal instead of a humanoid. */ animal?: 'snake' | 'boar' };
  xpTier: 1 | 2 | 3;
}
const A = (a: Partial<EnemyAttack> & Pick<EnemyAttack, 'id' | 'kind' | 'windupSec' | 'reach' | 'damage'>): EnemyAttack => ({
  activeSec: 0.2, recoverSec: 0.6, halfArc: 0.6, staggerPower: 2, knockback: 0.5, parryable: true, minDist: 0, maxDist: a.reach, ...a,
});
const P = (sight: number, hear: number, reactSec = 0.6, fov = 2.2, loseSec = 6): Perception => ({ sightRange: sight, fov, hearRange: hear, loseSec, reactSec });

export const ENEMIES: Readonly<Record<EnemyArchetypeId, EnemyDef>> = {
  scavenger: { id: 'scavenger', name: 'Scavenger', hp: 40, armor: 0, poise: 4, moveSpeed: 1.6, chaseSpeed: 3.2, perception: P(12, 8, 0.8), blockChance: 0, evadeChance: 0, preferredDist: 0, flanks: false, callRadius: 0, retreatHpFrac: 0.25, shielded: false, lootTable: 'enemy.scavenger', xpTier: 1,
    attacks: [A({ id: 'jab', kind: 'melee', windupSec: 0.5, reach: 1.6, damage: 8 })], kit: { build: 1, scale: 1, hat: 'bandana', coat: 'patched', prop: 'cutlass', mask: false } },
  raider: { id: 'raider', name: 'Raider', hp: 60, armor: 0.1, poise: 6, moveSpeed: 2, chaseSpeed: 4.4, perception: P(14, 10, 0.5), blockChance: 0.1, evadeChance: 0.1, preferredDist: 0, flanks: false, callRadius: 8, retreatHpFrac: 0, shielded: false, lootTable: 'enemy.wreck_raider', xpTier: 2,
    attacks: [A({ id: 'slash', kind: 'melee', windupSec: 0.45, reach: 1.8, damage: 11 }), A({ id: 'lunge', kind: 'melee', windupSec: 0.7, reach: 3.2, minDist: 2, damage: 14, knockback: 1 })], kit: { build: 0, scale: 1, hat: 'hood', coat: 'light', prop: 'cutlass', mask: true } },
  stalker: { id: 'stalker', name: 'Stalker', hp: 45, armor: 0, poise: 3, moveSpeed: 2.4, chaseSpeed: 5, perception: P(18, 12, 0.4, 2.6), blockChance: 0, evadeChance: 0.3, preferredDist: 0, flanks: true, callRadius: 0, retreatHpFrac: 0.4, shielded: false, lootTable: 'enemy.mire_stalker', xpTier: 2,
    attacks: [A({ id: 'ambush_stab', kind: 'melee', windupSec: 0.4, reach: 1.5, damage: 16, staggerPower: 1 })], kit: { build: 0, scale: 0.97, hat: 'hood', coat: 'light', prop: 'dagger', mask: true } },
  ranged: { id: 'ranged', name: 'Ranged Pirate', hp: 40, armor: 0, poise: 3, moveSpeed: 1.8, chaseSpeed: 3, perception: P(22, 14, 0.7), blockChance: 0, evadeChance: 0.15, preferredDist: 10, flanks: false, callRadius: 10, retreatHpFrac: 0.3, shielded: false, lootTable: 'enemy.wreck_raider', xpTier: 2,
    attacks: [A({ id: 'pistol_shot', kind: 'ranged', windupSec: 0.9, activeSec: 0.1, recoverSec: 1.4, reach: 18, minDist: 4, maxDist: 18, halfArc: 0.08, damage: 12, staggerPower: 2, knockback: 0.8, parryable: false })], kit: { build: 1, scale: 1, hat: 'tricorn', coat: 'longcoat', prop: 'pistol', mask: false } },
  brute: { id: 'brute', name: 'Brute', hp: 180, armor: 0.25, poise: 14, moveSpeed: 1.2, chaseSpeed: 2.4, perception: P(10, 8, 1.0, 2), blockChance: 0, evadeChance: 0, preferredDist: 0, flanks: false, callRadius: 0, retreatHpFrac: 0, shielded: false, lootTable: 'enemy.brute', xpTier: 3,
    attacks: [A({ id: 'overhead', kind: 'melee', windupSec: 1.2, activeSec: 0.25, recoverSec: 1.2, reach: 2.4, halfArc: 0.9, damage: 28, staggerPower: 10, knockback: 2.5, parryable: false }), A({ id: 'sweep', kind: 'melee', windupSec: 0.9, recoverSec: 1, reach: 2.6, halfArc: 1.3, damage: 18, staggerPower: 6, knockback: 1.5 })], kit: { build: 2, scale: 1.25, hat: 'none', coat: 'armor', prop: 'hammer', mask: false } },
  sentinel: { id: 'sentinel', name: 'Sentinel', hp: 120, armor: 0.5, poise: 12, moveSpeed: 1.1, chaseSpeed: 2.2, perception: P(14, 6, 1.0, 1.6), blockChance: 0.5, evadeChance: 0, preferredDist: 0, flanks: false, callRadius: 6, retreatHpFrac: 0, shielded: true, lootTable: 'enemy.sentinel', xpTier: 3,
    attacks: [A({ id: 'shield_bash', kind: 'melee', windupSec: 0.8, reach: 1.9, damage: 14, staggerPower: 8, knockback: 2 })], kit: { build: 2, scale: 1.15, hat: 'helm', coat: 'armor', prop: 'cutlass', mask: false } },
  beast: { id: 'beast', name: 'Beast', hp: 50, armor: 0, poise: 5, moveSpeed: 2.6, chaseSpeed: 5.5, perception: P(16, 14, 0.3, 3), blockChance: 0, evadeChance: 0.2, preferredDist: 0, flanks: true, callRadius: 12, retreatHpFrac: 0.2, shielded: false, lootTable: 'enemy.beast', xpTier: 1,
    attacks: [A({ id: 'bite', kind: 'melee', windupSec: 0.4, reach: 1.4, damage: 9 }), A({ id: 'pounce', kind: 'pounce', windupSec: 0.8, activeSec: 0.4, reach: 5, minDist: 3, damage: 15, staggerPower: 5, knockback: 1.5 })], kit: { build: 1, scale: 0.9, hat: 'none', coat: 'hide', prop: 'none', mask: false } },
  elite: { id: 'elite', name: 'Champion', hp: 240, armor: 0.3, poise: 16, moveSpeed: 2, chaseSpeed: 4, perception: P(18, 12, 0.5, 2.4), blockChance: 0.3, evadeChance: 0.2, preferredDist: 0, flanks: false, callRadius: 14, retreatHpFrac: 0, shielded: false, lootTable: 'enemy.elite', xpTier: 3,
    attacks: [A({ id: 'combo_a', kind: 'melee', windupSec: 0.5, reach: 2, damage: 14 }), A({ id: 'rend', kind: 'melee', windupSec: 1.1, recoverSec: 1, reach: 2.4, halfArc: 1, damage: 30, staggerPower: 10, knockback: 2, parryable: false }), A({ id: 'dash', kind: 'charge', windupSec: 0.9, activeSec: 0.5, reach: 6, minDist: 4, damage: 18, staggerPower: 6, knockback: 2 })], kit: { build: 2, scale: 1.15, hat: 'tricorn', coat: 'longcoat', prop: 'cutlass', mask: false } },
  // Wildlife. Separate from the decorative island animals (fauna.ts): these have health, a perception cone and bite back.
  snake: { id: 'snake', name: 'Cave Snake', hp: 14, armor: 0, poise: 1, moveSpeed: 0.9, chaseSpeed: 3, perception: P(6, 5, 0.35, 2.4, 4), blockChance: 0, evadeChance: 0, preferredDist: 0, flanks: false, callRadius: 0, retreatHpFrac: 0, shielded: false, lootTable: 'enemy.snake',
    attacks: [A({ id: 'strike', kind: 'melee', windupSec: 0.4, recoverSec: 0.9, reach: 1.2, halfArc: 0.5, damage: 7, staggerPower: 1, knockback: 0.2 })], kit: { build: 0, scale: 0.6, hat: 'none', coat: 'shirt', prop: 'none', mask: false, animal: 'snake' }, xpTier: 1 },
  boar: { id: 'boar', name: 'Wild Boar', hp: 38, armor: 0, poise: 4, moveSpeed: 1.1, chaseSpeed: 4.6, perception: P(5, 6, 0.6, 2.2, 5), blockChance: 0, evadeChance: 0, preferredDist: 0, flanks: false, callRadius: 0, retreatHpFrac: 0, shielded: false, lootTable: 'enemy.boar',
    attacks: [A({ id: 'gore', kind: 'melee', windupSec: 0.6, recoverSec: 1, reach: 1.5, halfArc: 0.6, damage: 10, staggerPower: 4, knockback: 1.2 })], kit: { build: 1, scale: 0.8, hat: 'none', coat: 'shirt', prop: 'none', mask: false, animal: 'boar' }, xpTier: 1 },
};

export const getEnemy = (id: EnemyArchetypeId): EnemyDef | undefined => ENEMIES[id];
/** Per-island tuning: shallow-merge numeric overrides onto an archetype (id kept). */
export function enemyVariant(id: EnemyArchetypeId, o: Partial<Pick<EnemyDef, 'hp' | 'armor' | 'poise' | 'moveSpeed' | 'chaseSpeed' | 'lootTable' | 'callRadius'>> & { perception?: Partial<Perception> }): EnemyDef {
  const b = ENEMIES[id]; if (!b) throw new RangeError(`unknown archetype ${id}`);
  const { perception, ...rest } = o;
  return { ...b, ...rest, perception: { ...b.perception, ...perception } };
}

export function validateEnemy(e: EnemyDef): string[] {
  const x: string[] = [];
  const fin = (k: string, v: number, min = 0) => { if (!Number.isFinite(v) || v < min) x.push(`${e.id}.${k} must be finite and >= ${min}`); };
  fin('hp', e.hp, 1); fin('poise', e.poise); fin('moveSpeed', e.moveSpeed, 0.1); fin('chaseSpeed', e.chaseSpeed, 0.1);
  if (!(e.armor >= 0 && e.armor <= 0.9)) x.push(`${e.id}.armor must be 0..0.9`);
  fin('perception.sightRange', e.perception.sightRange, 1); fin('perception.hearRange', e.perception.hearRange, 0); fin('perception.reactSec', e.perception.reactSec);
  if (e.attacks.length === 0) x.push(`${e.id}: needs at least one attack`);
  for (const a of e.attacks) {
    for (const k of ['windupSec', 'activeSec', 'recoverSec', 'reach', 'damage', 'staggerPower', 'knockback', 'minDist', 'maxDist'] as const) fin(`${a.id}.${k}`, a[k]);
    if (a.windupSec < 0.3) x.push(`${e.id}.${a.id}: windup < 0.3s is unreadable`);
    if (a.maxDist < a.minDist) x.push(`${e.id}.${a.id}: maxDist < minDist`);
    if (a.damage >= 25 && a.windupSec < 1) x.push(`${e.id}.${a.id}: heavy hit (>=25) needs windup >= 1s`);
  }
  if (!/^[a-z_]+\.[a-z_]+$/.test(e.lootTable)) x.push(`${e.id}.lootTable must look like scope.name`);
  return x;
}
export function validateEnemyTable(t: Readonly<Record<EnemyArchetypeId, EnemyDef>> = ENEMIES): string[] {
  const x: string[] = [];
  for (const id of ENEMY_ARCHETYPES) { if (!t[id]) x.push(`missing archetype ${id}`); else if (t[id].id !== id) x.push(`${id}: id mismatch`); }
  for (const e of Object.values(t)) x.push(...validateEnemy(e));
  return x;
}
export type { ItemId };
