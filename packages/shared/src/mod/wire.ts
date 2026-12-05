// Integration wire additions (lead). Goal-owned message types live in their own files; this holds the
// glue messages and the merchant parser, plus the type tags used to route messages into the island module.
import type { EnemyView } from '../combat/protocol.js';
import type { IslandsClientMsg } from '../islands-mod/protocol.js';
import { QUEST_C2S_TYPES } from '../quests/protocol.js';

/** Nearby enemies, sent at snapshot cadence to ashore players. */
export type ModS2C = { t: 'combat_enemies'; enemies: EnemyView[] };

export const COMBAT_C2S_TYPES = ['combat_attack', 'combat_guard', 'combat_reload', 'combat_switch'] as const;
export const ISLANDS_C2S_TYPES = ['isl_shop_open', 'isl_buy', 'isl_sell', 'isl_upgrade'] as const;
export { QUEST_C2S_TYPES };

const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64 && /^[a-z0-9_:.#-]+$/i.test(v);
const FAMILIES = ['dagger', 'cutlass', 'deagle'] as const;

/** Strict parse of untrusted merchant messages. */
export function parseIslandsMessage(raw: unknown): IslandsClientMsg | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (!id(m.merchantId)) return null;
  const qty = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 999;
  switch (m.t) {
    case 'isl_shop_open': return { t: 'isl_shop_open', merchantId: m.merchantId };
    case 'isl_buy': return id(m.item) && qty(m.qty) ? { t: 'isl_buy', merchantId: m.merchantId, item: m.item, qty: m.qty } : null;
    case 'isl_sell': return id(m.item) && qty(m.qty) ? { t: 'isl_sell', merchantId: m.merchantId, item: m.item, qty: m.qty } : null;
    case 'isl_upgrade': return typeof m.family === 'string' && (FAMILIES as readonly string[]).includes(m.family)
      ? { t: 'isl_upgrade', merchantId: m.merchantId, family: m.family as (typeof FAMILIES)[number] } : null;
    default: return null;
  }
}
