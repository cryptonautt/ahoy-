# AHOY

A 3D multiplayer pirate adventure for the browser: sail, fight, fish, trade, and get your cargo home before you sink.
Built from the *AHOY Game Design Document v1.0*. The vertical-slice scope is in [docs/SPEC.md](docs/SPEC.md).

## Run it

```bash
npm install
npm run dev        # starts the game server (ws://localhost:8787) and the client (http://localhost:5173)
```

Open http://localhost:5173 in two browser windows to play against yourself.
To use a different server, add `?server=ws://host:port` to the URL.

| Command | What it does |
|---|---|
| `npm run dev` | server (tsx watch) + client (Vite) together |
| `npm test` | unit tests for the shared game rules (vitest) |
| `npm run smoke` | headless end-to-end test: boots a server and drives bot players through a voyage |
| `npm run typecheck` | type-checks shared, server and client |
| `npm run build` | production client bundle in `packages/client/dist` |
| `npm start` | build the client and serve game + client on one port (see docs/DEPLOY.md) |
| `npm run scenarios` | headless gameplay scenarios (boarding, sabotage, NPC crew, sinking, reconnect…) |
| `npm run e2e` | two real headless-Chrome players against a real server + client (needs Chrome) |
| `npm run loadtest` | N bots for M seconds; prints snapshot timing and bandwidth (`npm run loadtest -- 30 60`) |
| `npm run economy` | economy simulation; findings in docs/BALANCE.md |

## Layout

```
packages/shared   types, wire protocol, balance numbers, pure game rules (used by server + client)
packages/server   authoritative Node + ws simulation: lobby, ships, combat, flooding, hunger, merchants, extraction
packages/client   Vite + Three.js: src/world (3D scene + sailing input), src/ui (lobby, HUD, trade), src/net, src/state
scripts/smoke.ts  bot-driven end-to-end check
```

All tunable numbers (ship stats, prices, hunger rate, sink retention, …) live in
`packages/shared/src/balance.ts`.

## Controls

W/S sail up/down · A/D steer · Q/E port/starboard broadside · Space bow gun · mouse drag/wheel camera ·
1–5 stations (helm, cannons, repair, bail, fishing; boarding actions while aboard an enemy) · X extract · T trade ·
F jump overboard / climb · R return to ship · N NPC crew · K skills · Enter chat. Touch controls appear on phones/tablets.
