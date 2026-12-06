/** Two independent Chrome contexts, real UI -> WebSocket -> server -> world labels.
 * Run: npx tsx scripts/e2e-browser.ts
 * The --fixture-server child imports the normal server entry and intercepts addShip
 * ONLY in this test process to place UI-launched ships 24m apart. No production env
 * flag, gameplay edits, client state injection, or fake snapshot/rendering data.
 * This is a multiplayer rendering smoke test, not a navigation/AI combat test. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebSocket as WS } from 'ws';
import type { SnapshotMessage } from '../packages/shared/src/protocol.ts';

if (process.argv.includes('--fixture-server')) {
  assert(process.env.PORT === '8796' && process.env.AHOY_BROWSER_FIXTURE === '1', 'Fixture child only');
  const { game } = await import('../packages/server/src/index.ts');
  const add = game.world.addShip.bind(game.world); let launches = 0;
  game.world.addShip = ship => {
    if (!ship.isNpc) { ship.x = launches++ % 2 ? 12 : -12; ship.z = 0; ship.heading = 0; ship.speed = 0; ship.sail = 0; }
    add(ship);
  };
} else {
  await main();
}

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const artifacts = mkdtempSync(join(tmpdir(), 'ahoy-browser-'));
  const require = createRequire(new URL('../packages/server/package.json', import.meta.url));
  const WebSocket = require('ws') as typeof WS;
  const children: ChildProcess[] = [], clients: CDP[] = [], pages: CDP[] = [];
  const logs: string[] = [], errors: string[] = [];
  const deadline = Date.now() + 120000;
  let stopping = false;
  function child(exe: string, args: string[], env = process.env, cwd = root) {
    const proc = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(proc);
    proc.on('error', e => logs.push(String(e)));
    for (const out of [proc.stdout, proc.stderr]) out?.on('data', b => { logs.push(b.toString()); if (logs.length > 300) logs.shift(); });
    return proc;
  }
  async function until(test: () => Promise<boolean>, label: string, timeout = 25000) {
    const end = Math.min(deadline, Date.now() + timeout);
    while (!stopping && Date.now() < end) {
      if (await test()) return;
      if (children.some(p => p.exitCode !== null || p.signalCode !== null)) throw new Error(`Child exited during ${label}: ${logs.join('')}`);
      await delay(150);
    }
    throw new Error(`Timed out: ${label}`);
  }
  class CDP {
    ws: WS; id = 0; snapshot?: SnapshotMessage; faction?: string; playerId?: string;
    pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    constructor(url: string, readonly label: string) {
      this.ws = new WebSocket(url); clients.push(this);
      this.ws.on('error', e => errors.push(`${label}: transport ${e.message}`));
      this.ws.on('message', raw => {
        const m = JSON.parse(raw.toString());
        if (m.id) { const p = this.pending.get(m.id); if (p) { clearTimeout(p.timer); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } }
        if (m.method === 'Runtime.exceptionThrown') errors.push(`${label}: ${JSON.stringify(m.params.exceptionDetails)}`);
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`${label}: ${JSON.stringify(m.params.args)}`);
        if (m.method === 'Network.webSocketFrameReceived') {
          try {
            const message = JSON.parse(m.params.response.payloadData);
            if (message.t === 'snapshot') this.snapshot = message;
            if (message.t === 'welcome') this.playerId = message.playerId;
            if (message.t === 'profile') this.faction = message.profile.faction;
          } catch { /* Vite HMR frames are not game snapshots. */ }
        }
      });
    }
    async ready() { await until(async () => this.ws.readyState === WebSocket.OPEN, `${this.label} CDP open`); }
    call(method: string, params: object = {}): Promise<any> {
      const id = ++this.id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, 10000);
        this.pending.set(id, { resolve, reject, timer }); this.ws.send(JSON.stringify({ id, method, params }));
      });
    }
    async evaluate(expression: string) {
      const result = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    async click(text: string, index = 0) {
      const selector = `Array.from(document.querySelectorAll('button')).filter(b => !b.disabled && b.getClientRects().length && b.textContent.trim().startsWith(${JSON.stringify(text)}))[${index}]`;
      await until(async () => !!await this.evaluate(`!!(${selector})`), `${this.label}: button ${text}`);
      const box = await this.evaluate(`(() => { const b = ${selector}; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
      await this.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...box });
      await this.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...box });
    }
    close() { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP closed')); } this.pending.clear(); this.ws.terminate(); }
  }
  async function stop() {
    if (stopping) return; stopping = true;
    for (const c of clients) c.close();
    await Promise.all(children.reverse().map(async p => {
      if (p.exitCode !== null || p.signalCode !== null || !p.pid) return;
      // Direct children (no npm/shell intermediary). Chrome's browser process owns
      // its renderer jobs. Avoid taskkill /T: WMI is unavailable in some Windows sandboxes.
      p.kill('SIGTERM'); await delay(300); if (p.exitCode === null) p.kill('SIGKILL');
    }));
  }
  const onSignal = () => { void stop().then(() => process.exit(1)); };
  process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal);
  const watchdog = setTimeout(onSignal, 125000);
  try {
    for (const port of [8796, 5196, 9296]) {
      let occupied = false;
      try { await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) }); occupied = true; } catch { /* absent */ }
      assert(!occupied, `Port ${port} already occupied; refusing unrelated processes`);
    }
    const env = { ...process.env, PORT: '8796', AHOY_DATA_DIR: join(artifacts, 'data'), AHOY_PERSIST: '1', AHOY_WAR_SECONDS: '', AHOY_BROWSER_FIXTURE: '1' };
    child(process.execPath, ['--import', 'tsx', 'scripts/e2e-browser.ts', '--fixture-server'], env);
    child(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5196', '--strictPort'], process.env, join(root, 'packages/client'));
    child(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
      '--headless=new', '--remote-debugging-port=9296', '--remote-debugging-address=127.0.0.1',
      ...(process.argv.includes('--hardware') ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu']),
      '--no-first-run', '--no-default-browser-check',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      `--user-data-dir=${join(artifacts, 'chrome')}`, 'about:blank',
    ]);
    await until(async () => { try { return (await fetch('http://127.0.0.1:8796/health')).ok && (await fetch('http://127.0.0.1:5196')).ok && (await fetch('http://127.0.0.1:9296/json/version')).ok; } catch { return false; } }, 'services ready');
    const version = await (await fetch('http://127.0.0.1:9296/json/version')).json() as { webSocketDebuggerUrl: string };
    const browser = new CDP(version.webSocketDebuggerUrl, 'browser'); await browser.ready();
    for (let i = 0; i < 2; i++) {
      const context = await browser.call('Target.createBrowserContext');
      const target = await browser.call('Target.createTarget', { url: 'about:blank', browserContextId: context.browserContextId });
      const targets = await (await fetch('http://127.0.0.1:9296/json/list')).json() as { id: string; webSocketDebuggerUrl: string }[];
      const page = new CDP(targets.find(t => t.id === target.targetId)!.webSocketDebuggerUrl, `captain-${i + 1}`); pages.push(page); await page.ready();
      await page.call('Runtime.enable'); await page.call('Network.enable'); await page.call('Page.enable');
      await page.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('ahoy.name','BrowserCaptain${i + 1}'); localStorage.setItem('ahoy.settings',JSON.stringify({quality:'low',muted:true,tutorialPromptDismissed:true}));` });
      await page.call('Page.navigate', { url: 'http://127.0.0.1:5196/?server=ws://localhost:8796&debugShaders=1' });
      await page.click('Pledge', i); await page.click('Join ');
      await until(async () => !!page.faction, 'faction acknowledged');
      await page.click('Launch');
      await until(async () => !!page.snapshot?.you, 'launch snapshot');
      console.log(`PASS captain ${i + 1}: pledge ${page.faction}, launch through UI`);
    }
    assert.notEqual(pages[0].playerId, pages[1].playerId); assert.notEqual(pages[0].faction, pages[1].faction);
    for (let i = 0; i < 2; i++) {
      const other = pages[1 - i].snapshot!.you!.shipId;
      await until(async () => pages[i].snapshot?.ships.some(s => s.id === other) === true, 'opponent in authoritative snapshot');
      const name = pages[i].snapshot!.ships.find(s => s.id === other)!.name;
      await until(async () => await pages[i].evaluate(`Array.from(document.querySelectorAll('#world div')).some(e => e.textContent === ${JSON.stringify(name)} && e.children.length === 0 && e.getClientRects().length > 0 && getComputedStyle(e.parentElement).display !== 'none' && Number(getComputedStyle(e.parentElement).opacity) > 0.02)`), `visible opponent label ${name}`);
      console.log(`PASS captain ${i + 1}: renders visible opponent label ${name}`);
    }
    await pages[0].call('Input.dispatchKeyEvent', {type:'keyDown', key:'f', code:'KeyF', windowsVirtualKeyCode:70});
    await pages[0].call('Input.dispatchKeyEvent', {type:'keyUp', key:'f', code:'KeyF', windowsVirtualKeyCode:70});
    await until(async () => pages[0].snapshot?.you?.swimmer?.phase === 'swimming', 'jump enters swimming');
    await delay(1800); // allow the automatic zoom-out and a fish breach to render
    const swimShot = await pages[0].call('Page.captureScreenshot', {format:'png'});
    writeFileSync(join(artifacts, 'swimming.png'), Buffer.from(swimShot.data, 'base64'));
    console.log('PASS F jumps overboard and renders swimming surroundings');
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('PASS two-page multiplayer browser smoke; no console errors');
  } catch (error) { console.error('FAIL browser e2e:', error); process.exitCode = 1; }
  finally {
    for (const page of pages) {
      try { const shot = await page.call('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(artifacts, `${page.label}.png`), Buffer.from(shot.data, 'base64')); }
      catch (e) { logs.push(`Screenshot failed: ${e}`); }
    }
    writeFileSync(join(artifacts, 'console-errors.json'), JSON.stringify(errors, null, 2));
    writeFileSync(join(artifacts, 'process.log'), logs.join(''));
    console.log(`Artifacts: ${artifacts}`); console.log(`Console errors: ${errors.length}`);
    clearTimeout(watchdog); await stop();
    process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal);
  }
}
