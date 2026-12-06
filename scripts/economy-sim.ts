/** Seeded planning model, NOT server telemetry. Run: npx tsx scripts/economy-sim.ts [trials=2000].
 * All economy/yield/settlement numbers come from shared contracts. Encounter and danger
 * assumptions are deliberately explicit below; change them for sensitivity analysis. */
import { FISHING, HUNGER, FACTIONS, SHIP_CLASSES, WRECKS, NPC_SHIPS, SINK, MERCHANT_PRICES,
  SERVER_TUNING, PRIZE_POOL, WAR, LOBBY } from '../packages/shared/src/balance.ts';
import { addCargo, cargoUsed, extractionPayout, sinkSplit, merchantSellValue, splitLoot,
  stepHunger, hungerPenalty, effectiveMaxSpeed, shardsFromGold } from '../packages/shared/src/rules/index.ts';
import { emptyCargo, SHIP_CLASS_ORDER, type ShipClassId } from '../packages/shared/src/types.ts';

export const ASSUMPTIONS = {
  seed: 20261104, outboundMetres: 600, returnMetres: 600, merchantDetourSec: 30, lobbySec: 20,
  wreckSearchSec: 90, npcEncounterSec: 90, npcKillChanceSolo: 0.45, npcKillChanceCrew: 0.65,
  shotsPerEncounter: 12, crewHazardMultiplier: 0.75,
  hazardPerMinute: { fishing: 0.015, salvage: 0.025, npc: 0.06 },
  // Hazard grows linearly with elapsed sea time; entirely assumed, not a balance constant.
  dangerGrowthSec: 600, activePlayers: 100, hoursPerDay: 2,
};
const trials = Number(process.argv[2] ?? 2000);
if (!Number.isInteger(trials) || trials < 100 || trials > 100000) throw new Error('trials must be an integer 100..100000');
let seed = ASSUMPTIONS.seed;
const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
type Strategy = keyof typeof ASSUMPTIONS.hazardPerMinute;
const results: { strategy: Strategy; crew: number; stay: number; goldHour: number; matsHour: number; extractionHour: number; sinkPct: number; stderr: number }[] = [];
for (const crew of [1, 3]) for (const strategy of ['fishing', 'salvage', 'npc'] as const) for (const stay of [120, 300, 600]) {
  const shipClass: ShipClassId = crew === 1 ? 'light_skiff' : 'coastal_cutter';
  const cls = SHIP_CLASSES[shipClass], faction = strategy === 'fishing' ? 'saltborn' : 'tide_reavers';
  let goldTotal = 0, matsTotal = 0, secondsTotal = 0, extractedTotal = 0, sinks = 0;
  const observations: { gold: number; seconds: number }[] = [];
  for (let trial = 0; trial < trials; trial++) {
    const cargo = emptyCargo(); let purse = 0, costs = 0, ammo = cls.maxAmmo, fishTimer = 0, salvageAccum = 0;
    let state = { hunger: 0, food: HUNGER.startingFood, eatTimer: 0 };
    let elapsed = 0, sunk = false, distance = 0, working = 0, stage: 'out' | 'work' | 'home' = 'out';
    // Round-trip travel integrates hunger-dependent max speed. Acceleration/steering are not modelled.
    while (elapsed < 3600) {
      elapsed++; state = stepHunger(state, 1, FACTIONS[faction].hungerRate);
      const hazard = ASSUMPTIONS.hazardPerMinute[strategy] / 60 * (1 + elapsed / ASSUMPTIONS.dangerGrowthSec) * (crew > 1 ? ASSUMPTIONS.crewHazardMultiplier : 1);
      if (rng() < 1 - Math.exp(-hazard)) { sunk = true; break; }
      if (stage !== 'work') {
        distance += effectiveMaxSpeed({ shipClass, faction, sail: 3, waterLevel: 0, hullFrac: 1, hunger: state.hunger });
        if (distance >= (stage === 'out' ? ASSUMPTIONS.outboundMetres : ASSUMPTIONS.returnMetres)) {
          if (stage === 'home') break;
          stage = 'work'; distance = 0;
        }
        continue;
      }
      working++;
      if (strategy === 'fishing') {
        fishTimer += Math.min(crew, cls.fishersAllowed) * FACTIONS[faction].fishing * hungerPenalty(state.hunger).fishing;
        while (fishTimer >= FISHING.attemptSec) {
          fishTimer -= FISHING.attemptSec;
          let roll = rng() * FISHING.table.reduce((sum, row) => sum + row.weight, 0);
          for (const row of FISHING.table) {
            if (roll < row.weight) {
              if (row.kind === 'fish' && state.food < FISHING.foodStoreMax) state.food += row.amount;
              else if (row.kind) addCargo(cargo, row.kind, row.amount, cls.cargoCapacity);
              break;
            }
            roll -= row.weight;
          }
        }
      } else if (strategy === 'salvage') {
        const salvageSec = 1 / WRECKS.salvagePerSec;
        if ((working - 1) % (salvageSec + ASSUMPTIONS.wreckSearchSec) < salvageSec) {
          salvageAccum += WRECKS.salvagePerSec * WRECKS.lootValueUnits;
          while (salvageAccum >= 1) { salvageAccum--; addCargo(cargo, rng() < SERVER_TUNING.salvageMaterialsFraction ? 'materials' : 'trade_goods', 1, cls.cargoCapacity); }
        }
      } else if (working % ASSUMPTIONS.npcEncounterSec === 0) {
        const rounds = ASSUMPTIONS.shotsPerEncounter;
        costs += Math.max(0, rounds - ammo) * MERCHANT_PRICES.ammo.price; ammo = Math.max(0, ammo - rounds);
        if (rng() < (crew > 1 ? ASSUMPTIONS.npcKillChanceCrew : ASSUMPTIONS.npcKillChanceSolo)) {
          const npcCargo = emptyCargo(); npcCargo.trade_goods = NPC_SHIPS.startingCargoUnits;
          purse += SINK.bountyNpcShip + sinkSplit(0, npcCargo).chestValue;
        }
      }
      if (working >= stay) {
        // Merchant sale adds its quoted premium; retain materials for crafting. Fixed detour risk/time.
        for (let detour = 0; detour < ASSUMPTIONS.merchantDetourSec; detour++) {
          elapsed++; state = stepHunger(state, 1, FACTIONS[faction].hungerRate);
          if (rng() < 1 - Math.exp(-hazard)) { sunk = true; break; }
        }
        if (sunk) break;
        for (const kind of ['fish', 'trade_goods', 'treasure'] as const) { purse += merchantSellValue(kind, cargo[kind]); cargo[kind] = 0; }
        stage = 'home'; distance = 0;
      }
    }
    const payout = extractionPayout(purse, cargo, shipClass);
    const gold = sunk ? sinkSplit(purse, cargo).crewKeepsGold : payout.gold;
    const materials = sunk ? 0 : payout.materials;
    // Per-human mean preserves the integer split (captain receives the remainder in-game).
    const net = (splitLoot(gold, crew).reduce((a, b) => a + b, 0) - costs) / crew;
    goldTotal += net; matsTotal += materials / crew; secondsTotal += elapsed + ASSUMPTIONS.lobbySec;
    observations.push({ gold: net, seconds: elapsed + ASSUMPTIONS.lobbySec });
    if (sunk) sinks++; else extractedTotal += gold / crew;
    if (cargoUsed(cargo) > cls.cargoCapacity) throw new Error('Model exceeded cargo capacity');
  }
  const rate = goldTotal / secondsTotal;
  const variance = observations.reduce((sum, o) => sum + (o.gold - rate * o.seconds) ** 2, 0) / (trials - 1);
  results.push({ strategy, crew, stay, goldHour: rate * 3600, matsHour: matsTotal / secondsTotal * 3600,
    extractionHour: extractedTotal / secondsTotal * 3600, sinkPct: sinks / trials * 100,
    stderr: Math.sqrt(variance / trials) / (secondsTotal / trials) * 3600 });
}
console.log(`Seed ${ASSUMPTIONS.seed}; ${trials} voyages per row; ${trials * results.length} total. Values per human; crew=3 owns a cutter.`);
console.table(results.map(r => ({ strategy: r.strategy, crew: r.crew, staySec: r.stay, goldPerHour: r.goldHour.toFixed(1), materialsPerHour: r.matsHour.toFixed(1), sinkPercent: r.sinkPct.toFixed(1), gold95CI: `+/-${(1.96 * r.stderr).toFixed(1)}` })));
// Hold solo salvage rate fixed for a conservative progression comparison; do not pretend this models upgrades.
const baseline = results.find(r => r.strategy === 'salvage' && r.crew === 1 && r.stay === 120)!;
let cumulativeGold = -LOBBY.startingGold, cumulativeMats = 0;
console.log('Cumulative craft time using solo 120s salvage rates, retaining materials; no purchases or upgrade yield gains:');
console.table(SHIP_CLASS_ORDER.map(id => {
  cumulativeGold += SHIP_CLASSES[id].craftCostGold; cumulativeMats += SHIP_CLASSES[id].craftCostMaterials;
  return { ship: id, hours: Math.max(0, cumulativeGold / baseline.goldHour, cumulativeMats / baseline.matsHour).toFixed(2), gold: Math.max(0, cumulativeGold), materials: cumulativeMats };
}));
const extractionRate = results.reduce((sum, r) => sum + r.extractionHour, 0) / results.length;
const warHours = ASSUMPTIONS.activePlayers * ASSUMPTIONS.hoursPerDay * WAR.durationDays;
const pool = PRIZE_POOL.seed + Math.floor(warHours * extractionRate * PRIZE_POOL.extractionContribution);
console.log(`Equal-strategy-mix war pool: ${pool} gold (${ASSUMPTIONS.activePlayers} players x ${ASSUMPTIONS.hoursPerDay} h/day x ${WAR.durationDays} days; extraction ${extractionRate.toFixed(1)} gold/player-hour).`);
console.log('Unspent gold -> shards:', [99, 100, 1000, 10000].map(g => `${g} -> ${shardsFromGold(g, WAR.goldToShardRate)}`).join('; '));
console.log('Assumptions:', JSON.stringify(ASSUMPTIONS));
