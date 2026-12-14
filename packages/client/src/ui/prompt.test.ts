// v4 Phase C (lane C3): on-board prompt copy, touch labels, the API reader and the friendly error toasts.
import { describe, expect, it } from 'vitest';
import { AMMO_RACK } from '@ahoy/shared';
import type { OnboardApi, PromptTarget } from '../world/onboard-api';
import { promptView, readPrompt, touchLabel, type PromptInfo } from './prompt';
import { friendlyError } from './feed';

const at = (target: PromptTarget, full = false, occupant: string | null = null): PromptInfo => ({ target, full, occupant });
const station = (s: 'helm' | 'cannons' | 'repair' | 'bail' | 'fishing', spot = 0): PromptTarget => ({ kind: 'station', station: s, spot, label: 'x' });
const prop = (p: 'ammo_crate' | 'cargo_hatch' | 'food_store' | 'rail'): PromptTarget => ({ kind: 'prop', prop: p, label: 'x' });

describe('promptView', () => {
  it('uses the lead copy for every interactable', () => {
    expect(promptView(at(station('helm')))?.text).toBe('F: Take the helm');
    expect(promptView(at(station('cannons', 2)))?.text).toBe('F: Man the gun');
    expect(promptView(at({ kind: 'patch', holeId: 7, label: 'x' }))?.text).toBe('F: Patch hole');
    expect(promptView(at(prop('cargo_hatch')))?.text).toBe('F: Open hold');
    expect(promptView(at(prop('ammo_crate')), { rackOn: true })?.text).toBe('F: Load guns');
    expect(promptView(at(prop('rail')))?.text).toBe('F: Jump overboard');
    for (const s of ['repair', 'bail', 'fishing'] as const) expect(promptView(at(station(s)))?.actionable).toBe(true);
  });
  it('no prompt → null', () => {
    expect(promptView(null)).toBeNull();
  });
  it('a spot another crewmate holds is a greyed info line with their name', () => {
    const v = promptView(at(station('helm'), true, 'Rook'))!;
    expect(v).toMatchObject({ text: 'Helm — Rook is steering', actionable: false });
    expect(promptView(at(station('cannons'), true, null))?.text).toBe('Cannons — spot taken');
  });
  it('at post the prompt leaves the station', () => {
    expect(promptView({ leave: 'helm' })).toMatchObject({ text: 'F: Leave the helm', actionable: true });
    expect(promptView({ leave: 'cannons' })?.text).toBe('F: Leave the gun');
  });
  it('the food store only informs (eating stays automatic)', () => {
    expect(promptView(at(prop('food_store')), { food: 12 })).toMatchObject({ text: 'Food store — 12 rations (eaten automatically)', actionable: false });
    expect(promptView(at(prop('food_store')), { food: 1 })?.text).toBe('Food store — 1 ration (eaten automatically)');
    expect(promptView(at(prop('food_store')))?.text).toBe('Food store (eaten automatically)');
  });
  it('the ammo crate is info-only while the ready rack is off', () => {
    expect(promptView(at(prop('ammo_crate')), { rackOn: false, ammo: 18 })).toMatchObject({ text: 'Ammo crate — 18 rounds', actionable: false });
    expect(promptView(at(prop('ammo_crate')))?.actionable).toBe(AMMO_RACK.enabled); // default follows the flag
    expect(touchLabel(at(prop('ammo_crate')), { rackOn: false })).toBeNull();
  });
  it('only the ammo crate is a hold action', () => {
    expect(promptView(at(prop('ammo_crate')), { rackOn: true })?.hold).toBe(true);
    expect(promptView(at(prop('cargo_hatch')))?.hold).toBe(false);
  });
  it('falls back to the world label for a kind it does not know', () => {
    const odd = { kind: 'ladder', label: 'F: Climb down' } as unknown as PromptTarget;
    expect(promptView(at(odd))?.text).toBe('F: Climb down');
  });
});

describe('touchLabel', () => {
  it('mirrors the prompt on the touch context button', () => {
    expect(touchLabel(at(station('helm')))).toEqual({ main: 'TAKE', sub: 'HELM', hold: false, dim: false });
    expect(touchLabel(at(prop('ammo_crate')), { rackOn: true })).toMatchObject({ main: 'LOAD', hold: true });
    expect(touchLabel(at(prop('rail')))).toMatchObject({ main: 'JUMP', sub: 'OVERBOARD' });
    expect(touchLabel({ leave: 'bail' })).toMatchObject({ main: 'LEAVE' });
  });
  it('hides the button when there is nothing to do', () => {
    expect(touchLabel(null)).toBeNull();
    expect(touchLabel(at(prop('food_store')), { food: 3 })).toBeNull();
    expect(touchLabel(at(station('helm'), true, 'Rook'))).toBeNull();
  });
});

describe('readPrompt', () => {
  const api = (over: Partial<OnboardApi>): OnboardApi => ({
    view: 'onboard', available: true, deckState: 'walking', nearest: () => null, interact: () => {}, onChange: () => () => {},
    toggle: () => {}, promptInfo: () => null, press: () => {}, ...over,
  });
  it('shows nothing in external view or without the world', () => {
    expect(readPrompt(null)).toBeNull();
    expect(readPrompt(api({ view: 'external', promptInfo: () => ({ leave: 'helm' }) }))).toBeNull();
  });
  it('prefers promptInfo, falls back to nearest()', () => {
    expect(readPrompt(api({ promptInfo: () => ({ leave: 'helm' }) }))).toEqual({ leave: 'helm' });
    const bare = api({ nearest: () => prop('rail') }) as Partial<OnboardApi>;
    delete bare.promptInfo;
    expect(readPrompt(bare as OnboardApi)).toEqual({ target: prop('rail'), full: false, occupant: null });
  });
});

describe('friendlyError', () => {
  const SERVER = [
    'Too far from that spot — walk closer', 'No such spot', 'No such hole to patch', 'Man a gun or the helm',
    'You are not at a station', 'Guns not loaded — rack refilling', 'The ammo crate is not in use yet',
    'Walk to the ammo crate first', 'Someone is already loading the guns',
  ];
  it('maps every on-board server error to a softer toast', () => {
    for (const m of SERVER) {
      const f = friendlyError(m);
      expect(f, m).not.toBeNull();
      expect(f!.text).not.toBe(m);
      expect(f!.kind).not.toBe('error');
    }
  });
  it('passes other errors through', () => {
    expect(friendlyError('Only the captain can extract')).toBeNull();
  });
  it('"Man a gun" knows when you are still walking there, and which view you are in', () => {
    expect(friendlyError('Man a gun or the helm', { arriveIn: 2 })!.text).toMatch(/on your way/);
    expect(friendlyError('Man a gun or the helm', { onboard: true })!.text).toMatch(/press F/);
    expect(friendlyError('Man a gun or the helm')!.text).toMatch(/helm \(1\)/);
  });
});

describe('prompt key hint follows the binding', () => {
  it('shows the current use key', async () => {
    const { controls } = await import('../state/controls');
    try {
      controls.setKey('ship.primary', 'KeyG');   // G is the auto-fire key: they swap
      expect(promptView(at(prop('cargo_hatch')))?.text).toBe('G: Open hold');
    } finally { controls.resetAll(); }
    expect(promptView(at(prop('cargo_hatch')))?.text).toBe('F: Open hold');
  });
});
