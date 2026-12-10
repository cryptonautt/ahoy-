/** Update 03 browser check (light): ONE real Chrome page (tiny viewport) plus a plain WebSocket bot as the second player.
 * Checks: no weapon button at the helm; after leaving the station the button shows and Space sends an attack the server
 * accepts; the bot receives the server's `combat_swing`; back at the post the button is gone and Space sends nothing.
 * Run: npx tsx scripts/combat-e2e.ts   (uses ports 8797 / 5197 / 9297; Chrome from playwright's cache or CHROME_PATH) */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

if (process.argv.includes('--fixture-server')) {
  assert(process.env.PORT === '8797' && process.env.AHOY_BROWSER_FIXTURE === '1', 'Fixture child only');
  const { game } = await import('../packages/server/src/index.ts');
  const add = game.world.addShip.bind(game.world); let launches = 0;
  // Test process only: park ships 6 m apart and give every launching captain the sword (placing it in the world is the caves' job).
  game.world.addShip = ship => {
    if (!ship.isNpc) { ship.x = launches++ % 2 ? 3 : -3; ship.z = 0; ship.heading = 0; ship.speed = 0; ship.sail = 0; game.land.progress(ship.captainId!).items.old_rusty_sword = 1; }
    add(ship);
  };
} else await main();

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const artifacts = mkdtempSync(join(tmpdir(), 'ahoy-combat-'));
  const require = createRequire(new URL('../packages/server/package.json', import.meta.url));
  const WebSocket = require('ws') as typeof import('ws').WebSocket;
  const children: ChildProcess[] = [];
  const logs: string[] = [], errors: string[] = [];
  const say = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  const t0 = Date.now();
  const child = (exe: string, args: string[], env = process.env, cwd = root) => {
    const p = spawn(exe, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }); children.push(p);
    for (const o of [p.stdout, p.stderr]) o?.on('data', b => { logs.push(b.toString()); if (logs.length > 300) logs.shift(); });
    return p;
  };
  const until = async (test: () => Promise<boolean> | boolean, label: string, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await test()) return; await delay(500); }
    throw new Error(`Timed out: ${label}`);
  };
  const stop = async () => { for (const c of children) if (c.exitCode === null) c.kill('SIGTERM'); await delay(400); for (const c of children) if (c.exitCode === null) c.kill('SIGKILL'); };
  const watchdog = setTimeout(() => { console.error('WATCHDOG: gave up'); void stop().then(() => process.exit(1)); }, 900000);

  // ── minimal CDP client ──
  class CDP {
    ws: InstanceType<typeof WebSocket>; id = 0; sent: any[] = []; got: any[] = []; snapshot: any; faction?: string; playerId?: string;
    pending = new Map<number, (m: any) => void>();
    constructor(url: string) {
      this.ws = new WebSocket(url);
      this.ws.on('message', raw => {
        const m = JSON.parse(raw.toString());
        if (m.id) { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
        if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 300));
        if (m.method === 'Network.webSocketFrameSent') { try { const s = JSON.parse(m.params.response.payloadData); if (String(s.t).startsWith('combat_')) this.sent.push(s); } catch { /* */ } }
        if (m.method === 'Network.webSocketFrameReceived') {
          try {
            const g = JSON.parse(m.params.response.payloadData);
            if (g.t === 'snapshot') this.snapshot = g;
            else if (g.t === 'welcome') this.playerId = g.playerId;
            else if (g.t === 'profile') this.faction = g.profile.faction;
            else if (String(g.t).startsWith('combat_') && g.t !== 'combat_enemies') this.got.push(g);
          } catch { /* HMR frames */ }
        }
      });
    }
    ready() { return until(() => this.ws.readyState === WebSocket.OPEN, 'CDP open'); }
    call(method: string, params: object = {}, ms = 150000): Promise<any> {
      const id = ++this.id;
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, ms);
        this.pending.set(id, m => { clearTimeout(t); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); });
        this.ws.send(JSON.stringify({ id, method, params }));
      });
    }
    async eval(expr: string) { const r = await this.call('Runtime.evaluate', { expression: expr, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result.value; }
    async click(text: string, index = 0) {
      const sel = `Array.from(document.querySelectorAll('button')).filter(b => !b.disabled && b.getClientRects().length && b.textContent.trim().startsWith(${JSON.stringify(text)}))[${index}]`;
      await until(async () => !!(await this.eval(`!!(${sel})`)), `button ${text}`, 240000);
      const box = await this.eval(`(() => { const b = ${sel}; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
      await this.call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...box });
      await this.call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...box });
    }
    async key(code: string, k: string, vk: number) {
      await this.call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
      await this.call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
    }
  }

  try {
    for (const port of [8797, 5197, 9297]) {
      let busy = false; try { await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) }); busy = true; } catch { /* free */ }
      assert(!busy, `Port ${port} already occupied; refusing unrelated processes`);
    }
    child(process.execPath, ['--import', 'tsx', 'scripts/combat-e2e.ts', '--fixture-server'], { ...process.env, PORT: '8797', AHOY_DATA_DIR: join(artifacts, 'data'), AHOY_PERSIST: '1', AHOY_WAR_SECONDS: '', AHOY_BROWSER_FIXTURE: '1' });
    child(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5197', '--strictPort'], process.env, join(root, 'packages/client'));
    child(process.env.CHROME_PATH ?? `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`, [
      '--headless=new', '--no-sandbox', '--remote-debugging-port=9297', '--remote-debugging-address=127.0.0.1', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu',
      '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', `--user-data-dir=${join(artifacts, 'chrome')}`, 'about:blank']);
    await until(async () => { try { return (await fetch('http://127.0.0.1:8797/health')).ok && (await fetch('http://127.0.0.1:5197')).ok && (await fetch('http://127.0.0.1:9297/json/version')).ok; } catch { return false; } }, 'servers up', 90000);
    say('server, vite and chrome are up');

    // Observer bot: a second player over the plain protocol (no browser). Launches next to the page's ship.
    const { PROTOCOL_VERSION } = await import('../packages/shared/src/protocol.ts');
    const bot = { got: [] as any[], pid: '' };
    const botWs = new WebSocket('ws://127.0.0.1:8797');
    await new Promise<void>(r => botWs.on('open', () => r()));
    const botSend = (m: object) => botWs.send(JSON.stringify(m));
    botWs.on('message', raw => { const m = JSON.parse(raw.toString()); if (m.t === 'welcome') bot.pid = m.playerId; if (m.t === 'combat_swing') bot.got.push(m); });
    botSend({ t: 'hello', v: PROTOCOL_VERSION, name: 'ObserverBot' });

    const ver = await (await fetch('http://127.0.0.1:9297/json/version')).json() as { webSocketDebuggerUrl: string };
    const browser = new CDP(ver.webSocketDebuggerUrl); await browser.ready();
    const target = await browser.call('Target.createTarget', { url: 'about:blank' });
    const list = await (await fetch('http://127.0.0.1:9297/json/list')).json() as { id: string; webSocketDebuggerUrl: string }[];
    const A = new CDP(list.find(t => t.id === target.targetId)!.webSocketDebuggerUrl); await A.ready();
    await A.call('Runtime.enable'); await A.call('Network.enable'); await A.call('Page.enable');
    await A.call('Emulation.setDeviceMetricsOverride', { width: 480, height: 300, deviceScaleFactor: 1, mobile: false });
    await A.call('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('ahoy.name','Fighter'); localStorage.setItem('ahoy.settings',JSON.stringify({quality:'low',muted:true,tutorialPromptDismissed:true}));` });
    await A.call('Page.navigate', { url: 'http://127.0.0.1:5197/?server=ws://localhost:8797' });
    say('page navigating (first load compiles the client and renders in software: allow a minute)');
    await A.call('Runtime.evaluate', { expression: '1+1' }, 150000);   // one patient call instead of a poll that piles up on a busy page
    say('page is responsive');
    await A.click('Pledge', 0); await A.click('Join ');
    await until(() => !!A.faction, 'faction acknowledged', 60000);
    await A.click('Launch');
    await until(() => !!A.snapshot?.you, 'launch snapshot', 60000);
    say('captain launched through the real UI');
    botSend({ t: 'choose_faction', faction: 'ember_fleet' }); await delay(300); botSend({ t: 'launch', shipClass: 'light_skiff' });
    await delay(3000);   // quest state (carrying the sword) and the combat client settle

    const button = () => A.eval(`(() => { const b = document.querySelector('[data-ctx-action="combat-attack"]'); return !!b && b.getClientRects().length > 0; })()`);
    const shot = async (name: string) => { try { writeFileSync(join(artifacts, `${name}.png`), Buffer.from((await A.call('Page.captureScreenshot', { format: 'png' }, 15000)).data, 'base64')); } catch { /* best effort: software rendering can be too slow to capture */ } };
    const attacks = () => A.sent.filter(m => m.t === 'combat_attack').length;

    // 1. Helm.
    assert.equal(A.snapshot.you.station, 'helm'); assert.equal(await button(), false, 'weapon button must not exist at the helm');
    await A.key('Space', ' ', 32); await delay(500);
    assert.equal(attacks(), 0, 'no attack intent at the helm');
    say('PASS at the helm: weapon button absent, Space sends no attack'); await shot('1-helm');

    // 2. Leave the station (V = deck view, F = leave): button appears, Space swings, server accepts, bot sees the swing.
    await A.key('KeyV', 'v', 86); await delay(3000);
    for (let i = 0; i < 3 && A.snapshot?.you?.deck?.atPost !== false; i++) {
      await A.key('KeyF', 'f', 70);
      try { await until(() => A.snapshot?.you?.deck?.atPost === false, 'walking the deck', 45000); } catch { if (i === 2) throw new Error('Timed out: walking the deck (F never left the station)'); }
    }
    await until(button, 'weapon button visible on deck', 90000);
    say('PASS walking the deck: weapon button visible'); await shot('2-deck-button');
    await A.key('Space', ' ', 32);
    await until(() => A.got.some(m => m.t === 'combat_result' && m.ok), 'server accepts the swing', 90000);
    await until(() => bot.got.some(m => m.playerId === A.playerId && m.weapon === 'old_rusty_sword'), 'observer receives combat_swing', 90000);
    assert(A.sent.some(m => m.t === 'combat_attack' && m.weapon === 'old_rusty_sword'));
    say('PASS deck attack accepted by the server and broadcast to the other player'); await shot('3-deck-swing');

    // 3. Back at the post: button gone, attack ignored.
    const before = attacks();
    await A.key('KeyF', 'f', 70);
    await until(() => A.snapshot?.you?.deck?.atPost === true, 'back at a post', 90000);
    await until(async () => !(await button()), 'weapon button hidden at the post', 90000);
    await A.key('Space', ' ', 32); await delay(600);
    assert.equal(attacks(), before, 'no attack after returning to the post');
    say(`PASS back at ${A.snapshot.you.station}: button hidden, Space ignored`); await shot('4-post-again');
    assert.equal(errors.length, 0, errors.join('\n'));
    say('PASS no page exceptions');
  } catch (e) { console.error('FAIL combat e2e:', e); process.exitCode = 1; }
  finally {
    writeFileSync(join(artifacts, 'process.log'), logs.join('')); writeFileSync(join(artifacts, 'errors.json'), JSON.stringify(errors, null, 2));
    console.log(`Artifacts: ${artifacts}`); clearTimeout(watchdog); await stop();
  }
}
