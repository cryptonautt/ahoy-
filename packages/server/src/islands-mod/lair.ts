// The Blackwing Empress's encounter (Whisper Steps, summit altar cave). Same machinery as the Wreck Captain (boss.ts state machine,
// RuntimeHost for everything that touches the game) but the arena is the altar cave's boss chamber and the strikes are floor MARKS:
// glowing orbs locked on the players' positions at telegraph time, dodged by walking off them before the strike lands.
// Server-authoritative: clients only receive `isl_boss` messages.
import {
  ALTAR_CAVE_ID, BOSS_BLACKWING_EMPRESS, BOSS_MOONFANG, BOSS_GORILLA_KING, BOSS_KILLER_CROC, MOONFANG_CAVE_ID, ECHO_HOLLOW_ID, SALTWICK_ISLAND_ID, altarArena, bossRewardBundle, caveAt, createBoss, damageBoss, moonfangArena, echoArena, landAt, rollLoot, saltwickPit, stepBoss,
  type BossDef, type BossEvent, type BossState,
} from '@ahoy/shared';
import type { Ashore, RuntimeHost } from './runtime.js';

/** Where the fight happens. Injected so tests can run it without the real cave. */
export interface LairSite {
  /** The boss chamber (interior metres), or null while the cave does not exist. */
  arena(): { x: number; z: number; r: number } | null;
  /** True when this position is inside the fight's space (the cave, or for an open-air pit the island ground that is not a cave). */
  inCave(x: number, z: number): boolean;
  /** Extra metres beyond the arena radius at which a player still counts as in the fight (default LAIR_ENGAGE_MARGIN; an open pit uses 0). */
  margin?: number;
}
/** A lair site for any cave: `arena` gives its boss chamber, `caveId` is the interior the fight is confined to. */
export const caveLairSite = (caveId: string, arena: LairSite['arena']): LairSite => ({ arena, inCave: (x, z) => caveAt(x, z)?.id === caveId });
/** Whisper Steps: the Blackwing Empress's altar cave. */
export const realLairSite: LairSite = caveLairSite(ALTAR_CAVE_ID, () => altarArena());
/** Hushwater: Gorgath's arena in the waterfall cave (echo_hollow). */
export const hollowLairSite: LairSite = caveLairSite(ECHO_HOLLOW_ID, () => echoArena());
/** Turtle Cove: Fenrath the Moonfang's arena in Moonfang's Den (moonfang_den). */
export const moonfangLairSite: LairSite = caveLairSite(MOONFANG_CAVE_ID, () => moonfangArena());
/** Saltwick: Gorrak's open-air pit. Players inside = island ground (never a cave interior) within the pit's arena radius of the mound. */
export const pitLairSite = (pit: () => { x: number; z: number; r: number } = () => { const p = saltwickPit(); return { x: p.mound.x, z: p.mound.z, r: p.r }; }): LairSite => ({
  arena: pit, margin: 0,
  inCave: (x, z) => !caveAt(x, z) && landAt(x, z)?.id === SALTWICK_ISLAND_ID,
});
export const realPitSite: LairSite = pitLairSite();
export { BOSS_KILLER_CROC, BOSS_GORILLA_KING, BOSS_MOONFANG };

/** Per-lair rules. `stayDown`: once the boss's world flag is set he does not rise again after a reset (the Empress does; Gorgath stays down). */
export interface LairOptions { stayDown?: boolean }

/** The fight wakes (and she can hit you) once you are inside the cave AND within the arena radius plus this margin. */
export const LAIR_ENGAGE_MARGIN = 3;
const RESET_AFTER_SEC = 20;
/** One hit may not exceed this: a tampered client cannot one-shot her. */
const HIT_CAP = 200;

export class LairEncounter {
  private boss: BossState | null = null;
  private emptySec = 0;
  private contributors = new Map<string, number>();

  constructor(private readonly host: RuntimeHost, private readonly def: BossDef = BOSS_BLACKWING_EMPRESS, private readonly site: LairSite = realLairSite, private readonly opts: LairOptions = {}) {}

  /** The boss this lair runs. */
  get bossId(): string { return this.def.id; }
  private downForGood(): boolean { return !!this.opts.stayDown && this.def.reward.worldFlags.some(f => this.host.worldFlags().includes(f)); }

  get state(): Readonly<BossState> | null { return this.boss; }
  /** Hit radius of his body (m): combat adds it to the weapon's reach (a huge boss is hit at his edge, not his centre). */
  get bodyRadius(): number | undefined { return this.def.bodyRadius; }

  /** Her position while she is alive (arena centre), else null. Combat resolves player hits against it. */
  pos(): { x: number; z: number } | null { const b = this.boss, a = this.site.arena(); return b && b.mode !== 'dead' && a ? { x: a.x, z: a.z } : null; }

  /** Players in the cave and close enough to the arena to be part of the fight. */
  private engaged(people: Ashore[]): Ashore[] {
    const a = this.site.arena(); if (!a) return [];
    const m = this.site.margin ?? LAIR_ENGAGE_MARGIN;
    return people.filter(p => this.site.inCave(p.x, p.z) && Math.hypot(p.x - a.x, p.z - a.z) <= a.r + m);
  }

  step(people: Ashore[], dt: number): void {
    const a = this.site.arena(); if (!a) return;
    const inside = this.engaged(people);
    if (!this.boss) {
      if (!inside.length || this.downForGood()) return;
      this.boss = createBoss(inside.length, this.def); this.emptySec = 0; this.contributors.clear();
      this.broadcast(inside, { t: 'telegraph', attack: 'intro', cue: this.def.intro, seconds: this.def.rise?.sec ?? 2, radius: 0 });
      return;
    }
    if (!inside.length) {
      this.emptySec += dt;
      if (this.emptySec >= RESET_AFTER_SEC) { this.boss = null; this.contributors.clear(); }   // everyone left or died: she resets (and rises again after a defeat)
      return;
    }
    this.emptySec = 0;
    if (this.boss.mode === 'dead') return;
    const r = stepBoss(this.boss, dt, this.def, { centre: { x: a.x, z: a.z }, players: inside, rng: () => this.host.rng() });
    this.boss = r.state;
    for (const ev of r.events) {
      if (ev.t === 'strike') this.applyStrike(ev, inside, a);
      this.broadcast(inside, ev);
    }
  }

  private applyStrike(ev: Extract<BossEvent, { t: 'strike' }>, inside: Ashore[], a: { x: number; z: number }): void {
    const rm = ev.rMark ?? ev.radius, arena = this.site.arena();
    for (const p of inside) {
      const hit = ev.marks ? ev.marks.some(m => Math.hypot(p.x - m.x, p.z - m.z) <= rm) : Math.hypot(p.x - a.x, p.z - a.z) <= ev.radius;
      // A leaping slam's landing burst: one hit per player per strike, whichever is worse.
      const land = !!ev.landing && Math.hypot(p.x - ev.landing.x, p.z - ev.landing.z) <= ev.landing.radius;
      const dmg = Math.max(hit ? ev.damage : 0, land ? ev.landing!.damage : 0);
      if (dmg <= 0) continue;
      this.host.damage(p.id, dmg, `boss:${ev.attack}`);
      // The grab / backhand throws the player away from him, never past the arena edge.
      if (hit && ev.knock && this.host.shove && arena) {
        const dx = p.x - a.x, dz = p.z - a.z, d = Math.hypot(dx, dz), to = Math.min(d + ev.knock, arena.r - 1);
        if (to > d) { const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0; this.host.shove(p.id, ux * (to - d), uz * (to - d)); }
      }
    }
  }

  private broadcast(to: Ashore[], event: BossEvent | null): void {
    const s = this.boss, a = this.site.arena();
    if (!s || !a) return;
    for (const p of to) this.host.send(p.id, { t: 'isl_boss', boss: this.def.id, event, hp: s.hp, maxHp: s.maxHp, phase: s.phase, x: a.x, z: a.z });
  }

  /** A validated player hit (combat has already resolved reach, arc and occlusion against `pos()`). */
  onPlayerHit(pid: string, damage: number): number {
    const s = this.boss;
    if (!s || s.mode === 'dead') return 0;
    const people = this.host.ashore();
    const me = people.find(p => p.id === pid);
    if (!me || !this.engaged([me]).length) return 0;
    const r = damageBoss(s, Math.min(damage, HIT_CAP), this.def);
    this.boss = r.state;
    if (r.dealt > 0) this.contributors.set(pid, (this.contributors.get(pid) ?? 0) + r.dealt);
    const inside = this.engaged(people);
    for (const ev of r.events) {
      this.broadcast(inside, ev);
      if (ev.t === 'defeated') this.onDefeated(inside);
    }
    if (!r.events.length) this.broadcast([me], null);
    return r.dealt;
  }

  private onDefeated(inside: Ashore[]): void {
    for (const f of this.def.reward.worldFlags) this.host.setWorldFlag(f);
    const bundle = bossRewardBundle(this.def);
    for (const pid of this.contributors.keys()) {
      if (!inside.some(p => p.id === pid)) continue;
      const g = this.host.grantReward(pid, this.def.reward.rewardId, bundle);
      if (g.ok) {
        if (bundle.gold) this.host.addGold(pid, bundle.gold);
        for (const it of rollLoot(this.def.reward.lootTable, this.host.rng).filter(d => !bundle.items?.some(b => b.item === d.item))) this.host.grantItem(pid, it.item, it.qty);
      }
      this.host.report(pid, { kind: 'boss', target: this.def.id });
    }
    this.contributors.clear();
  }
}
