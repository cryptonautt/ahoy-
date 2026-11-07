// On-screen touch controls (W3), in their own fixed container appended to <body> at z-index 5 (seam 8): under the UI
// (z 10, pointer-events none on its root) so touches reach us except over UI panels. The container itself is
// pointer-events none; only the controls take touches, so a drag on empty water still reaches the camera (orbit /
// pinch). Shown when settings.touchControls is 'on', or 'auto' on a coarse-pointer device; hidden in the lobby.
//   Left: virtual stick — steer while sailing, swim direction (camera-relative) while swimming.
//   Right: sail −/+, port / bow / starboard fire; contextual JUMP / CLIMB and BACK (return to ship).
// Every control tracks its own pointerId with pointer capture, so several fingers work at once.
// Sets <html data-touch-controls="on|off"> so the UI layer can make room (occupied regions: see TOUCH_LAYOUT /
// TOUCH_LAYOUTS, exported to CSS as --tc-lw / --tc-lh / --tc-rw / --tc-rh / --tc-floor).
// v4 Phase C: a VIEW button (External ⇄ On-board, dimmed when unavailable) above the stick; on board the stick WALKs
// (except at the helm) and the context button performs the on-board prompt (pointer down / up = press / release, so the
// ammo crate can be held). Its wording comes from the UI lane's touchLabel() (ui/prompt.ts, DOM-free at import).
// v4 ready rack (AMMO_RACK, when the server sends ShipPrivate.rack): fire buttons dim only when rack + magazine are
// empty, and a thin outer ring shows the rack fill (rack / rackMax).
import { CANNON, type FireSide } from '@ahoy/shared';
import type { Store } from '../state/store';
import { touchLabel } from '../ui/prompt';
import type { SailingInput } from './input';
import { getOnboardApi } from './onboard-api';
import { autoFireState } from '../ui/autofire';
import { contextActions, onContextActionsChange, visibleContextActions } from '../ui/context-actions';

/** Screen regions the controls occupy (CSS px from the bottom corners, before safe-area insets) — documented for the
 *  UI lane. This is the portrait / default layout (controls stacked above the bottom HUD band); TOUCH_LAYOUTS holds
 *  every layout and the media query that selects it. */
export const TOUCH_LAYOUT = {
  stick: { left: 14, bottom: 204, size: 128 },
  cluster: { right: 10, bottom: 196, width: 186, height: 196 },
  /** v4 Phase C: External ⇄ On-board toggle, above the stick (64×44: room for "VIEW: OVERVIEW", a 44 px tap target). */
  view: { left: 14, bottom: 346, w: 64, h: 44 },
  /** Spec §4: NPC auto-fire ON/OFF, next to VIEW. */
  autoFire: { left: 84, bottom: 346, w: 64, h: 44 },
  /** HUD hook (ui/context-actions.ts): registered contextual actions, stacked upward from here above the cluster. */
  ctxActions: { right: 10, bottom: 400, w: 120, h: 52 },
};
export type TouchLayout = typeof TOUCH_LAYOUT;

/** Every layout (later entries win when their media query matches). The cluster's buttons keep their positions inside
 *  the cluster box; only the three containers move. Landscape (phones on their side, tablets, touch laptops) puts the
 *  stick and the cluster in the bottom corners with VIEW beside the stick, so the HUD gets the middle and the top. */
export const TOUCH_LAYOUTS: { name: 'portrait' | 'landscape'; media: string; layout: TouchLayout }[] = [
  { name: 'portrait', media: 'all', layout: TOUCH_LAYOUT },
  {
    name: 'landscape', media: '(orientation: landscape)',
    layout: {
      stick: { left: 16, bottom: 24, size: 116 },
      cluster: { right: 10, bottom: 8, width: 186, height: 196 },
      view: { left: 140, bottom: 24, w: 64, h: 44 },
      /** AUTO sits on VIEW, right of the stick: the left zone stays 204 px wide. */
      autoFire: { left: 140, bottom: 76, w: 64, h: 44 },
      ctxActions: { right: 10, bottom: 212, w: 120, h: 52 },
    },
  },
];

/** Reserved zones the UI must keep clear (responsive-hud.css reads them as CSS variables on
 *  html[data-touch-controls="on"], safe-area insets added): --tc-lw / --tc-lh = left zone width from the left edge /
 *  height from the bottom edge; --tc-rw / --tc-rh = the right zone; --tc-floor = free band under the controls. */
export function touchReserve(l: TouchLayout): { lw: number; lh: number; rw: number; rh: number; floor: number } {
  return {
    lw: Math.max(l.stick.left + l.stick.size, l.view.left + l.view.w, l.autoFire.left + l.autoFire.w),
    lh: Math.max(l.stick.bottom + l.stick.size, l.view.bottom + l.view.h, l.autoFire.bottom + l.autoFire.h),
    rw: l.cluster.right + l.cluster.width,
    rh: l.cluster.bottom + l.cluster.height,
    floor: Math.min(l.stick.bottom, l.cluster.bottom, l.view.bottom, l.autoFire.bottom),
  };
}

function layoutCss(): string {
  const L = 'env(safe-area-inset-left, 0px)', R = 'env(safe-area-inset-right, 0px)', B = 'env(safe-area-inset-bottom, 0px)';
  return TOUCH_LAYOUTS.map(({ media, layout: l }) => {
    const r = touchReserve(l);
    return `@media ${media} {
html[data-touch-controls="on"] { --tc-lw: calc(${r.lw}px + ${L}); --tc-lh: calc(${r.lh}px + ${B}); --tc-rw: calc(${r.rw}px + ${R});
  --tc-rh: calc(${r.rh}px + ${B}); --tc-floor: calc(${r.floor}px + ${B}); }
html[data-touch-controls="on"][data-ctx-actions="on"] { --tc-rh: calc(${Math.max(r.rh, l.ctxActions.bottom + l.ctxActions.h)}px + ${B}); }
.ahoy-touch .ctxa { right: calc(${l.ctxActions.right}px + ${R}); bottom: calc(${l.ctxActions.bottom}px + ${B}); }
.ahoy-touch .ctxa .btn { min-width: ${l.ctxActions.w}px; height: ${l.ctxActions.h}px; }
.ahoy-touch .stick { left: calc(${l.stick.left}px + ${L}); bottom: calc(${l.stick.bottom}px + ${B}); width: ${l.stick.size}px; height: ${l.stick.size}px; }
.ahoy-touch .cluster { right: calc(${l.cluster.right}px + ${R}); bottom: calc(${l.cluster.bottom}px + ${B}); width: ${l.cluster.width}px; height: ${l.cluster.height}px; }
.ahoy-touch .btn.view { left: calc(${l.view.left}px + ${L}); bottom: calc(${l.view.bottom}px + ${B}); width: ${l.view.w}px; height: ${l.view.h}px; }
.ahoy-touch .btn.autofire { left: calc(${l.autoFire.left}px + ${L}); bottom: calc(${l.autoFire.bottom}px + ${B}); width: ${l.autoFire.w}px; height: ${l.autoFire.h}px; }
}`;
  }).join('\n') + `
.ahoy-touch .btn.view { padding: 0 3px; font-size: 10px; line-height: 1.1; letter-spacing: 0; text-align: center; overflow: hidden; }
.ahoy-touch .stick-label { bottom: -17px; }
.ahoy-touch .ctxa { position: absolute; display: flex; flex-direction: column-reverse; align-items: flex-end; gap: 8px; pointer-events: none; }
.ahoy-touch .ctxa .btn { position: relative; flex-direction: row; gap: 6px; padding: 0 14px; border-radius: 14px; font-size: 12px;
  background: radial-gradient(circle at 40% 30%, rgba(150,120,40,.95), rgba(70,52,10,.95)); }
.ahoy-touch .ctxa .btn .ico { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; }
.ahoy-touch .ctxa .btn .ico svg { width: 100%; height: 100%; }
`;
}

const CSS = `
.ahoy-touch { position: fixed; inset: 0; z-index: 5; pointer-events: none; display: none;
  font-family: system-ui, sans-serif; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.ahoy-touch.on { display: block; }
.ahoy-touch * { box-sizing: border-box; }
.ahoy-touch .tc { pointer-events: auto; touch-action: none; -webkit-tap-highlight-color: transparent; }
.ahoy-touch .stick { position: absolute; left: ${TOUCH_LAYOUT.stick.left}px; bottom: ${TOUCH_LAYOUT.stick.bottom}px;
  width: ${TOUCH_LAYOUT.stick.size}px; height: ${TOUCH_LAYOUT.stick.size}px; border-radius: 50%;
  background: radial-gradient(circle, rgba(10,24,40,.25) 0 55%, rgba(10,24,40,.45) 56% 100%);
  border: 2px solid rgba(232,214,170,.55); box-shadow: 0 2px 10px rgba(0,0,0,.35); }
.ahoy-touch .stick.hidden, .ahoy-touch .btn.hidden { display: none; }
.ahoy-touch .knob { position: absolute; left: 50%; top: 50%; width: 58px; height: 58px; margin: -29px 0 0 -29px; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #fff6dc, #d9b86a 60%, #8a6a2a); border: 2px solid rgba(40,26,8,.6);
  box-shadow: 0 3px 8px rgba(0,0,0,.45); will-change: transform; }
.ahoy-touch .stick-label { position: absolute; left: 0; right: 0; bottom: -20px; text-align: center; font: 700 11px/1 system-ui, sans-serif;
  color: #f3e6c6; text-shadow: 0 1px 2px #000; letter-spacing: .08em; pointer-events: none; }
.ahoy-touch .cluster { position: absolute; right: ${TOUCH_LAYOUT.cluster.right}px; bottom: ${TOUCH_LAYOUT.cluster.bottom}px;
  width: ${TOUCH_LAYOUT.cluster.width}px; height: ${TOUCH_LAYOUT.cluster.height}px; pointer-events: none; }
.ahoy-touch .btn { position: absolute; display: flex; flex-direction: column; align-items: center; justify-content: center;
  border-radius: 50%; color: #fff4d8; font: 800 12px/1.05 system-ui, sans-serif; letter-spacing: .04em; text-shadow: 0 1px 2px #000;
  background: radial-gradient(circle at 40% 30%, rgba(60,80,104,.92), rgba(18,30,46,.92)); border: 2px solid rgba(232,214,170,.7);
  box-shadow: 0 2px 8px rgba(0,0,0,.45); }
.ahoy-touch .btn small { font-size: 9px; font-weight: 700; opacity: .85; }
.ahoy-touch .btn.pressed { transform: scale(.92); filter: brightness(1.3); }
.ahoy-touch .btn.dim { opacity: .45; }
.ahoy-touch .btn.fire { width: 58px; height: 58px; background: radial-gradient(circle at 40% 30%, rgba(150,60,40,.95), rgba(70,22,14,.95)); }
.ahoy-touch .btn.fire .cd { position: absolute; inset: -2px; border-radius: 50%; pointer-events: none; }
.ahoy-touch .btn.fire .rk { position: absolute; inset: -7px; border-radius: 50%; pointer-events: none; display: none;
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3.5px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3.5px)); }
.ahoy-touch .btn.sail { width: 48px; height: 48px; border-radius: 12px; font-size: 22px; }
.ahoy-touch .btn.ctx { width: 62px; height: 52px; border-radius: 14px; background: radial-gradient(circle at 40% 30%, rgba(40,120,140,.95), rgba(10,50,64,.95)); }
.ahoy-touch .btn.ctx.ret { background: radial-gradient(circle at 40% 30%, rgba(150,120,40,.95), rgba(70,52,10,.95)); }
.ahoy-touch .btn.view { position: absolute; left: ${TOUCH_LAYOUT.view.left}px; bottom: ${TOUCH_LAYOUT.view.bottom}px;
  width: ${TOUCH_LAYOUT.view.w}px; height: ${TOUCH_LAYOUT.view.h}px; border-radius: 10px; font-size: 11px; }
.ahoy-touch .btn.autofire { position: absolute; left: ${TOUCH_LAYOUT.autoFire.left}px; bottom: ${TOUCH_LAYOUT.autoFire.bottom}px;
  width: ${TOUCH_LAYOUT.autoFire.w}px; height: ${TOUCH_LAYOUT.autoFire.h}px; border-radius: 10px; font-size: 10px; }
.ahoy-touch .btn.autofire.on { background: radial-gradient(circle at 40% 30%, rgba(60,150,80,.95), rgba(20,70,34,.95)); }
.ahoy-touch .btn.autofire.off { background: radial-gradient(circle at 40% 30%, rgba(160,50,40,.95), rgba(70,18,14,.95)); }
.ahoy-touch .sail-level { position: absolute; width: 48px; text-align: center; font: 800 11px/1.1 system-ui, sans-serif; color: #f3e6c6;
  text-shadow: 0 1px 2px #000; pointer-events: none; }
`;

type BtnKind = 'port' | 'bow' | 'starboard' | 'sailUp' | 'sailDown' | 'primary' | 'return' | 'view' | 'autoFire';

export class TouchControls {
  private root: HTMLDivElement;
  private stick: HTMLDivElement;
  private knob: HTMLDivElement;
  private stickLabel: HTMLDivElement;
  private btns = new Map<BtnKind, HTMLDivElement>();
  private cds = new Map<FireSide, HTMLDivElement>();
  /** v4: ready-rack fill rings (shown only when the server sends ShipPrivate.rack). */
  private rks = new Map<FireSide, HTMLDivElement>();
  private sailLevel: HTMLDivElement;
  private stickPointer: number | null = null;
  private shown = false;
  private coarse: MediaQueryList | null;
  private lastSig = '';
  private viewBtn: HTMLDivElement;
  private autoFireBtn: HTMLDivElement;
  /** HUD hook: contextual actions (ui/context-actions.ts) as touch buttons above the cluster. */
  private ctxWrap: HTMLDivElement;
  private ctxKey = '';

  constructor(private store: Store, private input: SailingInput) {
    if (!document.getElementById('ahoy-touch-css')) {
      const st = document.createElement('style');
      st.id = 'ahoy-touch-css';
      st.textContent = CSS + layoutCss();
      document.head.appendChild(st);
    }
    this.coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
    this.coarse?.addEventListener?.('change', () => this.refresh());

    this.root = document.createElement('div');
    this.root.className = 'ahoy-touch';
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    this.stick = document.createElement('div');
    this.stick.className = 'tc stick';
    this.knob = document.createElement('div');
    this.knob.className = 'knob';
    this.stickLabel = document.createElement('div');
    this.stickLabel.className = 'stick-label';
    this.stick.append(this.knob, this.stickLabel);
    this.stick.addEventListener('pointerdown', this.onStickDown);
    this.stick.addEventListener('pointermove', this.onStickMove);
    this.stick.addEventListener('pointerup', this.onStickUp);
    this.stick.addEventListener('pointercancel', this.onStickUp);
    this.stick.addEventListener('lostpointercapture', this.onStickUp);

    const cluster = document.createElement('div');
    cluster.className = 'cluster';
    // Positions inside the cluster (right/bottom offsets in px).
    const place = (el: HTMLElement, right: number, bottom: number) => { el.style.right = `${right}px`; el.style.bottom = `${bottom}px`; };
    const mk = (kind: BtnKind, cls: string, html: string, right: number, bottom: number) => {
      const b = document.createElement('div');
      b.className = `tc btn ${cls}`;
      b.innerHTML = html;
      b.dataset.kind = kind;
      place(b, right, bottom);
      b.addEventListener('pointerdown', (e) => this.onBtnDown(e, kind, b));
      // v4: the on-board context button can be a hold (ammo crate): pointer up releases it (press(false) is idempotent).
      const up = () => { if (kind === 'primary') this.input.onboard?.press(false); b.classList.remove('pressed'); };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      cluster.appendChild(b);
      this.btns.set(kind, b);
      return b;
    };
    // Sail column at the right edge, fire triangle to its left, context buttons on top.
    mk('sailUp', 'sail', '+', 0, 120);
    this.sailLevel = document.createElement('div');
    this.sailLevel.className = 'sail-level';
    place(this.sailLevel, 0, 84);
    cluster.appendChild(this.sailLevel);
    mk('sailDown', 'sail', '−', 0, 30);
    const fire = (kind: FireSide, label: string, right: number, bottom: number) => {
      const b = mk(kind, 'fire', `${label}<small>FIRE</small>`, right, bottom);
      const cd = document.createElement('div');
      cd.className = 'cd';
      b.appendChild(cd);
      this.cds.set(kind, cd);
      const rk = document.createElement('div');
      rk.className = 'rk';
      b.appendChild(rk);
      this.rks.set(kind, rk);
    };
    fire('bow', 'BOW', 89, 72);
    fire('port', 'PORT', 124, 6);
    fire('starboard', 'STBD', 56, 6);
    mk('primary', 'ctx', 'JUMP', 116, 140);
    mk('return', 'ctx ret', 'BACK<small>TO SHIP</small>', 48, 140);

    this.viewBtn = document.createElement('div');
    this.viewBtn.className = 'tc btn view';
    this.viewBtn.textContent = 'VIEW';
    this.viewBtn.addEventListener('pointerdown', (e) => this.onBtnDown(e, 'view', this.viewBtn));
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) this.viewBtn.addEventListener(ev, () => this.viewBtn.classList.remove('pressed'));
    this.btns.set('view', this.viewBtn);

    this.autoFireBtn = document.createElement('div');
    this.autoFireBtn.className = 'tc btn autofire on';
    this.autoFireBtn.addEventListener('pointerdown', (e) => this.onBtnDown(e, 'autoFire', this.autoFireBtn));
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) this.autoFireBtn.addEventListener(ev, () => this.autoFireBtn.classList.remove('pressed'));
    this.btns.set('autoFire', this.autoFireBtn);

    this.ctxWrap = document.createElement('div');
    this.ctxWrap.className = 'ctxa';
    this.root.append(this.stick, cluster, this.viewBtn, this.autoFireBtn, this.ctxWrap);
    document.body.appendChild(this.root);

    store.subscribe(() => this.refresh());
    // A registered / removed action (e.g. SABOTAGE) shows at once, not on the next snapshot.
    onContextActionsChange(() => { this.ctxKey = 'stale'; this.refresh(); });
    // The on-board view / prompt changes between snapshots: refresh on its own change signal too.
    queueMicrotask(() => getOnboardApi()?.onChange(() => this.refresh()));
    window.addEventListener('blur', () => this.releaseStick());
    this.refresh();
  }

  private wanted(): boolean {
    const s = this.store.settings.touchControls;
    if (s === 'off') return false;
    if (s === 'on') return true;
    return this.coarse?.matches === true;
  }

  /** Re-evaluate visibility and the contextual layout (called on every store change, ~10 Hz at sea). */
  refresh(): void {
    const enabled = this.wanted();
    document.documentElement.dataset.touchControls = enabled ? 'on' : 'off';
    const ctx = this.input.context;
    const show = enabled && this.store.mode === 'sea' && ctx.atSea;
    if (show !== this.shown) {
      this.shown = show;
      this.root.classList.toggle('on', show);
      if (!show) this.releaseStick();
    }
    this.renderContextActions(show);
    if (!show) return;

    const swimming = ctx.phase === 'swimming' && ctx.alive;
    const overboard = ctx.phase !== null;
    const stickOn = ctx.aboard || swimming;
    const ob = getOnboardApi();
    const onboard = ctx.aboard && ob?.view === 'onboard';
    const walk = onboard && !!this.input.onboard?.walkKeys();
    // On board, the context button is the prompt (hidden when there is none, or when it is info only, e.g. food store).
    const priv = this.store.snapshot?.you?.ship;
    const tl = onboard ? touchLabel(ob!.promptInfo(), { food: priv?.food, ammo: priv?.ammo }) : null;
    const obLabel = tl ? `${esc(tl.main)}${tl.sub ? `<small>${esc(tl.sub)}</small>` : ''}` : '';
    const primaryLabel = onboard ? obLabel : ctx.aboard ? 'JUMP<small>OVERBOARD</small>' : 'CLIMB<small>ABOARD</small>';
    const primaryDim = onboard ? !!tl?.dim : ctx.aboard ? !ctx.canJump : !ctx.canClimb;
    const sig = `${ctx.alive}|${ctx.aboard}|${ctx.phase}|${stickOn}|${ctx.canClimb}|${ctx.canJump}|${ctx.canReturn}|${onboard}|${walk}|${primaryLabel}|${primaryDim}|${ob?.available}|${this.input.camera?.label() ?? ''}`;
    if (sig !== this.lastSig) {
      this.lastSig = sig;
      this.stick.classList.toggle('hidden', !stickOn);
      if (!stickOn) this.releaseStick();
      this.stickLabel.textContent = swimming ? 'SWIM' : walk ? 'WALK' : 'STEER';
      this.viewBtn.classList.toggle('hidden', !(ctx.aboard || (swimming && !!this.input.camera)));
      this.viewBtn.classList.toggle('dim', !this.input.camera && !ob?.available);
      this.viewBtn.textContent = this.input.camera ? `VIEW: ${this.input.camera.label().toUpperCase()}` : onboard ? 'SEA VIEW' : 'DECK';
      for (const k of ['port', 'bow', 'starboard', 'sailUp', 'sailDown'] as BtnKind[]) this.btns.get(k)!.classList.toggle('hidden', overboard);
      this.sailLevel.style.display = overboard ? 'none' : '';
      const prim = this.btns.get('primary')!;
      prim.innerHTML = primaryLabel;
      prim.classList.toggle('hidden', !(ctx.aboard || swimming) || (onboard && !tl));
      prim.classList.toggle('dim', primaryDim);
      this.btns.get('return')!.classList.toggle('hidden', !ctx.canReturn);
    }
    const af = autoFireState(this.store);
    this.autoFireBtn.classList.toggle('hidden', !ctx.aboard || af === null);
    if (af !== null) {
      this.autoFireBtn.classList.toggle('on', af);
      this.autoFireBtn.classList.toggle('off', !af);
      const label = `AUTO<small>${af ? 'ON' : 'OFF'}</small>`;
      if (this.autoFireBtn.innerHTML !== label) this.autoFireBtn.innerHTML = label;
    }
    if (!overboard) {
      this.sailLevel.textContent = `SAIL ${this.input.localSail}`;
      const ship = this.store.snapshot?.you?.ship;
      for (const side of ['port', 'bow', 'starboard'] as FireSide[]) {
        const rem = ship?.reload?.[side] ?? 0;
        const full = CANNON.reloadSec[side] || 1;
        const p = Math.max(0, Math.min(1, rem / full));
        const cd = this.cds.get(side)!;
        cd.style.background = p > 0.01 ? `conic-gradient(rgba(0,0,0,.55) ${(p * 360).toFixed(0)}deg, transparent 0)` : 'none';
        // Out of ammo = ready rack + magazine empty (rack absent: NPC ships / AMMO_RACK off → magazine only).
        this.btns.get(side)!.classList.toggle('dim', ship ? ship.ammo + (ship.rack ?? 0) <= 0 : false);
        const rk = this.rks.get(side)!;
        if (ship?.rack !== undefined && (ship.rackMax ?? 0) > 0) {
          const f = Math.max(0, Math.min(1, ship.rack / ship.rackMax!));
          rk.style.display = 'block';
          rk.style.background = `conic-gradient(rgba(240,200,96,.95) ${(f * 360).toFixed(0)}deg, rgba(0,0,0,.35) 0)`;
        } else if (rk.style.display !== 'none') rk.style.display = 'none';
      }
    }
  }

  /** Registered contextual actions (shown only at sea with the controls up); <html data-ctx-actions> reserves the slot. */
  private renderContextActions(show: boolean): void {
    const list = show ? visibleContextActions() : [];
    const key = list.map((a) => `${a.id}:${a.label}:${a.icon ?? ''}`).join('|');
    if (key === this.ctxKey) return;
    this.ctxKey = key;
    if (list.length) document.documentElement.dataset.ctxActions = 'on';
    else delete document.documentElement.dataset.ctxActions;
    this.ctxWrap.replaceChildren(...list.map((a) => {
      const b = document.createElement('div');
      b.className = 'tc btn ctxa-btn';
      b.dataset.ctxAction = a.id;
      if (a.icon) {
        const ico = document.createElement('span');
        ico.className = 'ico';
        if (a.icon.trim().startsWith('<')) ico.innerHTML = a.icon; else ico.textContent = a.icon;
        b.append(ico);
      }
      b.append(a.label.toUpperCase());
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.add('pressed');
        contextActions().find((x) => x.id === a.id)?.onPress();
      });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => b.classList.remove('pressed'));
      return b;
    }));
  }

  private onBtnDown(e: PointerEvent, kind: BtnKind, el: HTMLDivElement): void {
    e.preventDefault();
    e.stopPropagation();
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    el.classList.add('pressed');
    switch (kind) {
      case 'port': case 'bow': case 'starboard': this.input.fire(kind); break;
      case 'sailUp': this.input.sailStep(1); break;
      case 'sailDown': this.input.sailStep(-1); break;
      case 'primary': this.input.primaryAction(); break;
      case 'return': this.input.returnToShip(); break;
      case 'autoFire': this.input.toggleAutoFire(); break;
      case 'view': if (this.input.camera) this.input.camera.cycle(); else this.input.onboard?.toggle(); break;
    }
    this.refresh();
  }

  private onStickDown = (e: PointerEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (this.stickPointer !== null) return;
    this.stickPointer = e.pointerId;
    try { this.stick.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    this.moveStick(e);
  };

  private onStickMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.stickPointer) return;
    e.preventDefault();
    this.moveStick(e);
  };

  private onStickUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.stickPointer) return;
    this.releaseStick();
  };

  private moveStick(e: PointerEvent): void {
    const r = this.stick.getBoundingClientRect();
    const R = r.width * 0.4;
    let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const l = Math.hypot(dx, dy);
    if (l > R) { dx *= R / l; dy *= R / l; }
    this.knob.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)`;
    this.input.setTouchStick(dx / R, -dy / R);
  }

  private releaseStick(): void {
    const id = this.stickPointer;
    this.stickPointer = null;
    if (id !== null) {
      try { this.stick.releasePointerCapture(id); } catch { /* ignore */ }
    }
    this.knob.style.transform = '';
    this.input.setTouchStick(0, 0);
  }
}

/** touchLabel() text is plain; the button uses innerHTML for its <small> sub-line. */
function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
