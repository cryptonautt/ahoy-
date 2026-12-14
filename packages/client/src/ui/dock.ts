// Docking UI: the "Press B to moor" prompt, the B key (moor / cast off, captain only), a touch button and the mooring
// toasts. The server judges everything (World.moor / castOff in server/src/world/world.ts, rules in shared docking.ts);
// this file only sends `{ t: 'dock' }` and shows YouState.dock.
// Key B (rebindable): only while aboard (while overboard B is the SABOTAGE key, see ui/sabotage.ts and ui/keybind.ts).
import { DOCK, type DockInfo } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Snapshot, Store } from '../state/store';
import { button, h, isTypingTarget, setHidden } from './dom';
import { keyMatches } from '../state/controls';
import { keyHint } from '../state/controls';

export interface DockPrompt { text: string; tone: 'go' | 'info' | 'warn' }

/**
 * What to tell the player about the pier they are near. `isCaptain`: only the captain can moor or cast off.
 * Null = nothing to say (no pier near, or too far to bother). Pure.
 */
export function dockPrompt(info: DockInfo | null | undefined, isCaptain: boolean): DockPrompt | null {
  if (!info) return null;
  switch (info.state) {
    case 'near':
      return isCaptain ? { text: `Press ${keyHint('ship.dock')} to moor at ${info.village} pier`, tone: 'go' } : { text: `Near ${info.village} pier. Ask your captain to moor`, tone: 'info' };
    case 'mooring':
      return { text: 'Mooring…', tone: 'info' };
    case 'docked':
      return { text: `Moored at ${info.village}: T trade · F step onto the pier${isCaptain ? ' · B cast off' : ''}`, tone: 'go' };
    case 'far':
      if (!info.reason || info.dist > DOCK.promptRange) return null;
      return { text: info.reason, tone: 'warn' };
  }
}

/** What B does right now: 'moor', 'cast_off', or null when it should do nothing. Pure. */
export function dockKeyAction(info: DockInfo | null | undefined, isCaptain: boolean): 'moor' | 'cast_off' | null {
  if (!info || !isCaptain) return null;
  if (info.state === 'near') return 'moor';
  if (info.state === 'docked' || info.state === 'mooring') return 'cast_off';
  return null;
}

/** Is the local player the captain of the ship they are aboard? Pure. */
export function isCaptainOf(you: Snapshot['you'] | null | undefined, playerId: string | null): boolean {
  if (!you || !playerId) return false;
  return !!you.ship.crew.find(c => c.playerId === playerId)?.isCaptain;
}

/** Toast to show when the dock state changes (null = none). Pure. */
export function dockToast(prev: DockInfo['state'] | null, next: DockInfo['state'] | null, village: string): string | null {
  if (next === 'docked' && prev !== 'docked') return `Moored at ${village}`;
  if ((prev === 'docked' || prev === 'mooring') && next !== 'docked' && next !== 'mooring') return 'Cast off';
  return null;
}

export class DockUI {
  readonly el: HTMLDivElement;
  private hint: HTMLDivElement;
  private touchBtn: HTMLButtonElement;
  private lastState: DockInfo['state'] | null = null;
  private lastVillage = '';
  private coarse = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

  constructor(private store: Store, private net: Connection) {
    this.hint = h('div', 'dock-hint');
    this.touchBtn = button('MOOR', 'dock-touch', () => this.press(), { 'aria-label': 'Moor at the pier or cast off' });
    this.el = h('div', 'dock-root', null, this.hint, this.touchBtn);
    setHidden(this.hint, true); setHidden(this.touchBtn, true);
    window.addEventListener('keydown', this.onKey);
  }

  private you() { return this.store.mode === 'sea' ? this.store.snapshot?.you ?? null : null; }

  private onKey = (e: KeyboardEvent): void => {
    if (!keyMatches('ship.dock', e.code) || e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
    const you = this.you();
    if (!you || you.swimmer) return; // overboard B is the SABOTAGE key
    e.preventDefault();
    this.press();
  };

  /** Moor or cast off, as the situation allows; a crew member who is not the captain is told why nothing happened. */
  press(): void {
    const you = this.you();
    if (!you || you.swimmer) return;
    const captain = isCaptainOf(you, this.store.playerId);
    const act = dockKeyAction(you.dock, captain);
    if (act === 'moor') this.net.send({ t: 'dock', on: true });
    else if (act === 'cast_off') this.net.send({ t: 'dock', on: false });
    else if (!captain && you.dock && you.dock.state !== 'far') this.store.toast('Only the captain can moor or cast off', 'info');
    else if (you.dock?.reason) this.store.toast(you.dock.reason, 'info');
    else this.store.toast('No pier within reach', 'info');
  }

  update(): void {
    const you = this.you();
    const info = you?.dock ?? null;
    const captain = isCaptainOf(you, this.store.playerId);
    const state = info?.state ?? null;
    if (state !== this.lastState) {
      const msg = dockToast(this.lastState, state, info?.village ?? this.lastVillage);
      if (msg) this.store.toast(msg, 'good');
      this.lastState = state;
      if (info) this.lastVillage = info.village;
    }
    const p = !you || you.swimmer ? null : dockPrompt(info, captain);
    this.hint.textContent = p?.text ?? '';
    this.hint.dataset.tone = p?.tone ?? '';
    setHidden(this.hint, !p);
    const act = !you || you.swimmer ? null : dockKeyAction(info, captain);
    setHidden(this.touchBtn, !act || !this.coarse);
    if (act) this.touchBtn.textContent = act === 'moor' ? 'MOOR' : 'CAST OFF';
  }
}
