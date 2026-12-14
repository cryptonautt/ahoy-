// Spec §3 (fight mechanics): the SABOTAGE lever/accuracy mini-game, plus the spec §1 shark warning banner and the
// perfect-centre "seize the ship" result.
// The server owns the outcome (server/src/world/heist.ts): it sends the meter in you.swimmer.heist and judges the stop.
// This module only draws that meter with the same pure maths (rules/heist.ts) and reports when the player pulled.
//
// Controls (the meter itself is never clickable):
//   touch    the SABOTAGE context action (ui/context-actions.ts → world/touch.ts, a movable item in the touch layout
//            editor) starts the attempt, then stays up as the lever: tap it again while the needle is in the green
//   desktop  the dedicated SABOTAGE key (Settings → Controls, default B) — press to start, press again to pull. A
//            prompt shows the key while an enemy hull is in reach. The same context action is a `.ui-btn` too.
// The pull reports the elapsed time of the frame on screen when the input fired, so the judged position is exactly the
// needle the player saw, at any frame rate. The exact centre (a gold mark) seizes the whole ship (world/seize.ts).
import './sabotage.css';
import {
  CARGO_KINDS, CARGO_VALUE, HEIST_BAND, SHARK, SHIP_CLASSES, heistPerfectHalf, heistPointer, secondsToFirstBite,
  type GameEvent, type HeistMeter, type HeistZone,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Snapshot, Store } from '../state/store';
import { h, setHidden, setText, toggleClass } from './dom';
import { CARGO_LABEL } from './content';
import { registerContextAction } from './context-actions';
import { centerLayer } from './center-layer';
import { keyHint, keyMatches, getKey } from '../state/controls';
import { keyLabel } from './keybind';

type Swimmer = NonNullable<NonNullable<Snapshot['you']>['swimmer']>;
type Attempt = NonNullable<Swimmer['heist']>;
type HeistResult = Extract<GameEvent, { e: 'heist_result' }>;
type SeizeDone = Extract<GameEvent, { e: 'seize_done' }>;

const RESULT_MS = 2600;
/** While the meter is up these actions (swim home, climb) would end the attempt behind the player's back. */
const SWALLOW_WHILE_ACTIVE = ['water.return', 'ship.primary'];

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

/** The perfect-centre mark (bar fractions), drawn over the green band. Same rule the server judges with. */
export function perfectBand(m: Pick<HeistMeter, 'zoneCenter' | 'zoneWidth' | 'periodSec'>): { from: number; to: number } {
  const half = heistPerfectHalf(m);
  return { from: m.zoneCenter - half, to: m.zoneCenter + half };
}

export type SharkBanner = { level: 'soon' | 'circling' | 'attack'; text: string } | null;

/** Banner for a swimmer `overboardSec` seconds into a swim (null while the water is safe). */
export function sharkBanner(overboardSec: number): SharkBanner {
  if (overboardSec < SHARK.warnSec - 10) return null;
  if (overboardSec < SHARK.warnSec) return { level: 'soon', text: `Sharks in ${Math.ceil(SHARK.warnSec - overboardSec)}s – get back aboard (${keyHint('water.return')})` };
  if (overboardSec < SHARK.attackSec) return { level: 'circling', text: `A SHARK IS CIRCLING! It strikes in ${Math.ceil(secondsToFirstBite(overboardSec))}s – swim home (${keyHint('water.return')})` };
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

const touchOn = () => document.documentElement.dataset.touchControls === 'on';
const className = (cls: string) => SHIP_CLASSES[cls as keyof typeof SHIP_CLASSES]?.displayName ?? cls.replace('_', ' ');

// ───────── Component ─────────

export class SabotageUI {
  /** Desktop prompt showing the bound key while an enemy hull is in reach (or the meter is up). */
  private prompt = h('div', 'sab-prompt');
  private promptKey = h('kbd');
  private promptText = h('span');
  private blocked = h('div', 'sab-blocked ui-panel');
  private modal: HTMLElement;
  private bar = h('div', 'sab-bar');
  private perfect = h('div', 'sab-perfect', { title: 'Dead centre: seize the whole ship' });
  private needle = h('div', 'sab-needle');
  private title = h('div', 'sab-title', null, 'SABOTAGE');
  private sub = h('div', 'sab-sub');
  private hint = h('div', 'sab-hint');
  private result = h('div', 'sab-result');
  private banner = h('div', 'sab-shark ui-panel', { role: 'status', 'aria-live': 'polite' });
  private loot = h('div', 'sab-loot');
  private taken = h('div', 'sab-taken', { role: 'status', 'aria-live': 'assertive' });
  private takenTimer = 0;
  private root: HTMLElement;

  private attemptKey: string | null = null;
  private meter: HeistMeter | null = null;
  /** performance.now() at which the attempt's elapsed time was 0 (client clock). */
  private t0 = 0;
  /** performance.now() of the frame currently on screen (what the player sees when they press). */
  private shownAt = 0;
  private stopped = false;
  private stoppedAt = 0;
  private raf = 0;
  private showingResult: { until: number } | null = null;
  private overboard = { sec: 0, at: 0 };
  /** Keyboard handling is suspended (a dialog is open, or the player is typing). */
  blockedKeys: () => boolean = () => false;

  constructor(private store: Store, private net: Connection) {
    this.prompt.append(this.promptKey, this.promptText);
    this.modal = h('div', 'sab-modal ui-panel', { role: 'dialog', 'aria-label': 'Sabotage', hidden: true },
      this.title, this.sub, h('div', 'sab-track', null, this.bar, this.perfect, this.needle), this.hint, this.result);
    this.root = h('div', 'sab-root', null, this.prompt, this.blocked, this.banner, this.loot, this.taken);
    setHidden(this.prompt, true); setHidden(this.blocked, true); setHidden(this.banner, true); setHidden(this.loot, true); setHidden(this.taken, true);
    store.onEvent((e) => this.onEvent(e));
  }

  /** Mount into the UI root (and the centre layer for the mini-game). Call once. */
  mount(uiRoot: HTMLElement): void {
    uiRoot.append(this.root);
    (centerLayer() ?? document.body).append(this.modal);
    // One button for the whole interaction: it starts the attempt, then pulls the lever.
    registerContextAction({ id: 'sabotage', label: 'SABOTAGE', icon: '⚙', onPress: () => this.press(this.shownAt || performance.now()), visible: () => this.canStart() || this.canPull() });
    // Capture phase: the SABOTAGE key reaches nothing else (and R / F can't cancel a running attempt by accident).
    window.addEventListener('keydown', this.onKey, true);
  }

  private get key(): string { return getKey('water.sabotage'); }

  private swimmer(): Swimmer | null {
    return this.store.mode === 'sea' ? this.store.snapshot?.you?.swimmer ?? null : null;
  }

  private canStart(): boolean {
    const sw = this.swimmer();
    return !!sw && !!sw.heistTarget && !sw.heist && !this.showingResult && !this.active;
  }

  private canPull(): boolean { return this.active && !!this.meter && !this.stopped; }

  /** True while the meter is on screen. */
  get active(): boolean { return !this.modal.hidden; }

  private press(at: number): void {
    if (this.canPull()) this.pull(at);
    else if (this.canStart()) this.net.send({ t: 'heist_start' });
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || this.store.mode !== 'sea' || this.blockedKeys()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (keyMatches('water.sabotage', e.code)) {
      // Owned by SABOTAGE whenever it could do something; otherwise it is an unused key anyway.
      if (!this.canStart() && !this.canPull() && !this.active) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) this.press(this.shownAt || performance.now());
      return;
    }
    if (this.canPull() && (SWALLOW_WHILE_ACTIVE.some((id) => keyMatches(id, e.code)) || keyMatches('ship.bow', e.code))) { e.preventDefault(); e.stopImmediatePropagation(); }
  };

  private pull(at: number): void {
    if (!this.meter || this.stopped) return;
    this.stopped = true;
    // Judge the frame the player was looking at (never a time before the attempt began).
    this.stoppedAt = Math.max(this.t0, Math.min(at, performance.now()));
    this.needle.style.left = `${heistPointer(this.meter, (this.stoppedAt - this.t0) / 1000) * 100}%`;
    this.net.send({ t: 'heist_stop', elapsedMs: Math.max(0, Math.round(this.stoppedAt - this.t0)) });
    this.modal.classList.add('pulled');
    setText(this.hint, 'Pulling…');
  }

  update(): void {
    const sw = this.swimmer();
    const now = performance.now();
    // Desktop prompt with the bound key.
    const keyText = keyLabel(this.key);
    const promptOn = !touchOn() && (this.canStart() || this.canPull());
    setHidden(this.prompt, !promptOn);
    if (promptOn) {
      setText(this.promptKey, keyText);
      setText(this.promptText, this.canPull() ? 'PULL THE LEVER' : `SABOTAGE the ${className(sw!.heistTarget!.shipClass)} (${sw!.heistTarget!.difficulty})`);
    }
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
    if (gold > 0) setText(this.loot, `Carrying ${gold} stolen gold – swim home to bank it (${keyHint('water.return')})`);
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
    const pb = perfectBand(this.meter);
    this.perfect.style.left = `${pb.from * 100}%`;
    this.perfect.style.width = `${(pb.to - pb.from) * 100}%`;
    // Only NPC hulls can be seized (world/seize.ts): don't promise it on a player-crewed ship.
    const seizable = this.store.snapshot?.ships.find((s) => s.id === a.shipId)?.isNpc ?? false;
    setHidden(this.perfect, !seizable);
    setText(this.sub, `${a.difficulty} target`);
    const how = touchOn() ? 'Tap SABOTAGE' : `Press ${keyLabel(this.key)}`;
    setText(this.hint, seizable ? `${how} with the needle in the green – dead centre (gold) seizes the whole ship` : `${how} with the needle in the green`);
    setText(this.result, '');
    this.modal.className = 'sab-modal ui-panel';
    this.modal.hidden = false;
    cancelAnimationFrame(this.raf);
    const frame = (ts: number) => {
      if (this.modal.hidden || !this.meter) return;
      if (!this.stopped) {
        // rAF's timestamp is the frame's time on the performance.now() clock: what this frame shows.
        this.shownAt = Math.min(ts, performance.now());
        this.needle.style.left = `${heistPointer(this.meter, (this.shownAt - this.t0) / 1000) * 100}%`;
      }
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
    this.shownAt = 0;
  }

  private onEvent(e: GameEvent): void {
    const me = this.store.playerId;
    if (e.e === 'heist_result' && e.playerId === me) this.showResult(e);
    else if (e.e === 'heist_alert' && this.store.snapshot?.you?.shipId === e.shipId && !this.store.snapshot?.you?.swimmer) {
      this.store.toast('Someone tried to sabotage your ship! Check the water.', 'error');
    } else if (e.e === 'seize_done' && e.playerId === me) this.showTaken(e);
  }

  private showResult(r: HeistResult): void {
    if (this.modal.hidden || !this.meter) {
      // Result for an attempt we never drew (e.g. reconnect): just say it.
      this.store.toast(r.seize ? 'Perfect sabotage! Your crew is boarding the enemy ship.' : r.ok ? `Sabotage successful: ${lootText(r.stolen, r.gold)}` : 'Sabotage failed', r.ok ? 'good' : 'error');
      return;
    }
    this.stopped = true;
    if (!this.stoppedAt || this.stoppedAt < this.t0) this.stoppedAt = performance.now();
    if (r.pointer > 0) this.needle.style.left = `${r.pointer * 100}%`;
    toggleClass(this.modal, 'success', r.ok);
    toggleClass(this.modal, 'perfect', !!r.perfect);
    toggleClass(this.modal, 'fail', !r.ok);
    setText(this.hint, '');
    if (r.seize) {
      setText(this.title, 'PERFECT!');
      setText(this.result, 'Dead centre! Your ship comes alongside and your crew boards her…');
    } else if (r.ok) {
      setText(this.title, r.perfect ? 'PERFECT SABOTAGE' : 'SABOTAGE SUCCESSFUL');
      const note = r.perfect && r.note ? `${r.note}. ` : '';
      setText(this.result, `${note}Stolen: ${lootText(r.stolen, r.gold)} (worth ${r.value ?? 0} gold). Swim home to bank it (${keyHint('water.return')}).`);
    } else {
      setText(this.title, 'SABOTAGE FAILED');
      setText(this.result, r.reason === 'timeout' ? 'The lever slipped – the crew heard you!' : r.reason === 'cancelled' ? 'You lost your grip on the hull.' : 'The crew spotted you!');
    }
    this.showingResult = { until: performance.now() + RESULT_MS };
  }

  /** End of a seize sequence: the big "taken" banner and a summary of what was won. */
  private showTaken(e: SeizeDone): void {
    window.clearTimeout(this.takenTimer);
    if (!e.ok) {
      setText(this.taken, 'The boarding was called off');
      this.taken.className = 'sab-taken lost';
    } else {
      this.taken.replaceChildren(
        h('div', 'sab-taken-title', null, 'Enemy ship has been taken!'),
        h('div', 'sab-taken-sub', null, `${className(e.shipClass)} “${e.name}” – sell her to a merchant for ${e.prize?.offer ?? '?'} gold`));
      this.taken.className = 'sab-taken';
      this.store.toast(`Prize ${className(e.shipClass)} taken. Loot stowed in your ship: ${lootText(e.cargo, e.gold)}.`, 'good');
    }
    setHidden(this.taken, false);
    this.takenTimer = window.setTimeout(() => setHidden(this.taken, true), 4200);
  }
}
