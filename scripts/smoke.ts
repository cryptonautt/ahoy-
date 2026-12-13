/** Run from the repository root: npx tsx scripts/smoke.ts */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebSocket as WebSocketType } from 'ws';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../packages/shared/src/protocol.js';
import { EXTRACTION, HARBOR_POSITIONS, HARBOR_RADIUS, LOBBY, SHIP_CLASSES, NPC_CREW } from '../packages/shared/src/balance.js';
import { STATIONS, type FactionId, type SailLevel } from '../packages/shared/src/types.js';
import { wrapAngle } from '../packages/shared/src/rules/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const requireServer = createRequire(new URL('../packages/server/package.json', import.meta.url));
const WebSocket = requireServer('ws') as typeof WebSocketType;
const port = 8898;
type Snapshot = Extract<ServerMessage, { t: 'snapshot' }>;
let server: ChildProcess | undefined;
let serverLog = '';
const bots: Bot[] = [];
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  for (const bot of bots) bot.ws.terminate();
  // Load tsx in the server process directly (equivalent to npx tsx), so there
  // is no npm/shell/CLI intermediary that could leave a server orphaned.
  if (server && server.exitCode === null) server.kill('SIGTERM');
}
process.on('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { cleanup(); process.exit(1); });
const deadline = setTimeout(() => {
  console.error('FAIL overall timeout (120 seconds)');
  console.error(serverLog); cleanup(); process.exit(1);
}, 120_000);

async function until(predicate: () => boolean, label: string, timeout = 8_000) {
  const end = Date.now() + timeout;
  while (!predicate()) {
    if (server && (server.exitCode !== null || server.signalCode !== null)) throw new Error(`Server exited during ${label}`);
    if (Date.now() >= end) throw new Error(`Timed out: ${label}`);
    await delay(50);
  }
}
async function check(label: string, action: () => Promise<void>) {
  try { await action(); console.log(`PASS ${label}`); }
  catch (error) { console.error(`FAIL ${label}`); throw error; }
}
function portOpen(): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    const done = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.once('connect', () => done(true)); socket.once('error', () => done(false));
    socket.setTimeout(300, () => done(false));
  });
}
class Bot {
  ws: WebSocketType;
  messages: ServerMessage[] = [];
  snapshot?: Snapshot;
  playerId = '';
  seq = 0;
  look = 12345;
  failure?: Error;
  constructor(readonly name: string, readonly faction: FactionId) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}`);
    bots.push(this);
    this.ws.on('message', raw => {
      try {
        const message = JSON.parse(raw.toString()) as ServerMessage;
        this.messages.push(message);
        if (message.t === 'snapshot') {
          this.snapshot = message;
          if (message.you && message.you.ship.ammo < 0) this.failure = new Error(`${name}: negative ammo`);
        }
        if (message.t === 'welcome') this.playerId = message.playerId;
      } catch (error) { this.failure = error instanceof Error ? error : new Error(String(error)); }
    });
    this.ws.on('error', error => { this.failure = error; });
  }
  send(message: ClientMessage) {
    if (this.failure) throw this.failure;
    this.ws.send(JSON.stringify(message));
  }
  async wait(predicate: () => boolean, label: string, timeout?: number) {
    await until(() => {
      if (this.failure) throw this.failure;
      return predicate();
    }, `${this.name}: ${label}`, timeout);
  }
  get ship() { return this.snapshot?.ships.find(s => s.id === this.snapshot?.you?.shipId); }
  input(sail: SailLevel, steer = 0) { this.send({ t: 'input', seq: ++this.seq, sail, steer }); }
  async launch(npcCrew = 0, register = false) {
    await this.wait(() => this.ws.readyState === WebSocket.OPEN, 'WebSocket open');
    this.send({ t: 'hello', v: PROTOCOL_VERSION, name: this.name });
    await this.wait(() => this.messages.some(m => m.t === 'welcome' && m.v === PROTOCOL_VERSION && !!m.token), 'welcome');
    this.send({ t: 'set_appearance', look: this.look });
    await this.wait(() => this.messages.some(m => m.t === 'profile' && m.profile.look === this.look), 'appearance saved');
    if (register) {
      this.send({ t: 'register', username: this.name, password: 'SmokeOnlyPassword42' });
      await this.wait(() => this.messages.some(m => m.t === 'auth_result' && m.ok), 'account registration');
    }
    this.send({ t: 'choose_faction', faction: this.faction });
    await this.wait(() => this.messages.some(m => m.t === 'profile' && m.profile.faction === this.faction), 'faction selected');
    this.send({ t: 'buy_ammo_pack', count: 1 });
    await this.wait(() => this.messages.some(m => m.t === 'profile' && m.profile.ammoPacks === 1 && m.profile.gold === LOBBY.startingGold - LOBBY.ammoPackPrice), 'ammo pack purchased');
    this.send({ t: 'launch', shipClass: 'light_skiff', npcCrew });
    await this.wait(() => this.messages.some(m => m.t === 'voyage_start') && !!this.ship && !!this.snapshot?.you, 'voyage and snapshot');
    assert(this.snapshot!.you!.ship.ammo > 0);
    assert(this.ship!.crew.some(c => c.id === this.playerId && c.look === this.look && c.isCaptain && !c.isNpc));
    assert.equal(this.ship!.crew.filter(c => c.isNpc).length, npcCrew);
    assert.equal(this.snapshot!.you!.ship.npcCrew, npcCrew);
    assert(this.messages.some(m => m.t === 'profile' && m.profile.gold === LOBBY.startingGold - LOBBY.ammoPackPrice - npcCrew * NPC_CREW.hireCost));
  }
}

try {
  await check('server startup on port 8898', async () => {
    assert.equal(await portOpen(), false, 'Port 8898 is already occupied; refusing to test an unrelated server');
    server = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/index.ts'], {
      cwd: root, env: { ...process.env, PORT: String(port), AHOY_PERSIST: '0', AHOY_WAR_SECONDS: '90' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.on('error', error => { serverLog += error.message; });
    for (const stream of [server.stdout, server.stderr]) stream?.on('data', data => { serverLog = (serverLog + data.toString()).slice(-12000); });
    const end = Date.now() + 20_000;
    while (!(await portOpen())) {
      assert(server.exitCode === null, `Server exited: ${serverLog}`);
      assert(Date.now() < end, `Server did not listen: ${serverLog}`);
      await delay(100);
    }
  });
  const home = new Bot(`SmokeHome${Date.now() % 100000}`, 'tide_reavers');
  const away = new Bot(`SmokeAway${Date.now() % 100000}`, 'ember_fleet');
  await check('two bots: hello, welcome, different factions, ammo purchase, launch', async () => {
    await Promise.all([home.launch(2, true), away.launch()]);
    assert.notEqual(home.playerId, away.playerId);
    assert.equal(home.ship!.faction, home.faction); assert.equal(away.ship!.faction, away.faction);
  });
  await check('v2 NPC hiring charged; captain assigns NPC repair crew (v4: capped at STATION_SPOTS, station_full)', async () => {
    for (const station of ['cannons', 'repair', 'bail', 'fishing'] as const) home.send({ t: 'assign_npc', station, count: 0 });
    home.send({ t: 'assign_npc', station: 'repair', count: 2 }); // light_skiff has 1 repair spot
    await home.wait(() => home.snapshot?.you?.ship.npcAssignments.repair === 1, 'NPC assignment capped by spots');
    await home.wait(() => home.messages.some(m => m.t === 'snapshot' && m.events.some(e => e.e === 'station_full' && e.playerId === home.playerId && e.station === 'repair')), 'station_full event');
    home.send({ t: 'assign_npc', station: 'bail', count: 1 });
    await home.wait(() => home.snapshot?.you?.ship.npcAssignments.bail === 1, 'NPC bail assignment');
  });
  await check('v3 appearance survives launch; public deck crew carries human and NPC looks', async () => {
    for (const bot of [home, away]) assert(bot.ship!.crew.some(c => c.id === bot.playerId && c.look === bot.look));
    assert(home.ship!.crew.filter(c => c.isNpc).every(c => c.name === undefined && c.id.startsWith(`${home.ship!.id}:npc:`)));
  });
  await check('sail 3 and steering move both ships in fresh snapshots', async () => {
    await Promise.all([home, away].map(async bot => {
      const initial = { ...bot.ship! }, tick = bot.snapshot!.tick;
      bot.input(3, 0.5);
      await bot.wait(() => !!bot.ship && bot.snapshot!.tick > tick && Math.hypot(bot.ship.x - initial.x, bot.ship.z - initial.z) > 2 && Math.abs(wrapAngle(bot.ship.heading - initial.heading)) > 0.05, 'movement and turning');
      bot.input(0);
      await bot.wait(() => !!bot.ship && Math.abs(bot.ship.speed) < 0.5, 'stop');
    }));
  });
  await check('Speed 5 (sail 5) is accepted by the server and sails faster than sail 3 in snapshots', async () => {
    const bot = home;
    const reach = async (level: number, min: number) => {
      bot.input(level, 0);
      await bot.wait(() => !!bot.ship && bot.ship.sail === level && bot.ship.speed >= min, `sail ${level} speed >= ${min}`, 60000);
      return bot.ship!.speed;
    };
    const v3 = await reach(3, 3.5);
    const v5 = await reach(5, v3 + 0.5);
    assert(v5 > v3 && v5 <= 7.5 + 1e-6, `speed 5 (${v5}) faster than sail 3 (${v3}) and within the 7.5 m/s ceiling`);
    bot.input(0);
    await bot.wait(() => !!bot.ship && Math.abs(bot.ship.speed) < 0.5, 'stop', 60000);
  });
  await check('all five stations reflected in authoritative snapshots', async () => {
    for (const station of STATIONS) {
      home.send({ t: 'set_station', station });
      await home.wait(() => home.snapshot?.you?.station === station, `station ${station}`);
    }
    home.send({ t: 'set_station', station: 'helm' });
    await home.wait(() => home.snapshot?.you?.station === 'helm', 'return to helm');
  });
  await check('fire exhausts ammo and further fire never makes it negative', async () => {
    const end = Date.now() + 45_000;
    while (away.snapshot!.you!.ship.ammo > 0) {
      assert(Date.now() < end, 'Ammo did not exhaust within 45 seconds');
      for (const side of ['port', 'starboard', 'bow'] as const) away.send({ t: 'fire', side });
      await delay(200);
    }
    const tick = away.snapshot!.tick;
    for (let i = 0; i < 10; i++) {
      for (const side of ['port', 'starboard', 'bow'] as const) away.send({ t: 'fire', side });
      await delay(100);
    }
    await away.wait(() => away.snapshot!.tick > tick, 'fresh post-fire snapshot');
    assert.equal(away.snapshot!.you!.ship.ammo, 0);
    assert(!away.failure, away.failure?.message ?? 'Bot transport or ammo validation failed');
  });
  await check('v2 jump, swim movement and return aboard over WebSocket', async () => {
    home.send({ t: 'jump_overboard' });
    await home.wait(() => !!home.snapshot?.you?.swimmer, 'swimmer appears');
    assert.equal(home.snapshot!.you!.swimmer!.look, home.look);
    assert(!home.ship!.crew.some(c => c.id === home.playerId), 'Overboard captain must disappear from deck');
    const initial = home.snapshot!.you!.swimmer!;
    home.send({ t: 'swim', dx: 0, dz: 1 });
    await home.wait(() => !!home.snapshot?.you?.swimmer && home.snapshot.you.swimmer.z > initial.z + 1, 'swim movement');
    home.send({ t: 'return_to_ship' });
    await home.wait(() => !!home.snapshot?.you && !home.snapshot.you.swimmer, 'return aboard');
    home.send({ t: 'set_station', station: 'helm' });
    await home.wait(() => home.snapshot?.you?.station === 'helm', 'helm restored');
  });
  await check('navigate home, lower sail, extract, receive extracted voyage_end', async () => {
    const target = HARBOR_POSITIONS[home.faction], end = Date.now() + 40_000;
    let stoppedInside = false;
    while (Date.now() < end) {
      const ship = home.ship; assert(ship, 'Home bot lost its ship');
      const dx = target.x - ship.x, dz = target.z - ship.z, distance = Math.hypot(dx, dz);
      // Forward is (sin h, cos h); positive steer DECREASES heading.
      const error = wrapAngle(Math.atan2(dx, dz) - ship.heading);
      const stoppingDistance = ship.speed * ship.speed / (2 * SHIP_CLASSES.light_skiff.acceleration);
      const sail: SailLevel = distance + stoppingDistance < HARBOR_RADIUS - 10 ? 0 : Math.abs(error) > 0.8 ? 1 : 3;
      home.input(sail, Math.max(-1, Math.min(1, -error * 2)));
      if (sail === 0 && distance < HARBOR_RADIUS && home.snapshot!.you!.inExtractZone && Math.abs(ship.speed) < EXTRACTION.maxSpeed * 0.5) {
        stoppedInside = true; break;
      }
      await delay(100);
    }
    assert(stoppedInside, 'Could not stop in own harbor');
    home.input(0);
    home.send({ t: 'extract' });
    await home.wait(() => home.messages.some(m => m.t === 'voyage_end' && m.result.outcome === 'extracted'), 'extracted voyage_end');
  });
  await check('second bot abandons and receives abandoned voyage_end', async () => {
    away.send({ t: 'abandon' });
    await away.wait(() => away.messages.some(m => m.t === 'voyage_end' && m.result.outcome === 'abandoned'), 'abandoned voyage_end');
  });
  const login = new Bot('SmokeLogin', 'tide_reavers');
  await check('v2 case-insensitive account login restores identity and fresh token', async () => {
    await login.wait(() => login.ws.readyState === WebSocket.OPEN, 'open');
    login.send({ t: 'hello', v: PROTOCOL_VERSION, name: login.name });
    await login.wait(() => !!login.playerId, 'guest welcome');
    const guest = login.playerId;
    login.send({ t: 'login', username: home.name.toUpperCase(), password: 'SmokeOnlyPassword42' });
    await login.wait(() => login.messages.some(m => m.t === 'auth_result' && m.ok) && login.playerId === home.playerId, 'account welcome');
    assert.notEqual(login.playerId, guest);
    assert(login.messages.filter(m => m.t === 'welcome').length >= 2);
  });
  await check('v2 scheduled war end via AHOY_WAR_SECONDS resets season and retains account', async () => {
    await login.wait(() => login.messages.some(m => m.t === 'war_ended'), 'war end', 95_000);
    const ended = login.messages.find(m => m.t === 'war_ended');
    assert(ended?.t === 'war_ended');
    assert.equal(ended.war.warNumber, ended.warNumber + 1);
    assert.equal(ended.profile.faction, null); assert.equal(ended.profile.xp, 0);
    assert(ended.profile.account); assert.equal(ended.war.history.length, 1);
    assert.equal(ended.profile.look, home.look, 'War reset preserves cosmetics');
    assert(away.messages.some(m => m.t === 'war_ended'));
  });
  console.log('PASS all smoke checks');
} catch (error) {
  console.error('FAIL smoke:', error);
  for (const bot of bots) {
    const errors = bot.messages.filter(m => m.t === 'error');
    if (errors.length) console.error(`${bot.name} server errors:`, errors.slice(-10));
  }
  if (serverLog) console.error('Server output:\n' + serverLog);
  process.exitCode = 1;
} finally {
  clearTimeout(deadline); cleanup();
  if (server && server.exitCode === null && server.signalCode === null) {
    await Promise.race([new Promise<void>(resolve => server!.once('exit', () => resolve())), delay(2000)]);
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
  }
}
