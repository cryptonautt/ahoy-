# AHOY — v3 Task Board: Characters

Goal: original, stylized low-poly pirate characters — the player's captain, human crew, NPC sailors (GDD §12), merchant crews
(§8.1) and smuggler crews — standing on deck at their stations, correctly sized for every ship class, in the existing
warm-sunset low-poly style. The GDD PDF contains no character art; designs follow its written identities:
faction looks (§3), captain vs crew roles (§2.3), NPC sailors (§12), merchants in white & gold (§8.1), cosmetics (§17.1).
Not a recreation of any existing game's characters.

## Contract (lead-owned, already written)
- `shared/src/types.ts`: `Appearance`, `CharacterRole`, `CrewPublic`, `ShipPublic.crew`, `SwimmerPublic.look`, `PlayerProfile.look`.
- `shared/src/protocol.ts`: `{ t: 'set_appearance'; look }` (lobby only).
- `shared/src/characters.ts`: option lists (FROZEN — their order defines packing), `encodeAppearance/decodeAppearance`,
  `isValidLook`, `defaultLook(playerId)`, `npcLook(id, role)`, `npcName(id)`, `outfitPalette(owner)`.
- `client/src/world/characters/index.ts`: the character kit API (`createCharacter`, `Pose`, `HUMAN_HEIGHT`, `CHARACTER_HEIGHT`).
- `client/src/state/store.ts`: `previewLook` + `setPreviewLook()` (wardrobe live preview).

## Sizing rules (all lanes)
- World units are meters; ships are true scale (Light Skiff 10 m × 3.5 m … Sovereign 38 m × 10 m).
- Characters: HUMAN_HEIGHT 1.75 m × READABILITY_SCALE 1.2 ≈ 2.1 m rendered. Feet on the deck surface (`ShipVisual.deckAt`),
  inside the bulwarks (`halfBeamAt` minus a margin), never intersecting masts/wheel/guns, never floating.
- Max figures shown per ship = crew capacity (skiff 3 … sovereign 18); place by station anchors; overflow stands in an idle area.

## Ownership & tags

| Tag | Owner | Files |
|---|---|---|
| **K1** Character models: procedural low-poly pirate kit (head/face, hat styles, beard, eyepatch, coat styles, builds, sashes, boots/peg-leg variety), faction outfits via `outfitPalette`, role styling (captain coat+hat, crew, NPC sailor, merchant white/gold, smuggler dark), shared geometry/material caching, LOD by quality | **Agent K** | `client/src/world/characters/**` |
| **K2** Animation: procedural poses for every `Pose` (helm wheel-turning, cannon loading/ramming, hammering repairs, bucket bailing, rod casting/reeling, idle sway, trade gestures, wave) + swim/tread/climb/board/work; swimmers.ts refactored to use the kit | **Agent K** | `characters/**`, `world/swimmers.ts` |
| **K3** Deck crew: per-ship-class station anchors (helm at the wheel, gunners at gun ports, repair at hull sides, bailers amidships, fishers at the rail, idle spots), render `ShipPublic.crew` on every ship with smooth station changes (walk between anchors), NPC smuggler & merchant crews generated client-side (npcLook), performance budget by quality | **Agent D** | new `world/crew.ts`, `world/ships.ts` (anchors), `world/entities.ts` (wiring) |
| **K4** Lobby showcase: your captain (previewLook ?? profile.look) standing on the moored ship at the harbor with a wave/idle, plus 1–2 NPC sailors; camera framing so the captain is visible beside the lobby panels | **Agent D** | `world/harbors.ts`, `world/index.ts` (lobby only), `world/camera.ts` |
| **X1** `characters.ts` hardening + `characters.test.ts`: round-trip/validation/determinism tests, name variety, role distributions; keep signatures and option lists | **Codex** | `shared/src/characters.ts`, `shared/src/characters.test.ts` |
| **X2** Server: `profile.look` (defaultLook for new, migrate old), `set_appearance` (lobby-only, isValidLook, rate-limit), build `ShipPublic.crew` (humans aboard not overboard + every NPC sailor with id `${shipId}:npc:${i}`, look `npcLook(id,'npc_sailor')`, station from assignments else 'idle'), `SwimmerPublic.look`, persistence migration, fix test fixtures, keep smoke/scenarios green, loadtest bytes before/after | **Codex** | `server/src/**`, `shared/src/rules/*.test.ts` fixtures, `scripts/*` |
| **X3** Wardrobe UI: lobby "Captain's wardrobe" panel — pickers for every Appearance field with 2D swatches/icons, randomize, reset; drives `store.setPreviewLook()` live and sends `set_appearance` on Save | **Codex** | `client/src/ui/**` |
| **X4** Crew roster UI: 2D portrait (canvas/SVG from Appearance) + NPC names (npcName) in the HUD crew list, NPC crew panel and lobby profile; inspect card shows enemy deck-crew count | **Codex** | `client/src/ui/**` |

**Status note:** Codex completed X1 and X2 (lead-verified: 149 tests, smoke 12/12 incl. v3 crew check, ~19 KiB/s per client),
then hit its OpenAI usage limit (until 01:19). X3 and X4 were reassigned to a Claude agent (same files, same spec).

Lanes never edit each other's files. Contract change requests go in the final report.

---

## v3.1 — Reference-sheet cast (continuing Codex's 5 Nov session)

Codex turned the 10 turnaround sheets in `docs/character-references/` into procedural rigged models
(`characters/reference-cast.ts`, `characters/reference-body.ts`), a dock viewer (`/?cast=1`, `characters/viewer.ts`),
GLB exports (`public/models/reference-cast/`, `scripts/export-reference-cast.ts`) and a check script
(`scripts/verify-reference-cast.ts`). It hit its usage limit after reviewing a contact sheet, before fixing anything.
Lead review: silhouettes are close for most NPCs, but the Player Captain is far off (short hair, masculine face, short coat).

| Tag | Owner | Files |
|---|---|---|
| **R1** Fidelity pass: match each sheet at silhouette level (hair/headwear, coat length & shape, colour blocking, 1–2 signature props); captain first; low-quality LOD path | **Agent F** | `characters/reference-body.ts`, `characters/reference-cast.ts` (colours only) |
| **R2** In-game placement: CDP screenshots of the lobby harbor (pier NPCs, captain on moored ship) and a ship at sea with deck crew; fix feet/height/clipping | **Agent G** | `world/crew.ts`, `world/harbors.ts`, new `scripts/ingame-cast-shots.ts` |
| **R3** Asset pipeline: shrink the ~42 MB GLBs, keep them out of the default bundle/Docker image where sensible, viewer polish | **Agent E** | `scripts/export-reference-cast.ts`, `characters/viewer.ts`, `Dockerfile`, `.gitignore`, `packages/client/vite.config.ts` |
| Integration, full test/smoke/e2e, report | **Lead** | everything else |

**Cross-session split (agreed 12:42 with game-aa, which leads K1–K4 in this tree):** game-34 (v3.1) owns reference-body.ts,
reference-cast.ts, rig.ts, body.ts, viewer.ts, export/verify-reference-cast scripts, public/models/reference-cast/**,
docs/character-references/, Dockerfile, .gitignore, client/vite.config.ts. game-aa owns figure.ts, poses.ts, materials.ts,
props.ts, builder.ts, layout.ts, characters/index.ts, swimmers.ts, crew.ts, harbors.ts, ships.ts, entities.ts, camera.ts,
world/index.ts until its agents report done. R2 (Agent G) only proposes changes to crew.ts and harbors.ts and routes them via game-aa.
game-8a (v4 ships) works in a separate worktree, C:\Users\victo\Desktop\GAME-v4.

**v3.1 status (14:25):** R1–R3 done, plus round 2:
- **M:** own captain = player-captain, enemy captains/NPC sailors use their ship's faction model, smuggler-runner variant, walk pose, crew one quality step down, idle-time warm-up.
- **P:** repair pose feet, pier piles, beam-based mooring.
- **Lead:** cast link lobby-only, shader-error checks off unless `?debugShaders`, per-class mooring in harbors.ts.

Verified: typecheck, 155 tests, smoke, scenarios, verify-reference-cast PASS, GLBs re-exported (7.6 MB); e2e passed 4 of 5 runs, and the one failure was a CDP startup timeout.

Known gaps:
- Long-coat skirts dip under the deck in the repair pose (figure.ts skirt follow).
- The smuggler-runner hasn't been looked at in game.
- Faces and fabric are stylised approximations of the sheets.
