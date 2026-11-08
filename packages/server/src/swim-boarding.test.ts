// Swimmers chasing and climbing a moving enemy ship: enemy ships slow down a little while a hostile swimmer is in the
// water close by, swimmers get a burst of speed when closing on an enemy hull, and a climber holds on to a moving hull.
import { expect, it } from 'vitest';
import { BOARDING, PROTOCOL_VERSION, type ServerMessage } from '@ahoy/shared';
import { Game } from './game.js';
import { GAMEPLAY } from './world/tuning.js';

function scenario() {
  let now = 1800000000000;
  const game = new Game({ now: () => now, log: () => {} });
  const player = (name: string, faction: string) => {
    const messages: ServerMessage[] = [];
    const conn = game.connect(m => messages.push(m));
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name });
    game.handle(conn, { t: 'choose_faction', faction });
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    return { conn, messages, p: game.players.get(conn.playerId!)! };
  };
  const a = player('Boarder', 'saltborn'), b = player('Defender', 'ember_fleet');
  const home = game.world.ships.get(a.p.shipId!)!, target = game.world.ships.get(b.p.shipId!)!;
  game.world.ships.clear(); game.world.addShip(home); game.world.addShip(target);
  game.world.merchants = []; game.world.wrecks = []; game.world.zones = [];
  home.x = 0; home.z = 0; home.heading = 0; target.x = 15; target.z = 0; target.heading = 0;
  const send = (action: unknown) => game.handle(a.conn, action);
  const tick = (seconds: number) => { for (let i = 0; i < Math.round(seconds / 0.05); i++) { now += 50; game.world.step(0.05, now); } };
  return { game, a, b, home, target, send, tick };
}

it('an enemy ship slows down while a hostile swimmer is in the water nearby; allies do not', () => {
  const free = scenario();
  free.target.sail = 3; free.home.sail = 3;
  free.tick(8);
  const freeTarget = free.target.speed, freeHome = free.home.speed;
  expect(freeTarget).toBeGreaterThan(5);

  const s = scenario();
  s.target.sail = 3; s.home.sail = 3;
  s.send({ t: 'jump_overboard' });
  expect(s.game.world.swimmers.get(s.a.p.id)?.state.phase).toBe('swimming');
  // Keep the target close to the swimmer for the whole test so the slow stays on.
  for (let i = 0; i < 16; i++) {
    const sw = s.game.world.swimmers.get(s.a.p.id)!;
    s.target.x = sw.state.x + 12; s.target.z = sw.state.z;
    s.tick(0.5);
  }
  expect(s.target.speed).toBeCloseTo(freeTarget * GAMEPLAY.swimmerSlowMult, 1);
  // The swimmer's own (allied) ship keeps its normal speed.
  expect(s.home.speed).toBeCloseTo(freeHome, 1);
});

it('the slow ends once the swimmer is back aboard or far away', () => {
  const s = scenario();
  s.target.sail = 3;
  s.send({ t: 'jump_overboard' });
  for (let i = 0; i < 12; i++) {
    const sw = s.game.world.swimmers.get(s.a.p.id)!;
    s.target.x = sw.state.x + 12; s.target.z = sw.state.z;
    s.tick(0.5);
  }
  const slowed = s.target.speed;
  s.target.x = 500; // sail far beyond swimmerSlowRadius
  s.tick(8);
  expect(s.target.speed).toBeCloseTo(slowed / GAMEPLAY.swimmerSlowMult, 1);
});

it('swims faster toward a nearby enemy hull than away from it', () => {
  const s = scenario();
  s.target.x = 40; // within swimmerChaseRadius, out of boarding reach
  s.send({ t: 'jump_overboard' });
  const sw = s.game.world.swimmers.get(s.a.p.id)!;
  const x0 = sw.state.x;
  s.send({ t: 'swim', dx: 1, dz: 0 }); s.tick(1);
  const toward = sw.state.x - x0;
  expect(toward).toBeCloseTo(BOARDING.swimSpeed * GAMEPLAY.swimmerChaseMult, 0);

  const s2 = scenario();
  s2.target.x = 40;
  s2.send({ t: 'jump_overboard' });
  const sw2 = s2.game.world.swimmers.get(s2.a.p.id)!;
  const z0 = sw2.state.z;
  s2.send({ t: 'swim', dx: 0, dz: -1 }); s2.tick(1); // perpendicular / away: no chase burst
  expect(z0 - sw2.state.z).toBeCloseTo(BOARDING.swimSpeed, 0);
  expect(toward).toBeGreaterThan(z0 - sw2.state.z);
});

it('a climber holds on to a moving enemy hull and boards it', () => {
  const s = scenario();
  s.send({ t: 'jump_overboard' });
  const sw = s.game.world.swimmers.get(s.a.p.id)!;
  // Put the swimmer alongside the target's port side, inside boarding reach.
  sw.state.x = s.target.x - 3; sw.state.z = s.target.z;
  s.send({ t: 'climb' });
  expect(sw.state.phase).toBe('climbing');
  // The defender crams on sail and turns away mid-climb.
  s.target.sail = 3; s.target.speed = 10; s.target.steer = 1;
  s.tick(BOARDING.climbSec + 0.2);
  const now = s.game.world.swimmers.get(s.a.p.id)!;
  expect(now.state.phase).toBe('boarding');
  expect(now.state.targetShipId).toBe(s.target.id);
});
