// Goal 5 wire messages (merchants, upgrades). Not yet in the ClientMsg/ServerMsg unions: ahoy-2c wires them at integration.
import type { ItemId, WeaponFamily } from '../mod/contract.js';

export type IslandsClientMsg =
  | { t: 'isl_shop_open'; merchantId: string }
  | { t: 'isl_buy'; merchantId: string; item: ItemId; qty: number }
  | { t: 'isl_sell'; merchantId: string; item: ItemId; qty: number }
  | { t: 'isl_upgrade'; merchantId: string; family: WeaponFamily };

/** remaining: units left, or -1 for unlimited (permanent per-player unlocks such as recipes). */
export interface ShopLineView { item: ItemId; price: number; remaining: number }
export type IslandsServerMsg =
  | { t: 'isl_shop'; merchantId: string; lines: ShopLineView[]; upgradeCeiling: number }
  | { t: 'isl_tx'; ok: boolean; reason?: string; gold?: number; materials?: number };
