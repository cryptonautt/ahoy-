# Island caves (Development Update 01)

Every island has at least one cave you can walk into; larger islands have two. Code: `packages/shared/src/caves.ts` (rules, geometry,
placement, treasure, wildlife), `packages/client/src/world/caves.ts` (rendering), the `stepCaveWalker` call in
`packages/server/src/world/swimmers.ts`, tests in `packages/server/src/caves.test.ts`, in-game check in `scripts/cave-e2e.ts`.

| Island | Caves |
|---|---|
| Saltborn Cay | Tidewatch Hollow (holds the Old Rusty Sword), Smugglers' Grotto |
| Sleeper's Isle | Hollow of Echoes, Drowned Vault |
| Lone Palm | Coral Hollow |
| Rumour Rock | Whisper Cave, Goat Den |
| Crescent Bay | Turtle Grotto, Pearl Divers' Cave |

## How it works

The island ground is a single-height surface (`groundY`), so a tunnel cannot be carved into a hillside. Each cave is two parts:

* **Entrance** — a rock formation on the island with a real recess (side walls, roof slab, black back wall, a flat pad to stand on).
  Entrances are *searched* on the generated ground (dry, flat step, hill rising behind, clear of villages, POIs and each other),
  never hard-coded, and vary in how hidden they are (boulders, a leaning slab, ferns). Collision circles keep you out of the rock.
* **Interior** — a detached space in a row along the south edge of the sea (z ≈ -1128). Walking to the end of the recess crosses
  into it (screen fades); walking back to the interior's mouth returns you to the island. There is no new player state:
  `caveAt(x, z)` says which interior you are in, because interiors have their own strip of the map.

An interior is a graph of chambers and passages. One depth function (`caveDepth`) gives server collision, the floor height
(`caveFloorY`), the roof (`caveRoofY`) and the client mesh, so the picture and the rules cannot disagree. Four layouts (winding, fork,
grotto, crevice) with uneven floors, varied roof height, stalactites/stalagmites, loose rocks, pools, glowing moss and lanterns.
The cave stays readable: ambient light, a torch that follows you, a daylight glow at the mouth, lanterns. The camera is kept inside the open space.

## Treasure and the sword

Chests, crates and barrels are ordinary `Container`s searched through the existing `search_container` message (`quests.ts`), so gold goes to
the profile and items to `LandProgress`, once per player. Nothing sits at the mouth; the rich chests are in the deepest chambers.
The **Old Rusty Sword** (`old_rusty_sword`, the found weapon from the combat work) lies in the deepest nook of Tidewatch Hollow
(`SWORD_CAVE_ID`), on a slab ringed with stones, with a dropped lantern and bones as clues. It is the only copy.

## Trainer hint

Kest Ironhand (`dlg_blade_hand`) has a choice "Any spare blade lying about?" that leads to a hint about an old cave on the island. It
disappears once you own the sword. It uses the normal dialogue engine; no new system.

## Wildlife

Bats (fly, scatter when you come close) and crabs (scuttle, flee) are client-side ambience from deterministic poses (`creaturePose`).
Snakes are real `snake` combat enemies spawned at `caveSnakes()` homes by `armWildlife()` in `server/island-mod.ts`.

## Known limits

* The first entry into a cave builds its mesh (a short hitch on slow machines).
* Interiors share a strip of open sea; a ship sailing exactly through it would overlap a cave-walker's coordinates (nothing happens, they do not interact).
* The older kind `'cave'` POIs in `island-pois.ts` still exist until the terrain work removes them; cave placement keeps clear of them.
