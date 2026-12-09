// Goal 5 (spec §16, §17, §18): biome overlay on the EXISTING five islands (no new islands, no world-gen change), key/relic gates,
// and the underwater fetch quest data. Pure data + validators.

import { ISLANDS, SEABED_CHESTS, DIVE, seabedDepth, landAt } from '../islands.js';
import type { EnemyArchetypeId, ItemId, RewardBundle, WorldFlagId, ZoneId } from '../mod/contract.js';
import { VOYAGE } from '../voyage/config.js';
import { ENEMY_ARCHETYPES } from '../mod/contract.js';
import { ITEM_BY_ID, LOOT_BY_ID } from './items.js';

export type BiomeId = 'saltborn_shore' | 'wreck_atoll' | 'cinder_isle' | 'reef_shelf' | 'bay_reef';
export type HazardKind = 'rising_tide' | 'current' | 'collapsing_deck' | 'heat' | 'ash_fall' | 'lava_crack' | 'venom_spore' | 'quicksand';

export interface Hazard {
  kind: HazardKind;
  zone: ZoneId;
  /** Damage per second while exposed (0 = movement/vision effect only). */
  dps: number;
  /** Warning shown before it bites (spec §19: hazards need feedback). */
  warning: string;
  /** Item that reduces it (a relic boon or equipment), if any. */
  mitigatedBy?: ItemId;
}

export interface BiomeZone { id: ZoneId; name: string; loot: string; enemies: { archetype: EnemyArchetypeId; max: number }[] }

export interface IslandBiome {
  islandId: string;
  biome: BiomeId;
  /** Progression order in the campaign (1 = starter). */
  tier: 1 | 2 | 3;
  identity: string;
  zones: BiomeZone[];
  hazards: Hazard[];
  activities: string[];
}

export const BIOMES: readonly IslandBiome[] = [
  { islandId: 'saltborn_cay', biome: 'saltborn_shore', tier: 1, identity: 'Sand, scrub and the Net Landing; the safe starter.',
    zones: [{ id: 'saltborn_shallows', name: 'Shallows and Reefs', loot: 'zone.reef_shallows', enemies: [{ archetype: 'beast', max: 4 }] },
      { id: 'saltborn_salt_cave', name: 'The Salt Cave', loot: 'zone.reef_shallows', enemies: [] }],
    hazards: [], activities: ['fishing', 'foraging', 'dock repair'] },
  { islandId: 'sleepers_isle', biome: 'wreck_atoll', tier: 1, identity: 'Half-buried galleons, driftwood bridges and still water over the bearers\' graves.',
    zones: [
      { id: 'sleepers_tidepools', name: 'Flooded Tide Pools', loot: 'island.sleepers_isle', enemies: [{ archetype: 'beast', max: 5 }, { archetype: 'scavenger', max: 3 }] },
      { id: 'sleepers_wreck', name: 'Broken Galleon', loot: 'container.wreck_chest', enemies: [{ archetype: 'raider', max: 4 }, { archetype: 'ranged', max: 2 }] },
      { id: 'sleepers_captains_deck', name: 'Captain\'s Deck (boss arena)', loot: 'boss.wreck_captain', enemies: [{ archetype: 'elite', max: 1 }] },
    ],
    hazards: [
      { kind: 'rising_tide', zone: 'sleepers_tidepools', dps: 0, warning: 'The water is rising: climb out of the pools.' },
      { kind: 'collapsing_deck', zone: 'sleepers_wreck', dps: 8, warning: 'Planks groan and sag.' },
      { kind: 'current', zone: 'sleepers_wreck', dps: 0, warning: 'A current tugs at you.', mitigatedBy: 'relic_tide_charm' },
    ], activities: ['salvage runs', 'underwater retrieval', 'find the wreck manifest'] },
  { islandId: 'rumour_rock', biome: 'cinder_isle', tier: 3, identity: 'Ash beaches, scorched rock and a forge ridge above the caldera.',
    zones: [
      { id: 'rumour_ash_beach', name: 'Ash Beach', loot: 'island.rumour_rock', enemies: [{ archetype: 'raider', max: 4 }] },
      { id: 'rumour_forge_ridge', name: 'Forge Ridge', loot: 'enemy.ember_raider', enemies: [{ archetype: 'sentinel', max: 3 }, { archetype: 'brute', max: 2 }] },
    ],
    hazards: [
      { kind: 'ash_fall', zone: 'rumour_ash_beach', dps: 0, warning: 'Ash falls: visibility drops.' },
      { kind: 'lava_crack', zone: 'rumour_forge_ridge', dps: 12, warning: 'The ground glows red.' },
      { kind: 'heat', zone: 'rumour_forge_ridge', dps: 2, warning: 'The heat is punishing.' },
    ], activities: ['forge materials', 'tier III-IV smithing'] },
  { islandId: 'lone_palm', biome: 'reef_shelf', tier: 2, identity: 'One tall palm over a coral shelf teeming with fish.',
    zones: [{ id: 'lone_palm_shelf', name: 'Coral Shelf', loot: 'zone.reef_shallows', enemies: [{ archetype: 'beast', max: 3 }] }],
    hazards: [{ kind: 'current', zone: 'lone_palm_shelf', dps: 0, warning: 'The tide runs hard across the shelf.' }], activities: ['diving for pearls', 'fishing'] },
  { islandId: 'crescent_bay', biome: 'bay_reef', tier: 2, identity: 'Sheltered bay reef, smugglers\' caches under the turtles.',
    zones: [{ id: 'crescent_reef', name: 'Turtle Reef', loot: 'zone.reef_shallows', enemies: [{ archetype: 'scavenger', max: 3 }] }],
    hazards: [], activities: ['sunken cache', 'fishing'] },
];
/** Where each zone that has runtime meaning (hazards, gates, the boss arena) stands: an offset from the island centre, in metres. */
export const ZONE_OFFSETS: Record<ZoneId, { dx: number; dz: number; r: number }> = {
  sleepers_tidepools: { dx: -40, dz: 30, r: 18 },
  sleepers_wreck: { dx: 30, dz: 30, r: 20 },
  sleepers_captains_deck: { dx: 0, dz: -30, r: 14 },
  rumour_ash_beach: { dx: -20, dz: 10, r: 16 },
  rumour_forge_ridge: { dx: 15, dz: -35, r: 14 },
  saltborn_salt_cave: { dx: 30, dz: 118, r: 8 },
};
export const BOSS_ARENA_ZONE: ZoneId = 'sleepers_captains_deck';
export interface ZoneSite { zone: ZoneId; islandId: string; x: number; z: number; r: number }
export function zoneSite(zone: ZoneId): ZoneSite | null {
  const o = ZONE_OFFSETS[zone]; const b = BIOMES.find(x => x.zones.some(z => z.id === zone));
  const isle = b && ISLANDS.find(i => i.id === b.islandId);
  return o && isle ? { zone, islandId: isle.id, x: isle.x + o.dx, z: isle.z + o.dz, r: o.r } : null;
}
export const biomeOf = (islandId: string): IslandBiome | undefined => BIOMES.find(b => b.islandId === islandId);

// ───────── Gates (keys/relics/flags) ─────────

export interface Gate {
  id: string;
  islandId: string;
  zone: ZoneId;
  /** Held item that opens it (checked, not consumed unless `consume`). */
  key?: ItemId;
  /** World flag(s) required instead of / as well as the key. */
  flags?: WorldFlagId[];
  consume?: boolean;
  /** World flag set when opened (shared state; persists). */
  opens: WorldFlagId;
  hint: string;
  /** Interaction prompt on the client, e.g. "Open the captain's deck". */
  prompt: string;
  /** Where the gate stands, as an offset (m) from its zone's centre, so gates sharing a zone get separate prompts. */
  at: { dx: number; dz: number };
  /** Cache handed to EACH player once (by reward id `gate:<id>`) the first time they use the opened gate. */
  reward?: RewardBundle;
}
export const GATES: readonly Gate[] = [
  { id: 'gate_wreck_vault', islandId: 'sleepers_isle', zone: 'sleepers_captains_deck', key: 'wreck_manifest', opens: 'flag_captain_deck_open', hint: 'The manifest names the vault latch behind the captain\'s cabin.', prompt: 'Open the captain\'s deck', at: { dx: 0, dz: 9 } },
  { id: 'gate_captains_vault', islandId: 'sleepers_isle', zone: 'sleepers_captains_deck', key: 'key_wreck_vault', flags: ['flag_wreck_captain_down'], opens: 'flag_captains_vault_open', hint: 'A locked sea chest under the captain\'s bunk.', prompt: 'Unlock the captain\'s vault', at: { dx: 5, dz: -6 } },
  { id: 'gate_forge_ridge', islandId: 'rumour_rock', zone: 'rumour_forge_ridge', key: 'key_forge_gate', flags: ['flag_wreck_captain_down'], opens: 'flag_forge_ridge_open', hint: 'The forge gate takes the wreck captain\'s seal.', prompt: 'Open the forge gate', at: { dx: 0, dz: 0 } },
  // Voyage loop gear gates: each faction reward opens one place. `hint` says in-world what the player needs.
  { id: 'gate_saltborn_cave', islandId: 'saltborn_cay', zone: 'saltborn_salt_cave', key: 'gear_saltborn_lantern', opens: 'flag_salt_cave_open',
    hint: 'A sea cave breathes cold air, and the dark inside swallows every torch. A Saltborn salt-ward lantern would show the way.', prompt: 'Light the salt-ward lantern',
    at: { dx: 0, dz: 0 }, reward: { gold: VOYAGE.caches.saltCave.gold, items: [{ item: 'driftwood', qty: 4 }, { item: 'salvage_scrap', qty: 3 }] } },
  { id: 'gate_rumour_barrier', islandId: 'rumour_rock', zone: 'rumour_forge_ridge', key: 'gear_ember_cannon', opens: 'flag_rumour_barrier_broken',
    hint: 'Fallen rock walls off the forge ridge. Only an Ember breaching cannon would shift it.', prompt: 'Fire the breaching cannon',
    at: { dx: -6, dz: 10 }, reward: { gold: VOYAGE.caches.rumourBarrier.gold, items: [{ item: 'salvage_scrap', qty: 5 }] } },
];

/** World position of a gate (zone centre + its offset). */
export function gatePos(g: Gate): { x: number; z: number } | null { const s = zoneSite(g.zone); return s ? { x: s.x + g.at.dx, z: s.z + g.at.dz } : null; }

/** Pure check. The CALLER (server) sets `g.opens` as a world flag when this returns ok on a first interaction. */
export function gateOpens(g: Gate, items: Record<ItemId, number>, flags: readonly WorldFlagId[]): { ok: boolean; reason?: string } {
  if (flags.includes(g.opens)) return { ok: true };
  if (g.key && (items[g.key] ?? 0) < 1) return { ok: false, reason: g.hint };
  if (g.flags?.some(f => !flags.includes(f))) return { ok: false, reason: g.hint };
  return { ok: true };
}

// ───────── Underwater fetch quest (spec §17) ─────────
// Expressed in this file's own shape until Goal 3 publishes the quest schema; the objectives reuse the existing dive system.

export const FETCH_QUEST = {
  id: 'q_sleepers_rudder_pin',
  giver: 'npc_brannock',
  islandId: 'sleepers_isle',
  /** Its OWN seabed object (the campaign's 'first_bearer' chest stays untouched): ~35 m off the south shore, 4.6 m down, well within one breath.
   *  On the `dive` event the server grants `grantItem`, and the quest then consumes it with a `deliver` objective. */
  diveObjectId: 'rudder_pin_wreck',
  x: -470, z: 620,
  grantItem: 'ship_rudder_pin' as ItemId,
  clue: 'Brannock lost a rudder pin off the bearers\' graves. Dive in the still water south of the isle.',
  /** Guardian wildlife, current and breath danger are existing systems; the quest only reads them. */
  guards: ['reef_shark'] as const,
  reward: { gold: 80 },
  flagOnComplete: 'flag_rudder_pin_returned' as WorldFlagId,
} as const;

export function validateBiomeData(): string[] {
  const e: string[] = [];
  const zones = new Set<string>();
  for (const b of BIOMES) {
    if (!ISLANDS.some(i => i.id === b.islandId)) e.push(`${b.islandId}: not an existing island`);
    for (const z of b.zones) {
      if (zones.has(z.id)) e.push(`duplicate zone ${z.id}`);
      zones.add(z.id);
      if (!LOOT_BY_ID.has(z.loot)) e.push(`${z.id}: unknown loot table ${z.loot}`);
      for (const en of z.enemies) if (!(ENEMY_ARCHETYPES as readonly string[]).includes(en.archetype)) e.push(`${z.id}: unknown archetype ${en.archetype}`);
    }
    for (const h of b.hazards) {
      if (!b.zones.some(z => z.id === h.zone)) e.push(`${b.islandId}: hazard in unknown zone ${h.zone}`);
      if (!h.warning) e.push(`${b.islandId}: ${h.kind} has no warning`);
      if (h.mitigatedBy && !ITEM_BY_ID.has(h.mitigatedBy)) e.push(`${b.islandId}: unknown mitigation ${h.mitigatedBy}`);
    }
  }
  for (const g of GATES) {
    if (!zones.has(g.zone)) e.push(`${g.id}: unknown zone`);
    if (g.key && !ITEM_BY_ID.has(g.key)) e.push(`${g.id}: unknown key ${g.key}`);
  }
  for (const bi of BIOMES) for (const h of bi.hazards) if (h.dps > 0 && !zoneSite(h.zone)) e.push(`hazard ${h.kind} in ${h.zone} has no zone site`);
  for (const g of GATES) if (!zoneSite(g.zone)) e.push(`${g.id}: zone has no site`);
  for (const g of GATES) for (const o of GATES) if (g.id < o.id) { const a = gatePos(g), c = gatePos(o); if (a && c && Math.hypot(a.x - c.x, a.z - c.z) < 5) e.push(`${g.id} and ${o.id} stand too close: their prompts would fight`); }
  if (!zoneSite(BOSS_ARENA_ZONE)) e.push('boss arena has no site');
  for (const z of Object.keys(ZONE_OFFSETS)) { const s = zoneSite(z); if (!s || landAt(s.x, s.z)?.id !== s.islandId) e.push(`${z}: site is not on its island's land`); }
  const d = seabedDepth(FETCH_QUEST.x, FETCH_QUEST.z);
  if (landAt(FETCH_QUEST.x, FETCH_QUEST.z)) e.push('fetch quest: target is on land');
  if (d < DIVE.minWater) e.push('fetch quest: target too shallow to dive');
  if (d > DIVE.maxBreath * DIVE.descendRate * 0.4) e.push('fetch quest: target too deep for one breath round trip');
  if (SEABED_CHESTS.some(c => Math.hypot(c.x - FETCH_QUEST.x, c.z - FETCH_QUEST.z) < DIVE.chestRange * 2)) e.push('fetch quest: overlaps an existing seabed chest');
  const isle = ISLANDS.find(i => i.id === FETCH_QUEST.islandId);
  if (!isle || Math.hypot(FETCH_QUEST.x - isle.x, FETCH_QUEST.z - isle.z) > isle.radius * 2) e.push('fetch quest: target not near its island');
  if (!ITEM_BY_ID.get(FETCH_QUEST.grantItem)?.protected) e.push('fetch quest item must be protected');
  return e;
}
