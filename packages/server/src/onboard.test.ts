// v4 Phase C lane C1 (docs/v4-onboard-design.md §5): deck presence, station claims, quick-travel timing, the not-at-post
// exclusions, deck_pos validation, and the ammo rack (AMMO_RACK) with the flag off and on.
import { afterEach, describe, expect, it } from 'vitest';
import {
  AMMO_RACK, DECK, PROTOCOL_VERSION, SHIP_CLASSES, STATION_SPOTS, TICK_RATE, claimTolFor, deckLayoutFor, deckPropsFor, patchPoint, spotsFor,
  type FactionId, type GameEvent, type ServerMessage, type ShipClassId, type SnapshotMessage,
} from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';
import { createShip, normalizeShip, toPrivate, type ServerShip } from './world/ship.js';
import { rackMax } from './world/rack.js';

function setup() {
  let now = 1_800_000_000_000, seed = 11;
  const lcg = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng: lcg, log: () => {} });
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.removeShip(s);
  const step = (sec: number) => { for (let i = 0; i < Math.round(sec * TICK_RATE); i++) { now += 1000 / TICK_RATE; game.step(); } };
  const advance = (ms: number) => { now += ms; };
  return { game, step, advance, now: () => now };
}

function player(game: Game, name: string, faction: FactionId) {
  const messages: ServerMessage[] = [];
  const conn = game.connect(m => messages.push(structuredClone(m)));
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name });
  const id = conn.playerId!;
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'choose_faction', faction });
  const snap = () => [...messages].reverse().find(m => m.t === 'snapshot') as SnapshotMessage | undefined;
  const lastError = () => ([...messages].reverse().find(m => m.t === 'error') as Extract<ServerMessage, { t: 'error' }> | undefined)?.message;
  const errors = () => messages.filter((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error').map(m => m.message);
  return { id, conn, messages, send, snap, lastError, errors, profile: game.players.get(id)!.profile };
}

function voyage(shipClass: ShipClassId, npcCrew = 0, crew = 0) {
  const env = setup();
  const cap = player(env.game, 'Captain', 'saltborn');
  if (!cap.profile.ownedShips.includes(shipClass)) cap.profile.ownedShips.push(shipClass);
  cap.profile.gold = 10_000;
  cap.send({ t: 'launch', shipClass, npcCrew });
  const ship = env.game.shipOf(env.game.players.get(cap.id)!)!;
  Object.assign(ship, { x: 0, z: 0, heading: 0, sail: 0, speed: 0 });
  const hands = Array.from({ length: crew }, (_, i) => { const p = player(env.game, `Hand${i}`, 'saltborn'); p.send({ t: 'join_crew', shipId: ship.id }); return p; });
  const member = (id: string) => ship.crew.find(c => c.playerId === id)!;
  const you = (id: string) => env.game.world.youState(id)!;
  const pub = (id: string) => env.game.world.publicView().ships.find(s => s.id === ship.id)!.crew.find(c => c.id === id)!;
  const full = () => env.game.world.events.filter((e): e is Extract<GameEvent, { e: 'station_full' }> => e.e === 'station_full');
  const layout = deckLayoutFor(shipClass);
  /** Walk a deck_pos path at walk speed (one message per 0.2 s), straight line from the current server position. */
  const walkTo = (p: { send(m: unknown): void; id: string }, x: number, z: number) => {
    for (let i = 0; i < 200; i++) {
      const [px, pz] = you(p.id).deck!.pos;
      const d = Math.hypot(x - px, z - pz);
      if (d < 0.03) return;
      const k = Math.min(1, (DECK.walkSpeed * 0.2) / d);
      env.step(0.2);
      p.send({ t: 'deck_pos', x: px + (x - px) * k, z: pz + (z - pz) * k, yaw: 0 });
    }
  };
  env.step(0.05);
  return { ...env, cap, ship, hands, member, you, pub, full, layout, walkTo };
}

afterEach(() => { AMMO_RACK.enabled = false; });

describe('C1 backward compatibility: a client that never sends deck_pos / leave_station', () => {
  it('everyone is always at post (presence never walking); joiners at post at once; captain at helm spot 0', () => {
    const v = voyage('coastal_cutter', 1, 2);
    const w = v.game.world;
    const check = () => { for (const [, p] of w.deck) expect(p.atPost).toBe(true); };
    expect(v.you(v.cap.id).deck).toMatchObject({ atPost: true, spot: 0, arriveIn: 0, holeId: null, loading: false, corr: 0 });
    for (const h of v.hands) expect(v.you(h.id).deck!.atPost).toBe(true);
    expect(v.pub(v.cap.id)).toMatchObject({ station: 'helm', spot: 0 });
    expect(v.pub(v.cap.id).pos).toBeUndefined();
    const [a, b] = v.hands;
    for (const st of ['repair', 'bail', 'fishing', 'cannons', 'helm'] as const) { a.send({ t: 'set_station', station: st }); v.step(0.5); check(); }
    b.send({ t: 'jump_overboard' }); v.step(0.3); check();
    expect(v.you(b.id).deck).toBeNull();
    b.send({ t: 'return_to_ship' }); v.step(2); check();
    expect(w.swimmers.has(b.id)).toBe(false);
    expect(v.you(b.id).deck!.atPost).toBe(true);
    v.cap.send({ t: 'set_station', station: 'helm' }); v.step(DECK.travelCapSec); check();
    expect(v.member(v.cap.id).station).toBe('helm');
    // Unique spot indices per station at all times.
    const held = v.ship.crew.map(c => `${c.station}:${w.deck.get(c.playerId)!.spot}`);
    expect(new Set(held).size).toBe(held.length);
  });

  it('a swimmer returns to the old spot only if it is still free; a crewmate who took it meanwhile keeps it', () => {
    const v = voyage('storm_brig', 0, 2);
    const [a, b] = v.hands; // both joined at cannons
    const w = v.game.world;
    const k = w.deck.get(a.id)!.spot!;
    a.send({ t: 'jump_overboard' }); v.step(0.2);
    b.send({ t: 'set_station', station: 'repair' }); v.step(DECK.travelCapSec);
    b.send({ t: 'set_station', station: 'cannons' }); // nearest free cannon spot from repair
    v.step(DECK.travelCapSec);
    // Force B onto A's old index if the nearest pick differed (B claimed it while A was in the water).
    if (w.deck.get(b.id)!.spot !== k) { b.send({ t: 'leave_station' }); const g = spotsFor(v.layout, 'cannons')[k]; v.walkTo(b, g.x, g.z); b.send({ t: 'set_station', station: 'cannons', spot: k }); }
    expect(w.deck.get(b.id)!.spot).toBe(k);
    w.swimmers.delete(a.id); // back aboard (still listed at cannons)
    v.step(0.1);
    expect(v.member(a.id).station).toBe('cannons');
    expect(w.deck.get(b.id)!.spot).toBe(k);
    expect(w.deck.get(a.id)!.spot).not.toBe(k);
    expect(w.deck.get(a.id)!.spot).not.toBeNull();
    // And with the spot still free, the returnee keeps it.
    const k2 = w.deck.get(a.id)!.spot!;
    a.send({ t: 'jump_overboard' }); v.step(0.2);
    w.swimmers.delete(a.id); v.step(0.1);
    expect(w.deck.get(a.id)!.spot).toBe(k2);
  });

  it('presence survives a captain reconnect; it is dropped when a crew member leaves', () => {
    const v = voyage('storm_brig', 0, 1);
    v.cap.send({ t: 'set_station', station: 'cannons' }); v.step(DECK.travelCapSec);
    const before = { ...v.game.world.deck.get(v.cap.id)! };
    v.game.disconnect(v.cap.conn); v.step(1);
    expect(v.game.world.deck.get(v.cap.id)).toMatchObject({ station: 'cannons', spot: before.spot, x: before.x, z: before.z });
    v.hands[0].send({ t: 'abandon' }); v.step(0.1);
    expect(v.game.world.deck.has(v.hands[0].id)).toBe(false);
  });
});

describe('C1 quick-travel (set_station without a spot, keys 1–5)', () => {
  it('reserves the nearest free spot; work, firing and steering start only after distance ÷ walkSpeed', () => {
    const v = voyage('storm_brig');
    const helm = spotsFor(v.layout, 'helm')[0];
    v.cap.send({ t: 'set_station', station: 'cannons' });
    const d0 = v.you(v.cap.id).deck!;
    const gun = spotsFor(v.layout, 'cannons')[d0.spot!];
    const sec = Math.min(DECK.travelCapSec, Math.hypot(gun.x - helm.x, gun.z - helm.z) / DECK.walkSpeed);
    expect(d0.atPost).toBe(false);
    expect(d0.arriveIn).toBeCloseTo(sec, 1);
    expect(v.member(v.cap.id).station).toBe('cannons'); // station is set at once (HUD), work waits
    // The nearest free cannon spot from the helm.
    const dists = spotsFor(v.layout, 'cannons').slice(0, STATION_SPOTS.storm_brig.cannons).map(s => Math.hypot(s.x - helm.x, s.z - helm.z));
    expect(dists[d0.spot!]).toBeCloseTo(Math.min(...dists), 9);
    v.cap.send({ t: 'fire', side: 'port' });
    expect(v.cap.lastError()).toBe('Man a gun or the helm');
    // Travellers are shown with their reserved spot AND an interpolated pos along the route.
    v.step(sec / 2);
    const mid = v.pub(v.cap.id);
    expect(mid).toMatchObject({ station: 'cannons', spot: d0.spot });
    expect(Math.hypot(mid.pos![0] - (helm.x + gun.x) / 2, mid.pos![1] - (helm.z + gun.z) / 2)).toBeLessThan(0.3);
    v.step(sec / 2 + 0.1);
    expect(v.you(v.cap.id).deck).toMatchObject({ atPost: true, arriveIn: 0, spot: d0.spot });
    expect(v.pub(v.cap.id).pos).toBeUndefined();
    const ammo = v.ship.ammo;
    v.cap.send({ t: 'fire', side: 'port' });
    expect(v.ship.ammo).toBeLessThan(ammo);
  });

  it('travel time is capped at DECK.travelCapSec on a long deck; the helm input is ignored until arrival', () => {
    const v = voyage('sovereign', 0, 1);
    const [hand] = v.hands;
    v.cap.send({ t: 'set_station', station: 'fishing' }); v.step(DECK.travelCapSec);
    // Hand walks from the bow-most cannon region to the helm: far, capped.
    hand.send({ t: 'set_station', station: 'helm' });
    const d = v.you(hand.id).deck!;
    expect(d.arriveIn).toBeLessThanOrEqual(DECK.travelCapSec);
    expect(d.arriveIn).toBeGreaterThan(0);
    hand.send({ t: 'input', seq: 1, steer: 1, sail: 3 });
    expect(v.ship.sail).toBe(0);
    v.step(d.arriveIn + 0.1);
    hand.send({ t: 'input', seq: 2, steer: 1, sail: 3 });
    expect(v.ship.sail).toBe(3);
  });

  it('a long quick-travel is capped at exactly DECK.travelCapSec', () => {
    const v = voyage('sovereign');
    v.cap.send({ t: 'leave_station' });
    const bow = spotsFor(v.layout, 'fishing').reduce((m, s) => (s.z > m.z ? s : m));
    Object.assign(v.game.world.deck.get(v.cap.id)!, { x: bow.x, z: bow.z }); // stands at the bow
    v.cap.send({ t: 'set_station', station: 'helm' });
    const helm = spotsFor(v.layout, 'helm')[0];
    expect(Math.hypot(helm.x - bow.x, helm.z - bow.z) / DECK.walkSpeed).toBeGreaterThan(DECK.travelCapSec);
    expect(v.you(v.cap.id).deck!.arriveIn).toBe(DECK.travelCapSec);
    v.step(DECK.travelCapSec - 0.2);
    expect(v.game.world.isWorking(v.cap.id)).toBe(false);
    v.step(0.3);
    expect(v.game.world.isWorking(v.cap.id)).toBe(true);
  });

  it('travellers do no station work (repair waits for arrival) but hold their spot (no double booking)', () => {
    const v = voyage('light_skiff', 0, 1);
    v.ship.holes = [{ id: 7, severity: 0.5, side: 'port', along: 0, height: 0.3 }];
    v.cap.send({ t: 'set_station', station: 'repair' });
    const arrive = v.you(v.cap.id).deck!.arriveIn;
    expect(arrive).toBeGreaterThan(0.3);
    expect(v.you(v.cap.id).deck!.holeId).toBe(7); // repair goes to a free patch point first
    v.step(0.25);
    expect(v.ship.holes[0].severity).toBe(0.5);
    v.hands[0].send({ t: 'set_station', station: 'repair' }); // the skiff's single repair spot is reserved
    expect(v.full().at(-1)).toMatchObject({ playerId: v.hands[0].id, station: 'repair' });
    v.step(arrive);
    expect(v.ship.holes[0]?.severity ?? 0).toBeLessThan(0.5);
  });
});

describe('C1 physical claims (set_station with spot / holeId)', () => {
  it('refuses a far claim (error, nothing changes), accepts it within claimTol after walking there', () => {
    const v = voyage('storm_brig');
    v.cap.send({ t: 'leave_station' });
    const fish = spotsFor(v.layout, 'fishing')[2];
    v.cap.send({ t: 'set_station', station: 'fishing', spot: 2 });
    expect(v.cap.lastError()).toMatch(/Too far/);
    expect(v.member(v.cap.id).station).toBe('helm');
    expect(v.you(v.cap.id).deck!.atPost).toBe(false);
    v.walkTo(v.cap, fish.x - 1.2, fish.z); // inside the 2 m tolerance, not on the anchor
    v.cap.send({ t: 'set_station', station: 'fishing', spot: 2 });
    expect(v.member(v.cap.id).station).toBe('fishing');
    expect(v.you(v.cap.id).deck).toMatchObject({ atPost: true, spot: 2, arriveIn: 0 });
    const pos = v.you(v.cap.id).deck!.pos;
    expect(pos[0]).toBeCloseTo(fish.x, 1); expect(pos[1]).toBeCloseTo(fish.z, 1);
    expect(v.pub(v.cap.id)).toMatchObject({ station: 'fishing', spot: 2 });
  });

  it('rejects bad spot indices and unknown holes; a spot held by another human → station_full', () => {
    const v = voyage('storm_brig', 0, 1);
    const [hand] = v.hands;
    const n = STATION_SPOTS.storm_brig.cannons;
    hand.send({ t: 'set_station', station: 'cannons', spot: n }); // beyond STATION_SPOTS
    expect(hand.lastError()).toBe('No such spot');
    hand.send({ t: 'set_station', station: 'repair', holeId: 99 });
    expect(hand.lastError()).toBe('No such hole to patch');
    hand.send({ t: 'set_station', station: 'bail', holeId: 1 });
    expect(hand.lastError()).toBe('No such hole to patch'); // holes are repair claims only
    const handSpot = v.you(hand.id).deck!.spot!;
    v.cap.send({ t: 'leave_station' });
    const gun = spotsFor(v.layout, 'cannons')[handSpot];
    v.walkTo(v.cap, gun.x, gun.z);
    v.cap.send({ t: 'set_station', station: 'cannons', spot: handSpot });
    expect(v.full().at(-1)).toMatchObject({ playerId: v.cap.id, station: 'cannons' });
    expect(v.you(v.cap.id).deck!.atPost).toBe(false);
    for (const bad of [-1, 1.5, '2', 1e9]) expect(validate({ t: 'set_station', station: 'cannons', spot: bad }).ok).toBe(false);
    expect(validate({ t: 'set_station', station: 'repair', spot: 0, holeId: 1 }).ok).toBe(false);
    expect(validate({ t: 'set_station', station: 'repair', holeId: 3 })).toEqual({ ok: true, msg: { t: 'set_station', station: 'repair', holeId: 3 } });
    expect(validate({ t: 'set_station', station: 'repair' })).toEqual({ ok: true, msg: { t: 'set_station', station: 'repair' } });
  });

  it('patch-point claims via holeId: at the rail above the hole; one human per hole; patched hole keeps you at repair', () => {
    const v = voyage('iron_frigate', 0, 1);
    const [hand] = v.hands;
    v.ship.holes = [{ id: 3, severity: 2, side: 'starboard', along: 0.1, height: 0.4 }]; // big: still open while the hand walks
    const pp = patchPoint(v.layout, v.ship.holes[0]);
    expect(pp.x).toBeLessThan(0);
    v.cap.send({ t: 'leave_station' });
    v.walkTo(v.cap, pp.x + 0.5, pp.z);
    v.cap.send({ t: 'set_station', station: 'repair', holeId: 3 });
    expect(v.you(v.cap.id).deck).toMatchObject({ atPost: true, holeId: 3, spot: null });
    expect(v.pub(v.cap.id).station).toBe('repair');
    expect(v.pub(v.cap.id).pos![0]).toBeCloseTo(pp.x, 1);
    hand.send({ t: 'leave_station' });
    v.walkTo(hand, pp.x + 0.5, pp.z + 0.5);
    hand.send({ t: 'set_station', station: 'repair', holeId: 3 });
    expect(v.full().at(-1)).toMatchObject({ playerId: hand.id, station: 'repair' });
    v.step(20);
    expect(v.ship.holes).toEqual([]);
    expect(v.member(v.cap.id).station).toBe('repair');
    expect(v.you(v.cap.id).deck).toMatchObject({ atPost: true, holeId: null });
  });

  it('the captain claiming the helm spot bumps the helmsman, who walks to a free station', () => {
    const v = voyage('coastal_cutter', 0, 1);
    const [hand] = v.hands;
    v.cap.send({ t: 'set_station', station: 'fishing' }); v.step(DECK.travelCapSec);
    hand.send({ t: 'set_station', station: 'helm' }); v.step(DECK.travelCapSec);
    expect(v.member(hand.id).station).toBe('helm');
    v.cap.send({ t: 'leave_station' });
    const helm = spotsFor(v.layout, 'helm')[0];
    v.walkTo(v.cap, helm.x, helm.z - 0.5);
    v.cap.send({ t: 'set_station', station: 'helm', spot: 0 });
    expect(v.member(v.cap.id).station).toBe('helm');
    expect(v.you(v.cap.id).deck).toMatchObject({ atPost: true, spot: 0 });
    expect(v.member(hand.id).station).not.toBe('helm');
    expect(v.you(hand.id).deck!.arriveIn).toBeGreaterThan(0);
  });
});

describe('C1 not-at-post exclusions (walkers hold no spot and do no work)', () => {
  it('a walker frees their spot for others, does not bail or repair, cannot steer or fire; re-claims their last station', () => {
    const v = voyage('light_skiff', 0, 1);
    const [hand] = v.hands;
    hand.send({ t: 'set_station', station: 'bail' }); v.step(DECK.travelCapSec);
    v.ship.waterLevel = 0.5;
    hand.send({ t: 'leave_station' });
    expect(v.you(hand.id).deck!.atPost).toBe(false);
    expect(v.member(hand.id).station).toBe('bail'); // last claim
    expect(v.pub(hand.id).station).toBe('idle');
    expect(v.pub(hand.id).pos).toBeDefined();
    expect(v.game.world.youState(v.cap.id)!.ship.crew.find(c => c.playerId === hand.id)).toMatchObject({ station: 'bail', atPost: false });
    v.step(1);
    expect(v.ship.waterLevel).toBe(0.5);
    // The single bail spot is free: the captain can take it (and the walker can no longer).
    v.cap.send({ t: 'set_station', station: 'bail' });
    expect(v.member(v.cap.id).station).toBe('bail');
    hand.send({ t: 'set_station', station: 'bail' });
    expect(v.full().at(-1)).toMatchObject({ playerId: hand.id, station: 'bail' });
    hand.send({ t: 'set_station', station: 'helm' }); v.step(DECK.travelCapSec); // walker re-claims elsewhere
    expect(v.you(hand.id).deck!.atPost).toBe(true);
    hand.send({ t: 'leave_station' });
    v.ship.steer = 0;
    hand.send({ t: 'input', seq: 3, steer: 1, sail: 3 });
    expect(v.ship.sail).toBe(0);
    hand.send({ t: 'fire', side: 'port' });
    expect(hand.lastError()).toBe('Man a gun or the helm');
    hand.send({ t: 'set_station', station: 'helm' }); // same station as the last claim: NOT an early return
    expect(v.you(hand.id).deck!.spot).toBe(0);
  });

  it('a walker does not count in the NPC caps (NPC assignments can use the spot)', () => {
    const v = voyage('coastal_cutter', 2, 1);
    const [hand] = v.hands; // joined at cannons (1 of 2 spots)
    expect(v.member(hand.id).station).toBe('cannons');
    for (const st of ['cannons', 'repair', 'bail', 'fishing'] as const) v.cap.send({ t: 'assign_npc', station: st, count: 0 });
    v.cap.send({ t: 'assign_npc', station: 'cannons', count: 2 });
    expect(v.ship.npcAssignments.cannons).toBe(1);
    hand.send({ t: 'leave_station' });
    v.cap.send({ t: 'assign_npc', station: 'cannons', count: 2 });
    expect(v.ship.npcAssignments.cannons).toBe(2);
  });

  it('leaving the helm centres the rudder; leave_station needs a held spot', () => {
    const v = voyage('light_skiff');
    v.cap.send({ t: 'input', seq: 1, steer: 1, sail: 2 });
    expect(v.ship.steer).toBe(1);
    v.cap.send({ t: 'leave_station' });
    expect(v.ship.steer).toBe(0); expect(v.ship.sail).toBe(2);
    v.cap.send({ t: 'leave_station' });
    expect(v.cap.lastError()).toBe('You are not at a station');
  });
});

describe('C1 deck_pos validation', () => {
  it('ignores deck_pos while at post; accepts walking; rejects teleports and out-of-hull points with corr', () => {
    const v = voyage('storm_brig');
    const start = v.you(v.cap.id).deck!.pos;
    v.cap.send({ t: 'deck_pos', x: start[0] + 0.5, z: start[1], yaw: 0 });
    expect(v.you(v.cap.id).deck!.pos).toEqual(start); // at post: ignored, no corr
    expect(v.you(v.cap.id).deck!.corr).toBe(0);
    v.cap.send({ t: 'leave_station' });
    v.step(0.2);
    v.cap.send({ t: 'deck_pos', x: start[0], z: start[1] + 0.8, yaw: 0.3 });
    expect(v.you(v.cap.id).deck!.pos).toEqual([start[0], start[1] + 0.8, 0.3]);
    v.step(0.2);
    v.cap.send({ t: 'deck_pos', x: start[0], z: start[1] + 6, yaw: 0 }); // too fast
    expect(v.you(v.cap.id).deck!.corr).toBe(1);
    expect(v.you(v.cap.id).deck!.pos[1]).toBeCloseTo(start[1] + 0.8, 5);
    v.step(0.2);
    v.cap.send({ t: 'deck_pos', x: SHIP_CLASSES.storm_brig.beam, z: start[1] + 0.8, yaw: 0 }); // outside the hull
    expect(v.you(v.cap.id).deck!.corr).toBe(2);
    v.cap.send({ t: 'deck_pos', x: NaN, z: 0, yaw: 0 });
    expect(v.cap.lastError()).toMatch(/Invalid deck_pos/);
    expect(validate({ t: 'deck_pos', x: 1e6, z: 0, yaw: 0 }).ok).toBe(false);
    expect(validate({ t: 'deck_pos', x: 1.234, z: -2.345, yaw: 1e300 })).toMatchObject({ ok: true, msg: { x: 1.23, z: -2.35 } });
  });

  it('rate-limits deck_pos (burst DECK.posBurst, dropped silently) and mutes pos after DECK.rejectMax rejections', () => {
    const v = voyage('iron_frigate');
    v.cap.send({ t: 'leave_station' });
    v.step(1);
    const [x0, z0] = v.you(v.cap.id).deck!.pos;
    const errs = v.cap.errors().length;
    for (let i = 1; i <= 20; i++) v.cap.send({ t: 'deck_pos', x: x0, z: z0 + i * 0.1, yaw: 0 });
    expect(v.you(v.cap.id).deck!.pos[1]).toBeCloseTo(z0 + DECK.posBurst * 0.1, 1);
    expect(v.cap.errors().length).toBe(errs);
    v.step(2);
    for (let i = 0; i < DECK.rejectMax; i++) v.cap.send({ t: 'deck_pos', x: x0, z: z0 + 10, yaw: 0 });
    expect(v.you(v.cap.id).deck!.corr).toBe(DECK.rejectMax);
    expect(v.pub(v.cap.id)).toMatchObject({ station: 'idle' });
    expect(v.pub(v.cap.id).pos).toBeUndefined();
    v.step(DECK.muteSec + 0.1);
    expect(v.pub(v.cap.id).pos).toBeDefined();
  });

  it('leave_station during a quick-travel stops at the interpolated point; a far client point is corrected', () => {
    const v = voyage('sovereign');
    v.cap.send({ t: 'set_station', station: 'fishing' });
    v.step(1);
    const mid = v.you(v.cap.id).deck!.pos;
    v.cap.send({ t: 'leave_station', x: mid[0] + 10, z: mid[1] });
    const d = v.you(v.cap.id).deck!;
    expect(d).toMatchObject({ atPost: false, spot: null, corr: 1 });
    expect(Math.hypot(d.pos[0] - mid[0], d.pos[1] - mid[1])).toBeLessThan(0.3);
    v.cap.send({ t: 'set_station', station: 'fishing' });
    v.step(0.5);
    const p2 = v.you(v.cap.id).deck!.pos;
    v.cap.send({ t: 'leave_station', x: p2[0] + 0.4, z: p2[1] });
    expect(v.you(v.cap.id).deck!.corr).toBe(1); // accepted
    expect(v.you(v.cap.id).deck!.pos[0]).toBeCloseTo(p2[0] + 0.4, 1);
  });

  it('wire: deck poses are rounded to 0.05 m / 0.05 rad, arriveIn to 0.1 s', () => {
    const v = voyage('storm_brig');
    v.cap.send({ t: 'set_station', station: 'cannons' });
    v.step(0.35);
    const d = v.you(v.cap.id).deck!;
    for (const n of d.pos) expect(Math.abs(n * 20 - Math.round(n * 20))).toBeLessThan(1e-9);
    expect(Math.abs(d.arriveIn * 10 - Math.round(d.arriveIn * 10))).toBeLessThan(1e-9);
    for (const n of v.pub(v.cap.id).pos!) expect(Math.abs(n * 20 - Math.round(n * 20))).toBeLessThan(1e-9);
  });
});

describe('C1 ammo rack (AMMO_RACK)', () => {
  const mk = (shipClass: ShipClassId, faction: FactionId | 'npc' = 'saltborn', ammo = 40): ServerShip =>
    createShip({ id: 's', name: 'S', faction, shipClass, x: 0, z: 0, heading: 0, ammo, maxAmmo: ammo, now: 0 });

  it('flag OFF: exactly today — no carve-out, no wire fields, firing draws the magazine, interact refused', () => {
    expect(AMMO_RACK.enabled).toBe(false);
    const s = mk('light_skiff');
    expect(s.ammo).toBe(40); expect(s.rack).toBe(0);
    const priv = toPrivate(s);
    expect('rack' in priv || 'rackMax' in priv).toBe(false);
    const v = voyage('light_skiff');
    const a0 = v.ship.ammo;
    v.cap.send({ t: 'fire', side: 'port' });
    expect(v.ship.ammo).toBe(a0 - 1);
    v.step(5);
    expect(v.ship.ammo).toBe(a0 - 1); // no trickle
    v.cap.send({ t: 'interact', target: 'ammo_crate', on: true });
    expect(v.cap.lastError()).toBe('The ammo crate is not in use yet');
  });

  it('flag ON: rack carved from the pool, fires from the rack, rack_empty is an error (not out_of_ammo), trickle refills', () => {
    AMMO_RACK.enabled = true;
    expect([...['light_skiff', 'coastal_cutter', 'storm_brig', 'iron_frigate', 'sovereign'] as ShipClassId[]].map(rackMax)).toEqual([6, 10, 20, 28, 42]);
    const s = mk('light_skiff');
    expect(s.rack).toBe(6); expect(s.ammo + s.rack).toBe(40);
    expect(toPrivate(s)).toMatchObject({ rack: 6, rackMax: 6, ammo: 34 });
    expect(mk('light_skiff', 'npc').rack).toBe(0); // NPC ships exempt
    expect(toPrivate(mk('light_skiff', 'npc')).rack).toBeUndefined();
    const legacy = mk('light_skiff') as Partial<ServerShip>;
    delete legacy.rack; delete legacy.rackFill;
    expect(normalizeShip(legacy as ServerShip).rack).toBe(0); // never minted

    const v = voyage('light_skiff');
    const total = () => v.ship.ammo + v.ship.rack;
    expect(v.ship.rack).toBe(6);
    const t0 = total();
    v.cap.send({ t: 'fire', side: 'port' });
    expect(v.ship.rack).toBe(5); expect(total()).toBe(t0 - 1);
    v.ship.rack = 0; v.ship.reload.starboard = 0;
    v.cap.send({ t: 'fire', side: 'starboard' });
    expect(v.cap.lastError()).toBe('Guns not loaded — rack refilling');
    const nErr = v.cap.errors().length;
    v.cap.send({ t: 'fire', side: 'starboard' });
    expect(v.cap.errors().length).toBe(nErr); // rate-limited
    expect(v.game.world.events.some(e => e.e === 'out_of_ammo')).toBe(false);
    const before = total();
    v.step(4);
    expect(v.ship.rack).toBeGreaterThanOrEqual(1); // 0.6 × 0.9 rounds/s
    expect(total()).toBe(before); // moved, not minted
    expect(total()).toBeLessThanOrEqual(v.ship.maxAmmo);
  });

  it('flag ON: a solo skiff is never soft-locked; a loader at the crate refills faster; buying respects ammo + rack', () => {
    AMMO_RACK.enabled = true;
    const v = voyage('light_skiff');
    let shots = 0;
    for (let i = 0; i < 60; i++) {
      for (const side of ['port', 'starboard', 'bow'] as const) {
        const a = v.ship.ammo + v.ship.rack;
        v.cap.send({ t: 'fire', side });
        if (v.ship.ammo + v.ship.rack < a) shots++;
      }
      v.step(1);
    }
    expect(shots).toBeGreaterThan(20); // ~0.54 rounds/s sustained after the buffer
    // Loader: walk to the crate and hold F.
    const crate = deckPropsFor('light_skiff').ammoCrate;
    v.ship.rack = 0; v.ship.rackFill = 0; v.ship.ammo = 20;
    v.cap.send({ t: 'leave_station' });
    v.walkTo(v.cap, crate.x, crate.z + 0.4);
    v.cap.send({ t: 'interact', target: 'ammo_crate', on: true });
    expect(v.you(v.cap.id).deck).toMatchObject({ loading: true, atPost: false });
    v.step(4);
    const loaded = v.ship.rack;
    expect(loaded).toBeGreaterThanOrEqual(4); // (0.6 + 0.6) × 0.9 × 4 s
    v.cap.send({ t: 'interact', target: 'ammo_crate', on: false });
    expect(v.you(v.cap.id).deck!.loading).toBe(false);
    v.ship.ammo = v.ship.maxAmmo - v.ship.rack; // pool full
    const m = v.game.world.merchants[0];
    Object.assign(v.ship, { x: m.x + 10, z: m.z });
    v.cap.send({ t: 'trade', merchantId: m.id, op: 'buy', item: 'ammo', qty: 5 });
    const tr = [...v.cap.messages].reverse().find(x => x.t === 'trade_result') as Extract<ServerMessage, { t: 'trade_result' }>;
    expect(tr).toMatchObject({ ok: false, message: 'Your magazine is full' });
    expect(claimTolFor('light_skiff')).toBe(DECK.claimTolSkiff);
  });
});
