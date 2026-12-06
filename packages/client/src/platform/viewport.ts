// Platform layer for the responsive pass (platform lane). Started once from main.ts: startPlatform(store).
//
// PUBLIC API for the lobby / HUD lanes (CSS first, JS when needed):
//   <html> CSS custom properties (always px, updated on resize / orientationchange / visualViewport resize+scroll):
//     --vvh        visualViewport height (fallback before JS: 100vh / 100dvh)
//     --vvw        visualViewport width
//     --kb-inset   on-screen keyboard overlap = innerHeight - visualViewport.height - visualViewport.offsetTop, >= 0
//     --safe-t / --safe-r / --safe-b / --safe-l   env(safe-area-inset-*) with 0px fallback (viewport-fit=cover is set)
//   <html> data attributes:
//     data-orient="portrait|landscape"     innerWidth vs innerHeight (layout viewport: the keyboard does not flip it)
//     data-device="phone|tablet|desktop"   platform/device.ts: coarse pointer + screen short side < 500 = phone,
//                                          coarse + >= 500 = tablet, otherwise desktop
//     data-mode="lobby|sea"                mirrors store.mode
//     data-kb="open"                       present while --kb-inset > 80px (keyboard up); absent otherwise
//     (data-touch-controls="on|off" is set separately by world/touch.ts)
//   JS:
//     getViewportState(), onViewportChange(fn)          the same values, for code that cannot use CSS
//     enterFullscreen / exitFullscreen / toggleFullscreen / isFullscreen / fullscreenSupported / isStandalone /
//     createFullscreenButton                            re-exported from ./fullscreen (call from a user gesture)
//     deviceClass / classifyDevice                      re-exported from ./device
// Also (platform.css): no pull-to-refresh / rubber-banding (overscroll-behavior: none on html/body), no double-tap zoom
// (touch-action: manipulation on html/body, panels still pan-scroll), touch-action: none on #world, and the iOS
// pinch gesture is cancelled (gesturestart/gesturechange). The phone-portrait-at-sea rotate hint is ./rotate-hint.ts.
import type { Mode } from '../state/store';
import { deviceClass, type DeviceClass } from './device';
import { RotateHint } from './rotate-hint';
import './platform.css';

export { classifyDevice, deviceClass, PHONE_MAX_SHORT_SIDE, type DeviceClass } from './device';
export { createFullscreenButton, enterFullscreen, exitFullscreen, fullscreenSupported, isFullscreen, isStandalone, toggleFullscreen } from './fullscreen';

export type Orientation = 'portrait' | 'landscape';

export interface ViewportState {
  /** visualViewport height / width in CSS px. */
  vvh: number;
  vvw: number;
  /** On-screen keyboard overlap in CSS px (0 when closed). */
  kbInset: number;
  orient: Orientation;
  device: DeviceClass;
}

/** Keyboard overlap above which <html data-kb="open"> is set (ignores small browser-chrome jitter). */
const KB_OPEN_PX = 80;

interface ModeSource { readonly mode: Mode; subscribe(fn: () => void): unknown }

let state: ViewportState = { vvh: 0, vvw: 0, kbInset: 0, orient: 'landscape', device: 'desktop' };
const listeners = new Set<(s: ViewportState) => void>();
let started = false;

export function getViewportState(): ViewportState { return state; }

/** Subscribe to viewport changes (called after the attributes/properties update). Returns an unsubscribe fn. */
export function onViewportChange(fn: (s: ViewportState) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Pure: keyboard overlap from the layout and visual viewport (exported for tests). */
export function keyboardInset(innerHeight: number, vvHeight: number, vvOffsetTop: number): number {
  return Math.max(0, Math.round(innerHeight - vvHeight - vvOffsetTop));
}

function measure(): ViewportState {
  const vv = window.visualViewport;
  const ih = window.innerHeight, iw = window.innerWidth;
  const vvh = vv ? vv.height : ih, vvw = vv ? vv.width : iw;
  return {
    vvh: Math.round(vvh), vvw: Math.round(vvw),
    kbInset: vv ? keyboardInset(ih, vv.height, vv.offsetTop) : 0,
    orient: iw > ih ? 'landscape' : 'portrait',
    device: deviceClass(),
  };
}

function setAttr(el: HTMLElement, key: string, value: string | undefined): void {
  if (value === undefined) { if (key in el.dataset) delete el.dataset[key]; }
  else if (el.dataset[key] !== value) el.dataset[key] = value;
}

/**
 * Start the platform layer. Idempotent. `store` (optional) drives data-mode and the rotate hint; pass
 * `{ rotateHint: false }` to skip the built-in hint. Returns a function that forces a re-measure.
 */
export function startPlatform(store?: ModeSource, opts: { rotateHint?: boolean } = {}): () => void {
  if (started) return apply;
  started = true;
  const root = document.documentElement;
  const hint = opts.rotateHint === false ? null : new RotateHint();

  function apply(): void {
    const next = measure();
    const changed = next.vvh !== state.vvh || next.vvw !== state.vvw || next.kbInset !== state.kbInset
      || next.orient !== state.orient || next.device !== state.device;
    state = next;
    if (changed) {
      root.style.setProperty('--vvh', `${next.vvh}px`);
      root.style.setProperty('--vvw', `${next.vvw}px`);
      root.style.setProperty('--kb-inset', `${next.kbInset}px`);
      setAttr(root, 'orient', next.orient);
      setAttr(root, 'device', next.device);
      setAttr(root, 'kb', next.kbInset > KB_OPEN_PX ? 'open' : undefined);
    }
    if (store) setAttr(root, 'mode', store.mode);
    hint?.update();
    if (changed) for (const fn of listeners) fn(next);
  }

  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; apply(); }); };
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', () => { apply(); setTimeout(apply, 250); }); // iOS reports late
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  try { window.matchMedia('(pointer: coarse)').addEventListener('change', schedule); } catch { /* old Safari */ }

  // iOS Safari ignores user-scalable=no: cancel its proprietary pinch gesture. Never touchmove/touchend (panels scroll).
  const cancel = (e: Event) => e.preventDefault();
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, cancel, { passive: false });

  if (store) {
    let mode: Mode | null = null;
    store.subscribe(() => { if (store.mode !== mode) { mode = store.mode; apply(); } });
  }
  apply();
  return apply;
}
