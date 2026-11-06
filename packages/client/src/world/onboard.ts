// v4 Phase C (docs/v4-onboard-design.md, lane C2): the on-board controller.
// - View state: External ⇄ On-board (V, touch VIEW). On-board only while aboard your own ship at sea; exits by itself
//   on jump, sinking and voyage end (never re-enters on its own). Default at launch: External.
// - Your body on deck, from YouState.deck: at post (crew.ts places the figure at its spot), quick-travelling (we
//   auto-walk the figure along planDeckPath, paced by deck.arriveIn), walking (local prediction with shared
//   stepWalker, deck_pos at DECK.posHz while moving + once on stop, snap to deck.pos when `corr` bumps), at a patch
//   point / loading (placed from the server pos by entities.ts).
// - Key rules (on-board view): at the helm WASD sail and steer as before; at any other post WASD held 0.25 s leaves
//   (leave_station {x,z}); a quick-travel is cancelled by any WASD; walking: WASD / stick walk camera-relative, Shift
//   runs, no `input` stream and no fire. F performs the visible prompt only (never a stray jump).
// - Prompt DETECTION + the claim/leave actions live here; the prompt widget is ui/** (lane C3) via OnboardApi.
// Old servers send no `deck`: on-board view is then a camera on your anchored figure and every key works as before.
import {
  AMMO_RACK, DECK, STATION_SPOTS, deckLayoutFor, deckPropsFor, patchPoint, spotsFor, stepWalker, walkHeight, wrapAngle,
  type DeckLayout, type DeckSpot, type ShipPublic, type Station, type YouDeck, type YouState,
} from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { noteStationRequest } from '../ui/stations';
import type { DeckCameraRig } from './camera';
import { planDeckPath } from './crew';
import type { EntityManager } from './entities';
import type { OnboardInput } from './input';
import type { OnboardApi, PromptTarget } from './onboard-api';

export type DeckState = 'post' | 'travelling' | 'walking' | 'patch' | 'loading';
type SpotStation = 'helm' | 'cannons' | 'repair' | 'bail' | 'fishing';
const SPOT_STATIONS: SpotStation[] = ['helm', 'cannons', 'repair', 'bail', 'fishing'];

/** WASD held this long at a non-helm post steps off it (design §3.3). */
const LEAVE_HOLD_SEC = 0.25;
/** After sending leave / a claim, in-flight snapshots may still show the old state for this long. */
const PENDING_SEC = 1.5;
/** Prompts: ahead of you within ±70° (of your facing or your look direction); closer than this counts regardless. */
const AHEAD_COS = Math.cos((70 * Math.PI) / 180);
const ANY_DIR_R = 0.35;
/** Rail prompt (jump overboard) when this close to the rail line. */
const RAIL_BAND = 0.15;

const TAKE: Record<SpotStation, string> = { helm: 'Take helm', cannons: 'Man gun', repair: 'Repair', bail: 'Bail', fishing: 'Fish' };
const TITLE: Record<SpotStation, string> = { helm: 'Helm', cannons: 'Gun', repair: 'Repair', bail: 'Bail point', fishing: 'Fishing spot' };
/** Default "leave" prompt text per station (C3 may word it differently). */
export const LEAVE_LABEL: Record<Station, string> = { helm: 'F: Leave helm', cannons: 'F: Leave gun', repair: 'F: Stop repairing', bail: 'F: Stop bailing', fishing: 'F: Stop fishing' };

const q2 = (v: number) => Math.round(v * 100) / 100;

interface Walker { x: number; z: number; y: number; yaw: number }
interface Candidate { target: PromptTarget; full: boolean; occupant: string | null }
interface AutoWalk { key: string; pts: { x: number; z: number }[]; }

export class OnBoardController implements OnboardApi, OnboardInput {
  private _view: 'external' | 'onboard' = 'external';
  private walker: Walker | null = null;
  private keyMove = { fwd: 0, right: 0, run: false };
  private stick = { x: 0, y: 0 };
  private holdSec = 0;
  private pendingLeaveUntil = 0;
  private pendingClaimUntil = 0;
  private lastCorr: number | null = null;
  private lastSent: { x: number; z: number; yaw: number } | null = null;
  private sendAcc = 0;
  private wasMoving = false;
  private auto: AutoWalk | null = null;
  private crateHeld = false;
  private best: Candidate | null = null;
  private state: DeckState | null = null;
  private listeners = new Set<() => void>();
  private sig = '';
  private now = 0;

  constructor(
    private store: Store,
    private net: Connection,
    private entities: EntityManager,
    private rig: DeckCameraRig,
    /** Horizontal forward of the external camera (world XZ), to enter on-board view looking the same way. */
    private extForward: () => { x: number; z: number },
  ) {}

  // ───────── OnboardApi ─────────

  get view(): 'external' | 'onboard' { return this._view; }
  get deckState(): DeckState | null { return this.state; }

  get available(): boolean {
    const you = this.you();
    const ship = this.ownShip();
    return this.store.mode === 'sea' && !!you && !you.swimmer && !!ship && !ship.sinking && !!this.entities.ownDeck();
  }

  nearest(): PromptTarget | null { return this.best?.target ?? null; }

  promptInfo(): { target: PromptTarget; full: boolean; occupant: string | null } | { leave: Station } | null {
    if (this._view !== 'onboard' || !this.deck()) return null;
    const s = this.state;
    if (s === 'post' || s === 'patch' || s === 'travelling') return { leave: this.you()!.station };
    return this.best ? { ...this.best } : null;
  }

  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }

  interact(): void {
    if (this.crateHeld) { this.press(false); return; }
    this.press(true);
  }

  toggle(): void {
    if (this._view === 'onboard') { this.exit(false); return; }
    if (!this.available) { this.store.toast('Return to your ship first', 'info'); return; }
    this.enter();
  }

  press(down: boolean): void {
    if (!down) {
      if (this.crateHeld) { this.crateHeld = false; this.net.send({ t: 'interact', target: 'ammo_crate', on: false }); }
      return;
    }
    if (this._view !== 'onboard' || this.store.mode !== 'sea') return;
    const d = this.deck();
    if (!d) return;
    const s = this.state;
    if (s === 'post' || s === 'patch' || s === 'travelling') { this.leave(); return; }
    const c = this.best;
    if (!c) return;
    const t = c.target;
    // A spot held by another human refuses the claim — except the helm for the captain, who bumps the helmsman (S2).
    if (c.full && !(t.kind === 'station' && t.station === 'helm' && this.isCaptain())) return;
    if (t.kind === 'station') {
      noteStationRequest('set_station', t.station); // lets the feed classify a station_full reply (ui/stations.ts)
      this.net.send({ t: 'set_station', station: t.station, spot: t.spot });
      this.pendingClaimUntil = this.now + PENDING_SEC;
    } else if (t.kind === 'patch') {
      noteStationRequest('set_station', 'repair');
      this.net.send({ t: 'set_station', station: 'repair', holeId: t.holeId });
      this.pendingClaimUntil = this.now + PENDING_SEC;
    } else if (t.prop === 'ammo_crate') {
      if (!AMMO_RACK.enabled) return; // info-only until the ready rack is switched on (server errors otherwise)
      this.crateHeld = true;
      this.net.send({ t: 'interact', target: 'ammo_crate', on: true });
    } else if (t.prop === 'rail') {
      this.net.send({ t: 'jump_overboard' });
    } else {
      // Client-only props (cargo hatch → cargo panel, food store): the UI lane listens for this.
      window.dispatchEvent(new CustomEvent('ahoy:deck-prop', { detail: { prop: t.prop } }));
    }
  }

  // ───────── OnboardInput (world/input.ts) ─────────

  /** WASD / arrows / stick drive the walker (true) instead of sailing (false). */
  walkKeys(): boolean {
    if (this._view !== 'onboard' || !this.deck()) return false;
    return !(this.state === 'post' && this.you()?.station === 'helm');
  }
  setMove(fwd: number, right: number, run: boolean): void { this.keyMove = { fwd, right, run }; }
  setStick(x: number, y: number): void { this.stick = { x, y }; }
  /** Q/E/Space: blocked on board while you are not working a post (the server would refuse with an error). */
  blocksFire(): boolean { return this._view === 'onboard' && !!this.deck() && this.state !== 'post'; }
  /** The 10 Hz `input` stream only matters for a helmsman at the wheel (old servers: always, as before). */
  streamInput(): boolean {
    const you = this.you();
    const d = you?.deck;
    if (d === undefined || d === null) return true;
    return you!.station === 'helm' && d.spot !== null && this.now >= this.pendingLeaveUntil;
  }

  // ───────── Per frame ─────────

  /** Before entities.update: advance the own body and decide how entities places it. */
  preUpdate(dt: number, nowMs: number): void {
    this.now = nowMs / 1000;
    const you = this.you();
    const ship = this.ownShip();
    if (this.store.mode !== 'sea' || !you) {
      if (this._view === 'onboard') this.exit(true);
      this.reset();
      this.notify();
      return;
    }
    // Auto-exit (design §1.1): jumped / climbing / boarding, ship sinking or gone.
    if (this._view === 'onboard' && (you.swimmer || !ship || ship.sinking)) this.exit(false);
    const d = you.deck;
    if (!d || you.swimmer || !ship) {
      this.reset();
      this.notify();
      return;
    }
    const layout = deckLayoutFor(ship.shipClass);
    const server = serverState(d);
    if (this.now >= this.pendingLeaveUntil || server === 'walking' || server === 'loading') this.pendingLeaveUntil = 0;
    if (this.now >= this.pendingClaimUntil || server !== 'walking') this.pendingClaimUntil = 0;
    const prev = this.state;
    const state: DeckState = this.pendingLeaveUntil > 0 ? 'walking' : server;
    this.state = state;
    const fig = this.entities.ownFigurePose();

    if (state === 'walking' || state === 'loading') {
      // Entering from a post: the walker already sits on the figure (kept in sync below). Fresh (reconnect): server pos.
      if (!this.walker || (prev === null && !fig)) this.walker = this.fromPos(layout, d);
      if (this.lastCorr !== null && d.corr !== this.lastCorr && this.pendingLeaveUntil === 0) this.walker = this.fromPos(layout, d);
      this.walk(layout, ship, dt);
      this.auto = null;
    } else if (state === 'travelling') {
      this.travel(layout, you, d, fig, dt);
      this.holdOrCancel(dt, true);
    } else {
      // At post / patch point: crew.ts (anchor) or entities.ts (server pos) places the figure. Keep the walker on it.
      this.auto = null;
      this.entities.ownDrive = null;
      this.walker = fig ? { x: fig.x, z: fig.z, y: fig.y, yaw: fig.yaw } : this.fromPos(layout, d);
      this.lastSent = null;
      this.wasMoving = false;
      if (!(state === 'post' && you.station === 'helm')) this.holdOrCancel(dt, false);
    }
    this.lastCorr = d.corr;
    this.best = this._view === 'onboard' && (state === 'walking' || state === 'loading') && this.walker ? this.detect(layout, ship, you) : null;
    this.notify();
  }

  // ───────── Internals ─────────

  private you(): YouState | null { return this.store.snapshot?.you ?? null; }
  private ownShip(): ShipPublic | undefined {
    const you = this.you();
    return you ? this.store.snapshot?.ships.find((s) => s.id === you.shipId) : undefined;
  }
  private deck(): YouDeck | null { return this.you()?.deck ?? null; }
  private isCaptain(): boolean {
    const me = this.store.playerId;
    return !!this.ownShip()?.crew?.find((c) => c.id === me)?.isCaptain;
  }

  private reset(): void {
    this.walker = null; this.auto = null; this.state = null; this.best = null;
    this.entities.ownDrive = null;
    this.lastCorr = null; this.lastSent = null; this.wasMoving = false; this.holdSec = 0;
    this.pendingLeaveUntil = 0; this.pendingClaimUntil = 0; this.crateHeld = false;
  }

  private enter(): void {
    const od = this.entities.ownDeck();
    if (!od) return;
    const f = this.extForward();
    this.rig.enter(Math.atan2(f.x, f.z) - od.heading, od.vis.length);
    this._view = 'onboard';
    this.keyMove = { fwd: 0, right: 0, run: false };
    this.holdSec = 0;
  }

  /** Back to External. Walking with a last station → quick-travel back to it (design Q8), so nobody idles unaware. */
  private exit(instant: boolean): void {
    if (this._view !== 'onboard') return;
    this._view = 'external';
    this.keyMove = { fwd: 0, right: 0, run: false };
    this.stick = { x: 0, y: 0 };
    this.press(false);
    const you = this.you();
    if (!instant && you && !you.swimmer && you.deck && this.state === 'walking') {
      noteStationRequest('set_station', you.station);
      this.net.send({ t: 'set_station', station: you.station });
    }
  }

  private fromPos(layout: DeckLayout, d: YouDeck): Walker {
    const [x, z, yaw] = d.pos;
    return { x, z, yaw, y: walkHeight(layout, x, z).y };
  }

  /** Desired ship-local move vector from keys (else the stick), camera-relative. */
  private moveVector(): { x: number; z: number; run: boolean } {
    let f = this.keyMove.fwd, r = this.keyMove.right;
    if (f === 0 && r === 0) { f = this.stick.y; r = this.stick.x; }
    if (f === 0 && r === 0) return { x: 0, z: 0, run: false };
    const sy = Math.sin(this.rig.yaw), cy = Math.cos(this.rig.yaw);
    // forward (sy, cy); screen-right (−cy, sy)
    return { x: sy * f - cy * r, z: cy * f + sy * r, run: this.keyMove.run };
  }

  private walk(layout: DeckLayout, ship: ShipPublic, dt: number): void {
    const w = this.walker!;
    const mv = this._view === 'onboard' ? this.moveVector() : { x: 0, z: 0, run: false };
    const step = stepWalker(layout, w, mv, dt, deckPropsFor(ship.shipClass).walkObstacles);
    const moved = Math.hypot(step.x - w.x, step.z - w.z) > 1e-4;
    this.walker = { x: step.x, z: step.z, y: step.y, yaw: step.yaw };
    this.entities.ownDrive = { x: step.x, z: step.z, y: step.y, yaw: step.yaw, moving: moved };
    // deck_pos: DECK.posHz while moving (≥ 0.01 m change), plus once on stop.
    this.sendAcc += dt;
    const ls = this.lastSent;
    const changed = !ls || Math.hypot(ls.x - step.x, ls.z - step.z) >= 0.01 || Math.abs(wrapAngle(ls.yaw - step.yaw)) > 0.05;
    if (changed && ((moved && this.sendAcc >= 1 / DECK.posHz) || (!moved && this.wasMoving) || !ls)) this.sendPos();
    this.wasMoving = moved;
  }

  private sendPos(): void {
    const w = this.walker!;
    this.sendAcc = 0;
    this.lastSent = { x: q2(w.x), z: q2(w.z), yaw: q2(wrapAngle(w.yaw)) };
    this.net.send({ t: 'deck_pos', ...this.lastSent });
  }

  /** Quick-travel (1–5): walk the own figure along the deck path to the reserved spot, paced to arrive with arriveIn. */
  private travel(layout: DeckLayout, you: YouState, d: YouDeck, fig: ReturnType<EntityManager['ownFigurePose']>, dt: number): void {
    const st = you.station;
    const target: DeckSpot | undefined = d.spot !== null ? spotsFor(layout, st)[d.spot] : undefined;
    if (!target) { this.entities.ownDrive = null; return; }
    const key = `${st}:${d.spot}`;
    if (!this.walker) this.walker = fig ? { x: fig.x, z: fig.z, y: fig.y, yaw: fig.yaw } : this.fromPos(layout, d);
    if (!this.auto || this.auto.key !== key) {
      this.auto = { key, pts: planDeckPath(layout, this.walker.x, this.walker.z, target.x, target.z).map((p) => ({ x: p.x, z: p.z })) };
    }
    const pts = this.auto.pts;
    let remaining = 0, px = this.walker.x, pz = this.walker.z;
    for (const p of pts) { remaining += Math.hypot(p.x - px, p.z - pz); px = p.x; pz = p.z; }
    const speed = Math.max(0.8, Math.min(DECK.walkSpeed * DECK.runMult * 1.3, remaining / Math.max(0.15, d.arriveIn)));
    let budget = speed * dt, x = this.walker.x, z = this.walker.z, yaw = this.walker.yaw;
    while (budget > 0 && pts.length) {
      const tg = pts[0];
      const dx = tg.x - x, dz = tg.z - z, dd = Math.hypot(dx, dz);
      if (dd > 1e-4) yaw = Math.atan2(dx, dz);
      if (dd <= budget) { x = tg.x; z = tg.z; budget -= dd; pts.shift(); }
      else { x += (dx / dd) * budget; z += (dz / dd) * budget; budget = 0; }
    }
    const moving = pts.length > 0;
    if (!moving) yaw = target.yaw;
    const y = walkHeight(layout, x, z).y;
    this.walker = { x, z, y, yaw };
    this.entities.ownDrive = { x, z, y, yaw, moving };
  }

  /** On-board at a post (not the helm) WASD held 0.25 s leaves; during a quick-travel any WASD cancels at once. */
  private holdOrCancel(dt: number, immediate: boolean): void {
    const mv = this._view === 'onboard' ? this.moveVector() : { x: 0, z: 0, run: false };
    if (mv.x === 0 && mv.z === 0) { this.holdSec = 0; return; }
    this.holdSec += dt;
    if (immediate || this.holdSec >= LEAVE_HOLD_SEC) { this.holdSec = 0; this.leave(); }
  }

  /** Step off the post (or cancel the quick-travel) where the body stands now. */
  private leave(): void {
    const d = this.deck();
    if (!d || this.pendingLeaveUntil > 0) return;
    if (d.spot === null && d.holeId === null) return; // holds nothing (server would answer "not at a station")
    const fig = this.entities.ownFigurePose();
    const at = this.walker ?? (fig ? { x: fig.x, z: fig.z, y: fig.y, yaw: fig.yaw } : null);
    if (!at) return;
    this.walker = { ...at };
    this.auto = null;
    this.net.send({ t: 'leave_station', x: q2(at.x), z: q2(at.z) });
    this.pendingLeaveUntil = this.now + PENDING_SEC;
    this.lastSent = { x: q2(at.x), z: q2(at.z), yaw: q2(wrapAngle(at.yaw)) };
    this.sendAcc = 0;
  }

  /** Nearest interactable ahead within DECK.promptR (design §3.2). */
  private detect(layout: DeckLayout, ship: ShipPublic, you: YouState): Candidate | null {
    const w = this.walker!;
    const fx = Math.sin(w.yaw), fz = Math.cos(w.yaw), lx = Math.sin(this.rig.yaw), lz = Math.cos(this.rig.yaw);
    let best: Candidate | null = null, bestScore = Infinity;
    const consider = (px: number, pz: number, r: number, rank: number, make: () => Candidate) => {
      const dx = px - w.x, dz = pz - w.z, dc = Math.hypot(dx, dz), d = Math.max(0, dc - r);
      if (d > DECK.promptR) return;
      if (d > ANY_DIR_R && dc > 1e-3) {
        const ux = dx / dc, uz = dz / dc;
        if (ux * fx + uz * fz < AHEAD_COS && ux * lx + uz * lz < AHEAD_COS) return;
      }
      const score = d + rank * 0.25;
      if (score < bestScore) { bestScore = score; best = make(); }
    };
    const crew = ship.crew ?? [];
    const me = this.store.playerId;
    for (const st of SPOT_STATIONS) {
      const n = STATION_SPOTS[ship.shipClass]?.[st] ?? 0;
      const list = spotsFor(layout, st);
      for (let i = 0; i < Math.min(n, list.length); i++) {
        const sp = list[i];
        consider(sp.x, sp.z, 0, 0, () => {
          const holder = crew.find((c) => !c.isNpc && c.id !== me && c.station === st && c.spot === i);
          const full = !!holder;
          return { target: { kind: 'station', station: st, spot: i, label: full ? `${TITLE[st]} — ${holder!.name}` : `F: ${TAKE[st]}` }, full, occupant: holder?.name ?? null };
        });
      }
    }
    for (const h of ship.holes ?? []) {
      const pp = patchPoint(layout, h);
      consider(pp.x, pp.z, 0, 1, () => ({ target: { kind: 'patch', holeId: h.id, label: 'F: Patch hole' }, full: false, occupant: null }));
    }
    const props = deckPropsFor(ship.shipClass);
    const priv = you.ship;
    consider(props.ammoCrate.x, props.ammoCrate.z, props.ammoCrate.r, 2, () => ({
      target: { kind: 'prop', prop: 'ammo_crate', label: AMMO_RACK.enabled ? 'F: Load guns (hold)' : `Ammo crate — ${priv?.ammo ?? 0} rounds` },
      full: false, occupant: null,
    }));
    if (props.cargoHatch) consider(props.cargoHatch.x, props.cargoHatch.z, props.cargoHatch.r, 3, () => ({ target: { kind: 'prop', prop: 'cargo_hatch', label: 'F: Open hold' }, full: false, occupant: null }));
    if (props.foodStore) consider(props.foodStore.x, props.foodStore.z, props.foodStore.r, 3, () => ({
      target: { kind: 'prop', prop: 'food_store', label: `Food store — ${priv?.food ?? 0} rations (eaten automatically)` }, full: false, occupant: null,
    }));
    if (!best && Math.abs(w.x) >= layout.maxX(w.z) - RAIL_BAND && !layout.onCastle(w.x, w.z)) {
      best = { target: { kind: 'prop', prop: 'rail', label: 'F: Jump overboard' }, full: false, occupant: null };
    }
    return best;
  }

  private notify(): void {
    const b = this.best;
    const t = b?.target;
    const sig = `${this._view}|${this.state}|${this.available ? 1 : 0}|${t ? `${t.kind}:${t.label}:${b!.full ? 1 : 0}` : '-'}`;
    if (sig === this.sig) return;
    this.sig = sig;
    for (const cb of this.listeners) { try { cb(); } catch (e) { console.error(e); } }
  }

  /** Harness/debug (CDP): current state. */
  debug(): { view: string; state: DeckState | null; walker: Walker | null; lookYaw: number; lookPitch: number; firstPerson: boolean; prompt: PromptTarget | null } {
    return { view: this._view, state: this.state, walker: this.walker, lookYaw: this.rig.yaw, lookPitch: this.rig.pitch, firstPerson: this.rig.firstPerson, prompt: this.nearest() };
  }
}

/** Server-side deck state from YouState.deck. */
export function serverState(d: YouDeck): DeckState {
  if (d.loading) return 'loading';
  if (d.holeId !== null) return 'patch';
  if (d.spot !== null) return d.arriveIn > 0 ? 'travelling' : 'post';
  return 'walking';
}
