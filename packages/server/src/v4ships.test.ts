// v4 ship mechanics (docs/TASKS-v4-ships.md S1/S2): sail tearing & mending, station spots, public holes.
import { describe, expect, it, vi } from 'vitest';
import {
  DECK, PROGRESSION, PROTOCOL_VERSION, SAIL_DAMAGE, STATION_SPOTS, TICK_RATE, effectiveMaxSpeed, factionMods,
  type FactionId, type GameEvent, type ServerMessage, type ShipClassId,
} from '@ahoy/shared';
import { Game } from './game.js';
import { createShip, defaultNpcAssignments, normalizeShip, shipMaxSpeed, toPrivate, toPublic, type ServerShip } from './world/ship.js';

function setup() {
  let now = 1_800_000_000_000, seed = 7;
  const lcg = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng: lcg, log: () => {} });
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.removeShip(s);
  const step = (sec: number) => { for (let i = 0; i < Math.round(sec * TICK_RATE); i++) { now += 1000 / TICK_RATE; game.step(); } };
  return { game, step };
}

function player(game: Game, name: string, faction: FactionId) {
  const messages: ServerMessage[] = [];
  const conn = game.connect(m => messages.push(structuredClone(m)));
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name });
  const id = conn.playerId!;
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'choose_faction', faction });
  const events = () => messages.flatMap(m => (m.t === 'snapshot' ? m.events : []));
  const lastError = () => [...messages].reverse().find(m => m.t === 'error') as Extract<ServerMessage, { t: 'error' }> | undefined;
  return { id, conn, messages, send, events, lastError, profile: game.players.get(id)!.profile };
}

/** Captain launches `shipClass` (granted) with `npcCrew`; `crew` more humans of the same faction join. */
function voyage(shipClass: ShipClassId, npcCrew = 0, crew = 0, faction: FactionId = 'saltborn') {
  const env = setup();
  const cap = player(env.game, 'Captain', faction);
  if (!cap.profile.ownedShips.includes(shipClass)) cap.profile.ownedShips.push(shipClass);
  cap.profile.gold = 10_000;
  cap.send({ t: 'launch', shipClass, npcCrew });
  const ship = env.game.shipOf(env.game.players.get(cap.id)!)!;
  const hands = Array.from({ length: crew }, (_, i) => {
    const p = player(env.game, `Hand${i}`, faction);
    p.send({ t: 'join_crew', shipId: ship.id });
    return p;
  });
  const member = (id: string) => ship.crew.find(c => c.playerId === id)!;
  const fullEvents = () => env.game.world.events.filter((e): e is Extract<GameEvent, { e: 'station_full' }> => e.e === 'station_full');
  return { ...env, cap, ship, hands, member, fullEvents };
}

const voyageStart = (p: { messages: ServerMessage[] }) => [...p.messages].reverse().find(m => m.t === 'voyage_start') as Extract<ServerMessage, { t: 'voyage_start' }>;

describe('S2 station spots: set_station', () => {
  it('refuses a full station, keeps the old one, emits station_full routed to the asker', () => {
    const v = voyage('light_skiff', 0, 1); // skiff: 1 fishing spot
    const [hand] = v.hands;
    v.cap.send({ t: 'set_station', station: 'fishing' });
    expect(v.member(v.cap.id).station).toBe('fishing');
    hand.send({ t: 'set_station', station: 'fishing' });
    expect(v.member(hand.id).station).toBe('cannons');
    expect(v.fullEvents()).toEqual([{ e: 'station_full', shipId: v.ship.id, playerId: hand.id, station: 'fishing' }]);
    expect(hand.lastError()).toBeUndefined(); // toasted client-side from station_full
    v.step(0.2);
    expect(hand.events()).toContainEqual({ e: 'station_full', shipId: v.ship.id, playerId: hand.id, station: 'fishing' });
  });

  it('a crew member cannot take an occupied helm; the captain takes it back and the helmsman moves to a free station', () => {
    const v = voyage('light_skiff', 0, 2);
    const [a, b] = v.hands;
    a.send({ t: 'set_station', station: 'helm' });
    expect(v.member(a.id).station).toBe('cannons');
    expect(v.fullEvents().at(-1)).toMatchObject({ playerId: a.id, station: 'helm' });
    expect(a.lastError()).toBeUndefined();
    v.cap.send({ t: 'set_station', station: 'repair' });
    a.send({ t: 'set_station', station: 'helm' });
    expect(v.member(a.id).station).toBe('helm');
    v.cap.send({ t: 'set_station', station: 'cannons' });
    expect(v.member(b.id).station).toBe('cannons');
    v.cap.send({ t: 'set_station', station: 'helm' });
    expect(v.member(v.cap.id).station).toBe('helm');
    expect(v.member(a.id).station).toBe('cannons'); // cannons had room after the captain left them
  });

  it('larger ships have more spots: four humans share a cutter by spots, joiners land on free stations', () => {
    const v = voyage('coastal_cutter', 0, 4); // cutter spots: cannons 2, repair 2, bail 1, fishing 2
    expect(v.hands.map(h => v.member(h.id).station)).toEqual(['cannons', 'cannons', 'repair', 'repair']);
    expect(v.hands.map(h => voyageStart(h).station)).toEqual(['cannons', 'cannons', 'repair', 'repair']);
    v.hands[0].send({ t: 'set_station', station: 'repair' });
    expect(v.member(v.hands[0].id).station).toBe('cannons');
    v.hands[0].send({ t: 'set_station', station: 'bail' });
    expect(v.member(v.hands[0].id).station).toBe('bail');
    v.hands[1].send({ t: 'set_station', station: 'bail' });
    expect(v.member(v.hands[1].id).station).toBe('cannons');
    expect(v.fullEvents().map(e => [e.playerId, e.station])).toEqual([[v.hands[0].id, 'repair'], [v.hands[1].id, 'bail']]);
  });

  it('a human displaces NPC sailors from a station they fill (NPCs go idle)', () => {
    const v = voyage('light_skiff', 2); // default spread on a skiff: repair 1, bail 1
    expect(v.ship.npcAssignments).toEqual({ cannons: 0, repair: 1, bail: 1, fishing: 0 });
    v.cap.send({ t: 'set_station', station: 'repair' });
    expect(v.member(v.cap.id).station).toBe('repair');
    expect(v.ship.npcAssignments).toEqual({ cannons: 0, repair: 0, bail: 1, fishing: 0 });
    const pub = v.game.world.publicView().ships.find(s => s.id === v.ship.id)!;
    expect(pub.crew.filter(c => c.isNpc).map(c => c.station).sort()).toEqual(['bail', 'idle']);
    expect(v.fullEvents()).toEqual([]); // humans are never refused because of NPCs
  });

  it('joining a ship whose NPCs fill the default station bumps those NPCs instead of the joiner', () => {
    const v = voyage('light_skiff', 1);
    v.cap.send({ t: 'assign_npc', station: 'repair', count: 0 });
    v.cap.send({ t: 'assign_npc', station: 'bail', count: 0 });
    v.cap.send({ t: 'assign_npc', station: 'cannons', count: 1 });
    v.cap.send({ t: 'set_station', station: 'cannons' }); // captain + NPC fill both cannon spots
    expect(v.ship.npcAssignments.cannons).toBe(1);
    const hand = player(v.game, 'Late', 'saltborn');
    hand.send({ t: 'join_crew', shipId: v.ship.id });
    expect(v.member(hand.id).station).toBe('cannons');
    expect(v.ship.npcAssignments.cannons).toBe(0);
    expect(v.fullEvents()).toEqual([]); // lead ruling (3): NPC displacement is silent
  });
});

describe('S2 station spots: assign_npc', () => {
  it('caps NPCs at spots minus humans and tells the captain with station_full', () => {
    const v = voyage('light_skiff', 2);
    for (const st of ['cannons', 'repair', 'bail', 'fishing']) v.cap.send({ t: 'assign_npc', station: st, count: 0 });
    v.cap.send({ t: 'assign_npc', station: 'repair', count: 2 });
    expect(v.ship.npcAssignments.repair).toBe(1);
    expect(v.fullEvents()).toEqual([{ e: 'station_full', shipId: v.ship.id, playerId: v.cap.id, station: 'repair' }]);
    expect(v.cap.lastError()).toBeUndefined();
    v.cap.send({ t: 'set_station', station: 'fishing' });
    v.cap.send({ t: 'assign_npc', station: 'fishing', count: 1 });
    expect(v.ship.npcAssignments.fishing).toBe(0);
    expect(v.fullEvents().at(-1)).toMatchObject({ playerId: v.cap.id, station: 'fishing' });
  });

  it('does not emit station_full when the limit is free sailors, not spots', () => {
    const v = voyage('iron_frigate', 2);
    for (const st of ['cannons', 'repair', 'bail', 'fishing']) v.cap.send({ t: 'assign_npc', station: st, count: 0 });
    v.cap.send({ t: 'assign_npc', station: 'cannons', count: 5 });
    expect(v.ship.npcAssignments.cannons).toBe(2);
    expect(v.fullEvents()).toEqual([]);
    expect(v.cap.lastError()?.message).toMatch(/NPC sailors are free/);
  });

  it('launch spread never exceeds the spots (the rest stay idle)', () => {
    expect(defaultNpcAssignments(2, 'light_skiff')).toEqual({ cannons: 0, repair: 1, bail: 1, fishing: 0 });
    expect(defaultNpcAssignments(4, 'light_skiff')).toEqual({ cannons: 2, repair: 1, bail: 1, fishing: 0 });
    const sov = defaultNpcAssignments(17, 'sovereign');
    expect(sov).toEqual({ cannons: STATION_SPOTS.sovereign.cannons, repair: STATION_SPOTS.sovereign.repair, bail: STATION_SPOTS.sovereign.bail, fishing: 0 });
    expect(defaultNpcAssignments(3)).toEqual({ cannons: 1, repair: 1, bail: 1, fishing: 0 }); // class-less (legacy) path
  });
});

describe('S2 station spots: per-tick safety net', () => {
  it('a crew member back from the sea to a full station is moved (arrivals first), captain and stayers keep theirs', () => {
    const v = voyage('light_skiff', 0, 2); // cannons: 2 spots
    const [a, b] = v.hands;
    a.send({ t: 'jump_overboard' });
    v.step(0.2);
    v.cap.send({ t: 'set_station', station: 'cannons' }); // lead ruling (1): overboard a holds no spot, only b is on deck
    expect(v.member(v.cap.id).station).toBe('cannons');
    expect(v.fullEvents()).toEqual([]);
    v.game.world.swimmers.delete(a.id); // a is back aboard, still listed at cannons → 3 humans on 2 spots
    v.step(0.1);
    expect(v.member(a.id).station).toBe('repair');
    expect(v.member(b.id).station).toBe('cannons');
    expect(v.member(v.cap.id).station).toBe('cannons');
  });

  it('when nobody is an arrival, the latest-joined non-captain moves first; NPCs over spots go idle', () => {
    const v = voyage('light_skiff', 0, 2);
    v.step(0.2);
    for (const c of v.ship.crew) c.station = 'repair'; // e.g. an older save
    v.step(0.1);
    expect(v.ship.crew.map(c => c.station)).toEqual(['repair', 'cannons', 'cannons']);
    v.ship.npcCrew = 2; v.ship.npcAssignments = { cannons: 2, repair: 0, bail: 0, fishing: 0 };
    v.step(0.1);
    expect(v.ship.npcAssignments.cannons).toBe(0);
  });
});

describe('S1 sail tearing and mending', () => {
  it('a hit opens a public positioned hole and tears the sails; hit carries holeId and sailTorn', () => {
    const { game, step } = setup();
    const g = player(game, 'Gunner', 'ember_fleet'), t = player(game, 'Target', 'saltborn');
    g.send({ t: 'launch', shipClass: 'light_skiff' }); t.send({ t: 'launch', shipClass: 'light_skiff' });
    const G = game.shipOf(game.players.get(g.id)!)!, T = game.shipOf(game.players.get(t.id)!)!;
    Object.assign(G, { x: 30, z: 0, heading: 0, sail: 0, speed: 0 });
    Object.assign(T, { x: 0, z: 0, heading: 0, sail: 0, speed: 0 });
    game.world.rng = () => 0; // every roll succeeds: hole + tear
    g.send({ t: 'fire', side: 'starboard', aimPitch: 0.02 });
    step(2);
    const hits = g.events().filter((e): e is Extract<GameEvent, { e: 'hit' }> => e.e === 'hit' && e.shipId === T.id);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatchObject({ holeId: 1, sailTorn: true });
    expect(T.sailDamage).toBeCloseTo(Math.min(1, hits.length * SAIL_DAMAGE.perTear));
    const pub = game.world.publicView().ships.find(s => s.id === T.id)!;
    expect(pub.holes[0]).toMatchObject({ id: 1, side: 'port' });
    expect(pub.sailDamage).toBeGreaterThan(0);
  });

  it('a hit that rolls neither has no holeId / sailTorn fields; sailDamage clamps at 1', () => {
    const { game, step } = setup();
    const g = player(game, 'Gunner', 'ember_fleet'), t = player(game, 'Target', 'saltborn');
    g.send({ t: 'launch', shipClass: 'light_skiff' }); t.send({ t: 'launch', shipClass: 'light_skiff' });
    const G = game.shipOf(game.players.get(g.id)!)!, T = game.shipOf(game.players.get(t.id)!)!;
    Object.assign(G, { x: 30, z: 0, heading: 0, sail: 0, speed: 0 });
    Object.assign(T, { x: 0, z: 0, heading: 0, sail: 0, speed: 0, sailDamage: 0.95 });
    game.world.rng = () => 0.999;
    g.send({ t: 'fire', side: 'starboard', aimPitch: 0.02 });
    step(2);
    const hit = g.events().find((e): e is Extract<GameEvent, { e: 'hit' }> => e.e === 'hit' && e.shipId === T.id)!;
    expect(hit).toBeDefined();
    expect('holeId' in hit || 'sailTorn' in hit).toBe(false);
    expect(T.holes).toEqual([]);
    game.world.rng = () => 0;
    step(4); // reload
    g.send({ t: 'fire', side: 'starboard', aimPitch: 0.02 });
    step(2);
    expect(T.sailDamage).toBe(1);
  });

  it('mends sails only after sabotage is cleared and every hole is patched; repair XP per mended unit', () => {
    const v = voyage('light_skiff');
    const w = v.game.world, s = v.ship;
    v.cap.send({ t: 'set_station', station: 'repair' });
    v.step(DECK.travelCapSec); // v4 Phase C: quick-travel helm → repair (work starts on arrival)
    s.sailDamage = 0.5;
    s.holes = [{ id: 1, severity: 0.3, side: 'starboard', along: 0.1, height: 0.4 }];
    s.sabotage = [{ id: 'sab1', shipId: s.id, kind: 'slow', strength: 0.5, remainingSec: 60, clearRemainingSec: 0.5 }];
    v.step(0.4);
    expect(s.sailDamage).toBe(0.5); // sabotage first
    expect(s.holes).toHaveLength(1);
    v.step(0.3);
    expect(s.sabotage).toEqual([]);
    v.step(0.3);
    expect(s.sailDamage).toBe(0.5); // holes next (still patching)
    v.step(1.5);
    expect(s.holes).toEqual([]);
    const spy = vi.spyOn(w.ledger, 'addXp');
    const before = s.sailDamage;
    expect(before).toBeLessThan(0.5); // mending started the tick after the last hole closed
    v.step(1);
    const rate = SAIL_DAMAGE.repairRate * factionMods('saltborn').repair; // one human, skill level 1
    expect(before - s.sailDamage).toBeCloseTo(rate, 3);
    const xp = spy.mock.calls.filter(([pid, skill]) => pid === v.cap.id && skill === 'repair').reduce((a, c) => a + (c[2] as number), 0);
    expect(xp).toBeCloseTo(rate * PROGRESSION.xp.repairPerSeverity, 3);
    v.step(20);
    expect(s.sailDamage).toBe(0);
  });

  it('does not mend without anyone at the repair station', () => {
    const v = voyage('light_skiff');
    v.ship.sailDamage = 0.4;
    v.step(3);
    expect(v.ship.sailDamage).toBe(0.4);
  });

  it('torn sails slow the ship through effectiveMaxSpeed', () => {
    const ship = createShip({ id: 's', name: 'S', faction: 'saltborn', shipClass: 'storm_brig', x: 0, z: 0, heading: 0, ammo: 1, maxAmmo: 1, now: 0 });
    ship.sail = 3;
    const clean = shipMaxSpeed(ship);
    ship.sailDamage = 1;
    expect(shipMaxSpeed(ship)).toBeCloseTo(clean * SAIL_DAMAGE.speedAtFull);
    expect(shipMaxSpeed(ship)).toBeCloseTo(effectiveMaxSpeed({ shipClass: 'storm_brig', faction: 'saltborn', sail: 3, waterLevel: 0, hullFrac: 1, hunger: 0, sailDamage: 1 }));
  });
});

describe('v4 public holes and migration', () => {
  const base = (): ServerShip => createShip({ id: 's1', name: 'S', faction: 'saltborn', shipClass: 'light_skiff', x: 0, z: 0, heading: 0, ammo: 1, maxAmmo: 1, now: 0 });
  it('toPublic / toPrivate list holes with rounded fields and rounded sailDamage', () => {
    const s = base();
    s.holes = [{ id: 4, severity: 0.123456, side: 'starboard', along: -0.234567, height: 0.56789 }];
    s.sailDamage = 0.123456;
    const pub = toPublic(s);
    expect(pub.holes).toEqual([{ id: 4, severity: 0.123, side: 'starboard', along: -0.235, height: 0.57 }]);
    expect(pub.sailDamage).toBe(0.123);
    expect(toPrivate(s).holes).toEqual(pub.holes);
    expect(pub.holes[0]).not.toBe(s.holes[0]);
  });
  it('normalizeShip migrates pre-v4 holes and missing sailDamage', () => {
    const s = base() as ServerShip & Record<string, unknown>;
    delete (s as Partial<ServerShip>).sailDamage;
    s.holes = [{ id: 1, severity: 0.4 } as never, { id: 2, severity: 0.2, side: 'starboard', along: 0.2, height: 0.6 }, { id: 3, severity: 0.1, side: 'bogus', along: NaN } as never];
    normalizeShip(s);
    expect(s.sailDamage).toBe(0);
    expect(s.holes).toEqual([
      { id: 1, severity: 0.4, side: 'port', along: 0, height: 0.3 },
      { id: 2, severity: 0.2, side: 'starboard', along: 0.2, height: 0.6 },
      { id: 3, severity: 0.1, side: 'port', along: 0, height: 0.3 },
    ]);
    (s as { holes: unknown }).holes = undefined;
    normalizeShip(s);
    expect(s.holes).toEqual([]);
  });
});
