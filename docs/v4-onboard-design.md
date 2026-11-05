# AHOY v4 — On-Board View design (C0)

Status: design for lanes C1–C4 (TASKS-v4-ships.md, Phase C). Author: Agent P. It covers Ship Mechanic Spec §3.1–3.3,
§5/§5.1 and builder priority 2 ("seamless switching between orbit and first/third-person on deck").

**Line references.** Lines in client `world/*` and `shared/*` are current. Lanes S, F and U are editing
`server/src/{voyage,world/world,world/ship}.ts` and `client/src/ui/**` right now, so for those files this doc names
functions and gives the line where they were at the time of writing. Re-grep before you edit.

---

## 0. Summary of decisions

| # | Decision |
|---|---|
| D1 | **V** toggles External ⇄ On-Board. Touch gets a `VIEW` button. V is unbound everywhere today. |
| D2 | The default on-board camera is an **over-shoulder third-person** spring arm. Wheel or pinch shortens it down to **first person** (boom 0). |
| D3 | The camera position rides the deck exactly. Its **orientation is stabilised**: wave pitch/roll ×0.3, list ×0.7, turn heel ×0.5, with a sway setting. |
| D4 | **Walking is simulated on the client** in ship-local coordinates with a shared pure integrator. The client sends `deck_pos` at **5 Hz**. The server checks bounds, speed and rate, and validates **station claims** (spot index + distance + occupancy) when they are made. |
| D5 | The anchor math moves into **`shared/src/deck/`**. C1 *copies* it and adds a parity test. The client switches to the shared copy after v3 frees `ships.ts`. The server never trusts client coordinates for anything except "where my figure stands". |
| D6 | **F** is the on-board interact key, so prompts read "F: Take helm". **E is rejected** because it fires the starboard broadside (`input.ts:139`). In on-board view, jumping overboard becomes a rail prompt. |
| D7 | Keys **1–5 stay quick-travel** in both views. They send `set_station` without a spot. The server picks the nearest free spot and charges a **travel time** (straight-line distance ÷ walk speed, capped), so walking and quick-travel cost the same. |
| D8 | A **"not at post"** state is added on the server only. Walkers do not count for workforce, helm or fire. Externally, a walking human is listed as station `'idle'` plus `pos`. |
| D9 | The Ammo Crate becomes a **ready-rack** refill. Firing draws from a per-ship rack, which is carved out of the shared magazine and refilled through an auto-trickle plus a hold-F loader. NPC ships are exempt. The rack ships behind `AMMO_RACK.enabled = false` until it has been balanced. The Food Store and Cargo Hatch are client-only props or panels. |
| D10 | **Patch points** are the rail spots above each hole. Repair stays a pooled workforce in Phase C. |

---

## 1. Camera

### 1.1 Toggle key
Bound today:
- `world/input.ts:120–145`: W A S D, the arrow keys, Q, E, Space, F and R. The header at `input.ts:7` says it never binds 1–5, X, T, N, K, Enter or Esc.
- `ui/index.ts:108–157` (keydown handler): Esc, Enter, 1–5 (Digit or Numpad), N, K, X and T.
- `ui/chat.ts`: Tab, inside the chat input only.

**V** is free in every module, and it is the conventional "view" key, so it is the toggle. `input.ts` (C2) owns it. It obeys the same
guards as the other sea keys: ignored in text fields, ignored with Ctrl/Meta/Alt, active only at sea, and ignored on auto-repeat. C is the fallback
if the user objects. Touch gets a `VIEW` button (§6).

The view can be toggled **at any time**, as §3.3 requires, but on-board view is only *available* while you are aboard your own ship: not
overboard, not climbing or boarding, and the ship is not sinking. In any other state, pressing V shows the toast "Return to your ship first". On-board view
**exits automatically** to external view when you jump, when your ship starts sinking (`ShipPublic.sinking`), or when the voyage ends.
After `returned_aboard` it does not re-enter on its own. The player presses V again.

### 1.2 First-person vs over-shoulder
Default: **over-shoulder third-person** with a continuous zoom down to first person.
- v3 invested in the characters. Seeing your own pirate walk sells the deck.
- On a 10 m × 3.5 m skiff, first person loses the spatial read: where the rail is, who is at which gun.
- Third person also makes ship motion easier to tolerate.
- Some players want first person for portholes and for "looking over the rail". The wheel and pinch go to boom 0, which hides your own figure (`holder.visible = false`) and puts the camera at eye height.

| Parameter | Value |
|---|---|
| Pivot | feet + `EYE_H` (≈1.75 m: the 1.2× `READABILITY_SCALE` figure, C2 to measure the head bone) |
| Default boom | `min(2.4, 0.22·L)`: skiff 2.2 m, others 2.4 m |
| Boom range | 0 … `min(4, 0.3·L)` |
| Shoulder offset | 0.45 m to the right, scaled by boom/2.4 |
| Pitch | −1.1 … +1.2 rad (you can look straight down over the rail) |
| Yaw | free 360°, relative to the ship heading, so turning the ship turns you with it |
| FOV | 68° on board (55° outside, `index.ts:18`), eased over the transition |
| Near plane | **0.08** on board (0.5 today, `index.ts:41`, is far too large inside a 3.5 m beam). Restore 0.5 outside. C2 must check distant-ship z-fighting at far = 6000; if it is bad, drop far to 3000 while on board. |

### 1.3 Clamping inside the hull
The camera point is computed in **ship-body-local** space (the frame of `ShipVisual.deck`, `ships.ts:451`, which mirrors body
bob, roll and sink in `animate`, `ships.ts:618–658`). The spring arm then shortens until the point satisfies all of the following, using
`DeckLayout` (`deck.ts:32–50`):
- `|x| ≤ halfBeamAt(z) − 0.1`. The "bulwark" is only the 0.18 m step from the deck to the gunwale (`ships.ts:124–127`), so from eye height you
  already see over it. Looking over the rails works without letting the camera leave the hull.
- `−L/2 + 0.25 ≤ z ≤ L/2 − 0.4`. The bow narrows to 0 width, and the `maxX` clamp handles that.
- `y ≥ surfaceAt(x, z) + 0.45`.
- It is outside every `obstacles` circle (masts, wheel). Push out radially.
- With the castle: if the feet are on the main deck and the camera is below `castle.top + 0.3`, then `z ≥ castle.z1 + 0.15`. In other words, never inside the castle box.

Sails and rigging above the camera are not clamped. Phase D adds the hold and cabin volumes and portholes, where the camera is clamped per room.

### 1.4 Ship motion without seasickness
- **Position.** It rides the deck exactly: `camera.position = deck.matrixWorld × localEye`. Anything less and the camera would slide through
  the hull when the ship rolls.
- **Orientation.** It is built in a *stabilised frame*, not the deck frame: yaw = ship heading + look yaw, and the deck tilt is passed through
  attenuated. Wave pitch and roll are scaled by `sway` (default **0.3**). The v4 list (`listAngle`, up to `LIST.maxRad` = 0.26 rad,
  `balance.ts:123`) is scaled by **0.7**, because it is a gameplay signal ("we're going down to port"). Turn heel (`entities.ts:228`) is scaled by 0.5.
  All of these are low-passed with τ = 0.35 s. The setting `cameraSway: 'full' | 'reduced' | 'off'` gives 1 / 0.3 / 0 for waves. List keeps at least
  0.5 even when the setting is `'off'`.
- **No walk head-bob** in first person. In third person the figure bobs and the camera does not.
- **Frame stability.** The own walker lives in deck space, so it is immune to the ~100 ms snapshot interpolation delay (`entities.ts:2`). The
  ship itself is interpolated, and the walker is placed in its frame every render frame, so there is no jitter between the feet and the deck.

### 1.5 Transitions
- **Structure.** `CameraRig` (`camera.ts:17`) gains a `followOnBoard(frame)` mode, written by C2 once camera.ts is unlocked. The rig writes into
  a private scratch camera. `index.ts` blends the scratch pose into the render camera over **0.45 s** (smoothstep: lerped position, slerped quaternion,
  lerped FOV and near plane). The same blend runs in both directions, so `rig.resetNext()` is not used for this toggle.
- **On entry.** The orbit drag and pinch handlers are disabled through the existing `interactive` predicate (`camera.ts:35`, wired at
  `index.ts:53`). The on-board controller takes over pointer look: left-drag on the world rotates the view, and the wheel or pinch changes the boom.
  There is **no pointer lock** by default, so the HUD stays clickable and mouse and touch behave the same (open question Q5).
- **On exit.** The chase rig resumes with its previous zoom (`distTarget`), behind the ship.

---

## 2. Movement model

### 2.1 Baseline (chosen)
Movement is client-authoritative for *visual position only*. The server is authoritative for *what you are doing*:
station, spot and work.

- **Client.** `shared/src/deck/walk.ts` (new, pure) provides
  `stepWalker(layout, pos, move, dt) → { x, z, y, yaw, onStairs }`:
  - camera-relative WASD or stick input, ship-local;
  - walk speed `DECK.walkSpeed` = 2.1 m/s (same as `crew.ts:187` `WALK_SPEED`), run ×1.5 with Shift;
  - clamp to `|x| ≤ maxX(z)` (`deck.ts:78`, `EDGE_MARGIN` 0.6);
  - radial push-out of `obstacles` (`deck.ts:85–106`) plus the new prop obstacles (§3.6);
  - the castle front-wall band (`deck.ts:113`) blocks movement except within `stair.width/2` of a `DeckStair.x`;
  - on stairs, y ramps between `deckAt(footZ)` and `castle.top`, using the same interpolation as `crew.ts:398–402`.
  
  Prediction runs every frame. `deck_pos` is sent at **5 Hz** while moving, plus once when you stop. The client sends nothing while you stand still or are at post.
- **Server.** Never simulates walking. It keeps the last accepted `pos` per human (§5.2). It checks it with box bounds, a speed cap and a rate
  limit (§5.3), and uses it only for (a) claim distance checks, (b) broadcasting your figure's position, and (c) "last known position".
- **Corrections.** If the server rejects a `deck_pos`, it bumps `YouState.deck.corr`. The client snaps to the server `pos` when `corr` changes.
  There is no other reconciliation, because nothing the server simulates depends on your exact position.

### 2.2 Alternatives weighed
| Option | Pros | Cons | Verdict |
|---|---|---|---|
| Server-simulated walking (send WASD like `swim`) | Fully authoritative | Needs deck geometry *and* collision on the server. 50–150 ms input lag on a 3.5 m deck feels awful. Prediction plus reconciliation would also have to handle the interpolated ship frame. | No |
| Client walking, server validates every position against the exact layout | Tight anti-cheat | Same layout dependency, more CPU. Position gives no gameplay advantage beyond claims, which are checked anyway. | No |
| **Client walking, server validates claims (chosen)** | Instant feel, tiny server cost, works with interest management | A hacked client can show its figure gliding inside the hull box. That is cosmetic only. | **Yes** |
| No sync (positions only local) | Zero bandwidth | Crewmates can't see you walk. That breaks §3.2 ("shows other crew") and the two-browser check in TASKS "Verification". | No |

### 2.3 Where the anchor math lives (server needs spot anchors)
`deck.ts` has **zero imports** and is pure math. The inputs (`HullInfo`) are built inside `ships.ts:236–347` from `classConfig`
(`ships.ts:45`), `CLASS_RIG`, `MAST_LAYOUT`, `halfWidth` (`ships.ts:85`), `deckSurface` (`ships.ts:92`), `castleBox` (`ships.ts:190`),
the gun and bow-chaser loops, mast radius and wheel z (`ships.ts:338`). None of that needs THREE.

**Decision: one source of truth in shared, introduced without touching locked files.**
1. **C1 adds `shared/src/deck/layout.ts`.** It is a verbatim copy of `deck.ts` plus `hullInfo(shipClass)`, which re-states the `ships.ts`
   formulas listed above. It also adds `deckLayoutFor(shipClass)` (memoised per class: 5 layouts, built once at startup) and the prop and patch-point
   helpers (§3). The server imports it.
2. **C4 adds a parity test** (`client/src/world/deck-parity.test.ts`). For all five classes it builds the client layout through `ships.ts`
   (three runs fine in node) and asserts that every anchor is within 1 mm of the shared one. While v3 is still calibrating anchors (TASKS
   decision 5), this test tells us immediately when the copies drift.
3. **After v3 merges, C2 deletes the duplication.** Client `deck.ts` becomes `export * from '@ahoy/shared/deck'`, and `ships.ts` builds
   `HullInfo` with shared `hullInfo()`.

**Rejected: a coarse server model** (station zones from `length` and `beam` only). It is a second, *different* model that drifts. Its tolerance
would have to cover half a skiff (anchors are 0.85 m apart, `deck.ts:12`), so the spot index would mean nothing. It would also not give us the
props and patch points we need anyway. The copy plus parity test costs about 250 lines and removes the problem permanently. It is also the
foundation Phase D needs (hold and cabin volumes).

**Tolerance.** Claims are checked against the anchor with a generous `DECK.claimTol` = **2.0 m** (1.5 m on the skiff). This absorbs 5 Hz
lag (0.42 m at walk speed) and any residual drift. The check runs **only when the claim is made**. Anchors move, for example when a hole closes, so
the server never evicts someone after they have claimed.

---

## 3. Interaction

### 3.1 Spot-index contract (server ⇄ every client)
Spot `i` of station `s` is `spotsFor(layout, s)[i]` for `0 ≤ i < STATION_SPOTS[class][s]` (`balance.ts:144`).
`spotsFor` is a new shared helper that returns an *ordering* of the existing anchors. It never moves or creates anchors.
- For every station except cannons it equals `anchorsFor()`.
- For cannons it lists **broadside pairs first** (in deck.ts `gunOrder`, `deck.ts:156`), then the bow chasers.

The raw anchor order puts the chasers second (`deck.ts:174`). With that order the brig's 4 spots would be one pair plus both chasers, and the
sovereign's 8 spots would include only the port gun of its third pair.

Today the anchor counts differ from `STATION_SPOTS`:

| Station and class | `deck.ts` anchors | `STATION_SPOTS` |
|---|---|---|
| Cannons, skiff | 3 (pair + bow chaser) | 2 |
| Cannons, brig | 10 | 4 |
| Repair, skiff | `max(2, ⌈3/2⌉)` = 2 | 1 |
| Bail, cutter | 2 | 1 |

So **only the first N entries of `spotsFor` are spots**. On the skiff the two spots are the port and starboard guns, and the bow chaser is not a
station spot. Its gun still fires from the shared `cannons` station, as it does today.

C4 asserts that every class yields **at least** `STATION_SPOTS` anchors per station. `place()` can return null (`deck.ts:121–141`).

**Figures.**
- Humans at post stand at their server `spot`. NPC sailors take the **lowest free indices** in stable id order.
- Overflow goes to idle anchors, as `crew.ts:300` does today.
- This replaces the nearest-free assignment (`crew.ts:286–303`). That code is not index-deterministic, so two clients could disagree about who stands at which gun.

### 3.2 Proximity prompt and the F key
Each frame `OnBoardController` finds the nearest interactable within `DECK.promptR` = 1.1 m, ahead of you within ±70°. Ties are broken by
priority: station spot > patch point > ammo crate > hatch or store > rail jump. One prompt is shown at a time, for example:
"F: Take helm", "F: Man gun", "F: Fish", "F: Patch hole", "F: Bail", "F: Load guns (hold)", "F: Open hold", "F: Jump overboard".
Full spots show greyed text with no action, for example "Helm — Rook is steering". **F performs the prompt.** In on-board view, F *only* performs
the visible prompt, so you can never jump by accident. With no prompt, F does nothing.

**Why F and not E.**
- E is the starboard broadside (`input.ts:139`), and a gunner at post must keep firing it.
- F is already the context "primary action" (`input.ts:242`, and the touch `primary` button at `touch.ts:131`), and touch already shows a context label for it.
- External view keeps F as it is (jump or climb).

### 3.3 Leaving a station
- **F at post** shows "F: Leave helm" or "F: Leave gun" and sends `leave_station`. You are then walking where you stand.
- **WASD held for 0.25 s** at any post other than the helm also leaves. At the helm, WASD steers and sets sail exactly as today, so F is the only way off.
- Leaving the helm centres the rudder, using the existing rule in `setStation` (voyage.ts, "leaving the helm: rudder centers").
- **Toggling to external view while walking** re-claims your last station through quick-travel. If that station is full you get
  `station_full`, stay walking, and the HUD shows "Off station — press 1–5". This prevents the external-view trap of standing idle without knowing it (Q8).

### 3.4 Keys 1–5 in each view
| View | 1–5 |
|---|---|
| External | Unchanged: `hud.stationByIndex` → `set_station` (`ui/index.ts:136–141`, `hud.ts:219–227`). The server assigns the nearest free spot and a travel time (§5.3). crew.ts already animates the walk there. |
| On-board | Same message. The client **auto-walks** your body along `planDeckPath` (`crew.ts:167`, exported), and the camera follows. Pressing WASD cancels: it sends `leave_station`, and you are walking. |
| While boarding an enemy | Unchanged: boarding actions (`ui/index.ts:139`). |

At post in on-board view:
- **Helm:** WASD = sail and steer, Q/E/Space = fire (as today).
- **Cannons:** Q/E/Space = fire. **Per-side gunnery** (a port gunner fires only the port battery) is *not* introduced in Phase C (Q6).
- **Repair, bail, fishing:** passive work, as today.

**Upload saving.** While you are not at the helm, `input.ts` stops its 10 Hz `input` stream. Today `tick` sends it whenever you are aboard
(`input.ts:217–220`). Dropping it saves more upload than `deck_pos` costs.

### 3.5 Station kinds
| Kind | Where | Server effect |
|---|---|---|
| Helm | `layout.helm[0]` (`deck.ts:146–152`) | As today. The captain still bumps the helmsman (S2 `setStation` + `freeStation`). |
| Mounted guns | `layout.cannons[0..N)` | As today. |
| Fishing | `layout.fishing[0..N)` | As today (speed limit). |
| Bail points | `layout.bail[0..N)` | As today. |
| **Patch points** | One per hole, at `patchPoint(layout, hole)`: `z = hole.along·L`, `x = (side==='port' ? +1 : −1)·maxX(z)`, `y = surfaceAt`, facing outboard (+X = port, `types.ts:38`). | `set_station {station:'repair', holeId}` is valid if the hole exists, you are within tolerance, and repair humans < `STATION_SPOTS.repair`. Repair stays **pooled**: `stepFlooding` and the sabotage-first rule are unchanged, so there is no balance change. |
| Repair (no holes) | `layout.repair[0..N)` | Fallback for clearing sabotage and mending sails (S1) when there are no holes. Same claim, by `spot`. |

**Patch points and hole height.** `HOLE_PLACEMENT.heightMax` = 0.75 (`balance.ts:134`), but the walkable deck sits at about 0.85–0.93 of
freeboard (gunwale − 0.18, `ships.ts:92–95`). Every hole is therefore below the main deck. In Phase C the patch point is a stand-in, the rail
spot directly above the hole, where you are shown leaning over and hammering. F2's hole decal and leak effect is visible from there. Phase D
moves patch points into the hold, next to the hole's (along, height).

Patch-point figures need a non-anchor position, so repair humans at a patch point are broadcast with `pos` (§5.1).

### 3.6 Props: Ammo Crate, Food Store, Cargo Hatch
**Placement.** `layout.props` is computed **after every existing anchor**, in free space found with the same `valid()` check
(`deck.ts:109–119`), so the positions v3 calibrated never move. Props are then added to a separate `walkObstacles` list. They are never added to
`obstacles`, because that would re-route `planDeckPath` around them (`crew.ts:131`) and is harmless only after placement.

"Tier 2+" means index ≥ 1 in `SHIP_CLASS_ORDER`: coastal_cutter and up.
- **Ammo Crate**, all tiers. Candidates on the centreline aft of the mast nearest midships, then ±0.6 m.
- **Cargo Hatch**, tier 2+. A 1.2 × 0.9 m grating on the centreline between the two forward masts. On the cutter, between its two masts.
- **Food Store**, tier 2+. Barrels against the castle front wall, beside the stairs. Without a castle (the cutter), aft of the aft mast at the rail.

Meshes go in a new `client/src/world/deck-props.ts` (C3), added to `vis.deck`.

**Ammo Crate as a ready rack** (TASKS decision 3):
- Each player ship has `rack` (ready rounds at the guns) and `rackMax = AMMO_RACK.volleys(2) × (2·gunsPerSide + bowGuns)`. That gives skiff 6, cutter 10, brig 20, frigate 28, sovereign 42.
- **Accounting.** The rack is carved out of the one shared pool and never adds rounds. The invariant is `ammo + rack ≤ maxAmmo`.
  - `createShip` moves `min(rackMax, ammo)` from `ammo` into `rack`.
  - `normalizeShip` sets a missing `rack` to **0**, so nothing is minted. The trickle refills it.
  - Every place that caps purchases, for example the merchant `maxAmmo − ammo` check in voyage.ts `buy`, uses `maxAmmo − (ammo + rack)`.
  - The HUD and touch "out of ammo" tests use `ammo + rack`.
- **Firing.** `fireBattery` draws `balls` from `rack` instead of `ammo` (`combat.ts:42–44`).
  - If `rack < balls` but `ammo > 0`, it returns a new `FireResult` **`'rack_empty'`**. That is not `out_of_ammo`, so there is no `out_of_ammo` event.
  - The player gets a rate-limited error, "Guns not loaded — rack refilling". The HUD and touch fire buttons show a loading ring from `rack/rackMax`, not the "empty" dim.
  - `out_of_ammo` keeps its meaning: rack + magazine = 0.
- **NPC ships are exempt**: they already fire for free (`combat.ts:42`).
- **Refill**, moving rounds from the magazine to the rack:
  - **Trickle**: `AMMO_RACK.trickle` = 0.6 × the class's sustained demand D, where D = 2·gunsPerSide/4 s + bowGuns/2.5 s. For the skiff D = 0.9 rounds/s, so the trickle is 0.54/s.
  - **NPC gunners** add +0.15·D each.
  - **One human holding F at the crate** adds +0.6·D, scaled by their gunnery skill bonus.
- A solo captain can never be soft-locked, but **this is a balance change**. Once the 2-volley buffer is gone, a ship with nobody at the crate
  sustains only about **60% of today's rate of fire**, and that includes the solo skiff. A dedicated loader lifts the crew to 120%.
  TASKS decision 5 defers number tweaks, so the rack ships behind **`AMMO_RACK.enabled = false`**. The crate is still placed and still shows the
  magazine count. The flag is switched on only after the user answers Q4 and `npm run economy` plus a playtest confirm the rates.
- The crate is an *interaction*, not a `Station`, so `Station` is unchanged. One loader at a time. While loading you are not at post.
- **External-view parity** is open: 1–5 can't reach the crate (Q4). The trickle covers external-view players.
- HUD (C3): the Ammo row becomes "Ready 6/6 · Magazine 18".

**Food Store** (decision 2: eating stays automatic). It is a prop only. The prompt shows "Food store — 12 rations (eaten automatically)", with no F action.
Hunger stays crew-only (decision 4). The store's barrel count is visual only and comes from `you.ship.food`, which only crew receive.

**Cargo Hatch**, tier 2+. "F: Open hold" expands the HUD cargo panel (`hud.ts` cargo panel, currently `collapsed` on small screens). This is client-only, with no
message. Phase D makes it a ladder into the hold.

**Jump overboard** in on-board view is the rail prompt, offered when `|x| ≥ maxX(z) − 0.15` and nothing else is nearer. The existing `jump_overboard` message is
unchanged. The server could spawn the swimmer on the side of your `pos` (nice to have, C1).

---

## 4. Walking humans, crew.ts anchor figures and NPC sailors
Today `DeckCrew` (`crew.ts:243`) owns every figure, assigns slots, and walks figures between anchors. Changes for C2, once crew.ts is unlocked:
1. **Spot determinism.** `setSpecs` (`crew.ts:262`) honours `CrewSpec.spot` for humans. NPCs take the lowest free index, then idle overflow (§3.1).
2. **Driven figures.** A new `DeckCrew.drive(id, { x, z, yaw, moving }) | release(id)` called every frame:
   - A driven figure skips its slot logic and is placed at the given pose. It shows the walk cycle while `moving`, using the same
     bob and sway as `crew.ts:406–408`.
   - Positions are **not** part of the spec signature (`crew.ts:263–265`). Otherwise `setSpecs` would rebuild at 5 Hz.
   - The **own** figure is driven from local prediction. **Remote walkers** are driven from `CrewPublic.pos`, interpolated over 200 ms
     (one `deck_pos` interval) with yaw shortest-arc.
   - A remote walker without `pos` (old server, or `station:'idle'` with no pos) falls back to an idle anchor, as today.
3. **Figure collision.** Figures never collide with each other on the network. Locally, the own walker gets a soft push-out (r = 0.35 m) from
   *standing* figures only, so you can't stand inside the helmsman. Walkers pass through each other, and NPCs never dodge. That is cheap and has no desync.
4. **Claims vs NPCs.** When a human claims spot k held by an NPC figure, the server re-caps NPCs (S2 `capNpcAssignments`). On the next
   snapshot the NPC is reassigned to the next free index and walks there with the existing `walkTo` (`crew.ts:324`).
5. **Own figure.** In first person, `holder.visible = false`. In third person the gold `own` highlight (`crew.ts:363`) stays.
6. **Budget.** The own ship is always fully shown (`CrewBudget`, `crew.ts:67`). Driven remote figures count toward `perShip` as usual.

---

## 5. Protocol, server state, validation

This section is a contract change request to the lead (`protocol.ts` and `types.ts` are CONTRACT FILES). All changes are **append-only**.
`CrewPublic` stays v3-frozen except for appended optional fields.

### 5.1 Types
```ts
// shared/src/types.ts (append)
/** v4 Phase C: ship-body-local deck pose [x (+port), z (+bow), yaw (rotation.y, 0 = facing bow)], rounded 0.05 m / 0.05 rad. */
export type DeckPos = [number, number, number];

export interface CrewPublic {
  // …existing fields…
  /** v4: humans at post on a fixed anchor: index into spotsFor(layout, station) (< STATION_SPOTS, §3.1). */
  spot?: number;
  /** v4: humans NOT on a fixed anchor (walking, travelling, at a patch point, at the ammo crate). Walking humans
   *  are listed with station 'idle'. */
  pos?: DeckPos;
}

export interface CrewMember {          // feeds ShipPrivate.crew → HUD occupancy (ui/stations.ts)
  // …existing fields…
  /** v4: false while walking / travelling / loading (absent = at post). `station` stays the LAST claimed station. */
  atPost?: boolean;
  spot?: number;
}

export interface ShipPrivate {
  // …existing fields…
  /** v4: ready rounds at the guns (AMMO_RACK); `ammo` is the magazine. Absent = no rack (NPC ships / feature off). */
  rack?: number;
  rackMax?: number;
}

// shared/src/protocol.ts — YouState (append; OPTIONAL so existing fixtures keep compiling)
  /** v4 Phase C: your body on the deck. null/absent while overboard. */
  deck?: {
    atPost: boolean;          // false while walking, travelling or loading
    spot: number | null;      // spot index for `station` (null at a patch point / walking)
    holeId: number | null;    // patch point you claimed
    pos: DeckPos;             // last ACCEPTED position (server truth)
    corr: number;             // bumps when the server rejected a deck_pos → client snaps to pos
    arriveIn: number;         // s until a quick-travel arrives and work starts (0 = arrived)
    loading: boolean;         // holding the ammo crate
  } | null;

// ClientMessage (append)
  /** On-board: your walking position (ship-local), ≤ 5 Hz while moving, once on stop. Ignored while at post. */
  | { t: 'deck_pos'; x: number; z: number; yaw: number }
  /** On-board: step off your post (or cancel a quick-travel) and walk. `x/z` = where your body is now (accepted
   *  within claimTol of the server's interpolated travel point, else the server point wins). */
  | { t: 'leave_station'; x?: number; z?: number }
  /** On-board: hold / release an interactable (only the ammo crate is server-side). */
  | { t: 'interact'; target: 'ammo_crate'; on: boolean }

// ClientMessage — EXTEND the existing member (protocol.ts:49), not a new one. The parser (session.ts:133) must accept
// and range-check the two new optional fields (non-negative integers).
  | { t: 'set_station'; station: Station; spot?: number; holeId?: number }   // no spot/holeId = quick-travel (keys 1–5)
```
No new events (the rack's `'rack_empty'` is a server-internal `FireResult` that is surfaced as a rate-limited `error`). A refused claim reuses `station_full` (taken) or `error` (too far, bad spot). `returned_aboard` and `voyage_start` are unchanged.

### 5.2 Server state
- `World.deck: Map<playerId, DeckPresence>`. It lives in memory and is **not persisted**, so there is no `normalizeShip` migration. If it is missing,
  for example after a server restart, it is rebuilt "at post at your station's lowest free spot". That is also how old tests behave.
  ```ts
  interface DeckPresence {
    shipId: string;
    atPost: boolean;
    spot: number | null;
    holeId: number | null;
    x: number; z: number; yaw: number;
    posAt: number;
    arriveAt: number;
    travelFrom: { x: number; z: number } | null;
    travelTo: { x: number; z: number } | null;
    loading: boolean;
    corr: number;
  }
  ```
- `ServerShip.rack: number` is persisted with the ship. `normalizeShip` sets a missing rack to `rackMax`.
- **Spawn and last known position (§3.3):**
  - Launch: the captain is at post at helm spot 0 (`lobby.ts` crew push).
  - Join or transfer: quick-travel to cannons with **no** travel delay.
  - Reconnect: the presence survives while the ship is at sea, so the player reappears where they stood.
  - Return from the sea: at post at the old spot if it is free, otherwise the nearest free spot of the old station, otherwise walking at the rail point nearest the climb-in.
  - The body exists in both views. Toggling only moves the camera. It never teleports the player (Q2).
- Presence is deleted on `voyage_end` and when the ship is removed, and set to null while overboard.
- Gating, the only behaviour change for existing systems: "at post" = `presence?.atPost !== false && now ≥ arriveAt`. A missing presence counts as at post.
  - `World.workforce` (≈world.ts:342) and `helmsman` (≈:337) skip humans who are not at post.
  - `voyage.ts` `case 'input'` (≈:107) and `case 'fire'` (≈:111) require at post. The fire error reads "Man a gun or the helm".
  - **Every station counter** excludes humans who are not at post. A walker keeps `station` as their *last* claim, so without this they
    would still block a spot. The counters are S2's `humanRoom`, `humansAt`, `capNpcAssignments` and `freeStation` in voyage.ts, and
    `crewAt` (ship.ts:131).
  - Server `setStation` returns early with `if (me.station === station) return;`. That early return applies **only while at post**, so a walker
    can re-claim their last station.
  - On the client, hud.ts `setStation` has the same early return, and the same rule applies (C3).
  - The client occupancy helpers (U1's `stationOccupancy` in `ui/stations.ts`, and the hud.ts counts) skip `CrewMember.atPost === false`.

### 5.3 Validation and anti-cheat
All validation is in `server/src/session.ts` (shape) plus `voyage.ts` (rules). Constants go in a new `DECK` block in `balance.ts`.

**`deck_pos`**
- Shape: finite numbers, rounded to 0.01.
- The message is ignored if you are overboard, the ship is sinking, you are at post, or `you.deck` is null.
- Rate: `Player.deckLimiter = RateLimiter(8, 6/s)`. Excess messages are dropped silently, as `swim` is. Everything also stays under the global `messagesPerSec` 120 (`balance.ts:349`).
- Bounds, using a coarse box from `SHIP_CLASSES`:
  - `|z| ≤ L/2 − 0.5`;
  - `|x| ≤ (beam/2)·halfWidth(z/L + 0.5) − 0.3` (shared `halfWidth`);
  - otherwise reject and set `corr++`.
- Speed: `hypot(Δ) ≤ DECK.walkSpeed × 1.5 (run) × max(Δt, 0.2 s) × 1.3 + 0.3 m`. Otherwise reject and set `corr++`. Five rejections in 10 s drop
  `pos` broadcasting for 5 s, so a hacked client can't flicker its figure around for everyone.

**`set_station` with `spot` or `holeId`** (physical claim)
- `spot` is an integer in `[0, STATION_SPOTS[class][station])`, or `holeId` refers to a hole that exists.
- No other human at post holds that spot. S2 `humanRoom` handles the cap and the captain-helm exception.
- `hypot(pos − anchor) ≤ DECK.claimTol`. The anchor comes from shared `deckLayoutFor`, or from `patchPoint` for a hole.
- On success: `atPost = true`, `arriveAt = now`, then S2 `capNpcAssignments`.

**`set_station` without a spot** (quick-travel)
- The server picks the free spot nearest to `pos`. For repair it considers patch points first.
- It records `travelFrom = pos`, `travelTo = anchor` and `arriveAt = now + min(DECK.travelCapSec(5), dist / walkSpeed)`.
- While travelling, the server's `pos` is **interpolated** from `travelFrom` to `travelTo` by elapsed time over travel time, and it is
  broadcast as `pos`. This avoids a snap if the player cancels.
- On arrival, `pos := anchor` and the player is at post.
- Cancelling with WASD sends `leave_station {x, z}`. The client point is accepted if it lies within `claimTol` of the interpolated point. The
  client's `planDeckPath` route around masts can deviate a little from the straight line. Otherwise the interpolated point wins, with `corr++`.
- **This is what makes the distance check meaningful.** Quick-travel already lets anyone reach any station, so the distance check is not
  what stops teleporting. The **travel time** is: walking and quick-travel cost the same, and a client that lies about its position gains nothing
  it couldn't get by pressing 1–5 (Q1).

**`leave_station`**
- Valid only when you are at post and aboard.
- Sets `atPost = false` and `spot = null`. If you were at the helm, `ship.steer = 0`. Freed spots are *not* refilled with NPCs automatically: the captain re-assigns them, which matches S2.

**`interact ammo_crate`**
- `on`: valid when you are aboard, within tolerance of `props.ammoCrate`, and no other loader is active. Sets `loading = true` and `atPost = false`.
- `off`, a `deck_pos` more than 1 m from the crate, or any `set_station` stops loading.

**Unchanged behaviour**
- `jump_overboard`, `climb` and boarding are unchanged.
- External view never sends `deck_pos`. Its players are at post or quick-travelling.

**Trust boundary.** Client coordinates only ever affect (a) where your own figure is drawn for others, inside the hull box, and (b)
whether a claim within 2 m succeeds. Neither is worth more than pressing 1–5.

---

## 6. Touch and mobile
`touch.ts` keeps the regions in `TOUCH_LAYOUT` (`touch.ts:14`) and adds one. C3 updates the documented layout for the UI lane.
- **`VIEW` button**: `TOUCH_LAYOUT.view = { left: 14, bottom: 346, w: 56, h: 40 }`, above the stick. It is shown at sea while aboard, and
  dimmed when on-board view is unavailable.
- **Stick** (`touch.ts:209–247`, `moveStick` → `input.setTouchStick`): on board and not at the helm it means **walk**, camera-relative, through
  `input.setTouchStick`, which `input.ts:266` routes to the walker. At the helm it steers as today. The label changes to WALK or STEER.
- **Look and zoom**: one-finger drag on empty world is look, and two-finger pinch is the boom zoom. These are the same gestures as the orbit camera, so
  no new widgets are needed. A finger held on the stick never counts, as today (`camera.ts:3–4`).
- **Context button** (`primary`, `touch.ts:131`): its label becomes the current prompt (TAKE HELM, MAN GUN, PATCH, LOAD, OPEN HOLD,
  LEAVE, JUMP). It is hidden when there is no prompt. The ammo-crate prompt is a hold button: pointer down sends `on`, pointer up sends `off`.
- **Fire buttons** show only at the helm or cannons in on-board view. **Sail ± buttons** show only at the helm. External view is unchanged.
- **Station bar (1–5)**: still tappable in both views, which is quick-travel and auto-walk.

---

## 7. Performance and bandwidth

**Upload**
- `deck_pos` is about 50 B of JSON (`{"t":"deck_pos","x":-1.25,"z":4.5,"yaw":1.57}`) at 5 Hz, which is ≈250 B/s while walking.
- Stopping the non-helm `input` stream (§3.4) saves ≈40 B × 10 Hz. **Net upload goes down** for everyone except the walking helmsman case, which does not exist.
- At 200 players (`maxPlayers`) the server sees at most about 1 000 `deck_pos`/s. Each one is an O(1) check.

**Download.** Snapshots go out at 10 Hz (`SNAPSHOT_RATE`, `protocol.ts:18`). Interest radius is 650 m (`balance.ts:295`).
- Today a sovereign `ShipPublic` with 18 crew is about 1.7 KB: ≈300 B of base fields plus ≈80 B per crew entry.
- The additions are `"spot":3`, about 9 B per human at post, and `"pos":[-1.25,4.5,1.57]`, about 24 B per non-anchor human.
- **Worst case** (18 human walkers): +430 B per ship, about +25%.
- **Typical** (2–4 humans walking): under 100 B per ship. Six crewed ships in range then add about 0.6 KB per snapshot, about 6 KB/s per client.
- The rounding replacer already in place (`game.ts` `broadcastSnapshots`, ≈:427) rounds the `pos` floats to 0.01.
- Recommendation: **ship it unstripped**. If `scripts/loadtest.ts` shows a problem, strip `pos` for ships farther than 250 m from the recipient
  (`CREW_BUDGET.medium.maxDist`, `crew.ts:51`). Beyond that distance figures are too small to read walking, and they fall back to idle anchors.

**CPU.** Server: five memoised layouts built at startup, one `hypot` per claim, and one map lookup per crew member per tick for gating.
Client, per frame on your own ship: one `stepWalker` against about 30 obstacle circles, one spring-arm clamp, at most `capacity` driven
figures, and a prompt search over about 40 candidates. All of this is negligible next to character skinning. Lowering the near plane costs nothing, but C2 must check depth precision.

---

## 8. Implementation lanes

| Lane | Scope | Files (ownership) | Can start |
|---|---|---|---|
| **C1** protocol + server | The lead applies §5.1. Shared `deck/layout.ts` (copy plus `hullInfo`, `deckLayoutFor`, `patchPoint`, props) and `deck/walk.ts`. `DECK` and `AMMO_RACK` in balance. Session validation. `deck_pos`, `leave_station`, `interact`, `set_station` spot/holeId and quick-travel delay. Presence map and gating, including the station counters `humanRoom`, `humansAt`, `capNpcAssignments`, `freeStation` and `crewAt`, plus the `setStation` early return. Rack accounting and trickle, the `rack_empty` result, and the merchant ammo cap. `toPublic` (walkers as `'idle'` + `pos`, `spot`), `toPrivate` (rack, `CrewMember.atPost`/`spot`), `youState.deck`, `deckLimiter`, travel interpolation. | `shared/src/deck/*` (new), `shared/src/balance.ts` (append), `shared/src/index.ts` (export); `server/src/{session,voyage,game,lobby}.ts`, `server/src/world/{world,ship,combat,swimmers}.ts` | **After S2 and S1 land.** They own voyage/world/ship/combat right now. |
| **C2** client movement + camera | `OnBoardController`: view state, V key, walker prediction, 5 Hz sender, auto-walk for 1–5, prompt *detection*. `CameraRig.followOnBoard`, blend in index.ts, near/FOV, sway setting. Stick→walk in input.ts. crew.ts spot determinism + `drive()`. entities.ts passes `spot`/`pos`/own walker. deck.ts → re-export shared. ships.ts → shared `hullInfo`. | `client/src/world/onboard.ts` (new), `client/src/world/{camera,input,index,crew,entities,deck,ships}.ts`, `client/src/state/store.ts` (sway setting) | `onboard.ts` and `input.ts` can be written now. **Wiring waits for v3 to free crew/camera/ships/entities.** |
| **C3** interaction + UI | Prompt widget, station bar per view (active spot, "Off station"), controls strip per view (`hud.ts:179`), Ready/Magazine ammo row, cargo-hatch panel open, `station_full`/claim toasts (with U1). `stationOccupancy` (ui/stations.ts) and the hud counts skip crew who are not at post. The hud `setStation` early return applies only at post. The rack loading ring on fire buttons. Prop and patch-point meshes. Touch VIEW button, context label, hold button. | `client/src/ui/{prompt.ts (new), hud.ts, stations.ts, content.ts, feed.ts, index.ts, styles.css}`, `client/src/world/deck-props.ts` (new), `client/src/world/touch.ts` | After v3 frees `ui/**`, and after U1. Interface from C2: `onboard.prompt(): Prompt \| null`, `onboard.view`. |
| **C4** tests + e2e | Shared: anchors ≥ STATION_SPOTS for every class, props don't overlap anchors, `stepWalker` never leaves `maxX`/castle/stairs, patchPoint sides. Client: `deck-parity.test.ts`. Server: claim far/taken/out-of-range/holeId, rate and speed caps + `corr`, gating (walker doesn't bail/fire/steer), travel delay, captain helm bump, rack trickle (solo skiff not soft-locked, NPC ships exempt), presence after reconnect and return_to_ship. Update `scripts/{smoke,scenarios}.ts` for the travel delay. `scripts/e2e-browser.ts`: V toggle, walk to helm, F claim, CDP screenshots on board for all 5 tiers, and the two-browser check that A's walk shows on B. | `shared/src/deck/*.test.ts`, `client/src/world/deck-parity.test.ts`, `server/src/onboard.test.ts` (new), `scripts/{smoke,scenarios,e2e-browser}.ts` | Shared and server tests alongside C1. Client and e2e after C2/C3. |

**Order:** lead contract → C1 → C2 → C3. C4 runs alongside each lane. The `DECK.travelCapSec` default and the `AMMO_RACK` rates wait on the
answers to Q1 and Q4.

---

## 9. Open questions (each has a recommended default)
1. **Quick-travel travel time.** Should 1–5 cost walking time, with work starting on arrival?
   **Default: yes**, distance ÷ 2.1 m/s, capped at 5 s.
   Instant switching today makes physical stations decorative, and the travel time is what gives claim validation teeth. It changes the
   feel of external-view play, for example helm → cannons on a sovereign takes about 5 s.
2. **Captain placement.** Should the captain spawn at the helm on every toggle, or only at launch and when no position is known?
   **Default: launch and unknown position only.** The body persists in both views, and a toggle never teleports.
3. **Default view at launch.** **Default: External.** On-board view is opt-in with V. The tutorial gets one hint card.
4. **Ammo crate.** Should the ready rack with trickle ship (§3.6)? It cuts the fire rate of unloaded ships, the solo skiff included, to about
   60% of today's.
   **Default: build it behind `AMMO_RACK.enabled = false`, and enable it after an economy-sim run and a playtest.** The alternatives are
   "loader speeds reload" (a reload bonus like NPC gunners, `reloadMultiplier`, with no new resource) or a prop only.
   Can external-view players load? **Default: no.** The trickle covers them.
5. **Pointer lock.** **Default: drag-to-look, no pointer lock.** It keeps HUD clicks working and matches touch. Pointer lock could be an optional setting later.
6. **Per-side gunnery.** Should a gunner at a port gun fire only the port battery? **Default: no in Phase C.** It is a combat balance change, so revisit with personal guns.
7. **Targeted patching.** Should a repairer at a patch point fix *that* hole first? **Default: no.** Repair stays a pooled workforce. Revisit in Phase D, when patch points move into the hold.
8. **Toggling to external while walking.** **Default: auto quick-travel back to your last station.** The alternative is staying idle with an "Off station" banner.
9. **Camera sway default.** **Default: 'reduced'** (waves ×0.3, list ×0.7). Offer 'full' and 'off' in settings.
10. **Toggle key.** **Default: V.** C is the fallback.
