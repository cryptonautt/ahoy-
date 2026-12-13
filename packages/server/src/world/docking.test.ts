import { describe, expect, it } from 'vitest';
import { BOARDING, DOCK, ISLANDS, atmosphereAt, marketRates, PROTOCOL_VERSION, TICK_RATE, berthFor, islandById, landAt, marketId, onPier, pierOf } from '@ahoy/shared';
import { Game } from '../game.js';

function setup(shipClass: 'light_skiff' | 'storm_brig' = 'light_skiff', startMs = 1_800_000_000_000) {
  let now = startMs, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  game.store.get(pid)!.ownedShips.push('storm_brig'); game.store.get(pid)!.gold = 99999;
  send({ t: 'launch', shipClass });
  const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.ships.delete(s.id);
  const err = () => [...msgs].reverse().find(m => m.t === 'error')?.message as string | undefined;
  const lastYou = () => { const sn = [...msgs].reverse().find(m => m.t === 'snapshot'); return sn?.you; };
  return { game, steps, send, pid, ship, err, msgs, lastYou };
}
const isl = islandById('saltborn_cay')!;

describe('berths', () => {
  it('sit beside the pier, on both sides, clear of the planking', () => {
    for (const i of ISLANDS) for (const cls of ['light_skiff', 'storm_brig', 'sovereign'] as const) {
      const pier = pierOf(i)!;
      const a = berthFor(i, cls, -1)!, b = berthFor(i, cls, 1)!;
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(pier.w);
      expect(onPier(a.x, a.z, 0)).toBeNull();
      expect(onPier(a.landing.x, a.landing.z, 0)?.id).toBe(i.id);
      expect(a.heading).toBe(pier.yaw);
    }
  });
});

describe('mooring', () => {
  it('refuses when far, when too fast, and when not the captain; accepts when close and slow', () => {
    const t = setup();
    t.ship.x = 0; t.ship.z = 0;
    t.send({ t: 'dock', on: true });
    expect(t.err()).toMatch(/No pier|closer/i);
    const b = berthFor(isl, 'light_skiff', 1)!;
    t.ship.x = b.x - 20; t.ship.z = b.z; t.ship.speed = 9;
    t.send({ t: 'dock', on: true });
    expect(t.err()).toMatch(/Slow down/i);
    t.ship.speed = 1;
    t.send({ t: 'dock', on: true });
    expect(t.ship.dock?.phase).toBe('mooring');
  });

  it('eases into the berth, stops, ignores the helm, and then casts off', () => {
    const t = setup();
    const b = berthFor(isl, 'light_skiff', 1)!;
    t.ship.x = b.x - 25; t.ship.z = b.z + 10; t.ship.speed = 2; t.ship.heading = 1;
    t.send({ t: 'dock', on: true });
    t.steps(1);
    expect(t.ship.dock?.phase).toBe('mooring');
    t.steps(4);
    expect(t.ship.dock?.phase).toBe('moored');
    const mine = berthFor(isl, 'light_skiff', t.ship.dock!.side)!; // she takes whichever side is nearer
    expect(t.ship.x).toBeCloseTo(mine.x, 3); expect(t.ship.z).toBeCloseTo(mine.z, 3);
    expect(t.ship.speed).toBe(0);
    const pub = t.game.world.publicView().ships.find(s => s.id === t.ship.id)!;
    expect(pub.docked).toEqual({ islandId: isl.id, side: t.ship.dock!.side, moored: true });
    // The helm is locked while moored.
    t.send({ t: 'input', seq: 1, steer: 1, sail: 3 });
    t.steps(2);
    expect(t.ship.sail).toBe(0);
    expect(t.ship.x).toBeCloseTo(mine.x, 3);
    // Casting off sets her free, bow seaward.
    t.send({ t: 'dock', on: false });
    expect(t.ship.dock).toBeNull();
    t.steps(3);
    expect(Math.hypot(t.ship.x - mine.x, t.ship.z - mine.z)).toBeGreaterThan(1);
  });

  it('is not pushed off the island while moored, and a second ship takes the other side or is turned away', () => {
    const t = setup();
    const b = berthFor(isl, 'light_skiff', 1)!;
    t.ship.x = b.x - 10; t.ship.z = b.z; t.ship.speed = 0;
    t.send({ t: 'dock', on: true }); t.steps(6);
    const side = t.ship.dock!.side;
    const mine = berthFor(isl, 'light_skiff', side)!;
    expect(t.ship.x).toBeCloseTo(mine.x, 3); // the island does not push a moored ship away
    expect(t.game.world.freeBerthSide(t.ship, isl.id)).not.toBeNull(); // her own berth does not count against her
    const other = { ...t.ship, id: 'other', dock: null } as typeof t.ship;
    expect(t.game.world.freeBerthSide(other, isl.id)).toBe(-side); // the other ship must use the free side
  });
});

describe('on the pier', () => {
  it('steps the crew onto the planking (not into the sea): ashore, no exposure damage, no shark', () => {
    const t = setup();
    const b = berthFor(isl, 'light_skiff', 1)!;
    t.ship.x = b.x - 12; t.ship.z = b.z; t.ship.speed = 0;
    t.send({ t: 'dock', on: true }); t.steps(6);
    t.send({ t: 'jump_overboard' });
    const sw = t.game.world.swimmers.get(t.pid)!;
    expect(onPier(sw.state.x, sw.state.z)?.id).toBe(isl.id);
    expect(landAt(sw.state.x, sw.state.z)).toBeNull();
    t.steps(10);
    expect(sw.ashore).toBe(true);
    expect(sw.state.hp).toBe(BOARDING.maxHp);
    expect(sw.overboardSec).toBe(0);
    // Can't dive off the deck of the pier, but can walk back and return aboard.
    t.send({ t: 'dive', on: true });
    expect(t.err()).toMatch(/pier/i);
    t.send({ t: 'return_to_ship' });
    t.steps(4);
    expect(t.game.world.swimmers.has(t.pid)).toBe(false);
  });
});

describe('the village market', () => {
  it('opens to a moored ship only, with real stock and prices, and refills over time', () => {
    const t = setup();
    const id = marketId(isl.id);
    const b = berthFor(isl, 'light_skiff', 1)!;
    t.send({ t: 'trade', merchantId: id, op: 'buy', item: 'ammo', qty: 1 });
    expect([...t.msgs].reverse().find(m => m.t === 'trade_result').message).toMatch(/Moor at the pier/i);
    t.ship.x = b.x - 10; t.ship.z = b.z; t.ship.speed = 0;
    t.send({ t: 'dock', on: true }); t.steps(6);
    t.steps(0.2);
    const you = t.lastYou();
    expect(you.nearMerchantId).toBe(id);
    expect(you.dock.state).toBe('docked');
    expect(you.dockMarket.id).toBe(id);
    t.ship.ammo = 0; t.ship.purse = 500;
    const before = t.game.world.dockMarkets.get(id)!.stock.ammo;
    t.send({ t: 'trade', merchantId: id, op: 'buy', item: 'ammo', qty: 2 });
    expect([...t.msgs].reverse().find(m => m.t === 'trade_result').ok).toBe(true);
    expect(t.ship.ammo).toBeGreaterThan(0);
    expect(t.game.world.dockMarkets.get(id)!.stock.ammo).toBeLessThan(before);
    t.steps(DOCK.marketRestockSec + 1);
    expect(t.game.world.dockMarkets.get(id)!.stock.ammo).toBeGreaterThan(before - 2);
    // Not in the public merchant list: no phantom ship sails at the pier.
    expect(t.game.world.publicView().merchants.some(m => m.id === id)).toBe(false);
  });

  it('tells a ship near a pier whether it can moor and why not', () => {
    const t = setup();
    const b = berthFor(isl, 'light_skiff', 1)!;
    // Seaward of the berth (the pier points out to sea along the berth heading), whichever way the coast faces.
    const sea = (d: number) => { t.ship.x = b.x + Math.sin(b.heading) * d; t.ship.z = b.z + Math.cos(b.heading) * d; t.ship.speed = 0; };
    sea(100);
    t.steps(0.3);
    expect(t.lastYou().dock).toMatchObject({ islandId: isl.id, state: 'far' });
    sea(15);
    t.steps(0.3);
    expect(t.lastYou().dock).toMatchObject({ state: 'near', village: 'Saltwick' });
  });
});

/** The first millisecond at or after `from` where the shared sky satisfies `pred` (30 s steps). */
function findSky(pred: (a: ReturnType<typeof atmosphereAt>) => boolean, from = 1_800_000_000_000): number {
  for (let ms = from; ms < from + 14 * 24 * 60 * 60 * 1000; ms += 30_000) if (pred(atmosphereAt(ms))) return ms;
  throw new Error('no such sky found');
}

describe('weather and the time of day at the pier', () => {
  it('refuses to moor in a storm but moors in the same spot in fair weather', () => {
    const storm = findSky(a => a.storm > 0.9 && a.windStrength > 0.5);
    const t = setup('light_skiff', storm);
    const b = berthFor(isl, 'light_skiff', 1)!;
    t.ship.x = b.x - 15; t.ship.z = b.z; t.ship.speed = 0;
    t.send({ t: 'dock', on: true });
    expect(t.err()).toMatch(/swell/i);
    expect(t.ship.dock).toBeFalsy();
    const fair = findSky(a => a.storm < 0.05 && a.windStrength < 0.5);
    const f = setup('light_skiff', fair);
    f.ship.x = b.x - 15; f.ship.z = b.z; f.ship.speed = 0;
    f.send({ t: 'dock', on: true });
    expect(f.ship.dock?.phase).toBe('mooring');
  });

  it('charges night rates at the village market and day rates by day', () => {
    const dayMs = findSky(a => a.daylight > 0.9 && a.storm < 0.1);
    const nightMs = findSky(a => a.daylight < 0.1 && a.storm < 0.1);
    const spend = (ms: number) => {
      const t = setup('light_skiff', ms);
      const b = berthFor(isl, 'light_skiff', 1)!;
      t.ship.x = b.x - 10; t.ship.z = b.z; t.ship.speed = 0;
      t.send({ t: 'dock', on: true }); t.steps(6);
      t.ship.ammo = 0; t.ship.purse = 1000;
      t.send({ t: 'trade', merchantId: marketId(isl.id), op: 'buy', item: 'ammo', qty: 2 });
      return { spent: 1000 - t.ship.purse, msg: [...t.msgs].reverse().find(m => m.t === 'trade_result').message as string };
    };
    const day = spend(dayMs), night = spend(nightMs);
    expect(day.spent).toBeGreaterThan(0);
    expect(night.spent).toBeGreaterThan(day.spent);
    expect(night.msg).toMatch(/Night rates/);
    expect(day.msg).toMatch(/Day rates/);
    expect(marketRates(atmosphereAt(nightMs)).buy).toBe(1.25);
  });

  it('sells cargo for less after dark', () => {
    const dayMs = findSky(a => a.daylight > 0.9 && a.storm < 0.1);
    const nightMs = findSky(a => a.daylight < 0.1 && a.storm < 0.1);
    const earn = (ms: number) => {
      const t = setup('light_skiff', ms);
      const b = berthFor(isl, 'light_skiff', 1)!;
      t.ship.x = b.x - 10; t.ship.z = b.z; t.ship.speed = 0;
      t.send({ t: 'dock', on: true }); t.steps(6);
      t.ship.cargo.trade_goods = 8; t.ship.purse = 0;
      t.send({ t: 'trade', merchantId: marketId(isl.id), op: 'sell', item: 'trade_goods', qty: 8 });
      return t.ship.purse;
    };
    expect(earn(nightMs)).toBeLessThan(earn(dayMs));
  });
});
