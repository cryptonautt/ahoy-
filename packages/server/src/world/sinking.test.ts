import { describe, expect, it, vi } from 'vitest';
import { FLOOD, SHIP_CLASSES, type ShipClassId } from '@ahoy/shared';
import { World } from './world.js';
import { createShip } from './ship.js';

function fixture(shipClass: ShipClassId = 'light_skiff') {
  let seed = 123;
  const rng = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const sunk = vi.fn(), removed = vi.fn();
  const world = new World(rng, { onShipSunk: sunk, onShipRemoved: removed }, 0);
  world.ships.clear(); world.merchants = []; world.wrecks = []; world.zones = [];
  const make = (id: string, x: number) => createShip({id, name:id, faction:'tide_reavers', shipClass, x, z:0, heading:0, ammo:220, maxAmmo:220, now:0});
  const attacker = make('attacker',200), target = make('target',0);
  target.crew = [{ playerId:'crew', name:'Crew', station:'helm', isCaptain:true }];
  target.captainId = 'crew'; target.purse = 200;
  world.addShip(attacker); world.addShip(target);
  const hit = (damage: number) => {
    world.projectiles.push({id:1, x:target.x, y:1, z:target.z, vx:0, vy:0, vz:0, ownerId:attacker.id, ownerFaction:attacker.faction, firedBy:null, traveled:0, maxRange:260, damage});
    world.step(0.05,1000);
  };
  return {world, target, attacker, sunk, removed, hit};
}
describe('heavy damage sinking', () => {
  for(const shipClass of Object.keys(SHIP_CLASSES) as ShipClassId[]) it(shipClass + ' sinks on lethal cannon damage with one cleanup and attacker credit', () => {
    const {world,target,attacker,sunk,removed,hit} = fixture(shipClass);
    hit(target.maxHull - 1);
    expect(target.hull).toBe(1); expect(target.sinking).toBe(false);
    hit(14);
    expect(target.hull).toBe(0); expect(target.sinking).toBe(true);
    expect(target.sail).toBe(0); expect(target.steer).toBe(0);
    expect(sunk).toHaveBeenCalledTimes(1);
    expect(sunk.mock.calls[0][1]).toBe(attacker);
    expect(target.crew).toEqual([]); expect(target.captainId).toBeNull(); expect(target.purse).toBe(0);
    expect(world.events.filter(e=>e.e==='ship_sunk')).toHaveLength(1);
    expect(world.chests).toHaveLength(1);
    world.sinkShip(target,1100);
    expect(sunk).toHaveBeenCalledTimes(1); expect(world.chests).toHaveLength(1);
    world.step(FLOOD.sinkRemoveDelay + 0.1,8000);
    expect(world.ships.has(target.id)).toBe(false); expect(removed).toHaveBeenCalledTimes(1);
  });
  it('sinks a destroyed hull even with a full repair and bailing crew', () => {
    const {world,target,sunk} = fixture('sovereign');
    target.hull = 0; target.breached = true; target.npcCrew = 10;
    target.npcAssignments = {repair:5,bail:5,cannons:0,fishing:0};
    world.step(0.05,1000);
    expect(target.sinking).toBe(true); expect(sunk).toHaveBeenCalledTimes(1);
  });
  it('still sinks from flooding before the hull is destroyed', () => {
    const {world,target} = fixture();
    target.waterLevel = 0.999; target.holes = [{id:1,severity:2,side:'port',along:0,height:0}];
    world.step(0.1,1000);
    expect(target.hull).toBeGreaterThan(0); expect(target.sinking).toBe(true);
  });
});
