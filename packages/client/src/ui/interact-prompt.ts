// The one interaction prompt (spec §19, §22): shows the winner of the interact registry ("F: Go ashore" aboard, "E: Climb aboard" on foot: the key follows the
// player's bindings). Tap/click performs it (touch has no key). Sits bottom-centre above the HUD, pointer-events only on the pill so it never blocks the camera or
// the movement stick. DOM only here; the text and winner logic live in world/onfoot.ts + shared/interact.ts.
import type { OnFootApi } from '../world/onfoot';
import { keyHint, onControlsChange } from '../state/controls';

const CSS = `
.interact-prompt{position:fixed;left:50%;bottom:calc(150px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:30;
  display:none;align-items:center;gap:8px;min-height:44px;padding:8px 16px;border-radius:22px;font:600 15px/1.2 var(--font-ui,system-ui,sans-serif);
  color:var(--ink,#f4ead2);background:rgba(20,28,38,.82);border:1px solid rgba(240,200,120,.55);box-shadow:0 2px 10px rgba(0,0,0,.4);cursor:pointer;
  user-select:none;-webkit-user-select:none;touch-action:manipulation}
.interact-prompt.on{display:flex}
.interact-prompt kbd{font:700 13px/1 ui-monospace,monospace;padding:3px 7px;border-radius:5px;background:rgba(240,200,120,.9);color:#1b232c}
.interact-prompt.busy{opacity:.55;pointer-events:none}`;

export function mountInteractPrompt(api: OnFootApi, parent: HTMLElement = document.body): () => void {
  const style = document.createElement('style');
  style.textContent = CSS;
  const el = document.createElement('div');
  el.className = 'interact-prompt';
  el.setAttribute('role', 'button');
  el.setAttribute('aria-live', 'polite');
  const key = document.createElement('kbd');
  const label = document.createElement('span');
  el.append(key, label);
  const press = (e: Event) => { e.preventDefault(); e.stopPropagation(); api.interact(); };
  el.addEventListener('click', press);
  const render = () => {
    const p = api.prompt();
    el.classList.toggle('on', !!p);
    el.classList.toggle('busy', !!api.overlay.transition);
    if (p) { label.textContent = p.text; key.textContent = keyHint(api.state === 'on_foot' ? 'onfoot.interact' : 'ship.primary'); }
  };
  const off = api.onChange(render);
  const offKeys = onControlsChange(render);
  document.head.appendChild(style); parent.appendChild(el);
  render();
  return () => { off(); offKeys(); el.remove(); style.remove(); };
}
