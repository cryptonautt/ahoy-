import { describe, expect, it } from 'vitest';
import type { CombatIntent, WeaponFamily } from '@ahoy/shared';
import { CombatController, SHEATHE_AFTER_SEC, type CombatPorts } from './combat-input';

function rig(tiers: Partial<Record<WeaponFamily, number>> = { cutlass: 1, dagger: 1, deagle: 1 }, saved?: string) {
  const sent: CombatIntent[] = [], drawn: boolean[] = [], cleared: number[] = [], equip: number[] = [];
  let active = true;
  const ports: CombatPorts = {
    send: (i) => sent.push(i), aim: () => 0, active: () => active, tiers: () => tiers, equipped: () => saved,
    playClip: () => {}, stopClip: () => {}, setStance: () => {}, setWeaponProp: () => {},
    setDrawn: (d) => drawn.push(d), clearWeaponProp: () => cleared.push(1), toggleEquipment: () => equip.push(1),
  };
  const c = new CombatController(ports); c.sync();
  return { c, sent, drawn, cleared, equip, setActive: (a: boolean) => { active = a; } };
}

describe('draw / sheathe tied to combat state', () => {
  it('starts sheathed; the first attack draws; it sheathes after the timeout and a new attack draws again', () => {
    const r = rig(); r.c.switchTo('cutlass_t1');
    expect(r.c.drawn).toBe(false); expect(r.drawn).toEqual([]);
    r.c.attackDown(); r.c.attackUp();
    expect(r.c.drawn).toBe(true); expect(r.drawn).toEqual([true]);
    r.c.step(SHEATHE_AFTER_SEC - 0.5); expect(r.c.drawn).toBe(true);
    r.c.step(0.6); expect(r.c.drawn).toBe(false); expect(r.drawn).toEqual([true, false]);
    r.c.step(1); r.c.attackDown(); expect(r.drawn).toEqual([true, false, true]);
  });
  it('holding attack / guard keeps it out; releasing starts the countdown', () => {
    const r = rig(); r.c.switchTo('cutlass_t1'); r.c.toggleDraw();
    r.c.guardDown(); for (let i = 0; i < 100; i++) r.c.step(0.1); expect(r.c.drawn).toBe(true);
    r.c.guardUp(); r.c.step(SHEATHE_AFTER_SEC + 0.1); expect(r.c.drawn).toBe(false);
  });
  it('leaving land or opening a modal sheathes, and a held guard is released', () => {
    const r = rig(); r.c.switchTo('cutlass_t1'); r.c.toggleDraw(); r.c.guardDown();
    r.setActive(false); r.c.step(0.016);
    expect(r.c.drawn).toBe(false); expect(r.drawn.at(-1)).toBe(false);
    expect(r.sent.filter((s) => s.t === 'combat_guard').map((s) => (s as { on: boolean }).on)).toEqual([true, false]);
  });
  it('X toggles draw manually but not mid-attack; I opens the equipment panel', () => {
    const r = rig(); r.c.switchTo('cutlass_t1');
    expect(r.c.key('KeyX', true)).toBe(true); expect(r.c.drawn).toBe(true);
    r.c.attackDown(); r.c.attackUp(); r.c.key('KeyX', true); expect(r.c.drawn).toBe(true);   // still on cooldown: refused
    r.c.step(1); r.c.key('KeyX', true); expect(r.c.drawn).toBe(false);
    expect(r.c.key('KeyI', true)).toBe(true); expect(r.equip).toHaveLength(1);
  });
  it('an unarmed player has nothing to draw', () => {
    const r = rig({}); expect(r.c.weapon).toBeNull();
    r.c.key('KeyX', true); expect(r.c.drawn).toBe(false); r.c.attackDown(); expect(r.sent).toHaveLength(0);
  });
  it('J and K no longer double as attack / guard (they belong to the Journal and Skills)', () => {
    const r = rig(); expect(r.c.key('KeyJ', true)).toBe(false); expect(r.c.key('KeyK', true)).toBe(false);
    expect(r.c.key('KeyF', true)).toBe(true); expect(r.c.drawn).toBe(true);   // the attack key acts like the FIGHT button: the first press draws
    r.c.key('KeyF', false); r.c.step(0.8); r.c.key('KeyF', true); expect(r.sent.some((s) => s.t === 'combat_attack')).toBe(true);
  });
});

describe('a sheathed weapon stays sheathed until the fight button, the attack key or X', () => {
  it('a mouse click, a guard press or a reload press does not draw it; the attack key and the button do', () => {
    const r = rig(); r.c.switchTo('cutlass_t1'); r.sent.length = 0;
    expect(r.c.pointer(0, true)).toBe(true); r.c.pointer(0, false); expect(r.c.drawn).toBe(false); expect(r.sent).toEqual([]);
    r.c.pointer(2, true); r.c.pointer(2, false); expect(r.c.drawn).toBe(false); expect(r.sent).toEqual([]);
    r.c.fightDown(); r.c.fightUp(); expect(r.c.drawn).toBe(true);
    r.c.pointer(0, true); expect(r.sent.some((s) => s.t === 'combat_attack')).toBe(true);   // once it is out, the mouse attacks
  });
});

describe('saved loadout', () => {
  it('after a reconnect the saved equipped weapon is restored instead of the first owned', () => {
    const r = rig({ cutlass: 1, dagger: 1, deagle: 1 }, 'deagle_t1');
    expect(r.c.weapon).toBe('deagle_t1'); expect(r.sent[0]).toMatchObject({ t: 'combat_switch', weapon: 'deagle_t1' });
  });
  it('an equipped weapon the player does not own is ignored', () => {
    expect(rig({ dagger: 1 }, 'deagle_t1').c.weapon).toBe('dagger_t1');
  });
  it('equipping through the controller sends a server-validated switch and swaps nothing else', () => {
    const r = rig(); r.sent.length = 0; r.c.switchTo('cutlass_t1');
    expect(r.sent).toEqual([expect.objectContaining({ t: 'combat_switch', weapon: 'cutlass_t1' })]);
    expect(r.c.owned()).toEqual(['dagger_t1', 'cutlass_t1', 'deagle_t1']);   // nothing deleted or duplicated
  });
  it('the server refusing a switch (locked) drops the weapon rather than pretending', () => {
    const r = rig(); const sw = r.sent.at(-1)!;
    r.c.onResult({ t: 'combat_result', seq: sw.seq, ok: false, reason: 'locked' });
    expect(r.c.weapon).toBeNull();
  });
});
