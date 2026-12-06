import { afterEach, describe, expect, it } from 'vitest';
import { contextActions, onContextActionsChange, registerContextAction, unregisterContextAction, visibleContextActions } from './context-actions';

const noop = () => {};

describe('context actions', () => {
  afterEach(() => { for (const a of contextActions()) unregisterContextAction(a.id); });

  it('registers in order, filters by visible(), and treats a throwing visible() as hidden', () => {
    let on = false;
    registerContextAction({ id: 'a', label: 'A', onPress: noop, visible: () => true });
    registerContextAction({ id: 'b', label: 'B', onPress: noop, visible: () => on });
    registerContextAction({ id: 'c', label: 'C', onPress: noop, visible: () => { throw new Error('x'); } });
    expect(contextActions().map((a) => a.id)).toEqual(['a', 'b', 'c']);
    expect(visibleContextActions().map((a) => a.id)).toEqual(['a']);
    on = true;
    expect(visibleContextActions().map((a) => a.id)).toEqual(['a', 'b']);
  });

  it('the returned function removes only its own registration; same id replaces', () => {
    const off1 = registerContextAction({ id: 'x', label: 'One', onPress: noop, visible: () => true });
    const off2 = registerContextAction({ id: 'x', label: 'Two', onPress: noop, visible: () => true });
    expect(contextActions().map((a) => a.label)).toEqual(['Two']);
    off1(); // stale handle: no effect
    expect(contextActions().map((a) => a.label)).toEqual(['Two']);
    off2();
    expect(contextActions()).toEqual([]);
  });

  it('notifies listeners on register / unregister', () => {
    let n = 0;
    const stop = onContextActionsChange(() => { n++; });
    const off = registerContextAction({ id: 'y', label: 'Y', onPress: noop, visible: () => true });
    off();
    unregisterContextAction('missing');
    stop();
    registerContextAction({ id: 'z', label: 'Z', onPress: noop, visible: () => true });
    expect(n).toBe(2);
  });
});
