// On-screen touch controls (W3), in their own fixed container appended to <body> at z-index 5 (seam 8): under the UI
// (z 10, pointer-events none on its root) so touches reach us except over UI panels. The container itself is
// pointer-events none; only the controls take touches, so a drag on empty water still reaches the camera (orbit /
// pinch). Shown when settings.touchControls is 'on', or 'auto' on a coarse-pointer device; hidden in the lobby.
//   Left: virtual stick — steer while sailing, swim direction (camera-relative) while swimming.
//   Right: sail −/+, port / bow / starboard fire; contextual JUMP / CLIMB and BACK (return to ship).
// Every control tracks its own pointerId with pointer capture, so several fingers work at once.
// Sets <html data-touch-controls="on|off"> so the UI layer can make room (occupied regions: see TOUCH_LAYOUT /
// TOUCH_LAYOUTS, exported to CSS as --tc-lw / --tc-lh / --tc-rw / --tc-rh / --tc-floor; once the player customises
// the layout, the same variables are set inline on <html> from the real control boxes).
// Button layout (Settings → Customize, store.touchEditing): every control is a [data-tc] item positioned by JS from
// ./touch-layout (default corner spot or the player's saved spot, size and opacity). In edit mode the layer rises above
// the UI over a dimming veil, shows every control and lets the player drag them; a bar sets size / opacity / reset.
// The same editor moves the HUD's panel buttons (MAP, CREW, SKILLS, CARGO, REPAIRS, CHAT; ./hud-buttons applies their
// saved spots): it draws a draggable [data-hud] stand-in over each real button in its own layer (the real ones sit in
// #ui under the veil) plus the keep-clear zones. It also opens with touch controls off (desktop): HUD buttons only.
// v4 Phase C: a VIEW button (External ⇄ On-board, dimmed when unavailable) above the stick; on board the stick WALKs
// (except at the helm) and the context button performs the on-board prompt (pointer down / up = press / release, so the
// ammo crate can be held). Its wording comes from the UI lane's touchLabel() (ui/prompt.ts, DOM-free at import).
// v4 ready rack (AMMO_RACK, when the server sends ShipPrivate.rack): fire buttons dim only when rack + magazine are
// empty, and a thin outer ring shows the rack fill (rack / rackMax).
import { CANNON, SPEED5_SAIL_LEVEL, type FireSide } from '@ahoy/shared';
import type { Store } from '../state/store';
import { touchLabel } from '../ui/prompt';
import type { SailingInput } from './input';
import { sprintLockArmed } from './stick-drive';
import { getOnboardApi } from './onboard-api';
import { autoFireState } from '../ui/autofire';
import { contextActions, onContextActionsChange, visibleContextActions } from '../ui/context-actions';
import {
  TOUCH_CONTROL_IDS, TOUCH_LAYOUTS, TOUCH_OPACITY, TOUCH_SCALE, anchors, boxToPos, computeBoxes, effectiveScale, hudZone, layoutFor, orientOf,
  overlapping, reserveFromBoxes, touchReserve, type Box, type Insets, type TouchControlId, type TouchPos, type TouchViewport,
} from './touch-layout';
import { STATION_ZONE_LABEL, editorBarSpot, hudBoxToPos, type HudItemId, type HudZone } from './hud-layout';
import { HudButtons, type HudState } from './hud-buttons';

// Layout data and geometry live in ./touch-layout (DOM-free, unit-tested); re-exported for older imports.
export { TOUCH_LAYOUT, TOUCH_LAYOUTS, touchReserve, type TouchLayout } from './touch-layout';


/** Default reserves per orientation (CSS fallback; JS sets them inline once the layout is customised) and the
 *  context-action button size. Positions are inline styles (applyLayout). */
function layoutCss(): string {
  const L = 'env(safe-area-inset-left, 0px)', R = 'env(safe-area-inset-right, 0px)', B = 'env(safe-area-inset-bottom, 0px)';
  return TOUCH_LAYOUTS.map(({ media, layout: l }) => {
    const r = touchReserve(l);
    return `@media ${media} {
html[data-touch-controls="on"] { --tc-lw: calc(${r.lw}px + ${L}); --tc-lh: calc(${r.lh}px + ${B}); --tc-rw: calc(${r.rw}px + ${R});
  --tc-rh: calc(${r.rh}px + ${B}); --tc-floor: calc(${r.floor}px + ${B}); }
html[data-touch-controls="on"][data-ctx-actions="on"] { --tc-rh: calc(${Math.max(r.rh, l.ctxActions.bottom + l.ctxActions.h)}px + ${B}); }
.ahoy-touch .ctxa .btn { min-width: ${l.ctxActions.w}px; height: ${l.ctxActions.h}px; }
}`;
  }).join('\n');
}

const CSS = `
.ahoy-touch { position: fixed; inset: 0; z-index: 5; pointer-events: none; display: none;
  font-family: system-ui, sans-serif; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.ahoy-touch.on { display: block; }
.ahoy-touch * { box-sizing: border-box; }
.ahoy-touch [data-tc] { position: absolute; }
.ahoy-touch .tc { pointer-events: auto; touch-action: none; -webkit-tap-highlight-color: transparent; }
.ahoy-touch .stick { border-radius: 50%;
  background: radial-gradient(circle, rgba(10,24,40,.25) 0 55%, rgba(10,24,40,.45) 56% 100%);
  border: 2px solid rgba(232,214,170,.55); box-shadow: 0 2px 10px rgba(0,0,0,.35); }
.ahoy-touch .stick.hidden, .ahoy-touch .btn.hidden { display: none; }
.ahoy-touch .stick.sprint { border-color: rgba(255,196,90,.95); }
.ahoy-touch .stick.sprint .knob { background: radial-gradient(circle at 35% 30%, #fff0c8, #ffb347 60%, #b5651d); animation: ahoy-knob-pulse .5s ease-in-out infinite alternate; }
@keyframes ahoy-knob-pulse { from { box-shadow: 0 3px 8px rgba(0,0,0,.45), 0 0 4px rgba(255,190,80,.4); } to { box-shadow: 0 3px 8px rgba(0,0,0,.45), 0 0 18px rgba(255,190,80,.9); } }
.ahoy-touch .stick-lock { position: absolute; left: 50%; top: -58px; transform: translateX(-50%); display: none; flex-direction: column; align-items: center; gap: 2px;
  padding: 5px 10px; border-radius: 12px; background: rgba(10,24,40,.55); border: 2px solid rgba(232,214,170,.55); color: #f3e6c6;
  font: 700 10px/1 system-ui, sans-serif; letter-spacing: .08em; white-space: nowrap; pointer-events: none; }
.ahoy-touch .stick-lock .arrow { font-size: 12px; }
.ahoy-touch .stick-lock.show { display: flex; }
.ahoy-touch .stick-lock.armed { border-color: #ffc45a; color: #ffd98a; background: rgba(60,38,8,.75); }
.ahoy-touch .stick-lock.on { display: flex; border-color: #ffc45a; color: #1b1204; background: #ffc45a; }
@media (prefers-reduced-motion: reduce) { .ahoy-touch .stick.sprint .knob { animation: none; } }
.ahoy-touch .knob { position: absolute; left: 50%; top: 50%; width: 58px; height: 58px; margin: -29px 0 0 -29px; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #fff6dc, #d9b86a 60%, #8a6a2a); border: 2px solid rgba(40,26,8,.6);
  box-shadow: 0 3px 8px rgba(0,0,0,.45); will-change: transform; }
.ahoy-touch .stick-label { position: absolute; left: 0; right: 0; bottom: -17px; text-align: center; font: 700 11px/1 system-ui, sans-serif;
  color: #f3e6c6; text-shadow: 0 1px 2px #000; letter-spacing: .08em; pointer-events: none; }
.ahoy-touch .sail-col { pointer-events: none; }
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
.ahoy-touch .btn.ctx.ret.cancel { background: radial-gradient(circle at 40% 30%, rgba(190,60,50,.97), rgba(90,18,16,.97)); }
.ahoy-touch .btn.view { border-radius: 10px; padding: 0 3px; font-size: 10px; line-height: 1.1; letter-spacing: 0; text-align: center; overflow: hidden; }
.ahoy-touch .btn.autofire { border-radius: 10px; font-size: 10px; }
.ahoy-touch .btn.autofire.on { background: radial-gradient(circle at 40% 30%, rgba(60,150,80,.95), rgba(20,70,34,.95)); }
.ahoy-touch .btn.autofire.off { background: radial-gradient(circle at 40% 30%, rgba(160,50,40,.95), rgba(70,18,14,.95)); }
.ahoy-touch .sail-level { position: absolute; width: 48px; text-align: center; font: 800 11px/1.1 system-ui, sans-serif; color: #f3e6c6;
  text-shadow: 0 1px 2px #000; pointer-events: none; }
.ahoy-touch .ctxa { display: flex; flex-direction: column-reverse; flex-wrap: wrap-reverse; align-content: flex-start; align-items: flex-end; gap: 8px; pointer-events: none; transform-origin: 100% 100%; }
.ahoy-touch .ctxa .btn { position: relative; flex-direction: row; gap: 6px; padding: 0 14px; border-radius: 14px; font-size: 12px;
  background: radial-gradient(circle at 40% 30%, rgba(150,120,40,.95), rgba(70,52,10,.95)); }
/* Weapon-action button: steel/crimson so it reads as combat, same reserved slot as every action (no overlap), clear pressed state. */
.ahoy-touch .ctxa .btn.ctx-weapon { font-weight: 700; background: radial-gradient(circle at 40% 30%, rgba(190,60,50,.97), rgba(90,18,16,.97)); border: 2px solid rgba(255,220,200,.55); }
.ahoy-touch .ctxa .btn.ctx-jump { font-weight: 700; background: radial-gradient(circle at 40% 30%, rgba(70,150,110,.97), rgba(20,70,52,.97)); border: 2px solid rgba(210,255,230,.5); }
.ahoy-touch .ctxa .btn.ctx-jump.pressed { transform: scale(.92); filter: brightness(1.35); box-shadow: 0 0 14px rgba(120,255,180,.7); }
.ahoy-touch .ctxa .btn.ctx-weapon.pressed { transform: scale(.92); filter: brightness(1.35); box-shadow: 0 0 14px rgba(255,120,90,.8); }
.ahoy-touch .ctxa .btn .ico { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; }
.ahoy-touch .ctxa .btn .ico svg { width: 100%; height: 100%; }

/* Button layout editor: the layer rises above the UI; every item is draggable and outlined. */
.ahoy-touch.editing { z-index: 60; }
.ahoy-touch.editing [data-tc] { pointer-events: auto; touch-action: none; cursor: grab;
  outline: 2px dashed rgba(255,226,150,.9); outline-offset: 4px; }
.ahoy-touch.editing [data-tc] .tc { pointer-events: none; }
.ahoy-touch.editing [data-tc].dragging { cursor: grabbing; outline: 2px solid #fff; z-index: 2; }
.ahoy-touch.editing [data-tc].overlap { outline: 2px solid #ff6a55; }
.ahoy-touch.editing .dim { opacity: 1; }
/* HUD buttons in the editor: stand-ins over the real ones (which sit in #ui under the veil), and the keep-clear zones. */
.ahoy-hud-edit { position: fixed; inset: 0; z-index: 60; pointer-events: none; font-family: system-ui, sans-serif;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.ahoy-hud-edit * { box-sizing: border-box; }
.ahoy-hud-edit .tc-zone { position: absolute; display: flex; align-items: flex-start; justify-content: center; pointer-events: none;
  border: 2px dashed rgba(140, 200, 255, .55); border-radius: 10px; background: rgba(140, 200, 255, .08);
  font: 700 11px/1.2 system-ui, sans-serif; letter-spacing: .08em; color: rgba(190, 225, 255, .8); text-align: center; padding: 4px; }
.ahoy-hud-edit .hud-ghost { position: absolute; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  pointer-events: auto; touch-action: none; cursor: grab; border-radius: 8px; overflow: hidden;
  color: #fff4d8; font: 800 9px/1 system-ui, sans-serif; letter-spacing: .06em; text-transform: uppercase; text-shadow: 0 1px 2px #000;
  background: radial-gradient(circle at 40% 30%, rgba(60,80,104,.96), rgba(18,30,46,.96)); border: 2px solid rgba(232,214,170,.7);
  box-shadow: 0 2px 8px rgba(0,0,0,.45); outline: 2px dashed rgba(255,226,150,.9); outline-offset: 3px; }
.ahoy-hud-edit .hud-ghost .gi { display: inline-flex; width: 18px; height: 18px; }
.ahoy-hud-edit .hud-ghost .gi svg { width: 100%; height: 100%; }
.ahoy-hud-edit .hud-ghost.dragging { cursor: grabbing; outline: 2px solid #fff; z-index: 2; }
.ahoy-hud-edit .hud-ghost.overlap { outline: 2px solid #ff6a55; }
.ahoy-hud-edit[hidden], .ahoy-hud-edit [hidden] { display: none !important; }
.ahoy-tc-veil { position: fixed; inset: 0; z-index: 59; background: rgba(3, 10, 18, .55); touch-action: none; }
.ahoy-tc-veil[hidden], .ahoy-tc-editor[hidden], .ahoy-tc-editor [hidden] { display: none !important; }
.ahoy-tc-editor { position: fixed; z-index: 61; left: 50%; transform: translateX(-50%);
  top: calc(8px + env(safe-area-inset-top, 0px)); width: min(620px, calc(100vw - 16px));
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 14px; padding: 8px 12px;
  font: 600 13px/1.2 system-ui, sans-serif; color: #f3e6c6; background: rgba(7, 18, 30, .96);
  border: 1px solid rgba(236, 201, 110, .45); border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.5);
  transition: opacity .15s; user-select: none; -webkit-user-select: none; }
.ahoy-tc-editor.faded { opacity: .15; pointer-events: none; }
.ahoy-tc-editor .tce-text { flex: 1 1 220px; min-width: 0; cursor: move; touch-action: none; }
.ahoy-tc-editor .tce-title { font-size: 14px; font-weight: 800; letter-spacing: .03em; color: #f6d77e; }
.ahoy-tc-editor .tce-sub { margin-top: 2px; font-weight: 500; font-size: 12px; color: #c9bc9c; }
.ahoy-tc-editor .tce-warn { margin-top: 2px; font-size: 12px; color: #ff9a8a; }
.ahoy-tc-editor .tce-note { margin-top: 2px; font-weight: 500; font-size: 12px; color: #9fc4e0; }
.ahoy-tc-editor .tce-field { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.ahoy-tc-editor .tce-field input { width: 104px; height: 44px; margin: 0; accent-color: #e7b94c; }
.ahoy-tc-editor .tce-val { display: inline-block; min-width: 3.2em; font-variant-numeric: tabular-nums; color: #fff; }
.ahoy-tc-editor .tce-btns { display: inline-flex; gap: 8px; }
.ahoy-tc-editor button { min-height: 44px; min-width: 76px; padding: 0 14px; border-radius: 8px; cursor: pointer;
  font: 800 13px/1 system-ui, sans-serif; letter-spacing: .05em; text-transform: uppercase;
  color: #f3e6c6; background: rgba(30, 48, 68, .95); border: 1px solid rgba(236, 201, 110, .5); }
.ahoy-tc-editor button.primary { color: #1a1206; background: linear-gradient(#f2cf6e, #c99a32); border-color: #f6dc8e; }
@media (max-width: 480px) {
  .ahoy-tc-editor { gap: 4px 10px; }
  .ahoy-tc-editor .tce-field input { width: 76px; }
}
/* Short screens (phones on their side): one row, so the bar fits between the HUD's top row and the controls. */
@media (max-height: 500px) {
  .ahoy-tc-editor { width: min(780px, calc(100vw - 16px)); gap: 4px 10px; padding: 6px 10px; }
  .ahoy-tc-editor .tce-text { flex-basis: 160px; }
  .ahoy-tc-editor .tce-sub { display: none; }
  .ahoy-tc-editor .tce-field input { width: 76px; }
}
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
  private stickLock: HTMLDivElement;
  private lockArmed = false;
  private shown = false;
  private coarse: MediaQueryList | null;
  private lastSig = '';
  private viewBtn: HTMLDivElement;
  private autoFireBtn: HTMLDivElement;
  /** HUD hook: contextual actions (ui/context-actions.ts) as touch buttons above the cluster. */
  private ctxWrap: HTMLDivElement;
  private ctxKey = '';

  // Layout (./touch-layout): one positioned element per movable item.
  private items = {} as Record<TouchControlId, HTMLElement>;
  private boxes: Record<TouchControlId, Box> | null = null;
  private layoutKey = '';
  private safe: Insets = { t: 0, r: 0, b: 0, l: 0 };
  private safeProbe: HTMLDivElement;
  private reserveInline = false;
  /** Size multiplier in use (effectiveScale). */
  private scale = 1;

  // HUD buttons (MAP, CREW, SKILLS, CARGO, REPAIRS, CHAT): placed by ./hud-buttons, dragged in the same editor.
  private hud: HudButtons;
  private hudState: HudState | null = null;
  private hudDrag: { id: HudItemId; pos: TouchPos } | null = null;
  private ghostLayer: HTMLDivElement;
  private ghosts = new Map<HudItemId, HTMLDivElement>();
  private zoneEls: HTMLDivElement[] = [];
  private enabled = false;
  private hudRaf = 0;

  // Button layout editor.
  private editing = false;
  private veil: HTMLDivElement;
  private editor: HTMLDivElement;
  private edOrient: HTMLElement;
  private edNote: HTMLElement;
  private edSig = '';
  private edWarn: HTMLElement;
  private edSize: HTMLInputElement;
  private edSizeVal: HTMLElement;
  private edOpacity: HTMLInputElement;
  private edOpacityVal: HTMLElement;
  /** The bar's spot once the player dragged it (by its text); otherwise it places itself off the buttons. */
  private barMoved: { left: number; top: number } | null = null;
  private drag: { kind: 'tc' | 'hud' | 'bar'; id: string; pointerId: number; offX: number; offY: number; el: HTMLElement } | null = null;
  /** The item being dragged and its live spot (saved on release). */
  private dragPos: { id: TouchControlId; pos: { x: number; y: number } } | null = null;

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
    this.stickLock = document.createElement('div');
    this.stickLock.className = 'stick-lock';
    this.stickLock.innerHTML = '<span class="arrow">▲</span>SPRINT LOCK';
    this.stick.append(this.knob, this.stickLabel, this.stickLock);
    this.stick.addEventListener('pointerdown', this.onStickDown);
    this.stick.addEventListener('pointermove', this.onStickMove);
    this.stick.addEventListener('pointerup', this.onStickUp);
    this.stick.addEventListener('pointercancel', this.onStickUp);
    this.stick.addEventListener('lostpointercapture', this.onStickUp);

    const mk = (kind: BtnKind, cls: string, html: string) => {
      const b = document.createElement('div');
      b.className = `tc btn ${cls}`;
      b.innerHTML = html;
      b.dataset.kind = kind;
      b.addEventListener('pointerdown', (e) => this.onBtnDown(e, kind, b));
      // v4: the on-board context button can be a hold (ammo crate): pointer up releases it (press(false) is idempotent).
      const up = () => { if (kind === 'primary' && !this.editing) this.input.onboard?.press(false); b.classList.remove('pressed'); };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      this.btns.set(kind, b);
      return b;
    };
    // Sail column (one movable item): + on top, the level, − at the bottom.
    const sailCol = document.createElement('div');
    sailCol.className = 'sail-col';
    const place = (el: HTMLElement, bottom: number) => { el.style.right = '0px'; el.style.bottom = `${bottom}px`; };
    const up = mk('sailUp', 'sail', '+');
    place(up, 90);
    this.sailLevel = document.createElement('div');
    this.sailLevel.className = 'sail-level';
    place(this.sailLevel, 54);
    const down = mk('sailDown', 'sail', '−');
    place(down, 0);
    sailCol.append(up, this.sailLevel, down);
    const fire = (kind: FireSide, label: string) => {
      const b = mk(kind, 'fire', `${label}<small>FIRE</small>`);
      const cd = document.createElement('div');
      cd.className = 'cd';
      b.appendChild(cd);
      this.cds.set(kind, cd);
      const rk = document.createElement('div');
      rk.className = 'rk';
      b.appendChild(rk);
      this.rks.set(kind, rk);
      return b;
    };
    const bow = fire('bow', 'BOW');
    const port = fire('port', 'PORT');
    const starboard = fire('starboard', 'STBD');
    const primary = mk('primary', 'ctx', 'JUMP');
    const ret = mk('return', 'ctx ret', 'BACK<small>TO SHIP</small>');

    this.viewBtn = mk('view', 'view', 'VIEW');
    this.autoFireBtn = mk('autoFire', 'autofire on', 'AUTO');

    this.ctxWrap = document.createElement('div');
    this.ctxWrap.className = 'ctxa';

    this.items = {
      stick: this.stick, view: this.viewBtn, autoFire: this.autoFireBtn, sail: sailCol, bow, port, starboard,
      primary, return: ret, actions: this.ctxWrap,
    };
    for (const id of TOUCH_CONTROL_IDS) this.items[id].dataset.tc = id;
    this.root.append(this.stick, this.viewBtn, this.autoFireBtn, sailCol, bow, port, starboard, primary, ret, this.ctxWrap);
    document.body.appendChild(this.root);

    // Safe-area insets for JS layout (env() is CSS-only): a hidden probe padded by them.
    this.safeProbe = document.createElement('div');
    this.safeProbe.setAttribute('aria-hidden', 'true');
    this.safeProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
    document.body.appendChild(this.safeProbe);
    this.readSafe();

    // ── Editor: veil (blocks the world), the controls above it, and a bar with size / opacity / reset / done.
    this.veil = document.createElement('div');
    this.veil.className = 'ahoy-tc-veil';
    this.veil.hidden = true;
    this.editor = document.createElement('div');
    this.editor.className = 'ahoy-tc-editor';
    this.editor.setAttribute('role', 'dialog');
    this.editor.setAttribute('aria-label', 'Button layout');
    this.editor.hidden = true;
    const text = document.createElement('div');
    text.className = 'tce-text';
    text.title = 'Drag to move this bar';
    text.addEventListener('pointerdown', (e) => {
      if (!this.editing || this.drag) return;
      e.preventDefault();
      const r = this.editor.getBoundingClientRect();
      this.drag = { kind: 'bar', id: 'bar', pointerId: e.pointerId, offX: e.clientX - r.left, offY: e.clientY - r.top, el: text };
      try { text.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    const title = document.createElement('div');
    title.className = 'tce-title';
    title.textContent = 'Drag the buttons where you like';
    const sub = document.createElement('div');
    sub.className = 'tce-sub';
    this.edOrient = document.createElement('span');
    sub.append('Saved on this device for ', this.edOrient, ' screens.');
    this.edWarn = document.createElement('div');
    this.edWarn.className = 'tce-warn';
    this.edWarn.textContent = 'Some buttons overlap (red).';
    this.edWarn.hidden = true;
    this.edNote = document.createElement('div');
    this.edNote.className = 'tce-note';
    this.edNote.textContent = 'Map, Cargo and Repairs are docked panels on wide screens (collapse them from their headers).';
    this.edNote.hidden = true;
    text.append(title, sub, this.edWarn, this.edNote);
    const slider = (label: string, min: number, max: number, onInput: (v: number) => void) => {
      const wrap = document.createElement('label');
      wrap.className = 'tce-field';
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = '5';
      input.setAttribute('aria-label', label);
      const val = document.createElement('span');
      val.className = 'tce-val';
      input.addEventListener('input', () => onInput(Number(input.value) / 100));
      wrap.append(label, input, val);
      return { wrap, input, val };
    };
    const size = slider('Size', TOUCH_SCALE.min * 100, TOUCH_SCALE.max * 100, (v) => store.updateSettings({ touchScale: v }));
    const opacity = slider('Opacity', TOUCH_OPACITY.min * 100, TOUCH_OPACITY.max * 100, (v) => store.updateSettings({ touchOpacity: v }));
    this.edSize = size.input; this.edSizeVal = size.val;
    this.edOpacity = opacity.input; this.edOpacityVal = opacity.val;
    const btn = (label: string, cls: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };
    const btns = document.createElement('div');
    btns.className = 'tce-btns';
    btns.append(
      btn('Reset', '', () => this.resetCurrent()),
      btn('Done', 'primary', () => store.setTouchEditing(false)));
    this.editor.append(text, size.wrap, opacity.wrap, btns);
    this.ghostLayer = document.createElement('div');
    this.ghostLayer.className = 'ahoy-hud-edit';
    this.ghostLayer.hidden = true;
    this.ghostLayer.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.append(this.veil, this.ghostLayer, this.editor);
    this.hud = new HudButtons(store, () => {
      // The HUD toolbars resized (shown, reflowed): place the buttons again on the next frame.
      if (this.hudRaf) return;
      this.hudRaf = requestAnimationFrame(() => { this.hudRaf = 0; this.applyHud(); });
    });

    // The UI just rendered the sea HUD (ui/index.ts): place moved buttons before this frame paints.
    document.addEventListener('ahoy:hud-render', () => this.applyHud());

    this.root.addEventListener('pointerdown', this.onEditDown, true);
    this.ghostLayer.addEventListener('pointerdown', this.onEditDown, true);
    window.addEventListener('pointermove', this.onEditMove);
    window.addEventListener('pointerup', this.onEditUp);
    window.addEventListener('pointercancel', this.onEditUp);
    window.addEventListener('keydown', (e) => {
      if (!this.editing || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      store.setTouchEditing(false);
    }, true);

    let raf = 0;
    const onResize = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; this.readSafe(); this.refresh(); });
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => { onResize(); setTimeout(onResize, 250); });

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
    this.enabled = enabled;
    document.documentElement.dataset.touchControls = enabled ? 'on' : 'off';
    // Without touch controls the editor moves only the HUD buttons, which exist at sea.
    const hudOn = this.store.mode === 'sea';
    if (this.store.touchEditing && !enabled && !hudOn) queueMicrotask(() => this.store.setTouchEditing(false));
    const editing = this.store.touchEditing && (enabled || hudOn);
    if (editing !== this.editing) this.setEditing(editing);
    const ctx = this.input.context;
    const show = enabled && (editing || (this.store.mode === 'sea' && ctx.atSea));
    if (show !== this.shown) {
      this.shown = show;
      this.root.classList.toggle('on', show);
      if (!show) this.releaseStick();
    }
    this.stickLock.classList.toggle('on', this.input.sprintLocked);
    if (editing) { if (enabled) this.applyLayout(); this.applyHud(); return; }
    this.renderContextActions(show);
    if (enabled) this.applyLayout();
    this.applyHud();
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
      this.stickLabel.textContent = swimming ? (this.input.onFoot?.state === 'on_foot' ? 'MOVE' : 'SWIM') : walk ? 'WALK' : 'STEER';
      this.viewBtn.classList.toggle('hidden', !(ctx.aboard || (swimming && !!this.input.camera)));
      this.viewBtn.classList.toggle('dim', !this.input.camera && !ob?.available);
      this.viewBtn.textContent = this.input.camera ? `VIEW: ${this.input.camera.label().toUpperCase()}` : onboard ? 'SEA VIEW' : 'DECK';
      for (const k of ['port', 'bow', 'starboard', 'sailUp', 'sailDown'] as BtnKind[]) this.btns.get(k)!.classList.toggle('hidden', overboard);
      this.sailLevel.style.display = overboard ? 'none' : '';
      const prim = this.btns.get('primary')!;
      prim.innerHTML = primaryLabel;
      prim.classList.toggle('hidden', !(ctx.aboard || swimming) || (onboard && !tl));
      prim.classList.toggle('dim', primaryDim);
      const retBtn = this.btns.get('return')!, returning = this.input.returning;
      retBtn.classList.toggle('hidden', !ctx.canReturn && !returning);
      retBtn.classList.toggle('cancel', returning);
      const retLabel = returning ? 'CANCEL<small>RETURN</small>' : 'BACK<small>TO SHIP</small>';
      if (retBtn.dataset.label !== retLabel) { retBtn.dataset.label = retLabel; retBtn.innerHTML = retLabel; }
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
      this.sailLevel.textContent = this.input.localSail >= SPEED5_SAIL_LEVEL ? 'SPEED 5' : `SAIL ${this.input.localSail}`;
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

  // ───────── Layout ─────────

  private readSafe(): void {
    const cs = getComputedStyle(this.safeProbe);
    const px = (v: string) => Math.max(0, parseFloat(v) || 0);
    this.safe = { t: px(cs.paddingTop), r: px(cs.paddingRight), b: px(cs.paddingBottom), l: px(cs.paddingLeft) };
  }

  private viewport(): TouchViewport {
    return { w: window.innerWidth, h: window.innerHeight, safe: this.safe };
  }

  /** Place every item (saved spot or default corner spot, scaled, clamped on screen) and publish the UI reserves. */
  private applyLayout(force = false): void {
    const vp = this.viewport();
    if (vp.w <= 0 || vp.h <= 0) return;
    const st = this.store.settings;
    const orient = orientOf(vp);
    let custom = st.touchLayout[orient];
    if (this.dragPos) custom = { ...custom, [this.dragPos.id]: this.dragPos.pos };
    const scale = effectiveScale(vp, st.touchScale);
    this.scale = scale;
    const ctxOn = document.documentElement.dataset.ctxActions === 'on';
    const key = `${vp.w}|${vp.h}|${vp.safe.t},${vp.safe.r},${vp.safe.b},${vp.safe.l}|${scale}|${st.touchOpacity}|${JSON.stringify(custom ?? null)}|${ctxOn}|${this.editing}`;
    if (!force && key === this.layoutKey) return;
    this.layoutKey = key;

    const boxes = computeBoxes(vp, scale, custom);
    this.boxes = boxes;
    const base = anchors(layoutFor(orient));
    const sc = scale === 1 ? '' : String(scale);
    for (const id of TOUCH_CONTROL_IDS) {
      const el = this.items[id], b = boxes[id], an = base[id];
      if (id === 'actions') {
        // Stacks upward from its bottom-right corner (scaled from there).
        el.style.right = `${Math.round(vp.w - b.left - b.w)}px`;
        el.style.bottom = `${Math.round(vp.h - b.top - b.h)}px`;
        // Too many buttons for the height above the slot (on-foot combat adds up to 3): wrap into a second column to the
        // left instead of running off the top of a short landscape screen. Unscaled px (the element is scaled).
        el.style.maxHeight = `${Math.round(Math.max(b.h, b.top + b.h - 8) / (scale || 1))}px`;
      } else {
        // Base size, centred on the box; `scale` (centre origin) makes it the box's size.
        el.style.width = `${an.w}px`;
        el.style.height = `${an.h}px`;
        el.style.left = `${Math.round(b.left + (b.w - an.w) / 2)}px`;
        el.style.top = `${Math.round(b.top + (b.h - an.h) / 2)}px`;
      }
      if (el.style.scale !== sc) el.style.scale = sc;
    }
    this.root.style.opacity = st.touchOpacity < 1 ? String(st.touchOpacity) : '';

    // Reserves: the generated CSS covers the default layout; anything custom publishes the real boxes.
    const html = document.documentElement.style;
    if (custom || scale !== 1) {
      const r = reserveFromBoxes(boxes, vp, ctxOn);
      html.setProperty('--tc-lw', `${r.lw}px`);
      html.setProperty('--tc-lh', `${r.lh}px`);
      html.setProperty('--tc-rw', `${r.rw}px`);
      html.setProperty('--tc-rh', `${r.rh}px`);
      html.setProperty('--tc-floor', `${r.floor}px`);
      this.reserveInline = true;
    } else if (this.reserveInline) {
      for (const k of ['--tc-lw', '--tc-lh', '--tc-rw', '--tc-rh', '--tc-floor']) html.removeProperty(k);
      this.reserveInline = false;
    }

  }

  // ───────── HUD buttons ─────────

  /** Place the HUD buttons around the touch controls (./hud-buttons); in edit mode, redraw the editor. */
  private applyHud(): void {
    const vp = this.viewport();
    if (vp.w <= 0 || vp.h <= 0) return;
    let touchBoxes: Box[] | null = null;
    if (this.enabled && this.boxes) {
      const ctxOn = document.documentElement.dataset.ctxActions === 'on';
      touchBoxes = TOUCH_CONTROL_IDS.filter((id) => id !== 'actions' || ctxOn || this.editing).map((id) => this.boxes![id]);
    }
    const sig = this.enabled ? `${this.layoutKey}|${touchBoxes?.length}` : 'off';
    this.hudState = this.hud.update(vp, touchBoxes, sig, this.hudDrag);
    if (this.editing) this.syncEditor(vp);
  }

  /** Editor: HUD stand-ins and zones, overlap warnings, the bar's sliders, text and spot (off the buttons). */
  private syncEditor(vp: TouchViewport): void {
    const st = this.store.settings, hs = this.hudState;
    const sig = `${this.layoutKey}|${JSON.stringify(hs)}|${st.touchScale}|${st.touchOpacity}|${this.enabled}|${!!this.drag}|${vp.w}x${vp.h}`;
    if (sig === this.edSig) return;
    this.edSig = sig;
    const key = hs?.key ?? orientOf(vp);
    this.edOrient.textContent = key === 'roomy' ? 'wide' : key;
    this.edNote.hidden = !hs?.roomy;
    this.edSize.parentElement!.hidden = !this.enabled;
    this.edOpacity.parentElement!.hidden = !this.enabled;

    // Keep-clear zones.
    const zones: HudZone[] = hs?.zones ?? (this.enabled ? [{ box: hudZone(vp), label: STATION_ZONE_LABEL }] : []);
    while (this.zoneEls.length < zones.length) {
      const z = document.createElement('div');
      z.className = 'tc-zone';
      this.ghostLayer.prepend(z);
      this.zoneEls.push(z);
    }
    this.zoneEls.forEach((el, i) => {
      const z = zones[i];
      el.hidden = !z;
      if (!z) return;
      if (el.textContent !== z.label) el.textContent = z.label;
      Object.assign(el.style, { left: `${Math.round(z.box.left)}px`, top: `${Math.round(z.box.top)}px`, width: `${Math.round(z.box.w)}px`, height: `${Math.round(z.box.h)}px` });
    });

    // A stand-in over every movable HUD button of this layout.
    const shown = new Set<HudItemId>();
    for (const it of hs?.items ?? []) {
      let g = this.ghosts.get(it.id);
      if (!g) {
        g = document.createElement('div');
        g.className = 'hud-ghost';
        g.dataset.hud = it.id;
        g.setAttribute('aria-label', `Move ${it.label}`);
        const ico = document.createElement('span');
        ico.className = 'gi';
        ico.innerHTML = it.icon; // our own SVG markup, copied from the real button
        const lbl = document.createElement('span');
        lbl.textContent = it.label;
        g.append(ico, lbl);
        this.ghosts.set(it.id, g);
        this.ghostLayer.append(g);
      }
      shown.add(it.id);
      g.hidden = false;
      Object.assign(g.style, { left: `${Math.round(it.box.left)}px`, top: `${Math.round(it.box.top)}px`, width: `${Math.round(it.box.w)}px`, height: `${Math.round(it.box.h)}px` });
    }
    for (const [id, g] of this.ghosts) if (!shown.has(id)) g.hidden = true;

    // Overlaps (touch controls may overlap each other; HUD buttons are pushed clear, so they only flag with no room).
    const all: Record<string, Box> = {};
    if (this.enabled && this.boxes) for (const id of TOUCH_CONTROL_IDS) all[id] = this.boxes[id];
    for (const it of hs?.items ?? []) all[`hud:${it.id}`] = it.box;
    const hit = overlapping<string>(all);
    for (const id of TOUCH_CONTROL_IDS) this.items[id].classList.toggle('overlap', hit.has(id));
    for (const [id, g] of this.ghosts) g.classList.toggle('overlap', hit.has(`hud:${id}`));
    this.edWarn.hidden = hit.size === 0;

    const sizePct = Math.round(st.touchScale * 100), opPct = Math.round(st.touchOpacity * 100);
    if (document.activeElement !== this.edSize) this.edSize.value = String(sizePct);
    if (document.activeElement !== this.edOpacity) this.edOpacity.value = String(opPct);
    this.edSizeVal.textContent = `${sizePct}%`;
    this.edOpacityVal.textContent = `${opPct}%`;

    // The bar sits where it hides the fewest buttons, HUD buttons first (it fades while a button is dragged, so it
    // stays put meanwhile); once the player has dragged the bar itself, it stays where they put it.
    if (!this.drag) {
      const r = this.editor.getBoundingClientRect();
      const spot = this.barMoved ?? editorBarSpot(vp, { w: r.width, h: r.height }, [
        ...(hs?.items ?? []).map((it) => ({ box: it.box, weight: 4 })),
        ...(this.enabled && this.boxes ? TOUCH_CONTROL_IDS.map((id) => ({ box: this.boxes![id], weight: 1 })) : []),
      ]);
      this.placeBar(spot.left, spot.top, r.width, r.height);
    }
  }

  private placeBar(left: number, top: number, w: number, h: number): void {
    const vp = this.viewport();
    const l = Math.max(vp.safe.l, Math.min(vp.w - vp.safe.r - w, left));
    const t = Math.max(vp.safe.t, Math.min(vp.h - vp.safe.b - h, top));
    Object.assign(this.editor.style, { left: `${Math.round(l)}px`, top: `${Math.round(t)}px`, transform: 'none' });
  }

  // ───────── Layout editor ─────────

  private setEditing(on: boolean): void {
    this.editing = on;
    this.root.classList.toggle('editing', on);
    this.veil.hidden = !on;
    this.editor.hidden = !on;
    this.ghostLayer.hidden = !on;
    this.drag = null;
    this.dragPos = null;
    this.hudDrag = null;
    this.edSig = '';
    this.barMoved = null;
    Object.assign(this.editor.style, { left: '', top: '', transform: '' });
    this.editor.classList.remove('faded');
    if (on) {
      this.releaseStick();
      // Show every control with a neutral label so all of them can be placed.
      for (const el of Array.from(this.root.querySelectorAll('.hidden, .dim, .pressed'))) el.classList.remove('hidden', 'dim', 'pressed');
      this.sailLevel.style.display = '';
      this.sailLevel.textContent = 'SAIL';
      this.stickLabel.textContent = 'STEER';
      this.btns.get('primary')!.innerHTML = 'JUMP<small>CLIMB · USE</small>';
      this.btns.get('return')!.innerHTML = 'BACK<small>TO SHIP</small>';
      this.viewBtn.textContent = 'VIEW';
      if (!this.autoFireBtn.innerHTML.startsWith('AUTO<small>')) this.autoFireBtn.innerHTML = 'AUTO<small>ON</small>';
      const ph = document.createElement('div');
      ph.className = 'btn ctxa-btn';
      ph.textContent = 'ACTIONS';
      this.ctxWrap.replaceChildren(ph);
      this.ctxKey = 'edit';
    } else {
      for (const id of TOUCH_CONTROL_IDS) this.items[id].classList.remove('overlap', 'dragging');
      for (const g of this.ghosts.values()) g.classList.remove('overlap', 'dragging');
      this.lastSig = '';
      this.ctxKey = 'stale';
    }
    this.layoutKey = '';
  }

  /** Reset this layout: the touch controls' spots for this orientation, their size and opacity (when they are on),
   *  and the HUD buttons' spots for the current HUD layout. */
  private resetCurrent(): void {
    const st = this.store.settings;
    const hudLayout = { ...st.hudLayout };
    if (this.hudState) delete hudLayout[this.hudState.key];
    if (!this.enabled) { this.store.updateSettings({ hudLayout }); return; }
    const touchLayout = { ...st.touchLayout };
    delete touchLayout[orientOf(this.viewport())];
    this.store.updateSettings({ touchLayout, touchScale: TOUCH_SCALE.def, touchOpacity: TOUCH_OPACITY.def, hudLayout });
  }

  private onEditDown = (e: PointerEvent): void => {
    if (!this.editing) return;
    const el = (e.target as Element | null)?.closest<HTMLElement>('[data-tc], [data-hud]');
    if (!el || !(this.root.contains(el) || this.ghostLayer.contains(el))) return;
    // Capture phase on the layer: the control's own handler (fire, sail, stick…) never sees the press.
    e.preventDefault();
    e.stopPropagation();
    if (this.drag) return;
    const hudId = el.dataset.hud as HudItemId | undefined;
    const b = hudId ? this.hudState?.items.find((it) => it.id === hudId)?.box : this.boxes?.[el.dataset.tc as TouchControlId];
    if (!b) return;
    this.drag = { kind: hudId ? 'hud' : 'tc', id: (hudId ?? el.dataset.tc)!, pointerId: e.pointerId, offX: e.clientX - b.left, offY: e.clientY - b.top, el };
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    el.classList.add('dragging');
    this.editor.classList.add('faded');
  };

  private onEditMove = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    e.preventDefault();
    if (d.kind === 'bar') {
      const r = this.editor.getBoundingClientRect();
      this.placeBar(e.clientX - d.offX, e.clientY - d.offY, r.width, r.height);
      const now = this.editor.getBoundingClientRect();
      this.barMoved = { left: now.left, top: now.top };
      return;
    }
    if (d.kind === 'hud') {
      const b = this.hudState?.items.find((it) => it.id === d.id)?.box;
      if (!b) return;
      this.hudDrag = { id: d.id as HudItemId, pos: hudBoxToPos({ left: e.clientX - d.offX, top: e.clientY - d.offY, w: b.w, h: b.h }, this.viewport()) };
      this.applyHud();
      return;
    }
    if (!this.boxes) return;
    const b = this.boxes[d.id as TouchControlId];
    const pos = boxToPos({ left: e.clientX - d.offX, top: e.clientY - d.offY, w: b.w, h: b.h }, this.viewport());
    this.dragPos = { id: d.id as TouchControlId, pos };
    this.applyLayout();
    this.applyHud();
  };

  private onEditUp = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    this.drag = null;
    if (d.kind === 'bar') { this.edSig = ''; return; }
    d.el.classList.remove('dragging');
    this.editor.classList.remove('faded');
    if (d.kind === 'hud') {
      const hs = this.hudState;
      // Save where the button actually landed (pushed clear of everything), not the raw finger spot.
      const landed = this.hudDrag ? hs?.items.find((it) => it.id === d.id)?.box : undefined;
      this.hudDrag = null;
      if (landed && hs) {
        const layout = this.store.settings.hudLayout;
        this.store.updateSettings({ hudLayout: { ...layout, [hs.key]: { ...layout[hs.key], [d.id]: hudBoxToPos(landed, this.viewport()) } } });
      }
      this.applyHud();
      return;
    }
    const moved = this.dragPos;
    this.dragPos = null;
    if (moved) {
      const orient = orientOf(this.viewport());
      const layout = this.store.settings.touchLayout;
      this.store.updateSettings({ touchLayout: { ...layout, [orient]: { ...layout[orient], [moved.id]: moved.pos } } });
    }
    this.applyLayout(true);
    this.applyHud();
  };

  /** Registered contextual actions (shown only at sea with the controls up); <html data-ctx-actions> reserves the slot. */
  private renderContextActions(show: boolean): void {
    const list = show ? visibleContextActions() : [];
    const key = list.map((a) => `${a.id}:${a.label}:${a.icon ?? ''}:${a.cls ?? ''}`).join('|');
    if (key === this.ctxKey) return;
    this.ctxKey = key;
    if (list.length) document.documentElement.dataset.ctxActions = 'on';
    else delete document.documentElement.dataset.ctxActions;
    this.ctxWrap.replaceChildren(...list.map((a) => {
      const b = document.createElement('div');
      b.className = `tc btn ctxa-btn${a.cls ? ' ' + a.cls : ''}`;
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
        if (a.id !== 'land:run') this.input.cancelSprintLock();    // attacking, aiming or any other action ends the Sprint Lock
        contextActions().find((x) => x.id === a.id)?.onPress();
      });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => {
        if (b.classList.contains('pressed')) contextActions().find((x) => x.id === a.id)?.onRelease?.();
        b.classList.remove('pressed');
      });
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
    this.input.cancelSprintLock(); this.stickLock.classList.remove('on');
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
    const rx = e.clientX - (r.left + r.width / 2), ry = e.clientY - (r.top + r.height / 2);
    let dx = rx, dy = ry;
    const l = Math.hypot(dx, dy);
    if (l > R) { dx *= R / l; dy *= R / l; }
    // The knob moves in the stick's own (unscaled) pixels, and stays on its travel circle however far the thumb goes.
    const s = this.scale || 1;
    this.knob.style.transform = `translate(${(dx / s).toFixed(1)}px,${(dy / s).toFixed(1)}px)`;
    // The input gets the thumb's real distance in stick radii (it can be > 1): the input decides walk / run / sprint / lock from it.
    const nx = rx / R, ny = -ry / R;
    this.input.setTouchStick(nx, ny);
    const ashore = this.input.onFoot?.state === 'on_foot';
    this.stick.classList.toggle('sprint', ashore && this.input.stickIsRunning);
    this.lockArmed = ashore && sprintLockArmed(nx, ny);
    this.stickLock.classList.toggle('show', ashore && this.input.stickIsRunning && ny > 0);
    this.stickLock.classList.toggle('armed', this.lockArmed);
  }

  private releaseStick(): void {
    const id = this.stickPointer;
    this.stickPointer = null;
    if (id !== null) {
      try { this.stick.releasePointerCapture(id); } catch { /* ignore */ }
    }
    this.knob.style.transform = '';
    this.stick.classList.remove('sprint');
    this.stickLock.classList.remove('show', 'armed');
    // Let go over the Sprint Lock: keep sprinting forward hands-free; anywhere else the character stops.
    if (this.lockArmed) { this.lockArmed = false; this.input.engageSprintLock(); this.stickLock.classList.add('on'); }
    else { this.lockArmed = false; this.input.setTouchStick(0, 0); }
  }
}

/** touchLabel() text is plain; the button uses innerHTML for its <small> sub-line. */
function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
