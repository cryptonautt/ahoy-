# AHOY v4 — Ship Mechanic Spec task board

Source: *Ahoy Ship Mechanic Specification* (PDF, 3 pages). Worktree: `C:\Users\victo\Desktop\GAME-v4`, branch
`v4-ship-mechanics` (from baseline `efb20f4`). The v3 character sessions still own the main tree
`C:\Users\victo\Desktop\GAME`. **Never run git checkout/switch/stash/reset/clean there.**

## Decisions (lead, from the analysis; user did not change the defaults)
1. **Station occupancy:** one body per physical *spot*. Spots per tier = `STATION_SPOTS` (shared/balance.ts). Humans
   take precedence; NPC assignments are capped at `spots − humans at that station`. A full station refuses
   `set_station` (emits `station_full`).
2. **Eating:** stays automatic. The Food Store is a visible prop (tier 2+), not a required station.
3. **Ammo:** one shared pool per ship. The Ammo Crate becomes a refill station in Phase C (proximity interaction). No
   personal guns yet.
4. **Hunger visibility:** crew only, in both camera views. Outsiders learn it only by boarding/inspect.
5. **Number tweaks are DEFERRED** (cutter gun count, Sovereign length). They change hull geometry and deck anchors that
   the v3 deck-crew agents are calibrating right now. Revisit after v3 merges.

## Phase A — contract (lead, DONE)
- `Hole` gains `side: HullSide`, `along` (−0.5 stern … +0.5 bow, fraction of length) and `height` (0 waterline … 1 gunwale).
- `ShipPublic.holes: Hole[]` (public now) and `ShipPublic.sailDamage: number` (0..1).
- balance: `SAIL_DAMAGE`, `LIST`, `HOLE_PLACEMENT`, `STATION_SPOTS`.
- rules: `shipLocal`, `holeFromImpact`, `listAngle` (+ = heeled down to PORT), `hullFreeboard` (same formula as client
  ships.ts), `stationSpots`, `effectiveMaxSpeed({..., sailDamage})`.
- protocol: `hit` event gains `holeId?` and `sailTorn?`; new event `station_full {shipId, playerId, station}`.
- Server compile stubs: holes placed by `holeFromImpact` in `applyHit`, breach holes at the waterline, `holePublic`,
  `ServerShip.sailDamage`, `normalizeShip` migration.

## Phase B — visible damage
| Tag | Task | Owner | Files |
|---|---|---|---|
| **S1** | Sail tearing on hits (`SAIL_DAMAGE.tearChance/perTear`), `hit` event carries `holeId`/`sailTorn`; sail mending by repair crew AFTER sabotage and holes; pass `sailDamage` into `effectiveMaxSpeed` everywhere it is called | Agent S | `server/src/world/{world,ship,combat}.ts` |
| **S2** | Station spots: enforce `STATION_SPOTS` for `set_station` (emit `station_full`, keep old station) and `assign_npc` (cap, emit `station_full` to the captain); re-cap NPCs when a human joins a station; fishing keeps using `fishersAllowed` = spots.fishing | Agent S | `server/src/world/world.ts`, `server/src/game.ts` (message handling only) |
| **S3** | Tests: holeFromImpact/listAngle/shipLocal/effectiveMaxSpeed(sailDamage) unit tests; server tests for spot caps, sail tear/mend, public holes; update `scripts/scenarios.ts` + `scripts/smoke.ts` assertions if they inspect holes | Agent S | `shared/src/rules/v4.test.ts` (new), `server/src/*.test.ts`, `scripts/{scenarios,smoke}.ts` |
| **F1** | Effects for damage: `holeLeak` (water jet/spray at a hull point, strength by severity, inward when below the waterline), `lowHullSmoke`, `sailTear` (cloth scraps burst), `breachGush` | Agent F | `client/src/world/effects.ts` |
| **F2** | New module `client/src/world/hull-damage.ts`: given a ShipVisual-like interface and `ShipPublic`, keeps hole decal meshes (dark splintered patch + plank patch when severity falls) on the hull side at (side, along, height), drives F1 effects, exposes `listRoll(s)` and `sailTatter(s)` values. Must be wire-able later with ~5 lines in entities.ts (documented hook) | Agent F | `client/src/world/hull-damage.ts` (new) |
| **W1** | *(after v3 frees ships.ts/entities.ts)* Wire hull-damage into entities.ts; ship list from `listAngle`; torn-sail visual (sail mesh tatter/holes by sailDamage); switch ships.ts freeboard to `hullFreeboard` | Agent W | `client/src/world/{entities,ships}.ts` |
| **U1** | *(after v3 frees ui/**)* HUD: station bar shows `used/spots` per station, grey out full ones, toast on `station_full`; holes row lists side ("2 port · 1 starboard"); sails row | Agent U | `client/src/ui/{hud,content,feed}.ts` |

## Phase C — on-board view (design first)
| Tag | Task | Owner |
|---|---|---|
| **C0** | Design doc `docs/v4-onboard-design.md`: camera toggle (key, touch), walking model (client-side movement on deck surfaces, position broadcast at low rate, server validates station *claims* by spot index + distance), input conflicts with sailing/station keys, captain spawns at helm, last-known position, ammo-crate/food-store interactions, how crew.ts anchors and walking players coexist, protocol additions, perf | Agent P (read-only + that doc) |
| **C1–C4** | Implementation lanes from C0 (protocol, server claims, client walking + camera, UI) | after C0 + v3 merge |

**Carry-over from v3.1 in-game measurements (game-34, 13:18):** deck.ts bail spacing ≥ 1.5 m, repair ≥ 1.3 m from guns,
cannon edge margin 0.75 → handed to C1 (both deck copies). **C2 must add a closer sea-camera zoom**: the default is
~70 m from a brig and ~112 m from a Sovereign, min zoom 28/45 m, so crew read as specks. After merging v3.1, re-run
`scripts/ingame-cast-shots.ts` (ports 8831/5431/9331) and check placement.json.

**Pending merges from the main tree (uncommitted there as of 18:18):** (1) an unclaimed "graphics upgrade first pass"
(docs/GRAPHICS-UPGRADE.md; touches ships.ts, ocean, sky, textures, quality) — conflicts expected in ships.ts; (2) game-aa's
second graphics pass: new world/post*.ts, camerafx*.ts, atmosphere/weatherfx/clouds/birds/backdrop*.ts,
shared/src/atmosphere.ts, edits to world/index.ts (render-loop hook — overlaps C2), sky.ts, ocean.ts, waves.ts (storms
raise wave amplitude via the shared sampler; v4 roll/flood already use waveHeight()); (3) game-18's character asset pass
(characters/**, reference-cast GLBs).

## Phase D — interiors (after C)
Lower deck / hold (tier 2+) with rising water plane and holes visible from inside; cabin / wheelhouse (tier 3+); portholes;
cargo hatch; cutaway hull rendering when on board. Design doc first (D0).

## Verification each phase
`npm run typecheck`, `npm test`, `npm run smoke`, `npm run scenarios`; CDP screenshots of all five tiers; two-browser
check that a hole shot by A shows on B's view of A's ship (spec §6 "same live state").

## Rules for lanes
- Lanes never edit each other's files. Contract change requests go in the final report, not edits to shared/.
- Shared v3 character fields (Appearance, CrewPublic, ShipPublic.crew, SwimmerPublic.look, PlayerProfile.look) are
  frozen — append only.
- Work ONLY in `C:\Users\victo\Desktop\GAME-v4`. Do not touch `C:\Users\victo\Desktop\GAME`.
- Ports: avoid 5193, 9293, 8787, 5291 (used by other sessions). Pick ports in 8890–8899 for any server you start.
