// AHOY interaction contract (spec §19, §22). Pure and DOM-free: any goal registers an Interactable provider and the
// resolver picks ONE winner per frame, so two nearby objects can never fight over the interact key.
//
//   const off = registry.register({ id: 'crate_17', kind: 'container', pos: { x, z }, range: 2.2, prompt: 'Search crate',
//     priority: 10, valid: () => !opened, activate: () => net.send(...) });
//
// Winner rule (deterministic): highest `priority`, then nearest distance, then best facing, then id (stable tiebreak).
// Candidates out of `range`, or with valid() false (or throwing), never win. `facing` is optional: pass the walker's
// unit forward vector and a candidate must be inside `maxFacingRad` unless it is within `closeRange` (always eligible).

export type InteractKind =
  | 'container' | 'gatherable' | 'npc' | 'door' | 'lever' | 'ladder' | 'pickup' | 'lore' | 'workbench'
  | 'merchant' | 'fishing' | 'boarding' | 'dock' | 'climb' | 'reboard' | 'custom';

export interface Interactable {
  /** Stable unique id (re-registering the same id replaces it). */
  id: string;
  kind: InteractKind;
  /** World XZ position. */
  pos: { x: number; z: number };
  /** Reach in metres (centre to walker). */
  range: number;
  /** Short prompt text, e.g. "Search crate". */
  prompt: string;
  /** Higher wins over lower regardless of distance. Convention: 0 ambient, 10 world objects, 20 NPCs, 30 urgent (reboard, hazard exit). */
  priority: number;
  /** Cheap state check, called per resolve (false hides the prompt, e.g. already looted). Errors count as false. */
  valid(): boolean;
  /** Runs when the player presses interact while this is the winner. */
  activate(): void;
}

export interface Walker { x: number; z: number; /** unit forward, optional */ fx?: number; fz?: number }

export interface ResolveOptions {
  /** Candidates must be within this half-angle of forward unless closer than `closeRange`. Default π·0.45 (≈81°). */
  maxFacingRad?: number;
  /** Inside this distance facing is ignored. Default 0.9 m. */
  closeRange?: number;
}

export const INTERACT_DEFAULTS = { maxFacingRad: Math.PI * 0.45, closeRange: 0.9 } as const;

function safeValid(c: Interactable): boolean {
  try { return c.valid(); } catch { return false; }
}

/** Pure resolver: the single interactable that wins for this walker, or null. */
export function resolveInteractable(candidates: Iterable<Interactable>, who: Walker, opts: ResolveOptions = {}): Interactable | null {
  const maxFace = opts.maxFacingRad ?? INTERACT_DEFAULTS.maxFacingRad;
  const close = opts.closeRange ?? INTERACT_DEFAULTS.closeRange;
  const hasFacing = who.fx !== undefined && who.fz !== undefined && (who.fx !== 0 || who.fz !== 0);
  let best: { c: Interactable; d: number; face: number } | null = null;
  for (const c of candidates) {
    const dx = c.pos.x - who.x, dz = c.pos.z - who.z;
    const d = Math.hypot(dx, dz);
    if (!(d <= c.range)) continue;
    let face = 0; // radians off-forward (0 = dead ahead)
    if (hasFacing && d > 1e-6) {
      const fl = Math.hypot(who.fx!, who.fz!);
      face = Math.acos(Math.max(-1, Math.min(1, (dx * who.fx! + dz * who.fz!) / (d * fl))));
      if (d > close && face > maxFace) continue;
    }
    if (!safeValid(c)) continue;
    if (!best || beats(c, d, face, best)) best = { c, d, face };
  }
  return best?.c ?? null;
}

function beats(c: Interactable, d: number, face: number, b: { c: Interactable; d: number; face: number }): boolean {
  if (c.priority !== b.c.priority) return c.priority > b.c.priority;
  if (Math.abs(d - b.d) > 1e-6) return d < b.d;
  if (Math.abs(face - b.face) > 1e-6) return face < b.face;
  return c.id < b.c.id;
}

/** A registry of providers. The client keeps one instance; goals call register(). */
export class InteractRegistry {
  private items = new Map<string, Interactable>();
  private listeners = new Set<() => void>();

  /** Add (or replace) a provider; returns a function that removes exactly this registration. */
  register(it: Interactable): () => void {
    this.items.set(it.id, it);
    this.emit();
    return () => { if (this.items.get(it.id) === it) { this.items.delete(it.id); this.emit(); } };
  }
  unregister(id: string): void { if (this.items.delete(id)) this.emit(); }
  get size(): number { return this.items.size; }
  all(): Interactable[] { return [...this.items.values()]; }
  /** The one winner for this walker (null = no prompt). */
  resolve(who: Walker, opts?: ResolveOptions): Interactable | null { return resolveInteractable(this.items.values(), who, opts); }
  /** Press interact: activates the winner only. Returns it (or null when nothing is in reach). */
  interact(who: Walker, opts?: ResolveOptions): Interactable | null {
    const w = this.resolve(who, opts);
    if (w) w.activate();
    return w;
  }
  /** Fires when providers are added/removed (not every frame). Returns unsubscribe. */
  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private emit(): void { for (const fn of this.listeners) fn(); }
}
