import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CombatIntent } from '@ahoy/shared';
import { contextActions, visibleContextActions } from '../ui/context-actions';
import { createCharacter } from './characters';
import type { CombatStance } from './combat-context';
import { installCombatClient, type InstalledCombat } from './combat-install';
import { setOnFoot } from './onfoot';

// Node has no window: a bare EventTarget stands in so the real keyboard listeners can be driven.
let win: EventTarget;
beforeEach(() => { win = new EventTarget(); (globalThis as unknown as { window: EventTarget }).window = win; });
const press = (type: 'keydown' | 'keyup', code: string) => { const e = Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false }); win.dispatchEvent(e); return e; };

let installed: InstalledCombat | null = null;
afterEach(() => { installed?.dispose(); installed = null; setOnFoot(null); delete (globalThis as { window?: unknown }).window; });
const ids = () => visibleContextActions().map((a) => a.id).filter((id) => id.startsWith('combat-'));
function mk(o: { tiers?: Record<string, number>; found?: string[] } = {}) {
  const sent: CombatIntent[] = [];
  const st = { stance: 'island' as CombatStance };
  const ch = createCharacter({ look: 2, role: 'crew', owner: 'npc', quality: 'low' });
  installed = installCombatClient({
    quality: 'low', localId: 'me', send: (i) => sent.push(i), local: () => ch, tiers: () => o.tiers ?? { cutlass: 1, deagle: 1 }, found: () => o.found ?? [],
    stance: () => st.stance, deckPose: () => ({ x: 5, z: 6, facing: 1.1 }),
  });
  installed.update(0.016, 0);
  return { sent, st, ch };
}

describe('installCombatClient: one combat system for island, cave and deck', () => {
  it('keyboard attack works on an island and aims along the camera / facing', () => {
    const { sent } = mk();
    const e = press('keydown', 'Space');
    expect(e.defaultPrevented).toBe(true);
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ weapon: 'cutlass_t1' });
  });
  it('the same attack works on the ship deck, aimed along the body facing', () => {
    const { sent, st } = mk(); st.stance = 'deck';
    press('keydown', 'Space');
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ weapon: 'cutlass_t1', aim: 1.1 });
  });
  it('at the helm, in the water or on a post the attack key is ignored and falls through to ship controls', () => {
    const { sent, st } = mk();
    for (const s of ['helm', 'post', 'water', 'none'] as const) {
      st.stance = s; sent.length = 0;
      const e = press('keydown', 'Space');
      expect(e.defaultPrevented).toBe(false); expect(sent.filter((i) => i.t === 'combat_attack')).toEqual([]);
    }
  });
  it('the weapon button follows the stance: visible on island and deck, gone at the helm / swimming', () => {
    const { st } = mk();
    expect(ids()).toEqual(['combat-attack', 'combat-guard', 'combat-equipment', 'combat-swap']);   // cutlass: guard yes, reload no
    st.stance = 'deck'; expect(ids()).toEqual(['combat-attack', 'combat-guard', 'combat-swap']);   // no Gear shortcut button on deck
    for (const s of ['helm', 'post', 'water', 'none'] as const) { st.stance = s; expect(ids()).toEqual([]); }
  });
  it('the button is a real hold control: press attacks, release stops the repeat, guard sends on/off', () => {
    const { sent } = mk();
    const atk = contextActions().find((a) => a.id === 'combat-attack')!;
    expect(atk.cls).toBe('ctx-weapon');
    atk.onPress(); atk.onRelease!();
    expect(sent.filter((i) => i.t === 'combat_attack')).toHaveLength(1);
    const guard = contextActions().find((a) => a.id === 'combat-guard')!; guard.onPress();
    expect(sent.at(-1)).toMatchObject({ t: 'combat_guard', on: true }); guard.onRelease!(); expect(sent.at(-1)).toMatchObject({ t: 'combat_guard', on: false });
  });
  it('swapping to a pistol shows Reload and hides Guard', () => {
    mk();
    contextActions().find((a) => a.id === 'combat-swap')!.onPress();
    expect(ids()).toEqual(['combat-attack', 'combat-reload', 'combat-equipment', 'combat-swap']);
  });
  it('a lone Old Rusty Sword is auto-equipped and the button attacks with it', () => {
    const { sent } = mk({ tiers: {}, found: ['old_rusty_sword'] });
    expect(ids()).toEqual(['combat-attack', 'combat-equipment']);   // no guard, no reload, nothing to swap to
    contextActions().find((a) => a.id === 'combat-attack')!.onPress();
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ weapon: 'old_rusty_sword' });
  });
  it('unarmed shows only Gear on foot, and no attack button', () => {
    mk({ tiers: {} });
    expect(ids()).toEqual(['combat-equipment']);
  });
  it('dispose unregisters buttons and listeners', () => {
    const { sent } = mk(); installed!.dispose(); installed = null;
    expect(contextActions().some((a) => a.id.startsWith('combat-'))).toBe(false);
    press('keydown', 'Space'); expect(sent.filter((i) => i.t === 'combat_attack')).toEqual([]);
  });
});
