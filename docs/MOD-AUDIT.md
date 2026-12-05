# AHOY Island Upgrade — Audit, Decisions and Status (Goal 1)

Spec: `docs/new mod file`. Task split: `docs/MOD-TASKS.md`. Branch: `mod/integration`.

## 1. Existing systems (from the five goal audits + lead audit)
| Area | Where | Notes |
|---|---|---|
| Monorepo | `packages/{shared,server,client}`, npm workspaces, vitest, tsx | `npm run typecheck`, `npm test` |
| Protocol | `shared/src/protocol.ts`, `types.ts` | server-authoritative; C2S msgs handled in `server/src/game.ts` |
| Persistence | `server/src/profiles.ts` (profiles.json), `persistence.ts` (checkpoint.json, atomic tmp+rename, wins on restart) | now also carries optional `land` |
| Islands | `shared/islands.ts` (5 islands), `settlements.ts`, `island-life.ts` | Net Landing is a generated hamlet, not a hand-placed landmark |
| Campaign | `shared/campaign.ts` (Drowned Crown, 20 stages) | untouched |
| Docking / shore | `shared/docking.ts`, server `world/swimmers.ts` (`ashore`), client `world/onboard.ts`, `ui/dock.ts` | landing is implicit via swimmer.ashore |
| Characters | procedural 19-bone rig, one SkinnedMesh, existing cutlass/dagger props | no pistol, guard, reload, stagger poses |
| Economy | gold + materials on PlayerProfile, Cargo, MERCHANT_PRICES | no item inventory, loot, keys, bosses existed |
| NEAR / wallet | not inspected in depth; no ordinary-gameplay dependency added | land progression is plain in-game data; nothing on-chain |

Baseline: typecheck clean; 1000/1001 tests pass. The one failure, `shared/src/deck/deck-parity.test.ts` ("document is not defined" in client textures), predates this work.

## 2. Extension points chosen
- Per-player land state: `LandStore` (`server/src/land-store.ts`), keyed by profile id, saved in the checkpoint. PlayerProfile unchanged, so old saves load.
- Shared ids and reward shapes: `shared/src/mod/contract.ts`.
- Each goal keeps messages in its own protocol file and handlers in its own server file; unions are wired once at integration.

## 3. Design decisions (spec §28)
| # | Decision | Status |
|---|---|---|
| 1 | Opening wreck on Saltborn Cay (Smuggler's Cove), no separate atoll | Decided (ahoy-fd), no duplicate tutorial. Sleeper's Isle used as the later wreck-atoll biome (ahoy-81) |
| 2 | Land multiplayer model: shared world flags (`IslandWorldState`), individual progress and rewards (`LandProgress`); no instancing | Proposed, needs product-owner approval |
| 3 | Death on land reuses existing defeat/respawn; no new item-drop punishment | Decided |
| 4 | No new hunger/stamina meters beyond combat stamina; reuse existing health | Proposed, needs approval |
| 5 | Weapon upgrades paid with existing gold and materials plus item counts in `LandProgress.items`; no second currency | Decided |
| 6 | Boss scaling and reward ownership: per-player claim, once only | Proposed |
| 7 | No new island yet; biome overlay on the existing five | Decided (ahoy-81) |
| 8 | Boons are relics/charms, no general magic system | Decided |
| 9 | Chain is order-flexible and ends by sailing onward; no teleport campaign | Decided |
| 10 | Wallet/NEAR: no popups or transactions in island play; nothing on-chain | Decided |

## 4. Authority rules (to enforce at integration)
Server validates: damage, enemy health, loot pickup, quest progress and claim, purchases/sales, upgrades, key consumption, world flags. Reward grants are idempotent per (player, rewardId) via `LandStore.grant`. Spends are all-or-nothing via `LandStore.spend`.

## 5. Status (honest)
| Goal | State |
|---|---|
| 1 Lead | Done: contract, LandStore + persistence + tests, this doc. Not done: server action validation (waits on other branches), integration, regression, final report |
| 2 Land | Plan approved, implementing |
| 3 Quests | Plan approved, implementing |
| 4 Combat | Plan approved, implementing |
| 5 Islands | Plan approved, implementing |

Nothing from goals 2–5 is merged yet. Nothing is claimed complete until merged, built and tested.
