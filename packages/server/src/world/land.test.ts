import { describe, expect, it } from 'vitest';
import { BOARDING, ISLANDS, LAND, PROTOCOL_VERSION, STAMINA, TICK_RATE, berthFor, islandById, landAt, standable } from '@ahoy/shared';
import { Game } from '../game.js';
import { swimmerPublic } from './swimmers.js';

function setup() {
  let now = 1_800_000_000_000, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  game.store.get(pid)!.gold = 99999;
  send({ t: 'launch', shipClass: 'light_skiff' });
  const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.ships.delete(s.id);
  const err = () => [...msgs].reverse().find(m => m.t === 'error')?.message as string | undefined;
  return { game, steps, send, pid, ship, err, msgs, swim: () => game.world.swimmers.get(pid) };
}

/** A water point `gap` m outside the shoreline of island `i` along `angle`. */
function offshore(i: number, angle: number, gap: number) {
  const d = ISLANDS[i]; let r = 5;
  while (landAt(d.x + Math.sin(angle) * r, d.z + Math.cos(angle) * r) || r < 5) r += 0.5;
  r += gap;
  return { x: d.x + Math.sin(angle) * r, z: d.z + Math.cos(angle) * r };
}
function shoreShip(t: ReturnType<typeof setup>) {
  for (let i = 0; i < ISLANDS.length; i++) for (const a of [0.3, 1.7, 3.1, 4.6]) {
    const p = offshore(i, a, 8);
    t.ship.x = p.x; t.ship.z = p.z; t.ship.speed = 0;
    t.send({ t: 'disembark' });
    if (t.swim()) return { i, a };
  }
  return null;
}

describe('disembark', () => {
  it('refuses in open water with a reason, and leaves you aboard', () => {
    const t = setup();
    t.ship.x = 1400; t.ship.z = 1400; t.ship.speed = 0;
    t.send({ t: 'disembark' });
    expect(t.err()).toMatch(/No land within reach/);
    expect(t.swim()).toBeUndefined();
  });
  it('refuses when the ship is moving too fast', () => {
    const t = setup();
    const p = offshore(0, 1.7, 8); t.ship.x = p.x; t.ship.z = p.z; t.ship.speed = 8;
    t.send({ t: 'disembark' });
    expect(t.err()).toMatch(/Slow the ship/);
    expect(t.swim()).toBeUndefined();
  });
  it('puts you on a standable spot ashore, on foot, with no exposure damage', () => {
    const t = setup();
    expect(shoreShip(t)).not.toBeNull();
    const sw = t.swim()!;
    expect(standable(sw.state.x, sw.state.z).ok).toBe(true);
    sw.state.hp = BOARDING.maxHp;
    t.steps(1);
    expect(t.swim()!.ashore).toBe(true);
    expect(t.swim()!.state.hp).toBe(BOARDING.maxHp);
  });
  it('a second disembark while ashore is refused (no duplicate body)', () => {
    const t = setup();
    shoreShip(t);
    t.send({ t: 'disembark' });
    expect(t.game.world.swimmers.size).toBe(1);
  });
  it('moored: uses the pier landing like before', () => {
    const t = setup();
    const isl = islandById('saltborn_cay')!;
    const b = berthFor(isl, 'light_skiff', 1)!;
    t.ship.x = b.x - 20; t.ship.z = b.z; t.ship.speed = 1;
    t.send({ t: 'dock', on: true }); t.steps(6);
    expect(t.ship.dock?.phase).toBe('moored');
    t.send({ t: 'disembark' });
    const sw = t.swim()!;
    expect(Math.hypot(sw.state.x - b.landing.x, sw.state.z - b.landing.z)).toBeLessThan(0.01);
  });
});

describe('ship continuity (spec 6.4)', () => {
  it('a ship left at the shore with nobody aboard furls its sail and stays put', () => {
    const t = setup();
    const p = offshore(0, 1.7, 8);
    t.ship.x = p.x; t.ship.z = p.z; t.ship.speed = 1.5; t.ship.sail = 3;
    t.send({ t: 'disembark' });
    expect(t.swim()).toBeDefined();
    expect(t.ship.sail).toBe(0);
    t.steps(30);
    expect(Math.hypot(t.ship.x - p.x, t.ship.z - p.z)).toBeLessThan(15);
    expect(t.game.world.ships.has(t.ship.id)).toBe(true);
    expect(t.ship.sinking).toBe(false);
  });
  it('does not splash when stepping onto dry land', () => {
    const t = setup();
    const p = offshore(0, 1.7, 8);
    t.ship.x = p.x; t.ship.z = p.z;
    const seen: string[] = [];
    const orig = t.game.world.emit.bind(t.game.world);
    t.game.world.emit = ((e: any) => { seen.push(e.e); return orig(e); }) as any;
    t.send({ t: 'disembark' });
    const sw = t.swim()!;
    if (landAt(sw.state.x, sw.state.z)) expect(seen).not.toContain('jumped');
  });
});

describe('reboard', () => {
  it('refuses from deep water even beside the hull (must swim back), and a refusal leaves you where you were', () => {
    const t = setup();
    t.ship.x = 1400; t.ship.z = 1400; t.ship.speed = 0;
    t.send({ t: 'jump_overboard' });
    const sw = t.swim()!;
    const before = { x: sw.state.x, z: sw.state.z };
    t.send({ t: 'reboard' });
    expect(t.err()).toMatch(/shore first/);
    expect(t.swim()).toBeDefined();
    expect(t.swim()!.state.x).toBe(before.x);
  });
  it('refuses when not ashore, refuses when far, works near the hull; ship and crew intact', () => {
    const t = setup();
    t.send({ t: 'reboard' });
    expect(t.err()).toBeDefined();
    shoreShip(t);
    const sw = t.swim()!;
    const hullHp = t.ship.hull;
    sw.state.x = t.ship.x + 200; sw.state.z = t.ship.z + 200;
    t.send({ t: 'reboard' });
    expect(t.err()).toMatch(/too far|shore first/);
    expect(t.swim()).toBeDefined();
    sw.state.x = t.ship.x + 3; sw.state.z = t.ship.z;
    t.send({ t: 'reboard' });
    expect(t.swim()).toBeUndefined();
    expect(t.ship.hull).toBe(hullHp);
    expect(t.ship.crew.some(c => c.playerId === t.pid)).toBe(true);
    t.steps(1);
    expect(t.game.world.swimmers.size).toBe(0);
  });
});

describe('sprint', () => {
  it('is faster than walking ashore and ignored in the water', () => {
    const t = setup();
    shoreShip(t);
    const sw = t.swim()!; sw.state.hp = BOARDING.maxHp;
    const run = (sprint: boolean) => {
      const q = t.swim()!; q.state.hp = BOARDING.maxHp;
      t.send({ t: 'sprint', on: sprint });
      const x0 = q.state.x, z0 = q.state.z;
      t.send({ t: 'swim', dx: 0, dz: 0 });
      // Walk toward the island centre.
      const d = ISLANDS.find(i => Math.hypot(i.x - q.state.x, i.z - q.state.z) < 400)!;
      const dx = d.x - q.state.x, dz = d.z - q.state.z, len = Math.hypot(dx, dz);
      t.send({ t: 'swim', dx: dx / len, dz: dz / len });
      t.steps(0.5);
      return Math.hypot(q.state.x - x0, q.state.z - z0);
    };
    t.steps(0.2);
    const walk = run(false), fast = run(true);
    expect(fast).toBeGreaterThan(walk * 1.2);
    expect(LAND.sprintSpeed).toBeGreaterThan(LAND.walkSpeed);
  });
  it('running does not tire you: stamina stays full after a long sprint and nobody is winded', () => {
    const t = setup();
    shoreShip(t);
    const sw = t.swim()!; sw.state.hp = BOARDING.maxHp;
    t.steps(0.2);
    t.send({ t: 'sprint', on: true });
    const d = ISLANDS.find(i => Math.hypot(i.x - sw.state.x, i.z - sw.state.z) < 400)!;
    const dx = d.x - sw.state.x, dz = d.z - sw.state.z, len = Math.hypot(dx, dz);
    t.send({ t: 'swim', dx: dx / len, dz: dz / len });
    t.steps(2); sw.state.hp = BOARDING.maxHp;
    expect(swimmerPublic(sw).stamina).toBe(1);
    expect(swimmerPublic(sw).winded).toBeUndefined();
  });
  it('with a drain set: drains stamina, goes winded at 0 (forced to walk, key ignored), and reports both in the snapshot', () => {
    const saved = { drainPerSec: STAMINA.drainPerSec, uphillDrain: STAMINA.uphillDrain };
    Object.assign(STAMINA, { drainPerSec: 18, uphillDrain: 1.5 });
    try { drainScenario(); } finally { Object.assign(STAMINA, saved); }
  });
  function drainScenario(): void {
    const t = setup();
    shoreShip(t);
    const sw = t.swim()!; sw.state.hp = BOARDING.maxHp;
    t.steps(0.2);
    expect(swimmerPublic(sw).stamina).toBe(1);
    t.send({ t: 'sprint', on: true });
    const d = ISLANDS.find(i => Math.hypot(i.x - sw.state.x, i.z - sw.state.z) < 400)!;
    const dx = d.x - sw.state.x, dz = d.z - sw.state.z, len = Math.hypot(dx, dz);
    t.send({ t: 'swim', dx: dx / len, dz: dz / len });
    t.steps(2); sw.state.hp = BOARDING.maxHp;
    expect(swimmerPublic(sw).stamina!).toBeLessThan(0.7);
    expect(swimmerPublic(sw).winded).toBeUndefined();
    // Terrain decides how fast it drains (uphill is dearer), so put the walker on its last breath.
    sw.walker!.stamina = 2; sw.walker!.winded = false;
    t.steps(0.5); sw.state.hp = BOARDING.maxHp;
    expect(swimmerPublic(sw).winded).toBe(true);
    t.steps(0.4); sw.state.hp = BOARDING.maxHp;      // slowing from a sprint is eased, not instant
    expect(sw.walker!.speed).toBeLessThanOrEqual(LAND.walkSpeed + 1e-6);
    t.steps(0.3);
    expect(sw.walker!.speed).toBeLessThanOrEqual(LAND.walkSpeed + 1e-6); // the held key is ignored
    sw.walker!.stamina = 30;
    t.steps(0.1); sw.state.hp = BOARDING.maxHp;
    expect(sw.walker!.winded).toBe(false); // recovered past 25
  }
  it('rejects a malformed sprint message', () => {
    const t = setup();
    t.send({ t: 'sprint', on: 'yes' });
    expect(t.err()).toBeDefined();
  });
});
