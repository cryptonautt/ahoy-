// v4 (Ship spec §5.1, TASKS-v4-ships.md U1): station spot occupancy + the HUD copy built from it. Pure helpers (no DOM),
// shared by the station bar (hud.ts), the NPC crew panel (npc.ts) and the event feed (feed.ts).
import { NPC_STATIONS, STATIONS, stationSpots, type Hole, type NpcStation, type ShipClassId, type Station } from '@ahoy/shared';
import { STATION_INFO, STATION_SPOT } from './content';
import { keyHint } from '../state/controls';

export interface StationSlot {
  station: Station;
  /** Physical spots on this ship class (STATION_SPOTS). */
  spots: number;
  /** Human crew standing at this station (ShipPrivate.crew, minus crew who are overboard / swimming / boarding). */
  humans: number;
  /** NPC sailors working here: their assignment capped at the spots humans leave free (humans take precedence). */
  npcs: number;
  /** humans + npcs. */
  used: number;
  /** spots − used (never negative). */
  free: number;
  /** Max NPC sailors that fit here: spots − humans (never negative). 0 for the helm (NPCs never steer). */
  npcCap: number;
  /** Humans alone fill every spot: another human is refused. NPCs never block a human (they make room). */
  humansFull: boolean;
}

export type Occupancy = Record<Station, StationSlot>;

/**
 * Crew ids that are NOT aboard (overboard, swimming, boarding) and so hold no station spot (lead ruling, same as server).
 * Source of truth is our ShipPublic.crew (humans aboard only, isNpc false); when our ship is out of range (we are
 * swimming) fall back to the snapshot's swimmer list.
 */
export function awayCrewIds(
  crew: readonly { playerId: string }[],
  publicCrew: readonly { id: string; isNpc: boolean }[] | null | undefined,
  swimmers: readonly { playerId: string }[] | null | undefined,
): Set<string> {
  const away = new Set<string>();
  if (publicCrew) {
    const aboard = new Set(publicCrew.filter((c) => !c.isNpc).map((c) => c.id));
    for (const c of crew) if (!aboard.has(c.playerId)) away.add(c.playerId);
  } else {
    const swimming = new Set((swimmers ?? []).map((sw) => sw.playerId));
    for (const c of crew) if (swimming.has(c.playerId)) away.add(c.playerId);
  }
  return away;
}

/**
 * Occupancy of every station on your ship. `crew` = ShipPrivate.crew, `npcAssignments` = ShipPrivate.npcAssignments,
 * `away` = crew ids that hold no spot (see awayCrewIds).
 * v4 Phase C: a crewmate with `atPost === false` (walking the deck or loading at the ammo crate) holds no spot — their
 * `station` is only their last claim. Quick-travellers (atPost absent) still hold the spot they are walking to.
 */
export function stationOccupancy(
  shipClass: ShipClassId,
  crew: readonly { station: Station; playerId?: string; atPost?: boolean }[],
  npcAssignments?: Partial<Record<NpcStation, number>> | null,
  away?: ReadonlySet<string> | null,
): Occupancy {
  const humans: Record<Station, number> = { helm: 0, cannons: 0, repair: 0, bail: 0, fishing: 0 };
  for (const c of crew) {
    if (c.playerId !== undefined && away?.has(c.playerId)) continue;
    if (c.atPost === false) continue;
    if (c.station in humans) humans[c.station]++;
  }
  const out = {} as Occupancy;
  for (const st of STATIONS) {
    const spots = stationSpots(shipClass, st);
    const h = humans[st];
    const npcCap = (NPC_STATIONS as Station[]).includes(st) ? Math.max(0, spots - h) : 0;
    const assigned = st === 'helm' ? 0 : Math.max(0, Math.floor(npcAssignments?.[st as NpcStation] ?? 0));
    const npcs = Math.min(assigned, npcCap);
    const used = h + npcs;
    out[st] = { station: st, spots, humans: h, npcs, used, free: Math.max(0, spots - used), npcCap, humansFull: h >= spots };
  }
  return out;
}

/** True when this crew entry holds a spot (server rule: atPost absent or true; walkers / loaders hold none). */
export function holdsSpot(c: { atPost?: boolean } | null | undefined): boolean {
  return !!c && c.atPost !== false;
}

/** Station-bar "full" state: humans fill every spot and you are not one of them. */
export function isFullFor(slot: StationSlot, yourStation: Station | null | undefined): boolean {
  return slot.humansFull && yourStation !== slot.station;
}

/** "1/2" — shown on every station button. */
export function occupancyLabel(slot: StationSlot): string {
  return `${slot.used}/${slot.spots}`;
}

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

/** Tooltip for a full station: "All 2 repair spots are taken" / "The helm spot is taken". */
export function fullTitle(slot: StationSlot): string {
  const noun = STATION_SPOT[slot.station].spot;
  return slot.spots === 1 ? `The ${noun} spot is taken` : `All ${slot.spots} ${noun} spots are taken`;
}

/** Feed line when the server refused your set_station: "No free repair spot — 2/2 taken". */
export function stationFullMessage(slot: StationSlot | null, station: Station): string {
  const noun = STATION_SPOT[station].spot;
  if (!slot) return `No free ${noun} spot — every spot is taken`;
  // The server just said "full": never show fewer taken than there are spots (our snapshot may lag a tick).
  return `No free ${noun} spot — ${Math.max(slot.used, slot.spots)}/${slot.spots} taken`;
}

/**
 * Feed line for the captain when assign_npc was capped: "Only 1 more sailor fits at the guns". `fromNpcs` = how many NPCs
 * were assigned there before the request (defaults to the current snapshot value).
 */
export function npcCapMessage(slot: StationSlot | null, station: Station, fromNpcs?: number): string {
  const at = STATION_SPOT[station].at;
  if (!slot) return `No room for more sailors ${at}`;
  const more = Math.max(0, slot.npcCap - (fromNpcs ?? slot.npcs));
  if (more > 0) return `Only ${more} more ${plural(more, 'sailor')} ${plural(more, 'fits', 'fit')} ${at}`;
  const crew = slot.humans > 0 ? ` (${slot.humans} crew)` : '';
  return `No room for another sailor ${at} — ${Math.max(slot.used, slot.spots)}/${slot.spots} spots taken${crew}`;
}

/** NPC panel note per station: "2 spots" / "1 of 2 spots free" when crewmates stand there. */
export function npcSpotsNote(slot: StationSlot): string {
  if (slot.humans <= 0) return `${slot.spots} ${plural(slot.spots, 'spot')}`;
  return `${slot.npcCap} of ${slot.spots} ${plural(slot.spots, 'spot')} free`;
}

/** NPC panel "+" tooltip at the cap: "All 2 spots at the guns are taken (1 by crew)". */
export function npcCapTitle(slot: StationSlot): string {
  const at = STATION_SPOT[slot.station].at;
  const base = slot.spots === 1 ? `The only spot ${at} is taken` : `All ${slot.spots} spots ${at} are taken`;
  return slot.humans > 0 ? `${base} (${slot.humans} by crew)` : base;
}

/** Ship panel Holes row: "None" / "3 · 2 port, 1 stbd · leaking" / "1 · port side · seeping". */
export function holesSummary(holes: readonly Pick<Hole, 'side' | 'severity'>[]): string {
  if (holes.length === 0) return 'None';
  let port = 0, stbd = 0, sev = 0;
  for (const hl of holes) {
    if (hl.side === 'port') port++; else if (hl.side === 'starboard') stbd++;
    sev += hl.severity;
  }
  const sides = port > 0 && stbd > 0 ? `${port} port, ${stbd} stbd`
    : port > 0 ? 'port side' : stbd > 0 ? 'stbd side' : '';
  const leak = sev > 1 ? 'gushing' : sev > 0.4 ? 'leaking' : 'seeping';
  return [String(holes.length), sides, leak].filter(Boolean).join(' · ');
}

/** Ship panel Sails row: "Intact" / "Torn 24%" (never "Torn 0%" for a sliver of damage). */
export function sailCondition(sailDamage: number | undefined): { text: string; bad: boolean } {
  const d = Math.max(0, Math.min(1, sailDamage ?? 0));
  if (d <= 0) return { text: 'Intact', bad: false };
  return { text: `Torn ${Math.max(1, Math.round(d * 100))}%`, bad: true };
}

// ───────── v4 Phase C: your deck state (YouState.deck) ─────────

export type DeckStatus =
  | { kind: 'at_post' }
  | { kind: 'en_route'; arriveIn: number }
  | { kind: 'loading' }
  | { kind: 'off_station' };

/**
 * Your on-deck state for the station bar: en route while a quick-travel runs (arriveIn > 0), loading at the ammo crate,
 * off station while walking (atPost false, arriveIn 0). null when there is no deck state (overboard, or an older server).
 */
export function deckStatus(deck: { atPost: boolean; arriveIn: number; loading: boolean } | null | undefined): DeckStatus | null {
  if (!deck) return null;
  if (deck.arriveIn > 0) return { kind: 'en_route', arriveIn: deck.arriveIn };
  if (deck.loading) return { kind: 'loading' };
  if (!deck.atPost) return { kind: 'off_station' };
  return { kind: 'at_post' };
}

/** Station-bar hint line for a deck status (null = show the normal station hint). */
export function deckStatusHint(st: DeckStatus | null, station: Station, view: 'external' | 'onboard' | null): string | null {
  if (!st || st.kind === 'at_post') return null;
  const label = STATION_INFO[station]?.label ?? station;
  if (st.kind === 'en_route') return `En route to the ${label} — ${st.arriveIn.toFixed(1)} s`;
  if (st.kind === 'loading') return `Loading the guns at the ammo crate — release ${keyHint('ship.primary')} to stop`;
  return view === 'onboard'
    ? `Off station — walk to a post and press ${keyHint('ship.primary')}, or press 1–5`
    : 'Off station — press 1–5 to take a post';
}

// ───────── v4 Phase C: ammo readout (magazine + ready rack) ─────────

export interface AmmoView { text: string; empty: boolean; low: boolean }

/**
 * Ammo row. Without a rack (AMMO_RACK off / old server) it is the classic "18 / 24" / "EMPTY". With a rack:
 * "Ready 6/6 · Magazine 18". Out of ammo = ammo + rack = 0 either way.
 */
export function ammoView(ship: { ammo: number; maxAmmo: number; rack?: number; rackMax?: number }, gunsPerSide = 1): AmmoView {
  const rack = ship.rack;
  const total = ship.ammo + (rack ?? 0);
  const empty = total <= 0;
  const low = !empty && (total < gunsPerSide * 2 || total < ship.maxAmmo * 0.2);
  if (rack === undefined) return { text: empty ? 'EMPTY' : `${ship.ammo} / ${ship.maxAmmo}`, empty, low };
  if (empty) return { text: 'EMPTY', empty, low };
  return { text: `Ready ${rack}/${ship.rackMax ?? rack} · Magazine ${ship.ammo}`, empty, low };
}

// ───────── Recent requests ─────────
// `station_full` has the same shape for a refused set_station and a capped assign_npc; remember what we asked for so the
// feed can tell them apart (and say how many NPCs fitted).

export interface StationRequest { kind: 'set_station' | 'assign_npc'; station: Station; at: number; fromNpcs?: number }

const REQUEST_TTL_MS = 4000;
const requests: StationRequest[] = [];

export function noteStationRequest(kind: StationRequest['kind'], station: Station, fromNpcs?: number, now = performance.now()): void {
  for (let i = requests.length - 1; i >= 0; i--) {
    const r = requests[i];
    if (now - r.at > REQUEST_TTL_MS || (r.kind === kind && r.station === station)) requests.splice(i, 1);
  }
  requests.push({ kind, station, at: now, fromNpcs });
}

/**
 * Classify a `station_full` for you. The newest recent request for that station wins; with none (e.g. the server
 * re-capped NPCs after a crewmate took a spot) it is an NPC cap when you are the captain, else a refused set_station.
 * The helm is always a set_station refusal (NPCs never steer).
 * v4 Phase C: `walking` (you hold no spot: on-board F claims, the auto re-claim when leaving on-board view) makes an
 * unexplained refusal a set_station too — those claims are sent by the world code, which notes no request.
 */
export function classifyStationFull(station: Station, isCaptain: boolean, now = performance.now(), walking = false): StationRequest {
  let best: StationRequest | null = null;
  for (let i = requests.length - 1; i >= 0; i--) {
    const r = requests[i];
    if (now - r.at > REQUEST_TTL_MS) { requests.splice(i, 1); continue; }
    if (r.station === station && (!best || r.at > best.at)) best = r;
  }
  if (best) {
    requests.splice(requests.indexOf(best), 1);
    return best;
  }
  const kind = station !== 'helm' && isCaptain && !walking ? 'assign_npc' : 'set_station';
  return { kind, station, at: now };
}

/** Test helper. */
export function clearStationRequests(): void { requests.length = 0; }
