import { describe, expect, it } from 'vitest';
import { REPAIR, type ShipPrivate } from '@ahoy/shared';
import { isCritical, repairCostText, repairOption } from './repair';

const ship = (over: Partial<ShipPrivate> = {}): ShipPrivate => ({
  id: 's', ammo: 0, maxAmmo: 0, food: 0, hunger: 0, holes: [], cargo: { fish: 0, materials: 0, trade_goods: 0, treasure: 0 },
  cargoUsed: 0, cargoCapacity: 20, purse: 0, crew: [], crewCapacity: 2, reload: { port: 0, starboard: 0, bow: 0 },
  npcCrew: 0, npcAssignments: { cannons: 0, repair: 0, bail: 0, fishing: 0 }, repairKits: 0, repairing: null, ...over,
} as ShipPrivate);
const hull = (hullHealth: number, maxHullHealth = 100, sinking = false) => ({ hullHealth, maxHullHealth, sinking });

describe('repair options (spec §2)', () => {
  it('shows cost and +X hull from REPAIR', () => {
    expect(repairCostText('patch')).toBe(`${REPAIR.patch.materials} mat`);
    expect(repairCostText('overhaul')).toBe(`${REPAIR.overhaul.materials} mat + ${REPAIR.overhaul.kits} kit`);
    const o = repairOption('patch', ship({ cargo: { fish: 0, materials: 3, trade_goods: 0, treasure: 0 } }), hull(50), false);
    expect(o).toMatchObject({ gain: Math.round(REPAIR.patch.hullFrac * 100), reason: null });
  });
  it('explains why a repair cannot start', () => {
    expect(repairOption('patch', ship(), hull(50), false).reason).toMatch(/Need 3 materials \(have 0\)/);
    expect(repairOption('overhaul', ship({ cargo: { fish: 0, materials: 5, trade_goods: 0, treasure: 0 } }), hull(50), false).reason).toMatch(/repair kit/);
    expect(repairOption('patch', ship(), hull(100), false).reason).toMatch(/sound/);
    expect(repairOption('patch', ship(), hull(50), true).reason).toMatch(/water/);
    expect(repairOption('patch', ship(), hull(50, 100, true), false).reason).toMatch(/sinking/);
    expect(repairOption('patch', ship({ repairing: { kind: 'overhaul', endsIn: 2, hull: 35 } }), hull(50), false).reason).toMatch(/Overhaul under way/);
  });
  it('allows an overhaul on a sound hull that is holed, and caps the shown restore', () => {
    const s = ship({ repairKits: 1, cargo: { fish: 0, materials: 2, trade_goods: 0, treasure: 0 }, holes: [{ id: 1, severity: 1, side: 'port', along: 0, height: 0 }] });
    expect(repairOption('overhaul', s, hull(100), false).reason).toBeNull();
    expect(repairOption('overhaul', s, hull(90), false)).toMatchObject({ gain: 35, effective: 10 });
  });
  it('flags critical hull below criticalFrac', () => {
    expect(isCritical(hull(REPAIR.criticalFrac * 100 - 1))).toBe(true);
    expect(isCritical(hull(REPAIR.criticalFrac * 100 + 1))).toBe(false);
    expect(isCritical(hull(5, 100, true))).toBe(false);
  });
});
