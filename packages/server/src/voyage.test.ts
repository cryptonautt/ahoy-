// Voyage loop on the REAL Game (same harness as islands-mod/runtime-game.test.ts): Guide -> fragment -> champion -> defeat line
// -> turn-in -> reward, then persistence through the land snapshot.
import { describe, expect, it } from 'vitest';
import { GATES, PROTOCOL_VERSION, TICK_RATE, VOYAGE, VOYAGE_CHAIN, VOYAGE_GATE, VOYAGE_ITEM, VOYAGE_NPC, championSpot, gatePos, gulletPosition, GULLET, VOYAGE_NPCS, npcPlaceAt, fishingSpots, voyageNpcPosition, VOYAGE_MERCHANT, VOYAGE_BAIT, VOYAGE_ROD, MERCHANT_SELL_MULT, DAY_LENGTH_MS, VOYAGE_HULL_READY_FLAG, VOYAGE_QUEST, VOYAGE_ITEM as VI, TOLLIVER, restPoints, readyDay, voyageDay, bindPoints, bindOf, clearOfIslands, BOARDING, islandById, islandNear, seabedDepth, DIVE, stormWall } from '@ahoy/shared';
import { Game } from './game.js';
import { SHIP_CLASSES } from '@ahoy/shared';
import { LandStore } from './land-store.js';

function setup() {
  let now = 1_800_000_000_000, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const jump = (ms: number) => { now += ms; };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  send({ t: 'launch', shipClass: 'light_skiff' });
  const place = (x: number, z: number) => {
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    ship.x = x; ship.z = z; ship.speed = 0;
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(pid)!;
    sw.state.x = x; sw.state.z = z; sw.ashore = true;
  };
  const last = (t: string) => [...msgs].reverse().find(m => m.t === t);
  /** Talk to the Gullet and pick the choice containing `pick`; returns what she said. */
  const talk = (pick?: string): string => {
    const g = npcPlaceAt(GULLET, now); place(g.x, g.z);
    send({ t: 'npc_talk', npc: VOYAGE_NPC.guide });
    const view = last('dialogue').view;
    const said = view.text;
    if (pick) {
      const c = view.choices.find((x: any) => x.text.includes(pick));
      expect(c, `choice ${pick} in ${JSON.stringify(view.choices)}`).toBeTruthy();
      send({ t: 'npc_choose', npc: VOYAGE_NPC.guide, node: view.node, index: c.index });
    }
    return said;
  };
  /** Defeat a champion the way combat does: hp to 0 with this player as last attacker. */
  const slay = (champ: string) => {
    const e = (game.island.combat.enemy(`${champ}:0`) as any);
    expect(e, `champion ${champ} spawned`).toBeTruthy();
    e.lastAttacker = pid; e.self.hp = 0;
    steps(0.2);
  };
  return { game, steps, send, pid, msgs, place, last, talk, slay, jump };
}

describe('voyage loop on the real Game', () => {
  it('spawns one named champion per faction step, on the right island, with the tuned hp', () => {
    const t = setup();
    for (const s of VOYAGE_CHAIN) {
      const e = t.game.island.combat.enemy(`${s.champion.id}:0`) as any;
      expect(e.def.id).toBe('elite');
      expect(e.def.hp).toBe(VOYAGE.steps[s.faction].hp);
      const p = championSpot(s);
      expect(e.ai.pos.x).toBeCloseTo(p.x, 3);
      expect(e.spawn.respawnSec).toBe(VOYAGE.champion.respawnSec);
    }
  });

  it('plays the first step end to end: fragment, defeat line, own follow-up, reward, then the next rumour', () => {
    const t = setup();
    const s0 = VOYAGE_CHAIN[0]!, s1 = VOYAGE_CHAIN[1]!;
    const gold0 = t.game.store.get(t.pid)!.gold;
    expect(t.talk('fragment')).toBe(s0.guide.rumour);
    expect(t.game.land.itemCount(t.pid, s0.fragment)).toBe(1);
    expect(t.talk()).toBe(s0.guide.waiting);
    t.slay(s0.champion.id);
    const defeat = t.last('dialogue').view;
    expect(defeat).toMatchObject({ npc: s0.champion.id, text: s0.champion.defeatLine, choices: [] });
    expect(t.talk(s0.champion.name)).toBe(s0.guide.followUp);
    expect(t.game.land.itemCount(t.pid, s0.gear)).toBe(1);
    expect(t.game.store.get(t.pid)!.gold).toBe(gold0 + VOYAGE.steps[s0.faction].gold);
    expect(t.last('dialogue').view.text).toBe(s1.guide.rumour);              // she moves straight on to the next rumour
    // a second kill / second turn-in never pays twice
    t.slay(s0.champion.id);
    expect(t.game.land.itemCount(t.pid, s0.gear)).toBe(1);
  });

  it('refuses to talk from across the island', () => {
    const t = setup();
    t.place(0, 0);
    t.send({ t: 'npc_talk', npc: VOYAGE_NPC.guide });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
  });

  it('progress, fragments, gear and gold survive a save/reload', () => {
    const t = setup();
    const s0 = VOYAGE_CHAIN[0]!;
    t.talk('fragment'); t.slay(s0.champion.id); t.talk(s0.champion.name);
    const reloaded = new LandStore();
    reloaded.restore(JSON.parse(JSON.stringify(t.game.land.snapshot())));
    const p = reloaded.progress(t.pid);
    expect(p.items[s0.fragment]).toBe(1);
    expect(p.items[s0.gear]).toBe(1);
    expect(p.quests[s0.quest]).toBe('claimed');
    expect(p.flags).toContain(`flag_voyage_${s0.faction}_done`);
  });
});

describe('gear that opens places (real Game)', () => {
  const sleepers = islandById('sleepers_isle')!;

  it('tide charm: no dive at Sleeper\'s Isle without it (with a reason), allowed with it', () => {
    const t = setup();
    // a diveable spot (deep enough) that is still inside the gate's reach of the isle
    let water = { x: 0, z: 0 };
    for (let r = sleepers.radius; r < sleepers.radius * 2.5; r += 2) {
      const x = sleepers.x + r, z = sleepers.z;
      if (islandNear(x, z, 2.5)?.id === 'sleepers_isle' && seabedDepth(x, z) >= DIVE.minWater + 0.5) { water = { x, z }; break; }
    }
    expect(water.x).not.toBe(0);
    const swimAt = (x: number, z: number) => {
      t.place(x, z);
      const sw = t.game.world.swimmers.get(t.pid)!; sw.ashore = false; sw.state.phase = 'swimming'; sw.breath = 30;
      return sw;
    };
    let sw = swimAt(water.x, water.z);
    t.msgs.length = 0;
    t.send({ t: 'dive', on: true });
    expect(sw.wantDive).toBeFalsy();
    expect(JSON.stringify(t.msgs)).toMatch(/Tide Reaver/);
    t.game.land.grant(t.pid, 'test:charm', { items: [{ item: VOYAGE_ITEM.gearTide, qty: 1 }] });
    t.send({ t: 'dive', on: true });
    expect(sw.wantDive).toBe(true);
  });

  it.skipIf(!VOYAGE.stormWall.enabled)('storm wall: a ship without the sail is stopped at the rim and told why; with the sail it sails in', () => {
    const t = setup();
    const w = stormWall();
    const ship = [...t.game.world.ships.values()].find(s => s.captainId === t.pid)!;
    ship.x = w.x + w.radius * 0.6; ship.z = w.z; ship.speed = 8;
    t.msgs.length = 0;
    t.steps(0.2);
    expect(Math.hypot(ship.x - w.x, ship.z - w.z)).toBeGreaterThan(w.radius);
    expect(ship.speed).toBeLessThan(8);
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    expect(t.last('quest_result').message).toMatch(/Stormcaller/);
    // notices are throttled
    const n = t.msgs.filter(m => m.t === 'quest_result').length;
    ship.x = w.x + w.radius * 0.6; t.steps(0.2);
    expect(t.msgs.filter(m => m.t === 'quest_result').length).toBe(n);
    // with the sail aboard the wall lets the ship through
    t.game.land.grant(t.pid, 'test:sail', { items: [{ item: VOYAGE_ITEM.gearStorm, qty: 1 }] });
    ship.x = w.x + w.radius * 0.6; ship.z = w.z; ship.speed = 0;
    t.steps(0.5);
    expect(Math.hypot(ship.x - w.x, ship.z - w.z)).toBeLessThan(w.radius);
  });

  it('gates: no gear -> hint, right gear -> opens once and the cache is paid once per player', () => {
    const t = setup();
    for (const [id, item, flag] of [[VOYAGE_GATE.saltCave, VOYAGE_ITEM.gearSalt, 'flag_salt_cave_open'], [VOYAGE_GATE.rumourBarrier, VOYAGE_ITEM.gearEmber, 'flag_rumour_barrier_broken']] as const) {
      const g = GATES.find(x => x.id === id)!, p = gatePos(g)!;
      t.place(p.x, p.z);
      t.send({ t: 'isl_gate', gateId: id });
      expect(t.last('isl_gate')).toMatchObject({ ok: false, reason: g.hint });
      expect(t.game.land.hasWorldFlag(flag)).toBe(false);
      t.game.land.grant(t.pid, `test:${item}`, { items: [{ item, qty: 1 }] });
      const gold0 = t.game.store.get(t.pid)!.gold;
      t.send({ t: 'isl_gate', gateId: id });
      expect(t.last('isl_gate')).toMatchObject({ ok: true, opened: true });
      expect(t.game.land.hasWorldFlag(flag)).toBe(true);
      expect(t.game.store.get(t.pid)!.gold).toBe(gold0 + g.reward!.gold!);
      t.send({ t: 'isl_gate', gateId: id });
      expect(t.last('isl_gate')).toMatchObject({ ok: true, opened: false });
      expect(t.game.store.get(t.pid)!.gold).toBe(gold0 + g.reward!.gold!);     // not paid twice
    }
  });
});

describe('fishing economy (real Game)', () => {
  const F = VOYAGE.fishing;
  const walker = (id: string, t: { game: { now(): number } }) => npcPlaceAt(VOYAGE_NPCS.find(n => n.id === id)!, t.game.now());   // NPCs walk about by the clock
  const landing = (t: { game: { now(): number } }) => walker(VOYAGE_NPC.fisher, t);
  const spot = () => fishingSpots().find(s => s.islandId === 'saltborn_cay')!;
  it('buy rod + bait from Old Marrow, cast, sell the catch to the Quartermaster, and it all persists', () => {
    const t = setup();
    t.game.store.get(t.pid)!.gold = 500;
    let gold = t.game.store.get(t.pid)!.gold;
    // not ashore at a rack yet: refused with a reason
    const sp = spot();
    t.place(sp.x, sp.z);
    t.msgs.length = 0;
    t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/fishing rod/);
    // buy the tackle at Net Landing
    const m = landing(t); t.place(m.x, m.z);
    t.send({ t: 'isl_buy', merchantId: VOYAGE_MERCHANT.fisher, item: VOYAGE_ROD, qty: 1 });
    expect(t.last('isl_tx')).toMatchObject({ ok: true });
    t.send({ t: 'isl_buy', merchantId: VOYAGE_MERCHANT.fisher, item: VOYAGE_BAIT, qty: 20 });
    expect(t.last('isl_tx')).toMatchObject({ ok: true });
    expect(t.game.store.get(t.pid)!.gold).toBe(gold - F.rodPrice - 20 * F.baitPrice);
    expect(t.game.land.itemCount(t.pid, VOYAGE_ROD)).toBe(1);
    // too far from any rack
    t.place(0, 0);
    t.msgs.length = 0; t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/no fishing rack/);
    // fish until the bait runs out; every cast costs one bait, the cooldown is honoured
    t.place(sp.x, sp.z);
    let caught = 0, casts = 0;
    for (let i = 0; i < 20; i++) {
      t.send({ t: 'isl_fish', spot: sp.id }); casts++;
      t.send({ t: 'isl_fish', spot: sp.id });                       // immediate recast: refused by the cooldown
      t.steps(F.castCooldownSec + 0.1);
    }
    for (const f of F.fish) caught += t.game.land.itemCount(t.pid, f.id);
    expect(t.game.land.itemCount(t.pid, VOYAGE_BAIT)).toBe(0);
    expect(casts).toBe(20);
    expect(caught).toBeGreaterThan(5);                               // 20 casts at ~75% bite
    expect(caught).toBeLessThanOrEqual(20);
    t.msgs.length = 0; t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/bait/);
    // sell everything to the quartermaster
    t.place(m.x, m.z);
    gold = t.game.store.get(t.pid)!.gold;
    let expected = 0;
    for (const f of F.fish) {
      const n = t.game.land.itemCount(t.pid, f.id);
      if (!n) continue;
      expected += n * Math.floor(f.sell * MERCHANT_SELL_MULT);
      t.send({ t: 'isl_sell', merchantId: VOYAGE_MERCHANT.quartermaster, item: f.id, qty: n });
      expect(t.last('isl_tx')).toMatchObject({ ok: true });
    }
    expect(t.game.store.get(t.pid)!.gold).toBe(gold + expected);
    for (const f of F.fish) expect(t.game.land.itemCount(t.pid, f.id)).toBe(0);
    // rod survives a reload
    const reloaded = new LandStore();
    reloaded.restore(JSON.parse(JSON.stringify(t.game.land.snapshot())));
    expect(reloaded.progress(t.pid).items[VOYAGE_ROD]).toBe(1);
  });
  it('a miss still spends the bait and tells the player', () => {
    const t = setup();
    const sp = spot(); t.place(sp.x, sp.z);
    t.game.land.grant(t.pid, 'test:rod', { items: [{ item: VOYAGE_ROD, qty: 1 }, { item: VOYAGE_BAIT, qty: 1 }] });
    (t.game.island as any).lootRng = () => 0.9999;                  // force "no bite"
    t.msgs.length = 0; t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/Nothing bites/);
    expect(t.game.land.itemCount(t.pid, VOYAGE_BAIT)).toBe(0);
    expect(t.last('quest_state').progress.items[VOYAGE_BAIT]).toBeUndefined();   // client is told the bait is gone
  });
});

describe('home port / bind point (real Game)', () => {
  const [a, b] = bindPoints().filter(p => p.islandId !== 'sleepers_isle');
  const kill = (t: ReturnType<typeof setup>) => { const sw = t.game.world.swimmers.get(t.pid)!; sw.pendingDamage = 9999; t.steps(0.2); return sw; };

  it('set at the lighthouse: refused from afar, accepted in reach, replaced by a later choice, and saved', () => {
    const t = setup();
    t.place(0, 0);
    t.msgs.length = 0; t.send({ t: 'isl_bind', point: a!.id });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    t.place(a!.x, a!.z);
    t.send({ t: 'isl_bind', point: a!.id });
    expect(t.last('quest_result')).toMatchObject({ ok: true, message: expect.stringContaining(a!.name) });
    expect(bindOf(t.game.land.progress(t.pid).flags)).toBe(a!.id);
    expect(bindOf(t.last('quest_state').progress.flags)).toBe(a!.id);       // the client is told
    t.place(b!.x, b!.z);
    t.send({ t: 'isl_bind', point: b!.id });
    expect(bindOf(t.game.land.progress(t.pid).flags)).toBe(b!.id);
    t.send({ t: 'isl_bind', point: 'bind_nowhere' });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    const reloaded = new LandStore();
    reloaded.restore(JSON.parse(JSON.stringify(t.game.land.snapshot())));
    expect(bindOf(reloaded.progress(t.pid).flags)).toBe(b!.id);
  });

  it('dying ashore on the bound island wakes you at its lighthouse, on foot, at full health', () => {
    const t = setup();
    t.place(a!.x, a!.z); t.send({ t: 'isl_bind', point: a!.id });
    t.place(a!.x + 6, a!.z + 6);
    const sw = kill(t);
    expect(sw.state.phase).toBe('dead');
    t.steps(6);                                                            // respawn timer
    const after = t.game.world.swimmers.get(t.pid)!;
    expect(after).toBeTruthy();                                            // still ashore, not sent back aboard
    expect(after.state.phase).toBe('swimming');
    expect(after.ashore).toBe(true);
    expect(after.state.hp).toBe(BOARDING.maxHp);
    expect(Math.hypot(after.state.x - a!.x, after.state.z - a!.z)).toBeLessThan(1);
  });

  it('dying ashore on a different island (or with no home port) goes back aboard exactly as before', () => {
    const t = setup();
    t.place(a!.x, a!.z); t.send({ t: 'isl_bind', point: a!.id });
    t.place(b!.x, b!.z);
    kill(t); t.steps(6);
    expect(t.game.world.swimmers.get(t.pid)).toBeUndefined();
    const u = setup();                                                     // never bound
    u.place(a!.x, a!.z);
    kill(u); u.steps(6);
    expect(u.game.world.swimmers.get(u.pid)).toBeUndefined();
  });

  it('a bound player launches in open sea off the home port island; an unbound one at their faction harbor', () => {
    const now = 1_800_000_000_000;
    const game = new Game({ now: () => now, rng: () => 0.5, log: () => {} });
    const msgs: any[] = [];
    const conn = game.connect(m => msgs.push(m), () => {});
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
    game.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
    const pid = msgs.find(m => m.t === 'welcome').playerId;
    game.land.progress(pid).flags.push(`bind:${a!.id}`);
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    expect(ship.x).toBeCloseTo(a!.seaX, 3);
    expect(ship.z).toBeCloseTo(a!.seaZ, 3);
    expect(clearOfIslands(ship.x, ship.z, 40)).toBe(true);
  });
});

describe('shipwright + tavern rest (real Game)', () => {
  const S = VOYAGE.shipwright;
  const wright = (t: { game: { now(): number } }) => npcPlaceAt(VOYAGE_NPCS.find(n => n.id === VOYAGE_NPC.wright)!, t.game.now());
  const rest = () => restPoints().find(r => r.islandId === 'saltborn_cay')!;
  const talkTo = (t: ReturnType<typeof setup>, pick?: string) => {
    const w = wright(t); t.place(w.x, w.z);
    t.send({ t: 'npc_talk', npc: VOYAGE_NPC.wright });
    const view = t.last('dialogue').view;
    if (pick) { const c = view.choices.find((x: any) => x.text.includes(pick)); expect(c, pick).toBeTruthy(); t.send({ t: 'npc_choose', npc: VOYAGE_NPC.wright, node: view.node, index: c.index }); }
    return view;
  };
  const flags = (t: ReturnType<typeof setup>) => t.game.land.progress(t.pid).flags;

  it('accept hint: the dialogue view tells the client which choice starts a quest', () => {
    const t = setup();
    const view = talkTo(t);
    expect(view.choices.find((c: any) => c.accept)?.accept).toBe(VOYAGE_QUEST.hull);
  });

  it('deliver supplies -> timer starts -> not ready -> rest pays and finishes it -> plating -> stronger hull, and it all persists', () => {
    const t = setup();
    t.game.store.get(t.pid)!.gold = 100;
    talkTo(t, 'fetch');
    t.game.land.grant(t.pid, 'test:wood', { items: [{ item: S.supplyItem, qty: S.supplyQty }] });
    talkTo(t, 'Hand over');
    expect(t.game.land.itemCount(t.pid, S.supplyItem)).toBe(0);
    const day0 = voyageDay(flags(t), t.game.now());
    expect(readyDay(flags(t))).toBe(day0 + S.readyAfterDays);               // "ready by tomorrow"
    expect(flags(t)).not.toContain(VOYAGE_HULL_READY_FLAG);
    expect(talkTo(t).text).toMatch(/ready by tomorrow/i);
    // rest at the tavern: refused from afar, charged at the door
    t.place(0, 0); t.msgs.length = 0; t.send({ t: 'isl_rest', point: rest().id });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    t.place(rest().x, rest().z);
    t.send({ t: 'isl_rest', point: rest().id });
    expect(t.last('quest_result')).toMatchObject({ ok: true });
    expect(t.game.store.get(t.pid)!.gold).toBe(100 - VOYAGE.rest.price);
    expect(voyageDay(flags(t), t.game.now())).toBe(day0 + VOYAGE.rest.days);
    expect(flags(t)).toContain(VOYAGE_HULL_READY_FLAG);
    expect(readyDay(flags(t))).toBeUndefined();
    // collect the plating
    talkTo(t, 'Fit it');
    expect(t.game.land.itemCount(t.pid, VI.plating)).toBe(1);
    // every ship launched afterwards is plated
    const base = SHIP_CLASSES.light_skiff.maxHull;
    t.send({ t: 'launch', shipClass: 'light_skiff' });
    const ship = [...t.game.world.ships.values()].find(s => s.captainId === t.pid)!;
    expect(ship.maxHull).toBeGreaterThan(Math.round(base * 0.5));
    expect(ship.maxHull).toBe(ship.hull);
    const reloaded = new LandStore();
    reloaded.restore(JSON.parse(JSON.stringify(t.game.land.snapshot())));
    expect(reloaded.progress(t.pid).items[VI.plating]).toBe(1);
    expect(reloaded.progress(t.pid).quests[VOYAGE_QUEST.hull]).toBe('claimed');
  });

  it('plating really adds the configured share of hull', () => {
    const plain = setup(), plated = setup();
    plated.game.land.grant(plated.pid, 'test:plate', { items: [{ item: VI.plating, qty: 1 }] });
    // setup() launches immediately, so compare a second launch after returning to the lobby is unnecessary: relaunch both fresh
    const hullOf = (t: ReturnType<typeof setup>) => [...t.game.world.ships.values()].find(s => s.captainId === t.pid)!.maxHull;
    const a = hullOf(plain);
    // launch a second ship for the plated player on a fresh game
    const g = new Game({ now: () => 1_800_000_000_000, rng: () => 0.5, log: () => {} });
    const msgs: any[] = []; const conn = g.connect(m => msgs.push(m), () => {});
    g.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'P' }); g.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
    const pid = msgs.find(m => m.t === 'welcome').playerId;
    g.land.grant(pid, 'test:plate', { items: [{ item: VI.plating, qty: 1 }] });
    g.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const b = [...g.world.ships.values()].find(s => s.captainId === pid)!.maxHull;
    expect(b).toBe(Math.round(a * (1 + S.hullBonusFrac)));
    void hullOf(plated);
  });

  it('real time also finishes the work: a day passing flags it without any rest', () => {
    const t = setup();
    talkTo(t, 'fetch');
    t.game.land.grant(t.pid, 'test:wood', { items: [{ item: S.supplyItem, qty: S.supplyQty }] });
    talkTo(t, 'Hand over');
    t.steps(2);
    expect(flags(t)).not.toContain(VOYAGE_HULL_READY_FLAG);
    t.jump(DAY_LENGTH_MS + 1000);
    t.steps(2);
    expect(flags(t)).toContain(VOYAGE_HULL_READY_FLAG);
    expect(t.last('quest_result').message).toMatch(/hull/);
  });

  it('refuses to rest without the gold, and never charges for the refusal', () => {
    const t = setup();
    t.game.store.get(t.pid)!.gold = VOYAGE.rest.price - 1;
    t.place(rest().x, rest().z);
    t.send({ t: 'isl_rest', point: rest().id });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    expect(t.game.store.get(t.pid)!.gold).toBe(VOYAGE.rest.price - 1);
    expect(flags(t).some(f => f.startsWith('rest:'))).toBe(false);
  });
});
