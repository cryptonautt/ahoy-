# Credits

## 3D models

### Siberian Tiger (rigged, animated, fur)

- Title: **Siberian Tiger (rigged, animated, fur)** (as the Sketchfab file name `siberian_tiger_v3_sketchfab.glb` suggests)
- Author and license: **author and license NOT confirmed: the GLB carries no metadata; to be filled in by the project owner before release.**
- Source: not recorded in the file (the original download is kept outside the game's folders, in the repository root, and is not committed).
- Used in: `packages/client/public/models/animals/siberian_tiger.glb` and `siberian_tiger_fur.glb`, the roaming tigers (`packages/client/src/world/tigers.ts`).
- Changes: `scripts/optimize-tiger.mjs` splits the fur cards into their own file, keeps a quarter of them, downscales the textures and drops
  unused data; the game plays the five clips (idle, walk, trot, gallop, roar) at speeds that match the ground speed and tints each tiger slightly.
  The same five clips are retargeted onto the German Shepherd and the wolf (see their entries).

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

### Chimpanzee (3D model free)

- Title: **Chimpanzee (3D model free)** (taken from the folder name `chimpanzee-monkey-3d-model-free`; the GLB itself carries no title, author or license metadata, only the exporter tag "Tripo")
- Author: **unknown**, author and license NOT confirmed; to be filled in by the project owner before release
- Source: not recorded (the file was supplied in the repository root as `chimpanzee-monkey-3d-model-free/source/74dad3ed-72ed-4500-a6f0-a25c89325f2c_glb.glb` with one base-colour texture)
- License: **unknown**, author and license NOT confirmed; to be filled in by the project owner before release
- Used in: `packages/client/public/models/animals/chimpanzee.glb`, rigged and animated procedurally at runtime
  (`packages/client/src/world/primate-rig.ts`, `primate-anim.ts`, `primate-gait.ts`, `primates.ts`): the chimpanzees of Saltwick.
- Changes: the mesh is unchanged (one static mesh, no skeleton in the original); the 4096 px texture is downscaled to 1536 px by
  `scripts/optimize-chimpanzee.mjs`; a skeleton and skin weights are generated at runtime.

### Gorilla (derived from the chimpanzee model; reference video of unknown origin)

- There is no gorilla model file in the repository: the gorillas of Saltwick are the **Chimpanzee (3D model free)** mesh above,
  re-proportioned at runtime (bigger and broader torso, longer arms, shorter legs, a crest, a belly and darker fur colours); author and
  license are therefore those of that model, NOT confirmed. A real `public/models/animals/gorilla.glb` with the same bone names would be
  used in its place.
- Motion reference: the video `IMG_0258.MOV` (a 13.7 s turntable of an animated gorilla knuckle-walking) was studied for the knuckle-walking
  mechanics (hunched torso, planted knuckles, deep hind-leg flexion, diagonal-sequence gait). Its author and source are unknown; no pixels,
  mesh or animation data from it are used in the game, only measured proportions and gait timings.

### German Shepherd Rig

- Title: **German Shepherd Rig**
- Author: **Puppies4life** (https://sketchfab.com/FlyingSou)
- License: **CC-BY-4.0** (https://creativecommons.org/licenses/by/4.0/)
- Used in: `packages/client/public/models/animals/dog.glb`: the dogs of the villages and the merchants' sheds
  (`packages/client/src/world/domestic-rig.ts`, `domestic-anim.ts`, `domestic-gait.ts`, `domestic-plan.ts`, `domestic-animals.ts`).
- Changes: the file has a skeleton but no animation clips. Textures are re-encoded and downscaled by `scripts/optimize-domestic.mjs`;
  then `scripts/build-canine-clips.mjs` adds the Siberian tiger's five clips (idle, walk, trot, gallop, roar), retargeted onto the
  shepherd's skeleton (`scripts/lib/retarget.mjs`), and the dog is played like the tiger (`canine-rig.ts`): the clip is chosen from the
  ground speed and timed so the paws do not slide. Run `build-canine-clips.mjs` after `optimize-domestic.mjs` (which writes the clip-less
  file). The sit and scratch clips are not from the tiger (it never sits): they are authored for this skeleton by
  `scripts/lib/dog-sit.mjs` and baked in by the same script. Geometry and skeleton are untouched. The older IK rig (`domestic-rig.ts` DogRig) remains the fallback if the clips are missing.

### Medium Poly Wolf Animal 3D model free

- Title: **Medium Poly Wolf Animal 3D model free** (as the file name `midium_poly_wolf_animal_3d_model_free.glb` suggests)
- Author and license: **author and license NOT confirmed: the GLB carries only Sketchfab export metadata; to be filled in by the project owner before release.**
- Source: not recorded in the file (the original download is kept in the repository root, untouched, and is not copied into the game).
- Used in: `packages/client/public/models/animals/wolf.glb`: the wolf pack of Turtle Cove (`wolves.ts`, `wolf-plan.ts`, `canine-rig.ts`).
- Changes: `scripts/build-wolf.mjs` welds and simplifies the scan (about 300 000 to 38 000 triangles), turns it to face +Z, lays a 40-bone
  skeleton inside it and skins it by distance to the bones, keeps only the base-colour texture (the normal and roughness maps use extra UV
  sets), and adds the Siberian tiger's five clips retargeted onto the skeleton. The scan had no skeleton and no animation.

### Low poly Realistic Rat 3d model free

- Title: **Low poly Realistic Rat 3d model free**
- Author: **iRahulRajput** (https://sketchfab.com/rt699448)
- License: **CC-BY-4.0** (https://creativecommons.org/licenses/by/4.0/)
- Used in: `packages/client/public/models/animals/rat.glb`: the rats round the buildings NPCs use
  (`domestic-rat-skin.ts`, `domestic-rig.ts`, `domestic-animals.ts`).
- Changes: the original is one static mesh (no skeleton, no animation). A skeleton and skin weights are generated at runtime
  (`domestic-rat-skin.ts`) so the rat can walk, scurry, rear up and swish its tail; the texture is downscaled by
  `scripts/optimize-domestic.mjs`.

### Horse Walk

- Title: **Horse Walk**
- Author: **Amitesh Nandan** (https://sketchfab.com/creatureanimator)
- License: **CC-BY-ND-4.0** (https://creativecommons.org/licenses/by-nd/4.0/): **NoDerivatives**
- Used in: `packages/client/public/models/animals/horse.glb`: the hitched horses of the villages and a merchant's packhorse
  (`domestic-horse.ts`, `domestic-horse-rig.ts`, `domestic-animals.ts`).
- Changes: **none to the model.** The file is a byte-for-byte copy (`scripts/optimize-domestic.mjs` copies it without re-encoding
  anything). It is only scaled uniformly, placed, and played: its own morph-target clip is set to a time chosen from the horse's ground
  speed (faster playback for a trot, one held frame of the clip for standing), and its separate ground-disc mesh is hidden. ND forbids
  derivative works: this use should be reviewed against the licence before release (the way the clip is played, scaled and shown may or
  may not count as adaptation); if it is judged a derivative, replace the model or obtain permission from the author.

## Island trees (public/models/flora/flora.glb)

Built by `scripts/build-flora.mjs` from two files supplied with the project:

- `gravel_rally_tree_pack_27_trees_3_seasons.glb`: tree species in spring, summer and autumn (beech, birch, oak, poplar, plane, walnut, fruit tree, cypress, pine, tall black pine, bare oak, dead pine). Author and licence: not confirmed (the file does not record them).
- `pine_forest_at_sunset.glb`: the ponderosa pines. Author and licence: not confirmed.

Each tree is baked, scaled to one unit tall, cut to three detail tiers (meshoptimizer) and keeps only its base-colour pictures; the large pine pictures are scaled to 512 px.

## Player animation clips (characters/clip-data.ts, gait-data.ts run table)

Baked by `scripts/bake-clips.mjs` and `scripts/bake-gait.mjs` from Mixamo animation downloads kept in the repository root (git-excluded, never shipped; only the baked motion is stored):

- Run cycle: `Fast Run.fbx`.
- Idle (calm `Standing Idle.fbx`, then the fidget `Standing Idle 03.fbx`), treading water, swimming, outward and inward sword slashes, pistol shot, putting a sword away and drawing a gun: `Treading Water.fbx`, `Swimming.fbx`, `Stable Sword Outward Slash.fbx`, `Stable Sword Inward Slash.fbx`, `Shooting.fbx`, `Sheathing Sword.fbx`, `Drawing Gun.fbx`.

Source and licence terms are not recorded in the files; Mixamo animations are Adobe's, so check their terms of use before shipping.

## Crocodile and lesser wolf

- `mississippi_alligator_animated_downloadable.glb` (Sketchfab download in the repository root, git-excluded): the alligator mesh, skeleton and base colour are simplified by `scripts/build-crocodile.mjs` into `public/models/animals/crocodile.glb`. The walk, run, idle and gape clips are authored in the build script (the source clip only moves the jaw). Author and licence not recorded in the file: not confirmed.
- `wolf_with_animations.glb` (same kind of download): shrunk by `scripts/build-wolf-young.mjs` into `public/models/animals/wolf-lesser.glb`, keeping its own idle, walk, run, creep and sit clips. Author and licence not confirmed.
- `flintlock_pistol.glb`: not used. The Old Rifle and Old Rusty Sword props are built in code (`characters/props.ts`).

## Player character (captain)

- `jack_sparrow_ready_for_animation.glb` (Sketchfab download in the repository root, git-excluded): only the tricorn hat, the red bandana and the two hands are used. `scripts/bake-captain-scan.mjs` bakes their texture colours into vertices and writes `characters/captain-scan-data.ts`. Author and licence are not recorded in the file: not confirmed.
- `face.glb` (same kind of download): the head and face of the player character, baked by the same script. Author and licence not confirmed.
- `Recording 2026-12-14 034425.mp4` (screen recording of a 3D viewer, git-excluded): reference only. The black leather coat, grey shirt, breeches, belts and boots are rebuilt from the game's own garment code to match it (`captain-body.ts`).

## Whisper Steps boss cave, ghosts and the Blackwing Empress

- `mourniel__the_blackwing_empress.glb` (Sketchfab download in the repository root, git-excluded): 1.16 M triangles, no skeleton, no animation. `scripts/build-empress.mjs` decimates it to about 35.6 k triangles (a 11.5 k low-quality file), shrinks the colour texture to 1024 px, splits the wings, rigs it (59 bones) and authors the hover, flap and cast clips. Output `packages/client/public/models/boss/empress.glb` and `empress-low.glb`. Author and licence not recorded in the file: not confirmed.
- `cgt_116_assignment_3_doric_pillars_environment.glb` (same kind of download, untextured): the doric pillars, baked by `scripts/build-altar-set.mjs` into compact vertex data (`altar-set-data.ts`) for the broken colonnade of The Hollow Altar and the summit approach. Author and licence not confirmed.

## Hushwater: crocodiles, Killer Croc guards and Gorgath

- `killer_croc_-_textured_and_rigged.glb` (Sketchfab "Killer Croc - textured and rigged", 51 MB, git-excluded; 13 skinned meshes, about 112 k triangles, 39 PNG textures, 617 joints, no animations): `scripts/build-killer-croc.mjs` collapses it to a 46-bone rig, bakes one 2048 px atlas (LOD0 28,258 and LOD1 8,012 triangles, 2.37 MB) and authors nine clips (idle, walk, run, three arm swings, roar, hurt, death). Output `packages/client/public/models/animals/killer-croc.glb`. Used for the waterfall-cave guards (scale 2.4 m) and for Gorgath (4.8 m). Author and licence not confirmed. A second copy `killer_croc.glb` sits in the repository root, git-excluded and unused.

## Saltwick: the Mound King

- `fantasy_creature_monster_gorilla_character.glb` (Sketchfab download, 84 MB, git-excluded; despite its name it is a six-armed, horned, ape-faced warrior with a python tail and no legs; 20 meshes, about 204 k triangles, 36 textures, no skeleton): `scripts/build-gorilla-boss.mjs` keeps 12 meshes, builds a 51-bone rig and 12 clips (buried, emerge, idle, slither walk and run, grab, slam, swipe, chest pound, leap, hurt, death) and bakes a 2048 px atlas (33,309 triangles, 2.81 MB; a 10 k low file). Output `packages/client/public/models/boss/gorilla-boss.glb`. Author and licence not confirmed.

## Turtle Cove: the Dragon Nemesis

- `dragon_nemesis__the_infernal_wyrm.glb` (Sketchfab "Dragon Nemesis, the Infernal Wyrm", 13.5 MB, git-excluded; a static single mesh, 12.3 k vertices / 10.2 k triangles, no skeleton, no animation, four 2-5 MB PNG textures; despite the title a horned, dragon-helmed armoured knight with a huge greatsword and a cape): `scripts/build-dragon.mjs` scales it to 7.4 m (soles to horn tips), rigs it with a 35-joint Mixamo-style skeleton (sword rigid to its own joint, helm rigid to the head, three 3-bone cape chains), shrinks the textures (1024 px colour and normal, 512 px metal/rough; the low file is 512 px colour only, about 4.7 k triangles) and writes `packages/client/public/models/boss/dragon.glb` and `dragon-low.glb`, plus the generated `packages/client/src/world/dragon-boss-data.ts`. Author and licence not recorded in the file: not confirmed.
- `Great Sword Slash.fbx` and `Great Sword Casting.fbx` (Mixamo animations, git-excluded, skeleton and one clip each, no mesh): retargeted by absolute limb directions onto the dragon skeleton as its `slash` and `cast` clips; the idle, slam, sweep, leap, roar, hurt and death clips are authored by the script. Mixamo's terms apply; not confirmed.

## Turtle Cove: the Werewolf

- `wolf_guy.glb` (user-supplied Sketchfab-style import, 41 MB, git-excluded; a stylised armoured werewolf with horned back plates: two skinned meshes of 9.1 k vertices / 14.7 k triangles on a 3ds Max Biped skeleton of 86 joints, two tiny unskinned earring meshes, a pedestal plate, four materials on one 2048 px colour atlas plus two normal maps and an eye-glow map, and one 2 s idle animation 'Take 001'): `scripts/build-werewolf.mjs` drops the pedestal and the earrings, merges the two skinned meshes into one, scales it to 6.5 m (soles to the tops of the ears), keeps its skeleton (names cleaned, thighs hung on the hips, a Mouth joint added) and its skin weights, authors nine clips (idle, claw, maul, whirl, howl, leap, rake, hurt, death; the source's own animation is not used), shrinks the textures (2048 px colour, 1024 px merged normal map, 512 px eyes; the low file is 512 px colour only, about 5 k triangles) and writes `packages/client/public/models/boss/werewolf.glb` and `werewolf-low.glb`, plus the generated `packages/client/src/world/werewolf-boss-data.ts`. Author and licence are not recorded in the file and are unknown: they must be confirmed before release.
