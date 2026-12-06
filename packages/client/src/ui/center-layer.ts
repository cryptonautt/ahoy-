// Centred overlay layer (HUD hook, responsive pass): `#hud-center-layer`, a box in the middle of the sea HUD for
// transient centred UI (e.g. a mini-game prompt or progress ring). It sits above the HUD panels and below modals
// (z-index 15 inside the UI root; HUD panels use ≤ 8, modals 20+). Its own box is the safe rect: responsive-hud.css
// insets it from the top dock, the station bar and — with touch controls on — the stick / VIEW / AUTO zone and the
// fire / sail cluster (the --tc-* reserves from world/touch.ts), so nothing placed inside it covers a ship control.
// The layer itself is pointer-events: none; give your children `pointer-events: auto` (or class `interactive`).
// Children are centred (flex column); position them yourself if you need to.

export const CENTER_LAYER_ID = 'hud-center-layer';

/** The layer element (created by the HUD), or null before the HUD exists. */
export function centerLayer(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(CENTER_LAYER_ID);
}

/** Create the layer (the HUD calls this once and appends it). */
export function createCenterLayer(): HTMLElement {
  const el = document.createElement('div');
  el.id = CENTER_LAYER_ID;
  el.className = 'hud-center-layer';
  return el;
}

/** The current safe rect in viewport CSS px (null while the HUD is hidden, e.g. in the lobby). */
export function centerSafeRect(): DOMRect | null {
  const el = centerLayer();
  if (!el || !el.getClientRects().length) return null;
  return el.getBoundingClientRect();
}
