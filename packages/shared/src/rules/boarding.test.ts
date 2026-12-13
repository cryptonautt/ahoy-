import { describe, expect, it } from 'vitest';
import { emptyCargo, type FactionId, type ShipPublic } from '../types.js';
import { applyBoardingAction, BOARDING, createBoarder, effectiveModifiersFromSabotage, stepBoarder, stepSabotage, withinBoardingReach, type BoardingAction, type BoardingTarget } from './boarding.js';
const ship: ShipPublic = { id: 'enemy', name: 'Enemy', faction: 'ember_fleet', shipClass: 'light_skiff', x: 0, z: 0, heading: 0, speed: 0, hullHealth: 70, maxHullHealth: 100, waterLevel: 0, sail: 0, sinking: false, crewCount: 1, isNpc: false, sabotage: [], crew: [], holes: [], sailDamage: 0 };
const target: BoardingTarget = { ship, cargo: { ...emptyCargo(), treasure: 10, fish: 2 }, hunger: 65 };
const make = (faction: FactionId = 'saltborn') => createBoarder('p', faction, 'home', { x: 0, z: 0 });
const swimmer = (faction: FactionId = 'saltborn') => stepBoarder(make(faction), 0, { kind: 'jump' }).state;
const boarded = (faction: FactionId = 'saltborn') => {
  const climbing = stepBoarder(swimmer(faction), 0, { kind: 'climb' }, { target: ship }).state;
  return stepBoarder(climbing, climbing.climbRemainingSec, { kind: 'wait' }, { target: ship }).state;
};
const plant = (action: BoardingAction, faction: FactionId = 'saltborn') => applyBoardingAction(boarded(faction), target, action, 5);
describe('boarding state machine', () => {
  it('creates independent states and jumps into water', () => {
    const a = make(), b = make(); a.carried.fish = 2;
    expect(b.carried.fish).toBe(0); expect(a.phase).toBe('aboard'); expect(a.hp).toBe(30);
    expect(swimmer().phase).toBe('swimming');
    expect(stepBoarder(make(), 10, { kind: 'wait' }).state.hp).toBe(30);
  });
  it('normalizes swimming input, applies exposure and does not mutate', () => {
    const s = swimmer(), before = structuredClone(s);
    const next = stepBoarder(s, 2, { kind: 'swim', direction: { x: 3, z: 4 } }).state;
    expect(Math.hypot(next.x, next.z)).toBeCloseTo(2 * BOARDING.swimSpeed); expect(next.hp).toBe(30 - 2 * BOARDING.exposureDamagePerSec); expect(s).toEqual(before);
    expect(stepBoarder(s, 1, { kind: 'swim', direction: { x: 0, z: 0 } }).state.x).toBe(0);
  });
  it('shots kill swimmers, drop carried loot once and cannot resurrect', () => {
    const s = { ...swimmer(), carried: { ...emptyCargo(), treasure: 3 } };
    const dead = stepBoarder(s, 0, { kind: 'wait' }, { incomingDamage: 31 });
    expect(dead.state.hp).toBe(0); expect(dead.state.phase).toBe('dead'); expect(dead.droppedCargo.treasure).toBe(3);
    expect(dead.state.carried.treasure).toBe(0);
    const again = stepBoarder(dead.state, 10, { kind: 'return' });
    expect(again.droppedCargo).toEqual(emptyCargo()); expect(again.state.phase).toBe('dead');
    expect(stepBoarder(swimmer(), BOARDING.maxHp / BOARDING.exposureDamagePerSec, { kind: 'wait' }).state.phase).toBe('dead');
  });
  it('recognizes expanded rotated hull reach', () => {
    expect(withinBoardingReach({ x: 3, z: 0 }, ship)).toBe(true);
    expect(withinBoardingReach({ x: 4, z: 0 }, ship)).toBe(false);
    expect(withinBoardingReach({ x: 6, z: 0 }, { ...ship, heading: Math.PI / 2 })).toBe(true);
    expect(withinBoardingReach({ x: 0, z: 0 }, { ...ship, sinking: true })).toBe(false);
  });
  it('climbs only an enemy in reach, with a timed transition', () => {
    for (const enemy of [{ ...ship, faction: 'saltborn' as const }, { ...ship, x: 100 }, { ...ship, sinking: true }, { ...ship, id: 'home' }]) {
      expect(stepBoarder(swimmer(), 0, { kind: 'climb' }, { target: enemy }).state.phase).toBe('swimming');
    }
    const start = stepBoarder(swimmer(), 0, { kind: 'climb' }, { target: ship }).state;
    expect(start.phase).toBe('climbing'); expect(start.climbRemainingSec).toBe(3);
    const halfway = stepBoarder(start, 1, { kind: 'wait' }, { target: ship }).state;
    expect(halfway.climbRemainingSec).toBe(2); expect(boarded().phase).toBe('boarding');
    expect(stepBoarder(start, 1, { kind: 'wait' }, { target: { ...ship, x: 100 } }).state.phase).toBe('swimming');
  });
  it('Tide Reavers climb and steal 25% faster', () => {
    const c = stepBoarder(swimmer('tide_reavers'), 0, { kind: 'climb' }, { target: ship }).state;
    expect(c.climbRemainingSec).toBe(3 / 1.25);
    expect(applyBoardingAction(boarded('tide_reavers'), target, { kind: 'steal', cargo: 'treasure' }, 0.8).state.carried.treasure).toBe(1);
    expect(applyBoardingAction(boarded(), target, { kind: 'steal', cargo: 'treasure' }, 0.8).state.carried.treasure).toBe(0);
  });
  it('tracks the enemy while aboard, loses missing targets and jumps back', () => {
    const b = boarded();
    expect(stepBoarder(b, 1, { kind: 'wait' }, { target: { ...ship, x: 20 } }).state.x).toBe(20);
    expect(stepBoarder(b, 1, { kind: 'wait' }).state.phase).toBe('swimming');
    expect(stepBoarder(b, 0, { kind: 'jump' }).state.targetShipId).toBeNull();
    expect(stepBoarder(b, 0, { kind: 'wait' }, { target: ship, incomingDamage: 100 }).state.phase).toBe('dead');
  });
  it('returns carried cargo once to the original allied ship only', () => {
    const s = { ...swimmer(), carried: { ...emptyCargo(), treasure: 5 } };
    const home = { ...ship, id: 'home', faction: 'saltborn' as const };
    for (const wrong of [{ ...home, id: 'other' }, { ...home, x: 100 }, { ...home, sinking: true }, ship]) expect(stepBoarder(s, 0, { kind: 'return' }, { home: wrong }).state.phase).toBe('swimming');
    const result = stepBoarder(s, 0, { kind: 'return' }, { home });
    expect(result.returnedCargo.treasure).toBe(5); expect(result.state.carried).toEqual(emptyCargo());
    expect(result.state.phase).toBe('returned'); expect(stepBoarder(result.state, 0, { kind: 'return' }, { home }).returnedCargo).toEqual(emptyCargo());
  });
  it('rejects invalid time, damage and movement', () => {
    expect(() => stepBoarder(swimmer(), -1, { kind: 'wait' })).toThrow();
    expect(() => stepBoarder(swimmer(), 1, { kind: 'wait' }, { incomingDamage: NaN })).toThrow();
    expect(() => stepBoarder(swimmer(), 1, { kind: 'swim', direction: { x: Infinity, z: 0 } })).toThrow();
  });
});
describe('boarding actions and temporary sabotage', () => {
  it('steals integral cargo with time accumulation, capacity and inventory caps', () => {
    const b = boarded(), before = structuredClone(target);
    const first = applyBoardingAction(b, target, { kind: 'steal', cargo: 'treasure' }, 0.4);
    expect(first.state.carried.treasure).toBe(0);
    const second = applyBoardingAction(first.state, { ...target, cargo: first.cargo }, { kind: 'steal', cargo: 'treasure' }, 0.6);
    expect(second.state.carried.treasure).toBe(1); expect(second.cargo.treasure).toBe(9);
    const full = applyBoardingAction(second.state, { ...target, cargo: second.cargo }, { kind: 'steal', cargo: 'treasure' }, 100);
    expect(full.state.carried.treasure).toBe(5); expect(full.cargo.treasure).toBe(5);
    expect(applyBoardingAction(b, target, { kind: 'steal', cargo: 'fish' }, 100).state.carried.fish).toBe(2);
    expect(target).toEqual(before); expect(b.carried).toEqual(emptyCargo());
    const mixed = applyBoardingAction({ ...b, carried: { ...emptyCargo(), fish: 4 } }, target, { kind: 'steal', cargo: 'treasure' }, 100);
    expect(mixed.state.carried.treasure).toBe(1);
  });
  it('resets work on interruption/action changes and rejects wrong target or phase', () => {
    const partial = applyBoardingAction(boarded(), target, { kind: 'damage', component: 'mast' }, 3);
    expect(partial.completed).toBe(false);
    expect(applyBoardingAction(partial.state, target, null, 1).state.actionProgressSec).toBe(0);
    expect(applyBoardingAction(partial.state, target, { kind: 'damage', component: 'helm' }, 1).completed).toBe(false);
    expect(applyBoardingAction(swimmer(), target, { kind: 'inspect' }, 10).inspection).toBeNull();
    expect(applyBoardingAction(boarded(), { ...target, ship: { ...ship, id: 'other' } }, { kind: 'inspect' }, 10).inspection).toBeNull();
    expect(() => applyBoardingAction(boarded(), target, null, -1)).toThrow();
  });
  it('inspects exact enemy hunger and hull health only after the timer', () => {
    expect(applyBoardingAction(boarded(), target, { kind: 'inspect' }, 0.9).inspection).toBeNull();
    expect(plant({ kind: 'inspect' }).inspection).toEqual({ hunger: 65, hullHealth: 70, maxHullHealth: 100 });
  });
  it.each(['mast', 'cannons', 'helm'] as const)('temporarily damages %s with defender counterplay', component => {
    const result = applyBoardingAction(boarded(), target, { kind: 'damage', component }, 4);
    expect(result.completed).toBe(true); expect(result.effects[0].kind).toBe(component);
    const m = effectiveModifiersFromSabotage(result.effects, ship.id);
    expect(component === 'mast' ? m.speed : component === 'helm' ? m.turn : m.reload).toBe(component === 'cannons' ? 1.25 : 0.75);
    expect(stepSabotage(result.effects, 3, { [result.effects[0].id]: 1 }).effects).toEqual([]);
    expect(stepSabotage(result.effects, 20).effects).toEqual([]);
  });
  it.each(['port', 'starboard', 'bow'] as const)('disables only the %s battery and restores it on expiry', side => {
    const result = plant({ kind: 'plant', effect: 'disable_battery', side });
    expect(effectiveModifiersFromSabotage(result.effects, ship.id).disabledBatteries).toEqual([side]);
    expect(effectiveModifiersFromSabotage(stepSabotage(result.effects, 20).effects, ship.id).disabledBatteries).toEqual([]);
  });
  it('Stormcallers have stronger and longer sabotage, including longer battery disable', () => {
    const baseline = plant({ kind: 'plant', effect: 'slow' }).effects[0];
    const storm = plant({ kind: 'plant', effect: 'slow' }, 'stormcallers').effects[0];
    expect(storm.strength).toBe(baseline.strength * 1.25); expect(storm.remainingSec).toBe(25);
    expect(plant({ kind: 'plant', effect: 'disable_battery', side: 'bow' }, 'stormcallers').effects[0].remainingSec).toBe(25);
  });
  it('refreshes without stacking or resetting defender progress', () => {
    const first = plant({ kind: 'plant', effect: 'slow' });
    const cleared = stepSabotage(first.effects, 1, { [first.effects[0].id]: 1 });
    const again = applyBoardingAction(boarded(), target, { kind: 'plant', effect: 'slow' }, 5, cleared.effects);
    expect(again.effects).toHaveLength(1); expect(again.effects[0].clearRemainingSec).toBe(2);
    expect(effectiveModifiersFromSabotage([...again.effects, ...again.effects], ship.id).speed).toBe(0.75);
  });
  it('flood integrates only active time up to expiration or clearing, grouped by ship', () => {
    const result = plant({ kind: 'plant', effect: 'flood' }); const e = result.effects[0];
    expect(stepSabotage(result.effects, 100).floodByShip.enemy).toBeCloseTo(20 * BOARDING.floodPerSec);
    const clear = stepSabotage(result.effects, 10, { [e.id]: 2 });
    expect(clear.floodByShip.enemy).toBeCloseTo(1.5 * BOARDING.floodPerSec); expect(clear.effects).toEqual([]);
    expect(stepSabotage(result.effects, 0).effects).toEqual(result.effects);
    expect(result.effects[0].remainingSec).toBe(20);
    expect(() => stepSabotage(result.effects, -1)).toThrow();
    expect(() => stepSabotage(result.effects, 1, { [e.id]: -1 })).toThrow();
  });
  it('filters expired/foreign effects and bounds speed/turn impairment', () => {
    const e = plant({ kind: 'plant', effect: 'slow' }).effects[0];
    expect(effectiveModifiersFromSabotage([e], 'other').speed).toBe(1);
    expect(effectiveModifiersFromSabotage([{ ...e, remainingSec: 0 }], ship.id).speed).toBe(1);
    expect(effectiveModifiersFromSabotage([{ ...e, strength: 10 }], ship.id).speed).toBe(0.5);
    expect(effectiveModifiersFromSabotage([{ ...e, kind: 'helm', strength: 10 }], ship.id).turn).toBe(0.5);
  });
  it('does not revive already cleared flooding and integrates identically across tick sizes', () => {
    const e = plant({ kind: 'plant', effect: 'flood' }).effects[0];
    expect(stepSabotage([{ ...e, clearRemainingSec: 0 }], 1).floodByShip.enemy).toBe(0);
    let effects = [e], water = 0;
    for (let i = 0; i < 40; i++) {
      const result = stepSabotage(effects, 0.5);
      effects = result.effects; water += result.floodByShip.enemy ?? 0;
    }
    expect(water).toBeCloseTo(stepSabotage([e], 20).floodByShip.enemy);
    expect(effects).toEqual([]);
  });
});
