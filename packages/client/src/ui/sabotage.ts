// Spec §3 (fight mechanics): the SABOTAGE lever/accuracy mini-game, plus the spec §1 shark warning banner.
// The server owns the outcome (server/src/world/heist.ts): it sends the meter in you.swimmer.heist and judges the stop.
// This module only draws that meter with the same pure maths (rules/heist.ts) and reports when the player pulled.
//
// Layout hooks: another lane is rebuilding the HUD. If it exposes `registerContextAction` / `#hud-center-layer`,
// the adapter below uses them; until then this module mounts its own pointer-events-safe elements.
import './sabotage.css';
import {
  CARGO_KINDS, CARGO_VALUE, HEIST_BAND, SHARK, heistPointer, heistZoneAt, secondsToFirstBite,
  type GameEvent, type HeistMeter, type HeistZone,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Snapshot, Store } from '../state/store';
import { button, h, setHidden, setText, toggleClass } from './dom';
import { CARGO_LABEL } from './content';

type Swimmer = NonNullable<NonNullable<Snapshot['you']>['swimmer']>;
type Attempt = NonNullable<Swimmer['heist']>;
type HeistResult = Extract<GameEvent, { e: 'heist_result' }>;

/** Desktop hotkey: E is the starboard broadside aboard, and does nothing while swimming. */
export const SABOTAGE_KEY = 'E';
const RESULT_MS = 2600;

// ───────── Pure helpers (tested) ─────────

export interface Band { zone: HeistZone; from: number; to: number }

/** Coloured bands of the bar, left to right (red, orange, yellow, green, yellow, orange, red), clipped to 0..1. */
export function meterBands(m: Pick<HeistMeter, 'zoneCenter' | 'zoneWidth'>): Band[] {
  const half = m.zoneWidth / 2, c = m.zoneCenter;
  const edges: [HeistZone, number, number][] = [
    ['red', -Infinity, c - half - 2 * HEIST_BAND], ['orange', c - half - 2 * HEIST_BAND, c - half - HEIST_BAND],
    ['yellow', c - half - HEIST_BAND, c - half], ['green', c - half, c + half], ['yellow', c + half, c + half + HEIST_BAND],
    ['orange', c + half + HEIST_BAND, c + half + 2 * HEIST_BAND], ['red', c + half + 2 * HEIST_BAND, Infinity],
  ];
  const out: Band[] = [];
  for (const [zone, a, b] of edges) {
    const from = Math.max(0, a), to = Math.min(1, b);
    if (to - from > 1e-6) out.push({ zone, from, to });
  }
  return out;
}

export type SharkBanner = { level: 'soon' | 'circling' | 'attack'; text: string } | null;

/** Banner for a swimmer `overboardSec` seconds into a swim (null while the water is safe). */
export function sharkBanner(overboardSec: number): SharkBanner {
  if (overboardSec < SHARK.warnSec - 10) return null;
  if (overboardSec < SHARK.warnSec) return { level: 'soon', text: `Sharks in ${Math.ceil(SHARK.warnSec - overboardSec)}s – get back aboard (R)` };
  if (overboardSec < SHARK.attackSec) return { level: 'circling', text: `A SHARK IS CIRCLING! It strikes in ${Math.ceil(secondsToFirstBite(overboardSec))}s – swim home (R)` };
  return { level: 'attack', text: 'SHARK ATTACK!' };
}

/** "2 Treasure, 1 Trade goods, +70 gold" (most valuable first). */
export function lootText(stolen: Partial<Record<string, number>> | undefined, gold: number | undefined): string {
  const parts: string[] = [];
  const kinds = [...CARGO_KINDS].sort((a, b) => CARGO_VALUE[b] - CARGO_VALUE[a]);
  for (const k of kinds) { const n = stolen?.[k] ?? 0; if (n > 0) parts.push(`${n} ${CARGO_LABEL[k] ?? k}`); }
  if (gold && gold > 0) parts.push(`+${gold} gold`);
  return parts.join(', ') || 'nothing';
}

// ───────── Layout adapter (HUD lane hooks, with fallbacks) ─────────

interface ContextAction { id: string; label: string; icon?: string; onPress: () => void; visible: () => boolean }
type Registry = { registerContextAction?: (a: ContextAction) => void };

function centerLayer(): HTMLElement {
  return document.getElementById('hud-center-layer') ?? document.body;
}

// ───────── Component ─────────

export class SabotageUI {
  /** Contextual SABOTAGE button (fallback placement; hidden when the HUD lane's context-action slot takes over). */
  readonly button: HTMLButtonElement;
  private blocked = h('div', 'sab-blocked ui-panel');
  private modal: HTMLElement;
  private bar = h('div', 'sab-bar');
  private needle = h('div', 'sab-needle');
  private title = h('div', 'sab-title', null, 'SABOTAGE');
  private sub = h('div', 'sab-sub');
  private hint = h('div', 'sab-hint');
  private result = h('div', 'sab-result');
  private banner = h('div', 'sab-shark ui-panel', { role: 'status', 'aria-live': 'polite' });
  private loot = h('div', 'sab-loot');
  private root: HTMLElement;

  private attemptKey: string | null = null;
  private meter: HeistMeter | null = null;
  /** performance.now() at which the attempt's elapsed time was 0 (client clock). */
  private t0 = 0;
  private stopped = false;
  private stoppedAt = 0;
  private raf = 0;
  private showingResult: { until: number } | null = null;
  private overboard = { sec: 0, at: 0 };
  private registered = false;

  constructor(private store: Store, private net: Connection) {
    this.button = button(h('span', 'sab-btn-inner', null, h('span', 'sab-ico', { 'aria-hidden': 'true' }, '⚙'), 'SABOTAGE', h('kbd', null, null, SABOTAGE_KEY)),
      'sab-btn ui-btn interactive', () => this.start(), { type: 'button', 'aria-label': 'Sabotage the enemy ship' });
    this.modal = h('div', 'sab-modal ui-panel interactive', { role: 'dialog', 'aria-label': 'Sabotage', hidden: true },
      this.title, this.sub, h('div', 'sab-track', null, this.bar, this.needle), this.hint, this.result);
    this.modal.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.pull(); });
    this.root = h('div', 'sab-root', null, this.button, this.blocked, this.banner, this.loot);
    setHidden(this.button, true); setHidden(this.blocked, true); setHidden(this.banner, true); setHidden(this.loot, true);
    store.onEvent((e) => this.onEvent(e));
  }

  /** Mount into the UI root (and the centre layer for the mini-game). Call once. */
  mount(uiRoot: HTMLElement): void {
    uiRoot.append(this.root);
    centerLayer().append(this.modal);
    const reg = (window as unknown as { ahoyHud?: Registry }).ahoyHud;
    if (reg?.registerContextAction) {
      reg.registerContextAction({ id: 'sabotage', label: 'SABOTAGE', icon: '⚙', onPress: () => this.start(), visible: () => this.canStart() });
      this.registered = true;
    }
  }

  private swimmer(): Swimmer | null {
    return this.store.mode === 'sea' ? this.store.snapshot?.you?.swimmer ?? null : null;
  }

  private canStart(): boolean {
    const sw = this.swimmer();
    return !!sw && !!sw.heistTarget && !sw.heist && !this.showingResult;
  }

  /** True while the meter is on screen (it owns Space/E then). */
  get active(): boolean { return !this.modal.hidden; }

  start(): void {
    if (!this.canStart()) return;
    this.net.send({ t: 'heist_start' });
  }

  /** Hotkey handler: E starts, and E / Space pull the lever while the meter is up. Returns true if handled. */
  hotkey(e: KeyboardEvent): boolean {
    if (this.active && (e.code === 'Space' || e.code === 'KeyE')) { e.preventDefault(); this.pull(); return true; }
    if (e.code === 'KeyE' && this.canStart()) { this.start(); return true; }
    return false;
  }

  private pull(): void {
    if (!this.meter || this.stopped) return;
    this.stopped = true;
    this.stoppedAt = performance.now();
    this.net.send({ t: 'heist_stop', elapsedMs: Math.max(0, Math.round(this.stoppedAt - this.t0)) });
    this.modal.classList.add('pulled');
    setText(this.hint, 'Pulling…');
  }

  update(): void {
    const sw = this.swimmer();
    const now = performance.now();
    // Button / blocked reason.
    const showBtn = this.canStart() && !this.registered;
    setHidden(this.button, !showBtn);
    if (sw?.heistTarget) this.button.title = `Sabotage the ${sw.heistTarget.shipClass.replace('_', ' ')} (${sw.heistTarget.difficulty})`;
    const blockedText = sw && !sw.heist && !sw.heistTarget && sw.heistBlocked && !this.showingResult && this.modal.hidden ? sw.heistBlocked : '';
    setText(this.blocked, blockedText ? `Sabotage: ${blockedText}` : '');
    setHidden(this.blocked, !blockedText);

    // Attempt lifecycle.
    const a = sw?.heist ?? null;
    if (a) {
      const key = `${a.shipId}:${a.periodSec}:${a.phase0}:${a.zoneCenter}`;
      if (key !== this.attemptKey) this.open(a, key, now);
    } else if (this.attemptKey && !this.showingResult && (!this.stopped || now - this.stoppedAt > 1500)) {
      this.close();
    }
    if (this.showingResult && now > this.showingResult.until) { this.showingResult = null; this.close(); }

    // Shark banner + carried loot.
    if (sw && sw.overboardSec !== undefined && sw.overboardSec !== this.overboard.sec) this.overboard = { sec: sw.overboardSec, at: now };
    const ob = sw && sw.phase === 'swimming' ? this.overboard.sec + Math.min(0.5, (now - this.overboard.at) / 1000) : -1;
    const b = ob >= 0 ? sharkBanner(ob) : null;
    setHidden(this.banner, !b);
    if (b) { setText(this.banner, b.text); this.banner.dataset.level = b.level; }
    const gold = sw?.carriedGold ?? 0;
    setHidden(this.loot, !(sw && gold > 0));
    if (gold > 0) setText(this.loot, `Carrying ${gold} stolen gold – swim home to bank it (R)`);
  }

  private open(a: Attempt, key: string, now: number): void {
    this.attemptKey = key;
    this.meter = { periodSec: a.periodSec, zoneCenter: a.zoneCenter, zoneWidth: a.zoneWidth, phase0: a.phase0 };
    // Snapshot elapsed + time since that snapshot arrived.
    this.t0 = now - a.elapsedMs - Math.max(0, now - (this.store.snapshotAt || now));
    this.stopped = false;
    this.showingResult = null;
    setText(this.title, 'SABOTAGE');
    this.bar.replaceChildren(...meterBands(this.meter).map(band => h('div', `sab-band ${band.zone}`, { style: `left:${band.from * 100}%;width:${(band.to - band.from) * 100}%` })));
    setText(this.sub, `${a.difficulty} target`);
    setText(this.hint, `Tap, click or press ${SABOTAGE_KEY} / Space to pull the lever in the green`);
    setText(this.result, '');
    this.modal.className = 'sab-modal ui-panel interactive';
    this.modal.hidden = false;
    cancelAnimationFrame(this.raf);
    const frame = () => {
      if (this.modal.hidden || !this.meter) return;
      const t = (this.stopped ? this.stoppedAt : performance.now()) - this.t0;
      this.needle.style.left = `${heistPointer(this.meter, t / 1000) * 100}%`;
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  private close(): void {
    cancelAnimationFrame(this.raf);
    this.modal.hidden = true;
    this.attemptKey = null;
    this.meter = null;
    this.stopped = false;
  }

  private onEvent(e: GameEvent): void {
    const me = this.store.playerId;
    if (e.e === 'heist_result' && e.playerId === me) this.showResult(e);
    else if (e.e === 'heist_alert' && this.store.snapshot?.you?.shipId === e.shipId && !this.store.snapshot?.you?.swimmer) {
      this.store.toast('Someone tried to sabotage your ship! Check the water.', 'error');
    }
  }

  private showResult(r: HeistResult): void {
    if (this.modal.hidden || !this.meter) {
      // Result for an attempt we never drew (e.g. reconnect): just say it.
      this.store.toast(r.ok ? `Sabotage successful: ${lootText(r.stolen, r.gold)}` : 'Sabotage failed', r.ok ? 'good' : 'error');
      return;
    }
    this.stopped = true;
    if (!this.stoppedAt || this.stoppedAt < this.t0) this.stoppedAt = performance.now();
    if (r.pointer > 0) this.needle.style.left = `${r.pointer * 100}%`;
    toggleClass(this.modal, 'success', r.ok);
    toggleClass(this.modal, 'fail', !r.ok);
    if (r.ok) {
      setText(this.title, 'SABOTAGE SUCCESSFUL');
      setText(this.result, `Stolen: ${lootText(r.stolen, r.gold)} (worth ${r.value ?? 0} gold). Swim home to bank it (R).`);
      setText(this.hint, '');
    } else {
      setText(this.title, 'SABOTAGE FAILED');
      setText(this.result, r.reason === 'timeout' ? 'The lever slipped – the crew heard you!' : r.reason === 'cancelled' ? 'You lost your grip on the hull.' : 'The crew spotted you!');
      setText(this.hint, '');
    }
    this.showingResult = { until: performance.now() + RESULT_MS };
    window.setTimeout(() => { setText(this.title, 'SABOTAGE'); }, RESULT_MS + 50);
  }
}
