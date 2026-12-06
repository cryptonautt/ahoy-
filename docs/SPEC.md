# AHOY — Build Spec (Vertical Slice v0.1)

Source: *AHOY Game Design Document v1.0* (4 Nov 2026). Section numbers (§) refer to that GDD.
AHOY is a free-to-play 3D multiplayer pirate game (browser first): a shared ocean, four factions, captain/crew ships,
naval combat, hunger & flooding survival, merchant trading, and **extraction** — cargo is only safe once you bring it home.
Core tension (§2.2): *stay at sea for one more haul, or go home and bank it?*

## Architecture

```
packages/shared   TypeScript contract: types.ts, protocol.ts, balance.ts, rules/ (pure functions)   — lead-owned
packages/server   Node + ws. Authoritative fixed-tick simulation (TICK_RATE=20), lobby, profiles  — Agent A
packages/client   Vite + Three.js + plain DOM/TS
  src/main.ts, src/net/, src/state/   wiring, WebSocket, store                                       — lead-owned
  src/world/      3D ocean, ships, effects, camera, keyboard/mouse sailing+firing input             — Agent B
  src/ui/         lobby, HUD, trade window, station bar, voyage results, chat, toasts               — Agent C
packages/shared/src/rules/*.test.ts, scripts/smoke.ts   tests + headless bot smoke test             — Codex
```

* **Server authority (§19.3–19.4).** Clients send intent only (`ClientMessage` in protocol.ts). The server validates
  everything: ammo use, damage, cargo, gold, extraction, trades, crafting. A client can never award itself anything.
* All tunable numbers live in `packages/shared/src/balance.ts`. Never hardcode them elsewhere.
* Contract files (`types.ts`, `protocol.ts`, `balance.ts`, `rules/index.ts`, `client/src/net/*`, `client/src/state/*`,
  `client/src/main.ts`) must not be edited by agents. If you need a change, say so in your final report.
* Imports: `import { ... } from '@ahoy/shared'`. ESM everywhere. Server runs via `tsx`. Client via Vite.
* Coordinates: X/Z plane, +Y up, meters. `heading` radians, forward = (sin h, 0, cos h). Three.js `rotation.y = heading`
  points a +Z-facing model forward. Steer +1 = starboard (right) turn. Helpers in `rules/index.ts`.

## Vertical slice scope

**In scope**
1. Connect with a name → lobby. Choose one of four factions (§3) once per war. Profile kept server-side (in memory,
   optionally persisted to `.data/profiles.json`), reclaimed by token.
2. Lobby (§15.1): profile, banked gold/materials, owned ships, craft next ship (§4.2 order; costs in balance), buy ammo
   packs (§9.1), launch with an owned ship, or join an allied ship at sea that has free crew slots (§13.1), war info
   (faction scores, war end time), last voyage result.
3. Shared ocean (`WORLD_SIZE`) with 4 faction harbors at `HARBOR_POSITIONS`. Ships spawn just outside their harbor.
4. Sailing (§4.3): sail level 0–3 and steering; acceleration, turn rate, max speed from ship class × faction mods ×
   flooding/hull/hunger penalties (`effectiveMaxSpeed`). World edges clamp.
5. Crew stations (§2.3): `helm` (steer, sail, fire captain guns), `cannons` (fire broadsides/bow), `repair` (patch
   holes), `bail` (remove water), `fishing`. One player per station type is NOT required — many can bail/repair; fishing is
   limited by `fishersAllowed`. A solo captain must switch stations — that is the intended solo tension.
6. Cannons (§6.1, §9): port/starboard broadsides (`gunsPerSide` balls) and bow gun (`bowGuns`). Each ball costs 1 ammo.
   Out of ammo → cannot fire (`out_of_ammo` event). Reload timers per side. Server simulates ballistic projectiles; a ball
   hitting a hull (`pointInHull`, y < `CANNON.hitHeight`) deals damage and may open a hole; else `splash` on water.
7. Flooding & sinking (§5.3, §5.4, §6.3): holes → water inflow (`stepFlooding`), repairers patch, bailers bail.
   waterLevel 1 → sunk. Hull 0 → immediate sinking (repairs and bailing cannot save a destroyed hull). Sunk ships linger `FLOOD.sinkRemoveDelay` s then removed.
8. Hunger (§5.1–5.2): `stepHunger` each tick, auto-eats from food stores, penalties via `hungerPenalty`.
9. Fishing: crew at `fishing` station, ship speed < `FISHING.maxSpeed`, roll the `FISHING.table` every `attemptSec`
   (scaled by faction fishing mod & hunger). Fish fill the food store first (up to `foodStoreMax`), overflow to cargo.
10. Merchants (§8): `MERCHANT.count` invulnerable NPC ships (white sail, gold coin emblem), relocate every
    `lifetimeSec`, restock. Within `tradeRadius` the HUD trade window opens automatically. Buy ammo/food/materials/
    repair_kit (stored aboard as `repairKits`, no hold space); sell cargo at `MERCHANT_SELL_MULT` (better than harbor).
    Proceeds go to the ship **purse** (unbanked).
    Hull repairs (spec §2, `REPAIR`, server/src/world/hull-repair.ts): any crew member aboard sends `repair_hull`
    (Patch: materials; Overhaul: materials + 1 kit, also seals the worst hole). Paid up front, channelled (faster with
    repair-station hands), restores a fixed share of max hull on completion. The ship keeps taking damage meanwhile;
    sinking loses the repair. One at a time per ship. HUD "Repairs" block; keys H / Shift+H.
11. Extraction (§7): inside own faction harbor or a temporary extraction zone, below `EXTRACTION.maxSpeed`, the captain
    sends `extract` → `extractionPayout` banks 100%: gold and materials are each split evenly among crew
    (`splitLoot`). Whole crew returns to lobby with `voyage_end`. Faction score += banked gold.
    Server reads `process.env.PORT` (default `DEFAULT_SERVER_PORT`) so tests can run on another port.
12. Sinking loot (§6.4): `sinkSplit` → crew keeps ~15% (banked), a floating chest with the rest spawns; any ship touching
    it (`chestPickupRadius`) adds its value to their purse. Chest despawns after `chestDespawnSec`.
13. NPC smuggler ships (`NPC_SHIPS`) — wander, carry some trade goods, shoot back when a player ship is within aggro
    range. Solo players need targets (§13.3). Respawn after sinking.
14. Wrecks (`WRECKS`) — stop near one to salvage materials/trade goods over time (§17.2 light version).
15. Enemy-harbor protection: ships of other factions take `ENEMY_HARBOR_DPS` inside a harbor.
16. Chat: crew / faction / all.

**Deferred (phase 2)** — keep code open for these but do not build: swim-boarding & sabotage (§6.2, §15.5), NPC crew
assignment (§12), skills & levels (§10.3), reputation uses, war-end reset & Sea Shard conversion job, prize pool,
mobile touch controls, weather/day-night (§14.2), accounts/auth, matchmaking regions.

## Controls (desktop)

| Key | Action | Owner |
|---|---|---|
| W / S | raise / lower sail level (0–3) | world/ input |
| A / D | steer port / starboard (held) | world/ input |
| Q / E | fire port / starboard broadside | world/ input |
| Space | fire bow gun | world/ input |
| Mouse drag / wheel | orbit / zoom camera | world/ camera |
| 1–5 | station: helm, cannons, repair, bail, fishing | ui/ |
| X | extract (when allowed) | ui/ |
| T | toggle trade window when near merchant | ui/ |
| Enter | chat | ui/ (world input must ignore keys while a text input is focused) |

## Visual direction
Original look — not a recreation of any existing game. Stylized low-poly ocean, readable silhouettes, warm sunset palette.
Faction colors from `FACTIONS[f].color` on sails/flags. Merchants: bright white sail with a gold coin emblem (§8.1).
Treasure chests bob and glint. Extraction zones: tall translucent light pillars. Harbors: simple dock + lighthouse.

### Boarding capture
Press F aboard to jump, use movement keys to swim, and F within hull reach to climb an enemy vessel. On deck, damage its helm, then select Take control. Capture requires 12 uninterrupted action-seconds while helm sabotage remains active. Clearing that sabotage at Repair resets capture progress. Sinking, leaving the deck or dying prevents completion.
A successful boarder becomes captain at the helm; faction, steering and cannon permissions transfer. The ship keeps its class, design, hull, supplies and cargo. Defeated crew receive a captured voyage result and return to the lobby without banking the ship's loot. The boarder's former crew stays on its ship with a replacement captain when necessary; a completely deserted old ship is scuttled through the normal sinking/loot path. Capturing does not permanently unlock a crafted ship class.
