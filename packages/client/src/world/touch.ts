// On-screen touch controls (W3), in their own fixed container appended to <body> at z-index 5 (seam 8): under the UI
// (z 10, pointer-events none on its root) so touches reach us except over UI panels. The container itself is
// pointer-events none; only the controls take touches, so a drag on empty water still reaches the camera (orbit /
// pinch). Shown when settings.touchControls is 'on', or 'auto' on a coarse-pointer device; hidden in the lobby.
//   Left: virtual stick — steer while sailing, swim direction (camera-relative) while swimming.
//   Right: sail −/+, port / bow / starboard fire; contextual JUMP / CLIMB and BACK (return to ship).
// Every control tracks its own pointerId with pointer capture, so several fingers work at once.
// Sets <html data-touch-controls="on|off"> so the UI layer can make room (occupied regions: see TOUCH_LAYOUT).
import { CANNON, type FireSide } from '@ahoy/shared';
import type { Store } from '../state/store';
import type { SailingInput } from './input';

/** Screen regions the controls occupy (CSS px from the bottom corners) — documented for the UI lane. */
export const TOUCH_LAYOUT = {
  stick: { left: 14, bottom: 204, size: 128 },
  cluster: { right: 10, bottom: 196, width: 186, height: 196 },
};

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
.ahoy-touch .btn.sail { width: 48px; height: 48px; border-radius: 12px; font-size: 22px; }
.ahoy-touch .btn.ctx { width: 62px; height: 52px; border-radius: 14px; background: radial-gradient(circle at 40% 30%, rgba(40,120,140,.95), rgba(10,50,64,.95)); }
.ahoy-touch .btn.ctx.ret { background: radial-gradient(circle at 40% 30%, rgba(150,120,40,.95), rgba(70,52,10,.95)); }
.ahoy-touch .sail-level { position: absolute; width: 48px; text-align: center; font: 800 11px/1.1 system-ui, sans-serif; color: #f3e6c6;
  text-shadow: 0 1px 2px #000; pointer-events: none; }
`;

type BtnKind = 'port' | 'bow' | 'starboard' | 'sailUp' | 'sailDown' | 'primary' | 'return';

export class TouchControls {
  private root: HTMLDivElement;
  private stick: HTMLDivElement;
  private knob: HTMLDivElement;
  private stickLabel: HTMLDivElement;
  private btns = new Map<BtnKind, HTMLDivElement>();
  private cds = new Map<FireSide, HTMLDivElement>();
  private sailLevel: HTMLDivElement;
  private stickPointer: number | null = null;
  private shown = false;
  private coarse: MediaQueryList | null;
  private lastSig = '';

  constructor(private store: Store, private input: SailingInput) {
    if (!document.getElementById('ahoy-touch-css')) {
      const st = document.createElement('style');
      st.id = 'ahoy-touch-css';
      st.textContent = CSS;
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
      const up = () => b.classList.remove('pressed');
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
    };
    fire('bow', 'BOW', 89, 72);
    fire('port', 'PORT', 124, 6);
    fire('starboard', 'STBD', 56, 6);
    mk('primary', 'ctx', 'JUMP', 116, 140);
    mk('return', 'ctx ret', 'BACK<small>TO SHIP</small>', 48, 140);

    this.root.append(this.stick, cluster);
    document.body.appendChild(this.root);

    store.subscribe(() => this.refresh());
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
    if (!show) return;

    const swimming = ctx.phase === 'swimming' && ctx.alive;
    const overboard = ctx.phase !== null;
    const stickOn = ctx.aboard || swimming;
    const primaryLabel = ctx.aboard ? 'JUMP<small>OVERBOARD</small>' : 'CLIMB<small>ABOARD</small>';
    const sig = `${ctx.alive}|${ctx.aboard}|${ctx.phase}|${stickOn}|${ctx.canClimb}|${ctx.canJump}|${ctx.canReturn}`;
    if (sig !== this.lastSig) {
      this.lastSig = sig;
      this.stick.classList.toggle('hidden', !stickOn);
      if (!stickOn) this.releaseStick();
      this.stickLabel.textContent = swimming ? 'SWIM' : 'STEER';
      for (const k of ['port', 'bow', 'starboard', 'sailUp', 'sailDown'] as BtnKind[]) this.btns.get(k)!.classList.toggle('hidden', overboard);
      this.sailLevel.style.display = overboard ? 'none' : '';
      const prim = this.btns.get('primary')!;
      prim.innerHTML = primaryLabel;
      prim.classList.toggle('hidden', !(ctx.aboard || swimming));
      prim.classList.toggle('dim', ctx.aboard ? !ctx.canJump : !ctx.canClimb);
      this.btns.get('return')!.classList.toggle('hidden', !ctx.canReturn);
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
        this.btns.get(side)!.classList.toggle('dim', (ship?.ammo ?? 1) <= 0);
      }
    }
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
