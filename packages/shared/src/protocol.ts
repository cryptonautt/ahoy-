// AHOY network protocol. CONTRACT FILE — do not edit without the lead's approval.
// Transport: a single WebSocket per client, JSON text frames, one message per frame.
// The server is authoritative (GDD §19.3–19.4): clients send INTENT only, never results.

import type {
  ChestPublic, ExtractionPublic, FactionId, FireSide, HarborPublic, MerchantItem, MerchantPublic,
  PlayerProfile, ProjectilePublic, SailLevel, ShipClassId, ShipPrivate, ShipPublic, Station,
  VoyageResult, WarInfo, WreckPublic, CargoKind, InspectResult, NpcStation, SwimmerPublic, FactionScore, SabotagePublic, SkillId,
  DeckPos,
} from './types.js';
import type { BoardingAction } from './rules/boarding.js';
import type { HeistZone } from './rules/heist.js';
import type { WarSummary } from './rules/war.js';

export const PROTOCOL_VERSION = 2;
export const DEFAULT_SERVER_PORT = 8787;
/** Simulation ticks per second on the server. */
export const TICK_RATE = 20;
/** Snapshots sent per second to each client. */
export const SNAPSHOT_RATE = 10;

// ───────────────────────── Client → Server ─────────────────────────

export type ClientMessage =
  | import('./quests/protocol.js').QuestC2S
  | import('./combat/protocol.js').CombatIntent
  | import('./islands-mod/protocol.js').IslandsClientMsg
  | import('./islands-mod/protocol.js').IslandsGateMsg
  | import('./islands-mod/protocol.js').IslandsFishMsg
  | import('./islands-mod/protocol.js').IslandsBindMsg
  | import('./islands-mod/protocol.js').IslandsRestMsg
  /** First message after connecting. `token` lets a returning player reclaim their profile. */
  | { t: 'hello'; v: number; name: string; token?: string }
  /** Lobby: choose faction for this war (only allowed while faction is null — GDD §3.5). */
  | { t: 'choose_faction'; faction: FactionId }
  /** Lobby: buy ammo packs with banked gold (GDD §9.1). */
  | { t: 'buy_ammo_pack'; count: number }
  /** Lobby: craft the next ship in progression order (GDD §4.2/4.4). */
  | { t: 'craft_ship'; shipClass: ShipClassId }
  /** Lobby: launch a voyage as captain of one of your owned ships. `npcCrew` NPC sailors are hired with banked gold
   *  (NPC_CREW.hireCost each, at most crewCapacity - 1) — GDD §12. */
  | { t: 'launch'; shipClass: ShipClassId; npcCrew?: number; shipDesign?: import('./ship-designs.js').ShipDesignId;
      /** Campaign: launch this stage (1–10) instead of a free voyage. Must be unlocked. */ stage?: number }
  /** Lobby: create an account for this profile (name 3–20 chars [A-Za-z0-9_], password 8–128 chars). */
  | { t: 'register'; username: string; password: string }
  /** Lobby: log into an existing account from any device. On success the server sends a fresh `welcome`. */
  | { t: 'login'; username: string; password: string }
  /** Lobby: mark the tutorial as finished (or skipped). */
  | { t: 'tutorial_done' }
  /** Lobby: change your captain's appearance (packed Appearance; server validates with isValidLook). */
  | { t: 'set_appearance'; look: number }
  /** Lobby: after clearing the final stage, choose the ending (keep or sink the Crown). */
  | { t: 'campaign_ending'; choice: import('./campaign.js').CampaignEnding }
  /** Lobby: join an allied ship at sea as crew (GDD §13.1). */
  | { t: 'join_crew'; shipId: string }
  /** At sea: continuous control input. Sent at ~10–20 Hz while at sea, or on change. Only the helm station's input moves the ship. */
  | { t: 'input'; seq: number; steer: number /* -1 (port/left) .. 1 (starboard/right) */; sail: SailLevel }
  /** At sea: fire a battery. Allowed from 'helm' (captain guns) or 'cannons' station. */
  | { t: 'fire'; side: FireSide; aimPitch?: number /* radians, optional elevation 0..0.35 */ }
  /** At sea: move yourself to a station aboard your ship. Captain may leave the helm (ship keeps sail, steer resets to 0).
   *  v4 Phase C: without `spot`/`holeId` = quick-travel (keys 1–5): the server picks the free spot nearest to you and work
   *  starts after the walk (distance ÷ DECK.walkSpeed, ≤ DECK.travelCapSec; see YouState.deck.arriveIn).
   *  With `spot` (index into spotsFor(layout, station)) or `holeId` (repair at that hole's patch point) = a physical claim:
   *  valid within claimTolFor(class) of the anchor, refused with station_full when taken, `error` when too far / bad. */
  | { t: 'set_station'; station: Station; spot?: number; holeId?: number }
  /** At sea, captain only: assign idle NPC crew to a station (sets the absolute count for that station). */
  | { t: 'assign_npc'; station: NpcStation; count: number }
  /** At sea: jump overboard to swim (GDD §6.2). You stay a crew member of your home ship. */
  | { t: 'jump_overboard' }
  /** While swimming: desired swim direction (world X/Z, any length; zero = tread water). Send on change and ~10 Hz. */
  | { t: 'swim'; dx: number; dz: number }
  /** Captain, at sea, near an island pier: moor alongside it (on) or cast off (off). See docking.ts. */
  | { t: 'dock'; on: boolean }
  /** While swimming (not ashore): dive under the surface (on) or come back up (off). Diving uses breath; see DIVE. */
  | { t: 'dive'; on: boolean }
  /** While swimming within reach of an enemy hull: start climbing aboard. */
  | { t: 'climb' }
  /** While aboard an enemy ship: perform/continue a timed boarding action (null = stop). */
  | { t: 'board_action'; action: BoardingAction | null }
  /** While swimming or boarding: head back to your home ship (or any allied ship you reach). */
  | { t: 'return_to_ship' }
  /** Stop the automatic walk/swim back to the ship started by return_to_ship. */
  | { t: 'cancel_return' }
  /** Spec §3: while swimming within reach of an eligible enemy hull, start the SABOTAGE timing mini-game. */
  | { t: 'heist_start' }
  /** Spec §3: stop the SABOTAGE pointer. `elapsedMs` is the client's time since the attempt began (as shown); the
   *  server only accepts it within HEIST.maxLagMs below its own clock. */
  | { t: 'heist_stop'; elapsedMs: number | null }
  /** At sea, aboard and within MERCHANT_TRADE_RADIUS of a merchant: sell a ship you seized (PlayerProfile.prizeShips)
   *  for its stored offer. The gold goes to your ship's purse; the prize is removed first (it can be sold only once). */
  | { t: 'sell_prize'; merchantId: string; prizeId: string }
  /** At sea: trade with a merchant you are within MERCHANT_TRADE_RADIUS of (GDD §8.3). */
  | { t: 'trade'; merchantId: string; op: 'buy'; item: MerchantItem; qty: number }
  | { t: 'trade'; merchantId: string; op: 'sell'; item: CargoKind; qty: number }
  /** At sea: bank cargo while inside your faction harbor or an extraction zone (GDD §7). Ends the voyage for the whole crew. */
  | { t: 'extract' }
  /** At sea: leave the voyage. Captain abandoning counts as sinking for cargo purposes. */
  | { t: 'abandon' }
  | { t: 'chat'; channel: 'crew' | 'faction' | 'all'; text: string }
  | { t: 'ping'; now: number }
  /** v4 Phase C, on board: your walking position (ship-local, metres / radians), ≤ DECK.posHz while moving, once on stop.
   *  Ignored while you hold a spot. Rejected positions (out of the deck box, too fast) bump YouState.deck.corr. */
  | { t: 'deck_pos'; x: number; z: number; yaw: number }
  /** v4 Phase C, on board: step off your post (or cancel a quick-travel) and walk. `x/z` = where your body is now
   *  (accepted within claimTol of the server's point, else the server point wins and corr bumps). */
  | { t: 'leave_station'; x?: number; z?: number }
  /** v4 Phase C, on board: hold / release an interactable. Only the ammo crate is server-side (AMMO_RACK). */
  | { t: 'interact'; target: 'ammo_crate'; on: boolean }
  /** Spec §2: start a hull repair on your ship using stored materials / repair kits (REPAIR in balance.ts). */
  | { t: 'repair_hull'; kind: import('./types.js').RepairKind }
  /** Spec §4: turn your ship's NPC auto-shooting on or off (any crew member aboard; takes effect immediately). */
  | { t: 'set_auto_fire'; on: boolean }
  /** Sea-to-land flow (land-protocol.ts): disembark / reboard / sprint. */
  | import('./land-protocol.js').LandC2S;

// ───────────────────────── Server → Client ─────────────────────────

export type GameEvent =
  | { e: 'cannon_fired'; shipId: string; side: FireSide; x: number; z: number }
  | { e: 'splash'; x: number; z: number }
  /** v4: `holeId` = the hole this hit opened (look it up in ShipPublic.holes); `sailTorn` = the hit also tore the sails. */
  | { e: 'hit'; shipId: string; x: number; z: number; damage: number; holeId?: number; sailTorn?: boolean }
  | { e: 'ship_sunk'; shipId: string; x: number; z: number; byShipId?: string }
  | { e: 'chest_spawned'; chestId: string; x: number; z: number; value: number }
  | { e: 'chest_collected'; chestId: string; shipId: string }
  | { e: 'fish_caught'; shipId: string; kind: CargoKind; amount: number }
  | { e: 'merchant_relocated'; merchantId: string; x: number; z: number }
  | { e: 'extracted'; shipId: string }
  | { e: 'out_of_ammo'; shipId: string }
  | { e: 'jumped'; playerId: string; shipId: string; x: number; z: number }
  | { e: 'boarded'; playerId: string; shipId: string }
  | { e: 'sabotage_planted'; shipId: string; kind: SabotagePublic['kind']; byPlayerId: string }
  | { e: 'sabotage_cleared'; shipId: string; effectId: string }
  | { e: 'cargo_stolen'; fromShipId: string; byPlayerId: string; kind: CargoKind; amount: number }
  | { e: 'swimmer_hit'; playerId: string; x: number; z: number; damage: number }
  /** A walker crossed between an island and a cave interior (the client fades the screen). */
  | { e: 'cave_pass'; playerId: string; cave: string; inside: boolean }
  | { e: 'swimmer_died'; playerId: string; x: number; z: number; cause?: 'shark' }
  /** Spec §1: a shark fin is circling this swimmer (sent once per swim when the warning starts). */
  | { e: 'shark_warning'; playerId: string; x: number; z: number }
  /** Spec §1: a shark bite landed on this swimmer. */
  | { e: 'shark_bite'; playerId: string; x: number; z: number; damage: number }
  /** Spec §3: a SABOTAGE attempt by a swimmer was judged. On success, what was stolen (carried until back aboard). */
  | { e: 'heist_result'; playerId: string; shipId: string; ok: boolean; zone: HeistZone; pointer: number; stolen?: Partial<Record<CargoKind, number>>; gold?: number; value?: number; reason?: 'timeout' | 'cancelled'
      /** The stop hit the exact centre of the green zone (rules/heist.ts heistIsPerfect). */
      perfect?: boolean;
      /** A perfect stop started a seize sequence (nothing is stolen now; see seize_done). */
      seize?: boolean;
      /** Why a perfect stop could not seize the ship (it became an ordinary theft), e.g. a player-crewed hull. */
      note?: string }
  /** Perfect-centre SABOTAGE: a boarding party started to take `shipId` (ShipPublic.seize drives the animation). */
  | { e: 'seize_start'; playerId: string; shipId: string; homeShipId: string }
  /** The seize sequence ended. ok: the ship was taken — its cargo and gold went into `homeShipId`'s hold and purse
   *  (overflow beyond the hold is paid into the purse at harbor value), and `prize` was added to the player's
   *  prize ships. !ok: it was called off (the ship was lost) and nothing changed hands. */
  | { e: 'seize_done'; playerId: string; shipId: string; homeShipId: string; ok: boolean; shipClass: ShipClassId; name: string;
      cargo?: Partial<Record<CargoKind, number>>; gold?: number; prize?: import('./types.js').PrizeShip }
  /** Spec §3: a failed SABOTAGE attempt alerted this ship's crew. */
  | { e: 'heist_alert'; shipId: string; byPlayerId: string; x: number; z: number }
  | { e: 'returned_aboard'; playerId: string; shipId: string }
  | { e: 'level_up'; playerId: string; skill: SkillId | null; level: number }
  /** v4 (spec §5.1): set_station / assign_npc refused or capped because every spot of that station is taken. `playerId` = who asked (the captain for assign_npc). */
  | { e: 'station_full'; shipId: string; playerId: string; station: Station }
  /** NPC behaviour: an NPC smuggler spotted this swimmer / climber / boarder (or a failed SABOTAGE tipped it off) and
   *  raised the alarm — it sails away from swimmers and its deck crew repels boarders. */
  | { e: 'npc_alarm'; shipId: string; playerId: string; cause: 'swimmer' | 'climber' | 'boarder' | 'heist' }
  /** NPC behaviour: an NPC smuggler judged this ship too strong (or itself too damaged) and is running from it. */
  | { e: 'npc_flee'; shipId: string; threatShipId: string };

export type ServerMessage =
  | import('./quests/protocol.js').QuestS2C
  | import('./combat/protocol.js').CombatResult
  | import('./combat/protocol.js').CombatEvent
  | import('./combat/protocol.js').StatusEvent
  | import('./islands-mod/protocol.js').IslandsServerMsg
  | import('./islands-mod/protocol.js').IslandsRuntimeS2C
  | import('./mod/wire.js').ModS2C
  | { t: 'welcome'; v: number; playerId: string; token: string; profile: PlayerProfile; war: WarInfo; harbors: HarborPublic[]; worldSize: number }
  | { t: 'profile'; profile: PlayerProfile }
  /** Campaign: your live stage progress (null = no stage running). Sent when it changes. */
  | { t: 'campaign_run'; run: import('./campaign.js').CampaignRunPublic | null }
  /** Campaign: a character speaks to you at sea (a hail). */
  /** Campaign: you completed an optional sub-mission (its gold is paid when the stage is cleared). */
  | { t: 'sub_done'; stage: number; id: string; text: string; gold: number }
  | { t: 'story'; who: import('./campaign.js').CastId; text: string; stage: number }
  /** Lobby info: allied ships at sea that have free crew slots. */
  | { t: 'lobby'; war: WarInfo; joinableShips: { shipId: string; name: string; shipClass: ShipClassId; crew: number; crewCapacity: number }[] }
  /** Sent when your voyage begins (you are now aboard shipId). */
  | { t: 'voyage_start'; shipId: string; station: Station }
  /** Sent when your voyage ends (extracted / sunk / abandoned). You are back in the lobby. */
  | { t: 'voyage_end'; result: VoyageResult; profile: PlayerProfile }
  /** World snapshot at SNAPSHOT_RATE while at sea. Interest-managed: `ships`, `projectiles`, `chests`, `swimmers`
   *  contain only entities near you. `merchants`, `wrecks`, `extractions` may be OMITTED when unchanged since your last
   *  snapshot — the client keeps the previous list (see client Store). */
  | SnapshotMessage
  /** Login/register outcome. On success a fresh `welcome` follows. */
  | { t: 'auth_result'; ok: boolean; message: string }
  /** The war ended (§11.2). Your profile has been reset; `summary` describes your conversion. `war` is the new war. */
  | { t: 'war_ended'; warNumber: number; ranking: FactionScore[]; prizes: Record<FactionId, number>; summary: WarSummary; war: WarInfo; profile: PlayerProfile }
  | { t: 'trade_result'; ok: boolean; message: string }
  | { t: 'chat'; channel: 'crew' | 'faction' | 'all'; from: string; text: string }
  | { t: 'error'; message: string }
  | { t: 'pong'; now: number; serverTime: number };

export interface YouState {
  shipId: string;
  station: Station;
  ship: ShipPrivate;
  nearMerchantId: string | null;
  inExtractZone: boolean;
  /** Present while you are overboard (swimming / climbing / boarding an enemy). */
  swimmer: (SwimmerPublic & {
    carried: Record<CargoKind, number>; actionKey: string | null; actionProgressSec: number; canClimb: boolean;
    /** Islands/diving: seconds of air left (DIVE.maxBreath when at the surface or ashore). */
    breath?: number;
    /** The island you are standing on or swimming right beside (its id), if any. */
    islandId?: string | null;
    /** Spec §1: seconds spent swimming this trip overboard (drives the shark timeline; see rules/shark.ts). */
    overboardSec?: number;
    /** Spec §3: stolen gold carried back to your ship (banked into its purse on return, dropped as a chest on death). */
    carriedGold?: number;
    /** Spec §3: the enemy ship you could SABOTAGE right now (show the button only when set). */
    heistTarget?: { shipId: string; shipClass: ShipClassId; difficulty: string } | null;
    /** Spec §3: why the nearest enemy hull can't be sabotaged right now (e.g. a retry countdown), if any. */
    heistBlocked?: string | null;
    /** Spec §3: your running SABOTAGE attempt: the meter and the server's elapsed time when this snapshot was built. */
    heist?: { shipId: string; periodSec: number; zoneCenter: number; zoneWidth: number; phase0: number; elapsedMs: number; difficulty: string } | null;
  }) | null;
  /** Docking: the nearest island pier and whether you can moor (absent when none is near). */
  dock?: import('./docking.js').DockInfo | null;
  /** Docking: the village market you can trade with while moored (same shape as a merchant's public info). */
  dockMarket?: import('./types.js').MerchantPublic | null;
  /** Latest inspection of an enemy ship you boarded (GDD §6.2). */
  inspected: InspectResult | null;
  /** v4 Phase C: your body on the deck. null while overboard (absent from older servers). */
  deck?: YouDeck | null;
}

/** v4 Phase C: YouState.deck. */
export interface YouDeck {
  /** True when you are working your station: holding a spot AND arrived (false while walking, travelling or loading). */
  atPost: boolean;
  /** Spot index held at `station` (also while travelling to it); null at a patch point or while walking. */
  spot: number | null;
  /** Patch point (hole id) you claimed, else null. */
  holeId: number | null;
  /** Server truth: last accepted position (interpolated along the route while quick-travelling). */
  pos: DeckPos;
  /** Bumps whenever the server rejected your deck_pos / leave_station point: snap your walker to `pos`. */
  corr: number;
  /** Seconds until a quick-travel arrives and work starts (0 = arrived). */
  arriveIn: number;
  /** Holding the ammo crate (AMMO_RACK). */
  loading: boolean;
}

export interface SnapshotMessage {
  t: 'snapshot';
  tick: number;
  serverTime: number;
  ships: ShipPublic[];
  projectiles: ProjectilePublic[];
  merchants?: MerchantPublic[];
  chests: ChestPublic[];
  wrecks?: WreckPublic[];
  extractions?: ExtractionPublic[];
  swimmers: SwimmerPublic[];
  /** Your private state (null if you are not part of a ship's crew). */
  you: YouState | null;
  events: GameEvent[];
  /** Echo of the last input seq processed for you. */
  ackSeq: number;
}

export function encode(msg: ClientMessage | ServerMessage): string {
  return JSON.stringify(msg);
}
