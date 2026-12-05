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
  it('hazard and gate toasts', () => {
    expect(hazardToast({ t: 'isl_hazard', kind: 'lava_crack', zone: 'z', warning: 'The ground glows red.' })).toBe('⚠ The ground glows red.');
    expect(gateToast({ t: 'isl_gate', gate: 'g', ok: false, reason: 'Too far from the gate' })).toEqual({ text: 'Too far from the gate', kind: 'error' });
    expect(gateToast({ t: 'isl_gate', gate: 'g', ok: true, opened: true }).kind).toBe('good');
  });
});
