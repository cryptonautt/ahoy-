// The jump: an on-screen button (touch and desktop HUD, through the context-action slot) and the jump key (Space by default, rebindable in Settings > Controls). The hop is the figure's own
// crouch / push-off / air / landing clip (characters/figure.ts jump) plus a lift of the body (swimmers.ts adds jumpLift to the root
// height). It is visual: the server walks the player on the ground as before, so a jump never clears an obstacle or a gap.
import type { Character } from './characters';
import { getOnFoot } from './onfoot';
import { registerContextAction } from '../ui/context-actions';
import { keyMatches } from '../state/controls';

/** The keyboard jump key is the 'onfoot.jump' action of the key map (state/controls.ts), read on every key press. */
export const JUMP_ACTION = 'onfoot.jump';
const ICON = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6M7 21h10"/></svg>';

export interface JumpOpts {
  /** The local player's figure (null when not rendered). */
  local(): Character | null;
  /** True while jumping is allowed (on foot, no menu or dialogue open); defaults to the on-foot owner's state. */
  active?(): boolean;
}

const typing = (): boolean => { if (typeof document === 'undefined') return false; const el = document.activeElement; return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); };

/** Mount the button and the key. Returns the teardown. */
export function installJump(o: JumpOpts): () => void {
  const active = o.active ?? (() => { const f = getOnFoot(); return !!f && f.state === 'on_foot' && f.overlay.inputAllowed(f.state); });
  const go = (): boolean => { if (!active()) return false; return o.local()?.jump?.() ?? false; };
  const off = registerContextAction({ id: 'jump', label: 'Jump', icon: ICON, cls: 'ctx-jump ctx-round', onPress: () => { go(); }, visible: () => { try { return active() && !!o.local()?.jump; } catch { return false; } } });
  const key = (e: KeyboardEvent) => { if (!keyMatches(JUMP_ACTION, e.code) || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing()) return; if (go()) e.preventDefault(); };
  if (typeof window !== 'undefined') window.addEventListener('keydown', key);
  return () => { off(); if (typeof window !== 'undefined') window.removeEventListener('keydown', key); };
}
