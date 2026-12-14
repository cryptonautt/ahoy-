import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CombatIntent } from '@ahoy/shared';
import { contextActions, visibleContextActions } from '../ui/context-actions';
import { createCharacter } from './characters';
import type { CombatStance } from './combat-context';
import { installCombatClient, type InstalledCombat } from './combat-install';
import { setOnFoot } from './onfoot';
import { controls } from '../state/controls';

// Node has no window: a bare EventTarget stands in so the real keyboard listeners can be driven.
let win: EventTarget;
beforeEach(() => { win = new EventTarget(); (globalThis as unknown as { window: EventTarget }).window = win; });
const press = (type: 'keydown' | 'keyup', code: string) => { const e = Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false }); win.dispatchEvent(e); return e; };

let installed: InstalledCombat | null = null;
afterEach(() => { controls.resetAll(); installed?.dispose(); installed = null; setOnFoot(null); delete (globalThis as { window?: unknown }).window; });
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
    const e = press('keydown', 'KeyF');
    expect(e.defaultPrevented).toBe(true);
    expect(sent.some((i) => i.t === 'combat_attack')).toBe(false);   // the first press only draws
    press('keyup', 'KeyF'); press('keydown', 'KeyF');
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ weapon: 'cutlass_t1' });
  });
  it('on the ship deck F is the ship\'s use key, so the attack goes to a key the player moves it to, aimed along the body facing', () => {
    const { sent, st } = mk(); st.stance = 'deck';
    press('keydown', 'KeyF'); press('keyup', 'KeyF'); press('keydown', 'KeyF');
    expect(sent.some((i) => i.t === 'combat_attack')).toBe(false);
    controls.setKey('onfoot.attack', 'KeyZ');
    press('keydown', 'KeyZ'); press('keyup', 'KeyZ'); press('keydown', 'KeyZ');   // draw, then attack
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ weapon: 'cutlass_t1', aim: 1.1 });
  });
  it('at the helm, in the water or on a post the attack key is ignored and falls through to ship controls', () => {
    const { sent, st } = mk();
    for (const s of ['helm', 'post', 'water', 'none'] as const) {
      st.stance = s; sent.length = 0;
      const e = press('keydown', 'KeyF');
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
    expect(atk.cls).toBe('ctx-weapon ctx-round');
    atk.onPress(); atk.onRelease!();   // first press only draws the sheathed weapon
    expect(sent.filter((i) => i.t === 'combat_attack')).toHaveLength(0);
    expect(atk.label).toMatch(/^attack/i);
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
    expect(ids()).toEqual(['combat-attack', 'combat-guard', 'combat-equipment']);   // a weak guard, no reload, nothing to swap to
    const btn = contextActions().find((a) => a.id === 'combat-attack')!;
    expect(btn.label).toMatch(/^draw sword/i); btn.onPress(); btn.onRelease!();   // sheathed: the first press draws
    btn.onPress();
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ weapon: 'old_rusty_sword' });
  });
  it('a fresh player (Old Rusty Sword + Old Rifle): Attack, Guard, Gear, Swap; swapping gives Fire-side buttons Reload; Sheathe after drawing', () => {
    mk({ tiers: {}, found: ['old_rusty_sword', 'old_rifle'] });
    expect(ids()).toEqual(['combat-attack', 'combat-guard', 'combat-equipment', 'combat-swap']);
    const btn = contextActions().find((a) => a.id === 'combat-attack')!;
    expect(btn.label).toMatch(/^draw sword/i); btn.onPress(); btn.onRelease!();
    expect(ids()).toContain('combat-sheathe');
    contextActions().find((a) => a.id === 'combat-swap')!.onPress();
    expect(ids()).toEqual(['combat-attack', 'combat-sheathe', 'combat-reload', 'combat-equipment', 'combat-swap']);   // rifle: no guard
    expect(btn.label).toMatch(/^fire/i);   // still drawn after the swap
  });
  it('unarmed shows Fight (fists) and Gear on foot; Fight punches through the built-in fists', () => {
    const { sent } = mk({ tiers: {} });
    expect(ids()).toEqual(['combat-attack', 'combat-equipment']);
    const btn = contextActions().find((a) => a.id === 'combat-attack')!;
    expect(btn.label).toMatch(/^fight/i);
    btn.onPress(); btn.onRelease!();
    expect(sent.find((i) => i.t === 'combat_switch')).toMatchObject({ weapon: 'fists' });
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ weapon: 'fists' });
  });
  it('a sheathed weapon is drawn by the button, then Sheathe appears and puts it away', () => {
    const { ch } = mk();
    const btn = contextActions().find((a) => a.id === 'combat-attack')!;
    expect(btn.label).toMatch(/^draw sword/i);
    expect(ids()).not.toContain('combat-sheathe');
    btn.onPress(); btn.onRelease!();
    expect(ids()).toContain('combat-sheathe');
    contextActions().find((a) => a.id === 'combat-sheathe')!.onPress();
    expect(ids()).not.toContain('combat-sheathe'); void ch;
  });
  it('at the helm there is no Fight button', () => {
    const { st } = mk(); st.stance = 'helm'; expect(ids()).toEqual([]);
  });
  it('dispose unregisters buttons and listeners', () => {
    const { sent } = mk(); installed!.dispose(); installed = null;
    expect(contextActions().some((a) => a.id.startsWith('combat-'))).toBe(false);
    press('keydown', 'KeyF'); expect(sent.filter((i) => i.t === 'combat_attack')).toEqual([]);
  });
});
