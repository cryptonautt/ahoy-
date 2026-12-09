// ALL voyage-loop numbers live here so they can be tuned in one place.
// Every value is a TUNABLE STARTING VALUE (not balanced against play-testing). Content/lines live in chain.ts.
export const VOYAGE = {
  champion: {
    /** Seconds until a defeated champion stands again (so other players / a retry can fight them). tunable starting value */
    respawnSec: 240,
    /** Leash radius (m): a champion drops a target farther than this from its post. tunable starting value */
    leashRadius: 30,
  },
  /** Per faction step. `hp` replaces the 'elite' archetype's 240; `gold` is the quest turn-in reward. */
  steps: {
    tide_reavers: { hp: 260, gold: 60 },   // tunable starting value
    ember_fleet: { hp: 300, gold: 80 },    // tunable starting value
    saltborn: { hp: 320, gold: 100 },      // tunable starting value
    stormcallers: { hp: 360, gold: 140 },  // tunable starting value
  },
  /** Reward for reaching the final destination with the assembled chart. tunable starting value */
  finalGold: 250,
  /** Radius (m) of the final destination zone. tunable starting value */
  finalZoneRadius: 20,
} as const;
