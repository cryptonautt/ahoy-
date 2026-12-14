import { describe, expect, it } from 'vitest';
import { ACTIONS, CONTROLS_STORAGE_KEY, Controls, overlaps, rebindMessage, type Context } from './controls';
import { keyLabel } from '../ui/keybind';

const mem = (init: Record<string, string> = {}) => {
  const m = { ...init };
  return { data: m, getItem: (k: string) => (k in m ? m[k]! : null), setItem: (k: string, v: string) => { m[k] = v; } };
};

describe('default key map', () => {
  it('no two actions share a key within one context (arrows and right Shift included, interface keys count everywhere)', () => {
    const c = new Controls(null);
    for (const a of ACTIONS) for (const b of ACTIONS) {
      if (a.id >= b.id || !overlaps(a, b)) continue;
      const ka = c.getKeys(a.id), kb = c.getKeys(b.id);
      expect(ka.filter((k) => kb.includes(k)), `${a.id} vs ${b.id}`).toEqual([]);
    }
  });
  it('actions have unique ids and every default is a bindable code', () => {
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length);
    const per: Record<Context, number> = { onfoot: 0, ship: 0, water: 0, ui: 0 };
    for (const a of ACTIONS) for (const x of a.contexts) per[x]++;
    expect(per.onfoot).toBeGreaterThan(10); expect(per.ship).toBeGreaterThan(10); expect(per.water).toBeGreaterThan(3); expect(per.ui).toBe(4);
  });
  it('uses the keys most games use on foot', () => {
    const c = new Controls(null);
    const want: Record<string, string> = {
      'move.forward': 'KeyW', 'move.left': 'KeyA', 'move.back': 'KeyS', 'move.right': 'KeyD', 'onfoot.sprint': 'ShiftLeft', 'onfoot.jump': 'Space',
      'onfoot.interact': 'KeyE', 'onfoot.attack': 'KeyF', 'onfoot.guard': 'KeyQ', 'onfoot.reload': 'KeyR', 'onfoot.draw': 'KeyX',
      'onfoot.next': 'BracketRight', 'onfoot.prev': 'BracketLeft', 'onfoot.slot1': 'Digit1', 'onfoot.slot5': 'Digit5', 'onfoot.equipment': 'KeyI',
      'ui.journal': 'KeyJ', 'ui.skills': 'KeyK', 'ui.camera': 'KeyC',
    };
    for (const [id, code] of Object.entries(want)) expect(c.getKey(id), id).toBe(code);
  });
  it('the ship keeps its sailing keys and Space / Q / E / F mean different things on land and aboard', () => {
    const c = new Controls(null);
    expect([c.getKey('ship.port'), c.getKey('ship.starboard'), c.getKey('ship.bow'), c.getKey('ship.primary'), c.getKey('water.return'), c.getKey('water.sabotage')])
      .toEqual(['KeyQ', 'KeyE', 'Space', 'KeyF', 'KeyR', 'KeyB']);
    expect(c.actionsFor('Space', 'onfoot').map((a) => a.id)).toEqual(['onfoot.jump']);
    expect(c.actionsFor('Space', 'ship').map((a) => a.id)).toEqual(['ship.bow']);
    expect(c.actionsFor('KeyF', 'onfoot').map((a) => a.id)).toEqual(['onfoot.attack']);
    expect(c.actionsFor('KeyF', 'ship').map((a) => a.id)).toEqual(['ship.primary']);
    expect(c.getKeys('move.forward')).toEqual(['KeyW', 'ArrowUp']);
  });
});

describe('rebinding', () => {
  it('sets a free key and reports no swap', () => {
    const c = new Controls(null); let n = 0; c.onChange(() => { n++; });
    expect(c.setKey('onfoot.jump', 'KeyU')).toEqual({ ok: true, swapped: undefined });
    expect(c.getKey('onfoot.jump')).toBe('KeyU'); expect(c.matches('onfoot.jump', 'Space')).toBe(false); expect(c.matches('onfoot.jump', 'KeyU')).toBe(true);
    expect(c.isDefault('onfoot.jump')).toBe(false); expect(n).toBe(1);
  });
  it('swaps with an action in the same context', () => {
    const c = new Controls(null);
    const r = c.setKey('onfoot.attack', 'KeyE');   // E is Interact on foot
    expect(r).toMatchObject({ ok: true, swapped: { id: 'onfoot.interact', now: 'KeyF' } });
    expect(c.getKey('onfoot.attack')).toBe('KeyE'); expect(c.getKey('onfoot.interact')).toBe('KeyF');
    expect(rebindMessage(r, 'KeyE')).toBe('E was Interact / use: that now uses F');
  });
  it('the same key in a context that does not overlap is allowed (Jump on Space while the bow cannon keeps it)', () => {
    const c = new Controls(null);
    expect(c.setKey('onfoot.jump', 'KeyE')).toMatchObject({ ok: true, swapped: { id: 'onfoot.interact' } });
    expect(c.getKey('ship.starboard')).toBe('KeyE');
  });
  it('an interface key conflicts with everything; the other action is unbound when the swap would clash in turn', () => {
    const c = new Controls(null);
    const r = c.setKey('onfoot.jump', 'KeyJ');   // J = Journal (interface, overlaps all); Journal would get Space, which the bow cannon holds
    expect(r).toMatchObject({ ok: true, swapped: { id: 'ui.journal', now: '' } });
    expect(c.getKey('ui.journal')).toBe(''); expect(c.label('ui.journal')).toBe('-');
    expect(rebindMessage(r, 'KeyJ')).toBe('J was Journal: that is now unbound');
  });
  it('rejects reserved, function and fixed keys, and keeps the old binding', () => {
    const c = new Controls(null);
    for (const code of ['Escape', 'Tab', 'Enter', 'F5', 'F12', 'ControlLeft', 'MetaLeft', 'Digit2', 'ShiftLeft', '', 'Key A']) expect(c.setKey('onfoot.jump', code)).toMatchObject({ ok: false });
    expect(c.getKey('onfoot.jump')).toBe('Space');
    expect(c.setKey('onfoot.jump', 'ArrowUp')).toMatchObject({ ok: false });   // a fixed alternate of Move
    expect(c.setKey('nope', 'KeyU')).toMatchObject({ ok: false });
  });
  it('weapon slots may take number keys, Sprint may take Shift', () => {
    const c = new Controls(null);
    expect(c.setKey('onfoot.slot1', 'Digit2')).toMatchObject({ ok: true, swapped: { id: 'onfoot.slot2', now: 'Digit1' } });
    expect(c.setKey('onfoot.sprint', 'ShiftRight')).toMatchObject({ ok: false });   // right Shift is Sprint's own alternate
    expect(c.setKey('onfoot.sprint', 'KeyZ')).toMatchObject({ ok: true });
    expect(c.setKey('onfoot.sprint', 'ShiftLeft')).toMatchObject({ ok: true });
    expect(c.isDefault('onfoot.sprint')).toBe(true);
  });
  it('resetKey restores the default (swapping with whoever holds it) and resetAll clears everything', () => {
    const c = new Controls(null);
    c.setKey('onfoot.jump', 'KeyU'); c.setKey('onfoot.interact', 'Space');   // Space now belongs to Interact on foot
    expect(c.resetKey('onfoot.jump')).toMatchObject({ ok: true, swapped: { id: 'onfoot.interact' } });
    expect(c.getKey('onfoot.jump')).toBe('Space');
    c.setKey('onfoot.guard', 'KeyL'); c.resetAll();
    expect(ACTIONS.every((a) => c.getKey(a.id) === a.def && c.isDefault(a.id))).toBe(true);
  });
  it('label hints follow the binding', () => {
    const c = new Controls(null);
    expect(c.label('onfoot.interact')).toBe('E'); c.setKey('onfoot.interact', 'Semicolon'); expect(c.label('onfoot.interact')).toBe(';');
    expect(c.label('onfoot.next')).toBe(']'); expect(c.label('onfoot.jump')).toBe('Space'); expect(keyLabel('KeyU')).toBe('U');
  });
});

describe('persistence', () => {
  it('round-trips through storage, saving overrides only', () => {
    const st = mem(); const a = new Controls(st);
    a.setKey('onfoot.attack', 'KeyG'); a.setKey('ui.camera', 'KeyO');
    expect(JSON.parse(st.data[CONTROLS_STORAGE_KEY]!).keys).toEqual({ 'onfoot.attack': 'KeyG', 'ui.camera': 'KeyO' });
    const b = new Controls(st);
    expect(b.getKey('onfoot.attack')).toBe('KeyG'); expect(b.getKey('ui.camera')).toBe('KeyO'); expect(b.getKey('onfoot.jump')).toBe('Space');
  });
  it('a swap that unbinds an action persists', () => {
    const st = mem(); const a = new Controls(st); a.setKey('onfoot.jump', 'KeyJ');
    expect(new Controls(st).getKey('ui.journal')).toBe('');
  });
  it('corrupt or hostile storage falls back to defaults', () => {
    for (const raw of ['{{{', 'null', '42', '"x"', '{"keys":5}', '{"keys":{"onfoot.jump":7,"nope":"KeyU","onfoot.guard":"Escape","ui.camera":"KeyJ"}}']) {
      const c = new Controls(mem({ [CONTROLS_STORAGE_KEY]: raw }));
      expect(c.getKey('onfoot.jump')).toBe('Space'); expect(c.getKey('onfoot.guard')).toBe('KeyQ');
    }
  });
  it('a saved override that clashes with a default goes back to its own default, never two actions on one key', () => {
    const c = new Controls(mem({ [CONTROLS_STORAGE_KEY]: JSON.stringify({ keys: { 'onfoot.jump': 'KeyE' } }) }));
    expect(c.getKey('onfoot.jump')).toBe('Space'); expect(c.getKey('onfoot.interact')).toBe('KeyE');
  });
  it('a storage that throws is survived', () => {
    const bad = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    const c = new Controls(bad); expect(c.setKey('onfoot.jump', 'KeyU')).toMatchObject({ ok: true }); expect(c.getKey('onfoot.jump')).toBe('KeyU');
  });
  it('a saved Settings sabotage key moves into the map once, and resetting it later sticks', () => {
    const st = mem({ 'ahoy.settings': JSON.stringify({ volume: 0.5, sabotageKey: 'KeyJ' }) });
    const first = new Controls(st);
    expect(first.getKey('water.sabotage')).toBe('KeyB');   // J is the Journal now: refused, the default stays
    const st2 = mem({ 'ahoy.settings': JSON.stringify({ sabotageKey: 'KeyM' }) });
    const a = new Controls(st2); expect(a.getKey('water.sabotage')).toBe('KeyM');
    expect(JSON.parse(st2.data[CONTROLS_STORAGE_KEY]!).keys['water.sabotage']).toBe('KeyM');
    a.resetKey('water.sabotage');
    expect(new Controls(st2).getKey('water.sabotage')).toBe('KeyB');
  });
});
