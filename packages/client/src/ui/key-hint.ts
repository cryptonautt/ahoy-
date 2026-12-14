// On-screen key hints that follow the player's bindings (state/controls.ts): a <kbd> whose text is re-read whenever a key is
// rebound in Settings > Controls, so no hint says "F" after the player moved the action elsewhere.
import { keyHint, onControlsChange } from '../state/controls';

/** A <kbd> showing the current key of `id`. Updates itself until it is removed from the page. */
export function keyKbd(id: string, className?: string): HTMLElement {
  const el = document.createElement('kbd');
  if (className) el.className = className;
  el.textContent = keyHint(id);
  let seen = false;
  const off = onControlsChange(() => {
    if (el.isConnected) seen = true; else if (seen) { off(); return; }
    el.textContent = keyHint(id);
  });
  return el;
}

/** Several keys of one hint ("W/S", "Q/E"), joined with `sep`, each live. */
export function keyKbds(ids: readonly string[], sep = '/'): Node[] {
  const out: Node[] = [];
  ids.forEach((id, i) => { if (i) out.push(document.createTextNode(sep)); out.push(keyKbd(id)); });
  return out;
}
