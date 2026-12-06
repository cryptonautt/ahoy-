// Spec §2 — hull repairs with merchant materials (world/hull-repair.ts, voyage.ts repair_hull, merchant repair kits).
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOCOL_VERSION, REPAIR, TICK_RATE, type FactionId, type ServerMessage, type ShipClassId } from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';
import { normalizeShip, type ServerShip } from './world/ship.js';
import { repairSpeedup } from './world/hull-repair.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function setup(dataDir?: string) {
  let now = 1_800_000_000_000, seed = 7;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {}, dataDir });
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.removeShip(s);
  const step = (sec: number) => { for (let i = 0; i < Math.round(sec * TICK_RATE); i++) { now += 1000 / TICK_RATE; game.step(); } };
  return { game, step };
}

function client(game: Game, name: string, faction: FactionId = 'saltborn', resume?: string) {
  const messages: ServerMessage[] = [];
  const conn = game.connect(m => messages.push(structuredClone(m)));
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name, token: resume });
  const id = conn.playerId!;
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'choose_faction', faction });
  const errors = () => messages.filter((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error').map(m => m.message);
  const chats = () => messages.filter((m): m is Extract<ServerMessage, { t: 'chat' }> => m.t === 'chat' && m.from === 'Ship').map(m => m.text);
  const token = (messages.find(m => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>).token;
  return { id, send, messages, errors, chats, token, player: () => game.players.get(id)! };
}

function voyage(opts: { shipClass?: ShipClassId; npcCrew?: number; dataDir?: string } = {}) {
  const env = setup(opts.dataDir);
  const cap = client(env.game, 'Captain');
  const shipClass = opts.shipClass ?? 'light_skiff';
  const prof = cap.player().profile;
  if (!prof.ownedShips.includes(shipClass)) prof.ownedShips.push(shipClass);
  prof.gold = 10_000;
  cap.send({ t: 'launch', shipClass, npcCrew: opts.npcCrew ?? 0 });
  const ship = env.game.shipOf(cap.player())!;
  Object.assign(ship, { x: 0, z: 0, heading: 0, sail: 0, speed: 0 });
  ship.npcAssignments = { cannons: 0, repair: 0, bail: 0, fishing: 0 };
  env.step(0.05);
  return { ...env, cap, ship };
}

/** A cannonball that lands on the ship next tick. */
function shoot(game: Game, ship: ServerShip, damage: number) {
  game.world.projectiles.push({ id: 9000 + game.world.projectiles.length, x: ship.x, y: 1, z: ship.z, vx: 0, vy: 0, vz: 0,
    ownerId: 'enemy', ownerFaction: 'ember_fleet', firedBy: null, traveled: 0, maxRange: 260, damage });
}

const amount = (ship: ServerShip, kind: 'patch' | 'overhaul') => Math.round(REPAIR[kind].hullFrac * ship.maxHull);

describe('spec §2 hull repair', () => {
  it('validates repair_hull and rejects unknown kinds (REPAIR tuning keys are not kinds)', () => {
    expect(validate({ t: 'repair_hull', kind: 'patch' })).toEqual({ ok: true, msg: { t: 'repair_hull', kind: 'patch' } });
    expect(validate({ t: 'repair_hull', kind: 'overhaul' }).ok).toBe(true);
    for (const kind of ['crewSpeedup', 'criticalFrac', 'full', undefined, 3]) expect(validate({ t: 'repair_hull', kind }).ok).toBe(false);
  });

  it('a patch consumes its materials up front and restores a fixed, partial amount on completion', () => {
    const v = voyage();
    v.ship.cargo.materials = 5; v.ship.hull = v.ship.maxHull * 0.5;
    const before = v.ship.hull;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    expect(v.cap.errors()).toEqual([]);
    expect(v.ship.cargo.materials).toBe(5 - REPAIR.patch.materials);
    expect(v.ship.hull).toBe(before); // nothing yet: it is channelled
    const you = v.game.world.youState(v.cap.id)!.ship;
    expect(you.repairing).toMatchObject({ kind: 'patch', hull: amount(v.ship, 'patch') });
    expect(you.repairing!.endsIn).toBeCloseTo(REPAIR.patch.seconds, 1);
    expect(v.cap.chats().some(t => /started a patch/.test(t))).toBe(true);
    v.step(REPAIR.patch.seconds - 0.5);
    expect(v.ship.hull).toBe(before);
    v.step(0.6);
    expect(v.ship.hull).toBeCloseTo(before + amount(v.ship, 'patch'), 5);
    expect(v.ship.hull).toBeLessThan(v.ship.maxHull); // not a full heal
    expect(v.ship.repairing).toBeNull();
    expect(v.game.world.youState(v.cap.id)!.ship.repairing).toBeNull();
    expect(v.cap.chats().some(t => /Patch complete: hull \+\d+/.test(t))).toBe(true);
  });

  it('caps the restore at max hull', () => {
    const v = voyage();
    v.ship.cargo.materials = 3; v.ship.hull = v.ship.maxHull - 2;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    v.step(REPAIR.patch.seconds + 0.2);
    expect(v.ship.hull).toBe(v.ship.maxHull);
  });

  it('an overhaul spends materials and a kit, restores more and seals the worst hole', () => {
    const v = voyage();
    v.ship.cargo.materials = 2; v.ship.repairKits = 1; v.ship.hull = v.ship.maxHull * 0.4;
    v.ship.holes = [{ id: 1, severity: 0.2, side: 'port', along: 0, height: 0.3 }, { id: 2, severity: 0.9, side: 'starboard', along: 0, height: 0.3 }];
    const before = v.ship.hull;
    v.cap.send({ t: 'repair_hull', kind: 'overhaul' });
    expect(v.cap.errors()).toEqual([]);
    expect(v.ship.cargo.materials).toBe(0); expect(v.ship.repairKits).toBe(0);
    v.step(REPAIR.overhaul.seconds + 0.2);
    expect(v.ship.hull).toBeCloseTo(before + amount(v.ship, 'overhaul'), 5);
    expect(v.ship.holes.map(h => h.id)).not.toContain(2);
  });

  it('refuses without enough materials or kits, and changes nothing', () => {
    const v = voyage();
    v.ship.hull = v.ship.maxHull * 0.5; v.ship.cargo.materials = 2; v.ship.repairKits = 0;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    expect(v.cap.errors().at(-1)).toMatch(/needs 3 materials \(have 2\)/);
    v.cap.send({ t: 'repair_hull', kind: 'overhaul' });
    expect(v.cap.errors().at(-1)).toMatch(/1 repair kit \(have 0\)/);
    expect(v.ship.repairing).toBeNull();
    expect(v.ship.cargo.materials).toBe(2);
    v.step(REPAIR.overhaul.seconds + 1);
    expect(v.ship.hull).toBeLessThanOrEqual(v.ship.maxHull * 0.5);
  });

  it('refuses on a sound hull, while already repairing, and from the water', () => {
    const v = voyage({ shipClass: 'coastal_cutter' });
    v.ship.cargo.materials = 9;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    expect(v.cap.errors().at(-1)).toMatch(/already sound/);
    v.ship.hull = v.ship.maxHull * 0.5;
    const mate = client(v.game, 'Mate');
    mate.send({ t: 'join_crew', shipId: v.ship.id });
    mate.send({ t: 'repair_hull', kind: 'patch' }); // any crew member can start one
    expect(mate.errors()).toEqual([]);
    v.cap.send({ t: 'repair_hull', kind: 'patch' }); // but only one at a time
    expect(v.cap.errors().at(-1)).toMatch(/already under way/);
    expect(v.ship.cargo.materials).toBe(9 - REPAIR.patch.materials);
    // Everyone aboard sees the same repair.
    v.step(0.1);
    expect(v.game.world.youState(v.cap.id)!.ship.repairing).toEqual(v.game.world.youState(mate.id)!.ship.repairing);
    expect(v.cap.chats().some(t => t.startsWith('Mate started a patch'))).toBe(true);
    v.step(REPAIR.patch.seconds);
    mate.send({ t: 'jump_overboard' });
    mate.send({ t: 'repair_hull', kind: 'patch' });
    expect(mate.errors().at(-1)).toMatch(/in the water/);
  });

  it('the ship still takes damage while repairing (never invincible)', () => {
    const v = voyage();
    v.ship.cargo.materials = 3; v.ship.hull = v.ship.maxHull * 0.6;
    const before = v.ship.hull;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    v.step(1);
    shoot(v.game, v.ship, 10);
    v.step(0.1);
    expect(v.ship.hull).toBeCloseTo(before - 10, 5);
    expect(v.ship.repairing).not.toBeNull(); // damage does not cancel it either
    v.step(REPAIR.patch.seconds);
    expect(v.ship.hull).toBeCloseTo(before - 10 + amount(v.ship, 'patch'), 5);
  });

  it('a ship that sinks mid-repair loses the repair and what was paid for it', () => {
    const v = voyage();
    v.ship.cargo.materials = 3; v.ship.hull = 5;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    v.step(1);
    shoot(v.game, v.ship, 50);
    v.step(0.1);
    expect(v.ship.sinking).toBe(true);
    expect(v.ship.repairing).toBeNull();
    expect(v.ship.hull).toBe(0);
    v.step(REPAIR.patch.seconds);
    expect(v.ship.hull).toBe(0);
  });

  it('hands at the repair station speed the channel up (0.15 each, capped at 0.5)', () => {
    const v = voyage({ npcCrew: 1 });
    v.ship.npcAssignments.repair = 1;
    v.ship.cargo.materials = 3; v.ship.hull = v.ship.maxHull * 0.5;
    const before = v.ship.hull;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    const expected = REPAIR.patch.seconds * (1 - REPAIR.crewSpeedup);
    expect(v.game.world.youState(v.cap.id)!.ship.repairing!.endsIn).toBeCloseTo(expected, 1);
    v.step(expected + 0.1);
    expect(v.ship.hull).toBeCloseTo(before + amount(v.ship, 'patch'), 5); // done before the base 4 s
    // Cap: 5 bodies at the station would be 0.75 — capped at maxSpeedup.
    const s = { ...v.ship, npcAssignments: { ...v.ship.npcAssignments, repair: 5 } } as ServerShip;
    expect(repairSpeedup(v.game.world, s)).toBe(REPAIR.maxSpeedup);
    expect(repairSpeedup(v.game.world, { ...s, npcAssignments: { ...s.npcAssignments, repair: 0 } } as ServerShip)).toBe(0);
  });

  it('merchant repair kits are stored aboard (not used up), even on an undamaged ship', () => {
    const v = voyage();
    const m = v.game.world.merchants[0];
    Object.assign(v.ship, { x: m.x + 20, z: m.z });
    const holes = v.ship.holes.length, water = v.ship.waterLevel;
    v.cap.send({ t: 'trade', merchantId: m.id, op: 'buy', item: 'repair_kit', qty: 2 });
    const tr = [...v.cap.messages].reverse().find(x => x.t === 'trade_result') as Extract<ServerMessage, { t: 'trade_result' }>;
    expect(tr.ok).toBe(true);
    expect(tr.message).toMatch(/stored aboard \(2 kits/);
    expect(v.ship.repairKits).toBe(2);
    expect(v.ship.holes.length).toBe(holes); expect(v.ship.waterLevel).toBe(water);
    v.step(0.1);
    expect(v.game.world.youState(v.cap.id)!.ship.repairKits).toBe(2);
  });

  it('a crewed ship always sends repairKits and repairing', () => {
    const v = voyage();
    const you = v.game.world.youState(v.cap.id)!.ship;
    expect(you.repairKits).toBe(0);
    expect(you.repairing).toBeNull();
  });

  it('kits and an in-progress repair survive a server restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahoy-repair-')); dirs.push(dir);
    const v = voyage({ dataDir: dir });
    v.ship.cargo.materials = 3; v.ship.repairKits = 4; v.ship.hull = v.ship.maxHull * 0.5;
    v.cap.send({ t: 'repair_hull', kind: 'patch' });
    v.step(1);
    const left = v.ship.repairing!.left;
    v.game.stop();
    const r = setup(dir);
    const again = client(r.game, 'Captain', 'saltborn', v.cap.token);
    const ship = r.game.shipOf(again.player())!;
    expect(ship.repairKits).toBe(4);
    expect(ship.repairing).toMatchObject({ kind: 'patch', hull: amount(ship, 'patch') });
    expect(ship.repairing!.left).toBeCloseTo(left, 5);
    const before = ship.hull;
    r.step(left + 0.2);
    expect(ship.hull).toBeCloseTo(before + amount(ship, 'patch'), 5);
  });

  it('normalizeShip defaults and validates the repair fields of older or corrupt saves', () => {
    const v = voyage();
    const legacy = JSON.parse(JSON.stringify(v.ship));
    delete legacy.repairKits; delete legacy.repairing;
    expect(normalizeShip(legacy)).toMatchObject({ repairKits: 0, repairing: null });
    const bad = { ...JSON.parse(JSON.stringify(v.ship)), repairKits: -3, repairing: { kind: 'crewSpeedup', left: 2, hull: 5 } };
    expect(normalizeShip(bad)).toMatchObject({ repairKits: 0, repairing: null });
    const good = { ...JSON.parse(JSON.stringify(v.ship)), repairKits: 2.7, repairing: { kind: 'overhaul', left: 3, speedup: 0.15, hull: 30, by: 'x' } };
    expect(normalizeShip(good)).toMatchObject({ repairKits: 2, repairing: { kind: 'overhaul', left: 3, speedup: 0.15, hull: 30, by: 'x' } });
  });
});
