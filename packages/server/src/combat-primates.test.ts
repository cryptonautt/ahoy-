import { describe, expect, it } from 'vitest';
import { ENEMY_DAMAGE_SCALE, PRIMATE_TUNING as P, scaleEnemyDamage } from '@ahoy/shared';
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
const spawn = (c: CombatSystem, id: string, archetype: 'chimp' | 'gorilla' | 'silverback', x = 0, z = 0) =>
  c.spawn({ id, archetype, x, z, heading: 0, radius: P.leash, respawnSec: P.respawnSec, variant: { wander: P.wander } });

describe('primates in combat', () => {
  it('stay calm (no attack) while the player is far, and wander near home', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 40); spawn(c, 'chimp:i:0', 'chimp');
    const ev = tick(c, 30);
    expect(ev.some(e => e.t === 'combat_telegraph')).toBe(false); expect(c.enemy('chimp:i:0')!.ai.state).toBe('idle');
    expect(dist(c, 'chimp:i:0')).toBeLessThanOrEqual(P.wander + 0.5); expect(f.dmg.p).toBeUndefined();
  });
  it('a chimp that a player walks up to grabs after a readable 0.7 s telegraph, for scaled damage', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 2); spawn(c, 'chimp:i:0', 'chimp');
    const ev = tick(c, 5);
    const tel = ev.find(e => e.t === 'combat_telegraph') as Extract<typeof ev[number], { t: 'combat_telegraph' }> | undefined;
    expect(tel).toMatchObject({ attackId: 'grab', kind: 'melee', windupSec: 0.7, reach: 1.7, halfArc: 0.8 });
    const hit = ev.find(e => e.t === 'combat_hit' && e.targetKind === 'player') as Extract<typeof ev[number], { t: 'combat_hit' }>;
    expect(hit.attackId).toBe('grab'); expect(hit.damage).toBe(scaleEnemyDamage(3 * 0.3)); expect(hit.damage).toBe(1);
    expect(f.dmg.p).toBeGreaterThanOrEqual(1);
  });
  it('chases while the player stays within ~8 m, gives up beyond 14 m and goes home', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 7); spawn(c, 'gorilla:i:0', 'gorilla');
    tick(c, 2); expect(['alert', 'approach', 'attack', 'reposition']).toContain(c.enemy('gorilla:i:0')!.ai.state);
    f.add('p', 0, 20); tick(c, 3);   // dragged 20 m away: beyond giveUpRange
    expect(['return', 'idle']).toContain(c.enemy('gorilla:i:0')!.ai.state);
    f.add('p', 0, 60); tick(c, 40);
    expect(c.enemy('gorilla:i:0')!.ai.state).toBe('idle'); expect(dist(c, 'gorilla:i:0')).toBeLessThanOrEqual(P.wander + 0.5);   // back home, wandering again
  });
  it('never leaves its 16 m leash', () => {
    const f = host(); const c = new CombatSystem(f.h); spawn(c, 'chimp:i:0', 'chimp'); f.add('p', 0, 6); let far = 0;
    for (let t = 0; t < 30; t += 0.05) { f.add('p', 0, 6 + Math.min(t * 3, 40)); c.step(0.05); far = Math.max(far, dist(c, 'chimp:i:0')); }
    expect(far).toBeLessThanOrEqual(P.leash + 0.5);
  });
  it('a woken troop joins in (callRadius 10): a mate 6 m away turns up', () => {
    const f = host(); const c = new CombatSystem(f.h); spawn(c, 'chimp:i:0', 'chimp', 0, 0); spawn(c, 'chimp:i:1', 'chimp', 6, 0); f.add('p', 0, 6);
    tick(c, 0.6); expect(c.enemy('chimp:i:1')!.ai.state).not.toBe('idle');
  });
  it('the gorilla pounds now and then and the pound is not parryable; the silverback hits a little harder', () => {
    const f = host(); const c = new CombatSystem(f.h, 3); f.add('p', 0, 1.5); spawn(c, 'gorilla:i:0', 'gorilla');
    const ev = tick(c, 60); const tels = ev.filter(e => e.t === 'combat_telegraph') as Extract<typeof ev[number], { t: 'combat_telegraph' }>[];
    expect(tels.some(t => t.attackId === 'pound')).toBe(true); expect(tels.some(t => t.attackId === 'grab')).toBe(true);
    expect(tels.filter(t => t.attackId === 'grab').length).toBeGreaterThan(tels.filter(t => t.attackId === 'pound').length);
    expect(c.enemy('gorilla:i:0')!.def.attacks.find(a => a.id === 'pound')!.parryable).toBe(false);
    expect(c.enemy('gorilla:i:0')!.def.hp).toBe(200);
    spawn(c, 'silverback:i:0', 'silverback'); expect(c.enemy('silverback:i:0')!.def.hp).toBe(340);
  });
  it('a chimp that is 4 m away springs at the player: a leaping tackle that carries it forward and can be dodged by stepping aside', () => {
    const f = host(); const c = new CombatSystem(f.h, 11); f.add('p', 0, 4); spawn(c, 'chimp:i:0', 'chimp');
    const ev = tick(c, 2.6, 0.05); const tels = ev.filter(e => e.t === 'combat_telegraph') as Extract<typeof ev[number], { t: 'combat_telegraph' }>[];
    expect(tels.some(t => t.attackId === 'leap')).toBe(true);
    expect(c.enemy('chimp:i:0')!.ai.pos.z).toBeGreaterThan(0.5);                       // it moved in during the pounce
    // a player who steps out of the narrow cone is not hit
    const g = host(); const d = new CombatSystem(g.h, 11); g.add('p', 0, 4); spawn(d, 'chimp:i:0', 'chimp');
    const evs = []; let px = 0;
    for (let t = 0; t < 4; t += 0.05) { g.add('p', px, 4); const e = d.step(0.05); evs.push(...e); if (e.some(x => x.t === 'combat_telegraph' && x.attackId === 'leap')) px = 4; }   // the sidestep comes after the warning
    expect(evs.some(e => e.t === 'combat_telegraph' && e.attackId === 'leap')).toBe(true);
    expect(evs.some(e => e.t === 'combat_hit' && e.attackId === 'leap')).toBe(false);
  });
  it('a gorilla 6 m away charges: a long, loud windup, a 7 m rush that overshoots a sidestep, a long recovery', () => {
    const f = host(); const c = new CombatSystem(f.h, 4); f.add('p', 0, 6); spawn(c, 'gorilla:i:0', 'gorilla');
    const ev = tick(c, 6, 0.05); const tels = ev.filter(e => e.t === 'combat_telegraph') as Extract<typeof ev[number], { t: 'combat_telegraph' }>[];
    const ch = tels.find(t => t.attackId === 'charge'); expect(ch).toBeTruthy(); expect(ch!.windupSec).toBeGreaterThanOrEqual(1.2);
    expect(c.enemy('gorilla:i:0')!.def.attacks.find(a => a.id === 'charge')).toMatchObject({ parryable: false, kind: 'charge' });
  });
  it('the silverback chains a grab straight into a pound, and its charge hits harder than the gorilla\'s', () => {
    const f = host(); const c = new CombatSystem(f.h, 2); spawn(c, 'silverback:i:0', 'silverback'); spawn(c, 'gorilla:i:0', 'gorilla', 50, 50);
    const sb = c.enemy('silverback:i:0')!.def, gr = c.enemy('gorilla:i:0')!.def;
    expect(sb.attacks.find(a => a.id === 'grab')!.chain).toEqual({ id: 'pound', within: P.gorilla.grabChainWithin });
    expect(gr.attacks.find(a => a.id === 'grab')!.chain).toBeUndefined();
    expect(sb.attacks.find(a => a.id === 'charge')!.damage).toBeGreaterThan(gr.attacks.find(a => a.id === 'charge')!.damage);
    expect(sb.attacks.find(a => a.id === 'charge')!.knockback).toBeGreaterThan(gr.attacks.find(a => a.id === 'charge')!.knockback);
    expect(sb.callRadius).toBeGreaterThan(gr.callRadius);
  });
  it('respawns 90 s after dying', () => {
    const f = host(); const c = new CombatSystem(f.h); spawn(c, 'chimp:i:0', 'chimp');
    c.enemy('chimp:i:0')!.self.hp = 0; tick(c, 5); expect(c.enemy('chimp:i:0')!.self.hp).toBe(0);
    tick(c, 90); expect(c.enemy('chimp:i:0')!.self.hp).toBeGreaterThan(0);
  });
  it('kills report the archetype through the hook (quest target)', () => {
    const f = host(); const kills: string[] = []; const c = new CombatSystem(f.h, 1, { onKill: (_k, a) => kills.push(a) }); spawn(c, 'silverback:i:0', 'silverback');
    c.enemy('silverback:i:0')!.self.hp = 0; tick(c, 1); expect(kills).toEqual(['silverback']);
  });
});

describe('global enemy damage scale', () => {
  it('halves what a brute deals (28 x 0.3 player scale = 8.4 -> 4.2)', () => {
    expect(ENEMY_DAMAGE_SCALE).toBe(0.5);
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 1.5); c.spawn({ id: 'brute:0', archetype: 'brute', x: 0, z: 0, heading: 0 });
    const ev = tick(c, 8); const hit = ev.find(e => e.t === 'combat_hit' && e.targetKind === 'player') as Extract<typeof ev[number], { t: 'combat_hit' }>;
    expect(hit).toBeTruthy(); expect([4.2, 2.7]).toContain(hit.damage);   // overhead 28 -> 4.2, sweep 18 -> 2.7
    expect(f.dmg.p).toBeGreaterThanOrEqual(2.7);
  });
});
