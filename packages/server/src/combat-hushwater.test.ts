import { describe, expect, it } from 'vitest';
import { HUSHWATER_TUNING as H } from '@ahoy/shared';
import { CombatSystem, type CombatHost, type CombatantView } from './combat.js';

function host() {
  const players = new Map<string, CombatantView>(); const dmg: Record<string, number> = {};
  const h: CombatHost = {
    getCombatant: id => players.get(id) ?? null, combatants: () => [...players.values()],
    damagePlayer: (id, a) => { dmg[id] = (dmg[id] ?? 0) + a; },
    itemCount: () => 0, spendItem: () => false, unlockedTier: () => 1, equipped: () => undefined, setEquipped: () => {},
    occluded: () => false, standable: () => true,
  };
  const add = (id: string, x: number, z: number) => players.set(id, { id, x, z, hp: 30, maxHp: 30, alive: true, ashore: true });
  return { h, add, dmg };
}
const tick = (c: CombatSystem, secs: number, dt = 0.05) => { const ev = []; for (let t = 0; t < secs - 1e-9; t += dt) ev.push(...c.step(dt)); return ev; };
const dist = (c: CombatSystem, id: string, x = 0, z = 0) => { const p = c.enemy(id)!.ai.pos; return Math.hypot(p.x - x, p.z - z); };

describe('croc in combat', () => {
  it('lies still until a player comes within ~7 m, then bites', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 10);
    c.spawn({ id: 'croc:0', archetype: 'croc', x: 0, z: 0, heading: 0, radius: 18 });
    tick(c, 3); expect(c.enemy('croc:0')!.ai.state).toBe('idle'); expect(dist(c, 'croc:0')).toBeLessThan(0.01);
    f.add('p', 0, 5);
    const ev = tick(c, 4);
    expect(ev.some(e => e.t === 'combat_telegraph' && (e.attackId === 'bite' || e.attackId === 'death_roll'))).toBe(true);
    expect(f.dmg.p).toBeGreaterThan(0);
  });
  it('chases a player who stays close, never faster than it can, and gives up when they run far', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 6);
    c.spawn({ id: 'croc:0', archetype: 'croc', x: 0, z: 0, heading: 0, radius: 18 });
    tick(c, 1.5);
    expect(['alert', 'approach', 'attack', 'reposition']).toContain(c.enemy('croc:0')!.ai.state);
    // the player steps back to 12 m and stays: still chased
    f.add('p', 0, 12); tick(c, 3); expect(c.enemy('croc:0')!.ai.state).not.toBe('return'); expect(c.enemy('croc:0')!.ai.state).not.toBe('idle');
    // the player sprints off (7.5 m/s): the croc (5.2 m/s) loses them, goes home and rests
    let z = 12; for (let t = 0; t < 4; t += 0.05) { z += 7.5 * 0.05; f.add('p', 0, z); c.step(0.05); }
    expect(dist(c, 'croc:0')).toBeLessThan(18.5);
    f.add('p', 0, 60); tick(c, 40);
    expect(c.enemy('croc:0')!.ai.state).toBe('idle'); expect(dist(c, 'croc:0')).toBeLessThan(0.5);
  });
  it('never leaves its leash while chased target stays out beyond it', () => {
    const f = host(); const c = new CombatSystem(f.h);
    c.spawn({ id: 'croc:0', archetype: 'croc', x: 0, z: 0, heading: 0, radius: H.spawns.crocs.leash });
    f.add('p', 0, 6); let far = 0;
    for (let t = 0; t < 30; t += 0.05) { f.add('p', 0, 6 + Math.min(t * 3, 30)); c.step(0.05); far = Math.max(far, dist(c, 'croc:0')); }
    expect(far).toBeLessThanOrEqual(H.spawns.crocs.leash + 0.5);
  });
  it('respawns after 120 s', () => {
    const f = host(); const c = new CombatSystem(f.h);
    c.spawn({ id: 'croc:0', archetype: 'croc', x: 0, z: 0, respawnSec: 120 });
    c.enemy('croc:0')!.self.hp = 0; tick(c, 5); expect(c.enemy('croc:0')!.self.hp).toBe(0);
    tick(c, 120); expect(c.enemy('croc:0')!.self.hp).toBeGreaterThan(0);
  });
});

describe('croc_brute guard in combat', () => {
  it('opens with a big swing and chains haymaker into backhand when the player stays close', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 2.4);
    c.spawn({ id: 'croc_brute:0', archetype: 'croc_brute', x: 0, z: 0, heading: 0, radius: 14 });
    const ev = tick(c, 30);
    const tel = ev.filter(e => e.t === 'combat_telegraph').map(e => (e as { attackId: string }).attackId);
    expect(tel.filter(a => a === 'overhead_slam' || a === 'sweeping_haymaker').length).toBeGreaterThan(0);
    expect(tel[0]).not.toBe('backhand');
    for (let i = 0; i < tel.length; i++) if (tel[i] === 'backhand') expect(tel[i - 1]).toBe('sweeping_haymaker');
    expect(tel).toContain('backhand');
    expect(f.dmg.p).toBeGreaterThan(0);
  });
  it('is outrun by a running player and goes home within its leash', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 10);
    c.spawn({ id: 'croc_brute:0', archetype: 'croc_brute', x: 0, z: 0, heading: 0, radius: 14 });
    let z = 10; for (let t = 0; t < 10; t += 0.05) { z += 7.5 * 0.05; f.add('p', 0, z); c.step(0.05); }
    expect(dist(c, 'croc_brute:0')).toBeLessThan(18);
    f.add('p', 0, 80); tick(c, 40); expect(dist(c, 'croc_brute:0')).toBeLessThan(H.guard.wander + 1);
  });
  it('alerts nearby guards (callRadius 12)', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 12);
    c.spawn({ id: 'croc_brute:0', archetype: 'croc_brute', x: 0, z: 0, heading: 0 });
    c.spawn({ id: 'croc_brute:1', archetype: 'croc_brute', x: 8, z: 0, heading: 0 });
    tick(c, 1.5); expect(c.enemy('croc_brute:1')!.ai.state).not.toBe('idle');
  });
  it('does not respawn while the boss flag is set, and does once it is not', () => {
    const f = host(); const c = new CombatSystem(f.h); let down = false; c.worldFlag = fl => down && fl === 'flag_killer_croc_down';
    c.spawn({ id: 'croc_brute:0', archetype: 'croc_brute', x: 0, z: 0, respawnSec: 10, noRespawnFlag: 'flag_killer_croc_down' });
    c.spawn({ id: 'croc_brute:1', archetype: 'croc_brute', x: 20, z: 0, respawnSec: 10, noRespawnFlag: 'flag_killer_croc_down' });
    c.enemy('croc_brute:0')!.self.hp = 0; tick(c, 11); expect(c.enemy('croc_brute:0')!.self.hp).toBeGreaterThan(0);   // flag clear: comes back
    down = true; c.enemy('croc_brute:1')!.self.hp = 0; tick(c, 20); expect(c.enemy('croc_brute:1')).toBeUndefined();   // flag set: stays gone
  });
});
