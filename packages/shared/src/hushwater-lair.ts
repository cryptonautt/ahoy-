// Hushwater's boss lair: the waterfall cave 'sleepers_isle.echo_hollow', where Gorgath, the Killer Croc waits in the 34 m arena.
// The ids and the arena lookup are the contract between the cave (caves.ts), the boss encounter (server) and Gorgath's look (client).
import { caveById, type CaveDef } from './caves.js';
import { HUSHWATER_ID } from './hushwater.js';

export const HUSHWATER_ISLAND_ID = HUSHWATER_ID;
/** The waterfall cave: caves.ts spec key 'echo_hollow' on Sleeper's Isle. */
export const ECHO_HOLLOW_KEY = 'echo_hollow';
export const ECHO_HOLLOW_ID = `${HUSHWATER_ID}.${ECHO_HOLLOW_KEY}`;
export const KILLER_CROC_ID = 'boss_killer_croc';
export const KILLER_CROC_NAME = 'Gorgath, the Killer Croc';

export const echoHollow = (): CaveDef | undefined => caveById(ECHO_HOLLOW_ID);

/** The boss chamber in interior metres (centre and radius), or null if the cave has no arena. */
export function echoArena(): { cave: CaveDef; x: number; z: number; r: number } | null {
  const cave = echoHollow();
  if (!cave?.arena) return null;
  return { cave, x: cave.arena.x, z: cave.arena.z, r: cave.arena.r };
}
