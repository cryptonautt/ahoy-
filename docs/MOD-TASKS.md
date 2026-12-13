# AHOY Island Exploration Upgrade — 5 parallel goals

Source spec: `docs/new mod file`. Read it fully before starting. Rule #1: extend, never replace or break existing ship/sea/port/multiplayer gameplay.

Lead/supervisor: session **ahoy-2c** (owns Goal 1). All peers report to ahoy-2c via SendMessage.

## Working rules (all goals)
- Work in your own git worktree + branch off `v3.1-characters`: `git worktree add ../ahoy-<goal> -b mod/<goal> v3.1-characters`. Do not commit to `v3.1-characters` directly.
- Stay inside your owned paths. Need a change in someone else's area or a shared file (`packages/shared/src/protocol.ts`, `types.ts`, `index.ts`)? Message ahoy-2c; keep such edits minimal, additive.
- Data-driven: new content goes in new data files (shared/src/...), not giant scripts. Add validation + vitest tests next to the code.
- Before each report: build, run tests (`npm test`), check no regression in sailing/docking/swimming.
- Report to ahoy-2c at: (a) after your audit/plan (short), (b) each milestone done, (c) any blocker. Format: Implemented / Partial / Not done / Files changed / Tests run+result / Needs from others. Be honest; no claiming placeholders as complete.

## Goal 1 — ahoy-2c (lead): Audit, contracts, persistence, multiplayer authority, integration (M0, M7, M8)
Architecture audit doc (`docs/MOD-AUDIT.md`), shared schemas + validators for items/NPC/dialogue/quests/world-state, save/persistence extension, server-authoritative validation of loot/quests/purchases/damage hooks, design-decision log (cove vs atoll, death rules, multiplayer model), final regression + engineering report. Publishes the contract types the others consume within the first pass.

## Goal 2 — ahoy-eb: Sea-to-land and on-foot play (M1, spec §6, §19, §22)
Landing/disembark/re-board state machine, on-foot movement (walk/sprint/swim reuse), camera + input transitions, mobile/tablet controls, generic interaction detection + prompt (one-winner priority), ship continuity while ashore. Reuse existing docking/pier/shallows work. Owns `packages/client/src/world` player/camera/input and interaction prompt code.

## Goal 3 — ahoy-fd: NPCs, dialogue, quests, Saltborn Cay expansion (M2, M3, spec §9, §10, §13.3-4, §14, §15, §17, §19)
Quest framework (objective types, lifecycle, no duplicate rewards), NPC roster + state-aware dialogue, journal/objective UI, searchable containers/gatherables, Saltborn zones (Net Landing preserved, cove/wreck, watchtower ridge), intro chain, at least one visible world-changing task. Consumes Goal 1 schemas; until published, define data in your own files shaped to the spec and adapt.

## Goal 4 — ahoy-dc: Combat, weapons, enemies, characters (M4, spec §7, §11, §12)
Weapon data + 4 tiers (dagger, cutlass, Desert Eagle), weapon switching, stamina/parry/reload/ammo, enemy archetypes + AI states with telegraphs, hit feedback, loot drops, character model/animation upgrades within existing procedural approach and graphics budget (`docs/GRAPHICS-BUDGET.md`). Server validates damage (coordinate hook with ahoy-2c).

## Goal 5 — ahoy-81: Merchants, progression, additional islands, bosses (M5, M6, spec §13.1-2, §16, §18, §20)
Merchant stock scaling, weapon-upgrade economy on existing currency/inventory, crafting materials, quest-item protection, loot tables; next islands (reuse existing islands first: check `islands.ts`, campaign), biome enemies/hazards, keys/relics/gates, underwater fetch quest reusing existing diving, one boss with rewards/unlock flags.

## Integration order
1. All: audit your area, report plan to ahoy-2c.
2. ahoy-2c publishes contracts (`packages/shared/src/mod/`).
3. Goals 2–5 build against them; ahoy-2c merges branches one at a time into an integration branch `mod/integration`, running full regression.
