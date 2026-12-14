import { describe, expect, it } from 'vitest';
import { GORILLA_BOSS_CLIPS, bossImpactTime, emergeProfile } from './gorilla-boss';
import { ERUPT_SECONDS, HEAVES } from './pit-timeline';
import {
  BOULDER_FLIGHT, EMERGE_END, EMERGE_LEAD, GORRAK_TIERS, LEAP_HEIGHT_M, LEAP_MAX_SLIDE_M, arcPoint, attackClipTime, attackFinished, boulderAt, boulderFlight, clipTiming, emergeClipTime, emergeDone,
  frenzyTarget, impactAt, insideMark, leapHeight, leapSlide, leapSlideFrac, leapTilt, MAX_BOULDERS, boulderSide, planAttack, planBoulder, stageOf, turnToward, windupRateOf, yawToward,
} from './gorrak-plan';

describe('attack plans', () => {
  it('maps every server attack to a clip and ignores the intro', () => {
    expect(planAttack('ground_pound')).toMatchObject({ clip: 'slam', fx: 'ground_pound' });
    expect(planAttack('swipe')).toMatchObject({ clip: 'swipe', fx: 'swipe' });
    expect(planAttack('seize')).toMatchObject({ clip: 'grab', fx: 'seize' });
    expect(planAttack('boulder_hurl')).toMatchObject({ clip: 'slam', fx: 'boulder' });
    expect(planAttack('rampage')).toMatchObject({ clip: 'leap', fx: 'rampage' });
    expect(planAttack('intro')).toBeNull(); expect(planAttack('cleave')).toBeNull(); expect(planAttack(undefined)).toBeNull();
  });
  it('stretches the wind-up so the clip impact lands exactly at the strike (the telegraph seconds of the server)', () => {
    for (const [attack, seconds] of [['ground_pound', 1.3], ['swipe', 1.0], ['seize', 1.2], ['rampage', 1.5]] as const) {
      const plan = planAttack(attack)!, tm = clipTiming(plan.clip);
      expect(attackClipTime(plan, seconds, seconds), attack).toBeCloseTo(tm.impact, 6);
      expect(attackClipTime(plan, 0, seconds)).toBe(0);
      let prev = -1; for (let e = 0; e <= seconds + tm.duration; e += 0.02) { const t = attackClipTime(plan, e, seconds); expect(t).toBeGreaterThanOrEqual(prev); prev = t; }
      expect(attackClipTime(plan, seconds + 10, seconds)).toBe(tm.duration);
      expect(windupRateOf(plan, seconds)).toBeCloseTo(tm.impact / seconds, 6);
    }
  });
  it('uses the rig table for impact times', () => {
    expect(clipTiming('slam').impact).toBe(bossImpactTime('slam'));
    expect(clipTiming('grab').impact).toBe(bossImpactTime('grab'));
    expect(clipTiming('leap').impact).toBe(GORILLA_BOSS_CLIPS.leap.impact);
  });
  it('the boulder is released (the clip impact) before the strike and the clip finishes only after', () => {
    const plan = planAttack('boulder_hurl')!;
    expect(impactAt(plan, 1.4)).toBeCloseTo(1.4 - BOULDER_FLIGHT.clip, 6);
    expect(attackClipTime(plan, 1.4 - BOULDER_FLIGHT.clip, 1.4)).toBeCloseTo(GORILLA_BOSS_CLIPS.slam.impact, 6);
    expect(attackFinished(plan, 0.5, 1.4)).toBe(false); expect(attackFinished(plan, 5, 1.4)).toBe(true);
    expect(impactAt(plan, 0.1)).toBeGreaterThanOrEqual(0.25);   // a tiny telegraph never divides by ~0
  });
});

describe('emerge sync with the eruption clock', () => {
  it('stays on the buried crouch until the clip starts, ends with the eruption and the roar lands on the last heave', () => {
    expect(emergeClipTime(0)).toBe(0); expect(emergeClipTime(EMERGE_LEAD - 0.01)).toBe(0);
    expect(emergeClipTime(EMERGE_END)).toBe(GORILLA_BOSS_CLIPS.emerge.duration); expect(emergeClipTime(99)).toBe(GORILLA_BOSS_CLIPS.emerge.duration);
    expect(EMERGE_END).toBeLessThan(ERUPT_SECONDS);
    const lastHeave = HEAVES[HEAVES.length - 1]!.t;
    expect(Math.abs(EMERGE_END - lastHeave)).toBeLessThan(0.1);
  });
  it('is monotone and the rise reaches 1 exactly when the eruption has ~0.6 s left', () => {
    let prev = 0;
    for (let t = 0; t <= ERUPT_SECONDS; t += 0.05) { const r = emergeProfile(emergeClipTime(t)).rise; expect(r).toBeGreaterThanOrEqual(prev - 1e-9); prev = r; }
    expect(emergeProfile(emergeClipTime(EMERGE_END)).rise).toBe(1);
    expect(emergeProfile(emergeClipTime(1.0)).rise).toBe(0);       // the dome has not even split (moundSplit starts at 1.6 s)
  });
  it('stage follows the pit: hidden / rising / live / dead', () => {
    expect(stageOf(null)).toEqual({ kind: 'hidden' });
    expect(stageOf({ phase: 'buried', t: 0 })).toEqual({ kind: 'hidden' });
    expect(stageOf({ phase: 'erupting', t: 0.3 })).toEqual({ kind: 'rising', action: 'buried', actionT: 0.3 });
    expect(stageOf({ phase: 'erupting', t: 3.6 })).toEqual({ kind: 'rising', action: 'emerge', actionT: 3.0 });
    expect(stageOf({ phase: 'risen', t: ERUPT_SECONDS })).toEqual({ kind: 'live' });
    expect(stageOf({ phase: 'defeated', t: 1.5 })).toEqual({ kind: 'dead', actionT: 1.5 });
    expect(stageOf({ phase: 'defeated', t: 50 })).toEqual({ kind: 'dead', actionT: GORILLA_BOSS_CLIPS.dead.duration });
    expect(emergeDone({ phase: 'erupting', t: 3 })).toBe(false); expect(emergeDone({ phase: 'erupting', t: EMERGE_END })).toBe(true); expect(emergeDone({ phase: 'risen', t: 7.2 })).toBe(true); expect(emergeDone(null)).toBe(false);
  });
  it('a reload mid fight is never shown buried (the pit says risen when joined late)', async () => {
    const { PitState } = await import('./pit-timeline');
    const { GORILLA_KING_ID } = await import('@ahoy/shared');
    const s = new PitState();
    s.onMessage({ t: 'isl_boss', boss: GORILLA_KING_ID, hp: 300, maxHp: 600, phase: 2, event: null });
    expect(stageOf(s)).toEqual({ kind: 'live' });
    const d = new PitState(); d.onMessage({ t: 'isl_boss', boss: GORILLA_KING_ID, hp: 0, maxHp: 600, phase: 3, event: { t: 'defeated' } });
    expect(stageOf(d).kind).toBe('dead');
    const fresh = new PitState(); fresh.onMessage({ t: 'isl_boss', boss: GORILLA_KING_ID, hp: 600, maxHp: 600, phase: 1, event: null });
    expect(stageOf(fresh).kind).toBe('hidden');       // a fresh full-health idle message is a reset
  });
});

describe('the rampage hop', () => {
  const c = GORILLA_BOSS_CLIPS.leap;
  it('is on the ground before takeoff and after the landing and peaks mid-flight', () => {
    expect(leapHeight(0)).toBe(0); expect(leapHeight(c.takeoff)).toBe(0); expect(leapHeight(c.impact)).toBe(0); expect(leapHeight(c.duration)).toBe(0);
    expect(leapHeight((c.takeoff + c.impact) / 2)).toBeCloseTo(LEAP_HEIGHT_M, 6);
    for (let t = 0; t <= c.duration; t += 0.02) { expect(leapHeight(t)).toBeGreaterThanOrEqual(0); expect(leapHeight(t)).toBeLessThanOrEqual(LEAP_HEIGHT_M + 1e-9); }
    expect(leapTilt(0)).toBe(0); expect(Math.abs(leapTilt((c.takeoff + c.impact) / 2))).toBeGreaterThan(0.2); expect(leapTilt(c.duration)).toBe(0);
  });
  it('slides toward the landing in flight, holds, and is back home by the end of the recovery', () => {
    expect(leapSlideFrac(0)).toBe(0); expect(leapSlideFrac(c.impact)).toBeCloseTo(1, 6); expect(leapSlideFrac(c.duration)).toBeCloseTo(0, 6);
    expect(leapSlideFrac((c.takeoff + c.impact) / 2)).toBeGreaterThan(0.3);
    expect(leapSlide(30)).toBe(LEAP_MAX_SLIDE_M); expect(leapSlide(6)).toBeCloseTo(1.98, 6); expect(leapSlide(-1)).toBe(0);
  });
  it('lands at the strike through the stretched wind-up', () => {
    const plan = planAttack('rampage')!;
    const at = (e: number): number => attackClipTime(plan, e, 1.5);
    expect(leapHeight(at(0.4))).toBe(0);                       // still crouching
    expect(leapHeight(at(1.0))).toBeGreaterThan(1);            // airborne
    expect(leapHeight(at(1.5))).toBeCloseTo(0, 6);             // down at the strike
  });
});

describe('the boulder', () => {
  const src = { x: 0, y: -0.4, z: 4 }, over = { x: 0, y: 8.6, z: 1 }, tgt = { x: 9, y: 0.7, z: 7 };
  it('has an air time that grows with distance within its bounds', () => {
    expect(boulderFlight(0)).toBe(BOULDER_FLIGHT.min); expect(boulderFlight(1000)).toBe(BOULDER_FLIGHT.max);
    expect(boulderFlight(20)).toBeGreaterThan(boulderFlight(8));
  });
  it('arcs through a peak above both ends and hits the target at u = 1', () => {
    expect(arcPoint(over, tgt, 0, 3)).toEqual(over); expect(arcPoint(over, tgt, 1, 3).y).toBeCloseTo(tgt.y, 9); expect(arcPoint(over, tgt, 1, 3).x).toBe(tgt.x);
    const mid = arcPoint(over, tgt, 0.5, 3); expect(mid.y).toBeCloseTo((over.y + tgt.y) / 2 + 3, 6);
  });
  it('is torn out of the floor, lifted, held, hurled, and lands exactly at the strike', () => {
    const p = planBoulder(src, over, tgt, 1.4);
    expect(p.release + p.flight).toBeCloseTo(1.4, 6);
    const a = boulderAt(p, 0); expect(a.phase).toBe('tear'); expect(a.size).toBeLessThan(0.4); expect(a.pos.y).toBeCloseTo(src.y, 6);
    const h = boulderAt(p, p.release * 0.85); expect(h.phase).toBe('hold'); expect(h.pos).toEqual(over); expect(h.size).toBe(1);
    const f = boulderAt(p, p.release + p.flight * 0.5); expect(f.phase).toBe('flight'); expect(f.pos.y).toBeGreaterThan(Math.max(over.y, tgt.y) * 0.5);
    const l = boulderAt(p, 1.4); expect(l.phase).toBe('landed'); expect(l.pos).toEqual(tgt);
    let prevSize = 0; for (let e = 0; e < p.release * 0.7; e += 0.02) { const s = boulderAt(p, e).size; expect(s).toBeGreaterThanOrEqual(prevSize - 1e-9); prevSize = s; }
  });
  it('a short telegraph still releases after the start', () => {
    const p = planBoulder(src, over, tgt, 0.3);
    expect(p.release).toBeGreaterThan(0); expect(p.flight).toBeLessThanOrEqual(0.3 * 0.6 + 1e-9);
  });
});

describe('message rules', () => {
  it('frenzy only in phase 3 and alive', () => {
    expect(frenzyTarget(2, true)).toBe(0); expect(frenzyTarget(3, true)).toBe(1); expect(frenzyTarget(3, false)).toBe(0);
  });
  it('turns the short way at a limited rate', () => {
    expect(turnToward(0, 1, 2, 0.1)).toBeCloseTo(0.2, 6); expect(turnToward(0, 1, 2, 1)).toBe(1);
    expect(turnToward(3, -3, 1, 0.5)).toBeGreaterThan(3);                // 3 -> -3 is the short way round through pi
    expect(yawToward(0, 5, 9)).toBe(0); expect(yawToward(5, 0, 9)).toBeCloseTo(Math.PI / 2, 6); expect(yawToward(0.1, 0.1, 9)).toBe(9);
    expect(insideMark(1, 1, 0, 0, 2)).toBe(true); expect(insideMark(3, 0, 0, 0, 2)).toBe(false);
  });
  it('keeps the budgets modest and lights off on low', () => {
    expect(GORRAK_TIERS.low.light).toBe(false); expect(GORRAK_TIERS.medium.light).toBe(true);
    expect(GORRAK_TIERS.low.dust).toBeLessThan(GORRAK_TIERS.medium.dust); expect(GORRAK_TIERS.medium.dust).toBeLessThan(GORRAK_TIERS.high.dust);
    expect(GORRAK_TIERS.high.dust + GORRAK_TIERS.high.decals * 2).toBeLessThan(250);
  });
});

describe('boulder hurl (ranged skill)', () => {
  it('is a plan with its own effect and a clip, as is every attack of the shared table', async () => {
    const p = planAttack('boulder_hurl')!; expect(p.fx).toBe('boulder'); expect(p.clip).toBe('slam'); expect(p.early).toBeGreaterThan(0);
    const { BOSS_GORILLA_KING } = await import('@ahoy/shared');
    for (const id of Object.keys(BOSS_GORILLA_KING.attacks)) expect(planAttack(id), id).not.toBeNull();
    for (const id of ['ground_pound', 'swipe', 'seize', 'boulder_hurl', 'rampage']) expect(planAttack(id), id).not.toBeNull();
    expect(planAttack('intro')).toBeNull();
  });
  it('three boulders: left, right and over the middle', () => {
    expect(MAX_BOULDERS).toBe(3); expect([0, 1, 2].map(boulderSide)).toEqual([-1, 1, 0]);
  });
  it('a boulder planned for 1.5 s is released before and lands exactly at the strike, on a high parabola', () => {
    const pl = planBoulder({ x: 0, y: -0.4, z: 4 }, { x: 0, y: 8, z: 1 }, { x: 0, y: 0.7, z: 20 }, 1.5);
    expect(pl.release + pl.flight).toBeCloseTo(1.5); expect(boulderAt(pl, 1.5).phase).toBe('landed');
    const mid = boulderAt(pl, pl.release + pl.flight / 2); expect(mid.phase).toBe('flight'); expect(mid.pos.y).toBeGreaterThan(8);
  });
});
