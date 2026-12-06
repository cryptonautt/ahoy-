/** At-sea cutscene check: boots a private game server, runs a fresh guest through lobby → faction → Story → "Begin stage 1" in real headless Chrome,
 * and captures the stage-1 intro cutscene as it plays at sea (so the real trigger, the sea anchor and the deck height are exercised).
 * Run: npx tsx scripts/cutscene-sea.ts <outDir> [--quality=high|medium|low] [--times=2,9,15]
 * Needs the Vite client running on :5431 (`cd packages/client && npx vite --port 5431`). Ports used: game 8832, Chrome CDP 9334. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';

const opt = (k: string, d: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const out = process.argv[2];
const quality = opt('quality', 'high');
const times = opt('times', '2,9,15').split(',').map(Number);
const GAME = 8832, CDP_PORT = 9334, VITE = 5431;
mkdirSync(out, { recursive: true });

const pw = join(homedir(), '.cache/ms-playwright');
const d = readdirSync(pw).find(x => x.startsWith('chromium_headless_shell'))!;
const chrome = process.env.CHROME ?? join(pw, d, readdirSync(join(pw, d)).find(x => x.startsWith('chrome-headless-shell'))!, 'chrome-headless-shell');
const kids: ChildProcess[] = [];
const server = spawn(process.execPath, ['--import', 'tsx', 'packages/server/src/index.ts'], { env: { ...process.env, PORT: String(GAME), AHOY_PERSIST: '0' }, stdio: 'ignore' });
kids.push(server);
kids.push(spawn(chrome, ['--no-sandbox', '--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=960,540',
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${join(out, 'profile')}`, 'about:blank'], { stdio: 'ignore' }));
const done = (code: number) => { for (const k of kids) k.kill('SIGKILL'); process.exit(code); };
setTimeout(() => { console.error('watchdog'); done(2); }, 540_000);

try {
  let ws!: WebSocket;
  for (let i = 0; i < 60; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[];
      ws = new WebSocket(tabs.find(t => t.type === 'page')!.webSocketDebuggerUrl); break;
    } catch { await delay(250); }
  }
  await new Promise(r => ws.once('open', r));
  let n = 0;
  const pending = new Map<number, (v: any) => void>();
  const errors: string[] = [];
  let inVoyage = false;
  ws.on('message', m => {
    const j = JSON.parse(String(m));
    if (j.id && pending.has(j.id)) pending.get(j.id)!(j.result ?? j);
    else if (j.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(j.params.exceptionDetails).slice(0, 400));
    else if (j.method === 'Network.webSocketFrameReceived') { try { if (JSON.parse(j.params.response.payloadData).t === 'voyage_start') inVoyage = true; } catch { /* not JSON */ } }
  });
  const send = (method: string, params: object = {}) => new Promise<any>(r => { const i = ++n; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression: string) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
  const click = async (text: string, index = 0) => {
    const sel = `Array.from(document.querySelectorAll('button')).filter(b => !b.disabled && b.getClientRects().length && b.textContent.trim().startsWith(${JSON.stringify(text)}))[${index}]`;
    for (let i = 0; i < 240 && !(await ev(`!!(${sel})`)); i++) await delay(500);
    const box = await ev(`(() => { const b = ${sel}; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...box });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...box });
  };
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__ahoyNoAutoQuality=true;localStorage.setItem('ahoy.name','Cutscene_Check');localStorage.setItem('ahoy.settings',JSON.stringify({quality:'${quality}',muted:true,tutorialPromptDismissed:true}));` });
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://127.0.0.1:${GAME}/health`)).ok) break; } catch { /* booting */ } await delay(500); }
  await send('Page.navigate', { url: `http://localhost:${VITE}/?server=ws://localhost:${GAME}&autoquality=0` });
  console.log('lobby…');
  await click('Pledge', 0); await click('Join ');
  await delay(2000);
  await click('Story');
  await delay(1500);
  console.log('begin stage 1…');
  await click('Begin stage 1');
  for (let i = 0; i < 120 && !inVoyage; i++) await delay(500);
  console.log('at sea:', inVoyage);
  // The intro starts by itself once your ship exists; wait for the director, then seek through it.
  for (let i = 0; i < 240; i++) { const a = await ev('window.__ahoyCutsceneDebug && window.__ahoyCutsceneDebug().state.active'); if (a) break; await delay(500); }
  console.log('mode:', await ev(`document.body.classList.contains('cs-playing')`), 'id:', await ev('window.__ahoyCutsceneDebug().state.id'));
  for (const t of times) {
    await ev(`window.__ahoyCutsceneSeek(${t})`);
    await delay(4000);
    const dbg = await ev('JSON.stringify(window.__ahoyCutsceneDebug())');
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `sea-intro-1-${quality}-${t}s.png`), Buffer.from(r.data, 'base64'));
    console.log('shot', t, dbg.slice(0, 260));
  }
  console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no page exceptions');
  done(0);
} catch (e) { console.error(e); done(1); }
