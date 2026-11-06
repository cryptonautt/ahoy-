// Spec §4 (NPC auto-shooting toggle): ServerShip.autoFire gates crewShots; any crew member aboard flips it with
// set_auto_fire; it is public (ShipPublic.autoFire), announced to the crew, persisted, and never blocks manual fire.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  AMMO_RACK, PROTOCOL_VERSION, TICK_RATE, type FactionId, type ServerMessage, type SnapshotMessage,
} from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';
import { createShip, normalizeShip, toPublic, type ServerShip } from './world/ship.js';
import { crewShots } from './world/crew-gunnery.js';
import { World } from './world/world.js';

afterEach(() => { AMMO_RACK.enabled = false; });

function vessel(id: string, faction: FactionId = 'tide_reavers'): ServerShip {
  const s = createShip({ id, name: id, faction, shipClass: 'storm_brig', x: 0, z: 0, heading: 0, ammo: 100, maxAmmo: 100, now: 0, npcCrew: 3 });
  s.npcAssignments = { cannons: 1, repair: 1, bail: 1, fishing: 0 };
  return s;
}

function bareWorld(): World {
  const world = new World(() => 0.5, { onShipSunk() {} }, 0);
  world.ships.clear(); world.merchants = []; world.zones = []; world.wrecks = [];
  return world;
}

const fired = (world: World, shipId: string) => world.events.filter(e => e.e === 'cannon_fired' && e.shipId === shipId).length;

function setup(dataDir?: string) {
  let now = 1_800_000_000_000, seed = 7;
  const lcg = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng: lcg, log: () => {}, ...(dataDir ? { dataDir } : {}) });
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.removeShip(s);
  game.world.merchants = []; game.world.wrecks = []; game.world.zones = [];
  const step = (sec: number) => { for (let i = 0; i < Math.round(sec * TICK_RATE); i++) { now += 1000 / TICK_RATE; game.step(); } };
  return { game, step };
}

function player(game: Game, name: string, faction: FactionId = 'saltborn') {
  const messages: ServerMessage[] = [];
  const conn = game.connect(m => messages.push(structuredClone(m)));
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name });
  const id = conn.playerId!;
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'choose_faction', faction });
  const snap = () => [...messages].reverse().find(m => m.t === 'snapshot') as SnapshotMessage | undefined;
  const chats = () => messages.filter((m): m is Extract<ServerMessage, { t: 'chat' }> => m.t === 'chat').map(m => m.text);
  const errors = () => messages.filter((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error').map(m => m.message);
  return { id, conn, messages, send, snap, chats, errors, profile: game.players.get(id)!.profile };
}

/** A captain with 2 NPC sailors (one at the guns) on a brig, and an unmanned enemy hull dead ahead in range. */
function voyage(opts: { dataDir?: string; hands?: number } = {}) {
  const env = setup(opts.dataDir);
  const cap = player(env.game, 'Captain');
  if (!cap.profile.ownedShips.includes('storm_brig')) cap.profile.ownedShips.push('storm_brig');
  cap.profile.gold = 10_000;
  cap.send({ t: 'launch', shipClass: 'storm_brig', npcCrew: 2 });
  const ship = env.game.shipOf(env.game.players.get(cap.id)!)!;
  Object.assign(ship, { x: 0, z: 0, heading: 0, sail: 0, speed: 0 });
  ship.npcAssignments = { cannons: 1, repair: 1, bail: 0, fishing: 0 };
  const hands = Array.from({ length: opts.hands ?? 0 }, (_, i) => { const p = player(env.game, `Hand${i}`); p.send({ t: 'join_crew', shipId: ship.id }); return p; });
  const enemy = vessel('enemy', 'tide_reavers');
  enemy.npcCrew = 0; enemy.npcAssignments = { cannons: 0, repair: 0, bail: 0, fishing: 0 };
  enemy.x = 0; enemy.z = 80;
  env.game.world.addShip(enemy);
  const pubOf = (p: { snap(): SnapshotMessage | undefined }) => p.snap()?.ships.find(s => s.id === ship.id);
  return { ...env, cap, hands, ship, enemy, pubOf };
}

describe('auto-fire flag on the ship', () => {
  it('defaults ON, is public for player ships only, and migrates old saves to ON', () => {
    const s = vessel('a');
    expect(s.autoFire).toBe(true);
    expect(toPublic(s).autoFire).toBe(true);
    s.autoFire = false;
    expect(toPublic(s).autoFire).toBe(false);
    const npc = createShip({ id: 'n', name: 'n', faction: 'npc', shipClass: 'storm_brig', x: 0, z: 0, heading: 0, ammo: 10, maxAmmo: 10, now: 0 });
    expect('autoFire' in toPublic(npc)).toBe(false);
    const legacy = vessel('old') as Partial<ServerShip>;
    delete legacy.autoFire;
    expect(normalizeShip(legacy as ServerShip).autoFire).toBe(true);
    const off = vessel('off'); off.autoFire = false;
    expect(normalizeShip(off).autoFire).toBe(false);
  });

  it('validates set_auto_fire as a boolean', () => {
    expect(validate({ t: 'set_auto_fire', on: false })).toEqual({ ok: true, msg: { t: 'set_auto_fire', on: false } });
    expect(validate({ t: 'set_auto_fire', on: true })).toEqual({ ok: true, msg: { t: 'set_auto_fire', on: true } });
    for (const on of [1, 'false', null, undefined]) expect(validate({ t: 'set_auto_fire', on }).ok).toBe(false);
  });
});

describe('crew gunnery with the toggle', () => {
  it('OFF: no crew shots at a valid target in range; borrowed sailors go back, assigned gunners stay', () => {
    const a = vessel('a'), b = vessel('b', 'saltborn'); b.z = 80;
    expect(crewShots(a, [a, b]).length).toBeGreaterThan(0);
    a.autoFire = false;
    expect(crewShots(a, [a, b])).toEqual([]);
    expect(a.npcAssignments.cannons).toBe(1); // the player's gunner is kept at the guns

    // A borrowed sailor (none at the guns, enemy visible) is returned to their duty when auto-fire goes OFF.
    const c = vessel('c'); c.npcAssignments = { cannons: 0, repair: 1, bail: 1, fishing: 0 };
    expect(crewShots(c, [c, b]).length).toBeGreaterThan(0);
    expect(c.npcAssignments.cannons).toBe(1);
    c.autoFire = false;
    expect(crewShots(c, [c, b])).toEqual([]);
    expect(c.npcAssignments).toEqual({ cannons: 0, repair: 1, bail: 1, fishing: 0 });
    // …and OFF never borrows one in the first place.
    expect(crewShots(c, [c, b])).toEqual([]);
    expect(c.npcAssignments.cannons).toBe(0);

    const world = bareWorld();
    const d = vessel('d'), e = vessel('e', 'saltborn'); e.z = 80; e.npcCrew = 0; e.npcAssignments.cannons = 0;
    d.autoFire = false;
    world.addShip(d); world.addShip(e);
    for (let i = 0; i < 100; i++) world.step(0.05, i * 50);
    expect(fired(world, d.id)).toBe(0);
    expect(d.ammo).toBe(100);
  });

  it('ON: fires only with a valid target in range, rounds aboard, off cooldown and a clear line', () => {
    const a = vessel('a'), b = vessel('b', 'saltborn'); b.z = 80;
    expect(crewShots(a, [a, b]).map(s => s.side)).toEqual(['bow']);
    b.z = 400; expect(crewShots(a, [a, b])).toEqual([]);                          // out of range
    b.z = 80; a.ammo = 0; expect(crewShots(a, [a, b])).toEqual([]);              // no rounds
    a.ammo = 100; a.reload = { bow: 2, port: 2, starboard: 2 };
    expect(crewShots(a, [a, b])).toEqual([]);                                     // all batteries reloading
    a.reload = { bow: 0, port: 0, starboard: 0 };
    const wall = vessel('wall', 'saltborn'); wall.z = 40;                         // a hull in the way (enemy too)
    expect(crewShots(a, [a, wall, b]).every(s => s.side === 'bow')).toBe(true);  // shoots the nearer, visible one
    wall.faction = 'tide_reavers';                                                 // an ally in the way
    expect(crewShots(a, [a, wall, b])).toEqual([]);
  });

  it('respects the ready rack (AMMO_RACK on): no volley the rack cannot fill', () => {
    AMMO_RACK.enabled = true;
    const a = vessel('a'), b = vessel('b', 'saltborn'); b.z = 80;
    a.rack = 0; a.ammo = 100;
    expect(crewShots(a, [a, b])).toEqual([]);
    a.rack = 20;
    const shots = crewShots(a, [a, b]);
    expect(shots.map(s => s.side)).toEqual(['bow']);
    const world = bareWorld();
    expect(world.fire(a, 'bow', shots[0].pitch, null, shots[0].yaw)).toBe('fired');
  });
});

describe('set_auto_fire over the wire', () => {
  it('turning OFF mid-combat stops NPC fire on the next tick; ON resumes it', () => {
    const v = voyage();
    const start = v.ship.ammo;
    v.step(1);
    expect(v.ship.ammo).toBeLessThan(start); // the NPC gunner opened fire on its own
    v.cap.send({ t: 'set_auto_fire', on: false });
    expect(v.ship.autoFire).toBe(false);
    const ammo = v.ship.ammo;
    v.step(10); // longer than every reload
    expect(v.ship.ammo).toBe(ammo);
    expect(v.ship.npcAssignments.cannons).toBe(1);
    v.cap.send({ t: 'set_auto_fire', on: true });
    v.step(1);
    expect(v.ship.ammo).toBeLessThan(ammo);
  });

  it('OFF never blocks a player firing manually', () => {
    const v = voyage();
    v.cap.send({ t: 'set_auto_fire', on: false });
    v.step(0.2);
    const ammo = v.ship.ammo;
    v.cap.send({ t: 'fire', side: 'bow' });
    expect(v.ship.ammo).toBeLessThan(ammo);
    expect(v.ship.reload.bow).toBeGreaterThan(0);
    expect(v.cap.errors()).toEqual([]);
  });

  it('any crewmate aboard may toggle; every crew member sees the same state and the notice', () => {
    const v = voyage({ hands: 1 });
    const hand = v.hands[0];
    expect(v.ship.crew.map(c => c.playerId)).toContain(hand.id);
    v.step(0.2);
    expect(v.pubOf(v.cap)?.autoFire).toBe(true);
    expect(v.pubOf(hand)?.autoFire).toBe(true);
    hand.send({ t: 'set_auto_fire', on: false });
    v.step(0.2);
    expect(v.pubOf(v.cap)?.autoFire).toBe(false);
    expect(v.pubOf(hand)?.autoFire).toBe(false);
    for (const p of [v.cap, hand]) expect(p.chats()).toContain('Auto-fire OFF (by Hand0)');
    // Setting the same value again is a silent no-op.
    hand.send({ t: 'set_auto_fire', on: false });
    expect(v.cap.chats().filter(t => t.startsWith('Auto-fire')).length).toBe(1);
    v.cap.send({ t: 'set_auto_fire', on: true });
    v.step(0.2);
    expect(v.pubOf(hand)?.autoFire).toBe(true);
    expect(hand.chats()).toContain('Auto-fire ON (by Captain)');
  });

  it('refuses a crewmate in the water', () => {
    const v = voyage();
    v.cap.send({ t: 'jump_overboard' });
    v.cap.send({ t: 'set_auto_fire', on: false });
    expect(v.ship.autoFire).toBe(true);
    expect(v.cap.errors().at(-1)).toMatch(/in the water/);
  });

  it('re-assigning the NPC crew keeps the captain\'s gunners even after a borrow', () => {
    const v = voyage();
    v.ship.npcAssignments = { cannons: 0, repair: 2, bail: 0, fishing: 0 };
    v.step(0.2);
    expect(v.ship.npcAssignments.cannons).toBe(1); // borrowed from repair for the fight
    v.cap.send({ t: 'assign_npc', station: 'cannons', count: 1 });
    v.cap.send({ t: 'set_auto_fire', on: false });
    v.step(0.5);
    expect(v.ship.npcAssignments.cannons).toBe(1); // now the captain's order, not handed back
  });

  it('an order to an unrelated station still lets OFF return a borrowed sailor', () => {
    const v = voyage();
    v.ship.npcAssignments = { cannons: 0, repair: 2, bail: 0, fishing: 0 };
    v.step(0.2);
    expect(v.ship.npcAssignments).toEqual({ cannons: 1, repair: 1, bail: 0, fishing: 0 }); // borrowed from repair
    v.cap.send({ t: 'assign_npc', station: 'fishing', count: 0 });
    v.cap.send({ t: 'set_auto_fire', on: false });
    v.step(0.5);
    expect(v.ship.npcAssignments).toEqual({ cannons: 0, repair: 2, bail: 0, fishing: 0 });
  });

  it('persists through a server restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahoy-autofire-test-'));
    try {
      const v = voyage({ dataDir: dir });
      v.cap.send({ t: 'set_auto_fire', on: false });
      v.game.saveState();
      const restored = new Game({ dataDir: dir, log: () => {} });
      const ship = restored.world.ships.get(v.ship.id)!;
      expect(ship.autoFire).toBe(false);
      expect(restored.world.publicView().ships.find(s => s.id === ship.id)?.autoFire).toBe(false);
    } finally { if (dirname(dir) !== tmpdir()) throw new Error('Unexpected temp path'); rmSync(dir, { recursive: true, force: true }); }
  });
});
