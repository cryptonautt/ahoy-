// Pure, deterministic combat rules (house pattern: constants + step functions + RangeError validation; the host
// supplies authoritative inputs). The server runs these; the client may run the same code to predict.
import type { WeaponDef } from './weapons.js';
import type { Vec2 } from '../types.js';
import type { EnemyAttack, EnemyDef } from './enemies.js';

export const COMBAT = {
  staminaMax: 100, staminaRegenPerSec: 22, staminaRegenDelaySec: 0.8,
  /** After a stagger ends the target cannot be staggered again for this long (no chain-stagger loops). */
  staggerSec: 0.55, staggerImmuneSec: 1.2,
  /** Stagger durations scale with how far power exceeds poise, capped. */
  maxStaggerSec: 1.2,
  guardFrontalHalfArc: Math.PI / 2.2,
  /** Guard breaks when stamina can't pay: the hit lands at this fraction and the guarder is staggered. */
  guardBreakDamageFrac: 0.6,
  /** Hits on a parried attacker open a stagger of this length, ignoring its poise. */
  parryStaggerSec: 1.1,
  flankHalfArc: Math.PI / 3, // behind = within this of the target's back
  hurtInvulnSec: 0.25, defaultRespawnImmuneSec: 2,
  statusTickSec: 0.5,
} as const;

/**
 * TESTING-PHASE DIAL: every ENEMY attack or boss strike that hurts a player is multiplied by this (1 = full strength, 0.5 = half).
 * Applied in exactly two server places: CombatSystem.enemyStrike (ordinary enemies, after COMBAT_SERVER.playerDamageScale) and the
 * IslandMod RuntimeHost.damage wiring for `boss:*` sources (Wreck Captain, Blackwing Empress, Gorgath, Gorrak). Environmental hazards
 * (dps zones: gas, cold, fire) are not enemies and are never scaled.
 */
export const ENEMY_DAMAGE_SCALE = 0.5;
/** Scale one enemy hit for a player: rounded to 0.1, never below 1 for a hit that does any damage at all (0 stays 0). */
export function scaleEnemyDamage(amount: number, scale: number = ENEMY_DAMAGE_SCALE): number {
  if (!(amount > 0)) return 0;
  return Math.max(1, Math.round(amount * scale * 10) / 10);
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
const angDiff = (a: number, b: number) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
/** Heading convention: 0 = +Z, positive toward +X (matches characters). */
export const bearing = (from: Vec2, to: Vec2) => Math.atan2(to.x - from.x, to.z - from.z);
function nn(v: number, label: string) { if (!Number.isFinite(v) || v < 0) throw new RangeError(`${label} must be finite and nonnegative`); }
export type Rng = () => number;
/** Small deterministic PRNG (mulberry32) so server and tests agree. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ───────── stamina ─────────
export interface Stamina { value: number; max: number; regenDelayLeft: number }
export const newStamina = (max: number = COMBAT.staminaMax): Stamina => ({ value: max, max, regenDelayLeft: 0 });
export function spendStamina(s: Stamina, cost: number): boolean {
  nn(cost, 'cost');
  if (s.value < cost) return false;
  s.value -= cost; s.regenDelayLeft = COMBAT.staminaRegenDelaySec; return true;
}
export function stepStamina(s: Stamina, dt: number): void {
  nn(dt, 'dt');
  s.regenDelayLeft = Math.max(0, s.regenDelayLeft - dt);
  if (s.regenDelayLeft <= 0) s.value = Math.min(s.max, s.value + COMBAT.staminaRegenPerSec * dt);
}

// ───────── status effects ─────────
export interface StatusInstance { kind: 'bleed' | 'venom' | 'flame'; dps: number; remainingSec: number; stacks: number }
/** Applies/refreshes a status; same-kind stacks up to maxStacks (bleed/flame refresh duration, venom stacks). */
export function applyStatus(list: StatusInstance[], w: WeaponDef): void {
  const s = w.status; if (!s) return;
  const cur = list.find((x) => x.kind === s.kind);
  if (cur) { cur.stacks = Math.min(s.maxStacks, cur.stacks + 1); cur.remainingSec = s.durationSec; cur.dps = s.dps; }
  else list.push({ kind: s.kind, dps: s.dps, remainingSec: s.durationSec, stacks: 1 });
}
/** Returns damage dealt this step; expired entries are removed. */
export function stepStatuses(list: StatusInstance[], dt: number): number {
  nn(dt, 'dt'); let dmg = 0;
  for (const s of list) { const t = Math.min(dt, s.remainingSec); dmg += s.dps * s.stacks * t; s.remainingSec -= dt; }
  for (let i = list.length - 1; i >= 0; i--) if (list[i].remainingSec <= 0) list.splice(i, 1);
  return dmg;
}

// ───────── defender model (players and enemies) ─────────
export interface Defender {
  hp: number; maxHp: number; armor: number; poise: number;
  pos: Vec2; heading: number;
  guarding: boolean; guardAge: number; stamina: Stamina;
  staggerLeft: number; staggerImmuneLeft: number; invulnLeft: number;
  /** Not aware of the attacker (backstab / unaware multiplier). */
  unaware: boolean; shielded: boolean;
  statuses: StatusInstance[];
}
export function newDefender(o: Partial<Defender> & { maxHp: number }): Defender {
  return { hp: o.maxHp, armor: 0, poise: 4, pos: { x: 0, z: 0 }, heading: 0, guarding: false, guardAge: 0, stamina: newStamina(), staggerLeft: 0, staggerImmuneLeft: 0, invulnLeft: 0, unaware: false, shielded: false, statuses: [], ...o };
}
export function stepDefender(d: Defender, dt: number): number {
  nn(dt, 'dt');
  d.staggerLeft = Math.max(0, d.staggerLeft - dt);
  d.staggerImmuneLeft = Math.max(0, d.staggerImmuneLeft - dt);
  d.invulnLeft = Math.max(0, d.invulnLeft - dt);
  if (d.guarding) d.guardAge += dt;
  stepStamina(d.stamina, dt);
  const dot = stepStatuses(d.statuses, dt);
  d.hp = Math.max(0, d.hp - dot);
  return dot;
}
export function setGuard(d: Defender, on: boolean): void {
  if (on && !d.guarding) { d.guarding = true; d.guardAge = 0; }
  if (!on) { d.guarding = false; d.guardAge = 0; }
}

// ───────── hit resolution ─────────
export interface HitInput {
  damage: number; staggerPower: number; knockback: number;
  armorPierce: number; critChance: number; critMult: number; flankMult: number; unawareMult: number;
  parryable: boolean; /** Attacker's position & heading for facing checks. */ from: Vec2;
  /** Riposte multiplier applied when this hit follows a successful parry. */ riposteMult?: number;
  /** Piercing/shrapnel ammo ignores the sentinel shield. */ ignoresShield?: boolean;
  status?: WeaponDef | null;
}
export interface HitResult {
  hit: boolean; damage: number; crit: boolean; blocked: boolean; parried: boolean; guardBroken: boolean;
  staggered: boolean; staggerSec: number; knockback: number; killed: boolean;
}
const MISS: HitResult = { hit: false, damage: 0, crit: false, blocked: false, parried: false, guardBroken: false, staggered: false, staggerSec: 0, knockback: 0, killed: false };

/** Is `from` in front of the defender (within the guard arc)? */
export function isFrontal(d: Pick<Defender, 'pos' | 'heading'>, from: Vec2, halfArc: number = COMBAT.guardFrontalHalfArc): boolean {
  return Math.abs(angDiff(bearing(d.pos, from), d.heading)) <= halfArc;
}
export function isFlank(d: Pick<Defender, 'pos' | 'heading'>, from: Vec2): boolean {
  return Math.abs(angDiff(bearing(from, d.pos), d.heading)) <= COMBAT.flankHalfArc; // attacker looks the same way the target faces = behind
}

/**
 * Resolve one hit against a defender, mutating it. blockCost = stamina to absorb (weapon.blockStaminaCost or a
 * default). The caller supplies the rng so results are reproducible.
 */
export function resolveHit(target: Defender, h: HitInput, rng: Rng, blockCost = 12, parryWindowSec = 0.15): HitResult {
  nn(h.damage, 'damage');
  if (target.hp <= 0 || target.invulnLeft > 0) return { ...MISS };
  const frontal = isFrontal(target, h.from);
  // Guard / parry
  if (target.guarding && frontal) {
    if (target.guardAge <= parryWindowSec && h.parryable) {
      target.invulnLeft = COMBAT.hurtInvulnSec;
      return { ...MISS, hit: true, parried: true, blocked: true };
    }
    if (spendStamina(target.stamina, blockCost)) return { ...MISS, hit: true, blocked: true };
    // guard broken: reduced damage + stagger
    const dmg = h.damage * COMBAT.guardBreakDamageFrac * (1 - target.armor);
    target.hp = Math.max(0, target.hp - dmg); setGuard(target, false);
    const r = applyStagger(target, COMBAT.staggerSec);
    return { hit: true, damage: dmg, crit: false, blocked: false, parried: false, guardBroken: true, staggered: r > 0, staggerSec: r, knockback: h.knockback * 0.5, killed: target.hp <= 0 };
  }
  // Shield blocks non-piercing frontal hits entirely on shielded enemies
  if (target.shielded && frontal && !h.ignoresShield) return { ...MISS, hit: true, blocked: true };

  let mult = 1;
  if (isFlank(target, h.from)) mult *= h.flankMult;
  if (target.unaware) mult *= h.unawareMult;
  if (h.riposteMult) mult *= h.riposteMult;
  const crit = rng() < h.critChance;
  if (crit) mult *= h.critMult;
  const eff = Math.max(0, target.armor * (1 - h.armorPierce));
  const dmg = h.damage * mult * (1 - eff);
  target.hp = Math.max(0, target.hp - dmg);
  target.unaware = false;
  let staggerSec = 0;
  const power = h.staggerPower * (crit ? 1.25 : 1);
  if (target.hp > 0 && power >= target.poise) {
    staggerSec = applyStagger(target, Math.min(COMBAT.maxStaggerSec, COMBAT.staggerSec * (power / Math.max(1, target.poise))));
  }
  return { hit: true, damage: dmg, crit, blocked: false, parried: false, guardBroken: false, staggered: staggerSec > 0, staggerSec, knockback: h.knockback, killed: target.hp <= 0 };
}
/** Applies stagger unless immune; sets the post-stagger immunity so chains can't lock a target. Returns seconds applied. */
export function applyStagger(d: Defender, sec: number): number {
  if (d.staggerImmuneLeft > 0 || d.staggerLeft > 0) return 0;
  d.staggerLeft = sec; d.staggerImmuneLeft = sec + COMBAT.staggerImmuneSec; return sec;
}
/** A parry staggers the attacker regardless of poise (still respects immunity). */
export function parryStagger(attacker: Defender): number { return applyStagger(attacker, COMBAT.parryStaggerSec); }

/** Builds HitInput from a weapon swing. comboIndex is 0-based; the last combo step is the finisher. */
export function weaponHit(w: WeaponDef, from: Vec2, comboIndex: number, opts: { riposte?: boolean; ammo?: 'standard' | 'piercing' | 'shrapnel' } = {}): HitInput {
  const finisher = w.kind === 'melee' && w.comboLength > 1 && comboIndex >= w.comboLength - 1;
  const piercing = opts.ammo === 'piercing';
  return {
    damage: w.damage * (finisher ? w.finisherMult : 1), staggerPower: w.stagger * (finisher ? 1.5 : 1), knockback: w.knockback * (finisher ? 1.5 : 1),
    armorPierce: Math.max(w.armorPierce, piercing ? 0.8 : 0), critChance: w.critChance, critMult: w.critMult, flankMult: w.flankMult, unawareMult: w.unawareMult,
    parryable: true, from, riposteMult: opts.riposte ? w.riposteMult : undefined, ignoresShield: piercing,
  };
}
/** Is `target` inside a melee swing? Distance to hit radius + cone check. */
export function inMeleeArc(w: WeaponDef, attacker: Vec2, heading: number, target: Vec2, targetRadius = 0.4): boolean {
  if (dist(attacker, target) > w.reach + targetRadius) return false;
  return Math.abs(angDiff(bearing(attacker, target), heading)) <= w.arc / 2;
}
/** Enemy attack cone check (hitboxes match the telegraphed reach/arc). */
export function inEnemyAttack(a: EnemyAttack, attacker: Vec2, heading: number, target: Vec2, targetRadius = 0.4): boolean {
  if (dist(attacker, target) > a.reach + targetRadius) return false;
  return Math.abs(angDiff(bearing(attacker, target), heading)) <= a.halfArc;
}

// ───────── player weapon state ─────────
export interface WeaponState {
  weaponId: string; mag: number; reserve: number;
  cooldownLeft: number; reloadLeft: number; recoveryLeft: number;
  combo: number; comboLeft: number;
}
export const newWeaponState = (w: WeaponDef, reserve = 0): WeaponState => ({ weaponId: w.id, mag: w.magazine, reserve, cooldownLeft: 0, reloadLeft: 0, recoveryLeft: 0, combo: 0, comboLeft: 0 });
export function stepWeapon(s: WeaponState, w: WeaponDef, dt: number): void {
  nn(dt, 'dt');
  s.cooldownLeft = Math.max(0, s.cooldownLeft - dt);
  s.recoveryLeft = Math.max(0, s.recoveryLeft - dt);
  if (s.comboLeft > 0) { s.comboLeft -= dt; if (s.comboLeft <= 0) { s.comboLeft = 0; s.combo = 0; } }
  if (s.reloadLeft > 0) {
    s.reloadLeft -= dt;
    if (s.reloadLeft <= 0) { s.reloadLeft = 0; const take = Math.min(w.magazine - s.mag, s.reserve); s.mag += take; s.reserve -= take; }
  }
}
export type AttackDenied = 'cooldown' | 'stamina' | 'reloading' | 'empty' | 'recovering' | 'staggered' | 'dead';
export type AttackStart = { ok: true; comboIndex: number } | { ok: false; reason: AttackDenied };
/** Validates and starts a swing/shot (server-side authority). Mutates state/stamina only when it succeeds. */
export function tryAttack(s: WeaponState, w: WeaponDef, self: Defender): AttackStart {
  if (self.hp <= 0) return { ok: false, reason: 'dead' };
  if (self.staggerLeft > 0) return { ok: false, reason: 'staggered' };
  if (s.reloadLeft > 0) return { ok: false, reason: 'reloading' };
  if (s.recoveryLeft > 0) return { ok: false, reason: 'recovering' };
  if (s.cooldownLeft > 0) return { ok: false, reason: 'cooldown' };
  if (w.kind === 'ranged' && s.mag <= 0) return { ok: false, reason: 'empty' };
  if (w.staminaCost > 0 && !spendStamina(self.stamina, w.staminaCost)) return { ok: false, reason: 'stamina' };
  const comboIndex = w.kind === 'melee' ? Math.min(s.combo, w.comboLength - 1) : 0;
  s.cooldownLeft = w.attackInterval;
  if (w.kind === 'ranged') { s.mag -= 1; s.recoveryLeft = w.recoverySec; }
  else if (comboIndex >= w.comboLength - 1) { s.combo = 0; s.comboLeft = 0; }
  else { s.combo = comboIndex + 1; s.comboLeft = w.comboWindowSec + w.attackInterval; }
  setGuard(self, false);
  return { ok: true, comboIndex };
}
export function tryReload(s: WeaponState, w: WeaponDef, self: Defender): boolean {
  if (w.kind !== 'ranged' || self.hp <= 0 || s.reloadLeft > 0 || s.mag >= w.magazine || s.reserve <= 0) return false;
  s.reloadLeft = w.reloadSec; setGuard(self, false); return true;
}
/** Raising guard needs a guard-capable weapon. Returns whether guard is now up. */
export function tryGuard(w: WeaponDef, self: Defender, on: boolean): boolean {
  if (on && (w.blockStaminaCost <= 0 || self.hp <= 0 || self.staggerLeft > 0 || self.stamina.value <= 0)) return false;
  setGuard(self, on); return on;
}

// ───────── enemy AI ─────────
export type AiState = 'idle' | 'investigate' | 'alert' | 'approach' | 'attack' | 'block' | 'reposition' | 'stagger' | 'retreat' | 'return' | 'dead';
export type AttackPhase = 'windup' | 'active' | 'recover';
export interface EnemyAi {
  state: AiState; timer: number; home: Vec2; pos: Vec2; heading: number;
  /** Last known target position (sight or noise). */
  lastKnown: Vec2 | null; lostSec: number;
  attack: EnemyAttack | null; phase: AttackPhase; phaseLeft: number; hitDone: boolean;
  strafeDir: 1 | -1; decisionLeft: number; wasStaggered: boolean;
}
export const newEnemyAi = (home: Vec2, heading = 0): EnemyAi => ({ state: 'idle', timer: 0, home: { ...home }, pos: { ...home }, heading, lastKnown: null, lostSec: 0, attack: null, phase: 'windup', phaseLeft: 0, hitDone: false, strafeDir: 1, decisionLeft: 0, wasStaggered: false });
export interface AiPerceptionInput {
  /** Target position or null if none. `occluded` comes from the host's line-of-sight test (walls block detection). */
  target: Vec2 | null; occluded: boolean;
  /** Noise events this step (positions) with their audible radius pre-applied by the host. */
  noises: readonly Vec2[];
  /** Another ally raised the alarm this step. */
  allyAlert?: Vec2 | null;
}
export interface AiEvents { startedAttack?: EnemyAttack; strike?: EnemyAttack; calledAllies?: Vec2; died?: boolean }

/** True if the target is seen: in range, in the FOV cone and not occluded. */
export function canSee(def: EnemyDef, ai: Pick<EnemyAi, 'pos' | 'heading'> & { state?: AiState }, target: Vec2, occluded: boolean): boolean {
  if (occluded) return false;
  const d = dist(ai.pos, target);
  // Ambush predators (def.pursue) wake at sightRange but, once engaged, keep the target in view out to keepRange.
  const engaged = ai.state === 'approach' || ai.state === 'reposition' || ai.state === 'attack' || ai.state === 'block';
  if (d > (def.pursue && engaged ? Math.max(def.pursue.keepRange, def.perception.sightRange) : def.perception.sightRange)) return false;
  if (d < 1.5) return true; // very close always noticed
  return Math.abs(angDiff(bearing(ai.pos, target), ai.heading)) <= def.perception.fov / 2;
}
function face(ai: EnemyAi, to: Vec2, dt: number, turnRate = 6) {
  const d = angDiff(bearing(ai.pos, to), ai.heading);
  ai.heading += Math.max(-turnRate * dt, Math.min(turnRate * dt, d));
}
function moveToward(ai: EnemyAi, to: Vec2, speed: number, dt: number, stopAt = 0) {
  const d = dist(ai.pos, to); if (d <= stopAt) return;
  const step = Math.min(speed * dt, d - stopAt);
  ai.pos.x += ((to.x - ai.pos.x) / d) * step; ai.pos.z += ((to.z - ai.pos.z) / d) * step;
}
function pickAttack(def: EnemyDef, d: number, rng: Rng): EnemyAttack | null {
  const ok = def.attacks.filter((a) => d >= a.minDist && d <= a.maxDist);
  if (!ok.length) return null;
  // Optional `weight`s (default 1) bias the pick; without any weight the draw is the original uniform one (same rng stream).
  if (ok.some((a) => a.weight !== undefined)) {
    const total = ok.reduce((n, a) => n + (a.weight ?? 1), 0); let r = rng() * total;
    for (const a of ok) { r -= a.weight ?? 1; if (r < 0) return a; }
    return ok[ok.length - 1];
  }
  return ok[Math.floor(rng() * ok.length) % ok.length];
}

/**
 * Advance an enemy one step. `self` carries hp/stagger (shared Defender model). Telegraphs are the `windup` phase of
 * `attack`; the strike event fires once on entering `active` so the host can test inEnemyAttack against the
 * target's position at that instant (hitbox == visible attack).
 */
export function stepEnemy(ai: EnemyAi, def: EnemyDef, self: Defender, dt: number, p: AiPerceptionInput, rng: Rng): AiEvents {
  nn(dt, 'dt');
  const ev: AiEvents = {};
  self.pos = ai.pos; self.heading = ai.heading; // keep the defender mirror in sync
  if (self.hp <= 0) { if (ai.state !== 'dead') { ai.state = 'dead'; ev.died = true; } return ev; }
  ai.timer += dt;
  // Stagger interrupts everything (attacks are cancelled) and never chains (see applyStagger).
  if (self.staggerLeft > 0) {
    if (ai.state !== 'stagger') { ai.state = 'stagger'; ai.attack = null; ai.timer = 0; }
    ai.wasStaggered = true; return ev;
  }
  if (ai.state === 'stagger') { ai.state = 'reposition'; ai.timer = 0; ai.decisionLeft = 0.4; }

  const seen = !!p.target && canSee(def, ai, p.target, p.occluded);
  const heard = !!p.target && p.noises.length > 0;
  if (seen) { ai.lastKnown = { ...p.target! }; ai.lostSec = 0; self.unaware = false; }
  else if (ai.state !== 'idle' && ai.state !== 'return') ai.lostSec += dt;
  const dTarget = p.target ? dist(ai.pos, p.target) : Infinity;

  switch (ai.state) {
    case 'idle': {
      self.unaware = true;
      if (seen) { ai.state = 'alert'; ai.timer = 0; if (def.callRadius > 0) ev.calledAllies = { ...ai.pos }; }
      else if (p.allyAlert) { ai.lastKnown = { ...p.allyAlert }; ai.state = 'investigate'; ai.timer = 0; }
      else if (heard) { ai.lastKnown = { ...p.noises[0] }; ai.state = 'investigate'; ai.timer = 0; }
      break;
    }
    case 'investigate': {
      self.unaware = true;
      if (seen) { ai.state = 'alert'; ai.timer = 0; if (def.callRadius > 0) ev.calledAllies = { ...ai.pos }; break; }
      if (ai.lastKnown) { face(ai, ai.lastKnown, dt); moveToward(ai, ai.lastKnown, def.moveSpeed, dt, 1); }
      if (ai.timer > def.perception.loseSec) { ai.state = 'return'; ai.timer = 0; ai.lastKnown = null; }
      break;
    }
    case 'alert': {
      if (ai.lastKnown) face(ai, ai.lastKnown, dt);
      if (ai.timer >= def.perception.reactSec) { ai.state = 'approach'; ai.timer = 0; }
      break;
    }
    case 'approach': case 'reposition': case 'block': {
      if (!seen && ai.lostSec > def.perception.loseSec) { ai.state = 'return'; ai.timer = 0; ai.lastKnown = null; break; }
      if (def.pursue && dTarget > def.pursue.giveUpRange) { ai.state = 'return'; ai.timer = 0; ai.lastKnown = null; break; }   // too far: give up and go back to rest
      if (def.retreatHpFrac > 0 && self.hp / self.maxHp < def.retreatHpFrac) { ai.state = 'retreat'; ai.timer = 0; setGuard(self, false); break; }
      const tgt = seen && p.target ? p.target : ai.lastKnown;
      if (!tgt) { ai.state = 'return'; break; }
      face(ai, tgt, dt);
      const d = dist(ai.pos, tgt);
      ai.decisionLeft -= dt;
      if (ai.state === 'block') { if (ai.decisionLeft <= 0) { setGuard(self, false); ai.state = 'approach'; } break; }
      if (seen && ai.decisionLeft <= 0) {
        ai.decisionLeft = 0.5;
        const roll = rng();
        if (def.blockChance > 0 && roll < def.blockChance * 0.4) { ai.state = 'block'; ai.decisionLeft = 0.6; setGuard(self, true); break; }
        const atk = pickAttack(def, d, rng);
        if (atk && (def.preferredDist === 0 || d >= atk.minDist)) {
          ai.attack = atk; ai.state = 'attack'; ai.phase = 'windup'; ai.phaseLeft = atk.windupSec; ai.hitDone = false; ai.timer = 0;
          ev.startedAttack = atk; break;
        }
        if (rng() < 0.5) ai.strafeDir = ai.strafeDir === 1 ? -1 : 1;
      }
      if (def.preferredDist > 0) {
        // keep distance, strafe
        if (d < def.preferredDist - 1.5) moveToward(ai, { x: ai.pos.x - (tgt.x - ai.pos.x), z: ai.pos.z - (tgt.z - ai.pos.z) }, def.moveSpeed, dt);
        else if (d > def.preferredDist + 2) moveToward(ai, tgt, def.chaseSpeed, dt, def.preferredDist);
        else { const a = bearing(ai.pos, tgt) + (Math.PI / 2) * ai.strafeDir; ai.pos.x += Math.sin(a) * def.moveSpeed * 0.6 * dt; ai.pos.z += Math.cos(a) * def.moveSpeed * 0.6 * dt; }
      } else if (def.flanks && d > 2.5) {
        const side = bearing(ai.pos, tgt) + 0.8 * ai.strafeDir; // curve in
        ai.pos.x += Math.sin(side) * def.chaseSpeed * dt; ai.pos.z += Math.cos(side) * def.chaseSpeed * dt;
      } else moveToward(ai, tgt, def.chaseSpeed, dt, Math.max(0.8, Math.min(...def.attacks.map((a) => a.reach)) * 0.6));
      break;
    }
    case 'attack': {
      const a = ai.attack!;
      if (ai.phase === 'windup' && p.target) face(ai, p.target, dt, 2.5); // slow tracking during telegraph, locks on strike
      ai.phaseLeft -= dt;
      if (a.kind === 'pounce' || a.kind === 'charge') {
        if (ai.phase === 'active') { const dir = ai.heading; const sp = a.reach / Math.max(0.1, a.activeSec); ai.pos.x += Math.sin(dir) * sp * dt; ai.pos.z += Math.cos(dir) * sp * dt; }
      }
      if (ai.phaseLeft <= 0) {
        if (ai.phase === 'windup') { ai.phase = 'active'; ai.phaseLeft = a.activeSec; ai.hitDone = false; ev.strike = a; ai.hitDone = true; }
        else if (ai.phase === 'active') {
          // Combo: the target is still in reach of the follow-up, so swing again at once (the follow-up has its own readable windup).
          const next = a.chain && p.target && dTarget <= a.chain.within ? def.attacks.find((x) => x.id === a.chain!.id) : undefined;
          if (next) { ai.attack = next; ai.phase = 'windup'; ai.phaseLeft = next.windupSec; ai.hitDone = false; ev.startedAttack = next; }
          else { ai.phase = 'recover'; ai.phaseLeft = a.recoverSec; }
        }
        else { ai.attack = null; ai.state = 'reposition'; ai.decisionLeft = 0.3; ai.timer = 0; }
      }
      break;
    }
    case 'retreat': {
      const away = p.target ? { x: ai.pos.x - (p.target.x - ai.pos.x), z: ai.pos.z - (p.target.z - ai.pos.z) } : ai.home;
      moveToward(ai, away, def.chaseSpeed, dt);
      if (ai.timer > 3 || dTarget > def.perception.sightRange) { ai.state = 'return'; ai.timer = 0; }
      break;
    }
    case 'return': {
      moveToward(ai, ai.home, def.moveSpeed, dt, 0.3); face(ai, ai.home, dt);
      if (seen) { ai.state = 'alert'; ai.timer = 0; }
      else if (dist(ai.pos, ai.home) <= 0.3) { ai.state = 'idle'; ai.timer = 0; self.hp = Math.min(self.maxHp, self.hp + self.maxHp * 0.25); }
      break;
    }
    case 'dead': break;
  }
  self.pos = ai.pos; self.heading = ai.heading;
  return ev;
}
