import { beforeEach, describe, expect, it } from 'vitest';
import type { CombatIntent, WeaponFamily } from '@ahoy/shared';
import { CombatController, getCombat, handleCombatKey, handleCombatPointer, installCombat, type CombatPorts } from './combat-input';
import type { Clip } from './combat-anim';
import { controls } from '../state/controls';

function rig(tiers: Partial<Record<WeaponFamily, number>> = { cutlass: 1, dagger: 1, deagle: 1 }) {
  const sent: CombatIntent[] = [], clips: Clip[] = [], stance: (string | null)[] = [], props: string[] = [], denied: string[] = [];
  let active = true, stops = 0;
  const ports: CombatPorts = {
    send: (i) => sent.push(i), aim: () => 1.25, active: () => active, tiers: () => tiers,
    playClip: (c) => clips.push(c), stopClip: () => { stops++; }, setStance: (s) => stance.push(s), setWeaponProp: (w) => props.push(w.id), denied: (r) => denied.push(r),
  };
  const c = new CombatController(ports); c.sync();
  return { c, sent, clips, stance, props, denied, setActive: (a: boolean) => { active = a; }, get stops() { return stops; }, tiers };
}

describe('CombatController', () => {
  it('equips the first owned weapon and tells the server', () => {
    const r = rig(); expect(r.c.weapon).toBe('dagger_t1'); expect(r.sent[0]).toMatchObject({ t: 'combat_switch', weapon: 'dagger_t1' }); expect(r.props).toEqual(['dagger_t1']);
    expect(rig({}).c.weapon).toBeNull();
  });
  it('attack sends an intent with aim, plays a clip immediately, and respects the local cooldown', () => {
    const r = rig(); r.c.switchTo('cutlass_t1'); r.sent.length = 0;
    r.c.attackDown();
    expect(r.sent).toEqual([expect.objectContaining({ t: 'combat_attack', weapon: 'cutlass_t1', aim: 1.25 })]); expect(r.clips[0].pose).toBe('slash');
    r.c.attackDown(); expect(r.sent).toHaveLength(1);
    r.c.step(0.7); r.c.attackDown(); expect(r.sent).toHaveLength(2);
  });
  it('holding attack auto-repeats at the weapon rate; releasing stops', () => {
    const r = rig(); r.c.switchTo('cutlass_t1'); r.sent.length = 0; r.c.attackDown();
    for (let i = 0; i < 40; i++) r.c.step(0.05);
    const n = r.sent.filter((s) => s.t === 'combat_attack').length; expect(n).toBeGreaterThanOrEqual(3); expect(n).toBeLessThanOrEqual(5);
    r.c.attackUp(); for (let i = 0; i < 40; i++) r.c.step(0.05); expect(r.sent.filter((s) => s.t === 'combat_attack')).toHaveLength(n);
  });
  it('dagger combo ends in a lunge clip', () => {
    const r = rig(); r.c.attackDown(); for (let i = 0; i < 12; i++) r.c.step(0.2);
    expect(r.clips.slice(0, 3).map((c) => c.pose)).toEqual(['stab', 'stab', 'lunge']);
  });
  it('guard only for guard weapons; sends on/off with aim; releasing on leave-ground', () => {
    const r = rig(); r.c.guardDown(); expect(r.stance).toEqual([]); // dagger cannot guard
    r.c.switchTo('cutlass_t1'); r.sent.length = 0; r.c.guardDown();
    expect(r.sent).toEqual([]); expect(r.stance).toEqual([]);   // sheathed: no guard until the weapon is out
    r.c.toggleDraw(); r.c.guardDown();
    expect(r.sent[0]).toMatchObject({ t: 'combat_guard', on: true, aim: 1.25 }); expect(r.stance.at(-1)).toBe('guard');
    r.setActive(false); r.c.step(0.1); expect(r.sent.at(-1)).toMatchObject({ t: 'combat_guard', on: false }); expect(r.stance.at(-1)).toBeNull();
  });
  it('reload only for ranged, blocks attacks while reloading and plays the clip', () => {
    const r = rig(); r.c.reload(); expect(r.clips).toHaveLength(0);
    r.c.switchTo('deagle_t1'); r.sent.length = 0; r.c.reload(); expect(r.sent).toEqual([]);   // sheathed guns do not reload
    r.c.toggleDraw(); r.c.reload();
    expect(r.sent).toEqual([expect.objectContaining({ t: 'combat_reload' })]); expect(r.clips.at(-1)?.pose).toBe('reload');
    const before = r.sent.length; r.c.attackDown(); expect(r.sent).toHaveLength(before);
    r.c.step(3.3); r.c.attackDown(); expect(r.sent.length).toBe(before + 1);
  });
  it('a server denial cancels the predicted animation and resets the mirror', () => {
    const r = rig(); r.c.switchTo('cutlass_t1'); r.c.attackDown();
    const seq = (r.sent.at(-1) as { seq: number }).seq;
    r.c.onResult({ t: 'combat_result', seq, ok: false, reason: 'stamina' });
    expect(r.stops).toBe(1); expect(r.denied).toEqual(['stamina']); r.c.attackDown(); expect(r.sent.filter((s) => s.t === 'combat_attack')).toHaveLength(2);
    r.c.onResult({ t: 'combat_result', seq: 99999, ok: false, reason: 'cooldown' }); expect(r.denied).toHaveLength(1); // unknown seq ignored
  });
  it('cycles and slot-selects only owned weapons; unlock changes re-sync', () => {
    const r = rig({ cutlass: 2, deagle: 1 }); expect(r.c.owned()).toEqual(['cutlass_t2', 'deagle_t1']);
    r.c.cycle(1); expect(r.c.weapon).toBe('deagle_t1'); r.c.cycle(1); expect(r.c.weapon).toBe('cutlass_t2');
    r.c.key('Digit1', true); expect(r.c.weapon).toBe('cutlass_t2'); // no dagger: slot 1 does nothing
    r.c.key('Digit3', true); expect(r.c.weapon).toBe('deagle_t1');
    r.tiers.cutlass = 4; r.c.weapon = 'cutlass_t2'; r.c.sync(); expect(r.c.weapon).toBe('cutlass_t4');
  });
  it('rejects input when not on foot; key/pointer return whether they consumed it', () => {
    const r = rig(); r.setActive(false);
    expect(r.c.key('KeyF', true)).toBe(false); expect(r.c.pointer(0, true)).toBe(false);
    r.setActive(true);
    expect(r.c.key('KeyF', true)).toBe(true); expect(r.c.key('KeyF', false)).toBe(true);
    expect(r.c.key('KeyP', true)).toBe(false); expect(r.c.pointer(1, true)).toBe(false); expect(r.c.pointer(2, true)).toBe(true);
  });
});

describe('CombatController: default and rebound keys', () => {
  it('[ and ] cycle weapons; Q and E no longer do (Q guards)', () => {
    const r = rig({ cutlass: 1, dagger: 1, deagle: 1 }); expect(r.c.weapon).toBe('dagger_t1');
    r.c.key('KeyE', true); expect(r.c.weapon).toBe('dagger_t1');
    r.c.key('BracketRight', true); expect(r.c.weapon).toBe('cutlass_t1');
    r.c.key('BracketLeft', true); expect(r.c.weapon).toBe('dagger_t1');
    expect(r.c.key('KeyQ', true)).toBe(true); expect(r.c.weapon).toBe('dagger_t1');
  });
  it('the old keys do nothing (Z, Y, Space)', () => {
    const r = rig(); for (const k of ['KeyZ', 'KeyY', 'Space']) expect(r.c.key(k, true)).toBe(false);
  });
  it('a rebind takes effect at once and the old key is released', () => {
    const r = rig();
    try {
      controls.setKey('onfoot.draw', 'KeyG');
      expect(r.c.key('KeyG', true)).toBe(true); expect(r.c.drawn).toBe(true);
      expect(r.c.key('KeyX', true)).toBe(false);
    } finally { controls.resetAll(); }
  });
  it('the mouse wheel swaps weapon only while one is drawn, throttled', () => {
    const r = rig({ cutlass: 1, dagger: 1, deagle: 1 });
    expect(r.c.wheel(1, 10)).toBe(false); expect(r.c.weapon).toBe('dagger_t1');   // sheathed: the wheel stays with the camera zoom
    r.c.toggleDraw();
    expect(r.c.wheel(1, 10)).toBe(true); expect(r.c.weapon).toBe('cutlass_t1');
    expect(r.c.wheel(1, 10.05)).toBe(true); expect(r.c.weapon).toBe('cutlass_t1');   // within the throttle window: eaten, no second swap
    expect(r.c.wheel(-1, 10.5)).toBe(true); expect(r.c.weapon).toBe('dagger_t1');
  });
});

describe('module surface', () => {
  beforeEach(() => { installCombat({ send() {}, aim: () => 0, active: () => true, tiers: () => ({ cutlass: 1 }), playClip() {}, stopClip() {}, setStance() {}, setWeaponProp() {} }); });
  it('handleCombatKey/Pointer route to the installed controller', () => {
    getCombat()!.sync(); expect(handleCombatKey('KeyF', true)).toBe(true); expect(handleCombatPointer(2, true)).toBe(true); expect(handleCombatKey('KeyO', true)).toBe(false);
  });
});

describe('CombatController: Old Rusty Sword and deck mode', () => {
  function swordRig(mode: 'island' | 'deck' = 'island') {
    const sent: CombatIntent[] = [], clips: Clip[] = [];
    let active = true, m = mode;
    const ports: CombatPorts = {
      send: (i) => sent.push(i), aim: () => 0.5, active: () => active, mode: () => m, tiers: () => ({}), found: () => ['old_rusty_sword'],
      playClip: (c) => clips.push(c), stopClip: () => {}, setStance: () => {}, setWeaponProp: () => {},
    };
    const c = new CombatController(ports); c.sync();
    return { c, sent, clips, setActive: (a: boolean) => { active = a; }, setMode: (x: 'island' | 'deck') => { m = x; } };
  }
  it('a found sword is a valid, auto-equipped weapon; a single slash swing, no combo', () => {
    const r = swordRig(); expect(r.c.weapon).toBe('old_rusty_sword'); expect(r.sent[0]).toMatchObject({ t: 'combat_switch', weapon: 'old_rusty_sword' });
    r.c.attackDown(); r.c.attackUp(); r.c.step(0.8); r.c.attackDown();
    expect(r.clips.map((c) => c.pose)).toEqual(['slash', 'slash']);
  });
  it('cannot be equipped when not owned', () => {
    const r = rig({}); r.c.switchTo('old_rusty_sword'); expect(r.c.weapon).toBeNull();
  });
  it('on the deck the ship keeps its keys: F (use), X (extract) and 1-5 stay with the ship; Guard Q, Gear I and Reload R fight', () => {
    const r = swordRig('deck'); r.sent.length = 0;
    for (const k of ['KeyF', 'KeyX', 'Digit1', 'Digit4', 'KeyE', 'Space']) expect(r.c.key(k, true)).toBe(false);
    expect(r.c.key('KeyQ', true)).toBe(true); expect(r.c.key('KeyQ', false)).toBe(true);
    expect(r.c.pointer(0, true)).toBe(false);   // the deck mouse belongs to the camera
  });
  it('on the deck the attack key works once the player moves it to a key the ship does not use', () => {
    const r = swordRig('deck'); r.sent.length = 0;
    try {
      expect(controls.setKey('onfoot.attack', 'KeyZ')).toMatchObject({ ok: true });
      expect(r.c.key('KeyF', true)).toBe(false);
      expect(r.c.key('KeyZ', true)).toBe(true); expect(r.sent).toEqual([]);   // the first press only draws
      r.c.key('KeyZ', false); r.c.step(0.8); r.c.key('KeyZ', true); expect(r.sent[0]).toMatchObject({ t: 'combat_attack', weapon: 'old_rusty_sword' });
    } finally { controls.resetAll(); }
  });
  it('ignores every input while weapons are not usable (helm, water, modal)', () => {
    const r = swordRig(); r.setActive(false); r.sent.length = 0;
    expect(r.c.key('KeyF', true)).toBe(false); expect(r.c.pointer(0, true)).toBe(false); expect(r.sent).toEqual([]);
    r.c.step(0.1); r.c.attackDown(); r.c.step(0.1);   // a held attack is dropped the moment weapons stop being usable
    expect(r.sent.filter((i) => i.t === 'combat_attack').length).toBeLessThanOrEqual(1);
  });
  it('slot 5 selects the Old Rifle, slot 4 the Old Rusty Sword', () => {
    const sent: CombatIntent[] = [];
    const c = new CombatController({ send: (i) => sent.push(i), aim: () => 0, active: () => true, tiers: () => ({}), found: () => ['old_rusty_sword', 'old_rifle'], playClip() {}, stopClip() {}, setStance() {}, setWeaponProp() {} });
    c.sync(); expect(c.weapon).toBe('old_rusty_sword'); c.key('Digit5', true); expect(c.weapon).toBe('old_rifle'); c.key('Digit4', true); expect(c.weapon).toBe('old_rusty_sword');
  });
  it('slot 4 selects the sword when other weapons are held', () => {
    const sent: CombatIntent[] = [];
    const c = new CombatController({ send: (i) => sent.push(i), aim: () => 0, active: () => true, tiers: () => ({ dagger: 1 }), found: () => ['old_rusty_sword'], playClip() {}, stopClip() {}, setStance() {}, setWeaponProp() {} });
    c.sync(); expect(c.weapon).toBe('dagger_t1'); c.key('Digit4', true); expect(c.weapon).toBe('old_rusty_sword');
  });
});
