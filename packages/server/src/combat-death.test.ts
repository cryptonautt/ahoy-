// A player killed ashore (combat damage via pendingDamage) goes through the normal swimmer death + respawn path.
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, type GameEvent } from '@ahoy/shared';
import { Game } from './game.js';

describe('death ashore', () => {
  it('pendingDamage to 0 hp emits swimmer_died and respawns the player aboard their ship', () => {
    let now = 1_800_000_000_000;
    const game = new Game({ now: () => now, log: () => {} });
    const events: GameEvent[] = [];
    const conn = game.connect(m => { if (m.t === 'snapshot') events.push(...m.events); });
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Walker' });
    game.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const p = game.players.get(conn.playerId!)!;
    const home = game.world.ships.get(p.shipId!)!;
    game.world.merchants = []; game.world.wrecks = [];
    const tick = (s: number) => { for (let i = 0; i < Math.round(s / 0.05); i++) { now += 50; game.step(); } };
    game.handle(conn, { t: 'jump_overboard' }); tick(1);
    const sw = game.world.swimmers.get(p.id)!;
    sw.ashore = true;                         // standing on land, as combat requires
    const hp0 = sw.state.hp;
    sw.pendingDamage = 5; sw.lastHit = 'other'; tick(0.2);
    expect(sw.state.hp).toBeLessThan(hp0);    // damage lands while ashore
    sw.pendingDamage = 1000; sw.lastHit = 'other'; tick(0.2);
    const died = events.filter(e => e.e === 'swimmer_died' && 'playerId' in e && e.playerId === p.id);
    expect(died).toHaveLength(1);
    tick(8);
    expect(game.world.swimmers.has(p.id)).toBe(false);
    expect(p.shipId).toBe(home.id);
    expect(events.some(e => e.e === 'returned_aboard' && 'playerId' in e && e.playerId === p.id)).toBe(true);
  });
});
