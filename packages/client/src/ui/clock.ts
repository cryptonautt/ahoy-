// HUD clock: the shared time of day, a sun / moon icon for the phase, the weather and a small wind arrow. Near or on an
// island it shows that island's own weather (shared islandWeather) and name instead; notable changes while you are close
// (dusk, dawn, rain, storm, night market rates) are toasted, throttled. It reads the sky the sea is lit with
// (window.__ahoyAtmo.state), so the clock, the sea and the islands always agree.
import {
  clockLabel, describeWeather, islandNear, islandWeather, villageOf,
  type AtmosphereState, type IslandDef, type IslandWeather,
} from '@ahoy/shared';
import type { Store } from '../state/store';
import { currentSky } from '../world/islandlife';
import { h, setText } from './dom';

export type PhaseIcon = 'sun' | 'moon' | 'dawn' | 'dusk';

/** Which icon shows for the sky: the sun by day, the moon by night, the half-sun at the two twilights. Pure. */
export function phaseIcon(a: Pick<AtmosphereState, 'phase'>): PhaseIcon {
  if (a.phase === 'dawn') return 'dawn';
  if (a.phase === 'dusk') return 'dusk';
  return a.phase === 'day' ? 'sun' : 'moon';
}

const SVG = (inner: string) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
export const ICON_SVG: Record<PhaseIcon, string> = {
  sun: SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: SVG('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  dawn: SVG('<path d="M5 18a7 7 0 0 1 14 0M12 5v3M4.9 9.9l1.4 1.4M19.1 9.9l-1.4 1.4M2 18h20"/>'),
  dusk: SVG('<path d="M5 18a7 7 0 0 1 14 0M12 8V5M2 18h20M8 21h8"/>'),
};

/** Rotation (deg, 0 = up) of the wind arrow for a shared wind heading, with north up the screen (-z). Pure. */
export function windArrowDeg(windDirection: number): number {
  return (Math.atan2(Math.cos(windDirection), -Math.sin(windDirection)) * 180) / Math.PI;
}

export interface ClockView {
  time: string;
  icon: PhaseIcon;
  /** The island's name when near one, else null. */
  place: string | null;
  /** The weather line: the island's own near an island, the shared sky otherwise. */
  weather: string;
  windDeg: number;
  wind: number;
}

/** What the clock shows. `island` = the island you are on or beside, if any. Pure. */
export function clockView(a: AtmosphereState, island: IslandDef | null): ClockView {
  const w: IslandWeather | null = island ? islandWeather(island, a) : null;
  return {
    time: clockLabel(a.timeOfDay), icon: phaseIcon(a),
    place: island ? island.name : null,
    weather: w ? w.label : describeWeather(a),
    windDeg: windArrowDeg(w ? w.windDirection : a.windDirection), wind: w ? w.wind : a.windStrength,
  };
}

export interface ToastCtx { island: IslandDef; village: string }

/**
 * Notable changes between two skies while near an island: dusk falling, dawn, rain, a storm, night market rates. Pure; the
 * caller throttles. The village name is used for dusk and the market.
 */
export function skyToasts(prev: AtmosphereState | null, next: AtmosphereState, ctx: ToastCtx): string[] {
  if (!prev) return [];
  const out: string[] = [];
  const crossed = (before: number, after: number, at: number) => before < at && after >= at;
  const fell = (before: number, after: number, at: number) => before > at && after <= at;
  if (fell(prev.daylight, next.daylight, 0.4)) out.push(`Dusk falls on ${ctx.village}: the lamps are lit`);
  if (crossed(prev.daylight, next.daylight, 0.4)) out.push(`Dawn breaks over ${ctx.island.name}: the village wakes`);
  if (crossed(prev.rain, next.rain, 0.3)) out.push(`Rain sweeps over ${ctx.island.name}`);
  if (crossed(prev.storm, next.storm, 0.35)) out.push(`A storm breaks over ${ctx.island.name}: the villagers take shelter`);
  if (fell(prev.daylight, next.daylight, 0.25)) out.push(`The ${ctx.village} market keeps night rates`);
  return out;
}

const TOAST_GAP_MS = 25_000;

export class Clock {
  readonly el: HTMLDivElement;
  private timeEl = h('span', 'clk-time');
  private iconEl = h('span', 'clk-icon');
  private placeEl = h('span', 'clk-place');
  private wxEl = h('span', 'clk-wx');
  private arrowEl = h('span', 'clk-arrow', { 'aria-hidden': 'true' }, '➤');
  private prev: AtmosphereState | null = null;
  private lastToastAt = -1e12;
  private lastKey = '';

  constructor(private store: Store, private now: () => number = () => performance.now()) {
    this.el = h('div', 'clk', { role: 'status', 'aria-label': 'Time and weather' },
      this.iconEl, h('span', 'clk-main', null, h('span', 'clk-row', null, this.timeEl, this.placeEl), this.wxEl), this.arrowEl);
    this.el.hidden = true;
  }

  /** The island the local player is on or beside: standing ashore (swimmer.islandId) or sailing within ~1.6 shorelines. */
  private nearIsland(): IslandDef | null {
    const snap = this.store.snapshot;
    const you = snap?.you;
    if (!you) return null;
    const sw = you.swimmer;
    const x = sw?.x ?? snap.ships.find(s => s.id === you.shipId)?.x;
    const z = sw?.z ?? snap.ships.find(s => s.id === you.shipId)?.z;
    if (typeof x !== 'number' || typeof z !== 'number') return null;
    return islandNear(x, z, sw?.ashore ? 3 : 1.6);
  }

  update(): void {
    const show = this.store.mode === 'sea' && !!this.store.snapshot?.you;
    if (this.el.hidden === show) this.el.hidden = !show;
    if (!show) { this.prev = null; return; }
    const sky = currentSky();
    const island = this.nearIsland();
    const v = clockView(sky, island);
    const key = `${v.time}|${v.icon}|${v.place}|${v.weather}|${Math.round(v.windDeg / 5)}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.iconEl.innerHTML = ICON_SVG[v.icon];
      setText(this.timeEl, v.time);
      setText(this.placeEl, v.place ?? '');
      setText(this.wxEl, v.weather);
      this.arrowEl.style.transform = `rotate(${(v.windDeg - 90).toFixed(0)}deg)`;
      this.arrowEl.style.opacity = String(0.45 + 0.55 * Math.min(1, v.wind * 1.4));
      this.el.dataset.phase = v.icon;
    }
    // Toasts only while near an island, and not more than one every TOAST_GAP_MS.
    if (island && this.prev) {
      const village = villageOf(island.id)?.name ?? 'the village';
      const list = skyToasts(this.prev, sky, { island, village });
      if (list.length && this.now() - this.lastToastAt >= TOAST_GAP_MS) { this.store.toast(list[0], 'info'); this.lastToastAt = this.now(); }
    }
    this.prev = sky;
  }
}
