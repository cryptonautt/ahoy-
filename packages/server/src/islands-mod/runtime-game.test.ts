// Goal 5 end-to-end on the REAL Game (harness style of island-mod.test.ts): boss rewards once per player, the rudder-pin dive,
// and gate opening. The fake-host unit tests live in runtime.test.ts.
import { describe, expect, it } from 'vitest';
import { FETCH_QUEST, PROTOCOL_VERSION, TICK_RATE, zoneSite } from '@ahoy/shared';
import { Game } from '../game.js';

function setup() {
  let now = 1_800_000_000_000, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  send({ t: 'launch', shipClass: 'light_skiff' });
  /** Overboard at (x,z); `ashore` fakes standing on land, otherwise the swimmer is left in the water. */
  const place = (x: number, z: number, ashore: boolean) => {
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    ship.x = x; ship.z = z; ship.speed = 0;
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(pid)!;
    sw.state.x = x; sw.state.z = z; sw.ashore = ashore;
    return sw;
  };
  const last = (t: string) => [...msgs].reverse().find(m => m.t === t);
  return { game, steps, send, pid, msgs, place, last };
}

describe('Goal 5 on the real Game', () => {
  it('gate: needs range and the manifest, opens the island flag exactly once', () => {
    const t = setup();
    const g = zoneSite('sleepers_captains_deck')!;
    t.place(g.x, g.z, true);
    t.send({ t: 'isl_gate', gateId: 'gate_wreck_vault' });
    expect(t.last('isl_gate')).toMatchObject({ ok: false });                       // no manifest yet
    t.game.land.grant(t.pid, 'test:manifest', { items: [{ item: 'wreck_manifest', qty: 1 }] });
    t.send({ t: 'isl_gate', gateId: 'gate_wreck_vault' });
    expect(t.last('isl_gate')).toMatchObject({ ok: true, opened: true });
    t.send({ t: 'isl_gate', gateId: 'gate_wreck_vault' });
    expect(t.last('isl_gate')).toMatchObject({ ok: true, opened: false });
    expect(t.game.land.world.flags.filter(f => f === 'flag_captain_deck_open')).toHaveLength(1);
  });

  it('rudder pin: dive at the object grants the pin once, only with the quest active', () => {
    const t = setup();
    t.place(FETCH_QUEST.x, FETCH_QUEST.z, false);
    t.send({ t: 'dive', on: true });
    t.steps(4);
    expect(t.game.land.itemCount(t.pid, 'ship_rudder_pin')).toBe(0);                // quest not active: nothing
    t.game.land.progress(t.pid).quests[FETCH_QUEST.id] = 'active';
    t.steps(2);
    expect(t.game.land.itemCount(t.pid, 'ship_rudder_pin')).toBe(1);
    t.steps(3);
    expect(t.game.land.itemCount(t.pid, 'ship_rudder_pin')).toBe(1);                // never a second one
  });

  it('boss: defeat grants the reward once per player and sets flag_wreck_captain_down', () => {
    const t = setup();
    const a = zoneSite('sleepers_captains_deck')!;
    t.place(a.x, a.z, true);
    t.game.land.grant(t.pid, 'test:manifest', { items: [{ item: 'wreck_manifest', qty: 1 }] });
    const gold0 = t.game.store.get(t.pid)!.gold;
    t.steps(2);
    const rt = t.game.island.runtime;
    expect(rt.bossState).not.toBeNull();
    for (let i = 0; i < 40 && rt.bossState && rt.bossState.mode !== 'dead'; i++) rt.onPlayerHit(t.pid, 200);
    expect(t.game.land.hasWorldFlag('flag_wreck_captain_down')).toBe(true);
    expect(t.game.land.itemCount(t.pid, 'key_forge_gate')).toBe(1);
    expect(t.game.land.itemCount(t.pid, 'relic_tide_charm')).toBe(1);
    expect(t.game.land.progress(t.pid).flags).toContain('flag_forge_cutlass_t4');
    expect(t.game.store.get(t.pid)!.gold).toBe(gold0 + 250);
    // The encounter is over: nothing more to hit, and the same reward id cannot be claimed again.
    t.steps(2);
    expect(rt.bossState).toBeNull();
    expect(rt.onPlayerHit(t.pid, 200)).toBe(0);
    expect(t.game.land.grant(t.pid, 'boss:boss_wreck_captain', { items: [{ item: 'key_forge_gate', qty: 1 }] })).toMatchObject({ ok: false, reason: 'duplicate' });
    expect(t.game.land.itemCount(t.pid, 'key_forge_gate')).toBe(1);
  });
});
