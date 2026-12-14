import { describe, expect, it } from 'vitest';
import { bossHud, gateToast, hazardToast } from './island-hud-model';

const msg = (o: object = {}) => ({ t: 'isl_boss' as const, boss: 'boss_wreck_captain', event: null, hp: 520, maxHp: 520, phase: 1, x: 0, z: 0, ...o });

describe('island HUD model', () => {
  it('shows health as text and percent, and clamps', () => {
    const h = bossHud(msg({ hp: 260 }), null);
    expect(h).toMatchObject({ pct: 50, hpText: '260 / 520', phase: 'Phase 1/3' });
    expect(bossHud(msg({ hp: -5 }), null).pct).toBe(0);
  });
  it('telegraphs carry a symbol cue, not just colour, and persist until the next event', () => {
    const t = bossHud(msg({ event: { t: 'telegraph', attack: 'slam', cue: 'He lifts the anchor overhead.', seconds: 1.4, radius: 5 } }), null);
    expect(t.banner.startsWith('⚠')).toBe(true); expect(t.tone).toBe('warn');
    expect(bossHud(msg({ hp: 500 }), t).banner).toBe(t.banner);
    expect(bossHud(msg({ event: { t: 'strike', attack: 'slam', radius: 5, damage: 22 } }), t).banner).toContain('STRIKE');
  });
  it('phase change and defeat have their own cues', () => {
    expect(bossHud(msg({ phase: 2, event: { t: 'phase', phase: 2, cue: 'Phase 2: he draws his pistols.' } }), null).banner.startsWith('◆')).toBe(true);
    const d = bossHud(msg({ hp: 0, event: { t: 'defeated', text: 'The captain drops his blade.' } }), null);
    expect(d).toMatchObject({ tone: 'dead', pct: 0 }); expect(d.banner.startsWith('✔')).toBe(true);
  });
  it('names the Blackwing Empress by boss id, with her own phases and cues', () => {
    const e = bossHud(msg({ boss: 'boss_blackwing_empress', hp: 180, maxHp: 360, phase: 2, event: { t: 'telegraph', attack: 'light_orbs', cue: 'Glowing orbs fix on you: move off the marks.', seconds: 1.1, radius: 2.2, marks: [{ x: 1, z: 2 }], rMark: 2.2 } }), null);
    expect(e).toMatchObject({ name: 'Mourniel, the Blackwing Empress', pct: 50, hpText: '180 / 360', phase: 'Phase 2/3', tone: 'warn' });
    expect(e.banner.startsWith('⚠')).toBe(true);
    expect(bossHud(msg({ boss: 'boss_unknown' }), null).name).toBe('Captain Harrow Gale');   // unknown ids fall back to the captain bar
  });
  it('names Gorrak, shows the 7 s eruption as a calm intro and the roar as a phase banner', () => {
    const gm = (o: object) => msg({ boss: 'boss_gorilla_king', hp: 600, maxHp: 600, ...o });
    const intro = bossHud(gm({ event: { t: 'telegraph', attack: 'intro', cue: 'The ground shakes.', seconds: 7, radius: 0 } }), null);
    expect(intro).toMatchObject({ name: 'Gorrak, the Mound King', pct: 100, hpText: '600 / 600', phase: 'Phase 1/3', banner: 'The ground shakes.', tone: 'calm' });
    expect(bossHud(gm({ event: { t: 'phase', phase: 1, cue: 'Gorrak tears free.' } }), intro).banner).toBe('◆ Gorrak tears free.');
    expect(bossHud(gm({ hp: 599 }), intro).banner).toBe('The ground shakes.');
    expect(bossHud(gm({ phase: 3, event: { t: 'telegraph', attack: 'rampage', cue: 'He leaps.', seconds: 1.5, radius: 2.6, marks: [{ x: 1, z: 1 }], rMark: 2.6, landing: { x: 1, z: 1, radius: 5 } } }), null)).toMatchObject({ phase: 'Phase 3/3', tone: 'warn' });
  });
  it('hazard and gate toasts', () => {
    expect(hazardToast({ t: 'isl_hazard', kind: 'lava_crack', zone: 'z', warning: 'The ground glows red.' })).toBe('⚠ The ground glows red.');
    expect(gateToast({ t: 'isl_gate', gate: 'g', ok: false, reason: 'Too far from the gate' })).toEqual({ text: 'Too far from the gate', kind: 'error' });
    expect(gateToast({ t: 'isl_gate', gate: 'g', ok: true, opened: true }).kind).toBe('good');
  });
});
