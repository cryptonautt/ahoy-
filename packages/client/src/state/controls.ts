// The action -> key map (Settings > Controls). Every keyboard function of the game is an ACTION with a default key
// (the usual ones most games use) and a player override, saved in localStorage and read at EVENT TIME by every consumer
// (so a rebind takes effect without a reload). Keys are KeyboardEvent.code values (physical keys). Pure: no DOM at
// import, storage injected (tests), the live game uses the `controls` singleton at the bottom.
//
// Contexts: where an action is live. Two actions CONFLICT when they share a context, or when either is an 'ui' action
// (interface keys work everywhere). on foot / ship / water do not overlap, so Space can be Jump on land and the bow
// cannon aboard. Setting a key another overlapping action uses SWAPS the two (or unbinds the other one when the swap
// would clash in turn) and reports it.
import { bindableKey, keyLabel, DEFAULT_SABOTAGE_KEY } from '../ui/keybind';

export type Context = 'onfoot' | 'ship' | 'water' | 'ui';
export const CONTEXT_LABEL: Record<Context, string> = { onfoot: 'On foot', ship: 'Ship', water: 'Swimming', ui: 'Interface' };

export interface ActionDef {
  id: string;
  label: string;
  /** Section the settings dialog lists it under. */
  group: string;
  contexts: readonly Context[];
  /** Default key (KeyboardEvent.code). */
  def: string;
  /** Extra fixed keys that always do the same (arrows next to WASD, right Shift). Not rebindable, never shared. */
  alt?: readonly string[];
  /** False = shown but fixed. */
  rebindable?: boolean;
  /** Accepts Shift (sprint). */
  modifier?: boolean;
  /** Accepts 1-5 / numpad 1-5 (weapon slots). */
  digits?: boolean;
}

const A = (id: string, label: string, group: string, contexts: readonly Context[], def: string, more: Partial<ActionDef> = {}): ActionDef => ({ id, label, group, contexts, def, ...more });
const ALL: readonly Context[] = ['onfoot', 'ship', 'water'];
const slot = (n: number) => A(`onfoot.slot${n}`, `Weapon slot ${n}`, 'Combat', ['onfoot'], `Digit${n}`, { digits: true });

export const ACTIONS: readonly ActionDef[] = [
  A('move.forward', 'Move forward (raise sail)', 'Movement', ALL, 'KeyW', { alt: ['ArrowUp'] }),
  A('move.back', 'Move back (lower sail)', 'Movement', ALL, 'KeyS', { alt: ['ArrowDown'] }),
  A('move.left', 'Move left (steer port)', 'Movement', ALL, 'KeyA', { alt: ['ArrowLeft'] }),
  A('move.right', 'Move right (steer starboard)', 'Movement', ALL, 'KeyD', { alt: ['ArrowRight'] }),
  A('onfoot.sprint', 'Sprint', 'Movement', ['onfoot', 'ship'], 'ShiftLeft', { alt: ['ShiftRight'], modifier: true }),
  A('onfoot.jump', 'Jump', 'On foot', ['onfoot'], 'Space'),
  A('onfoot.interact', 'Interact / use', 'On foot', ['onfoot'], 'KeyE'),
  A('onfoot.attack', 'Attack / fire', 'Combat', ['onfoot'], 'KeyF'),
  A('onfoot.guard', 'Guard / block', 'Combat', ['onfoot'], 'KeyQ'),
  A('onfoot.reload', 'Reload', 'Combat', ['onfoot'], 'KeyR'),
  A('onfoot.draw', 'Draw / sheathe weapon', 'Combat', ['onfoot'], 'KeyX'),
  A('onfoot.next', 'Next weapon', 'Combat', ['onfoot'], 'BracketRight'),
  A('onfoot.prev', 'Previous weapon', 'Combat', ['onfoot'], 'BracketLeft'),
  slot(1), slot(2), slot(3), slot(4), slot(5),
  A('onfoot.equipment', 'Gear / inventory', 'On foot', ['onfoot'], 'KeyI'),
  A('ship.port', 'Fire port broadside', 'Ship', ['ship'], 'KeyQ'),
  A('ship.starboard', 'Fire starboard broadside', 'Ship', ['ship'], 'KeyE'),
  A('ship.bow', 'Fire bow cannon', 'Ship', ['ship'], 'Space'),
  A('ship.primary', 'Use / jump overboard / climb', 'Ship', ['ship', 'water'], 'KeyF'),
  A('ship.view', 'On-board view', 'Ship', ['ship'], 'KeyV'),
  A('ship.dock', 'Moor / cast off', 'Ship', ['ship'], 'KeyB'),
  A('ship.autofire', 'Crew auto-fire', 'Ship', ['ship'], 'KeyG'),
  A('ship.repair', 'Repair hull (Shift: overhaul)', 'Ship', ['ship'], 'KeyH'),
  A('ship.crew', 'NPC crew', 'Ship', ['ship'], 'KeyN'),
  A('ship.trade', 'Trade', 'Ship', ['ship'], 'KeyT'),
  A('ship.extract', 'Extract', 'Ship', ['ship'], 'KeyX'),
  A('water.dive', 'Dive / surface', 'Swimming', ['water'], 'KeyV'),
  A('water.return', 'Return to ship', 'Swimming', ['water'], 'KeyR'),
  A('water.sabotage', 'Sabotage', 'Swimming', ['water'], DEFAULT_SABOTAGE_KEY),
  A('ui.journal', 'Journal', 'Interface', ['ui'], 'KeyJ'),
  A('ui.skills', 'Skills', 'Interface', ['ui'], 'KeyK'),
  A('ui.camera', 'Camera view', 'Interface', ['ui'], 'KeyC'),
  A('ui.log', 'Captain log', 'Interface', ['ui'], 'KeyL'),
];
const BY_ID = new Map(ACTIONS.map((a) => [a.id, a] as const));
export const actionDef = (id: string): ActionDef | undefined => BY_ID.get(id);

/** Do two actions work at the same time (so they may not share a key)? */
export function overlaps(a: ActionDef, b: ActionDef): boolean {
  if (a.contexts.includes('ui') || b.contexts.includes('ui')) return true;
  return a.contexts.some((c) => b.contexts.includes(c));
}
const rebindable = (a: ActionDef): boolean => a.rebindable !== false;

export type SetResult =
  | { ok: true; swapped?: { id: string; label: string; now: string } }
  | { ok: false; why: string };

type Store = Pick<Storage, 'getItem' | 'setItem'>;
export const CONTROLS_STORAGE_KEY = 'ahoy.controls';
const LEGACY_SETTINGS_KEY = 'ahoy.settings';

export class Controls {
  /** Player overrides only (id -> code, '' = unbound). Defaults are never stored. */
  private over: Record<string, string> = {};
  private listeners = new Set<() => void>();

  constructor(private storage: Store | null = null) { this.load(); }

  private load(): void {
    this.over = {};
    let raw: string | null = null;
    try { raw = this.storage?.getItem(CONTROLS_STORAGE_KEY) ?? null; } catch { raw = null; }
    if (raw === null) { this.migrate(); return; }
    try {
      const j = JSON.parse(raw) as unknown;
      const keys = (j && typeof j === 'object' ? (j as { keys?: unknown }).keys : null) as Record<string, unknown> | null;
      if (keys && typeof keys === 'object') {
        for (const [id, code] of Object.entries(keys)) {
          const a = BY_ID.get(id);
          if (a && rebindable(a) && typeof code === 'string' && code !== a.def && (code === '' || this.valid(a, code).ok)) this.over[id] = code;
        }
      }
    } catch { /* corrupt: defaults */ }
    this.repair();
  }

  /** First run with this feature: carry the player's old Settings sabotage key over. */
  private migrate(): void {
    try {
      const s = JSON.parse(this.storage?.getItem(LEGACY_SETTINGS_KEY) ?? '{}') as { sabotageKey?: unknown };
      const a = BY_ID.get('water.sabotage')!;
      if (typeof s.sabotageKey === 'string' && s.sabotageKey !== a.def && this.valid(a, s.sabotageKey).ok) this.over[a.id] = s.sabotageKey;
    } catch { /* none */ }
    this.repair();
    this.save();
  }

  /** Saved data that clashes (hand-edited, or from an older version): the overriding action goes back to its default key,
   *  or to unbound when that is taken too. Defaults of untouched actions always win over a stale override. */
  private repair(): void {
    const pending = new Set(Object.keys(this.over));
    const taken = (a: ActionDef, code: string): boolean =>
      ACTIONS.some((o) => o !== a && !pending.has(o.id) && overlaps(a, o) && this.codes(o).includes(code));
    for (const id of Object.keys(this.over).sort()) {
      pending.delete(id);
      const a = BY_ID.get(id)!, code = this.over[id]!;
      if (code === '' || !taken(a, code)) continue;
      if (taken(a, a.def)) this.over[id] = ''; else delete this.over[id];
    }
  }

  private save(): void { try { this.storage?.setItem(CONTROLS_STORAGE_KEY, JSON.stringify({ v: 1, keys: this.over })); } catch { /* private mode */ } }
  private emit(): void { for (const l of [...this.listeners]) { try { l(); } catch { /* listener errors never break input */ } } }

  /** The current primary key of an action ('' when unbound). */
  getKey(id: string): string {
    const a = BY_ID.get(id);
    if (!a) return '';
    return id in this.over ? this.over[id]! : a.def;
  }
  /** Every code that triggers the action: the primary key plus its fixed alternates. */
  private codes(a: ActionDef): string[] { const k = this.getKey(a.id); return [...(k ? [k] : []), ...(a.alt ?? [])]; }
  getKeys(id: string): string[] { const a = BY_ID.get(id); return a ? this.codes(a) : []; }
  /** Does this key code trigger the action right now? */
  matches(id: string, code: string): boolean { const a = BY_ID.get(id); return !!a && this.codes(a).includes(code); }
  /** Short label of the action's key ("E", "Space", "]"), "-" when unbound. Use in on-screen hints. */
  label(id: string): string { const k = this.getKey(id); return k ? keyLabel(k) : '-'; }
  isDefault(id: string): boolean { return !(id in this.over); }
  /** Actions whose key is `code`, optionally only those live in `ctx` (a 'ui' action is live everywhere). */
  actionsFor(code: string, ctx?: Context): ActionDef[] {
    return ACTIONS.filter((a) => this.codes(a).includes(code) && (!ctx || a.contexts.includes(ctx) || a.contexts.includes('ui')));
  }

  private valid(a: ActionDef, code: string): { ok: true } | { ok: false; why: string } {
    if (!rebindable(a)) return { ok: false, why: `${a.label} cannot be changed` };
    return bindableKey(code, { digits: a.digits, modifier: a.modifier });
  }

  setKey(id: string, code: string): SetResult {
    const a = BY_ID.get(id);
    if (!a) return { ok: false, why: 'Unknown action' };
    const v = this.valid(a, code);
    if (!v.ok) return v;
    // A fixed alternate (arrows, right Shift) of an overlapping action is never given away.
    const fixed = ACTIONS.find((o) => o !== a && overlaps(a, o) && (o.alt ?? []).includes(code));
    if (fixed) return { ok: false, why: `${keyLabel(code)} is always ${fixed.label}` };
    if (this.getKey(id) === code) return { ok: true };
    if (a.alt?.includes(code)) return { ok: false, why: `${keyLabel(code)} already does this` };
    const old = this.getKey(id);
    const other = ACTIONS.find((o) => o !== a && overlaps(a, o) && this.getKey(o.id) === code);
    this.assign(a, code);
    let swapped: { id: string; label: string; now: string } | undefined;
    if (other) {
      // The other action takes the key this one gave up, unless that clashes with a third action (or it cannot hold it).
      const fits = !!old && this.valid(other, old).ok && !ACTIONS.some((o) => o !== other && overlaps(other, o) && this.codes(o).includes(old));
      this.assign(other, fits ? old : '');
      swapped = { id: other.id, label: other.label, now: fits ? old : '' };
    }
    this.save(); this.emit();
    return { ok: true, swapped };
  }
  private assign(a: ActionDef, code: string): void { if (code === a.def) delete this.over[a.id]; else this.over[a.id] = code; }

  /** Back to the action's default key (swaps with whoever holds it now, like setKey). */
  resetKey(id: string): SetResult {
    const a = BY_ID.get(id);
    if (!a) return { ok: false, why: 'Unknown action' };
    if (this.isDefault(id)) return { ok: true };
    return this.setKey(id, a.def);
  }
  resetAll(): void { this.over = {}; this.save(); this.emit(); }
  /** Subscribe to any change. Returns the unsubscribe. */
  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
}

function defaultStorage(): Store | null { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } }

/** The live map used by the game. */
export const controls = new Controls(defaultStorage());
export const getKey = (id: string): string => controls.getKey(id);
export const keyHint = (id: string): string => controls.label(id);
export const keyMatches = (id: string, code: string): boolean => controls.matches(id, code);
export const setKey = (id: string, code: string): SetResult => controls.setKey(id, code);
export const resetKey = (id: string): SetResult => controls.resetKey(id);
export const resetAll = (): void => controls.resetAll();
export const onControlsChange = (cb: () => void): (() => void) => controls.onChange(cb);

/** Player-facing sentence for the outcome of a rebind ('' when nothing needs saying). */
export function rebindMessage(r: SetResult, code: string): string {
  if (!r.ok) return r.why;
  if (!r.swapped) return '';
  return r.swapped.now
    ? `${keyLabel(code)} was ${r.swapped.label}: that now uses ${keyLabel(r.swapped.now)}`
    : `${keyLabel(code)} was ${r.swapped.label}: that is now unbound`;
}
