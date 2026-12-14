// v4 Phase C (docs/v4-onboard-design.md §3.2, lane C3): the on-board proximity prompt ("F: Take the helm").
// Detection lives in world/onboard.ts (lane C2) behind OnboardApi; this file turns its target into copy and renders the
// widget. F is NOT bound here: the key (and the touch context button) go through OnboardApi.interact()/press().
// Clicking the widget does the same. The pure helpers (promptView / touchLabel) are DOM-free so vitest can load them.
import { AMMO_RACK, type Station } from '@ahoy/shared';
import type { OnboardApi, PromptTarget } from '../world/onboard-api';
import { h, setText, toggleClass } from './dom';
import { STATION_INFO } from './content';
import { noteStationRequest } from './stations';
import { keyHint } from '../state/controls';

/** Window event C2's OnboardController dispatches for client-only props: detail.prop = 'cargo_hatch' | 'food_store'.
 *  The HUD opens the cargo panel on 'cargo_hatch' ("F: Open hold"). */
export const DECK_PROP_EVENT = 'ahoy:deck-prop';

/** What OnboardApi.promptInfo() returns (or a target built from nearest()). */
export type PromptInfo = { target: PromptTarget; full: boolean; occupant: string | null } | { leave: Station } | null;

export interface PromptCtx {
  /** Rations in the food store (ShipPrivate.food; crew only). */
  food?: number;
  /** Rounds in the magazine (ShipPrivate.ammo), shown at the crate while the ready rack is off. */
  ammo?: number;
  /** The ready rack is in use (AMMO_RACK.enabled): the crate is a hold-F action. Defaults to AMMO_RACK.enabled. */
  rackOn?: boolean;
}

export interface PromptView {
  /** Shown text, e.g. "F: Take the helm" or "Helm — Rook is steering". */
  text: string;
  /** false = greyed info line, F does nothing. */
  actionable: boolean;
  /** Hold-type (ammo crate): key/button down starts, up stops. */
  hold: boolean;
  /** Touch context button: big word + small word (plain text; empty main = hide the button). */
  touch: { main: string; sub: string };
}

const TAKE: Record<Station, { verb: string; touch: [string, string] }> = {
  helm: { verb: 'Take the helm', touch: ['TAKE', 'HELM'] },
  cannons: { verb: 'Man the gun', touch: ['MAN', 'GUN'] },
  repair: { verb: 'Repair', touch: ['REPAIR', ''] },
  bail: { verb: 'Bail', touch: ['BAIL', ''] },
  fishing: { verb: 'Fish', touch: ['FISH', ''] },
};

const LEAVE: Record<Station, string> = {
  helm: 'Leave the helm',
  cannons: 'Leave the gun',
  repair: 'Stop repairing',
  bail: 'Stop bailing',
  fishing: 'Stop fishing',
};

/** "Rook is steering" — the greyed line for a spot another crewmate holds. */
const BUSY: Record<Station, string> = {
  helm: 'is steering',
  cannons: 'is on this gun',
  repair: 'is working here',
  bail: 'is bailing here',
  fishing: 'is fishing here',
};

const act = (text: string, touch: [string, string], hold = false): PromptView =>
  ({ text: `${keyHint('ship.primary')}: ${text}`, actionable: true, hold, touch: { main: touch[0], sub: touch[1] } });
const info = (text: string): PromptView => ({ text, actionable: false, hold: false, touch: { main: '', sub: '' } });

/** Copy for the current prompt (null = no prompt). */
export function promptView(p: PromptInfo, ctx: PromptCtx = {}): PromptView | null {
  if (!p) return null;
  if ('leave' in p) return act(LEAVE[p.leave] ?? 'Leave your post', ['LEAVE', '']);
  const t = p.target;
  switch (t.kind) {
    case 'station': {
      const label = STATION_INFO[t.station]?.label ?? t.station;
      if (p.full) return info(p.occupant ? `${label} — ${p.occupant} ${BUSY[t.station]}` : `${label} — spot taken`);
      const v = TAKE[t.station];
      return v ? act(v.verb, v.touch) : act(t.label, [t.label.toUpperCase(), '']);
    }
    case 'patch':
      return act('Patch hole', ['PATCH', 'HOLE']);
    case 'prop':
      switch (t.prop) {
        case 'ammo_crate':
          if (ctx.rackOn ?? AMMO_RACK.enabled) return act('Load guns', ['LOAD', 'GUNS'], true);
          // Rack off: the crate is a prop showing the magazine (the world sends nothing on F).
          return info(ctx.ammo === undefined ? 'Ammo crate' : `Ammo crate — ${ctx.ammo} round${ctx.ammo === 1 ? '' : 's'}`);
        case 'cargo_hatch': return act('Open hold', ['OPEN', 'HOLD']);
        case 'rail': return act('Jump overboard', ['JUMP', 'OVERBOARD']);
        case 'food_store': {
          const n = ctx.food;
          return info(n === undefined ? 'Food store (eaten automatically)'
            : `Food store — ${n} ration${n === 1 ? '' : 's'} (eaten automatically)`);
        }
      }
  }
  // A kind / prop this client does not know yet (newer world code): show C2's own label.
  const label: string = (t as { label?: string }).label ?? '';
  if (!label) return null;
  return act(label.replace(/^\w+:\s*/, ''), [label.toUpperCase(), '']);
}

/** Touch context button label for the current prompt (C2's touch.ts): null = hide the button. */
export function touchLabel(p: PromptInfo, ctx: PromptCtx = {}): { main: string; sub: string; hold: boolean; dim: boolean } | null {
  const v = promptView(p, ctx);
  if (!v || !v.touch.main) return null;
  return { ...v.touch, hold: v.hold, dim: !v.actionable };
}

/** Prompt detail from the API: promptInfo() when C2 provides it, else a plain nearest() target. */
export function readPrompt(api: OnboardApi | null): PromptInfo {
  if (!api || api.view !== 'onboard') return null;
  if (typeof api.promptInfo === 'function') return api.promptInfo();
  const t = api.nearest();
  return t ? { target: t, full: false, occupant: null } : null;
}

/** The prompt widget: a pill above the station bar, only in on-board view. Clicking it performs the prompt. */
export class PromptWidget {
  readonly el: HTMLDivElement;
  private keyEl = h('kbd', 'prompt-key', null, 'F');
  private textEl = h('span', 'prompt-text');
  private api: OnboardApi | null = null;
  private unsub: (() => void) | null = null;
  private current: PromptInfo = null;
  private ctx: PromptCtx = {};
  private visible = false;

  constructor() {
    this.el = h('div', 'deck-prompt interactive', { role: 'status', 'aria-live': 'polite' }, this.keyEl, this.textEl);
    this.el.hidden = true;
    this.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.api) return;
      e.preventDefault();
      const v = promptView(this.current, this.ctx);
      if (!v?.actionable) return;
      this.noteRequest();
      if (v.hold) {
        this.api.press(true);
        const up = () => { this.api?.press(false); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
        return;
      }
      this.api.interact(); // the cargo hatch opens the panel through DECK_PROP_EVENT, like the F key
    });
  }

  /** Bind (or re-bind) the on-board API; re-renders on its change notifications. */
  setApi(api: OnboardApi | null): void {
    if (api === this.api) return;
    this.unsub?.();
    this.unsub = null;
    this.api = api;
    if (api) this.unsub = api.onChange(() => this.render());
    this.render();
  }

  /** Call on every HUD update (store changes: food count, occupancy names). */
  update(ctx: PromptCtx, visible: boolean): void {
    this.ctx = ctx;
    this.visible = visible;
    this.render();
  }

  /** A refused station claim answers with station_full: tell the feed it was a set_station, not an NPC cap. */
  private noteRequest(): void {
    const p = this.current;
    if (p && 'target' in p && p.target.kind === 'station') noteStationRequest('set_station', p.target.station);
    if (p && 'target' in p && p.target.kind === 'patch') noteStationRequest('set_station', 'repair');
  }

  private render(): void {
    this.current = this.visible ? readPrompt(this.api) : null;
    const v = promptView(this.current, this.ctx);
    this.el.hidden = !v;
    if (!v) return;
    this.keyEl.hidden = !v.actionable;
    setText(this.textEl, v.actionable ? v.text.replace(/^F:\s*/, '') : v.text);
    toggleClass(this.el, 'muted', !v.actionable);
    toggleClass(this.el, 'hold', v.hold);
  }
}
