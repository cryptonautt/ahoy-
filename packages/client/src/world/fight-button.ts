// Pure label/action selection for the on-foot FIGHT button (no DOM, no THREE). One button whose face follows what the
// player owns and whether the weapon is out: nothing -> "Fight" (fists); sheathed weapon -> "Draw <weapon>"; drawn melee ->
// "Attack"; drawn gun -> "Fire". A second action ("Sheathe") puts a drawn weapon away; "Swap" cycles several weapons.
import { FISTS_ID, weaponDef, type WeaponId } from '@ahoy/shared';
import { keyHint } from '../state/controls';

/** Desktop key hints: the player's current keys (F attacks and X draws / sheathes by default; Settings > Controls). */
export const FIGHT_KEY_HINT = { get draw() { return keyHint('onfoot.draw'); }, get attack() { return keyHint('onfoot.attack'); } };

export interface FightState {
  /** Weapons usable right now (on foot, not at the helm / swimming / climbing, no dialogue or menu open). */
  live: boolean;
  /** Ids of the owned weapons (excluding the built-in fists). */
  owned: readonly WeaponId[];
  /** The weapon in use (an owned id, FISTS_ID when bare-handed, or null). */
  weapon: WeaponId | null;
  drawn: boolean;
}
export type FightAction = 'fists' | 'draw' | 'attack' | 'fire';
export interface FightView {
  visible: boolean;
  /** Text on the button. */
  label: string;
  /** What a tap does. */
  action: FightAction;
  /** A "Sheathe" button is offered (a weapon is drawn). */
  canSheathe: boolean;
  /** More than one weapon type is owned: a "Swap" button is offered. */
  canSwap: boolean;
}

/** Everyday name for the weapon family: "Draw sword", "Draw dagger", "Draw pistol". */
export function weaponNoun(id: WeaponId | null): string {
  const f = id ? weaponDef(id)?.family : undefined;
  return f === 'dagger' ? 'dagger' : f === 'deagle' ? 'pistol' : f === 'rifle' ? 'rifle' : 'sword';   // cutlass and the Old Rusty Sword read as "sword"
}

export function fightView(s: FightState): FightView {
  const hidden: FightView = { visible: false, label: 'Fight', action: 'fists', canSheathe: false, canSwap: false };
  if (!s.live) return hidden;
  const def = s.weapon ? weaponDef(s.weapon) : undefined;
  if (s.owned.length === 0 || !def || s.weapon === FISTS_ID) return { visible: true, label: 'Fight', action: 'fists', canSheathe: false, canSwap: false };
  const canSwap = s.owned.length > 1;
  if (!s.drawn) return { visible: true, label: `Draw ${weaponNoun(s.weapon)}`, action: 'draw', canSheathe: false, canSwap };
  return def.kind === 'ranged'
    ? { visible: true, label: 'Fire', action: 'fire', canSheathe: true, canSwap }
    : { visible: true, label: 'Attack', action: 'attack', canSheathe: true, canSwap };
}

/** Face text with the desktop key hint ("Draw sword [X]"), for the on-screen pill. */
export function fightLabelWithKey(v: FightView): string {
  return v.action === 'draw' ? `${v.label} [${FIGHT_KEY_HINT.draw}]` : `${v.label} [${FIGHT_KEY_HINT.attack}]`;
}
