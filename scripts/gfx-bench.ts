/** Isolated large-battle rendering benchmark. See docs/GRAPHICS-BUDGET.md. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir, platform, arch, cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebSocket as Socket } from 'ws';
import { FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, PROTOCOL_VERSION, SHIP_CLASSES,
  type ClientMessage, type ServerMessage, type SnapshotMessage } from '../packages/shared/src/index.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const WebSocket = createRequire(new URL('../packages/server/package.json', import.meta.url))('ws') as typeof Socket;
const harbor = HARBOR_POSITIONS[FACTION_IDS[0]];
const heading = Math.atan2(-harbor.x, -harbor.z);
const center = { x: harbor.x + Math.sin(heading) * (HARBOR_RADIUS + 160), z: harbor.z + Math.cos(heading) * (HARBOR_RADIUS + 160) };

if (process.argv.includes('--fixture-server')) {
  assert(process.env.AHOY_GFX_FIXTURE === '1' && process.env.AHOY_DATA_DIR, 'Private fixture only');
  const { game } = await import('../packages/server/src/index.ts');
  const create = game.store.create.bind(game.store);
  game.store.create = name => {
    const r = create(name);
    if (name.startsWith('Gfx')) { r.profile.gold = 1000000; r.profile.ownedShips = ['light_skiff', 'storm_brig', 'sovereign']; }
    return r;
  };
  const add = game.world.addShip.bind(game.world);
  game.world.addShip = ship => {
    if (ship.name.startsWith('Gfx')) {
      const match = /^GfxBot(\d+)/.exec(ship.name);
      const i = match ? Number(match[1]) : -1;
      const count = Number(process.env.AHOY_GFX_BOTS);
      const angle = i / Math.max(1, count) * Math.PI * 2;
      const radius = 35 + (i % 3) * 22;
      ship.x = center.x + (i < 0 ? -Math.sin(heading) * 95 : Math.sin(angle) * radius);
      ship.z = center.z + (i < 0 ? -Math.cos(heading) * 95 : Math.cos(angle) * radius);
      ship.heading = i < 0 ? heading : angle + Math.PI / 2;
      ship.speed = 0; ship.sail = 0;
      // Stable stress load: normal weapons/reloads/hits, but no attrition or ammo starvation.
      ship.hull = ship.maxHull = 1e9;
      ship.ammo = ship.maxAmmo = 1000000;
    }
    add(ship);
  };
} else {
  await main();
}

/** Terminate only the process tree owned by this harness (including Vite/esbuild and Chrome helpers). */
async function killOwned(p: ChildProcess) {
  if (!p.pid || p.exitCode !== null || p.signalCode !== null) return;
  if (process.platform === 'win32') {
    await new Promise<void>(resolve => {
      const killer = spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      const timeout = setTimeout(() => { killer.kill(); resolve(); }, 5000);
      const done = () => { clearTimeout(timeout); resolve(); };
      killer.once('exit', done); killer.once('error', done);
    });
  }
  if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
}

async function freePort(excluded: number[]) {
  for (;;) {
    const port = await new Promise<number>((res, rej) => {
      const s = createServer(); s.on('error', rej);
      s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(e => e ? rej(e) : res(p)); });
    });
    if (!(port >= 5711 && port <= 5762) && ![5173, 5193, 5196, 8811, 5811, 8821, 5821, 8831, 5831, 8841, 5841, 8940, 8941, 8942, ...excluded].includes(port)) return port;
  }
}

async function main() {
  const opt = (key: string, fallback: string) => process.argv.find(a => a.startsWith(`--${key}=`))?.slice(key.length + 3) ?? fallback;
  const seconds = Number(opt('seconds', '20')), count = Number(opt('bots', '24'));
  const qualities = opt('quality', 'low,medium,high').split(',');
  assert(Number.isFinite(seconds) && seconds >= 1 && seconds <= 300, '--seconds must be 1..300');
  assert(Number.isInteger(count) && count >= 4 && count <= 64, '--bots must be 4..64 (all four factions)');
  assert(qualities.length > 0 && new Set(qualities).size === qualities.length && qualities.every(q => ['low', 'medium', 'high'].includes(q)), 'Invalid/duplicate quality');
  const mobile = process.argv.includes('--mobile');
  const match = /^(\d+)x(\d+)$/i.exec(opt('viewport', '1280x800'));
  assert(match, '--viewport must be WxH');
  const width = Number(match[1]), height = Number(match[2]);
  const dpr = Number(opt('dpr', '1')), throttle = Number(opt('cpu-throttle', '1'));
  const warmupRuns = Number(opt('warmup-runs', mobile ? '1' : '0'));
  assert(width > 0 && height > 0 && width <= 16384 && height <= 16384, 'Invalid viewport dimensions');
  assert(Number.isFinite(dpr) && dpr > 0 && dpr <= 8, '--dpr must be >0 and <=8');
  assert(Number.isFinite(throttle) && throttle >= 1, '--cpu-throttle must be >=1');
  assert(Number.isInteger(warmupRuns) && warmupRuns >= 0 && warmupRuns <= 20, '--warmup-runs must be 0..20');
  const viewport = { width, height, dpr };
  const hardware = process.argv.includes('--hardware');
  const out = resolve(opt('out', join(tmpdir(), `ahoy-gfx-${Date.now()}`)));
  mkdirSync(out, { recursive: true });
  const report: any = { schema: 1, date: new Date().toISOString(), seconds, bots: count, hardwareRequested: hardware,
    device: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model }, viewport, dpr, mobile, throttle, warmupRuns, results: [] };
  const save = () => writeFileSync(join(out, 'benchmark.json'), JSON.stringify(report, null, 2));
  try {
    for (let i = 0; i < warmupRuns; i++) { console.log(`Discarded warmup ${i + 1}/${warmupRuns}`); await run(qualities[0], true); }
    for (const quality of qualities) { report.results.push(await run(quality)); save(); }
  } catch (e) { report.error = String(e); process.exitCode = 1; console.error(e); }
  finally { save(); console.log(`Artifacts: ${out}`); }

  async function run(quality: string, discard = false) {
    const scratch = mkdtempSync(join(tmpdir(), 'ahoy-gfx-'));
    const gamePort = await freePort([]), vitePort = await freePort([gamePort]), cdpPort = await freePort([gamePort, vitePort]);
    const children: ChildProcess[] = [], connections: CDP[] = [], bots: Bot[] = [];
    const logs: string[] = [], errors: string[] = [];
    let timer: ReturnType<typeof setInterval> | undefined, stopping = false, browser: CDP | undefined;
    function child(exe: string, args: string[], env = process.env, cwd = root) {
      const p = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(p); p.on('error', e => errors.push(String(e)));
      for (const stream of [p.stdout, p.stderr]) stream?.on('data', b => { logs.push(String(b)); if (logs.length > 300) logs.shift(); });
    }
    async function until(test: () => Promise<boolean>, label: string, ms = 45000) {
      const end = Date.now() + ms;
      while (!stopping && Date.now() < end) {
        if (children.some(p => p.exitCode !== null || p.signalCode !== null)) throw new Error(`Child exited: ${label}`);
        if (await test()) return;
        await delay(100);
      }
      throw new Error(`Timeout: ${label}`);
    }
    const http = (path: string) => fetch(path, { signal: AbortSignal.timeout(2000) });
    class CDP {
      ws: Socket; id = 0; snapshot?: SnapshotMessage; snapshotAt = 0; faction?: string;
      pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
      constructor(url: string) {
        this.ws = new WebSocket(url); connections.push(this);
        this.ws.on('error', e => errors.push(`CDP: ${e.message}`));
        this.ws.on('close', () => this.rejectPending());
        this.ws.on('message', raw => {
          const m = JSON.parse(raw.toString());
          if (m.id) { const p = this.pending.get(m.id); if (p) { clearTimeout(p.timer); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } }
          if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')) errors.push(JSON.stringify(m.params));
          if (m.method === 'Network.webSocketFrameReceived') {
            try {
              const msg = JSON.parse(m.params.response.payloadData) as ServerMessage;
              if (msg.t === 'snapshot') { this.snapshot = msg; this.snapshotAt = Date.now(); }
              if (msg.t === 'profile' || msg.t === 'welcome') this.faction = msg.profile.faction ?? undefined;
              if (msg.t === 'error') errors.push(`Observer: ${msg.message}`);
            } catch { /* HMR */ }
          }
        });
      }
      ready() { return until(async () => this.ws.readyState === WebSocket.OPEN, 'CDP open', 10000); }
      call(method: string, params: object = {}): Promise<any> {
        return new Promise((resolve, reject) => {
          const id = ++this.id;
          const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
          this.pending.set(id, { resolve, reject, timer });
          try { this.ws.send(JSON.stringify({ id, method, params })); }
          catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
        });
      }
      async evaluate(expression: string) {
        const r = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
        return r.result.value;
      }
      async click(text: string) {
        const selector = `Array.from(document.querySelectorAll('button')).find(b=>!b.disabled&&b.getClientRects().length&&b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
        await until(async () => !!await this.evaluate(`!!(${selector})`), `button ${text}`);
        const box = await this.evaluate(`(()=>{const b=${selector};b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        for (const type of ['mousePressed', 'mouseReleased']) await this.call('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...box });
      }
      rejectPending() { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP closed')); } this.pending.clear(); }
      close() { this.rejectPending(); this.ws.terminate(); }
    }
    class Bot {
      socket: Socket; snapshot?: SnapshotMessage; active = false; launchSent = false; seq = 0; ticks = 0;
      readonly shipClass: 'light_skiff' | 'storm_brig' | 'sovereign';
      constructor(readonly index: number) {
        this.shipClass = (['light_skiff', 'storm_brig', 'sovereign'] as const)[index % 3];
        this.socket = new WebSocket(`ws://127.0.0.1:${gamePort}`, { localAddress: `127.0.0.${2 + Math.floor(index / 8)}` });
        this.socket.on('error', e => errors.push(`bot ${index}: ${e.message}`));
        this.socket.on('close', () => { this.active = false; });
        this.socket.on('open', () => this.send({ t: 'hello', v: PROTOCOL_VERSION, name: `GfxBot${index}` }));
        this.socket.on('message', raw => {
          const m = JSON.parse(raw.toString()) as ServerMessage;
          if (m.t === 'welcome') this.send({ t: 'choose_faction', faction: FACTION_IDS[index % 4] });
          if (m.t === 'profile' && m.profile.faction && !this.launchSent) {
            this.launchSent = true;
            this.send({ t: 'launch', shipClass: this.shipClass, npcCrew: SHIP_CLASSES[this.shipClass].crewCapacity - 1 });
          }
          if (m.t === 'voyage_start') this.active = true;
          if (m.t === 'voyage_end') { this.active = false; errors.push(`bot ${index}: voyage ended ${m.result.outcome}`); }
          if (m.t === 'snapshot') this.snapshot = m;
          if (m.t === 'error') errors.push(`bot ${index}: ${m.message}`);
        });
      }
      send(m: ClientMessage) { if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(m)); }
      tick() {
        const s = this.snapshot?.ships.find(s => s.id === this.snapshot?.you?.shipId);
        if (!this.active || !s) return;
        const radial = Math.atan2(s.x - center.x, s.z - center.z);
        const radius = 35 + (this.index % 3) * 22;
        const a = radial + 0.45;
        const desired = Math.atan2(center.x + Math.sin(a) * radius - s.x, center.z + Math.cos(a) * radius - s.z);
        const delta = Math.atan2(Math.sin(desired - s.heading), Math.cos(desired - s.heading));
        this.send({ t: 'input', seq: ++this.seq, sail: 1, steer: Math.max(-1, Math.min(1, -delta * 2)) });
        if (this.ticks++ % 20 === this.index % 20) for (const side of ['port', 'starboard'] as const) this.send({ t: 'fire', side });
      }
    }
    async function stop() {
      if (stopping) return; stopping = true;
      if (timer) clearInterval(timer);
      for (const b of bots) b.socket.terminate();
      if (browser?.ws.readyState === WebSocket.OPEN) await browser.call('Browser.close').catch(() => {});
      for (const c of connections) c.close();
      await Promise.all(children.map(killOwned));
    }
    const signal = () => { void stop().finally(() => process.exit(1)); };
    process.once('SIGINT', signal); process.once('SIGTERM', signal);
    const watchdog = setTimeout(signal, (seconds + 180) * 1000);
    try {
      console.log(`Starting ${quality}: ${count} bots, ${seconds}s, ${hardware ? 'default GPU' : 'SwiftShader'}`);
      child(process.execPath, ['--import', 'tsx', 'scripts/gfx-bench.ts', '--fixture-server'], {
        ...process.env, PORT: String(gamePort), AHOY_DATA_DIR: join(scratch, 'data'), AHOY_PERSIST: '0',
        AHOY_WAR_SECONDS: '', AHOY_GFX_FIXTURE: '1', AHOY_GFX_BOTS: String(count),
      });
      child(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], process.env, join(root, 'packages/client'));
      child(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
        '--headless=new', `--remote-debugging-port=${cdpPort}`, '--remote-debugging-address=127.0.0.1',
        ...(hardware ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu']),
        '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows', `--user-data-dir=${join(scratch, 'chrome')}`, 'about:blank',
      ]);
      await until(async () => { try { return (await http(`http://127.0.0.1:${gamePort}/health`)).ok && (await http(`http://127.0.0.1:${vitePort}`)).ok && (await http(`http://127.0.0.1:${cdpPort}/json/version`)).ok; } catch { return false; } }, 'services');
      const version = await (await http(`http://127.0.0.1:${cdpPort}/json/version`)).json() as any;
      browser = new CDP(version.webSocketDebuggerUrl); await browser.ready();
      const context = await browser.call('Target.createBrowserContext');
      const target = await browser.call('Target.createTarget', { url: 'about:blank', browserContextId: context.browserContextId });
      const targets = await (await http(`http://127.0.0.1:${cdpPort}/json/list`)).json() as any[];
      const page = new CDP(targets.find(t => t.id === target.targetId).webSocketDebuggerUrl); await page.ready();
      for (const domain of ['Runtime', 'Page', 'Network', 'Performance']) await page.call(`${domain}.enable`);
      await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile, screenWidth: width, screenHeight: height });
      await page.call('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
      await page.call('Emulation.setCPUThrottlingRate', { rate: throttle });
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: `
        localStorage.setItem('ahoy.name','GfxObserver');
        localStorage.setItem('ahoy.settings',JSON.stringify({quality:${JSON.stringify(quality)},muted:true,tutorialPromptDismissed:true,touchControls:${JSON.stringify(mobile ? 'on' : 'auto')}}));
        window.__ahoyNoAutoQuality=true;
        window.__gfxFrames={active:false,frames:[],last:null,hidden:false};
        function record(t){const r=window.__gfxFrames;if(r.active){if(r.last!==null)r.frames.push(t-r.last);r.last=t;r.hidden ||= document.hidden;}else r.last=null;requestAnimationFrame(record);}requestAnimationFrame(record);
      ` });
      await page.call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/?server=ws://127.0.0.1:${gamePort}&autoquality=0&debugShaders` });
      await page.click('Pledge'); await page.click('Join ');
      await until(async () => !!page.faction, 'pledge'); await page.click('Launch');
      await until(async () => !!page.snapshot?.you, 'observer launch');
      for (let i = 0; i < count; i++) bots.push(new Bot(i));
      timer = setInterval(() => bots.forEach(b => b.tick()), 100);
      await until(async () => bots.every(b => b.active && b.snapshot?.you?.ship.npcCrew === SHIP_CLASSES[b.shipClass].crewCapacity - 1) && (page.snapshot?.ships.filter(s => s.name.startsWith('GfxBot')).length ?? 0) === count, 'full crews inside observer interest radius');
      // Wider chase view through normal camera input; unchanged across tiers.
      for (let i = 0; i < 3; i++) await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: width / 2, y: height / 2, deltaX: 0, deltaY: 300 });
      await delay(5000);
      const metrics = async () => Object.fromEntries((await page.call('Performance.getMetrics')).metrics.map((m: any) => [m.name, m.value]));
      const before = await metrics();
      await page.evaluate('Object.assign(window.__gfxFrames,{active:true,frames:[],last:null,hidden:false});true');
      const samples: any[] = [];
      const start = performance.now();
      while (performance.now() - start < seconds * 1000) {
        await delay(Math.min(1000, Math.max(1, seconds * 1000 - (performance.now() - start))));
        const snap = page.snapshot;
        assert(snap?.you && Date.now() - page.snapshotAt < 5000, 'Observer stopped receiving live snapshots');
        const names = snap.ships.map(s => s.name);
        const visible = await page.evaluate(`(()=>{const names=new Set(${JSON.stringify(names)});return Array.from(document.querySelectorAll('#world div')).filter(e=>{if(e.children.length||!names.has(e.textContent))return false;const r=e.getBoundingClientRect(),p=getComputedStyle(e.parentElement);return r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight&&p.display!=='none'&&Number(p.opacity)>.02}).length})()`);
        samples.push({ elapsedMs: performance.now() - start, visibleShipLabels: visible, interestShips: snap.ships.length,
          battleShips: snap.ships.filter(s => s.name.startsWith('GfxBot') && !s.sinking).length,
          crewFigures: snap.ships.reduce((n, s) => n + s.crew.length, 0), projectiles: snap.projectiles.length, events: snap.events.length });
      }
      const frames = await page.evaluate('window.__gfxFrames.active=false;window.__gfxFrames');
      const after = await metrics();
      const gpu = await page.evaluate(`(()=>{const c=document.querySelector('#world canvas');const gl=c&&(c.getContext('webgl2')||c.getContext('webgl'));if(!gl)return null;const e=gl.getExtension('WEBGL_debug_renderer_info');return {vendor:gl.getParameter(e?e.UNMASKED_VENDOR_WEBGL:gl.VENDOR),renderer:gl.getParameter(e?e.UNMASKED_RENDERER_WEBGL:gl.RENDERER),unmasked:!!e,width:gl.drawingBufferWidth,height:gl.drawingBufferHeight}})()`);
      // Only consume an explicitly exposed renderer. Never patch WebGL/Three render methods.
      const rendererInfo = await page.evaluate(`(()=>{const r=window.__ahoy?.renderer||window.__ahoyRenderer;if(!r?.info)return null;return {calls:r.info.render.calls,triangles:r.info.render.triangles,geometries:r.info.memory.geometries,textures:r.info.memory.textures}})()`);
      const actualQuality = await page.evaluate(`JSON.parse(localStorage.getItem('ahoy.settings')).quality`);
      assert(actualQuality === quality, 'Quality changed during measurement');
      const sorted: number[] = [...frames.frames].sort((a: number, b: number) => a - b);
      assert(sorted.length >= 2 && !frames.hidden, 'Insufficient frame samples or hidden page');
      const elapsedMs = sorted.reduce((a, b) => a + b, 0);
      const pct = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
      const warnings: string[] = [];
      if (samples.some(s => s.battleShips < count)) warnings.push('Battle population dropped; do not compare as a full-load run.');
      if (!samples.some(s => s.projectiles > 0)) warnings.push('No projectiles sampled; battle workload unverified.');
      if (!samples.some(s => s.visibleShipLabels > 1)) warnings.push('No other ship labels visible; inspect screenshot/camera.');
      if (errors.length) warnings.push('Console/protocol errors recorded; inspect errors before using results.');
      const drawingBuffer = await page.evaluate(`(()=>{const c=document.querySelector('#world canvas');return c?{width:c.width,height:c.height}:null})()`);
      const result = { viewport, dpr, mobile, throttle, drawingBuffer, quality, actualQuality, browser: version.Browser, gpu, rendererInfo,
        rendererInfoSource: rendererInfo ? 'exposed window renderer' : 'unavailable; CDP metrics are not draw-call/triangle substitutes',
        frames: sorted.length, elapsedMs, meanFps: sorted.length * 1000 / elapsedMs,
        p50Ms: pct(.5), p95Ms: pct(.95), p99Ms: pct(.99), longFramesOver50Ms: sorted.filter(n => n > 50).length,
        jsHeapUsedBytes: after.JSHeapUsedSize ?? null, performanceBefore: before, performanceAfter: after,
        samples, frameTimesMs: frames.frames, warnings, errors };
      console.table([{ quality, discarded: discard, viewport: `${width}x${height}`, dpr, mobile, throttle, drawingBuffer: drawingBuffer ? `${drawingBuffer.width}x${drawingBuffer.height}` : 'n/a', FPS: result.meanFps.toFixed(2), p50: result.p50Ms.toFixed(2), p95: result.p95Ms.toFixed(2), p99: result.p99Ms.toFixed(2), longFrames: result.longFramesOver50Ms,
        heapMiB: result.jsHeapUsedBytes === null ? 'n/a' : (result.jsHeapUsedBytes / 1048576).toFixed(1), visibleLabels: samples.at(-1)?.visibleShipLabels, calls: rendererInfo?.calls ?? 'n/a', triangles: rendererInfo?.triangles ?? 'n/a' }]);
      if (discard) return result;
      writeFileSync(join(out, `${quality}.json`), JSON.stringify(result, null, 2));
      const shot = await page.call('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(out, `${quality}.png`), Buffer.from(shot.data, 'base64'));
      if (warnings.length) { console.warn(warnings.join('\n')); process.exitCode = 1; }
      return result;
    } finally {
      clearTimeout(watchdog); await stop();
      process.removeListener('SIGINT', signal); process.removeListener('SIGTERM', signal);
      if (!discard) writeFileSync(join(out, `${quality}-process.log`), logs.join(''));
      if (!discard) writeFileSync(join(out, `${quality}-errors.json`), JSON.stringify(errors, null, 2));
    }
  }
}
