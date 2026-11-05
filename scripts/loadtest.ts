/** npx tsx scripts/loadtest.ts [bots=30] [seconds=60]
 * Measures JSON/application bytes, not TCP/WebSocket framing. Startup is excluded
 * from measurement. Seeded bot inputs make the workload repeatable; server NPC
 * randomness and network scheduling remain outside this harness's control. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import type { WebSocket as Socket } from 'ws';
import { FACTION_IDS } from '../packages/shared/src/types.js';
import { PROTOCOL_VERSION, SNAPSHOT_RATE, type ClientMessage, type ServerMessage } from '../packages/shared/src/protocol.js';

const PORT = 8897, DEFAULT_BOTS = 30, DEFAULT_SECONDS = 60;
const STARTUP_TIMEOUT_MS = 20000, LAUNCH_TIMEOUT_MS = 15000, INPUT_INTERVAL_MS = 100;
const requireServer = createRequire(new URL('../packages/server/package.json', import.meta.url));
const WebSocket = requireServer('ws') as typeof Socket;
const count = Number(process.argv[2] ?? DEFAULT_BOTS), seconds = Number(process.argv[3] ?? DEFAULT_SECONDS);
if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(seconds) || seconds <= 0) {
  console.error('Usage: npx tsx scripts/loadtest.ts [positive integer bots] [positive seconds]'); process.exit(1);
}
const root = fileURLToPath(new URL('../', import.meta.url));
const bots: Bot[] = []; const globalErrors: string[] = [];
let server: ChildProcess | undefined, log = '', measuring = false, closing = false;
let start = 0, elapsed = 0, inputTimer: ReturnType<typeof setInterval> | undefined;
function cleanup() {
  closing = true; measuring = false;
  if (inputTimer) clearInterval(inputTimer);
  for (const bot of bots) bot.socket.terminate();
  if (server && server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
}
process.on('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { cleanup(); process.exit(1); });
const watchdog = setTimeout(() => { console.error('FAIL load-test overall timeout'); cleanup(); process.exit(1); }, STARTUP_TIMEOUT_MS + LAUNCH_TIMEOUT_MS + seconds * 1000 + 10000);
function listening(): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: PORT });
    const done = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.once('connect', () => done(true)); socket.once('error', () => done(false)); socket.setTimeout(300, () => done(false));
  });
}
function rng(seed: number) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }
class Bot {
  socket: Socket; connected = false; welcomed = false; launched = false; active = false;
  launchSent = false; seq = 0; steer = 0; ticks = 0; snapshots = 0; snapshotBytes = 0; downstreamBytes = 0;
  lastSnapshot?: number; intervals: number[] = []; errors: string[] = [];
  random: () => number;
  constructor(readonly index: number) {
    this.random = rng(1701 + index);
    this.socket = new WebSocket(`ws://127.0.0.1:${PORT}`, { localAddress: `127.0.0.${1 + Math.floor(index / 8)}` });
    this.socket.on('open', () => { this.connected = true; this.send({ t: 'hello', v: PROTOCOL_VERSION, name: `LoadBot${index + 1}` }); });
    this.socket.on('error', error => this.errors.push(error.message));
    this.socket.on('close', () => { this.active = false; if (!closing) this.errors.push('Socket closed before test end'); });
    this.socket.on('message', raw => {
      const bytes = Array.isArray(raw) ? raw.reduce((n, b) => n + b.length, 0) : raw.byteLength;
      if (measuring) this.downstreamBytes += bytes;
      try {
        const m = JSON.parse(raw.toString()) as ServerMessage;
        if (m.t === 'welcome') {
          this.welcomed = true;
          if (m.v !== PROTOCOL_VERSION) { this.errors.push('Protocol version mismatch'); return; }
          this.send({ t: 'choose_faction', faction: FACTION_IDS[index % FACTION_IDS.length] });
        } else if (m.t === 'profile' && m.profile.faction && !this.launchSent) {
          this.launchSent = true; this.send({ t: 'launch', shipClass: 'light_skiff' });
        } else if (m.t === 'voyage_start') { this.launched = true; this.active = true; }
        else if (m.t === 'voyage_end') { this.active = false; this.errors.push(`Voyage ended: ${m.result.outcome}`); }
        else if (m.t === 'error') this.errors.push(m.message);
        else if (m.t === 'snapshot' && measuring) {
          const now = performance.now();
          if (this.lastSnapshot !== undefined) this.intervals.push(now - this.lastSnapshot);
          this.lastSnapshot = now; this.snapshots++; this.snapshotBytes += bytes;
        }
      } catch (error) { this.errors.push(`Invalid server message: ${String(error)}`); }
    });
  }
  send(message: ClientMessage) { if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message)); }
  tick() {
    if (!this.active) return;
    if (this.ticks % 20 === 0) this.steer = this.random() * 1.4 - 0.7;
    this.send({ t: 'input', seq: ++this.seq, sail: 3, steer: this.steer });
    if (this.ticks % 30 === 0) this.send({ t: 'fire', side: (['port', 'starboard', 'bow'] as const)[Math.floor(this.random() * 3)] });
    this.ticks++;
  }
}
try {
  if (await listening()) throw new Error(`Port ${PORT} already occupied; refusing to test another process`);
  // Direct node+tsx has no wrapper child to orphan and works on Windows and Unix.
  server = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/index.ts'], { cwd: root, env: { ...process.env, PORT: String(PORT), AHOY_PERSIST: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.on('error', error => globalErrors.push(`Spawn: ${error.message}`));
  for (const stream of [server.stdout, server.stderr]) stream?.on('data', data => { log = (log + data.toString()).slice(-12000); });
  const startupEnd = performance.now() + STARTUP_TIMEOUT_MS;
  while (!(await listening())) {
    if (server.exitCode !== null || globalErrors.length) throw new Error(`Server startup failed (exit ${server.exitCode}): ${log}`);
    if (performance.now() > startupEnd) throw new Error(`Server startup timeout: ${log}`);
    await sleep(100);
  }
  for (let i = 0; i < count; i++) bots.push(new Bot(i));
  const launchEnd = performance.now() + LAUNCH_TIMEOUT_MS;
  while (bots.some(b => !b.launched) && performance.now() < launchEnd) {
    if (server.exitCode !== null) throw new Error(`Server exited during launch: ${log}`);
    await sleep(50);
  }
  for (const b of bots) if (!b.launched) b.errors.push('Launch timeout');
  start = performance.now(); measuring = true;
  inputTimer = setInterval(() => { for (const b of bots) b.tick(); }, INPUT_INTERVAL_MS);
  while (performance.now() - start < seconds * 1000) {
    if (server.exitCode !== null || server.signalCode !== null) throw new Error(`Server exited during measurement: ${log}`);
    await sleep(Math.min(100, Math.max(1, seconds * 1000 - (performance.now() - start))));
  }
  elapsed = (performance.now() - start) / 1000;
} catch (error) {
  globalErrors.push(String(error)); process.exitCode = 1;
  if (start) elapsed = (performance.now() - start) / 1000;
} finally {
  measuring = false;
  for (const bot of bots) if (bot.launched && bot.snapshots === 0) bot.errors.push('No snapshots received during measurement');
  if (/tick error|handler error/.test(log)) globalErrors.push(`Server simulation errors:\n${log}`);
  console.log(`Load test: ${count} bots, ${elapsed.toFixed(2)}s measured; target ${SNAPSHOT_RATE} snapshots/s (${(1000 / SNAPSHOT_RATE).toFixed(1)}ms)`);
  console.log(`Connected ${bots.filter(b => b.connected).length}/${count}; welcomed ${bots.filter(b => b.welcomed).length}/${count}; launched ${bots.filter(b => b.launched).length}/${count}; active at end ${bots.filter(b => b.active).length}/${count}`);
  console.log('bot | snaps | mean ms | p95 ms | max ms | avg snapshot B | downstream KiB/s | errors');
  const fmt = (n: number | undefined) => n === undefined ? 'n/a' : n.toFixed(2);
  for (const b of bots) {
    const sorted = [...b.intervals].sort((a, z) => a - z);
    const mean = sorted.length ? sorted.reduce((a, z) => a + z, 0) / sorted.length : undefined;
    console.log(`${b.index + 1} | ${b.snapshots} | ${fmt(mean)} | ${fmt(sorted[Math.ceil(sorted.length * 0.95) - 1])} | ${fmt(sorted[sorted.length - 1])} | ${fmt(b.snapshots ? b.snapshotBytes / b.snapshots : undefined)} | ${fmt(elapsed ? b.downstreamBytes / 1024 / elapsed : undefined)} | ${b.errors.length}`);
  }
  console.log('Server CPU/memory: skipped (Node built-ins do not expose portable child-process CPU/RSS counters).');
  console.log('Downstream includes all JSON messages; snapshot averages exclude other messages and transport framing.');
  for (const b of bots) for (const [message, n] of Object.entries(b.errors.reduce<Record<string, number>>((acc, e) => { acc[e] = (acc[e] ?? 0) + 1; return acc; }, {}))) console.log(`ERROR bot ${b.index + 1} x${n}: ${message}`);
  for (const error of globalErrors) console.error(`ERROR ${error}`);
  if (globalErrors.length && log) console.error(log);
  console.log(`Summary: ${globalErrors.length} harness errors, ${bots.reduce((n, b) => n + b.errors.length, 0)} bot errors. Completed runs exit 0 even when bot errors are reported.`);
  clearTimeout(watchdog); cleanup();
  if (server && server.exitCode === null && server.signalCode === null) {
    await Promise.race([new Promise<void>(resolve => server!.once('exit', () => resolve())), sleep(2000)]);
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
  }
}
