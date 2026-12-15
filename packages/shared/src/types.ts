// AHOY shared domain types. CONTRACT FILE — do not edit without the lead's approval.
//
// Coordinate convention (used by server sim AND client renderer):
//   - World plane is X/Z, +Y is up. Units are meters. Sea level is y = 0.
//   - `heading` is radians. Forward vector = (sin(heading), 0, cos(heading)).
//     In Three.js, `object.rotation.y = heading` makes a model built facing +Z point forward.
//   - Starboard (right) = (-cos(heading), 0, sin(heading)); port (left) = (cos(heading), 0, -sin(heading)).
//     Helpers: forwardVec / starboardVec / portVec in rules/index.ts. Steer +1 turns to starboard (heading decreases).
//   - Time is seconds (number). Server timestamps are ms since epoch.

export type FactionId = 'tide_reavers' | 'ember_fleet' | 'saltborn' | 'stormcallers';
export const FACTION_IDS: FactionId[] = ['tide_reavers', 'ember_fleet', 'saltborn', 'stormcallers'];

export type ShipClassId = 'light_skiff' | 'coastal_cutter' | 'storm_brig' | 'iron_frigate' | 'sovereign';
/** Progression order (GDD §4.2). Crafting must follow this order. */
export const SHIP_CLASS_ORDER: ShipClassId[] = ['light_skiff', 'coastal_cutter', 'storm_brig', 'iron_frigate', 'sovereign'];

/** Crew stations (GDD §2.3, §5, §6). A player occupies exactly one station while aboard. */
export type Station = 'helm' | 'cannons' | 'repair' | 'bail' | 'fishing';
export const STATIONS: Station[] = ['helm', 'cannons', 'repair', 'bail', 'fishing'];

/** Which battery is being fired. Port = left, starboard = right, bow = forward chaser gun. */
export type FireSide = 'port' | 'starboard' | 'bow';

/** Sail setting. 0 = anchored/furled, 3 = full sail, 5 = Speed 5 (top tier, balance.ts SAIL_SPEED_FACTOR). */
export type SailLevel = 0 | 1 | 2 | 3 | 4 | 5;

/** Cargo item kinds carried in a ship's hold. */
export type CargoKind = 'fish' | 'materials' | 'trade_goods' | 'treasure';
export const CARGO_KINDS: CargoKind[] = ['fish', 'materials', 'trade_goods', 'treasure'];
export type Cargo = Record<CargoKind, number>;

/** Things a merchant sells (GDD §8.3). */
export type MerchantItem = 'ammo' | 'food' | 'materials' | 'repair_kit';

export interface Vec2 { x: number; z: number }

/** v4: which side of the hull. Ship-body-local +X is port (see client ships.ts). */
export type HullSide = 'port' | 'starboard';

export interface Hole {
  id: number;
  /** 0..1 — how fast water comes in through this hole. Patching reduces to 0 then removes it. */
  severity: number;
  /** v4 (Ship spec §6): side of the hull the hole is on. */
  side: HullSide;
  /** v4: position along the keel as a fraction of hull length: -0.5 = stern … 0 = midships … +0.5 = bow. */
  along: number;
  /** v4: height on the hull side: 0 = at the waterline … 1 = at the gunwale. Hull breaches use 0. */
  height: number;
}

export interface CrewMember {
  playerId: string;
  name: string;
  station: Station;
  isCaptain: boolean;
  /** v4 Phase C: false while this human holds NO spot (walking the deck, or loading at the ammo crate) — `station` then
   *  stays their LAST claim. Absent or true = holds a spot at `station` (at post, or quick-travelling there).
   *  HUD occupancy counts only crew with atPost !== false. */
  atPost?: boolean;
  /** v4 Phase C: spot index held at `station` (spotsFor order, < STATION_SPOTS). Absent at a patch point / walking. */
  spot?: number;
}

/** Public ship info — visible to everyone (sent for every ship in the snapshot). */
/** Player skills (GDD §10.3). Values in PlayerProfile.skills are accumulated XP; use rules/progression.ts for levels. */
export type SkillId = 'sailing' | 'gunnery' | 'boarding' | 'fishing' | 'repair';
export const SKILL_IDS: SkillId[] = ['sailing', 'gunnery', 'boarding', 'fishing', 'repair'];

/** Stations NPC crew can be assigned to (GDD §12). NPCs never take the helm. */
export type NpcStation = Exclude<Station, 'helm'>;
export const NPC_STATIONS: NpcStation[] = ['cannons', 'repair', 'bail', 'fishing'];

/** Temporary sabotage visible on a ship (GDD §6.2). Mirrors rules/boarding.ts SabotageEffect. */
export interface SabotagePublic { id: string; kind: 'mast' | 'cannons' | 'helm' | 'slow' | 'disable_battery' | 'flood'; side?: FireSide; remainingSec: number }

/** A player in the water or aboard an enemy ship (GDD §6.2). */
export interface SwimmerPublic {
  playerId: string;
  name: string;
  faction: FactionId;
  x: number; z: number;
  phase: 'swimming' | 'climbing' | 'boarding';
  hp: number; maxHp: number;
  /** Ship being climbed/boarded, if any. */
  targetShipId: string | null;
  homeShipId: string;
  /** Seconds left to finish climbing (only meaningful while phase === 'climbing'; 0 otherwise). */
  climbRemainingSec: number;
  /** Packed Appearance of the swimmer. */
  look: number;
  /** Standing on an island's dry land (walking, not swimming). Absent = false. */
  ashore?: boolean;
  /** Running stamina 0..1 (only while ashore; see stamina.ts). Absent = not on foot. */
  stamina?: number;
  /** Winded: out of breath, forced to walk until stamina recovers (absent = false). */
  winded?: boolean;
  /** Diving under the surface, and how deep (m). Absent = at the surface. */
  diving?: boolean;
  depth?: number;
  /** Spec §1: the shark hunting this swimmer, if any (rules/shark.ts sharkPose places it relative to the swimmer). */
  shark?: { stage: 'circling' | 'attack'; sec: number; seed: number };
}

// ───────── v3: Characters (GDD §2.3 captain & crew, §12 NPC crew, §8.1 merchants, §17.1 cosmetics) ─────────
/**
 * Character appearance. On the wire it is PACKED into one integer (`look`) — see characters.ts encodeAppearance/decodeAppearance.
 * Every field is a small index into the option lists in characters.ts (APPEARANCE_OPTIONS).
 */
export interface Appearance {
  skin: number;       // index into SKIN_TONES
  hair: number;       // index into HAIR_COLORS
  hat: number;        // index into HAT_STYLES ('tricorn' | 'bicorne' | 'bandana' | 'cap' | 'none')
  beard: number;      // index into BEARD_STYLES
  coat: number;       // index into COAT_STYLES ('longcoat' | 'vest' | 'shirt')
  accent: number;     // index into ACCENT_COLORS (sash/trim; faction color is applied separately)
  eyepatch: number;   // 0 | 1
  build: number;      // index into BUILDS ('lean' | 'average' | 'broad')
  /** Which captain model you play (index into CAPTAIN_MODELS): 0 = the sea captain you dress above, 1 = the Axe Captain, a finished model with his own look. Absent = 0. */
  captain?: number;
}
/** Who a figure is, for outfit/role styling. */
export type CharacterRole = 'captain' | 'crew' | 'npc_sailor' | 'merchant' | 'smuggler';

/** A figure standing on a ship's deck (public, sent for every ship in interest range). Overboard players are NOT listed. */
export interface CrewPublic {
  /** Player id for humans; for NPC sailors a stable id like `${shipId}:npc:3` (names are derived client-side via npcName(id)). */
  id: string;
  /** Human display name; omitted for NPCs (use npcName(id)). */
  name?: string;
  /** 'idle' = an NPC sailor with no assignment (stands about on deck). */
  station: Station | 'idle';
  isCaptain: boolean;
  isNpc: boolean;
  /** Packed Appearance (encodeAppearance). */
  look: number;
  /** v4 Phase C: humans holding a fixed anchor: index into spotsFor(layout, station) (< STATION_SPOTS). Also sent
   *  while quick-travelling to it (with `pos`). */
  spot?: number;
  /** v4 Phase C: humans NOT standing on a fixed anchor (walking, quick-travelling, at a patch point, at the ammo
   *  crate). Walking / loading humans are listed with station 'idle'. Absent = place the figure at its anchor. */
  pos?: DeckPos;
}

/** v4 Phase C: ship-body-local deck pose [x (+port), z (+bow), yaw (rotation.y, 0 = facing the bow)], rounded 0.05 m / 0.05 rad. */
export type DeckPos = [number, number, number];

export interface ShipPublic {
  shipDesign?: import('./ship-designs.js').ShipDesignId;
  id: string;
  name: string;              // e.g. "Captain Rook's Light Skiff"
  faction: FactionId | 'npc';
  shipClass: ShipClassId;
  x: number; z: number; heading: number;
  speed: number;             // m/s, signed forward speed
  hullHealth: number;
  maxHullHealth: number;
  /** Spec §4: whether this ship's NPC gunners fire automatically (captain's toggle). Absent on old servers = on. */
  autoFire?: boolean;
  /** 0..1 how flooded. 1 = sunk. Renderer sinks the hull visually by this. */
  waterLevel: number;
  sail: SailLevel;
  sinking: boolean;          // true once sunk; ship is removed a few seconds later
  crewCount: number;
  isNpc: boolean;
  /** Active temporary sabotage effects on this ship (visible to all). */
  sabotage: SabotagePublic[];
  /** Figures on deck: human crew aboard (not overboard) at their stations, plus every NPC sailor (assigned station or 'idle').
   *  Crews of NPC smugglers and merchants are NOT listed — the client generates those figures deterministically. */
  crew: CrewPublic[];
  /** v4 (Ship spec §6.1): hull holes are PUBLIC — every ship sees them on the hull, crew also sees them from inside. */
  holes: Hole[];
  /** v4 (Ship spec §6.1): 0..1 torn sails from cannon hits. Slows the ship (SAIL_DAMAGE); repaired after holes. */
  sailDamage: number;
  /** NPC smugglers only (absent on player ships and old servers): 'calm' = unaware, 'alert' = has spotted or suspects a
   *  threat (fighting, evading a swimmer, alarm raised), 'fleeing' = running from a stronger ship. */
  alert?: 'calm' | 'alert' | 'fleeing';
  /** Perfect-centre SABOTAGE: this ship is being seized by a boarding party (rules/seize.ts). Absent otherwise. */
  seize?: SeizePublic;
  /** Moored (or mooring) alongside an island pier (docking.ts): the island, the side of the pier and whether it has arrived. */
  docked?: { islandId: string; side: 1 | -1; moored: boolean };
}

/** A boarding party is taking this ship (set on the TARGET ship while the seize sequence runs). Every client turns it
 *  into the same choreography (rules/seize.ts timings + a deterministic seed), so no per-figure traffic is needed. */
export interface SeizePublic {
  /** Seconds since the sequence began (server clock at snapshot time). */
  sec: number;
  /** Length of the approach stage (s): the boarder's ship gliding alongside. Later stages have fixed lengths. */
  approachSec: number;
  /** 0..1 choreography seed (who duels whom, when defenders fall). */
  seed: number;
  byPlayerId: string;
  /** The boarder's own ship (moves alongside during the approach). */
  homeShipId: string;
  /** Which side of the target the home ship berths on: 1 = starboard (+x local), -1 = port. */
  side: 1 | -1;
  /** Boarding party: the player plus this many of their crew; and the enemy crew they fight. */
  allies: number;
  defenders: number;
  /** Packed look of the boarding player (their figure leads the party). */
  look: number;
}

/** A ship taken with a perfect-centre SABOTAGE, waiting to be sold to a merchant (PlayerProfile.prizeShips). */
export interface PrizeShip {
  id: string;
  shipClass: ShipClassId;
  name: string;
  /** ms epoch. */
  capturedAt: number;
  /** The merchant's offer in gold, rolled once at capture time from the class range (rules/seize.ts PRIZE_VALUE). */
  offer: number;
}

/** Private ship info — only sent to players aboard that ship (GDD §5: captain & crew can see Hunger + Health). */
export interface ShipPrivate {
  id: string;
  ammo: number;
  maxAmmo: number;
  food: number;              // food units in stores (eaten automatically to reduce hunger)
  hunger: number;            // 0..100
  holes: Hole[];
  cargo: Cargo;
  cargoUsed: number;
  cargoCapacity: number;
  purse: number;             // unbanked Gold Coins earned this voyage (lost mostly on sinking)
  crew: CrewMember[];
  crewCapacity: number;
  reload: Record<FireSide, number>; // seconds until each battery can fire again (0 = ready)
  /** NPC crew aboard (GDD §12): total hired and how many are assigned to each station. Unassigned = idle. */
  npcCrew: number;
  npcAssignments: Record<NpcStation, number>;
  /** v4 Phase C: ready rounds at the guns (AMMO_RACK); `ammo` is then the magazine. Absent = no rack (NPC ships, or
   *  AMMO_RACK.enabled is false). Out of ammo = ammo + rack = 0. */
  rack?: number;
  rackMax?: number;
  /** Spec §2 (ship repair): repair kits stored aboard (bought from merchants; no longer used up on purchase).
   *  Materials for repairs are `cargo.materials`. */
  repairKits?: number;
  /** Spec §2: hull repair in progress (null = none). `endsIn` seconds until it completes; `hull` = health it will add. */
  repairing?: { kind: RepairKind; endsIn: number; hull: number } | null;
}

/** Spec §2: hull repair options (costs and effects in balance.ts REPAIR). */
export type RepairKind = 'patch' | 'overhaul';

/** What a boarder learns by inspecting an enemy ship (GDD §6.2: inspect hunger and health). */
/** `at` is server time in ms since epoch (compare with SnapshotMessage.serverTime). */
export interface InspectResult { shipId: string; hunger: number; hullHealth: number; maxHullHealth: number; waterLevel: number; cargo: Cargo; at: number }

export type EntityKind = 'merchant' | 'chest' | 'wreck' | 'extraction' | 'harbor';

export interface MerchantPublic {
  id: string; x: number; z: number; heading: number;
  /** Seconds until it relocates. */
  relocatesIn: number;
}

export interface ChestPublic { id: string; x: number; z: number; value: number; despawnIn: number }

export interface WreckPublic { id: string; x: number; z: number; remaining: number /* 0..1 loot left */ }

export interface ExtractionPublic { id: string; x: number; z: number; radius: number; expiresIn: number }

export interface HarborPublic { faction: FactionId; x: number; z: number; radius: number }

export interface ProjectilePublic { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }

/** Persistent-for-the-war player profile (GDD §10, §19.5). Lives on the server. */
export interface PlayerProfile {
  id: string;
  name: string;
  faction: FactionId | null;
  gold: number;              // banked Gold Coins (temporary war currency)
  seaShards: number;         // long-term currency (war-end conversion; displayed only in slice)
  materials: number;         // banked crafting materials
  ownedShips: ShipClassId[]; // always includes 'light_skiff'
  ammoPacks: number;         // packs bought in lobby, consumed on next launch
  reputation: number;
  /** Total XP this war (player level derives from it — rules/progression.ts). Resets each war (§11.2). */
  xp: number;
  /** Per-skill XP this war (§10.3). Resets each war. */
  skills: Record<SkillId, number>;
  /** Registered account name, or null for a guest (token-only) profile. Permanent. */
  account: string | null;
  /** Finished the tutorial voyage (§16.2). Permanent. */
  tutorialDone: boolean;
  /** Your captain's look (packed Appearance). Permanent across wars (cosmetic, §17.1). */
  look: number;
  stats: { voyages: number; extractions: number; sinks: number; shipsSunk: number; goldEarned: number };
  /** Ships seized with a perfect-centre SABOTAGE, sellable to any merchant at sea. Reset each war (like gold).
   *  Optional: older servers / saves lack it. */
  prizeShips?: PrizeShip[];
  /** Campaign "The Drowned Crown" progress. Permanent (survives wars). Optional: older saves lack it. */
  campaign?: import('./campaign.js').CampaignProgress;
}

export interface FactionScore { faction: FactionId; score: number; players: number }

export interface WarInfo {
  warNumber: number;
  endsAt: number;            // ms epoch
  scores: FactionScore[];
  /** Shared prize pool in Gold Coins (§11.4). */
  prizePool: number;
  /** Past wars, newest first (may be truncated). */
  history: WarHistoryEntry[];
}

export interface WarHistoryEntry { warNumber: number; endedAt: number; ranking: FactionScore[]; prizes: Record<FactionId, number> }

/** Summary of a voyage's end, shown to the player in the lobby. */
export interface VoyageResult {
  outcome: 'extracted' | 'sunk' | 'abandoned' | 'captured';
  goldBanked: number;
  materialsBanked: number;
  cargoLostValue: number;
  durationSec: number;
  /** Extracted voyages: the ship class and its SHIP_REWARD_MULT, and this player's share of the ship-size bonus
   *  (already included in goldBanked). */
  shipClass?: ShipClassId;
  rewardMult?: number;
  bonusGold?: number;
  /** Set when this voyage was a campaign stage run. */
  stage?: import('./campaign.js').StageResult;
}

export function emptyCargo(): Cargo {
  return { fish: 0, materials: 0, trade_goods: 0, treasure: 0 };
}
