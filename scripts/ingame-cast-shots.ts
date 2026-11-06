/** In-game reference-cast placement shots (R2). Headless Chrome via CDP against a private server + Vite.
 * Run: npx tsx scripts/ingame-cast-shots.ts [outDir] [--classes=light_skiff,storm_brig,sovereign] [--quality=medium]
 *
 * For each ship class: a fresh guest profile (name `Cast_<class>`) pledges a faction, then we capture
 *   lobby-<class>.png      lobby harbor backdrop (pier NPCs + captain on the moored ship), UI hidden
 *   sea-<class>.png        the player's ship at sea at the default chase-camera distance, UI hidden
 *   deck-<class>.png       the same ship zoomed in (mouse wheel) for a closer deck view
 * plus *-small.png copies (≤ 896 px wide, via python+Pillow if available) and placement.json with per-figure measurements.
 *
 * The --fixture-server child imports the normal server entry and, ONLY in this process:
 *  - grants the class named in the guest name (`Cast_<class>`) plus gold,
 *  - launches that ship with crewCapacity-1 NPC sailors spread over cannons/repair/bail/fishing,
 *  - parks it (speed 0, sail 0); for the class named in AHOY_CAST_MERCHANT it is parked beside merchant m1.
 * Measurements patch DeckCrew/HarborLayer prototypes in the page (same Vite module instances) — read-only.
 * Ports (private to this script): game 8831, Vite 5431, Chrome CDP 9331. */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebSocket as WS } from 'ws';

// AHOY_SHOTS_PORT_BASE=N moves all three ports (game N, Vite N+1, CDP N+2) so parallel runs do not collide.
const PORT_BASE = Number(process.env.AHOY_SHOTS_PORT_BASE) || 0;
const GAME_PORT = PORT_BASE || 8831, VITE_PORT = PORT_BASE ? PORT_BASE + 1 : 5431, CDP_PORT = PORT_BASE ? PORT_BASE + 2 : 9331;

if (process.argv.includes('--fixture-server')) {
  assert(process.env.PORT === String(GAME_PORT) && process.env.AHOY_CAST_FIXTURE === '1', 'Fixture child only');
  const { SHIP_CLASSES } = await import('../packages/shared/src/index.ts');
  const { game } = await import('../packages/server/src/index.ts');
  const create = game.store.create.bind(game.store);
  game.store.create = (name: string) => {
    const r = create(name);
    const m = /^Cast_(\w+)$/.exec(name);
    if (m && m[1] in SHIP_CLASSES) { r.profile.ownedShips = [m[1] as keyof typeof SHIP_CLASSES]; r.profile.gold = 100000; }
    return r;
  };
  const add = game.world.addShip.bind(game.world);
  let n = 0;
  game.world.addShip = (ship) => {
    if (!ship.isNpc) {
      const cls = SHIP_CLASSES[ship.shipClass];
      const npc = cls.crewCapacity - 1;
      ship.npcCrew = npc;
      const a = { cannons: 0, repair: 0, bail: 0, fishing: 0 };
      const order = ['cannons', 'repair', 'bail', 'fishing'] as const;
      for (let i = 0; i < npc; i++) {
        let st = order[i % 4];
        if (st === 'fishing' && a.fishing >= cls.fishersAllowed) st = 'cannons';
        a[st]++;
      }
      ship.npcAssignments = a;
      ship.speed = 0; ship.sail = 0;
      if (process.env.AHOY_CAST_MERCHANT === ship.shipClass) {
        const mer = game.world.merchants[0];
        if (mer) { ship.x = mer.x + 30; ship.z = mer.z; ship.heading = 0; }
      } else { ship.x = -600 + 160 * n; ship.z = -600; ship.heading = 0.5; }
      n++;
    }
    add(ship);
  };
} else {
  await main();
}

/** In-page: install read-only prototype hooks (once) and return placement measurements. */
function measureJs(): string { return String.raw`(async () => {
  const crewMod = await import('/src/world/crew.ts');
  const harbMod = await import('/src/world/harbors.ts');
  if (!window.__castHooked) {
    window.__castHooked = true; window.__crews = new Set();
    const up = crewMod.DeckCrew.prototype.update;
    crewMod.DeckCrew.prototype.update = function (fr) { window.__crews.add(this); return up.call(this, fr); };
    const an = harbMod.HarborLayer.prototype.animate;
    harbMod.HarborLayer.prototype.animate = function (...a) { window.__harbor = this; window.__cam = a[2]; return an.apply(this, a); };
    await new Promise(r => setTimeout(r, 400));
  }
  const threeUrl = performance.getEntriesByType('resource').map(e => e.name).find(n => /\/deps\/three\.js/.test(n));
  const T = await import(threeUrl);
  const box = new T.Box3(), v = new T.Vector3(), w = new T.Vector3(), inv = new T.Matrix4();
  const r2 = x => Math.round(x * 100) / 100;
  // Body only (skinned mesh): props such as fishing line/rod or ramrod are excluded.
  const localExtent = (obj, parent) => {
    box.makeEmpty(); obj.updateWorldMatrix(true, true);
    obj.traverse(o => { if (!o.isSkinnedMesh) return; const n = o.geometry.attributes.position.count; for (let i = 0; i < n; i++) box.expandByPoint(o.getVertexPosition(i, w).applyMatrix4(o.matrixWorld)); });
    inv.copy(parent.matrixWorld).invert();
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const cx of [box.min.x, box.max.x]) for (const cy of [box.min.y, box.max.y]) for (const cz of [box.min.z, box.max.z]) {
      v.set(cx, cy, cz).applyMatrix4(inv); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
    }
    return { minY: box.min.y, maxY: box.max.y, x0, x1, z0, z1 };
  };
  const ships = [];
  for (const crew of window.__crews) {
    if (!crew.group.parent) { window.__crews.delete(crew); continue; }
    const vis = crew.vis, L = crew.layout, deck = vis.deck;
    if (!vis.root.visible) continue;
    vis.root.updateMatrixWorld(true);
    const figs = [...crew.figs.values()].filter(f => f.holder.visible && f.char);
    if (!figs.length) continue;
    const out = figs.map(f => {
      const e = localExtent(f.char.root, deck);
      const deckY = deck.localToWorld(v.set(f.x, L.surfaceAt(f.x, f.z), f.z)).y;
      let clr = Infinity, clrWhat = '';
      for (const o of L.obstacles) { const d = Math.hypot(f.x - o.x, f.z - o.z) - o.r; if (d < clr) { clr = d; clrWhat = o.x === 0 ? 'mast/wheel' : 'gun/bitts'; } }
      let near = Infinity, nearId = '';
      for (const g of figs) if (g !== f) { const d = Math.hypot(f.x - g.x, f.z - g.z); if (d < near) { near = d; nearId = g.spec.id; } }
      const halfBeam = vis.halfBeamAt(f.z);
      f.__ext = e;
      return {
        id: f.spec.id, role: f.spec.role, ref: f.char.root.userData?.referenceId ?? f.char.root.name,
        slot: f.slot ? f.slot.kind + '#' + f.slot.idx + (f.slot.overflow ? '(overflow)' : '') : '-', pose: f.pose, walking: f.walking,
        x: r2(f.x), y: r2(f.y), z: r2(f.z), surface: r2(L.surfaceAt(f.x, f.z)),
        feetGap: r2(e.minY - deckY), height: r2(e.maxY - e.minY),
        halfBeam: r2(halfBeam), maxX: r2(L.maxX(f.z)), outboard: r2(Math.max(Math.abs(e.x0), Math.abs(e.x1)) - halfBeam),
        obstacleClear: r2(clr), obstacle: clrWhat, nearest: r2(near), nearestId: nearId,
      };
    });
    // Body AABB overlaps between figures (deck-local XZ).
    const overlaps = [];
    for (let i = 0; i < figs.length; i++) for (let j = i + 1; j < figs.length; j++) {
      const a = figs[i].__ext, b = figs[j].__ext;
      const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
      if (ox > 0.05 && oz > 0.05) overlaps.push(figs[i].spec.id + ' x ' + figs[j].spec.id + ' (' + r2(ox) + 'x' + r2(oz) + ')');
    }
    const cam = window.__cam;
    ships.push({ overlaps, camDist: cam ? r2(Math.hypot(cam.x - vis.root.position.x, cam.y, cam.z - vis.root.position.z)) : null, length: vis.length, beam: vis.beam, world: { x: r2(vis.root.position.x), z: r2(vis.root.position.z) }, figures: out });
  }
  const harbor = [];
  const H = window.__harbor;
  if (H) for (const c of H.cast) {
    const root = c.character.root; if (!root.visible) continue;
    const site = c.harbor.characterSite; site.updateMatrixWorld(true);
    const e = localExtent(root, site);
    harbor.push({ ref: root.userData?.referenceId ?? root.name, faction: [...H.visuals].find(([, hv]) => hv === c.harbor)?.[0],
      local: { x: r2(root.position.x), y: r2(root.position.y), z: r2(root.position.z) },
      feetGap: r2(e.minY - site.localToWorld(v.set(root.position.x, 1.85, root.position.z)).y),
      height: r2(e.maxY - e.minY), pierEdge: r2((Math.abs(root.position.z + 56) < 2 ? 7 : 2.5) - Math.max(Math.abs(e.x0), Math.abs(e.x1))) });
  }
  return { ships, harbor };
})()`; }

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const positional = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const out = resolve(positional[0] ?? join(root, 'work/ingame-cast'));
  mkdirSync(out, { recursive: true });
  const opt = (k: string, d: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
  const classes = opt('classes', 'light_skiff,storm_brig,sovereign').split(',');
  const quality = opt('quality', 'medium');
  const merchantClass = opt('merchant', classes[1] ?? classes[0]);
  const require = createRequire(new URL('../packages/server/package.json', import.meta.url));
  const WebSocket = require('ws') as typeof WS;
  const children: ChildProcess[] = [], sockets: WS[] = [];
  const logs: string[] = [], errors: string[] = [];
  const report: Record<string, unknown> = {};
  let stopping = false;

  function child(exe: string, args: string[], env = process.env, cwd = root) {
    const proc = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(proc);
    proc.on('error', e => logs.push(String(e)));
    for (const s of [proc.stdout, proc.stderr]) s?.on('data', b => { logs.push(b.toString()); if (logs.length > 400) logs.shift(); });
    return proc;
  }
  async function until(test: () => Promise<boolean>, label: string, timeout = 30000) {
    const end = Date.now() + timeout;
    while (!stopping && Date.now() < end) {
      if (await test().catch(() => false)) return;
      if (children.some(p => p.exitCode !== null)) throw new Error(`Child exited during ${label}: ${logs.join('').slice(-3000)}`);
      await delay(200);
    }
    throw new Error(`Timed out: ${label}`);
  }
  class CDP {
    ws: WS; id = 0; faction?: string; inVoyage = false;
    pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    constructor(url: string, readonly label: string) {
      this.ws = new WebSocket(url); sockets.push(this.ws);
      this.ws.on('error', e => errors.push(`${label}: transport ${e.message}`));
      this.ws.on('message', raw => {
        const m = JSON.parse(raw.toString());
        if (m.id) { const p = this.pending.get(m.id); if (p) { clearTimeout(p.timer); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } }
        if (m.method === 'Runtime.exceptionThrown') errors.push(`${label}: ${JSON.stringify(m.params.exceptionDetails).slice(0, 600)}`);
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`${label}: ${JSON.stringify(m.params.args).slice(0, 600)}`);
        if (m.method === 'Network.webSocketFrameReceived') {
          try {
            const msg = JSON.parse(m.params.response.payloadData);
            if (msg.t === 'profile' || msg.t === 'welcome') this.faction = msg.profile.faction ?? undefined;
            if (msg.t === 'voyage_start') this.inVoyage = true;
          } catch { /* HMR frames */ }
        }
      });
    }
    async ready() { await until(async () => this.ws.readyState === WebSocket.OPEN, `${this.label} CDP open`); }
    call(method: string, params: object = {}, timeout = 20000): Promise<any> {
      const id = ++this.id;
      return new Promise((res, rej) => {
        const timer = setTimeout(() => { this.pending.delete(id); rej(new Error(`CDP timeout ${method}`)); }, timeout);
        this.pending.set(id, { resolve: res, reject: rej, timer }); this.ws.send(JSON.stringify({ id, method, params }));
      });
    }
    async evaluate(expression: string) {
      const r = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30000);
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 1500));
      return r.result.value;
    }
    async click(text: string, index = 0) {
      const sel = `Array.from(document.querySelectorAll('button')).filter(b => !b.disabled && b.getClientRects().length && b.textContent.trim().startsWith(${JSON.stringify(text)}))[${index}]`;
      await until(async () => !!await this.evaluate(`!!(${sel})`), `${this.label}: button ${text}`);
      const box = await this.evaluate(`(() => { const b = ${sel}; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
      await this.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...box });
      await this.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...box });
    }
    async shot(name: string) {
      const full = await this.call('Page.captureScreenshot', { format: 'png' }, 60000);
      writeFileSync(join(out, `${name}.png`), Buffer.from(full.data, 'base64'));
      console.log(`  shot ${name}`);
    }
  }
  async function stop() {
    if (stopping) return; stopping = true;
    for (const s of sockets) s.terminate();
    for (const p of children.reverse()) {
      if (p.exitCode !== null || !p.pid) continue;
      p.kill('SIGTERM'); await delay(300); if (p.exitCode === null) p.kill('SIGKILL');
    }
  }
  const onSignal = () => { void stop().then(() => process.exit(1)); };
  process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal);
  const watchdog = setTimeout(() => { console.error('Watchdog: aborting'); onSignal(); }, 100000 + classes.length * 60000);
  try {
    for (const port of [GAME_PORT, VITE_PORT, CDP_PORT]) {
      let busy = false;
      try { await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) }); busy = true; } catch { /* free */ }
      assert(!busy, `Port ${port} already in use; refusing to touch unrelated processes`);
    }
    const env = { ...process.env, PORT: String(GAME_PORT), AHOY_DATA_DIR: join(out, 'data'), AHOY_PERSIST: '', AHOY_WAR_SECONDS: '', AHOY_CAST_FIXTURE: '1', AHOY_CAST_MERCHANT: merchantClass };
    child(process.execPath, ['--import', 'tsx', 'scripts/ingame-cast-shots.ts', '--fixture-server'], env);
    child(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort'], process.env, join(root, 'packages/client'));
    child(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
      '--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--remote-debugging-address=127.0.0.1',
      ...(process.argv.includes('--hardware') ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu']),
      '--no-first-run', '--no-default-browser-check',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      `--user-data-dir=${join(out, 'chrome')}`, 'about:blank',
    ]);
    await until(async () => (await fetch(`http://127.0.0.1:${GAME_PORT}/health`)).ok && (await fetch(`http://127.0.0.1:${VITE_PORT}`)).ok && (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok, 'services ready', 45000);
    const version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json() as { webSocketDebuggerUrl: string };
    const browser = new CDP(version.webSocketDebuggerUrl, 'browser'); await browser.ready();

    for (let i = 0; i < classes.length; i++) {
      const cls = classes[i];
      console.log(`[${cls}]`);
      const ctx = await browser.call('Target.createBrowserContext');
      const target = await browser.call('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
      const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json() as { id: string; webSocketDebuggerUrl: string }[];
      const page = new CDP(targets.find(t => t.id === target.targetId)!.webSocketDebuggerUrl, cls); await page.ready();
      await page.call('Runtime.enable'); await page.call('Network.enable'); await page.call('Page.enable');
      await page.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: `window.__ahoyNoAutoQuality=true;localStorage.setItem('ahoy.name','Cast_${cls}');localStorage.setItem('ahoy.settings',JSON.stringify({quality:'${quality}',muted:true,tutorialPromptDismissed:true}));` });
      await page.call('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/?server=ws://localhost:${GAME_PORT}&autoquality=0&debugShaders` });
      await page.click('Pledge', i % 4); await page.click('Join ');
      await until(async () => !!page.faction, `${cls}: faction acknowledged`);
      await page.evaluate(measureJs()); // install hooks
      await delay(14000);
      const hideUi = (on: boolean) => page.evaluate(`for (const id of ['ui','tutorial']) { const e = document.getElementById(id); if (e) e.style.visibility = ${on ? "'hidden'" : "''"}; } true`);
      await hideUi(true); await delay(400);
      await page.shot(`lobby-${cls}`);
      const lobby = await page.evaluate(measureJs());
      await hideUi(false);
      await page.click('Launch');
      await until(async () => page.inVoyage, `${cls}: voyage start`);
      await delay(5000);
      await hideUi(true); await delay(400);
      await page.shot(`sea-${cls}`);
      const sea = await page.evaluate(measureJs());
      for (let k = 0; k < 4; k++) { await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 400, deltaX: 0, deltaY: -300 }); await delay(150); }
      await delay(2500);
      await page.shot(`deck-${cls}`);
      const close = await page.evaluate(measureJs());
      const timing = await page.evaluate(`new Promise(resolve => {
        const frames = []; let previous = performance.now(); const start = previous;
        function tick(now) { frames.push(now - previous); previous = now;
          if (now - start >= 2000) { frames.sort((a,b) => a-b); resolve({frames:frames.length, elapsedMs:now-start, fps:frames.length*1000/(now-start), p95FrameMs:frames[Math.floor(frames.length*.95)]}); }
          else requestAnimationFrame(tick);
        } requestAnimationFrame(tick);
      })`);
      console.log(`  ${quality} ${process.argv.includes('--hardware') ? 'default-GPU' : 'software-rendered'} frame timing: ${JSON.stringify(timing)}`);
      report[cls] = { lobby, sea, close, quality, timing };
      if (process.argv.includes('--graphics')) {
        await page.call('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/?cast=1&debugShaders` });
        await until(async () => !!await page.evaluate(`document.querySelector('#cast-select')`), 'cast viewer');
        await delay(2500);
        await page.shot('cast-materials');
        await page.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await delay(1000);
        await page.shot('cast-mobile');
        assert(await page.evaluate(`document.documentElement.scrollWidth <= innerWidth`), 'Cast mobile overflow');
      }
      writeFileSync(join(out, 'placement.json'), JSON.stringify(report, null, 1));
    }
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('No console errors');
  } catch (e) { console.error('FAIL ingame-cast-shots:', e); process.exitCode = 1; }
  finally {
    writeFileSync(join(out, 'placement.json'), JSON.stringify(report, null, 1));
    writeFileSync(join(out, 'console-errors.json'), JSON.stringify(errors, null, 2));
    writeFileSync(join(out, 'process.log'), logs.join(''));
    // ≤ 900 px copies for quick review (optional: needs python + Pillow).
    const py = spawnSync('python', ['-c', `import sys,glob,os
from PIL import Image
for f in glob.glob(os.path.join(sys.argv[1],'*.png')):
  if f.endswith('-small.png'): continue
  im=Image.open(f); im.thumbnail((896,896)); im.save(f[:-4]+'-small.png')`, out], { timeout: 30000, windowsHide: true });
    if (py.status !== 0) console.log('(no -small.png copies: python+Pillow unavailable)');
    console.log(`Output: ${out}`);
    clearTimeout(watchdog); await stop();
  }
}
