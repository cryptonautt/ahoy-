// Diving & islands UI: breath bar and depth meter, the "Press V to dive" hint, island arrival toasts, the Wildlife Log
// (species you have seen, remembered per device) and a touch dive button. The server judges diving (DIVE in shared
// islands.ts); this file only sends `{ t: 'dive' }` and shows what the snapshot says.
// Keys: V dive / surface (while overboard; on a ship V is still the on-deck view), L wildlife log.
import { ANIMALS, ANIMAL_IDS, DIVE, SPECIES, SPECIES_IDS, islandNear, inIslandShallows, observableSpecies, seabedDepth, surfaceSpecies, spottableAnimals, type AnimalId, type SpeciesId } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { button, h, setHidden } from './dom';
import { isTypingTarget } from './dom';

const STORAGE_KEY = 'ahoy.wildlife';
const ANIMALS_KEY = 'ahoy.animals';
const DISCOVER_EVERY_MS = 400;

/** Species ids from saved JSON; anything unknown or malformed is dropped. Pure. */
export function parseDiscovered(raw: string | null): SpeciesId[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? SPECIES_IDS.filter(id => v.includes(id)) : [];
  } catch { return []; }
}

/** The species in `seen` that are not in `known`, in a stable order. Pure. */
export function newSpecies(known: ReadonlySet<SpeciesId>, seen: readonly SpeciesId[]): SpeciesId[] {
  return SPECIES_IDS.filter(id => seen.includes(id) && !known.has(id));
}

/** Island animal ids from saved JSON; anything unknown or malformed is dropped. Pure. */
export function parseAnimals(raw: string | null): AnimalId[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? ANIMAL_IDS.filter(id => v.includes(id)) : [];
  } catch { return []; }
}

/** The animals in `seen` that are not in `known`, in a stable order. Pure. */
export function newAnimals(known: ReadonlySet<AnimalId>, seen: readonly AnimalId[]): AnimalId[] {
  return ANIMAL_IDS.filter(id => seen.includes(id) && !known.has(id));
}

/** Where an undiscovered animal can be found, for the log. */
export const ANIMAL_HABITAT: Record<(typeof ANIMALS)[AnimalId]['habitat'], string> = {
  village: 'island villages and farms', forest: 'the island forests', beach: 'the beaches', highland: 'the high ground', coast_air: 'the sky over the coast', wilds: 'the wild corners of one island or another',
};

/** Breath bar fill (0..1) and a state class for its colour. Pure. */
export function breathState(breath: number): { frac: number; level: 'ok' | 'low' | 'critical' } {
  const frac = Math.max(0, Math.min(1, breath / DIVE.maxBreath));
  return { frac, level: frac > 0.4 ? 'ok' : frac > 0.18 ? 'low' : 'critical' };
}

/** Stamina bar for a walker ashore (pure): fill 0..1, shown only while not full, red and pulsing when winded. */
export function staminaBarState(stamina: number | undefined, winded: boolean | undefined): { frac: number; visible: boolean; level: 'ok' | 'low' | 'winded' } {
  const frac = Math.max(0, Math.min(1, stamina ?? 1));
  const w = !!winded;
  return { frac, visible: w || frac < 0.995, level: w ? 'winded' : frac < 0.25 ? 'low' : 'ok' };
}

export class DiveUI {
  readonly el: HTMLDivElement;
  private meter: HTMLDivElement;
  private fill: HTMLDivElement;
  private depthText: HTMLSpanElement;
  private hint: HTMLDivElement;
  private tint: HTMLDivElement;
  private touchBtn: HTMLButtonElement;
  private logBtn: HTMLButtonElement;
  private log: HTMLDivElement;
  private known: Set<SpeciesId>;
  private knownAnimals: Set<AnimalId>;
  private nextSpot = 0;
  private lastIsland: string | null = null;
  private announced = new Set<string>();
  private nextDiscover = 0;
  private logOpen = false;
  private stamBar: HTMLDivElement;
  private stamFill: HTMLDivElement;
  private runHinted = false;
  private lastLogKey = '';
  private coarse = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

  constructor(private store: Store, private net: Connection, private storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()) {
    this.known = new Set(parseDiscovered(storage?.getItem(STORAGE_KEY) ?? null));
    this.knownAnimals = new Set(parseAnimals(storage?.getItem(ANIMALS_KEY) ?? null));
    this.fill = h('div', 'dive-fill');
    this.depthText = h('span', 'dive-depth', null, '0 m');
    this.meter = h('div', 'dive-meter', null,
      h('div', 'dive-row', null, h('span', null, null, 'BREATH'), this.depthText),
      h('div', 'dive-bar', null, this.fill),
      h('div', 'dive-keys', null, 'V surface · L wildlife log'));
    this.stamFill = h('div', 'stam-fill');
    this.stamBar = h('div', 'stam-bar', { 'aria-hidden': 'true' }, this.stamFill);
    this.hint = h('div', 'dive-hint');
    this.tint = h('div', 'dive-tint');
    this.touchBtn = button('DIVE', 'dive-touch', () => this.toggleDive(), { 'aria-label': 'Dive or surface' });
    this.logBtn = button('Wildlife', 'dive-log-btn ui-btn is-sm', () => this.setLogOpen(!this.logOpen), { title: 'Wildlife log (L)' });
    this.log = h('div', 'dive-log', { role: 'dialog', 'aria-label': 'Wildlife log' });
    this.el = h('div', 'dive-root', null, this.tint, this.meter, this.stamBar, this.hint, this.touchBtn, this.logBtn, this.log);
    for (const e of [this.meter, this.stamBar, this.hint, this.tint, this.touchBtn, this.log]) setHidden(e, true);
    window.addEventListener('keydown', this.onKey);
  }

  get isOpen(): boolean { return this.logOpen; }

  setLogOpen(open: boolean): void { this.logOpen = open; this.lastLogKey = ''; this.update(); }

  private swimmer() { return this.store.mode === 'sea' ? this.store.snapshot?.you?.swimmer ?? null : null; }

  private onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
    if (e.code === 'KeyL' && (this.store.mode === 'sea' || this.store.mode === 'lobby')) { this.setLogOpen(!this.logOpen); return; }
    if (e.code === 'KeyV' && this.swimmer()) { e.preventDefault(); this.toggleDive(); }
  };

  toggleDive(): void {
    const sw = this.swimmer();
    if (!sw) return;
    this.net.send({ t: 'dive', on: !sw.diving });
  }

  private discover(x: number, z: number, depth: number, surface = false): void {
    const now = performance.now();
    if (now < this.nextDiscover) return;
    this.nextDiscover = now + DISCOVER_EVERY_MS;
    const worldT = (this.store.serverNow(now) ?? now) / 1000;
    for (const id of newSpecies(this.known, surface ? surfaceSpecies(x, z, worldT) : observableSpecies(x, z, depth, worldT))) {
      this.known.add(id);
      this.store.toast(`New species: ${SPECIES[id].name}. ${SPECIES[id].blurb}`, 'good');
      this.lastLogKey = '';
    }
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify([...this.known])); } catch { /* private mode */ }
  }

  /** Island animals within a few strides of a walker ashore: toast and remember each new kind. */
  private spot(x: number, z: number): void {
    const now = performance.now();
    if (now < this.nextSpot) return;
    this.nextSpot = now + DISCOVER_EVERY_MS;
    const worldT = (this.store.serverNow(now) ?? now) / 1000;
    const fresh = newAnimals(this.knownAnimals, spottableAnimals(x, z, worldT));
    if (fresh.length === 0) return;
    for (const id of fresh) {
      this.knownAnimals.add(id);
      this.store.toast(`${ANIMALS[id].creature ? 'New encounter' : 'New animal'}: ${ANIMALS[id].name}. ${ANIMALS[id].blurb}`, 'good');
    }
    this.lastLogKey = '';
    try { this.storage?.setItem(ANIMALS_KEY, JSON.stringify([...this.knownAnimals])); } catch { /* private mode */ }
  }

  update(): void {
    const s = this.store;
    const sea = s.mode === 'sea';
    const sw = this.swimmer();
    setHidden(this.logBtn, s.mode !== 'lobby');

    // Island arrival toast: the swimmer's position, else your ship's.
    const snap = s.snapshot;
    const ship = sea && snap ? snap.ships.find(x => x.id === snap.you?.shipId) : undefined;
    const pos = sw ?? ship;
    const isl = pos ? islandNear(pos.x, pos.z, 2.2) : null;
    if ((isl?.id ?? null) !== this.lastIsland) {
      this.lastIsland = isl?.id ?? null;
      if (isl && !this.announced.has(isl.id)) { this.announced.add(isl.id); s.toast(`${isl.name}. ${isl.blurb}`, 'info'); }
    }
    if (!sea) this.lastIsland = null;

    // Meter, hint, tint.
    const diving = !!sw?.diving;
    setHidden(this.tint, !diving);
    setHidden(this.meter, !sw || !!sw.ashore);
    setHidden(this.touchBtn, !sw || !!sw.ashore || !this.coarse);
    if (sw && !sw.ashore) {
      const b = breathState(snap?.you?.swimmer?.breath ?? DIVE.maxBreath);
      this.fill.style.width = `${(b.frac * 100).toFixed(0)}%`;
      this.fill.dataset.level = b.level;
      this.depthText.textContent = diving ? `${(sw.depth ?? 0).toFixed(1)} m deep` : 'at the surface';
      this.touchBtn.textContent = diving ? 'SURFACE' : 'DIVE';
    }
    // Running: a slim stamina bar ashore (fades out when full) and a one-time hint on first landing.
    const st = staminaBarState(sw?.ashore ? sw.stamina : undefined, sw?.winded);
    setHidden(this.stamBar, !sw?.ashore);
    if (sw?.ashore) {
      this.stamBar.classList.toggle('is-full', !st.visible);
      this.stamFill.style.width = `${(st.frac * 100).toFixed(0)}%`;
      this.stamFill.dataset.level = st.level;
      if (!this.runHinted) { this.runHinted = true; s.toast(this.coarse ? 'Hold RUN to sprint. Tap it to keep running.' : 'Hold Shift to run. Running tires you out.', 'info'); }
    }
    let hint = '';
    if (sw && !sw.ashore) {
      const water = seabedDepth(sw.x, sw.z);
      if (diving) hint = b4(snap?.you?.swimmer?.breath) ? 'Low on air: press V to surface!' : 'Press V to surface';
      else if (inIslandShallows(sw.x, sw.z)) hint = water >= DIVE.minWater ? 'Safe island shallows: swim, or press V to dive' : 'Safe island shallows: look for fish and turtles';
      else if (water >= DIVE.minWater && (snap?.you?.swimmer?.breath ?? DIVE.maxBreath) >= 5) hint = 'Press V to dive and look for wildlife';
      else if (water < DIVE.minWater) hint = 'Too shallow to dive here';
    } else if (sw?.ashore) hint = isl ? `Ashore on ${isl.name}` : 'Ashore';
    this.hint.textContent = hint;
    setHidden(this.hint, !hint);

    if (sw?.diving) this.discover(sw.x, sw.z, sw.depth ?? 0);
    else if (sw) {
      // At the surface or wading: reef life can be seen through the shallows without diving.
      this.discover(sw.x, sw.z, 0, true);
      if (sw.ashore) this.spot(sw.x, sw.z);
    }
    this.renderLog();
  }

  private renderLog(): void {
    setHidden(this.log, !this.logOpen);
    if (!this.logOpen) return;
    const key = `${[...this.known].sort().join(',')}|${[...this.knownAnimals].sort().join(',')}`;
    if (key === this.lastLogKey) return;
    this.lastLogKey = key;
    const rows = SPECIES_IDS.map(id => {
      const sp = SPECIES[id], got = this.known.has(id);
      const dot = h('span', 'dive-dot'); dot.style.background = got ? sp.color : '#3a4650';
      return h('li', got ? 'is-found' : '', null, dot, h('div', null, null, h('b', null, null, got ? sp.name : '???'),
        h('small', null, null, got ? sp.blurb : `Habitat: ${sp.habitat === 'reef' ? 'coral shallows' : sp.habitat === 'shelf' ? 'the reef edge' : 'open water'}. Dive to find it.`)));
    });
    const animalRows = ANIMAL_IDS.map(id => {
      const an = ANIMALS[id], got = this.knownAnimals.has(id);
      const dot = h('span', 'dive-dot'); dot.style.background = got ? an.color : '#3a4650';
      return h('li', got ? 'is-found' : '', null, dot, h('div', null, null, h('b', null, null, got ? an.name : '???'),
        h('small', null, null, got ? an.blurb : `Look in ${ANIMAL_HABITAT[an.habitat]}. Go ashore (F) and walk close.`)));
    });
    this.log.replaceChildren(
      h('div', 'dive-log-head', null, h('b', null, null, 'Wildlife log'),
        button('×', 'ui-icon-btn', () => this.setLogOpen(false), { 'aria-label': 'Close' })),
      h('h4', 'dive-log-sec', null, `Sea life · ${this.known.size} / ${SPECIES_IDS.length}`),
      h('ul', null, null, ...rows),
      h('h4', 'dive-log-sec', null, `Island animals and strangers · ${this.knownAnimals.size} / ${ANIMAL_IDS.length}`),
      h('ul', null, null, ...animalRows));
  }
}

function b4(breath: number | undefined): boolean { return breathState(breath ?? DIVE.maxBreath).level === 'critical'; }

function safeStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}
