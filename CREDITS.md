# Credits

## 3D models

### Running Tiger

- Title: **Running Tiger**
- Author: **Amil** (francescolima74), https://sketchfab.com/francescolima74
- Source: https://sketchfab.com/3d-models/running-tiger-fc2c7fd74dd04e39935803b884c77258
- License: **CC-BY-4.0**, https://creativecommons.org/licenses/by/4.0/
- Used in: `packages/client/public/models/animals/tiger.glb`, the roaming tigers (`packages/client/src/world/tigers.ts`).
- Changes: the file is used as exported from Sketchfab; the game scales it, plays its single "Run" clip at other speeds and
  holds one frame of it as a standing pose, and tints each tiger slightly.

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
