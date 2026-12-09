# Ship models (Blender → game)

Originals live untouched in `incoming-ships/`. This folder turns them into web-ready files in
`packages/client/public/models/ships/` (merged by material, simplified, WebP textures, meshopt-compressed).

## Add another ship

1. Export from Blender as `.glb` (+Y up) into `incoming-ships/<file>.glb`. The optimiser expects nodes named
   `Hull` and `MainDeck`, the waterline at the model origin (y = 0), and the bow along **+X**
   (if not, set `transform.rotationY` in step 4 accordingly). Sails/flags named like
   `ForeSail0`, `JibOuter`, `MizzenGaffSail`, `MainFlag` are kept separate so the game can furl/wave them.
2. Add `<design_id>: '<file>.glb'` to `SHIPS` in `optimize-ships.mjs`, then:

       cd tools/ships && npm install && npm run optimize -- <design_id>

   It prints the size/triangle savings and a `measure` line (hull length, centre, beam, deck height).
3. Add a design to `packages/shared/src/ship-designs.ts` (name, description, swatch colours).
4. Add an entry to `SHIP_MODELS` in `packages/shared/src/ship-models.ts` with the measured numbers
   (`keelOffset` = −hullCenterX) and colours for the materials the export left white (`tints`).
5. Check it: `npm run dev`, then open `/?ships=1&class=storm_brig` (also `&view=side|top`, `&sail=0..3`,
   `&tatter=0.8`, `&design=<id>`). Bow must point at the red arrow, the hull must sit on the water and inside
   the gold hitbox ellipse. `npx vitest run packages/server/src/ship-models.test.ts` checks the registry.

The ship's size, hitbox and stats always come from its class; a model is scaled uniformly to the class length.
