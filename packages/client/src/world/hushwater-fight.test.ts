import { describe, expect, it } from 'vitest';
import { ACID, FALLBACK_TIMING, acidArcHeight, planAcidGlobs, actionClipTime, actionFinished, bossFxOf, chaseSway, crackPath, crocDeath, crocRest, deathRollAngle, jawOpen, lungeProgress, pathPrefix, planEarthCracks, shakeAmp, shakeFalloff, shakeOf, swingFor, timingOf, windupRate } from './hushwater-fight';

describe('clip mapping from the attack id', () => {
  it('maps the guard and boss attacks to the swing clips', () => {
    expect(swingFor('overhead_slam')).toBe('swing_overhead');
    expect(swingFor('sweeping_haymaker')).toBe('swing_sweep');
    expect(swingFor('backhand')).toBe('swing_backhand');
    expect(swingFor('frenzy_slam')).toBe('swing_overhead'); expect(swingFor('frenzy_sweep')).toBe('swing_sweep'); expect(swingFor('earthshaker')).toBe('swing_overhead');
    expect(swingFor('intro')).toBe('roar'); expect(swingFor('bite')).toBeNull(); expect(swingFor(undefined)).toBeNull();
  });
  it('maps boss attacks to effects', () => {
    expect(bossFxOf('overhead_slam')).toBe('ground_slam'); expect(bossFxOf('frenzy_sweep')).toBe('arc_sweep'); expect(bossFxOf('backhand')).toBe('backhand'); expect(bossFxOf('earthshaker')).toBe('earthshaker'); expect(bossFxOf('x')).toBeNull();
  });
  it('reads timing from the rig table in several shapes, else the fallback', () => {
    expect(timingOf({ swing_overhead: { duration: 2, impact: 1.5 } }, 'swing_overhead')).toEqual({ duration: 2, impact: 1.5 });
    expect(timingOf({ swing_overhead: { seconds: 2, markers: { impact: 1.2 } } }, 'swing_overhead')).toEqual({ duration: 2, impact: 1.2 });
    expect(timingOf(undefined, 'roar')).toEqual(FALLBACK_TIMING.roar);
    expect(timingOf({ roar: { duration: 1, impact: 5 } }, 'roar').impact).toBe(1);   // never past the end
  });
});

describe('the wind-up is stretched so the impact lands at the strike', () => {
  const tm = { duration: 1.5, impact: 1.08 };
  it('rate = impact / seconds', () => { expect(windupRate(1.08, 1.3)).toBeCloseTo(0.83, 2); expect(windupRate(1.08, 0.9)).toBeCloseTo(1.2, 2); expect(windupRate(1, 0)).toBe(4); });
  it('the clip is at its impact exactly when the telegraph time is over, whatever the length', () => {
    for (const s of [0.55, 0.9, 1.1, 1.3, 2]) expect(actionClipTime(s, s, tm)).toBeCloseTo(tm.impact, 6);
    expect(actionClipTime(0, 1.3, tm)).toBe(0);
    expect(actionClipTime(0.65, 1.3, tm)).toBeCloseTo(0.54, 6);          // halfway through the wind-up is halfway to the impact
  });
  it('after the strike the recovery plays at the natural rate and ends at the clip end', () => {
    expect(actionClipTime(1.3 + 0.2, 1.3, tm)).toBeCloseTo(1.28, 6);
    expect(actionClipTime(9, 1.3, tm)).toBe(1.5);
    expect(actionFinished(1.3 + 0.2, 1.3, tm)).toBe(false); expect(actionFinished(1.3 + 0.5, 1.3, tm)).toBe(true);
  });
  it('is monotonic', () => { let prev = -1; for (let t = 0; t < 3; t += 0.05) { const v = actionClipTime(t, 1.1, tm); expect(v).toBeGreaterThanOrEqual(prev); prev = v; } });
});

describe('shake', () => {
  it('peaks at the impact, decays to nothing, and is zero outside its life', () => {
    expect(shakeAmp(0, 0.5, 0.7)).toBeCloseTo(0.5, 6);
    expect(shakeAmp(0.35, 0.5, 0.7)).toBeLessThan(0.2); expect(shakeAmp(0.7, 0.5, 0.7)).toBe(0); expect(shakeAmp(-1, 0.5, 0.7)).toBe(0);
    let prev = 9; for (let a = 0; a < 0.7; a += 0.05) { const v = shakeAmp(a, 1, 0.7); expect(v).toBeLessThanOrEqual(prev); prev = v; }
  });
  it('falls off with distance and the slam is the heaviest blow', () => {
    expect(shakeFalloff(2)).toBe(1); expect(shakeFalloff(60)).toBe(0); expect(shakeFalloff(20)).toBeGreaterThan(shakeFalloff(30));
    expect(shakeOf('frenzy_slam')).toBeGreaterThan(shakeOf('overhead_slam')); expect(shakeOf('overhead_slam')).toBeGreaterThan(shakeOf('backhand')); expect(shakeOf('nope')).toBeGreaterThan(0);
  });
});

describe('the four-legged crocodile curves', () => {
  it('the jaw rises through the wind-up and snaps shut right after the strike', () => {
    expect(jawOpen(0, 0.45)).toBe(0); expect(jawOpen(0.45, 0.45)).toBeCloseTo(1, 2);
    expect(jawOpen(0.2, 0.45)).toBeGreaterThan(jawOpen(0.1, 0.45));
    expect(jawOpen(0.45 + 0.2, 0.45)).toBe(0); expect(jawOpen(-1, 0.45)).toBe(0);
  });
  it('the death roll coils back, then spins two full turns during the lunge', () => {
    expect(deathRollAngle(0.4, 0.8)).toBeLessThan(0); expect(deathRollAngle(0.8 + 0.4, 0.8)).toBeCloseTo(Math.PI * 4, 5);
    expect(lungeProgress(0.8, 0.8)).toBe(0); expect(lungeProgress(1.2, 0.8)).toBe(1); expect(lungeProgress(1.0, 0.8)).toBeGreaterThan(0.3);
  });
  it('death: onto its back, then sinks, then fades', () => {
    expect(crocDeath(0).roll).toBe(0); expect(crocDeath(1).roll).toBeCloseTo(Math.PI, 6);
    expect(crocDeath(3).sink).toBe(0); expect(crocDeath(8).sink).toBe(1); expect(crocDeath(3).fade).toBe(1); expect(crocDeath(9).fade).toBe(0);
  });
  it('rest and sway are bounded and deterministic', () => {
    for (let t = 0; t < 30; t += 0.7) { const r = crocRest(t, 3); expect(r.breath).toBeGreaterThanOrEqual(0); expect(r.breath).toBeLessThanOrEqual(1); expect(Math.abs(r.tail)).toBeLessThanOrEqual(1); expect(r.blink).toBeGreaterThanOrEqual(0); }
    expect(crocRest(5, 2)).toEqual(crocRest(5, 2)); expect(chaseSway(1, 0)).toBe(0); expect(Math.abs(chaseSway(0.2, 5))).toBeLessThanOrEqual(0.09);
  });
});

describe('the earthshaker mark planner', () => {
  const origin = { x: 0, z: 0 };
  // two lines of four marks each, evenly spaced from him toward two players (as the server sends them)
  const line = (ang: number) => [3, 6, 9, 12].map(d => ({ x: Math.sin(ang) * d, z: Math.cos(ang) * d }));
  it('groups marks into lines by heading, near to far', () => {
    const lines = planEarthCracks(origin, [...line(0.2), ...line(2.4)]);
    expect(lines).toHaveLength(2);
    for (const l of lines) { expect(l.marks).toHaveLength(4); expect(l.length).toBeCloseTo(12, 6); l.marks.forEach((m, i) => expect(m.dist).toBeCloseTo(3 * (i + 1), 6)); }
    expect(lines[0].angle).toBeCloseTo(0.2, 6); expect(lines[1].angle).toBeCloseTo(2.4, 6);
  });
  it('a single player gives a single line; no marks gives none', () => { expect(planEarthCracks(origin, line(1))).toHaveLength(1); expect(planEarthCracks(origin, [])).toEqual([]); });
  it('the crack front reaches each mark before the strike, in order of distance', () => {
    const [l] = planEarthCracks(origin, line(0.5));
    const r = l.marks.map(m => m.reach); expect(r).toEqual([...r].sort((a, b) => a - b));
    expect(r[3]).toBeLessThan(1); expect(r[0]).toBeGreaterThan(0);
  });
  it('the path starts at the origin and ends on the farthest mark, deterministic, with no jag at the ends', () => {
    const [l] = planEarthCracks(origin, line(0.5)), a = l.path[0], b = l.path[l.path.length - 1], far = l.marks[3];
    expect(a).toEqual(origin); expect(b.x).toBeCloseTo(far.x, 6); expect(b.z).toBeCloseTo(far.z, 6);
    expect(planEarthCracks(origin, line(0.5))).toEqual([l]);
    expect(l.path.length).toBeGreaterThanOrEqual(4);
    expect(crackPath(origin, { x: 0, z: 10 }, 5, 0.5, 1)).not.toEqual(crackPath(origin, { x: 0, z: 10 }, 5, 0.5, 2));
  });
  it('pathPrefix grows the crack from the origin', () => {
    const p = [{ x: 0, z: 0 }, { x: 0, z: 2 }, { x: 0, z: 4 }];
    expect(pathPrefix(p, 0).every(q => q.z === 0)).toBe(true); expect(pathPrefix(p, 1)).toEqual(p);
    const h = pathPrefix(p, 0.75); expect(h).toHaveLength(3); expect(h[2].z).toBeCloseTo(3, 6);
  });
});

describe('acid spit (Gorgath ranged skill)', () => {
  it('maps to the rear-back clip and its own effect, and shakes a little', () => {
    expect(swingFor('acid_spit')).toBe('roar'); expect(bossFxOf('acid_spit')).toBe('acid_spit'); expect(shakeOf('acid_spit')).toBeGreaterThan(0);
  });
  it('every attack in the shared table has a clip and an effect', async () => {
    const { BOSS_KILLER_CROC } = await import('@ahoy/shared');
    for (const id of Object.keys(BOSS_KILLER_CROC.attacks)) { expect(swingFor(id), id).not.toBeNull(); expect(bossFxOf(id), id).not.toBeNull(); }
  });
  it('one glob per mark, the nearest lands exactly at the strike, the rest within the stagger, none launched before the telegraph starts', () => {
    const o = { x: 0, z: 0 }, marks = [{ x: 12, z: 0 }, { x: 4, z: 0 }, { x: 8, z: 3 }], g = planAcidGlobs(o, marks, 1.6);
    expect(g).toHaveLength(3); expect(g[0]!.mark).toEqual({ x: 4, z: 0 });
    g.forEach((q, i) => { const land = q.launchAt + q.dur; expect(q.launchAt).toBeGreaterThanOrEqual(0); expect(land).toBeGreaterThanOrEqual(1.6 - 1e-9); expect(land).toBeLessThanOrEqual(1.6 + ACID.stagger + 1e-9); void i; });
    expect(g[0]!.launchAt + g[0]!.dur).toBeCloseTo(1.6);
    expect(planAcidGlobs(o, marks, 0.2).every(q => q.launchAt === 0)).toBe(true); expect(planAcidGlobs(o, [], 1)).toEqual([]);
  });
  it('arc height grows with distance and is bounded', () => { expect(acidArcHeight(10)).toBeGreaterThan(acidArcHeight(2)); expect(acidArcHeight(500)).toBeLessThan(6); });
});
