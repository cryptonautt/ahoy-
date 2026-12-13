# Economy planning model (v2)

Run `npx tsx scripts/economy-sim.ts [trials]` from the repository root. Default: seed 20261104, 2,000 trials per configuration, 36,000 voyages total. These are simulated planning estimates, **not measured player earnings or server combat simulations**. No balance values were changed.

## Sources and assumptions

The model imports ship capacity/speed/costs, faction modifiers, fishing weights, hunger, merchant prices, wreck yield, NPC cargo, bounties, sink retention, starting gold, prize funding and shard rate from shared `balance.ts`. It calls shared `stepHunger`, `hungerPenalty`, `effectiveMaxSpeed`, `addCargo`, `merchantSellValue`, `extractionPayout`, `sinkSplit`, `splitLoot` and `shardsFromGold`.

Solo captains use a Light Skiff; three-human crews already own a Coastal Cutter. Fishing uses Saltborn; salvage and NPC hunting use Tide Reavers. Fishing spots respect class limits and fish fill food stores first. No hired NPCs, skill bonuses, repairs, food purchases or paid launch packs are assumed. Materials are retained for crafting; other cargo is sold to a merchant at the end. NPC kills yield the shared bounty plus the chest value of eight trade goods. Ammunition beyond the class's free launch magazine costs the shared merchant price. Costs are split evenly for comparison; the live game uses the captain's purse/bank.

Explicit model assumptions (exported as `ASSUMPTIONS`):

- 600 m outbound and 600 m return, integrated using hunger-dependent full-sail speed; no acceleration, steering or collision costs.
- 20 s lobby overhead and 30 s merchant detour. Merchant availability, prices, stock and chest recovery are assumed favorable. No competition for the six wrecks/five NPCs is modelled.
- A fresh wreck takes 20 s to salvage (1 / 0.05), yielding 12 units, 70% materials. Then 90 s searching until the next wreck. Hold capacity limits income. Longer stays continue despite full holds, deliberately exposing the cost of overstaying.
- One NPC encounter per 90 s; 12 rounds spent each time. Kill probability is 45% solo / 65% crew. This substitutes for ballistic simulation; hull damage and hunger-dependent combat damage are not simulated.
- Base sinking hazard per minute: fishing 1.5%, salvage 2.5%, hunting 6%. Multiply by `1 + elapsedSeaSeconds / 600`; crews receive a 0.75 multiplier. These hazards are assumptions, not constants inferred from the GDD. A sink ends the voyage immediately, retains the shared 15% payout, and loses materials. No ship replacement fee exists.
- Gold/hour is total net banked gold divided by actual simulated time including failed trips and lobby overhead, per human. The printed 95% intervals describe Monte Carlo sampling error only, not uncertainty in the assumptions.

## Results

Baseline run, 2,000 voyages per row. Stay is working time, excluding travel, merchant and lobby time.

| Strategy | Humans | Stay seconds | Gold/h/person | Materials/h/person | Sunk % |
|---|---:|---:|---:|---:|---:|
| Fishing | 1 | 120 | 2414.4 | 86.0 | 7.3 |
| Fishing | 1 | 300 | 1865.5 | 60.4 | 12.7 |
| Fishing | 1 | 600 | 994.6 | 32.7 | 24.9 |
| Salvage | 1 | 120 | 2332.1 | 169.0 | 11.2 |
| Salvage | 1 | 300 | 1424.4 | 101.9 | 20.2 |
| Salvage | 1 | 600 | 774.5 | 50.8 | 37.9 |
| NPC hunting | 1 | 120 | 966.4 | 0 | 24.1 |
| NPC hunting | 1 | 300 | 1243.8 | 0 | 41.5 |
| NPC hunting | 1 | 600 | 623.1 | 0 | 70.2 |
| Fishing | 3 | 120 | 2298.7 | 59.4 | 5.3 |
| Fishing | 3 | 300 | 1377.9 | 34.5 | 10.3 |
| Fishing | 3 | 600 | 768.1 | 19.1 | 19.3 |
| Salvage | 3 | 120 | 914.7 | 58.0 | 9.3 |
| Salvage | 3 | 300 | 992.9 | 63.4 | 16.4 |
| Salvage | 3 | 600 | 685.8 | 41.4 | 29.8 |
| NPC hunting | 3 | 120 | 580.7 | 0 | 16.8 |
| NPC hunting | 3 | 300 | 866.0 | 0 | 33.2 |
| NPC hunting | 3 | 600 | 692.0 | 0 | 56.8 |

Short solo fishing's sampling interval is +/-86.3 gold/h; short solo salvage +/-42.0. Long hunting is much more sensitive to the assumed survival and kill probabilities. Shared fishing spots and loot splits penalize per-person crew income even when the crew's total income is higher.

## Ship-size gold rewards

Spec §2 (fight mechanics): extraction gold (purse plus cargo sold at the harbor) is multiplied by `SHIP_REWARD_MULT` for the ship class: Light Skiff ×1, Coastal Cutter ×1.15, Storm Brig ×1.3, Iron Frigate ×1.5, Sovereign ×1.75. Materials are not multiplied. The bonus is applied once, at banking (normal extraction and the war-end auto-settle), so sales, chests and bounties added to the purse never compound. Faction war score uses the boosted gold. The crew-3 rows above own a Coastal Cutter and include its ×1.15; solo skiff rows are unchanged.

## Craft progression, pool and shards

Hold the solo 120-second salvage rates fixed through all upgrades and accumulate every prerequisite cost. Spend the initial 200 gold; retain materials, with no buying/selling of materials and no upgrade efficiency gains. This is a steady-rate approximation, not a simulated first-passage distribution; a real first craft requires whole voyages and may take longer after unlucky sinks.

| Ship unlocked | Cumulative earned gold needed | Cumulative materials | Estimated elapsed hours |
|---|---:|---:|---:|
| Light Skiff | 0 | 0 | 0 |
| Coastal Cutter | 300 | 30 | 0.18 |
| Storm Brig | 1500 | 120 | 0.71 |
| Iron Frigate | 4500 | 340 | 2.01 |
| Sovereign | 11500 | 840 | 4.97 |

For 100 active players playing two hours/day over 21 days, an equal player-hour mix of the 18 configurations extracts 1222.2 gold/player-hour. Pool estimate: **261,671 gold**, consisting of the 5,000 seed plus 5% of successful extraction gold. Contribution is minted, not deducted. Sinking payouts do not fund the pool. Capacity/competition makes this population extrapolation optimistic. The current war implementation keeps faction prize allocations in history; it does not credit that treasury to personal gold.

Unspent personal gold converts at 100:1, floored: 99 -> 0 shards, 100 -> 1, 1,000 -> 10, 10,000 -> 100. For illustration, a player maintaining the short-salvage rate for 42 hours with no purchases would finish with about 98,048 gold including starting gold, or 980 shards. Crafting and supplies reduce this; faction treasury prizes are excluded.

## Recommended experiments (not applied)

| Proposed change | Reason / expected direction |
|---|---|
| Fishing table treasure weight 3 -> 1; nothing 7 -> 9 | Keep total weight 100 while reducing rare-treasure inflation. Treasure contributes 3.6 base gold per attempt before merchant premium and dominates the short-trip tail. Re-run before changing other fish yields. |
| NPC bounty 30 -> 60 | Riskier hunting trails fishing/salvage in this model. Adds 30 per successful kill without inflating all NPC chest cargo; validate real kill frequency first. |
| Cutter fishing spots 2 -> 3 | Three people currently share only two fishing spots and split income three ways. Test whether a third spot improves the cooperative incentive without overwhelming merchant stock. |
| Cutter craft gold/materials 400/30 -> 600/45 | Current favorable-route estimate unlocks it in roughly 11 minutes. A 50% cost increase targets roughly 16 minutes at the same rates; avoid raising all tiers until actual progression is observed. |
| Prize extraction contribution 0.05 -> 0.02 | The assumed population mints about 243k extra treasury gold per war. At 2%, the same model yields about 102k including seed. Treasury usefulness/distribution must be settled before treating this as a player reward budget. |
| Wreck respawn delay 20 -> 45 seconds | Reduce the temptation to camp/recycle nearby wrecks. Our model already assumes 90-second travel/search; this needs a dedicated camping comparison, not a claimed gain from the table above. |

Do not apply these together blindly. Capture real voyage duration, cause of sinking, merchant access, cargo saturation, gold/materials per human-hour and repeated-launch ammo behavior first. The free class magazine on every launch can reward repeated short voyages; no new ammo price alone resolves that design incentive.

## Browser fixture

`scripts/e2e-browser.ts` launches the real server from a test-only child branch. That branch wraps `World.addShip` to place newly launched player ships at (-12, 0) and (12, 0), facing heading zero. Browser clicks still choose different factions and launch normally. CDP observes actual WebSocket snapshots and requires a visible opponent name label on both pages. It never modifies the client store or supplies fake snapshots. No test hook is installed in production files. Separate browser contexts isolate guest identities. Screenshots, console errors, process logs and test persistence live under an `ahoy-browser-*` OS temporary directory. All spawned processes are stopped on completion/signals/deadline.
