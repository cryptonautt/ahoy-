# AHOY Island Upgrade — Engineering Report (branch `mod/integration`)

Spec: `docs/new mod file`. Split: `docs/MOD-TASKS.md`. Decisions: `docs/MOD-AUDIT.md`. Area guides: `docs/QUESTS.md`, `docs/ISLANDS.md`.

## Verification state (honest)
| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npx vitest run` | 1324 pass / 1 fail. The fail is `shared/src/deck/deck-parity.test.ts` ("document is not defined"); it fails on the original branch too |
| `npm run build` | pass |
| `npm run smoke` | pass (includes jump overboard, swim, return aboard) |
| `npm run scenarios` | pass (v2, v4, v4 on-board) |
| `npm run responsive` | PARTIAL: one phone size ran (no touch overlap; Journal button 40 px, since fixed to 44 px, not re-run); second size timed out; 30 of 35 checks never ran |
| Real browser play of ANY new feature | NOT DONE. No live check of landing, prompts, dialogue, shop, combat, boss, HUD, props or camera. Software rendering is too slow for the e2e harness |
| Multiplayer with several clients | NOT DONE (server logic is unit/integration-tested only) |
| Mobile profiling / frame rate | NOT DONE |

## Implemented (code + tests)
- Sea-to-land: server-validated `disembark`/`reboard`/`sprint`, landing validation with reasons, ship continuity (sails furled when nobody aboard), one-winner interaction prompt, touch RUN button, modal input hold.
- Quests/NPCs: data-driven engine (15 objective kinds, idempotent claims), 6 Saltborn NPCs with state-aware dialogue, Saltborn zones (cove/broken hull, palm scrub, ridge, Net Landing), 8-quest order-flexible intro chain, repairable landing stage, journal/dialogue UI, 3D props layer.
- Combat: 12 weapon defs (dagger/cutlass/Desert Eagle × 4 tiers), 8 enemy archetypes with telegraphed AI, server-validated intents, stamina/guard/parry/reload/ammo, animations and enemy figures, client controller/HUD/touch buttons.
- Economy: item registry, loot tables, 5 merchants with progression-gated stock, weapon upgrade recipes, quest items unsellable, shop UI.
- Campaign: biome overlay on the 5 existing islands (no new island), gates, underwater rudder-pin quest, one 3-phase boss with per-player once-only rewards, relic breath effect, boss/hazard/gate HUD.
- Persistence/authority: `LandStore` (per-player progress, shared world flags) saved in `checkpoint.json` (old saves load). Rewards idempotent; spends atomic; all island messages parsed strictly and validated server-side (`server/src/island-mod.ts`).

## Preserved
Existing messages, ship/sea/port flows and the Drowned Crown campaign untouched. Legacy `jump_overboard`/`dock`/`swim`/`return_to_ship` still work. No wallet/NEAR interaction added.

## Known gaps
- Unverified in a browser (see above), including camera snap on long landings (up to 34 m).
- No crouch/stealth, climbing, carryable heavy objects, hunger/survival meters.
- Boss and hazard zones have no 3D rendering; boss stands at arena centre.
- Beast enemy draws as a human figure; shrapnel/piercing pass-through, player knockback not implemented; combat tuning (player damage scale 0.3) is first-pass.
- No audio added. Only Saltborn has a full land loop; other islands have biome data, merchants and gates but few encounters (Rumour Rock has none).
- Only one boss; no new islands (jungle/volcanic) built.
- Land multiplayer: shared world flags, per-player progress and rewards; no instancing; no party scaling beyond boss HP.
- Quest "train"/"board" dialogue actions show a notice only.
- Encounters re-arm on server restart unless cleared; no respawn timers.

## Decisions awaiting product owner
Multiplayer model (shared flags, per-player rewards), no new survival meters, per-player boss rewards, Saltborn cove as the opening wreck (no separate atoll), one-boss scope.

## Next recommended milestone
A live play session on `mod/integration`: land at Saltborn, run the intro chain, fight the cove encounter, shop, then sail on; fix whatever the browser shows. Then multi-client test and mobile profiling.
