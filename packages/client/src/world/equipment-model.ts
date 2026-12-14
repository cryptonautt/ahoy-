// Pure view model for the equipment panel (no DOM): turns LandProgress + the currently equipped weapon into slot cards
// with their state, labels and the real ways to fill an empty slot. Ownership comes only from LandProgress; "how to get
// it" lines come only from merchant stock and quests that actually grant the weapon (shared/combat/loadout.ts).
import { WEAPONS, loadoutSlots, type LandProgress, type LoadoutSlot, type SlotSource, type SlotState, type WeaponId } from '@ahoy/shared';

export interface SlotCard {
  family: LoadoutSlot['family'];
  label: string;
  state: SlotState;
  badge: string;
  title: string;
  /** One line of weapon facts for owned slots. */
  detail: string;
  /** Explanation shown when an empty / locked slot is selected. */
  hint: string;
  sources: string[];
  /** Weapon to equip when the card is activated (owned, not yet equipped). */
  equip: WeaponId | null;
  weapon: WeaponId | null;
}

export const BADGE: Record<SlotState, string> = { equipped: 'Equipped', owned: 'Owned', empty: 'Empty', locked: 'Locked' };

const sourceLine = (s: SlotSource): string => {
  const base = s.kind === 'merchant' ? `Buy from ${s.label}, ${s.where}${s.price ? ` for ${s.price} gold` : ''}` : `Mission: ${s.label} (${s.where})`;
  return s.note ? `${base}. ${s.note}` : base;
};

/** `equippedNow` is the weapon the combat controller has out (the client's truth between server round-trips). */
export function slotCards(p: LandProgress, level: number, equippedNow: WeaponId | null): SlotCard[] {
  // Show the live selection even before the server echoes it into LandProgress.equipped.
  const view = equippedNow ? { ...p, equipped: equippedNow } : p;
  return loadoutSlots(view, { level }).map((s): SlotCard => {
    const w = s.weapon ? WEAPONS[s.weapon] : null;
    const detail = w ? (w.kind === 'ranged' ? `Tier ${s.tier} · ${w.damage} dmg · ${w.magazine} rounds` : `Tier ${s.tier} · ${w.damage} dmg · reach ${w.reach} m`) : '';
    const hint = s.state === 'empty'
      ? 'This slot is empty. Earn this weapon from a mission or buy it from a merchant:'
      : s.state === 'locked' ? (s.family === 'sword' ? 'No merchant sells this. Explore the islands: an old blade lies out there waiting.' : s.family === 'rifle' ? 'No merchant sells this. It comes with the captain.' : 'No mission or merchant offers this weapon yet. It will appear here once one does.') : '';
    return {
      family: s.family, label: s.label, state: s.state, badge: BADGE[s.state],
      title: s.name ?? 'Nothing equipped', detail, hint, sources: s.sources.map(sourceLine),
      equip: s.state === 'owned' ? s.weapon : null, weapon: s.weapon,
    };
  });
}
