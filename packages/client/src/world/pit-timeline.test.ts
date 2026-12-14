import { describe, expect, it } from 'vitest';
import { GORILLA_KING_ID } from '@ahoy/shared';
import { AWAY_RESET_SECONDS, DEFEAT_REBUILD_SECONDS, ERUPT_SECONDS, HEAVES, PIT_TIERS, PitState, STALE_SECONDS, bossGroundOffset, crackLayout, crackSpread, defeatShakeAt, emergeOf, moundSplit, moundSwell, shakeAt, tierParticleBudget } from './pit-timeline';
import { ShakeBus, shakeFalloff, SHAKE_TTL } from './camera-shake';

const msg = (event: unknown, hp = 500, maxHp = 500, phase = 1) => ({ t: 'isl_boss', boss: GORILLA_KING_ID, event, hp, maxHp, phase } as never);
const intro = () => msg({ t: 'telegraph', attack: 'intro', seconds: 7 });

describe('eruption curves', () => {
  it('emerge is monotone, 0 to 1, in ERUPT_SECONDS', () => {
    expect(emergeOf(0)).toBe(0); expect(emergeOf(ERUPT_SECONDS)).toBe(1);
    let p = 0; for (let t = 0; t <= ERUPT_SECONDS; t += 0.05) { const e = emergeOf(t); expect(e).toBeGreaterThanOrEqual(p - 1e-9); expect(e).toBeLessThanOrEqual(1.0001); p = e; }
    expect(emergeOf(3.0)).toBeGreaterThan(0.25); expect(emergeOf(3.0)).toBeLessThan(0.45);
  });
  it('ground offset buries the body and clears it', () => {
    expect(bossGroundOffset(0, 7)).toBeLessThan(-6.9); expect(bossGroundOffset(1, 7)).toBeGreaterThan(-0.1);
  });
  it('mound swells then splits', () => {
    expect(moundSwell(2.2)).toBeGreaterThan(1.1); expect(moundSplit(0)).toBe(0); expect(moundSplit(ERUPT_SECONDS)).toBe(1); expect(crackSpread(5)).toBe(1);
  });
  it('shake grows, spikes at heaves, ends, and is bounded', () => {
    expect(shakeAt(-1)).toBe(0); expect(shakeAt(0.2)).toBeLessThan(0.2);
    for (const h of HEAVES) expect(shakeAt(h.t + 0.05)).toBeGreaterThan(shakeAt(h.t - 0.3));
    expect(shakeAt(6.7)).toBeGreaterThan(shakeAt(0.5) + 0.3);
    for (let t = 0; t < 12; t += 0.02) expect(shakeAt(t)).toBeLessThanOrEqual(0.9);
    expect(shakeAt(ERUPT_SECONDS + 2.3)).toBe(0); expect(defeatShakeAt(3.1)).toBe(0);
  });
  it('falloff by distance', () => {
    expect(shakeFalloff(10)).toBe(1); expect(shakeFalloff(400)).toBe(0); expect(shakeFalloff(100)).toBeLessThan(shakeFalloff(60));
  });
});

describe('budgets and cracks', () => {
  it('tiers grow and stay within a particle budget', () => {
    expect(tierParticleBudget(PIT_TIERS.low)).toBeLessThan(tierParticleBudget(PIT_TIERS.medium));
    expect(tierParticleBudget(PIT_TIERS.medium)).toBeLessThan(tierParticleBudget(PIT_TIERS.high));
    expect(tierParticleBudget(PIT_TIERS.high)).toBeLessThanOrEqual(560);
    expect(PIT_TIERS.low.birds).toBe(0);
  });
  it('cracks are deterministic, radiate from the mound, and stay inside reach', () => {
    const a = crackLayout(12), b = crackLayout(12);
    expect(a).toEqual(b); expect(a.length).toBe(12);
    for (const c of a) for (const p of c.pts) expect(Math.hypot(p.x, p.z)).toBeLessThan(40);
    expect(Math.min(...a.map(c => Math.hypot(c.pts[0]!.x, c.pts[0]!.z)))).toBeLessThan(2);
  });
});

describe('pit state machine', () => {
  it('erupts on the intro telegraph, rises after the timeline, and stays risen while messages come', () => {
    const s = new PitState();
    expect(s.onMessage(intro())).toBe(true); expect(s.phase).toBe('erupting');
    s.update(ERUPT_SECONDS + 0.1, true); expect(s.phase).toBe('risen');
    for (let i = 0; i < 20; i++) { s.update(10, true); s.onMessage(msg({ t: 'strike', attack: 'x' }, 400)); }
    expect(s.phase).toBe('risen');
  });
  it('ignores other bosses and messages', () => {
    const s = new PitState();
    expect(s.onMessage({ t: 'isl_boss', boss: 'boss_empress', event: null } as never)).toBe(false);
    expect(s.onMessage({ t: 'snap' } as never)).toBe(false); expect(s.phase).toBe('buried');
  });
  it('a missed intro lands risen; defeat then a fresh idle message rebuilds', () => {
    const s = new PitState();
    s.onMessage(msg({ t: 'strike', attack: 'slam' }, 300)); expect(s.phase).toBe('risen');
    s.onMessage(msg({ t: 'defeated', text: '' }, 0)); expect(s.phase).toBe('defeated');
    s.update(5, true); expect(s.t).toBeGreaterThan(4);
    s.onMessage(msg(null, 500, 500, 1)); expect(s.phase).toBe('buried');
  });
  it('a new intro after a defeat erupts again', () => {
    const s = new PitState(); s.onMessage(intro()); s.update(8, true); s.onMessage(msg({ t: 'defeated' }, 0)); s.onMessage(intro());
    expect(s.phase).toBe('erupting'); expect(s.t).toBe(0);
  });
  it('never stays broken: stale risen state, long-dead state and leaving then returning all reset', () => {
    const a = new PitState(); a.onMessage(intro()); a.update(8, true);
    a.update(STALE_SECONDS + 1, true); expect(a.phase).toBe('buried');
    const b = new PitState(); b.onMessage(msg({ t: 'defeated' }, 0)); b.update(DEFEAT_REBUILD_SECONDS + 1, true); expect(b.phase).toBe('buried');
    const c = new PitState(); c.onMessage(msg({ t: 'defeated' }, 0)); c.update(AWAY_RESET_SECONDS + 1, false); c.update(0.1, true);
    expect(c.phase).toBe('buried');
    const d = new PitState(); d.onMessage(intro()); d.reset(); expect(d.phase).toBe('buried');
  });
});

describe('shake bus', () => {
  it('takes the max, expires and clears', () => {
    const b = new ShakeBus(); b.set('a', 0.3); b.set('b', 0.6);
    expect(b.level(0.01)).toBeCloseTo(0.6); expect(b.level(SHAKE_TTL + 0.1)).toBe(0);
    b.set('a', 0.5); b.clear(); expect(b.level(0.01)).toBe(0);
  });
});
