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
  /** Radius (m) around the starter rudder-pin dive object at Sleeper's Isle that stays diveable without the charm,
   *  so the existing Brannock quest keeps working. tunable starting value */
  starterDiveFreeRadiusM: 30,
  /** Storm wall: a disc of storm around Lone Palm that ships cannot cross without the Stormcaller's sail. */
  stormWall: {
    /** Switched off for testing: Lone Palm is open to every ship. Set true to bring the storm wall back. */
    enabled: false,
    /** Metres of storm beyond the island's own radius. tunable starting value */
    padM: 150,
    /** Seconds between "the storm turns you back" notices per player. tunable starting value */
    noticeCooldownSec: 8,
    /** Speed multiplier applied to a ship that hits the wall (0 = dead stop). tunable starting value */
    hitSpeedMult: 0.25,
  },
  /** Boarding route past a champion: NPC ships seized while a chain step is active. tunable starting value */
  boarding: { prizesNeeded: 3 },
  /** Rumour Rock fallen-rock barrier: radius (m) of the solid circle around the gate while it is unbroken.
   *  Must stay under the gate interact range (3.2 m) so players can still reach the prompt. tunable starting value */
  barrier: { blockRadiusM: 2.6 },
  /** One-off caches behind gear-locked gates (granted once per player). */
  caches: {
    saltCave: { gold: 60 },     // tunable starting value
    rumourBarrier: { gold: 90 } // tunable starting value
  },
  /** Fishing economy. All prices are gold before the merchant's MERCHANT_SELL_MULT. */
  fishing: {
    rodPrice: 40,            // tunable starting value
    baitPrice: 3,            // tunable starting value
    baitStock: 40,           // units the tackle stall restocks to. tunable starting value
    baitStackMax: 30,        // tunable starting value
    castCooldownSec: 4,      // seconds between casts per player. tunable starting value
    spotReachM: 3.5,         // how close to a fishing rack you must stand. tunable starting value
    nothingWeight: 25,       // weight of "no bite" against the fish weights below. tunable starting value
    /** 4 fish types (brief: 3-5). `sell` is base gold; `weight` is relative bite chance. All tunable starting values. */
    fish: [
      { id: 'fish_sprat', name: 'Silver Sprat', sell: 3, weight: 45 },
      { id: 'fish_mackerel', name: 'Reef Mackerel', sell: 6, weight: 30 },
      { id: 'fish_snapper', name: 'Red Snapper', sell: 11, weight: 15 },
      { id: 'fish_gilded_eel', name: 'Gilded Eel', sell: 24, weight: 5 },
    ],
  },
  /** Bind point (home port) at island lighthouses. */
  bind: {
    reachM: 4,            // how close to the lighthouse you must stand to set it. tunable starting value
    launchOutM: 100,      // metres of open sea between the island's shore and a bound launch. tunable starting value
  },
  /** Shipwright side quest (hull plating). */
  shipwright: {
    supplyItem: 'driftwood',   // what the Wright wants delivered (a Saltborn Cay gatherable). tunable starting value
    supplyQty: 6,              // tunable starting value
    readyAfterDays: 1,         // "ready by tomorrow": days of the player's voyage clock after the delivery. tunable starting value
    hullBonusFrac: 0.15,       // permanent +15% max hull on every ship you launch. tunable starting value
  },
  /** Tavern rest: skips your own voyage clock forward. */
  rest: {
    price: 15,                 // gold per night. tunable starting value
    days: 1,                   // days skipped per rest. tunable starting value
    reachM: 3.5,               // how close to the tavern door you must stand. tunable starting value
  },
  /** Reward for reaching the final destination with the assembled chart. tunable starting value */
  finalGold: 250,
  /** Radius (m) of the final destination zone. tunable starting value */
  finalZoneRadius: 20,
} as const;
