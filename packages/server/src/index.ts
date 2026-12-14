// Same-origin HTTP/WebSocket host. No client-supplied proxy headers are trusted by default.
import { fileURLToPath } from 'node:url';
import { join, resolve, extname, sep } from 'node:path';
import { createServer } from 'node:http';
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import { DEFAULT_SERVER_PORT, NETWORK, encode, type ServerMessage } from '@ahoy/shared';
import { SERVER } from './config.js';
import { Game } from './game.js';
import { originAllowed, parseOriginRules } from './origins.js';

const port = Number(process.env.PORT ?? DEFAULT_SERVER_PORT);
const baseDataDir = process.env.AHOY_PERSIST === '0' ? null : (process.env.AHOY_DATA_DIR ?? fileURLToPath(new URL('../../../.data/', import.meta.url)));
// Isolate all state (not just profiles) for alternate-port development/test servers.
const dataDir = baseDataDir && !process.env.AHOY_DATA_DIR && port !== DEFAULT_SERVER_PORT ? join(baseDataDir, `port-${port}`) : baseDataDir;
const game = new Game({ dataDir });
const dist = resolve(fileURLToPath(new URL('../../client/dist/', import.meta.url)));
const allowedOrigins = parseOriginRules(process.env.AHOY_ALLOWED_ORIGINS);
const trustProxy = process.env.AHOY_TRUST_PROXY === '1';
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.glb': 'model/gltf-binary' };
let shuttingDown = false;
const http = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let pathname: string;
  try { pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
  if (pathname === '/health') {
    res.writeHead(shuttingDown ? 503 : 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: !shuttingDown, war: game.store.warNumber, connections: wss.clients.size })); return;
  }
  const candidate = resolve(dist, '.' + pathname);
  if (pathname.includes('\\') || pathname.includes('\0') || (candidate !== dist && !candidate.startsWith(dist + sep))) { res.writeHead(403).end(); return; }
  let file = candidate;
  if (!existsSync(file) || !statSync(file).isFile()) {
    if (extname(pathname) || pathname.startsWith('/assets/')) { res.writeHead(404).end(); return; }
    file = join(dist, 'index.html');
  }
  if (!existsSync(file)) { res.writeHead(503, { 'Content-Type': 'text/plain' }).end('Client not built. Run npm run build.'); return; }
  const real = realpathSync(file), realRoot = realpathSync(dist);
  if (!real.startsWith(realRoot + sep)) { res.writeHead(403).end(); return; }
  const cache = /[\/\\]assets[\/\\].+[-.][A-Za-z0-9_-]{8,}\.[^.]+$/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Content-Length': statSync(file).size, 'Cache-Control': cache });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
});
const SNAPSHOT_BACKLOG_BYTES = 64 * 1024;
const wss = new WebSocketServer({ noServer: true, maxPayload: SERVER.maxPayload });
const counts = new Map<string, number>();
http.on('upgrade', (req, socket, head) => {
  const reject = (status: string) => { socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
  let pathname: string;
  try { pathname = new URL(req.url ?? '/', 'http://localhost').pathname; } catch { reject('400 Bad Request'); return; }
  if (pathname !== '/' && pathname !== '/ws') { reject('404 Not Found'); return; }
  if (shuttingDown || wss.clients.size >= NETWORK.maxPlayers) { reject('503 Service Unavailable'); return; }
  if (allowedOrigins.length && !originAllowed(req.headers.origin, allowedOrigins)) { reject('403 Forbidden'); return; }
  const forwarded = req.headers['x-forwarded-for'];
  const ip = (trustProxy && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
  if ((counts.get(ip) ?? 0) >= NETWORK.maxConnectionsPerIp) { reject('429 Too Many Requests'); return; }
  wss.handleUpgrade(req, socket, head, ws => {
    counts.set(ip, (counts.get(ip) ?? 0) + 1);
    let alive = true;
    const conn = game.connect((msg: ServerMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        if (ws.bufferedAmount > SERVER.maxPayload * 128) { ws.terminate(); return; }
        // A slow client's send queue only grows (stale snapshots pile up and play back as lag); drop this one, the next is fresher.
        if (msg.t === 'snapshot' && ws.bufferedAmount > SNAPSHOT_BACKLOG_BYTES) return;
        ws.send(encode(msg));
      }
    }, () => ws.close(), ip);
    const greetTimeout = setTimeout(() => { if (!conn.playerId) ws.terminate(); }, 15000);
    const heartbeat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30000);
    ws.on('pong', () => { alive = true; });
    ws.on('message', (data, binary) => { if (binary) { ws.close(1003, 'Text frames required'); return; } game.receive(conn, data.toString()); });
    ws.on('close', () => { clearTimeout(greetTimeout); clearInterval(heartbeat); counts.set(ip, Math.max(0, (counts.get(ip) ?? 1) - 1)); if (!counts.get(ip)) counts.delete(ip); game.disconnect(conn); });
    ws.on('error', () => {});
  });
});
http.listen(port, () => { game.start(); console.log(`[ahoy] http/ws listening on :${port} (persistence: ${dataDir ?? 'off'})`); });
http.on('error', err => { console.error('[ahoy] server error:', err); process.exit(1); });
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try { game.stop(); } catch (error) { console.error('Checkpoint failed during shutdown:', error); process.exitCode = 1; }
  for (const ws of wss.clients) ws.terminate();
  wss.close(); http.close(() => process.exit(process.exitCode ?? 0));
  setTimeout(() => process.exit(process.exitCode ?? 0), 3000).unref();
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
export { game };
