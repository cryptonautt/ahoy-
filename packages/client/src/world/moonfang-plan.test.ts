import { describe, expect, it } from 'vitest';
import { BladeTrail, FALLBACK_CLIPS, SIGIL_ATTACKS, breathPoints, columnDelay, lanceBeam, lanceSpikes, wolfClipFor, wolfFxOf, wolfHeat, wolfShake, timingOfClip, trailStrength, trailWindow } from './moonfang-plan';
import { BOSS_MOONFANG } from '@ahoy/shared';

describe('moonfang plan', () => {
  it('every attack the server can send maps to a clip and an effect (except the intro, which has no effect)', () => {
    for (const id of Object.keys(BOSS_MOONFANG.attacks)) { expect(wolfClipFor(id), id).not.toBeNull(); expect(wolfFxOf(id), id).not.toBeNull(); }
    // the new ranged skill by literal too (it also holds when the shared table has not got it yet)
    expect(wolfClipFor('moon_lance')).toBe('rake'); expect(wolfFxOf('moon_lance')).toBe('lance'); expect(wolfShake('moon_lance')).toBeGreaterThan(0); expect(SIGIL_ATTACKS).toContain('moon_lance');
    for (const id of ['claw_slash', 'maul_smash', 'whirlwind', 'howl_barrage', 'pack_ring', 'rending_rake', 'moon_leap', 'moon_lance']) { expect(wolfClipFor(id), id).not.toBeNull(); expect(wolfFxOf(id), id).not.toBeNull(); }
    expect(wolfClipFor('intro')).toBe('howl'); expect(wolfFxOf('intro')).toBeNull(); expect(wolfClipFor('nope')).toBeNull();
  });
  it('timingOfClip prefers impact, then release/peak, then the fallback; impact never exceeds the clip', () => {
    expect(timingOfClip({ claw: { duration: 2, impact: 0.9 } }, 'claw')).toEqual({ duration: 2, impact: 0.9 });
    expect(timingOfClip({ maul: { duration: 3, release: 1.4 } }, 'maul')).toEqual({ duration: 3, impact: 1.4 });
    expect(timingOfClip(undefined, 'leap')).toEqual(FALLBACK_CLIPS.leap);
    expect(timingOfClip({ claw: { duration: 1, impact: 5 } }, 'claw').impact).toBe(1);
  });
  it('shake is strongest for the leap and phase roar, and every attack shakes', () => {
    expect(wolfShake('moon_leap')).toBe(1); expect(wolfShake('phase')).toBe(1);
    expect(wolfShake('maul_smash')).toBeGreaterThan(wolfShake('claw_slash'));
    for (const id of Object.keys(BOSS_MOONFANG.attacks)) expect(wolfShake(id)).toBeGreaterThan(0);
  });
  it('the blade trail shows through a swing only, fading in and out', () => {
    const t = { duration: 2, impact: 1 }, w = trailWindow('claw', t)!;
    expect(w[0]).toBeLessThan(1); expect(w[1]).toBeGreaterThan(1);
    expect(trailWindow('howl', t)).toBeNull(); expect(trailWindow('leap', t)).toBeNull(); expect(trailWindow('whirl', t)).not.toBeNull();
    expect(trailStrength(w[0] - 0.1, w)).toBe(0); expect(trailStrength(w[1] + 0.1, w)).toBe(0); expect(trailStrength(0.9, null)).toBe(0);
    expect(Math.max(...[0, 0.2, 0.4, 0.6, 0.8, 1].map(u => trailStrength(w[0] + u * (w[1] - w[0]), w)))).toBeGreaterThan(0.9);
  });
  it('BladeTrail keeps at most cap samples, ages them out and only grows while drawing', () => {
    const tr = new BladeTrail(4, 0.2);
    for (let i = 0; i < 10; i++) tr.push([i, 0, 0], [i, 3, 0], 0.01, true);
    expect(tr.samples.length).toBeLessThanOrEqual(5);
    tr.push([0, 0, 0], [0, 0, 0], 0.5, false); expect(tr.samples.length).toBe(0);
  });
  it('columns land staggered inside 0.35 s; breath points widen along the cone, deterministically', () => {
    expect(columnDelay(0, 4)).toBe(0); expect(columnDelay(3, 4)).toBeCloseTo(0.35); expect(columnDelay(0, 1)).toBe(0);
    const a = breathPoints(8, 12, 0.3, 4), b = breathPoints(8, 12, 0.3, 4);
    expect(a).toEqual(b); expect(a.every(p => p.d > 0 && p.d <= 12)).toBe(true);
    expect(Math.max(...a.map(p => Math.abs(p.a)))).toBeLessThanOrEqual(0.3 + 1e-9);
  });
  it('heat rises with phase and rage and spikes while casting, never above 1', () => {
    expect(wolfHeat(3, 1, false)).toBeGreaterThan(wolfHeat(1, 0, false)); expect(wolfHeat(1, 0, true)).toBeGreaterThan(wolfHeat(1, 0, false)); expect(wolfHeat(3, 1, true)).toBeLessThanOrEqual(1);
  });
  it('the moon lance erupts nearest-first inside 0.3 s, the first at the strike, and the beam spans origin to the farthest mark', () => {
    const o = { x: 10, z: 10 }, marks = [6, 5, 4, 3, 2, 1, 0].map(k => ({ x: 10 + 3 * (7 - k) * 0.5, z: 10 + 3 * (7 - k) * 0.5 }));
    const sp = lanceSpikes(o, marks);
    expect(sp).toHaveLength(7); expect(sp[0]!.delay).toBe(0); expect(sp[6]!.delay).toBeCloseTo(0.3);
    for (let i = 1; i < sp.length; i++) { expect(sp[i]!.d).toBeGreaterThanOrEqual(sp[i - 1]!.d); expect(sp[i]!.delay).toBeGreaterThan(sp[i - 1]!.delay); }
    const b = lanceBeam(o, marks)!; expect(b.len).toBeCloseTo(Math.hypot(...[sp[6]!.x - 10, sp[6]!.z - 10]), 5); expect(b.yaw).toBeCloseTo(Math.PI / 4);
    expect(lanceBeam(o, [])).toBeNull(); expect(lanceSpikes(o, [])).toEqual([]); expect(lanceSpikes(o, [{ x: 12, z: 10 }])[0]!.delay).toBe(0);
  });
});
