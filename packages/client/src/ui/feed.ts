// Event feed: store.toasts (trade results, errors) + notable GameEvents, fading out on their own.
import { CARGO_KINDS, SKILL_IDS, playerLevel, skillLevel, type CargoKind, type GameEvent, type PlayerProfile, type SkillId, type Station } from '@ahoy/shared';
import type { Store } from '../state/store';
import { fmtInt, h, html } from './dom';
import { CARGO_LABEL, ICONS, SABOTAGE_LABEL, SKILL_INFO } from './content';
import { awayCrewIds, classifyStationFull, npcCapMessage, stationFullMessage, stationOccupancy, type StationSlot } from './stations';
import { NOTIFICATIONS } from './notifications';
import { keyHint } from '../state/controls';

type Kind = 'info' | 'error' | 'good' | 'warn' | 'level';
const LIFE_MS = 5000;
const MAX_ITEMS = 6;
/** The same toast text within this window is shown once (F-mashing at a far spot, firing while the rack refills). */
const REPEAT_MS = 1500;

/** Context for friendlier copy: your deck state when the error arrived. */
export interface ErrorCtx { arriveIn?: number; onboard?: boolean }

/**
 * v4 Phase C: server error strings (server/src/voyage.ts) → friendly toasts. Exact match; anything else passes through
 * unchanged. Returns the text and a softer kind ('warn': these are "not yet", not failures).
 */
export function friendlyError(message: string, ctx: ErrorCtx = {}): { text: string; kind: Kind } | null {
  switch (message) {
    case 'Too far from that spot — walk closer':
      return { text: `Too far away — walk right up to it, then press ${keyHint('ship.primary')}.`, kind: 'warn' };
    case 'No such spot':
      return { text: 'There’s no post to take there — try another spot.', kind: 'warn' };
    case 'No such hole to patch':
      return { text: 'That hole is already patched.', kind: 'info' };
    case 'Man a gun or the helm':
      return (ctx.arriveIn ?? 0) > 0
        ? { text: 'Still on your way to your post — fire once you get there.', kind: 'warn' }
        : { text: ctx.onboard ? `Get to a gun or the helm to fire (walk up and press ${keyHint('ship.primary')}, or press 1 / 2).` : 'Take the helm (1) or man the guns (2) to fire.', kind: 'warn' };
    case 'You are not at a station':
      return { text: 'You’re not at a post — nothing to leave.', kind: 'info' };
    case 'Guns not loaded — rack refilling':
      return { text: 'Guns not loaded yet — the rack is refilling. Load at the ammo crate to speed it up.', kind: 'warn' };
    case 'The ammo crate is not in use yet':
      return { text: 'The ammo crate isn’t in use yet — the guns load themselves for now.', kind: 'info' };
    case 'Walk to the ammo crate first':
      return { text: 'Walk up to the ammo crate first.', kind: 'warn' };
    case 'Someone is already loading the guns':
      return { text: 'A crewmate is already loading the guns.', kind: 'info' };
    default:
      return null;
  }
}

export class Feed {
  readonly el: HTMLDivElement;
  private seen = new WeakSet<object>();
  private lastOutOfAmmo = 0;
  /** Last station_full line per station (performance.now) — repeated taps on a full station say it once. */
  private lastStationFull = new Map<string, number>();
  private fishPending: Partial<Record<CargoKind, number>> = {};
  private fishTimer: number | null = null;
  private stolenPending: Partial<Record<CargoKind, number>> = {};
  private stolenTimer: number | null = null;
  private raidPending: Partial<Record<CargoKind, number>> = {};
  private raidTimer: number | null = null;
  /** Highest level already announced per track ('player' or a skill id). Both level_up events and profile
   *  diffs go through announce(), so each level is toasted once whichever arrives first (extraction level-ups
   *  only reach us via the voyage_end/profile message). */
  private announced = new Map<string, number>();
  private lastProfile: PlayerProfile | null = null;
  private profileId: string | null = null;

  constructor(private store: Store) {
    this.el = h('div', 'feed', { 'aria-live': 'polite' });
    // Toasts already present at start are old news; mark them seen.
    for (const t of store.toasts) this.seen.add(t);
    store.onEvent((e) => this.onEvent(e));
  }

  private lastText = new Map<string, number>();

  push(text: string, kind: Kind = 'info'): void {
    if (!NOTIFICATIONS.enabled) return;   // pop-ups are switched off (ui/notifications.ts)
    const now = performance.now();
    if (now - (this.lastText.get(text) ?? -Infinity) < REPEAT_MS) return;
    this.lastText.set(text, now);
    if (this.lastText.size > 40) for (const [k, at] of this.lastText) if (now - at > REPEAT_MS) this.lastText.delete(k);
    const item = h('div', `feed-item feed-${kind}`, null, kind === 'level' ? html(ICONS.star) : null, text);
    this.el.append(item);
    while (this.el.childElementCount > MAX_ITEMS) this.el.firstElementChild?.remove();
    window.setTimeout(() => item.classList.add('leaving'), LIFE_MS - 600);
    window.setTimeout(() => item.remove(), LIFE_MS);
  }

  /** Pick up new store toasts. */
  update(): void {
    const now = performance.now();
    for (const t of this.store.toasts) {
      if (this.seen.has(t)) continue;
      this.seen.add(t);
      if (now - t.at >= LIFE_MS) continue;
      const nice = t.kind === 'error' ? friendlyError(t.text, this.errorCtx()) : null;
      if (nice) this.push(nice.text, nice.kind);
      else this.push(t.text, t.kind);
    }
    this.trackProfile();
  }

  /** Set by the UI root: whether you are in on-board view right now (for the copy of a few errors). */
  onboardView: () => boolean = () => false;

  private errorCtx(): ErrorCtx {
    return { arriveIn: this.store.snapshot?.you?.deck?.arriveIn ?? 0, onboard: this.onboardView() };
  }

  private announce(track: string, level: number): void {
    const prev = this.announced.get(track) ?? 0;
    if (level <= prev) return;
    this.announced.set(track, level);
    if (track === 'player') this.push(`Level up! You are now level ${level}.`, 'level');
    else {
      const label = (SKILL_IDS as string[]).includes(track) ? SKILL_INFO[track as SkillId].label : track;
      this.push(`${label} skill reached level ${level}!`, 'level');
    }
  }

  /** Detect level increases from profile updates (voyage_end, profile, welcome). */
  private trackProfile(): void {
    const p = this.store.profile;
    if (!p || p === this.lastProfile) return;
    this.lastProfile = p;
    const skills = (p.skills ?? {}) as Record<SkillId, number>;
    const levels: [string, number][] = [['player', playerLevel(p.xp ?? 0)], ...SKILL_IDS.map((id) => [id, skillLevel(skills, id)] as [string, number])];
    const reset = this.profileId !== p.id || levels.some(([t, l]) => l < (this.announced.get(t) ?? 0));
    this.profileId = p.id;
    if (reset) {
      // New identity (login/logout) or a war reset: take a fresh baseline silently.
      this.announced = new Map(levels);
      return;
    }
    for (const [t, l] of levels) this.announce(t, l);
  }

  private myShipId(): string | null {
    return this.store.mode === 'sea' ? this.store.snapshot?.you?.shipId ?? null : null;
  }

  private shipName(id: string | undefined): string {
    if (!id) return 'A ship';
    const s = this.store.snapshot?.ships.find((x) => x.id === id) ?? this.store.prevSnapshot?.ships.find((x) => x.id === id);
    return s?.name ?? 'A ship';
  }

  private onEvent(e: GameEvent): void {
    const me = this.store.playerId;
    // Level-ups are about you, wherever you are.
    if (e.e === 'level_up') {
      if (e.playerId !== me) return;
      this.announce(e.skill ?? 'player', e.level);
      return;
    }
    const mine = this.myShipId();
    if (!mine) return;
    switch (e.e) {
      case 'boarded':
        if (e.playerId === me) this.push(`You’re aboard the enemy ship — steal, sabotage or inspect (${document.documentElement.dataset.touchControls === 'on' ? 'tap an action' : '1–5'}).`, 'good');
        else if (e.shipId === mine) this.push('Boarders on deck! Guard the hold and man the repair station.', 'warn');
        return;
      case 'cargo_stolen':
        if (e.byPlayerId === me) this.batch(this.stolenPending, e.kind, e.amount, 'stolen');
        else if (e.fromShipId === mine) this.batch(this.raidPending, e.kind, e.amount, 'raid');
        return;
      case 'sabotage_planted': {
        const label = SABOTAGE_LABEL[e.kind as keyof typeof SABOTAGE_LABEL] ?? e.kind;
        if (e.byPlayerId === me) this.push(`Sabotage done: ${label.toLowerCase()}.`, 'good');
        else if (e.shipId === mine) this.push(`Sabotage! ${label} — clear it at the Repair station (3).`, 'warn');
        return;
      }
      case 'sabotage_cleared':
        if (e.shipId === mine) this.push('Sabotage cleared.', 'good');
        return;
      case 'swimmer_hit':
        return;
      case 'npc_alarm':
        if (e.playerId === me) this.push(e.cause === 'boarder' || e.cause === 'climber' ? 'Spotted! The smugglers raised the alarm — their crew is coming for you.' : 'Spotted! The smugglers raised the alarm.', 'warn');
        return;
      case 'npc_flee':
        if (e.threatShipId === mine) this.push(`${this.shipName(e.shipId)} is fleeing from you!`, 'info');
        return;
      case 'swimmer_died':
        if (e.playerId === me) this.push('You were lost at sea — anything you carried sank with you.', 'error');
        return;
      case 'returned_aboard':
        if (e.playerId === me) this.push('Back aboard — your loot is in the hold.', 'good');
        return;
      case 'seize_start':
        if (e.playerId === me) this.push('Dead centre! Your ship comes alongside — boarding party, away!', 'good');
        else if (e.homeShipId === mine) this.push('A crewmate’s perfect sabotage: we’re boarding the enemy ship!', 'good');
        return;
      case 'seize_done':
        if (e.ok && e.playerId !== me && e.homeShipId === mine) this.push(`Prize taken: the ${e.name}’s hold is ours.`, 'good');
        else if (e.ok && e.playerId === me) this.push(`Prize ship ready to sell: take her to any merchant (offer ${e.prize?.offer ?? '?'} gold).`, 'good');
        return;
      case 'station_full': {
        if (e.playerId !== me || e.shipId !== mine) return;
        this.stationFull(e.station);
        return;
      }
      case 'out_of_ammo': {
        if (e.shipId !== mine) return;
        const now = performance.now();
        if (now - this.lastOutOfAmmo < 3000) return;
        this.lastOutOfAmmo = now;
        this.push('Out of ammo! Buy cannonballs from a merchant.', 'warn');
        return;
      }
      case 'fish_caught': {
        if (e.shipId !== mine || e.amount <= 0) return;
        this.fishPending[e.kind] = (this.fishPending[e.kind] ?? 0) + e.amount;
        if (this.fishTimer === null) {
          this.fishTimer = window.setTimeout(() => this.flushFish(), 1200);
        }
        return;
      }
      case 'ship_sunk': {
        if (e.shipId === mine) { this.push('Your ship is going down!', 'error'); return; }
        const name = this.shipName(e.shipId);
        if (e.byShipId === mine) this.push(`You sank ${name}! Bounty added to the purse.`, 'good');
        else this.push(`${name} has sunk.`, 'info');
        return;
      }
      case 'chest_collected': {
        if (e.shipId !== mine) return;
        // The chest is already gone from the newest snapshot — read its value from the previous one.
        const chest = this.store.prevSnapshot?.chests.find((c) => c.id === e.chestId)
          ?? this.store.snapshot?.chests.find((c) => c.id === e.chestId);
        this.push(chest ? `Treasure chest recovered! +${fmtInt(chest.value)} gold to the purse.` : 'Treasure chest recovered!', 'good');
        return;
      }
      case 'merchant_relocated':
        this.push('A merchant has sailed to new waters.', 'info');
        return;
      default:
        return;
    }
  }

  /** v4: set_station refused (every spot taken) or, for the captain, assign_npc capped at the free spots. */
  private stationFull(station: Station): void {
    const you = this.store.snapshot?.you;
    if (!you) return;
    const ship = you.ship;
    const mine = ship.crew.find((c) => c.playerId === this.store.playerId);
    const isCaptain = mine ? mine.isCaptain : ship.crew.length <= 1;
    // Walking (holding no spot) = this was an on-board claim, not an NPC cap (see classifyStationFull).
    const walking = mine?.atPost === false || (!!you.deck && !you.deck.atPost && you.deck.arriveIn <= 0);
    const req = classifyStationFull(station, isCaptain, performance.now(), walking);
    const now = performance.now();
    const key = `${req.kind}:${station}`;
    if (now - (this.lastStationFull.get(key) ?? -Infinity) < 1500) return;
    this.lastStationFull.set(key, now);
    const pub = this.store.snapshot?.ships.find((x) => x.id === you.shipId) ?? this.store.prevSnapshot?.ships.find((x) => x.id === you.shipId);
    const away = awayCrewIds(ship.crew, pub?.crew, this.store.snapshot?.swimmers);
    const slot: StationSlot | null = pub ? stationOccupancy(pub.shipClass, ship.crew, ship.npcAssignments, away)[station] : null;
    if (req.kind === 'assign_npc') this.push(`${npcCapMessage(slot, station, req.fromNpcs)}.`, 'warn');
    else this.push(`${stationFullMessage(slot, station)}.`, 'warn');
  }

  private batch(bucket: Partial<Record<CargoKind, number>>, kind: CargoKind, amount: number, which: 'stolen' | 'raid'): void {
    if (!(amount > 0)) return;
    bucket[kind] = (bucket[kind] ?? 0) + amount;
    if (which === 'stolen' && this.stolenTimer === null) this.stolenTimer = window.setTimeout(() => this.flushSteal('stolen'), 1500);
    if (which === 'raid' && this.raidTimer === null) this.raidTimer = window.setTimeout(() => this.flushSteal('raid'), 1500);
  }

  private flushSteal(which: 'stolen' | 'raid'): void {
    const bucket = which === 'stolen' ? this.stolenPending : this.raidPending;
    if (which === 'stolen') { this.stolenTimer = null; this.stolenPending = {}; } else { this.raidTimer = null; this.raidPending = {}; }
    const parts: string[] = [];
    for (const k of CARGO_KINDS) if (bucket[k]) parts.push(`${bucket[k]} ${CARGO_LABEL[k].toLowerCase()}`);
    if (!parts.length) return;
    if (which === 'stolen') this.push(`Pocketed ${parts.join(', ')} — swim it home to keep it.`, 'good');
    else this.push(`A boarder stole ${parts.join(', ')} from your hold!`, 'warn');
  }

  private flushFish(): void {
    this.fishTimer = null;
    const parts: string[] = [];
    for (const k of CARGO_KINDS) {
      const n = this.fishPending[k];
      if (n) parts.push(`${n} ${CARGO_LABEL[k].toLowerCase()}`);
    }
    this.fishPending = {};
    if (parts.length) this.push(`Hauled in ${parts.join(', ')}.`, 'good');
  }
}
