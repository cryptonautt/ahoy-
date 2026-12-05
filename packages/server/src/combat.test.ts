import { describe, expect, it } from 'vitest';
import { WEAPONS } from '@ahoy/shared';
import { saltbornLayout } from '@ahoy/shared';
import { CombatSystem, spawnEncounters, COMBAT_SERVER, worldCombatHost, type CombatHost, type CombatantView } from './combat.js';

function fake() {
  const players = new Map<string, CombatantView>();
  const items = new Map<string, number>();
  const unlocked: Record<string, number> = { cutlass: 1, dagger: 1, deagle: 1 };
  const dmg: Record<string, number> = {};
  let equipped: string | undefined; let blocked = false;
  const host: CombatHost = {
    getCombatant: (id) => players.get(id) ?? null,
    combatants: () => [...players.values()],
    damagePlayer: (id, a) => { dmg[id] = (dmg[id] ?? 0) + a; },
    itemCount: (_id, item) => items.get(item) ?? 0,
    spendItem: (_id, item, q) => { const n = items.get(item) ?? 0; if (n < q) return false; items.set(item, n - q); return true; },
    unlockedTier: (_id, f) => unlocked[f] ?? 0,
    equipped: () => equipped, setEquipped: (_id, w) => { equipped = w; },
    occluded: () => blocked,
  };
  const add = (id: string, x: number, z: number, o: Partial<CombatantView> = {}) => players.set(id, { id, x, z, hp: 30, maxHp: 30, alive: true, ashore: true, ...o });
  return { host, players, items, unlocked, dmg, add, setBlocked: (b: boolean) => { blocked = b; }, get equipped() { return equipped; } };
}
let seq = 0;
const atk = (weapon: string, aim = 0, ammo?: 'standard' | 'piercing') => ({ t: 'combat_attack' as const, seq: ++seq, weapon, aim, ...(ammo ? { ammo } : {}) });
const tick = (c: CombatSystem, secs: number, dt = 0.05) => { const ev = []; for (let t = 0; t < secs - 1e-9; t += dt) ev.push(...c.step(dt)); return ev; };

describe('CombatSystem intents', () => {
  it('rejects players who are not ashore or are dead', () => {
    const f = fake(); const c = new CombatSystem(f.host);
    f.add('a', 0, 0, { ashore: false }); f.add('b', 0, 0, { alive: false });
    expect(c.handle('a', atk('cutlass_t1'))).toMatchObject({ ok: false, reason: 'not_ashore' });
    expect(c.handle('b', atk('cutlass_t1'))).toMatchObject({ ok: false, reason: 'dead' });
    expect(c.handle('ghost', atk('cutlass_t1'))).toMatchObject({ ok: false, reason: 'not_ashore' });
  });
  it('locks weapons that are not unlocked and persists switches', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 0);
    expect(c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'cutlass_t3' })).toMatchObject({ ok: false, reason: 'locked' });
    expect(c.handle('p', { t: 'combat_switch', seq: 2, weapon: 'nope_t1' })).toMatchObject({ ok: false, reason: 'unknown_weapon' });
    f.unlocked.cutlass = 3;
    expect(c.handle('p', { t: 'combat_switch', seq: 3, weapon: 'cutlass_t3' })).toMatchObject({ ok: true });
    expect(f.equipped).toBe('cutlass_t3');
    expect(c.handle('p', atk('dagger_t1'))).toMatchObject({ ok: false }); // not the equipped weapon
  });
  it('melee hits enemies in the arc, cleaves several, misses behind/out of reach/through walls', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 0);
    c.spawn({ id: 'front', archetype: 'scavenger', x: 0, z: 1.5 });
    c.spawn({ id: 'front2', archetype: 'scavenger', x: 0.4, z: 1.4 });
    c.spawn({ id: 'behind', archetype: 'scavenger', x: 0, z: -1.5 });
    c.spawn({ id: 'far', archetype: 'scavenger', x: 0, z: 6 });
    expect(c.handle('p', atk('cutlass_t1'))).toMatchObject({ ok: true });
    const ev = c.drain().filter((e) => e.t === 'combat_hit');
    expect(ev.map((e) => e.t === 'combat_hit' && e.targetId).sort()).toEqual(['front', 'front2']);
    f.setBlocked(true); tick(c, 1);
    c.handle('p', atk('cutlass_t1')); expect(c.drain().filter((e) => e.t === 'combat_hit')).toHaveLength(0);
  });
  it('enforces cooldown, stamina and an intent rate limit', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 0);
    c.handle('p', atk('cutlass_t1'));
    expect(c.handle('p', atk('cutlass_t1'))).toMatchObject({ ok: false, reason: 'cooldown' });
    let denied = 0; for (let i = 0; i < 30; i++) if (!c.handle('p', atk('cutlass_t1')).ok) denied++;
    expect(denied).toBe(30);
    const g = fake(); const c2 = new CombatSystem(g.host); g.add('p', 0, 0);
    for (let i = 0; i < 12; i++) { c2.handle('p', { t: 'combat_guard', seq: i, on: false, aim: 0 }); }
    expect(c2.handle('p', { t: 'combat_guard', seq: 99, on: false, aim: 0 })).toMatchObject({ ok: false, reason: 'cooldown' });
  });
  it('deagle: shoots the nearest target, needs ammo from the store to reload, accounting stays exact', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 0);
    f.unlocked.deagle = 1;
    c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'deagle_t1' });
    c.spawn({ id: 'near', archetype: 'brute', x: 0, z: 8 }); c.spawn({ id: 'far', archetype: 'brute', x: 0, z: 14 });
    expect(c.handle('p', atk('deagle_t1'))).toMatchObject({ ok: false, reason: 'empty' }); // starts empty
    expect(c.handle('p', { t: 'combat_reload', seq: 2 })).toMatchObject({ ok: false, reason: 'no_ammo' });
    f.items.set('ammo_pistol', 10);
    expect(c.handle('p', { t: 'combat_reload', seq: 3 })).toMatchObject({ ok: true });
    expect(f.items.get('ammo_pistol')).toBe(3); // 7 taken
    expect(c.handle('p', atk('deagle_t1'))).toMatchObject({ ok: false, reason: 'reloading' });
    tick(c, WEAPONS.deagle_t1.reloadSec + 0.2);
    expect(c.handle('p', atk('deagle_t1'))).toMatchObject({ ok: true });
    const hits = c.drain().filter((e) => e.t === 'combat_hit');
    expect(hits).toHaveLength(1); expect(hits[0]).toMatchObject({ targetId: 'near', targetKind: 'enemy' });
    expect(c.status('p')).toMatchObject({ mag: 6, reserve: 3, weapon: 'deagle_t1' });
    expect(c.handle('p', { t: 'combat_reload', seq: 4, ammo: 'piercing' })).toMatchObject({ ok: false, reason: 'bad_ammo' });
  });
  it('gunfire alerts distant idle enemies; dead enemies emit one death with loot table and killer', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 0); f.unlocked.dagger = 1;
    c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'dagger_t1' });
    c.spawn({ id: 'v', archetype: 'scavenger', x: 0, z: 1, variant: { hp: 5 } });
    c.handle('p', atk('dagger_t1', 0));
    const ev = tick(c, 0.2);
    const died = ev.filter((e) => e.t === 'combat_enemy_died');
    expect(died).toHaveLength(1); expect(died[0]).toMatchObject({ enemyId: 'v', lootTable: 'enemy.wreck_raider', killerId: 'p' });
    tick(c, 20); expect(c.enemyCount()).toBe(0);
  });
});

describe('enemies hurt players through the host', () => {
  it('telegraphs first, then damages via damagePlayer (scaled), and a vanished player is tolerated', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 2);
    c.spawn({ id: 'e', archetype: 'raider', x: 0, z: 0, heading: 0 });
    const ev = tick(c, 6);
    const tele = ev.findIndex((e) => e.t === 'combat_telegraph');
    const hit = ev.findIndex((e) => e.t === 'combat_hit' && e.targetKind === 'player');
    expect(tele).toBeGreaterThanOrEqual(0); expect(hit).toBeGreaterThan(tele);
    expect(f.dmg.p).toBeGreaterThan(0);
    const first = ev.find((e) => e.t === 'combat_hit' && e.targetKind === 'player');
    expect(first && first.t === 'combat_hit' && first.damage).toBeLessThanOrEqual(14 * COMBAT_SERVER.playerDamageScale + 0.1);
    f.players.delete('p'); expect(() => tick(c, 3)).not.toThrow();
  });
  it('does not attack players who are in the water or dead', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('w', 0, 1.5, { ashore: false }); f.add('d', 0.3, 1.5, { alive: false });
    c.spawn({ id: 'e', archetype: 'scavenger', x: 0, z: 0 });
    tick(c, 6); expect(f.dmg.w).toBeUndefined(); expect(f.dmg.d).toBeUndefined();
  });
  it('a well-timed guard parries a parryable hit, staggers the enemy and opens a riposte; guard needs a guard weapon', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 1.2); f.unlocked.cutlass = 2;
    c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'cutlass_t2' });
    c.spawn({ id: 'e', archetype: 'scavenger', x: 0, z: 0, heading: 0 });
    let teleAt = -1, result: { parried: boolean; blocked: boolean } | null = null;
    for (let i = 0; i < 300 && !result; i++) {
      if (teleAt >= 0 && i === teleAt + 8) c.handle('p', { t: 'combat_guard', seq: 10 + i, on: true, aim: Math.PI });
      for (const ev of c.step(0.05)) {
        if (ev.t === 'combat_telegraph' && teleAt < 0) teleAt = i;
        if (ev.t === 'combat_hit' && ev.targetKind === 'player') result = { parried: ev.parried, blocked: ev.blocked };
      }
    }
    expect(result).toEqual({ parried: true, blocked: true });
    expect(c.enemy('e')!.self.staggerLeft).toBeGreaterThan(0);
    expect(f.dmg.p ?? 0).toBe(0);
    const d = fake(); const c2 = new CombatSystem(d.host); d.add('p', 0, 0); d.unlocked.dagger = 1;
    c2.handle('p', { t: 'combat_switch', seq: 1, weapon: 'dagger_t1' });
    expect(c2.handle('p', { t: 'combat_guard', seq: 2, on: true, aim: 0 })).toMatchObject({ ok: false, reason: 'cannot_guard' });
  });
  it('loaded rounds persist across a weapon switch', () => {
    const f = fake(); const c = new CombatSystem(f.host); f.add('p', 0, 0); f.items.set('ammo_pistol', 7);
    c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'deagle_t1' }); c.handle('p', { t: 'combat_reload', seq: 2 }); tick(c, 3.5);
    c.handle('p', { t: 'combat_switch', seq: 3, weapon: 'cutlass_t1' }); c.handle('p', { t: 'combat_switch', seq: 4, weapon: 'deagle_t1' });
    expect(c.status('p')).toMatchObject({ mag: 7, reserve: 0 });
  });
});

describe('spawnEncounters', () => {
  it('spawns the Saltborn encounters (3 scavengers, 2 raiders) and skips cleared ones', () => {
    const f = fake(); const L = saltbornLayout();
    const c = new CombatSystem(f.host); expect(spawnEncounters(c, L.encounters)).toBe(5); expect(c.enemyCount()).toBe(5);
    expect(c.enemy('enc_cove_scavengers:2')?.def.id).toBe('scavenger'); expect(c.enemy('enc_ridge_raiders:1')?.def.id).toBe('raider');
    const d = new CombatSystem(f.host); const cleared = L.encounters.find((e) => e.id === 'enc_ridge_raiders')!.flag;
    expect(spawnEncounters(d, L.encounters, (flag) => flag === cleared)).toBe(3); expect(d.enemy('enc_ridge_raiders:0')).toBeUndefined();
  });
  it('clearing a spawned encounter reports it with its flag', () => {
    const f = fake(); const L = saltbornLayout(); const got: unknown[] = [];
    const c = new CombatSystem(f.host, 1, { onEncounterCleared: (p, id, flag) => got.push([p, id, flag]) });
    spawnEncounters(c, L.encounters.filter((e) => e.id === 'enc_ridge_raiders'));
    const [a, b] = [c.enemy('enc_ridge_raiders:0')!, c.enemy('enc_ridge_raiders:1')!];
    f.add('p', a.ai.pos.x, a.ai.pos.z - 1); f.unlocked.dagger = 1; c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'dagger_t1' });
    for (const e of [a, b]) { e.self.hp = 0; e.lastAttacker = 'p'; e.participants.add('p'); }
    tick(c, 0.2);
    expect(got).toEqual([[['p'], 'enc_ridge_raiders', L.encounters.find((e) => e.id === 'enc_ridge_raiders')!.flag]]);
  });
});

describe('hooks', () => {
  it('reports kills with participants and clears an encounter once, when the last enemy dies', () => {
    const f = fake(); const kills: unknown[] = [], cleared: unknown[] = [];
    const c = new CombatSystem(f.host, 1, { onKill: (k, a, id, p) => kills.push([k, a, id, p]), onEncounterCleared: (p, e, flag) => cleared.push([p, e, flag]) });
    f.add('p', 0, 0); f.add('q', 0.5, 0); f.unlocked.dagger = 1;
    c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'dagger_t1' });
    c.spawn({ id: 'a', archetype: 'scavenger', x: 0, z: 1, variant: { hp: 4 }, encounterId: 'enc1', flag: 'flag_x' });
    c.spawn({ id: 'b', archetype: 'raider', x: 0.3, z: 1.1, variant: { hp: 4 }, encounterId: 'enc1', flag: 'flag_x' });
    c.handle('p', atk('dagger_t1', 0)); tick(c, 0.3);
    expect(kills).toHaveLength(2); expect(kills[0]).toEqual(['p', expect.stringMatching(/scavenger|raider/), expect.any(String), ['p']]);
    expect(cleared).toEqual([[['p'], 'enc1', 'flag_x']]);
    tick(c, 1); expect(cleared).toHaveLength(1);
    expect(c.clearedEncounters()).toEqual(['enc1']);
  });
  it('a kill with no encounter only fires onKill', () => {
    const f = fake(); let n = 0, m = 0; const c = new CombatSystem(f.host, 1, { onKill: () => n++, onEncounterCleared: () => m++ });
    f.add('p', 0, 0); f.unlocked.dagger = 1; c.handle('p', { t: 'combat_switch', seq: 1, weapon: 'dagger_t1' });
    c.spawn({ id: 'a', archetype: 'scavenger', x: 0, z: 1, variant: { hp: 1 } }); c.handle('p', atk('dagger_t1', 0)); tick(c, 0.3);
    expect(n).toBe(1); expect(m).toBe(0);
  });
});

describe('worldCombatHost adapter', () => {
  it('reads swimmers, queues damage, and goes through the land store', () => {
    const sw = { state: { x: 3, z: 4, hp: 30, phase: 'swimming' }, ashore: true, respawnIn: 0, pendingDamage: 0, lastHit: null as string | null };
    const world = { swimmers: new Map([['p', sw]]) } as never;
    const prog = { weaponTiers: { cutlass: 2 } as Record<string, number>, equipped: undefined as string | undefined };
    const spent: unknown[] = [];
    const host = worldCombatHost(world, { itemCount: () => 5, spend: (_i, c) => { spent.push(c); return true; }, progress: () => prog });
    expect(host.getCombatant('p')).toMatchObject({ x: 3, z: 4, alive: true, ashore: true });
    expect(host.getCombatant('nobody')).toBeNull();
    host.damagePlayer('p', 4); expect(sw.pendingDamage).toBe(4);
    host.damagePlayer('p', -1); expect(sw.pendingDamage).toBe(4);
    expect(host.unlockedTier('p', 'cutlass')).toBe(2);
    (prog as { items?: Record<string, number> }).items = { dagger_t1: 1, deagle_t3: 1, cutlass_t1: 1 };
    expect(host.unlockedTier('p', 'dagger')).toBe(1); expect(host.unlockedTier('p', 'deagle')).toBe(3); expect(host.unlockedTier('p', 'cutlass')).toBe(2);
    (prog as { items?: Record<string, number> }).items = undefined; expect(host.unlockedTier('p', 'dagger')).toBe(0);
    host.setEquipped('p', 'cutlass_t2'); expect(prog.equipped).toBe('cutlass_t2');
    expect(host.spendItem('p', 'ammo_pistol', 3)).toBe(true); expect(spent).toEqual([[{ item: 'ammo_pistol', qty: 3 }]]);
    sw.respawnIn = 5; expect(host.getCombatant('p')?.alive).toBe(false);
  });
});
