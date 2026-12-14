import { describe, expect, it } from 'vitest';
import { BOSSES, BOSS_GORILLA_KING as K, bossById, bossRewardBundle, createBoss, damageBoss, stepBoss, validateBossData, type BossCtx, type BossEvent } from './boss.js';
import { LOOT_BY_ID, rollLoot } from './items.js';
import { GORILLA_KING_ID, GORILLA_KING_NAME } from '../saltwick-pit.js';
import type { IslandsRuntimeS2C } from './protocol.js';

const ctx = (players: { x: number; z: number }[]): BossCtx => { let k = 3; return { centre: { x: 0, z: 0 }, players, rng: () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296) }; };
const run = (secs: number, c: BossCtx, hp = 1, dt = 0.1, skipRise = true) => {
  let s = createBoss(1, K);
  if (skipRise) s = { ...s, mode: 'idle', t: 0.2 };
  if (hp < 1) s = damageBoss(s, s.maxHp * (1 - hp), K).state;
  const ev: BossEvent[] = [];
  for (let t = 0; t < secs; t += dt) { const r = stepBoss(s, dt, K, c); s = r.state; ev.push(...r.events); }
  return { s, ev };
};
type Tel = Extract<BossEvent, { t: 'telegraph' }>; type Str = Extract<BossEvent, { t: 'strike' }>;
const tels = (ev: BossEvent[]) => ev.filter((e): e is Tel => e.t === 'telegraph'); const strikes = (ev: BossEvent[]) => ev.filter((e): e is Str => e.t === 'strike');

describe('Gorrak, the Mound King: data', () => {
  it('is registered, valid and fair', () => {
    expect(K.id).toBe(GORILLA_KING_ID); expect(K.id).toBe('boss_gorilla_king'); expect(K.name).toBe(GORILLA_KING_NAME); expect(K.island).toBe('saltborn_cay');
    expect(bossById(K.id)).toBe(K); expect(BOSSES).toContain(K);
    expect(validateBossData()).toEqual([]); expect(validateBossData([K])).toEqual([]);
    for (const a of Object.values(K.attacks)) { expect(a.telegraph).toBeGreaterThanOrEqual(0.9); expect(a.recover).toBeGreaterThanOrEqual(1.2); }
    expect(LOOT_BY_ID.get(K.reward.lootTable)?.source).toBe('boss');
  });
  it('has the preview numbers', () => {
    expect(K.hp).toBe(600); expect(K.hpPerExtraPlayer).toBe(0.6); expect(K.exposedMult).toBe(1.5); expect(K.phaseStagger).toBe(2.5);
    expect(createBoss(2, K).maxHp).toBe(960);
    expect(K.attacks.ground_pound).toMatchObject({ telegraph: 1.3, damage: 12, recover: 1.8 });
    expect(K.attacks.swipe).toMatchObject({ damage: 11, knockback: 3 });
    expect(K.attacks.seize).toMatchObject({ telegraph: 1.2, radius: 2.4, damage: 10, knockback: 6, marks: { kind: 'lock', count: 1 } });
    expect(K.attacks.boulder_hurl).toMatchObject({ telegraph: 1.5, radius: 2.6, damage: 12, marks: { kind: 'lock', count: 3 }, landing: { radius: 4.5, damage: 12 } });
    expect(K.attacks.rampage).toMatchObject({ damage: 14, chain: 'ground_pound', landing: { radius: 5 }, marks: { count: 2 } });
    expect(K.phases.map(p => p.below)).toEqual([1, 0.65, 0.3]);
    expect(K.phases[0]!.attacks).toContain('boulder_hurl'); expect(K.phases[1]!.attacks).toContain('boulder_hurl'); expect(K.phases[2]!.attacks).toContain('rampage');
    expect(K.rise.sec).toBe(7);
  });
  it('rewards: world and player flag, 350 gold, guaranteed drops and a rolled table', () => {
    expect(K.reward.worldFlags).toEqual(['flag_gorilla_king_down']); expect(K.reward.playerFlags).toEqual(['flag_gorilla_king_down']);
    const b = bossRewardBundle(K); expect(b.gold).toBe(350); expect(b.items!.length).toBeGreaterThan(0);
    expect(rollLoot(K.reward.lootTable, () => 0.5).length).toBeGreaterThan(0);
  });
  it('validator catches a bad landing and a rise that is too short', () => {
    const bad = { ...K, rise: { sec: 0.2, roar: 'x' }, attacks: { ...K.attacks, ground_pound: { ...K.attacks.ground_pound!, landing: { radius: 5, damage: 1 } } } };
    const e = validateBossData([bad]); expect(e.some(x => x.includes('rise'))).toBe(true); expect(e.some(x => x.includes('landing'))).toBe(true);
  });
});

describe('the eruption (rising mode)', () => {
  it('starts rising, is immune and silent for 7 s, then roars and fights', () => {
    let s = createBoss(1, K); expect(s.mode).toBe('rising'); expect(s.t).toBe(7);
    const ev: BossEvent[] = [];
    for (let t = 0; t < 6.8; t += 0.1) { const r = stepBoss(s, 0.1, K, ctx([{ x: 8, z: 0 }])); s = r.state; ev.push(...r.events); }
    expect(s.mode).toBe('rising'); expect(ev).toEqual([]);   // no attack, no event while rising
    const hit = damageBoss(s, 100, K); expect(hit.dealt).toBe(0); expect(hit.state.hp).toBe(s.maxHp); expect(hit.events).toEqual([]);
    for (let t = 0; t < 0.5; t += 0.1) { const r = stepBoss(s, 0.1, K, ctx([{ x: 8, z: 0 }])); s = r.state; ev.push(...r.events); }
    expect(ev).toEqual([{ t: 'phase', phase: 1, cue: K.rise.roar }]); expect(s.mode).toBe('idle');
    expect(damageBoss(s, 40, K).dealt).toBe(40);
    for (let t = 0; t < 3; t += 0.1) { const r = stepBoss(s, 0.1, K, ctx([{ x: 8, z: 0 }])); s = r.state; ev.push(...r.events); }
    expect(tels(ev).length).toBeGreaterThan(0);
  });
  it('other bosses never rise (backward compatible)', () => {
    for (const b of BOSSES.filter(x => x !== K && !x.rise)) expect(createBoss(1, b).mode).toBe('idle');
  });
});

describe('Gorrak attacks', () => {
  const players = [{ x: 8, z: 0 }, { x: -9, z: 3 }];   // beyond his reach (6.6 m): boulders
  const closePlayers = [{ x: 6, z: 0 }, { x: -9, z: 3 }];   // the nearest is within reach: his melee list (the boulder only now and then)
  it('phase 1 uses pound, seize and swipe (the boulder only now and then); the seize marks the nearest player', () => {
    const { ev } = run(60, ctx(closePlayers));
    const names = new Set(tels(ev).map(t => t.attack)); expect([...names].every(n => ['ground_pound', 'seize', 'swipe', 'boulder_hurl'].includes(n))).toBe(true); expect(names.has('seize')).toBe(true);
    expect(tels(ev).filter(t => t.attack === 'boulder_hurl').length).toBeLessThan(tels(ev).length / 3);
    const sz = tels(ev).find(t => t.attack === 'seize')!; expect(sz.marks).toHaveLength(1); expect(sz.rMark).toBe(2.4); expect(sz.marks![0]).toEqual({ x: 6, z: 0 }); expect(sz.seconds).toBe(1.2);
    const st = strikes(ev).find(t => t.attack === 'seize')!; expect(st.knock).toBe(6); expect(st.damage).toBe(10);
    expect(strikes(ev).find(t => t.attack === 'swipe')!.knock).toBe(3);
    expect(strikes(ev).find(t => t.attack === 'ground_pound')).toMatchObject({ radius: 8, damage: 12 });
  });
  it('boulder_hurl (ranged, any phase): three marks on the nearest players and a landing burst round the last', () => {
    const { ev } = run(60, ctx(players), 0.6);
    const b = tels(ev).find(t => t.attack === 'boulder_hurl')!; expect(b.seconds).toBe(1.5); expect(b.marks).toHaveLength(3); expect(b.rMark).toBe(2.6);
    expect(b.marks!.slice(0, 2)).toEqual([{ x: 8, z: 0 }, { x: -9, z: 3 }]); expect(b.landing).toEqual({ ...b.marks![2]!, radius: 4.5 });
    expect(strikes(ev).find(t => t.attack === 'boulder_hurl')).toMatchObject({ damage: 12, landing: { radius: 4.5, damage: 12 } });
    expect(tels(ev).some(t => t.attack === 'rampage')).toBe(false);
  });
  it('phase 3 rampage: marks on two players, a landing burst round the last mark, chained into ground_pound', () => {
    const { ev } = run(60, ctx(players), 0.2);
    const r = tels(ev).find(t => t.attack === 'rampage')!; expect(r.marks).toHaveLength(2); expect(r.landing).toEqual({ ...r.marks![1]!, radius: 5 });
    const i = ev.indexOf(r); const strike = ev.slice(i).find((e): e is Str => e.t === 'strike')!;
    expect(strike.landing).toEqual({ ...r.marks![1]!, radius: 5, damage: 12 });
    const chained = tels(ev.slice(ev.indexOf(strike))).find(t => t.chained)!; expect(chained.attack).toBe('ground_pound'); expect(chained.seconds).toBe(1.3);
  });
  it('a phase change is a chest-pound stagger of 2.5 s that takes bonus damage', () => {
    let s = createBoss(1, K); s = { ...s, mode: 'idle', t: 5 };
    const r = damageBoss(s, 230, K);
    expect(r.events).toEqual([{ t: 'phase', phase: 2, cue: K.phases[1]!.cue }]); expect(r.state.mode).toBe('stagger'); expect(r.state.t).toBe(2.5);
    expect(damageBoss(r.state, 10, K).dealt).toBe(15);
  });
  it('defeat is reported once', () => {
    const s = { ...createBoss(1, K), mode: 'idle' as const, t: 5 };
    expect(damageBoss(s, 9999, K).events.some(e => e.t === 'defeated')).toBe(true);
  });
});

describe('protocol', () => {
  it('the intro, a mark telegraph and a landing strike survive JSON', () => {
    const m: IslandsRuntimeS2C[] = [
      { t: 'isl_boss', boss: K.id, event: { t: 'telegraph', attack: 'intro', cue: K.intro, seconds: 7, radius: 0 }, hp: 600, maxHp: 600, phase: 1, x: 10, z: 20 },
      { t: 'isl_boss', boss: K.id, event: { t: 'strike', attack: 'rampage', radius: 2.6, damage: 14, marks: [{ x: 1, z: 2 }], rMark: 2.6, landing: { x: 1, z: 2, radius: 5, damage: 12 }, knock: 6 }, hp: 500, maxHp: 600, phase: 3, x: 10, z: 20 },
    ];
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
  });
});
