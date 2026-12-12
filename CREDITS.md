# Credits

## 3D models

### Siberian Tiger (rigged, animated, fur)

- Title: **Siberian Tiger (rigged, animated, fur)** (as the Sketchfab file name `siberian_tiger_v3_sketchfab.glb` suggests)
- Author and license: **author and license NOT confirmed: the GLB carries no metadata; to be filled in by the project owner before release.**
- Source: not recorded in the file (the original download is kept outside the game's folders, in the repository root, and is not committed).
- Used in: `packages/client/public/models/animals/siberian_tiger.glb` and `siberian_tiger_fur.glb`, the roaming tigers (`packages/client/src/world/tigers.ts`).
- Changes: `scripts/optimize-tiger.mjs` splits the fur cards into their own file, keeps a quarter of them, downscales the textures and drops
  unused data; the game plays the five clips (idle, walk, trot, gallop, roar) at speeds that match the ground speed and tints each tiger slightly.
