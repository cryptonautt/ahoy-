import { describe, expect, it } from 'vitest';
import { BOSSES, BOSS_BLACKWING_EMPRESS as E, BOSS_WRECK_CAPTAIN as C, bossById, bossRewardBundle, createBoss, damageBoss, pickMarks, stepBoss, validateBossData, type BossCtx, type BossEvent } from './boss.js';
import { LOOT_BY_ID, rollLoot } from './items.js';
import { EMPRESS_ID } from '../whisper-lair.js';
import type { IslandsRuntimeS2C } from './protocol.js';

const ctx = (players: { x: number; z: number }[]): BossCtx => { let k = 1; return { centre: { x: 0, z: 0 }, players, rng: () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296) }; };
const run = (secs: number, c: BossCtx, hp = 1, dt = 0.1) => {
  let s = createBoss(1, E); if (hp < 1) s = damageBoss(s, s.maxHp * (1 - hp), E).state;
  const ev: BossEvent[] = [];
  for (let t = 0; t < secs; t += dt) { const r = stepBoss(s, dt, E, c); s = r.state; ev.push(...r.events); }
  return { s, ev };
};

describe('blackwing empress data', () => {
  it('is registered and passes the fairness validator', () => {
    expect(E.id).toBe(EMPRESS_ID); expect(bossById(EMPRESS_ID)).toBe(E); expect(bossById(C.id)).toBe(C); expect(BOSSES).toHaveLength(4);
    expect(validateBossData()).toEqual([]); expect(validateBossData([E])).toEqual([]);
    for (const a of Object.values(E.attacks)) { expect(a.telegraph).toBeGreaterThanOrEqual(0.9); expect(a.recover).toBeGreaterThanOrEqual(1.2); }
    expect(LOOT_BY_ID.get(E.reward.lootTable)?.source).toBe('boss');
  });
  it('has the preview numbers', () => {
    expect(E.hp).toBe(360); expect(E.hpPerExtraPlayer).toBe(0.6); expect(E.exposedMult).toBe(1.5);
    expect(E.attacks.light_orbs).toMatchObject({ telegraph: 1.1, radius: 2.2, damage: 9, marks: { count: 3 } });
    expect(E.attacks.light_volley).toMatchObject({ telegraph: 1.3, radius: 2, damage: 8, marks: { count: 6 } });
    expect(E.attacks.radiant_nova).toMatchObject({ telegraph: 1.8, radius: 7, damage: 12 });
    expect(createBoss(2, E).maxHp).toBe(Math.round(360 * 1.6));
  });
  it('rewards: world flag, player flag, gold and a guaranteed drop', () => {
    expect(E.reward.worldFlags).toEqual(['flag_empress_down']);
    const b = bossRewardBundle(E);
    expect(b.gold).toBe(300); expect(b.flags).toEqual(['flag_empress_down']); expect(b.items!.length).toBeGreaterThan(0);
    expect(rollLoot(E.reward.lootTable, () => 0.5).length).toBeGreaterThan(0);
    expect(bossRewardBundle().gold).toBe(250);
  });
  it('wreck captain is untouched: no marks anywhere in its events', () => {
    let s = createBoss(1); const ev: BossEvent[] = [];
    for (let t = 0; t < 40; t += 0.1) { const r = stepBoss(s, 0.1); s = r.state; ev.push(...r.events); }
    expect(ev.some(e => 'marks' in e)).toBe(false);
  });
});

describe('blackwing empress fight', () => {
  const ps = [{ x: 4, z: 0 }, { x: -6, z: 1 }, { x: 0, z: 9 }, { x: 15, z: 15 }];
  it('phase 1 casts light_orbs with 3 marks locked on the nearest players, then strikes the same marks', () => {
    const { ev } = run(20, ctx(ps));
    const tel = ev.find(e => e.t === 'telegraph')!, st = ev.find(e => e.t === 'strike')!;
    expect(tel).toMatchObject({ attack: 'light_orbs', rMark: 2.2, seconds: 1.1 });
    const m = (tel as { marks: { x: number; z: number }[] }).marks;
    expect(m).toEqual([ps[0], ps[1], ps[2]]);
    expect((st as { marks: unknown }).marks).toEqual(m);
    const i = ev.indexOf(tel); expect(ev[i + 1]).toBe(st);
  });
  it('with one player the spare orbs land beside, never on, the player', () => {
    const marks = pickMarks(E.attacks.light_orbs, ctx([{ x: 3, z: 3 }]), 1);
    expect(marks).toHaveLength(3); expect(marks[0]).toEqual({ x: 3, z: 3 });
    for (const q of marks.slice(1)) expect(Math.hypot(q.x - 3, q.z - 3)).toBeGreaterThan(E.attacks.light_orbs.radius);
  });
  it('phase 2 adds light_volley: a ring of 6 with a safe centre; phase 3 adds a mark-less nova', () => {
    const p2 = run(60, ctx(ps), 0.5).ev.filter(e => e.t === 'strike' && e.attack === 'light_volley')[0] as Extract<BossEvent, { t: 'strike' }>;
    expect(p2.marks).toHaveLength(6); expect(p2.rMark).toBe(2);
    const cx = p2.marks!.reduce((s, q) => s + q.x, 0) / 6, cz = p2.marks!.reduce((s, q) => s + q.z, 0) / 6;
    for (const q of p2.marks!) { expect(Math.hypot(q.x - cx, q.z - cz)).toBeCloseTo(3.5, 5); expect(Math.hypot(q.x - cx, q.z - cz)).toBeGreaterThan(2); }
    const p3 = run(80, ctx(ps), 0.2).ev.filter(e => e.t === 'strike' && e.attack === 'radiant_nova');
    expect(p3.length).toBeGreaterThan(0); expect(p3[0]).toMatchObject({ radius: 7, damage: 12 }); expect('marks' in p3[0]!).toBe(false);
  });
  it('is exposed after every strike and deterministic for a seed', () => {
    let s = createBoss(1, E); while (s.mode !== 'recover') s = stepBoss(s, 0.1, E, ctx(ps)).state;
    expect(damageBoss(s, 10, E).dealt).toBe(15);
    expect(run(30, ctx(ps)).ev).toEqual(run(30, ctx(ps)).ev);
  });
  it('phases change by hp with a stagger, and defeat emits the Empress text once', () => {
    let r = damageBoss(createBoss(1, E), 130, E);
    expect(r.state.phase).toBe(2); expect(r.events[0]).toMatchObject({ t: 'phase', phase: 2 });
    r = damageBoss(r.state, 9999, E);
    expect(r.events).toEqual([{ t: 'defeated', text: E.defeat }]);
  });
});

describe('isl_boss protocol with marks', () => {
  it('round-trips through JSON, and a mark-less message stays valid', () => {
    const m: IslandsRuntimeS2C = { t: 'isl_boss', boss: EMPRESS_ID, hp: 300, maxHp: 360, phase: 2, x: -1000, z: -1200, event: { t: 'telegraph', attack: 'light_orbs', cue: 'c', seconds: 1.1, radius: 2.2, marks: [{ x: 1, z: 2 }], rMark: 2.2 } };
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
    const old: IslandsRuntimeS2C = { t: 'isl_boss', boss: C.id, hp: 1, maxHp: 2, phase: 1, x: 0, z: 0, event: { t: 'strike', attack: 'slam', radius: 5, damage: 22 } };
    expect(JSON.parse(JSON.stringify(old))).toEqual(old);
  });
});
