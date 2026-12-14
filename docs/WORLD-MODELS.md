# World models (the `incoming-models/` assets in the game)

The 34 source models in `incoming-models/` are turned into web-ready files by `tools/models/optimize-models.mjs`
(1.6 GB of sources → 10 MB in `packages/client/public/models/world/`) and drawn by the client. Everything is
optional at run time: in tests, on the server and when a file fails to load, the game keeps its code-built shapes.

```
cd tools/ships && npm install        # once (tools/models shares this node_modules)
cd ../models && node optimize-models.mjs            # everything; or: characters | animals | buildings | ships | trees | nature | <id>
```

Look at the results: `?models=1` (every model on a grid at game size, `&only=wolf,deer&clip=Walk&view=front|side|top`),
`?ships=1&design=pinnace`, `?island=crescent_bay&animal=orc_warchief`, `?island=saltborn_cay&view=village`.

## Where each asset went

| Asset | Used as | Code |
| --- | --- | --- |
| 9 rigged characters | Villagers by role (fishers are the hook-handed cutthroat, the elder a dwarf, guards the warlord / captain); fishermen in boats; goblin and minotaur creatures. Clips: Idle, Walk, LookAround, Attack | `world/folk.ts`, `world/settlements.ts` (VillagerCrowd) |
| 9 rigged characters (again) | Harbor folk on every faction pier (quartermaster: mercenary captain, shipwright: dwarf runesmith, fisher: hook-handed cutthroat, guide: sellsword, plus a faction hand), ship captains (one model per faction), deck crew, NPC sailors, swimmers and boarding parties. The code-built figure shows until the model loads. Poses are mapped onto the six clips (`poseStandIn`); `?models=1&crew=<pose>` previews them | `world/characters/model-character.ts`, used by `world/harbors.ts`, `world/crew.ts`, `world/swimmers.ts`, `world/seize-layer.ts` |
| 6 static characters | Creatures: houndfolk, dusk huntress, orc warchief and brutes, Varkhen the Oathbreaker, the Rhythm Guardian | `shared/fauna.ts`, `world/animals.ts` |
| Wolf, deer (rigged), donkey, elephant, highland cattle, chital | New wildlife species with homes, daily rhythm and wildlife-log entries | `shared/fauna.ts`, `world/animals.ts` |
| 3 rusty-roof houses, prehistoric house | Every village house and hut (stilt houses), the long hall | `world/village-models.ts` |
| Tree house, banyan, old tree, pine forest | Landmark trees standing where big trees of the shared layout are | `world/pack-trees.ts`, `world/island-folk.ts` |
| Nature pack (1000 assets) | Forest broadleafs, pines and bushes (17 trees × 3 detail tiers) and an undergrowth scatter (33 flowers, ferns, mushrooms, reeds, stones) | `world/pack-trees.ts`, `world/forest.ts`, `world/island-folk.ts` |
| Butcher's meat rail | Fishing racks in hamlets and curing racks at creature camps | `world/village-models.ts`, `world/island-folk.ts` |
| 3 pirate ships | Selectable designs (Blackwater Galleon, Black Corsair, Rover's Pinnace) and the hulls of all NPC ships | `shared/ship-models.ts`, `shared/ship-designs.ts`, `server/world/ship.ts` |

## Who lives where

Wildlife on every island: stags, a herd of spotted deer, a wolf pack that hunts from dusk to dawn, pack donkeys in the
village, highland cattle on the meadows; elephants on the two largest islands. Creatures (`CREATURE_ISLANDS`):

| Island | Strangers |
| --- | --- |
| Saltborn Cay | a goblin crew picking over the beach |
| Sleeper's Isle | the minotaur on the high ground, the Rhythm Guardian by the shallows, the dusk huntress |
| Lone Palm | a houndfolk camp |
| Rumour Rock | Varkhen the Oathbreaker near the summit, the dusk huntress |
| Crescent Bay | an orc war camp (warchief, three brutes) with goblin hangers-on |

Creatures use the animal rules: positions come from the shared `animalAt()`, they are found by walking close
(wildlife log, "New encounter" toast), orcs / the minotaur / Varkhen square up when you come near, the huntress only
exists after dusk. They are scenery with behaviour: they do not fight or block.

## Budgets

Rigged people 4.5 k triangles (a full village of 34 ≈ 150 k), creatures 5–7 k, animals 3.5–7 k, houses 5 k (merged into
the village mesh), forest trees ≈ 1.6–2 k / 0.8–1.2 k / 0.1–0.3 k per tier, ships 26–44 k.

## Adding a model

1. Put the `.glb` in `incoming-models/<group>/` and add its row to `CREDITS.md`.
2. Add a recipe to `MODELS` in the optimiser (`colors: true` for scanned / generated meshes) and run it.
3. Register it in `WORLD_MODELS` (`world/model-library.ts`): path and game size. Check `?models=1&only=<id>`: the model
   must face the yellow arrow (+Z); if not, add its turn to `YAW`.

## Limits and notes

* `buildings/prehistoric_house_asparn.glb` is **CC-BY-NC-4.0**: non-commercial only. For a commercial build remove its
  recipe, its file and the `longhouse` line in `village-models.ts` (the code-built hall comes back).
* All other models are CC-BY-4.0: `public/models/world/CREDITS.md` ships with the client and must stay.
* The downloaded ships carry their sails in the model: they do not furl or tear, and take no faction tint.
* Landmark trees, undergrowth, camps and fishing boats are client-side scenery; only the landmark's own trunk is solid.
* Ship characters wear their model's own gear: the appearance editor's look, faction outfit colours and held props
  (cutlass, dagger, pistol, tools) are not shown, station work is a standing idle / look-about, and there is no
  far-distance simplified body (every crew member is about 4.5 k triangles at any range).
* Static creatures and animals have no skeleton: they sway and bob instead of stepping.
