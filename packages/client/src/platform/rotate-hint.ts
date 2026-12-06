// "Rotate for the best view" hint: a small dismissible pill shown only on phones, in portrait, at sea, once per
// session (sessionStorage). No forced rotation. It goes away when the player rotates, taps x, or after HINT_SEC.
// When the browser supports fullscreen + orientation lock (Android Chrome) it also offers a "Go landscape" button.
// Lives on <body> (z 12, above the UI root), top-centre under the safe area; styled in platform.css (.ahoy-rotate-hint).
import { enterFullscreen, fullscreenSupported } from './fullscreen';

const SEEN_KEY = 'ahoy.rotateHintSeen';
const HINT_SEC = 12;

function seen(): boolean { try { return sessionStorage.getItem(SEEN_KEY) === '1'; } catch { return false; } }
function markSeen(): void { try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ } }

export class RotateHint {
  private el: HTMLDivElement | null = null;
  private timer = 0;
  private done = seen();

  /** Re-evaluate against <html data-device / data-orient / data-mode>. Cheap; called on every platform update. */
  update(): void {
    if (this.done && !this.el) return;
    const d = document.documentElement.dataset;
    const want = d.device === 'phone' && d.orient === 'portrait' && d.mode === 'sea';
    if (want && !this.el) this.show();
    else if (!want && this.el) this.dismiss();
  }

  private show(): void {
    this.done = true;
    markSeen();
    const el = document.createElement('div');
    el.className = 'ahoy-rotate-hint';
    el.setAttribute('role', 'status');
    const icon = document.createElement('span');
    icon.className = 'ahoy-rotate-icon';
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = 'Rotate for the best view';
    el.append(icon, text);
    const orientation = typeof screen !== 'undefined' ? screen.orientation as (ScreenOrientation & { lock?: unknown }) | undefined : undefined;
    if (fullscreenSupported() && typeof orientation?.lock === 'function') {
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'ahoy-rotate-go';
      go.textContent = 'Go landscape';
      go.addEventListener('click', () => { void enterFullscreen({ landscape: true }); this.dismiss(); });
      el.append(go);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ahoy-rotate-close';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    close.addEventListener('click', () => this.dismiss());
    el.append(close);
    document.body.append(el);
    this.el = el;
    this.timer = window.setTimeout(() => this.dismiss(), HINT_SEC * 1000);
  }

  dismiss(): void {
    window.clearTimeout(this.timer);
    this.el?.remove();
    this.el = null;
  }
}
