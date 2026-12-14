// Goal 5 (spec §18): the Wreck Captain. Data plus a pure, deterministic encounter state machine the server steps.
// Mechanics, not health sponge: telegraphed attacks, a vulnerable recovery window after each, three phases with new attacks,
// arena hazards (collapsing deck), group scaling. The server owns the state and validates all damage.

import type { RewardBundle } from '../mod/contract.js';
import { EMPRESS_ID, EMPRESS_NAME, WHISPER_ISLAND_ID } from '../whisper-lair.js';
import { KILLER_CROC_ID, KILLER_CROC_NAME, HUSHWATER_ISLAND_ID } from '../hushwater-lair.js';
import { MOONFANG_ISLAND_ID, MOONFANG_DOWN_FLAG, MOONFANG_ID, MOONFANG_NAME } from '../moonfang-lair.js';
import { KILLER_CROC_DOWN_FLAG } from '../combat/enemies.js';
import { GORILLA_KING_ID, GORILLA_KING_NAME, SALTWICK_ISLAND_ID } from '../saltwick-pit.js';
import { LOOT_BY_ID } from './items.js';

export interface BossAttack {
  id: string;
  /** Warning time before the strike (s): the telegraph the player reads. */
  telegraph: number;
  /** Strike shape: radius around the boss (m) or a cone. */
  radius: number;
  damage: number;
  /** Seconds the boss is stunned/exposed afterwards: the fair damage window. */
  recover: number;
  cue: string;
  /** Floor marks (world positions chosen at telegraph time) instead of a burst around the boss. `radius` is then the mark radius. */
  marks?: {
    /** 'lock' = one mark per nearest player (extras scatter near the first), 'ring' = a ring round one target player. */
    kind: 'lock' | 'ring' | 'crack'; count: number;
    /** Crack only: how many lines run from the boss to the nearest players (default 2, at most 2). 1 = one long line to the nearest player. */
    lines?: number;
    /** Ring only: distance of the marks from the target (m). The ring's own centre is safe. */
    ringRadius?: number;
  };
  /** Combo: when this attack's strike lands the boss goes straight into attack `chain` (its own telegraph, no recovery in between). */
  chain?: string;
  /** Mark attacks only: players hit are thrown this many metres away from the boss (the server moves them; see LairEncounter). */
  knockback?: number;
  /** Mark attacks only: a second burst of `radius` m round the LAST mark (a leaping slam's landing), `damage` to anyone inside it. */
  landing?: { radius: number; damage: number };
}
export interface BossPhase { id: number; /** Enters when hp fraction <= this. */ below: number; attacks: string[]; cue: string }

/** A floor position (world / interior metres) a boss attack lands on. */
export interface BossMark { x: number; z: number }
/** Everything the encounter needs about the boss's surroundings when it picks an attack. Optional: without it marks fall back to the centre. */
export interface BossCtx {
  /** Where the boss stands (his LIVE position; the arena centre for a boss that never moves). */ centre: BossMark;
  /** Players the boss may target (already filtered to those in the fight). */ players: readonly BossMark[];
  rng?: () => number;
}
/** Data shape of an island boss. BOSS_WRECK_CAPTAIN and BOSS_BLACKWING_EMPRESS both satisfy it. */
export interface BossDef {
  id: string; name: string; island: string; zone?: string;
  hp: number; hpPerExtraPlayer: number; exposedMult: number;
  intro: string; defeat: string;
  attacks: Readonly<Record<string, BossAttack>>;
  phases: readonly BossPhase[];
  phaseStagger: number;
  /** Optional eruption: when the fight wakes the boss is untargetable and silent for `sec` seconds (mode 'rising'), then roars (a 'phase' event with `roar`) and the fight begins. */
  rise?: { sec: number; roar: string };
  /** Optional hit radius (m) of a huge body: melee and shots reach him this far beyond his centre (default 0.4 / 2). */
  bodyRadius?: number;
  /** Optional walking: the boss paces toward the nearest target between attacks (see stepBossMove). Absent = stands still (the Wreck Captain). */
  move?: {
    /** Base speed (m/s). */ speed: number;
    /** Speed multiplier per phase (index 0 = phase 1; missing = 1). */ phaseMult?: readonly number[];
    /** He stops walking once his centre is this close to the nearest target (m). Must be < `reach` and >= bodyRadius + 0.5. */ preferred: number;
  };
  /** Id of the unique ranged skill (a mark attack, so it lands at players' spots anywhere in the arena). Used when the nearest target is beyond `reach`. */
  ranged?: string;
  /** Distance (m, centre to centre) beyond which the nearest target counts as out of melee range. */
  reach?: number;
  /** Seconds between ranged skills (default 4). */ rangedCooldown?: number;
  reward: { rewardId: string; lootTable: string; gold?: number; playerFlags: readonly string[]; worldFlags: readonly string[] };
}

export const BOSS_WRECK_CAPTAIN = {
  id: 'boss_wreck_captain',
  name: 'Captain Harrow Gale',
  island: 'sleepers_isle',
  zone: 'sleepers_captains_deck',
  hp: 520,
  /** Extra hp fraction per additional player (multiplayer scaling). */
  hpPerExtraPlayer: 0.6,
  /** A damage multiplier while exposed in the recovery window. */
  exposedMult: 1.5,
  intro: 'A figure rises from the broken stern, cutlass dragging a groove in the deck.',
  defeat: 'The captain drops his blade. The ship groans and goes quiet.',
  attacks: {
    cleave: { id: 'cleave', telegraph: 0.9, radius: 3, damage: 14, recover: 1.4, cue: 'He winds up a wide sweep.' },
    slam: { id: 'slam', telegraph: 1.4, radius: 5, damage: 22, recover: 2.2, cue: 'He lifts the anchor overhead: the deck cracks.' },
    pistol_volley: { id: 'pistol_volley', telegraph: 1.0, radius: 12, damage: 10, recover: 1.2, cue: 'Pistols come up: get behind cover.' },
    tide_surge: { id: 'tide_surge', telegraph: 1.8, radius: 9, damage: 18, recover: 2.6, cue: 'The hold floods: climb the rigging.' },
  } as Record<string, BossAttack>,
  phases: [
    { id: 1, below: 1, attacks: ['cleave', 'slam'], cue: 'Phase 1: the captain fights with blade and anchor.' },
    { id: 2, below: 0.6, attacks: ['cleave', 'pistol_volley', 'slam'], cue: 'Phase 2: he draws his pistols.' },
    { id: 3, below: 0.3, attacks: ['slam', 'tide_surge', 'pistol_volley'], cue: 'Phase 3: the wreck begins to flood.' },
  ] as BossPhase[],
  /** Brief stagger (s) on phase change: the boss cannot attack and takes full damage. */
  phaseStagger: 2,
  reward: {
    rewardId: 'boss:boss_wreck_captain',
    lootTable: 'boss.wreck_captain',
    gold: 250,
    /** Per player (LandProgress.flags): Tier IV forge gates + captain down. */
    playerFlags: ['flag_wreck_captain_down', 'flag_forge_dagger_t4', 'flag_forge_cutlass_t4', 'flag_forge_deagle_t4'],
    /** Island-wide (LandStore.setWorldFlag): the forge ridge gate and wreck vault open for everyone. */
    worldFlags: ['flag_wreck_captain_down'],
  },
} as const;

export type BossMode = 'rising' | 'idle' | 'telegraph' | 'strike' | 'recover' | 'stagger' | 'dead';
export interface BossState {
  hp: number; maxHp: number; phase: number; mode: BossMode; t: number; attack: string | null; pick: number;
  /** The floor marks of the attack being telegraphed / struck (mark attacks only). */
  marks?: BossMark[];
  /** Seconds until the ranged skill may be chosen again (absent = ready). */
  rangedCd?: number;
  /** Facing (rad, 0 = +Z, +toward +X) the current attack was started with. */
  yaw?: number;
}
export type BossEvent =
  | { t: 'telegraph'; attack: string; cue: string; seconds: number; radius: number; /** Boss facing (rad, 0 = +Z, toward +X positive) when the attack starts: toward the nearest target. */ yaw?: number; marks?: BossMark[]; rMark?: number; /** Attacks with a landing burst: where and how big. */ landing?: { x: number; z: number; radius: number }; /** Second half of a combo: follows the previous strike without a pause. */ chained?: boolean }
  | { t: 'strike'; attack: string; radius: number; damage: number; /** Boss facing, same as the telegraph's. */ yaw?: number; marks?: BossMark[]; rMark?: number; /** Players hit are thrown this far (m) away from the boss. */ knock?: number; /** Second burst round the last mark. */ landing?: { x: number; z: number; radius: number; damage: number } }
  | { t: 'phase'; phase: number; cue: string }
  /** Movement sample, sent ~5 Hz while a boss walks or turns (and once with speed 0 when he stops). yaw: 0 = +Z, positive toward +X. speed in m/s. */
  | { t: 'pos'; yaw: number; speed: number }
  | { t: 'defeated'; text: string };

export function createBoss(players: number, def: BossDef = BOSS_WRECK_CAPTAIN): BossState {
  const maxHp = Math.round(def.hp * (1 + def.hpPerExtraPlayer * Math.max(0, players - 1)));
  if (def.rise) return { hp: maxHp, maxHp, phase: 1, mode: 'rising', t: def.rise.sec, attack: null, pick: 0 };
  return { hp: maxHp, maxHp, phase: 1, mode: 'idle', t: 1.5, attack: null, pick: 0 };
}

const phaseFor = (frac: number, def: BossDef = BOSS_WRECK_CAPTAIN): BossPhase => [...def.phases].reverse().find(p => frac <= p.below) ?? def.phases[0];

/** Pick the floor marks of a mark attack from the live player positions (nearest first). Pure; `ctx.rng` makes the scatter reproducible. */
export function pickMarks(a: BossAttack, ctx: BossCtx | undefined, pick: number): BossMark[] {
  const cfg = a.marks!;
  const c = ctx?.centre ?? { x: 0, z: 0 };
  let k = pick * 7 + 1;
  const rng = ctx?.rng ?? (() => { k = (k * 1664525 + 1013904223) >>> 0; return k / 4294967296; });
  const near = [...(ctx?.players ?? [])].sort((p, q) => Math.hypot(p.x - c.x, p.z - c.z) - Math.hypot(q.x - c.x, q.z - c.z));
  if (cfg.kind === 'lock') {
    const out: BossMark[] = [];
    for (let i = 0; i < cfg.count; i++) {
      const p = near[i];
      if (p) { out.push({ x: p.x, z: p.z }); continue; }
      // Fewer players than orbs: the spare orbs fall in a loose ring round the first player (or the centre), never on top of them.
      const base = near[0] ?? c, ang = rng() * Math.PI * 2, d = 2.6 + rng() * 2;
      out.push({ x: base.x + Math.sin(ang) * d, z: base.z + Math.cos(ang) * d });
    }
    return out;
  }
  if (cfg.kind === 'crack') {
    // Cracks run from the boss across the floor to the nearest players (at most two lines), their marks evenly spaced and the last one
    // on the player's spot at telegraph time. Nobody nearby: one crack in a random direction, 3.5 m between marks.
    const lines = Math.max(1, Math.min(near.length, Math.min(2, cfg.lines ?? 2), cfg.count));
    const out: BossMark[] = [];
    for (let l = 0; l < lines; l++) {
      const n = Math.floor(cfg.count / lines) + (l < cfg.count % lines ? 1 : 0);
      const p = near[l];
      const dx = p ? p.x - c.x : 0, dz = p ? p.z - c.z : 0;
      const d = p ? Math.hypot(dx, dz) : 3.5 * n;
      const ang = p && d > 0.001 ? Math.atan2(dx, dz) : rng() * Math.PI * 2;
      for (let i = 1; i <= n; i++) out.push({ x: c.x + Math.sin(ang) * d * (i / n), z: c.z + Math.cos(ang) * d * (i / n) });
    }
    return out;
  }
  const t = near.length ? near[Math.floor(rng() * near.length) % near.length] : c;
  const a0 = rng() * Math.PI * 2, rr = cfg.ringRadius ?? 3.5;
  return Array.from({ length: cfg.count }, (_, i) => ({ x: t.x + Math.sin(a0 + (i / cfg.count) * Math.PI * 2) * rr, z: t.z + Math.cos(a0 + (i / cfg.count) * Math.PI * 2) * rr }));
}

/** The landing burst of a mark attack (round the last mark) for its telegraph / strike event, or nothing. */
function landingTel(a: BossAttack, marks: BossMark[]): { landing?: { x: number; z: number; radius: number } } {
  const last = marks[marks.length - 1];
  return a.landing && last ? { landing: { x: last.x, z: last.z, radius: a.landing.radius } } : {};
}
function landingHit(a: BossAttack, marks: BossMark[]): { landing?: { x: number; z: number; radius: number; damage: number } } {
  const last = marks[marks.length - 1];
  return a.landing && last ? { landing: { x: last.x, z: last.z, radius: a.landing.radius, damage: a.landing.damage } } : {};
}

/** Facing (rad; 0 = +Z, positive toward +X) from the boss toward the nearest player, or undefined without a ctx / players. */
function faceNearest(ctx: BossCtx | undefined): number | undefined {
  if (!ctx?.players.length) return undefined;
  const c = ctx.centre; let best = ctx.players[0], bd = Infinity;
  for (const p of ctx.players) { const d = Math.hypot(p.x - c.x, p.z - c.z); if (d < bd) { bd = d; best = p; } }
  return bd < 1e-6 ? undefined : Math.atan2(best.x - c.x, best.z - c.z);
}
/** Probability that a boss out of reach throws his ranged skill (when it is ready). */
export const RANGED_FAR_CHANCE = 0.7;
/** Probability that a boss with someone in reach still mixes in his ranged skill (when it is ready). */
export const RANGED_NEAR_CHANCE = 0.15;

/** Which attack the boss starts next. Distance-aware for bosses with `ranged` + `reach`: nearest target beyond reach => the ranged skill (70 %, off cooldown),
 *  or id null = "keep walking, nothing to swing at yet" while it cools down; inside reach => the phase's other attacks in turn (the ranged one only now and then).
 *  Pure given `ctx.rng`. */
export function pickAttack(s: BossState, def: BossDef, ctx?: BossCtx): { id: string | null; ranged: boolean } {
  const ph = def.phases.find(p => p.id === s.phase)!;
  const melee = def.ranged && ph.attacks.length > 1 ? ph.attacks.filter(a => a !== def.ranged) : ph.attacks;
  const cycle = () => melee[s.pick % melee.length];
  if (!def.ranged || def.reach === undefined || !ctx?.players.length) return { id: cycle(), ranged: false };
  const c = ctx.centre;
  const near = Math.min(...ctx.players.map(p => Math.hypot(p.x - c.x, p.z - c.z)));
  let k = s.pick * 31 + 11;
  const rng = ctx.rng ?? (() => { k = (k * 1664525 + 1013904223) >>> 0; return k / 4294967296; });
  const ready = !(s.rangedCd && s.rangedCd > 0);
  if (near > def.reach) {
    if (!ready) return { id: null, ranged: false };
    return rng() < RANGED_FAR_CHANCE ? { id: def.ranged, ranged: true } : { id: cycle(), ranged: false };
  }
  if (ready && rng() < RANGED_NEAR_CHANCE) return { id: def.ranged, ranged: true };
  return { id: cycle(), ranged: false };
}

const wrapPi = (a: number): number => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
/** Radius of a player's body for boss collision (m). */
export const BOSS_PLAYER_RADIUS = 0.5;
/** How fast a boss turns to face his target (rad/s). */
export const BOSS_TURN_RATE = 4;
export interface BossMoveInput {
  x: number; z: number; /** Facing (rad, 0 = +Z, positive toward +X). */ yaw: number; dt: number;
  /** Speed (m/s), phase multiplier already applied. */ speed: number; /** Stop walking at this distance from the nearest target (m). */ preferred: number;
  bodyRadius: number; arena: { x: number; z: number; r: number }; targets: readonly BossMark[]; turnRate?: number;
}
/** One walking step of a boss toward the nearest target. Pure. Turns smoothly (<= turnRate rad/s) and walks along his facing (slower while still turning away),
 *  stops at `preferred`, never overlaps a player (bodyRadius + 0.5 m) and never leaves the arena (r - bodyRadius). `speed` is the real speed moved (m/s). */
export function stepBossMove(i: BossMoveInput): { x: number; z: number; yaw: number; speed: number } {
  const still = { x: i.x, z: i.z, yaw: i.yaw, speed: 0 };
  if (!(i.dt > 0) || !i.targets.length) return still;
  let t = i.targets[0], d = Infinity;
  for (const p of i.targets) { const e = Math.hypot(p.x - i.x, p.z - i.z); if (e < d) { d = e; t = p; } }
  let yaw = i.yaw;
  if (d > 1e-6) {
    const want = Math.atan2(t.x - i.x, t.z - i.z), turn = (i.turnRate ?? BOSS_TURN_RATE) * i.dt;
    yaw = wrapPi(yaw + Math.max(-turn, Math.min(turn, wrapPi(want - yaw))));
  }
  const minD = i.bodyRadius + BOSS_PLAYER_RADIUS, stop = Math.max(i.preferred, minD);
  let x = i.x, z = i.z;
  if (d > stop && i.speed > 0) {
    const toward = d > 1e-6 ? Math.max(0, Math.cos(wrapPi(Math.atan2(t.x - i.x, t.z - i.z) - yaw))) : 0;
    const step = Math.min(i.speed * i.dt * toward, d - stop);
    x += Math.sin(yaw) * step; z += Math.cos(yaw) * step;
  }
  for (const p of i.targets) {   // never inside a player
    const e = Math.hypot(x - p.x, z - p.z);
    if (e < minD) { const ux = e > 1e-6 ? (x - p.x) / e : -Math.sin(yaw), uz = e > 1e-6 ? (z - p.z) / e : -Math.cos(yaw); x = p.x + ux * minD; z = p.z + uz * minD; }
  }
  const maxR = Math.max(0, i.arena.r - i.bodyRadius), ar = Math.hypot(x - i.arena.x, z - i.arena.z);
  if (ar > maxR) { const k = maxR / ar; x = i.arena.x + (x - i.arena.x) * k; z = i.arena.z + (z - i.arena.z) * k; }
  if (i.targets.some(p => Math.hypot(x - p.x, z - p.z) < minD - 1e-6)) { x = i.x; z = i.z; }   // pinned between a player and the wall: stay put
  return { x, z, yaw, speed: Math.hypot(x - i.x, z - i.z) / i.dt };
}

/** Advance the encounter by dt seconds. Returns the new state (never mutates) and the events to broadcast. */
export function stepBoss(s: BossState, dt: number, def: BossDef = BOSS_WRECK_CAPTAIN, ctx?: BossCtx): { state: BossState; events: BossEvent[] } {
  const st = { ...s };
  const events: BossEvent[] = [];
  if (st.mode === 'dead') return { state: st, events };
  st.t -= dt;
  if (st.rangedCd !== undefined) { st.rangedCd = Math.max(0, st.rangedCd - dt); if (st.rangedCd === 0) delete st.rangedCd; }
  // a single step may cross several timers when dt is large
  let guard = 8;
  while (st.t <= 0 && guard-- > 0) {
    const carry = st.t;
    switch (st.mode) {
      case 'rising': {
        // The eruption is over: he roars (a 'phase' event carrying the roar text) and the fight starts after a short breath.
        st.mode = 'idle'; st.t = carry + 0.8;
        events.push({ t: 'phase', phase: st.phase, cue: def.rise?.roar ?? def.phases[0].cue });
        break;
      }
      case 'idle': case 'stagger': {
        const pk = pickAttack(st, def, ctx);
        if (!pk.id) { st.mode = 'idle'; st.attack = null; st.t = carry + 0.3; break; }   // out of reach and the ranged skill is cooling down: keep walking
        const id = pk.id;
        st.pick++;
        if (pk.ranged) st.rangedCd = def.rangedCooldown ?? 4;
        const a = def.attacks[id];
        const yaw = faceNearest(ctx);
        st.mode = 'telegraph'; st.attack = id; st.t = carry + a.telegraph;
        if (yaw !== undefined) st.yaw = yaw; else delete st.yaw;
        const y = yaw !== undefined ? { yaw } : {};
        if (a.marks) {
          st.marks = pickMarks(a, ctx, st.pick);
          events.push({ t: 'telegraph', attack: id, cue: a.cue, seconds: a.telegraph, radius: a.radius, ...y, marks: st.marks, rMark: a.radius, ...landingTel(a, st.marks) });
        } else events.push({ t: 'telegraph', attack: id, cue: a.cue, seconds: a.telegraph, radius: a.radius, ...y });
        break;
      }
      case 'telegraph': {
        const a = def.attacks[st.attack!];
        st.mode = 'strike'; st.t = carry + 0.15;
        const sy = st.yaw !== undefined ? { yaw: st.yaw } : {};
        if (a.marks && st.marks) events.push({ t: 'strike', attack: a.id, radius: a.radius, damage: a.damage, ...sy, marks: st.marks, rMark: a.radius, ...(a.knockback ? { knock: a.knockback } : {}), ...landingHit(a, st.marks) });
        else events.push({ t: 'strike', attack: a.id, radius: a.radius, damage: a.damage, ...sy, ...(a.knockback ? { knock: a.knockback } : {}) });
        break;
      }
      case 'strike': {
        const a = def.attacks[st.attack!];
        delete st.marks;
        const nx = a.chain ? def.attacks[a.chain] : undefined;
        if (nx) {
          // Combo: the next swing starts at once, with its own full telegraph.
          st.mode = 'telegraph'; st.attack = nx.id; st.t = carry + nx.telegraph; st.pick++;
          const cy = faceNearest(ctx); if (cy !== undefined) st.yaw = cy;
          const y = st.yaw !== undefined ? { yaw: st.yaw } : {};
          if (nx.marks) { st.marks = pickMarks(nx, ctx, st.pick); events.push({ t: 'telegraph', attack: nx.id, cue: nx.cue, seconds: nx.telegraph, radius: nx.radius, ...y, marks: st.marks, rMark: nx.radius, ...landingTel(nx, st.marks), chained: true }); }
          else events.push({ t: 'telegraph', attack: nx.id, cue: nx.cue, seconds: nx.telegraph, radius: nx.radius, ...y, chained: true });
        } else { st.mode = 'recover'; st.t = carry + a.recover; }
        break;
      }
      case 'recover': st.mode = 'idle'; st.attack = null; st.t = carry + 0.6; break;
    }
  }
  return { state: st, events };
}

/** Apply player damage. Exposed (recovering/staggered) bosses take bonus damage; telegraphing bosses take it normally. */
export function damageBoss(s: BossState, amount: number, def: BossDef = BOSS_WRECK_CAPTAIN): { state: BossState; events: BossEvent[]; dealt: number } {
  if (s.mode === 'dead' || s.mode === 'rising' || amount <= 0) return { state: s, events: [], dealt: 0 };   // still breaking out of the ground: untouchable
  const mult = s.mode === 'recover' || s.mode === 'stagger' ? def.exposedMult : 1;
  const dealt = Math.min(s.hp, Math.round(amount * mult));
  const st = { ...s, hp: s.hp - dealt };
  const events: BossEvent[] = [];
  if (st.hp <= 0) { st.mode = 'dead'; st.attack = null; events.push({ t: 'defeated', text: def.defeat }); return { state: st, events, dealt }; }
  const ph = phaseFor(st.hp / st.maxHp, def);
  if (ph.id > st.phase) {
    st.phase = ph.id; st.mode = 'stagger'; st.attack = null; st.t = def.phaseStagger; delete st.marks;
    events.push({ t: 'phase', phase: ph.id, cue: ph.cue });
  }
  return { state: st, events, dealt };
}

/** Problems with a boss's data (empty = fair and valid). No argument: every boss in BOSSES. */
export function validateBossData(defs: readonly BossDef[] = BOSSES): string[] {
  const e: string[] = [];
  for (const B of defs) {
    for (const p of B.phases) for (const a of p.attacks) if (!B.attacks[a]) e.push(`${B.id} phase ${p.id}: unknown attack ${a}`);
    for (const a of Object.values(B.attacks)) {
      if (a.telegraph < 0.6) e.push(`${a.id}: telegraph too short to read (<0.6s)`);
      if (a.recover < 1) e.push(`${a.id}: no fair damage window`);
      if (a.marks && (a.marks.count < 1 || a.radius <= 0)) e.push(`${a.id}: mark attack needs count >= 1 and a mark radius`);
      if (a.chain && (!B.attacks[a.chain] || B.attacks[a.chain]!.chain)) e.push(`${a.id}: chain must name an attack that does not chain on`);
      if (a.landing && (!a.marks || a.landing.radius <= 0)) e.push(`${a.id}: a landing burst needs a mark attack and a radius`);
      if (a.marks?.kind === 'ring' && (a.marks.ringRadius ?? 0) <= a.radius * 0.5) e.push(`${a.id}: ring too tight to have a safe centre`);
    }
    if (B.ranged) {
      const r = B.attacks[B.ranged];
      if (!r) e.push(`${B.id}: ranged skill ${B.ranged} is not one of its attacks`);
      else {
        if (!r.marks) e.push(`${r.id}: a ranged skill must be a mark attack (lands at the target's spot)`);
        if (r.telegraph < 1.2 || r.telegraph > 1.8) e.push(`${r.id}: ranged telegraph must be 1.2-1.8 s to be dodgeable`);
      }
      if (!B.phases.every(p => p.attacks.includes(B.ranged!))) e.push(`${B.id}: every phase should list the ranged skill`);
      if (!(B.reach! > 0)) e.push(`${B.id}: a ranged skill needs reach > 0`);
    }
    if (B.move) {
      if (!(B.move.speed > 0)) e.push(`${B.id}: move.speed must be > 0`);
      if (B.move.phaseMult?.some(m => !(m > 0))) e.push(`${B.id}: move.phaseMult must be positive`);
      if (B.move.preferred < (B.bodyRadius ?? 0.4) + 0.5) e.push(`${B.id}: move.preferred is inside the player-overlap distance`);
      if (B.reach !== undefined && B.move.preferred >= B.reach) e.push(`${B.id}: move.preferred must be < reach`);
    }
    if (B.rise && !(B.rise.sec >= 1)) e.push(`${B.id}: rise needs sec >= 1`);
    for (let i = 1; i < B.phases.length; i++) if (B.phases[i].below >= B.phases[i - 1].below) e.push(`${B.id}: phases must descend`);
    if (!LOOT_BY_ID.has(B.reward.lootTable)) e.push(`${B.id}: unknown loot table ${B.reward.lootTable}`);
  }
  return e;
}

/** The ONLY place boss rewards are defined. The server grants it once per player via LandStore.grant(playerId, reward.rewardId, bundle)
 *  and sets `reward.worldFlags` with LandStore.setWorldFlag. The random part of the loot table is rolled on top (rollLoot). */
export function bossRewardBundle(def: BossDef = BOSS_WRECK_CAPTAIN): RewardBundle {
  const t = LOOT_BY_ID.get(def.reward.lootTable);
  return { gold: def.reward.gold ?? 0, items: (t?.guaranteed ?? []).map(g => ({ ...g })), flags: [...def.reward.playerFlags] };
}

// ═════════════════════════════ The Blackwing Empress (Whisper Steps, preview build) ═════════════════════════════
// CONTRACT FOR THE CLIENT. She fights only for players inside the summit altar cave (whisper-lair.ts: ALTAR_CAVE_ID, centre of the
// arena = altarArena()). She is announced and driven entirely by `isl_boss` messages (boss: EMPRESS_ID, hp, maxHp, phase 1..3,
// x/z = her position in interior metres, event). event.attack is one of:
//   'intro'        telegraph only, seconds 2, radius 0: she rises and starts to float. No marks.
//   'light_orbs'   telegraph then strike. event.marks = 3 floor positions locked on the nearest players when the telegraph began; each
//                  mark has radius event.rMark (2.2 m). The strike (>= 1.1 s later) hurts players standing within rMark of any mark.
//   'light_volley' phase 2+. event.marks = 6 positions on a ring (radius 3.5 m) round one player, rMark 2 m: the ring's own centre is safe.
//   'radiant_nova' phase 3. No marks: a burst of event.radius (7 m) around HER, telegraph 1.8 s. The long recovery after it is the window.
//   'feather_volley' ranged skill (any phase; chosen when the nearest player is > 5 m away). telegraph 1.4 s. event.marks = 5 'crack' marks (rMark 1.6,
//                  damage 9) fanning out from HER along 1 or 2 lines toward the nearest player(s), evenly spaced, the last mark of a line on that player's
//                  spot at telegraph time: a volley of black feathers. Marks never move between telegraph and strike. Recovery 1.6 s.
// MOVEMENT: she floats (speed 3.5 m/s, x1.15 phase 2, x1.3 phase 3) toward the nearest player while idle and in the second half of her recovery, and
//   stops ~4.4 m from them; never while telegraphing/striking/rising/staggered. See 'pos' events below (BossEvent { t: 'pos'; yaw; speed }, 5 Hz while she moves
//   or turns, plus one speed-0 sample when she stops); every isl_boss message also carries her current x/z. Telegraph/strike carry yaw (0 = +Z, +toward +X).
// Every telegraph carries its warning time in `seconds`, then a `strike` event with the same attack/marks arrives. Marks never move
// between telegraph and strike. Phase changes arrive as event.t 'phase' (she staggers 2 s), death as event.t 'defeated'.
// Players take the strike damage on the server; the client only draws the glowing marks / ring / burst from this data.
export const BOSS_BLACKWING_EMPRESS = {
  id: EMPRESS_ID,
  name: EMPRESS_NAME,
  island: WHISPER_ISLAND_ID,
  /** Preview-build health (a few minutes with starter gear). Raise for hard mode. */
  hp: 360,
  hpPerExtraPlayer: 0.6,
  exposedMult: 1.5,
  intro: 'The Blackwing Empress lifts from her broken altar and the cave fills with a cold glow.',
  defeat: 'The Empress unravels into pale light. The whispering stops.',
  attacks: {
    light_orbs: { id: 'light_orbs', telegraph: 1.1, radius: 2.2, damage: 9, recover: 1.5, cue: 'Glowing orbs fix on you: move off the marks.', marks: { kind: 'lock', count: 3 } },
    light_volley: { id: 'light_volley', telegraph: 1.3, radius: 2, damage: 8, recover: 1.4, cue: 'A ring of light closes round her target: stand in the middle.', marks: { kind: 'ring', count: 6, ringRadius: 3.5 } },
    radiant_nova: { id: 'radiant_nova', telegraph: 1.8, radius: 7, damage: 12, recover: 2.6, cue: 'She gathers all her light: get away from her.' },
    feather_volley: { id: 'feather_volley', telegraph: 1.4, radius: 1.6, damage: 9, recover: 1.6, cue: 'She spreads her black wings: feathers fan out toward you, step aside.', marks: { kind: 'crack', count: 5 } },
  } as Record<string, BossAttack>,
  phases: [
    { id: 1, below: 1, attacks: ['light_orbs', 'feather_volley'], cue: 'Phase 1: the Empress casts orbs of light.' },
    { id: 2, below: 0.66, attacks: ['light_orbs', 'light_volley', 'feather_volley'], cue: 'Phase 2: rings of light.' },
    { id: 3, below: 0.33, attacks: ['light_volley', 'light_orbs', 'radiant_nova', 'feather_volley'], cue: 'Phase 3: she pours out all her light.' },
  ] as BossPhase[],
  phaseStagger: 2,
  /** She floats toward the nearest player between attacks. */
  move: { speed: 3.5, phaseMult: [1, 1.15, 1.3], preferred: 4.4 },
  ranged: 'feather_volley', reach: 5,
  reward: {
    rewardId: `boss:${EMPRESS_ID}`,
    lootTable: 'boss.blackwing_empress',
    gold: 300,
    playerFlags: ['flag_empress_down'],
    worldFlags: ['flag_empress_down'],
  },
} as const;

// ═════════════════════════════ Gorgath, the Killer Croc (Hushwater, the waterfall cave) ═════════════════════════════
// CONTRACT FOR THE CLIENT. He fights only for players inside 'sleepers_isle.echo_hollow' (hushwater-lair.ts: echoArena(), 34 m arena) and within
// the arena radius + 3 m. Announced and driven by `isl_boss` messages (boss: KILLER_CROC_ID, hp, maxHp, phase 1..3, x/z = his position =
// the arena centre, interior metres, event). He is an upright brute fighting with his ARMS; strikes are bursts of `radius` metres round HIM
// (no occlusion) except the earthshaker, whose marks are floor positions. event.attack is one of:
//   'intro'            telegraph only, seconds 2, radius 0: he rises from the water and roars.
//   'overhead_slam'    telegraph 1.3 s, strike radius 5, damage 16. Both fists hammer the floor: step well back.
//   'sweeping_haymaker' telegraph 1.1 s, radius 6.5, damage 14: one huge spinning arm sweep: only the far side of the arena is safe.
//   'backhand'         telegraph 0.9 s, radius 4.5, damage 9, CHAINS into 'overhead_slam' (a second telegraph event with chained: true, 1.3 s).
//   'earthshaker'      phase 2+. telegraph 1.2 s. event.marks = 4 crack marks (rMark 2.2, damage 11) evenly spaced from him to the nearest
//                      player(s) (<= 2 lines, last mark on the player's spot at telegraph time). Marks never move between telegraph and strike.
//   'frenzy_slam'      phase 3, telegraph 0.9 s, radius 5.4, damage 19, CHAINS into 'frenzy_sweep' (telegraph 0.9 s, radius 6.8, damage 16).
//   'acid_spit'        ranged skill (any phase; chosen when the nearest player is > 4.5 m away). telegraph 1.6 s. event.marks = 3 'lock' marks (rMark 3.0,
//                      damage 8 each, recovery 1.8 s) on the nearest players' spots (spares fall in a loose ring round the first). Marks never move.
// MOVEMENT: he walks (3.2 m/s, x1.1 phase 2, x1.25 phase 3) toward the nearest player while idle and in the second half of his recovery, stopping ~3.2 m
//   away; never while telegraphing/striking/staggered. His x/z in every isl_boss message is his LIVE position. BossEvent { t: 'pos'; yaw; speed } arrives at
//   5 Hz while he moves or turns (plus one speed-0 sample when he stops); telegraph/strike carry yaw (0 = +Z, +toward +X). Bursts are round HIS position.
// Phase changes arrive as event.t 'phase' (he roars and staggers phaseStagger = 2.5 s), death as event.t 'defeated'.
export const BOSS_KILLER_CROC = {
  id: KILLER_CROC_ID,
  name: KILLER_CROC_NAME,
  island: HUSHWATER_ISLAND_ID,
  zone: 'sleepers_echo_hollow',
  hp: 700,
  hpPerExtraPlayer: 0.6,
  exposedMult: 1.5,
  intro: 'The pool behind the falls breaks open. Gorgath rises on two legs, scarred and enormous, and pounds his chest until the cavern rings.',
  defeat: 'Gorgath topples into the shallows. The echoes die away, and for the first time the falls sound like only water.',
  attacks: {
    overhead_slam: { id: 'overhead_slam', telegraph: 1.3, radius: 5, damage: 16, recover: 1.8, cue: 'He locks his fists overhead: get away from him.' },
    sweeping_haymaker: { id: 'sweeping_haymaker', telegraph: 1.1, radius: 6.5, damage: 14, recover: 1.6, cue: 'He winds a huge arm back for a sweep: get out of its reach.' },
    backhand: { id: 'backhand', telegraph: 0.9, radius: 4.5, damage: 9, recover: 1.2, cue: 'A backhand, and his fists are already rising: keep moving.', chain: 'overhead_slam' },
    earthshaker: { id: 'earthshaker', telegraph: 1.2, radius: 2.2, damage: 11, recover: 1.8, cue: 'He pounds the floor: cracks race toward you, step aside.', marks: { kind: 'crack', count: 4 } },
    frenzy_slam: { id: 'frenzy_slam', telegraph: 0.9, radius: 5.4, damage: 19, recover: 1.2, cue: 'Enraged: a slam, and another swing right behind it.', chain: 'frenzy_sweep' },
    frenzy_sweep: { id: 'frenzy_sweep', telegraph: 0.9, radius: 6.8, damage: 16, recover: 1.5, cue: 'The second swing: a wide sweep, get clear.' },
    acid_spit: { id: 'acid_spit', telegraph: 1.6, radius: 3, damage: 8, recover: 1.8, cue: 'He rears back and lobs acid at your spot: move.', marks: { kind: 'lock', count: 3 } },
  } as Record<string, BossAttack>,
  phases: [
    { id: 1, below: 1, attacks: ['overhead_slam', 'sweeping_haymaker', 'backhand', 'acid_spit'], cue: 'Phase 1: Gorgath fights with his fists.' },
    { id: 2, below: 0.65, attacks: ['sweeping_haymaker', 'earthshaker', 'backhand', 'overhead_slam', 'acid_spit'], cue: 'Phase 2: he pounds the floor and cracks it open.' },
    { id: 3, below: 0.3, attacks: ['frenzy_slam', 'earthshaker', 'frenzy_sweep', 'backhand', 'acid_spit'], cue: 'Phase 3: Gorgath roars, enraged: faster, harder, and the blows come in pairs.' },
  ] as BossPhase[],
  phaseStagger: 2.5,
  /** He stalks the nearest player on two legs. */
  move: { speed: 3.2, phaseMult: [1, 1.1, 1.25], preferred: 3.2 },
  ranged: 'acid_spit', reach: 4.5,
  reward: {
    rewardId: `boss:${KILLER_CROC_ID}`,
    lootTable: 'boss.killer_croc',
    gold: 400,
    playerFlags: [KILLER_CROC_DOWN_FLAG],
    /** Island-wide: also stops the cave guards from respawning (server combat `noRespawnFlag`). */
    worldFlags: [KILLER_CROC_DOWN_FLAG],
  },
} as const;

// ═════════════════════════════ Gorrak, the Mound King (Saltwick, the pit) ═════════════════════════════
// CONTRACT FOR THE CLIENT. He lies buried under the mound at the centre of Saltwick's pit (saltwick-pit.ts: saltwickPit().mound, arena r 22 m, the ring
// of standing stones round it). The fight wakes when a player walks inside the pit ring (island ground, not a cave) and resets 20 s after nobody is inside;
// once beaten (world flag flag_gorilla_king_down) he stays down. Announced and driven by `isl_boss` messages (boss: GORILLA_KING_ID, hp, maxHp, phase 1..3,
// x/z = the mound centre, WORLD metres). He is enormous (client scale ~5.5 m); the mound collision keeps players >= 5.1 m from his centre, so his burst
// radii and the hit radius (`bodyRadius` 5.2) include his body. event.attack is one of:
//   'intro'         telegraph only, seconds 7, radius 0: the ERUPTION. Ground shaking, he breaks out of the mound gradually. He is untargetable and does
//                   not attack until it ends; then a 'phase' event (phase 1, cue = rise.roar) arrives: he roars, and the first attack follows ~0.8 s later.
//   'ground_pound'  telegraph 1.3 s, burst radius 8 round HIM, damage 12: a double fist slam.
//   'swipe'         telegraph 1.0 s, burst radius 9.5 round him, damage 11, knock 3 m: a wide backhand.
//   'seize'         telegraph 1.2 s. event.marks = 1 mark (rMark 2.4) locked on the nearest player's spot. At the strike anyone inside is grabbed:
//                   damage 10 and thrown 6 m away from him (strike event.knock = 6; the server moves the player, the client plays the fling).
//   'boulder_hurl'  ranged skill (any phase; chosen when the nearest player is > 6.6 m from his centre). telegraph 1.5 s. event.marks = 3 'lock' marks
//                   (rMark 2.6, damage 12) on the nearest players' spots + event.landing {x,z,radius 4.5} round the LAST mark (strike event.landing adds
//                   damage 12): he rips up boulders and throws them. Recovery 2.0 s.
// MOVEMENT: he lumbers (3.0 m/s, x1.1 phase 2, x1.25 phase 3) toward the nearest player while idle and in the second half of his recovery, stopping 6.2 m from
//   them (centre to centre: his body is 5.2 m), always inside the pit ring; never while telegraphing/striking/rising/staggered. x/z in each isl_boss message
//   is his live position (WORLD metres). BossEvent { t: 'pos'; yaw; speed } at 5 Hz while he moves or turns (plus a speed-0 sample when he stops); telegraph
//   and strike carry yaw (0 = +Z, +toward +X). Bursts (ground_pound, swipe) are round his current position.
//   'rampage'       phase 3. telegraph 1.5 s. event.marks = 2 (rMark 2.6, damage 14) + event.landing {x,z,radius 5} round the LAST mark (a leaping slam;
//                   strike event.landing adds damage 12), CHAINS into 'ground_pound' (a second telegraph with chained: true).
// Phase changes arrive as event.t 'phase' (he rears up and pounds his chest: staggered phaseStagger = 2.5 s, takes 1.5x), death as event.t 'defeated'.
export const BOSS_GORILLA_KING = {
  id: GORILLA_KING_ID,
  name: GORILLA_KING_NAME,
  island: SALTWICK_ISLAND_ID,
  /** Preview-build health (gentle). Raise for hard mode. */
  hp: 600,
  hpPerExtraPlayer: 0.6,
  exposedMult: 1.5,
  intro: 'The ground shakes. The mound splits, and an arm the size of a mast claws out of the earth: Gorrak, the Mound King, is waking.',
  defeat: 'Gorrak sways, falls to his knees, and the mound takes him back. The stones stop humming.',
  attacks: {
    ground_pound: { id: 'ground_pound', telegraph: 1.3, radius: 8, damage: 12, recover: 1.8, cue: 'He raises both fists: get clear of him.' },
    swipe: { id: 'swipe', telegraph: 1.0, radius: 9.5, damage: 11, recover: 1.6, knockback: 3, cue: 'A huge arm draws back for a backhand: back away.' },
    seize: { id: 'seize', telegraph: 1.2, radius: 2.4, damage: 10, recover: 2.0, knockback: 6, cue: 'His hand reaches for you: step out of the shadow.', marks: { kind: 'lock', count: 1 } },
    boulder_hurl: { id: 'boulder_hurl', telegraph: 1.5, radius: 2.6, damage: 12, recover: 2.0, cue: 'He tears a boulder from the ground and hurls it: watch the marks.', marks: { kind: 'lock', count: 3 }, landing: { radius: 4.5, damage: 12 } },
    rampage: { id: 'rampage', telegraph: 1.5, radius: 2.6, damage: 14, recover: 2.2, cue: 'He leaps: get off the marks and away from where he lands.', marks: { kind: 'lock', count: 2 }, landing: { radius: 5, damage: 12 }, chain: 'ground_pound' },
  } as Record<string, BossAttack>,
  phases: [
    { id: 1, below: 1, attacks: ['ground_pound', 'seize', 'swipe', 'boulder_hurl'], cue: 'Phase 1: Gorrak fights with his fists and grabs.' },
    { id: 2, below: 0.65, attacks: ['swipe', 'boulder_hurl', 'seize', 'ground_pound'], cue: 'Phase 2: he tears boulders from the earth.' },
    { id: 3, below: 0.3, attacks: ['rampage', 'boulder_hurl', 'seize', 'swipe'], cue: 'Phase 3: Gorrak is in a rage: he leaps, and the blows come in pairs.' },
  ] as BossPhase[],
  phaseStagger: 2.5,
  rise: { sec: 7, roar: 'Gorrak tears free of the mound and roars: the whole pit shakes.' },
  bodyRadius: 5.2,
  move: { speed: 3, phaseMult: [1, 1.1, 1.25], preferred: 6.2 },
  ranged: 'boulder_hurl', reach: 6.6,
  reward: {
    rewardId: `boss:${GORILLA_KING_ID}`,
    lootTable: 'boss.gorilla_king',
    gold: 350,
    playerFlags: ['flag_gorilla_king_down'],
    /** Island-wide: he stays down for good (LairOptions.stayDown). */
    worldFlags: ['flag_gorilla_king_down'],
  },
} as const;

// ═════════════════════════════ Fenrath the Moonfang (Turtle Cove, Moonfang's Den) ═════════════════════════════
// CONTRACT FOR THE CLIENT. He waits in 'crescent_bay.moonfang_den' (moonfang-lair.ts: moonfangArena(), 34 m arena) and fights players inside it within the
// arena radius + 3 m; he stays down once beaten (flag_moonfang_down). He is a 6.5 m werewolf warlord with claws as long as cutlasses (reach ~6 m), so his
// strikes are bursts of `radius` metres round HIM (the claws' sweep) or floor marks (spectral claws and the pack's ghosts). Announced and driven by
// `isl_boss` messages (boss: MOONFANG_ID, hp, maxHp, phase 1..3, x/z = his position = the arena centre, interior metres, event). event.attack is one of:
//   'intro'           telegraph only, seconds 4, radius 0: the rise. He tears free of the shadows and howls; untargetable until it ends, then a 'phase'
//                     event (phase 1, cue = rise.roar) arrives and the first attack follows.
//   'claw_slash'      telegraph 1.1 s, burst radius 8, damage 14, knock 4 m: a huge right-then-left rake. Fast, the opening attack.
//   'maul_smash'      telegraph 1.5 s, burst radius 7, damage 20: both fists up and smashed into the floor.
//   'howl_barrage'    telegraph 1.3 s. event.marks = 4 (rMark 2.6, damage 12) locked on the nearest players: he howls, spectral claws strike the marks.
//   'whirlwind'       phase 2+. telegraph 1.3 s, burst radius 10, damage 15, knock 6 m: a full 360 degree spin with the claws out.
//   'pack_ring'       phase 2+. telegraph 1.4 s. event.marks = 8 on a ring (ringRadius 5 m, rMark 2.2, damage 11) round one player: the middle is safe.
//   'rending_rake'    phase 2+. telegraph 1.5 s. event.marks = 5 crack marks (rMark 2.4, damage 13) in lines from him toward the nearest player(s): he
//                     drags his claws across the floor and the gouges race out.
//   'moon_leap'       phase 3. telegraph 1.6 s. event.marks = 2 (rMark 2.8, damage 14) + event.landing round the LAST mark (radius 6.5, damage 16),
//                     knock 5 m, CHAINS into 'claw_slash' (a second telegraph with chained: true).
//   'frenzy_claw'     phase 3, telegraph 0.9 s, burst radius 8, damage 15, CHAINS into 'frenzy_maul' (telegraph 0.9 s, radius 7.5, damage 17).
//   'moon_lance'      ranged skill (any phase; chosen when the nearest player is > 5.8 m away). telegraph 1.5 s. event.marks = 7 'crack' marks (rMark 1.8,
//                     damage 11, recovery 1.8 s) in ONE straight line from him to the nearest player, evenly spaced, the last on the player's spot at
//                     telegraph time: a line of moonlight spikes erupts along the floor, in order. Marks never move between telegraph and strike.
// MOVEMENT: he prowls (4.4 m/s, x1.1 phase 2, x1.2 phase 3) toward the nearest player while idle and in the second half of his recovery, stopping 5.2 m
//   away; never while telegraphing/striking/rising/staggered. x/z in each isl_boss message is his live position. BossEvent { t: 'pos'; yaw; speed } at 5 Hz while
//   he moves or turns (plus a speed-0 sample when he stops); telegraph/strike carry yaw (0 = +Z, +toward +X). Bursts are round his current position.
// Phase changes arrive as event.t 'phase' (he howls and the cave shakes: staggered phaseStagger = 2.5 s), death as event.t 'defeated'.
export const BOSS_MOONFANG = {
  id: MOONFANG_ID,
  name: MOONFANG_NAME,
  island: MOONFANG_ISLAND_ID,
  /** Preview-build health (the toughest of the four island bosses: he is the Turtle Cove finale). Raise for hard mode. */
  hp: 850,
  hpPerExtraPlayer: 0.6,
  exposedMult: 1.5,
  intro: 'The wolves outside were only his scouts. At the back of the cave something huge unfolds from the dark, and two pale eyes open.',
  defeat: 'Fenrath sinks to his knees, and the howl dies in his throat. The pack outside goes quiet.',
  attacks: {
    claw_slash: { id: 'claw_slash', telegraph: 1.1, radius: 8, damage: 14, recover: 1.5, knockback: 4, cue: 'He draws his claws back: get out of their sweep.' },
    maul_smash: { id: 'maul_smash', telegraph: 1.5, radius: 7, damage: 20, recover: 2.2, cue: 'Both fists go up over his head: get away from where they land.' },
    howl_barrage: { id: 'howl_barrage', telegraph: 1.3, radius: 2.6, damage: 12, recover: 1.8, cue: 'He howls at the roof: spectral claws are falling on the marks.', marks: { kind: 'lock', count: 4 } },
    whirlwind: { id: 'whirlwind', telegraph: 1.3, radius: 10, damage: 15, recover: 2.0, knockback: 6, cue: 'He crouches and starts to turn: a full spin, run.' },
    pack_ring: { id: 'pack_ring', telegraph: 1.4, radius: 2.2, damage: 11, recover: 1.6, cue: 'The ghosts of the pack ring his target: stand in the middle.', marks: { kind: 'ring', count: 8, ringRadius: 5 } },
    rending_rake: { id: 'rending_rake', telegraph: 1.5, radius: 2.4, damage: 13, recover: 1.8, cue: 'He rakes the floor: the gouges race toward you, step aside.', marks: { kind: 'crack', count: 5 } },
    moon_leap: { id: 'moon_leap', telegraph: 1.6, radius: 2.8, damage: 14, recover: 2.2, knockback: 5, cue: 'He crouches to leap: get off the marks and away from where he lands.', marks: { kind: 'lock', count: 2 }, landing: { radius: 6.5, damage: 16 }, chain: 'claw_slash' },
    frenzy_claw: { id: 'frenzy_claw', telegraph: 0.9, radius: 8, damage: 15, recover: 1.2, cue: 'Enraged: a rake, and another blow right behind it.', chain: 'frenzy_maul' },
    frenzy_maul: { id: 'frenzy_maul', telegraph: 0.9, radius: 7.5, damage: 17, recover: 1.6, cue: 'The second blow comes straight down: get clear.' },
    moon_lance: { id: 'moon_lance', telegraph: 1.5, radius: 1.8, damage: 11, recover: 1.8, cue: 'Moonlight spikes erupt along the floor toward you: step aside.', marks: { kind: 'crack', count: 7, lines: 1 } },
  } as Record<string, BossAttack>,
  phases: [
    { id: 1, below: 1, attacks: ['claw_slash', 'maul_smash', 'howl_barrage', 'moon_lance'], cue: 'Phase 1: Fenrath fights with claws and fists and howls spectral claws down.' },
    { id: 2, below: 0.65, attacks: ['claw_slash', 'whirlwind', 'pack_ring', 'rending_rake', 'maul_smash', 'moon_lance'], cue: 'Phase 2: the ghosts of his pack answer the howl, and he rakes the floor.' },
    { id: 3, below: 0.3, attacks: ['moon_leap', 'frenzy_claw', 'rending_rake', 'whirlwind', 'howl_barrage', 'moon_lance'], cue: 'Phase 3: the Moonfang is in a frenzy: he leaps, and the blows come in pairs.' },
  ] as BossPhase[],
  phaseStagger: 2.5,
  rise: { sec: 4, roar: 'Fenrath howls: the whole cave shakes.' },
  bodyRadius: 3.2,
  move: { speed: 4.4, phaseMult: [1, 1.1, 1.2], preferred: 5.2 },
  ranged: 'moon_lance', reach: 5.8,
  reward: {
    rewardId: `boss:${MOONFANG_ID}`,
    lootTable: 'boss.moonfang',
    gold: 500,
    playerFlags: [MOONFANG_DOWN_FLAG],
    /** Island-wide: he stays down for good (LairOptions.stayDown). */
    worldFlags: [MOONFANG_DOWN_FLAG],
  },
} as const;

export const BOSSES: readonly BossDef[] = [BOSS_WRECK_CAPTAIN, BOSS_BLACKWING_EMPRESS, BOSS_KILLER_CROC, BOSS_GORILLA_KING, BOSS_MOONFANG];
export const bossById = (id: string): BossDef | undefined => BOSSES.find(b => b.id === id);
