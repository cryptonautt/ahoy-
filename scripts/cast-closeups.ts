/** Close-up captures of the reference cast from the character dock (`/?cast=1`), with private ports so several agents
 * can run it at once. Starts its own Vite (port-base) and headless Chrome (CDP on port-base+1); never touches other ports.
 *
 * Run: npx tsx scripts/cast-closeups.ts --out=work/<dir> --port-base=<N> [--preset=face|hands|hair|cloth|anim|all]
 *        [--ids=player-captain,tide-reaver-boarder] [--q=high,low] [--poses=idle,helm] [--views=front,threeq]
 *        [--shots="id:pose:view:focus:q:t;..."] [--size=720] [--hardware]
 *   preset   which shot list to build (ids/q/poses/views narrow it); --shots adds explicit shots.
 *   focus    full | head | hands | handL | handR | torso | feet      view  front | side | back | hero | threeq
 *   t        seconds into the clip; the clip is frozen there (deterministic)   q  low | medium | high
 *   --hardware  default GPU instead of SwiftShader (faster; SwiftShader is the deterministic fallback).
 * Output: <out>/<id>_<pose>_<view>_<focus>_<q>_t<t>.png, plus shots.json. Exits non-zero on any browser error. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebSocket as WS } from 'ws';
import { REFERENCE_CAST } from '../packages/client/src/world/characters/reference-cast';

const root = fileURLToPath(new URL('../', import.meta.url));
const opt = (k: string, d = '') => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const list = (k: string, d: string[]) => { const v = opt(k); return v ? v.split(',').map(s => s.trim()).filter(Boolean) : d; };
const base = Number(opt('port-base'));
assert(Number.isInteger(base) && base > 1024 && base < 65000, '--port-base=<N> is required (Vite N, Chrome CDP N+1)');
const VITE_PORT = base, CDP_PORT = base + 1;
const out = resolve(opt('out', join(root, `work/closeups-${base}`)));
mkdirSync(out, { recursive: true });
const size = Number(opt('size', '720'));
const ALL_IDS = REFERENCE_CAST.map(c => c.id) as string[];
const ids = list('ids', ALL_IDS);
for (const id of ids) assert(ALL_IDS.includes(id), `unknown id ${id}`);

type Shot = { id: string; pose: string; view: string; focus: string; q: string; t: number };
const shots: Shot[] = [];
const add = (id: string, pose: string, view: string, focus: string, q: string, t = 0.6) => shots.push({ id, pose, view, focus, q, t });
const preset = opt('preset', opt('shots') ? '' : 'face');
const presets = preset === 'all' ? ['face', 'hands', 'hair', 'cloth', 'anim'] : preset ? preset.split(',') : [];
for (const p of presets) {
  const qs = list('q', p === 'anim' ? ['high'] : ['high', 'low']);
  if (p === 'face') for (const id of ids) for (const q of qs) for (const v of list('views', q === 'low' ? ['front'] : ['front', 'threeq'])) add(id, 'idle', v, 'head', q);
  else if (p === 'hair') for (const id of ids) for (const q of qs) for (const v of list('views', q === 'low' ? ['threeq'] : ['threeq', 'side', 'back'])) add(id, 'idle', v, 'head', q);
  else if (p === 'hands') for (const id of ids) for (const q of qs) for (const pose of list('poses', q === 'low' ? ['idle'] : ['idle', 'helm', 'cannons', 'fishing', 'trade'])) add(id, pose, list('views', ['threeq'])[0], pose === 'idle' ? 'handR' : 'hands', q);
  else if (p === 'cloth') for (const id of ids) for (const q of qs) for (const pose of list('poses', q === 'low' ? ['idle'] : ['idle', 'walk', 'repair'])) for (const v of list('views', pose === 'idle' && q !== 'low' ? ['front', 'back', 'side'] : ['threeq'])) add(id, pose, v, 'full', q, pose === 'walk' ? 0.3 : 0.6);
  else if (p === 'anim') for (const id of ids) for (const q of qs) for (const pose of list('poses', ['idle', 'walk'])) for (const t of [0.15, 0.5, 0.85]) add(id, pose, list('views', ['threeq'])[0], 'full', q, t);
  else throw new Error(`unknown preset ${p}`);
}
for (const s of opt('shots').split(';').map(s => s.trim()).filter(Boolean)) {
  const [id, pose = 'idle', view = 'front', focus = 'full', q = 'high', t = '0.6'] = s.split(':');
  assert(ALL_IDS.includes(id), `unknown id ${id}`); add(id, pose, view, focus, q, Number(t));
}
assert(shots.length, 'no shots selected');
assert(shots.length <= 120, `too many shots (${shots.length}); narrow with --ids/--q/--poses/--views`);

const require = createRequire(new URL('../packages/server/package.json', import.meta.url));
const WebSocket = require('ws') as typeof WS;
const children: ChildProcess[] = [], logs: string[] = [], errors: string[] = [];
let ws: WS | undefined, msgId = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
function child(exe: string, args: string[], cwd = root) {
  const proc = spawn(exe, args, { cwd, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(proc); proc.on('error', e => logs.push(String(e)));
  for (const s of [proc.stdout, proc.stderr]) s?.on('data', b => { logs.push(b.toString()); if (logs.length > 300) logs.shift(); });
  return proc;
}
async function until(test: () => Promise<boolean>, label: string, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await test().catch(() => false)) return; await delay(150); }
  throw new Error(`Timed out: ${label}\n${logs.join('').slice(-2000)}`);
}
function call(method: string, params: object = {}, timeout = 60000): Promise<any> {
  const id = ++msgId;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`CDP timeout ${method}`)); }, timeout);
    pending.set(id, { resolve: v => { clearTimeout(timer); res(v); }, reject: e => { clearTimeout(timer); rej(e); } });
    ws!.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression: string) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 1500));
  return r.result.value;
}
async function stop() {
  ws?.terminate();
  for (const p of children.reverse()) {
    if (p.exitCode !== null || !p.pid) continue;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else p.kill('SIGKILL');
  }
  await delay(300);
}
const watchdog = setTimeout(() => { console.error('Watchdog: aborting'); void stop().then(() => process.exit(1)); }, 90000 + shots.length * 15000);

try {
  for (const port of [VITE_PORT, CDP_PORT]) {
    let busy = false;
    try { await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) }); busy = true; } catch { /* free */ }
    assert(!busy, `Port ${port} already in use; pick another --port-base`);
  }
  child(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort'], join(root, 'packages/client'));
  child(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--remote-debugging-address=127.0.0.1',
    ...(process.argv.includes('--hardware') ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu']),
    '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--user-data-dir=${join(out, '.chrome')}`, 'about:blank',
  ]);
  await until(async () => (await fetch(`http://127.0.0.1:${VITE_PORT}`)).ok && (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok, 'Vite + Chrome ready', 60000);
  let targets: { type: string; url: string; webSocketDebuggerUrl: string }[] = [];
  await until(async () => { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); return targets.some(t => t.type === 'page'); }, 'Chrome page');
  ws = new WebSocket(targets.find(t => t.type === 'page')!.webSocketDebuggerUrl);
  await new Promise<void>((res, rej) => { ws!.once('open', () => res()); ws!.once('error', rej); });
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id) { const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } }
    if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 600));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(JSON.stringify(m.params.args).slice(0, 600));
  });
  await call('Runtime.enable'); await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
  const files: string[] = [];
  for (const s of shots) {
    const url = `http://127.0.0.1:${VITE_PORT}/?cast=1&ui=0&id=${s.id}&pose=${s.pose}&view=${s.view}&focus=${s.focus}&q=${s.q}&t=${s.t}`;
    await call('Page.navigate', { url });
    await until(async () => !!await evaluate('!!window.__castReady'), `viewer ready (${url})`, 60000);
    // Let a few frames render (shadow map, focus framing, environment).
    await evaluate('new Promise(r=>{let n=0;const f=()=>++n>=4?r(0):requestAnimationFrame(f);requestAnimationFrame(f);})');
    const name = `${s.id}_${s.pose}_${s.view}_${s.focus}_${s.q}_t${s.t}`;
    const shot = await call('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(shot.data, 'base64'));
    files.push(`${name}.png`); console.log(`shot ${name}`);
  }
  writeFileSync(join(out, 'shots.json'), JSON.stringify({ shots, files, errors }, null, 2));
  assert.equal(errors.length, 0, `browser errors:\n${errors.join('\n')}`);
  console.log(`PASS: ${files.length} shots in ${out}`);
} finally {
  clearTimeout(watchdog);
  await stop();
}
