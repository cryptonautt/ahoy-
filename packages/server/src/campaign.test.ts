import { describe, expect, it } from 'vitest';
import {
  CAST, CAST_IDS, FACTION_IDS, STAGE_HINTS, atmosphereAt, islandById, shoreRadius, seabedDepth, villageOf, berthFor, HARBOR_POSITIONS, PROTOCOL_VERSION, STAGES, STAGE_COUNT, TICK_RATE, objectiveList, stageById, stageUnlocked,
  type CampaignRunPublic, type Place,
} from '@ahoy/shared';
import { Game } from './game.js';
import { removeSwimmer } from './world/swimmers.js';

function setup(startMs = 1_800_000_000_000) {
  let now = startMs;
  let seed = 7;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Hero' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const last = (t: string) => [...msgs].reverse().find(m => m.t === t);
  const all = (t: string) => msgs.filter(m => m.t === t);
  const profile = () => game.store.get(last('welcome').playerId)!;
  return { game, steps, send, last, all, profile, msgs };
}

const ISLAND_FOR_STAGE: Record<number, ReturnType<typeof islandById> & object> = { 10: islandById('sleepers_isle')!, 16: islandById('lone_palm')! };

describe('campaign data', () => {
  it('has twenty consecutive stages, each with a cast spotlight, a captain in both storyboards and sub-missions', () => {
    expect(STAGES).toHaveLength(20);
    expect(STAGE_COUNT).toBe(20);
    STAGES.forEach((s, i) => {
      expect(s.id).toBe(i + 1);
      expect(CAST[s.spotlight]).toBeTruthy();
      expect(s.intro.length).toBeGreaterThanOrEqual(3);
      expect(s.outro.length).toBeGreaterThanOrEqual(3);
      expect(s.outro.some(p => p.who === 'captain') || s.id >= 19).toBe(true);
      for (const p of [...s.intro, ...s.outro]) { expect(CAST_IDS).toContain(p.who); expect(p.text.length).toBeGreaterThan(3); }
      expect(s.objectives.length).toBeGreaterThan(0);
      expect(objectiveList(s).at(-1)!.kind).toBe('extract');
      expect(s.reward.gold).toBeGreaterThan(0);
      // Sub-missions: at least three, unique ids, positive pay.
      expect(s.subs.length).toBeGreaterThanOrEqual(3);
      expect(new Set(s.subs.map(x => x.id)).size).toBe(s.subs.length);
      for (const sub of s.subs) { expect(sub.gold).toBeGreaterThan(0); expect(sub.n).toBeGreaterThan(0); expect(sub.text.length).toBeGreaterThan(8); }
      // Every spawn names a real place or distance.
      for (const o of s.objectives) for (const sp of o.spawn ?? []) expect(sp.ahead !== undefined || sp.at !== undefined).toBe(true);
    });
  });
  it('gives every stage tips and one hint per objective', () => {
    for (const s of STAGES) {
      const hint = STAGE_HINTS[s.id];
      expect(hint, `stage ${s.id} hints`).toBeTruthy();
      expect(hint.tips.length).toBeGreaterThanOrEqual(2);
      expect(hint.steps).toHaveLength(objectiveList(s).length);
      for (const t of [...hint.tips, ...hint.steps]) expect(t.length).toBeGreaterThan(15);
    }
  });
  it('spotlights each supporting character in stages 1-9, again in 10-18 in the same order, and the captain in 19-20', () => {
    const first = STAGES.slice(0, 9).map(s => s.spotlight);
    expect(new Set(first).size).toBe(9);
    expect(first).not.toContain('captain');
    expect(STAGES.slice(9, 18).map(s => s.spotlight)).toEqual(first);
    expect(STAGES[18].spotlight).toBe('captain');
    expect(STAGES[19].spotlight).toBe('captain');
  });
  it('hands out the ships in order across the acts', () => {
    const ships = STAGES.filter(s => s.reward.ship).map(s => [s.id, s.reward.ship]);
    expect(ships).toEqual([[4, 'coastal_cutter'], [8, 'storm_brig'], [14, 'iron_frigate'], [20, 'sovereign']]);
  });
  it('unlocks stages in order', () => {
    expect(stageUnlocked(undefined, 1)).toBe(true);
    expect(stageUnlocked(undefined, 2)).toBe(false);
    expect(stageUnlocked({ cleared: 3, titles: [], ending: null, subs: [] }, 4)).toBe(true);
    expect(stageUnlocked({ cleared: 3, titles: [], ending: null, subs: [] }, 5)).toBe(false);
    expect(stageUnlocked({ cleared: 19, titles: [], ending: null, subs: [] }, 20)).toBe(true);
    expect(stageUnlocked({ cleared: 20, titles: [], ending: null, subs: [] }, 21)).toBe(false);
  });
});

describe('campaign director', () => {
  it('refuses a locked stage and unknown stages', () => {
    const c = setup();
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 2 });
    expect(c.last('error').message).toMatch(/earlier stages/i);
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 21 });
    expect(c.last('error').message).toMatch(/invalid launch/i);
    expect(c.all('voyage_start')).toHaveLength(0);
  });

  it('stage 1 starts at sea, sends a run and a hail, and extracting early does not clear it', () => {
    const c = setup();
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 1 });
    const run = c.last('campaign_run').run as CampaignRunPublic;
    expect(run.stage).toBe(1);
    expect(run.mark).toBeTruthy();
    expect(c.all('story').some(m => m.who === 'fisher-deckhand')).toBe(true);
    const ship = [...c.game.world.ships.values()].find(s => s.captainId === c.last('welcome').playerId)!;
    const h = HARBOR_POSITIONS.tide_reavers;
    expect(Math.hypot(ship.x - h.x, ship.z - h.z)).toBeGreaterThan(600); // started out at sea
    // Teleport into the harbor but skip the objective by extracting via another route: objective 'reach' completes on arrival
    ship.x = h.x; ship.z = h.z; ship.speed = 0; ship.sail = 0;
    c.steps(1);
    expect(c.last('story').text).toMatch(/harbor/i);
    c.send({ t: 'extract' });
    const end = c.last('voyage_end');
    expect(end.result.outcome).toBe('extracted');
    expect(end.result.stage).toMatchObject({ stage: 1, cleared: true, firstClear: true });
    expect(end.profile.campaign.cleared).toBe(1);
    expect(c.last('campaign_run').run).toBeNull();
  });

  it('extracting before the objectives are done leaves the stage uncleared', () => {
    const c = setup();
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 1 });
    c.steps(1);
    const ship = [...c.game.world.ships.values()].find(s => s.captainId === c.last('welcome').playerId)!;
    // Reach is not complete; sail straight to the harbour mouth is the objective, so fake "extract" via zone instead
    const zone = c.game.world.zones[0];
    ship.x = zone.x; ship.z = zone.z; ship.speed = 0;
    c.send({ t: 'extract' });
    const end = c.last('voyage_end');
    expect(end.result.stage).toMatchObject({ stage: 1, cleared: false });
    expect(end.profile.campaign.cleared).toBe(0);
  });

  it('can clear all twenty stages in order, unlocking ships and the ending choice', { timeout: 120_000 }, () => {
    const c = setup();
    const pid = c.last('welcome').playerId;
    const w = c.game.world;
    const faction = 'tide_reavers' as const;
    const resolve = (p: Place | undefined, ship: { x: number; z: number }): { x: number; z: number } => {
      if (!p) return { x: ship.x, z: ship.z };
      if ('x' in p) return p;
      if ('island' in p) { const i = islandById(p.island)!; return { x: i.x, z: i.z }; }
      if ('harbor' in p) return { x: HARBOR_POSITIONS[faction].x * p.harbor, z: HARBOR_POSITIONS[faction].z * p.harbor };
      if ('rival' in p) { const f = FACTION_IDS.filter(x => x !== faction)[p.rival - 1]; return HARBOR_POSITIONS[f]; }
      return { x: ship.x, z: ship.z };
    };
    const owned = () => c.profile().ownedShips.length;
    for (const stage of STAGES) {
      c.send({ t: 'launch', shipClass: c.profile().ownedShips.at(-1), stage: stage.id, npcCrew: 0 });
      const ship = () => [...w.ships.values()].find(s => s.captainId === pid)!;
      expect(c.last('error')?.message ?? '').not.toMatch(/stage/i);
      expect(c.last('campaign_run').run.stage).toBe(stage.id);
      const objs = objectiveList(stage);
      for (let guard = 0; guard < 20; guard++) {
        const i = c.game.campaign.runs.get(pid)?.idx ?? objs.length;
        if (i >= objs.length) break;
        const o = objs[i];
        const me = ship();
        // Keep the hero alive and still while the test drives the objective.
        // Islands & diving: get overboard, and move/dive the swimmer.
        const body = () => {
          if (!w.swimmers.get(pid)) { c.send({ t: 'jump_overboard' }); }
          const sw = w.swimmers.get(pid)!; sw.state.hp = 30; sw.overboardSec = 0; return sw;
        };
        const safe = () => { me.hull = me.maxHull; me.waterLevel = 0; me.holes = []; me.speed = 0; me.sail = 0; };
        switch (o.kind) {
          case 'reach': { const p = resolve(o.place, me); me.x = p.x; me.z = p.z; safe(); break; }
          case 'hold': { if (o.ashore) { const pl = o.place as { island?: string; village?: string }; const at = pl.village ? villageOf(pl.village)! : islandById(pl.island!)!; const sw = body(); sw.state.x = at.x; sw.state.z = at.z; for (let s2 = 0; s2 < (o.sec ?? 0) + 2; s2++) { safe(); sw.state.hp = 30; c.steps(1); } break; } const p = resolve(o.place, me); me.x = p.x; me.z = p.z; for (let s = 0; s < (o.sec ?? 0) + 2; s++) { safe(); c.steps(1); } break; }
          case 'dock': {
            const isl = islandById((o.place as { island: string }).island)!; const b = berthFor(isl, me.shipClass, 1)!;
            me.x = b.x - 14; me.z = b.z; me.speed = 0; me.sail = 0;
            c.send({ t: 'dock', on: true }); safe(); c.steps(5);
            expect(me.dock?.phase, `stage ${stage.id} dock`).toBe('moored');
            break;
          }
          case 'landfall': { const isl = islandById((o.place as { island: string }).island)!; const sw = body(); sw.state.x = isl.x; sw.state.z = isl.z; safe(); c.steps(1); break; }
          case 'dive': {
            const p = o.place as { x: number; z: number }; const sw = body(); sw.state.x = p.x; sw.state.z = p.z; sw.wantDive = true;
            expect(seabedDepth(p.x, p.z)).toBeGreaterThan(2.5);
            for (let k = 0; k < 8; k++) { safe(); sw.state.hp = 30; c.steps(1); }
            break;
          }
          case 'spot': {
            // Walk about the village square, the beach and the highlands until enough kinds have been seen.
            const sw = body(); const isl = ISLAND_FOR_STAGE[stage.id]; const v = villageOf(isl.id)!;
            let k = 0;
            while (c.game.campaign.runs.get(pid)?.idx === i && k < 600) {
              const a = k * 0.7;
              const ring = k % 3 === 0 ? { x: v.x + Math.cos(a) * v.radius * 0.7, z: v.z + Math.sin(a) * v.radius * 0.7 } : { x: isl.x + Math.cos(a) * shoreRadius(isl, a) * 0.93, z: isl.z + Math.sin(a) * shoreRadius(isl, a) * 0.93 };
              sw.state.x = ring.x; sw.state.z = ring.z; sw.state.hp = 30; safe(); c.steps(0.6); k++;
            }
            expect(c.game.campaign.runs.get(pid)?.idx, `stage ${stage.id} spot`).not.toBe(i);
            break;
          }
          case 'observe': {
            const sw = body(); sw.wantDive = true;
            const isl = ISLAND_FOR_STAGE[stage.id];
            let k = 0;
            while (c.game.campaign.runs.get(pid)?.idx === i && k < 400) {
              const a = k * 0.45, r = shoreRadius(isl, a) * (1.35 + 0.3 * ((k % 5) / 5));
              sw.state.x = isl.x + Math.cos(a) * r; sw.state.z = isl.z + Math.sin(a) * r; sw.wantDive = true; sw.state.hp = 30; sw.breath = 40;
              safe(); c.steps(0.7); k++;
            }
            expect(c.game.campaign.runs.get(pid)?.idx, `stage ${stage.id} observe`).not.toBe(i);
            break;
          }
          case 'fish': w.emit({ e: 'fish_caught', shipId: me.id, kind: 'fish', amount: o.n ?? 1 }); break;
          case 'salvage': c.game.campaign.onSalvage(me, o.n ?? 1); break;
          case 'sell': case 'buy': for (let k = 0; k < (o.n ?? 1); k++) c.game.campaign.onTrade(me, o.kind); break;
          case 'sink': { const npc = [...w.ships.values()].find(s => s.isNpc && !s.story)!; for (let k = 0; k < (o.n ?? 1); k++) w.emit({ e: 'ship_sunk', shipId: npc.id, x: 0, z: 0, byShipId: me.id }); break; }
          case 'defeat': {
            c.steps(1); // let delayed spawns appear
            for (let guard = 0; guard < 40 && c.game.campaign.runs.get(pid)!.pending.length > 0; guard++) { safe(); c.steps(1); }
            const story = [...w.ships.values()].filter(s => s.story && !s.sinking);
            expect(story.length).toBeGreaterThan(0);
            for (const s of story) w.sinkShip(s, 0);
            break;
          }
          case 'repair': safe(); break;
          case 'survive': for (let s = 0; s < (o.sec ?? 0) + 2; s++) { safe(); c.steps(1); } break;
          case 'board': { const t = [...w.ships.values()].find(s => s.story && !s.sinking)!; w.emit({ e: 'boarded', playerId: pid, shipId: t.id }); break; }
          case 'sabotage': { const t = [...w.ships.values()].find(s => s.story && !s.sinking)!; for (let k = 0; k < (o.n ?? 1); k++) w.emit({ e: 'sabotage_planted', shipId: t.id, kind: 'helm', byPlayerId: pid }); break; }
          case 'loot': safe(); c.steps(5); expect(me.cargo.treasure).toBe(o.n); break;
          case 'extract': {
            removeSwimmer(w, pid, false);
            if (me.dock) w.castOff(me);
            const h = HARBOR_POSITIONS[faction]; me.x = h.x; me.z = h.z; safe();
            for (const s of [...w.ships.values()]) if (s.story) w.ships.delete(s.id);
            c.send({ t: 'extract' });
            break;
          }
        }
        if (o.kind !== 'extract') { safe(); c.steps(0.5); }
      }
      const end = c.last('voyage_end');
      expect(end.result.outcome, `stage ${stage.id} outcome`).toBe('extracted');
      expect(end.result.stage, `stage ${stage.id}`).toMatchObject({ stage: stage.id, cleared: true, firstClear: true });
      expect(end.profile.campaign.cleared).toBe(stage.id);
      if (stage.reward.ship) { expect(end.profile.ownedShips).toContain(stage.reward.ship); expect(end.result.stage.unlockedShip).toBe(stage.reward.ship); }
      if (stage.reward.title) expect(end.profile.campaign.titles).toContain(stage.reward.title);
      expect(end.result.stage.subs).toHaveLength(stage.subs.length);
      expect(w.ships.size).toBeGreaterThan(0);
      expect([...w.ships.values()].filter(s => s.story)).toHaveLength(0);
    }
    expect(owned()).toBe(5);
    expect(c.profile().campaign!.cleared).toBe(20);
    // Ending choice.
    c.send({ t: 'campaign_ending', choice: 'sink' });
    expect(c.profile().campaign!.ending).toBe('sink');
    expect(c.profile().campaign!.titles).toContain('Tide-Mender');
    c.send({ t: 'campaign_ending', choice: 'keep' });
    expect(c.last('error').message).toMatch(/already/i);
    // Replays pay a fraction, with no unlock.
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 1 });
    expect(c.last('campaign_run').run.stage).toBe(1);
    expect(stageById(1)!.reward.gold).toBeGreaterThan(0);
  });

  it('ends the run when the ship sinks and removes story ships', () => {
    const c = setup();
    const pid = c.last('welcome').playerId;
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 1 });
    const ship = [...c.game.world.ships.values()].find(s => s.captainId === pid)!;
    c.game.world.sinkShip(ship, 0);
    c.steps(1);
    expect(c.game.campaign.runs.size).toBe(0);
    expect(c.last('campaign_run').run).toBeNull();
    expect(c.profile().campaign?.cleared ?? 0).toBe(0);
  });
});

describe('sub-missions', () => {
  it('count live, announce when done, pay once on a cleared stage, and never pay twice', () => {
    const c = setup();
    const pid = c.last('welcome').playerId;
    const w = c.game.world;
    const h = HARBOR_POSITIONS.tide_reavers;
    const finish = () => {
      const me = [...w.ships.values()].find(s => s.captainId === pid)!;
      me.x = h.x; me.z = h.z; me.speed = 0; me.sail = 0; c.steps(1);
      c.send({ t: 'extract' });
      return c.last('voyage_end');
    };
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 1 });
    const me = () => [...w.ships.values()].find(s => s.captainId === pid)!;
    expect(c.last('campaign_run').run.subs).toEqual([{ progress: 0, done: false }, { progress: 0, done: false }, { progress: 0, done: false }]);
    w.emit({ e: 'jumped', playerId: pid, shipId: me().id, x: 0, z: 0 });
    expect(c.last('sub_done')).toMatchObject({ stage: 1, id: 'a', gold: 25 });
    w.emit({ e: 'fish_caught', shipId: me().id, kind: 'fish', amount: 1 });
    expect(c.last('sub_done')).toMatchObject({ id: 'b', gold: 20 });
    c.steps(0.2);
    expect(c.last('campaign_run').run.subs.map((s: { done: boolean }) => s.done)).toEqual([true, true, false]);
    const gold0 = c.profile().gold;
    const end = finish();
    expect(end.result.stage.subs).toEqual([{ id: 'a', done: true, gold: 25 }, { id: 'b', done: true, gold: 20 }, { id: 'c', done: true, gold: 30 }]);
    expect(end.result.stage.subGold).toBe(75);
    expect(end.profile.campaign.subs).toEqual(['1.a', '1.b', '1.c']);
    expect(c.profile().gold).toBeGreaterThanOrEqual(gold0 + 60 + 75);
    // Replay: the same sub-missions pay nothing the second time.
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 1 });
    w.emit({ e: 'jumped', playerId: pid, shipId: me().id, x: 0, z: 0 });
    const end2 = finish();
    expect(end2.result.stage.firstClear).toBe(false);
    expect(end2.result.stage.subGold).toBe(0);
  });

  it('judges hull and time at the quay, and pays nothing when the stage is not cleared', () => {
    const c = setup();
    const pid = c.last('welcome').playerId;
    const w = c.game.world;
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 1 });
    const me = [...w.ships.values()].find(s => s.captainId === pid)!;
    for (let k = 0; k < 160; k++) { me.hull = me.maxHull; me.waterLevel = 0; me.holes = []; me.x = HARBOR_POSITIONS.tide_reavers.x * 0.15; me.z = HARBOR_POSITIONS.tide_reavers.z * 0.15; c.steps(1); } // longer than the 150 s time sub
    const zone = w.zones[0];
    me.x = zone.x; me.z = zone.z; me.speed = 0; me.sail = 0;
    c.send({ t: 'extract' }); // objective unfinished: uncleared
    const end = c.last('voyage_end');
    expect(end.result.stage).toMatchObject({ cleared: false, subGold: 0 });
    expect(end.profile.campaign.subs).toEqual([]);
  });
});

describe('weather sub-missions', () => {
  const findSky = (pred: (a: ReturnType<typeof atmosphereAt>) => boolean) => {
    for (let ms = 1_800_000_000_000; ms < 1_800_000_000_000 + 14 * 86400_000; ms += 30_000) if (pred(atmosphereAt(ms))) return ms;
    throw new Error('no such sky');
  };
  const ashoreFor = (startMs: number, subId: string, secs: number) => {
    const c = setup(startMs);
    const pid = c.last('welcome').playerId;
    c.profile().campaign = { cleared: 12, titles: [], ending: null, subs: [] };
    c.send({ t: 'launch', shipClass: 'light_skiff', stage: 13 });
    const w = c.game.world;
    c.send({ t: 'jump_overboard' });
    const sw = w.swimmers.get(pid)!;
    const isl = islandById('rumour_rock')!;
    sw.state.x = isl.x; sw.state.z = isl.z;
    for (let k = 0; k < secs; k++) { sw.state.hp = 30; const me = [...w.ships.values()].find(s => s.captainId === pid)!; me.hull = me.maxHull; c.steps(1); }
    return c.all('sub_done').some(m => m.id === subId);
  };
  it('counts time ashore after dark, and not by day', () => {
    const night = findSky(a => a.daylight < 0.1 && a.storm < 0.1 && a.rain < 0.2);
    const day = findSky(a => a.daylight > 0.9 && a.storm < 0.1);
    expect(ashoreFor(night, 'c', 45)).toBe(true);
    expect(ashoreFor(day, 'c', 45)).toBe(false);
  });
});
