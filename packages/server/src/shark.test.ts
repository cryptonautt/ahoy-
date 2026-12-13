// Spec §1 (fight mechanics): a shark hunts players who stay overboard too long, then they respawn aboard their own ship.
import { describe, expect, it } from 'vitest';
import { BOARDING, PROTOCOL_VERSION, SHARK, sharkBitesBy, sharkFor, sharkPose, sharkSnout, type GameEvent, type ServerMessage } from '@ahoy/shared';
import { Game } from './game.js';

function scenario() {
  let now = 1_800_000_000_000;
  const game = new Game({ now: () => now, log: () => {} });
  const events: GameEvent[] = [];
  const messages: ServerMessage[] = [];
  const conn = game.connect(m => { messages.push(m); if (m.t === 'snapshot') events.push(...m.events); });
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Swimmer' });
  game.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
  game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
  const p = game.players.get(conn.playerId!)!;
  const home = game.world.ships.get(p.shipId!)!;
  game.world.ships.clear(); game.world.addShip(home);
  game.world.merchants = []; game.world.wrecks = []; game.world.zones = [];
  home.x = 0; home.z = 0; home.heading = 0; home.sail = 0; home.speed = 0;
  const send = (m: unknown) => game.handle(conn, m);
  const tick = (seconds: number) => { for (let i = 0; i < Math.round(seconds / 0.05); i++) { now += 50; game.step(); } };
  const swimAway = () => { send({ t: 'jump_overboard' }); send({ t: 'swim', dx: 1, dz: 0 }); tick(6); send({ t: 'swim', dx: 0, dz: 0 }); };
  const of = <K extends GameEvent['e']>(e: K) => events.filter((x): x is Extract<GameEvent, { e: K }> => x.e === e && 'playerId' in x && x.playerId === p.id);
  return { game, p, home, send, tick, swimAway, of };
}

describe('shark timeline (pure)', () => {
  it('is safe before the warning, circles, then bites on a fixed schedule', () => {
    expect(sharkFor(SHARK.warnSec - 0.01, 0.3)).toBeNull();
    expect(sharkFor(SHARK.warnSec + 1, 0.3)).toEqual({ stage: 'circling', sec: 1, seed: 0.3 });
    expect(sharkFor(SHARK.attackSec + 2, 0.3)).toEqual({ stage: 'attack', sec: 2, seed: 0.3 });
    expect(sharkBitesBy(SHARK.chargeSec - 0.01)).toBe(0);
    expect(sharkBitesBy(SHARK.chargeSec)).toBe(1);
    expect(sharkBitesBy(SHARK.chargeSec + SHARK.biteEverySec)).toBe(2);
    // Enough time to swim and try a sabotage first: at least 40 s, and the cold water alone does not kill before it.
    expect(SHARK.warnSec).toBeGreaterThanOrEqual(40);
    expect(BOARDING.maxHp - SHARK.attackSec * BOARDING.exposureDamagePerSec).toBeGreaterThan(0);
  });

  it('places the shark deterministically: closing in while circling, on the swimmer when attacking', () => {
    const a = sharkPose({ stage: 'circling', sec: 0, seed: 0.25 }), b = sharkPose({ stage: 'circling', sec: 0, seed: 0.25 });
    expect(a).toEqual(b);
    // Appears far off and deep, then closes in to the end of its circle.
    expect(Math.hypot(a.dx, a.dz)).toBeCloseTo(SHARK.approachRadius);
    expect(a.y).toBeLessThan(-2.5);
    const late = sharkPose({ stage: 'circling', sec: SHARK.attackSec - SHARK.warnSec, seed: 0.25 });
    expect(Math.hypot(late.dx, late.dz)).toBeLessThan(SHARK.circleEndRadius + 2);
    // A bite lands when the snout (not the body centre) is on the swimmer, jaws wide.
    const bite = sharkPose({ stage: 'attack', sec: SHARK.chargeSec, seed: 0.25 });
    const snout = sharkSnout(bite);
    expect(Math.hypot(snout.x, snout.z)).toBeLessThan(0.3);
    expect(bite.jaw).toBeGreaterThan(0.9);
  });
});

describe('shark attacks (server)', () => {
  it('warns, attacks and eats a swimmer who stays out, who then respawns aboard their own ship', () => {
    const { game, p, home, tick, swimAway, of } = scenario();
    swimAway();
    const sw = game.world.swimmers.get(p.id)!;
    tick(SHARK.warnSec - 6 - 1);
    expect(of('shark_warning')).toHaveLength(0);
    expect(game.world.youState(p.id)!.swimmer!.shark).toBeUndefined();
    tick(2);
    expect(of('shark_warning')).toHaveLength(1);
    expect(game.world.youState(p.id)!.swimmer!.shark?.stage).toBe('circling');
    tick(SHARK.attackSec - SHARK.warnSec + SHARK.chargeSec - 1.5);
    expect(of('shark_bite')).toHaveLength(0);
    expect(sw.state.hp).toBeGreaterThan(0);
    tick(1 + SHARK.biteEverySec * 2);
    expect(of('shark_bite').length).toBeGreaterThanOrEqual(2);
    const died = of('swimmer_died');
    expect(died).toHaveLength(1);
    expect(died[0].cause).toBe('shark');
    // Normal death path: respawn aboard the home ship, still on its crew.
    tick(6);
    expect(game.world.swimmers.has(p.id)).toBe(false);
    expect(of('returned_aboard').at(-1)?.shipId).toBe(home.id);
    expect(home.crew.some(c => c.playerId === p.id)).toBe(true);
    expect(p.shipId).toBe(home.id);
  });

  it('only counts time spent swimming, and a new trip starts the clock again', () => {
    const { game, p, send, tick, swimAway, of } = scenario();
    swimAway();
    tick(20);
    expect(game.world.swimmers.get(p.id)!.overboardSec).toBeCloseTo(26, 0);
    send({ t: 'return_to_ship' });
    tick(15);
    expect(game.world.swimmers.has(p.id)).toBe(false);
    expect(of('shark_warning')).toHaveLength(0);
    send({ t: 'jump_overboard' });
    expect(game.world.swimmers.get(p.id)!.overboardSec).toBe(0);
  });

  it('a cannon kill is not reported as a shark kill', () => {
    const { game, p, tick, swimAway, of } = scenario();
    swimAway();
    const sw = game.world.swimmers.get(p.id)!;
    sw.pendingDamage = 100; sw.lastHit = 'other';
    tick(0.1);
    expect(of('swimmer_died')[0]?.cause).toBeUndefined();
  });
});

describe('island shallows', () => {
  it('are a safe place to swim: no cold-water damage and no shark', async () => {
    const { ISLANDS, inIslandShallows } = await import('@ahoy/shared');
    let spot: { x: number; z: number } | null = null;
    for (const i of ISLANDS) for (let a = 0; a < 6.28 && !spot; a += 0.05) for (let r = i.radius * 0.8; r < i.radius * 1.6 && !spot; r += 2) {
      const x = i.x + Math.cos(a) * r, z = i.z + Math.sin(a) * r;
      if (inIslandShallows(x, z)) spot = { x, z };
    }
    expect(spot).not.toBeNull();
    const { game, p, send, tick, of } = scenario();
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(p.id)!;
    for (let i = 0; i < Math.round((SHARK.warnSec + 10) / 0.05); i++) {
      sw.state.x = spot!.x; sw.state.z = spot!.z;
      tick(0.05);
    }
    expect(sw.state.hp).toBe(BOARDING.maxHp);
    expect(of('shark_warning')).toHaveLength(0);
    expect(game.world.youState(p.id)!.swimmer!.shark).toBeUndefined();
  });
});
