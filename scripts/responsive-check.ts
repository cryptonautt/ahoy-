/** Responsive layout check: lobby + at sea on phone / tablet / desktop viewports, through the real UI.
 * Run: npx tsx scripts/responsive-check.ts [--hardware] [--out=dir] [--only=844x390,390x844] [--dev] (npm run responsive)
 * The client is built once (vite build) and served with vite preview, so concurrent edits cannot hot-reload a case;
 * --dev uses the Vite dev server instead. --self-test checks the detectors on a static fixture page (a few seconds).
 *
 * Starts its own game server (AHOY_PERSIST=0), Vite and headless Chrome on free ports (never the ports reserved for
 * other worktrees), then for every viewport opens a fresh browser context (new profile, so pledging works again),
 * emulates the device over CDP (phones/tablets: mobile + touch + dpr 2-3; desktop: mouse, dpr 1) and checks:
 *   lobby         before pledging   primary "Pledge" button fully in the viewport and not covered (phones: FAIL if not)
 *   lobby-pledged after pledging    primary "Launch" button, same rule
 *   every stage   no visible #ui element is cut off by the viewport edge (rects clipped by scrolling ancestors first;
 *                 elements entirely off-screen are listed as warnings only), and scrollingElement.scrollWidth <= innerWidth
 *   sea           touch controls (.ahoy-touch .tc) shown on touch viewports (hidden on desktop) and fully on screen;
 *                 no visible HUD box (#ui descendant that takes pointer events or paints its own text; fully transparent,
 *                 zero-size and >=50%-of-screen wrappers ignored) intersects a touch control by more than TOL px
 *   sea (spec "Fight mechanics updated" section 4; selectors in CONTROLS / PANELS below):
 *     cargo       the Cargo panel, collapsed AND expanded, never intersects a control (CONTROLS: steer, sail, fire,
 *                 stations; on touch also every .ahoy-touch .tc). Controls inside the panel itself don't count.
 *     panels      phones/tablets: Map, Ship, Crew, Cargo, Repairs are closed on arrival at sea; on every viewport,
 *                 opening each one (its opener is clicked) covers no control
 *   tap targets   phones/tablets, lobby and sea: every visible interactive element (TAP_TARGETS) is >= TAP_MIN px on
 *                 both axes
 *   orientation   844x390 only: after the sea stage the same page turns to 390x844 (sea-portrait) and back
 *                 (sea-landscape); the sea checks (overlap, tc cut, cargo, tap) run again after each switch
 * Selectors that match nothing print SKIP (not FAIL), so checks can land before the HUD markup they target.
 * Saves <case>-<stage>.png + results.json in --out, prints a PASS/FAIL table, exits 1 on any failure.
 * Clicks use real input events: touch taps (Input.dispatchTouchEvent) on touch viewports, mouse clicks on desktop. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebSocket as Socket } from 'ws';

const root = fileURLToPath(new URL('../', import.meta.url));
const WebSocket = createRequire(new URL('../packages/server/package.json', import.meta.url))('ws') as typeof Socket;

/** Ports owned by other worktrees / sessions (and this lane's manual-run pair 8841/5841). */
const RESERVED = new Set<number>([8811, 5811, 8821, 5821, 8831, 5831, 8841, 5841, 5173, 5193, 5196, 8940, 8941, 8942, 8796, 9296]);
for (let p = 5711; p <= 5762; p++) RESERVED.add(p);
/** Pixel tolerance for edge overflow and overlap. */
const TOL = 2;

interface Viewport { w: number; h: number; kind: 'phone' | 'tablet' | 'desktop'; dpr: number }
const VIEWPORTS: Viewport[] = [
  { w: 844, h: 390, kind: 'phone', dpr: 3 },
  { w: 667, h: 375, kind: 'phone', dpr: 2 },
  { w: 740, h: 360, kind: 'phone', dpr: 3 },
  { w: 390, h: 844, kind: 'phone', dpr: 3 },
  { w: 360, h: 740, kind: 'phone', dpr: 3 },
  { w: 1024, h: 768, kind: 'tablet', dpr: 2 },
  { w: 768, h: 1024, kind: 'tablet', dpr: 2 },
  { w: 1280, h: 800, kind: 'tablet', dpr: 2 },
  { w: 900, h: 560, kind: 'desktop', dpr: 1 },
  { w: 1366, h: 768, kind: 'desktop', dpr: 1 },
  { w: 1920, h: 1080, kind: 'desktop', dpr: 1 },
];

/** Viewport for the in-page orientation switch (sea -> sea-portrait -> sea-landscape). */
const ROTATE_CASE = '844x390';

// -- Selector tables (one place to update as the HUD markup changes) ---------------------------------------------
/** Controls the panels must never cover. `touch` applies on touch viewports, `desktop` on mouse ones; a group that
 * matches nothing is listed as SKIP. Touch viewports additionally treat every visible `.ahoy-touch .tc` as a control. */
const CONTROLS: { name: string; touch: string | null; desktop: string | null }[] = [
  { name: 'steer', touch: '.ahoy-touch .tc.stick', desktop: '[data-ctl="steer"]' },
  { name: 'sail', touch: '.ahoy-touch .tc.btn.sail', desktop: '[data-ctl="sail"], .ui-btn.sail' },
  { name: 'fire', touch: '.ahoy-touch .tc.btn.fire', desktop: '.btn-fire, [data-ctl="fire"], .ui-btn.fire' },
  { name: 'stations', touch: '.station-bar button', desktop: '.station-bar button, [data-ctl="station"]' },
];
const TOUCH_ANY = '.ahoy-touch .tc';
/** Big HUD panels. Closed = .collapsed / [hidden] / display:none / aria-expanded="false" / data-open="false". */
const PANELS: { name: string; panel: string; opener: string }[] = [
  { name: 'Map', panel: '.minimap', opener: '.minimap .panel-head, [data-panel-toggle="map"]' },
  { name: 'Ship', panel: '.ship-panel', opener: '.ship-panel .panel-head, [data-panel-toggle="ship"]' },
  { name: 'Crew', panel: '.crew-panel', opener: '.crew-panel .panel-head, [data-panel-toggle="crew"]' },
  { name: 'Cargo', panel: '.cargo-panel', opener: '.cargo-panel .panel-head, [data-panel-toggle="cargo"]' },
  { name: 'Repairs', panel: '.repair-panel', opener: '.repair-panel .panel-head, [data-panel-toggle="repairs"]' },
];
const CARGO = PANELS.find(p => p.name === 'Cargo')!;
/** Interactive elements whose hit box must be at least TAP_MIN x TAP_MIN CSS px on phones/tablets. */
const TAP_TARGETS = ['#ui button', '#ui a[href]', '#ui input:not([type="hidden"])', '#ui select', '#ui textarea', '#ui [role="button"]',
  '#ui .panel-head', '#ui [tabindex]:not([tabindex="-1"])', '.ahoy-touch .tc'].join(', ');
const TAP_MIN = 44;

type Stage = 'lobby' | 'lobby-pledged' | 'sea' | 'sea-portrait' | 'sea-landscape';
/** number = offenders found; 'SKIP' = selectors matched nothing; null = not applicable to this stage/viewport. */
type Cell = number | 'SKIP' | null;
interface Row {
  viewport: string; kind: string; stage: Stage; device: string; coarse: boolean; touchShown: boolean | null;
  clipped: number; warnings: string[]; overflow: number; offscreen: number; scrollW: string; overlap: number | null; tcOff: number | null;
  primary: string; tap: Cell; cargo: Cell; panels: Cell; skips: string[];
  pass: boolean; failures: string[]; details?: unknown; panelDetails?: unknown; shot?: string;
}

/** In-page audit (plain JS string: never serialise compiled TS functions into the page). */
const AUDIT = (opts: { stage: Stage; primary: string | null; sea: boolean; tap: boolean }) => `(() => {
  const TOL = ${TOL}, W = innerWidth, H = innerHeight, opts = ${JSON.stringify(opts)};
  const TAP_TARGETS = ${JSON.stringify(TAP_TARGETS)}, TAP_MIN = ${TAP_MIN};
  const desc = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    if (typeof el.className === 'string' && el.className.trim()) s += '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.');
    const t = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
    return t ? s + ' "' + t + '"' : s;
  };
  const opacity = (el) => {
    let o = 1;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') return 0;
      o *= Number(s.opacity);
      if (o <= 0.02) return 0;
    }
    return o;
  };
  // Rect clipped by ancestors that clip overflow. Scroll containers always clip (content is reachable by scrolling);
  // overflow:hidden/clip ancestors clip only on axes where they do not cover the whole viewport (a viewport-sized
  // hidden wrapper cutting a panel off is exactly the bug we look for).
  const clipped = (el) => {
    const r = el.getBoundingClientRect();
    let x1 = r.left, y1 = r.top, x2 = r.right, y2 = r.bottom;
    if (getComputedStyle(el).position !== 'fixed') {
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const s = getComputedStyle(a), ar = a.getBoundingClientRect();
        const clipX = s.overflowX === 'auto' || s.overflowX === 'scroll' || ((s.overflowX === 'hidden' || s.overflowX === 'clip') && !(ar.left <= TOL && ar.right >= W - TOL));
        const clipY = s.overflowY === 'auto' || s.overflowY === 'scroll' || ((s.overflowY === 'hidden' || s.overflowY === 'clip') && !(ar.top <= TOL && ar.bottom >= H - TOL));
        if (clipX) { x1 = Math.max(x1, ar.left); x2 = Math.min(x2, ar.right); }
        if (clipY) { y1 = Math.max(y1, ar.top); y2 = Math.min(y2, ar.bottom); }
        if (s.position === 'fixed') break;
      }
    }
    return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
  };
  const round = (r) => ({ x: Math.round(r.x1), y: Math.round(r.y1), w: Math.round(r.w), h: Math.round(r.h) });
  const ui = document.getElementById('ui');
  // Include fixed body overlays (rotate hint, cast link, toasts, tutorial), including their children.
  const overlayRoots = Array.from(document.body.querySelectorAll('*')).filter(el =>
    !ui?.contains(el) && !el.closest('.ahoy-touch') && !el.closest('#world') &&
    (getComputedStyle(el).position === 'fixed' || el.matches('.ahoy-rotate-hint, #tutorial')));
  const external = new Set(overlayRoots.flatMap(el => [el, ...el.querySelectorAll('*')]));
  const all = [...new Set([...(ui ? ui.querySelectorAll('*') : []), ...external])];
  const visible = [];
  for (const el of all) {
    if (!el.getClientRects().length) continue;
    const o = opacity(el);
    if (o <= 0.02) continue;
    const r = clipped(el);
    if (r.w <= 0.5 || r.h <= 0.5) continue;
    visible.push({ el, r });
  }
  // 1. Edge overflow (outermost offenders only).
  const flagged = new Set(), overflow = [], offscreen = [];
  for (const { el, r } of visible) {
    const inter = r.x2 > 0 && r.y2 > 0 && r.x1 < W && r.y1 < H;
    if (!inter) { offscreen.push(desc(el) + ' @' + JSON.stringify(round(r))); continue; }
    if (r.x1 < -TOL || r.y1 < -TOL || r.x2 > W + TOL || r.y2 > H + TOL) {
      flagged.add(el);
      let p = el.parentElement, nested = false;
      for (; p; p = p.parentElement) if (flagged.has(p)) { nested = true; break; }
      if (!nested) overflow.push(desc(el) + ' @' + JSON.stringify(round(r)));
    }
  }
  const ownClipped = [];
  for (const { el, r } of visible) {
    if (r.x2 <= 0 || r.y2 <= 0 || r.x1 >= W || r.y1 >= H) continue;
    const raw = el.getBoundingClientRect(), style = getComputedStyle(el);
    let reason = '';
    if (el.matches('button, [role="button"], input, .ui-btn, .ui-icon-btn')) {
      for (let a = el.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a), ar = a.getBoundingClientRect();
        const left = ar.left + a.clientLeft, top = ar.top + a.clientTop;
        if ((['hidden', 'clip'].includes(cs.overflowX) && (left - raw.left > 4 || raw.right - left - a.clientWidth > 4)) ||
            (['hidden', 'clip'].includes(cs.overflowY) && (top - raw.top > 4 || raw.bottom - top - a.clientHeight > 4))) {
          reason = 'ancestor ' + desc(a); break;
        }
      }
    }
    const ownText = !!el.textContent?.trim() && !['auto', 'scroll'].includes(style.overflowX);
    if (ownText && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 && style.textOverflow !== 'ellipsis') reason += ' text overflow';
    if (reason) ownClipped.push(desc(el) + ': ' + reason);
  }
  const se = document.scrollingElement || document.documentElement;
  const out = {
    W, H, dpr: devicePixelRatio,
    device: document.documentElement.dataset.device || '?', orient: document.documentElement.dataset.orient || '?',
    mode: document.documentElement.dataset.mode || '?',
    coarse: matchMedia('(pointer: coarse)').matches,
    scrollWidth: se.scrollWidth, innerWidth: W, bodyScrollWidth: document.body.scrollWidth,
    clipped: ownClipped, warnings: [], overflow, offscreen: offscreen.slice(0, 20), offscreenCount: offscreen.length,
    primary: null, touchShown: null, overlap: null, tcOff: null,
    canvas: (() => { const c = document.querySelector('#world canvas'); return c ? { w: c.width, h: c.height } : null; })(),
  };
  // 2. Primary button in view (not scrolled to, not covered).
  if (opts.primary) {
    const btns = Array.from(document.querySelectorAll('button')).filter(b => !b.disabled && b.getClientRects().length && (b.textContent || '').trim().startsWith(opts.primary));
    const res = btns.map(b => {
      const r = b.getBoundingClientRect();
      const inView = r.left >= -TOL && r.top >= -TOL && r.right <= W + TOL && r.bottom <= H + TOL && r.width > 0 && r.height > 0;
      const cx = Math.min(W - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(H - 1, Math.max(0, r.top + r.height / 2));
      const hit = document.elementFromPoint(cx, cy);
      const covered = !(hit && (hit === b || b.contains(hit)));
      return { text: (b.textContent || '').trim().slice(0, 30), rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }, inView, covered };
    });
    out.primary = { label: opts.primary, found: res.length, ok: res.some(x => x.inView && !x.covered), buttons: res.slice(0, 4) };
  }
  // 3. HUD vs touch controls.
  if (opts.sea) {
    const touchRoot = document.querySelector('.ahoy-touch');
    out.touchShown = !!touchRoot && getComputedStyle(touchRoot).display !== 'none';
    const tcs = Array.from(document.querySelectorAll('.ahoy-touch .tc')).filter(e => e.getClientRects().length && opacity(e) > 0.02)
      .map(e => { const r = e.getBoundingClientRect(); return { el: e, r: { x1: r.left, y1: r.top, x2: r.right, y2: r.bottom, w: r.width, h: r.height } }; })
      .filter(t => t.r.w > 0.5 && t.r.h > 0.5);
    out.tcOff = tcs.filter(t => t.r.x1 < -TOL || t.r.y1 < -TOL || t.r.x2 > W + TOL || t.r.y2 > H + TOL).map(t => desc(t.el) + ' @' + JSON.stringify(round(t.r)));
    const hud = visible.filter(({ el, r }) => {
      if (el.closest('.ahoy-touch')) return false;
      if (r.w * r.h >= 0.5 * W * H && !external.has(el)) return false; // full-screen wrappers
      if (getComputedStyle(el).pointerEvents !== 'none') return true;
      return Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
    });
    const hits = new Set(), overlap = [];
    for (const { el, r } of hud) for (const t of tcs) {
      const ix = Math.min(r.x2, t.r.x2) - Math.max(r.x1, t.r.x1), iy = Math.min(r.y2, t.r.y2) - Math.max(r.y1, t.r.y1);
      if (ix <= TOL || iy <= TOL) continue;
      hits.add(el);
      let p = el.parentElement, nested = false;
      for (; p; p = p.parentElement) if (hits.has(p)) { nested = true; break; }
      if (!nested) overlap.push(desc(el) + ' @' + JSON.stringify(round(r)) + ' x ' + desc(t.el).split(' ')[0] + ' (' + Math.round(ix) + 'x' + Math.round(iy) + ')');
    }
    out.overlap = overlap;
    for (const o of hud.filter(x => external.has(x.el))) for (const h of hud.filter(x => !external.has(x.el))) {
      const ix = Math.min(o.r.x2, h.r.x2) - Math.max(o.r.x1, h.r.x1);
      const iy = Math.min(o.r.y2, h.r.y2) - Math.max(o.r.y1, h.r.y1);
      if (ix > TOL && iy > TOL) out.warnings.push(desc(o.el) + ' overlaps HUD ' + desc(h.el));
    }
  }
  // 4. Tap targets: visible, enabled interactive elements smaller than TAP_MIN on either axis.
  if (opts.tap) {
    const small = [];
    let checked = 0;
    for (const el of document.querySelectorAll(TAP_TARGETS)) {
      if (el.disabled || !el.getClientRects().length || opacity(el) <= 0.02) continue;
      if (getComputedStyle(el).pointerEvents === 'none') continue;
      const c = clipped(el);
      if (c.w <= 0.5 || c.h <= 0.5 || c.x2 <= 0 || c.y2 <= 0 || c.x1 >= W || c.y1 >= H) continue; // scrolled away / off-screen
      // A control nested in a larger tappable control (icon inside a button) is judged by the outer one.
      if (el.parentElement && el.parentElement.closest(TAP_TARGETS)) continue;
      checked++;
      const r = el.getBoundingClientRect();
      if (r.width < TAP_MIN - 0.5 || r.height < TAP_MIN - 0.5) small.push(desc(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    out.tap = { checked, small };
  }
  return out;
})()`;

/** In-page panel checks (async: panels animate). Clicks each panel's opener, measures, then restores every panel's
 * class list / hidden flag exactly as found. */
const PANEL_AUDIT = (opts: { touch: boolean; panels: boolean }) => `(async () => {
  const TOL = ${TOL}, opts = ${JSON.stringify(opts)};
  const CONTROLS = ${JSON.stringify(CONTROLS)}, PANELS = ${JSON.stringify(PANELS)}, CARGO = ${JSON.stringify(CARGO)}, TOUCH_ANY = ${JSON.stringify(TOUCH_ANY)};
  const tap = async (el) => {
    if (!opts.touch) { el.click(); return; }
    const r = el.getBoundingClientRect();
    await new Promise(resolve => { window.__panelTap = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; window.__panelTapDone = resolve; });
  };
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const shown = (el) => {
    if (!el.getClientRects().length) return false;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) <= 0.02) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const desc = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.') : '');
  const groups = {}, controls = [], seen = new Set();
  for (const g of CONTROLS) {
    const sel = opts.touch ? g.touch : g.desktop;
    const els = sel ? Array.from(document.querySelectorAll(sel)).filter(shown) : [];
    groups[g.name] = sel ? els.length : null;
    for (const el of els) if (!seen.has(el)) { seen.add(el); controls.push({ name: g.name, el }); }
  }
  if (opts.touch) for (const el of Array.from(document.querySelectorAll(TOUCH_ANY)).filter(shown)) if (!seen.has(el)) { seen.add(el); controls.push({ name: 'touch', el }); }
  const covers = (panel) => {
    if (!shown(panel)) return [];
    const p = panel.getBoundingClientRect(), hits = [];
    for (const c of controls) {
      if (panel.contains(c.el) || c.el.contains(panel)) continue;
      const r = c.el.getBoundingClientRect();
      const ix = Math.min(p.right, r.right) - Math.max(p.left, r.left), iy = Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top);
      if (ix > TOL && iy > TOL) hits.push(c.name + ' ' + desc(c.el) + ' (' + Math.round(ix) + 'x' + Math.round(iy) + ')');
    }
    return hits;
  };
  const isClosed = (el) => el.classList.contains('collapsed') || el.hidden || getComputedStyle(el).display === 'none'
    || el.getAttribute('aria-expanded') === 'false' || el.dataset.open === 'false';
  const all = PANELS.map(p => ({ p, el: document.querySelector(p.panel) }));
  const snapshot = () => all.filter(x => x.el).map(x => ({ el: x.el, cls: x.el.className, hidden: x.el.hidden }));
  const restore = (snap) => { for (const s of snap) { s.el.className = s.cls; s.el.hidden = s.hidden; } };
  const opener = (p) => Array.from(document.querySelectorAll(p.opener)).find(shown) || null;
  const out = { controls: groups, controlCount: controls.length, cargo: null, panels: [] };
  const cargoEl = document.querySelector(CARGO.panel);
  if (cargoEl) {
    const snap = snapshot(), states = [];
    states.push({ state: isClosed(cargoEl) ? 'closed' : 'open', hits: covers(cargoEl) });
    const o = opener(CARGO);
    if (o) { await tap(o); await wait(450); states.push({ state: isClosed(cargoEl) ? 'closed' : 'open', hits: covers(cargoEl) }); }
    restore(snap); await wait(250);
    out.cargo = { found: true, toggled: !!o, states };
  } else out.cargo = { found: false };
  if (opts.panels) for (const { p, el } of all) {
    if (!el) { out.panels.push({ name: p.name, found: false }); continue; }
    const closed = isClosed(el), snap = snapshot();
    let openHits = null, opened = !closed;
    if (closed) {
      const o = opener(p);
      if (o) { await tap(o); await wait(450); opened = !isClosed(el); openHits = opened ? covers(el) : null; }
    } else openHits = covers(el);
    restore(snap); await wait(200);
    out.panels.push({ name: p.name, found: true, closedOnEntry: closed, opened, openHits });
  }
  return out;
})()`;

/** Drive panel taps from the host while the page awaits real input. */
async function panelAudit(page: { evaluate: (s: string) => Promise<any>; call: (m: string, p?: object) => Promise<any> }, opts: { touch: boolean; panels: boolean }) {
  await page.evaluate(`window.__panelResult = null; window.__panelError = null; window.__panelTap = null;
    ${PANEL_AUDIT(opts)}.then(r => window.__panelResult = r).catch(e => window.__panelError = String(e)); true`);
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await page.evaluate('({ result: window.__panelResult, error: window.__panelError, tap: window.__panelTap })');
    if (state.error) throw new Error(state.error);
    if (state.result) return state.result;
    if (state.tap) {
      await page.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [state.tap] });
      await page.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.evaluate('window.__panelTap = null; window.__panelTapDone(); true');
    }
    await delay(40);
  }
  throw new Error('Panel audit timed out');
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

async function freePort(taken: Set<number>): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((res, rej) => {
      const s = createServer(); s.on('error', rej);
      s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(e => e ? rej(e) : res(p)); });
    });
    if (!RESERVED.has(port) && !taken.has(port)) { taken.add(port); return port; }
  }
}

async function main() {
  const opt = (key: string) => process.argv.find(a => a.startsWith(`--${key}=`))?.slice(key.length + 3);
  const hardware = process.argv.includes('--hardware');
  const devServer = process.argv.includes('--dev');
  const out = resolve(opt('out') ?? join(tmpdir(), `ahoy-responsive-${Date.now()}`));
  mkdirSync(out, { recursive: true });
  const only = opt('only')?.split(',').map(s => s.trim()).filter(Boolean);
  const viewports = only ? VIEWPORTS.filter(v => only.includes(`${v.w}x${v.h}`)) : VIEWPORTS;
  if (!viewports.length) throw new Error(`--only matched no viewport (${VIEWPORTS.map(v => `${v.w}x${v.h}`).join(', ')})`);
  const scratch = mkdtempSync(join(tmpdir(), 'ahoy-resp-'));
  const taken = new Set<number>();
  const gamePort = await freePort(taken), vitePort = await freePort(taken), cdpPort = await freePort(taken);
  const children: ChildProcess[] = [], sockets: CDP[] = [], logs: string[] = [];
  const rows: Row[] = [];
  let stopping = false;
  let browser: CDP | undefined;

  function child(exe: string, args: string[], env: NodeJS.ProcessEnv, cwd = root) {
    const p = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(p); p.on('error', e => logs.push(String(e)));
    for (const s of [p.stdout, p.stderr]) s?.on('data', b => { logs.push(String(b)); if (logs.length > 400) logs.shift(); });
  }
  async function until(test: () => Promise<boolean>, label: string, ms = 30000) {
    const end = Date.now() + ms;
    while (!stopping && Date.now() < end) {
      if (children.some(p => p.exitCode !== null || p.signalCode !== null)) throw new Error(`Child process exited during: ${label}`);
      // The page's main thread can be blocked for 30 s+ on a cold SwiftShader start (module + shader compiles):
      // a CDP timeout while polling just means "not yet".
      if (await test().catch(e => { if (!/CDP timeout/.test(String(e))) throw e; return false; })) return;
      await delay(150);
    }
    throw new Error(`Timed out: ${label}`);
  }
  const http = (url: string) => fetch(url, { signal: AbortSignal.timeout(2000) });

  class CDP {
    ws: Socket; id = 0; you = false; faction: string | null = null; errors: string[] = [];
    pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    constructor(url: string) {
      this.ws = new WebSocket(url); sockets.push(this);
      this.ws.on('error', e => this.errors.push(`CDP ${e.message}`));
      this.ws.on('close', () => this.rejectAll());
      this.ws.on('message', raw => {
        const m = JSON.parse(raw.toString());
        if (m.id) { const p = this.pending.get(m.id); if (p) { clearTimeout(p.timer); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } }
        if (m.method === 'Runtime.exceptionThrown') this.errors.push(JSON.stringify(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails).slice(0, 400));
        if (m.method === 'Network.webSocketFrameReceived') {
          try {
            const msg = JSON.parse(m.params.response.payloadData);
            if (msg.t === 'snapshot' && msg.you) this.you = true;
            if (msg.t === 'profile' || msg.t === 'welcome') this.faction = msg.profile?.faction ?? this.faction;
          } catch { /* Vite HMR frames */ }
        }
      });
    }
    ready() { return until(async () => this.ws.readyState === WebSocket.OPEN, 'CDP open', 10000); }
    call(method: string, params: object = {}, ms = 15000): Promise<any> {
      return new Promise((res, rej) => {
        const id = ++this.id;
        const timer = setTimeout(() => { this.pending.delete(id); rej(new Error(`CDP timeout: ${method}`)); }, ms);
        this.pending.set(id, { resolve: res, reject: rej, timer });
        try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { clearTimeout(timer); this.pending.delete(id); rej(e as Error); }
      });
    }
    async evaluate(expression: string, ms = 15000) {
      const r = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, ms);
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
      return r.result.value;
    }
    rejectAll() { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP closed')); } this.pending.clear(); }
    close() { this.rejectAll(); try { this.ws.terminate(); } catch { /* closed */ } }
  }

  async function stop() {
    if (stopping) return; stopping = true;
    if (browser?.ws.readyState === WebSocket.OPEN) await browser.call('Browser.close').catch(() => {});
    for (const s of sockets) s.close();
    await Promise.all(children.map(killOwned));
  }
  const onSignal = () => { void stop().finally(() => process.exit(1)); };
  process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal);
  const watchdog = setTimeout(() => { console.error('Watchdog: responsive check exceeded its time budget'); onSignal(); }, (120 + viewports.length * 180) * 1000);

  try {
    console.log(`Ports: game ${gamePort}, vite ${vitePort}, cdp ${cdpPort}; ${hardware ? 'default GPU' : 'SwiftShader'}; out ${out}`);
    child(process.execPath, ['--import', 'tsx', 'packages/server/src/index.ts'], {
      ...process.env, PORT: String(gamePort), AHOY_PERSIST: '0', AHOY_DATA_DIR: join(scratch, 'data'), AHOY_WAR_SECONDS: '',
    });
    const vite = join(root, 'node_modules/vite/bin/vite.js'), clientDir = join(root, 'packages/client');
    if (devServer) {
      child(process.execPath, [vite, '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], process.env, clientDir);
    } else {
      // Default: build a snapshot of the client first and serve it with `vite preview`. Other sessions edit this
      // worktree while the check runs; the dev server would hot-reload mid-case. A build also cold-starts faster.
      const dist = join(scratch, 'dist');
      console.log('Building client snapshot...');
      const t0 = Date.now();
      await new Promise<void>((res, rej) => {
        const b = spawn(process.execPath, [vite, 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: clientDir, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        children.push(b);
        for (const st of [b.stdout, b.stderr]) st?.on('data', d => logs.push(String(d)));
        const t = setTimeout(() => { void killOwned(b); rej(new Error('vite build timed out')); }, 240000);
        b.on('exit', code => { clearTimeout(t); children.splice(children.indexOf(b), 1); code === 0 ? res() : rej(new Error(`vite build exited ${code}: ${logs.slice(-5).join('')}`)); });
      });
      console.log(`Built in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      child(process.execPath, [vite, 'preview', '--outDir', dist, '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], process.env, clientDir);
    }
    child(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
      '--headless=new', `--remote-debugging-port=${cdpPort}`, '--remote-debugging-address=127.0.0.1',
      ...(hardware ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu']),
      '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      `--user-data-dir=${join(scratch, 'chrome')}`, 'about:blank',
    ], process.env);
    await until(async () => {
      try { return (await http(`http://127.0.0.1:${gamePort}/health`)).ok && (await http(`http://127.0.0.1:${vitePort}`)).ok && (await http(`http://127.0.0.1:${cdpPort}/json/version`)).ok; }
      catch { return false; }
    }, 'services ready', 60000);
    const version = await (await http(`http://127.0.0.1:${cdpPort}/json/version`)).json() as { webSocketDebuggerUrl: string };
    browser = new CDP(version.webSocketDebuggerUrl); await browser.ready();

    for (const [i, vp] of viewports.entries()) {
      const name = `${vp.w}x${vp.h}`;
      const touch = vp.kind !== 'desktop';
      console.log(`-- ${name} (${vp.kind}, dpr ${vp.dpr}, touch ${touch ? 'on' : 'off'})`);
      const ctx = await browser.call('Target.createBrowserContext');
      const target = await browser.call('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId });
      const list = await (await http(`http://127.0.0.1:${cdpPort}/json/list`)).json() as { id: string; webSocketDebuggerUrl: string }[];
      const page = new CDP(list.find(t => t.id === target.targetId)!.webSocketDebuggerUrl); await page.ready();
      for (const d of ['Runtime', 'Page', 'Network']) await page.call(`${d}.enable`);
      const landscape = vp.w > vp.h;
      await page.call('Emulation.setDeviceMetricsOverride', {
        width: vp.w, height: vp.h, deviceScaleFactor: vp.dpr, mobile: touch, screenWidth: vp.w, screenHeight: vp.h,
        screenOrientation: { type: landscape ? 'landscapePrimary' : 'portraitPrimary', angle: landscape ? 90 : 0 },
      });
      await page.call('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: `
        localStorage.setItem('ahoy.name', 'Resp${i}x${vp.w}');
        localStorage.setItem('ahoy.settings', JSON.stringify({ quality: 'low', muted: true, tutorialPromptDismissed: true }));
        window.__ahoyNoAutoQuality = true;` });
      await page.call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/?server=ws://127.0.0.1:${gamePort}&autoquality=0` });

      const sel = (text: string) => `Array.from(document.querySelectorAll('button')).filter(b => !b.disabled && b.getClientRects().length && b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
      const tap = async (text: string, index = 0) => {
        await until(async () => !!await page.evaluate(`!!${sel(text)}[${index}]`), `button ${text}`);
        const p = await page.evaluate(`(() => { const b = ${sel(text)}[${index}]; b.scrollIntoView({ block: 'center', inline: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        await delay(120);
        if (touch) {
          await page.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }, 45000);
          await page.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, 45000);
        } else {
          for (const type of ['mousePressed', 'mouseReleased']) await page.call('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: p.x, y: p.y }, 45000);
        }
      };
      const shoot = async (stage: Stage) => {
        const file = `${name}-${stage}.png`;
        try { const s = await page.call('Page.captureScreenshot', { format: 'png' }, 60000); writeFileSync(join(out, file), Buffer.from(s.data, 'base64')); return file; }
        catch (e) { logs.push(`screenshot ${file}: ${e}`); return undefined; }
      };
      const audit = async (stage: Stage, primary: string | null) => {
        const sea = stage.startsWith('sea');
        await delay(stage === 'sea' ? 3500 : sea ? 1500 : 900); // let the HUD / panels settle (toasts, fonts, first snapshot)
        const a = await page.evaluate(AUDIT({ stage, primary, sea, tap: touch }), 90000);
        const failures: string[] = [], skips: string[] = [];
        // Panel checks run before the screenshot and restore the panels; "closed on entry" only on arrival at sea.
        const pa = sea ? await panelAudit(page, { touch, panels: stage === 'sea' }) : null;
        let cargo: Cell = null, panels: Cell = null;
        if (pa) {
          for (const [g, n] of Object.entries(pa.controls as Record<string, number | null>)) if (!n) skips.push(`controls:${g}`);
          if (!pa.cargo.found) { cargo = 'SKIP'; skips.push('panel:Cargo'); }
          else if (!pa.controlCount) cargo = 'SKIP';
          else {
            cargo = 0;
            for (const st of pa.cargo.states as { state: string; hits: string[] }[]) {
              cargo += st.hits.length;
              if (st.hits.length) failures.push(`Cargo (${st.state}) covers ${st.hits.length} control(s)`);
            }
            if (!pa.cargo.toggled) skips.push('opener:Cargo');
          }
          if (stage === 'sea') {
            let bad = 0, found = 0;
            for (const pn of pa.panels as { name: string; found: boolean; closedOnEntry?: boolean; opened?: boolean; openHits?: string[] | null }[]) {
              if (!pn.found) { skips.push(`panel:${pn.name}`); continue; }
              found++;
              if (touch && !pn.closedOnEntry) { bad++; failures.push(`${pn.name} panel open on arrival`); }
              if (pn.openHits === null || pn.openHits === undefined) skips.push(`opener:${pn.name}`);
              else if (pn.openHits.length && pa.controlCount) { bad++; failures.push(`${pn.name} panel (open) covers ${pn.openHits.length} control(s)`); }
            }
            panels = found ? bad : 'SKIP';
          }
        }
        let tapCell: Cell = null;
        if (touch && a.tap) {
          tapCell = a.tap.small.length;
          if (a.tap.small.length) failures.push(`${a.tap.small.length} tap target(s) under ${TAP_MIN}px`);
        }
        if (stage === 'sea-portrait' && a.orient !== 'portrait') failures.push(`data-orient is "${a.orient}" after turning to portrait`);
        if (stage === 'sea-landscape' && a.orient !== 'landscape') failures.push(`data-orient is "${a.orient}" after turning back to landscape`);
        if (a.clipped.length) failures.push(`${a.clipped.length} element(s) clipped by container/text`);
        for (const warning of a.warnings) console.warn(`WARN ${name} ${stage}: ${warning}`);
        if (a.overflow.length) failures.push(`${a.overflow.length} UI/overlay element(s) cut off by the viewport`);
        if (a.scrollWidth > a.innerWidth) failures.push(`horizontal scroll: scrollWidth ${a.scrollWidth} > ${a.innerWidth}`);
        if (a.primary && !a.primary.ok && vp.kind === 'phone') failures.push(`primary "${primary}" not fully visible without scrolling`);
        if (a.primary && a.primary.found === 0) failures.push(`no "${primary}" button found`);
        if (sea) {
          if (touch && !a.touchShown) failures.push('touch controls not shown on a touch viewport');
          if (!touch && a.touchShown) failures.push('touch controls shown on desktop');
          if (a.overlap?.length) failures.push(`${a.overlap.length} HUD box(es) overlap touch controls`);
          if (a.tcOff?.length) failures.push(`${a.tcOff.length} touch control(s) cut off by the viewport`);
        }
        if (touch && !a.coarse) failures.push('emulation: (pointer: coarse) did not match');
        const shot = await shoot(stage);
        const row: Row = {
          viewport: name, kind: vp.kind, stage, device: a.device, coarse: a.coarse,
          touchShown: sea ? a.touchShown : null,
          clipped: a.clipped.length, warnings: a.warnings, overflow: a.overflow.length, offscreen: a.offscreenCount, scrollW: `${a.scrollWidth}/${a.innerWidth}`,
          overlap: sea ? a.overlap.length : null, tcOff: sea ? a.tcOff.length : null,
          primary: a.primary ? (a.primary.ok ? 'in view' : a.primary.found ? 'NOT in view' : 'missing') : '-',
          tap: tapCell, cargo, panels, skips,
          pass: failures.length === 0, failures, details: a, panelDetails: pa, shot,
        };
        rows.push(row);
        console.log(`   ${stage.padEnd(13)} ${row.pass ? 'PASS' : 'FAIL'}${failures.length ? '  ' + failures.join('; ') : ''}${skips.length ? '  [SKIP ' + skips.join(', ') + ']' : ''}`);
        return row;
      };
      const failRow = async (stage: Stage, e: unknown) => {
        const shot = await shoot(stage);
        rows.push({ viewport: name, kind: vp.kind, stage, device: '?', coarse: false, touchShown: null, clipped: 0, warnings: [], overflow: 0, offscreen: 0, scrollW: '?',
          overlap: null, tcOff: null, primary: '?', tap: null, cargo: null, panels: null, skips: [],
          pass: false, failures: [`flow error: ${String(e).slice(0, 300)}`], shot });
        console.log(`   ${stage.padEnd(13)} FAIL  flow error: ${String(e).slice(0, 200)}`);
      };

      let stage: Stage = 'lobby';
      try {
        await until(async () => !!await page.evaluate(`!!${sel('Pledge')}[0]`), 'lobby Pledge button', 120000);
        await audit('lobby', 'Pledge');
        stage = 'lobby-pledged';
        const pledges: number = await page.evaluate(`${sel('Pledge')}.length`);
        await tap('Pledge', i % Math.max(1, pledges));
        await tap('Join ');
        await until(async () => !!page.faction, 'faction acknowledged');
        await until(async () => !!await page.evaluate(`!!${sel('Launch')}[0]`), 'Launch button');
        await audit('lobby-pledged', 'Launch');
        stage = 'sea';
        await tap('Launch');
        await until(async () => page.you, 'at sea (snapshot with you)', 90000);
        await until(async () => await page.evaluate(`document.documentElement.dataset.mode === 'sea'`), 'sea mode');
        await audit('sea', null);
        if (name === ROTATE_CASE) {
          const turn = async (w: number, h: number) => page.call('Emulation.setDeviceMetricsOverride', {
            width: w, height: h, deviceScaleFactor: vp.dpr, mobile: touch, screenWidth: w, screenHeight: h,
            screenOrientation: { type: w > h ? 'landscapePrimary' : 'portraitPrimary', angle: w > h ? 90 : 0 },
          });
          stage = 'sea-portrait';
          await turn(vp.h, vp.w);
          await audit('sea-portrait', null);
          stage = 'sea-landscape';
          await turn(vp.w, vp.h);
          await audit('sea-landscape', null);
        }
      } catch (e) {
        await failRow(stage, e);
      }
      const last = rows.filter(r => r.viewport === name).at(-1);
      if (last && page.errors.length) (last as Row & { pageErrors?: string[] }).pageErrors = page.errors.slice(0, 10);
      await browser.call('Target.closeTarget', { targetId: target.targetId }).catch(() => {});
      await browser.call('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId }).catch(() => {});
      page.close();
    }
  } catch (e) {
    console.error('FAIL responsive check harness:', e);
    process.exitCode = 1;
  } finally {
    clearTimeout(watchdog);
    await stop();
    process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal);
    writeFileSync(join(out, 'results.json'), JSON.stringify(rows, null, 2));
    writeFileSync(join(out, 'process.log'), logs.join(''));
  }

  console.log('');
  const cell = (c: Cell) => c === null ? '-' : c;
  console.table(rows.map(r => ({
    viewport: r.viewport, stage: r.stage, device: r.device, touch: r.touchShown === null ? '-' : r.touchShown ? 'shown' : 'hidden',
    clipped: r.clipped, WARN: r.warnings.length, 'cut off': r.overflow, 'h-scroll': r.scrollW, 'touch overlap': r.overlap ?? '-', 'tc cut': r.tcOff ?? '-', primary: r.primary,
    'tap<44': cell(r.tap), cargo: cell(r.cargo), panels: cell(r.panels), result: r.pass ? 'PASS' : 'FAIL',
  })));
  for (const r of rows.filter(r => !r.pass)) {
    const d = r.details as { clipped?: string[]; overflow?: string[]; overlap?: string[]; tcOff?: string[]; primary?: { buttons: unknown[] }; tap?: { small: string[] } } | undefined;
    const pd = r.panelDetails as { cargo?: { states?: { state: string; hits: string[] }[] }; panels?: { name: string; openHits?: string[] | null }[] } | null | undefined;
    console.log(`FAIL ${r.viewport} ${r.stage}: ${r.failures.join('; ')}`);
    for (const s of (d?.clipped ?? []).slice(0, 6)) console.log(`     clipped: ${s}`);
    for (const s of (d?.overflow ?? []).slice(0, 4)) console.log(`     cut off: ${s}`);
    for (const s of (d?.overlap ?? []).slice(0, 4)) console.log(`     overlap: ${s}`);
    for (const s of (d?.tcOff ?? []).slice(0, 3)) console.log(`     tc cut: ${s}`);
    if (r.primary === 'NOT in view') console.log(`     primary: ${JSON.stringify(d?.primary?.buttons?.slice(0, 2))}`);
    for (const s of (d?.tap?.small ?? []).slice(0, 6)) console.log(`     tap<${TAP_MIN}: ${s}`);
    for (const st of pd?.cargo?.states ?? []) for (const h of st.hits.slice(0, 3)) console.log(`     cargo (${st.state}) covers: ${h}`);
    for (const pn of pd?.panels ?? []) for (const h of (pn.openHits ?? []).slice(0, 3)) console.log(`     ${pn.name} (open) covers: ${h}`);
  }
  const skipped = [...new Set(rows.flatMap(r => r.skips))];
  if (skipped.length) console.log(`SKIP (selectors matched nothing somewhere): ${skipped.join(', ')}`);
  const failed = rows.filter(r => !r.pass).length;
  const expected = viewports.length * 3 + (viewports.some(v => `${v.w}x${v.h}` === ROTATE_CASE) ? 2 : 0);
  console.log(`\n${rows.length - failed}/${expected} checks passed${rows.length < expected ? ` (${expected - rows.length} not reached)` : ''}. Screenshots + results.json: ${out}`);
  if (failed || rows.length < expected) process.exitCode = 1;
}

/** --self-test: prove the in-page detectors fire, on a static fixture page in headless Chrome (no game, no server).
 * Expects: one element cut off by the right edge, one HUD box over a touch control, and nothing for content that is
 * merely below the fold inside a scrolling panel. */
async function selfTest() {
  const cdpPort = await freePort(new Set());
  const scratch = mkdtempSync(join(tmpdir(), 'ahoy-resp-selftest-'));
  const chrome = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${cdpPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run',
    `--user-data-dir=${join(scratch, 'chrome')}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let launchError: Error | undefined;
  chrome.on('error', e => { launchError = e; });
  const fixture = `<meta name="viewport" content="width=device-width, initial-scale=1"><!doctype html><html><body style="margin:0;overflow:hidden"><div id="ui" style="position:fixed;inset:0">
    <div id="cut" style="position:absolute;right:-40px;top:10px;width:120px;height:30px;background:#c00">cut</div>
    <div id="scroller" style="position:absolute;left:10px;top:60px;width:150px;height:120px;overflow-y:auto">
      <div style="height:2000px">tall content below the fold</div></div>
    <button id="hud" style="position:absolute;left:300px;top:300px;width:100px;height:50px">HUD</button>
    <a id="tiny" href="#" style="position:absolute;left:200px;top:10px;width:20px;height:20px;display:block">x</a>
    <section class="panel cargo-panel collapsed" style="position:absolute;left:480px;top:200px;width:150px;height:40px;pointer-events:auto">
      <div class="panel-head" style="height:44px;width:150px" onclick="if(!event.isTrusted)return;this.parentElement.classList.toggle('collapsed');this.parentElement.style.height=this.parentElement.classList.contains('collapsed')?'40px':'190px'">Cargo</div></section></div>
    <div class="ahoy-touch" style="position:fixed;inset:0;pointer-events:none">
      <div class="tc" style="position:absolute;left:350px;top:320px;width:60px;height:60px;background:#0c0"></div>
      <div class="tc btn fire" style="position:absolute;left:520px;top:330px;width:58px;height:58px;background:#a30"></div></div></body></html>`;
  let ws: Socket | undefined;
  const abort = () => { ws?.terminate(); void killOwned(chrome).finally(() => process.exit(1)); };
  process.once('SIGINT', abort); process.once('SIGTERM', abort);
  const watchdog = setTimeout(abort, 120000);
  const dbg = (m: string) => { if (process.env.SELFTEST_DEBUG) console.log('[self-test]', m); };
  dbg(`chrome pid ${chrome.pid} on ${cdpPort}`);
  try {
    let tabs: { type: string; webSocketDebuggerUrl: string }[] = [];
    for (let i = 0; i < 100 && !tabs.some(t => t.type === 'page'); i++) {
      if (launchError) throw launchError;
      try { tabs = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`, { signal: AbortSignal.timeout(1000) })).json() as typeof tabs; } catch { /* starting */ }
      if (!tabs.some(t => t.type === 'page')) await delay(200);
    }
    const tab = tabs.find(t => t.type === 'page');
    if (!tab) throw new Error('Chrome did not start');
    dbg(`tab ${tab.webSocketDebuggerUrl}`);
    ws = new WebSocket(tab.webSocketDebuggerUrl);
    ws.on('error', e => dbg(String(e)));
    await Promise.race([new Promise(r => ws!.once('open', r)), delay(10000).then(() => { throw new Error('CDP connect timeout'); })]);
    let id = 0;
    const call = (method: string, params: object = {}) => new Promise<any>((res, rej) => {
      const my = ++id;
      const timeout = setTimeout(() => { ws!.off('message', onMsg); rej(new Error('CDP timeout: ' + method)); }, 10000);
      const onMsg = (raw: unknown) => { const m = JSON.parse(String(raw)); if (m.id === my) { clearTimeout(timeout); ws!.off('message', onMsg); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
      ws!.on('message', onMsg); ws!.send(JSON.stringify({ id: my, method, params }));
    });
    await call('Emulation.setDeviceMetricsOverride', { width: 640, height: 400, deviceScaleFactor: 1, mobile: false });
    await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await call('Page.navigate', { url: `data:text/html,${encodeURIComponent(fixture)}` });
    await delay(800);
    const r = await Promise.race([call('Runtime.evaluate', { expression: AUDIT({ stage: 'sea', primary: 'HUD', sea: true, tap: true }), returnByValue: true }),
      delay(20000).then(() => { throw new Error('self-test evaluate timeout'); })]);
    const a = r.result.value;
    const fixturePage = { call, evaluate: async (expression: string) => {
      const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
      return r.result.value;
    } };
    const pa = await panelAudit(fixturePage, { touch: true, panels: true });
    await fixturePage.evaluate(`document.querySelector('.cargo-panel').style.height='40px';
      document.querySelector('#ui').insertAdjacentHTML('beforeend', '<div id="clipbox" style="position:absolute;left:20px;top:200px;width:80px;height:50px;overflow:hidden"><button id="clippedButton" style="width:120px;height:44px">Starboard Fire</button></div><div id="truncated" style="position:absolute;left:180px;top:100px;width:50px;white-space:nowrap;overflow:hidden">Very long text</div>');
      document.body.insertAdjacentHTML('beforeend', '<div id="tutorial" style="position:fixed;left:350px;top:320px;width:60px;height:60px;background:red">Help</div><div class="ahoy-rotate-hint" style="position:fixed;left:300px;top:300px;width:45px;height:15px">Rotate</div><a id="cast" style="position:fixed;right:-20px;top:100px;width:100px;height:44px">Meet cast</a>'); true`);
    const bad = await fixturePage.evaluate(AUDIT({ stage: 'sea', primary: null, sea: true, tap: true }));
    await fixturePage.evaluate(`document.querySelector('#clipbox').style.width='140px'; document.querySelector('#truncated').style.textOverflow='ellipsis';
      for (const id of ['tutorial', 'cast']) document.getElementById(id).remove(); document.querySelector('.ahoy-rotate-hint').remove(); true`);
    const good = await fixturePage.evaluate(AUDIT({ stage: 'sea', primary: null, sea: true, tap: true }));
    const checks: [string, boolean][] = [
      ['ancestor clipping bad/good', bad.clipped.some((x: string) => x.includes('#clippedButton')) && !good.clipped.some((x: string) => x.includes('#clippedButton'))],
      ['text truncation bad/ellipsis good', bad.clipped.some((x: string) => x.includes('#truncated')) && !good.clipped.some((x: string) => x.includes('#truncated'))],
      ['external overlay cut off bad/good', bad.overflow.some((x: string) => x.includes('#cast')) && !good.overflow.some((x: string) => x.includes('#cast'))],
      ['external overlay touch overlap bad/good', bad.overlap.some((x: string) => x.includes('#tutorial')) && !good.overlap.some((x: string) => x.includes('#tutorial'))],
      ['overlay HUD warning bad/good', bad.warnings.length > 0 && good.warnings.length === 0],
      ['edge overflow detected (#cut)', a.overflow.length === 1 && a.overflow[0].includes('#cut')],
      ['scrolling panel content not flagged', !a.overflow.some((s: string) => s.includes('tall content'))],
      ['HUD box over touch control detected', a.overlap.length === 1 && a.overlap[0].includes('#hud')],
      ['no horizontal scroll', a.scrollWidth <= a.innerWidth],
      ['primary button found in view', a.primary?.ok === true],
      ['tap target under 44px detected (#tiny)', a.tap.small.length >= 1 && a.tap.small.some((x: string) => x.includes('#tiny'))],
      ['collapsed cargo clear of controls', pa.cargo.states[0].state === 'closed' && pa.cargo.states[0].hits.length === 0],
      ['expanded cargo over fire button detected', pa.cargo.states[1]?.state === 'open' && pa.cargo.states[1].hits.some((x: string) => x.startsWith('fire'))],
      ['cargo state restored after the check', pa.panels.find((x: { name: string }) => x.name === 'Cargo')?.closedOnEntry === true],
      ['missing panels reported (not failed)', pa.panels.filter((x: { found: boolean }) => !x.found).length === 4],
    ];
    for (const [label, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} self-test: ${label}`);
    if (checks.some(([, ok]) => !ok)) { console.log(JSON.stringify({ a, pa }, null, 2)); process.exitCode = 1; }
  } finally {
    ws?.terminate();
    await killOwned(chrome);
    clearTimeout(watchdog);
    process.removeListener('SIGINT', abort); process.removeListener('SIGTERM', abort);
  }
}

await (process.argv.includes('--self-test') ? selfTest() : main());
