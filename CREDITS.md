# Credits

## 3D models

### Siberian Tiger (rigged, animated, fur)

- Title: **Siberian Tiger (rigged, animated, fur)** (as the Sketchfab file name `siberian_tiger_v3_sketchfab.glb` suggests)
- Author and license: **author and license NOT confirmed: the GLB carries no metadata; to be filled in by the project owner before release.**
- Source: not recorded in the file (the original download is kept outside the game's folders, in the repository root, and is not committed).
- Used in: `packages/client/public/models/animals/siberian_tiger.glb` and `siberian_tiger_fur.glb`, the roaming tigers (`packages/client/src/world/tigers.ts`).
- Changes: `scripts/optimize-tiger.mjs` splits the fur cards into their own file, keeps a quarter of them, downscales the textures and drops
  unused data; the game plays the five clips (idle, walk, trot, gallop, roar) at speeds that match the ground speed and tints each tiger slightly.

## Motion references (walk and run cycles)

Only the MOTION of these two clips is used (joint trajectories baked into numbers by `scripts/bake-gait.mjs`, normalised by
leg length, into `packages/client/src/world/characters/gait-data.ts`). No mesh, texture or skeleton of either file is
included in the repository or the game.

### Mr Man Walking

- Title: **Mr Man Walking**
- Author: **Instinto Ideal Studio**
- Source: https://sketchfab.com/3d-models/mr-man-walking-98ccac2b0e2845789b6f789978ca06ed
- License: **CC-BY-4.0**, https://creativecommons.org/licenses/by/4.0/
- Used in: `packages/client/src/world/characters/gait-data.ts` (WALK_TABLE), the walk cycle of every character
  (`poses.ts`, `gait-retarget.ts`, `locomotion.ts`).
- Changes: used only as a motion reference for the walk cycle (1.033 s loop): foot, pelvis, torso, head and arm curves
  extracted, normalised by leg length, symmetrised and resampled to 32 keys.

### Low Poly Pirate Rigged Model

- Title: **Low Poly Pirate Rigged Model**
- Author: **prorookie123**
- Source: https://sketchfab.com/3d-models/low-poly-pirate-rigged-model-219521f67c1c42d0aa56349153ebbd2f
- License: **CC-BY-4.0**, https://creativecommons.org/licenses/by/4.0/
- Used in: `packages/client/src/world/characters/gait-data.ts` (RUN_TABLE), the run cycle of every character
  (`poses.ts`, `gait-retarget.ts`, `locomotion.ts`).
- Changes: used only as a motion reference for the run cycle (0.633 s loop): foot, pelvis, torso, head and arm curves
  extracted, normalised by leg length, symmetrised and resampled to 24 keys.
