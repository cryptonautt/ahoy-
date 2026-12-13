import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ISLANDS, InteractRegistry, LAND, landAt } from '@ahoy/shared';
import { OnFootController } from './onfoot';
import { contextActions } from '../ui/context-actions';

function offshore(i: number, angle: number, gap: number) {
  const d = ISLANDS[i]; let r = 5;
  while (landAt(d.x + Math.sin(angle) * r, d.z + Math.cos(angle) * r) || r < 5) r += 0.5;
  r += gap;
  return { x: d.x + Math.sin(angle) * r, z: d.z + Math.cos(angle) * r };
}

function rig(shipPos: { x: number; z: number }, o: { swimmer?: any; speed?: number; suppressed?: boolean } = {}) {
  const ship = { id: 's1', shipClass: 'light_skiff', x: shipPos.x, z: shipPos.z, heading: 0, speed: o.speed ?? 0, sinking: false, docked: undefined as any };
  const store: any = { mode: 'sea', snapshot: { ships: [ship], you: { shipId: 's1', swimmer: o.swimmer ?? null } }, subscribe: (f: () => void) => { store.fire = f; return () => {}; } };
  const sent: any[] = [];
  let t = 0;
  const reg = new InteractRegistry();
  const c = new OnFootController(store, { send: m => sent.push(m) }, reg, () => t, () => !!o.suppressed);
  c.refresh();
  return { c, store, sent, reg, ship, tick: (s: number) => { t += s; c.refresh(); } };
}
const sw = (x: number, z: number, ashore = true) => ({ phase: 'swimming', hp: 30, x, z, ashore });

// attach() wires window key listeners; tests run in node, so give it a bare event target.
const keyEv = (type: string, code: string) => Object.assign(new Event(type), { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false });
beforeEach(() => { vi.stubGlobal('window', new EventTarget()); vi.stubGlobal('document', { activeElement: null, documentElement: { dataset: {} } }); vi.stubGlobal('HTMLElement', class {}); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('OnFootController', () => {
  it('offers "Go ashore" only when a valid landing exists, and F sends one disembark', () => {
    const r = rig(offshore(0, 1.7, 8));
    expect(r.c.prompt()?.text).toBe('Go ashore');
    expect(r.c.interact()).toBe(true);
    expect(r.sent).toEqual([{ t: 'disembark' }]);
    // a second press while the first is pending sends nothing (no duplicate requests)
    expect(r.c.interact()).toBe(false);
    expect(r.sent.length).toBe(1);
  });
  it('no prompt in open water, when too fast, or when the deck view owns F', () => {
    expect(rig({ x: 1400, z: 1400 }).c.prompt()).toBeNull();
    expect(rig(offshore(0, 1.7, 8), { speed: 9 }).c.prompt()).toBeNull();
    expect(rig(offshore(0, 1.7, 8), { suppressed: true }).c.prompt()).toBeNull();
  });
  it('pending transition clears on timeout, so a refused disembark brings the prompt back', () => {
    const r = rig(offshore(0, 1.7, 8));
    r.c.interact();
    expect(r.c.prompt()).toBeNull();
    r.tick(LAND.pendingSec + 0.5);
    expect(r.c.prompt()?.text).toBe('Go ashore');
  });
  it('derives on_foot from the snapshot and offers "Climb aboard" near the ship, not far from it', () => {
    const p = offshore(0, 1.7, 8);
    const near = rig(p, { swimmer: sw(p.x + 3, p.z) });
    expect(near.c.state).toBe('on_foot');
    expect(near.c.prompt()?.text).toBe('Climb aboard');
    near.c.interact();
    expect(near.sent).toEqual([{ t: 'reboard' }]);
    expect(rig(p, { swimmer: sw(p.x + 80, p.z) }).c.prompt()).toBeNull();
  });
  it('sprint is sent on change, only while on foot, and released when leaving on_foot', () => {
    const p = offshore(0, 1.7, 8);
    const r = rig(p, { swimmer: sw(p.x + 40, p.z) });
    r.c.setSprint(true); r.c.setSprint(true);
    expect(r.sent).toEqual([{ t: 'sprint', on: true }]);
    r.store.snapshot.you.swimmer = null; r.c.refresh();
    expect(r.sent[r.sent.length - 1]).toEqual({ t: 'sprint', on: false });
    const idle = rig(p);
    idle.c.setSprint(true);
    expect(idle.sent).toEqual([]);
  });
  it('walks by default; the stick at its far edge runs, short of it walks again (with slack)', () => {
    const p = offshore(0, 1.7, 8);
    const r = rig(p, { swimmer: sw(p.x + 40, p.z) });
    expect(r.c.sprinting).toBe(false);
    r.c.setStickRun(true);  expect(r.sent).toEqual([{ t: 'sprint', on: true }]);
    r.c.setStickRun(false); expect(r.sent[r.sent.length - 1]).toEqual({ t: 'sprint', on: false });
  });
  it('the Run button: holding runs while held; a quick tap keeps running until tapped again; Shift and the stick do not cancel each other', () => {
    const p = offshore(0, 1.7, 8);
    const r = rig(p, { swimmer: sw(p.x + 40, p.z) });
    const off = r.c.attach();
    const btn = () => contextActions().find(a => a.id === 'land:run')!;
    expect(btn().visible()).toBe(true);
    expect(btn().label).toBe('Run');
    // hold (longer than a tap)
    btn().onPress(); expect(r.c.sprinting).toBe(true);
    r.tick(0.6); btn().onRelease!(); expect(r.c.sprinting).toBe(false);
    // quick tap latches
    btn().onPress(); r.tick(0.1); btn().onRelease!();
    expect(r.c.sprinting).toBe(true); expect(btn().label).toBe('Walk');
    // another source on top of the latch: dropping the stick edge keeps the latched run
    r.c.setStickRun(true); r.c.setStickRun(false); expect(r.c.sprinting).toBe(true);
    // tap again stops
    btn().onPress(); btn().onRelease!();
    expect(r.c.sprinting).toBe(false); expect(btn().label).toBe('Run');
    // Shift and the stick: either one runs, both released walks
    window.dispatchEvent(keyEv('keydown', 'ShiftLeft')); expect(r.c.sprinting).toBe(true);
    r.c.setStickRun(true); window.dispatchEvent(keyEv('keyup', 'ShiftLeft')); expect(r.c.sprinting).toBe(true);
    r.c.setStickRun(false); expect(r.c.sprinting).toBe(false);
    off();
  });
  it('the Run button is only offered on foot', () => {
    const p = offshore(0, 1.7, 8);
    const r = rig(p);
    const off = r.c.attach();
    expect(contextActions().find(a => a.id === 'land:run')!.visible()).toBe(false);
    off();
  });
  it('registered world interactables compete in the same pool; higher priority wins', () => {
    const p = offshore(0, 1.7, 8);
    const r = rig(p, { swimmer: sw(p.x + 40, p.z) });
    const act = vi.fn();
    r.reg.register({ id: 'crate', kind: 'container', pos: { x: p.x + 41, z: p.z }, range: 3, prompt: 'Search crate', priority: 10, valid: () => true, activate: act });
    expect(r.c.prompt()?.text).toBe('Search crate');
    r.c.interact();
    expect(act).toHaveBeenCalledTimes(1);
    expect(r.sent).toEqual([]);
  });
  it('an open modal blocks movement input and sprint until it closes', () => {
    const p = offshore(0, 1.7, 8);
    const r = rig(p, { swimmer: sw(p.x + 40, p.z) });
    expect(r.c.inputBlocked()).toBe(false);
    r.c.overlay.openModal('dialogue');
    expect(r.c.inputBlocked()).toBe(true);
    r.c.setSprint(true);
    expect(r.sent).toEqual([]);
    r.c.overlay.closeModal('dialogue');
    expect(r.c.inputBlocked()).toBe(false);
  });
  it('leaving the sea resets overlay state (nothing outlives the voyage)', () => {
    const r = rig(offshore(0, 1.7, 8));
    r.c.interact();
    expect(r.c.overlay.transition).toBe('disembarking');
    r.store.mode = 'lobby'; r.store.snapshot = null; r.c.refresh();
    expect(r.c.state).toBe('sailing');
    expect(r.c.overlay.transition).toBeNull();
  });
  it('facing follows movement with the 0 = +Z convention', () => {
    const p = offshore(0, 1.7, 8);
    const r = rig(p, { swimmer: sw(p.x + 40, p.z) });
    r.c.frame(0.016);
    for (let i = 1; i <= 120; i++) { r.store.snapshot.you.swimmer = sw(p.x + 40 + i * 0.3, p.z); r.c.frame(0.05); }
    expect(r.c.walker()!.facing).toBeCloseTo(Math.PI / 2, 1); // moving +X
  });
});
