// A tiny world-space shake bus: any system (the Mound's eruption, a boss slam, a quake) reports how hard the camera should shake
// RIGHT NOW (trauma 0..1, already attenuated by distance) under its own key; camerafx.ts (CameraFx.update) folds the strongest
// live source into its own trauma every frame, so the shake composes with the combat shake, respects prefers-reduced-motion
// (CameraFx.apply does nothing when reduced) and is removed again after render. Sources expire on their own if a system stops
// reporting (it never leaves the camera stuck shaking).

/** How long (s) a reported level stays alive without a refresh. */
export const SHAKE_TTL = 0.25;

/** Trauma (0..1) at distance `d` (m) from the source: full inside `near`, zero beyond `far`, smooth between. */
export function shakeFalloff(d: number, near = 30, far = 220): number {
  if (d <= near) return 1;
  if (d >= far) return 0;
  const t = 1 - (d - near) / (far - near);
  return t * t;
}

export class ShakeBus {
  private src = new Map<string, { level: number; at: number }>();
  private now = 0;
  /** Report a source's current level (0..1). Call every frame while it is shaking. */
  set(key: string, level: number): void {
    if (level <= 0.001) { this.src.delete(key); return; }
    this.src.set(key, { level: Math.min(1, level), at: this.now });
  }
  /** Advance the clock (CameraFx.update does this) and return the strongest live level. */
  level(dt: number): number {
    this.now += dt;
    let m = 0;
    for (const [k, s] of this.src) { if (this.now - s.at > SHAKE_TTL) { this.src.delete(k); continue; } if (s.level > m) m = s.level; }
    return m;
  }
  clear(): void { this.src.clear(); }
}

/** The one bus of the world. */
export const worldShake = new ShakeBus();
