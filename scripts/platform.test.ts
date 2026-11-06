import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Game } from '../packages/server/src/game.js';
import { Accounts } from '../packages/server/src/accounts.js';
import { ProfileStore } from '../packages/server/src/profiles.js';
import { validate } from '../packages/server/src/session.js';
import { settleWarIfDue } from '../packages/server/src/war.js';
import { LOBBY, NETWORK, NPC_CREW, PRIZE_POOL, PROTOCOL_VERSION, WAR, type ClientMessage, type ServerMessage } from '../packages/shared/src/index.js';

const dirs: string[] = [];
function temp() { const dir = mkdtempSync(join(tmpdir(), 'ahoy-platform-')); dirs.push(dir); return dir; }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function client(game: Game, name = 'Tester', token?: string) {
  const messages: ServerMessage[] = [], conn = game.connect(m => messages.push(structuredClone(m)));
  const send = (m: ClientMessage) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name, token });
  const welcome = messages.find(m => m.t === 'welcome')!;
  if (welcome.t !== 'welcome') throw new Error('No welcome');
  return { messages, conn, send, token: welcome.token, player: game.players.get(welcome.playerId)! };
}
describe('v2 platform validation and migration', () => {
  it.each([
    { t: 'register', username: 'Pirate_1', password: 'longpassword' }, { t: 'login', username: 'Pirate_1', password: 'longpassword' },
    { t: 'tutorial_done' }, { t: 'launch', shipClass: 'light_skiff', npcCrew: 2 }, { t: 'assign_npc', station: 'repair', count: 1 },
    { t: 'jump_overboard' }, { t: 'swim', dx: 1, dz: -1 }, { t: 'climb' }, { t: 'return_to_ship' },
    { t: 'board_action', action: null }, { t: 'board_action', action: { kind: 'inspect' } },
    { t: 'board_action', action: { kind: 'steal', cargo: 'treasure' } },
    { t: 'board_action', action: { kind: 'damage', component: 'mast' } },
    { t: 'board_action', action: { kind: 'plant', effect: 'flood' } },
    { t: 'board_action', action: { kind: 'plant', effect: 'disable_battery', side: 'bow' } },
  ])('accepts v2 intent %j', message => expect(validate(message).ok).toBe(true));
  it.each([
    { t: 'register', username: 'ab', password: 'longpassword' }, { t: 'login', username: 'Pirate', password: 'short' },
    { t: 'launch', shipClass: 'light_skiff', npcCrew: 3 }, { t: 'launch', shipClass: 'light_skiff', npcCrew: 0.5 },
    { t: 'assign_npc', station: 'helm', count: 1 }, { t: 'assign_npc', station: 'repair', count: -1 },
    { t: 'swim', dx: NaN, dz: 0 }, { t: 'board_action', action: { kind: 'plant', effect: 'disable_battery' } },
    { t: 'board_action', action: { kind: 'steal', cargo: 'gold' } },
  ])('rejects malformed v2 intent %j', message => expect(validate(message).ok).toBe(false));
  it('migrates old profiles and initializes independent skills', () => {
    const dir = temp(), store = new ProfileStore(null, 1), a = store.create('Old');
    const legacy = { ...a.profile } as Partial<typeof a.profile>;
    delete legacy.xp; delete legacy.skills; delete legacy.account; delete legacy.tutorialDone;
    writeFileSync(join(dir, 'profiles.json'), JSON.stringify({ ...store.snapshot(), profiles: [legacy] }));
    const loaded = new ProfileStore(dir, 1); loaded.load();
    expect(loaded.get(a.profile.id)).toMatchObject({ xp: 0, skills: { sailing: 0 }, account: null, tutorialDone: false });
    const b = loaded.create('New'); b.profile.skills.sailing = 10;
    expect(loaded.get(a.profile.id)!.skills.sailing).toBe(0);
  });
});
describe('accounts', () => {
  it('persists salted hashes, logs in case-insensitively and rejects duplicate names', async () => {
    const dir = temp(), accounts = new Accounts(dir);
    await accounts.authenticate('register', 'Captain', 'test-password-1', 'p1', 1, 'ip1', 0);
    const raw = readFileSync(join(dir, 'accounts.json'), 'utf8');
    expect(raw).not.toContain('test-password-1'); expect(JSON.parse(raw)[0].salt).toHaveLength(32);
    const loaded = new Accounts(dir);
    expect(await loaded.authenticate('login', 'CAPTAIN', 'test-password-1', 'guest', 2, 'ip2', 0)).toEqual({ profileId: 'p1', username: 'Captain' });
    await expect(loaded.authenticate('register', 'captain', 'test-password-2', 'p2', 3, 'ip3', 0)).rejects.toThrow('exists');
    await expect(loaded.authenticate('login', 'captain', 'wrong-password', 'guest', 4, 'ip4', 0)).rejects.toThrow('Invalid');
  });
  it('limits attempts by IP even when connections change', async () => {
    const accounts = new Accounts(null);
    for (let i = 0; i < 5; i++) await expect(accounts.authenticate('login', 'missing', 'long-password', 'p', i, 'same-ip', 0)).rejects.toThrow('Invalid');
    await expect(accounts.authenticate('login', 'missing', 'long-password', 'p', 99, 'same-ip', 0)).rejects.toThrow('Too many');
  });
  it('serializes registration of the same name', async () => {
    const a = new Accounts(null);
    const outcomes = await Promise.allSettled([a.authenticate('register', 'Captain', 'long-password', 'p1', 1, 'a', 0), a.authenticate('register', 'CAPTAIN', 'long-password', 'p2', 2, 'b', 0)]);
    expect(outcomes.filter(o => o.status === 'fulfilled')).toHaveLength(1);
  });
  it('prevents two concurrent accounts attaching to the same profile', async () => {
    const a = new Accounts(null);
    const outcomes = await Promise.allSettled([a.authenticate('register', 'First', 'long-password', 'p', 1, 'a', 0), a.authenticate('register', 'Second', 'long-password', 'p', 2, 'b', 0)]);
    expect(outcomes.filter(o => o.status === 'fulfilled')).toHaveLength(1);
  });
});
describe('platform integration', () => {
  it('filters distant entities, retains own state, omits unchanged lists and refreshes them on schedule', () => {
    let now = 1000;
    const game = new Game({ now: () => now, log: () => {} }), a = client(game), b = client(game, 'Distant');
    a.send({ t: 'choose_faction', faction: 'saltborn' }); b.send({ t: 'choose_faction', faction: 'ember_fleet' });
    a.send({ t: 'launch', shipClass: 'light_skiff' }); b.send({ t: 'launch', shipClass: 'light_skiff' });
    const ship = game.shipOf(a.player)!, distant = game.shipOf(b.player)!;
    ship.x = 0; ship.z = 0; distant.x = 1100; distant.z = 1100;
    for (const npc of game.world.ships.values()) if (npc.isNpc) { npc.x = -1100; npc.z = 0; }
    game.world.merchants[0].x = 100; game.world.merchants[0].z = 0;
    const step = () => { for (let i = 0; i < 2; i++) { now += 50; game.step(); } };
    const latest = () => a.messages.filter(m => m.t === 'snapshot').at(-1)!;
    step();
    expect(latest().ships.map(s => s.id)).toContain(ship.id);
    expect(latest().ships.map(s => s.id)).not.toContain(distant.id);
    expect(latest().you?.shipId).toBe(ship.id);
    expect(latest().merchants).toBeDefined();
    step(); expect(latest().merchants).toBeUndefined();
    now += NETWORK.staticResendSec * 1000; step(); expect(latest().merchants).toBeDefined();
    game.world.merchants[0].x = 1100; step();
    expect(latest().merchants?.some(m => m.id === game.world.merchants[0].id)).toBe(false);
  });
  it('registers current identity, logs in from a fresh device and refuses account changes at sea', async () => {
    const game = new Game({ log: () => {} }), a = client(game, 'AccountOwner');
    a.send({ t: 'register', username: 'Captain', password: 'long-password' });
    await expect.poll(() => a.messages.some(m => m.t === 'auth_result' && m.ok)).toBe(true);
    const ownerId = a.conn.playerId;
    expect(game.store.get(ownerId!)!.account).toBe('Captain');
    const b = client(game, 'NewDevice');
    b.send({ t: 'login', username: 'CAPTAIN', password: 'long-password' });
    await expect.poll(() => b.messages.some(m => m.t === 'auth_result' && m.ok)).toBe(true);
    expect(b.conn.playerId).toBe(ownerId); expect(a.conn.playerId).toBeNull();
    expect(b.messages.filter(m => m.t === 'welcome')).toHaveLength(2);
    b.send({ t: 'choose_faction', faction: 'saltborn' }); b.send({ t: 'launch', shipClass: 'light_skiff' });
    b.send({ t: 'login', username: 'Captain', password: 'long-password' });
    expect(b.messages.at(-1)).toMatchObject({ t: 'auth_result', ok: false });
  });
  it('charges NPC hire cost, rejects unaffordable launch and persists tutorial status', () => {
    const game = new Game({ log: () => {} }), c = client(game);
    c.send({ t: 'tutorial_done' }); expect(c.player.profile.tutorialDone).toBe(true);
    c.send({ t: 'choose_faction', faction: 'saltborn' });
    c.player.profile.gold = 0;
    c.send({ t: 'launch', shipClass: 'light_skiff', npcCrew: 1 }); expect(c.player.shipId).toBeNull();
    c.player.profile.gold = 100;
    c.send({ t: 'launch', shipClass: 'light_skiff', npcCrew: 2 });
    expect(c.player.profile.gold).toBe(100 - 2 * NPC_CREW.hireCost);
    expect(game.shipOf(c.player)?.npcCrew).toBe(2);
  });
  it('restores the atomic profile and voyage checkpoint and reconnects crew', () => {
    const dir = temp(), game = new Game({ dataDir: dir, log: () => {} }), c = client(game);
    c.send({ t: 'choose_faction', faction: 'saltborn' }); c.send({ t: 'launch', shipClass: 'light_skiff', npcCrew: 1 });
    const ship = game.shipOf(c.player)!; ship.purse = 321; ship.cargo.treasure = 2; ship.sail = 3;
    const crew = client(game, 'Crew'); crew.send({ t: 'choose_faction', faction: 'saltborn' }); crew.send({ t: 'join_crew', shipId: ship.id });
    game.stop();
    const restored = new Game({ dataDir: dir, log: () => {} }), again = client(restored, 'Tester', c.token), mate = client(restored, 'Crew', crew.token);
    expect(again.player.shipId).toBe(ship.id); expect(mate.player.shipId).toBe(ship.id);
    expect(restored.shipOf(again.player)).toMatchObject({ purse: 321, cargo: { treasure: 2 }, sail: 0, npcCrew: 1 });
    expect(again.messages.some(m => m.t === 'voyage_start')).toBe(true);
    expect(mate.messages.some(m => m.t === 'voyage_start')).toBe(true);
  });
  it('restores swimmer position and loot without resuming held swim/action intents', () => {
    const dir = temp(), game = new Game({ dataDir: dir, log: () => {} }), c = client(game);
    c.send({ t: 'choose_faction', faction: 'saltborn' }); c.send({ t: 'launch', shipClass: 'light_skiff' });
    c.send({ t: 'jump_overboard' }); c.send({ t: 'swim', dx: 1, dz: 0 });
    const swimmer = game.world.swimmers.get(c.player.id)!;
    expect(swimmer).toBeDefined(); swimmer.state.carried.treasure = 2; swimmer.state.hp = 19;
    game.stop();
    const loaded = new Game({ dataDir: dir, log: () => {} }), again = client(loaded, 'Tester', c.token);
    expect(loaded.world.swimmers.get(c.player.id)).toMatchObject({ dir: { x: 0, z: 0 }, action: null, state: { hp: 19, carried: { treasure: 2 }, x: swimmer.state.x, z: swimmer.state.z } });
    expect(loaded.world.youState(again.player.id)?.swimmer?.carried.treasure).toBe(2);
  });
  it('honors test war duration, persists reset state and bounds history', () => {
    const previous = process.env.AHOY_WAR_SECONDS;
    process.env.AHOY_WAR_SECONDS = '2';
    try {
      let now = 1000; const dir = temp(), game = new Game({ dataDir: dir, now: () => now, log: () => {} }), c = client(game);
      expect(game.store.warInfo().endsAt).toBe(3000);
      for (let i = 0; i < PRIZE_POOL.historyKept + 2; i++) { now = game.store.warInfo().endsAt; settleWarIfDue(game); }
      expect(game.store.history).toHaveLength(PRIZE_POOL.historyKept);
      const loaded = new Game({ dataDir: dir, now: () => now, log: () => {} });
      expect(loaded.store.warNumber).toBe(game.store.warNumber);
      expect(loaded.store.history).toEqual(game.store.history);
      expect(loaded.store.byToken(c.token)?.xp).toBe(0);
    } finally { if (previous === undefined) delete process.env.AHOY_WAR_SECONDS; else process.env.AHOY_WAR_SECONDS = previous; }
  });
  it('settles active loot, converts XP/skills, funds pool and preserves permanent identity', () => {
    let now = 1000; const game = new Game({ now: () => now, log: () => {} }), c = client(game);
    c.send({ t: 'choose_faction', faction: 'saltborn' }); c.send({ t: 'launch', shipClass: 'light_skiff' });
    const ship = game.shipOf(c.player)!; ship.purse = 200;
    c.player.profile.xp = 100; c.player.profile.skills.sailing = 100; c.player.profile.account = 'Captain'; c.player.profile.tutorialDone = true;
    now = game.store.warInfo().endsAt;
    expect(settleWarIfDue(game)).toBe(true);
    expect(game.store.warNumber).toBe(2); expect(game.store.history).toHaveLength(1);
    expect(Object.values(game.store.history[0].prizes).reduce((a, b) => a + b, 0)).toBe(PRIZE_POOL.seed + 10);
    expect(c.player.profile).toMatchObject({ gold: LOBBY.startingGold, seaShards: Math.floor((LOBBY.startingGold + 200) / WAR.goldToShardRate), xp: 0, skills: { sailing: 0 }, account: 'Captain', tutorialDone: true, faction: null });
    expect(c.player.shipId).toBeNull(); expect(c.messages.some(m => m.t === 'war_ended')).toBe(true);
    expect(settleWarIfDue(game)).toBe(false);
  });
  it('keeps fractional contributions until a whole coin accrues', () => {
    const store = new ProfileStore(null, 0);
    for (let i = 0; i < 20; i++) store.fundExtraction(1);
    expect(store.prizePool).toBe(PRIZE_POOL.seed + 1); expect(store.contributionRemainder).toBeCloseTo(0);
  });
  it('caps concurrent connections at NETWORK.maxPlayers', () => {
    const game = new Game({ log: () => {} });
    for (let i = 0; i < NETWORK.maxPlayers; i++) game.connect(() => {});
    expect(() => game.connect(() => {})).toThrow('full');
  });
});
