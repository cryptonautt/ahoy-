// Optional "Tap for fullscreen" helpers for the HUD lane (platform API, see viewport.ts header).
// Fullscreen API (with the webkit-prefixed fallback) + screen.orientation.lock('landscape') where supported.
// Must be called from a user gesture (click / pointerup). Never throws; every failure resolves to false.
// iPhone Safari has no element fullscreen (only <video>): fullscreenSupported() is false there, so hide the button and
// rely on "Add to Home Screen" (the manifest / apple-mobile-web-app-capable meta give a chrome-less standalone app).

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void; webkitFullscreenEnabled?: boolean };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void };

/** True when the page can request element fullscreen (false on iPhone Safari and in most in-app browsers). */
export function fullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const d = document as FsDoc, el = document.documentElement as FsEl;
  return !!(d.fullscreenEnabled ?? d.webkitFullscreenEnabled) && !!(el.requestFullscreen || el.webkitRequestFullscreen);
}

export function isFullscreen(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenElement ?? d.webkitFullscreenElement);
}

/** Running as an installed home-screen app (manifest display fullscreen/standalone, or iOS standalone). */
export function isStandalone(): boolean {
  try {
    if ((navigator as Navigator & { standalone?: boolean }).standalone) return true;
    return window.matchMedia?.('(display-mode: fullscreen), (display-mode: standalone)').matches === true;
  } catch { return false; }
}

/**
 * Enter fullscreen on <html> and, when `landscape` (default true), try to lock the orientation to landscape (Android
 * Chrome; ignored elsewhere). Resolves true when the page ended up fullscreen. Call from a user gesture.
 */
export async function enterFullscreen(opts: { landscape?: boolean } = {}): Promise<boolean> {
  const landscape = opts.landscape ?? true;
  try {
    if (!isFullscreen()) {
      const el = document.documentElement as FsEl;
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      else return false;
    }
  } catch { return false; }
  if (landscape) {
    try {
      const o = screen.orientation as LockableOrientation | undefined;
      if (o?.lock) await o.lock('landscape'); // rejects asynchronously when unsupported: awaited inside the try
    } catch { /* orientation lock unsupported or refused: fullscreen still applies */ }
  }
  return isFullscreen();
}

export async function exitFullscreen(): Promise<void> {
  try { (screen.orientation as LockableOrientation | undefined)?.unlock?.(); } catch { /* ignore */ }
  try {
    const d = document as FsDoc;
    if (!isFullscreen()) return;
    if (d.exitFullscreen) await d.exitFullscreen();
    else await d.webkitExitFullscreen?.();
  } catch { /* ignore */ }
}

/** Toggle helper for a HUD button. Resolves to the new fullscreen state. */
export async function toggleFullscreen(opts: { landscape?: boolean } = {}): Promise<boolean> {
  if (isFullscreen()) { await exitFullscreen(); return false; }
  return enterFullscreen(opts);
}

/**
 * A ready-made, unpositioned "Tap for fullscreen" button (class `ahoy-fs-btn`, styled in platform.css). Returns null
 * when fullscreen is unsupported or the game already runs as an installed app, so callers can just skip it. It hides
 * itself while fullscreen and reappears when the player leaves fullscreen. The caller appends and positions it.
 */
export function createFullscreenButton(label = 'Tap for fullscreen'): HTMLButtonElement | null {
  if (!fullscreenSupported() || isStandalone()) return null;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ahoy-fs-btn';
  b.textContent = label;
  b.setAttribute('aria-label', 'Enter fullscreen');
  const sync = () => { b.hidden = isFullscreen(); };
  b.addEventListener('click', (e) => { e.stopPropagation(); void enterFullscreen().then(sync); });
  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('webkitfullscreenchange', sync);
  sync();
  return b;
}
