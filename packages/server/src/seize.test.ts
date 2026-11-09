// Perfect-centre SABOTAGE: seizing an NPC ship, exactly-once rewards, prize sale at a merchant, and the edge cases
// (normal green stop, player-crewed hull, disconnect mid-sequence, locks).
import { describe, expect, it } from 'vitest';
import {
  BOARDING, PRIZE_VALUE, PROTOCOL_VERSION, SEIZE, emptyCargo, endWarForProfile, heistIsPerfect, heistPerfectHalf, heistPointer,
  heistZoneAt, seizeTimeline, type GameEvent, type ServerMessage,
} from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';
import { heistAttempt, heistCandidate } from './world/heist.js';
import { isSeizing, seizeOf } from './world/seize.js';
import { collisionRadius } from './world/ship.js';
import { GAMEPLAY } from './world/tuning.js';

const SWIM_7M = 7.5 / (BOARDING.swimSpeed * GAMEPLAY.swimmerChaseMult);

function scenario(opts: { npcTarget?: boolean } = {}) {
  let now = 1_800_000_000_000;
  const game = new Game({ now: () => now, log: () => {} });
  const events: GameEvent[] = [];
  const player = (name: string, faction: string, watch = false) => {
    const messages: ServerMessage[] = [];
    const conn = game.connect(m => { messages.push(m); if (watch && m.t === 'snapshot') events.push(...m.events); });
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name });
    game.handle(conn, { t: 'choose_faction', faction });
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const p = game.players.get(conn.playerId!)!;
    const errors = () => messages.filter((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error').map(m => m.message);
    const trades = () => messages.filter((m): m is Extract<ServerMessage, { t: 'trade_result' }> => m.t === 'trade_result');
    return { conn, messages, p, errors, trades, send: (m: unknown) => game.handle(conn, m) };
  };
  const a = player('Thief', 'tide_reavers', true);
  const b = opts.npcTarget === false ? player('Mark', 'saltborn') : null;
  const home = game.world.ships.get(a.p.shipId!)!;
  const target = b ? game.world.ships.get(b.p.shipId!)! : game.world.spawnNpc(now);
  game.world.ships.clear(); game.world.addShip(home); game.world.addShip(target);
  game.world.merchants = []; game.world.wrecks = []; game.world.zones = [];
  home.x = 0; home.z = 0; home.heading = 0; target.x = 15; target.z = 0; target.heading = 0;
  target.sail = 0; target.speed = 0;
  if (target.npc) { target.npc.waypoint = { x: 15, z: 0 }; target.npc.targetId = null; }
  target.cargo = { ...emptyCargo(), fish: 6, treasure: 2, trade_goods: 1 }; target.purse = 200;
  const tick = (seconds: number) => { for (let i = 0; i < Math.round(seconds / 0.05); i++) { now += 50; game.step(); } };
  const swimUp = () => { a.send({ t: 'jump_overboard' }); a.send({ t: 'swim', dx: 1, dz: 0 }); tick(SWIM_7M); a.send({ t: 'swim', dx: 0, dz: 0 }); };
  /** Stop the running attempt at an elapsed time (within the server's lag allowance) where `want` holds. */
  const stopWhere = (want: (pos: number) => boolean) => {
    const at = heistAttempt(game.world, a.p.id)!;
    for (let i = 0; i < 400; i++) {
      const server = game.world.lastNow - at.startedAt;
      for (let ms = server; ms >= Math.max(0, server - 240); ms--) {
        if (want(heistPointer(at.meter, ms / 1000))) { a.send({ t: 'heist_stop', elapsedMs: ms }); tick(0.2); return; }
      }
      tick(0.05);
    }
    throw new Error('no matching pointer position');
  };
  const perfect = () => { const m = heistAttempt(game.world, a.p.id)!.meter; stopWhere(p => heistIsPerfect(m, p)); };
  const greenNotPerfect = () => {
    const m = heistAttempt(game.world, a.p.id)!.meter;
    stopWhere(p => heistZoneAt(m, p) === 'green' && Math.abs(p - m.zoneCenter) > heistPerfectHalf(m) * 2);
  };
  const ev = <K extends GameEvent['e']>(e: K) => events.filter((x): x is Extract<GameEvent, { e: K }> => x.e === e);
  return { game, a, b, home, target, tick, swimUp, perfect, greenNotPerfect, ev, now: () => now };
}

describe('perfect-centre SABOTAGE seizes an NPC ship', () => {
  it('runs the sequence, pays the hold and purse exactly once, registers the prize and removes the hull', () => {
    const { game, a, home, target, tick, swimUp, perfect, ev } = scenario();
    const homePurse = home.purse;
    swimUp();
    a.send({ t: 'heist_start' });
    perfect();
    expect(ev('heist_result').at(-1)).toMatchObject({ ok: true, perfect: true, seize: true, shipId: target.id });
    expect(ev('seize_start').at(-1)).toMatchObject({ playerId: a.p.id, shipId: target.id, homeShipId: home.id });
    // The player is out of the water at once (no shark, no death chest) and their ship is locked alongside.
    expect(game.world.swimmers.has(a.p.id)).toBe(false);
    expect(isSeizing(game.world, a.p.id)).toBe(true);
    const s = seizeOf(game.world, target.id)!;
    expect(target.seizeLock).toBe(target.id);
    expect(home.seizeLock).toBe(target.id);
    // Everyone near sees the same sequence on the target ship.
    const pub = game.world.publicView().ships.find(x => x.id === target.id)!;
    expect(pub.seize).toMatchObject({ byPlayerId: a.p.id, homeShipId: home.id, approachSec: s.approachSec });
    expect(pub.seize!.defenders).toBeGreaterThanOrEqual(SEIZE.minDefenders);
    // Nothing else can happen to the prize meanwhile.
    expect(game.world.youState(a.p.id)!.swimmer).toBeNull();
    a.send({ t: 'jump_overboard' });
    expect(a.errors().at(-1)).toMatch(/boarding party/);
    // Approach: the home ship glides alongside and stays there.
    tick(s.approachSec + 0.1);
    expect(Math.hypot(home.x - target.x, home.z - target.z)).toBeCloseTo(collisionRadius(home) + collisionRadius(target) + SEIZE.berthGap, 1);
    expect(home.heading).toBeCloseTo(target.heading, 3);
    expect(target.x).toBe(s.target.x); expect(target.z).toBe(s.target.z); // pinned
    expect(ev('seize_done')).toHaveLength(0);
    tick(seizeTimeline(s.approachSec).total - s.approachSec);
    const done = ev('seize_done');
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ ok: true, shipId: target.id, cargo: { fish: 6, treasure: 2, trade_goods: 1 }, gold: 200 });
    expect(ev('returned_aboard').some(e => e.playerId === a.p.id && e.shipId === home.id)).toBe(true);
    expect(game.world.ships.has(target.id)).toBe(false);
    expect(home.cargo).toMatchObject({ fish: 6, treasure: 2, trade_goods: 1 });
    expect(home.purse).toBe(homePurse + 200);
    expect(home.seizeLock).toBeNull();
    expect(isSeizing(game.world, a.p.id)).toBe(false);
    const prizes = a.p.profile.prizeShips!;
    expect(prizes).toHaveLength(1);
    expect(prizes[0]).toMatchObject({ shipClass: target.shipClass, name: target.name });
    const [lo, hi] = PRIZE_VALUE[target.shipClass];
    expect(prizes[0].offer).toBeGreaterThanOrEqual(lo); expect(prizes[0].offer).toBeLessThanOrEqual(hi);
    expect(done[0].prize).toEqual(prizes[0]);
    // Nothing more happens later; an NPC replaces the prize after the usual respawn delay.
    tick(31);
    expect(ev('seize_done')).toHaveLength(1);
    expect(a.p.profile.prizeShips).toHaveLength(1);
    expect([...game.world.ships.values()].filter(x => x.isNpc)).toHaveLength(1);
  });

  it('banks what the swimmer already carried at the start, once', () => {
    const { game, a, home, swimUp, perfect, tick, ev } = scenario();
    swimUp();
    const sw = game.world.swimmers.get(a.p.id)!;
    sw.state.carried.fish = 3; sw.carriedGold = 40; // as if from an earlier theft
    const before = { fish: home.cargo.fish, treasure: home.cargo.treasure, purse: home.purse };
    a.send({ t: 'heist_start' });
    perfect();
    // Banked at once, before the boarding party even leaves.
    expect(home.cargo.fish).toBe(before.fish + 3);
    expect(home.purse).toBe(before.purse + 40);
    tick(20);
    // Then the prize's 6 fish, 2 treasure and 200 gold — and nothing twice.
    expect(home.cargo.fish).toBe(before.fish + 3 + 6);
    expect(home.cargo.treasure).toBe(before.treasure + 2);
    expect(home.purse).toBe(before.purse + 40 + 200);
    expect(ev('chest_spawned')).toHaveLength(0);
  });

  it('sells the prize to a merchant once, for its stored offer, into the purse', () => {
    const { game, a, home, swimUp, perfect, tick } = scenario();
    swimUp(); a.send({ t: 'heist_start' }); perfect(); tick(20);
    const prize = a.p.profile.prizeShips![0];
    // No merchant near: refused, nothing changes.
    a.send({ t: 'sell_prize', merchantId: 'm1', prizeId: prize.id });
    expect(a.trades().at(-1)?.ok).toBe(false);
    game.world.merchants = [{ id: 'm1', x: home.x + 10, z: home.z, heading: 0, relocatesIn: 999, stock: { ammo: 0, food: 0, materials: 0, repair_kit: 0 } } as never];
    const purse = home.purse;
    a.send({ t: 'sell_prize', merchantId: 'm1', prizeId: prize.id });
    expect(a.trades().at(-1)).toMatchObject({ ok: true });
    expect(a.trades().at(-1)!.message).toContain(String(prize.offer));
    expect(home.purse).toBe(purse + prize.offer);
    expect(a.p.profile.prizeShips).toHaveLength(0);
    a.send({ t: 'sell_prize', merchantId: 'm1', prizeId: prize.id });
    expect(a.trades().at(-1)).toMatchObject({ ok: false });
    expect(home.purse).toBe(purse + prize.offer);
    expect(validate({ t: 'sell_prize', merchantId: 'm1', prizeId: 'x' }).ok).toBe(true);
    expect(validate({ t: 'sell_prize', merchantId: 'm1' }).ok).toBe(false);
  });

  it('a green stop off the centre is an ordinary theft: no seize, the ship sails on', () => {
    const { game, a, target, swimUp, greenNotPerfect, ev, tick } = scenario();
    swimUp(); a.send({ t: 'heist_start' }); greenNotPerfect();
    const r = ev('heist_result').at(-1)!;
    expect(r).toMatchObject({ ok: true, zone: 'green' });
    expect(r.perfect).toBeUndefined();
    expect(r.stolen).toEqual({ treasure: 2, trade_goods: 1, fish: 2 });
    expect(ev('seize_start')).toHaveLength(0);
    expect(target.seizeLock ?? null).toBeNull();
    tick(20);
    expect(game.world.ships.has(target.id)).toBe(true);
    expect(a.p.profile.prizeShips ?? []).toHaveLength(0);
  });

  it('a perfect stop on a player-crewed hull raids the hold instead, and says why', () => {
    const { game, a, b, target, swimUp, perfect, ev } = scenario({ npcTarget: false });
    swimUp(); a.send({ t: 'heist_start' }); perfect();
    const r = ev('heist_result').at(-1)!;
    expect(r).toMatchObject({ ok: true, perfect: true });
    expect(r.seize).toBeUndefined();
    expect(r.note).toMatch(/players/);
    expect(r.stolen).toBeDefined();
    expect(ev('seize_start')).toHaveLength(0);
    expect(game.world.ships.has(target.id)).toBe(true);
    expect(game.players.get(b!.p.id)!.shipId).toBe(target.id);
  });

  it('finishes and registers the prize even if the player disconnects mid-sequence (no chest, no duplicate)', () => {
    const { game, a, target, swimUp, perfect, tick, ev } = scenario();
    swimUp(); a.send({ t: 'heist_start' }); perfect();
    const id = a.p.id;
    game.disconnect(a.conn);
    tick(20);
    expect(ev('chest_spawned')).toHaveLength(0);
    expect(game.world.ships.has(target.id)).toBe(false);
    expect(game.store.get(id)!.prizeShips).toHaveLength(1);
  });

  it('keeps other swimmers off the prize and its cannonballs harmless', () => {
    const { game, a, target, swimUp, perfect, now } = scenario();
    swimUp(); a.send({ t: 'heist_start' }); perfect();
    // A second boarder treading water right against the prize's hull finds nothing to sabotage or climb.
    const other = structuredClone(game.world.swimmers.get(a.p.id) ?? null);
    expect(other).toBeNull(); // the seizing player left the water
    const conn = game.connect(() => {});
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Rival' });
    game.handle(conn, { t: 'choose_faction', faction: 'stormcallers' });
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const rival = game.players.get(conn.playerId!)!;
    const rs = game.world.ships.get(rival.shipId!)!;
    rs.x = 15; rs.z = -30; rs.heading = 0;
    game.handle(conn, { t: 'jump_overboard' });
    const sw = game.world.swimmers.get(rival.id)!;
    sw.state.x = target.x + 2.2; sw.state.z = target.z;
    expect(heistCandidate(game.world, sw)).toBeNull();
    game.handle(conn, { t: 'climb' });
    expect(sw.state.phase).toBe('swimming');
    const hull = target.hull;
    (game.world as unknown as { applyHit: (...x: unknown[]) => void }).applyHit(target, { damage: 80, ownerId: rs.id, firedBy: rival.id, ownerFaction: 'stormcallers', y: 0 }, target.x, target.z, now());
    expect(target.hull).toBe(hull);
    expect(target.sinking).toBe(false);
  });
});

describe('prize ships in profiles', () => {
  it('reset with the gold at war end', () => {
    const p = { id: 'p1', name: 'x', faction: 'saltborn', gold: 900, seaShards: 0, materials: 0, ownedShips: ['light_skiff'], ammoPacks: 0, reputation: 0, xp: 0,
      skills: { sailing: 0, gunnery: 0, boarding: 0, fishing: 0, repair: 0 }, account: null, tutorialDone: true, look: 1,
      stats: { voyages: 0, extractions: 0, sinks: 0, shipsSunk: 0, goldEarned: 0 },
      prizeShips: [{ id: 'prize_1', shipClass: 'light_skiff', name: 'Smuggler', capturedAt: 1, offer: 300 }] } as const;
    expect(endWarForProfile(structuredClone(p) as never).profile.prizeShips).toEqual([]);
  });
});
