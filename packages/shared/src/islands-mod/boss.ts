// Goal 5 (spec §18): the Wreck Captain. Data plus a pure, deterministic encounter state machine the server steps.
// Mechanics, not health sponge: telegraphed attacks, a vulnerable recovery window after each, three phases with new attacks,
// arena hazards (collapsing deck), group scaling. The server owns the state and validates all damage.

import type { RewardBundle } from '../mod/contract.js';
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
}
export interface BossPhase { id: number; /** Enters when hp fraction <= this. */ below: number; attacks: string[]; cue: string }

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
    /** Per player (LandProgress.flags): Tier IV forge gates + captain down. */
    playerFlags: ['flag_wreck_captain_down', 'flag_forge_dagger_t4', 'flag_forge_cutlass_t4', 'flag_forge_deagle_t4'],
    /** Island-wide (LandStore.setWorldFlag): the forge ridge gate and wreck vault open for everyone. */
    worldFlags: ['flag_wreck_captain_down'],
  },
} as const;

export type BossMode = 'idle' | 'telegraph' | 'strike' | 'recover' | 'stagger' | 'dead';
export interface BossState {
  hp: number; maxHp: number; phase: number; mode: BossMode; t: number; attack: string | null; pick: number;
}
export type BossEvent =
  | { t: 'telegraph'; attack: string; cue: string; seconds: number; radius: number }
  | { t: 'strike'; attack: string; radius: number; damage: number }
  | { t: 'phase'; phase: number; cue: string }
  | { t: 'defeated'; text: string };

export function createBoss(players: number): BossState {
  const maxHp = Math.round(BOSS_WRECK_CAPTAIN.hp * (1 + BOSS_WRECK_CAPTAIN.hpPerExtraPlayer * Math.max(0, players - 1)));
  return { hp: maxHp, maxHp, phase: 1, mode: 'idle', t: 1.5, attack: null, pick: 0 };
}

const phaseFor = (frac: number): BossPhase => [...BOSS_WRECK_CAPTAIN.phases].reverse().find(p => frac <= p.below) ?? BOSS_WRECK_CAPTAIN.phases[0];

/** Advance the encounter by dt seconds. Returns the new state (never mutates) and the events to broadcast. */
export function stepBoss(s: BossState, dt: number): { state: BossState; events: BossEvent[] } {
  const st = { ...s };
  const events: BossEvent[] = [];
  if (st.mode === 'dead') return { state: st, events };
  st.t -= dt;
  // a single step may cross several timers when dt is large
  let guard = 8;
  while (st.t <= 0 && guard-- > 0) {
    const carry = st.t;
    switch (st.mode) {
      case 'idle': case 'stagger': {
        const ph = BOSS_WRECK_CAPTAIN.phases.find(p => p.id === st.phase)!;
        const id = ph.attacks[st.pick % ph.attacks.length];
        st.pick++;
        const a = BOSS_WRECK_CAPTAIN.attacks[id];
        st.mode = 'telegraph'; st.attack = id; st.t = carry + a.telegraph;
        events.push({ t: 'telegraph', attack: id, cue: a.cue, seconds: a.telegraph, radius: a.radius });
        break;
      }
      case 'telegraph': {
        const a = BOSS_WRECK_CAPTAIN.attacks[st.attack!];
        st.mode = 'strike'; st.t = carry + 0.15;
        events.push({ t: 'strike', attack: a.id, radius: a.radius, damage: a.damage });
        break;
      }
      case 'strike': { const a = BOSS_WRECK_CAPTAIN.attacks[st.attack!]; st.mode = 'recover'; st.t = carry + a.recover; break; }
      case 'recover': st.mode = 'idle'; st.attack = null; st.t = carry + 0.6; break;
    }
  }
  return { state: st, events };
}

/** Apply player damage. Exposed (recovering/staggered) bosses take bonus damage; telegraphing bosses take it normally. */
export function damageBoss(s: BossState, amount: number): { state: BossState; events: BossEvent[]; dealt: number } {
  if (s.mode === 'dead' || amount <= 0) return { state: s, events: [], dealt: 0 };
  const mult = s.mode === 'recover' || s.mode === 'stagger' ? BOSS_WRECK_CAPTAIN.exposedMult : 1;
  const dealt = Math.min(s.hp, Math.round(amount * mult));
  const st = { ...s, hp: s.hp - dealt };
  const events: BossEvent[] = [];
  if (st.hp <= 0) { st.mode = 'dead'; st.attack = null; events.push({ t: 'defeated', text: BOSS_WRECK_CAPTAIN.defeat }); return { state: st, events, dealt }; }
  const ph = phaseFor(st.hp / st.maxHp);
  if (ph.id > st.phase) {
    st.phase = ph.id; st.mode = 'stagger'; st.attack = null; st.t = BOSS_WRECK_CAPTAIN.phaseStagger;
    events.push({ t: 'phase', phase: ph.id, cue: ph.cue });
  }
  return { state: st, events, dealt };
}

export function validateBossData(): string[] {
  const e: string[] = [];
  const B = BOSS_WRECK_CAPTAIN;
  for (const p of B.phases) for (const a of p.attacks) if (!B.attacks[a]) e.push(`phase ${p.id}: unknown attack ${a}`);
  for (const a of Object.values(B.attacks)) {
    if (a.telegraph < 0.6) e.push(`${a.id}: telegraph too short to read (<0.6s)`);
    if (a.recover < 1) e.push(`${a.id}: no fair damage window`);
  }
  for (let i = 1; i < B.phases.length; i++) if (B.phases[i].below >= B.phases[i - 1].below) e.push('phases must descend');
  return e;
}

/** The ONLY place boss rewards are defined. The server grants it once per player via LandStore.grant(playerId, reward.rewardId, bundle)
 *  and sets `reward.worldFlags` with LandStore.setWorldFlag. The random part of the loot table is rolled on top (rollLoot). */
export function bossRewardBundle(): RewardBundle {
  const t = LOOT_BY_ID.get(BOSS_WRECK_CAPTAIN.reward.lootTable);
  return { gold: 250, items: (t?.guaranteed ?? []).map(g => ({ ...g })), flags: [...BOSS_WRECK_CAPTAIN.reward.playerFlags] };
}
