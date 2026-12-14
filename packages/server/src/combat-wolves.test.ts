import { describe, expect, it } from 'vitest';
import { ENEMIES, WOLF_TUNING as W, scaleEnemyDamage } from '@ahoy/shared';
import { CombatSystem, type CombatHost, type CombatantView } from './combat.js';

function host() {
  const players = new Map<string, CombatantView>(); const dmg: Record<string, number> = {};
  const h: CombatHost = {
    getCombatant: id => players.get(id) ?? null, combatants: () => [...players.values()],
    damagePlayer: (id, a) => { dmg[id] = (dmg[id] ?? 0) + a; },
    itemCount: () => 0, spendItem: () => false, unlockedTier: () => 1, equipped: () => undefined, setEquipped: () => {},
    occluded: () => false, standable: () => true,
  };
  const add = (id: string, x: number, z: number) => players.set(id, { id, x, z, hp: 100, maxHp: 100, alive: true, ashore: true });
  return { h, add, dmg };
}
type Arch = 'wolf_lesser' | 'wolf' | 'wolf_boss';
const tick = (c: CombatSystem, secs: number, dt = 0.05) => { const ev = []; for (let t = 0; t < secs - 1e-9; t += dt) ev.push(...c.step(dt)); return ev; };
const spawn = (c: CombatSystem, id: string, archetype: Arch, x = 0, z = 0) => c.spawn({ id, archetype, x, z, heading: 0, radius: W.leash, respawnSec: W.respawnSec, variant: { wander: W.wander } });

describe('wolves are enemies that hunt and bite', () => {
  it('the three kinds exist, grow in size and toughness, and can be hit from further away the bigger they are', () => {
    const [l, a, b] = [ENEMIES.wolf_lesser, ENEMIES.wolf, ENEMIES.wolf_boss];
    expect(l.hp).toBeLessThan(a.hp); expect(a.hp).toBeLessThan(b.hp);
    expect(l.kit.scale).toBeLessThan(a.kit.scale); expect(a.kit.scale).toBeLessThan(b.kit.scale); expect(b.kit.scale).toBeGreaterThanOrEqual(3.4);
    expect(l.bodyRadius!).toBeLessThan(b.bodyRadius!); expect(b.kit.animal).toBe('wolf'); expect(b.kit.variant).toBe('boss');
    for (const d of [l, a, b]) { expect(d.attacks.map(x => x.id)).toEqual(['bite', 'lunge']); expect(d.attacks[1]!.parryable).toBe(false); expect(d.attacks[0]!.windupSec).toBeGreaterThanOrEqual(0.6); }
    expect(b.attacks[1]!.damage).toBeGreaterThan(a.attacks[1]!.damage);
  });
  it('stay calm while the player is far away', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 60); spawn(c, 'wolf:t:0', 'wolf');
    const ev = tick(c, 20); expect(ev.some(e => e.t === 'combat_telegraph')).toBe(false); expect(f.dmg.p).toBeUndefined();
  });
  it('a lesser wolf that a player walks up to bites after a readable telegraph, for scaled damage', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 2); spawn(c, 'wolf:t:0', 'wolf_lesser');
    const ev = tick(c, 6);
    const tel = ev.find(e => e.t === 'combat_telegraph') as Extract<typeof ev[number], { t: 'combat_telegraph' }> | undefined;
    expect(tel).toBeTruthy(); expect(tel!.windupSec).toBeGreaterThanOrEqual(0.6);
    const hit = ev.find(e => e.t === 'combat_hit' && e.targetKind === 'player') as Extract<typeof ev[number], { t: 'combat_hit' }> | undefined;
    expect(hit).toBeTruthy(); expect(hit!.damage).toBeGreaterThan(0); expect(f.dmg.p).toBeGreaterThan(0);
  });
  it('closes in from sight range (a wolf is faster than the player) and attacks', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 11); spawn(c, 'wolf:t:0', 'wolf');
    const ev = tick(c, 8); expect(ev.some(e => e.t === 'combat_telegraph')).toBe(true); expect(f.dmg.p).toBeGreaterThan(0);
  });
  it('springs at a target a few metres away with the lunge (not parryable)', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 9); spawn(c, 'wolf:t:0', 'wolf_boss');
    const ev = tick(c, 6); const lunge = ev.find(e => e.t === 'combat_telegraph' && e.attackId === 'lunge');
    expect(lunge).toBeTruthy(); expect(lunge).toMatchObject({ kind: 'pounce' });
  });
  it('the boss wolf hits harder than the lesser one and calls the pack when it spots a player', () => {
    expect(scaleEnemyDamage(W.boss.bite.damage)).toBeGreaterThan(scaleEnemyDamage(W.lesser.bite.damage));
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 12); spawn(c, 'wolf:t:boss', 'wolf_boss', 0, 0); spawn(c, 'wolf:t:alpha', 'wolf', 14, 0);
    tick(c, 1.5); expect(c.enemy('wolf:t:alpha')!.ai.state).not.toBe('idle');
  });
  it('never leaves its leash and returns home after a long chase', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 6); spawn(c, 'wolf:t:0', 'wolf');
    tick(c, 3); f.add('p', 0, 80); tick(c, 40);
    const p = c.enemy('wolf:t:0')!.ai.pos; expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(W.wander + 1);
  });
});
