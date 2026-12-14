// AHOY sea-to-land flow (spec §6). Pure and deterministic; server judges, client mirrors.
//
// The server snapshot (YouState) is the single source of truth for WHERE the player is, so there is no second authoritative
// state machine: `footStateOf(you)` DERIVES the state from the snapshot (swimmer / deck / dock). The client adds only a
// small transient overlay (disembarking / reboarding pending, dialogue / merchant modal flags) in `LandOverlay`, each
// pending phase with a timeout so nothing can stick (spec §6.3 "stuck interaction states").
import { SHIP_CLASSES } from './balance.js';
import { SHALLOWS_DEPTH, groundY, inIslandShallows, islandNear, landAt, seabedDepth, type IslandDef } from './islands.js';
import { pushOutOfStructures } from './settlements.js';
import { onPier } from './docking.js';
import { caveEntrancePadY } from './caves.js';
import { pointInHull } from './rules/index.js';
import type { ShipClassId } from './types.js';

export const LAND = {
  /** A ship must be slower than this (m/s, absolute) for the captain's crew to disembark onto a shore. */
  maxShipSpeed: 2.5,
  /** Furthest a landing spot may be from the ship's centre (m). */
  reach: 34,
  /** Closest ring sampled (m beyond the hull edge is added per ship). */
  minReach: 3,
  /** Body radius used for solid-geometry checks (m). */
  bodyRadius: 0.5,
  /** Walking / sprinting ashore (m/s). Walking is a brisk walk (the character shows the WALK cycle up to ~2.4 m/s, characters/locomotion.ts RUN_EXIT); sprinting (the Run button, Shift, or the stick pushed to its edge) is the run cycle. */
  walkSpeed: 2.4,
  sprintSpeed: 7.5,
  /** Reboard: a walker within this many metres of the hull outline (or on the pier berth) can climb back aboard. */
  reboardReach: 8,
  /** Client: a pending disembark / reboard that the server has not confirmed is dropped after this many seconds. */
  pendingSec: 2,
  /** Interact priorities (see interact.ts convention). */
  priority: { reboard: 30, dock: 25 },
} as const;

// ───────── State derivation ─────────

export type FootState =
  | 'sailing'      // aboard, at sea, not moored
  | 'moored'       // aboard, tied up at a pier
  | 'swimming'     // in the water (surface)
  | 'diving'       // under the surface
  | 'on_foot'      // standing on land / pier / shallows-wading
  | 'climbing'     // climbing an enemy hull / boarding
  | 'dead';

/** The minimal slice of YouState `footStateOf` reads (so tests need no full snapshot). */
export interface FootSource {
  swimmer?: { phase: 'swimming' | 'climbing' | 'boarding' | 'dead' | string; hp?: number; ashore?: boolean; diving?: boolean; depth?: number } | null;
  /** The ship you belong to, when known. */
  ship?: { docked?: { moored: boolean } | null } | null;
}

export function footStateOf(you: FootSource | null | undefined): FootState {
  const sw = you?.swimmer;
  if (sw) {
    if (sw.phase === 'dead' || (sw.hp !== undefined && sw.hp <= 0)) return 'dead';
    if (sw.phase === 'climbing' || sw.phase === 'boarding') return 'climbing';
    if (sw.ashore) return 'on_foot';
    if (sw.diving || (sw.depth ?? 0) > 0.4) return 'diving';
    return 'swimming';
  }
  return you?.ship?.docked?.moored ? 'moored' : 'sailing';
}

/** Which input scheme applies: ship steering, or personal movement. */
export function controlModeOf(s: FootState): 'ship' | 'walk' | 'swim' | 'none' {
  switch (s) {
    case 'sailing': case 'moored': return 'ship';
    case 'on_foot': return 'walk';
    case 'swimming': case 'diving': case 'climbing': return 'swim';
    default: return 'none';
  }
}

// ───────── Landing validation (server uses it to accept a disembark; client uses it for the prompt) ─────────

export interface ShipPose { x: number; z: number; heading: number; speed: number; shipClass: ShipClassId; sinking?: boolean }

export type LandingKind = 'shore' | 'shallows';
export type LandingResult =
  | { ok: true; x: number; z: number; kind: LandingKind; islandId: string }
  | { ok: false; reason: string };

/** Is (x, z) a place a person can be put down? Dry land (not inside a structure) or safe shallows. */
export function standable(x: number, z: number): { ok: true; kind: LandingKind; island: IslandDef } | { ok: false; reason: string } {
  const body = pushOutOfStructures(x, z, LAND.bodyRadius);
  if (body.blocked) return { ok: false, reason: 'Something solid is in the way' };
  const dry = landAt(x, z);
  if (dry) return { ok: true, kind: 'shore', island: dry };
  if (inIslandShallows(x, z)) {
    const isl = islandNear(x, z, 1.6);
    if (isl) return { ok: true, kind: 'shallows', island: isl };
  }
  return { ok: false, reason: seabedDepth(x, z) > SHALLOWS_DEPTH ? 'The water is too deep to wade ashore' : 'No safe landing here' };
}

/** True when the straight line a→b crosses a solid structure (houses, huts, tree trunks). Sampled every ~1.6 m (houses are metres wide; the body radius is added per sample). */
export function lineBlocked(ax: number, az: number, bx: number, bz: number): boolean {
  const len = Math.hypot(bx - ax, bz - az);
  const n = Math.max(1, Math.ceil(len / 1.6));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (pushOutOfStructures(ax + (bx - ax) * t, az + (bz - az) * t, LAND.bodyRadius).blocked) return true;
  }
  return false;
}

/**
 * Find where a crew member who steps off `ship` would be put ashore. Rejects when the ship is sinking, moving too fast,
 * or no standable spot lies within reach on a clear path. Prefers the closest spot to the hull; ties break by angle so
 * the answer is deterministic.
 */
export function findLanding(ship: ShipPose): LandingResult {
  if (ship.sinking) return { ok: false, reason: 'Your ship is sinking' };
  if (Math.abs(ship.speed) > LAND.maxShipSpeed) return { ok: false, reason: 'Slow the ship down before going ashore' };
  const half = SHIP_CLASSES[ship.shipClass].beam / 2;
  // Prefer a dry-land step-off (you end up walking); wading in the shallows is the fallback when no dry land is in reach.
  type Hit = { x: number; z: number; kind: LandingKind; island: IslandDef; d: number };
  let dry: Hit | null = null, wet: Hit | null = null;
  let nearIsland = false;
  for (let r = LAND.minReach + half; r <= LAND.reach; r += 2.5) {
    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const x = ship.x + Math.sin(a) * r, z = ship.z + Math.cos(a) * r;
      if (islandNear(x, z, 2.2)) nearIsland = true;
      const st = standable(x, z);
      if (!st.ok) continue;
      if (lineBlocked(ship.x, ship.z, x, z)) continue;
      const hit = { x, z, kind: st.kind, island: st.island, d: r };
      if (st.kind === 'shore') { dry = hit; break; } else if (!wet) wet = hit;
    }
    if (dry) break;
  }
  const best: Hit | null = dry ?? wet;
  if (best) return { ok: true, x: round2(best.x), z: round2(best.z), kind: best.kind, islandId: best.island.id };
  return { ok: false, reason: nearIsland ? 'No safe landing within reach: try the pier or a gentler shore' : 'No land within reach' };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

// ───────── Reboarding ─────────

/** Can a walker at (x, z) climb back aboard this ship? Within `reboardReach` of the hull outline, and (on foot) not sinking. */
export function canReboard(ship: ShipPose, x: number, z: number): { ok: true } | { ok: false; reason: string } {
  if (ship.sinking) return { ok: false, reason: 'Your ship is sinking' };
  const st = SHIP_CLASSES[ship.shipClass];
  const near = pointInHull(x, z, ship.x, ship.z, ship.heading, st.length + 2 * LAND.reboardReach, st.beam + 2 * LAND.reboardReach);
  if (!near) return { ok: false, reason: 'Your ship is too far away' };
  return { ok: true };
}

/** True when the walker stands on a pier planking or dry land (used to choose "step ashore" wording). */
export function onSolidGround(x: number, z: number): boolean { return !!landAt(x, z) || !!onPier(x, z); }

// ───────── Client overlay (transient, timed) ─────────

export type OverlayKind = 'disembarking' | 'reboarding';
export interface Overlay { kind: OverlayKind; since: number }

/**
 * Transient client state layered on the derived FootState: pending requests and modal flags. Pure reducer-style class:
 * time is passed in, so it is testable. Modals (dialogue / merchant / quest) are set by Goals 3 and 5 and only
 * gate movement input, never position.
 */
export class LandOverlay {
  private pending: Overlay | null = null;
  private modals = new Set<string>();

  begin(kind: OverlayKind, now: number): boolean {
    if (this.pending) return false; // one transition at a time: no duplicate requests
    this.pending = { kind, since: now };
    return true;
  }
  /** Call every frame / snapshot: drops a pending request that timed out or whose result the snapshot confirms. */
  update(now: number, state: FootState): void {
    const p = this.pending;
    if (!p) return;
    const done = (p.kind === 'disembarking' && state === 'on_foot') || (p.kind === 'reboarding' && (state === 'sailing' || state === 'moored'));
    if (done || now - p.since > LAND.pendingSec) this.pending = null;
  }
  get transition(): OverlayKind | null { return this.pending?.kind ?? null; }
  /** Server answered with an error: stop waiting. */
  fail(): void { this.pending = null; }

  openModal(id: string): void { this.modals.add(id); }
  closeModal(id: string): void { this.modals.delete(id); }
  /** Reset on disconnect / voyage end so no state outlives its context. */
  reset(): void { this.pending = null; this.modals.clear(); }
  get modalOpen(): boolean { return this.modals.size > 0; }
  /** Movement input is accepted only on foot / in water with no modal open and no transition pending. */
  inputAllowed(state: FootState): boolean { return !this.modalOpen && !this.pending && state !== 'dead'; }
}

// ───────── Slopes: walking uphill ─────────
// Server and client run the same pure rule on every on-foot step, so the figure you see never walks somewhere the server
// will refuse. Shallow slopes cost nothing, steeper ones slow you (a plod up a hill), and a face steeper than `max` cannot
// be climbed at all: you slide along it instead of up it. Going downhill is never limited.
export const WALK_SLOPE = {
  /** Rise over run (0.75 ≈ 37°) beyond which a slope cannot be climbed. */
  max: 0.75,
  /** Rise over run where climbing starts to slow you. */
  easy: 0.3,
  /** Speed multiplier at the steepest climbable slope. */
  slowest: 0.45,
  /** How far ahead (m) the slope in the direction of travel is measured. */
  probe: 1.0,
} as const;

/** Speed multiplier (0.45..1) for climbing a slope of this grade (rise/run, negative = downhill). */
export function climbSpeedFactor(grade: number): number {
  if (grade <= WALK_SLOPE.easy) return 1;
  const t = Math.min(1, (grade - WALK_SLOPE.easy) / (WALK_SLOPE.max - WALK_SLOPE.easy));
  return 1 - t * (1 - WALK_SLOPE.slowest);
}

/**
 * Limit a walker's step from (px,pz) to (nx,nz) by the ground's slope. Uphill grade in the direction of travel slows the
 * step; beyond WALK_SLOPE.max the uphill part of the step is removed and the walker slides along the contour (or stays).
 * Only applies on dry land (both ends above the waterline), so wading and beaches are unaffected.
 */
export function limitClimb(px: number, pz: number, nx: number, nz: number): { x: number; z: number; blocked: boolean } {
  const dx = nx - px, dz = nz - pz, len = Math.hypot(dx, dz);
  if (len < 1e-6) return { x: nx, z: nz, blocked: false };
  // The floor of a cave entrance's recess is a level pad (cut into the hill): walking along it climbs nothing.
  if (caveEntrancePadY(px, pz) !== null && caveEntrancePadY(nx, nz) !== null) return { x: nx, z: nz, blocked: false };
  const h0 = groundY(px, pz);
  if (h0 < 0.4 && groundY(nx, nz) < 0.4) return { x: nx, z: nz, blocked: false };
  const ux = dx / len, uz = dz / len, P = WALK_SLOPE.probe;
  const grade = (groundY(px + ux * P, pz + uz * P) - h0) / P;
  if (grade <= WALK_SLOPE.easy) return { x: nx, z: nz, blocked: false };
  if (grade <= WALK_SLOPE.max) { const f = climbSpeedFactor(grade); return { x: px + dx * f, z: pz + dz * f, blocked: false }; }
  // Too steep: take only the part of the step along the contour (perpendicular to the uphill direction).
  const e = 0.6;
  const gx = (groundY(px + e, pz) - groundY(px - e, pz)) / (2 * e), gz = (groundY(px, pz + e) - groundY(px, pz - e)) / (2 * e);
  const gl = Math.hypot(gx, gz);
  if (gl < 1e-6) return { x: px, z: pz, blocked: true };
  const hx = gx / gl, hz = gz / gl;                                  // uphill direction
  const along = dx * hx + dz * hz;
  const sx = dx - Math.max(0, along) * hx, sz = dz - Math.max(0, along) * hz;
  const sl = Math.hypot(sx, sz);
  if (sl < 1e-6) return { x: px, z: pz, blocked: true };
  // The slid step must itself be climbable; otherwise hold still.
  const tx = sx / sl, tz = sz / sl;
  const g2 = (groundY(px + tx * P, pz + tz * P) - h0) / P;
  if (g2 > WALK_SLOPE.max) return { x: px, z: pz, blocked: true };
  const f2 = climbSpeedFactor(g2);
  return { x: px + sx * f2, z: pz + sz * f2, blocked: true };
}
