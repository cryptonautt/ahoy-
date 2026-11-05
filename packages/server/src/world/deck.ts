// v4 Phase C (docs/v4-onboard-design.md §2, §5.2–5.3): where each human stands on their ship's deck, which station
// spot they hold, quick-travel timing, deck_pos validation and the ammo-crate loader. In memory only (not persisted):
// a missing presence is rebuilt "at post at the lowest free spot of your station", which is also how every client that
// never sends deck_pos / leave_station (today's client) experiences the game.
//
// Two predicates drive every system (World.offPost / World.isWorking):
//   holds a spot = aboard and presence.atPost !== false     (at post OR quick-travelling there: the spot is reserved)
//   working      = holds a spot and now ≥ presence.arriveAt (workforce, helm, input, fire)
// Only leave_station and the ammo crate make a human a walker (atPost = false: holds no spot, `station` = last claim).
import {
  DECK, STATION_SPOTS, claimTolFor, deckLayoutFor, deckPropsFor, inDeckBounds, patchPoint, spotsFor, wrapAngle,
  type CrewPublic, type DeckPos, type DeckSpot, type Hole, type Station, type YouDeck,
} from '@ahoy/shared';
import type { ServerShip } from './ship.js';

export interface DeckPresence {
  shipId: string;
  /** Station that `spot` / `holeId` belong to (= CrewMember.station once reconciled). */
  station: Station;
  /** Holds a spot (at post, or quick-travelling to it). false = walking / loading: holds nothing. */
  atPost: boolean;
  spot: number | null;
  holeId: number | null;
  /** Last accepted position (ship-local). While travelling: the start point (see presencePos). */
  x: number; z: number; yaw: number;
  /** ms of the last accepted deck_pos (speed check). */
  posAt: number;
  /** ms when work starts (quick-travel arrival). */
  arriveAt: number;
  travelStart: number;
  travelTo: { x: number; z: number; yaw: number } | null;
  loading: boolean;
  corr: number;
  /** ms timestamps of recent deck_pos rejections, and the end of a pos-broadcast mute. */
  rejects: number[];
  muteUntil: number;
  /** Set while overboard: on return the old spot is kept only if nobody took it meanwhile. */
  returning?: boolean;
}

/** What the World exposes to this module (keeps it testable and free of a world.ts import cycle). */
export interface DeckWorld {
  deck: Map<string, DeckPresence>;
  swimmers: { has(playerId: string): boolean };
}

type Pt = { x: number; z: number; yaw: number };

const r05 = (v: number) => Math.round(v * 20) / 20;
const r01 = (v: number) => Math.round(v * 100) / 100;

export function spotList(ship: ServerShip, station: Station): DeckSpot[] {
  const list = spotsFor(deckLayoutFor(ship.shipClass), station);
  return list.slice(0, Math.min(list.length, STATION_SPOTS[ship.shipClass][station]));
}

export function holePoint(ship: ServerShip, hole: Pick<Hole, 'side' | 'along'>): DeckSpot {
  return patchPoint(deckLayoutFor(ship.shipClass), hole);
}

/** Current position: interpolated along a quick-travel, else the last accepted one. Settles arrived travels. */
export function presencePos(p: DeckPresence, now: number): Pt {
  if (p.travelTo) {
    if (now >= p.arriveAt) { settle(p); return { x: p.x, z: p.z, yaw: p.yaw }; }
    const span = Math.max(1, p.arriveAt - p.travelStart);
    const u = Math.max(0, Math.min(1, (now - p.travelStart) / span));
    const dx = p.travelTo.x - p.x, dz = p.travelTo.z - p.z;
    return { x: p.x + dx * u, z: p.z + dz * u, yaw: Math.hypot(dx, dz) > 1e-3 ? Math.atan2(dx, dz) : p.yaw };
  }
  return { x: p.x, z: p.z, yaw: p.yaw };
}

function settle(p: DeckPresence): void {
  if (!p.travelTo) return;
  p.x = p.travelTo.x; p.z = p.travelTo.z; p.yaw = p.travelTo.yaw;
  p.travelTo = null;
}

/** Aboard and holding a spot (or no presence yet = at post by default). */
export function holdsSpot(w: DeckWorld, playerId: string): boolean {
  return !w.swimmers.has(playerId) && w.deck.get(playerId)?.atPost !== false;
}

/** Holding a spot and arrived: the human works their station (workforce, helm input, firing). */
export function isWorking(w: DeckWorld, playerId: string, now: number): boolean {
  if (!holdsSpot(w, playerId)) return false;
  const p = w.deck.get(playerId);
  return !p || now >= p.arriveAt;
}

/** Spot indices / hole ids at `station` held by OTHER aboard spot-holders of this ship. */
function taken(w: DeckWorld, ship: ServerShip, station: Station, exceptId?: string): { spots: Set<number>; holes: Set<number> } {
  const spots = new Set<number>(), holes = new Set<number>();
  for (const c of ship.crew) {
    if (c.playerId === exceptId || !holdsSpot(w, c.playerId)) continue;
    const p = w.deck.get(c.playerId);
    if (!p || p.shipId !== ship.id || p.station !== station) continue;
    if (p.spot !== null) spots.add(p.spot);
    if (p.holeId !== null) holes.add(p.holeId);
  }
  return { spots, holes };
}

/** Free spot index of `station` nearest to `from` (lowest index when `from` is null). */
export function nearestFreeSpot(w: DeckWorld, ship: ServerShip, station: Station, from: { x: number; z: number } | null, exceptId?: string, used?: Set<number>): number | null {
  const list = spotList(ship, station);
  const t = used ?? taken(w, ship, station, exceptId).spots;
  let best: number | null = null, bestD = Infinity;
  for (let i = 0; i < list.length; i++) {
    if (t.has(i)) continue;
    const d = from ? Math.hypot(list[i].x - from.x, list[i].z - from.z) : i;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function newPresence(ship: ServerShip, station: Station, spot: number | null, at: Pt, now: number): DeckPresence {
  return {
    shipId: ship.id, station, atPost: true, spot, holeId: null, x: at.x, z: at.z, yaw: at.yaw, posAt: now,
    arriveAt: now, travelStart: now, travelTo: null, loading: false, corr: 0, rejects: [], muteUntil: 0,
  };
}

function anchorPt(ship: ServerShip, station: Station, spot: number | null): Pt | null {
  if (spot === null) return null;
  const a = spotList(ship, station)[spot];
  return a ? { x: a.x, z: a.z, yaw: a.yaw } : null;
}

/** Fallback standing point when a station has no free anchor (unreachable with the current tables). */
function fallbackPt(ship: ServerShip): Pt {
  const l = deckLayoutFor(ship.shipClass);
  const s = l.idle[0] ?? l.helm[0];
  return { x: s.x, z: s.z, yaw: s.yaw };
}

/**
 * Reconcile every aboard human of a player ship (run each tick after the S2 station-spot safety net, before workforce):
 * build missing presences at post (lowest free spot), follow station changes made elsewhere (join, transfer, jump,
 * enforceStationSpots, tests that assign `station` directly), keep every held spot index valid and unique, release
 * patch points of holes that are gone, and reset swimmers so they come back at post (old spot if still free).
 */
export function reconcileDeck(w: DeckWorld, ship: ServerShip, now: number): void {
  if (ship.isNpc) return;
  const fix: { id: string; p: DeckPresence; from: Pt | null }[] = [];
  const back: DeckPresence[] = []; // returnees from the sea: validated after everyone who stayed aboard
  const used = new Map<Station, Set<number>>();
  const usedHoles = new Set<number>();
  const usedAt = (st: Station) => { let s = used.get(st); if (!s) { s = new Set(); used.set(st, s); } return s; };
  for (const c of ship.crew) {
    let p = w.deck.get(c.playerId);
    if (p && p.shipId !== ship.id) { w.deck.delete(c.playerId); p = undefined; }
    if (w.swimmers.has(c.playerId)) {
      // Overboard: no spot while in the water; back aboard = at post (old spot if still free, else reassigned below).
      if (p) { settle(p); p.atPost = true; p.loading = false; p.holeId = null; p.arriveAt = Math.min(p.arriveAt, now); p.returning = true; }
      continue;
    }
    if (!p) { fix.push({ id: c.playerId, p: newPresence(ship, c.station, null, fallbackPt(ship), now), from: null }); continue; }
    if (!p.atPost) continue; // walker / loader: holds nothing
    if (p.station !== c.station) {
      // Station changed outside setStation: stand at the new station at once (no travel), nearest free spot.
      const from = presencePos(p, now);
      settleAt(p, from);
      p.station = c.station; p.holeId = null; p.spot = null; p.arriveAt = Math.min(p.arriveAt, now); p.returning = false;
      fix.push({ id: c.playerId, p, from });
      continue;
    }
    if (p.holeId !== null) {
      const hole = ship.holes.find(h => h.id === p!.holeId);
      if (p.station === 'repair' && hole && !usedHoles.has(hole.id)) { usedHoles.add(hole.id); continue; }
      // Patched (or duplicate): keep standing there at the repair station — claims never evict (design §2.3).
      const dup = !!hole;
      p.holeId = null;
      if (!dup) continue;
      fix.push({ id: c.playerId, p, from: presencePos(p, now) });
      continue;
    }
    if (p.spot === null) {
      if (p.station === 'repair') continue; // standing where a patched hole was
      fix.push({ id: c.playerId, p, from: presencePos(p, now) });
      continue;
    }
    if (p.returning) { back.push(p); continue; }
    const s = usedAt(p.station);
    if (p.spot < spotList(ship, p.station).length && !s.has(p.spot)) { s.add(p.spot); continue; }
    fix.push({ id: c.playerId, p, from: presencePos(p, now) });
  }
  for (const p of back) {
    // Back from the sea: the old spot only if it is still free (a crewmate who claimed it meanwhile keeps it).
    p.returning = false;
    const s = usedAt(p.station);
    if (p.spot !== null && p.spot < spotList(ship, p.station).length && !s.has(p.spot)) { s.add(p.spot); continue; }
    const id = ship.crew.find(c => w.deck.get(c.playerId) === p)!.playerId;
    fix.push({ id, p, from: presencePos(p, now) });
  }
  for (const f of fix) {
    const s = usedAt(f.p.station);
    const spot = nearestFreeSpot(w, ship, f.p.station, f.from, undefined, s);
    f.p.spot = spot;
    if (spot !== null) s.add(spot);
    const at = anchorPt(ship, f.p.station, spot) ?? f.from ?? fallbackPt(ship);
    if (!f.p.travelTo) { f.p.x = at.x; f.p.z = at.z; f.p.yaw = at.yaw; }
    else f.p.travelTo = { ...at };
    w.deck.set(f.id, f.p);
  }
}

/** Presence of an aboard crew member (built at post if missing). */
export function ensurePresence(w: DeckWorld, ship: ServerShip, playerId: string, now: number): DeckPresence {
  let p = w.deck.get(playerId);
  if (!p || p.shipId !== ship.id) { reconcileDeck(w, ship, now); p = w.deck.get(playerId); }
  if (!p) {
    const c = ship.crew.find(m => m.playerId === playerId);
    p = newPresence(ship, c?.station ?? 'cannons', null, fallbackPt(ship), now);
    w.deck.set(playerId, p);
  }
  return p;
}

/** Drop presences whose player left the ship (abandon, disconnect, extraction, sinking, transfer). */
export function prunePresences(w: DeckWorld, ships: Map<string, ServerShip>): void {
  for (const [id, p] of w.deck) {
    const s = ships.get(p.shipId);
    if (!s || s.sinking || !s.crew.some(c => c.playerId === id)) w.deck.delete(id);
  }
}

// ───────── Claims and quick-travel ─────────

/** Quick-travel (set_station without a spot, keys 1–5): reserve the free spot nearest to you (repair: an unclaimed
 *  patch point first) and start work after the walk: min(DECK.travelCapSec, distance ÷ DECK.walkSpeed). */
export function quickTravel(w: DeckWorld, ship: ServerShip, playerId: string, station: Station, now: number): DeckPresence {
  const p = ensurePresence(w, ship, playerId, now);
  const from = presencePos(p, now);
  settleAt(p, from);
  let spot: number | null = null, holeId: number | null = null;
  let to: Pt | null = null;
  if (station === 'repair' && ship.holes.length) {
    const used = taken(w, ship, 'repair', playerId).holes;
    let bestD = Infinity;
    for (const h of ship.holes) {
      if (used.has(h.id)) continue;
      const a = holePoint(ship, h);
      const d = Math.hypot(a.x - from.x, a.z - from.z);
      if (d < bestD) { bestD = d; holeId = h.id; to = { x: a.x, z: a.z, yaw: a.yaw }; }
    }
  }
  if (holeId === null) {
    spot = nearestFreeSpot(w, ship, station, from, playerId);
    to = anchorPt(ship, station, spot);
  }
  to ??= { ...from };
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  const sec = Math.min(DECK.travelCapSec, dist / DECK.walkSpeed);
  Object.assign(p, { station, spot, holeId, atPost: true, loading: false, travelStart: now, arriveAt: now + sec * 1000 });
  p.travelTo = sec > 0 ? to : null;
  if (sec <= 0) { p.x = to.x; p.z = to.z; p.yaw = to.yaw; }
  return p;
}

function settleAt(p: DeckPresence, at: Pt): void { p.travelTo = null; p.x = at.x; p.z = at.z; p.yaw = at.yaw; }

export type ClaimError = 'bad_spot' | 'no_hole' | 'taken' | 'far';

/** Check a physical claim (set_station with spot / holeId) against the anchor, occupancy and DECK claim tolerance.
 *  Returns the anchor on success. Does not change state. */
export function checkClaim(w: DeckWorld, ship: ServerShip, playerId: string, station: Station, claim: { spot?: number; holeId?: number }, now: number): { ok: true; at: Pt } | { ok: false; why: ClaimError } {
  const p = ensurePresence(w, ship, playerId, now);
  let at: Pt;
  const t = taken(w, ship, station, playerId);
  if (claim.holeId !== undefined) {
    const hole = station === 'repair' ? ship.holes.find(h => h.id === claim.holeId) : undefined;
    if (!hole) return { ok: false, why: 'no_hole' };
    if (t.holes.has(hole.id)) return { ok: false, why: 'taken' };
    const a = holePoint(ship, hole);
    at = { x: a.x, z: a.z, yaw: a.yaw };
  } else {
    const a = anchorPt(ship, station, claim.spot ?? -1);
    if (!a) return { ok: false, why: 'bad_spot' };
    if (t.spots.has(claim.spot!)) return { ok: false, why: 'taken' };
    at = a;
  }
  const pos = presencePos(p, now);
  if (Math.hypot(pos.x - at.x, pos.z - at.z) > claimTolFor(ship.shipClass)) return { ok: false, why: 'far' };
  return { ok: true, at };
}

/** Apply a checked physical claim: at post at once (you walked there). */
export function applyClaim(w: DeckWorld, ship: ServerShip, playerId: string, station: Station, claim: { spot?: number; holeId?: number }, at: Pt, now: number): void {
  const p = ensurePresence(w, ship, playerId, now);
  settleAt(p, at);
  Object.assign(p, { station, spot: claim.holeId !== undefined ? null : claim.spot ?? null, holeId: claim.holeId ?? null, atPost: true, loading: false, arriveAt: now, travelStart: now });
}

/** Who holds this spot / patch point (other than `exceptId`), for the captain-helm bump. */
export function holderOf(w: DeckWorld, ship: ServerShip, station: Station, claim: { spot?: number; holeId?: number }, exceptId: string): string | null {
  for (const c of ship.crew) {
    if (c.playerId === exceptId || !holdsSpot(w, c.playerId)) continue;
    const p = w.deck.get(c.playerId);
    if (!p || p.station !== station) continue;
    if (claim.holeId !== undefined ? p.holeId === claim.holeId : p.spot === claim.spot) return c.playerId;
  }
  return null;
}

/** leave_station: step off your post (or out of a quick-travel) and walk from where you are. The client point is
 *  accepted within claimTol of the server's point (inside the deck box), else the server point wins and corr bumps. */
export function leavePost(w: DeckWorld, ship: ServerShip, playerId: string, x: number | undefined, z: number | undefined, now: number): void {
  const p = ensurePresence(w, ship, playerId, now);
  const here = presencePos(p, now);
  settleAt(p, here);
  if (x !== undefined && z !== undefined) {
    if (Math.hypot(x - here.x, z - here.z) <= claimTolFor(ship.shipClass) && inDeckBounds(ship.shipClass, x, z)) { p.x = r01(x); p.z = r01(z); }
    else p.corr++;
  }
  Object.assign(p, { atPost: false, spot: null, holeId: null, loading: false, arriveAt: now, posAt: now });
}

export type DeckPosResult = 'ok' | 'ignored' | 'rejected';

/** deck_pos from a walker. Ignored while holding a spot; bounds + speed checked; rejections bump corr and five in
 *  DECK.rejectWindowSec mute the pos broadcast for DECK.muteSec. Walking away from the crate stops loading. */
export function acceptDeckPos(w: DeckWorld, ship: ServerShip, playerId: string, x: number, z: number, yaw: number, now: number): DeckPosResult {
  const p = w.deck.get(playerId);
  if (!p || p.shipId !== ship.id || p.atPost || w.swimmers.has(playerId)) return 'ignored';
  const dt = Math.max((now - p.posAt) / 1000, DECK.posMinDt);
  const maxD = DECK.walkSpeed * DECK.runMult * dt * DECK.posSlack + DECK.posPad;
  if (!inDeckBounds(ship.shipClass, x, z) || Math.hypot(x - p.x, z - p.z) > maxD) {
    p.corr++;
    p.rejects = p.rejects.filter(t => now - t < DECK.rejectWindowSec * 1000);
    p.rejects.push(now);
    if (p.rejects.length >= DECK.rejectMax) { p.muteUntil = now + DECK.muteSec * 1000; p.rejects = []; }
    return 'rejected';
  }
  p.x = r01(x); p.z = r01(z); p.yaw = r01(Math.atan2(Math.sin(yaw), Math.cos(yaw))); p.posAt = now;
  if (p.loading) {
    const crate = deckPropsFor(ship.shipClass).ammoCrate;
    if (Math.hypot(p.x - crate.x, p.z - crate.z) > DECK.crateStopDist + claimTolFor(ship.shipClass)) p.loading = false;
  }
  return 'ok';
}

// ───────── Ammo crate (AMMO_RACK) ─────────

export type LoadError = 'far' | 'busy';

/** interact ammo_crate on: within claimTol of the crate and no other loader. You hold no spot while loading. */
export function startLoading(w: DeckWorld, ship: ServerShip, playerId: string, now: number): LoadError | null {
  const p = ensurePresence(w, ship, playerId, now);
  const crate = deckPropsFor(ship.shipClass).ammoCrate;
  const here = presencePos(p, now);
  if (Math.hypot(here.x - crate.x, here.z - crate.z) > claimTolFor(ship.shipClass)) return 'far';
  if (loaderOf(w, ship, playerId)) return 'busy';
  settleAt(p, here);
  Object.assign(p, { atPost: false, spot: null, holeId: null, loading: true, arriveAt: now, posAt: now });
  return null;
}

export function stopLoading(w: DeckWorld, playerId: string): void {
  const p = w.deck.get(playerId);
  if (p) p.loading = false;
}

/** The human loading at this ship's crate (aboard), if any. */
export function loaderOf(w: DeckWorld, ship: ServerShip, exceptId?: string): string | null {
  for (const c of ship.crew) {
    if (c.playerId === exceptId || w.swimmers.has(c.playerId)) continue;
    const p = w.deck.get(c.playerId);
    if (p && p.shipId === ship.id && p.loading) return c.playerId;
  }
  return null;
}

// ───────── Views ─────────

const pose = (pt: Pt): DeckPos => [r05(pt.x), r05(pt.z), r05(wrapAngle(pt.yaw))];

/** YouState.deck (null while overboard). */
export function youDeck(w: DeckWorld, ship: ServerShip, playerId: string, now: number): YouDeck | null {
  if (w.swimmers.has(playerId)) return null;
  const p = ensurePresence(w, ship, playerId, now);
  const at = presencePos(p, now);
  return {
    atPost: p.atPost && now >= p.arriveAt,
    spot: p.atPost ? p.spot : null,
    holeId: p.atPost ? p.holeId : null,
    pos: pose(at),
    corr: p.corr,
    arriveIn: p.atPost ? Math.round(Math.max(0, (p.arriveAt - now) / 1000) * 10) / 10 : 0,
    loading: p.loading,
  };
}

/** Public deck fields for a human figure: walkers are listed as 'idle' + pos; anchor holders get `spot`; travellers
 *  and patch-point holders also get `pos`. Muted walkers (too many rejected deck_pos) send no pos. */
export function publicDeck(w: DeckWorld, playerId: string, now: number): Pick<CrewPublic, 'spot' | 'pos'> & { idle?: true } {
  const p = w.deck.get(playerId);
  if (!p) return {};
  const at = presencePos(p, now);
  if (!p.atPost) return now < p.muteUntil ? { idle: true } : { idle: true, pos: pose(at) };
  const out: Pick<CrewPublic, 'spot' | 'pos'> = {};
  if (p.spot !== null) out.spot = p.spot;
  if (p.travelTo || p.spot === null) out.pos = pose(at);
  return out;
}

/** ShipPrivate.crew fields: atPost false only for walkers / loaders (they hold no spot), spot when held. */
export function privateDeck(w: DeckWorld, playerId: string): { atPost?: false; spot?: number } {
  const p = w.deck.get(playerId);
  if (!p || w.swimmers.has(playerId)) return {};
  if (!p.atPost) return { atPost: false };
  return p.spot !== null ? { spot: p.spot } : {};
}
