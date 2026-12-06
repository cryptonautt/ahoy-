# AHOY — Cinematic Storyboard: *Shards of the Breaking*

The 3D-animation layer for *The Drowned Crown* ([STORY.md](STORY.md)). Every one of the 20 stages gets a short **intro
cutscene** (before you sail) and a **clear cutscene** (after you extract). Plus an opening, two endings, and a set of
in-game "moment" cinematics that fire during play.

All cutscenes are **real-time, in the game engine**: same ocean, same ships, same reference cast (`models/reference-cast/*.glb`),
same weather and day-night. No pre-rendered video. Everything is skippable (hold **Esc**), and each is played once per
profile (replays show a 4-second recap card instead).

## The new storyline: the key remembers

The brass tide-key is half of a lock, and it is **alive with memory**. Each time you clear a stage the key "hums" and the
cutscene ends on a **Shard**: a 6–10 second, desaturated, gold-edged vision of **the Night of the Breaking** forty years ago,
seen from the key's point of view (low, close, always near someone's hand).

Twenty shards, in order, assemble the night. The player never gets the whole picture until stage 20. This is a mystery
told only in cinematics, so players who skip dialogue still feel the pull of "what happened next?".

**Proposed canon (needs sign-off, because STORY.md says "nobody knows why it broke"):** the Breaking was *not an accident*.
The **first bearer**, captain of the Crown, cut the ring-tide on purpose, because the Crown was turning every hand that
held it into a tyrant (the Stormcaller's secret). The four admirals took the chaos as cover to loot the wreck. The war
exists to hide both. This fits every secret in STORY.md and gives the two endings real weight.

### Visual language (so every cutscene feels like one film)

| Element | Rule |
|---|---|
| **Present day** | Full colour, handheld sway on deck views, warm sunset grade, the Captain always on screen |
| **Shard (vision)** | Desaturated teal and gold, 24 fps feel (every other frame held), film grain, no UI, the key's brass glint in frame edge, a low heartbeat-hum audio bed |
| **Transition into a shard** | The key swings on its cord toward the camera, a ring ripple spreads across the water, cut |
| **Transition out** | Same ripple, reversed; the Captain's hand closes over the key |
| **Letterbox** | 2.35:1 bars slide in over 0.4 s, HUD hides, return after |
| **Speaker moments** | Slow push-in on the character's model, their name card in their `color` from `CAST` |
| **Title card** | Stage number and name burned into the water surface as a glowing swell pattern, then fading as the camera rises |

## 1. Opening — *Brass in the Water* (about 50 s, plays once, before stage 1)

| # | Shot | Camera | Action |
|---|---|---|---|
| 1 | Black. A heartbeat hum. | static | A brass key sinks through dark water, turning slowly, glinting. |
| 2 | A ring of drowned ships on the sea floor | slow crane up | Four wrecks in a circle around a vast, dark flagship hull: the Crown. The key drifts toward its keyhole-shaped prow. |
| 3 | **Cut to the surface.** Storm, night | high wide, ship-scale | A tiny skiff, a man (Marrow) hauling a limp body over the gunwale. |
| 4 | Close on the Captain's hand | macro | Fingers locked around the brass key. Marrow tries to pry it loose, fails, smiles. |
| 5 | Dawn, calm | low, over the bow | Marrow rows. Title rises from the sea: **AHOY — The Drowned Crown**. |

## 2. Per-stage cutscenes

Format: **Intro** (about 15 s, plays on Begin) / **Clear** (about 12 s, plays after extraction) / **Shard** (the vision the clear cutscene ends on).
Characters named here are the spotlight character of the stage, matching `StageDef.spotlight`.

### Act I — The Skiff *(small camera, small boat, big sea)*

**1. Pulled from the Water** (Marrow)
- **Intro:** Marrow's weathered face in the foreground, bobbing; behind him a tiny harbour lantern on the horizon. He taps a compass: *"That way. Mind the gulls, they judge."* Camera pulls back to show how far the harbour is.
- **Clear:** Dock at dawn. Marrow tosses you a single coin and a half-eaten fish. Camera tilts down to the key; it pulses once.
- **Shard 1:** *a hand, not yours, lifting the key from a velvet case. A woman's voice off-screen counting: "Five bearers. Four are enough."*

**2. Empty Bellies** (Vess)
- **Intro:** Vess at the quay ledger, empty barrels rolling by in the background. A time-lapse of the grounds: fish shoals flash like coins under the surface. Her pen taps the number 5.
- **Clear:** Barrels fill; gulls swarm the quay. Vess stamps your ledger and, for one frame, her stamp hand trembles on the Crown's old crest.
- **Shard 2:** *a ship's pantry, hands tying a ledger shut, a lantern swinging. Same trembling hand as Vess's.*

**3. The White Sail** (Fenn)
- **Intro:** a white sail crests a wave and sails *through* the camera frame, revealing the wreck beyond. Fenn on her quarterdeck, spinning a coin: *"Everything floats. Everything sells."*
- **Clear:** Fenn's ship pulls alongside; she tips her hat, then, mid-tip, glances at your key and her smile falters.
- **Shard 3:** *a gold coin spinning on a table in a lamplit cabin, falling flat. Across the table, four silhouettes lean in.*

**4. Smugglers Don't Share** (Gullet)
- **Intro:** tavern cut-away: the Gullet leaning over the bar, a mug sliding along it. The tavern map flies out of his hand into a 3D coastline; red skull markers pop up like toadstools.
- **Clear:** your first sunk smuggler: wide shot of the wreck, loot chest bobbing, Coastal Cutter blueprint unrolling over the water (ship unlock sting).
- **Shard 4:** *a smuggler's lantern in fog, a rope ladder dropped, four figures climbing down into a hold full of crates stamped with the Crown's crest.*

### Act II — The Cutter *(faster camera, cannon smoke, first rivals)*

**5. Holes Below the Waterline** (Brannock)
- **Intro:** underwater shot along your hull: three ragged holes sparkle with bubbles. Brannock's boots enter frame, hammer in hand: *"She's sulking. Let me talk to her."*
- **Clear:** time-lapse of the patched hull, the water line dropping, Brannock patting the keel.
- **Shard 5:** *a shipyard at night, a huge iron keel under sparks. A hammer hits a plate and the plate hums at the same note as the key.*

**6. Admiral on the Horizon** (Vance)
- **Intro:** a long, level shot of a blockade line, ember-orange lanterns glowing on every mast. A flagship parts the line; Vance raises one gloved hand. A single cannon fires a flare.
- **Clear (sink or outrun):** *sink:* Vance's flag lowers, she salutes across the smoke. *outrun:* your wake draws a line past her bow; she lets you go, expression unreadable.
- **Shard 6:** *four admirals on a deck at night, their ember banners standing out in the dark. One of them looks straight at the key and looks away.*

**7. Salt and Favours** (Wren)
- **Intro:** Saltwick pier at golden hour. Wren balances on a mooring post, juggling three shells. Bird's-eye pull-out over the whole village, villagers going about their day (reuse island-life systems).
- **Clear:** you stand in the village square; Wren teaches you a knot, a close-up of hands, and the key hums along.
- **Shard 7:** *a village square, sand and torchlight, a girl (young Wren?) holding a rope while a man ties it to the Crown's stern.*

**8. Boarders** (Rook)
- **Intro:** the *Reaver's Fang* slides out of fog, bone-white ram, Rook standing on the bowsprit like a figurehead. He blows you a kiss. Whip pan to your Captain, rolling their eyes.
- **Clear:** the Fang burns behind you; Storm Brig blueprint unrolls on the water. Rook, soaking, floats on a barrel and shouts: *"Same time next week!"*
- **Shard 8:** *a boarding axe biting into a rail; the Crown's deck, panicked crew, a woman in a captain's coat shouting orders nobody follows.*

### Act III — The Brig *(storms, deeper water, secrets surfacing)*

**9. The Storm Takes a Side** (Stormcaller)
- **Intro:** lightning freezes the whole scene (white flash, still frame) revealing a ring of black ships on the horizon, then thunder resumes the action. The Stormcaller stands calm on the lead ship's prow, rain bending around her.
- **Clear:** a clearing in the clouds, one shaft of sun on your ship. The Stormcaller's silhouette watches from the edge of the storm.
- **Shard 9:** *a woman's hand on the key (third bearer) as the sky darkens; the sea around her stands up in a wall.*

**10. Where the Water Sleeps** (Marrow) *(first Marrow secret)*
- **Intro:** Marrow, quiet for once, rows over the graveyard; below, the camera dives through the surface to reveal four cairns of stone, each with a small brass marker. A fifth cairn is empty.
- **Clear:** the Captain at the first bearer's grave, camera circling slowly, bubbles rising. Marrow, above: *"Forty years I marked them. You're the fifth."*
- **Shard 10:** *the first bearer (face never shown) kneeling at the Crown's helm, laying the key into the lock, then laying their hand over it, pressing it **shut**.*

**11. The Ledger of the Breaking** (Vess) *(second Vess secret)*
- **Intro:** Vess burns a candle down to a stump over the salvaged ledger. Camera glides through the ledger's pages as they become the sea itself, columns of numbers turning into waves.
- **Clear:** four admiral names on the page, glowing red one by one. Vess closes the book: *"The war is a very good alibi."*
- **Shard 11:** *four hands in four coloured gloves, each pocketing gold from the same chest while chaos rages on deck.*

**12. The Other Half** (Fenn) *(Fenn gives you her half)*
- **Intro:** the trade road from above: a ribbon of white sails across blue. Fenn's caravan ship leads, her coin spinning once and stopping on its edge.
- **Clear:** at Turtle Cove market, Fenn places her half of the key on the counter between you. The two halves clink; the camera pushes into the join as it **flares gold**, and for a moment the sea around the island glows.
- **Shard 12:** *the whole key in the lock; the ring-tide rises around the Crown like a great circle of light, then the first bearer's hand pulls the key out and the circle snaps.*

### Act IV — The Frigate *(dusk and night, heavy colour)*

**13. A Rumour with Teeth** (Gullet)
- **Intro:** the Gullet whispering to the camera as it tracks along a bar, each patron he passes turns and mouths the same rumour. Wipe into Rumour Rock under cloud-cap, the hum rising.
- **Clear (ashore after dark):** the plaza by firelight; the key vibrates on its cord and the Gullet's grin fades: *"I wrote that note, Captain. Fenn asked me to."*
- **Shard 13:** *a quill and a torn sheet: "The Reaver wants the key." A hand hesitates, then signs.*

**14. The Iron Hull** (Brannock)
- **Intro:** time-lapse of an iron hull being assembled in a night shipyard: plates fly in, rivets glow, sparks arc. Brannock stands at the end of the slip, hammer on his shoulder.
- **Clear:** Iron Frigate launches down the slip, camera low at the waterline for the big splash. Brannock puts his hand on her flank: *"I made one like her. Once."*
- **Shard 14:** *the Crown's keel, seen from below, rivets being hammered in; a younger Brannock, same hammer, wiping his brow.*

**15. Honour Among Guns** (Vance)
- **Intro:** two flagships face each other across calm water at sunset, flags dead still. Vance salutes; her entire gun-deck salutes with her (a long tracking shot down the ports).
- **Clear:** the duel's last broadside; both ships still afloat. Vance turns her fleet's guns on her own colours. Camera orbits as the Admiralty fires on its own admiral.
- **Shard 15:** *an admiral pocketing the key's twin on a stairwell while somebody screams "Not like this!" behind a door.*

**16. The Long Water** (Wren)
- **Intro:** the Captain **adrift**, no ship, no sail, in mid-ocean, camera spirals out from a single swimmer to a vast empty sea. Wren's voice in the wind: *"Lesson one: nobody is lost who can still count the stars."*
- **Clear:** Palmrest at dusk, firefly-lit; you and Wren on a log, key humming at the horizon. A line of glowing water points straight toward the Crown's wreck.
- **Shard 16:** *a tide chart unrolled over a table, the great ring drawn in gold, a line of ink crossed through it by a shaking hand.*

### Act V — The Drowned Crown *(the pace picks up; shards come every cutscene)*

**17. The Fang Reforged** (Rook)
- **Intro:** a black ship rebuilt from the Reaver's Fang's bones: the *Black Pearl*, lit green from within. Rook stands on the prow in a coat made of captured flags.
- **Clear:** the chart signed by all four admirals floats out of the wreck; you catch it mid-air. Rook, grinning: *"Take it. I'd rather see the sea on fire than watch it kept secret."*
- **Shard 17:** *four signatures on a single chart, each signing quickly, nobody meeting anyone's eyes.*

**18. Eye of the Storm** (Stormcaller)
- **Intro:** the whole fleet follows you into the storm wall; sound drops to near silence at the eye. A perfect circle of sky; the Stormcaller waiting.
- **Clear:** she lowers her hand; the storm dies slowly around you: *"I was the third. It turns kindness into command. Do not let it."*
- **Shard 18:** *the Stormcaller, younger, ordering a harbour sunk with a gesture, the key hot in her palm, her face horrified by her own obedience.*

**19. The Gathering Tide** (Captain)
- **Intro:** three harbours in one montage: Ember's burning lanterns, Saltborn's driftwood towers, Reaver's bone docks. Each harbour master turns to face you; each door slowly opens.
- **Clear:** all fleets in one wide shot, sails in four colours drawn up in a ring over the dark spot where the Crown sleeps. The Captain at the head of the line.
- **Shard 19:** *the first bearer standing alone at the Crown's helm; behind them the four admirals, weapons drawn, pleading "Don't."*

**20. The Crown Beneath** (Captain)
- **Intro:** the wreck field at dawn; the key rises from the Captain's chest on its cord and points straight down.
- **Mid-stage "Crown Rises" (plays when the hold timer completes):** the sea bulges, a vast iron hull breaches the surface, shedding a waterfall of weeds and cannons. Slow-motion; every fleet's ship rocks in the wake.
- **Final Shard (Shard 20 — the truth):** the whole night in one unbroken take: the first bearer chooses, turns the key, **cuts** the ring-tide. The ring snaps; the ocean erupts; the four admirals loot the chest as the Crown goes down; and the first bearer, sinking, drops the key into the dark, **toward the hand of a boy in a rowboat above: a young Marrow.**
- **Ending choice:**
  - **Keep the Crown (Crown-Bearer):** the camera rises over the Captain on the throne-deck as the fleets lower their flags; a hint of gold creeping across the Captain's eyes (the same sign the Stormcaller had).
  - **Sink it again (Tide-Mender):** the Crown sinks back, the ring of light reforms from the bottom up and spreads outward; the four fleets' lanterns light one by one; the Captain and Fenn clasp hands.

## 3. In-game "moment" cinematics (play during any stage)

Short (2–4 s) camera takes, triggered by existing game events, so play stays fun between story beats.

| Moment | Trigger | Shot |
|---|---|---|
| **First fish caught** | first `fish` event | slow-motion arc of the fish over the water, sparkle, freeze-frame on the Captain's grin |
| **Broadside volley** | Q/E with full battery | brief low-angle orbit around the firing ship, smoke ring drifting back |
| **Enemy sunk** | `sunk` event | camera drifts to the wreck, the mast tips, the chest pops up, gold glint |
| **Boarding leap** | jump to an enemy hull | over-the-shoulder slow-motion of the leap, rope snap-zoom |
| **Capture the helm** | boarding capture completes | spin around the wheel as the captured flag is raised |
| **Dive** | V while swimming | camera plunges through the surface, light shafts, bubbles stream, sea life glides past |
| **Landfall** | first step ashore on an island | camera pulls up and back showing the whole island and your ship offshore |
| **Moor at pier** | B to dock | cinematic tie-up: ropes thrown, gangplank lowers |
| **Storm rolls in** | weather change to storm | wide shot, lightning flash, ships' silhouettes in the rain |
| **Ship unlock** | stage 4, 8, 14, 20 | blueprint unrolls on the water, ship assembles plank by plank, rotates once |
| **Extraction** | `extract` accepted | camera lifts from the deck to bird's-eye, harbour lights flicker on, "banked" coins rain |
| **Low hull warning** | hull below 20% | cracking-wood close-up, handheld shake, red vignette |
| **Sinking (player)** | your ship sinks | slow ship-eye view going under, key floating up on its cord, fade to the lobby |
| **Title earned** | stage clear title | title text carves itself into the sea surface |

## 4. Implementation notes

All cutscenes plug into systems that already exist; no new engine is needed.

| Need | Reuse |
|---|---|
| Camera moves | `world/camera.ts` / `camera-states.ts` rig: add a `CutsceneCamera` state that takes a keyframe list (position, look-at, FOV, ease, duration) |
| Characters | `models/reference-cast/*.glb` + `world/characters/poses.ts` for idle/talk/salute/point poses |
| Ships, ocean, weather, time of day | the live world; cutscenes just set the clock and weather before the shot |
| Shard look | one post-process pass in `world/post.ts` (desaturate, teal and gold LUT, grain, 12 fps hold, vignette) |
| Letterbox | CSS bars in `ui/center-layer.ts`; hide HUD with the existing HUD layout hooks |
| Triggering | `intro` / `outro` already exist per stage in `shared/src/campaign.ts`; add an optional `cutscene: CutsceneId` and a `shard: number` to `StageDef` |
| Moments | hook into existing server events (`fish`, `sunk`, `extract`, `moor`, weather) on the client's event bus |
| Skip / replay | hold Esc to skip; seen-ids stored in the profile (`CampaignProgress`) |

### Data shape (proposal)

```ts
interface CutsceneShot {
  durationSec: number;
  camera: { from: Vec3; to: Vec3; lookAt: Vec3; fov: number; ease: 'linear' | 'inOut' | 'out' };
  set?: { timeOfDay?: number; weather?: Weather; shard?: boolean };
  actors?: { castId: CastId; pose: PoseId; at: Vec3; facing: number }[];
  caption?: { who: CastId; text: string };
  sfx?: string[];
}
interface Cutscene { id: string; shots: CutsceneShot[]; skippable: true }
```

### Budget

| Item | Count | Length each | Total |
|---|---|---|---|
| Opening | 1 | about 50 s | 50 s |
| Stage intros | 20 | about 15 s | 5 min |
| Stage clears + shards | 20 | about 12 s | 4 min |
| Moment cinematics | 14 | 2–4 s | about 45 s |
| Endings | 2 | about 40 s | 80 s |
| **Whole campaign** | | | **about 12 min** of cinematics across about 20 hours of play |

## 5. What is built (status)

| Piece | Where |
|---|---|
| Cutscene camera: shots, easing, handheld, anchors, hold-Esc skip | `client/src/world/cutscene.ts` (+ tests) |
| Shard look: output shader on high; `ShardLite` pass (same duotone, ripple, 12 fps grain, vignette) on low and medium while a cutscene plays | `client/src/world/post.ts` |
| Overlay: letterbox, captions, skip hint, HUD hidden | `client/src/ui/cutscene.ts` |
| Actors (reference-cast GLBs with their idle / wave / trade / cheer clips) and props placed per shot | `client/src/world/cutscene-stage.ts` |
| **Blender props**, animated and exported to GLB: `tide-key` (sink, swing, pulse), `fenn-coin` (spin, flip), `ledger` (open, closed) | `tools/blender/cutscene_props.py` → `client/public/models/cutscene/` |
| Opening + stages 1–4 intro and clear cutscenes, played once per device | `client/src/world/cutscenes.ts` |
| Frame capture from headless Chrome for checking shots | `scripts/cutscene-shots.ts` |

Rebuild the props: `pip install bpy` (Python 3.11), then
`python tools/blender/cutscene_props.py --out packages/client/public/models/cutscene --preview /tmp/prev`.
Check shots: run the client, then `npx tsx scripts/cutscene-shots.ts /tmp/shots clear-1 1,4,8`.
Debug helpers in the browser console: `__ahoyCutsceneSeek(sec)` jumps to a time, `__ahoyCutsceneDebug()` dumps the camera pose and every actor/prop on stage. `cutscene-shots.ts` uses them (`--debug` prints the dump, `--settle=ms` waits after each seek). Software rendering runs near 1 fps, so frames are seeked, not waited for.
Try one in the browser console: `window.__ahoyCutscene('intro-3')`, or open `/?cutscene=clear-2`.

## 6. Suggested build order

1. `CutsceneCamera` + shot player + letterbox + skip (the engine for everything).
2. The **shard** post-process and ripple transition (the signature look).
3. Opening plus stages 1–4 (Act I) as the vertical slice: proves the format with the simplest scenes.
4. Moment cinematics (cheap, high impact on moment-to-moment fun).
5. Acts II–V, then the two endings.
