// Server-authoritative quest, dialogue and island-interaction handler (Goal 3). It owns no storage and no sockets:
// the host (game.ts, wired by ahoy-2c at integration) supplies a QuestCtx. All progress changes go through the pure engine
// in @ahoy/shared, so a client can only ask; it can never claim a reward, a position or a kill by itself.
import {
  applyEvent, beginTalk, choose, claimQuest, abandonQuest, endTalk, grantItem, indexQuests, refresh, showNode,
  type DialogueDef, type IslandWorldState, type LandProgress, type NpcDef, type QuestC2S, type QuestDef, type QuestEffect,
  type QuestEvent, type QuestS2C,
} from '@ahoy/shared';
import { DEPART, SALTBORN_DIALOGUE, SALTBORN_NPCS, SALTBORN_QUESTS, npcPosition, saltbornLayout, normalizeWeapons, allCaveContainers, type Container } from '@ahoy/shared';

export interface QuestCtx {
  progress(pid: string): LandProgress;
  setProgress(pid: string, p: LandProgress): void;
  /** On-foot position, or null when the player is aboard / swimming (no land interactions then). */
  pos(pid: string): { x: number; z: number } | null;
  addGold(pid: string, n: number): void;
  world: IslandWorldState;
  now(): number;
  send(pid: string, msg: QuestS2C): void;
  /** Everyone sees world changes (repaired dock, cleared cove). */
  broadcast(msg: QuestS2C): void;
  /** Optional: told about every batch of quest effects (the host reacts, e.g. starts a timer when a delivery completes). */
  onEffects?(pid: string, effects: QuestEffect[]): void;
}

export interface QuestContent { quests: QuestDef[]; npcs: NpcDef[]; dialogues: DialogueDef[]; positions?: (n: NpcDef) => { x: number; z: number }; /** Where an NPC is at server time `ms` when they walk about (range checks use this instead of the fixed post). */ livePositions?: (n: NpcDef, ms: number) => { x: number; z: number }; /** Extra visit/discover zones beyond Saltborn's own. */ zones?: { id: string; x: number; z: number; radius: number }[] }

const CONTAINER_RANGE = 3.2, GATHER_RANGE = 2.8, STRUCT_RANGE = 4, NPC_SLACK = 1.5, ZONE_SLACK = 4;
const GATHER_RESPAWN_MS = 90_000;

export class QuestService {
  readonly defs; private readonly npcs = new Map<string, NpcDef>(); private readonly dialogues = new Map<string, DialogueDef>();
  private readonly npcPos = new Map<string, { x: number; z: number }>();
  private readonly live?: (n: NpcDef, ms: number) => { x: number; z: number };
  /** Current position of an NPC: walking NPCs move with the clock, the rest stand at their post. */
  private npcAt(id: string): { x: number; z: number } { const n = this.npcs.get(id)!; return this.live ? this.live(n, this.ctx.now()) : this.npcPos.get(id)!; }
  private readonly gatherReady = new Map<string, number>();   // `${pid}|${gatherable}` -> time it regrows (not persisted)
  private readonly container = new Map<string, Container>([...saltbornLayout().containers, ...allCaveContainers()].map(c => [c.id, c as Container]));
  private readonly gather = new Map(saltbornLayout().gatherables.map(g => [g.id, g]));
  private readonly struct = new Map(saltbornLayout().structures.map(s => [s.id, s]));
  private readonly zones = new Map(saltbornLayout().zones.map(z => [z.id, z]));

  constructor(private readonly ctx: QuestCtx, content?: QuestContent) {
    const c = content ?? { quests: SALTBORN_QUESTS, npcs: SALTBORN_NPCS, dialogues: SALTBORN_DIALOGUE };
    this.defs = indexQuests(c.quests);
    this.live = c.livePositions;
    const pos = c.positions ?? npcPosition;
    for (const n of c.npcs) { this.npcs.set(n.id, n); this.npcPos.set(n.id, pos(n)); }
    for (const d of c.dialogues) this.dialogues.set(d.id, d);
    for (const z of c.zones ?? []) this.zones.set(z.id, z as never);
  }

  /** Call once when a player joins/loads: auto-starts quests and sends state + shared world flags. */
  /** Resend the player's progress (after a merchant purchase changed items outside the quest engine). */
  pushState(pid: string): void { this.ctx.send(pid, { t: 'quest_state', progress: this.ctx.progress(pid), effects: [] }); }

  onJoin(pid: string): void {
    const r = refresh(this.defs, this.ctx.progress(pid));
    this.commit(pid, r.state, r.effects);
    this.ctx.send(pid, { t: 'land_world', flags: this.ctx.world.flags, cleared: this.ctx.world.clearedEncounters });
  }

  /** Entry point for server systems (combat kills, dive finds, encounter clears). Never for client-supplied events. */
  report(pid: string, ev: QuestEvent): void {
    const r = applyEvent(this.defs, this.ctx.progress(pid), ev);
    this.commit(pid, r.state, r.effects);
  }
  /** Re-send the player's current progress (e.g. after the server spent an item outside the engine). */
  sync(pid: string): void { this.ctx.send(pid, { t: 'quest_state', progress: this.ctx.progress(pid), effects: [] }); }
  /** Server grants an item (loot drop, dive pickup, etc.). */
  grant(pid: string, item: string, qty: number): void {
    const r = grantItem(this.defs, this.ctx.progress(pid), item, qty);
    this.commit(pid, r.state, r.effects);
  }
  /**
   * An encounter was cleared. Shared state records it (for respawn/presence, owned by combat/ahoy-2c); objective credit is
   * per player, so pass every participant: a late joiner still gets their own `clear` when they take part.
   */
  encounterCleared(pids: string | string[], encounterId: string, flag?: string): void {
    const w = this.ctx.world;
    if (!w.clearedEncounters.includes(encounterId)) w.clearedEncounters.push(encounterId);
    if (flag) this.setWorldFlag(flag);
    for (const pid of Array.isArray(pids) ? pids : [pids]) this.report(pid, { kind: 'clear', target: encounterId });
  }
  /** The player's ship left Saltborn Cay (host calls this on departure); feeds the final `visit` objective. */
  departed(pid: string): void { this.report(pid, { kind: 'visit', target: DEPART }); }

  handle(pid: string, m: QuestC2S): void {
    const reply = (ok: boolean, message: string) => this.ctx.send(pid, { t: 'quest_result', ok, message });
    const me = this.ctx.pos(pid);
    if (m.t === 'abandon_quest') {
      const r = abandonQuest(this.defs, this.ctx.progress(pid), m.quest);
      return this.commit(pid, r.state, r.effects, true);
    }
    if (!me) return reply(false, 'You must be ashore.');
    const near = (p: { x: number; z: number }, range: number) => Math.hypot(me.x - p.x, me.z - p.z) <= range;
    switch (m.t) {
      case 'npc_talk': {
        const n = this.npcs.get(m.npc);
        if (!n || !near(this.npcAt(n.id), n.range + NPC_SLACK)) return reply(false, 'Too far away.');
        const r = beginTalk(this.defs, this.ctx.progress(pid), n);
        this.commit(pid, r.state, r.effects);
        return this.showDialogue(pid, n, this.dialogues.get(n.dialogue)!.start, []);
      }
      case 'npc_choose': {
        const n = this.npcs.get(m.npc), d = n && this.dialogues.get(n.dialogue);
        if (!n || !d || !near(this.npcAt(n.id), n.range + NPC_SLACK)) return reply(false, 'Too far away.');
        const r = choose(this.defs, this.ctx.progress(pid), d, m.node, m.index);
        this.commit(pid, r.state, r.effects);
        if (r.effects.some(e => e.t === 'rejected')) return reply(false, 'That is not on offer.');
        return this.showDialogue(pid, n, r.next ?? null, r.opens);
      }
      case 'npc_end': {
        const n = this.npcs.get(m.npc);
        if (n) this.ctx.setProgress(pid, endTalk(this.ctx.progress(pid), n));
        return this.ctx.send(pid, { t: 'dialogue', view: null });
      }
      case 'search_container': {
        const c = this.container.get(m.id);
        const p = this.ctx.progress(pid);
        if (!c || !near(c, CONTAINER_RANGE)) return reply(false, 'Nothing to search here.');
        if (c.hiddenUntil && !p.flags.includes(c.hiddenUntil)) return reply(false, 'Nothing to search here.');
        const key = `container:${c.id}`;
        if (p.claimedRewards.includes(key)) return reply(false, 'Already searched.');
        let s: LandProgress = { ...p, claimedRewards: [...p.claimedRewards, key] };
        const fx: QuestEffect[] = [];
        for (const l of c.loot) { const r = grantItem(this.defs, s, l.item, l.qty); s = r.state; fx.push(...r.effects); }
        // Persist weapon ownership for combat (it also accepts the item itself): best tier per family wins.
        const tiers = { ...s.weaponTiers };
        for (const l of c.loot) {
          const m = /^(dagger|cutlass|deagle)_t([1-4])$/.exec(l.item);
          if (m) { const f = m[1] as 'dagger' | 'cutlass' | 'deagle', t = Number(m[2]) as 1 | 2 | 3 | 4; if ((tiers[f] ?? 0) < t) tiers[f] = t; }
        }
        s = { ...s, weaponTiers: tiers };
        const r = applyEvent(this.defs, s, { kind: 'search', target: c.id });
        if (c.gold) fx.push({ t: 'gold', amount: c.gold });
        return this.commit(pid, r.state, [...fx, ...r.effects]);
      }
      case 'gather': {
        const g = this.gather.get(m.id);
        if (!g || !near(g, GATHER_RANGE)) return reply(false, 'Nothing to gather here.');
        const k = `${pid}|${g.id}`;
        if ((this.gatherReady.get(k) ?? 0) > this.ctx.now()) return reply(false, 'Not grown back yet.');
        this.gatherReady.set(k, this.ctx.now() + GATHER_RESPAWN_MS);
        return this.grant(pid, g.item, g.qty);
      }
      case 'repair_structure': {
        const s = this.struct.get(m.id);
        if (!s || !near(s, STRUCT_RANGE)) return reply(false, 'Too far away.');
        const r = applyEvent(this.defs, this.ctx.progress(pid), { kind: 'repair', target: s.id });
        if (!r.effects.some(e => e.t === 'objective_progress')) return reply(false, 'Nothing to repair yet.');
        return this.commit(pid, r.state, r.effects);
      }
      case 'enter_zone': {
        const z = this.zones.get(m.zone);
        if (!z || !near(z, z.radius + ZONE_SLACK)) return reply(false, 'You are not there.');
        // Reaching a zone both visits and discovers it; quests pick whichever kind they use.
        this.report(pid, { kind: 'visit', target: z.id });
        this.report(pid, { kind: 'discover', target: z.id });
        return;
      }
    }
  }

  /** `node` null ends the conversation (the client closes the box; `opens` may still ask it to open a shop/board). */
  private showDialogue(pid: string, n: NpcDef, node: string | null, opens: ('shop' | 'train' | 'board')[]): void {
    const shown = node === null ? undefined : showNode(this.defs, this.ctx.progress(pid), this.dialogues.get(n.dialogue)!, node);
    this.ctx.send(pid, { t: 'dialogue', view: shown
      ? { npc: n.id, node: shown.id, text: shown.text, choices: shown.choices.map(c => { const acc = c.choice.actions?.find(a => a.t === 'accept'); return { index: c.index, text: c.choice.text, ...(acc && acc.t === 'accept' ? { accept: acc.quest } : {}) }; }), opens }
      : opens.length ? { npc: n.id, node: '', text: '', choices: [], opens } : null });
  }

  private setWorldFlag(flag: string): void {
    const w = this.ctx.world;
    if (w.flags.includes(flag)) return;
    w.flags.push(flag);
    this.ctx.broadcast({ t: 'land_world', flags: w.flags, cleared: w.clearedEncounters });
  }

  /** Persist new progress, pay out gold, publish world flags, and tell the client. */
  private commit(pid: string, st: LandProgress, effects: QuestEffect[], notifyReject = false): void {
    // Weapons are single items: a reward claimed after a purchase never duplicates one, and tiers follow the items.
    const state = normalizeWeapons(st);
    this.ctx.setProgress(pid, state);
    for (const e of effects) {
      if (e.t === 'gold') this.ctx.addGold(pid, e.amount);
      else if (e.t === 'flag' && e.world) this.setWorldFlag(e.flag);   // only quest worldChanges are shared; reward flags stay private
    }
    const rej = effects.find(e => e.t === 'rejected');
    if (rej && notifyReject) this.ctx.send(pid, { t: 'quest_result', ok: false, message: (rej as { reason: string }).reason });
    this.ctx.send(pid, { t: 'quest_state', progress: state, effects });
    this.ctx.onEffects?.(pid, effects);
  }
}
