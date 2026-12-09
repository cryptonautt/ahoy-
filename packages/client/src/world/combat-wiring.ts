// Mounts combat into the running client: CombatClient + on-foot handler + touch buttons (combat-install.ts), server
// messages -> the client, and a world->screen projection for damage numbers / health bars. One call from world/index.ts.
import * as THREE from 'three';
import { WEAPON_FAMILIES, WEAPON_TIERS, WEAPONS, groundY, weaponId, type CombatEvent, type EnemyView, type WeaponFamily } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { installCombatClient, type InstalledCombat } from './combat-install';
import { staminaFrac, type CombatStatusView } from './combat-hud';
import type { Project } from './combat-hud';
import { getQuestWorld } from './quest-world';
import { getOnFoot } from './onfoot';
import { mountEquipment, type EquipmentPanel } from './equipment-ui';
import type { Character } from './characters';
import type { Quality } from '../state/store';

const EVENT_TYPES = new Set(['combat_hit', 'combat_telegraph', 'combat_enemy_died']);

/** Best tier per family from LandProgress: the recorded tier, or the best `${family}_t${n}` item held (matches the server). */
export function tiersFrom(p: { weaponTiers: Partial<Record<string, number>>; items: Record<string, number> } | undefined): Partial<Record<WeaponFamily, number>> {
  const out: Partial<Record<WeaponFamily, number>> = {};
  if (!p) return out;
  for (const f of WEAPON_FAMILIES) {
    let best = p.weaponTiers[f] ?? 0;
    for (const t of WEAPON_TIERS) if ((p.items[weaponId(f, t)] ?? 0) > 0 && t > best) best = t;
    if (best > 0) out[f] = best;
  }
  return out;
}

export interface CombatMount {
  /** Call every frame after the camera has been placed. */
  update(dt: number, t: number, width: number, height: number): void;
  readonly installed: InstalledCombat;
  dispose(): void;
}

export function mountCombat(o: { scene: THREE.Scene; host: HTMLElement; store: Store; net: Connection; camera: THREE.Camera; quality: () => Quality; local: () => Character | null }): CombatMount {
  const v = new THREE.Vector3();
  let w = 1, h = 1;
  const project: Project = (x, y, z) => {
    v.set(x, y, z).project(o.camera);
    if (v.z > 1 || v.z < -1) return { x: 0, y: 0, visible: false };
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, visible: Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 };
  };
  let equipment: EquipmentPanel | null = null;
  const installed = installCombatClient({
    toggleEquipment: () => equipment?.toggle(),
    quality: o.quality(), localId: () => o.store.playerId ?? '', send: (i) => o.net.send(i as never), local: o.local,
    tiers: () => tiersFrom(getQuestWorld()?.progress), equipped: () => getQuestWorld()?.progress.equipped, groundY, project,
    onDenied: (r) => { if (r !== 'cooldown') o.store.toast(DENY_TEXT[r] ?? 'Cannot do that', 'info'); },
  });
  const cc = installed.client;
  equipment = mountEquipment({ host: o.host, store: o.store, controller: cc.controller, canOpen: () => { const f = getOnFoot(); return !!f && f.state === 'on_foot' && !f.inputBlocked(); } });
  o.scene.add(cc.enemies.group);
  if (cc.hud) { cc.hud.el.style.zIndex = '4'; o.host.append(cc.hud.el); }
  let status: CombatStatusView | null = null;
  const off = o.store.onMessage((m) => {
    const t = (m as { t: string }).t;
    if (t === 'quest_state' || t === 'isl_tx' || t === 'combat_state') equipment?.refresh();   // ownership / equipped changed
    if (t === 'combat_result') cc.onResult(m as never);
    else if (EVENT_TYPES.has(t)) cc.onEvents([m as unknown as CombatEvent]);
    else if (t === 'combat_enemies') cc.onEnemies((m as unknown as { enemies: EnemyView[] }).enemies);
    else if (t === 'combat_state') {
      const s = m as unknown as { playerId: string; hp: number; stamina: number; mag: number; reserve: number; weapon: string; guarding: boolean };
      if (s.playerId !== o.store.playerId) return;
      const def = WEAPONS[s.weapon];
      status = { weapon: def?.name ?? s.weapon, hp: s.hp, stamina: s.stamina, mag: s.mag, reserve: s.reserve, ranged: def?.kind === 'ranged', guarding: s.guarding };
    }
  });
  return {
    installed,
    update(dt, t, width, height) {
      w = width; h = height;
      const f = getOnFoot();
      const onFoot = !!f && f.state === 'on_foot';
      if (!onFoot && equipment?.isOpen()) equipment.close();   // never leave a modal held after leaving land
      // Enemies only exist for ashore players; drop stale ones when you go back to sea.
      if (!onFoot && cc.enemies.count() > 0) cc.onEnemies([]);
      cc.hud?.setStatus(onFoot && status && cc.controller.weapon ? status : null);
      installed.update(dt, t);
    },
    dispose() { off(); equipment?.dispose(); installed.dispose(); o.scene.remove(cc.enemies.group); },
  };
}
const DENY_TEXT: Record<string, string> = { stamina: 'Out of stamina', empty: 'Magazine empty: press R', no_ammo: 'No ammo', reloading: 'Reloading', locked: 'Weapon not unlocked', not_ashore: 'Only on land', staggered: 'Staggered', cannot_guard: 'This weapon cannot guard', recovering: 'Recovering', bad_ammo: 'That ammo does not fit', full: 'Magazine full' };
export { staminaFrac };
