// Goal 5 wire messages (merchants, upgrades). Not yet in the ClientMsg/ServerMsg unions: ahoy-2c wires them at integration.
import type { ItemId, WeaponFamily, WeaponTier } from '../mod/contract.js';

export type IslandsClientMsg =
  | { t: 'isl_shop_open'; merchantId: string }
  | { t: 'isl_buy'; merchantId: string; item: ItemId; qty: number }
  | { t: 'isl_sell'; merchantId: string; item: ItemId; qty: number }
  | { t: 'isl_upgrade'; merchantId: string; family: WeaponFamily };
/** Try to open a gate (key/flags checked server-side, island flag set once). */
export type IslandsGateMsg = { t: 'isl_gate'; gateId: string };
/** Cast a line at a fishing spot (rod + bait checked server-side; the catch comes back as a normal quest_state item effect). */
export type IslandsFishMsg = { t: 'isl_fish'; spot: string };
/** Set the player's home port to a lighthouse bind point (must be standing at it; the server validates). */
export type IslandsBindMsg = { t: 'isl_bind'; point: string };
/** Rest at a tavern door: costs gold and skips the player's own voyage clock forward. */
export type IslandsRestMsg = { t: 'isl_rest'; point: string };

/** remaining: units left, or -1 for unlimited (permanent per-player unlocks such as recipes). */
export interface ShopLineView { item: ItemId; price: number; remaining: number }
/** Authoritative post-trade facts so the panel never shows stale inventory (the host need not push quest_state). */
export interface ShopWallet { gold: number; materials: number; items: Record<ItemId, number>; weaponTiers: Partial<Record<WeaponFamily, WeaponTier>> }
export type IslandsServerMsg =
  | ({ t: 'isl_shop'; merchantId: string; lines: ShopLineView[]; upgradeCeiling: number } & ShopWallet)
  | ({ t: 'isl_tx'; ok: boolean; reason?: string } & Partial<ShopWallet>);

/** Boss / hazard / gate notifications (Goal 5 runtime). The host wires these into ServerMessage. */
export type IslandsRuntimeS2C =
  | { t: 'isl_boss'; boss: string; event: import('./boss.js').BossEvent | null; hp: number; maxHp: number; phase: number; x: number; z: number }
  | { t: 'isl_hazard'; kind: string; zone: string; warning: string }
  | { t: 'isl_gate'; gate: string; ok: boolean; reason?: string; opened?: boolean };
