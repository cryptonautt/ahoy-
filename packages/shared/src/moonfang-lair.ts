// Turtle Cove's boss lair: the cave 'crescent_bay.moonfang_den' (Moonfang's Den), where Fenrath the Moonfang waits in the boss arena at the back.
// The ids and the arena lookup are the contract between the cave (caves.ts), the boss encounter (server) and the boss's look (client).
import { caveById, type CaveDef } from './caves.js';

/** The island (Turtle Cove) the lair belongs to. */
export const MOONFANG_ISLAND_ID = 'crescent_bay';
/** The boss cave: caves.ts spec key 'moonfang_den' on that island. */
export const MOONFANG_CAVE_KEY = 'moonfang_den';
export const MOONFANG_CAVE_ID = `${MOONFANG_ISLAND_ID}.${MOONFANG_CAVE_KEY}`;
export const MOONFANG_ID = 'boss_moonfang';
export const MOONFANG_NAME = 'Fenrath, the Moonfang Warlord';
/** World flag set when he falls (he stays down for good). */
export const MOONFANG_DOWN_FLAG = 'flag_moonfang_down';

export const moonfangCave = (): CaveDef | undefined => caveById(MOONFANG_CAVE_ID);

/** The boss chamber in interior metres (centre and radius), or null if the cave has no arena. */
export function moonfangArena(): { cave: CaveDef; x: number; z: number; r: number } | null {
  const cave = moonfangCave();
  if (!cave?.arena) return null;
  return { cave, x: cave.arena.x, z: cave.arena.z, r: cave.arena.r };
}
