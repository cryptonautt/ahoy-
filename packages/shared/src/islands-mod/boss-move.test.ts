import { describe, expect, it } from 'vitest';
import {
  BOSSES, BOSS_BLACKWING_EMPRESS as E, BOSS_GORILLA_KING as K, BOSS_KILLER_CROC as G, BOSS_MOONFANG as F, BOSS_WRECK_CAPTAIN as C,
  BOSS_PLAYER_RADIUS, createBoss, pickAttack, pickMarks, stepBoss, stepBossMove, validateBossData, type BossAttack, type BossCtx, type BossDef, type BossEvent, type BossState,
} from './boss.js';

const ARENA = { x: 0, z: 0, r: 20 };
const lcg = (seed = 5) => { let k = seed; return () => (k = (k * 1664525 + 1013904223) >>> 0) / 4294967296; };
const mv = (o: Partial<Parameters<typeof stepBossMove>[0]> = {}) => stepBossMove({ x: 0, z: 0, yaw: 0, dt: 0.1, speed: 3, preferred: 3, bodyRadius: 0.4, arena: ARENA, targets: [{ x: 10, z: 0 }], ...o });

describe('stepBossMove', () => {
  it('turns smoothly toward the target (<= 4 rad/s) and walks along his facing', () => {
    let r = { x: 0, z: 0, yaw: 0, speed: 0 };
    // target due +X (yaw pi/2): 0.1 s turns at most 0.4 rad
    r = mv(); expect(r.yaw).toBeCloseTo(0.4, 5);
    let n = 0; for (r = { x: 0, z: 0, yaw: 0, speed: 0 }; n < 40 && Math.hypot(r.x - 10, r.z) > 3.0001; n++) r = mv({ x: r.x, z: r.z, yaw: r.yaw });
    expect(Math.hypot(r.x - 10, r.z)).toBeCloseTo(3, 3);   // stops exactly at the preferred distance, no overshoot
    expect(r.yaw).toBeCloseTo(Math.PI / 2, 1);
  });
  it('the yaw convention is 0 = +Z, positive toward +X', () => {
    expect(mv({ yaw: 0, targets: [{ x: 0, z: 10 }] }).yaw).toBe(0);
    const r = mv({ yaw: 0, targets: [{ x: 10, z: 0 }] }); expect(r.yaw).toBeGreaterThan(0);
    const l = mv({ yaw: 0, targets: [{ x: -10, z: 0 }] }); expect(l.yaw).toBeLessThan(0);
  });
  it('walks at the given speed when facing the target, and reports it', () => {
    const r = mv({ yaw: 0, targets: [{ x: 0, z: 10 }], speed: 4.4 });
    expect(r.z).toBeCloseTo(0.44, 6); expect(r.x).toBeCloseTo(0, 6); expect(r.speed).toBeCloseTo(4.4, 5);
  });
  it('phase speed is just the speed passed in: phase 3 covers more ground', () => {
    const base = (m: number) => mv({ yaw: 0, targets: [{ x: 0, z: 15 }], speed: 3 * m }).z;
    expect(base(1.25)).toBeGreaterThan(base(1));
  });
  it('does not move (but still faces him) once inside the preferred distance', () => {
    const r = mv({ targets: [{ x: 2, z: 0 }], preferred: 3 }); expect(r.x).toBe(0); expect(r.z).toBe(0); expect(r.speed).toBe(0); expect(r.yaw).toBeGreaterThan(0);
  });
  it('never overlaps a player body (bodyRadius + 0.5), even when the preferred distance is smaller', () => {
    const r = mv({ yaw: Math.PI / 2, targets: [{ x: 3, z: 0 }], preferred: 0, bodyRadius: 3.2 });
    expect(Math.hypot(r.x - 3, r.z)).toBeGreaterThanOrEqual(3.2 + BOSS_PLAYER_RADIUS - 1e-9);
    const inside = mv({ x: 1, z: 0, targets: [{ x: 1.5, z: 0 }], bodyRadius: 2 });   // already overlapping: pushed out
    expect(Math.hypot(inside.x - 1.5, inside.z)).toBeGreaterThanOrEqual(2.5 - 1e-9);
  });
  it('stays inside the arena (radius minus his body), however far the target is', () => {
    let r = { x: 0, z: 0, yaw: 0, speed: 0 };
    for (let i = 0; i < 400; i++) r = mv({ x: r.x, z: r.z, yaw: r.yaw, speed: 5, bodyRadius: 5.2, targets: [{ x: 60, z: 0 }] });
    expect(Math.hypot(r.x, r.z)).toBeLessThanOrEqual(ARENA.r - 5.2 + 1e-9); expect(r.x).toBeGreaterThan(14);
    expect(mv({ x: 0, z: 0, bodyRadius: 30, targets: [{ x: 5, z: 0 }] }).x).toBe(0);   // body bigger than the arena: stays at the centre
  });
  it('no targets or no time: stands still', () => {
    expect(mv({ targets: [] })).toMatchObject({ x: 0, z: 0, yaw: 0, speed: 0 });
    expect(mv({ dt: 0 })).toMatchObject({ x: 0, z: 0, speed: 0 });
  });
  it('heads for the NEAREST target', () => {
    const r = mv({ yaw: 0, targets: [{ x: 0, z: 18 }, { x: 0, z: 8 }] }); expect(r.z).toBeGreaterThan(0);
    expect(mv({ yaw: 0, targets: [{ x: 0, z: 18 }, { x: 8, z: 0 }] }).yaw).toBeGreaterThan(0);
  });
});

describe('pickAttack: distance-aware choice', () => {
  const ctxAt = (d: number, rng: () => number): BossCtx => ({ centre: { x: 0, z: 0 }, players: [{ x: d, z: 0 }], rng });
  const st = (def: BossDef, over: Partial<BossState> = {}): BossState => ({ ...createBoss(1, def), mode: 'idle', t: 0, ...over });
  const pairs: [BossDef, string][] = [[E, 'feather_volley'], [G, 'acid_spit'], [K, 'boulder_hurl'], [F, 'moon_lance']];
  it.each(pairs)('%# a far target gets the ranged skill ~70 %% of the time, never while it cools down', (def, id) => {
    const far = ctxAt(def.reach! + 8, lcg(11)); let ranged = 0, other = 0, chase = 0;
    for (let i = 0; i < 400; i++) { const p = pickAttack(st(def, { pick: i }), def, far); if (p.id === id) { expect(p.ranged).toBe(true); ranged++; } else other++; if (p.id !== id) expect(p.id).not.toBeNull(); }
    expect(ranged / 400).toBeGreaterThan(0.6); expect(ranged / 400).toBeLessThan(0.8); expect(other).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) { const p = pickAttack(st(def, { pick: i, rangedCd: 2 }), def, far); expect(p).toEqual({ id: null, ranged: false }); chase++; }
    expect(chase).toBe(20);
  });
  it.each(pairs)('%# a near target gets the melee list, with the ranged skill only occasionally and never on cooldown', (def, id) => {
    const near = ctxAt(def.reach! - 1, lcg(3)); let ranged = 0; const seen = new Set<string>();
    for (let i = 0; i < 400; i++) { const p = pickAttack(st(def, { pick: i }), def, near); seen.add(p.id!); if (p.ranged) ranged++; }
    expect(ranged / 400).toBeLessThan(0.3); expect(ranged).toBeGreaterThan(0); expect(seen.size).toBeGreaterThanOrEqual(def === E ? 2 : 3);   // (the Empress's phase 1 melee list is just the orbs)
    for (let i = 0; i < 100; i++) expect(pickAttack(st(def, { pick: i, rangedCd: 3 }), def, near).id).not.toBe(id);
  });
  it('the old captain (no ranged skill) is unchanged: a plain cycle of its list, whatever the distance', () => {
    const ctx = ctxAt(40, lcg(1)); const ids = [0, 1, 2, 3].map(i => pickAttack(st(C, { pick: i }), C, ctx).id);
    expect(ids).toEqual(['cleave', 'slam', 'cleave', 'slam']);
  });
  it('without a ctx there is no distance: the melee cycle', () => {
    expect(pickAttack(st(G), G).id).toBe('overhead_slam');
  });
  it('stepBoss throws the ranged skill at a far target, sets the cooldown, and keeps walking (idle) while it recovers', () => {
    const far = ctxAt(G.reach! + 10, lcg(2));
    let s = st(G, { t: 0.1 }); const ev: BossEvent[] = []; let sawIdleChase = false;
    for (let t = 0; t < 30; t += 0.1) { const r = stepBoss(s, 0.1, G, far); s = r.state; ev.push(...r.events); if (s.mode === 'idle' && s.rangedCd) sawIdleChase = true; }
    const tels = ev.filter(e => e.t === 'telegraph');
    expect(tels.length).toBeGreaterThan(1);
    const first = tels[0] as Extract<BossEvent, { t: 'telegraph' }>;
    expect(['acid_spit', 'overhead_slam', 'sweeping_haymaker', 'backhand']).toContain(first.attack);
    expect(tels.filter(e => e.t === 'telegraph' && e.attack === 'acid_spit').length).toBeGreaterThan(2);
    expect(sawIdleChase).toBe(true);
    // the cooldown is at least 4 s between two ranged telegraphs
    let last = -99, t0 = 0; const gaps: number[] = [];
    let s2 = st(G, { t: 0.1 });
    for (let t = 0; t < 40; t += 0.1) { const r = stepBoss(s2, 0.1, G, far); s2 = r.state; for (const e of r.events) if (e.t === 'telegraph' && e.attack === 'acid_spit') { if (last > -50) gaps.push(t - last); last = t; t0++; } }
    expect(gaps.every(g => g >= 4 - 1e-6)).toBe(true);
  });
  it('telegraph and strike events carry the boss facing toward the nearest player', () => {
    const c: BossCtx = { centre: { x: 0, z: 0 }, players: [{ x: 6, z: 0 }], rng: lcg(9) };
    let s = st(G, { t: 0.1 }); const ev: BossEvent[] = [];
    for (let t = 0; t < 8; t += 0.1) { const r = stepBoss(s, 0.1, G, c); s = r.state; ev.push(...r.events); }
    const tel = ev.find(e => e.t === 'telegraph') as Extract<BossEvent, { t: 'telegraph' }>, str = ev.find(e => e.t === 'strike') as Extract<BossEvent, { t: 'strike' }>;
    expect(tel.yaw).toBeCloseTo(Math.PI / 2, 6); expect(str.yaw).toBeCloseTo(Math.PI / 2, 6);
  });
});

describe('ranged skills: marks land at the target anywhere in the arena', () => {
  const far = [{ x: 14, z: 9 }, { x: -12, z: 5 }];
  const ctx = (ps = far): BossCtx => ({ centre: { x: 2, z: -3 }, players: ps, rng: lcg(4) });
  it('feather_volley: 5 crack marks fanning along 2 lines, each line ending on a player', () => {
    const a = E.attacks.feather_volley; expect(a).toMatchObject({ telegraph: 1.4, radius: 1.6, damage: 9 });
    const m = pickMarks(a, ctx(), 1); expect(m).toHaveLength(5);
    for (const p of far) expect(m.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 1e-6)).toBe(true);
  });
  it('acid_spit: 3 lock marks on the nearest players, spares near the first', () => {
    const a = G.attacks.acid_spit; expect(a).toMatchObject({ telegraph: 1.6, radius: 3, damage: 8, marks: { kind: 'lock', count: 3 } });
    const m = pickMarks(a, ctx(), 1); expect(m).toHaveLength(3); expect(m).toContainEqual(far[0]); expect(m).toContainEqual(far[1]);
  });
  it('boulder_hurl: 3 lock marks and a landing round the last', () => {
    const a = K.attacks.boulder_hurl; expect(a.landing).toEqual({ radius: 4.5, damage: 12 }); expect(a.marks).toMatchObject({ kind: 'lock', count: 3 });
  });
  it('moon_lance: 7 marks in ONE straight line from him through to the nearest player', () => {
    const a = F.attacks.moon_lance; expect(a).toMatchObject({ telegraph: 1.5, radius: 1.8, damage: 11 });
    const m = pickMarks(a, ctx(), 1); expect(m).toHaveLength(7);
    expect(m[6]!.x).toBeCloseTo(-12, 6); expect(m[6]!.z).toBeCloseTo(5, 6);   // the nearest player (-12, 5)
    const dx = -12 - 2, dz = 5 + 3, L = Math.hypot(dx, dz);
    for (const q of m) expect(Math.abs((q.x - 2) * dz - (q.z + 3) * dx) / L).toBeLessThan(1e-6);   // all on the line
  });
});

describe('validateBossData: movement and ranged skills', () => {
  it('every boss passes, and the four lair bosses all have a mark-based ranged skill', () => {
    expect(validateBossData()).toEqual([]);
    for (const b of [E, G, K, F]) { expect(b.move!.speed).toBeGreaterThan(0); const r = b.attacks[b.ranged!] as BossAttack; expect(r.marks).toBeTruthy(); expect(r.telegraph).toBeGreaterThanOrEqual(1.2); expect(r.telegraph).toBeLessThanOrEqual(1.8); }
    expect([E, G, K, F].map(b => b.move!.speed)).toEqual([3.5, 3.2, 3, 4.4]);
    expect([E, G, K, F].map(b => b.ranged)).toEqual(['feather_volley', 'acid_spit', 'boulder_hurl', 'moon_lance']);
    expect(new Set([E, G, K, F].map(b => b.ranged)).size).toBe(4);
    expect((C as BossDef).move).toBeUndefined(); expect((C as BossDef).ranged).toBeUndefined();
    expect(BOSSES).toContain(C);
  });
  it('catches bad data', () => {
    const bad = (o: Partial<BossDef>) => validateBossData([{ ...G, ...o } as BossDef]);
    expect(bad({ ranged: 'nope' })).not.toEqual([]);
    expect(bad({ ranged: 'overhead_slam' })).not.toEqual([]);   // not a mark attack
    expect(bad({ attacks: { ...G.attacks, acid_spit: { ...G.attacks.acid_spit!, telegraph: 0.8 } } })).not.toEqual([]);
    expect(bad({ move: { speed: 0, preferred: 3.2 } })).not.toEqual([]);
    expect(bad({ move: { speed: 3, preferred: 0.5 } })).not.toEqual([]);   // inside the overlap distance
    expect(bad({ move: { speed: 3, preferred: 9 } })).not.toEqual([]);   // beyond reach
  });
});
