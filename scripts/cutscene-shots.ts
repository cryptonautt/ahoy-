/** Captures cutscene frames from a real headless Chrome (CDP) against a running Vite client. Dev tool for checking the camera moves and the shard look.
 * Run: npx tsx scripts/cutscene-shots.ts <outDir> <cutsceneId> [t1,t2,... seconds into the cutscene, via seek] [--url=http://localhost:5431] [--w=1280] [--h=720]
 * Needs `npm run dev` (or `vite --port 5431` in packages/client) already running. Chrome: $CHROME or the Playwright headless shell. */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';

const [outDir, id, times = '1,4,8'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const flag = (n: string, d: string) => process.argv.find(a => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const URL_BASE = flag('url', 'http://localhost:5431'), W = +flag('w', '1280'), H = +flag('h', '720'), PORT = 9333;
mkdirSync(outDir, { recursive: true });
const pw = join(homedir(), '.cache/ms-playwright');
const chrome = process.env.CHROME ?? (() => {
  const d = readdirSync(pw).find(x => x.startsWith('chromium_headless_shell'))!;
  const sub = readdirSync(join(pw, d)).find(x => x.startsWith('chrome-headless-shell'))!;
  return join(pw, d, sub, 'chrome-headless-shell');
})();
const proc = spawn(chrome, ['--no-sandbox', '--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  `--window-size=${W},${H}`, `--remote-debugging-port=${PORT}`, 'about:blank'], { stdio: 'ignore' });
try {
  let ws!: WebSocket;
  for (let i = 0; i < 50; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[];
      ws = new WebSocket(tabs.find(t => t.type === 'page')!.webSocketDebuggerUrl);
      break;
    } catch { await delay(200); }
  }
  await new Promise(r => ws.once('open', r));
  let n = 0;
  const pending = new Map<number, (v: any) => void>();
  const logs: string[] = [];
  ws.on('message', m => {
    const j = JSON.parse(String(m));
    if (j.id && pending.has(j.id)) pending.get(j.id)!(j.result ?? j);
    else if (j.method === 'Runtime.consoleAPICalled' || j.method === 'Runtime.exceptionThrown') logs.push(JSON.stringify(j.params).slice(0, 400));
  });
  const send = (method: string, params: object = {}) => new Promise<any>(r => { const i = ++n; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${URL_BASE}/` });
  // The first Vite load optimises dependencies and can take a while.
  for (let i = 0; i < 120; i++) {
    const r = await send('Runtime.evaluate', { expression: 'typeof window.__ahoyCutscene' });
    if (r.result?.value === 'function') break;
    await delay(1000);
  }
  await delay(4000);
  await send('Runtime.evaluate', { expression: `window.__ahoyCutscene(${JSON.stringify(id)})` });
  // Software rendering runs at ~1 fps, so the cutscene clock would crawl: jump to each time instead (deterministic frames).
  for (const t of times.split(',').map(Number)) {
    await send('Runtime.evaluate', { expression: `window.__ahoyCutsceneSeek(${t})` });
    await delay(Number(flag('settle', '5000')));
    const dbg = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.__ahoyCutsceneDebug())' });
    if (process.argv.includes('--debug')) console.log(dbg.result?.value);
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(outDir, `${id}-${t}s.png`), Buffer.from(r.data, 'base64'));
    console.log('shot', `${id}-${t}s.png`);
  }
  console.log(logs.filter(l => /error|Error|warn/i.test(l)).slice(0, 8).join('\n') || 'no console errors');
  ws.close();
} finally { proc.kill(); }
