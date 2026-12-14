// Weapon ownership + equipment slots, pure and shared: the server uses `normalizeWeapons` to keep LandProgress honest
// (one of each weapon, tiers in step with the items, equipped weapon always owned) and the client's equipment panel
// uses `loadoutSlots` to show real slots with real ways to fill them. Nothing here invents inventory: a slot is owned
// only when LandProgress says so, and a "how to get it" source is listed only when a merchant line or a quest that
// actually grants that weapon exists in the data.
import { FOUND_WEAPONS, WEAPON_FAMILIES, isFoundWeapon, weaponId, type LandProgress, type WeaponFamily, type WeaponId, type WeaponSlotFamily, type WeaponTier } from '../mod/contract.js';
import { MERCHANTS, unlockMet, weaponFamilyOf, weaponTierOf, type BuyerCtx } from '../islands-mod/merchants.js';
import { islandById } from '../islands.js';
import { SALTBORN_QUESTS } from '../saltborn/quests.js';
import { SALTBORN_NPCS } from '../saltborn/npcs.js';
import { WEAPONS } from './weapons.js';

/** Equipment slot order and labels (one slot per weapon family the game supports). */
export const SLOT_LABEL: Record<WeaponSlotFamily, string> = { dagger: 'Dagger', cutlass: 'Cutlass', deagle: 'Pistol', sword: 'Sword', rifle: 'Rifle', fists: 'Fists' };

/** Best tier of a family the player owns: the recorded tier, or the best `${family}_t${n}` item held. 0 = none. */
export function ownedTier(p: Pick<LandProgress, 'weaponTiers' | 'items'>, family: WeaponFamily): number {
  let best = p.weaponTiers[family] ?? 0;
  for (let t = 4; t > best; t--) if ((p.items[weaponId(family, t as WeaponTier)] ?? 0) > 0) { best = t; break; }
  return best;
}

/** Does this player own this exact weapon? Found weapons are owned by holding the item; tiered ones by tier. */
export function ownsWeapon(p: Pick<LandProgress, 'weaponTiers' | 'items'>, id: WeaponId): boolean {
  if (isFoundWeapon(id)) return (p.items[id] ?? 0) > 0;
  const f = weaponFamilyOf(id) as WeaponFamily | undefined, t = weaponTierOf(id);
  return !!f && !!t && ownedTier(p, f) >= t;
}
/** Found (single-tier) weapons the player holds, in FOUND_WEAPONS order. */
export const ownedFound = (p: Pick<LandProgress, 'items'>): WeaponId[] => FOUND_WEAPONS.filter(id => (p.items[id] ?? 0) > 0);

/**
 * Make weapon state consistent (pure; returns the same object when nothing changed):
 *  - at most one of any weapon item (a quest reward claimed after a purchase must not duplicate it),
 *  - weaponTiers raised to the best weapon item held,
 *  - `equipped` cleared when it is not actually owned (so combat falls back to the starter, never to a weapon you lack).
 */
export function normalizeWeapons(p: LandProgress): LandProgress {
  let items = p.items, tiers = p.weaponTiers, equipped = p.equipped;
  for (const [id, qty] of Object.entries(p.items)) {
    if ((weaponTierOf(id) === undefined && !isFoundWeapon(id)) || qty <= 1) continue;
    if (items === p.items) items = { ...p.items };
    items[id] = 1;
  }
  for (const f of WEAPON_FAMILIES) {
    const t = ownedTier({ weaponTiers: tiers, items }, f);
    if (t > (tiers[f] ?? 0)) { if (tiers === p.weaponTiers) tiers = { ...p.weaponTiers }; tiers[f] = t as WeaponTier; }
  }
  if (equipped) {
    if (!ownsWeapon({ weaponTiers: tiers, items }, equipped)) equipped = undefined;
  }
  if (items === p.items && tiers === p.weaponTiers && equipped === p.equipped) return p;
  const out = { ...p, items, weaponTiers: tiers };
  if (equipped) out.equipped = equipped; else delete out.equipped;
  return out;
}

/** Default gear: every player starts with the Old Rusty Sword, the Old Rifle and a few rounds, equipped = the sword. Granted once
 *  (marked in claimedRewards) so a weapon lost or traded away later is never re-granted; existing saves get it on first load. */
export const STARTER_GEAR_KEY = 'starter_gear_v1';
export const STARTER_GEAR = { weapons: ['old_rusty_sword', 'old_rifle'] as const, ammo: { item: 'ammo_pistol', qty: 18 }, equipped: 'old_rusty_sword' } as const;
/** Pure and idempotent: returns the same object once the mark is present. Never lowers or duplicates anything the player holds. */
export function withStarterGear(p: LandProgress): LandProgress {
  if (p.claimedRewards.includes(STARTER_GEAR_KEY)) return p;
  const items = { ...p.items };
  for (const w of STARTER_GEAR.weapons) if ((items[w] ?? 0) < 1) items[w] = 1;
  if ((items[STARTER_GEAR.ammo.item] ?? 0) < 1) items[STARTER_GEAR.ammo.item] = STARTER_GEAR.ammo.qty;
  const out: LandProgress = { ...p, items, claimedRewards: [...p.claimedRewards, STARTER_GEAR_KEY] };
  if (!out.equipped) out.equipped = STARTER_GEAR.equipped;
  return normalizeWeapons(out);
}

export type SlotState = 'equipped' | 'owned' | 'empty' | 'locked';
export interface SlotSource {
  kind: 'merchant' | 'mission';
  /** Merchant name / mission name. */
  label: string;
  /** Island (and giver) it happens at. */
  where: string;
  /** Gold price (merchants). */
  price?: number;
  /** False while a requirement (level) is unmet; shown, but marked as not yet. */
  available: boolean;
  /** Why it is not yet available. */
  note?: string;
}
export interface LoadoutSlot {
  family: WeaponSlotFamily; label: string; index: number;
  state: SlotState;
  /** Owned weapon in this slot (best tier), else null. */
  weapon: WeaponId | null;
  name: string | null;
  tier: number;
  /** Real ways to fill an empty slot (merchants selling it, missions granting it). Empty when owned. */
  sources: SlotSource[];
}

/** Where the tier-I weapon of a family can be had right now (data-driven; nothing is listed that does not exist). */
export function weaponSources(family: WeaponFamily, p: LandProgress, ctx: { level: number; reputation?: number }): SlotSource[] {
  const id = weaponId(family, 1), out: SlotSource[] = [];
  const buyer: BuyerCtx = { gold: 0, materials: 0, level: ctx.level, reputation: ctx.reputation ?? 0, land: p };
  for (const m of MERCHANTS) {
    const line = m.stock.find(l => l.item === id);
    if (!line) continue;
    const ok = unlockMet(line.unlock, buyer);
    out.push({ kind: 'merchant', label: m.name, where: islandById(m.islandId)?.name ?? m.islandId, price: line.price, available: ok, ...(ok ? {} : { note: line.unlock?.level ? `Needs level ${line.unlock.level}` : 'Not yet unlocked' }) });
  }
  for (const q of SALTBORN_QUESTS) {
    if (!q.rewards?.items?.some(i => i.item === id)) continue;
    const st = p.quests[q.id];
    if (st === 'claimed') continue;
    const giver = q.giver ? SALTBORN_NPCS.find(n => n.id === q.giver) : undefined;
    out.push({ kind: 'mission', label: q.name, where: `${islandById(q.island ?? '')?.name ?? q.island ?? ''}${giver ? ' · ' + giver.name : ''}`, available: true, ...(st === 'active' || st === 'completed' ? { note: st === 'completed' ? 'Ready to claim' : 'In progress' } : {}) });
  }
  return out;
}

/** The equipment panel's slots: every family, in order, with its state. */
export function loadoutSlots(p: LandProgress, ctx: { level: number; reputation?: number }): LoadoutSlot[] {
  const eq = p.equipped;
  const found = FOUND_WEAPONS.map((id, k): LoadoutSlot => {
    const def = WEAPONS[id], owned = (p.items[id] ?? 0) > 0;
    return { family: def.family, label: SLOT_LABEL[def.family], index: WEAPON_FAMILIES.length + k, state: owned ? (eq === id ? 'equipped' : 'owned') : 'locked', weapon: owned ? id : null, name: owned ? def.name : null, tier: owned ? 1 : 0, sources: [] };
  });
  return [...WEAPON_FAMILIES.map((family, index): LoadoutSlot => {
    const tier = ownedTier(p, family);
    const weapon = tier > 0 ? weaponId(family, Math.min(4, tier) as WeaponTier) : null;
    const sources = tier > 0 ? [] : weaponSources(family, p, ctx);
    const state: SlotState = weapon ? (eq === weapon || (!eq && weapon === startingWeapon(p)) ? 'equipped' : 'owned') : sources.length > 0 ? 'empty' : 'locked';
    return { family, label: SLOT_LABEL[family], index, state, weapon, name: weapon ? WEAPONS[weapon]?.name ?? weapon : null, tier, sources };
  }), ...found];
}

/** What combat falls back to when nothing is equipped: the first owned weapon in slot order (matches CombatController.sync). */
export function startingWeapon(p: LandProgress): WeaponId | null {
  for (const f of WEAPON_FAMILIES) { const t = ownedTier(p, f); if (t > 0) return weaponId(f, Math.min(4, t) as WeaponTier); }
  return ownedFound(p)[0] ?? null;
}
