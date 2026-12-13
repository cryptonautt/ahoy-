# New look: Blender environment as the default (plan)

Status: **Phase 1 blocked on a decision (section 8).** Phase 0 approved 2026-12-09.
Audited on 2026-12-09 against `origin/v3.1-characters` = `a0a3a52`.

## 1. Divergence

The brief expected `feature/blender-environment` to sit on an old base (964cdb3) and to be behind `v3.1-characters`.
**That is no longer true.** After `git fetch --all`:

| | |
|---|---|
| `origin/feature/blender-environment` head | `66d1865` "Merge branch 'v3.1-characters' into feature/blender-environment" (`83ffb25` is its first parent) |
| `origin/v3.1-characters` head | `a0a3a52` "Merge pull request #32 from …/feature/blender-environment" |
| `git rev-list --left-right --count v3.1…blender-env` | **1 / 0**: v3.1 is 1 commit ahead (the PR merge commit), blender-env is 0 ahead |
| `git diff 66d1865 a0a3a52` | **empty**: the two trees are identical |
| `83ffb25`, `964cdb3` ancestors of v3.1? | both yes |

So the Blender work is **already merged** into `v3.1-characters` (PR #32), and the branch owner already resolved
any conflicts in `66d1865`. **No file is changed on both sides any more; there are no conflicts left to resolve.**

The other branches named in the brief are also fully contained in `v3.1-characters` (commits not in v3.1 = 0 for each):
`feature/island-animals`, `feature/island-villages-forests`, `feature/island-life-and-shallows`,
`feature/islands-and-diving`, `feature/voyage-loop`.

Local working tree: `package-lock.json` has an uncommitted change (26 lines of `"peer": true` from a local `npm install`).
I did not make it and will not commit it.

## 2. How the new look is switched on

| Asset | Loaded by | Default | Fallback |
|---|---|---|---|
| `models/islands/<id>.<quality>.glb` (then `<id>.glb`) | `IslandLayer.tryGlb` in `world/islands.ts` | on (`envModelsEnabled()` is `true` unless `setEnvModelsEnabled(false)`) | procedural heightfield + instanced boulders stay hidden-but-built; shown if the fetch fails, returns non-glTF, or parse throws |
| `models/trees/trees.glb` | `loadTreeModels` (`env-models.ts`) → `buildForest` (`forest.ts`) | on | code-built shapes are drawn first, swapped when the file arrives; kept if the file is missing or a needed kind lacks the tier |
| `models/buildings/buildings.glb` | `loadBuildingModels` → `buildSettlementView` (`settlements.ts`) | on | code-built village drawn first, geometry swapped on load; per kind fallback |
| `models/animals/animals.glb` | `loadAnimalModels` → `AnimalLayer.useModels` (`animals.ts`) | on | per species: only species with **all** parts in the file switch |

- `models=0` exists **only in the island viewer** (`/?island=<id>&models=0`). The main game has no switch, so the old look
  can only appear there as a load-failure fallback, as the brief requires.
- **Quality tiers:** `world/quality.ts` says the game runs at ONE profile, `high`; `low`/`medium` are never chosen at
  runtime. In-game players therefore always load `<id>.high.glb` and the `full` tree tier. The low/medium GLBs and tree
  tiers are reachable only through the viewer (`?quality=low|medium`) and tests. They are correct and complete, but
  "default on every tier" is only observable in the viewer. I do not plan to change the quality policy (that is gameplay
  /perf policy, out of scope).
- The server's SPA fallback answers an unknown path with `index.html` and **HTTP 200**, so a missing GLB in production
  never shows up as a 404. The loaders guard against this by checking the `glTF` magic number. Phase 2 will therefore
  check "every GLB request returned `model/gltf-binary`", not only "no 404".

## 3. Coverage table

GLB contents were read straight from each file's glTF JSON chunk (node names, extras, triangle counts).

### Islands (5 in `shared/src/islands.ts`)

| Island | Old source | New model (file → nodes) | Tris high / medium / low | Default on |
|---|---|---|---|---|
| Saltborn Cay | `world/islands.ts` heightfield + boulders | `islands/saltborn_cay.{high,medium,low}.glb` → `Terrain`, `Rocks` (+1 decor node on high/medium) | 32 372 / 14 532 / 4 554 | yes |
| Sleeper's Isle | same | `islands/sleepers_isle.*.glb` → same nodes | 26 006 / 11 612 / 3 678 | yes |
| Lone Palm | same | `islands/lone_palm.*.glb` | 15 610 / 7 002 / 2 150 | yes |
| Rumour Rock | same | `islands/rumour_rock.*.glb` | 22 392 / 10 022 / 3 184 | yes |
| Crescent Bay | same | `islands/crescent_bay.*.glb` | 26 922 / 12 102 / 3 736 | yes |

The shallows ring and shoreline foam stay code-built on purpose (animated water, not ground).

### Trees (4 server kinds, `TreeKind` in `shared/src/settlements.ts`)

`trees.glb`: 102 meshes, 6 030 tris in total; meshes `<kind>_<n>_trunk|leaves[_mid|_low]`.

| Kind | Old source | New variants (each in full / mid / low) | Default on |
|---|---|---|---|
| palm | `world/forest.ts` `populateShapes` | `palm_0 … palm_4` (incl. fan palm, twin palm) | yes |
| broadleaf | same | `broadleaf_0 … broadleaf_4` (incl. flame tree, mangrove) | yes |
| pine | same | `pine_0 … pine_3` (incl. cypress) | yes |
| bush | same | `bush_0 … bush_2` (incl. agave) | yes |

17 variants (11 + 6 newer types) as described. Every kind has every tier, so the forest never falls back.

### Buildings (14 `BuildingKind`s in `shared/src/settlements.ts`; houses keyed by roof)

`buildings.glb`: 19 top-level nodes with `extras {w,d,h}`, 10 803 tris.

| Kind (model key) | Old source | New model node(s) | Default on |
|---|---|---|---|
| house (`house_thatch`) | `settlements.ts` `houseLike` | `house_thatch_0..2` | yes |
| house (`house_tile`) | same | `house_tile_0..2` | yes |
| longhouse | `houseLike` | `longhouse_0` | yes |
| tavern | `houseLike` | `tavern_0` | yes |
| storehouse | `houseLike` | `storehouse_0` | yes |
| market_stall | `marketStall` | `market_stall_0` | yes |
| watchtower | `watchtower` | `watchtower_0` | yes |
| lighthouse | `lighthouse` | `lighthouse_0` | yes |
| dock | `dock` | `dock_0` | yes |
| boat_shed | `buildBuilding` case | `boat_shed_0` | yes |
| well | `well` | `well_0` | yes |
| hut | `hut` | `hut_0` | yes |
| tent | `tent` | `tent_0` | yes |
| fishing_rack | `fishingRack` | `fishing_rack_0` | yes |
| campfire | `campfire` | `campfire_0` | yes |

**Every building kind has a Blender model.** (A house with roof `plank`/`none` would use `house_thatch`; that mapping is
existing behaviour in `buildingModelKey`.) Fire, smoke, lamp and lighthouse-beam effects stay code-built by design.

### Animals (15 in `shared/src/fauna.ts`)

`animals.glb`: 40 meshes, 5 159 tris, **5 species only**.

| Species | Old source | New model (meshes in `animals.glb`) | Default on | Looks new after merge? |
|---|---|---|---|---|
| chicken | `world/animals.ts` `SPECS` (flat-shaded boxes via `mesher.ts`) | **NONE** | n/a | **NO, old look** |
| pig | same | **NONE** | n/a | **NO** |
| dog | same | **NONE** | n/a | **NO** |
| goat | same | **NONE** | n/a | **NO** |
| boar | same | **NONE** | n/a | **NO** |
| monkey | same | **NONE** | n/a | **NO** |
| parrot | same | **NONE** | n/a | **NO** |
| crab | same | **NONE** | n/a | **NO** |
| tortoise | same | **NONE** | n/a | **NO** |
| seagull | same | **NONE** | n/a | **NO** |
| iguana | same (fallback) | `iguana_<n>[_d]`, 9 meshes, 1 321 tris | yes | yes |
| flamingo | same (fallback) | `flamingo_<n>[_d]`, 7 meshes, 1 220 tris | yes | yes |
| hermit_crab | same (fallback) | `hermit_crab_<n>[_d]`, 8 meshes, 820 tris | yes | yes |
| pelican | same (fallback) | `pelican_<n>[_d]`, 8 meshes, 908 tris | yes | yes |
| fruit_bat | same (fallback) | `fruit_bat_<n>[_d]`, 8 meshes, 890 tris | yes | yes |

**The ORIGINAL 10 animals have no Blender bodies.** `tools/blender/make_animals.py` only defines the five new species
(`MODELS = {iguana, flamingo, hermit_crab, pelican, fruit_bat}`), and `animals_sculpted.blend` holds only those five.
The loader is already generic (`<species>_<n>` for any species with all its parts), so adding them is a Blender-script
job only; no game code would need to change.

### Other visible island things with no Blender model (outside the four groups, listed for completeness)

| Thing | Old source | New model |
|---|---|---|
| Points of interest: ruins (3), wreckage (3), camps (4), lookouts (5), caves (3), coves (3), cliff, ridge, graves, resource areas (3) | `world/poi-props.ts` from `shared/src/island-pois.ts` | **NONE** |
| Village paths | `settlements.ts` | NONE (ground decal, fine as is) |
| Faction harbors | `world/harbors.ts` / `props.ts` `HarborVisual` | NONE (not on the 5 islands) |
| Sea life (reef fish, turtle, manta, dolphin, shark …) | `world/fish.ts`, `marine-sim.ts` | NONE (underwater, not in brief) |

## 4. Gaps (would still look old)

1. **The 10 original land animals** (chicken, pig, dog, goat, boar, monkey, parrot, crab, tortoise, seagull) keep the
   code-built flat-shaded look. They are the most common animals (villages, forests, beaches, sky), so they will be very
   visible next to the sculpted five.
2. **Island points of interest** (ruins, wreckage, camps, lookouts, caves, standing stones…) are code-built on every island.
3. Low/medium GLB tiers are never used in normal play (fixed `high` profile); not a visual gap, but worth knowing.

Per the brief I will **not** invent models for these. Follow-up work for `tools/blender`:
- `make_animals.py`: add the 10 original species, one function each, matching the part order and joint origins of
  `SPECS` in `world/animals.ts` (`PART_COUNTS` gives the exact part count each must supply), export into the same
  `animals.glb`; `scripts/env-models.test.ts` "animal models" should then assert all 15.
- A new `make_pois.py` (and a loader contract) if POIs should match; this would need game code and is a separate feature.

## 5. Blender source check

**Not checked: no Blender** (`which blender` finds nothing; not installed, and per the brief I did not install it).
Baseline for a later check, committed GLB triangle counts: islands as in section 3; `trees.glb` 6 030;
`buildings.glb` 10 803; `animals.glb` 5 159. The `.blend` files are not referenced by the game or the build.

## 6. Deploy path

- **Railway builds the root `Dockerfile`** (Railway hints: `.railwayignore`, the Dockerfile comments about a Railway
  volume; no `railway.json`/`railway.toml` in the repo).
- Build stage: `npm ci` → copy `packages/{shared,server,client}` → `npm run build` (= `vite build` in the client). Vite
  copies `packages/client/public/**` into `packages/client/dist/`. Then `rm -rf packages/client/public` and, unless
  `INCLUDE_REFERENCE_CAST=1`, `rm -rf packages/client/dist/models/reference-cast`.
- **So `dist/models/islands`, `dist/models/trees`, `dist/models/buildings` and `dist/models/animals` are kept.** Only the
  reference cast (artist downloads) is removed.
- Runtime: `packages/server/src/index.ts` serves `packages/client/dist` with `.glb` → `model/gltf-binary`.
- `.dockerignore` (node_modules, dist, .data, work, .git, logs) and `.railwayignore` (docs, .claude, scripts, work, .data,
  `public/character-references`) exclude no environment model. `tools/` (incl. `.blend`) is never copied into the image.
- CI (`.github/workflows/ci.yml`): `npm ci`, `typecheck`, `vitest run`, `smoke`, `scenarios`, `build`. It does not run
  Docker.
- GLBs are plain git blobs (no LFS); all 19 environment GLBs parse as valid glTF 2.0 binaries.

## 7. Plan (needs your approval)

Because the merge already happened, Phase 1 shrinks to verification and, only if needed, rendering fixes.

**Phase 1**
1. `git switch -c feature/new-look origin/v3.1-characters`; `git merge origin/feature/blender-environment` (expected:
   "Already up to date"; I will report the actual output). No rebase, no force-push.
2. Confirm the defaults in section 2 in a browser (network log: every environment GLB fetched with
   `model/gltf-binary`; `forest.usesModels`, settlement `stats.modelled`, and the species list returned by
   `useModels` read from the running page).
3. Rendering check under the game's lighting at day (`time=0.5`), dusk, night and storm (`storm=3`), in the viewer and in
   the real game: vertex colours, flat trees/terrain vs smooth sculpted animal skin with sharp eyes/spikes/wing skin,
   shadows (island model meshes only receive shadows; I will check they match the old terrain), fog. Fix only material/
   render settings if something is wrong; anything else gets reported, not changed.
4. Commit only those fixes plus this doc. Gaps in section 4 stay as listed follow-up.

**Phase 2**
1. `npm run typecheck`, `npx vitest run` (incl. `scripts/env-models.test.ts`), `npm run smoke`, `npm run scenarios`;
   any failure re-run on a clean `origin/v3.1-characters` worktree to prove it is pre-existing.
2. Production build exactly as the Dockerfile does it (`npm ci && npm run build`, then the same `rm` steps in a scratch
   copy) and list `dist/models/**`. I can also run `docker build` locally if Docker is available here, without changing
   any Docker/Railway settings.
3. **Playwright is not installed** in this checkout and no Chromium is on the machine, so screenshots need your OK to
   add a browser tool (e.g. `npx playwright install chromium` without saving it to package.json). Docker is available.
   Then, for each of the 5 islands, `view=sea` and `view=village` with `models=0` (before) and default (after); close-ups of
   trees, houses, and `animal=<species>` for all 15 animals. Saved to `docs/new-look-shots/`, table added here.
4. Console errors, GLB responses, and frame rate at `quality=low` before vs after (headless GPU numbers are only
   relative; I will say how they were measured).
5. Final report with the push/PR commands for your approval. No push, PR, merge or deploy without you.

**Decisions for you**
- Approve the plan as is, given that the merge is already done and Phase 1 is mostly verification?
- The 10 original animals will still look old. Accept that as follow-up work (as the brief says), or do you want to
  approve a separate Blender job for them later (needs Blender installed)?
- May I install Playwright's Chromium for the Phase 2 screenshots, without adding it to any package.json?

## 8. Phase 1 findings (2026-12-09)

Branch `feature/new-look` was created from `origin/v3.1-characters` (`a0a3a52`). `git merge origin/feature/blender-environment`
reported **"Already up to date."** Upstream tracking was removed so a bare `git push` cannot target v3.1-characters.

### 8.1 Fixed: Blender island rocks lost their material in the merge

- `npm run typecheck` failed: `islands.ts(259)`: `'decorMat' is missing … required in type 'IslandView'`.
- Cause: merge `66d1865` kept v3.1's `return { …, pois, terrainMat }` and dropped the `decorMat` that `83ffb25` returned.
  `applyIslandModel` gives every non-Terrain mesh (`Rocks`, `Decor`) `v.decorMat`, so in a production build (Vite does not
  type-check) those meshes would get an `undefined` material.
- Fix: one line in `packages/client/src/world/islands.ts`, adding `decorMat` back to the returned view. Typecheck is now clean.

### 8.2 BLOCKER: the Blender island ground no longer matches `groundY()`

`scripts/env-models.test.ts`: all 15 "`<island> <tier>`: the model ground is the game ground" tests fail. Worst vertex error
per island: 8.5 to 9.9 m (limit 2 mm).

Cause: the island GLBs were exported in `4af13de` (2026-12-08) on the Blender branch, whose base did not yet have two
v3.1 commits from 2026-12-07 that changed `shared/src/islands.ts`:
- `ed0591d` "Expand every island 1.4x with distinct points of interest"
- `7e6d959` "Fix sea overlapping island shores: … continuous beach slope"

So the Blender ground is the **old, smaller island shape**. In game this means the visible ground disagrees with the
ground the server uses for walking, shores, diving and collision, and with where the game places trees, buildings,
animals and POIs (all on `groundY()`). They would float or sink by up to ~10 m. Trees, buildings and animals GLBs are
unaffected (their tests pass; they are placed on `groundY()` at runtime).

This is exactly the "visual vs collision" choice the brief says to stop on. I changed nothing about it. Options:
1. **Regenerate the 15 island GLBs** (recommended): `npx tsx tools/blender/export_world_data.ts`, then
   `blender -b -P tools/blender/make_island.py -- --island all`. Needs Blender 5.3 installed here (your approval) and
   your approval to regenerate GLBs. No game code or `.blend` changes. The test then proves the fit.
2. Ship without Blender island ground for now (procedural ground, Blender trees/buildings/animals). Needs a small change
   to stop loading island GLBs, and the islands would look old.
3. Ship as is: the new ground would be visibly wrong. Not recommended.

### 8.3 Other test failure (not environment)

`packages/shared/src/deck/deck-parity.test.ts`, "every anchor matches the client ShipVisual hull within 1 mm": 1 failure.
It is about ship decks. `feature/new-look` is tree-identical to `origin/v3.1-characters` apart from the one-line fix above,
so this failure is on v3.1-characters already. I will prove it on a clean v3.1 worktree in Phase 2.

Full suite on `feature/new-look` before the fix: 148 files, 1 563 tests: 1 547 passed, 16 failed (15 island ground + 1 deck parity).

### 8.4 Render settings reviewed in code (browser check still to do)

- Island model: `Terrain` takes the island's own smooth vertex-coloured `terrainMat`; rocks/decor take the flat-shaded
  `decorMat`. Both are registered for rain wetness. They receive shadows but don't cast them, the same as the procedural terrain. Fog is on (default).
- Trees: the Blender geometry is made flat (non-indexed, recomputed normals). Trunks use their own vertex colours. Leaves are
  vertex colour × per-tree green tint, which is what `make_trees.py` intends (flame-tree blossom is in the untinted
  trunk mesh). No shadow casting, the same as the code-built trees.
- Buildings: one `vertexColors` MeshStandardMaterial with slot tints, casting shadows above `low`. Same as code-built.
- Animals: sculpted parts use a smooth `MeshLambertMaterial({ vertexColors })` with the file's own normals, so `_d`
  details (eyes, spikes, wing skin) stay sharp. The code-built parts use `flatShading`. Shadows are set by the
  scene-wide auto-shadow pass.
- No render setting needs changing from the code review alone. Day, dusk, night and storm still need a browser check.
