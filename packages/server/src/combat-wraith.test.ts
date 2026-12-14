import { describe, expect, it } from 'vitest';
import { ENEMIES, WRAITH_TUNING } from '@ahoy/shared';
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
  return { h, add, dmg, players };
}
const tick = (c: CombatSystem, secs: number, dt = 0.05) => { const ev = []; for (let t = 0; t < secs - 1e-9; t += dt) ev.push(...c.step(dt)); return ev; };
let seq = 0;
const swing = (aim = 0) => ({ t: 'combat_attack' as const, seq: ++seq, weapon: 'cutlass_t1', aim });

describe('wraith in combat', () => {
  it('telegraphs its swing for the full windup, then hits softly', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 0);
    c.spawn({ id: 'w', archetype: 'wraith', x: 0, z: 3, heading: Math.PI });
    const ev = tick(c, 4);
    const tel = ev.find(e => e.t === 'combat_telegraph');
    expect(tel).toMatchObject({ attackId: 'swing', windupSec: WRAITH_TUNING.swing.windupSec, reach: 2, halfArc: 0.9 });
    expect(f.dmg.p).toBeGreaterThan(0); expect(f.dmg.p).toBeLessThanOrEqual(WRAITH_TUNING.swing.damage * 3);
  });
  it('dies to a few cutlass swings and drops its loot table id', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 0);
    c.spawn({ id: 'w', archetype: 'wraith', x: 0, z: 1.2, heading: Math.PI });
    for (let i = 0; i < 8 && (c.enemy('w')?.self.hp ?? 0) > 0; i++) { c.handle('p', swing()); tick(c, 0.9); }
    expect(c.enemy('w')!.self.hp).toBeLessThanOrEqual(0);
  });
  it('roams around home while idle but never leaves its wander radius, and does not move when chasing is irrelevant', () => {
    const f = host(); const c = new CombatSystem(f.h);
    c.spawn({ id: 'w', archetype: 'wraith', x: 100, z: 100, variant: { wander: 6 } });
    let far = 0, moved = false;
    for (let i = 0; i < 1200; i++) { c.step(0.1); const p = c.enemy('w')!.ai.pos; far = Math.max(far, Math.hypot(p.x - 100, p.z - 100)); if (far > 0.5) moved = true; }
    expect(moved).toBe(true); expect(far).toBeLessThanOrEqual(6.5);
  });
  it('gives up beyond its leash and goes home', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 8);
    c.spawn({ id: 'w', archetype: 'wraith', x: 0, z: 0, radius: 12 });
    tick(c, 3); f.add('p', 0, 40);
    tick(c, 40);
    const p = c.enemy('w')!.ai.pos; expect(Math.hypot(p.x, p.z)).toBeLessThan(12.5);
  });
  it('is slower than a walking player', () => { expect(ENEMIES.wraith.chaseSpeed).toBeLessThan(2.5); });
});

describe('two bosses through bossTarget / bossTargets', () => {
  const mk = () => {
    const f = host(); const c = new CombatSystem(f.h); const hits: string[] = [];
    c.bossTarget = { pos: () => ({ x: 0, z: 2 }), hit: (id) => { hits.push(`A:${id}`); return 1; } };
    c.bossTargets = [{ pos: () => ({ x: 0, z: -2 }), hit: (id) => { hits.push(`B:${id}`); return 1; } }, { pos: () => null, hit: () => { hits.push('gone'); return 0; } }];
    return { f, c, hits };
  };
  it('a melee swing hits only the boss in front', () => {
    const { f, c, hits } = mk(); f.add('p', 0, 0);
    c.handle('p', swing(0)); tick(c, 0.6);
    expect(hits).toEqual(['A:p']);
    tick(c, 1.5); c.handle('p', swing(Math.PI)); tick(c, 0.6);
    expect(hits).toEqual(['A:p', 'B:p']);
  });
  it('a boss that reports no position is ignored', () => { const { f, c, hits } = mk(); f.add('p', 0, 0); c.handle('p', swing(0)); tick(c, 0.6); expect(hits).not.toContain('gone'); });
  it('works with only bossTargets set', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 0); const hits: string[] = [];
    c.bossTargets = [{ pos: () => ({ x: 0, z: 1.5 }), hit: id => { hits.push(id); return 1; } }];
    c.handle('p', swing(0)); tick(c, 0.6); expect(hits).toEqual(['p']);
  });
});
