import { describe, expect, it } from 'vitest';
import { CANNON, type FactionId } from '@ahoy/shared';
import { createShip } from './ship.js';
import { crewShots } from './crew-gunnery.js';
import { World } from './world.js';

function vessel(id: string, faction: FactionId = 'tide_reavers') {
  const s = createShip({ id, name: id, faction, shipClass: 'storm_brig', x: 0, z: 0, heading: 0, ammo: 100, maxAmmo: 100, now: 0, npcCrew: 3 });
  s.npcAssignments = { cannons: 1, repair: 1, bail: 1, fishing: 0 };
  return s;
}

describe('NPC crew gunners', () => {
  for (const [side, x, z] of [['bow', 0, 80], ['port', 80, 0], ['starboard', -80, 0]] as const) {
    it('automatically fires the ' + side + ' battery through the world combat system', () => {
      const world = new World(() => 0.5, { onShipSunk() {} }, 0);
      world.ships.clear(); world.merchants = []; world.zones = []; world.wrecks = [];
      const gunner = vessel('gunner'), enemy = vessel('enemy', 'saltborn');
      enemy.x = x; enemy.z = z; enemy.npcAssignments.cannons = 0; enemy.npcCrew = 0;
      world.addShip(gunner); world.addShip(enemy);
      const hull = enemy.hull;
      world.step(0.05, 50);
      expect(world.events.some(e => e.e === 'cannon_fired' && e.shipId === gunner.id && e.side === side)).toBe(true);
      expect(gunner.ammo).toBeLessThan(100);
      expect(gunner.reload[side]).toBeGreaterThan(0);
      world.step(0.05, 100);
      expect(world.events.filter(e => e.e === 'cannon_fired' && e.shipId === gunner.id && e.side === side)).toHaveLength(1);
      for (let i = 0; i < 50; i++) world.step(0.05, 150 + i * 50);
      expect(enemy.hull).toBeLessThan(hull);
      expect(gunner.steer).toBe(0); expect(gunner.sail).toBe(0);
    });
  }
  it('ignores allies, sinking enemies, blocked paths and targets outside battery arcs or range', () => {
    const a = vessel('a'), b = vessel('b'); b.z = 80;
    expect(crewShots(a, [a, b])).toEqual([]);
    b.faction = 'saltborn'; b.sinking = true; expect(crewShots(a, [a, b])).toEqual([]);
    b.sinking = false; b.z = CANNON.maxRange * 2; expect(crewShots(a, [a, b])).toEqual([]);
    b.z = 80; b.x = 80; expect(crewShots(a, [a, b]).length).toBeGreaterThan(0);
    b.x = 0; const ally = vessel('ally'); ally.z = 40;
    expect(crewShots(a, [a, ally, b])).toEqual([]);
    expect(crewShots(a, [a, b]).map(s => s.side)).toEqual(['bow']);
  });
  it('respects ammo, cannon assignments, reload and sabotage', () => {
    const world = new World(() => 0.5, { onShipSunk() {} }, 0);
    const a = vessel('a'), b = vessel('b', 'saltborn'); b.z = 80;
    a.npcCrew = 0; expect(crewShots(a, [a, b])).toEqual([]);
    a.npcCrew = 3;
    a.npcAssignments.cannons = 1; a.ammo = 0; expect(crewShots(a, [a, b])).toEqual([]);
    a.ammo = 100; a.reload = {bow:3,port:3,starboard:3}; expect(crewShots(a, [a, b])).toEqual([]);
    a.reload.bow = 0;
    a.sabotage = [{ id: 'spike', shipId: a.id, strength: 1, kind: 'disable_battery', side: 'bow', remainingSec: 30, clearRemainingSec: 10 }];
    // A sabotaged battery is skipped (port/starboard are still reloading), so nothing is attempted.
    expect(crewShots(a, [a, b])).toEqual([]);
    a.reload.port = 0;
    expect(crewShots(a, [a, b]).map(s => s.side)).toEqual(['port']);
    for (const shot of crewShots(a, [a, b])) expect(world.fire(a, shot.side, shot.pitch)).toBe('fired');
    expect(a.ammo).toBeLessThan(100);
    a.sinking = true; expect(crewShots(a, [a, b])).toEqual([]);
  });
});

for (const [x, z] of [[80, 80], [-80, 60], [0, -80]]) it('NPCs acquire and hit enemies at bearing ' + x + ',' + z + ' without captain input', () => {
  const world = new World(() => 0.5, { onShipSunk() {} }, 0);
  world.ships.clear(); world.merchants = []; world.zones = []; world.wrecks = [];
  const own = vessel('own'), target = vessel('target', 'saltborn');
  own.npcCrew = 1; own.npcAssignments = { cannons:0, repair:1, bail:0, fishing:0 };
  target.npcCrew = 0; target.x = x; target.z = z;
  world.addShip(own); world.addShip(target);
  const hull = target.hull;
  for (let i=0;i<80;i++) world.step(0.05, i*50);
  expect(own.npcAssignments.cannons).toBe(1);
  expect(target.hull).toBeLessThan(hull);
  expect(own.steer).toBe(0); expect(own.sail).toBe(0);
  target.x = 1000;
  world.step(0.05, 4100);
  expect(own.npcAssignments).toEqual({cannons:0, repair:1, bail:0, fishing:0});
});
