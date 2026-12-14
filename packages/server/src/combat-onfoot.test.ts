// Update 03 acceptance, driven through the real Game (protocol in, protocol out): the Old Rusty Sword is usable on the
// ship's deck and on an island, never at the helm or in the water, the server owns every outcome, and other players see
// the swing. Nothing here fakes combat; only the position of an ashore player is placed, as island-mod.test.ts does.
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, TICK_RATE, saltbornLayout } from '@ahoy/shared';
import { Game } from './game.js';

function world() {
  let now = 1_800_000_000_000, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const join = (name: string, faction = 'tide_reavers') => {
    const msgs: any[] = [];
    const conn = game.connect(m => msgs.push(m), () => {});
    const send = (m: unknown) => game.handle(conn, m);
    send({ t: 'hello', v: PROTOCOL_VERSION, name }); send({ t: 'choose_faction', faction });
    const pid = msgs.find(m => m.t === 'welcome').playerId as string;
    game.store.get(pid)!.gold = 99999;
    send({ t: 'launch', shipClass: 'light_skiff' });
    const all = (t: string) => msgs.filter(m => m.t === t);
    const last = (t: string) => all(t).at(-1);
    return { pid, send, msgs, all, last, ship: () => [...game.world.ships.values()].find(s => s.captainId === pid)! };
  };
  return { game, steps, join };
}
const SWORD = 'old_rusty_sword';
const give = (g: Game, pid: string) => { g.land.progress(pid).items[SWORD] = 1; };
let seq = 100;
const swing = (p: ReturnType<ReturnType<typeof world>['join']>) => { p.send({ t: 'combat_attack', seq: ++seq, weapon: SWORD, aim: 0 }); return p.last('combat_result'); };

describe('Update 03: on-foot combat through the real server', () => {
  it('refuses an unowned sword, then lets the owner equip it (ownership is validated server-side)', () => {
    const { game, join } = world(); const a = join('A');
    delete game.land.progress(a.pid).items[SWORD]; delete game.land.progress(a.pid).equipped;   // new players start with the sword; take it away
    a.send({ t: 'combat_switch', seq: 1, weapon: SWORD });
    expect(a.last('combat_result')).toMatchObject({ ok: false, reason: 'locked' });
    give(game, a.pid);
    a.send({ t: 'combat_switch', seq: 2, weapon: SWORD });
    expect(a.last('combat_result')).toMatchObject({ ok: true, weapon: SWORD });
    expect(game.land.progress(a.pid).equipped).toBe(SWORD);
  });

  it('at the helm: no attacks. Walking the deck: attacks work and other players see the swing. Back at the helm: refused again', () => {
    const { game, steps, join } = world(); const a = join('A'); const b = join('B', 'tide_reavers');
    give(game, a.pid); a.send({ t: 'combat_switch', seq: 1, weapon: SWORD });
    steps(0.2);
    expect(swing(a)).toMatchObject({ ok: false, reason: 'helm' });
    expect(b.all('combat_swing')).toHaveLength(0);

    a.send({ t: 'leave_station' }); steps(0.2);
    expect(swing(a)).toMatchObject({ ok: true });
    steps(0.2);
    const seen = b.all('combat_swing').filter(e => e.playerId === a.pid);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ weapon: SWORD, comboIndex: 0 });
    expect(a.all('combat_swing').filter(e => e.playerId === a.pid)).toHaveLength(1);   // the swinger gets the server's confirmation too

    // Hammering the button is held back by the server's cooldown: one accepted swing, the rest refused.
    const r2 = swing(a); expect(r2).toMatchObject({ ok: false, reason: 'cooldown' });
    steps(1);
    expect(swing(a)).toMatchObject({ ok: true });

    a.send({ t: 'set_station', station: 'helm' }); steps(0.3);
    steps(1);
    expect(swing(a)).toMatchObject({ ok: false, reason: 'helm' });
  });

  it('a non-helm post (cannons) is also refused: hands are busy', () => {
    const { game, steps, join } = world(); const a = join('A'); give(game, a.pid);
    a.send({ t: 'combat_switch', seq: 1, weapon: SWORD });
    a.send({ t: 'set_station', station: 'cannons' }); steps(2);
    expect(swing(a)).toMatchObject({ ok: false, reason: expect.stringMatching(/at_post|helm/) });
  });

  it('swimming (overboard, not ashore) refuses weapon actions', () => {
    const { game, steps, join } = world(); const a = join('A'); give(game, a.pid);
    a.send({ t: 'combat_switch', seq: 1, weapon: SWORD });
    a.send({ t: 'jump_overboard' }); steps(0.2);
    expect(game.world.swimmers.get(a.pid)?.ashore).toBeFalsy();
    expect(swing(a)).toMatchObject({ ok: false, reason: 'swimming' });
  });

  it('ashore: the sword kills a cave-style snake that bit first; the server reports one death, damage is server-computed', () => {
    const { game, steps, join } = world(); const a = join('A'); give(game, a.pid);
    const c = saltbornLayout().containers[0]; const x = c.x, z = c.z;
    const ship = a.ship(); ship.x = x; ship.z = z; ship.speed = 0;
    a.send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(a.pid)!; sw.state.x = x; sw.state.z = z; sw.ashore = true;
    a.send({ t: 'combat_switch', seq: 1, weapon: SWORD });
    // A snake right in front of the player (aim 0 = +Z).
    game.island.combat.spawn({ id: 'test:snake', archetype: 'snake', x, z: z + 1.2, heading: Math.PI });
    const hpBefore = game.island.combat.enemy('test:snake')!.self.hp;
    for (let i = 0; i < 6 && (game.island.combat.enemy('test:snake')?.self.hp ?? 0) > 0; i++) { expect(swing(a)).toMatchObject({ ok: true }); steps(0.9); }
    expect(hpBefore).toBe(14);
    expect(game.island.combat.enemy('test:snake')!.self.hp).toBeLessThanOrEqual(0);
    const hits = a.all('combat_hit').filter(h => h.targetId === 'test:snake');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.every(h => h.attackerId === a.pid && h.weapon === SWORD)).toBe(true);
    expect(a.all('combat_enemy_died').filter(d => d.enemyId === 'test:snake')).toHaveLength(1);
  });

  it('a forged damage field in the intent is ignored: the parser strips it and damage comes from the weapon table', () => {
    const { game, steps, join } = world(); const a = join('A'); give(game, a.pid);
    const ship = a.ship(); ship.speed = 0;
    a.send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(a.pid)!; sw.ashore = true;
    a.send({ t: 'combat_switch', seq: 1, weapon: SWORD });
    game.island.combat.spawn({ id: 'test:boar', archetype: 'boar', x: sw.state.x, z: sw.state.z + 1.2, heading: Math.PI });
    a.send({ t: 'combat_attack', seq: 5, weapon: SWORD, aim: 0, damage: 99999, targetId: 'test:boar' });
    steps(0.8);
    const e = game.island.combat.enemy('test:boar')!;
    expect(e.self.hp).toBeGreaterThan(38 - 20);   // at most one 12-damage swing (plus a crit), never the forged 99999
  });
});
