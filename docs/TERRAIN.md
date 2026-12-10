# Island terrain, rocks and vegetation (Development Update 02)

All of it is deterministic shared code, so the server's collision and the client's picture agree.

| What | Where | Notes |
|---|---|---|
| Uneven ground | `shared/src/islands.ts` `landDetail()` (added inside `groundNear`) | Rolling ground, low ridges, rocky mounds (up to ~1.9 m) and shallow dips (down to ~0.7 m). Land only: fades to 0 between 0.82 and 0.96 of the shoreline, so the waterline, beach slope, wade rules and island shapes are unchanged. Steepest added slope ~0.4 (tested). |
| Rocks | `shared/src/island-scatter.ts` `scatterRocks()` | Four classes: pebble, stone, rock, boulder. Rocky and open stretches of coast, formations on steep/high ground and on mounds, stones in drifts on open ground, a ring of buttress rocks round every cave and cliff with the front left open. Rocks are partly sunk into the ground. Only rock/boulder (r >= 0.85) are solid. |
| Rock collision | `settlements.ts` `pushOutOfStructures()` | Solid rocks are circles (`rockSolidR` = 0.78 r), pushed out of like tree trunks. Pebbles and stones never block. |
| Vegetation | `settlements.ts` `growForest()` | Jungle stands (ragged edge, dense), groves, short rows of shore palms, solitary trees in open ground, bush thickets, and understory bushes at tree roots, rock feet and cave mouths. Open meadow is left between. Trees have a height and a girth/canopy scale (`Tree.w`). |
| Ground colour | `client/world/islands.ts` `terrainColor(..., ex)`; `tools/blender/make_island.py` `colour()` | Dry-grass and lush patches, bare soil, mud in hollows (`landDetail < 0`), bare stone on mounds, gravel round rocks (`gravelField`). Smooth masks, no hard boundaries. |
| Drawing | `client/world/islands.ts` `rockInstances()` | Every rock is an instance of one of three shared lumpy shapes: 3 draw calls per island, over the procedural terrain and over a Blender model alike. |
| Blender islands | `tools/blender/export_world_data.ts`, `make_island.py` | The GLB terrain carries the new heights and colours. The model has no boulders of its own any more (the game draws the layout's rocks); outcrops and shore stones remain as decoration. |

## Regenerating the island models

Needed whenever `groundY` changes (the game refuses a model whose ground is not within 5 cm of `groundY`):

```
npx tsx tools/blender/export_world_data.ts
blender -b -P tools/blender/make_island.py -- --island all        # or: pip install bpy==5.3.1 and run the script with python
```

## Tests

`shared/src/island-scatter.test.ts` covers the terrain (shore untouched, gentle slopes, real bumps and dips), the rocks
(on land, off buildings and trails, all sizes, only big ones solid, cave fronts open, collision) and the vegetation
(clumped, open ground between, size variety, clear of rocks). `scripts/env-models.test.ts` checks every GLB still sits on `groundY`.
