// Back to Ship can be cancelled: the automatic swim home stops where you are, and you keep control.
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, TICK_RATE, type FactionId } from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';

function setup() {
  let now = 1_800_000_000_000;
  const game = new Game({ now: () => now, rng: () => 0.5, log: () => {} });
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.removeShip(s);
  const step = (sec: number) => { for (let i = 0; i < Math.round(sec * TICK_RATE); i++) { now += 1000 / TICK_RATE; game.step(); } };
  const conn = game.connect(() => {});
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Swimmer' });
  const id = conn.playerId!;
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'choose_faction', faction: 'saltborn' as FactionId });
  const profile = game.players.get(id)!.profile;
  if (!profile.ownedShips.includes('light_skiff')) profile.ownedShips.push('light_skiff');
  send({ t: 'launch', shipClass: 'light_skiff', npcCrew: 0 });
  return { game, step, send, id };
}

describe('cancelling Back to Ship', () => {
  it('is a valid message', () => { expect(validate({ t: 'cancel_return' }).ok).toBe(true); });

  it('stops the automatic swim home where you are', () => {
    const e = setup();
    e.step(1);
    e.send({ t: 'jump_overboard' }); e.step(0.3);
    const sw = () => e.game.world.swimmers.get(e.id);
    expect(sw(), 'swimmer in the water').toBeTruthy();
    // push the swimmer away so the return takes a while, then ask for it
    sw()!.state.x += 40; sw()!.state.z += 40;
    e.send({ t: 'return_to_ship' });
    expect(sw()?.returning).toBe(true);
    e.step(0.5);
    e.send({ t: 'cancel_return' });
    expect(sw()?.returning).toBe(false);
    const p = { x: sw()!.state.x, z: sw()!.state.z };
    e.step(1);
    expect(Math.hypot(sw()!.state.x - p.x, sw()!.state.z - p.z)).toBeLessThan(0.5);   // no longer swimming home
  });

  it('does nothing when no return is under way', () => {
    const e = setup();
    expect(() => { e.send({ t: 'cancel_return' }); e.step(0.2); }).not.toThrow();
  });
});
