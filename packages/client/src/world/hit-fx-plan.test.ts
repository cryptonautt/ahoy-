import { describe, expect, it } from 'vitest';
import { BLOOD_COLOR, bloodKind, dropletCount, dropletPlan, isHeavy, isSuccessfulHit, staggerCurve, staggerPlan } from './hit-fx-plan';

const hit = { targetKind: 'enemy' as const, damage: 8, blocked: false, parried: false };
describe('hit fx plan', () => {
  it('only a connecting hit on an enemy counts', () => {
    expect(isSuccessfulHit(hit)).toBe(true);
    expect(isSuccessfulHit({ ...hit, damage: 0 })).toBe(false); expect(isSuccessfulHit({ ...hit, blocked: true })).toBe(false);
    expect(isSuccessfulHit({ ...hit, parried: true })).toBe(false); expect(isSuccessfulHit({ ...hit, targetKind: 'player' })).toBe(false);
  });
  it('colour: blood by default, pale ectoplasm for wraiths, green sap for snakes', () => {
    expect(bloodKind('raider')).toBe('blood'); expect(bloodKind('wraith', 'wraith')).toBe('ecto'); expect(bloodKind('snake', 'snake')).toBe('sap');
    expect(new Set(Object.values(BLOOD_COLOR)).size).toBe(3);
    const r = (BLOOD_COLOR.blood >> 16) & 255, g = (BLOOD_COLOR.blood >> 8) & 255; expect(r).toBeGreaterThan(g * 3);   // dark red
  });
  it('droplet counts stay 8..14 for blood, drop on low quality and for sap', () => {
    for (const q of ['medium', 'high'] as const) for (const crit of [false, true]) { const n = dropletCount('blood', q, crit); expect(n).toBeGreaterThanOrEqual(8); expect(n).toBeLessThanOrEqual(14); }
    expect(dropletCount('blood', 'low', false)).toBeLessThan(dropletCount('blood', 'high', false));
    expect(dropletCount('sap', 'high', false)).toBeLessThan(8);
  });
  it('the spray is deterministic, goes away from the attacker, lasts 0.4..0.6 s', () => {
    const a = dropletPlan(12, 1, 0, 7), b = dropletPlan(12, 1, 0, 7);
    expect(a).toEqual(b); expect(a).toHaveLength(12);
    for (const d of a) { expect(d.vx).toBeGreaterThan(0); expect(d.life).toBeGreaterThanOrEqual(0.4); expect(d.life).toBeLessThanOrEqual(0.6); expect(d.vy).toBeGreaterThan(0); expect(Math.hypot(d.vx, d.vz)).toBeLessThan(3.6); }
    expect(dropletPlan(12, 1, 0, 8)).not.toEqual(a);
  });
  it('stagger curve rises to 1 at 30 % and returns to 0; heavy enemies get a third', () => {
    const p = staggerPlan(false), h = staggerPlan(true);
    expect(staggerCurve(0, p.dur)).toBe(0); expect(staggerCurve(p.dur, p.dur)).toBe(0);
    expect(staggerCurve(0.3 * p.dur, p.dur)).toBeCloseTo(1, 5);
    expect(staggerCurve(0.15 * p.dur, p.dur)).toBeGreaterThan(0.8);   // eased: most of the step happens fast
    let prev = 1; for (let i = 3; i <= 10; i++) { const v = staggerCurve(i / 10 * p.dur, p.dur); expect(v).toBeLessThanOrEqual(prev + 1e-9); prev = v; }
    expect(p.dur).toBeGreaterThanOrEqual(0.2); expect(p.dur).toBeLessThanOrEqual(0.3); expect(p.step).toBeGreaterThanOrEqual(0.25); expect(p.step).toBeLessThanOrEqual(0.4);
    expect(h.step).toBeCloseTo(p.step / 3, 6); expect(h.lean).toBeCloseTo(p.lean / 3, 6);
  });
  it('heavy: the named big creatures and anything scaled 2.5+', () => {
    for (const id of ['silverback', 'gorilla', 'croc_brute', 'wolf_boss']) expect(isHeavy(id, 1)).toBe(true);
    expect(isHeavy('raider', 1.25)).toBe(false); expect(isHeavy('raider', 2.5)).toBe(true);
  });
});
