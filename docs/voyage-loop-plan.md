# Voyage Loop — Phase 0 Plan

Branch: `feature/voyage-loop` (from `v3.1-characters`). **No code has been changed.** This is the plan awaiting approval.

Method note: the repo was surveyed by two read-only subagents; file:line references below come from those surveys. I spot-checked `Modal.confirm`, `ISLANDS`, `gate_forge_ridge`, `PlayerProfile.campaign?`, the `?cast=1` hook and the `boss`/`deliver` objective kinds myself. I have not run typecheck or tests yet (no baseline recorded). Paths are under `packages/` unless noted.

## 0. Headline findings (these change the brief)

1. **AHOY is a server-authoritative multiplayer game, not a client-only slice.** Gold, items, quests and profiles live on the server and the client only mirrors them (`docs/SPEC.md:21`, `client/src/state/store.ts`). "Use the existing save system" therefore means the **server** JSON persistence (`.data/checkpoint.json`, `profiles.json`), not localStorage. Every feature that touches gold, items, quests, bind point or timers needs server code and new wire messages.
2. **Currency and inventory already exist** (`PlayerProfile.gold`, `LandProgress.items`, `LandStore.grant/spend`). So the "STOP and propose a currency" rule for feature 3 does **not** trigger.
3. **A quest engine already exists** (`shared/src/quests/*`, `LandProgress`, `RewardBundle`, gates in `shared/src/islands-mod/biomes.ts`). The loop should be built as data on top of it, not as parallel state.
4. **Several things named in the brief do not exist or differ:**

| Brief says | Reality |
|---|---|
| Islands in `packages/client/src/world/islands.ts` | Data is `shared/src/islands.ts:7-27`; the client file only builds meshes. |
| Island viewer `?island=<id>` | **NOT FOUND.** Only `?cast=1` (`client/src/main.ts:17`) and `?cutscene=demo` exist. I cannot "not break" it; I'll treat it as absent. |
| Rock barrier at Rumour Rock | **NOT FOUND.** Closest: `gate_forge_ridge` (`biomes.ts:107`), a door-style gate needing `key_forge_gate` + `flag_wreck_captain_down`. |
| Storm walls | **NOT FOUND.** Storms are visual atmosphere only. |
| Faction "fighters"/champions | **NOT FOUND.** Land enemies are procedural (`shared/src/combat/enemies.ts`); archetype `elite` is displayed as "Champion" but `EnemyView` has no name field. Ship crews are anonymous. |
| Quest NPCs in `world/quest-props.ts` | Only Saltborn Cay NPCs are placed there. Brannock (shipwright, Sleeper's Isle) has data but is not drawn. |
| Chart/rumour/tavern system | Only the `chart_saltborn_next` item id, a `rumors` NPC service and a tavern *building*. No tavern UI, no chart system. |
| Harbor Quartermaster / Fisher / Tavern Guide | Exist as **decorative** figures on faction harbor piers (`client/src/world/harbors.ts:41-46`). No interaction, no harbor shop/dialogue UI. |
| Shrine | **NOT FOUND.** Lighthouses exist (harbor `props.ts:328`; settlement building kind). |
| Game clock | Only a **stateless, real-time, shared** day/night function (`shared/src/atmosphere.ts`, 24 real minutes/day). Nothing stored, nothing skippable. |
| Bind point / home port | **NOT FOUND.** Swimmers respawn aboard their own ship after 5 s; a sunk ship returns the player to the lobby. |
| Fishing rod/bait/species | **NOT FOUND.** Fishing is a ship *station* with a weighted roll (`balance.ts:239`) yielding generic `fish` cargo. `client/src/world/fish.ts` is ambient visuals only. |

## 1. What exists, per feature

### F1 Chart-fragment quest chain
- Quest schema `QuestDef/ObjectiveDef/NpcDef/DialogueDef`: `shared/src/quests/types.ts`; reducer `engine.ts`; dialogue `dialogue.ts`; wire `quests/protocol.ts`; server `server/src/quests.ts`; per-player state `LandProgress` (`shared/src/mod/contract.ts`).
- Objective kinds already include `talk`, `find`, `boss`, `kill`, `clear`, `return`, `deliver`. Rewards: `RewardBundle {gold, items, flags, unlocks}`, idempotent via `LandStore.grant(playerId, rewardId, bundle)` (`server/src/land-store.ts`).
- Dialogue UI: `client/src/ui/quest-ui.ts` (`showDialogue`), wiring `quest-wiring.ts`, interact prompt `interact-prompt.ts`. Dialogue supports `variants[].when`, so per-champion lines are pure data.
- Faction leaders exist as lore in `shared/src/campaign.ts:41-47`: Admiral Ceda Vance (Ember), Wren of the Salt (Saltborn), Captain Rook Harrowgate (Tide Reavers), The Stormcaller. Reference models for them exist in the cast (`reference-cast.ts:7-18`).
- Reusable boss pattern: `BOSS_WRECK_CAPTAIN` (`shared/src/islands-mod/boss.ts`), reports `{kind:'boss', target}` to the quest engine (`server/src/islands-mod/runtime.ts:143`).
- Gap: Tavern Guide has no interaction; there is no tavern location on a faction harbor.

### F2 Gear that opens places
- Gates: `Gate{id,islandId,zone,key?,flags?,consume?,opens,hint,prompt,at}` + pure `gateOpens(g, items, flags)` (`biomes.ts:87-108`); client door interactables `ui/island-hud.ts:45-53`; server handler replies `{t:'isl_gate', ok, reason?}`. `hint` text already gives in-world "what you need" messaging.
- Dive: server `setDive/stepDive` (`server/src/world/swimmers.ts:250`), `DIVE` constants (`shared/src/islands.ts:155`), client `ui/dive.ts`, `world/underwater.ts`. Sleeper's Isle already has a dive quest (`q_sleepers_rudder_pin`, `sleepers_tidepools`) that is **not gated**.
- Gap: no storm wall, no rock barrier, no sail/cannon "gear" concept, no Saltborn gear.

### F3 Fishing economy
- Gold: `PlayerProfile.gold` (banked), `ShipPrivate.purse` (unbanked), cargo `fish|materials|trade_goods|treasure` with `CARGO_VALUE` / `HARBOR_SELL_MULT` (`balance.ts ~256`). Items: `ITEMS` registry (`shared/src/islands-mod/items.ts`), merchants `MERCHANTS` (`merchants.ts`), shop UI `ui/island-shop.ts`, wallet `isl_shop_*` messages.
- Fishing roll: `server/src/world/world.ts ~599-620`; event `fish_caught`.
- Gap: rod, bait, fish species, harbor Fisher/Quartermaster interaction.

### F4 Shipwright + rest
- `shipwright-repair-master` model; harbor pier figure (`harbors.ts:43`); Brannock NPC data `shared/src/npcs-extra/sleepers.ts` (`workbench` service, undrawn). `deliver` objective consumes items. Hull upgrade path: `UPGRADE_COSTS` in `merchants.ts`.
- Clock: see headline. No stored clock; only `?tod=` / `__ahoyAtmo.set()` local sky override.

### F5 ConfirmCard
- Existing: `client/src/ui/modal.ts` `Modal.confirm({title, body, confirmLabel, cancelLabel, danger, onConfirm})` — parchment panel, `ui-btn is-primary/is-danger`. Used at `lobby.ts:540` (pledge faction), `lobby.ts:673` (craft), `hud.ts:548` (abandon voyage), `account.ts:154` (log out). **No** `window.confirm` anywhere.
- Style tokens: `styles.css:20-36`, `theme.css`, DOM helpers `ui/dom.ts` (`h`, `button`).
- Gap: no icon/price/✓✗ variant.

### F6 Bind-point respawn
- Existing: swimmer respawn (`swimmers.ts ~428-483`, `GAMEPLAY.swimmerRespawnSec`), ship-sink → lobby (`server/src/voyage.ts ~480-515`), ships launch at `HARBOR_POSITIONS[faction]` (`server/src/lobby.ts:81`).
- Gap: no bind concept, no shrine.

## 2. Per-feature design

Design principle: **server-authoritative, additive-only save changes, data in one config file.**

### Tunables file (all features)
New `shared/src/voyage/config.ts` (shared so server validates the same numbers the client displays): every price, timer, drop weight and reward, each commented `// tunable starting value`. This is the single place you tweak.

### F5 ConfirmCard (build first — everything else uses it)
- New: `client/src/ui/confirm-card.ts` (+ small `confirm-card.css`, or reuse styles.css tokens), `confirm-card.test.ts`.
- Shape: `confirmCard({icon, title, info, price?, onConfirm, onCancel?, danger?})`, built on `Modal` so Esc/backdrop/focus/touch behaviour is inherited. ✓ / ✗ buttons.
- Touch only where needed: I will port **only** call sites I edit anyway (likely none of the four existing ones; they stay on `Modal.confirm` unless you want them swapped).
- Save/server impact: none.

### F1 Chart-fragment chain
- Data (new `shared/src/voyage/`): `chain.ts` (4 steps, per-faction: fragment item, island, champion, reward, defeat line, Guide follow-up line), `quests.ts` (QuestDefs), `dialogue.ts` (Tavern Guide dialogue with per-step `variants`).
- State: reuse `LandProgress.quests/items/flags` (items `chart_fragment_<faction>`, flags `voyage_champion_<faction>_down`, `voyage_final_open`). **No save-format change.**
- Champions: spawn a named `elite` variant via `enemyVariant`/`EnemySpawn.encounterId` in a per-faction encounter; completion by the existing `onEncounterCleared` hook / `boss` report. Display name needs a small optional `name` on the enemy view *or* a client-side id→name map (the latter avoids a protocol change — preferred).
- "Defeats **or boards**": boarding gives anonymous crews only; I propose land-defeat as the primary path and defer boarding (open question Q3).
- Client: Tavern Guide interactable on a harbor pier (`harbors.ts` already places the model; add interact registration via `interact.ts`), dialogue through the existing `QuestUI`.
- Server: new quest/dialogue defs registered in `server/src/quests.ts`; champion spawn in `server/src/island-mod.ts`. **Protocol change: none expected** (uses `npc_talk/npc_choose`, `quest_state`).
- Multiplayer: per-player state; champion kills are per-player credit but the enemy is shared and respawns per `respawnSec`.
- Proposed island mapping (needs your OK): Tide Reavers → **Crescent Bay**; Ember Fleet → **Lone Palm**; Saltborn → **Saltborn Cay** (reuses the existing Saltborn content); Stormcallers → **Rumour Rock**; final destination → **Sleeper's Isle** sunken vault.

### F2 Gear that opens places
- Reuse `Gate` + `gateOpens` with new gates and gear items/flags (`gear_stormcaller_sail`, `gear_tide_charm`, `gear_ember_cannon`, `gear_saltborn_*`).
- Tide charm / Sleeper's Isle dive: add a server check in `setDive` when the swimmer is inside the Sleeper's dive zone and lacks the charm → refuse + client message "The deep water here needs a tide charm". Uses the existing swim system.
- Ember cannon / Rumour Rock: there is no barrier mesh. I'd add one simple low-poly rock-wall prop with a gate (`opens` flag removes it) — OR reuse `gate_forge_ridge` semantics with an added `gear_ember_cannon` requirement. Barrier prop is small but is the only new mesh.
- Stormcaller sail / storm walls: **does not exist.** Needs (a) a visual (reuse atmosphere storm cloud ring, no new heavy mesh) and (b) a server-side ship-movement restriction in `world.ts` physics. This is the riskiest item in the brief (touches the ship sim). See Q4.
- Saltborn reward proposal: **"Salt-ward lantern"** — unlocks the existing Saltborn night/hidden zone/vault content (hidden routes via `discover` objectives) so it needs no new mechanics. Alternative: Saltborn Cay hidden cove gate. See Q5.
- "Never silent": every gate carries `hint`; sea/dive blocks send a toast through `store.toast`.
- Server/protocol: reuses `isl_gate`; dive/storm blocks need a new small reason string in an existing message or a `toast`-style server message → **may touch `protocol.ts` (ask first)**.

### F3 Fishing economy
- Items (shared `ITEMS`): `fishing_rod`, `bait` (stackable), 4 fish: e.g. `fish_sprat` / `fish_mackerel` / `fish_snapper` / `fish_gilded_eel` with different `sell`. Prices/weights in config.
- Catch: new on-foot/pier fishing action when rod equipped (consumes 1 bait), roll on the server using the config table. Existing ship-station fishing is left untouched (it feeds the food store).
- Merchants: add Fisher (sells rod/bait) and Quartermaster (buys fish) to `MERCHANTS`; open the existing `island-shop.ts` UI from a harbor interactable. Buy/sell go through ConfirmCard.
- Note: `docs/QUESTS.md` states the dialogue actions `shop/train/board` do not open UIs yet — wiring that is part of this feature.
- Save: items in `LandProgress.items` (existing). Gold in `profile.gold`.
- Protocol: reuses `isl_shop_*`; fishing cast/reel needs a **new C2S message** (ask).

### F4 Shipwright + rest
- Shipwright quest as a `QuestDef` (`deliver` supplies → ready-flag). "By tomorrow" needs a clock; none is stored.
- Proposed: a small **per-profile "voyage day" counter** (integer day index, stored on the profile), plus `readyOnDay`. Rest at the tavern advances the day counter (ConfirmCard: "Rest until morning? <price>"), and the server also advances it naturally by atmosphere day rollover. We cannot skip the **shared** sky for other players; rest only fast-forwards the *player's* day counter (and optionally their local sky). See Q6.
- Hull upgrade: apply via the existing profile ship upgrade path (to be read in detail at build time; exact hook not yet located — flagged).
- Save: **new optional `PlayerProfile` fields** (additive) → shared type change (ask).

### F6 Bind point
- Shrines don't exist: use harbor lighthouses (already modelled) as the bind interactable on each faction harbor and settlement `lighthouse` buildings on islands (no new mesh).
- "Set as home port?" via ConfirmCard → new C2S message `set_bind {pointId}`; stored as optional `PlayerProfile.bindPoint?: string`.
- Respawn: on-foot/swimmer death respawns at the bind point (if on that island) instead of aboard the ship; ship sinking sets the next launch position to the bind harbor. Defeat inside the fast swimmer-respawn loop is server code in `swimmers.ts`.
- Because respawn today is deliberately "back aboard your ship", changing it is a gameplay decision (Q7).

## 3. Save / persistence impact
- **No existing-save breakage planned.** Everything is additive: items/flags/quests go in `LandProgress` (existing maps); new optional `PlayerProfile` fields (`bindPoint?`, `voyage?{day,timers}`) default in `ProfileStore.create` and are clamped in `normalizeProfile` (same pattern as `campaign?`/`prizeShips?`). Old files load unchanged. No version bump, so no migration needed. The checkpoint also has no migration chain (a version mismatch throws), which I will not touch.
- Reload survival: server restart keeps `checkpoint.json`; client reconnect re-receives `welcome`/`quest_state`. Test via `Game` headless (`new Game({dataDir})`) round-trip tests.

## 4. Server / multiplayer / protocol impact (all need your approval)
Contract files (`shared/src/protocol.ts`, `types.ts`, `balance.ts`) are marked "do not edit without the lead" in SPEC.md. Needed changes:
- `types.ts`: optional `PlayerProfile` fields.
- `protocol.ts` (or a new `voyage/protocol.ts` sub-protocol like `QuestC2S`, which avoids touching `protocol.ts` core beyond adding it to the union): `fish_cast`, `set_bind`, `rest`, maybe `block_reason`.
- Server: `profiles.ts`, `land-store.ts` hooks, `swimmers.ts`, `quests.ts`, `island-mod.ts`, `world.ts` (storm wall).

## 5. Tooling / testing facts
- `npm run typecheck`, `npm test` (vitest, ~124 existing test files), `npm run dev` (client :5173, server ws :8787), `AHOY_PERSIST=0` to disable persistence.
- No Playwright/Puppeteer installed. `npm run e2e` drives real Chrome by CDP via `CHROME_PATH` (default a Windows path). For screenshots I need a Chrome/Chromium path in this Codespace or permission to use the built-in browser tool. See Q8.
- Baseline typecheck/test counts not yet recorded; I'll record them before Phase 1.

## 6. Open questions for you
1. **Server vs client-only.** I plan server-authoritative (matches the codebase). Confirm, and approve the additive `PlayerProfile` fields + new sub-protocol messages (needed for F3/F4/F6; F1/F5 need none).
2. **Island mapping** (Crescent Bay=Tide, Lone Palm=Ember, Saltborn Cay=Saltborn, Rumour Rock=Stormcaller, final=Sleeper's Isle). OK, or different?
3. **"Defeat or board" champion.** Boarded crews have no captain entity. OK to ship land-defeat of a named champion and defer a boarding path?
4. **Storm walls** require ship-physics restriction on the server (new, risky). Accept a minimal version (a circular storm ring around one zone that slows/pushes ships back without the sail, with an in-world toast), or reduce scope to a visual + soft block?
5. **Saltborn reward**: "Salt-ward lantern" (opens hidden Saltborn Cay cove/vault)? Or another idea?
6. **Time/"tomorrow".** The only clock is shared real-time. Accept a per-profile day counter (rest advances only the player's own counter)? Alternative: define "tomorrow" as the next atmosphere dawn (real-time ≤24 min) and make Rest skip *your* timer only.
7. **Respawn semantics.** Today on-foot death returns you to your ship in 5 s. OK to change to "respawn at bind point when ashore on its island"? What for sunk ships: launch at bind harbor?
8. **Screenshots.** Is Chrome/Chromium available (give `CHROME_PATH`), or may I use the Claude desktop built-in browser? Otherwise I can't produce the required screenshots and will say so.
9. **Island viewer** `?island=<id>` doesn't exist. Skip? (I won't build it unprompted.)
10. **`package-lock.json`** has an unrelated uncommitted change that came across from the previous branch. I'll leave it unstaged in every commit unless told otherwise.
11. Shall I port the four existing `Modal.confirm` sites to ConfirmCard? Default: no.

## 7. Proposed build order
Deviation from your priority list, with reason: **F5 ConfirmCard first** because buying, selling, quest accept, rest and bind all consume it, and it has zero server impact.
1. F5 ConfirmCard
2. F1 Chart-fragment chain (core loop; quests/dialogue data + 4 champions + Tavern Guide interact)
3. F2 Gear gates (dive gate, rock barrier, Saltborn gate, storm wall last)
4. F3 Fishing economy
5. F6 Bind-point respawn
6. F4 Shipwright + rest (depends on day counter and ConfirmCard)

Each step: typecheck + full tests + new unit tests + browser check + screenshot to `docs/voyage-loop-shots/` + commit.

## 8. Status

Branch `feature/voyage-loop`. All six features are built, unit-tested and committed. **Browser checks were NOT RUN** (no browser in this Codespace; you chose to verify visually yourself), so `docs/voyage-loop-shots/` does not exist and no screenshot was taken.

| Feature | Commit | State |
|---|---|---|
| F5 ConfirmCard | 0b0e13d | Done. Used by buy, sell, accept quest, rest, set home port. |
| F1 Chart-fragment chain | 0dbb6e2 | Done (land defeat only; "board the champion" deferred). |
| F2 Gear that opens places | db30ec3 | Done. Barrier is a visual plus a gate, not a physical collider. |
| F3 Fishing economy | 411c00d | Done. |
| F6 Home port | 6d127fb | Done. |
| F4 Shipwright + rest | b8c13e0 | Done. |

### Left / known gaps
- Browser run-through of every feature (NOT RUN).
- ~~Boarding a champion's ship~~ Done as a faction-agnostic route: NPC hulls have no faction, so seizing `VOYAGE.boarding.prizesNeeded` (3) ships while a chain step is active counts as beating that champion (`shared/src/voyage/boarding.ts`, `IslandMod.onPrizeSeized`). Counter is a `board:<quest>:<n>` flag in `LandProgress.flags`. Not play-tested.
- Rumour Rock barrier now blocks walkers with a 2.6 m solid circle (`barrierPush`, `world.walkBlock`); players can likely still walk around it. Not play-tested.
- Storm wall is a server-side ship push-back plus a notice, with a simple cylinder visual.
- The tide-charm gate also gates existing Sleeper's Isle diving (a 30 m rudder-pin pool is exempt), and the storm wall also gates existing Lone Palm access.
- `?island=<id>` viewer does not exist, so it could not be checked.
- `deck-parity.test.ts` fails on this branch and failed before my changes.
- `package-lock.json` has an unrelated change that I left out of every commit.

### Save impact
No `PlayerProfile` change. Everything rides existing `LandProgress` (`flags`, `items`, `quests`, `claimedRewards`): `bind:<id>`, `rest:<n>`, `readyday:<n>`. Existing saves load unchanged.

### Protocol additions (all additive)
`isl_fish`, `isl_bind`, `isl_rest` (islands sub-protocol, `ClientMessage`); `QuestDef.startItems?`; `Gate.reward?`; `DialogueView.choices[].accept?`; `ConfirmOpts.onCancel?`.

### Tunables (all in `packages/shared/src/voyage/config.ts`, each commented as a starting value)
Line numbers are for commit time; `grep -n tunable` finds them.
- champion respawn / leash: lines 5-8
- per-faction champion hp and gold: 12-15
- starterDiveFreeRadiusM: 19
- stormWall padM / noticeCooldownSec / hitSpeedMult: 23, 25, 27
- cave and barrier cache gold: 31-32
- fishing: rodPrice 36, baitPrice 37, baitStock 38, baitStackMax 39, castCooldownSec 40, spotReachM 41, nothingWeight 42, fish table (4 types: price and weight) 44-49
- bind: reachM, launchOutM: 53-54
- shipwright: supplyItem, supplyQty, readyAfterDays, hullBonusFrac: 59-62
- rest: price, days, reachM: 66-68
- finalGold 70, finalZoneRadius 72
