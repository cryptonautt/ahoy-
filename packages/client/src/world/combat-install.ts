// One-call wiring of the combat client to the on-foot layer (onfoot.ts) and the touch HUD (ui/context-actions.ts).
//   const combat = installCombatClient({ quality, localId, send, local, groundY, project });
//   // every frame:        combat.update(dt, t)
//   // server messages:    combat.client.onResult / onEvents / onEnemies
//   // teardown:           combat.dispose()
// Keys/pointer reach combat through OnFootApi.setCombatHandler (installed as soon as the on-foot API exists, since
// getOnFoot() is null until the world has run setOnFoot). Touch gets hold buttons via registerContextAction.
import { WEAPONS, type WeaponFamily } from '@ahoy/shared';
import type { Character } from './characters';
import type { Quality } from '../state/store';
import type { CombatIntent } from '@ahoy/shared';
import { CombatClient } from './combat-client';
import { handleCombatKey, handleCombatPointer } from './combat-input';
import type { Project } from './combat-hud';
import { getOnFoot } from './onfoot';
import { registerContextAction } from '../ui/context-actions';

export interface InstallOpts {
  quality: Quality; localId: string | (() => string);
  send(i: CombatIntent): void;
  local(): Character | null;
  tiers(): Partial<Record<WeaponFamily, number>>;
  equipped?(): string | undefined;
  groundY?(x: number, z: number): number;
  project?: Project;
  onDenied?(reason: string): void;
  /** Equipment panel hook (I key / Gear button). */
  toggleEquipment?(): void;
}

const SVG = (d: string) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const ICONS = { attack: SVG('M5 19L17 7M14 5h5v5M5 19l2-2'), guard: SVG('M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z'), reload: SVG('M4 12a8 8 0 0 1 14-5M20 4v4h-4M20 12a8 8 0 0 1-14 5M4 20v-4h4'), swap: SVG('M7 7h11l-3-3M17 17H6l3 3'), gear: SVG('M4 7h16M4 12h16M4 17h16M8 5v4M16 10v4M10 15v4') };

export interface InstalledCombat { client: CombatClient; update(dt: number, t: number): void; dispose(): void }

export function installCombatClient(o: InstallOpts): InstalledCombat {
  const client = new CombatClient({
    quality: o.quality, localId: o.localId, send: o.send, local: o.local, tiers: o.tiers, equipped: o.equipped, groundY: o.groundY, project: o.project, onDenied: o.onDenied,
    walker: () => getOnFoot()?.walker() ?? null,
    aim: () => { const d = getOnFoot()?.aimDir(); return d ? Math.atan2(d.x, d.z) : null; },
    active: () => { const f = getOnFoot(); return !!f && f.state === 'on_foot' && !f.inputBlocked(); },
  });
  client.controller.setToggleEquipment(() => o.toggleEquipment?.());
  const c = client.controller;
  const weapon = () => (c.weapon ? WEAPONS[c.weapon] : null);
  const armed = () => !!weapon() && c.owned().length > 0;
  const onFoot = () => { const f = getOnFoot(); return !!f && f.state === 'on_foot' && !f.inputBlocked(); };
  const offs = [
    registerContextAction({ id: 'combat-attack', label: 'Attack', icon: ICONS.attack, onPress: () => c.attackDown(), onRelease: () => c.attackUp(), visible: () => onFoot() && armed() }),
    registerContextAction({ id: 'combat-guard', label: 'Guard', icon: ICONS.guard, onPress: () => c.guardDown(), onRelease: () => c.guardUp(), visible: () => onFoot() && (weapon()?.blockStaminaCost ?? 0) > 0 }),
    registerContextAction({ id: 'combat-reload', label: 'Reload', icon: ICONS.reload, onPress: () => c.reload(), visible: () => onFoot() && weapon()?.kind === 'ranged' }),
    registerContextAction({ id: 'combat-equipment', label: 'Gear', icon: ICONS.gear, onPress: () => o.toggleEquipment?.(), visible: () => onFoot() }),
    registerContextAction({ id: 'combat-swap', label: 'Swap', icon: ICONS.swap, onPress: () => c.cycle(1), visible: () => onFoot() && c.owned().length > 1 }),
  ];
  let handlerSet = false;
  const ensureHandler = () => {
    if (handlerSet) return;
    const f = getOnFoot(); if (!f) return;
    f.setCombatHandler({ key: handleCombatKey, pointer: handleCombatPointer }); handlerSet = true;
  };
  ensureHandler();
  return {
    client,
    update(dt, t) { ensureHandler(); client.update(dt, t); },
    dispose() { for (const off of offs) off(); getOnFoot()?.setCombatHandler(null); client.dispose(); },
  };
}
