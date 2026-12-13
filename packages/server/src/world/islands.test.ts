import { describe, expect, it } from 'vitest';
import { DIVE, ISLANDS, islandLayout, PROTOCOL_VERSION, TICK_RATE, clearOfIslands, islandById, landAt, seabedDepth, shoreRadius } from '@ahoy/shared';
import { Game } from '../game.js';
import { isDiving, swimmerTargets } from './swimmers.js';

function setup() {
  let now = 1_800_000_000_000, seed = 5;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Diver' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  send({ t: 'launch', shipClass: 'light_skiff' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
  // Keep the world quiet: no NPC trouble.
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.ships.delete(s.id);
  const err = () => [...msgs].reverse().find(m => m.t === 'error')?.message as string | undefined;
  const swim = () => game.world.swimmers.get(pid)!;
  const jump = () => { send({ t: 'jump_overboard' }); const sw = swim(); sw.state.hp = 100; return sw; };
  return { game, steps, send, pid, ship, err, swim, jump, msgs };
}

describe('islands in the world', () => {
  it('keep merchants, wrecks and extraction lights off the islands', () => {
    for (let seed = 1; seed < 6; seed++) {
      let s = seed * 7919;
      const rng = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
      const g = new Game({ rng, now: () => 1_800_000_000_000, log: () => {} });
      for (const m of g.world.merchants) expect(clearOfIslands(m.x, m.z, 30)).toBe(true);
      for (const w of g.world.wrecks) expect(clearOfIslands(w.x, w.z, 30)).toBe(true);
      for (const z of g.world.zones) expect(clearOfIslands(z.x, z.z, 30)).toBe(true);
    }
  });

  it('stop a ship at the shoreline, scrape the hull at speed and take most of its way', () => {
    const t = setup();
    const isl = ISLANDS[0];
    t.ship.x = isl.x; t.ship.z = isl.z; t.ship.speed = 14; t.ship.heading = 0;
    const hull = t.ship.hull;
    t.steps(0.2);
    expect(landAt(t.ship.x, t.ship.z)).toBeNull();
    expect(Math.hypot(t.ship.x - isl.x, t.ship.z - isl.z)).toBeGreaterThan(isl.radius * 0.7);
    expect(t.ship.hull).toBeLessThan(hull);
    expect(Math.abs(t.ship.speed)).toBeLessThan(6);
  });
});

describe('going ashore', () => {
  it('lets a swimmer walk onto the sand: no exposure damage, no shark, flagged ashore', () => {
    const t = setup();
    const isl = islandById('lone_palm')!;
    const sw = jumpTo(t, isl.x, isl.z);
    t.steps(10);
    expect(sw.ashore).toBe(true);
    expect(sw.state.hp).toBe(100);
    expect(sw.overboardSec).toBe(0);
    const pub = t.game.world.publicView().swimmers.find(s => s.playerId === t.pid)!;
    expect(pub.ashore).toBe(true);
    // In the water the same ten seconds cost health.
    const wet = jump2(t);
    t.steps(10);
    expect(wet.state.hp).toBeLessThan(100);
  });

  it('refuses to dive on dry land and in the shallows', () => {
    const t = setup();
    const isl = islandById('lone_palm')!;
    jumpTo(t, isl.x, isl.z); t.steps(0.2);
    t.send({ t: 'dive', on: true });
    expect(t.err()).toMatch(/dry land/i);
    const sw = t.swim();
    // Just off the beach, where the water is under 2.5 m.
    const sr = shoreRadius(isl, 0);
    sw.state.x = isl.x + sr * 1.03; sw.state.z = isl.z;
    expect(seabedDepth(sw.state.x, sw.state.z)).toBeLessThan(DIVE.minWater);
    t.send({ t: 'dive', on: true });
    expect(t.err()).toMatch(/shallow/i);
  });
});

function jumpTo(t: ReturnType<typeof setup>, x: number, z: number) { const sw = t.jump(); sw.state.x = x; sw.state.z = z; return sw; }
function jump2(t: ReturnType<typeof setup>) { const sw = t.swim(); sw.state.x = 0; sw.state.z = 0; sw.state.hp = 100; sw.overboardSec = 0; return sw; }

describe('diving', () => {
  const deepWater = () => { const i = islandById('lone_palm')!; return { x: i.x + shoreRadius(i, 0) * 1.7, z: i.z }; };

  it('sinks toward the seabed, spends breath, hides from cannons, and surfaces to recover', () => {
    const t = setup();
    const p = deepWater();
    const bed = seabedDepth(p.x, p.z);
    expect(bed).toBeGreaterThan(DIVE.minWater + 2);
    const sw = jumpTo(t, p.x, p.z);
    t.send({ t: 'dive', on: true });
    expect(t.err() ?? '').not.toMatch(/dive|shallow|land/i);
    t.steps(1);
    expect(sw.depth).toBeGreaterThan(1);
    t.steps(8);
    expect(isDiving(sw)).toBe(true);
    expect(sw.depth).toBeCloseTo(Math.max(0.8, bed - DIVE.hoverAboveBed), 0);
    expect(sw.breath).toBeLessThan(DIVE.maxBreath - 5);
    expect(swimmerTargets(t.game.world).some(s => s.playerId === t.pid)).toBe(false);
    const pub = t.game.world.publicView().swimmers.find(s => s.playerId === t.pid)!;
    expect(pub.diving).toBe(true);
    expect(pub.depth).toBeGreaterThan(1);
    // Surface and breathe.
    t.send({ t: 'dive', on: false });
    t.steps(6);
    expect(sw.depth).toBe(0);
    t.steps(3);
    expect(sw.breath).toBeGreaterThan(DIVE.maxBreath - 10);
  });

  it('forces a diver up when the air runs out, and hurts if they linger', () => {
    const t = setup();
    const p = deepWater();
    const sw = jumpTo(t, p.x, p.z);
    t.send({ t: 'dive', on: true });
    for (let k = 0; k < 60 && (sw.breath ?? 1) > 0.5; k++) { sw.state.hp = 100; t.steps(1); }
    expect(sw.breath).toBeLessThanOrEqual(0.5);
    t.send({ t: 'dive', on: true });
    expect(t.err()).toMatch(/breath/i);
    t.steps(6);
    expect(sw.wantDive).toBe(false);
    expect(sw.depth).toBe(0);
  });
});

describe('walking through a village', () => {
  it('stops a walker at the wall of a house', () => {
    const t = setup();
    const isl = islandById('saltborn_cay')!;
    const house = islandLayout(isl).settlements[0].buildings.find(b => b.kind === 'house')!;
    // Start 8 m in front of the door and walk straight at it.
    const sx = house.x + Math.sin(house.yaw) * 8, sz = house.z + Math.cos(house.yaw) * 8;
    const sw = jumpTo(t, sx, sz);
    t.steps(0.3);
    expect(sw.ashore).toBe(true);
    for (let k = 0; k < 120; k++) {
      sw.state.hp = 100;
      t.send({ t: 'swim', dx: -Math.sin(house.yaw), dz: -Math.cos(house.yaw) });
      t.steps(0.1);
    }
    // They reached the door but never got inside the footprint.
    const dx = sw.state.x - house.x, dz = sw.state.z - house.z;
    const v = dx * Math.sin(house.yaw) + dz * Math.cos(house.yaw), u = dx * Math.cos(house.yaw) - dz * Math.sin(house.yaw);
    expect(Math.abs(u) < house.w / 2 && Math.abs(v) < house.d / 2).toBe(false);
    expect(Math.hypot(dx, dz)).toBeLessThan(house.d / 2 + 2);
  });
});
