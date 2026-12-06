# Quests, NPCs and Saltborn Cay (Goal 3)

Everything is data + one pure engine. Add content by adding data; no new scripts.

## Where things live
| What | File |
|---|---|
| Schemas (QuestDef, ObjectiveDef, NpcDef, DialogueDef, events, effects) | `packages/shared/src/quests/types.ts` |
| Engine (pure reducer over contract `LandProgress`) | `quests/engine.ts` |
| Dialogue evaluation (`showNode`, `choose`, `beginTalk`) | `quests/dialogue.ts` |
| Wire messages + parser | `quests/protocol.ts` (`QuestC2S` / `QuestS2C`) |
| Saltborn quests, NPCs, dialogue | `saltborn/quests.ts`, `npcs.ts`, `dialogue.ts` |
| Zones, containers, gatherables, structures, encounters | `saltborn/zones.ts` (placed by search on the generated island layout; `settlements.ts` untouched) |
| Ids (items, npcs, zones, flags, quests) | `saltborn/ids.ts` (items must exist in `islands-mod/items.ts`; a test checks) |
| Server handler | `packages/server/src/quests.ts` (`QuestService`, host supplies `QuestCtx`) |
| Client | `world/quest-world.ts` (state + interactables), `world/quest-props.ts` (3D), `ui/quest-ui.ts`, `ui/journal-model.ts`, `ui/quest-wiring.ts` |

## Adding content
- **Quest**: append a `QuestDef` to a list and register with `indexQuests`. `prerequisites.quests` must be *claimed*; `autoStart` starts when prerequisites hold; `after: [objectiveId]` orders objectives, otherwise any order; `optional` never blocks; `rewards` (gold, items, flags, unlocks) and `worldChanges` (flags) are granted once on claim.
- **NPC**: add an `NpcDef` (anchor = building/zone, resolved against the layout; named NPCs stand at fixed posts, not routine villagers) and a `DialogueDef`. Variants are first-match-wins; conditions: `met`, `quest` status, `flag`, `item`, `objective`, `not`. Actions: `accept`, `claim`, `event`, `shop`, `train`, `board`.
- **Container / gatherable / structure / encounter**: add to `saltbornLayout()`. Tests check dry land, clear of buildings and trees, unique ids, and that every quest target resolves.

## Engine events (`applyEvent`)
`talk, visit, collect, deliver, kill, clear, search, repair, activate, find, dive, carry, boss, return, discover`. `grantItem` feeds `collect`/`find`; `deliver` consumes items. Server systems call `QuestService.report / grant / encounterCleared(pids[]) / departed`. Clients never send kills, items or rewards; they send intents (`npc_talk`, `search_container`, `gather`, `repair_structure`, `enter_zone`) and the server checks range and state.
Things done *before* accepting a quest (search, visit, clear, items held) are remembered (`container:<id>` in `claimedRewards`, `visited:<id>` / `cleared:<id>` / `met:<npc>` in `flags`) and credited on accept.

## Per-player vs shared
- **Per player** (`LandProgress`): quest state, objective counters, items, reward flags, container-searched keys, met/visited/cleared marks, claimed reward keys (`quest:<id>#<cycle>`). The hidden cache and the repair prompt use these.
- **Shared** (`IslandWorldState`): only quest `worldChanges` flags (e.g. `flag_net_landing_dock_repaired`, `flag_saltborn_cove_cleared`) and `clearedEncounters`. They drive visuals for everyone; objective credit stays per player.
- Gatherable regrowth is server memory only (not persisted).

## Known gaps
Dialogue `shop`/`train`/`board` do not open UIs yet (waiting on `openIslandShop`); no in-game screenshot of the 3D props; real-HUD overlap check pending.
