// Sea-to-land controller (spec §6, §19). The server snapshot decides where you are (footStateOf); this class only
//  - mirrors that state for the camera / HUD / other goals (`getOnFoot()`),
//  - keeps the built-in interactables fresh: "Go ashore" (aboard, valid landing in reach) and "Climb aboard" (ashore, near
//    your ship), so they compete in the SAME one-winner pool as everything else registered in interactRegistry,
//  - sends `sprint` on change (Shift) and `disembark` / `reboard` through the LandOverlay (one pending transition at a time).
// DOM-free apart from `attach()`, so vitest drives it with a fake store/net.
import {
  LAND, LandOverlay, canReboard, findLanding, footStateOf, SHIP_CLASSES,
  type ClientMessage, type FootState, type Interactable, type InteractRegistry, type ShipPublic, type Walker,
} from '@ahoy/shared';
import type { Store } from '../state/store';
import { registerContextAction } from '../ui/context-actions';

export interface OnFootApi {
  readonly state: FootState;
  /** Your standing position + facing (0 = +Z, positive toward +X), only while on foot. */
  walker(): { x: number; z: number; facing: number } | null;
  readonly sprinting: boolean;
  /** The prompt that F / the context button would perform right now (null = none). */
  prompt(): { id: string; text: string; kind: string } | null;
  /** True while a modal (dialogue / merchant / quest) is open on foot: movement input is held at zero. */
  inputBlocked(): boolean;
  /** Perform it. Returns true when something was activated (so callers do not also run legacy F behaviour). */
  interact(): boolean;
  readonly overlay: LandOverlay;
  /** Fires when state or the prompt changes (not every frame). */
  onChange(cb: () => void): () => void;
  /** Hold / release sprint (Shift, touch). */
  setSprint(on: boolean): void;
}

type Net = { send(m: ClientMessage): void };

let current: OnFootApi | null = null;
export function setOnFoot(api: OnFootApi | null): void { current = api; }
export function getOnFoot(): OnFootApi | null { return current; }

const FACE_RATE = 8;

export class OnFootController implements OnFootApi {
  readonly overlay = new LandOverlay();
  state: FootState = 'sailing';
  sprinting = false;
  private face = 0;
  private last: { x: number; z: number } | null = null;
  private listeners = new Set<() => void>();
  private lastKey = '';
  private offs: Array<() => void> = [];
  private ashore = { x: 0, z: 0, ship: null as ShipPublic | null };

  constructor(private store: Store, private net: Net, private registry: InteractRegistry, private now: () => number = () => performance.now() / 1000, private suppressed: () => boolean = () => false) {
    this.offs.push(this.registry.register(this.disembarkProvider()), this.registry.register(this.reboardProvider()));
    store.subscribe(() => this.refresh());
  }

  dispose(): void { for (const o of this.offs) o(); this.offs = []; }

  private ship(): ShipPublic | null {
    const sn = this.store.snapshot;
    return sn?.you ? sn.ships.find(s => s.id === sn.you!.shipId) ?? null : null;
  }

  /** Where "you" are for interaction purposes: your feet on foot, else your ship's centre. */
  private who(): Walker | null {
    const sn = this.store.snapshot, sw = sn?.you?.swimmer;
    if (sw) return { x: sw.x, z: sw.z, fx: Math.sin(this.face), fz: Math.cos(this.face) };
    const s = this.ship();
    return s ? { x: s.x, z: s.z } : null;
  }

  walker(): { x: number; z: number; facing: number } | null {
    const sw = this.store.snapshot?.you?.swimmer;
    return this.state === 'on_foot' && sw ? { x: sw.x, z: sw.z, facing: this.face } : null;
  }

  /** Per-frame: smooth facing from movement (same convention as world/swimmers.ts). */
  frame(dt: number): void {
    const sw = this.store.snapshot?.you?.swimmer;
    if (!sw) { this.last = null; return; }
    if (this.last) {
      const dx = sw.x - this.last.x, dz = sw.z - this.last.z;
      if (Math.hypot(dx, dz) > 0.02) {
        let d = Math.atan2(dx, dz) - this.face;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.face += d * (1 - Math.exp(-dt * FACE_RATE));
      }
    }
    this.last = { x: sw.x, z: sw.z };
    this.overlay.update(this.now(), this.state);
  }

  /** Snapshot changed: re-derive state, drop stale pending/sprint, notify on change. */
  refresh(): void {
    const sn = this.store.snapshot, you = sn?.you ?? null;
    const sh = this.ship();
    const next = this.store.mode !== 'sea' || !you ? 'sailing' : footStateOf({ swimmer: you.swimmer ?? null, ship: sh ? { docked: sh.docked ?? null } : null });
    if (next !== this.state) {
      const was = this.state;
      this.state = next;
      if (was === 'on_foot' && this.sprinting) this.setSprint(false);
    }
    if (this.store.mode !== 'sea') this.overlay.reset();
    this.overlay.update(this.now(), this.state);
    const p = this.prompt();
    const key = `${this.state}|${p?.id ?? ''}|${this.overlay.transition ?? ''}`;
    if (key !== this.lastKey) { this.lastKey = key; for (const cb of this.listeners) cb(); }
  }

  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }

  inputBlocked(): boolean { return this.state === 'on_foot' && this.overlay.modalOpen; }

  setSprint(on: boolean): void {
    const want = on && this.state === 'on_foot' && !this.overlay.modalOpen;
    if (want === this.sprinting) return;
    this.sprinting = want;
    this.net.send({ t: 'sprint', on: want });
  }

  private winner(): Interactable | null {
    const w = this.who();
    // Aboard in the on-deck view F belongs to the deck prompts (onboard.ts); never show two prompts for one key.
    if (!w || this.suppressed() || !this.overlay.inputAllowed(this.state)) return null;
    // Facing only breaks ties (never hides a prompt): big targets like your own hull have no meaningful "front".
    return this.registry.resolve(w, { maxFacingRad: Math.PI });
  }

  prompt(): { id: string; text: string; kind: string } | null {
    const w = this.winner();
    return w ? { id: w.id, text: w.prompt, kind: w.kind } : null;
  }

  interact(): boolean {
    const w = this.winner();
    if (!w) return false;
    w.activate();
    return true;
  }

  // ───────── Built-in providers ─────────

  private disembarkProvider(): Interactable {
    const self = this;
    return {
      id: 'land:disembark', kind: 'dock', prompt: 'Go ashore', priority: LAND.priority.dock,
      get pos() { const s = self.ship(); return s ? { x: s.x, z: s.z } : { x: 0, z: 0 }; },
      get range() { const s = self.ship(); return s ? SHIP_CLASSES[s.shipClass].length : 0; },
      valid() {
        const s = self.ship();
        if (!s || self.state !== 'sailing' && self.state !== 'moored') return false;
        if (s.sinking || self.store.snapshot?.you?.swimmer) return false;
        if (self.state === 'moored') return true;
        return findLanding({ x: s.x, z: s.z, heading: s.heading, speed: s.speed, shipClass: s.shipClass, sinking: s.sinking }).ok;
      },
      activate() { if (self.overlay.begin('disembarking', self.now())) self.net.send({ t: 'disembark' }); },
    } as Interactable;
  }

  private reboardProvider(): Interactable {
    const self = this;
    return {
      id: 'land:reboard', kind: 'reboard', prompt: 'Climb aboard', priority: LAND.priority.reboard,
      get pos() { const s = self.ship(); return s ? { x: s.x, z: s.z } : { x: 0, z: 0 }; },
      get range() { const s = self.ship(); return s ? SHIP_CLASSES[s.shipClass].length / 2 + LAND.reboardReach + 2 : 0; },
      valid() {
        const s = self.ship(), sw = self.store.snapshot?.you?.swimmer;
        if (!s || !sw || self.state !== 'on_foot') return false;
        return canReboard({ x: s.x, z: s.z, heading: s.heading, speed: s.speed, shipClass: s.shipClass, sinking: s.sinking }, sw.x, sw.z).ok;
      },
      activate() { if (self.overlay.begin('reboarding', self.now())) self.net.send({ t: 'reboard' }); },
    } as Interactable;
  }

  /** Server error text arrived: stop waiting on a transition so the prompt comes back. */
  noteError(): void { this.overlay.fail(); this.refresh(); }

  /** Wire Shift (sprint) to the keyboard. Returns a detach function. Not used in tests. */
  attach(): () => void {
    const down = (e: KeyboardEvent) => { if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat) this.setSprint(true); };
    const up = (e: KeyboardEvent) => { if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.setSprint(false); };
    const blur = () => this.setSprint(false);
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    // Touch: a hold-to-run button in the contextual-action slot (only with touch controls up, only on foot).
    const offRun = registerContextAction({
      id: 'land:run', label: 'Run', icon: '🏃',
      onPress: () => this.setSprint(true), onRelease: () => this.setSprint(false),
      visible: () => this.state === 'on_foot' && document.documentElement.dataset.touchControls === 'on',
    });
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); offRun(); };
  }
}
