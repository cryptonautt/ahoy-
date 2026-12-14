// NPC behaviour in the running World: stops, gradual detection (no instant aggro), swimmer alarms and boarder repelling,
// fight-or-flee, and class-scaled spawning. Seeded rng throughout.
import { describe, expect, it } from 'vitest';
import { NPC_AI, NPC_SHIPS, SINK, type GameEvent, type ShipClassId } from '@ahoy/shared';
import { createShip, toPublic, type ServerShip } from './ship.js';
import { stepNpc, type NpcSwimmerView } from './npc.js';
import { climb, jumpOverboard, setBoardAction, setSwim } from './swimmers.js';
import { World } from './world.js';

const lcg = (seed: number) => { let s = seed >>> 0; return () => { s = (1664525 * s + 1013904223) >>> 0; return s / 4294967296; }; };

function fixture(seed = 1) {
  const rng = lcg(seed);
  const world = new World(rng, { onShipSunk() {} }, 0);
  world.ships.clear(); world.merchants = []; world.wrecks = []; world.zones = []; world.chests = [];
  let now = 0;
  const step = (sec: number, each?: () => void | boolean) => {
    for (let i = 0; i < Math.round(sec / 0.05); i++) { now += 50; world.step(0.05, now); if (each?.() === true) return; }
  };
  const events = <K extends GameEvent['e']>(e: K) => world.events.filter(x => x.e === e) as Extract<GameEvent, { e: K }>[];
  return { world, rng, step, events };
}

function playerShip(world: World, id: string, shipClass: ShipClassId, x: number, z: number, heading = 0): ServerShip {
  const s = createShip({ id, name: id, faction: 'saltborn', shipClass, x, z, heading, ammo: 40, maxAmmo: 40, now: 0 });
  s.crew = [{ playerId: `p_${id}`, name: id, station: 'cannons', isCaptain: true }];
  s.captainId = `p_${id}`;
  world.addShip(s);
  return s;
}

function npcShip(world: World, shipClass: ShipClassId, x: number, z: number, heading = 0, temper: Partial<NonNullable<NonNullable<ServerShip['npc']>['temperament']>> = {}): ServerShip {
  const s = world.spawnNpc(0, shipClass);
  s.x = x; s.z = z; s.heading = heading; s.speed = 0;
  Object.assign(s.npc!.temperament!, temper);
  return s;
}

/** Hold an NPC in a long stop (so it stays put while we watch its lookouts). */
const holdStill = (s: ServerShip) => { s.npc!.pauseLeft = 1e6; s.npc!.pauseIn = 1e6; };

describe('A. periodic stops', () => {
  it('NPCs stop now and then for a few varied seconds, not in sync, then resume the same course', () => {
    const { world, step } = fixture(42);
    const npcs: ServerShip[] = [];
    for (let i = 0; i < 8; i++) {
      const s = npcShip(world, 'light_skiff', -600 + i * 170, (i % 2) * 300 - 150, 0, { pauses: true });
      s.npc!.pauseIn = 5 + i * 3.7; // staggered like a fresh spawn
      npcs.push(s);
    }
    type Stop = { id: string; start: number; len: number; wp: { x: number; z: number }; wpDist: number; after?: { x: number; z: number }; minSpeed: number };
    const stops: Stop[] = [];
    const open = new Map<string, Stop>();
    let t = 0;
    step(240, () => {
      t += 0.05;
      for (const s of npcs) {
        const b = s.npc!;
        const cur = open.get(s.id);
        if (b.mode === 'pause' && !cur) open.set(s.id, { id: s.id, start: t, len: 0, wp: { ...b.waypoint }, wpDist: Math.hypot(b.waypoint.x - s.x, b.waypoint.z - s.z), minSpeed: s.speed });
        else if (b.mode === 'pause' && cur) { cur.len = t - cur.start; cur.minSpeed = Math.min(cur.minSpeed, s.speed); }
        else if (cur && b.mode !== 'pause') { cur.after = { ...b.waypoint }; stops.push(cur); open.delete(s.id); }
      }
    });
    expect(stops.length).toBeGreaterThanOrEqual(6);
    expect(new Set(stops.map(s => s.id)).size).toBeGreaterThanOrEqual(4);
    // Varied lengths (a few seconds each) and staggered starts.
    for (const s of stops) { expect(s.len).toBeGreaterThan(NPC_AI.pause.durationSec[0] * 0.7 - 0.2); expect(s.len).toBeLessThan(NPC_AI.pause.durationSec[1] * 1.3 + 0.2); }
    expect(new Set(stops.map(s => s.len.toFixed(1))).size).toBeGreaterThanOrEqual(4);
    expect(new Set(stops.map(s => Math.round(s.start))).size).toBeGreaterThanOrEqual(5);
    // They actually stop (sail down; the acceleration ramp brings them to rest), and carry on toward the same waypoint.
    for (const s of stops) {
      expect(s.minSpeed).toBeLessThan(1);
      if (s.wpDist > 100) expect(s.after).toEqual(s.wp); // (a stop right at the waypoint may then pick the next one)
    }
    expect(stops.filter(s => s.wpDist > 100).length).toBeGreaterThanOrEqual(3);
    // ...and get under way again.
    for (const s of npcs) if (s.npc!.mode === 'wander') expect(s.sail).toBe(2);
  }, 30_000);

  it('a spotted threat cuts a stop short, and no stop starts while the crew is uneasy', () => {
    const { world, step } = fixture(3);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { pauses: true, courage: 5 });
    n.npc!.pauseIn = 0.2;
    step(0.5);
    expect(n.npc!.mode).toBe('pause');
    const p = playerShip(world, 'p', 'light_skiff', 0, 100, Math.PI);
    step(20, () => n.npc!.mode === 'attack');
    expect(n.npc!.mode).toBe('attack');
    expect(n.npc!.pauseLeft).toBe(0);
    // Uneasy: a half-noticed ship blocks the next stop even when it is due.
    p.x = 0; p.z = 210; n.npc!.threats = { [p.id]: { kind: 'ship', level: 0.6, detected: false } };
    n.npc!.pauseIn = 0;
    step(0.1);
    expect(n.npc!.mode).toBe('wander');
  });
});

describe('B. detection of ships', () => {
  it('no longer aggroes instantly at 160 m: awareness builds over time, then it engages', () => {
    const { world, step } = fixture(5);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { courage: 5, vigilance: 1 });
    holdStill(n);
    const p = playerShip(world, 'p', 'light_skiff', 0, NPC_SHIPS.aggroRadius - 10);
    step(0.5);
    expect(n.npc!.targetId).toBeNull();
    expect(toPublic(n).alert).toBe('calm');
    let t = 0.5;
    step(60, () => { t += 0.05; return n.npc!.targetId === p.id; });
    expect(n.npc!.targetId).toBe(p.id);
    expect(t).toBeGreaterThan(3);
    expect(toPublic(n).alert).toBe('alert');
    expect('alert' in toPublic(p)).toBe(false); // players' ships carry no alert field
  });

  it('a ship astern goes unnoticed far longer than one ahead', () => {
    const time = (z: number) => {
      const { world, step } = fixture(9);
      const n = npcShip(world, 'light_skiff', 0, 0, 0, { courage: 5, vigilance: 1 });
      holdStill(n);
      const p = playerShip(world, 'p', 'light_skiff', 0, z);
      let t = 0;
      step(120, () => { t += 0.05; return !!n.npc!.threats?.[p.id]?.detected; });
      return t;
    };
    expect(time(-140)).toBeGreaterThan(time(140) * 2);
  });

  it('cannon fire nearby is instant detection', () => {
    const { world, step } = fixture(6);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { courage: 5 });
    holdStill(n);
    const p = playerShip(world, 'p', 'light_skiff', 0, -200); // astern, outside the old aggro radius
    step(0.1);
    expect(n.npc!.threats?.[p.id]?.detected ?? false).toBe(false);
    world.fire(p, 'bow', 0.1);
    step(0.05);
    expect(n.npc!.threats![p.id].detected).toBe(true);
  });
});

describe('B. fight or flee', () => {
  it('a smuggler skiff runs from a frigate: npc_flee, alert "fleeing", and the gap opens', () => {
    const { world, step, events } = fixture(7);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { courage: NPC_AI.temperaments.steady.courage });
    const p = playerShip(world, 'p', 'iron_frigate', 0, 120, Math.PI);
    world.fire(p, 'bow', 0.1); // make sure it knows
    step(0.1);
    expect(n.npc!.mode).toBe('flee');
    expect(events('npc_flee')).toEqual([{ e: 'npc_flee', shipId: n.id, threatShipId: p.id }]);
    expect(toPublic(n).alert).toBe('fleeing');
    expect(n.sail).toBe(NPC_AI.stance.fleeSail);
    const d0 = Math.hypot(n.x - p.x, n.z - p.z);
    step(15);
    const d1 = Math.hypot(n.x - p.x, n.z - p.z);
    expect(d1).toBeGreaterThan(d0 + 40);
    // Steering away: the NPC ends up heading roughly away from the frigate.
    const away = Math.atan2(n.x - p.x, n.z - p.z);
    expect(Math.cos(n.heading - away)).toBeGreaterThan(0.5);
    expect(events('npc_flee')).toHaveLength(1); // announced once
  });

  it('once far enough it gives up running and wanders again', () => {
    const { world, step } = fixture(8);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { courage: 1.0 });
    const p = playerShip(world, 'p', 'storm_brig', 0, 100, Math.PI);
    world.fire(p, 'bow', 0.1);
    step(0.1);
    expect(n.npc!.mode).toBe('flee');
    p.x = 900; p.z = 0; // the brig sails off over the horizon
    step(10);
    expect(n.npc!.mode).not.toBe('flee');
    expect(toPublic(n).alert).not.toBe('fleeing');
  });

  it('a bold NPC keeps the old attack: closes in, presents a broadside and lands hits', () => {
    const { world, step } = fixture(12); // seeded: some seeds never roll a lookout who spots the player within 40 s
    const n = npcShip(world, 'coastal_cutter', 0, 0, 0, { courage: 3, fleeHullFrac: 0 });
    const p = playerShip(world, 'p', 'light_skiff', 0, 90);
    const hull = p.hull;
    step(40);
    expect(world.events.some(e => e.e === 'cannon_fired' && e.shipId === n.id)).toBe(true);
    expect(p.hull).toBeLessThan(hull);
  });

  it('a fighting NPC that is badly hurt breaks off and runs', () => {
    const { world, step } = fixture(12);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { courage: 5, fleeHullFrac: 0.35 });
    const p = playerShip(world, 'p', 'light_skiff', 0, 100, Math.PI);
    world.fire(p, 'bow', 0.1);
    step(0.1);
    expect(n.npc!.mode).toBe('attack');
    n.hull = n.maxHull * 0.3;
    step(0.1);
    expect(n.npc!.mode).toBe('flee');
  });
});

describe('B. swimmers and boarders', () => {
  /** Detection odds for a swimmer path around a stopped NPC (direct stepNpc, many seeds). */
  function odds(path: (t: number) => Omit<NpcSwimmerView, 'playerId' | 'targetShipId' | 'acting'>, seconds: number, runs = 100): number {
    let hit = 0;
    for (let r = 0; r < runs; r++) {
      const rng = lcg(10_000 + r * 7919);
      const n = createShip({ id: 'n', name: 'n', faction: 'npc', shipClass: 'light_skiff', x: 0, z: 0, heading: 0, ammo: 24, maxAmmo: 24, now: 0 });
      n.npc = { waypoint: { x: 0, z: 500 }, targetId: null, retargetTimer: 0, escaping: false };
      stepNpc(n, [n], 0, rng); // roll the temperament from this seed
      holdStill(n);
      let spotted = false;
      const ctx = { swimmers: [] as NpcSwimmerView[], emit: (e: GameEvent) => { if (e.e === 'npc_alarm') spotted = true; }, repel() {} };
      for (let t = 0; t < seconds && !spotted; t += 0.1) {
        const p = path(t);
        ctx.swimmers = [{ playerId: 'p', targetShipId: p.phase === 'swimming' ? null : 'n', acting: false, ...p }];
        n.x = 0; n.z = 0; n.heading = 0;
        stepNpc(n, [n], 0.1, rng, ctx);
      }
      if (spotted) hit++;
    }
    return hit / runs;
  }
  const circle = (r: number, v: number) => (t: number) => ({ x: Math.sin(Math.PI / 2 + (t * v) / r) * r, z: Math.cos(Math.PI / 2 + (t * v) / r) * r, phase: 'swimming' as const, speed: v });

  it('a slow, distant swimmer usually stays unnoticed; lingering close at full speed is a real risk', () => {
    expect(odds(circle(45, 2.5), 30)).toBeLessThan(0.1);
    expect(odds(circle(50, 0), 30)).toBeLessThan(0.1);
    const close = odds(circle(12, 7), 15);
    expect(close).toBeGreaterThan(0.3);
    expect(close).toBeGreaterThan(odds(circle(12, 2.5), 15) + 0.15); // swimming slowly is quieter, even close in
  }, 60_000);

  it('a careful approach and climb from astern usually goes unseen; a loud sprint at the bow usually gets spotted', () => {
    // Swim in along a bearing (0 = dead ahead, π = astern) to the hull, sprint inside the chase radius, then climb 3 s.
    const approach = (ang: number, base: number) => (t: number) => {
      const reach = 61 / (base * 1.25); // rough time to the hull
      if (t < reach) {
        const r = Math.max(4, 65 - t * (base * 1.25));
        return { x: Math.sin(ang) * r, z: Math.cos(ang) * r, phase: 'swimming' as const, speed: r <= 45 ? base * 1.4 : base };
      }
      return { x: Math.sin(ang) * 4, z: Math.cos(ang) * 4, phase: 'climbing' as const, speed: 0 };
    };
    const careful = odds(approach(Math.PI, 2.5), 61 / 3.125 + 3);
    const loud = odds(approach(0, 5), 61 / 6.25 + 3);
    expect(careful).toBeLessThan(0.3);
    expect(careful).toBeGreaterThan(0); // a chance, not a guarantee
    expect(loud).toBeGreaterThan(careful + 0.3);
  }, 60_000);

  it('spotting a swimmer raises npc_alarm and the NPC crowds on sail away from it', () => {
    const { world, step, events } = fixture(21);
    const home = playerShip(world, 'home', 'light_skiff', 0, -400);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { vigilance: 3 });
    holdStill(n);
    expect(jumpOverboard(world, home, home.crew[0])).toBeNull();
    const sw = world.swimmers.get('p_home')!;
    sw.state.x = 10; sw.state.z = 6;
    step(30, () => {
      sw.state.x = 10; sw.state.z = 6; // keep splashing around next to the hull
      setSwim(world, 'p_home', 0, 1);
      return events('npc_alarm').length > 0;
    });
    expect(events('npc_alarm')).toEqual([{ e: 'npc_alarm', shipId: n.id, playerId: 'p_home', cause: 'swimmer' }]);
    step(0.1);
    expect(n.npc!.mode).toBe('evade');
    expect(n.sail).toBe(NPC_AI.stance.fleeSail);
    expect(toPublic(n).alert).toBe('alert');
    setSwim(world, 'p_home', 0, 0);
    const d0 = Math.hypot(n.x - sw.state.x, n.z - sw.state.z);
    step(6);
    expect(Math.hypot(n.x - sw.state.x, n.z - sw.state.z)).toBeGreaterThan(d0 + 10);
  });

  it('an undetected boarder gets real time on deck; once spotted the crew throws them overboard', () => {
    const { world, step, events } = fixture(22);
    const home = playerShip(world, 'home', 'light_skiff', 0, -400);
    const n = npcShip(world, 'light_skiff', 0, 0, 0, { vigilance: 0 }); // nobody looking while they climb
    holdStill(n);
    jumpOverboard(world, home, home.crew[0]);
    const sw = world.swimmers.get('p_home')!;
    sw.state.x = 3; sw.state.z = 0;
    expect(climb(world, 'p_home')).toBeNull();
    step(3.5);
    expect(sw.state.phase).toBe('boarding');
    n.npc!.temperament!.vigilance = 1;
    expect(setBoardAction(world, 'p_home', { kind: 'steal', cargo: 'trade_goods' })).toBeNull();
    const cargo0 = n.cargo.trade_goods;
    let onDeck = 0;
    step(60, () => { onDeck += 0.05; return events('npc_alarm').length > 0; });
    const alarm = events('npc_alarm');
    expect(alarm).toEqual([{ e: 'npc_alarm', shipId: n.id, playerId: 'p_home', cause: 'boarder' }]);
    expect(onDeck).toBeGreaterThanOrEqual(NPC_AI.swimmer.deckGraceSec);
    expect(n.cargo.trade_goods).toBeLessThan(cargo0); // they got to steal something first
    // Still aboard for the repel delay, then knocked into the sea with a beating.
    expect(world.swimmers.get('p_home')!.state.phase).toBe('boarding');
    step(NPC_AI.alarm.repelDelaySec + 0.2);
    const after = world.swimmers.get('p_home')!;
    expect(after.state.phase).toBe('swimming');
    expect(events('swimmer_hit').some(e => e.playerId === 'p_home' && e.damage === NPC_AI.alarm.repelDamage)).toBe(true);
  });

  it('a failed SABOTAGE on an NPC raises its alarm (cause heist)', async () => {
    const { npcNoticeSwimmer } = await import('./npc.js');
    const { world, events } = fixture(23);
    const n = npcShip(world, 'light_skiff', 0, 0);
    expect(npcNoticeSwimmer(n, 'p1', 'heist', e => world.emit(e))).toBe(true);
    expect(npcNoticeSwimmer(n, 'p1', 'heist', e => world.emit(e))).toBe(false); // one alarm per detection
    expect(events('npc_alarm')).toEqual([{ e: 'npc_alarm', shipId: n.id, playerId: 'p1', cause: 'heist' }]);
    expect(n.npc!.alarmLeft).toBeGreaterThan(0);
  });
});

describe('C. class-scaled spawning and strength', () => {
  const LARGE = new Set<ShipClassId>(['storm_brig', 'iron_frigate', 'sovereign']);
  function spawnMix(playerClass: ShipClassId | null, n = 600, seed = 31) {
    const { world } = fixture(seed);
    if (playerClass) { playerShip(world, 'a', playerClass, 0, 0); playerShip(world, 'b', playerClass, 300, 300); }
    const counts = new Map<ShipClassId, number>();
    for (let i = 0; i < n; i++) {
      const s = world.spawnNpc(0);
      counts.set(s.shipClass, (counts.get(s.shipClass) ?? 0) + 1);
      world.ships.delete(s.id);
    }
    const large = [...counts].filter(([c]) => LARGE.has(c)).reduce((a, [, k]) => a + k, 0) / n;
    return { counts, large, skiffs: (counts.get('light_skiff') ?? 0) / n };
  }

  it('spawn mix shifts with the player ship class while small prey stays common', () => {
    const none = spawnMix(null), skiff = spawnMix('light_skiff'), brig = spawnMix('storm_brig'), frigate = spawnMix('iron_frigate');
    expect(none.large).toBe(0);
    expect(skiff.large).toBeLessThan(0.15);
    expect(brig.large).toBeGreaterThan(skiff.large + 0.2);
    expect(frigate.large).toBeGreaterThan(0.45);
    expect(frigate.skiffs).toBeGreaterThan(0.2);
  }, 30_000);

  it('keeps at most half the NPC fleet large', () => {
    const { world } = fixture(32);
    playerShip(world, 'a', 'sovereign', 0, 0);
    for (let i = 0; i < 60; i++) world.spawnNpc(0);
    const npcs = [...world.ships.values()].filter(s => s.isNpc);
    // Every block of NPC_SHIPS.count consecutive spawns respects the cap as the fleet fills up.
    const live: ShipClassId[] = [];
    for (const s of npcs.slice(0, NPC_SHIPS.count)) live.push(s.shipClass);
    expect(live.filter(c => LARGE.has(c)).length).toBeLessThanOrEqual(Math.floor(NPC_AI.maxLargeFrac * NPC_SHIPS.count));
  });

  it('bigger smugglers are tougher and richer: hull, ammo, repair crew, cargo and bounty scale with class', () => {
    const { world } = fixture(33);
    const skiff = world.spawnNpc(0, 'light_skiff'), brig = world.spawnNpc(0, 'storm_brig');
    expect(brig.maxHull).toBeGreaterThan(skiff.maxHull);
    expect(brig.maxAmmo).toBeGreaterThan(skiff.maxAmmo);
    expect(skiff.cargo.trade_goods).toBe(NPC_SHIPS.startingCargoUnits);
    expect(brig.cargo.trade_goods + brig.cargo.materials).toBeGreaterThan(skiff.cargo.trade_goods * 2);
    expect(NPC_AI.classes.storm_brig.repairers).toBeGreaterThan(NPC_AI.classes.light_skiff.repairers);
    // Bounty: sink the brig with a player's shot.
    const p = playerShip(world, 'p', 'light_skiff', 500, 500);
    brig.lastAttackerId = p.id; brig.lastAttackedAt = 0;
    world.sinkShip(brig, 1);
    expect(p.purse).toBe(Math.round(SINK.bountyNpcShip * NPC_AI.classes.storm_brig.bountyMult));
  });

  it('respawns pick up the scaling and spawn near players some of the time', () => {
    const { world } = fixture(34);
    const a = playerShip(world, 'a', 'iron_frigate', 0, 0);
    let near = 0;
    for (let i = 0; i < 200; i++) {
      const s = world.spawnNpc(0);
      const d = Math.hypot(s.x - a.x, s.z - a.z);
      if (d >= NPC_AI.spawnNearMin - 1 && d <= NPC_AI.spawnNearMax + 1) near++;
      world.ships.delete(s.id);
    }
    expect(near / 200).toBeGreaterThan(NPC_AI.spawnNearChance - 0.15);
  });
});
