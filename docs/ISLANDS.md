# AHOY islands: items, merchants, biomes, gates, boss, fetch quest (Goal 5)

All content is data in `packages/shared/src/islands-mod/`; rules are pure functions beside it; server runtime is
`packages/server/src/islands-mod/`; client UI is `packages/client/src/ui/island-{shop,hud}.ts`. Every file has a vitest
file next to it, and each data file has a `validate*Data()` that the tests run, so a typo fails CI, not the game.

| Thing | Where | Add one by |
|---|---|---|
| Items (single id registry) | `items.ts` `ITEMS` | Add an `I({...})` line. Quest items, keys and relics must set `protected: true` (validator enforces it) and are never sellable. Relic boons go in `effect` (`breathMult`, `currentResist`). |
| Loot tables | `items.ts` `LOOT_TABLES` | Add a table; id prefix = source (`enemy.`, `container.`, `zone.`, `island.`, `quest.`, `boss.`). Random entries must not contain protected items. Roll with `rollLoot(id, rng)`; the server rolls, never the client. |
| Merchants and stock | `merchants.ts` `MERCHANTS` | Add a `MerchantDef` (one per island). Stock lines unlock via `Unlock` (flags, held items, weapon tier, level, reputation); no late gear at the first merchant. Buy price must exceed the sell price (validator). Recipes/blueprints are unlimited per player (`isUnlimitedLine`). |
| Weapon upgrades | `merchants.ts` `UPGRADE_COSTS`, `upgradeWeapon` | Needs the `recipe_<weaponId>` item (ids from `combat/weapons.ts`), gold, profile materials, items, a smith whose `upgradeCeiling` allows the tier, and for Tier IV the flag `flag_forge_<family>_t4`. |
| Biomes, zones, hazards | `biomes.ts` `BIOMES`, `ZONE_OFFSETS` | Overlay on an EXISTING island (no new island). A zone with a hazard or gate needs a `ZONE_OFFSETS` entry (offset from island centre; validator checks it is on land). Every hazard needs a `warning`. |
| Gates | `biomes.ts` `GATES` | `key` item and/or `flags`, `opens` world flag, `prompt`, `at` offset (gates in one zone must be 5 m+ apart). Server: `IslandRuntime.tryGate`, client message `isl_gate`. |
| Fetch quest | `biomes.ts` `FETCH_QUEST`, `quests.ts` | Own seabed object (x, z validated: sea, 2.5 m+ deep, one breath, near its island). Server grants its item on the dive event (`IslandRuntime.onDiver`); quest consumes it with a `deliver` objective. |
| Boss | `boss.ts` `BOSS_WRECK_CAPTAIN` | Attacks (telegraph >= 0.6 s, recovery >= 1 s: validator), descending phases, `reward`. State machine: `createBoss / stepBoss / damageBoss` (pure, deterministic). |
| Boss rewards | `bossRewardBundle()` | The ONLY place. Granted once per player via `LandStore.grant('boss:<id>')`; `reward.worldFlags` set island-wide. Quests must not repeat these items. |

## Progression chain (current content)
1. Brannock (Sleeper's Isle) gives `q_sleepers_rudder_pin`: dive at (-470, 620), hand the pin in, claim: `wreck_manifest` + gold.
2. Manifest opens the captain's deck gate (`gate_wreck_vault`); `q_wreck_captain` (boss objective).
3. Boss defeat: `key_forge_gate`, `relic_tide_charm` (breath x1.25), three Tier II recipes, forge flags for Tier IV, `flag_wreck_captain_down` (world).
4. Rumour Rock forge: gate needs the seal + the world flag; its smith (ceiling IV) sells Tier III/IV recipes, forge ember, specialist ammo.

## Server authority
Client sends only requests (`isl_shop_open/buy/sell/upgrade`, `isl_gate`). The server checks range/ashore, stock, gold, keys,
and replies with the authoritative wallet. Boss hits come through `CombatSystem.bossTarget` (damage capped per hit). Duplicate
rewards are impossible: `LandStore.grant` dedupes by reward id and the quest engine by claim key.

## Adding a new island's content
1. Add a `BIOMES` entry for an island in `ISLANDS` (or add the island to `islands.ts` first, then ask the lead: it changes world gen).
2. Add zones + `ZONE_OFFSETS`, loot tables, a merchant, gates, then a boss (copy `boss.ts`, give it a new id and `reward.rewardId`).
3. Run `npx vitest run packages/shared/src/islands-mod packages/server/src/islands-mod`.

Known gaps: only one boss; no client rendering of hazard zones in the world; boss position is the arena centre; Rumour Rock has
no encounter spawns yet beyond data.
