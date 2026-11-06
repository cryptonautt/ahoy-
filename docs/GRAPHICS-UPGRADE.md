# Graphics upgrade — first pass

Implemented 2026-11-05 with three parallel agents and supervisor integration.

## Changes

- Ocean: smooth analytic wave normals, three filtered wind-ripple layers, Fresnel sky reflection, restrained sun glints and broken crest foam. Shared displacement/buoyancy is unchanged; ocean remains one draw call.
- Lighting: brighter sky fill, warm sun, cool fill and a one-time 128px filtered sky environment. Local directional shadows follow the camera focus: high 2048px, medium 1024px, low disabled.
- Ships and harbor: cached procedural wood, canvas and stone maps with bump detail; physically based iron/gold; higher-resolution sails, hull sections and spars; merged rigging, dock cleats and rope coils.
- Characters: per-vertex cloth/leather/skin/hair/wood/metal response in the existing merged meshes; subtle distance-filtered surface detail; reduced artificial glow. Cloned fade materials preserve shader behavior.
- Character preview: textured dock, soft environment reflections, and grounded harbor buildings with roofs/windows.

## Verification

- `npm run typecheck`: passed.
- `npm test`: 159 tests passed, including surface-attribute and material-cloning coverage.
- `npm run build`: passed. Vite still reports a main bundle over 500 kB.
- `npm run e2e -- --hardware`: two independent players pledged, launched and saw each other; zero browser console errors.
- High, medium and low graphics captures: lobby, sailing and deck scenes rendered with shader diagnostics enabled; zero console errors.
- Updated cast preview: desktop and 390px mobile captures; no horizontal overflow or console errors. Camera reframes on viewport resize to keep the lineup visible.
- Local default-GPU headless Chrome, 1280x800, light skiff close view, approximately two seconds: low 60.6 FPS / 16.8ms p95, medium 60.2 FPS / 17.0ms p95, high 60.5 FPS / 17.3ms p95. These are short local samples, not a mobile or large-battle benchmark.
- SwiftShader high-quality capture passed rendering checks but measured about 2 FPS. The software-rendered multiplayer test timed out; the default-GPU rerun passed.

## Preview and evidence

Game: http://localhost:5173

Character preview: http://localhost:5173/?cast=1

Local screenshot/measurement folders (ignored by Git):

- `work/graphics-final` (final preview resize correction)
- `work/graphics-high-gpu`
- `work/graphics-medium`
- `work/graphics-low`

Reproduce a full screenshot pass with:

```sh
npx tsx scripts/ingame-cast-shots.ts work/graphics-review --classes=light_skiff --quality=high --graphics --hardware
```

Omit `--hardware` to use the script's software-rendering fallback. Shader errors now fail the capture script.

## Remaining asset work

The 2026-11-06 character asset pass (work/char-pass/) replaced the stylized first pass. It covers:
- Sculpted faces: one displaced head mesh within the frozen HEAD envelope.
- Lofted hands: three-jointed fingers, real thumbs and gloves.
- Layered hair, beards and seated headwear.
- Cloth folds and pleated, thick coat skirts.
- Smooth joint skin weights.
- Seamless, foot-planted idle/walk and station loops.
- Six new clips: run, attack, hurt, defeated, cheer and haul.
- Hand-fitted prop grips.
- A ~400-tri far LOD beyond 44 m.

Per-region triangle ceilings are enforced by reference-budget.test.ts. The GLBs in public/models/reference-cast were regenerated (10 models, 200 clips, 12.75 MB). They still carry vertex colours only, not the runtime surface shader.

Still open:
- Ocean reflections are procedural sky reflections, not scene-object reflections.
- Broad device and large-battle performance remain unverified on a quiet machine.
- Crowds still cost one draw call and skeleton update per figure.

Pre-existing/concurrent changes to `characters/figure.ts` and `scripts/measure-skirt.ts` were preserved.
