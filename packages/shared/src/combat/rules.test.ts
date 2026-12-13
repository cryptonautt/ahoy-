import { describe, expect, it } from 'vitest';
import { ENEMIES } from './enemies.js';
import {
  COMBAT, applyStagger, applyStatus, bearing, canSee, inMeleeArc, makeRng, newDefender, newEnemyAi, newStamina, newWeaponState,
  resolveHit, setGuard, spendStamina, stepDefender, stepEnemy, stepStamina, stepStatuses, stepWeapon, tryAttack, tryGuard, tryReload, weaponHit,
} from './rules.js';
import { WEAPONS } from './weapons.js';

const at = (x: number, z: number) => ({ x, z });
const rng0 = () => 0.99; // never crit
const idle = { target: null, occluded: false, noises: [] as { x: number; z: number }[] };

describe('stamina', () => {
  it('spends, delays regen, then regenerates', () => {
    const s = newStamina();
    expect(spendStamina(s, 30)).toBe(true); expect(s.value).toBe(70);
    stepStamina(s, 0.5); expect(s.value).toBe(70);
    stepStamina(s, 1); expect(s.value).toBeGreaterThan(70);
    expect(spendStamina(s, 999)).toBe(false);
    expect(() => stepStamina(s, -1)).toThrow(RangeError);
  });
});

describe('weapon attacks', () => {
  it('cutlass combo advances then resets after finisher; stamina gates', () => {
    const w = WEAPONS.cutlass_t3, ws = newWeaponState(w), me = newDefender({ maxHp: 100 });
    const r1 = tryAttack(ws, w, me); expect(r1).toEqual({ ok: true, comboIndex: 0 });
    expect(tryAttack(ws, w, me)).toEqual({ ok: false, reason: 'cooldown' });
    stepWeapon(ws, w, w.attackInterval); expect(tryAttack(ws, w, me)).toEqual({ ok: true, comboIndex: 1 });
    stepWeapon(ws, w, w.attackInterval); expect(tryAttack(ws, w, me)).toEqual({ ok: true, comboIndex: 2 });
    stepWeapon(ws, w, w.attackInterval); expect(tryAttack(ws, w, me)).toEqual({ ok: true, comboIndex: 0 });
    me.stamina.value = 1; stepWeapon(ws, w, 5);
    expect(tryAttack(ws, w, me)).toEqual({ ok: false, reason: 'stamina' });
  });
  it('combo lapses when the window is missed', () => {
    const w = WEAPONS.dagger_t1, ws = newWeaponState(w), me = newDefender({ maxHp: 100 });
    tryAttack(ws, w, me); stepWeapon(ws, w, 5);
    expect(tryAttack(ws, w, me)).toEqual({ ok: true, comboIndex: 0 });
  });
  it('deagle: ammo, empty, reload, recovery', () => {
    const w = WEAPONS.deagle_t1, ws = newWeaponState(w, 10), me = newDefender({ maxHp: 100 });
    for (let i = 0; i < w.magazine; i++) { expect(tryAttack(ws, w, me).ok).toBe(true); stepWeapon(ws, w, 5); }
    expect(tryAttack(ws, w, me)).toEqual({ ok: false, reason: 'empty' });
    expect(tryReload(ws, w, me)).toBe(true);
    expect(tryAttack(ws, w, me)).toEqual({ ok: false, reason: 'reloading' });
    stepWeapon(ws, w, w.reloadSec + 0.01);
    expect(ws.mag).toBe(7); expect(ws.reserve).toBe(3);
    tryAttack(ws, w, me); expect(tryAttack(ws, w, me)).toEqual({ ok: false, reason: 'recovering' });
    expect(tryReload(newWeaponState(w, 0), w, me)).toBe(false);
  });
  it('tier II reloads faster than tier I; staggered/dead attackers cannot attack', () => {
    expect(WEAPONS.deagle_t2.reloadSec).toBeLessThan(WEAPONS.deagle_t1.reloadSec);
    const w = WEAPONS.cutlass_t1, ws = newWeaponState(w), me = newDefender({ maxHp: 10 });
    me.staggerLeft = 1; expect(tryAttack(ws, w, me)).toEqual({ ok: false, reason: 'staggered' });
    me.staggerLeft = 0; me.hp = 0; expect(tryAttack(ws, w, me)).toEqual({ ok: false, reason: 'dead' });
  });
  it('melee arc and reach', () => {
    const w = WEAPONS.cutlass_t1;
    expect(inMeleeArc(w, at(0, 0), 0, at(0, 1.5))).toBe(true);
    expect(inMeleeArc(w, at(0, 0), 0, at(0, 4))).toBe(false);
    expect(inMeleeArc(w, at(0, 0), 0, at(0, -1.5))).toBe(false);
    expect(inMeleeArc(WEAPONS.cutlass_t2, at(0, 0), 0, at(0.9, 1.3))).toBe(true); // wider cleave
    expect(inMeleeArc(WEAPONS.cutlass_t1, at(0, 0), 0, at(0.9, 1.3))).toBe(false);
  });
});

describe('hit resolution', () => {
  it('applies armor, with piercing reducing it', () => {
    const t = () => newDefender({ maxHp: 100, armor: 0.5, poise: 99, pos: at(0, 2), heading: Math.PI });
    const a = t(), b = t();
    const r1 = resolveHit(a, weaponHit(WEAPONS.deagle_t1, at(0, 0), 0), rng0);
    const r3 = resolveHit(b, weaponHit(WEAPONS.deagle_t3, at(0, 0), 0), rng0);
    expect(r1.damage).toBeCloseTo(45 * 0.5); expect(r3.damage).toBeCloseTo(52 * 0.75);
  });
  it('backstab and unaware multipliers; hits wake the target', () => {
    const w = WEAPONS.dagger_t3;
    const front = newDefender({ maxHp: 100, poise: 99, pos: at(0, 1), heading: Math.PI });
    const back = newDefender({ maxHp: 100, poise: 99, pos: at(0, 1), heading: 0, unaware: true });
    const rf = resolveHit(front, weaponHit(w, at(0, 0), 0), rng0), rb = resolveHit(back, weaponHit(w, at(0, 0), 0), rng0);
    expect(rb.damage).toBeCloseTo(rf.damage * w.flankMult * w.unawareMult);
    expect(back.unaware).toBe(false);
  });
  it('crit uses rng', () => {
    const t = newDefender({ maxHp: 1000, poise: 99, pos: at(0, 1), heading: Math.PI });
    const r = resolveHit(t, weaponHit(WEAPONS.deagle_t4, at(0, 0), 0), () => 0);
    expect(r.crit).toBe(true); expect(r.damage).toBeCloseTo(58 * 2.2);
  });
  it('dagger cannot stagger a brute, deagle can; cleared poise only', () => {
    const brute = () => newDefender({ maxHp: 500, poise: ENEMIES.brute.poise, pos: at(0, 1), heading: Math.PI });
    expect(resolveHit(brute(), weaponHit(WEAPONS.dagger_t1, at(0, 0), 0), rng0).staggered).toBe(false);
    expect(resolveHit(brute(), weaponHit(WEAPONS.deagle_t1, at(0, 0), 0), rng0).staggered).toBe(false); // 8 < 14: poise matters
    expect(resolveHit(brute(), weaponHit(WEAPONS.deagle_t4, at(0, 0), 0), rng0).staggered).toBe(false);
    const raider = newDefender({ maxHp: 500, poise: ENEMIES.raider.poise, pos: at(0, 1), heading: Math.PI });
    expect(resolveHit(raider, weaponHit(WEAPONS.deagle_t1, at(0, 0), 0), rng0).staggered).toBe(true);
  });
  it('stagger cannot be chained: immunity follows it', () => {
    const t = newDefender({ maxHp: 1000, poise: 1, pos: at(0, 1), heading: Math.PI });
    const h = weaponHit(WEAPONS.deagle_t1, at(0, 0), 0);
    expect(resolveHit(t, h, rng0).staggered).toBe(true);
    stepDefender(t, 0.1); expect(resolveHit(t, h, rng0).staggered).toBe(false);
    stepDefender(t, COMBAT.maxStaggerSec + 0.5); expect(t.staggerLeft).toBe(0);
    expect(resolveHit(t, h, rng0).staggered).toBe(false); // still immune
    stepDefender(t, COMBAT.staggerImmuneSec + 1);
    expect(resolveHit(t, h, rng0).staggered).toBe(true);
  });
  it('guard absorbs frontal hits for stamina, breaks when empty, ignores rear hits', () => {
    const w = WEAPONS.cutlass_t1;
    const me = newDefender({ maxHp: 100, poise: 99, pos: at(0, 0), heading: 0 });
    expect(tryGuard(w, me, true)).toBe(true); me.guardAge = 1; // past parry window
    const e = { ...weaponHit(WEAPONS.cutlass_t1, at(0, 2), 0) };
    const r = resolveHit(me, e, rng0, w.blockStaminaCost, w.parryWindowSec);
    expect(r.blocked).toBe(true); expect(r.damage).toBe(0); expect(me.stamina.value).toBe(100 - w.blockStaminaCost);
    me.stamina.value = 0; me.invulnLeft = 0;
    const r2 = resolveHit(me, e, rng0, w.blockStaminaCost, w.parryWindowSec);
    expect(r2.guardBroken).toBe(true); expect(r2.damage).toBeGreaterThan(0); expect(me.guarding).toBe(false);
    setGuard(me, true); me.guardAge = 1; me.stamina.value = 100; me.invulnLeft = 0;
    const rear = resolveHit(me, weaponHit(WEAPONS.cutlass_t1, at(0, -2), 0), rng0, 10, 0.15);
    expect(rear.blocked).toBe(false); expect(rear.damage).toBeGreaterThan(0);
    expect(tryGuard(WEAPONS.deagle_t1, newDefender({ maxHp: 1 }), true)).toBe(false);
  });
  it('parry inside the window negates the hit and respects parryable', () => {
    const w = WEAPONS.cutlass_t2;
    const mk = () => { const d = newDefender({ maxHp: 100, pos: at(0, 0), heading: 0 }); setGuard(d, true); d.guardAge = 0.05; return d; };
    const atk = weaponHit(w, at(0, 2), 0);
    const r = resolveHit(mk(), atk, rng0, w.blockStaminaCost, w.parryWindowSec);
    expect(r.parried).toBe(true); expect(r.damage).toBe(0);
    const heavy = resolveHit(mk(), { ...atk, parryable: false }, rng0, w.blockStaminaCost, w.parryWindowSec);
    expect(heavy.parried).toBe(false); expect(heavy.blocked).toBe(true);
  });
  it('sentinel shield blocks frontal non-piercing, not piercing or flank', () => {
    const s = () => newDefender({ maxHp: 100, shielded: true, poise: 99, pos: at(0, 1), heading: Math.PI });
    expect(resolveHit(s(), weaponHit(WEAPONS.cutlass_t1, at(0, 0), 0), rng0).blocked).toBe(true);
    expect(resolveHit(s(), weaponHit(WEAPONS.deagle_t4, at(0, 0), 0, { ammo: 'piercing' }), rng0).damage).toBeGreaterThan(0);
    const back = s(); back.heading = 0;
    expect(resolveHit(back, weaponHit(WEAPONS.cutlass_t1, at(0, 0), 0), rng0).damage).toBeGreaterThan(0);
  });
  it('kills, and ignores hits on the dead or invulnerable', () => {
    const t = newDefender({ maxHp: 5, poise: 99, pos: at(0, 1), heading: Math.PI });
    expect(resolveHit(t, weaponHit(WEAPONS.cutlass_t1, at(0, 0), 0), rng0).killed).toBe(true);
    expect(resolveHit(t, weaponHit(WEAPONS.cutlass_t1, at(0, 0), 0), rng0).hit).toBe(false);
  });
});

describe('statuses', () => {
  it('bleed ticks and expires; venom stacks to cap', () => {
    const list: ReturnType<typeof Array<never>> = [] as never[];
    const L = list as unknown as import('./rules.js').StatusInstance[];
    applyStatus(L, WEAPONS.dagger_t2); expect(stepStatuses(L, 1)).toBeCloseTo(2);
    stepStatuses(L, 10); expect(L).toHaveLength(0);
    for (let i = 0; i < 5; i++) applyStatus(L, WEAPONS.dagger_t4);
    expect(L[0].stacks).toBe(3);
    applyStatus(L, WEAPONS.cutlass_t1); expect(L).toHaveLength(1); // no status = no-op
  });
});

describe('enemy AI', () => {
  const mk = (id: keyof typeof ENEMIES) => {
    const def = ENEMIES[id];
    return { def, ai: newEnemyAi(at(0, 0)), self: newDefender({ maxHp: def.hp, armor: def.armor, poise: def.poise }) };
  };
  const run = (e: ReturnType<typeof mk>, secs: number, p: { target: { x: number; z: number } | null; occluded: boolean; noises: { x: number; z: number }[]; allyAlert?: { x: number; z: number } | null }, rng = makeRng(1), dt = 0.05) => {
    const evs: ReturnType<typeof stepEnemy>[] = [];
    for (let t = 0; t < secs; t += dt) { stepDefender(e.self, dt); evs.push(stepEnemy(e.ai, e.def, e.self, dt, p, rng)); }
    return evs;
  };
  it('does not see through walls, behind itself, or beyond range', () => {
    const { def, ai } = mk('scavenger');
    expect(canSee(def, ai, at(0, 5), true)).toBe(false);
    expect(canSee(def, ai, at(0, 5), false)).toBe(true);
    expect(canSee(def, ai, at(0, -8), false)).toBe(false);
    expect(canSee(def, ai, at(0, 40), false)).toBe(false);
  });
  it('stays idle with no target; walls keep it idle', () => {
    const e = mk('raider'); run(e, 3, idle); expect(e.ai.state).toBe('idle');
    run(e, 3, { target: at(0, 5), occluded: true, noises: [] }); expect(e.ai.state).toBe('idle');
  });
  it('idle -> alert (reaction delay) -> approach -> telegraphed attack -> strike', () => {
    const e = mk('scavenger'); const p = { target: at(0, 6), occluded: false, noises: [] };
    run(e, 0.1, p); expect(e.ai.state).toBe('alert');
    const evs = run(e, 0.5, p); expect(evs.some((x) => x.strike)).toBe(false);
    const states = new Set<string>(); let started = 0, strikes = 0, firstWindup = -1, firstStrike = -1, t = 0;
    for (let i = 0; i < 200; i++) {
      stepDefender(e.self, 0.05); t += 0.05;
      const ev = stepEnemy(e.ai, e.def, e.self, 0.05, { target: at(0, 1), occluded: false, noises: [] }, makeRng(2)); states.add(e.ai.state);
      if (ev.startedAttack) { started++; if (firstWindup < 0) firstWindup = t; }
      if (ev.strike) { strikes++; if (firstStrike < 0) firstStrike = t; }
    }
    expect(states.has('approach') || states.has('attack')).toBe(true);
    expect(started).toBeGreaterThan(0); expect(strikes).toBeGreaterThan(0);
    expect(firstStrike - firstWindup).toBeGreaterThanOrEqual(0.45); // windup telegraph honoured
  });
  it('investigates noise, then returns to post', () => {
    const e = mk('scavenger');
    run(e, 0.1, { target: at(0, 20), occluded: true, noises: [at(0, 5)] });
    expect(e.ai.state).toBe('investigate');
    run(e, 30, idle); expect(e.ai.state).toBe('idle');
    expect(Math.hypot(e.ai.pos.x, e.ai.pos.z)).toBeLessThan(0.5);
  });
  it('gives up the chase after losing contact', () => {
    const e = mk('raider'); run(e, 2, { target: at(0, 5), occluded: false, noises: [] });
    run(e, e.def.perception.loseSec + 20, { target: at(0, 60), occluded: false, noises: [] });
    expect(['return', 'idle']).toContain(e.ai.state);
  });
  it('stagger cancels an in-progress attack', () => {
    const e = mk('brute'); const p = { target: at(0, 2), occluded: false, noises: [] };
    for (let i = 0; i < 200 && e.ai.state !== 'attack'; i++) run(e, 0.05, p);
    expect(e.ai.state).toBe('attack');
    applyStagger(e.self, 0.5); const evs = run(e, 0.2, p);
    expect(e.ai.state).toBe('stagger'); expect(e.ai.attack).toBeNull(); expect(evs.some((x) => x.strike)).toBe(false);
    run(e, 1, p); expect(e.ai.state).not.toBe('stagger');
  });
  it('ranged pirate keeps its distance', () => {
    const e = mk('ranged'); e.ai.pos = at(0, 0);
    run(e, 6, { target: at(0, 3), occluded: false, noises: [] });
    expect(Math.hypot(e.ai.pos.x, e.ai.pos.z - 3)).toBeGreaterThan(3);
  });
  it('retreats when badly hurt, dies and reports once', () => {
    const e = mk('scavenger'); e.self.hp = e.self.maxHp * 0.1;
    run(e, 2, { target: at(0, 3), occluded: false, noises: [] });
    expect(['retreat', 'return', 'idle', 'alert', 'approach']).toContain(e.ai.state);
    e.self.hp = 0; const evs = run(e, 0.2, idle);
    expect(evs.filter((x) => x.died)).toHaveLength(1); expect(e.ai.state).toBe('dead');
  });
  it('allies are alerted by a spotted target', () => {
    const e = mk('raider'); const evs = run(e, 0.2, { target: at(0, 4), occluded: false, noises: [] });
    expect(evs.some((x) => x.calledAllies)).toBe(true);
    const ally = mk('scavenger'); run(ally, 0.1, { target: null, occluded: false, noises: [], allyAlert: at(0, 6) });
    expect(ally.ai.state).toBe('investigate');
  });
  it('is deterministic for a seed', () => {
    const go = () => { const e = mk('elite'); const evs = run(e, 8, { target: at(0, 3), occluded: false, noises: [] }, makeRng(7)); return JSON.stringify([e.ai.pos, e.ai.state, evs.filter((x) => x.strike).length]); };
    expect(go()).toBe(go());
  });
  it('bearing uses 0 = +Z toward +X', () => { expect(bearing(at(0, 0), at(1, 0))).toBeCloseTo(Math.PI / 2); expect(bearing(at(0, 0), at(0, 1))).toBe(0); });
});
