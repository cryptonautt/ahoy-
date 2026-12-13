// Contextual action slot (HUD hook, responsive pass). Other features (e.g. the swim SABOTAGE mini-game) register a
// short action here; the HUD shows it where the swimmer's "Return to your ship" sits, thumb-reachable on touch:
//   desktop / touch off  → a `.ui-btn` in `.hud-context-actions#hud-context-actions` (ui/hud.ts), above the boarding panel
//   touch controls on    → a round touch button rendered by world/touch.ts in TOUCH_LAYOUTS[..].ctxActions, stacked
//                          above the fire cluster (the UI keeps that slot clear while an action is visible)
// DOM-free (world/touch.ts imports it, like ui/prompt.ts). `visible()` is polled on every HUD / touch refresh (~10 Hz at
// sea), so keep it cheap; `onPress` runs inside the tap / click (a user gesture). Order on screen = registration order.
//
//   const off = registerContextAction({ id: 'sabotage-mast', label: 'Saw mast', icon: '🪚',
//     onPress: () => net.send(...), visible: () => store.snapshot?.you?.swimmer?.phase === 'swimming' });
//   ...later: off();

export interface ContextAction {
  /** Stable id (re-registering the same id replaces the action). */
  id: string;
  /** Short label, shown UPPERCASE (keep it to one or two words). */
  label: string;
  /** Optional icon: trusted inline SVG markup (`<svg …>`) or a single glyph / emoji. */
  icon?: string;
  /** Runs on tap / click. */
  onPress: () => void;
  /** Optional (touch): runs once when the finger lifts / leaves after onPress, for HOLD actions (sprint, guard). */
  onRelease?: () => void;
  /** Optional extra CSS class for the button (e.g. 'ctx-weapon'). */
  cls?: string;
  /** Shown only while this returns true (errors count as false). */
  visible: () => boolean;
}

const actions = new Map<string, ContextAction>();
const listeners = new Set<() => void>();

function emit(): void { for (const fn of listeners) fn(); }

/** Register (or replace) an action. Returns a function that removes exactly this registration. */
export function registerContextAction(action: ContextAction): () => void {
  actions.set(action.id, action);
  emit();
  return () => {
    if (actions.get(action.id) === action) { actions.delete(action.id); emit(); }
  };
}

export function unregisterContextAction(id: string): void {
  if (actions.delete(id)) emit();
}

/** Every registered action, in registration order. */
export function contextActions(): ContextAction[] { return [...actions.values()]; }

/** The actions to show right now. */
export function visibleContextActions(): ContextAction[] {
  return contextActions().filter((a) => { try { return a.visible(); } catch { return false; } });
}

/** Called after register / unregister (visibility changes are picked up by the regular refresh). */
export function onContextActionsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
