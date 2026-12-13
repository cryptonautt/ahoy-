// Cutscene camera (docs/CUTSCENES.md). A pure, DOM-free keyframe player: a Cutscene is a list of shots, each a camera move
// (position, look-at and FOV, eased over a duration) with optional handheld sway, a caption, and a `shard` flag that turns
// on the "key's memory" look. The world's frame loop calls `director.update(dt)` and, while `director.active`, copies
// `director.pose` onto the render camera. world/post.ts reads `shard` / `ripple` for the look; ui/cutscene.ts reads
// `letterbox`, `caption` and `skipProgress` for the overlay.
//
// Shot coordinates are LOCAL to an anchor: x = right, y = up (metres above the anchor), z = forward along the anchor's
// heading. Play a cutscene with an anchor (your ship, a harbour) and the same shot list works anywhere on the map. With no
// anchor the coordinates are world coordinates.

export interface Vec3 { x: number; y: number; z: number }
export type Ease = 'linear' | 'in' | 'out' | 'inOut';

export interface CutsceneCaption { who: string; text: string; color?: string }

export interface CutsceneShot {
  durationSec: number;
  /** Camera position at the start / end of the shot (local to the anchor). */
  from: Vec3;
  to: Vec3;
  /** Look-at point at the start / end. Defaults to `lookFrom` = anchor origin raised 2 m. */
  lookFrom?: Vec3;
  lookTo?: Vec3;
  fovFrom?: number;
  fovTo?: number;
  ease?: Ease;
  /** Handheld sway amplitude in metres (0 = locked off, 0.15 = gentle, 0.5 = rough). Skipped for reduced motion. */
  handheld?: number;
  /** The shot is a vision of the Night of the Breaking: desaturated teal and gold look, grain, held frames. */
  shard?: boolean;
  caption?: CutsceneCaption;
}

export interface Cutscene {
  id: string;
  /** Actors and props placed in the scene (see cutscene-stage.ts). */
  stage?: import('./cutscene-stage').StageItem[];
  shots: CutsceneShot[];
  /** Letterbox bars and a hidden HUD while it plays. Default true. */
  letterbox?: boolean;
}

export interface Anchor { x: number; z: number; heading: number; /** Ground / deck height the stage items stand on (m). */ y?: number }

export interface CutscenePose {
  position: Vec3;
  lookAt: Vec3;
  fov: number;
}

export const SHARD_FADE_SEC = 0.45;
export const RIPPLE_SEC = 0.7;
export const LETTERBOX_SEC = 0.4;
export const HOLD_TO_SKIP_SEC = 0.8;
export const DEFAULT_FOV = 55;

export function ease(kind: Ease, t: number): number {
  const x = Math.max(0, Math.min(1, t));
  switch (kind) {
    case 'in': return x * x;
    case 'out': return 1 - (1 - x) * (1 - x);
    case 'inOut': return x * x * (3 - 2 * x);
    default: return x;
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });

/** The deck height (m) the shot coordinates were designed around: a skiff's deck is about 1 m above the sea. */
export const DECK_REF = 1;

/**
 * Local (right, up, forward) → world, for an anchor heading (forward = (sin h, cos h) on X/Z). Heights follow the anchor's
 * deck: a camera at y = 2 is 1 m above a 1 m deck, and still 1 m above a harbour deck that stands 2.5 m up.
 */
export function toWorld(p: Vec3, a: Anchor | null): Vec3 {
  if (!a) return p;
  const s = Math.sin(a.heading), c = Math.cos(a.heading);
  return { x: a.x + p.z * s + p.x * c, y: p.y + (a.y ?? DECK_REF) - DECK_REF, z: a.z + p.z * c - p.x * s };
}

/** Deterministic smooth noise (sum of sines) so handheld sway is repeatable and needs no random state. */
function sway(t: number, seed: number): number {
  return Math.sin(t * 1.7 + seed) * 0.55 + Math.sin(t * 3.1 + seed * 2.3) * 0.3 + Math.sin(t * 5.3 + seed * 0.7) * 0.15;
}

export interface DirectorState {
  active: boolean;
  id: string | null;
  /** 0..1 look strength (eased in and out at the edges of shard shots). */
  shard: number;
  /** Ripple transition progress 0..1 while a shard boundary is crossing, else -1. */
  ripple: number;
  /** 0..1 bar height (eased in at the start, out at the end). */
  letterbox: number;
  caption: CutsceneCaption | null;
  /** 0..1 while the skip key is held. */
  skipProgress: number;
}

export class CutsceneDirector {
  private cs: Cutscene | null = null;
  private anchor: Anchor | null = null;
  private idx = 0;
  private shotT = 0;
  private clock = 0;
  private shardLevel = 0;
  private rippleT = -1;
  private bars = 0;
  private held = 0;
  private reduced = false;
  private doneFns: Array<(id: string, skipped: boolean) => void> = [];
  readonly pose: CutscenePose = { position: { x: 0, y: 0, z: 0 }, lookAt: { x: 0, y: 0, z: 0 }, fov: DEFAULT_FOV };

  get active(): boolean { return this.cs !== null; }
  get id(): string | null { return this.cs?.id ?? null; }
  get shotIndex(): number { return this.idx; }
  get totalSec(): number { return this.cs ? this.cs.shots.reduce((s, x) => s + x.durationSec, 0) : 0; }

  setReducedMotion(on: boolean): void { this.reduced = on; }

  /** Called once when a cutscene ends or is skipped. */
  onDone(fn: (id: string, skipped: boolean) => void): void { this.doneFns.push(fn); }

  /** Start a cutscene (replacing any playing one). */
  play(cs: Cutscene, anchor: Anchor | null = null): void {
    if (this.cs) this.finish(true);
    if (cs.shots.length === 0) return;
    this.cs = cs;
    this.anchor = anchor;
    this.idx = 0;
    this.shotT = 0;
    this.clock = 0;
    this.held = 0;
    this.rippleT = -1;
    this.shardLevel = cs.shots[0].shard ? 1 : 0;
    this.bars = 0;
    this.evaluate();
  }

  /** Jump to `sec` seconds into the cutscene (debug and screenshot tooling): looks and bars settle immediately. */
  seek(sec: number): void {
    const cs = this.cs;
    if (!cs) return;
    let t = Math.max(0, sec);
    let i = 0;
    while (i < cs.shots.length - 1 && t >= cs.shots[i].durationSec) { t -= cs.shots[i].durationSec; i++; }
    this.idx = i;
    this.shotT = Math.min(t, cs.shots[i].durationSec - 1e-3);
    this.shardLevel = cs.shots[i].shard ? 1 : 0;
    this.rippleT = -1;
    this.bars = cs.letterbox === false ? 0 : 1;
    this.evaluate();
  }

  /** Stop right now (counts as skipped). */
  skip(): void { if (this.cs) this.finish(true); }

  /** Feed the skip key each frame: holding it for HOLD_TO_SKIP_SEC skips; releasing resets. */
  holdSkip(dt: number, down: boolean): void {
    if (!this.cs) { this.held = 0; return; }
    this.held = down ? this.held + dt : 0;
    if (this.held >= HOLD_TO_SKIP_SEC) this.finish(true);
  }

  update(dt: number): void {
    const cs = this.cs;
    if (!cs) return;
    this.clock += dt;
    this.shotT += dt;
    // Advance across shot boundaries (a long frame can cross more than one).
    while (this.cs && this.shotT >= cs.shots[this.idx].durationSec) {
      const prev = cs.shots[this.idx];
      this.shotT -= prev.durationSec;
      if (this.idx + 1 >= cs.shots.length) { this.finish(false); return; }
      this.idx++;
      if (!!prev.shard !== !!cs.shots[this.idx].shard) this.rippleT = 0;
    }
    if (this.rippleT >= 0) {
      this.rippleT += dt / RIPPLE_SEC;
      if (this.rippleT >= 1) this.rippleT = -1;
    }
    const want = cs.shots[this.idx].shard ? 1 : 0;
    const step = dt / SHARD_FADE_SEC;
    this.shardLevel = want > this.shardLevel ? Math.min(want, this.shardLevel + step) : Math.max(want, this.shardLevel - step);
    // Bars in at the start, out over the last LETTERBOX_SEC.
    const remaining = this.totalSec - this.elapsed();
    const barTarget = cs.letterbox === false ? 0 : remaining > LETTERBOX_SEC ? 1 : 0;
    const barStep = dt / LETTERBOX_SEC;
    this.bars = barTarget > this.bars ? Math.min(barTarget, this.bars + barStep) : Math.max(barTarget, this.bars - barStep);
    this.evaluate();
  }

  state(): DirectorState {
    const shot = this.cs?.shots[this.idx];
    return {
      active: this.cs !== null,
      id: this.id,
      shard: this.shardLevel,
      ripple: this.rippleT,
      letterbox: this.bars,
      caption: shot?.caption ?? null,
      skipProgress: Math.min(1, this.held / HOLD_TO_SKIP_SEC),
    };
  }

  /** Seconds since the cutscene began (drives actor and prop animation, so seeks and slow frames stay in sync). */
  get elapsedSec(): number { return this.elapsed(); }

  /** Start time (s) of shot `i`. */
  shotStart(i: number): number {
    let t = 0;
    if (this.cs) for (let k = 0; k < i && k < this.cs.shots.length; k++) t += this.cs.shots[k].durationSec;
    return t;
  }

  private elapsed(): number {
    if (!this.cs) return 0;
    let s = this.shotT;
    for (let i = 0; i < this.idx; i++) s += this.cs.shots[i].durationSec;
    return s;
  }

  private finish(skipped: boolean): void {
    const id = this.cs?.id;
    this.cs = null;
    this.anchor = null;
    this.shardLevel = 0;
    this.rippleT = -1;
    this.bars = 0;
    this.held = 0;
    if (id !== undefined) for (const fn of this.doneFns) fn(id, skipped);
  }

  private evaluate(): void {
    const cs = this.cs;
    if (!cs) return;
    const s = cs.shots[this.idx];
    const k = ease(s.ease ?? 'inOut', this.shotT / s.durationSec);
    const lookA = s.lookFrom ?? { x: 0, y: 2, z: 0 };
    const lookB = s.lookTo ?? lookA;
    let pos = lerp3(s.from, s.to, k);
    let look = lerp3(lookA, lookB, k);
    const amp = this.reduced ? 0 : s.handheld ?? 0;
    if (amp > 0) {
      const t = this.clock;
      pos = { x: pos.x + sway(t, 1) * amp, y: pos.y + sway(t, 5) * amp * 0.6, z: pos.z + sway(t, 9) * amp };
      look = { x: look.x + sway(t, 13) * amp * 0.5, y: look.y + sway(t, 17) * amp * 0.3, z: look.z };
    }
    const wp = toWorld(pos, this.anchor), wl = toWorld(look, this.anchor);
    this.pose.position = wp;
    this.pose.lookAt = wl;
    this.pose.fov = lerp(s.fovFrom ?? DEFAULT_FOV, s.fovTo ?? s.fovFrom ?? DEFAULT_FOV, k);
  }
}

/** The one director shared by the world (camera + look) and the overlay UI. */
export const director = new CutsceneDirector();

// ───────── A demo cutscene to exercise the engine and the shard look (?cutscene=demo) ─────────

export const DEMO_CUTSCENE: Cutscene = {
  id: 'demo',
  shots: [
    { durationSec: 4, from: { x: -14, y: 4, z: -22 }, to: { x: 10, y: 6, z: -16 }, lookFrom: { x: 0, y: 3, z: 0 }, fovFrom: 60, fovTo: 48, ease: 'inOut', handheld: 0.12,
      caption: { who: 'Old Marrow', text: 'That way. Mind the gulls, they judge.', color: '#7fb3a8' } },
    { durationSec: 5, from: { x: 3, y: 1.4, z: 7 }, to: { x: 1, y: 1.2, z: 3 }, lookFrom: { x: 0, y: 2, z: 0 }, fovFrom: 42, fovTo: 34, ease: 'out', shard: true, handheld: 0.05,
      caption: { who: 'The key remembers', text: 'Five bearers. Four are enough.', color: '#e4c680' } },
    { durationSec: 3.5, from: { x: 20, y: 30, z: -40 }, to: { x: 8, y: 9, z: -20 }, lookFrom: { x: 0, y: 2, z: 0 }, fovFrom: 70, fovTo: 55, ease: 'inOut' },
  ],
};
