// Pure view model for the Goal 5 HUD (boss bar, hazard + gate toasts): no DOM, so it is unit-tested. Every state has a text/symbol cue as
// well as colour (colour-blind safe, spec accessibility): "⚠ WINDING UP", "● EXPOSED", phase counter, numeric health.
import { BOSS_WRECK_CAPTAIN, bossById, type IslandsRuntimeS2C } from '@ahoy/shared';

export interface BossHud { name: string; pct: number; hpText: string; phase: string; banner: string; tone: 'calm' | 'warn' | 'open' | 'dead' }
type BossMsg = Extract<IslandsRuntimeS2C, { t: 'isl_boss' }>;

/** Next HUD state from a server message; `prev` keeps the banner between messages that carry no new event. */
export function bossHud(m: BossMsg, prev: BossHud | null): BossHud {
  const def = bossById(m.boss) ?? BOSS_WRECK_CAPTAIN;   // the Wreck Captain and the Blackwing Empress share this bar
  const total = def.phases.length;
  const base: BossHud = {
    name: def.name, pct: Math.max(0, Math.min(100, Math.round((m.hp / Math.max(1, m.maxHp)) * 100))),
    hpText: `${Math.max(0, Math.ceil(m.hp))} / ${m.maxHp}`, phase: `Phase ${m.phase}/${total}`,
    banner: prev?.banner ?? '', tone: prev?.tone ?? 'calm',
  };
  const e = m.event;
  if (!e) return base;
  switch (e.t) {
    case 'telegraph': return { ...base, banner: e.attack === 'intro' ? e.cue : `⚠ ${e.cue}`, tone: e.attack === 'intro' ? 'calm' : 'warn' };
    case 'strike': return { ...base, banner: '✸ STRIKE', tone: 'warn' };
    case 'phase': return { ...base, banner: `◆ ${e.cue}`, tone: 'open' };
    case 'defeated': return { ...base, pct: 0, hpText: `0 / ${m.maxHp}`, banner: `✔ ${e.text}`, tone: 'dead' };
    case 'pos': return base;   // position / facing sample while the boss walks: no banner change
  }
}

export function hazardToast(m: Extract<IslandsRuntimeS2C, { t: 'isl_hazard' }>): string { return `⚠ ${m.warning}`; }
export function gateToast(m: Extract<IslandsRuntimeS2C, { t: 'isl_gate' }>): { text: string; kind: 'good' | 'error' } {
  if (!m.ok) return { text: m.reason ?? 'It will not open.', kind: 'error' };
  return { text: m.opened ? 'The way opens.' : 'Already open.', kind: 'good' };
}
