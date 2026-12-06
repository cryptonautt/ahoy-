# AHOY — v2 Task Board

Contract v2 is in place (PROTOCOL_VERSION 2): `packages/shared/src/{types,protocol,balance}.ts`, `rules/progression.ts`,
`rules/boarding.ts`, `rules/war.ts`, and the client `state/store.ts` + `net/connection.ts`. Read the v2 additions before starting.
Contract files are lead-owned: if you need a change, write it in your final report — do not edit them
(exception: Codex may append a `SERVER_TUNING` section to the end of balance.ts — task C8).

## File ownership (strict — never edit files outside your lane)

| Lane | Owner | Files |
|---|---|---|
| Server platform | **Codex** | `server/src/{index,game,profiles,lobby,session,config}.ts`, new `server/src/{persistence,accounts,war}.ts`, `scripts/*` (new files), `.github/`, `Dockerfile`, `docs/DEPLOY.md`, `docs/BALANCE.md` |
| Server gameplay | **Agent G** | `server/src/world/**`, `server/src/voyage.ts`, new files under `server/src/world/` |
| Client world | **Agent W** | `client/src/world/**` |
| Client UI | **Agent U** | `client/src/ui/**` |
| Client audio + tutorial | **Codex** | `client/src/audio/**`, `client/src/tutorial/**` |
| Contract, integration | **Lead (Claude)** | shared contract files, `client/src/{main.ts,net,state}`, `docs/SPEC.md`, `docs/TASKS.md`, root `package.json` |

## Cross-lane seams (agree on these exactly)

1. **Snapshot building.** Agent G adds to `World` (world/world.ts):
   - `publicView(): { ships: ShipPublic[]; projectiles: ProjectilePublic[]; merchants: MerchantPublic[]; chests: ChestPublic[]; wrecks: WreckPublic[]; extractions: ExtractionPublic[]; swimmers: SwimmerPublic[] }`
   - `youState(playerId: string): YouState | null` — full `YouState` incl. `swimmer`, `inspected`, `nearMerchantId`, `inExtractZone`.
   Codex's `game.ts` snapshot broadcaster uses ONLY these two methods, then applies interest management (NETWORK.interestRadius around the
   viewer's ship or swimmer) and omits merchants/wrecks/extractions when unchanged (resend at least every NETWORK.staticResendSec).
2. **Sea messages.** Codex validates every new ClientMessage in `session.ts`. Sea-time messages (`assign_npc`, `jump_overboard`, `swim`,
   `climb`, `board_action`, `return_to_ship`) are routed to `handleSeaMessage` in voyage.ts — Agent G implements those cases.
   Note: a swimming player still belongs to their home ship's crew (`player.shipId` unchanged).
3. **NPC crew at launch.** Codex (lobby.ts) validates `launch.npcCrew` (0..crewCapacity-1), charges NPC_CREW.hireCost each from banked gold,
   and passes the count to the ship-spawn call. Agent G adds an optional `npcCrew` parameter to the spawn API in world/ and stores it on the ship.
4. **Progression & reputation.** Agent G awards XP (`awardXp` from rules/progression.ts) and reputation (REPUTATION) directly on player
   profiles during play (look the profile up via the existing game/store API), calls `game.profileChanged`, emits `level_up` events, and applies
   `skillBonus` to the matching activity. Codex resets xp/skills on war end.
5. **Persistence of voyages.** Codex owns `persistence.ts` (save/restore ships at sea + crew so a restart doesn't wipe voyages). If it needs
   world internals, it reads `game.world` public fields; Agent G should keep ship state plain-data (JSON-serializable) and not rename fields
   gratuitously.
6. **Client settings.** `store.settings` (quality, volume, muted, touchControls, tutorialPromptDismissed) + `store.updateSettings(patch)`.
   Agent U builds the settings panel; Agent W reads quality/touchControls; Codex audio reads volume/muted; Codex tutorial reads/writes
   tutorialPromptDismissed and sends `tutorial_done`.
7. **Keys.** World (W): W/A/S/D, Q/E, Space, **F** (jump overboard; while swimming: climb if `you.swimmer.canClimb`), **R** (return to ship
   while swimming/boarding). While swimming, W/A/S/D steer the swimmer camera-relative via `swim`. UI (U): 1–5 stations — but while
   `you.swimmer?.phase === 'boarding'` they trigger boarding actions instead — plus X, T, Enter, Esc, and **N** (NPC crew panel), **K** (skills).
   Tutorial (Codex): no hotkeys except Esc to skip when its overlay is focused.
8. **Z-order.** `#world` z 0, `#ui` z 10 (pointer-events none on root), `#tutorial` z 20 (pointer-events none on root), touch controls (W) z 5
   in their own container appended to body.

## Tags

### Codex (14 of 32 = 44%)
- **C1** War end: fix `endWarForProfile` for new fields (xp, skills reset; account/tutorialDone kept); server `war.ts` scheduler — at `endsAt`
  run `endWar`, fund prize pool (PRIZE_POOL), send `war_ended` to every connected player, start war N+1, keep history (PRIZE_POOL.historyKept),
  end active voyages fairly (extract-equivalent? or sink-equivalent? — choose and document). Admin trigger for testing via env var.
- **C2** Accounts: `register`/`login` with scrypt-hashed passwords, unique case-insensitive usernames, multi-device login, rate-limited attempts,
  `auth_result` + fresh `welcome`.
- **C3** Session validation + routing for all v2 messages; `tutorial_done`; `launch.npcCrew` charging; welcome/lobby carry v2 profile + war fields.
- **C4** Voyage persistence across restarts (persistence.ts) + restore crew aboard on reconnect.
- **C5** Interest management & snapshot slimming (seam 1). Measure bytes before/after with scripts/loadtest.ts.
- **C6** Connection hardening: NETWORK.maxPlayers, maxConnectionsPerIp, optional origin allowlist (env `AHOY_ALLOWED_ORIGINS`), ws heartbeat
  (ping/terminate dead sockets), per-connection message rate limit.
- **C7** Deployment: server serves `packages/client/dist` statically on the same port, WebSocket at path `/ws`, `GET /health`; root `npm start`
  (build client + run server); `Dockerfile`; `docs/DEPLOY.md` (HTTPS/wss via reverse proxy).
- **C8** Move `server/src/config.ts` tunables into a `SERVER_TUNING` section appended to balance.ts; config.ts re-exports or is removed.
- **C9** CI: `.github/workflows/ci.yml` — install, typecheck, vitest, smoke, scenarios, build.
- **C10** `scripts/e2e-browser.ts` — two headless Chrome pages (CDP) vs real server+client: two factions, both launch, one sails to the other,
  assert each page's 3D/HUD sees the other ship; screenshots to a temp dir.
- **C11** `scripts/economy-sim.ts` + `docs/BALANCE.md` — simulate voyages with balance.ts numbers; report time-to-craft each ship, gold/hour,
  risk curves; recommend changes (do not apply them).
- **C12** Client audio (`client/src/audio`): procedural WebAudio — ocean ambience, wind by speed, cannon, splash, hit, sink, coins, UI clicks,
  level-up; respects settings volume/muted; starts after first user gesture.
- **C13** Tutorial (`client/src/tutorial`): guided first voyage per GDD §16.2–16.5 (move, steer, fire, fish, find merchant & trade, ammo,
  hunger, boarding, extract) driven by store state; offered to profiles with `tutorialDone=false`; skippable; sends `tutorial_done`.
- **C14** Extend `scripts/smoke.ts`/`scenarios.ts` for v2 (accounts, NPC crew launch, swim/board/steal, war end) after integration.

### Agent G — server gameplay
- **G1** Swimming & boarding server-side using rules/boarding.ts (jump, swim, climb, actions, return/any allied ship, swimmers shot by
  cannons/hit while swimming, death drops carried cargo as a chest).
- **G2** Sabotage effects applied to ship sim (speed, battery disable, flooding, mast/helm/cannon damage), cleared by defenders at the repair
  station (before patching), events.
- **G3** NPC crew: spawn with npcCrew, `assign_npc` (captain only), NPCs work stations at NPC_CREW.efficiency, extra hunger.
- **G4** Skill XP + skill bonuses + player level; `level_up` events.
- **G5** Reputation awards/losses (REPUTATION).
- **G6** `World.publicView()` / `World.youState()` seam + `sabotage` on ShipPublic, npc fields on ShipPrivate.

### Agent W — client world
- **W1** Render swimmers (small figure + hp bar), climbing/boarding poses, sabotage visuals (smoke on mast, sparks at disabled battery, water
  spray for flood), boarding events effects.
- **W2** Swim/jump/climb/return input (F, R, camera-relative WASD while swimming), camera follows your swimmer.
- **W3** Touch controls (virtual stick for steer/swim, sail up/down, port/bow/starboard fire, jump/climb) per settings.touchControls.
- **W4** Graphics quality levels (settings.quality: pixel ratio, ocean grid density, particle budget, shadows/effects) + adaptive auto-drop when
  FPS is low.
- **W5** Interest-managed snapshots: entities disappearing beyond range must fade out, not pop; harbors always shown.

### Agent U — client UI
- **U1** Boarding panel (§15.5): phase, hp, carried loot, available actions with progress, inspect result card; 1–5 → actions when boarding.
- **U2** NPC crew: hire stepper on Launch (cost preview), in-game assignment panel (N) for captains.
- **U3** Skills/level/reputation in lobby profile + in-game (K), level-up toasts.
- **U4** War-ended results modal (ranking, prizes, your shard conversion) + prize pool & war history in the war panel.
- **U5** Account panel: register / login / logout (net.logout), guest warning.
- **U6** Settings panel (quality, volume/mute, touch controls) in lobby and in-game (gear button).
- **U7** Lobby layout lets the 3D harbor scene show (translucent panels / collapsible), still readable.
