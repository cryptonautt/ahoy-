// Goal 5 server runtime: the Wreck Captain encounter, gate opening, hazards, the fetch-quest dive pickup and relic effects.
// Host-injected and pure of Game/LandStore imports (like QuestService): the lead wires `RuntimeHost` to the real systems.
// Everything here is server-authoritative; clients only receive IslandsRuntimeS2C notifications.
import {
  BIOMES, BOSS_ARENA_ZONE, BOSS_MOONFANG, BOSS_GORILLA_KING, BOSS_KILLER_CROC, BOSS_WRECK_CAPTAIN as BOSS, DIVE, FETCH_QUEST, GATES, ITEM_BY_ID, bossRewardBundle, createBoss, damageBoss, gateOpens,
  rollLoot, stepBoss, zoneSite, type BossEvent, type BossState, type Gate, type IslandsRuntimeS2C, type LandProgress, type QuestEvent, type RewardBundle,
} from '@ahoy/shared';

import { LairEncounter, moonfangLairSite, hollowLairSite, realPitSite, type LairSite } from './lair.js';

export interface Ashore { id: string; x: number; z: number }
export interface RuntimeHost {
  /** Living players standing on an island's dry land. */
  ashore(): Ashore[];
  progress(pid: string): LandProgress;
  /** Put an item in the bag through the quest engine (feeds collect/find objectives). */
  grantItem(pid: string, item: string, qty: number): void;
  /** LandStore.grant: once per (player, rewardId). */
  grantReward(pid: string, rewardId: string, bundle: RewardBundle): { ok: boolean; reason?: string };
  addGold(pid: string, n: number): void;
  setWorldFlag(flag: string): boolean;
  worldFlags(): readonly string[];
  report(pid: string, ev: QuestEvent): void;
  /** Apply damage to a player (the host routes it through the normal damage/death path). */
  damage(pid: string, amount: number, source: string): void;
  send(pid: string, msg: IslandsRuntimeS2C): void;
  rng(): number;
  /** Optional: throw a player (metres, world axes). Used by Gorrak's grab / backhand; hosts without it only apply the damage. */
  shove?(pid: string, dx: number, dz: number): void;
}

const RESET_AFTER_SEC = 20;
const HAZARD_NOTICE_COOLDOWN_SEC = 12;

export class IslandRuntime {
  private boss: BossState | null = null;
  private emptySec = 0;
  /** player -> total damage dealt this attempt (credit for the reward). */
  private contributors = new Map<string, number>();
  private warned = new Map<string, number>();
  private clock = 0;

  /** Whisper Steps' second boss (the Blackwing Empress): runs inside the summit altar cave. */
  readonly lair: LairEncounter;
  /** Hushwater's Gorgath, the Killer Croc: runs inside the waterfall cave (echo_hollow) and stays down once beaten. */
  readonly hollow: LairEncounter;
  /** Saltwick's Gorrak, the Mound King: runs in the open-air pit (not a cave) and stays down once beaten. */
  readonly pit: LairEncounter;
  /** Turtle Cove's Fenrath the Moonfang: runs inside Moonfang's Den (moonfang_den) and stays down once beaten. */
  readonly moonfang: LairEncounter;
  /** Every lair (Empress, Gorgath, Gorrak, Fenrath the Moonfang), for stepping and for combat's boss targets. */
  get lairs(): readonly LairEncounter[] { return [this.lair, this.hollow, this.pit, this.moonfang]; }
  constructor(private readonly host: RuntimeHost, lairSite?: LairSite, hollowSite?: LairSite, pitSite?: LairSite, moonfangSite?: LairSite) {
    this.lair = new LairEncounter(host, undefined, lairSite);
    this.hollow = new LairEncounter(host, BOSS_KILLER_CROC, hollowSite ?? hollowLairSite, { stayDown: true });
    this.pit = new LairEncounter(host, BOSS_GORILLA_KING, pitSite ?? realPitSite, { stayDown: true });
    this.moonfang = new LairEncounter(host, BOSS_MOONFANG, moonfangSite ?? moonfangLairSite, { stayDown: true });
  }

  private arena() { return zoneSite(BOSS_ARENA_ZONE)!; }
  private defeated(): boolean { return this.host.worldFlags().includes(BOSS.reward.worldFlags[0]); }
  get bossState(): Readonly<BossState> | null { return this.boss; }

  // ───────── per-tick ─────────

  step(dt: number): void {
    this.clock += dt;
    const people = this.host.ashore();
    this.stepHazards(people, dt);
    this.stepBoss(people, dt);
    for (const l of this.lairs) l.step(people, dt);
  }

  private stepHazards(people: Ashore[], dt: number): void {
    for (const b of BIOMES) for (const hz of b.hazards) {
      const site = zoneSite(hz.zone);
      if (!site) continue;
      for (const p of people) {
        if (Math.hypot(p.x - site.x, p.z - site.z) > site.r) continue;
        const key = `${p.id}:${hz.kind}:${hz.zone}`;
        if (this.clock - (this.warned.get(key) ?? -999) > HAZARD_NOTICE_COOLDOWN_SEC) {
          this.warned.set(key, this.clock);
          this.host.send(p.id, { t: 'isl_hazard', kind: hz.kind, zone: hz.zone, warning: hz.warning });
        }
        if (hz.dps > 0 && !(hz.mitigatedBy && (this.host.progress(p.id).items[hz.mitigatedBy] ?? 0) > 0)) this.host.damage(p.id, hz.dps * dt, hz.kind);
      }
    }
  }

  /** Where the boss stands while it is alive (arena centre), else null. Used by combat to resolve hits. */
  bossPos(): { x: number; z: number } | null { const b = this.boss; if (!b || b.mode === 'dead') return null; const a = this.arena(); return { x: a.x, z: a.z }; }
  private inArena(p: Ashore): boolean { const a = this.arena(); return Math.hypot(p.x - a.x, p.z - a.z) <= a.r; }

  private stepBoss(people: Ashore[], dt: number): void {
    if (this.defeated()) { this.boss = null; return; }
    const inside = people.filter(p => this.inArena(p));
    if (!this.boss) {
      if (!inside.length) return;
      // The deck is only reachable once the gate is open (checked on the player's items or the island-wide flag).
      const g = GATES.find(x => x.zone === BOSS_ARENA_ZONE && x.id === 'gate_wreck_vault')!;
      const flags = this.host.worldFlags();
      const may = inside.filter(p => gateOpens(g, this.host.progress(p.id).items, flags).ok);
      if (!may.length) return;
      this.boss = createBoss(may.length); this.emptySec = 0; this.contributors.clear();
      this.broadcast(inside, { t: 'telegraph', attack: 'intro', cue: BOSS.intro, seconds: 2, radius: 0 });
      return;
    }
    if (!inside.length) {
      this.emptySec += dt;
      if (this.emptySec >= RESET_AFTER_SEC) { this.boss = null; this.contributors.clear(); }   // everyone left or died: the captain resets
      return;
    }
    this.emptySec = 0;
    const r = stepBoss(this.boss, dt);
    this.boss = r.state;
    for (const ev of r.events) {
      if (ev.t === 'strike') {
        const a = this.arena();
        for (const p of inside) if (Math.hypot(p.x - a.x, p.z - a.z) <= ev.radius) this.host.damage(p.id, ev.damage, `boss:${ev.attack}`);
      }
      this.broadcast(inside, ev);
    }
  }

  private broadcast(to: Ashore[], event: BossEvent | null): void {
    const s = this.boss, a = this.arena();
    if (!s) return;
    for (const p of to) this.host.send(p.id, { t: 'isl_boss', boss: BOSS.id, event, hp: s.hp, maxHp: s.maxHp, phase: s.phase, x: a.x, z: a.z });
  }

  // ───────── player actions ─────────

  /** A validated player hit on the boss (the combat system calls this with the damage it already computed). */
  onPlayerHit(pid: string, damage: number): number {
    const s = this.boss;
    if (!s || s.mode === 'dead') return 0;
    const me = this.host.ashore().find(p => p.id === pid);
    if (!me || !this.inArena(me)) return 0;                      // must be on the deck
    const r = damageBoss(s, Math.min(damage, 200));              // cap one hit: a tampered client cannot one-shot
    this.boss = r.state;
    if (r.dealt > 0) this.contributors.set(pid, (this.contributors.get(pid) ?? 0) + r.dealt);
    const inside = this.host.ashore().filter(p => this.inArena(p));
    for (const ev of r.events) {
      this.broadcast(inside, ev);
      if (ev.t === 'defeated') this.onDefeated(inside);
    }
    if (!r.events.length) this.broadcast([me], null);
    return r.dealt;
  }

  private onDefeated(inside: Ashore[]): void {
    this.host.setWorldFlag(BOSS.reward.worldFlags[0]);
    for (const f of BOSS.reward.worldFlags.slice(1)) this.host.setWorldFlag(f);
    const bundle = bossRewardBundle();
    // Everyone who dealt damage AND is still on the deck is credited, once each (LandStore.grant dedupes by reward id).
    for (const pid of this.contributors.keys()) {
      if (!inside.some(p => p.id === pid)) continue;
      const g = this.host.grantReward(pid, BOSS.reward.rewardId, bundle);
      if (g.ok) {
        if (bundle.gold) this.host.addGold(pid, bundle.gold);
        for (const it of rollLoot(BOSS.reward.lootTable, this.host.rng).filter(d => !bundle.items?.some(b => b.item === d.item))) this.host.grantItem(pid, it.item, it.qty);
      }
      this.host.report(pid, { kind: 'boss', target: BOSS.id });
    }
    this.contributors.clear();
  }

  /** Player tries a gate (key + flags). Sets the island-wide flag exactly once on the first valid open. */
  tryGate(pid: string, gateId: string): { ok: boolean; reason?: string; opened?: boolean } {
    const g: Gate | undefined = GATES.find(x => x.id === gateId);
    const me = this.host.ashore().find(p => p.id === pid);
    const site = g && zoneSite(g.zone);
    if (!g || !site || !me || Math.hypot(me.x - site.x, me.z - site.z) > site.r + 6) return this.gateReply(pid, gateId, { ok: false, reason: 'Too far from the gate' });
    // A gate's required flags are checked against the world AND the player's own flags.
    const flags = [...this.host.worldFlags(), ...this.host.progress(pid).flags];
    const r = gateOpens(g, this.host.progress(pid).items, flags);
    if (!r.ok) return this.gateReply(pid, gateId, r);
    const opened = this.host.setWorldFlag(g.opens);
    // Each player collects the gate's cache once (reward id is per player), even when someone else opened it first.
    if (g.reward) {
      const got = this.host.grantReward(pid, `gate:${g.id}`, g.reward);
      if (got.ok && g.reward.gold) this.host.addGold(pid, g.reward.gold);   // items were granted by LandStore.grant
    }
    return this.gateReply(pid, gateId, { ok: true, opened });
  }
  private gateReply(pid: string, gate: string, r: { ok: boolean; reason?: string; opened?: boolean }) { this.host.send(pid, { t: 'isl_gate', gate, ...r }); return r; }

  /** Call each tick for every swimmer: grants the rudder pin when a diver reaches the quest object. Idempotent per player. */
  onDiver(pid: string, x: number, z: number, depth: number): boolean {
    if (depth < 0.8 || Math.hypot(x - FETCH_QUEST.x, z - FETCH_QUEST.z) > DIVE.chestRange) return false;
    const p = this.host.progress(pid);
    if (p.quests[FETCH_QUEST.id] !== 'active') return false;                       // only while the quest is running
    if ((p.items[FETCH_QUEST.grantItem] ?? 0) > 0) return false;                   // already carrying it
    if ((p.objectives[FETCH_QUEST.id]?.[0] ?? 0) >= 1) return false;               // objective already done (pin delivered)
    this.host.grantItem(pid, FETCH_QUEST.grantItem, 1);
    this.host.report(pid, { kind: 'dive', target: FETCH_QUEST.diveObjectId });
    return true;
  }

  // ───────── relic effects ─────────

  private held(pid: string): string[] { const it = this.host.progress(pid).items; return Object.keys(it).filter(k => (it[k] ?? 0) > 0); }
  /** >= 1. Breath drains `dt / breathMultiplier(pid)` per second. */
  breathMultiplier(pid: string): number { return Math.max(1, ...this.held(pid).map(i => ITEM_BY_ID.get(i)?.effect?.breathMult ?? 1)); }
  /** 0..1 share of a current's pull that is resisted (largest single relic; relics do not stack). */
  currentResist(pid: string): number { return Math.min(0.9, Math.max(0, ...this.held(pid).map(i => ITEM_BY_ID.get(i)?.effect?.currentResist ?? 0))); }
}
