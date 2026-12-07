import { afterEach, describe, expect, it } from 'vitest';
import type { CombatIntent } from '@ahoy/shared';
import { contextActions, visibleContextActions } from '../ui/context-actions';
import { createCharacter } from './characters';
import { installCombatClient, type InstalledCombat } from './combat-install';
import { setOnFoot, type CombatHandler, type OnFootApi } from './onfoot';

function stubOnFoot(over: Partial<{ state: string; blocked: boolean }> = {}) {
  let handler: CombatHandler | null = null;
  const st = { state: 'on_foot', blocked: false, ...over };
  const api = {
    get state() { return st.state; }, walker: () => (st.state === 'on_foot' ? { x: 1, z: 2, facing: 0.7 } : null), sprinting: false,
    aimDir: () => ({ x: 1, z: 0 }), setCombatHandler: (h: CombatHandler | null) => { handler = h; }, prompt: () => null,
    inputBlocked: () => st.blocked, interact: () => false, overlay: {}, onChange: () => () => {}, setSprint() {},
  } as unknown as OnFootApi;
  return { api, st, get handler() { return handler; } };
}
let installed: InstalledCombat | null = null;
afterEach(() => { installed?.dispose(); installed = null; setOnFoot(null); });
const mk = (sent: CombatIntent[] = [], tiers = { cutlass: 1, deagle: 1 } as Record<string, number>) => {
  const ch = createCharacter({ look: 2, role: 'crew', owner: 'npc', quality: 'low' });
  installed = installCombatClient({ quality: 'low', localId: 'me', send: (i) => sent.push(i), local: () => ch, tiers: () => tiers });
  return { sent, ch };
};

describe('installCombatClient', () => {
  it('installs the key/pointer handler once the on-foot API exists (late), routing to combat', () => {
    const { sent } = mk(); const f = stubOnFoot(); setOnFoot(f.api);
    expect(f.handler).toBeNull(); installed!.update(0.016, 0); expect(f.handler).not.toBeNull();
    expect(f.handler!.key('Space', true)).toBe(true);
    expect(sent.find((i) => i.t === 'combat_attack')).toMatchObject({ aim: Math.atan2(1, 0), weapon: 'cutlass_t1' }); // aim from the camera, not facing
    expect(f.handler!.key('KeyP', true)).toBe(false); expect(f.handler!.pointer(2, true)).toBe(true);
  });
  it('touch buttons show only when on foot, armed and relevant; hold buttons release', () => {
    const { sent } = mk(); const f = stubOnFoot(); setOnFoot(f.api); installed!.update(0.016, 0);
    const ids = () => visibleContextActions().map((a) => a.id).filter((id) => id.startsWith('combat-'));
    expect(ids()).toEqual(['combat-attack', 'combat-guard', 'combat-equipment', 'combat-swap']); // cutlass equipped: guard yes, reload no
    contextActions().find((a) => a.id === 'combat-swap')!.onPress(); // -> deagle
    expect(ids()).toEqual(['combat-attack', 'combat-reload', 'combat-equipment', 'combat-swap']); // pistol: reload yes, guard no
    contextActions().find((a) => a.id === 'combat-swap')!.onPress();
    f.st.blocked = true; expect(ids()).toEqual([]); f.st.blocked = false; f.st.state = 'swimming'; expect(ids()).toEqual([]); f.st.state = 'on_foot';
    const guard = contextActions().find((a) => a.id === 'combat-guard')!; guard.onPress();
    expect(sent.at(-1)).toMatchObject({ t: 'combat_guard', on: true }); guard.onRelease!(); expect(sent.at(-1)).toMatchObject({ t: 'combat_guard', on: false });
  });
  it('hides weapon-specific buttons when the equipped weapon cannot use them; unarmed hides all', () => {
    const a = mk([], { deagle: 1 }); const f = stubOnFoot(); setOnFoot(f.api); installed!.update(0.016, 0);
    expect(visibleContextActions().map((x) => x.id).filter((id) => id.startsWith('combat-'))).toEqual(['combat-attack', 'combat-reload', 'combat-equipment']); // pistol: no guard, no swap
    installed!.dispose(); a.ch.dispose();
    const b = mk([], {}); setOnFoot(f.api); installed!.update(0.016, 0);
    expect(visibleContextActions().filter((x) => x.id.startsWith('combat-')).map((x) => x.id)).toEqual(['combat-equipment']); // unarmed: only Gear (to see the empty slots)
     b.ch.dispose();
  });
  it('dispose unregisters buttons and clears the handler', () => {
    const { ch } = mk(); const f = stubOnFoot(); setOnFoot(f.api); installed!.update(0.016, 0);
    installed!.dispose(); installed = null;
    expect(contextActions().some((a) => a.id.startsWith('combat-'))).toBe(false); expect(f.handler).toBeNull(); ch.dispose();
  });
});
