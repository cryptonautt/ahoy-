// AHOY campaign: "The Drowned Crown". Ten stages, cleared one at a time. Pure data + pure helpers — the server
// (server/src/campaign.ts) judges objectives, the client (client/src/ui/campaign.ts) shows the storyboard.
//
// Structure: the CAPTAIN (the player) is the protagonist of the whole story and appears in every storyboard panel
// as themselves. Each stage SPOTLIGHTS one cast member, who briefs you, hails you at sea and closes the stage.
// Stages 1–9 spotlight the nine supporting characters; stage 10 spotlights the captain with the whole cast behind them.
// Every stage is built only from systems that already exist in the game.

import type { ShipClassId } from './types.js';

// ───────── Cast ─────────

/** Ids match docs/character-references/<id>.png (the captain is the player, shown with their own look). */
export type CastId =
  | 'captain' | 'fisher-deckhand' | 'harbor-quartermaster' | 'merchant-captain' | 'tavern-guide' | 'shipwright-repair-master'
  | 'ember-fleet-gunner' | 'saltborn-marauder' | 'tide-reaver-boarder' | 'stormcaller-saboteur';

export interface CastMember {
  id: CastId;
  name: string;
  title: string;
  /** One line about who they are, shown on the stage card. */
  about: string;
  /** Accent colour for their dialogue frame. */
  color: string;
}

export const CAST: Record<CastId, CastMember> = {
  captain: { id: 'captain', name: 'You', title: 'The Captain', color: '#e4c680',
    about: 'Pulled half-drowned from the sea with a brass tide-key you do not remember owning.' },
  'fisher-deckhand': { id: 'fisher-deckhand', name: 'Old Marrow', title: 'Fisher', color: '#7fb3a8',
    about: 'Cheerful, evasive, and fishing exactly where nobody should. He found you in the water.' },
  'harbor-quartermaster': { id: 'harbor-quartermaster', name: 'Quartermaster Vess', title: 'Harbor Quartermaster', color: '#d4a72c',
    about: 'Practical to the bone. Hands out the work and pays out when you bring it home.' },
  'merchant-captain': { id: 'merchant-captain', name: 'Captain Odalys Fenn', title: 'Merchant Captain', color: '#f0e6c8',
    about: 'White sails, gold trim, untouchable. She sells information as readily as goods, and she knows the key.' },
  'tavern-guide': { id: 'tavern-guide', name: 'The Gullet', title: 'Tavern Gossip', color: '#c97b4a',
    about: 'Hears everything, believes half, and tells you all of it. Unreliable on purpose.' },
  'shipwright-repair-master': { id: 'shipwright-repair-master', name: 'Brannock the Wright', title: 'Shipwright', color: '#8f9aa5',
    about: 'Believes ships have moods and hates to see a hull he built go down.' },
  'ember-fleet-gunner': { id: 'ember-fleet-gunner', name: 'Admiral Ceda Vance', title: 'Ember Fleet', color: '#e67e22',
    about: 'Thinks cannons settle everything. Honourable, right up until she is not.' },
  'saltborn-marauder': { id: 'saltborn-marauder', name: 'Wren of the Salt', title: 'Saltborn', color: '#27ae60',
    about: 'A survivor who trades lessons for favours. Asks what you will do with a crown.' },
  'tide-reaver-boarder': { id: 'tide-reaver-boarder', name: 'Captain Rook Harrowgate', title: 'Tide Reavers', color: '#c0392b',
    about: 'Boarder, braggart, rival. Wants the key and your ship, in that order.' },
  'stormcaller-saboteur': { id: 'stormcaller-saboteur', name: 'The Stormcaller', title: 'Stormcallers', color: '#2980b9',
    about: 'Wants the Drowned Crown sunk for good so that no fleet can ever rule the tide.' },
};
export const CAST_IDS = Object.keys(CAST) as CastId[];

// ───────── Storyboard ─────────

/** One storyboard panel: who speaks and what they say. `who: 'captain'` is the protagonist (the player's own look). */
export interface Panel { who: CastId; text: string }
/** A line spoken at sea (a hail): shown as a radio card with the speaker's portrait. */
export interface Hail { who: CastId; text: string }

// ───────── Places, spawns, objectives ─────────

/** Where something is. `harbor` scales the player's faction harbor position: 1 = the harbor, 0 = world centre, -1 = the
 *  opposite corner. `nearest` is resolved live by the server (nearest wreck / merchant / NPC ship / extraction spot). */
export type Place =
  | { x: number; z: number }
  | { harbor: number }
  | { nearest: 'wreck' | 'merchant' | 'npc' | 'extract' }
  /** The n-th (1–3) OTHER faction's harbor, in faction order. Stay outside its radius: rivals' harbors hurt. */
  | { rival: number }
  /** The centre of an island (see islands.ts). */
  | { island: string }
  /** The village square of an island (see settlements.ts): pair with `ashore` + `r`. */
  | { village: string };

/** A story ship the stage spawns (an NPC with a name and a will to fight you). Never respawns once sunk. */
export interface SpawnSpec {
  name: string;
  /** Class relative to the player's ship (−1 smaller … +1 bigger), clamped to the five classes. */
  rel: number;
  count: number;
  /** Metres ahead of the player's bow (spread sideways), or an absolute place. */
  ahead?: number;
  at?: Place;
  /** Seconds after the objective starts (default 0). */
  afterSec?: number;
  /** Story targets count towards `defeat` objectives. */
  hail?: Hail;
}

export type ObjectiveKind =
  | 'reach'      // be within `r` metres of `place`
  | 'dock'       // moor alongside the pier of the island at `place` (press B near it, slowly)
  | 'landfall'   // stand on the dry land of the island at `place` (jump overboard with F and swim ashore)
  | 'dive'       // dive (V) to the seabed treasure at `place` and take it
  | 'observe'    // while diving, see `n` different kinds of sea life
  | 'spot'       // while walking on an island, see `n` different kinds of island animals
  | 'fish'       // catch `n` things
  | 'salvage'    // salvage `n` units of wreck loot
  | 'sell'       // sell cargo to a merchant `n` times
  | 'buy'        // buy from a merchant `n` times
  | 'sink'       // sink `n` NPC smugglers (any)
  | 'defeat'     // sink every story ship this objective spawned (or `evade` them: stay > evadeDist away for evadeSec)
  | 'repair'     // finish `n` hull repairs (auto-done if the hull is already sound)
  | 'survive'    // stay afloat at sea for `sec` seconds
  | 'hold'       // stay within `r` metres of `place` for `sec` seconds (the clock only runs while inside); with `ashore`, stand on that island's land instead
  | 'board'      // climb aboard a story ship
  | 'sabotage'   // plant `n` sabotage effects on a story ship
  | 'loot'       // the Crown comes up: `n` treasure is added to your hold the moment this objective starts
  | 'extract';   // bank your cargo in a harbor or extraction zone

export interface Objective {
  kind: ObjectiveKind;
  /** HUD text. `{n}` is replaced by the live progress ("2/3"). */
  text: string;
  n?: number;
  sec?: number;
  r?: number;
  place?: Place;
  /** defeat only: also complete by staying farther than this from every story ship for `evadeSec`. */
  /** hold only: the clock runs while YOU are standing on the island at `place` (not your ship). */
  ashore?: boolean;
  evadeDist?: number;
  evadeSec?: number;
  /** Story ships to spawn when this objective begins (each can have its own delay). */
  spawn?: SpawnSpec[];
  /** Said when the objective begins / completes. */
  hailStart?: Hail;
  hailDone?: Hail;
}

/** What an optional sub-mission counts. `hull` (n = % of max hull) and `time` (n = seconds) are judged when you extract. */
export type SubKind = 'fish' | 'salvage' | 'sink' | 'sell' | 'buy' | 'repair' | 'board' | 'sabotage' | 'chest' | 'jump' | 'hull' | 'time' | 'species' | 'dive' | 'animals' | 'dock' | 'night' | 'storm';

export interface SubMission {
  /** Unique within the stage ('a', 'b', 'c'). */
  id: string;
  kind: SubKind;
  n: number;
  text: string;
  /** Bonus gold, paid the first time this sub-mission is completed on a cleared stage. */
  gold: number;
  xp?: { id: 'sailing' | 'gunnery' | 'boarding' | 'fishing' | 'repair'; xp: number };
}

export const SUB_KIND_LABEL: Record<SubKind, string> = {
  fish: 'catches', salvage: 'salvaged', sink: 'sunk', sell: 'sales', buy: 'purchases', repair: 'repairs', board: 'boardings',
  sabotage: 'sabotaged', chest: 'chests', jump: 'swims', hull: 'hull %', time: 'seconds', species: 'species', dive: 'seconds diving', animals: 'animals', dock: 'moorings', night: 'seconds ashore after dark', storm: 'seconds ashore in rain',
};

export const ACTS: Record<1 | 2 | 3 | 4 | 5, { title: string; stages: string }> = {
  1: { title: 'Act I — The Skiff', stages: '1–4' },
  2: { title: 'Act II — The Cutter', stages: '5–8' },
  3: { title: 'Act III — The Brig', stages: '9–12' },
  4: { title: 'Act IV — The Frigate', stages: '13–16' },
  5: { title: 'Act V — The Drowned Crown', stages: '17–20' },
};

export interface StageReward {
  gold: number;
  materials?: number;
  /** Extra skill XP. */
  skill?: { id: 'sailing' | 'gunnery' | 'boarding' | 'fishing' | 'repair'; xp: number };
  /** A ship class added to the player's fleet (free, once). */
  ship?: ShipClassId;
  /** A title shown on the profile. */
  title?: string;
}

export interface StageDef {
  id: number;
  act: 1 | 2 | 3 | 4 | 5;
  title: string;
  /** The character this stage belongs to. */
  spotlight: CastId;
  /** One-line teaser for the stage list. */
  blurb: string;
  /** What this stage teaches (shown as a chip). */
  teaches: string;
  /** Storyboard before launch / after the stage is cleared. The captain appears in both. */
  intro: Panel[];
  outro: Panel[];
  /** Where the voyage starts: a point along harbor→world-centre (0 = at the harbor mouth, 0.9 = near the centre). */
  startLerp?: number;
  /** Objectives in order. The stage's final `extract` is appended automatically if missing. */
  objectives: Objective[];
  /** Optional side missions, tracked for the whole voyage alongside the main objectives. Each pays once, ever. */
  subs: SubMission[];
  reward: StageReward;
}

/** Where the Drowned Crown lies. */
export const CROWN_SITE = { x: 260, z: -340 } as const;
/** The graveyard of the four bearers before you (stage 10), and the Gullet's rumour sites (stage 13). */
export const GRAVEYARD = { x: -320, z: 380 } as const;
export const RUMOUR_SITES = [{ x: -520, z: 180 }, { x: 420, z: -180 }, { x: 120, z: 640 }] as const;

const C = 'captain' as const;
const MARROW = 'fisher-deckhand' as const, VESS = 'harbor-quartermaster' as const, FENN = 'merchant-captain' as const;
const GULLET = 'tavern-guide' as const, BRANNOCK = 'shipwright-repair-master' as const, VANCE = 'ember-fleet-gunner' as const;
const WREN = 'saltborn-marauder' as const, ROOK = 'tide-reaver-boarder' as const, STORM = 'stormcaller-saboteur' as const;

const H = (who: CastId, text: string): Hail => ({ who, text });
const P = (who: CastId, text: string): Panel => ({ who, text });
const S = (id: string, kind: SubKind, n: number, text: string, gold: number, xp?: SubMission['xp']): SubMission => ({ id, kind, n, text, gold, ...(xp ? { xp } : {}) });

/**
 * THE STORY IN ONE BREATH
 * Stages 1–9: you are pulled from the sea, learn the ocean, and meet the four fleets. The Stormcaller reveals she wants the
 * Drowned Crown destroyed (stage 9).
 * Stages 10–18: each of the nine returns for a deeper chapter that unlocks one secret (below), until the Stormcaller
 * herself shows you what the Crown does to whoever wears it.
 * Stages 19–20: you gather the fleets, raise the Crown, and choose its fate.
 *
 *   Marrow  (10): you are the FIFTH bearer of the tide-key. He guards the graves of the four before you.
 *   Vess    (11): she kept the Crown's ledger. The four admirals each skimmed its treasure; the war hides the theft.
 *   Fenn    (12): she holds the other half of the key. Woken, the Crown restores the ring-tide, and ends the fleets' power.
 *   Gullet  (13): HE planted the "Reaver wants the key" note, to put you in motion. He works for Fenn.
 *   Brannock(14): he built the Crown's hull. Only an iron hull can carry what it raises.
 *   Vance   (15): she learns her own Admiralty stole from the Crown. She turns on them, with you.
 *   Wren    (16): the ring-tide is already returning, slowly. The key hums toward it. Follow the hum.
 *   Rook    (17): the Stormcaller holds the fleets' last proof. Rook raids her flagship to take it.
 *   Storm   (18): she was the THIRD bearer. The Crown made her a tyrant once. She will not let it happen again.
 */
export const STAGES: StageDef[] = [
  // ═══════════════════════ ACT I — THE SKIFF ═══════════════════════
  {
    id: 1, act: 1, title: 'Pulled from the Water', spotlight: MARROW,
    blurb: 'Old Marrow drags you out of the sea. Sail home before the tide changes its mind.',
    teaches: 'Sailing & steering', startLerp: 0.85,
    intro: [
      P(MARROW, 'Easy, easy! Spit the water out, lad. You were floating like a cork in a bathtub.'),
      P(C, 'Where... where am I? I cannot remember how I got here. I cannot remember anything.'),
      P(MARROW, 'Open sea, a leaking skiff, and a brass thing round your neck. Do not show that to anyone.'),
      P(MARROW, 'Now take the tiller. Sail for harbor, and we will see what the tide says about you.'),
    ],
    objectives: [
      { kind: 'reach', place: { harbor: 1 }, r: 70, text: 'Sail to your faction harbor',
        hailStart: H(MARROW, 'W raises the sail, S lowers it, A and D steer. Follow the lighthouse glow, lad.'),
        hailDone: H(MARROW, 'Harbor! Ease the sail right off until you crawl, then press X to tie up.') },
    ],
    subs: [
      S('a', 'jump', 1, 'Take a swim: jump overboard (F) and climb back (R)', 25, { id: 'boarding', xp: 20 }),
      S('b', 'fish', 1, 'Catch a fish on the way home (station 5, sail down)', 20, { id: 'fishing', xp: 20 }),
      S('c', 'time', 150, 'Be home within two and a half minutes', 30, { id: 'sailing', xp: 25 }),
    ],
    outro: [
      P(MARROW, 'There. Dry land, more or less. The brass thing hummed when we passed the lighthouse. I heard nothing, mind.'),
      P(C, 'It hummed? Marrow, what is this key?'),
      P(MARROW, 'Ask the Quartermaster. She pays well and asks little. Mostly.'),
    ],
    reward: { gold: 60, skill: { id: 'sailing', xp: 40 }, title: 'Castaway' },
  },
  {
    id: 2, act: 1, title: 'Empty Bellies', spotlight: VESS,
    blurb: 'Quartermaster Vess puts you to work. Hunger sinks more captains than cannons.',
    teaches: 'Fishing, hunger & extraction',
    intro: [
      P(VESS, 'You are the one Marrow dragged in. A skiff, no crew, no coin. Good. That means you will listen.'),
      P(C, 'I can sail. What else does a captain need?'),
      P(VESS, 'Food. Hunger slows a ship, then sinks it. The crew eats before the guns do.'),
      P(VESS, 'Sail out to the grounds, take the fishing station, and bring me a catch. Then we talk about that key.'),
    ],
    objectives: [
      { kind: 'reach', place: { harbor: 0.8 }, r: 120, text: 'Sail out to the fishing grounds',
        hailStart: H(VESS, 'The grounds are a short sail toward open water. Follow the marker.') },
      { kind: 'fish', n: 5, text: 'Catch fish at the fishing station ({n})',
        hailStart: H(VESS, 'Slow below walking pace and press 5. Fish fill the food store first.'),
        hailDone: H(VESS, 'That will keep a crew fed. Now bring it home and bank it.') },
    ],
    subs: [
      S('a', 'fish', 10, 'Catch ten in all: a full larder', 40, { id: 'fishing', xp: 30 }),
      S('b', 'hull', 100, 'Bring her home without a scratch', 35),
      S('c', 'time', 270, 'Finish within four and a half minutes', 30, { id: 'sailing', xp: 20 }),
    ],
    outro: [
      P(VESS, 'Fed, afloat, and back in one piece. You are already ahead of most.'),
      P(C, 'You said we would talk about the key.'),
      P(VESS, 'Not here. Captain Fenn trades under white sails and sees everything. Go and find her ship.'),
    ],
    reward: { gold: 120, skill: { id: 'fishing', xp: 60 } },
  },
  {
    id: 3, act: 1, title: 'The White Sail', spotlight: FENN,
    blurb: 'Captain Fenn buys anything and sells secrets. Make your first honest profit at sea.',
    teaches: 'Wrecks, salvage & merchants',
    intro: [
      P(FENN, 'A skiff captain looking for me. Either you are lost or you are interesting.'),
      P(C, 'Quartermaster Vess sent me. I need to learn how trade works out here.'),
      P(FENN, 'Then learn it properly. Salvage a wreck, sell the haul on my deck, and buy something useful.'),
      P(FENN, 'Prices at sea beat the dock by a quarter. Never forget that, and never sell to a harbor when a merchant is near.'),
    ],
    objectives: [
      { kind: 'salvage', n: 8, place: { nearest: 'wreck' }, text: 'Salvage a wreck ({n})',
        hailStart: H(FENN, 'Wrecks glow on your map. Stop beside one and let the hands pick it clean.') },
      { kind: 'sell', n: 1, place: { nearest: 'merchant' }, text: 'Sell your salvage to a merchant',
        hailStart: H(FENN, 'Now find a white sail with a gold coin on it. Sail close and press T.') },
      { kind: 'buy', n: 1, place: { nearest: 'merchant' }, text: 'Buy supplies from a merchant',
        hailStart: H(FENN, 'Spend some of it. Ammo, food or a repair kit: a ship that cannot fight is only cargo.') },
    ],
    subs: [
      S('a', 'sell', 3, 'Make three sales to merchants', 40),
      S('b', 'buy', 2, 'Make two purchases', 35),
      S('c', 'salvage', 16, 'Salvage sixteen units of wreck loot', 45, { id: 'repair', xp: 20 }),
    ],
    outro: [
      P(FENN, 'You haggle like someone who has been robbed before. Good instincts.'),
      P(C, 'Fenn, the key. You looked at it. What is it?'),
      P(FENN, 'Half of something. Keep it hidden, and whatever you do, do not sail north.'),
    ],
    reward: { gold: 180, materials: 10 },
  },
  {
    id: 4, act: 1, title: 'Smugglers Don\'t Share', spotlight: GULLET,
    blurb: 'The Gullet has a rumour: smugglers are robbing fishers. Prove the rumour true, with cannons.',
    teaches: 'Cannons & combat',
    intro: [
      P(GULLET, 'Pull up a stool! Word is smugglers hit the fishing boats again. Three black sails, picking them clean.'),
      P(C, 'And you want me to do something about it?'),
      P(GULLET, 'I want somebody to! And between us, one of them was carrying a note: "the Reaver wants the key."'),
      P(C, 'The key. Mine. How would a smuggler know about it?'),
      P(GULLET, 'Funny, that! Sink a few and ask the wreckage.'),
    ],
    objectives: [
      { kind: 'sink', n: 1, place: { nearest: 'npc' }, text: 'Sink your first smuggler',
        hailStart: H(GULLET, 'Q and E fire broadsides, Space fires the bow gun. Stay beam-on and keep your ammo up!'),
        hailDone: H(GULLET, 'One down! Do not stop now, they scatter when they smell blood.') },
      { kind: 'sink', n: 2, place: { nearest: 'npc' }, text: 'Sink two more smugglers ({n})',
        hailDone: H(GULLET, 'Three down! They will talk about this in every tavern from here to the Salt.') },
    ],
    subs: [
      S('a', 'sink', 5, 'Sink five smugglers in one voyage', 60, { id: 'gunnery', xp: 40 }),
      S('b', 'chest', 1, 'Fish a loot chest out of the water', 35),
      S('c', 'hull', 50, 'Finish with at least half your hull', 40),
    ],
    outro: [
      P(GULLET, 'A note, found in the third wreck: "The Reaver wants the key. Bring the girl or boy who wears it."'),
      P(C, 'Rook Harrowgate. He has known about me all along.'),
      P(GULLET, 'Or he is bluffing. I only know what I am told, and I am told a great deal.'),
    ],
    reward: { gold: 260, ship: 'coastal_cutter', skill: { id: 'gunnery', xp: 80 }, title: 'Smuggler-Sinker' },
  },

  // ═══════════════════════ ACT II — THE CUTTER ═══════════════════════
  {
    id: 5, act: 2, title: 'Holes Below the Waterline', spotlight: BRANNOCK,
    blurb: 'Brannock the Wright teaches you what water does to a hull. The hard way.',
    teaches: 'Flooding & repairs',
    intro: [
      P(BRANNOCK, 'You sailed in on a hull that sighs. Let me guess: you have never patched a hole at sea.'),
      P(C, 'I have never taken a hit at sea. Yet.'),
      P(BRANNOCK, 'Yet. Two raiders have been shadowing you since the cove. Fight them first, then I will teach you what water does.'),
      P(BRANNOCK, 'A ship does not sink from cannon fire. She sinks from the water that comes in after. Remember that.'),
    ],
    objectives: [
      { kind: 'defeat', text: 'Defeat the raiders ambushing you',
        spawn: [{ name: 'Gutter Raider', rel: 0, count: 2, ahead: 260, hail: H(ROOK, 'A parting gift from the Reavers, little captain! Next time I stay for tea.') }],
        hailStart: H(BRANNOCK, 'Raiders closing! When she takes a hole, repair and bail (stations 3 and 4) keep her up.'),
        hailDone: H(BRANNOCK, 'Still floating. That is the first lesson.') },
      { kind: 'repair', n: 1, text: 'Mend your hull (H patches, Shift+H overhauls)',
        hailStart: H(BRANNOCK, 'Press H for a patch. Materials mend it faster if hands stand at the repair station.'),
        hailDone: H(BRANNOCK, 'Sealed. Now let us see if the patch holds under sail.') },
      { kind: 'survive', sec: 30, text: 'Test the patch under full sail ({n})',
        spawn: [{ name: 'Gutter Straggler', rel: -1, count: 1, ahead: 300, afterSec: 8 }],
        hailStart: H(BRANNOCK, 'Thirty seconds of hard sailing. If she weeps, you did it wrong.') },
    ],
    subs: [
      S('a', 'repair', 2, 'Finish two hull repairs', 45, { id: 'repair', xp: 40 }),
      S('b', 'sink', 3, 'Sink three ships', 45, { id: 'gunnery', xp: 30 }),
      S('c', 'hull', 80, 'Finish with 80% hull', 50),
    ],
    outro: [
      P(BRANNOCK, 'There. That hull will outlive both of us. Respect the water and it respects you.'),
      P(C, 'And the raiders? Rook?'),
      P(BRANNOCK, 'Rook Harrowgate sails a bad ship well. Do not fight him unprepared. And Admiral Vance is hunting too.'),
    ],
    reward: { gold: 320, materials: 20, skill: { id: 'repair', xp: 100 } },
  },
  {
    id: 6, act: 2, title: 'Admiral on the Horizon', spotlight: VANCE,
    blurb: 'Ember Fleet has the coast sealed. Break the blockade, or outrun Admiral Vance.',
    teaches: 'Running a blockade',
    intro: [
      P(VANCE, 'Captain. You are sailing under a flag I do not know, carrying a thing I have been ordered to find.'),
      P(C, 'Then you will have to catch me first.'),
      P(VANCE, 'That is what I was hoping you would say. Cross my line. We will see who leaves it.'),
      P(VANCE, 'I do not hunt for sport. The Admiralty wants your key. Prove you are worth my disobeying them.'),
    ],
    objectives: [
      { kind: 'reach', place: { harbor: 0.2 }, r: 90, text: 'Reach the blockade line',
        hailStart: H(VANCE, 'My patrol is waiting at the line. Do not pretend you have not seen it.') },
      { kind: 'defeat', evadeDist: 520, evadeSec: 20, text: 'Sink the Admiral\'s flagship or outrun her (stay clear for 20s)',
        spawn: [
          { name: 'Ember Lance', rel: 0, count: 1, ahead: 240, hail: H(VANCE, 'Broadside to broadside, Captain. Let us see what the key is worth.') },
          { name: 'Ember Escort', rel: -1, count: 2, ahead: 320, afterSec: 6 },
        ],
        hailStart: H(VANCE, 'Ember Lance, open fire!'),
        hailDone: H(VANCE, 'Respect is not a truce, pirate. But it is a start.') },
    ],
    subs: [
      S('a', 'sink', 2, 'Sink two Ember ships', 55, { id: 'gunnery', xp: 40 }),
      S('b', 'hull', 60, 'Cross the line with 60% hull', 50),
      S('c', 'time', 360, 'Finish within six minutes', 45, { id: 'sailing', xp: 30 }),
    ],
    outro: [
      P(VANCE, 'You beat my flagship, or my patience. Either way, you leave the line a captain.'),
      P(C, 'You could have sunk me.'),
      P(VANCE, 'The Stormcaller wants you drowned, so I want you alive. For now. Take the coast road to the Salt.'),
    ],
    reward: { gold: 400, skill: { id: 'sailing', xp: 80 } },
  },
  {
    id: 7, act: 2, title: 'Salt and Favours', spotlight: WREN,
    blurb: 'Wren of the Salt will teach you to survive the long water. For a favour.',
    teaches: 'Long voyages & survival',
    intro: [
      P(WREN, 'You smell like harbor soap and fear. The sea does not care for either.'),
      P(C, 'Teach me, then.'),
      P(WREN, 'Pick the wrecks clean, keep your stomach full, and weather what the sea sends.'),
      P(WREN, 'Then I will tell you what the key really opens. A favour for a favour.'),
    ],
    objectives: [
      { kind: 'salvage', n: 12, place: { nearest: 'wreck' }, text: 'Salvage wrecks for supplies ({n})',
        hailStart: H(WREN, 'The Saltborn waste nothing. Strip the wrecks. Your hold will thank you.') },
      { kind: 'dock', place: { island: 'saltborn_cay' }, text: 'Moor at Saltwick\'s pier (B, slowly)',
        hailStart: H(WREN, 'Saltwick has a proper pier on the near shore of the cay. Slow right down beside it and press B to moor.'),
        hailDone: H(WREN, 'Neat berthing. Now press F to step onto the pier and walk into the village.') },
      { kind: 'hold', ashore: true, place: { village: 'saltborn_cay' }, r: 40, sec: 20, text: 'Trade at Saltwick\'s market: stand in the village square ({n})',
        hailStart: H(WREN, 'Walk inland to Saltwick, the village in the middle of the cay. Stand by the well while the Saltborn trade.'),
        hailDone: H(WREN, 'Good. Now back to your ship (R) before the sharks learn your name.') },
      { kind: 'fish', n: 4, text: 'Catch fish to fill your stores ({n})',
        hailStart: H(WREN, 'An empty belly is a slow ship. Fish while you sail slow.') },
      { kind: 'survive', sec: 90, text: 'Weather the long water ({n})',
        spawn: [{ name: 'Salt Wraith', rel: 0, count: 2, ahead: 320, afterSec: 30 }],
        hailStart: H(WREN, 'Ninety seconds on open water. Smugglers smell stragglers. Keep your guns fed.'),
        hailDone: H(WREN, 'You are still afloat. That counts for something.') },
    ],
    subs: [
      S('a', 'fish', 8, 'Catch eight fish', 45, { id: 'fishing', xp: 40 }),
      S('b', 'dive', 20, 'Spend twenty seconds underwater off the cay (V)', 55, { id: 'fishing', xp: 30 }),
      S('c', 'storm', 30, 'Spend 30 seconds ashore in the rain', 60, { id: 'fishing', xp: 25 }),
    ],
    outro: [
      P(WREN, 'Whoever wants the Crown wants the whole ocean to kneel. Which are you, Captain?'),
      P(C, 'I do not want anyone to kneel. I want to know who I was.'),
      P(WREN, 'That is a better answer than most. Mind Rook Harrowgate; he has a ship you will need.'),
    ],
    reward: { gold: 480, materials: 30, skill: { id: 'fishing', xp: 100 } },
  },
  {
    id: 8, act: 2, title: 'Boarders', spotlight: ROOK,
    blurb: 'Rook Harrowgate wants your ship. Beat him at his own game: swim over and take his deck.',
    teaches: 'Boarding & sabotage',
    intro: [
      P(ROOK, 'Little captain! Come to give me the key, or come to give me your ship?'),
      P(C, 'Neither. I came to take yours.'),
      P(ROOK, 'Ha! Then swim over and try. F jumps ship, F again climbs my hull. Mind the sharks.'),
      P(ROOK, 'Break something on my deck and my crew will throw you back in. That is the game. I love the game.'),
    ],
    objectives: [
      { kind: 'board', text: 'Swim to Rook\'s ship and climb aboard (F)',
        spawn: [{ name: 'Reaver\'s Fang', rel: 0, count: 1, ahead: 300, hail: H(ROOK, 'Come aboard, little captain! I like company.') }],
        hailStart: H(ROOK, 'Reaver\'s Fang, hold her steady. I want to see if the little captain can swim.') },
      { kind: 'sabotage', n: 1, text: 'Sabotage Rook\'s ship from the deck',
        hailStart: H(ROOK, 'On my deck? Bold. My crew will throw you back, you know.') },
      { kind: 'defeat', text: 'Finish Rook\'s ship',
        hailStart: H(ROOK, 'You hole my hull and call it a game? Fine. Let us finish this.'),
        hailDone: H(ROOK, 'You swim like someone who has drowned before, little captain. Take your half of the chart.') },
    ],
    subs: [
      S('a', 'sabotage', 3, 'Sabotage three times on Rook\'s deck', 60, { id: 'boarding', xp: 50 }),
      S('b', 'jump', 2, 'Swim to a ship twice', 40, { id: 'boarding', xp: 30 }),
      S('c', 'hull', 50, 'Keep half your hull', 45),
    ],
    outro: [
      P(ROOK, 'Half a chart, as promised. The Stormcaller took the other half. She wants more than the key.'),
      P(C, 'Everyone wants the key. What does it really do?'),
      P(ROOK, 'Opens the heart of the Sovereign Tide. Fenn knows the rest. I only know where to hit things.'),
    ],
    reward: { gold: 560, ship: 'storm_brig', skill: { id: 'boarding', xp: 140 }, title: 'Boarder' },
  },

  // ═══════════════════════ ACT III — THE BRIG ═══════════════════════
  {
    id: 9, act: 3, title: 'The Storm Takes a Side', spotlight: STORM,
    blurb: 'The Stormcaller sends her raiders. Cross the ocean to the far chart, through two ambushes.',
    teaches: 'Ambushes & the far chart',
    intro: [
      P(STORM, 'You carry a key made to wake something that should stay drowned. I mean to sink it for good.'),
      P(C, 'Then why not take it from me?'),
      P(STORM, 'Because the other half of the chart is on the far side of this ocean, and you will carry it there.'),
      P(STORM, 'Survive my welcome. If you cannot, the Crown was never yours to wake.'),
    ],
    objectives: [
      { kind: 'reach', place: { harbor: -0.35 }, r: 90, text: 'Cross the ocean to the second chart',
        spawn: [{ name: 'Storm Raider', rel: 0, count: 2, ahead: 280, afterSec: 20, hail: H(STORM, 'The wind goes where I tell it, Captain.') }],
        hailStart: H(STORM, 'Sail on. I will be waiting at every cloud.') },
      { kind: 'defeat', text: 'Break the Stormcaller\'s second wave',
        spawn: [{ name: 'Storm Raider', rel: 0, count: 3, ahead: 260, hail: H(STORM, 'You are persistent. I almost respect it.') }],
        hailStart: H(STORM, 'My second wave. Do try to look surprised.'),
        hailDone: H(STORM, 'You do not want the Crown. You want it gone. So do I. We differ on the how.') },
    ],
    subs: [
      S('a', 'sink', 5, 'Sink five Stormcaller ships', 70, { id: 'gunnery', xp: 50 }),
      S('b', 'hull', 40, 'Hold at least 40% hull', 55),
      S('c', 'repair', 1, 'Mend your hull mid-voyage', 45, { id: 'repair', xp: 30 }),
    ],
    outro: [
      P(STORM, 'The chart is whole. The Crown lies where the water sleeps. I will meet you there.'),
      P(C, 'Meet me? Sink it with me, or sink me with it?'),
      P(STORM, 'That is for the tide to decide. Not today.'),
    ],
    reward: { gold: 700, skill: { id: 'gunnery', xp: 160 } },
  },
  {
    id: 10, act: 3, title: 'Where the Water Sleeps', spotlight: MARROW,
    blurb: 'Marrow finally tells the truth: you are not the first to wear the key.',
    teaches: 'The graveyard of the bearers',
    intro: [
      P(MARROW, 'I have been lying to you, lad. Lying since the first day. Come out to the sleeping water and I will show you why.'),
      P(C, 'You said you found me by chance.'),
      P(MARROW, 'I found you where I always look. Forty years I have fished above that wreck. You are the fifth I have pulled out of the water.'),
      P(MARROW, 'Four keys. Four captains. Come and see where they lie.'),
    ],
    objectives: [
      { kind: 'reach', place: { x: GRAVEYARD.x, z: GRAVEYARD.z }, r: 100, text: 'Sail to the sleeping water',
        hailStart: H(MARROW, 'Out past the shoals. The sea goes flat where they lie. You will know it.'),
        hailDone: H(MARROW, 'Four wrecks. Four bearers. I bury none of them, lad. I only mark them.') },
      { kind: 'salvage', n: 10, place: { nearest: 'wreck' }, text: 'Gather the bearers\' keepsakes ({n})',
        hailStart: H(MARROW, 'Pick through the wrecks. Each of them carried something to keep them company.') },
      { kind: 'dive', place: { x: -306, z: 369 }, r: 6, text: 'Dive (V) to the first bearer\'s grave and take his keepsake',
        hailStart: H(MARROW, 'The first of them lies in the shallows by Sleeper\'s Isle. Jump (F), swim over the marker, then press V to dive.'),
        hailDone: H(MARROW, 'His keepsake, lad. Carry it kindly. He lost everything to hold that key.') },
      { kind: 'observe', n: 3, text: 'Watch the sleeping water\'s wildlife while diving ({n} kinds)',
        hailStart: H(MARROW, 'The dead are never alone down there. Stay under and watch who keeps them company.'),
        hailDone: H(MARROW, 'Fish, turtles, rays: the sea looks after its own. Up you come now, and back to the ship (R).') },
      { kind: 'defeat', text: 'Drive off the Stormcaller\'s scouts',
        spawn: [{ name: 'Storm Scout', rel: 0, count: 3, ahead: 300, hail: H(STORM, 'The graveyard is not for you, Captain. Not yet.') }],
        hailStart: H(MARROW, 'Scouts! They follow the key. Guard the water, lad.'),
        hailDone: H(MARROW, 'There. Now you know. Whatever you choose at the end, choose it knowing them.') },
    ],
    subs: [
      S('a', 'species', 5, 'See five kinds of sea life while diving', 60, { id: 'fishing', xp: 40 }),
      S('b', 'salvage', 16, 'Salvage sixteen keepsakes', 60, { id: 'repair', xp: 30 }),
      S('c', 'sink', 3, 'Sink three ships', 60, { id: 'gunnery', xp: 30 }),
    ],
    outro: [
      P(MARROW, 'The first of them was a shipwright. The second, a thief. The third was a leader. The fourth, just a child like you.'),
      P(C, 'And what happened to them?'),
      P(MARROW, 'The Crown happened. It does not ask who wears it. It only asks what they will do with the sea.'),
    ],
    reward: { gold: 760, materials: 30, skill: { id: 'fishing', xp: 120 } },
  },
  {
    id: 11, act: 3, title: 'The Ledger of the Breaking', spotlight: VESS,
    blurb: 'Vess kept the Crown\'s accounts. Someone has been balancing them in blood.',
    teaches: 'Salvage, trade & holding ground',
    intro: [
      P(VESS, 'I was the Crown\'s quartermaster. Forty years ago I wrote down every coin that went in and every coin that came out.'),
      P(C, 'And?'),
      P(VESS, 'And four hands took a share of the treasure on the night of the Breaking. Four admirals. The war is how they hide it.'),
      P(VESS, 'My ledger is in four sealed crates scattered across the wrecks. Bring them home before they burn it all.'),
    ],
    objectives: [
      { kind: 'salvage', n: 12, place: { nearest: 'wreck' }, text: 'Recover the ledger crates from the wrecks ({n})',
        hailStart: H(VESS, 'The crates are stamped with my mark. Take everything from the wrecks, just in case.') },
      { kind: 'sell', n: 2, place: { nearest: 'merchant' }, text: 'Sell the surplus to fund the voyage ({n})',
        hailStart: H(VESS, 'Sell what is not the ledger. We need the gold, and I need the hold space.') },
      { kind: 'hold', place: { harbor: 0.75 }, r: 110, sec: 45, text: 'Guard the ledger at the harbor approach ({n})',
        spawn: [
          { name: 'Ledger Thief', rel: 0, count: 2, ahead: 280 },
          { name: 'Ledger Thief', rel: 0, count: 2, ahead: 320, afterSec: 20, hail: H(VESS, 'They want the ledger burned. Do not let them near it.') },
        ],
        hailStart: H(VESS, 'Hold at the harbor mouth. They will come for the crates, and for you.'),
        hailDone: H(VESS, 'Still here. And so is the ledger. Take it home.') },
    ],
    subs: [
      S('a', 'sell', 4, 'Make four sales', 55),
      S('b', 'buy', 2, 'Restock with two purchases', 45),
      S('c', 'dock', 1, 'Moor at a village pier (B)', 60),
    ],
    outro: [
      P(VESS, 'Four admirals. Four shares. The ledger does not lie, Captain, and neither do I.'),
      P(C, 'The fleets are fighting a war to cover a theft.'),
      P(VESS, 'Every war is. This one just has better ships. Take it to Fenn: she knows what the key is for.'),
    ],
    reward: { gold: 820, materials: 40, skill: { id: 'repair', xp: 120 } },
  },
  {
    id: 12, act: 3, title: 'The Other Half', spotlight: FENN,
    blurb: 'Fenn finally trusts you with her half of the key. First, an honest run along her trade road.',
    teaches: 'Convoy ambushes & trade',
    intro: [
      P(FENN, 'My half of the key has never left my cabin. Before I give it to you, you will walk my trade road.'),
      P(C, 'A test?'),
      P(FENN, 'A job. Buy what the road needs, sell what it does not, and keep the toll-takers off my ships.'),
      P(FENN, 'A captain who can trade, fight and arrive is one worth trusting with the other half of a key.'),
    ],
    objectives: [
      { kind: 'reach', place: { x: 0, z: 0 }, r: 120, text: 'Sail to the crossroads at the heart of the ocean',
        hailStart: H(FENN, 'The crossroads is the world\'s centre. Every merchant on the sea passes through.') },
      { kind: 'buy', n: 2, place: { nearest: 'merchant' }, text: 'Buy supplies from merchants ({n})',
        hailStart: H(FENN, 'Ammo and food. My ships carry both for you at the road\'s price.') },
      { kind: 'reach', place: { harbor: -0.55 }, r: 100, text: 'Follow the trade road to the far market',
        spawn: [{ name: 'Toll Cutter', rel: 0, count: 2, ahead: 300, afterSec: 25, hail: H(FENN, 'Toll-takers! They tax my road with cannonballs. Show them what that costs.') }],
        hailStart: H(FENN, 'Go on. The road bends toward the far corner.') },
      { kind: 'defeat', text: 'Break the toll blockade' ,
        hailStart: H(FENN, 'Clear them out. My ships cannot pass until you do.'),
        hailDone: H(FENN, 'The road is open. And you are exactly who I hoped you were.') },
      { kind: 'dock', place: { island: 'crescent_bay' }, text: 'Moor at Turtle Cove\'s pier to trade (B)',
        hailStart: H(FENN, 'The far market is the village pier at Turtle Cove, on the east coast. Moor there; a ship that is tied up can trade with the village.') },
      { kind: 'sell', n: 2, place: { island: 'crescent_bay' }, text: 'Sell your haul at the Turtle Cove market ({n})',
        hailStart: H(FENN, 'Sell what you carry. Honest trade closes the road.') },
    ],
    subs: [
      S('a', 'buy', 4, 'Make four purchases', 55),
      S('b', 'sell', 4, 'Make four sales', 55),
      S('c', 'sink', 2, 'Sink two toll cutters', 60, { id: 'gunnery', xp: 30 }),
    ],
    outro: [
      P(FENN, 'Here. The other half. Together they make the whole key. I should have given it to you at the start.'),
      P(C, 'Why did you not?'),
      P(FENN, 'Because the whole key does not just wake the Crown. It wakes the ring-tide. And the ring-tide ends the fleets\' power. Every admiral wants that to never happen.'),
    ],
    reward: { gold: 880, skill: { id: 'sailing', xp: 120 }, title: 'Friend of the White Sail' },
  },

  // ═══════════════════════ ACT IV — THE FRIGATE ═══════════════════════
  {
    id: 13, act: 4, title: 'A Rumour with Teeth', spotlight: GULLET,
    blurb: 'The Gullet confesses to the note. Now he wants to make it right.',
    teaches: 'Scouting & chain battles',
    intro: [
      P(GULLET, 'I have a confession, Captain, and it is a good one. I wrote the note. "The Reaver wants the key." Every word.'),
      P(C, 'You what?'),
      P(GULLET, 'Fenn asked me to put you in motion. A frightened bearer hides. A hunted one sails. I am sorry.'),
      P(GULLET, 'Let me make it up. Three rumours I have heard are true. Go and check them, and take what the sea gives you.'),
    ],
    objectives: [
      { kind: 'reach', place: { x: RUMOUR_SITES[0].x, z: RUMOUR_SITES[0].z }, r: 100, text: 'Check the first rumour',
        spawn: [{ name: 'Rumour Raider', rel: 0, count: 2, ahead: 260, afterSec: 5, hail: H(GULLET, 'Told you the rumours had teeth!') }],
        hailStart: H(GULLET, 'A fleet of raiders sailing the western shoals. Go and look.') },
      { kind: 'defeat', text: 'Beat the first rumour\'s raiders' },
      { kind: 'reach', place: { x: RUMOUR_SITES[1].x, z: RUMOUR_SITES[1].z }, r: 100, text: 'Check the second rumour',
        spawn: [{ name: 'Rumour Raider', rel: 0, count: 3, ahead: 260, afterSec: 5 }],
        hailStart: H(GULLET, 'Second rumour: a floating cache in the eastern deep. Someone is guarding it.') },
      { kind: 'defeat', text: 'Beat the second rumour\'s guards',
        hailDone: H(GULLET, 'Two for two! My sources are never wrong. Mostly.') },
      { kind: 'landfall', place: { island: 'rumour_rock' }, text: 'Swim ashore on Rumour Rock',
        hailStart: H(GULLET, 'The third rumour is not a place on the water. It is a rock that listens. Swim ashore and climb it.') },
      { kind: 'hold', ashore: true, place: { island: 'rumour_rock' }, sec: 25, text: 'Stand on Rumour Rock and listen ({n})',
        hailStart: H(GULLET, 'Hold still on the rock and listen for the key\'s hum.'),
        hailDone: H(GULLET, 'There! It hums toward the south. The ring-tide is returning. Slowly, but it is. Back to your ship (R)!') },
    ],
    subs: [
      S('a', 'sink', 4, 'Sink four ships', 65, { id: 'gunnery', xp: 40 }),
      S('b', 'chest', 2, 'Collect two loot chests', 55),
      S('c', 'night', 40, 'Spend 40 seconds ashore after dark', 70, { id: 'boarding', xp: 30 }),
    ],
    outro: [
      P(GULLET, 'You forgive me? Wonderful. I do not deserve it, but I shall tell everyone that you did.'),
      P(C, 'The hum. The ring-tide. It is real.'),
      P(GULLET, 'It is real, and slow, and every fleet will try to stop it. Brannock has something to show you. Go.'),
    ],
    reward: { gold: 960, skill: { id: 'gunnery', xp: 140 } },
  },
  {
    id: 14, act: 4, title: 'The Iron Hull', spotlight: BRANNOCK,
    blurb: 'Only an iron hull can carry what the Crown raises. Brannock needs materials, and a defended yard.',
    teaches: 'Defence & the Iron Frigate',
    intro: [
      P(BRANNOCK, 'I built the Crown\'s hull. Forty years I have told nobody. She will rise heavy, Captain. Heavier than any wooden ship can carry.'),
      P(C, 'What do you need?'),
      P(BRANNOCK, 'Iron and wood: salvage and materials. And a yard nobody burns while I work.'),
      P(BRANNOCK, 'Bring me the iron. Then hold the harbor while I rivet. She will be the finest ship you ever sailed.'),
    ],
    objectives: [
      { kind: 'salvage', n: 16, place: { nearest: 'wreck' }, text: 'Salvage iron and timber for the new hull ({n})',
        hailStart: H(BRANNOCK, 'Iron rusts, wood rots. Take whatever the wrecks have left.') },
      { kind: 'buy', n: 2, place: { nearest: 'merchant' }, text: 'Buy materials from merchants ({n})',
        hailStart: H(BRANNOCK, 'And buy rivets, and rope, and anything a merchant will sell me by the crate.') },
      { kind: 'hold', place: { harbor: 0.75 }, r: 110, sec: 60, text: 'Defend the yard approach while Brannock rivets ({n})',
        spawn: [
          { name: 'Yard Raider', rel: 0, count: 2, ahead: 280 },
          { name: 'Yard Raider', rel: 0, count: 3, ahead: 300, afterSec: 25, hail: H(STORM, 'A shipyard is just kindling with a roof, Captain.') },
        ],
        hailStart: H(BRANNOCK, 'Hold the yard! If my scaffold burns, the hull burns with it.'),
        hailDone: H(BRANNOCK, 'Riveted! Come and see her. She is the best thing I have ever built.') },
    ],
    subs: [
      S('a', 'repair', 2, 'Finish two hull repairs', 60, { id: 'repair', xp: 50 }),
      S('b', 'sink', 4, 'Sink four raiders', 65, { id: 'gunnery', xp: 40 }),
      S('c', 'hull', 60, 'Defend with 60% hull', 55),
    ],
    outro: [
      P(BRANNOCK, 'Iron Frigate. She holds her timbers like a held breath. Take her, Captain. She was built for the day you sail the Crown home.'),
      P(C, 'Brannock, I do not know what to say.'),
      P(BRANNOCK, 'Say you will not sink her. I hate to see a hull I built go down.'),
    ],
    reward: { gold: 1040, ship: 'iron_frigate', skill: { id: 'repair', xp: 160 }, title: 'Ironbound' },
  },
  {
    id: 15, act: 4, title: 'Honour Among Guns', spotlight: VANCE,
    blurb: 'Vance has read the ledger. Her own Admiralty stole from the Crown. She asks for a duel and a favour.',
    teaches: 'Duels & allied fleets',
    intro: [
      P(VANCE, 'I read the ledger. Vess sent me a copy. Four admirals, four shares, and mine was one of the four.'),
      P(C, 'You knew?'),
      P(VANCE, 'No. I swear it on my guns. My Admiralty took my loyalty and spent it. I want to put that right.'),
      P(VANCE, 'First, prove to me that you are worth fighting beside. A duel, Captain. Honourable terms. One ship each.'),
    ],
    objectives: [
      { kind: 'reach', place: { harbor: -0.2 }, r: 100, text: 'Meet Vance at the duelling ground',
        hailStart: H(VANCE, 'I will be waiting in open water. Come alone.') },
      { kind: 'defeat', text: 'Win the honour duel',
        spawn: [{ name: 'Ember Lance', rel: 0, count: 1, ahead: 260, hail: H(VANCE, 'Fire when ready, Captain. I will not hold back.') }],
        hailStart: H(VANCE, 'One ship each. No tricks. May the better gunner win.'),
        hailDone: H(VANCE, 'Well fought! I yield. Now: the Admiralty has sent its own ships to arrest us both.') },
      { kind: 'defeat', text: 'Fight beside Vance against the Admiralty',
        spawn: [{ name: 'Admiralty Warship', rel: 0, count: 3, ahead: 320, hail: H(VANCE, 'Those are my own colours. They will pay for the stain.') }],
        hailStart: H(VANCE, 'The Admiralty! Together, Captain. My guns are yours.'),
        hailDone: H(VANCE, 'Done. The Ember Fleet will hear that the Admiralty fired first.') },
    ],
    subs: [
      S('a', 'sink', 4, 'Sink four ships', 70, { id: 'gunnery', xp: 50 }),
      S('b', 'hull', 50, 'Keep half your hull', 60),
      S('c', 'chest', 1, 'Collect a chest from the Admiralty wrecks', 50),
    ],
    outro: [
      P(VANCE, 'The Ember Fleet answers to me now. Or most of it. The rest is on its way to the bottom.'),
      P(C, 'You gave up your command for this.'),
      P(VANCE, 'I gave up a lie. A good gunner always aims at the truth. Go find Wren; the sea is changing, and the Saltborn feel it first.'),
    ],
    reward: { gold: 1120, skill: { id: 'gunnery', xp: 180 }, title: 'Vance\'s Ally' },
  },
  {
    id: 16, act: 4, title: 'The Long Water', spotlight: WREN,
    blurb: 'Wren sets you adrift near the heart of the ocean. Survive, then follow the hum home.',
    teaches: 'Survival & the returning tide',
    startLerp: 0.92,
    intro: [
      P(WREN, 'The ring-tide is coming back. I can feel it in the salt. The key can feel it too. Time to prove you can follow it.'),
      P(C, 'You are setting me adrift?'),
      P(WREN, 'In the middle of the ocean with a skiff\'s worth of stores and a hum to follow. This is how the Saltborn learn the sea.'),
      P(WREN, 'Fish, salvage, survive, and when you are ready, the hum will point you home.'),
    ],
    objectives: [
      { kind: 'fish', n: 6, text: 'Catch fish to stretch your stores ({n})',
        hailStart: H(WREN, 'Out here the sea is the only larder. Catch what you can.') },
      { kind: 'salvage', n: 10, place: { nearest: 'wreck' }, text: 'Salvage wrecks for supplies ({n})',
        hailStart: H(WREN, 'The old wrecks hold rope, tar and timber. Strip them.') },
      { kind: 'landfall', place: { island: 'lone_palm' }, text: 'Make landfall on Lone Palm',
        hailStart: H(WREN, 'Lone Palm lies east of centre. Reach it, jump (F) and swim to the single tall palm.'),
        hailDone: H(WREN, 'Fresh water under the sand, if you dig. Rest here a moment.') },
      { kind: 'hold', ashore: true, place: { village: 'lone_palm' }, r: 40, sec: 15, text: 'Rest in Palmrest village and talk to the elder ({n})',
        hailStart: H(WREN, 'There is a village inland, Palmrest. Rest by its well and let the elder see you.'),
        hailDone: H(WREN, 'The elder says the tide has been strange lately. Now to the water.') },
      { kind: 'spot', n: 3, text: 'Find three kinds of island animals ({n})',
        hailStart: H(WREN, 'The island is alive. Walk the village and the beach: chickens, pigs, crabs, goats. Get within a few strides of three different kinds.'),
        hailDone: H(WREN, 'Good eyes. The Saltborn say an island that feeds you is an island that likes you.') },
      { kind: 'observe', n: 4, text: 'Dive the coral shelf and see four kinds of sea life ({n})',
        hailStart: H(WREN, 'The shelf around Lone Palm is the richest water on the map. Slip in, dive (V) and watch.'),
        hailDone: H(WREN, 'You read the water like a Saltborn. Up and back to your ship (R).') },
      { kind: 'survive', sec: 120, text: 'Hold out against the long water ({n})',
        spawn: [
          { name: 'Salt Marauder', rel: 0, count: 2, ahead: 320, afterSec: 30 },
          { name: 'Salt Marauder', rel: 0, count: 2, ahead: 340, afterSec: 80, hail: H(WREN, 'Marauders! They smell a weak captain. Prove them wrong.') },
        ],
        hailStart: H(WREN, 'Two minutes. Do not move far from the hum, and do not stop firing.'),
        hailDone: H(WREN, 'Two minutes. Nobody lasts that long on the long water. Nobody but a captain.') },
    ],
    subs: [
      S('a', 'fish', 12, 'Catch twelve fish', 65, { id: 'fishing', xp: 60 }),
      S('b', 'animals', 6, 'See six kinds of island animals', 65, { id: 'fishing', xp: 40 }),
      S('c', 'species', 6, 'See six kinds of sea life', 55, { id: 'fishing', xp: 40 }),
    ],
    outro: [
      P(WREN, 'The hum pointed true. The ring-tide is a week nearer than I thought. Maybe two.'),
      P(C, 'And if I wake the Crown?'),
      P(WREN, 'Then the tide comes home all at once, and half the sea\'s rulers lose their crowns. Do you still want to wake it?'),
    ],
    reward: { gold: 1200, materials: 50, skill: { id: 'fishing', xp: 200 }, title: 'Saltwise' },
  },

  // ═══════════════════════ ACT V — THE DROWNED CROWN ═══════════════════════
  {
    id: 17, act: 5, title: 'The Fang Reforged', spotlight: ROOK,
    blurb: 'Rook has a plan, a grudge and a boarding axe. The Stormcaller\'s flagship holds the fleets\' last proof.',
    teaches: 'Boarding a flagship',
    intro: [
      P(ROOK, 'Little captain! I have changed my mind about you. I hate you less than the Stormcaller.'),
      P(C, 'That is progress.'),
      P(ROOK, 'Her flagship, the Black Pearl, carries a sealed chart. Every admiral\'s signature on the theft. Whoever holds it can end the war.'),
      P(ROOK, 'I will bring the Fang. You bring the swimming. Together we board her and take it.'),
    ],
    objectives: [
      { kind: 'board', text: 'Swim to the Black Pearl and climb aboard',
        spawn: [
          { name: 'Black Pearl', rel: 1, count: 1, ahead: 320, hail: H(STORM, 'A boarding, Captain? How very Reaver of you.') },
          { name: 'Pearl Guard', rel: 0, count: 2, ahead: 360, afterSec: 4 },
        ],
        hailStart: H(ROOK, 'There she is! Get close, jump overboard (F), swim and climb. I will keep the guard busy.') },
      { kind: 'sabotage', n: 2, text: 'Sabotage the Pearl twice',
        hailStart: H(ROOK, 'Break her helm, jam her guns. Anything. Just stop her sailing.') },
      { kind: 'defeat', text: 'Sink the Black Pearl and her guard',
        hailStart: H(ROOK, 'Now sink her! The chart is already in my coat.'),
        hailDone: H(ROOK, 'HA! The Black Pearl, on the bottom! Little captain, I could kiss you.') },
    ],
    subs: [
      S('a', 'sabotage', 3, 'Sabotage three times', 70, { id: 'boarding', xp: 60 }),
      S('b', 'jump', 2, 'Swim to a ship twice', 50, { id: 'boarding', xp: 40 }),
      S('c', 'sink', 3, 'Sink three ships', 65, { id: 'gunnery', xp: 40 }),
    ],
    outro: [
      P(ROOK, 'Signed by all four. Vance\'s name is on it too, you know. I am torn between rage and applause.'),
      P(C, 'She already knows. She is with us.'),
      P(ROOK, 'Then I shall forgive her at length. The Stormcaller has gone quiet. She is waiting for you at the eye of her storm.'),
    ],
    reward: { gold: 1300, skill: { id: 'boarding', xp: 220 }, title: 'Fang-Friend' },
  },
  {
    id: 18, act: 5, title: 'Eye of the Storm', spotlight: STORM,
    blurb: 'The Stormcaller shows you what the Crown did to her. Then she tries to stop you anyway.',
    teaches: 'Three waves, one truth',
    intro: [
      P(STORM, 'You have the chart, the key, and the fleets\' guilt. All you lack is the truth about the Crown. I will show you.'),
      P(C, 'You were the third bearer. Marrow told me.'),
      P(STORM, 'I wore it for one winter. I commanded every fleet in the world. I thought I could be good. I was not even tempted. I was simply obeyed.'),
      P(STORM, 'It does that, Captain. It turns kindness into command. I will not let it happen to you. Even if I must sink you to prevent it.'),
    ],
    objectives: [
      { kind: 'reach', place: { harbor: -0.5 }, r: 100, text: 'Enter the eye of the storm',
        spawn: [{ name: 'Storm Raider', rel: 0, count: 3, ahead: 300, afterSec: 15, hail: H(STORM, 'The wind answers to me here.') }],
        hailStart: H(STORM, 'Come to my storm. I will not make it easy.') },
      { kind: 'defeat', text: 'Break the second wave',
        spawn: [
          { name: 'Storm Raider', rel: 0, count: 3, ahead: 280 },
          { name: 'Storm Herald', rel: 1, count: 1, ahead: 340, afterSec: 12, hail: H(STORM, 'My Herald. She has never lost.') },
        ],
        hailStart: H(STORM, 'The second wave. Let us see what you have learned.'),
        hailDone: H(STORM, 'You have learned a great deal. You still do not know what to do with it.') },
      { kind: 'survive', sec: 60, text: 'Survive the eye ({n})',
        spawn: [{ name: 'Storm Raider', rel: 0, count: 3, ahead: 300, afterSec: 20 }],
        hailStart: H(STORM, 'The eye is calm. That is what makes it dangerous.'),
        hailDone: H(STORM, 'Enough. You are stronger than I was. Stronger than I feared. Go and meet the Crown, Captain. I will not stand in your way.') },
    ],
    subs: [
      S('a', 'sink', 6, 'Sink six Stormcaller ships', 80, { id: 'gunnery', xp: 60 }),
      S('b', 'hull', 30, 'Keep 30% hull', 70),
      S('c', 'chest', 2, 'Collect two chests from the storm wrecks', 60),
    ],
    outro: [
      P(STORM, 'I told myself I was saving the sea. Really I was afraid of what I had been. Do not let fear make your choices, Captain.'),
      P(C, 'Then what should I let make them?'),
      P(STORM, 'Everyone you have met. They are waiting for you. All of them. Go and gather them.'),
    ],
    reward: { gold: 1400, skill: { id: 'sailing', xp: 220 }, title: 'Stormwise' },
  },
  {
    id: 19, act: 5, title: 'The Gathering Tide', spotlight: C,
    blurb: 'You sail to every rival harbor to ask for the one thing a bearer needs: allies.',
    teaches: 'The grand voyage',
    intro: [
      P(C, 'I know what the Crown does to those who wear it alone. I will not carry it alone.'),
      P(VESS, 'Then ask. The rival harbors are waiting with the ledger and the chart. Show them what you have found.'),
      P(FENN, 'Sail slow past the harbor mouths. Their guns are loaded, but their captains are curious. Curiosity is the best weapon you have.'),
      P(MARROW, 'I will keep the water calm, lad. Go and ask.'),
    ],
    objectives: [
      { kind: 'reach', place: { rival: 1 }, r: 135, text: 'Sail to the first rival harbor (stay out of its mouth)',
        hailStart: H(VESS, 'The first harbor. Keep your guns quiet and your colours high.'),
        hailDone: H(GULLET, 'They are listening! The first fleet has put down its guns. I will start the next rumour.') },
      { kind: 'reach', place: { rival: 2 }, r: 135, text: 'Sail to the second rival harbor',
        spawn: [{ name: 'Admiralty Wolf', rel: 0, count: 2, ahead: 300, afterSec: 20, hail: H(VANCE, 'The Admiralty\'s last loyalists. Do not let them reach the harbor.') }],
        hailStart: H(FENN, 'The second harbor. You will meet one last holdout on the way.'),
        hailDone: H(WREN, 'The second fleet has heard you. The Saltborn will sail with you.') },
      { kind: 'defeat', text: 'Beat the Admiralty holdouts' },
      { kind: 'reach', place: { rival: 3 }, r: 135, text: 'Sail to the third rival harbor',
        spawn: [{ name: 'Storm Loyalist', rel: 0, count: 2, ahead: 320, afterSec: 25 }],
        hailStart: H(ROOK, 'The last harbor. They say the Stormcaller\'s people are the hardest to convince. Let them see your face.'),
        hailDone: H(STORM, 'My people have heard you. They will follow the Crown to wherever you take it. Do not make me regret it.') },
      { kind: 'defeat', text: 'Beat the Storm loyalists',
        hailDone: H(VESS, 'All four fleets. The ledger is read, the chart is shared. Now there is only the Crown.') },
    ],
    subs: [
      S('a', 'buy', 3, 'Restock with three purchases on the way', 70),
      S('b', 'sink', 4, 'Sink four ships', 75, { id: 'gunnery', xp: 50 }),
      S('c', 'hull', 60, 'Reach the end with 60% hull', 70),
    ],
    outro: [
      P(VESS, 'Every fleet has heard your case. Whatever happens now, they will not fight each other for it.'),
      P(C, 'No more wars over the Crown. Only a choice, and I have to be the one to make it.'),
      P(FENN, 'Then go and make it, Captain. The wreck field is waiting, and so is everyone you ever helped.'),
    ],
    reward: { gold: 1600, skill: { id: 'sailing', xp: 260 }, title: 'Fleet-Friend' },
  },
  {
    id: 20, act: 5, title: 'The Crown Beneath', spotlight: C,
    blurb: 'Raise it, defend it, bring it home. Then decide what the sea becomes.',
    teaches: 'The finale: everything at once',
    intro: [
      P(FENN, 'The whole key. Both halves, a bearer who listened, and a sea that has finally stopped fighting. The Crown lies at the old wreck field.'),
      P(C, 'The fleets have agreed to stand aside. But the Stormcaller\'s last raiders and the Admiralty\'s will not.'),
      P(VESS, 'Then bring it home before they do. We will all be watching, Captain.'),
      P(MARROW, 'Forty years I have waited, lad. Fair winds. And whatever you choose, choose it kindly.'),
    ],
    objectives: [
      { kind: 'reach', place: { x: CROWN_SITE.x, z: CROWN_SITE.z }, r: 110, text: 'Reach the Drowned Crown\'s wreck field',
        hailStart: H(FENN, 'North-east of centre. The water goes still where it sleeps.'),
        hailDone: H(MARROW, 'There she is, lad! I told you that was a good fishing spot!') },
      { kind: 'hold', place: { x: CROWN_SITE.x, z: CROWN_SITE.z }, r: 110, sec: 90, text: 'Hold the wreck field while the tide-key wakes ({n})',
        spawn: [
          { name: 'Storm Raider', rel: 0, count: 2, ahead: 300 },
          { name: 'Admiralty Wolf', rel: 0, count: 2, ahead: 320, afterSec: 20, hail: H(VANCE, 'My old Admiralty! They will not take the Crown while I draw breath.') },
          { name: 'Reaver\'s Fang', rel: 0, count: 1, ahead: 320, afterSec: 40, hail: H(ROOK, 'Did you think I would miss the party, little captain?') },
          { name: 'Storm Herald', rel: 1, count: 1, ahead: 360, afterSec: 60, hail: H(STORM, 'My last ship. For old times\' sake.') },
        ],
        hailStart: H(BRANNOCK, 'Hold her steady, patch what breaks, and keep the guns hot. I built this hull for the day.') },
      { kind: 'loot', n: 4, text: 'The Crown rises from the deep',
        hailStart: H(STORM, 'It rises. Now you hold the whole sea in your hold. Do not drop it.') },
      { kind: 'extract', text: 'Bring the Drowned Crown home and extract',
        spawn: [{ name: 'Storm Raider', rel: 0, count: 3, ahead: 300, afterSec: 5, hail: H(STORM, 'You will not carry it to shore, Captain. Not while I have a ship left.') }],
        hailStart: H(WREN, 'Run for harbor or an extraction light. Everything you carry is at risk.') },
    ],
    subs: [
      S('a', 'sink', 8, 'Sink eight ships in one voyage', 120, { id: 'gunnery', xp: 100 }),
      S('b', 'hull', 50, 'Bring the Crown home with 50% hull', 100),
      S('c', 'chest', 2, 'Collect two chests along the way', 80),
    ],
    outro: [
      P(FENN, 'The Crown is yours. Keep it, and the war ends with you at the centre. Sink it, and the ring-tide may return.'),
      P(C, 'Forty years of fleets and fighting, all for this. I know what I want to do with it.'),
      P(VESS, 'Whatever you choose, Captain: you pulled yourself out of the water. The rest of us only followed.'),
      P(MARROW, 'The fifth bearer. The first to listen. That is the whole story, lad.'),
    ],
    reward: { gold: 2500, ship: 'sovereign', title: 'Tide-Wielder' },
  },
];

export const STAGE_COUNT = STAGES.length;
export function stageById(id: number): StageDef | undefined { return STAGES.find(s => s.id === id); }

/** The final-choice endings after stage 10. */
export type CampaignEnding = 'keep' | 'sink';
export const ENDINGS: Record<CampaignEnding, { label: string; title: string; text: string }> = {
  keep: { label: 'Keep the Crown', title: 'Crown-Bearer',
    text: 'You raise the Crown over the sea. The fleets bow, or they plot. The war never ends, but now it has a centre, and it is you.' },
  sink: { label: 'Sink it again', title: 'Tide-Mender',
    text: 'You and Fenn lower the Crown back into the deep. The ring-tide stirs, slow and gentle, and for the first time in forty years the four fleets look at each other across calm water.' },
};

// ───────── Profile & run state ─────────

/** Permanent campaign progress on a PlayerProfile (survives wars). */
export interface CampaignProgress {
  /** Highest stage cleared (0 = none, 10 = all). Stage n is playable when n <= cleared + 1. */
  cleared: number;
  /** Titles earned, newest last. */
  titles: string[];
  /** The final-stage choice, once made. */
  ending: CampaignEnding | null;
  /** Sub-missions completed and paid, as `${stage}.${id}`. */
  subs: string[];
}
export function emptyCampaign(): CampaignProgress { return { cleared: 0, titles: [], ending: null, subs: [] }; }

export function stageUnlocked(progress: CampaignProgress | undefined, stageId: number): boolean {
  return stageById(stageId) !== undefined && stageId <= (progress?.cleared ?? 0) + 1;
}

/** Live view of the stage a player is running, sent to their client. */
export interface CampaignRunPublic {
  stage: number;
  /** Index of the current objective in `objectiveList(stage)`. */
  objective: number;
  /** Progress counter for the current objective, e.g. fish caught (0 when not countable). */
  progress: number;
  /** The goal that `progress` counts to (0 when not countable). */
  goal: number;
  /** Where to go, if the objective has a place (world coordinates). */
  mark: { x: number; z: number } | null;
  /** Live state of each sub-mission, in StageDef.subs order. */
  subs: { progress: number; done: boolean }[];
}

/** The stage's objective list with the closing `extract` always present. */
export function objectiveList(stage: StageDef): Objective[] {
  const last = stage.objectives[stage.objectives.length - 1];
  if (last?.kind === 'extract') return stage.objectives;
  return [...stage.objectives, { kind: 'extract', text: 'Bring it home: extract at your harbor or an extraction light' }];
}

/** Result of a campaign stage attached to the voyage result. */
export interface StageResult {
  stage: number;
  cleared: boolean;
  /** First time this stage has been cleared (rewards in full). */
  firstClear: boolean;
  goldBonus: number;
  materialsBonus: number;
  unlockedShip?: ShipClassId;
  title?: string;
  /** Why it was not cleared (an objective was unfinished, etc.). */
  note?: string;
  /** Sub-missions: whether each was completed and the gold paid for it (0 if already paid before). */
  subs?: { id: string; done: boolean; gold: number }[];
  subGold?: number;
}

/** Class `rel` steps away from `base`, clamped to the five classes. */
export function relativeClass(base: ShipClassId, rel: number, order: readonly ShipClassId[]): ShipClassId {
  const i = order.indexOf(base);
  return order[Math.max(0, Math.min(order.length - 1, i + Math.round(rel)))];
}

// ───────── Hints ─────────

/** How to complete a stage. `steps[i]` belongs to `objectiveList(stage)[i]`; `tips` are general advice, including the sub-missions. */
export interface StageHints { tips: string[]; steps: string[] }

export const STAGE_HINTS: Record<number, StageHints> = {
  1: {
    tips: ['W raises the sail one level and S lowers it; A and D steer. Full sail (level 3) is fastest.', 'The Take a Swim sub-mission: press F to jump overboard, then R to return to your ship.', 'Station 5 is fishing. You can only fish when slow, so drop the sail first, then raise it again.'],
    steps: ['Follow the marker arrow at the top of the screen: it points to your harbor. Keep the sail at 3 and steer toward it.', 'Slow down below 3 m/s (press S until the sail is off), stay inside the harbor ring and press X.'],
  },
  2: {
    tips: ['Fish fill your food store first. Anything beyond that goes in the hold and counts as a catch.', 'Hull untouched: avoid smugglers and do not hit the harbor wall. You are safe near your own harbor.', 'Ten fish need patience: stay at the grounds and keep station 5 manned.'],
    steps: ['Sail to the marker. It is a short trip out of the harbor toward open water.', 'Press 5 for the fishing station and drop the sail to 0 so you are nearly stopped. A catch lands every few seconds.', 'Sail back to your harbor, slow right down inside the ring and press X.'],
  },
  3: {
    tips: ['Wrecks glow on the map. Stop within their ring (slower than 4 m/s) and salvage ticks up on its own.', 'Merchants have white sails and a gold coin. Sail close and press T to open the trade window.', 'Sell more than once: the Make Three Sales sub-mission counts each sale. Sell fish, materials and trade goods separately.'],
    steps: ['Follow the marker to the nearest wreck and park beside it until the counter fills. Keep an eye on hold space.', 'Sail to the nearest merchant (marker) and press T, then sell your salvage.', 'Still at the merchant, buy anything: ammo and repair kits are the most useful.', 'Return to your harbor, slow down and press X.'],
  },
  4: {
    tips: ['Q fires the port (left) broadside and E fires starboard (right). Space fires the bow gun. Keep your side turned to the target.', 'Smugglers shoot back when you get close. Hit them from range and keep moving.', 'A sunk smuggler leaves a loot chest. Sail over it to collect it (that is the sub-mission).', 'Buy more ammo from a merchant if you run low; G turns auto-fire on for NPC gunners.'],
    steps: ['Follow the marker to the nearest smuggler. Line up your broadside and fire.', 'Find the next smuggler and repeat. Counter shows how many are left.', 'Head home, slow down inside the harbor and press X.'],
  },
  5: {
    tips: ['Press 3 for the repair station and 4 to bail. Man them during the fight so holes do not sink you.', 'H patches the hull, Shift+H overhauls it. Both cost materials; an overhaul also uses a repair kit.', 'Kill the raiders first, then repair; repairs are slowed while you take fire.', 'For 80% hull, keep your broadside facing them and repair between volleys.'],
    steps: ['Two raiders come from ahead. Turn beam-on and fire Q/E. Man repair (3) if you spring a leak.', 'Press H once the raiders are gone. If it says the hull is sound, you are already done.', 'Keep the sail at 3 and keep sailing for 30 seconds. A straggler joins late: sink it for the sub-mission.', 'Return to your harbor, slow down and press X.'],
  },
  6: {
    tips: ['You can win by sinking Vance\'s flagship or by getting more than 520 m away and staying away for 20 seconds. Pick whichever suits your ship.', 'A faster ship wins the outrun. Sail at full tilt directly away.', 'Her two escorts count towards the sinking, so kill them for the sub-mission.'],
    steps: ['Follow the marker to the blockade line. Vance spawns when you arrive.', 'Fight: broadside her flagship. Or run: sail away at full speed and keep your distance until the timer in the tracker fills.', 'Head to your harbor or an extraction light and press X.'],
  },
  7: {
    tips: ['Fish and salvage both fill your hold. Sell or bank before it is full.', 'To go ashore: park off Saltborn Cay, press F to jump overboard, swim to the beach. On land you walk and are safe from sharks. Press R to swim back to your ship.', 'Dive for the sub-mission: swim over water at least 3 m deep and press V. Your air lasts 40 seconds, so surface in time.', 'The smugglers arrive 30 seconds into the last step. Keep your guns loaded.', 'Mooring: slow below 4 m/s within 60 m of the pier and press B. Your ship eases into a berth beside the pier and stops. F steps you onto the pier; B again casts off. Only the captain can moor.', 'The sky matters ashore: the optional sub-mission needs rain, so if it is dry wait for a front. Storms also make the swell too heavy to moor.'],
    steps: ['Follow the marker to a wreck and park beside it. You need twelve units.', 'Sail to the pier on Saltborn Cay, slow right down and press B to moor. Then press F to step onto the pier.', 'Walk along the pier and inland (W/A/S/D steer your walker) to the village of Saltwick and stand near the well for 20 seconds. Houses and trees are solid; follow the dirt path.', 'Return to your ship (R), slow down, press 5 and fish until the counter hits 4.', 'Stay afloat for 90 seconds. Smugglers arrive at the 30-second mark: fight them off with Q/E.', 'Return to your harbor and press X.'],
  },
  8: {
    tips: ['Press F while near the enemy hull to jump overboard, swim to it and climb. Pressing F again near the hull climbs aboard.', 'On the deck use keys 1–5 for boarding actions. Break something (helm, mast, cannons) to sabotage the ship.', 'Beware of sharks if you stay in the water too long, and of the crew throwing you off.', 'R returns you to your own ship if you get in trouble.'],
    steps: ['Sail close to Reaver\'s Fang (marker), press F to jump, swim to her hull and climb aboard.', 'On her deck, pick the helm or cannons sabotage action and hold it until it completes.', 'Return to your ship (R), then sink her with broadsides.', 'Return to your harbor and press X.'],
  },
  9: {
    tips: ['The far chart is across the ocean, so keep the sail at 3 and do not stop to fight early.', 'Ambush ships arrive 20 seconds into the crossing; broadsides while you sail.', 'Repair once mid-voyage with H for the sub-mission.'],
    steps: ['Follow the marker across the map. Raiders will catch you; fire as they come alongside.', 'The second wave spawns when you arrive. Sink all three.', 'Sail to a harbor or extraction light and press X.'],
  },
  10: {
    tips: ['The graveyard is a marker on the map; Sleeper\'s Isle is beside it. The first bearer\'s grave is in its shallows.', 'Jump overboard (F), swim to the marker over the shallow water and press V to dive. Your air lasts 40 seconds; surface to refill it.', 'Different creatures live at different depths: reef fish and turtles on the shelf, rays and jellyfish a little deeper, sharks and dolphins in open water.', 'Keep the guns loaded for the scouts at the end.'],
    steps: ['Follow the marker to the graveyard.', 'Park beside a wreck and let salvage tick up to ten units.', 'Jump (F), swim over the marker beside Sleeper\'s Isle and dive (V). The keepsake sits on the seabed; swim right over it.', 'Stay underwater and look around: you need three different kinds of sea life. Surface (V) for air if you run low.', 'Return to your ship (R). Three Stormcaller scouts arrive; sink them with broadsides.', 'Return to your harbor and press X.'],
  },
  11: {
    tips: ['Thieves come in two waves, the second 20 seconds after the first. Do not leave the circle.', 'Sell surplus to merchants to make room, and buy ammo at the same time for the sub-missions.', 'Hold the circle even while fighting: the clock only runs while you are inside.', 'The moor sub-mission works at any village pier: press B slowly beside one.'],
    steps: ['Salvage wrecks until the counter reaches twelve.', 'Sail to a merchant (marker), press T and sell twice.', 'Sail to the marker near your harbor and stay inside the ring for 45 seconds. Fight from inside the ring.', 'Return to your harbor and press X.'],
  },
  12: {
    tips: ['Merchants move around, so watch the marker.', 'The toll cutters spawn 25 seconds after you start the road run.', 'Keep a few trade goods or fish back to sell at the far market.', 'Mooring: slow below 4 m/s within 60 m of the pier and press B. Your ship eases into a berth beside the pier and stops. F steps you onto the pier; B again casts off. Only the captain can moor.', 'A moored ship can buy and sell at the village market with T, just like at a merchant ship.'],
    steps: ['Sail to the centre of the map (marker).', 'Find a merchant and buy twice (ammo or food).', 'Follow the marker to the far corner. Two toll cutters appear on the way.', 'Sink both cutters.', 'Sail to Turtle Cove (Crescent Bay) and moor at its pier with B.', 'With the ship moored, press T and sell twice at the village market.', 'Head home and press X.'],
  },
  13: {
    tips: ['Each rumour site is a marker on the map. Go there first, then deal with whatever spawns.', 'Rumour Rock is an island: park beside it, press F, swim ashore and walk up the slope. The clock only runs while you stand on land.', 'Loot chests from sunk raiders count for the sub-mission.', 'The Spend 40 seconds ashore after dark sub-mission only counts at night (a day lasts 24 minutes; the HUD clock shows the time). Villagers are indoors then, except the guard and the tavern regulars.'],
    steps: ['Sail to the first marker. Two raiders spawn a few seconds later.', 'Sink both raiders.', 'Sail to the second marker; three raiders spawn.', 'Sink the three raiders.', 'Park beside Rumour Rock, press F and swim ashore.', 'Stay on the rock for 25 seconds, listening.', 'Return to your ship (R), head home and press X.'],
  },
  14: {
    tips: ['Raiders come in two waves at the yard; the second 25 seconds after the first.', 'Stay inside the ring and keep repairing with H, or the hull will not survive.', 'Buy materials as well as salvaging to speed the first two steps.'],
    steps: ['Salvage sixteen units from wrecks.', 'Find a merchant and buy twice.', 'Sail to the marker near your harbor and hold inside the ring for 60 seconds, repairing between volleys.', 'Return to your harbor and press X.'],
  },
  15: {
    tips: ['Vance fires back hard, so keep your broadside facing her and your hull above half.', 'Her wrecks leave a chest for the sub-mission.'],
    steps: ['Sail to the marker. Vance waits there.', 'Sink Vance\'s flagship in the duel.', 'Three Admiralty warships arrive. Sink them all.', 'Head home and press X.'],
  },
  16: {
    tips: ['You start far from home with little. Fish and salvage first, and keep your food store full.', 'Lone Palm\'s coral shelf is the best place on the map for sea life. Dive with V; your air lasts 40 seconds.', 'The marauders arrive in two groups, at 30 and 80 seconds. Keep ammo.', 'Fish steadily at station 5 and keep the sail down while fishing.', 'Animals wander, so wait a moment if the square looks empty. Crabs and tortoises are on the beach, goats on the high ground, boars and monkeys in the forest.'],
    steps: ['Slow down, press 5 and fish six.', 'Sail to the nearest wreck and salvage ten units.', 'Sail to Lone Palm, press F to jump overboard and swim onto the beach.', 'Walk inland to the village of Palmrest and rest near its well for 15 seconds.', 'Look around the village and the beach: get within a few strides of three different kinds of animals (chickens, pigs, dogs, crabs, goats, gulls...).', 'Walk back to the shore and swim into the shallows, then dive (V). Watch for four different kinds of sea life.', 'Return to your ship (R). Hold out for two minutes; marauders arrive twice.', 'The home marker points the way. Sail there, slow down and press X.'],
  },
  17: {
    tips: ['Black Pearl is a bigger ship than yours. Do not fight her broadside to broadside: swim over instead.', 'Her two guards will shoot at you, so sink or avoid them while you swim.', 'Press F to jump and swim; F again near her hull climbs.'],
    steps: ['Sail close to the Black Pearl, press F to jump, swim to her hull and climb aboard.', 'On her deck, choose the helm or cannons sabotage action twice.', 'Return to your ship (R) and sink the Pearl and both guards.', 'Return to your harbor and press X.'],
  },
  18: {
    tips: ['Three waves. Do not stop moving between them; repair with H when you can.', 'The Herald is a bigger ship than yours. Focus her with broadsides at range.', 'Collect chests from the wrecks for the sub-mission.'],
    steps: ['Follow the marker into the storm. A first wave of three raiders appears.', 'Sink the second wave, including the Herald.', 'Survive the last 60 seconds as the third wave arrives.', 'Head home and press X.'],
  },
  19: {
    tips: ['Stay outside the harbor mouths: rival harbors damage you inside their ring. The marker is just outside it.', 'Merchants on the way help you buy supplies for the sub-mission.', 'Two ambushes: after the second harbor and after the third.'],
    steps: ['Sail to the first rival harbor marker and stop just outside.', 'Sail to the second rival harbor. Two Admiralty ships attack on the way.', 'Sink the Admiralty ships.', 'Sail to the third rival harbor marker. Two Storm loyalists attack.', 'Sink the loyalists.', 'Head home and press X.'],
  },
  20: {
    tips: ['Before you go, buy ammo and repair kits, and bring the biggest ship you own.', 'Hold the ring for 90 seconds: four waves arrive, at 0, 20, 40 and 60 seconds. Patch with H between waves.', 'The Crown takes four hold slots, so empty your hold of fish and goods first.', 'On the way home three raiders attack. Do not stop; the extraction light is closer than your harbor if you pick the right one.'],
    steps: ['Follow the marker to the wreck field.', 'Stay inside the ring for 90 seconds while four waves arrive. Fire, repair and stay put.', 'Wait a few seconds while the Crown rises into your hold.', 'Sail to your harbor or the nearest extraction light and press X.'],
  },
};

/** The hint text for one objective (empty if none). */
export function stepHint(stageId: number, objectiveIndex: number): string {
  return STAGE_HINTS[stageId]?.steps[objectiveIndex] ?? '';
}
