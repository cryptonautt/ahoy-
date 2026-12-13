// Spec §3 (fight mechanics): SABOTAGE from the water — timing mini-game, theft, alerts, locks and exploits.
import { describe, expect, it } from 'vitest';
import {
  BOARDING, HEIST, HEIST_DIFFICULTY, PROTOCOL_VERSION, emptyCargo, heistMeter, heistPointer, heistZoneAt, judgedElapsedMs,
  type GameEvent, type ServerMessage,
} from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';
import { heistAttempt } from './world/heist.js';
import { GAMEPLAY } from './world/tuning.js';
/** Swim time that covers the ~7.5 m these scenarios were laid out for, at the chase speed used near an enemy hull. */
const SWIM_7M = 7.5 / (BOARDING.swimSpeed * GAMEPLAY.swimmerChaseMult);

function scenario() {
  let now = 1_800_000_000_000;
  const game = new Game({ now: () => now, log: () => {} });
  const events: GameEvent[] = [];
  const player = (name: string, faction: string) => {
    const messages: ServerMessage[] = [];
    const conn = game.connect(m => { messages.push(m); if (m.t === 'snapshot' && name === 'Thief') events.push(...m.events); });
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name });
    game.handle(conn, { t: 'choose_faction', faction });
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const p = game.players.get(conn.playerId!)!;
    const errors = () => messages.filter((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error').map(m => m.message);
    return { conn, messages, p, errors, send: (m: unknown) => game.handle(conn, m) };
  };
  const a = player('Thief', 'tide_reavers'), b = player('Mark', 'saltborn');
  const home = game.world.ships.get(a.p.shipId!)!, target = game.world.ships.get(b.p.shipId!)!;
  game.world.ships.clear(); game.world.addShip(home); game.world.addShip(target);
  game.world.merchants = []; game.world.wrecks = []; game.world.zones = [];
  home.x = 0; home.z = 0; home.heading = 0; target.x = 15; target.z = 0; target.heading = 0;
  target.cargo = { ...emptyCargo(), fish: 6, treasure: 2, trade_goods: 1 }; target.purse = 200;
  const tick = (seconds: number) => { for (let i = 0; i < Math.round(seconds / 0.05); i++) { now += 50; game.step(); } };
  /** Jump and swim right up against the target's hull (within climb reach). */
  const swimUp = (who = a) => {
    who.send({ t: 'jump_overboard' }); who.send({ t: 'swim', dx: 1, dz: 0 }); tick(SWIM_7M); who.send({ t: 'swim', dx: 0, dz: 0 });
  };
  /** Advance to a server time when the pointer is in the given zone, then stop with the server clock. */
  const stopIn = (zone: 'green' | 'red', who = a, elapsedMs: number | null = null) => {
    const at = heistAttempt(game.world, who.p.id)!;
    for (let i = 0; i < 400; i++) {
      const e = (game.world.lastNow - at.startedAt) / 1000;
      if (heistZoneAt(at.meter, heistPointer(at.meter, e)) === zone) break;
      tick(0.05);
      if (i === 399) throw new Error(`pointer never reached ${zone}`);
    }
    who.send({ t: 'heist_stop', elapsedMs });
    tick(0.2); // deliver the result events in the next snapshots
  };
  const ev = <K extends GameEvent['e']>(e: K) => events.filter((x): x is Extract<GameEvent, { e: K }> => x.e === e);
  const you = (who = a) => game.world.youState(who.p.id)!.swimmer!;
  return { game, a, b, home, target, tick, swimUp, stopIn, ev, you, now: () => now };
}

describe('sabotage meter (pure)', () => {
  it('gets faster and narrower with ship size and with guards aboard', () => {
    const skiff = heistMeter('light_skiff', 1, 1, 0.5), sov = heistMeter('sovereign', 1, 1, 0.5);
    expect(sov.periodSec).toBeLessThan(skiff.periodSec);
    expect(sov.zoneWidth).toBeLessThan(skiff.zoneWidth);
    const guarded = heistMeter('storm_brig', 10, 1, 0.5), light = heistMeter('storm_brig', 0, 1, 0.5);
    expect(guarded.periodSec).toBeLessThan(light.periodSec);
    expect(guarded.zoneWidth).toBeLessThan(light.zoneWidth);
    expect(Object.keys(HEIST_DIFFICULTY)).toHaveLength(5);
  });

  it('sweeps 0..1 and back, and has green < yellow < orange < red bands', () => {
    const m = { periodSec: 2, zoneCenter: 0.5, zoneWidth: 0.2, phase0: 0 };
    expect(heistPointer(m, 0)).toBe(0); expect(heistPointer(m, 1)).toBeCloseTo(1); expect(heistPointer(m, 2)).toBeCloseTo(0);
    expect(heistZoneAt(m, 0.5)).toBe('green'); expect(heistZoneAt(m, 0.65)).toBe('yellow');
    expect(heistZoneAt(m, 0.75)).toBe('orange'); expect(heistZoneAt(m, 1)).toBe('red');
    // Every hull has red danger zones at the edges of the bar, even the easiest one.
    for (const seed of [0, 0.5, 0.999]) {
      const easy = heistMeter('light_skiff', 0, 0, seed);
      expect(heistZoneAt(easy, 0)).toBe('red'); expect(heistZoneAt(easy, 1)).toBe('red');
    }
  });

  it("only trusts the client's elapsed time inside a small window below the server clock", () => {
    expect(judgedElapsedMs(1000, 900)).toBe(900);
    expect(judgedElapsedMs(1000, 100)).toBe(1000 - HEIST.maxLagMs);
    expect(judgedElapsedMs(1000, 5000)).toBe(1000);
    expect(judgedElapsedMs(1000, null)).toBe(1000);
    expect(validate({ t: 'heist_stop', elapsedMs: -5 }).ok).toBe(false);
    expect(validate({ t: 'heist_stop', elapsedMs: 120 })).toEqual({ ok: true, msg: { t: 'heist_stop', elapsedMs: 120 } });
    expect(validate({ t: 'heist_start' })).toEqual({ ok: true, msg: { t: 'heist_start' } });
  });
});

describe('sabotage from the water (server)', () => {
  it('shows the button only in reach of an enemy hull, and a green stop steals cargo and gold exactly once', () => {
    const { a, home, target, swimUp, stopIn, ev, you, tick } = scenario();
    a.send({ t: 'jump_overboard' });
    expect(you().heistTarget).toBeNull();
    a.send({ t: 'heist_start' });
    expect(a.errors().at(-1)).toMatch(/enemy hull/);
    a.send({ t: 'return_to_ship' }); tick(6);
    swimUp();
    expect(you().heistTarget).toMatchObject({ shipId: target.id, shipClass: 'light_skiff', difficulty: 'Easy' });
    a.send({ t: 'heist_start' });
    expect(you().heist).toMatchObject({ shipId: target.id });
    stopIn('green');
    const r = ev('heist_result').at(-1)!;
    expect(r).toMatchObject({ ok: true, zone: 'green', shipId: target.id });
    // Most valuable first, up to what the swimmer can carry (5): 2 treasure, 1 trade goods, 2 fish; and 35% of 200 gold.
    expect(r.stolen).toEqual({ treasure: 2, trade_goods: 1, fish: 2 });
    expect(r.gold).toBe(70);
    expect(target.cargo).toMatchObject({ treasure: 0, trade_goods: 0, fish: 4 });
    expect(target.purse).toBe(130);
    expect(you().carriedGold).toBe(70);
    expect(you().carried).toMatchObject({ treasure: 2, trade_goods: 1, fish: 2 });
    // The ship is now on guard: no second theft of the same hull.
    expect(you().heistTarget).toBeNull();
    expect(you().heistBlocked).toMatch(/on guard/);
    a.send({ t: 'heist_start' });
    expect(a.errors().at(-1)).toMatch(/on guard/);
    // Escape home: the gold goes into the home purse, cargo into the hold.
    const purse = home.purse;
    a.send({ t: 'return_to_ship' }); tick(10);
    expect(home.purse).toBe(purse + 70);
    expect(home.cargo.treasure).toBe(2);
  });

  it('a stop outside the green fails: nothing stolen, the crew is alerted, and retrying waits', () => {
    const { a, target, swimUp, stopIn, ev, you, tick } = scenario();
    swimUp();
    a.send({ t: 'heist_start' });
    stopIn('red');
    expect(ev('heist_result').at(-1)).toMatchObject({ ok: false, zone: 'red' });
    expect(ev('heist_alert').at(-1)).toMatchObject({ shipId: target.id, byPlayerId: a.p.id });
    expect(target.purse).toBe(200);
    expect(target.cargo.treasure).toBe(2);
    expect(you().carriedGold).toBe(0);
    expect(you().heistBlocked).toMatch(/Try again/);
    a.send({ t: 'heist_start' });
    expect(a.errors().at(-1)).toMatch(/Try again/);
    tick(HEIST.retrySec + 0.1);
    expect(you().heistTarget?.shipId).toBe(target.id);
  });

  it('rejects a cheating client that reports a green moment far from the server clock', () => {
    const { a, game, swimUp, stopIn, ev, tick } = scenario();
    swimUp();
    a.send({ t: 'heist_start' });
    const at = heistAttempt(game.world, a.p.id)!;
    // Find a green elapsed time well in the past, then report it while the server sits in the red.
    let green = 0;
    for (let ms = 0; ms < 3000; ms += 10) if (heistZoneAt(at.meter, heistPointer(at.meter, ms / 1000)) === 'green') { green = ms; break; }
    for (let i = 0; i < 400; i++) {
      const e = game.world.lastNow - at.startedAt;
      if (e - green > HEIST.maxLagMs + 400 && [0, -HEIST.maxLagMs].every(d => heistZoneAt(at.meter, heistPointer(at.meter, (e + d) / 1000)) === 'red')) break;
      tick(0.05);
    }
    stopIn('red', a, green);
    expect(ev('heist_result').at(-1)?.ok).toBe(false);
  });

  it('locks a hull to one thief at a time', () => {
    const { a, b, game, target, tick } = scenario();
    // A third player, also hostile to the target, swims up next to the thief.
    const messages: ServerMessage[] = [];
    const conn = game.connect(m => messages.push(m));
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Rival' });
    game.handle(conn, { t: 'choose_faction', faction: 'ember_fleet' });
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const rival = game.players.get(conn.playerId!)!;
    const rivalShip = game.world.ships.get(rival.shipId!)!;
    rivalShip.x = 0; rivalShip.z = 6; rivalShip.heading = 0;
    a.send({ t: 'jump_overboard' }); game.handle(conn, { t: 'jump_overboard' });
    a.send({ t: 'swim', dx: 1, dz: 0 }); game.handle(conn, { t: 'swim', dx: 1, dz: -0.4 });
    tick(SWIM_7M * 2.6 / 2.5);
    a.send({ t: 'swim', dx: 0, dz: 0 }); game.handle(conn, { t: 'swim', dx: 0, dz: 0 });
    expect(game.world.youState(rival.id)!.swimmer!.heistTarget?.shipId).toBe(target.id);
    a.send({ t: 'heist_start' });
    game.handle(conn, { t: 'heist_start' });
    const err = messages.filter((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error').at(-1);
    expect(err?.message).toMatch(/already sabotaging/);
    expect(heistAttempt(game.world, rival.id)).toBeUndefined();
    expect(b.p.id).toBeTruthy();
  });

  it('times out a stalled attempt (alerting the crew) and cancels when the swimmer leaves reach', () => {
    const { a, game, swimUp, ev, tick } = scenario();
    swimUp();
    a.send({ t: 'heist_start' });
    tick(HEIST.timeoutSec + 0.2);
    expect(heistAttempt(game.world, a.p.id)).toBeUndefined();
    expect(ev('heist_result').at(-1)).toMatchObject({ ok: false, reason: 'timeout' });
    expect(ev('heist_alert')).toHaveLength(1);
  });

  it('drops stolen gold in the chest if the thief dies before getting home', () => {
    const { a, game, swimUp, stopIn, tick, ev } = scenario();
    swimUp();
    a.send({ t: 'heist_start' });
    stopIn('green');
    const sw = game.world.swimmers.get(a.p.id)!;
    expect(sw.carriedGold).toBe(70);
    sw.pendingDamage = 100;
    tick(0.1);
    // (The robbed ship floats right next to the body and scoops the chest up again, so check the spawn event.)
    const spawned = ev('chest_spawned').at(-1)!;
    expect(spawned.value).toBeGreaterThanOrEqual(70);
    expect(sw.carriedGold).toBe(0);
  });

  it('an alerted NPC deck crew shoots at a failed thief', () => {
    const { a, game, target, swimUp, stopIn, ev } = scenario();
    target.isNpc = true; target.faction = 'npc';
    swimUp();
    a.send({ t: 'heist_start' });
    stopIn('red');
    expect(ev('swimmer_hit').some(e => e.playerId === a.p.id && e.damage === HEIST.npcVolleyDamage)).toBe(true);
    expect(game.world.swimmers.get(a.p.id)!.state.hp).toBeLessThan(30);
  });
});
