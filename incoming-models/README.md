# incoming-models

Source 3D models for AHOY, one self-contained `.glb` per model (geometry + textures inside).
They are stored with **Git LFS**. A Codespace downloads them on checkout; if you only see
small pointer files, run `git lfs pull`.

| Folder | What is in it |
|---|---|
| `characters-animated/` | 9 characters, decimated + rigged, clips: Idle, Walk, Run, Attack, LookAround, WalkLook |
| `animals-animated/` | wolf and deer, rigged, clips: Idle, Walk, Run, LookAround, WalkLook |
| `characters-static/` | 6 characters as downloaded (no rig, high poly) |
| `animals-static/` | 4 animals as downloaded (no rig) |
| `ships/` | 3 pirate ships (`pirate_ship_rigged.glb` has the sail positions corrected) |
| `buildings/` | 5 houses |
| `trees/` | 3 trees / forest scenes and the 1000-asset low-poly nature pack |
| `props/` | butcher meat hook rail |

These are the untouched sources: the static models are large (up to 140 MB) and nothing in
`packages/` loads this folder. The game uses web-ready copies in
`packages/client/public/models/world/`, made by `tools/models/optimize-models.mjs`
(see [docs/WORLD-MODELS.md](../docs/WORLD-MODELS.md) for what each model is used for).

Licences and required credits are in [CREDITS.md](CREDITS.md). All are CC-BY-4.0 except
`buildings/prehistoric_house_asparn.glb`, which is **CC-BY-NC-4.0 (non-commercial only)**.
