import { describe, expect, it, vi } from 'vitest';
import { InteractRegistry, resolveInteractable, type Interactable } from './interact.js';

const mk = (o: Partial<Interactable> & { id: string }): Interactable => ({
  kind: 'custom', pos: { x: 0, z: 0 }, range: 3, prompt: o.id, priority: 10, valid: () => true, activate: () => {}, ...o,
});

describe('interact resolver', () => {
  it('returns null with nothing in range', () => {
    expect(resolveInteractable([mk({ id: 'a', pos: { x: 50, z: 0 } })], { x: 0, z: 0 })).toBeNull();
  });
  it('higher priority beats nearer', () => {
    const w = resolveInteractable([mk({ id: 'near', pos: { x: 0.5, z: 0 } }), mk({ id: 'npc', pos: { x: 2, z: 0 }, priority: 20 })], { x: 0, z: 0 });
    expect(w?.id).toBe('npc');
  });
  it('same priority: nearest wins; tie broken by id deterministically', () => {
    expect(resolveInteractable([mk({ id: 'far', pos: { x: 2, z: 0 } }), mk({ id: 'near', pos: { x: 1, z: 0 } })], { x: 0, z: 0 })?.id).toBe('near');
    expect(resolveInteractable([mk({ id: 'b', pos: { x: 1, z: 0 } }), mk({ id: 'a', pos: { x: 0, z: 1 } })], { x: 0, z: 0 })?.id).toBe('a');
  });
  it('invalid or throwing providers never win', () => {
    const w = resolveInteractable([mk({ id: 'bad', valid: () => { throw new Error('x'); } }), mk({ id: 'no', valid: () => false }), mk({ id: 'ok', pos: { x: 2, z: 0 } })], { x: 0, z: 0 });
    expect(w?.id).toBe('ok');
  });
  it('facing: behind is ignored beyond closeRange, allowed when close', () => {
    const behind = mk({ id: 'behind', pos: { x: 0, z: -2 } });
    expect(resolveInteractable([behind], { x: 0, z: 0, fx: 0, fz: 1 })).toBeNull();
    expect(resolveInteractable([mk({ id: 'c', pos: { x: 0, z: -0.5 } })], { x: 0, z: 0, fx: 0, fz: 1 })?.id).toBe('c');
  });
  it('facing breaks distance ties', () => {
    const w = resolveInteractable([mk({ id: 'side', pos: { x: 2, z: 0 } }), mk({ id: 'ahead', pos: { x: 0, z: 2 } })], { x: 0, z: 0, fx: 0, fz: 1 });
    expect(w?.id).toBe('ahead');
  });
});

describe('InteractRegistry', () => {
  it('interact activates exactly the winner', () => {
    const r = new InteractRegistry();
    const a = vi.fn(), b = vi.fn();
    r.register(mk({ id: 'a', activate: a, pos: { x: 1, z: 0 } }));
    r.register(mk({ id: 'b', activate: b, pos: { x: 2, z: 0 } }));
    r.interact({ x: 0, z: 0 });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });
  it('re-register replaces; stale unregister does not remove the replacement', () => {
    const r = new InteractRegistry();
    const off1 = r.register(mk({ id: 'x' }));
    r.register(mk({ id: 'x', prompt: 'new' }));
    off1();
    expect(r.size).toBe(1);
    expect(r.resolve({ x: 0, z: 0 })?.prompt).toBe('new');
  });
  it('notifies on change', () => {
    const r = new InteractRegistry();
    const cb = vi.fn();
    r.onChange(cb);
    const off = r.register(mk({ id: 'x' }));
    off();
    expect(cb).toHaveBeenCalledTimes(2);
  });
});
