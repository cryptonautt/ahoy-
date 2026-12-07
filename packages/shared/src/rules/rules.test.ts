import { describe, expect, it } from 'vitest';
import * as r from './index.js';
import { CARGO_VALUE, FACTIONS, FLOOD, HARBOR_SELL_MULT, HUNGER, MERCHANT_SELL_MULT, NPC_MODS, SAIL_SPEED_FACTOR, SHIP_CLASSES, SHIP_SPEED_CAP, SHIP_SPEED5_CAP, SPEED5_SAIL_LEVEL, SINK } from '../balance.js';
import { CARGO_KINDS, emptyCargo, FACTION_IDS, SHIP_CLASS_ORDER, type SailLevel } from '../types.js';

describe('geometry', () => {
  it.each([0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.73])('obeys X/Z orientation at %s', h => {
    const f = r.forwardVec(h), s = r.starboardVec(h), p = r.portVec(h);
    expect(f.x).toBeCloseTo(Math.sin(h)); expect(f.z).toBeCloseTo(Math.cos(h));
    expect(s.x).toBeCloseTo(-Math.cos(h)); expect(s.z).toBeCloseTo(Math.sin(h));
    expect(p.x).toBeCloseTo(-s.x); expect(p.z).toBeCloseTo(-s.z);
    expect(f.x * s.x + f.z * s.z).toBeCloseTo(0);
    expect(Math.hypot(s.x, s.z)).toBeCloseTo(1);
  });
  it('measures squared distance and wraps positive and negative turns', () => {
    expect(r.dist2(1, 2, 4, 6)).toBe(25); expect(r.dist2(4, 6, 1, 2)).toBe(25);
    expect(r.dist2(1, 2, 1, 2)).toBe(0);
    for (const a of [-19, -Math.PI, 0, Math.PI, 27]) {
      const w = r.wrapAngle(a);
      expect(w).toBeGreaterThanOrEqual(-Math.PI); expect(w).toBeLessThanOrEqual(Math.PI);
      expect(Math.sin(w)).toBeCloseTo(Math.sin(a)); expect(Math.cos(w)).toBeCloseTo(Math.cos(a));
    }
  });
  it('turns starboard with decreasing heading and clamps input', () => {
    expect(r.headingRate(1, 0.75)).toBe(-0.75); expect(r.headingRate(-1, 0.75)).toBe(0.75);
    expect(r.headingRate(0.5, 0.8)).toBe(-0.4); expect(r.headingRate(0, 1)).toEqual(-0);
    expect(r.headingRate(9, 1)).toBe(-1); expect(r.headingRate(-9, 1)).toBe(1);
  });
  it.each([0, Math.PI / 2, -Math.PI / 3])('tests translated rotated elliptical hull at %s', h => {
    const f = r.forwardVec(h), p = r.portVec(h);
    const inside = (along: number, across: number) => r.pointInHull(20 + along * f.x + across * p.x, -30 + along * f.z + across * p.z, 20, -30, h, 10, 4);
    expect(inside(0, 0)).toBe(true); expect(inside(4.9, 0)).toBe(true);
    expect(inside(0, 1.9)).toBe(true); expect(inside(5.1, 0)).toBe(false);
    expect(inside(0, 2.1)).toBe(false); expect(inside(4, 1.5)).toBe(false);
  });
  it('includes the hull boundary', () => {
    expect(r.pointInHull(0, 5, 0, 0, 0, 10, 4)).toBe(true);
    expect(r.pointInHull(2, 0, 0, 0, 0, 10, 4)).toBe(true);
  });
});

describe('modifiers and hunger', () => {
  it('selects every faction and neutral NPC modifiers', () => {
    for (const f of FACTION_IDS) expect(r.factionMods(f)).toEqual(FACTIONS[f]);
    expect(r.factionMods('npc')).toEqual(NPC_MODS);
  });
  it('uses inclusive hunger tier boundaries', () => {
    expect(r.hungerPenalty(0)).toEqual({ speed: 1, fishing: 1, reload: 1, damage: 1, label: 'Fed' });
    const tiers = [...HUNGER.tiers].sort((a, b) => a.threshold - b.threshold);
    tiers.forEach((t, i) => {
      expect(r.hungerPenalty(t.threshold)).toEqual(t);
      expect(r.hungerPenalty(t.threshold - 0.001).label).toBe(i ? tiers[i - 1].label : 'Fed');
    });
    expect(r.hungerPenalty(HUNGER.max)).toEqual(HUNGER.tiers[0]);
  });
  it('combines ship, faction, sail, flood, hull and hunger speed factors', () => {
    for (const shipClass of SHIP_CLASS_ORDER) for (const faction of [...FACTION_IDS, 'npc'] as const) for (const sail of [0, 1, 2, 3, 4] as SailLevel[]) {
      const base = SHIP_CLASSES[shipClass].maxSpeed * r.factionMods(faction).speed * SAIL_SPEED_FACTOR[sail];
      const cap = (v: number) => Math.min(v, sail >= SPEED5_SAIL_LEVEL ? SHIP_SPEED5_CAP : SHIP_SPEED_CAP);
      const opts = { shipClass, faction, sail, waterLevel: 0, hullFrac: 1, hunger: 0 };
      expect(r.effectiveMaxSpeed(opts)).toBeCloseTo(cap(base));
      expect(r.effectiveMaxSpeed({ ...opts, waterLevel: 0.5, hullFrac: 0, hunger: 100 })).toBeCloseTo(cap(base * (1 + FLOOD.speedAtFull) / 2 * FLOOD.lowHullSpeedFactor * HUNGER.tiers[0].speed));
      expect(r.effectiveMaxSpeed({ ...opts, waterLevel: 2 })).toBeCloseTo(cap(base * FLOOD.speedAtFull));
      expect(r.effectiveMaxSpeed({ ...opts, waterLevel: -1, hullFrac: FLOOD.lowHullThreshold })).toBeCloseTo(cap(base));
    }
  });
  it('Speed 5 is measurably faster than the old maximum and respects its own ceiling', () => {
    const opts = { shipClass: 'coastal_cutter' as const, faction: 'saltborn' as const, waterLevel: 0, hullFrac: 1, hunger: 0 };
    const old = r.effectiveMaxSpeed({ ...opts, sail: 3 });
    const top = r.effectiveMaxSpeed({ ...opts, sail: 4 });
    expect(old).toBeCloseTo(SHIP_SPEED_CAP);
    expect(top).toBeCloseTo(SHIP_SPEED5_CAP);
    expect(top / old).toBeGreaterThanOrEqual(1.4);
    for (const shipClass of SHIP_CLASS_ORDER) for (const faction of [...FACTION_IDS, 'npc'] as const) {
      expect(r.effectiveMaxSpeed({ ...opts, shipClass, faction, sail: 4 })).toBeLessThanOrEqual(SHIP_SPEED5_CAP);
      expect(r.effectiveMaxSpeed({ ...opts, shipClass, faction, sail: 3 })).toBeLessThanOrEqual(SHIP_SPEED_CAP);
    }
  });
  it('advances hunger with faction rate, caps hunger and clamps elapsed timer', () => {
    expect(r.stepHunger({ hunger: 10, food: 0, eatTimer: 1 }, 2, 0.85)).toEqual({ hunger: 10 + HUNGER.ratePerSec * 0.85 * 2, food: 0, eatTimer: 0 });
    expect(r.stepHunger({ hunger: 99, food: 0, eatTimer: 0 }, 100, 1).hunger).toBe(HUNGER.max);
  });
  it('auto-eats only above threshold with food and an expired timer; leaves input intact', () => {
    const s = { hunger: HUNGER.autoEatThreshold, food: 2, eatTimer: 0 };
    expect(r.stepHunger(s, 0, 1)).toEqual(s);
    const next = r.stepHunger(s, 1, 1);
    expect(next).toEqual({ hunger: s.hunger + HUNGER.ratePerSec - HUNGER.foodRestores, food: 1, eatTimer: HUNGER.eatIntervalSec });
    expect(s.food).toBe(2);
    const hungry = { hunger: 90, food: 3, eatTimer: HUNGER.eatIntervalSec };
    expect(r.stepHunger(hungry, HUNGER.eatIntervalSec / 2, 0).food).toBe(3);
    expect(r.stepHunger(hungry, HUNGER.eatIntervalSec, 0).food).toBe(2);
    expect(r.stepHunger({ ...hungry, food: 0 }, 10, 0).hunger).toBe(90);
    expect(r.stepHunger({ ...hungry, eatTimer: 0 }, 100, 0).food).toBe(2); // at most one unit per simulation step
  });
});

describe('flooding', () => {
  const idle = { repairers: 0, bailers: 0, repairRate: 0.3, bailRate: 0.1 };
  it('patches worst hole first, carries surplus work forward and does not mutate', () => {
    const s = { waterLevel: 0.2, holes: [{ id: 1, severity: 0.2, side: 'port' as const, along: 0, height: 0.5 }, { id: 2, severity: 0.8, side: 'port' as const, along: 0, height: 0.5 }] };
    const result = r.stepFlooding(s, 1, { ...idle, repairers: 1, repairRate: 0.9 });
    expect(result.holes).toHaveLength(1); expect(result.holes[0].id).toBe(1);
    expect(result.holes[0].severity).toBeCloseTo(0.1);
    expect(result.waterLevel).toBeCloseTo(0.2 + 0.1 * FLOOD.inflowPerSeverity);
    expect(s.holes).toEqual([{ id: 1, severity: 0.2, side: 'port' as const, along: 0, height: 0.5 }, { id: 2, severity: 0.8, side: 'port' as const, along: 0, height: 0.5 }]);
    expect(r.stepFlooding(s, 2, { ...idle, repairers: 2 }).holes).toEqual([]);
  });
  it('scales inflow and bailing by time and crew; clamps both bounds', () => {
    expect(r.stepFlooding({ waterLevel: 0.6, holes: [{ id: 1, severity: 1, side: 'port' as const, along: 0, height: 0.5 }] }, 2, { ...idle, bailers: 2 }).waterLevel).toBeCloseTo(0.6 + 2 * FLOOD.inflowPerSeverity - 0.4);
    expect(r.stepFlooding({ waterLevel: 0.1, holes: [] }, 10, { ...idle, bailers: 1 })).toEqual({ waterLevel: 0, holes: [], sunk: false });
    expect(r.stepFlooding({ waterLevel: 0.99, holes: [{ id: 1, severity: 1, side: 'port' as const, along: 0, height: 0.5 }] }, 10, idle).waterLevel).toBe(1);
    expect(r.stepFlooding({ waterLevel: 1, holes: [] }, 0, idle).sunk).toBe(true);
    expect(r.stepFlooding({ waterLevel: 0.999, holes: [] }, 0, idle).sunk).toBe(false);
    expect(r.stepFlooding({ waterLevel: 0.99, holes: [{ id: 1, severity: 1, side: 'port' as const, along: 0, height: 0.5 }] }, 10, idle).sunk).toBe(true);
  });
});

describe('cargo and payouts', () => {
  const cargo = { fish: 2, materials: 3, trade_goods: 4, treasure: 1 };
  const value = 2 * CARGO_VALUE.fish + 3 * CARGO_VALUE.materials + 4 * CARGO_VALUE.trade_goods + CARGO_VALUE.treasure;
  it('counts all cargo kinds and floors scaled total value', () => {
    expect(r.cargoUsed(cargo)).toBe(10); expect(r.cargoUsed(emptyCargo())).toBe(0);
    expect(r.cargoValue(cargo)).toBe(value); expect(r.cargoValue(cargo, 1.123)).toBe(Math.floor(value * 1.123));
  });
  it.each(CARGO_KINDS)('adds %s only within shared capacity', kind => {
    const c = emptyCargo();
    expect(r.addCargo(c, kind, 3.9, 5)).toBe(3);
    expect(r.addCargo(c, kind, -4, 5)).toBe(0);
    expect(r.addCargo(c, kind, 10, 5)).toBe(2);
    expect(r.addCargo(c, kind, 10, 5)).toBe(0); expect(c[kind]).toBe(5);
    expect(r.addCargo({ ...cargo }, kind, 5, 9)).toBe(0);
  });
  it.each(CARGO_KINDS)('merchant pays more than harbor for %s', kind => {
    expect(r.merchantSellValue(kind, 3)).toBe(Math.floor(CARGO_VALUE[kind] * 3 * MERCHANT_SELL_MULT));
    expect(r.merchantSellValue(kind, 3)).toBeGreaterThan(Math.floor(CARGO_VALUE[kind] * 3 * HARBOR_SELL_MULT));
    expect(r.merchantSellValue(kind, 0)).toBe(0);
  });
  it('banks all purse and sellable cargo, preserving materials separately', () => {
    const base = 101 + Math.floor((value - 3 * CARGO_VALUE.materials) * HARBOR_SELL_MULT);
    expect(r.extractionPayout(101.9, cargo)).toEqual({ gold: base, materials: 3, baseGold: base, rewardMult: 1, bonusGold: 0 });
    expect(r.extractionPayout(0, { ...emptyCargo(), materials: 7 })).toEqual({ gold: 0, materials: 7, baseGold: 0, rewardMult: 1, bonusGold: 0 });
    expect(cargo.materials).toBe(3);
  });
  it.each([0, 1, 7, 100, 999.9])('conserves sinking value including destruction (purse %s)', purse => {
    const total = Math.floor(purse) + value, s = r.sinkSplit(purse, cargo);
    expect(s.crewKeepsGold).toBe(Math.floor(total * SINK.crewRetainFraction));
    expect(s.chestValue).toBe(Math.floor((total - s.crewKeepsGold) * SINK.chestFraction));
    // lostValue is loss to the crew, including the loot chest, not destruction alone.
    expect(s.lostValue + s.crewKeepsGold).toBe(total);
    const destroyed = s.lostValue - s.chestValue;
    expect(destroyed).toBeGreaterThanOrEqual(0);
    expect(s.crewKeepsGold + s.chestValue + destroyed).toBe(total);
    expect(r.sinkSplit(0, emptyCargo())).toEqual({ crewKeepsGold: 0, chestValue: 0, lostValue: 0 });
  });
  it('splits integer loot exactly and gives remainder to captain', () => {
    for (const amount of [0, 1, 2, 17, 1001]) for (const n of [1, 2, 3, 18]) {
      const shares = r.splitLoot(amount, n), each = Math.floor(amount / n);
      expect(shares).toHaveLength(n); expect(shares.reduce((a, b) => a + b, 0)).toBe(amount);
      expect(shares[0]).toBe(each + amount % n); expect(shares.slice(1).every(v => v === each)).toBe(true);
    }
    expect(r.splitLoot(10, 0)).toEqual([]); expect(r.splitLoot(10, -1)).toEqual([]);
  });
});

describe('progression and utility', () => {
  it.each(SHIP_CLASS_ORDER.slice(1))('requires predecessor, exact costs, and no existing ownership for %s', shipClass => {
    const i = SHIP_CLASS_ORDER.indexOf(shipClass), s = SHIP_CLASSES[shipClass];
    const p = { gold: s.craftCostGold, materials: s.craftCostMaterials, ownedShips: SHIP_CLASS_ORDER.slice(0, i) };
    expect(r.canCraft(p, shipClass)).toBeNull();
    expect(r.canCraft({ ...p, gold: p.gold - 1 }, shipClass)).toContain('gold');
    expect(r.canCraft({ ...p, materials: p.materials - 1 }, shipClass)).toContain('materials');
    expect(r.canCraft({ ...p, ownedShips: [] }, shipClass)).toContain('first');
    expect(r.canCraft({ ...p, ownedShips: [...p.ownedShips, shipClass] }, shipClass)).toBe('Already owned');
  });
  it('cannot craft the starter and converts only whole shards', () => {
    expect(r.canCraft({ gold: 0, materials: 0, ownedShips: [] }, 'light_skiff')).toBe('Cannot craft this ship');
    expect(r.shardsFromGold(299, 100)).toBe(2); expect(r.shardsFromGold(300, 100)).toBe(3);
    expect(r.shardsFromGold(0, 100)).toBe(0);
  });
  it.each([[-2, 0], [0, 0], [0.4, 0.4], [1, 1], [2, 1]])('clamps %s to %s', (input, expected) => expect(r.clamp01(input)).toBe(expected));
});
