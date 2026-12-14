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
import { keyMatches } from '../state/controls';
import { handleCombatWheel } from './combat-input';

export interface OnFootApi {
  readonly state: FootState;
  /** Your standing position + facing (0 = +Z, positive toward +X), only while on foot. */
  walker(): { x: number; z: number; facing: number } | null;
  readonly sprinting: boolean;
  /** Unit XZ direction the camera looks (for aiming); null unless on foot. */
  aimDir(): { x: number; z: number } | null;
  /** Combat registers its key / pointer handlers here (combat-input.ts); they run only on foot, with no modal open.
   *  A handler returns true when it consumed the event (the default is then prevented). */
  setCombatHandler(h: CombatHandler | null): void;
  /** The prompt that the interact key (E by default) / the context button would perform right now (null = none). */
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
export interface CombatHandler {
  key(code: string, down: boolean): boolean;
  pointer(button: number, down: boolean): boolean;
}

let current: OnFootApi | null = null;
export function setOnFoot(api: OnFootApi | null): void { current = api; }
export function getOnFoot(): OnFootApi | null { return current; }

const FACE_RATE = 8;

export class OnFootController implements OnFootApi {
  readonly overlay = new LandOverlay();
  state: FootState = 'sailing';
  sprinting = false;
  /** Run button tapped (not held): keep running until tapped again, winded, or off foot. */
  private latched = false;
  private runDownAt = 0;
  /** The other ways to ask for a run: Shift held, the Run button held, the stick pushed to its far edge. Any one of them runs. */
  private shiftHeld = false;
  private btnHeld = false;
  private stickRun = false;
  private stickFull = false;
  private offRun: (() => void) | null = null;
  private face = 0;
  private last: { x: number; z: number } | null = null;
  private listeners = new Set<() => void>();
  private lastKey = '';
  private offs: Array<() => void> = [];
  private ashore = { x: 0, z: 0, ship: null as ShipPublic | null };

  constructor(private store: Store, private net: Net, private registry: InteractRegistry, private now: () => number = () => performance.now() / 1000, private suppressed: () => boolean = () => false, private aim: () => { x: number; z: number } = () => ({ x: 0, z: 1 })) {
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
      const wasLatched = this.latched;
      this.latched = false; this.btnHeld = false; this.stickRun = false; this.stickFull = false;
      if (wasLatched && this.offRun) this.registerRun();
    }
    // Out of breath: a latched run ends (the server ignores the key until you recover).
    if (this.latched && you?.swimmer?.winded) { this.latched = false; this.applySprint(); if (this.offRun) this.registerRun(); }
    if (this.store.mode !== 'sea') this.overlay.reset();
    this.overlay.update(this.now(), this.state);
    const p = this.prompt();
    const key = `${this.state}|${p?.id ?? ''}|${this.overlay.transition ?? ''}`;
    if (key !== this.lastKey) { this.lastKey = key; for (const cb of this.listeners) cb(); }
  }

  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }

  private combat: CombatHandler | null = null;
  setCombatHandler(h: CombatHandler | null): void { this.combat = h; }
  aimDir(): { x: number; z: number } | null { return this.state === 'on_foot' ? this.aim() : null; }
  /** Combat input is live: on foot, no modal, no transition pending. */
  private combatLive(): boolean { return !!this.combat && this.state === 'on_foot' && this.overlay.inputAllowed(this.state); }

  inputBlocked(): boolean { return this.state === 'on_foot' && this.overlay.modalOpen; }

  /** The stick is pushed to its far edge (input.ts): that runs, letting go of the edge walks again. */
  setStickRun(on: boolean): void {
    if (on === this.stickRun) return;
    this.stickRun = on;
    this.applySprint();
  }

  /** The stick is in its sprint zone (or locked): a FULL sprint, for the camera's field-of-view boost. */
  setStickFull(on: boolean): void { this.stickFull = on; }
  /** Sprinting flat out: the stick's sprint zone / lock, Shift, or the Run button (not the stick's gentler run zone). */
  get fullSprint(): boolean { return this.sprinting && (this.stickFull || this.shiftHeld || this.btnHeld || this.latched); }

  /** Running = any of Shift, the Run button (held or latched) or the stick at its edge. Otherwise the character walks. */
  private applySprint(): void { this.setSprint(this.shiftHeld || this.btnHeld || this.latched || this.stickRun); }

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

  /** findLanding costs up to tens of ms near a village, so the prompt asks at most once per (3 m bucket, class) and
   *  re-asks only when the ship has moved or ~1 s has passed. The server re-validates on the actual disembark anyway. */
  private landMemo: { key: string; at: number; ok: boolean } | null = null;
  private landingOk(s: ShipPublic): boolean {
    if (Math.abs(s.speed) > LAND.maxShipSpeed) return false;
    const key = `${Math.round(s.x / 3)}|${Math.round(s.z / 3)}|${s.shipClass}`;
    const now = this.now();
    if (this.landMemo && this.landMemo.key === key && now - this.landMemo.at < 1.5) return this.landMemo.ok;
    const ok = findLanding({ x: s.x, z: s.z, heading: s.heading, speed: s.speed, shipClass: s.shipClass, sinking: s.sinking }).ok;
    this.landMemo = { key, at: now, ok };
    return ok;
  }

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
        return self.landingOk(s);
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

  /** (Re)register the Run button; its label says what a tap does (Run, or Walk while a run is latched on). */
  private registerRun(): void {
    this.offRun?.();
    this.offRun = registerContextAction({
      id: 'land:run', label: this.latched ? 'Walk' : 'Run', icon: this.latched ? '🚶' : '🏃',
      onPress: () => {
        if (this.latched) { this.latched = false; this.btnHeld = false; this.runDownAt = 0; this.applySprint(); this.registerRun(); }
        else { this.runDownAt = this.now(); this.btnHeld = true; this.applySprint(); }
      },
      onRelease: () => {
        const tap = this.runDownAt && this.now() - this.runDownAt < 0.35;
        this.btnHeld = false;
        if (tap && !this.latched) { this.latched = true; this.registerRun(); }
        this.runDownAt = 0;
        this.applySprint();
      },
      // Touch has no separate sprint button: the one stick walks, runs and sprints (stick-drive.ts). This button is for mouse and keyboard.
      visible: () => this.state === 'on_foot' && document.documentElement.dataset.touchControls !== 'on',
    });
  }

  /** Wire the sprint key (Shift by default), the combat mouse buttons and the weapon-swap wheel. Returns a detach function. Not used in tests. */
  attach(): () => void {
    const typing = () => { const el = document.activeElement; return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); };
    const down = (e: KeyboardEvent) => {
      if (keyMatches('onfoot.sprint', e.code) && !e.repeat) { this.shiftHeld = true; this.applySprint(); }
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !typing() && this.combatLive() && this.combat!.key(e.code, true)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const up = (e: KeyboardEvent) => {
      if (keyMatches('onfoot.sprint', e.code)) { this.shiftHeld = false; this.applySprint(); }
      if (this.combat && this.state === 'on_foot') this.combat.key(e.code, false); // releases always pass (a held guard must not stick)
    };
    const pdown = (e: MouseEvent) => { if ((e.target as HTMLElement | null)?.tagName === 'CANVAS' && this.combatLive() && this.combat!.pointer(e.button, true)) { e.preventDefault(); } };
    const pup = (e: MouseEvent) => { if (this.combat && this.state === 'on_foot') this.combat.pointer(e.button, false); };
    const ctx = (e: Event) => { if ((e.target as HTMLElement | null)?.tagName === 'CANVAS' && this.state === 'on_foot' && this.combat) e.preventDefault(); };
    // Mouse wheel over the world swaps weapon while one is drawn (capture + stop: the camera zoom keeps the wheel otherwise).
    const wheel = (e: WheelEvent) => {
      if (this.state !== 'on_foot' || !this.overlay.inputAllowed(this.state) || !e.deltaY || (e.target as HTMLElement | null)?.tagName !== 'CANVAS') return;
      if (handleCombatWheel(e.deltaY > 0 ? 1 : -1, this.now())) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('wheel', wheel, { capture: true, passive: false });
    window.addEventListener('mousedown', pdown); window.addEventListener('mouseup', pup); window.addEventListener('contextmenu', ctx);
    const blur = () => { this.shiftHeld = false; this.btnHeld = false; this.applySprint(); };
    window.addEventListener('keydown', down, true); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    // The Run button (touch and desktop): hold to run while pressed; a quick tap keeps running until tapped again.
    this.registerRun();
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); this.offRun?.(); this.offRun = null; window.removeEventListener('wheel', wheel, { capture: true }); window.removeEventListener('mousedown', pdown); window.removeEventListener('mouseup', pup); window.removeEventListener('contextmenu', ctx); };
  }
}
