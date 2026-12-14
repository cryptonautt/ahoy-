// Where the local player is, as far as weapons are concerned. One pure function decides it for every input path
// (keyboard, mouse, touch button, HUD button), so there is a single rule instead of one per surface:
//   island / deck  -> weapons work (walking an island or cave, or walking the ship's deck off any post)
//   helm           -> steering the ship: the weapon button is hidden and attacks are refused
//   post           -> working another station (cannons, repairs, ammo crate): hands are busy
//   water          -> swimming / diving: no melee
// The server enforces the same rule (server/combat.ts canFight); this copy only decides what the UI shows.
import type { YouState } from '@ahoy/shared';

export type CombatStance = 'island' | 'deck' | 'helm' | 'post' | 'water' | 'none';

export function combatStance(you: Pick<YouState, 'station' | 'swimmer' | 'deck'> | null | undefined): CombatStance {
  if (!you) return 'none';
  if (you.swimmer) return you.swimmer.ashore ? 'island' : 'water';
  const d = you.deck;
  // Older servers send no deck data: you hold your station.
  if (!d) return you.station === 'helm' ? 'helm' : 'post';
  const walking = !d.atPost && d.spot === null && d.holeId === null && !d.loading && d.arriveIn <= 0;
  if (walking) return 'deck';
  return you.station === 'helm' && d.spot !== null ? 'helm' : 'post';
}

export const stanceCanFight = (s: CombatStance): boolean => s === 'island' || s === 'deck';

/** Short reason shown when an attack is refused or the button is greyed out. */
export function stanceNote(s: CombatStance): string | null {
  switch (s) {
    case 'helm': return 'Let go of the helm to fight';
    case 'post': return 'Leave your station to fight';
    case 'water': return 'No fighting in the water';
    default: return null;
  }
}
