import { beforeEach, describe, expect, it } from 'vitest';
import type { CombatIntent, WeaponFamily } from '@ahoy/shared';
import { CombatController, getCombat, handleCombatKey, handleCombatPointer, installCombat, type CombatPorts } from './combat-input';
import type { Clip } from './combat-anim';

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
    expect(r.sent[0]).toMatchObject({ t: 'combat_guard', on: true, aim: 1.25 }); expect(r.stance.at(-1)).toBe('guard');
    r.setActive(false); r.c.step(0.1); expect(r.sent.at(-1)).toMatchObject({ t: 'combat_guard', on: false }); expect(r.stance.at(-1)).toBeNull();
  });
  it('reload only for ranged, blocks attacks while reloading and plays the clip', () => {
    const r = rig(); r.c.reload(); expect(r.clips).toHaveLength(0);
    r.c.switchTo('deagle_t1'); r.sent.length = 0; r.c.reload();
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
    expect(r.c.key('Space', true)).toBe(false); expect(r.c.pointer(0, true)).toBe(false);
    r.setActive(true);
    expect(r.c.key('Space', true)).toBe(true); expect(r.c.key('Space', false)).toBe(true);
    expect(r.c.key('KeyP', true)).toBe(false); expect(r.c.pointer(1, true)).toBe(false); expect(r.c.pointer(2, true)).toBe(true);
  });
});

describe('module surface', () => {
  beforeEach(() => { installCombat({ send() {}, aim: () => 0, active: () => true, tiers: () => ({ cutlass: 1 }), playClip() {}, stopClip() {}, setStance() {}, setWeaponProp() {} }); });
  it('handleCombatKey/Pointer route to the installed controller', () => {
    getCombat()!.sync(); expect(handleCombatKey('Space', true)).toBe(true); expect(handleCombatPointer(2, true)).toBe(true); expect(handleCombatKey('KeyO', true)).toBe(false);
  });
});
