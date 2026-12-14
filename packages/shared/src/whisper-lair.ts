// Whisper Steps' boss lair: the summit cave where the Blackwing Empress waits. The ids and the arena lookup are the contract
// between the cave (caves.ts, built by the world side), the boss encounter (server) and the Empress's look (client).
import { caveById, type CaveDef } from './caves.js';

/** The island (Whisper Steps) the lair belongs to. */
export const WHISPER_ISLAND_ID = 'rumour_rock';
/** The summit cave: caves.ts spec key 'altar_cave' on that island. */
export const ALTAR_CAVE_KEY = 'altar_cave';
export const ALTAR_CAVE_ID = `${WHISPER_ISLAND_ID}.${ALTAR_CAVE_KEY}`;
export const EMPRESS_ID = 'boss_blackwing_empress';
export const EMPRESS_NAME = 'Mourniel, the Blackwing Empress';

/** The cave definition, or undefined until the cave exists. */
export const altarCave = (): CaveDef | undefined => caveById(ALTAR_CAVE_ID);

/** The boss chamber in world metres (interior coordinates, as everything in `CaveDef`): centre and radius of the arena. */
export function altarArena(): { cave: CaveDef; x: number; z: number; r: number } | null {
  const cave = altarCave();
  if (!cave?.arena) return null;
  return { cave, x: cave.arena.x, z: cave.arena.z, r: cave.arena.r };
}
