// The Mound's eruption, as pure data and pure functions (no three.js): the timeline of the ~7 s rising, the shake curve, the
// particle budgets per quality tier, the crack layout, the ground offset the boss model needs, and the state machine that turns the
// server's `isl_boss` messages (boss id GORILLA_KING_ID) into a visual state that can never get stuck.
//
// ── How the boss rig plugs in (the model agent / the lead) ──────────────────────────────────────────────────────────────────
//   * Position:  x/z = `saltwickPit().mound` (ISLAND-LOCAL = world minus the island centre; the server's isl_boss x/z are world).
//   * Height:    y = pit.floorY + bossGroundOffset(emerge, bodyHeight)      emerge = emergeOf(t) below, or the rig's own `emergeProfile(t)`
//                (they share ERUPT_SECONDS). bodyHeight = GORILLA_BOSS_HEIGHT * GORILLA_BOSS_SCALE (the torso-to-horn height with the tail
//                coiled). While emerge < 1 the arena floor (terrain) hides everything below it, so no clipping plane is needed;
//                the heap of earth ring (GroundMask in pit-eruption.ts) and the dust hide the seam.
//   * Visibility: hide the rig while `pitEruptionState().phase === 'buried'`; show it from 'erupting' on (t = 0 is the intro telegraph).
//   * After 'erupting' the rig stands at emerge = 1 and the server position takes over (his x/z in isl_boss).
import { GORILLA_KING_ID } from '@ahoy/shared';

/** Seconds from the first rumble to the boss standing and roaring. */
export const ERUPT_SECONDS = 7.2;

/** The heaves: the ground lurches. `t` seconds into the eruption, `s` strength 0..1 (camera spike, dust ring, debris). */
export const HEAVES = [
  { t: 1.0, s: 0.45, what: 'swell' },
  { t: 2.4, s: 0.5, what: 'tail coil breaks the mound' },
  { t: 3.3, s: 0.75, what: 'the pincers claw out' },
  { t: 4.8, s: 0.6, what: 'the torso heaves up' },
  { t: 6.6, s: 1.0, what: 'he stands and roars' },
] as const;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * How far out of the ground the boss is, 0 (buried) .. 1 (standing). A local stand-in with the same shape as the rig's `emergeProfile(t)`:
 * nothing for the first second, then the coil of the tail (to 0.30), the pincers (to 0.58), the torso (to 1.0), a last settle.
 */
export function emergeOf(t: number): number {
  if (t <= 0.9) return 0;
  if (t >= ERUPT_SECONDS) return 1;
  return 0.30 * smooth(0.9, 3.0, t) + 0.28 * smooth(2.9, 4.6, t) + 0.42 * smooth(4.5, 6.6, t) + 0.0;
}

/** Y offset (m) from the floor for a body of `height` m that is `emerge` out of the ground (negative while buried). */
export function bossGroundOffset(emerge: number, height: number): number { return -height * (1 - clamp01(emerge)) - 0.05; }

/** How split the mound is: 0 closed, 1 slid off (the dome's plates move out and down as the body rises). */
export function moundSplit(t: number): number { return smooth(1.6, 5.6, t); }
/** Swelling of the dome before it breaks: 1 = rest, up to 1.18 at the first heaves, relaxing once split. */
export function moundSwell(t: number): number { return 1 + 0.18 * smooth(0, 2.2, t) * (1 - smooth(2.4, 4.4, t)) + 0.035 * Math.sin(t * 9) * smooth(0, 1.5, t) * (1 - smooth(3, 4, t)); }
/** How far the cracks have run across the arena (0..1 of their full length). */
export function crackSpread(t: number): number { return smooth(0.3, 4.2, t); }

/** The camera trauma (0..1) at the pit itself, `t` s into the eruption: a rumble that grows as he rises, spikes at the heaves, a dying aftershock. */
export function shakeAt(t: number): number {
  if (t < 0) return 0;
  if (t > ERUPT_SECONDS + 2.2) return 0;
  const grow = 0.10 + 0.34 * smooth(0, ERUPT_SECONDS - 0.4, t);
  let s = t <= ERUPT_SECONDS ? grow : grow * Math.max(0, 1 - (t - ERUPT_SECONDS) / 2.2);
  for (const h of HEAVES) if (t >= h.t) s += h.s * 0.5 * Math.exp(-(t - h.t) * 2.6);
  return Math.min(0.9, s);
}

/** After the fight: the ground only trembles for a moment as he dies. */
export function defeatShakeAt(t: number): number { return t < 0 || t > 3 ? 0 : 0.35 * (1 - t / 3) * (1 - t / 3); }

/** Camera trauma for a viewer `d` m from the pit (eruption `t` s in). */
export function viewerShake(t: number, d: number, falloff: (d: number) => number): number { return shakeAt(t) * falloff(d); }

/** Quality tiers: everything the eruption and the ambient pit may spend. */
export interface PitTier {
  /** Flung rocks and clods (instanced). */
  debris: number;
  /** Dust puffs (points). */
  dust: number;
  /** Ambient + eruption embers (points). */
  embers: number;
  /** Smoke puffs in the column. */
  smoke: number;
  /** Birds that burst away. */
  birds: number;
  /** Small stones that fall from the megaliths. */
  pebbles: number;
  /** Radial cracks. */
  cracks: number;
  /** Stone mesh detail (rock-geometry style), vines/chains/banners/glyph decals on? */
  stoneDetail: 'rock' | 'boulder';
  vines: number;
  glyphs: number;
  props: number;
}
export const PIT_TIERS: Record<'low' | 'medium' | 'high', PitTier> = {
  low: { debris: 24, dust: 40, embers: 40, smoke: 8, birds: 0, pebbles: 10, cracks: 7, stoneDetail: 'rock', vines: 0, glyphs: 14, props: 0.5 },
  medium: { debris: 56, dust: 90, embers: 90, smoke: 16, birds: 10, pebbles: 24, cracks: 10, stoneDetail: 'boulder', vines: 30, glyphs: 26, props: 0.8 },
  high: { debris: 110, dust: 170, embers: 170, smoke: 28, birds: 20, pebbles: 44, cracks: 14, stoneDetail: 'boulder', vines: 64, glyphs: 40, props: 1 },
};
/** An upper bound on drawn particles per tier (a budget the test pins). */
export const tierParticleBudget = (t: PitTier): number => t.debris + t.dust + t.embers + t.smoke + t.birds + t.pebbles;

// ───────── Cracks ─────────

export interface CrackPoint { x: number; z: number; /** 0 at the mound .. 1 at the tip. */ u: number; w: number }
export interface Crack { pts: CrackPoint[] }

/** Deterministic radiating cracks (island-independent: offsets from the mound, in the arena's own frame). Each reaches `reach` m at most. */
export function crackLayout(count: number, reach = 27, seed = 91): Crack[] {
  const h = (a: number, b: number): number => { let x = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(seed, 2147483647); x = Math.imul(x ^ (x >>> 13), 1274126177); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
  const out: Crack[] = [];
  const mainCount = Math.ceil(count * 0.65);
  const make = (a0: number, r0: number, len: number, w0: number, k: number): Crack => {
    const pts: CrackPoint[] = [];
    const n = Math.max(5, Math.round(len / 2.6));
    let a = a0, x = Math.cos(a0) * r0, z = Math.sin(a0) * r0;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      pts.push({ x, z, u, w: w0 * (1 - 0.82 * u) });
      a += (h(k, i + 10) - 0.5) * 0.7;
      const step = len / n;
      x += Math.cos(a) * step; z += Math.sin(a) * step;
    }
    return { pts };
  };
  for (let i = 0; i < mainCount; i++) {
    const a = (i / mainCount) * Math.PI * 2 + (h(i, 1) - 0.5) * 0.5;
    out.push(make(a, 1.5, reach * (0.55 + 0.45 * h(i, 2)), 0.9 + 0.5 * h(i, 3), i));
  }
  for (let j = 0; out.length < count; j++) {
    const parent = out[j % mainCount]!, at = parent.pts[Math.floor(parent.pts.length * (0.3 + 0.35 * h(j, 5)))]!;
    const a = Math.atan2(at.z, at.x) + (h(j, 6) < 0.5 ? -1 : 1) * (0.5 + 0.5 * h(j, 7));
    const c = make(a, 0, reach * 0.3 * (0.6 + 0.6 * h(j, 8)), 0.55, 100 + j);
    c.pts.forEach(p => { p.x += at.x; p.z += at.z; p.u = Math.min(1, 0.25 + p.u * 0.75); });
    out.push(c);
  }
  return out;
}

// ───────── The state machine ─────────

export type PitPhase = 'buried' | 'erupting' | 'risen' | 'defeated';
export interface BossMsgLike { t?: string; boss?: string; event?: { t?: string; attack?: string } | null; hp?: number; maxHp?: number; phase?: number }

/** Seconds without any isl_boss message after which a risen boss is assumed gone (a missed reset can never leave the pit broken). */
export const STALE_SECONDS = 45;
/** Seconds the viewer must have been away (island out of range) before coming back resets a finished pit. */
export const AWAY_RESET_SECONDS = 15;
/** The dead boss's pit stays calm and dark for this long without any message, then rebuilds anyway. */
export const DEFEAT_REBUILD_SECONDS = 240;

export class PitState {
  phase: PitPhase = 'buried';
  /** Seconds into the eruption (while erupting), into the collapse (defeated). */
  t = 0;
  private lastMsg = -1e9;
  private away = 0;
  private clock = 0;

  /** Feed any server message; non-boss messages are ignored. Returns true if it concerned this boss. */
  onMessage(m: BossMsgLike): boolean {
    if (!m || m.t !== 'isl_boss' || m.boss !== GORILLA_KING_ID) return false;
    this.lastMsg = this.clock;
    const ev = m.event ?? null, hp = m.hp ?? 1, max = m.maxHp ?? 1;
    if (ev?.t === 'defeated' || hp <= 0) { if (this.phase !== 'defeated') { this.phase = 'defeated'; this.t = 0; } return true; }
    if (ev?.t === 'telegraph' && ev.attack === 'intro') {
      // A new encounter (or the first): start the eruption unless one is already running.
      if (this.phase !== 'erupting') { this.phase = 'erupting'; this.t = 0; }
      return true;
    }
    if (this.phase === 'buried' || this.phase === 'defeated') {
      // Joined late or the intro was missed: a hurt or active boss is already out. A fresh full-health idle message is a reset.
      if (!ev && hp >= max && (m.phase ?? 1) <= 1) { this.phase = 'buried'; this.t = 0; }
      else { this.phase = 'risen'; this.t = ERUPT_SECONDS; }
    }
    return true;
  }
  private stale(s: number): boolean { return this.clock - this.lastMsg > s; }

  /** Advance by dt seconds. `close` = the viewer is within range of the island. */
  update(dt: number, close: boolean): void {
    this.clock += dt;
    if (this.phase === 'erupting') { this.t += dt; if (this.t >= ERUPT_SECONDS) { this.phase = 'risen'; this.t = ERUPT_SECONDS; } }
    else if (this.phase === 'defeated') this.t += dt;
    if (!close) this.away += dt;
    else {
      if (this.away >= AWAY_RESET_SECONDS && (this.phase === 'risen' || this.phase === 'defeated' || this.phase === 'erupting') && this.stale(10)) this.reset();
      this.away = 0;
    }
    if (this.phase === 'risen' && this.stale(STALE_SECONDS)) this.reset();
    if (this.phase === 'defeated' && this.stale(DEFEAT_REBUILD_SECONDS)) this.reset();
  }

  reset(): void { this.phase = 'buried'; this.t = 0; this.lastMsg = -1e9; }
}
