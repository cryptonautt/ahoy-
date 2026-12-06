/** Integration checks for deployment and transport hardening. Run after npm run build. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import type { WebSocket as Socket } from 'ws';
import { NETWORK, PROTOCOL_VERSION } from '../packages/shared/src/index.js';
const require = createRequire(new URL('../packages/server/package.json', import.meta.url));
const WebSocket = require('ws') as typeof Socket;
const port = 8896, origin = 'https://ahoy.test', url = `http://127.0.0.1:${port}`;
const sockets: Socket[] = [];
let output = '';
// Avoid touching a preexisting server on this port.
if (await fetch(`${url}/health`).then(() => true, () => false)) throw new Error(`Port ${port} already occupied`);
const server = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/index.ts'], {
  env: { ...process.env, PORT: String(port), AHOY_PERSIST: '0', AHOY_ALLOWED_ORIGINS: origin, AHOY_TRUST_PROXY: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
});
for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { output = (output + data.toString()).slice(-5000); });
function cleanup() { for (const socket of sockets) socket.terminate(); server.kill(); }
const checkHeartbeat = process.argv.includes('--heartbeat');
const deadline = setTimeout(() => { console.error('FAIL HTTP check timeout'); cleanup(); process.exit(1); }, checkHeartbeat ? 90000 : 25000);
process.on('exit', cleanup);
async function open(path: string, suppliedOrigin = origin) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { origin: suppliedOrigin }); sockets.push(ws);
  await once(ws, 'open');
  ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'TransportTest' }));
  return ws;
}
async function rejected(path: string, status: number, suppliedOrigin = origin) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { origin: suppliedOrigin }); sockets.push(ws);
  await new Promise<void>((resolve, reject) => {
    ws.on('error', () => {});
    ws.on('open', () => reject(new Error('Unexpected WebSocket admission')));
    ws.on('unexpected-response', (_req, response) => { try { assert.equal(response.statusCode, status); response.resume(); ws.terminate(); resolve(); } catch (error) { reject(error); } });
  });
}
try {
  const end = Date.now() + 15000;
  while (!(await fetch(`${url}/health`).then(r => r.ok, () => false))) {
    assert(Date.now() < end && server.exitCode === null, output || 'Startup timeout'); await delay(100);
  }
  const health = await fetch(`${url}/health`); assert.equal((await health.json()).ok, true);
  console.log('PASS GET /health');
  const index = await fetch(url), html = await index.text(); assert.equal(index.status, 200); assert.match(index.headers.get('content-type')!, /text\/html/);
  const spa = await fetch(`${url}/play/deep/link`); assert.equal(await spa.text(), html);
  const asset = html.match(/src="([^"]+\.js)"/)?.[1]; assert(asset, 'Built JS reference missing');
  const js = await fetch(url + asset); assert.equal(js.status, 200); assert.match(js.headers.get('content-type')!, /javascript/); assert.match(js.headers.get('cache-control')!, /immutable/);
  assert.equal((await fetch(`${url}/assets/not-found.js`)).status, 404);
  assert.equal((await fetch(`${url}/%00`)).status, 403);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  assert.equal((await fetch(url, { method: 'HEAD' })).status, 200);
  console.log('PASS static MIME, hashed cache, SPA fallback, HEAD, missing assets and unsafe path');
  await rejected('/ws', 403, 'https://untrusted.test'); await rejected('/not-ws', 404);
  console.log('PASS origin allowlist and upgrade path restrictions');
  await open('/'); await open('/ws');
  for (let i = 2; i < NETWORK.maxConnectionsPerIp; i++) await open('/ws');
  await rejected('/ws', 429);
  console.log('PASS / and /ws upgrades; ninth same-IP connection rejected');
  const first = sockets.find(s => s.readyState === WebSocket.OPEN)!;
  const messages: { t: string; message?: string }[] = [];
  first.on('message', raw => messages.push(JSON.parse(raw.toString())));
  for (let i = 0; i < 200; i++) first.send(JSON.stringify({ t: 'ping', now: i }));
  await delay(200);
  assert(messages.some(m => m.t === 'error' && m.message === 'Too many messages'));
  console.log('PASS per-connection message rate limit');
  const closed = once(first, 'close'); first.send('x'.repeat(17000));
  await closed; console.log('PASS maximum payload closes oversized sender');
  if (checkHeartbeat) {
    const dead = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin, autoPong: false }); sockets.push(dead);
    await once(dead, 'open'); dead.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'NoPong' }));
    const started = Date.now();
    console.log('Checking heartbeat termination with a client that does not answer ping (about 60s)...');
    await once(dead, 'close');
    assert(Date.now() - started >= 50000, 'Socket closed before heartbeat expiration');
    console.log('PASS heartbeat terminates an unresponsive socket');
  }
  console.log('PASS all HTTP/transport checks');
} catch (error) { console.error('FAIL', error, output); process.exitCode = 1; }
finally {
  clearTimeout(deadline); cleanup();
  if (server.exitCode === null && server.signalCode === null) await Promise.race([once(server, 'exit'), delay(2000)]);
  if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
}
