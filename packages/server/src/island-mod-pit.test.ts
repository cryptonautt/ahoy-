import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, TICK_RATE, primateSpawnPlan, saltwickPit, scaleEnemyDamage, BOSS_GORILLA_KING as K, ENEMIES } from '@ahoy/shared';
import { Game } from './game.js';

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
  const goAshore = (x: number, z: number) => {
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    ship.x = x; ship.z = z; ship.speed = 0;
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(pid)!;
    sw.state.x = x; sw.state.z = z; sw.ashore = true;
    return sw;
  };
  return { game, steps, pid, goAshore };
}

describe('IslandMod: primates and the pit', () => {
  it('spawns the whole primate plan as server enemies, and the pit as a third boss target (Fenrath the Moonfang is the fourth) with a body radius', () => {
    const t = setup(); const plan = primateSpawnPlan();
    for (const p of plan) { const e = t.game.island.combat.enemy(p.id); expect(e, p.id).toBeTruthy(); expect(e!.def.id).toBe(p.archetype); const guard = p.group === 'mound-guard'; expect(e!.spawn.radius).toBe(guard ? 30 : 16); expect(e!.spawn.respawnSec).toBe(guard ? 150 : 90); }
    expect(plan.some(p => p.group === 'mound-guard')).toBe(true);
    expect(t.game.island.combat.bossTargets).toHaveLength(4);
    expect(t.game.island.combat.bossTargets[2]!.radius?.()).toBe(5.2);
    expect(t.game.island.combat.bossTargets[2]!.pos()).toBeNull();   // asleep until someone walks in
  }, 30000);
  it('boss strikes reach the player at half strength (ENEMY_DAMAGE_SCALE), hazards are not enemies', () => {
    const t = setup(); const m = saltwickPit().mound;
    const sw = t.goAshore(m.x + 10, m.z);
    const got: number[] = []; let v = 0;
    Object.defineProperty(sw, 'pendingDamage', { get: () => v, set: (x: number) => { if (x > v) got.push(Math.round((x - v) * 100) / 100); v = x; }, configurable: true });
    for (let i = 0; i < 40 && !got.length; i++) t.steps(1);
    expect(t.game.island.runtime.pit.state).not.toBeNull();
    expect(got.length).toBeGreaterThan(0);
    // The Mound's honour guard stands in the arena too: its blows (primate attacks) are scaled the same way.
    const raw = [...Object.values(K.attacks).flatMap(a => [a.damage, a.landing?.damage ?? 0]), ...(['chimp', 'gorilla', 'silverback'] as const).flatMap(id => ENEMIES[id].attacks.flatMap(a => [a.damage, a.damage * 0.3]))].filter(Boolean);
    for (const g of got) { expect(raw.some(r => scaleEnemyDamage(r) === g), `${g}`).toBe(true); }
  }, 30000);
});
