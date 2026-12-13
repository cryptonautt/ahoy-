// Campaign director: runs "The Drowned Crown" (shared/src/campaign.ts) on the authoritative server.
// One Run per captain who launched a stage. The director watches world events (StoryTap), judges the current
// objective each tick, spawns story ships, sends hails + live progress to the captain, and on extraction decides
// whether the stage is cleared and pays the reward. Clients never report progress; they only display it.
import {
  DIVE, FACTION_IDS, HARBOR_POSITIONS, SEABED_CHESTS, islandById, landAt, pushOffIslands, observableSpecies, villageOf, spottableAnimals, onPier, atmosphereAt, SHIP_CLASS_ORDER, SHIP_CLASSES, STAGES, ENDINGS, addCargo, awardXp, cargoUsed, emptyCampaign,
  objectiveList, relativeClass, stageById, stageUnlocked,
  type CampaignEnding, type CampaignRunPublic, type GameEvent, type Hail, type Objective, type Place, type SpawnSpec,
  type StageDef, type StageResult, type SubKind,
} from '@ahoy/shared';
import type { Game, Player } from './game.js';
import type { StoryTap } from './world/world.js';
import type { ServerShip } from './world/ship.js';
import { normalizeCampaign } from './profiles.js';

/** Fraction of a stage's gold paid again when it is replayed (no ship / title / skill rewards). */
const REPLAY_GOLD_FRAC = 0.25;
/** Story ships steer toward their target this often (s) until they are close enough for the normal AI to take over. */
const HUNT_REFRESH_SEC = 1;
/** Seconds an instant objective (the Crown rising) stays up so its hail can be read. */
const LOOT_HOLD_SEC = 4;

interface Run {
  playerId: string;
  shipId: string;
  stage: StageDef;
  objs: Objective[];
  idx: number;
  /** Seconds since this objective began. */
  objSec: number;
  /** Counter for the current objective (fish caught, units salvaged, ships sunk…). */
  count: number;
  /** Seconds accumulated by `survive` / `hold` / evasion. */
  clock: number;
  /** Spawns not yet released for this objective. */
  pending: { spec: SpawnSpec; at: number }[];
  /** Story ships this objective spawned. */
  spawned: string[];
  /** Everything this run ever spawned (cleaned up at the end). */
  all: Set<string>;
  huntClock: number;
  sent: string;
  /** `loot` already applied for this objective. */
  looted: boolean;
  /** Sub-missions (StageDef.subs order): live counters and completion. */
  subCount: number[];
  subDone: boolean[];
  /** Seconds since launch. */
  total: number;
  /** Species seen while diving: this objective, and the whole voyage. */
  seen: Set<string>;
  seenAll: Set<string>;
  /** Island animal species spotted on foot: this objective, and the whole voyage. */
  spotted: Set<string>;
  spottedAll: Set<string>;
  /** The ship was moored on the previous tick (so a mooring is counted once). */
  wasMoored: boolean;
}

export class CampaignDirector implements StoryTap {
  readonly runs = new Map<string, Run>();
  constructor(private game: Game) {}

  // ───────── Lifecycle ─────────

  /** Begin a stage for a freshly launched captain. The caller has validated unlocks. */
  start(player: Player, ship: ServerShip, stageId: number): void {
    const stage = stageById(stageId);
    if (!stage) return;
    this.end(player.id, false);
    const run: Run = {
      playerId: player.id, shipId: ship.id, stage, objs: objectiveList(stage), idx: 0, objSec: 0, count: 0, clock: 0,
      pending: [], spawned: [], all: new Set(), huntClock: 0, sent: '', looted: false,
      subCount: stage.subs.map(() => 0), subDone: stage.subs.map(() => false), total: 0, seen: new Set(), seenAll: new Set(), spotted: new Set(), spottedAll: new Set(), wasMoored: false,
    };
    this.runs.set(player.id, run);
    this.begin(run, ship);
  }

  /** The run is over (extracted, sunk, abandoned). Removes leftover story ships. */
  end(playerId: string, notify = true): void {
    const run = this.runs.get(playerId);
    if (!run) return;
    this.runs.delete(playerId);
    for (const id of run.all) {
      const s = this.game.world.ships.get(id);
      if (s && !s.sinking) this.game.world.ships.delete(id);
    }
    if (notify) this.game.send(playerId, { t: 'campaign_run', run: null });
  }

  /** Called when a captain tries to launch a stage; returns an error message or null. */
  canStart(player: Player, stageId: number): string | null {
    if (!stageById(stageId)) return 'No such stage';
    if (!stageUnlocked(player.profile.campaign, stageId)) return 'Clear the earlier stages first';
    return null;
  }

  /** Where a stage voyage begins: along harbor → world centre. */
  startPoint(stageId: number, faction: keyof typeof HARBOR_POSITIONS): { x: number; z: number } | null {
    const lerp = stageById(stageId)?.startLerp;
    if (!lerp) return null;
    const h = HARBOR_POSITIONS[faction];
    return { x: h.x * (1 - lerp), z: h.z * (1 - lerp) };
  }

  // ───────── StoryTap (world events) ─────────

  onEvent(e: GameEvent): void {
    for (const run of this.runs.values()) {
      const o = run.objs[run.idx];
      switch (e.e) {
        case 'fish_caught':
          if (e.shipId !== run.shipId) break;
          if (o?.kind === 'fish') run.count += e.amount;
          this.bump(run, 'fish', e.amount);
          break;
        case 'ship_sunk': {
          if (e.byShipId !== run.shipId) break;
          const sunk = this.game.world.ships.get(e.shipId);
          if (!sunk?.isNpc) break;
          if (o?.kind === 'sink') run.count++;
          this.bump(run, 'sink', 1);
          break;
        }
        case 'boarded':
          if (e.playerId !== run.playerId) break;
          if (o?.kind === 'board' && run.all.has(e.shipId)) run.count++;
          this.bump(run, 'board', 1);
          break;
        case 'sabotage_planted':
          if (e.byPlayerId !== run.playerId) break;
          if (o?.kind === 'sabotage' && run.all.has(e.shipId)) run.count++;
          this.bump(run, 'sabotage', 1);
          break;
        case 'chest_collected':
          if (e.shipId === run.shipId) this.bump(run, 'chest', 1);
          break;
        case 'jumped':
          if (e.playerId === run.playerId) this.bump(run, 'jump', 1);
          break;
      }
    }
  }

  onSalvage(ship: ServerShip, units: number): void {
    const run = this.runs.get(ship.captainId ?? '');
    if (!run || run.shipId !== ship.id) return;
    if (run.objs[run.idx]?.kind === 'salvage') run.count += units;
    this.bump(run, 'salvage', units);
  }

  /** voyage.ts: a merchant trade went through. */
  onTrade(ship: ServerShip, op: 'buy' | 'sell'): void {
    const run = this.runs.get(ship.captainId ?? '');
    if (!run || run.shipId !== ship.id) return;
    if (run.objs[run.idx]?.kind === op) run.count++;
    this.bump(run, op, 1);
  }

  /** world hook: a hull repair finished. */
  onRepair(ship: ServerShip): void {
    const run = this.runs.get(ship.captainId ?? '');
    if (!run || run.shipId !== ship.id) return;
    if (run.objs[run.idx]?.kind === 'repair') run.count++;
    this.bump(run, 'repair', 1);
  }

  /** Count towards every counting sub-mission of this kind; announce the ones that just completed. */
  private bump(run: Run, kind: SubKind, amount: number): void {
    run.stage.subs.forEach((sub, i) => {
      if (sub.kind !== kind || run.subDone[i]) return;
      run.subCount[i] += amount;
      if (run.subCount[i] >= sub.n) {
        run.subDone[i] = true;
        this.game.send(run.playerId, { t: 'sub_done', stage: run.stage.id, id: sub.id, text: sub.text, gold: sub.gold });
      }
    });
  }

  // ───────── Tick ─────────

  tick(dt: number): void {
    if (this.runs.size === 0) return;
    const w = this.game.world;
    for (const run of [...this.runs.values()]) {
      const ship = w.ships.get(run.shipId);
      if (!ship || ship.sinking || ship.captainId !== run.playerId) { this.end(run.playerId); continue; }
      run.objSec += dt; run.total += dt;
      this.watchDiver(run, dt);
      this.watchWalker(run, dt);
      const moored = ship.dock?.phase === 'moored';
      if (moored && !run.wasMoored) this.bump(run, 'dock', 1);
      run.wasMoored = !!moored;
      this.releaseSpawns(run, ship);
      this.hunt(run, ship, dt);
      let guard = 0;
      while (guard++ < 4 && this.judge(run, ship, dt)) { dt = 0; /* chain objectives that are already satisfied */ }
      this.publish(run, ship);
    }
    // Story ships whose run is gone (server restart) are cleared.
    for (const s of w.ships.values()) if (s.story && !this.runs.has(s.story.playerId)) w.ships.delete(s.id);
  }

  /** On foot ashore: which island animals are within a few strides (for `spot` objectives and `animals` sub-missions). */
  private watchWalker(run: Run, dtSec: number): void {
    const sw = this.swimmer(run);
    if (!sw || !sw.ashore || sw.state.phase !== 'swimming') return;
    // After dark and in the rain the island looks different: count the time ashore for the weather sub-missions.
    const sky = atmosphereAt(this.game.now());
    if (sky.daylight < 0.25) this.bump(run, 'night', dtSec);
    if (sky.rain > 0.45 || sky.storm > 0.3) this.bump(run, 'storm', dtSec);
    for (const sp of spottableAnimals(sw.state.x, sw.state.z, this.game.now() / 1000, sky)) {
      run.spotted.add(sp);
      if (run.spottedAll.has(sp)) continue;
      run.spottedAll.add(sp);
      run.stage.subs.forEach((sub, i) => {
        if (sub.kind !== 'animals' || run.subDone[i]) return;
        run.subCount[i] = run.spottedAll.size;
        if (run.spottedAll.size >= sub.n) { run.subDone[i] = true; this.game.send(run.playerId, { t: 'sub_done', stage: run.stage.id, id: sub.id, text: sub.text, gold: sub.gold }); }
      });
    }
  }

  /** The player's body: the swimmer record while overboard (or ashore), else null. */
  private swimmer(run: Run) { return this.game.world.swimmers.get(run.playerId) ?? null; }

  /** Diving bookkeeping: time underwater and the species in view (for `observe` objectives and sub-missions). */
  private watchDiver(run: Run, dt: number): void {
    const sw = this.swimmer(run);
    if (!sw || (sw.depth ?? 0) <= 0.4 || sw.state.phase === 'dead') return;
    this.bump(run, 'dive', dt);
    const t = this.game.now() / 1000;
    for (const sp of observableSpecies(sw.state.x, sw.state.z, sw.depth ?? 0, t)) {
      if (!run.seen.has(sp)) run.seen.add(sp);
      if (!run.seenAll.has(sp)) {
        run.seenAll.add(sp);
        run.stage.subs.forEach((sub, i) => { if (sub.kind === 'species' && !run.subDone[i]) { run.subCount[i] = run.seenAll.size; if (run.seenAll.size >= sub.n) { run.subDone[i] = true; this.game.send(run.playerId, { t: 'sub_done', stage: run.stage.id, id: sub.id, text: sub.text, gold: sub.gold }); } } });
      }
    }
  }

  /** Judge the current objective; returns true if it completed (the next objective began). */
  private judge(run: Run, ship: ServerShip, dt: number): boolean {
    const o = run.objs[run.idx];
    if (!o || o.kind === 'extract') return false;
    let done = false;
    switch (o.kind) {
      case 'reach': { const p = this.resolve(o.place, ship); done = !!p && dist(ship, p) <= (o.r ?? 80); break; }
      case 'dock': done = ship.dock?.phase === 'moored' && !!o.place && 'island' in o.place && ship.dock.islandId === o.place.island; break;
      case 'landfall': {
        const sw = this.swimmer(run);
        const isl = sw && sw.ashore ? (landAt(sw.state.x, sw.state.z) ?? onPier(sw.state.x, sw.state.z)) : null;
        done = !!isl && isl.id === (o.place && 'island' in o.place ? o.place.island : '');
        break;
      }
      case 'dive': {
        const sw = this.swimmer(run), p = this.resolve(o.place, ship);
        if (sw && p && (sw.depth ?? 0) > 0.8 && Math.hypot(sw.state.x - p.x, sw.state.z - p.z) <= Math.max(o.r ?? DIVE.chestRange, DIVE.chestRange)) {
          done = true;
          const chest = SEABED_CHESTS.find(c => Math.hypot(c.x - p.x, c.z - p.z) < 3);
          if (chest) ship.purse += chest.gold;
        }
        break;
      }
      case 'observe': done = run.seen.size >= (o.n ?? 1); break;
      case 'spot': done = run.spotted.size >= (o.n ?? 1); break;
      case 'fish': case 'salvage': case 'sell': case 'buy': case 'sink': case 'board': case 'sabotage':
        done = run.count >= (o.n ?? 1); break;
      case 'repair':
        done = run.count >= (o.n ?? 1) || (ship.hull >= ship.maxHull - 0.5 && ship.holes.length === 0 && !ship.repairing); break;
      case 'survive': run.clock += dt; done = run.clock >= (o.sec ?? 60); break;
      case 'hold': {
        if (o.ashore) {
          const sw = this.swimmer(run);
          const isl = sw && sw.ashore ? (landAt(sw.state.x, sw.state.z) ?? onPier(sw.state.x, sw.state.z)) : null;
          if (isl && o.place && 'island' in o.place && isl.id === o.place.island) run.clock += dt;
          else if (isl && o.place && 'village' in o.place) {
            const v = villageOf(o.place.village);
            if (v && Math.hypot(sw!.state.x - v.x, sw!.state.z - v.z) <= (o.r ?? 40)) run.clock += dt;
          }
          done = run.clock >= (o.sec ?? 30); break;
        }
        const p = this.resolve(o.place, ship);
        if (p && dist(ship, p) <= (o.r ?? 100)) run.clock += dt;
        done = run.clock >= (o.sec ?? 30); break;
      }
      case 'defeat': {
        if (run.pending.length > 0 || run.spawned.length === 0) break;
        const alive = run.spawned.map(id => this.game.world.ships.get(id)).filter((s): s is ServerShip => !!s && !s.sinking);
        if (alive.length === 0) { done = true; break; }
        if (o.evadeDist) {
          const clear = alive.every(s => dist(ship, s) > o.evadeDist!);
          run.clock = clear ? run.clock + dt : 0;
          done = run.clock >= (o.evadeSec ?? 15);
        }
        break;
      }
      case 'loot': {
        if (!run.looted) {
          run.looted = true;
          const need = o.n ?? 1, cap = SHIP_CLASSES[ship.shipClass].cargoCapacity;
          // Make room: the Crown outweighs fish and trade goods.
          for (const k of ['fish', 'trade_goods', 'materials'] as const) {
            while (cargoUsed(ship.cargo) + need > cap && ship.cargo[k] > 0) ship.cargo[k]--;
          }
          addCargo(ship.cargo, 'treasure', need, cap);
        }
        done = run.objSec >= LOOT_HOLD_SEC; break;
      }
    }
    if (!done) return false;
    if (o.hailDone) this.say(run.playerId, run.stage.id, o.hailDone);
    run.idx++;
    this.begin(run, ship);
    return true;
  }

  /** Start the objective at run.idx: reset counters, queue its spawns, say its opening line. */
  private begin(run: Run, ship: ServerShip): void {
    const o = run.objs[run.idx];
    // An objective that spawns nothing of its own (e.g. "finish Rook's ship") keeps working on the previous ships.
    const inherit = !!o && !o.spawn?.length && (o.kind === 'defeat' || o.kind === 'board' || o.kind === 'sabotage');
    // Spawns that had not appeared yet when the last objective ended still come, after the time they had left.
    const carried = run.pending.map(p => ({ spec: p.spec, at: Math.max(0, p.at - run.objSec) }));
    run.objSec = 0; run.count = 0; run.clock = 0; run.looted = false; run.spawned = inherit ? run.spawned : []; run.pending = carried;
    run.sent = ''; run.seen = new Set(); run.spotted = new Set();
    if (!o) return;
    for (const spec of o.spawn ?? []) run.pending.push({ spec, at: spec.afterSec ?? 0 });
    if (o.hailStart) this.say(run.playerId, run.stage.id, o.hailStart);
    this.releaseSpawns(run, ship);
    this.publish(run, ship);
  }

  private releaseSpawns(run: Run, ship: ServerShip): void {
    if (run.pending.length === 0) return;
    const now = this.game.now();
    run.pending = run.pending.filter(p => {
      if (run.objSec < p.at) return true;
      this.spawn(run, ship, p.spec, now);
      return false;
    });
  }

  private spawn(run: Run, ship: ServerShip, spec: SpawnSpec, now: number): void {
    const cls = relativeClass(ship.shipClass, spec.rel, SHIP_CLASS_ORDER);
    const base = spec.at ? this.resolve(spec.at, ship) : null;
    for (let i = 0; i < spec.count; i++) {
      // Spread in a line abeam; `ahead` is measured along the player's heading.
      const side = (i - (spec.count - 1) / 2) * 70;
      let x: number, z: number;
      if (base) { x = base.x + side; z = base.z; }
      else {
        const a = spec.ahead ?? 260, fx = Math.sin(ship.heading), fz = Math.cos(ship.heading);
        x = ship.x + fx * a + fz * side; z = ship.z + fz * a - fx * side;
      }
      const name = spec.count > 1 ? `${spec.name} ${i + 1}` : spec.name;
      const s = this.game.world.spawnStoryShip({ name, shipClass: cls, x, z, playerId: run.playerId, stage: run.stage.id, targetId: ship.id, now });
      run.spawned.push(s.id); run.all.add(s.id);
    }
    if (spec.hail) this.say(run.playerId, run.stage.id, spec.hail);
  }

  /** Story ships sail toward the player until the normal NPC AI (aggro range) takes over. */
  private hunt(run: Run, ship: ServerShip, dt: number): void {
    run.huntClock += dt;
    if (run.huntClock < HUNT_REFRESH_SEC) return;
    run.huntClock = 0;
    for (const id of run.all) {
      const s = this.game.world.ships.get(id);
      if (!s || s.sinking || !s.npc) continue;
      s.npc.waypoint = { x: ship.x, z: ship.z };
    }
  }

  // ───────── Places & marks ─────────

  private resolve(place: Place | undefined, ship: ServerShip): { x: number; z: number } | null {
    if (!place) return null;
    if ('x' in place) return { x: place.x, z: place.z };
    const w = this.game.world;
    if ('harbor' in place) {
      const f = ship.faction === 'npc' ? null : ship.faction;
      if (!f) return null;
      const h = HARBOR_POSITIONS[f];
      // A point on the harbour's line to the centre. Since the islands grew, it can fall on one: move it out to sea.
      const p = pushOffIslands(h.x * place.harbor, h.z * place.harbor, 40);
      return { x: p.x, z: p.z };
    }
    if ('village' in place) { const v = villageOf(place.village); return v ? { x: v.x, z: v.z } : null; }
    if ('island' in place) { const isl = islandById(place.island); return isl ? { x: isl.x, z: isl.z } : null; }
    if ('rival' in place) {
      const rivals = FACTION_IDS.filter(f => f !== ship.faction);
      const f = rivals[Math.max(0, Math.min(rivals.length - 1, Math.round(place.rival) - 1))];
      return f ? { x: HARBOR_POSITIONS[f].x, z: HARBOR_POSITIONS[f].z } : null;
    }
    const nearest = <T extends { x: number; z: number }>(list: Iterable<T>, ok: (t: T) => boolean = () => true): T | null => {
      let best: T | null = null, bd = Infinity;
      for (const t of list) { if (!ok(t)) continue; const d = dist(ship, t); if (d < bd) { bd = d; best = t; } }
      return best;
    };
    switch (place.nearest) {
      case 'wreck': return nearest(w.wrecks, x => x.remaining > 0);
      case 'merchant': return nearest(w.merchants);
      case 'npc': return nearest(w.ships.values(), s => s.isNpc && !s.sinking && !s.story);
      case 'extract': {
        const f = ship.faction === 'npc' ? null : ship.faction;
        const spots: { x: number; z: number }[] = [...w.zones];
        if (f) spots.push(HARBOR_POSITIONS[f]);
        return nearest(spots);
      }
    }
  }

  /** The place to point the captain at for the current objective. */
  private mark(run: Run, ship: ServerShip): { x: number; z: number } | null {
    const o = run.objs[run.idx];
    if (!o) return null;
    if (o.kind === 'extract') return this.resolve({ nearest: 'extract' }, ship);
    if (o.kind === 'defeat' || o.kind === 'board' || o.kind === 'sabotage') {
      let best: ServerShip | null = null, bd = Infinity;
      for (const id of run.spawned) {
        const s = this.game.world.ships.get(id);
        if (s && !s.sinking) { const d = dist(ship, s); if (d < bd) { bd = d; best = s; } }
      }
      return best ? { x: best.x, z: best.z } : null;
    }
    return this.resolve(o.place, ship);
  }

  // ───────── Messages to the captain ─────────

  private say(playerId: string, stage: number, h: Hail): void {
    this.game.send(playerId, { t: 'story', who: h.who, text: h.text, stage });
  }

  private publish(run: Run, ship: ServerShip): void {
    const o = run.objs[run.idx];
    if (!o) return;
    const goal = o.kind === 'survive' || o.kind === 'hold' ? (o.sec ?? 0) : ['fish', 'salvage', 'sell', 'buy', 'sink', 'repair', 'sabotage', 'observe', 'spot'].includes(o.kind) ? Math.ceil(o.n ?? 1) : 0;
    const progress = o.kind === 'survive' || o.kind === 'hold' ? Math.floor(run.clock) : o.kind === 'observe' ? Math.min(goal, run.seen.size) : o.kind === 'spot' ? Math.min(goal, run.spotted.size) : Math.min(goal, Math.floor(run.count));
    const m = this.mark(run, ship);
    const view: CampaignRunPublic = {
      stage: run.stage.id, objective: run.idx, progress, goal,
      mark: m ? { x: Math.round(m.x / 5) * 5, z: Math.round(m.z / 5) * 5 } : null,
      subs: run.stage.subs.map((sub, i) => ({ progress: Math.min(sub.n, Math.floor(run.subCount[i])), done: run.subDone[i] })),
    };
    const sig = JSON.stringify(view);
    if (sig === run.sent) return;
    run.sent = sig;
    this.game.send(run.playerId, { t: 'campaign_run', run: view });
  }

  // ───────── Extraction ─────────

  /**
   * The captain extracted. Decide whether the stage is cleared, pay the reward and return the result for the captain's
   * voyage result. Must run BEFORE endVoyage so the profile the client receives already holds the rewards.
   */
  onExtract(ship: ServerShip): StageResult | null {
    const run = this.runs.get(ship.captainId ?? '');
    if (!run || run.shipId !== ship.id) return null;
    const player = this.game.players.get(run.playerId);
    const cur = run.objs[run.idx];
    this.end(run.playerId, true);
    if (!player) return null;
    const stage = run.stage;
    // Sub-missions judged at the quay: hull and time are checked now, the rest were counted all voyage.
    const hullPct = ship.maxHull > 0 ? (ship.hull / ship.maxHull) * 100 : 0;
    const subDone = stage.subs.map((sub, i) => sub.kind === 'hull' ? hullPct >= sub.n : sub.kind === 'time' ? run.total <= sub.n : run.subDone[i]);
    if (!cur || cur.kind !== 'extract') {
      return { stage: stage.id, cleared: false, firstClear: false, goldBonus: 0, materialsBonus: 0,
        subs: stage.subs.map((sub, i) => ({ id: sub.id, done: subDone[i], gold: 0 })), subGold: 0,
        note: `Stage unfinished: ${cur ? cur.text.replace('{n}', '').trim() : 'objective incomplete'}` };
    }
    const p = player.profile;
    const camp = p.campaign = normalizeCampaign(p.campaign ?? emptyCampaign());
    const first = stage.id > camp.cleared;
    const r = stage.reward;
    const result: StageResult = { stage: stage.id, cleared: true, firstClear: first, goldBonus: 0, materialsBonus: 0 };
    result.goldBonus = first ? r.gold : Math.floor(r.gold * REPLAY_GOLD_FRAC);
    // Sub-missions pay once each, ever, on a cleared stage.
    const subs: NonNullable<StageResult['subs']> = [];
    let subGold = 0;
    stage.subs.forEach((sub, i) => {
      const key = `${stage.id}.${sub.id}`;
      const pay = subDone[i] && !camp.subs.includes(key);
      if (pay) {
        camp.subs.push(key); subGold += sub.gold;
        if (sub.xp) this.levelUp(p.id, sub.xp.id, awardXp(p, sub.xp.id, sub.xp.xp));
      }
      subs.push({ id: sub.id, done: subDone[i], gold: pay ? sub.gold : 0 });
    });
    result.subs = subs; result.subGold = subGold;
    p.gold += result.goldBonus + subGold;
    if (first) {
      result.materialsBonus = r.materials ?? 0;
      p.materials += result.materialsBonus;
      if (r.skill) { const lv = awardXp(p, r.skill.id, r.skill.xp); this.levelUp(p.id, r.skill.id, lv); }
      if (r.ship && !p.ownedShips.includes(r.ship)) { p.ownedShips.push(r.ship); result.unlockedShip = r.ship; }
      if (r.title) { result.title = r.title; if (!camp.titles.includes(r.title)) camp.titles.push(r.title); }
      camp.cleared = stage.id;
    }
    this.game.store.markDirty();
    this.game.log(`${p.name} cleared campaign stage ${stage.id} (${stage.title})${first ? '' : ' [replay]'}`);
    return result;
  }

  private levelUp(playerId: string, skill: Parameters<typeof awardXp>[1], lv: ReturnType<typeof awardXp>): void {
    if (lv.skillLevel) this.game.world.emit({ e: 'level_up', playerId, skill, level: lv.skillLevel });
    if (lv.playerLevel) this.game.world.emit({ e: 'level_up', playerId, skill: null, level: lv.playerLevel });
  }

  // ───────── Ending choice ─────────

  chooseEnding(player: Player, choice: CampaignEnding): void {
    const p = player.profile;
    const camp = p.campaign = normalizeCampaign(p.campaign);
    if (camp.cleared < STAGES.length) { this.game.error(player, 'Clear the final stage first'); return; }
    if (camp.ending) { this.game.error(player, 'You have already chosen your ending'); return; }
    camp.ending = choice;
    const title = ENDINGS[choice].title;
    if (!camp.titles.includes(title)) camp.titles.push(title);
    this.game.profileChanged(player);
  }
}

function dist(a: { x: number; z: number }, b: { x: number; z: number }): number { return Math.hypot(a.x - b.x, a.z - b.z); }
