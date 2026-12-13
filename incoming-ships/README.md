# Blender pirate ships (source models)

Five static pirate ship models built in Blender 5.3 (procedural generator, Dec 2026).
glTF binary, exported Z-up -> +Y up. No animations or rigging.

| File | Ship |
|---|---|
| classic.glb | Classic Galleon |
| crimson.glb | Crimson Raider (v2) |
| emerald.glb | Emerald Viper (v2, smallest) |
| ghost.glb   | Phantom Wraith |
| royal.glb   | Royal Sovereign (largest) |

These are unoptimised originals. Bow axis and length in metres have not been
measured; measure from the files before fitting them to the game's hitboxes.

This branch holds only these files. To copy them onto your working branch:

    git fetch origin assets/blender-ships
    git checkout origin/assets/blender-ships -- incoming-ships
